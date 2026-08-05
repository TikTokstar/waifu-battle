'use strict';

const fs = require('fs');
const path = require('path');

const log = require('./logger');
const state = require('./state');
const probe = require('./probe');
const metadata = require('./metadata');
const schedule = require('./schedule');
const prepareStep = require('./prepare');
const youtube = require('./youtube');
const { formatInZone } = require('./tz');

class QuotaReached extends Error {}

function moveInto(dir, filePath) {
  fs.mkdirSync(dir, { recursive: true });
  let target = path.join(dir, path.basename(filePath));
  if (fs.existsSync(target)) {
    const ext = path.extname(target);
    target = path.join(dir, `${path.basename(target, ext)}-${Date.now()}${ext}`);
  }
  try {
    fs.renameSync(filePath, target);
  } catch (err) {
    if (err.code !== 'EXDEV') throw err;
    fs.copyFileSync(filePath, target);
    fs.unlinkSync(filePath);
  }
  return target;
}

function archive(dir, filePath) {
  const moved = moveInto(dir, filePath);
  for (const sidecar of metadata.sidecarPaths(filePath)) moveInto(dir, sidecar);
  return moved;
}

function isVideo(filePath, config) {
  return config.watch.extensions.includes(path.extname(filePath).toLowerCase());
}

// A file that is still being written by an editor must not be uploaded.
function isStable(filePath, config) {
  try {
    const stat = fs.statSync(filePath);
    if (stat.size === 0) return false;
    return Date.now() - stat.mtimeMs >= config.watch.stableSeconds * 1000;
  } catch {
    return false;
  }
}

function listInbox(config) {
  if (!fs.existsSync(config.paths.inbox)) return [];
  return fs
    .readdirSync(config.paths.inbox)
    .map((name) => path.join(config.paths.inbox, name))
    .filter((p) => fs.statSync(p).isFile() && isVideo(p, config))
    .sort((a, b) => fs.statSync(a).mtimeMs - fs.statSync(b).mtimeMs);
}

