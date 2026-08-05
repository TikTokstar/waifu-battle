# YouTube Shorts upload pipeline

You make the videos, this uploads them. Drop a finished vertical clip into
`pipeline/videos/inbox/` and it gets validated, given a title/description/tags,
uploaded to your channel, optionally scheduled, and filed away — no browser, no
YouTube Studio.

```
videos/inbox/my-clip.mp4  ──▶  validate  ──▶  metadata  ──▶  upload  ──▶  videos/uploaded/
       (+ my-clip.json)          │                                          state/state.json
                                 └── rejected ──▶ videos/failed/
```

---

## 1. Google Cloud setup (once, ~10 minutes)

1. Go to <https://console.cloud.google.com/> and create a project (e.g. `yt-shorts-pipeline`).
2. **APIs & Services → Library →** enable **YouTube Data API v3**.
3. **APIs & Services → OAuth consent screen**
   - User type: **External**
   - Fill in app name / your email
   - **Add yourself as a Test user**
   - When it works, come back and press **Publish app** (set Publishing status to
     *In production*). While the app is in *Testing*, Google expires your refresh
     token after 7 days and you have to re-run `auth` every week.
4. **APIs & Services → Credentials → Create credentials → OAuth client ID**
   - Application type: **Desktop app**
   - Download the JSON, save it as `pipeline/credentials/client_secret.json`

Then:

```bash
cd pipeline
npm install
node bin/cli.js init      # creates config.json + the videos/ folders
node bin/cli.js auth      # opens a browser, sign in with the channel's Google account
node bin/cli.js whoami    # confirms which channel you are pointed at
```

`auth` writes `credentials/token.json`. Both credential files and everything under
`videos/` and `state/` are gitignored — never commit them.

### Read this before you expect public uploads

Two limits come from YouTube, not from this code:

