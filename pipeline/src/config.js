'use strict';

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');

const DEFAULTS = {
  // Folders (relative paths are resolved against the pipeline/ directory)
  inboxDir: 'videos/inbox',
  uploadedDir: 'videos/uploaded',
  failedDir: 'videos/failed',

  credentials: {
    clientSecretFile: 'credentials/client_secret.json',
    tokenFile: 'credentials/token.json',
    // Loopback port used once, during `ytpipe auth`
    authPort: 5891
  },

  defaults: {
    // See README: unaudited API projects can only publish PRIVATE videos.
    privacyStatus: 'private',
    categoryId: '24', // Entertainment
    madeForKids: false,
    defaultLanguage: 'en',
    playlistId: null,
    titleSuffix: ' #shorts',
    tags: ['anime', 'animefacts', 'shorts', 'anime edit', 'weeb'],
    descriptionTemplate: [
      '{title}',
      '',
      '{description}',
      '',
      'New anime facts every day — subscribe so you do not miss the next one.',
      '',
      '#shorts #anime #animefacts'
    ].join('\n')
  },

  schedule: {
    // false = publish immediately with `privacyStatus`
    // true  = upload as private and let YouTube publish it at the next free slot
    enabled: false,
    timezone: 'Europe/Sofia',
    slots: ['10:00', '16:00', '20:00'],
    maxUploadsPerDay: 3,
    // Never schedule anything sooner than this many minutes from now
    minLeadMinutes: 20
  },

  validation: {
    requireVertical: true,
    minDurationSeconds: 5,
    maxDurationSeconds: 179, // over 3 min and YouTube stops treating it as a Short
    maxFileSizeMB: 256,
    requireAudio: true,
    // Warn (do not block) when the clip looks like it still has a TikTok tail card
    warnOnDarkTail: true
  },

  prepare: {
    enabled: false,
    trimEndSeconds: 0, // e.g. 2.5 to cut a trailing TikTok end card
    normalizeAudio: false // EBU R128 loudnorm pass
  },

  watch: {
    stableSeconds: 10, // file must stop growing this long before it is picked up
    pollIntervalMs: 2000,
    extensions: ['.mp4', '.mov', '.m4v', '.webm']
  },

  retry: {
    attempts: 5,
    baseDelayMs: 2000
  },

  quota: {
    // A default YouTube API project gets 10,000 units/day and an upload costs
    // ~1,600, so six uploads is the real ceiling. Stopping here gives a clear
    // message instead of an opaque 403 quotaExceeded halfway through a batch.
    uploadsPer24h: 6
  },

  stateFile: 'state/state.json'
};

function isPlainObject(v) {
  return v && typeof v === 'object' && !Array.isArray(v);
}

function deepMerge(base, override) {
  const out = Array.isArray(base) ? base.slice() : { ...base };
  for (const [key, value] of Object.entries(override || {})) {
    out[key] = isPlainObject(value) && isPlainObject(base[key]) ? deepMerge(base[key], value) : value;
  }
  return out;
}

function resolvePath(p) {
  return path.isAbsolute(p) ? p : path.join(ROOT, p);
}

let cached = null;

function loadConfig({ reload = false } = {}) {
  if (cached && !reload) return cached;

  const configPath = path.join(ROOT, 'config.json');
  let userConfig = {};
  if (fs.existsSync(configPath)) {
    try {
      userConfig = JSON.parse(fs.readFileSync(configPath, 'utf8'));
    } catch (err) {
      throw new Error(`config.json is not valid JSON: ${err.message}`);
    }
  }

  const config = deepMerge(DEFAULTS, userConfig);

  config.root = ROOT;
  config.paths = {
    inbox: resolvePath(config.inboxDir),
    uploaded: resolvePath(config.uploadedDir),
    failed: resolvePath(config.failedDir),
    clientSecret: resolvePath(config.credentials.clientSecretFile),
    token: resolvePath(config.credentials.tokenFile),
    state: resolvePath(config.stateFile)
  };

  cached = config;
  return config;
}

function ensureDirs(config) {
  for (const dir of [
    config.paths.inbox,
    config.paths.uploaded,
    config.paths.failed,
    path.dirname(config.paths.state),
    path.dirname(config.paths.token)
  ]) {
    fs.mkdirSync(dir, { recursive: true });
  }
}

module.exports = { loadConfig, ensureDirs, DEFAULTS, ROOT };
