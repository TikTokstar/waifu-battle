'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFile } = require('child_process');
const { hasFfmpeg } = require('./probe');
const log = require('./logger');

// Optional pre-upload pass: trim a trailing end card and/or normalise loudness.
// Off by default — when disabled the original file is uploaded untouched.

function runFfmpeg(args) {
  return new Promise((resolve, reject) => {
    execFile('ffmpeg', args, { maxBuffer: 8 * 1024 * 1024 }, (err, stdout, stderr) => {
      if (err) {
        err.message = `ffmpeg failed: ${String(stderr || err.message).split('\n').slice(-4).join(' ')}`;
        return reject(err);
      }
      resolve(stdout);
    });
  });
}

async function prepare(filePath, config, info) {
  const opts = config.prepare;
  const wantsTrim = opts.enabled && opts.trimEndSeconds > 0;
  const wantsNormalize = opts.enabled && opts.normalizeAudio;
  if (!wantsTrim && !wantsNormalize) return { path: filePath, temporary: false };

  if (!(await hasFfmpeg())) {
    log.warn('prepare is enabled but ffmpeg is not installed — uploading the original file');
    return { path: filePath, temporary: false };
  }

  const outPath = path.join(os.tmpdir(), `ytpipe-${Date.now()}-${path.basename(filePath)}`);
  const args = ['-v', 'error', '-y'];

  if (wantsTrim) {
    const duration = info?.duration || 0;
    const target = duration - opts.trimEndSeconds;
    if (target <= 1) {
      log.warn('prepare.trimEndSeconds would leave nothing behind — skipping trim');
    } else {
      args.push('-t', target.toFixed(3));
    }
  }

  args.push('-i', filePath);

  if (wantsNormalize) {
    args.push('-af', 'loudnorm=I=-14:TP=-1.5:LRA=11', '-c:v', 'copy', '-c:a', 'aac', '-b:a', '192k');
  } else {
    // Re-encode video only when we cut, so the trim lands on an exact frame.
    args.push('-c:v', 'libx264', '-preset', 'veryfast', '-crf', '18', '-c:a', 'copy');
  }

  args.push('-movflags', '+faststart', outPath);

  log.info(`  preparing with ffmpeg (${[wantsTrim && 'trim', wantsNormalize && 'loudnorm'].filter(Boolean).join(', ')})`);
  await runFfmpeg(args);
  return { path: outPath, temporary: true };
}

function cleanup(prepared) {
  if (prepared?.temporary) {
    try {
      fs.unlinkSync(prepared.path);
    } catch {
      /* best effort */
    }
  }
}

module.exports = { prepare, cleanup };
