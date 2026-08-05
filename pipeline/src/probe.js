'use strict';

const fs = require('fs');
const { execFile } = require('child_process');

function run(cmd, args, { encoding = 'utf8', maxBuffer = 32 * 1024 * 1024 } = {}) {
  return new Promise((resolve, reject) => {
    execFile(cmd, args, { encoding, maxBuffer }, (err, stdout, stderr) => {
      if (err) {
        err.stderr = stderr;
        return reject(err);
      }
      resolve(stdout);
    });
  });
}

let ffmpegChecked = null;

async function hasFfmpeg() {
  if (ffmpegChecked !== null) return ffmpegChecked;
  try {
    await run('ffprobe', ['-version']);
    ffmpegChecked = true;
  } catch {
    ffmpegChecked = false;
  }
  return ffmpegChecked;
}

async function probe(filePath) {
  const stat = fs.statSync(filePath);
  const base = { sizeBytes: stat.size, sizeMB: stat.size / (1024 * 1024) };

  if (!(await hasFfmpeg())) return { ...base, probed: false };

  const raw = await run('ffprobe', [
    '-v', 'error',
    '-print_format', 'json',
    '-show_format',
    '-show_streams',
    filePath
  ]);
  const data = JSON.parse(raw);
  const video = (data.streams || []).find((s) => s.codec_type === 'video');
  const audio = (data.streams || []).find((s) => s.codec_type === 'audio');

  return {
    ...base,
    probed: true,
    duration: Number(data.format?.duration) || 0,
    width: video ? Number(video.width) : 0,
    height: video ? Number(video.height) : 0,
    videoCodec: video?.codec_name || null,
    audioCodec: audio?.codec_name || null,
    hasAudio: Boolean(audio)
  };
}

// Mean brightness (0-255) of the final frame. A near-black last frame usually
// means the clip still ends on a "follow me on TikTok" card.
async function tailBrightness(filePath) {
  if (!(await hasFfmpeg())) return null;
  try {
    const buf = await new Promise((resolve, reject) => {
      execFile(
        'ffmpeg',
        ['-v', 'error', '-sseof', '-0.7', '-i', filePath, '-frames:v', '1',
          '-vf', 'scale=32:32,format=gray', '-f', 'rawvideo', '-'],
        { encoding: 'buffer', maxBuffer: 1024 * 1024 },
        (err, stdout) => (err ? reject(err) : resolve(stdout))
      );
    });
    if (!buf || !buf.length) return null;
    let total = 0;
    for (const byte of buf) total += byte;
    return total / buf.length;
  } catch {
    return null;
  }
}

async function validate(filePath, config) {
  const rules = config.validation;
  const info = await probe(filePath);
  const errors = [];
  const warnings = [];

  if (info.sizeMB > rules.maxFileSizeMB) {
    errors.push(`file is ${info.sizeMB.toFixed(1)} MB, limit is ${rules.maxFileSizeMB} MB`);
  }

  if (!info.probed) {
    warnings.push('ffprobe not found — skipped duration/aspect checks (install ffmpeg to enable them)');
    return { info, errors, warnings };
  }

  if (info.duration < rules.minDurationSeconds) {
    errors.push(`duration ${info.duration.toFixed(1)}s is under the ${rules.minDurationSeconds}s minimum`);
  }
  if (info.duration > rules.maxDurationSeconds) {
    errors.push(
      `duration ${info.duration.toFixed(1)}s is over ${rules.maxDurationSeconds}s — YouTube will not file this as a Short`
    );
  }
  if (rules.requireVertical && info.width && info.height && info.width >= info.height) {
    errors.push(`${info.width}x${info.height} is not vertical — Shorts need a portrait (9:16) frame`);
  }
  if (rules.requireAudio && !info.hasAudio) {
    errors.push('no audio track');
  }
  if (info.height && info.height < 1080) {
    warnings.push(`${info.width}x${info.height} is below 1080p — upload at 1080x1920 for a sharper result`);
  }

  if (rules.warnOnDarkTail) {
    const brightness = await tailBrightness(filePath);
    if (brightness !== null && brightness < 40) {
      warnings.push(
        'the last frame is almost black — if that is a TikTok end card, cut it (prepare.trimEndSeconds) before uploading'
      );
    }
  }

  return { info, errors, warnings };
}

module.exports = { probe, validate, tailBrightness, hasFfmpeg, run };
