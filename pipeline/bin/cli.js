#!/usr/bin/env node
'use strict';

const fs = require('fs');
const path = require('path');

const { loadConfig, ensureDirs, ROOT } = require('../src/config');
const log = require('../src/logger');
const auth = require('../src/auth');
const youtube = require('../src/youtube');
const state = require('../src/state');
const probe = require('../src/probe');
const metadata = require('../src/metadata');
const schedule = require('../src/schedule');
const { runOnce, processFile, listInbox } = require('../src/processor');
const { startWatcher } = require('../src/watch');
const { formatInZone } = require('../src/tz');

const HELP = `
YouTube Shorts upload pipeline

  node bin/cli.js <command> [options]

Commands
  init                 Create config.json and the videos/ folders
  auth                 One-time Google sign-in (writes credentials/token.json)
  whoami               Show which channel the pipeline is signed in to
  check <file>         Validate a video and preview its metadata (no upload)
  run                  Upload everything sitting in the inbox, then exit
  watch                Stay running and upload each new file dropped in the inbox
  status               Recent uploads, failures and quota use
  slots                Preview the next scheduled publish times
  retry                Move failed videos back into the inbox

Options
  --dry-run            Validate and show what would be uploaded, upload nothing
  --force              Skip the "file stopped changing" wait in run
  --no-browser         Print the auth URL instead of opening a browser
  --limit <n>          status: how many rows to show (default 15)
`;

function parseArgs(argv) {
  const args = { _: [], flags: {} };
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token.startsWith('--')) {
      const key = token.slice(2);
      const next = argv[i + 1];
      if (next && !next.startsWith('--')) {
        args.flags[key] = next;
        i += 1;
      } else {
        args.flags[key] = true;
      }
    } else {
      args._.push(token);
    }
  }
  return args;
}

function cmdInit(config) {
  ensureDirs(config);
  const configPath = path.join(ROOT, 'config.json');
  if (!fs.existsSync(configPath)) {
    fs.copyFileSync(path.join(ROOT, 'config.example.json'), configPath);
    log.ok(`created ${configPath}`);
  } else {
    log.info('config.json already exists — left alone');
  }
  fs.mkdirSync(path.dirname(config.paths.clientSecret), { recursive: true });
  log.ok(`folders ready:\n    inbox    ${config.paths.inbox}\n    uploaded ${config.paths.uploaded}\n    failed   ${config.paths.failed}`);
  log.info(`next: put your OAuth client JSON at ${config.paths.clientSecret}, then run \`node bin/cli.js auth\``);
}

async function cmdAuth(config, args) {
  ensureDirs(config);
  await auth.authorize(config, { noBrowser: Boolean(args.flags['no-browser']) });
  log.ok(`token saved to ${config.paths.token}`);
  const me = await youtube.whoami(auth.getClient(config));
  log.ok(`signed in to ${me.title}${me.handle ? ` (${me.handle})` : ''} — ${me.videoCount} videos`);
}

async function cmdWhoami(config) {
  const me = await youtube.whoami(auth.getClient(config));
  log.plain(`channel: ${me.title}`);
  log.plain(`handle:  ${me.handle || '(none)'}`);
  log.plain(`id:      ${me.id}`);
  log.plain(`videos:  ${me.videoCount}   subscribers: ${me.subscriberCount}`);
}

async function cmdCheck(config, args) {
  const target = args._[0];
  if (!target) throw new Error('usage: check <file>');
  const filePath = path.resolve(target);
  if (!fs.existsSync(filePath)) throw new Error(`no such file: ${filePath}`);

  const { info, errors, warnings } = await probe.validate(filePath, config);
  const meta = metadata.build(filePath, config);

  log.plain(`\nfile:    ${path.basename(filePath)}`);
  if (info.probed) {
    log.plain(`video:   ${info.width}x${info.height} (${(info.width / info.height).toFixed(3)} aspect), ${info.duration.toFixed(1)}s`);
    log.plain(`streams: ${info.videoCodec}${info.hasAudio ? ` + ${info.audioCodec}` : ' (no audio)'}, ${info.sizeMB.toFixed(1)} MB`);
  }
  log.plain(`\ntitle:   ${meta.title}  [${meta.title.length}/${metadata.TITLE_MAX}]`);
  log.plain(`tags:    ${meta.tags.join(', ') || '(none)'}`);
  log.plain(`privacy: ${meta.privacyStatus}${meta.madeForKids ? ' (made for kids)' : ''}`);
  log.plain(`meta:    ${meta.sidecar ? path.basename(meta.sidecar) : 'from filename + defaults'}`);
  log.plain(`thumb:   ${meta.thumbnail ? path.basename(meta.thumbnail) : '(YouTube picks a frame)'}`);
  log.plain(`\ndescription:\n${meta.description.split('\n').map((l) => `  ${l}`).join('\n')}\n`);

  for (const warning of warnings) log.warn(warning);
  for (const error of errors) log.error(error);
  if (!errors.length) log.ok('ready to upload');
  else process.exitCode = 1;
}