- **Uploads from an un-audited API project are forced to `private`.** Until your
  project passes [YouTube's API compliance audit](https://support.google.com/youtube/contact/yt_api_form),
  anything the API uploads stays private and `publishAt` scheduling is ignored.
  You flip each video to Public in YouTube Studio yourself (the upload, title,
  description, tags and thumbnail are already done — it is two clicks). The
  pipeline detects this and tells you when it happens. Request the audit from the
  link above if you want fully hands-off publishing; it is free.
- **Quota.** A fresh project gets 10,000 units/day and one upload costs ~1,600 —
  so **6 uploads/day**. `quota.uploadsPer24h` in `config.json` stops the run with a
  clear message instead of letting you hit an opaque `quotaExceeded` 403. You can
  request more quota in the Cloud Console.

---

## 2. Daily workflow

```bash
# one-off: upload whatever is in the inbox, then exit
node bin/cli.js run

# or leave it running — every new file in the inbox gets uploaded automatically
node bin/cli.js watch
```

Check something before it goes anywhere:

```bash
node bin/cli.js check videos/inbox/tsukumo-yuki.mp4   # validation + metadata preview
node bin/cli.js run --dry-run                         # full run, uploads nothing
```

| Command | What it does |
| --- | --- |
| `init` | Create `config.json` and the `videos/` folders |
| `auth` | One-time Google sign-in |
| `whoami` | Show the signed-in channel |
| `check <file>` | Validate + preview title/description/tags, no upload |
| `run` | Upload everything in the inbox, then exit |
| `watch` | Stay running, upload each new file dropped in the inbox |
| `upload <file>` | Upload one specific file from anywhere on disk |
| `status` | Recent uploads, failures, quota used in the last 24h |
| `slots` | Preview the next scheduled publish times |
| `retry` | Move failed videos back to the inbox and clear their failure |

Flags: `--dry-run`, `--force` (skip the "file stopped changing" wait), `--no-browser`, `--limit <n>`.

---

## 3. Giving a video its metadata

With no sidecar, the title comes from the filename:
`tsukumo_yuki_strongest_20260805.mp4` → **"Tsukumo Yuki Strongest #shorts"**, and the
description/tags come from `config.json`. That is enough to be fully hands-off.

For real titles, drop a sidecar file next to the video with the same base name.

**`my-clip.json`** — full control:

```json
{
  "title": "Why Tsukumo Yuki Is Stronger Than You Think",
  "description": "One of only four special grade sorcerers.",
  "tags": ["jujutsu kaisen", "tsukumo yuki", "jjk"],
  "privacyStatus": "public",
  "playlistId": "PLxxxxxxxx",
  "publishAt": "2026-08-09T18:00:00Z",
  "publishNow": false,
  "madeForKids": false
}
```

**`my-clip.txt`** — the quick version: first line is the title, everything after
it is the description.

**`my-clip.jpg` / `.png`** — used as a custom thumbnail (needs a phone-verified
channel; if YouTube rejects it the upload still succeeds).

Config defaults fill in whatever a sidecar leaves out. Titles are trimmed to 100
characters, tags to YouTube's 500-character budget, and `<`/`>` are stripped
because the API rejects them.

---

## 4. Scheduling

Set `schedule.enabled: true` in `config.json` and each upload is handed the next
free slot instead of publishing on arrival:

```json
"schedule": {
  "enabled": true,
  "timezone": "Europe/Sofia",
  "slots": ["10:00", "16:00", "20:00"],
  "maxUploadsPerDay": 3,
  "minLeadMinutes": 20
}
```

Batch out ten clips on Sunday and they space themselves over the following days,
three a day at 10:00/16:00/20:00 your time. `node bin/cli.js slots` shows where
the next ones will land. A slot is reserved in `state/state.json` before the
upload starts, so a crash mid-batch never double-books. Per-video overrides:
`"publishAt"` for an exact time, `"publishNow": true` to jump the queue.

Requires the API audit above — otherwise YouTube ignores `publishAt` and the
video stays private (the pipeline warns when it sees that happen).

---

## 5. Validation, and what it catches on TikTok-sourced clips

Every file is checked before upload (needs `ffmpeg`/`ffprobe` on PATH; without it
only the file size is checked and you get a warning):

- **Rejected**: not portrait, longer than `maxDurationSeconds` (179s — past that
  YouTube stops filing it as a Short), shorter than 5s, no audio track, oversized.
- **Warned**: under 1080p, and *"the last frame is almost black"* — which on the
  reference clip is the `@factframe18` TikTok end card.

Two things about reposting TikToks that no uploader can fix for you: a visible
TikTok watermark and an end card are what YouTube's reused-content review looks
for, and they block Shorts monetisation. If your own exports still have them,
turn on the trim pass:

```json
"prepare": { "enabled": true, "trimEndSeconds": 2.5, "normalizeAudio": true }
```

That cuts the tail card with ffmpeg before uploading (the original file is never
modified) and optionally normalises loudness to -14 LUFS. Better still: export
without the watermark from your editor, at 1080x1920.

---

## 6. Keeping it running

`watch` is a normal foreground process. To have it run by itself:

**Windows (Task Scheduler)** — create a task, trigger *At log on*, action:
`node`, arguments `bin\cli.js watch`, start in `C:\path\to\waifu-battle\pipeline`.

**Linux/macOS (pm2)**

```bash
npm install -g pm2
pm2 start bin/cli.js --name yt-pipeline -- watch
pm2 save && pm2 startup
```

**Or just cron / Task Scheduler on a timer** with `run` instead of `watch` — it
picks up whatever is in the inbox and exits:

```
*/30 * * * * cd /path/to/waifu-battle/pipeline && /usr/bin/node bin/cli.js run >> pipeline.log 2>&1
```

---

## 7. How duplicates and failures are handled

- Every file is hashed (SHA-256) before upload, and the hash is the key in
  `state/state.json`. Re-dropping the same video under a different name is
  detected and skipped — you cannot accidentally double-upload.
- Uploaded files move to `videos/uploaded/`, rejected ones to `videos/failed/`
  along with their sidecars. `node bin/cli.js retry` sends the failed ones back.
- Transient errors (5xx, 429, dropped connections) retry 5 times with exponential
  backoff. Permanent ones (bad metadata, quota, auth) fail immediately with the
  API's reason instead of burning retries.
- A file still being written by your editor is left alone until it has stopped
  changing for `watch.stableSeconds` (10s).

## Troubleshooting

| Symptom | Cause |
| --- | --- |
| `not authorized yet` | Run `node bin/cli.js auth` |
| Re-authorizing every 7 days | OAuth consent screen is still in *Testing* — publish it |
| Video uploads but stays private | Un-audited API project — see section 1 |
| `quotaExceeded` | 10,000 units/day = 6 uploads; wait or request more quota |
| `The user is not enabled for video uploads` | The Google account has no YouTube channel, or it is not verified |
| Thumbnail rejected | Channel needs phone verification; the video itself is fine |
| Duration/aspect checks skipped | `ffmpeg` is not on PATH |
