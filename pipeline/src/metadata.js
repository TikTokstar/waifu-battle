'use strict';

const fs = require('fs');
const path = require('path');

// Metadata for a video comes from, in order of priority:
//   1. <name>.json  — full control: { title, description, tags, playlistId, ... }
//   2. <name>.txt   — first line is the title, the rest is the description
//   3. the filename — "tsukumo-yuki-strongest.mp4" -> "Tsukumo Yuki Strongest"
//
// Whatever is missing falls back to config.defaults.

const TITLE_MAX = 100;
const DESCRIPTION_MAX = 5000;
const TAGS_TOTAL_MAX = 500;

function titleFromFilename(filePath) {
  const base = path.basename(filePath, path.extname(filePath));
  const cleaned = base
    .replace(/[_\-.]+/g, ' ')
    .replace(/\b\d{8,}\b/g, ' ') // strip export timestamps
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) return 'Anime Facts';
  return cleaned.replace(/\b\w/g, (c) => c.toUpperCase());
}

function readSidecar(filePath) {
  const withoutExt = filePath.slice(0, -path.extname(filePath).length);

  const jsonPath = `${withoutExt}.json`;
  if (fs.existsSync(jsonPath)) {
    try {
      return { source: jsonPath, data: JSON.parse(fs.readFileSync(jsonPath, 'utf8')) };
    } catch (err) {
      throw new Error(`sidecar ${path.basename(jsonPath)} is not valid JSON: ${err.message}`);
    }
  }

  const txtPath = `${withoutExt}.txt`;
  if (fs.existsSync(txtPath)) {
    const lines = fs.readFileSync(txtPath, 'utf8').split(/\r?\n/);
    const title = (lines.shift() || '').trim();
    const description = lines.join('\n').trim();
    return { source: txtPath, data: { title: title || undefined, description: description || undefined } };
  }

  return { source: null, data: {} };
}

function sidecarPaths(filePath) {
  const withoutExt = filePath.slice(0, -path.extname(filePath).length);
  return ['.json', '.txt', '.jpg', '.jpeg', '.png']
    .map((ext) => `${withoutExt}${ext}`)
    .filter((p) => fs.existsSync(p));
}

function thumbnailFor(filePath) {
  const withoutExt = filePath.slice(0, -path.extname(filePath).length);
  return ['.jpg', '.jpeg', '.png'].map((ext) => `${withoutExt}${ext}`).find((p) => fs.existsSync(p)) || null;
}

function render(template, vars) {
  return template.replace(/\{(\w+)\}/g, (match, key) => (vars[key] !== undefined ? String(vars[key]) : match));
}

// YouTube rejects < and > anywhere in the title or description.
function sanitize(text) {
  return String(text || '').replace(/[<>]/g, '');
}

function clampTags(tags) {
  const out = [];
  let total = 0;
  for (const rawTag of tags) {
    const tag = String(rawTag).trim();
    if (!tag || out.includes(tag)) continue;
    // YouTube counts a quoted length for tags containing spaces
    const cost = tag.includes(' ') ? tag.length + 2 : tag.length;
    if (total + cost + out.length > TAGS_TOTAL_MAX) break;
    out.push(tag);
    total += cost;
  }
  return out;
}

function build(filePath, config) {
  const defaults = config.defaults;
  const { source, data } = readSidecar(filePath);

  const baseTitle = sanitize(data.title || titleFromFilename(filePath)).trim();
  const suffix = data.titleSuffix !== undefined ? data.titleSuffix : defaults.titleSuffix || '';

  let title = baseTitle;
  if (suffix && !title.toLowerCase().includes(suffix.trim().toLowerCase())) {
    title = `${title}${suffix}`;
  }
  if (title.length > TITLE_MAX) {
    const room = TITLE_MAX - suffix.length;
    title = `${baseTitle.slice(0, Math.max(0, room)).trim()}${suffix}`;
  }

  const tags = clampTags([...(data.tags || []), ...(defaults.tags || [])]);

  const template = data.descriptionTemplate || defaults.descriptionTemplate || '{title}\n\n{description}';
  let description = sanitize(
    render(template, {
      title: baseTitle,
      description: sanitize(data.description || ''),
      tags: tags.map((t) => `#${t.replace(/\s+/g, '')}`).join(' '),
      date: new Date().toISOString().slice(0, 10)
    })
  )
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  if (description.length > DESCRIPTION_MAX) description = description.slice(0, DESCRIPTION_MAX);

  return {
    sidecar: source,
    title,
    description,
    tags,
    categoryId: String(data.categoryId || defaults.categoryId),
    defaultLanguage: data.defaultLanguage || defaults.defaultLanguage,
    privacyStatus: data.privacyStatus || defaults.privacyStatus,
    madeForKids: data.madeForKids !== undefined ? Boolean(data.madeForKids) : Boolean(defaults.madeForKids),
    playlistId: data.playlistId !== undefined ? data.playlistId : defaults.playlistId,
    publishAt: data.publishAt || null, // explicit override, ISO 8601
    skipSchedule: Boolean(data.publishNow),
    thumbnail: thumbnailFor(filePath)
  };
}

module.exports = { build, titleFromFilename, sidecarPaths, thumbnailFor, TITLE_MAX, DESCRIPTION_MAX };