async function processFile(filePath, { config, auth, dryRun = false }) {
  const name = path.basename(filePath);
  log.info(`${name}`);

  const key = await state.hashFile(filePath);
  const previous = state.get(config, key);
  if (previous && previous.status === 'uploaded') {
    log.warn(`  already uploaded as https://youtu.be/${previous.videoId} — moving to uploaded/`);
    if (!dryRun) archive(config.paths.uploaded, filePath);
    return { skipped: true };
  }

  const { info, errors, warnings } = await probe.validate(filePath, config);
  for (const warning of warnings) log.warn(`  ${warning}`);

  if (errors.length) {
    for (const error of errors) log.error(`  ${error}`);
    if (!dryRun) {
      state.record(config, key, {
        file: name,
        status: 'failed',
        error: errors.join('; '),
        failedAt: new Date().toISOString()
      });
      archive(config.paths.failed, filePath);
    }
    return { failed: true, errors };
  }

  const meta = metadata.build(filePath, config);
  log.plain(`    title: ${meta.title}`);
  log.plain(`    tags:  ${meta.tags.join(', ') || '(none)'}`);
  if (meta.sidecar) log.plain(`    meta:  ${path.basename(meta.sidecar)}`);
  if (info.probed) log.plain(`    video: ${info.width}x${info.height}, ${info.duration.toFixed(1)}s, ${info.sizeMB.toFixed(1)} MB`);

  let publishAt = meta.publishAt || null;
  if (!publishAt && config.schedule.enabled && !meta.skipSchedule) {
    publishAt = schedule.nextSlot(config).toISOString();
  }
  if (publishAt) {
    log.plain(`    publish: ${formatInZone(new Date(publishAt), config.schedule.timezone)} (${config.schedule.timezone})`);
  } else {
    log.plain(`    publish: immediately as ${meta.privacyStatus}`);
  }

  if (dryRun) {
    log.ok('  dry run — nothing uploaded');
    return { dryRun: true, meta, publishAt };
  }

  const used = schedule.uploadsInLast24h(config);
  if (used >= config.quota.uploadsPer24h) {
    throw new QuotaReached(
      `daily API quota guard reached (${used}/${config.quota.uploadsPer24h} uploads in the last 24h) — the rest stays in the inbox`
    );
  }

  // Reserve the slot before the upload so a crash mid-run cannot double-book it.
  state.record(config, key, {
    file: name,
    title: meta.title,
    status: 'uploading',
    publishAt,
    startedAt: new Date().toISOString()
  });

  let prepared = null;
  try {
    prepared = await prepareStep.prepare(filePath, config, info);
    const video = await youtube.uploadVideo({ auth, filePath: prepared.path, meta, publishAt, config });
    const videoId = video.id;
    const url = `https://youtu.be/${videoId}`;

    let finalStatus = video.status || null;
    try {
      finalStatus = (await youtube.readStatus(auth, videoId)) || finalStatus;
    } catch {
      /* status read-back is a nicety, not worth failing the run */
    }

    if (meta.thumbnail) {
      try {
        await youtube.setThumbnail({ auth, videoId, thumbnailPath: meta.thumbnail, config });
        log.info('  custom thumbnail set');
      } catch (err) {
        log.warn(`  thumbnail rejected (${youtube.describeError(err)}) — the video is fine, YouTube picked a frame`);
      }
    }

    if (meta.playlistId) {
      try {
        await youtube.addToPlaylist({ auth, videoId, playlistId: meta.playlistId, config });
        log.info(`  added to playlist ${meta.playlistId}`);
      } catch (err) {
        log.warn(`  playlist insert failed (${youtube.describeError(err)})`);
      }
    }

    state.record(config, key, {
      status: 'uploaded',
      videoId,
      url,
      privacyStatus: finalStatus?.privacyStatus || null,
      publishAt: finalStatus?.publishAt || publishAt || null,
      uploadedAt: new Date().toISOString(),
      error: null
    });

    archive(config.paths.uploaded, filePath);
    log.ok(`  ${url}  [${finalStatus?.privacyStatus || 'unknown'}]`);

    if (publishAt && !finalStatus?.publishAt) {
      log.warn(
        '  YouTube dropped the scheduled publish time. Unaudited API projects cannot schedule or publish publicly — see README.'
      );
    } else if (!publishAt && meta.privacyStatus !== 'private' && finalStatus?.privacyStatus === 'private') {
      log.warn(
        `  requested "${meta.privacyStatus}" but the video is private. Unaudited API projects are locked to private — see README.`
      );
    }

    return { uploaded: true, videoId, url, publishAt };
  } catch (err) {
    state.record(config, key, {
      status: 'failed',
      error: youtube.describeError(err),
      failedAt: new Date().toISOString()
    });
    log.error(`  upload failed: ${youtube.describeError(err)}`);
    archive(config.paths.failed, filePath);
    return { failed: true, errors: [youtube.describeError(err)] };
  } finally {
    prepareStep.cleanup(prepared);
  }
}

async function runOnce({ config, auth, dryRun = false, force = false }) {
  const files = listInbox(config).filter((f) => force || isStable(f, config));
  if (!files.length) {
    log.info('inbox is empty (or files are still being written)');
    return { processed: 0 };
  }

  log.info(`${files.length} file(s) to process`);
  const results = { processed: 0, uploaded: 0, failed: 0, skipped: 0 };

  for (const file of files) {
    try {
      const result = await processFile(file, { config, auth, dryRun });
      results.processed += 1;
      if (result.uploaded) results.uploaded += 1;
      if (result.failed) results.failed += 1;
      if (result.skipped) results.skipped += 1;
    } catch (err) {
      if (err instanceof QuotaReached) {
        log.warn(err.message);
        break;
      }
      throw err;
    }
  }

  return results;
}

module.exports = { runOnce, processFile, listInbox, isStable, isVideo, archive, QuotaReached };
