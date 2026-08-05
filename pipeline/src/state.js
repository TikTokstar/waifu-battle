'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

// Small JSON store. Keyed by file content hash so a renamed or re-copied file
// is never uploaded twice.

const EMPTY = { version: 1, uploads: {} };

function load(config) {
  try {
    const raw = fs.readFileSync(config.paths.state, 'utf8');
    const parsed = JSON.parse(raw);
    return { ...EMPTY, ...parsed, uploads: parsed.uploads || {} };
  } catch (err) {
    if (err.code === 'ENOENT') return { ...EMPTY, uploads: {} };
    throw new Error(`state file is corrupt (${config.paths.state}): ${err.message}`);
  }
}

function save(config, state) {
  fs.mkdirSync(path.dirname(config.paths.state), { recursive: true });
  const tmp = `${config.paths.state}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(state, null, 2));
  fs.renameSync(tmp, config.paths.state);
}

function hashFile(filePath) {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256');
    const stream = fs.createReadStream(filePath);
    stream.on('error', reject);
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('end', () => resolve(hash.digest('hex')));
  });
}

function record(config, key, entry) {
  const state = load(config);
  state.uploads[key] = { ...(state.uploads[key] || {}), ...entry };
  save(config, state);
  return state.uploads[key];
}

function get(config, key) {
  return load(config).uploads[key] || null;
}

function all(config) {
  return Object.entries(load(config).uploads).map(([key, value]) => ({ key, ...value }));
}

// Every publishAt already handed out, so the scheduler never double-books a slot.
function takenSlots(config) {
  return all(config)
    .filter((u) => u.publishAt && u.status !== 'failed')
    .map((u) => new Date(u.publishAt))
    .filter((d) => !Number.isNaN(d.getTime()));
}

module.exports = { load, save, hashFile, record, get, all, takenSlots };
