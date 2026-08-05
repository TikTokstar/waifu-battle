'use strict';

const chokidar = require('chokidar');
const log = require('./logger');
const { runOnce, isVideo } = require('./processor');

// Watches the inbox and uploads whatever lands in it. Work is serialised: one
// upload at a time, so a batch of exports does not fan out into parallel
// uploads (and parallel quota burn).

const SWEEP_INTERVAL_MS = 5 * 60 * 1000;

function startWatcher({ config, auth, dryRun = false }) {
  let running = false;
  let pending = false;

  async function drain(trigger) {
    if (running) {
      pending = true;
      return;
    }
    running = true;
    try {
      const results = await runOnce({ config, auth, dryRun });
      if (results.processed) {
        log.info(`${trigger}: ${results.uploaded} uploaded, ${results.failed} failed, ${results.skipped} skipped`);
      }
    } catch (err) {
      log.error(`run failed: ${err.message}`);
    } finally {
      running = false;
      if (pending) {
        pending = false;
        setTimeout(() => drain('follow-up'), 1000);
      }
    }
  }

  const watcher = chokidar.watch(config.paths.inbox, {
    ignoreInitial: false,
    depth: 0,
    awaitWriteFinish: {
      stabilityThreshold: config.watch.stableSeconds * 1000,
      pollInterval: config.watch.pollIntervalMs
    }
  });

  watcher.on('add', (filePath) => {
    if (!isVideo(filePath, config)) return;
    log.info(`detected ${filePath}`);
    drain('watch');
  });

  watcher.on('error', (err) => log.error(`watcher error: ${err.message}`));

  const sweep = setInterval(() => drain('sweep'), SWEEP_INTERVAL_MS);

  log.ok(`watching ${config.paths.inbox}`);
  log.info(`drop finished videos there; sweeping every ${SWEEP_INTERVAL_MS / 60000} min. Ctrl+C to stop.`);

  const stop = async () => {
    clearInterval(sweep);
    await watcher.close();
  };

  process.on('SIGINT', async () => {
    log.info('stopping…');
    await stop();
    process.exit(0);
  });

  return { stop, watcher };
}

module.exports = { startWatcher };
