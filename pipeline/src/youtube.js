'use strict';

const fs = require('fs');
const { google } = require('googleapis');
const log = require('./logger');

const FATAL_REASONS = new Set([
  'quotaExceeded',
  'forbidden',
  'invalidVideoMetadata',
  'invalidTitle',
  'invalidDescription',
  'invalidTags',
  'invalidCategoryId',
  'invalidFilename',
  'mediaBodyRequired',
  'youtubeSignupRequired',
  'unauthorized',
  'uploadLimitExceeded',
  'invalidPublishAt'
]);

const RETRY_REASONS = new Set(['backendError', 'rateLimitExceeded', 'userRateLimitExceeded', 'internalServerError']);

function reasonOf(err) {
  return err?.errors?.[0]?.reason || err?.response?.data?.error?.errors?.[0]?.reason || null;
}

function isRetryable(err) {
  const reason = reasonOf(err);
  if (reason && FATAL_REASONS.has(reason)) return false;
  if (reason && RETRY_REASONS.has(reason)) return true;
  const status = err?.code || err?.response?.status;
  if (status === 429) return true;
  if (typeof status === 'number' && status >= 500) return true;
  return ['ECONNRESET', 'ETIMEDOUT', 'EPIPE', 'ENOTFOUND', 'EAI_AGAIN', 'ECONNABORTED'].includes(err?.code);
}

function describeError(err) {
  const reason = reasonOf(err);
  const message = err?.response?.data?.error?.message || err?.message || String(err);
  return reason ? `${message} (${reason})` : message;
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function withRetry(label, config, fn) {
  const { attempts, baseDelayMs } = config.retry;
  let lastError;
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      return await fn(attempt);
    } catch (err) {
      lastError = err;
      if (!isRetryable(err) || attempt === attempts) break;
      const delay = baseDelayMs * 2 ** (attempt - 1);
      log.warn(`${label} failed (${describeError(err)}) — retrying in ${Math.round(delay / 1000)}s`);
      await sleep(delay);
    }
  }
  throw lastError;
}

function client(auth) {
  return google.youtube({ version: 'v3', auth });
}

async function whoami(auth) {
  const res = await client(auth).channels.list({ part: ['snippet', 'statistics'], mine: true });
  const channel = res.data.items?.[0];
  if (!channel) throw new Error('this Google account has no YouTube channel');
  return {
    id: channel.id,
    title: channel.snippet?.title,
    handle: channel.snippet?.customUrl,
    videoCount: channel.statistics?.videoCount,
    subscriberCount: channel.statistics?.subscriberCount
  };
}

async function uploadVideo({ auth, filePath, meta, publishAt, config }) {
  const status = { privacyStatus: meta.privacyStatus, selfDeclaredMadeForKids: meta.madeForKids };
  if (publishAt) {
    // publishAt only works on a private video; YouTube flips it public at that time.
    status.privacyStatus = 'private';
    status.publishAt = new Date(publishAt).toISOString();
  }

  const totalBytes = fs.statSync(filePath).size;

  return withRetry('upload', config, async () => {
    let lastPercent = -10;
    const res = await client(auth).videos.insert(
      {
        part: ['snippet', 'status'],
        notifySubscribers: true,
        requestBody: {
          snippet: {
            title: meta.title,
            description: meta.description,
            tags: meta.tags,
            categoryId: meta.categoryId,
            defaultLanguage: meta.defaultLanguage,
            defaultAudioLanguage: meta.defaultLanguage
          },
          status
        },
        media: { body: fs.createReadStream(filePath) }
      },
      {
        onUploadProgress: (event) => {
          const percent = Math.floor((event.bytesRead / totalBytes) * 100);
          if (percent >= lastPercent + 25) {
            lastPercent = percent;
            log.info(`  uploading… ${Math.min(percent, 100)}%`);
          }
        }
      }
    );
    return res.data;
  });
}

// API projects that have not passed YouTube's audit get their uploads forced to
// private, so read the stored status back rather than trusting what we sent.
async function readStatus(auth, videoId) {
  const res = await client(auth).videos.list({ part: ['status'], id: [videoId] });
  return res.data.items?.[0]?.status || null;
}

async function setThumbnail({ auth, videoId, thumbnailPath, config }) {
  return withRetry('thumbnail', config, () =>
    client(auth).thumbnails.set({ videoId, media: { body: fs.createReadStream(thumbnailPath) } })
  );
}

async function addToPlaylist({ auth, videoId, playlistId, config }) {
  return withRetry('playlist', config, () =>
    client(auth).playlistItems.insert({
      part: ['snippet'],
      requestBody: {
        snippet: { playlistId, resourceId: { kind: 'youtube#video', videoId } }
      }
    })
  );
}

module.exports = { whoami, uploadVideo, readStatus, setThumbnail, addToPlaylist, describeError, isRetryable, reasonOf };