async function cmdRun(config, args) {
  ensureDirs(config);
  const dryRun = Boolean(args.flags['dry-run']);
  const client = dryRun && !fs.existsSync(config.paths.token) ? null : auth.getClient(config);
  const results = await runOnce({ config, auth: client, dryRun, force: Boolean(args.flags.force) });
  if (results.processed) {
    log.ok(`done — ${results.uploaded} uploaded, ${results.failed} failed, ${results.skipped} skipped`);
  }
}

async function cmdWatch(config, args) {
  ensureDirs(config);
  const dryRun = Boolean(args.flags['dry-run']);
  const client = dryRun && !fs.existsSync(config.paths.token) ? null : auth.getClient(config);
  startWatcher({ config, auth: client, dryRun });
}

function cmdStatus(config, args) {
  const limit = Number(args.flags.limit || 15);
  const rows = state
    .all(config)
    .sort((a, b) => new Date(b.uploadedAt || b.failedAt || b.startedAt || 0) - new Date(a.uploadedAt || a.failedAt || a.startedAt || 0))
    .slice(0, limit);

  const inbox = listInbox(config).length;
  const used = schedule.uploadsInLast24h(config);
  log.plain(`inbox: ${inbox} waiting   |   API uploads in the last 24h: ${used}/${config.quota.uploadsPer24h}\n`);

  if (!rows.length) {
    log.info('nothing uploaded yet');
    return;
  }

  for (const row of rows) {
    const when = row.uploadedAt || row.failedAt || row.startedAt || '';
    const marker = row.status === 'uploaded' ? '✓' : row.status === 'failed' ? '✗' : '·';
    log.plain(`${marker} ${when.slice(0, 16).replace('T', ' ')}  ${(row.title || row.file || '').slice(0, 48).padEnd(48)} ${row.url || row.error || ''}`);
    if (row.status === 'uploaded' && row.publishAt) {
      log.plain(`    scheduled for ${formatInZone(new Date(row.publishAt), config.schedule.timezone)} (${config.schedule.timezone})`);
    }
  }
}

function cmdSlots(config) {
  if (!config.schedule.enabled) {
    log.warn('schedule.enabled is false — uploads publish immediately as ' + config.defaults.privacyStatus);
  }
  const taken = state.takenSlots(config);
  log.plain(`timezone: ${config.schedule.timezone}   slots: ${config.schedule.slots.join(', ')}   max/day: ${config.schedule.maxUploadsPerDay}\n`);
  for (let i = 0; i < 6; i += 1) {
    const next = schedule.nextSlot(config, { taken });
    log.plain(`  ${formatInZone(next, config.schedule.timezone)}`);
    taken.push(next);
  }
}

function cmdRetry(config) {
  if (!fs.existsSync(config.paths.failed)) {
    log.info('no failed folder');
    return;
  }
  const files = fs
    .readdirSync(config.paths.failed)
    .map((name) => path.join(config.paths.failed, name))
    .filter((p) => fs.statSync(p).isFile());

  if (!files.length) {
    log.info('nothing to retry');
    return;
  }

  const store = state.load(config);
  for (const [key, entry] of Object.entries(store.uploads)) {
    if (entry.status === 'failed') delete store.uploads[key];
  }
  state.save(config, store);

  for (const file of files) {
    fs.renameSync(file, path.join(config.paths.inbox, path.basename(file)));
  }
  log.ok(`moved ${files.length} file(s) back to the inbox — run \`node bin/cli.js run\``);
}

async function main() {
  const argv = process.argv.slice(2);
  const command = argv[0];
  const args = parseArgs(argv.slice(1));

  if (!command || command === 'help' || args.flags.help) {
    log.plain(HELP);
    return;
  }

  const config = loadConfig();

  switch (command) {
    case 'init': return cmdInit(config);
    case 'auth': return cmdAuth(config, args);
    case 'whoami': return cmdWhoami(config);
    case 'check': return cmdCheck(config, args);
    case 'run': return cmdRun(config, args);
    case 'watch': return cmdWatch(config, args);
    case 'status': return cmdStatus(config, args);
    case 'slots': return cmdSlots(config);
    case 'retry': return cmdRetry(config);
    case 'upload': {
      const target = args._[0];
      if (!target) throw new Error('usage: upload <file>');
      ensureDirs(config);
      return processFile(path.resolve(target), {
        config,
        auth: auth.getClient(config),
        dryRun: Boolean(args.flags['dry-run'])
      });
    }
    default:
      log.error(`unknown command "${command}"`);
      log.plain(HELP);
      process.exitCode = 1;
  }
}

main().catch((err) => {
  log.error(err.message);
  if (process.env.DEBUG) console.error(err);
  process.exitCode = 1;
});
