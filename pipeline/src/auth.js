'use strict';

const fs = require('fs');
const http = require('http');
const path = require('path');
const { URL } = require('url');
const { exec } = require('child_process');
const { google } = require('googleapis');
const log = require('./logger');

const SCOPES = [
  'https://www.googleapis.com/auth/youtube.upload',
  'https://www.googleapis.com/auth/youtube'
];

function readClientSecret(config) {
  const file = config.paths.clientSecret;
  if (!fs.existsSync(file)) {
    throw new Error(
      `missing OAuth client file at ${file}\n` +
        '  Create one in Google Cloud Console → APIs & Services → Credentials →\n' +
        '  "Create credentials" → "OAuth client ID" → Application type: Desktop app,\n' +
        '  then download the JSON and save it to that path.'
    );
  }
  const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
  const creds = parsed.installed || parsed.web;
  if (!creds || !creds.client_id || !creds.client_secret) {
    throw new Error(`${file} does not look like an OAuth client JSON (no "installed"/"web" section)`);
  }
  return creds;
}

function makeOAuthClient(config) {
  const creds = readClientSecret(config);
  const redirectUri = `http://localhost:${config.credentials.authPort}/callback`;
  return new google.auth.OAuth2(creds.client_id, creds.client_secret, redirectUri);
}

function saveToken(config, tokens) {
  fs.mkdirSync(path.dirname(config.paths.token), { recursive: true });
  const existing = fs.existsSync(config.paths.token)
    ? JSON.parse(fs.readFileSync(config.paths.token, 'utf8'))
    : {};
  // A refresh is only handed a new access token; keep the refresh token we have.
  const merged = { ...existing, ...tokens };
  fs.writeFileSync(config.paths.token, JSON.stringify(merged, null, 2), { mode: 0o600 });
}

function openBrowser(url) {
  const cmd =
    process.platform === 'win32'
      ? `start "" "${url}"`
      : process.platform === 'darwin'
        ? `open "${url}"`
        : `xdg-open "${url}"`;
  exec(cmd, () => {});
}

// One-time interactive consent. Writes credentials/token.json.
async function authorize(config, { noBrowser = false } = {}) {
  const client = makeOAuthClient(config);
  const authUrl = client.generateAuthUrl({
    access_type: 'offline',
    prompt: 'consent', // force a refresh_token even on re-auth
    scope: SCOPES
  });

  log.info('Open this URL and grant access to the Google account that owns the channel:');
  log.plain(`\n${authUrl}\n`);
  if (!noBrowser) openBrowser(authUrl);

  const code = await new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      const url = new URL(req.url, `http://localhost:${config.credentials.authPort}`);
      if (url.pathname !== '/callback') {
        res.writeHead(404).end();
        return;
      }
      const error = url.searchParams.get('error');
      const received = url.searchParams.get('code');
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(
        `<body style="font:16px system-ui;padding:40px">${
          received ? 'Authorized. You can close this tab and go back to the terminal.' : `Authorization failed: ${error}`
        }</body>`
      );
      server.close();
      if (received) resolve(received);
      else reject(new Error(`authorization denied: ${error || 'no code returned'}`));
    });

    server.on('error', (err) => {
      reject(
        err.code === 'EADDRINUSE'
          ? new Error(`port ${config.credentials.authPort} is busy — change credentials.authPort in config.json`)
          : err
      );
    });
    server.listen(config.credentials.authPort, '127.0.0.1');

    setTimeout(() => {
      server.close();
      reject(new Error('timed out waiting for the browser redirect (5 minutes)'));
    }, 5 * 60 * 1000).unref();
  });

  const { tokens } = await client.getToken(code);
  if (!tokens.refresh_token) {
    throw new Error(
      'Google did not return a refresh token. Revoke the app at https://myaccount.google.com/permissions and run `auth` again.'
    );
  }
  saveToken(config, tokens);
  return tokens;
}

// Authenticated client for every other command.
function getClient(config) {
  if (!fs.existsSync(config.paths.token)) {
    throw new Error('not authorized yet — run `node bin/cli.js auth` first');
  }
  const client = makeOAuthClient(config);
  client.setCredentials(JSON.parse(fs.readFileSync(config.paths.token, 'utf8')));
  client.on('tokens', (tokens) => saveToken(config, tokens));
  return client;
}

module.exports = { authorize, getClient, SCOPES, readClientSecret };
