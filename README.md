# AI influencer automation (JavaScript)

Two scripts:

1. **Instagram auto-posting**: posts each clip in `data/posts.csv` as a Reel, with caption and hashtags, at its scheduled time.
2. **Veo clip generation in Google Flow**: types each prompt from `data/video-jobs.csv` into your Flow project, waits, and downloads the clips to `output/clips/`. Claude can write the prompts from a short scene description.

## Setup (once)

1. Install [Node.js 20+](https://nodejs.org) and Google Chrome.
2. In this folder: `npm install`
3. Copy `.env.example` to `.env` and fill it in (steps below).

## Dashboard (no terminal)

Run `npm run dashboard` (or double-click **Start Dashboard.bat**). The **AI Influencer Studio** opens at http://localhost:3000 with two tabs:

1. **Generate video**: write a prompt (or a short idea and press *Write with Claude*), optionally add a start image, press **Generate video**. Flow makes the clip; it appears in the list with **Use for post →**.
2. **Post to Instagram**: drop a clip (or use one from tab 1), write a caption (or leave it empty for Claude), then **Post now** or **Schedule post**.

Keep the dashboard window open while it runs; close it (or Ctrl + C) to stop.

**Flow setup, once:** in tab 1 press **Open Flow Chrome**, sign in to Google in that window and keep it open. In the Flow project, open the agent's settings (gear icon in the right panel) and set **Confirm before generating: Never** and **Video defaults: 9:16, 1 output**.

## 1. Instagram posting

### Get the token (Meta's rules)

Instagram has no simple "API key". You need:

- An Instagram **professional** account (Business or Creator).
- A Meta developer app at developers.facebook.com with the Instagram API and the `instagram_business_content_publish` permission.
- A **long-lived access token** for your account from that app.

Two kinds of token exist; the script detects which one you have:

| Token starts with | Login type | Clip source |
|---|---|---|
| `IGAA...` | Instagram Login (no Facebook Page needed) | Needs a **public link** in `video_url` |
| `EAA...` | Unified login (new Meta apps, needs a business portfolio) or Facebook Login (Facebook Page) | Can upload the **local file** in `video_file` |

Put the token in `.env` as `IG_ACCESS_TOKEN`, then run:

```
npm run ig:whoami
```

It prints your `IG_USER_ID`; put that in `.env` too. Instagram Login tokens expire after 60 days: `npm run ig:refresh-token` gives you a new one.

### Fill the queue: `data/posts.csv`

| Column | Example | Notes |
|---|---|---|
| id | post-001 | Unique per row |
| video_file | output/clips/job-001_1.mp4 | Local file (EAA tokens only) |
| video_url | https://.../clip.mp4 | Public link (needed for IGAA tokens) |
| caption | Monday mood ☕ | |
| hashtags | #desi #chai | Added under the caption; max 30 |
| post_at | 2026-12-05 18:30 | Your computer's local time. Empty = post now |
| share_to_feed | true | Also show the Reel in the main grid |
| thumb_offset_ms | 1500 | Optional: cover frame position |
| cover_url | | Optional: public link to a cover image |

Clips: MP4 (H.264 + AAC), vertical 9:16, 1080×1920 recommended.

### Run

```
npm run ig:check   # validate every row, post nothing
npm run ig:post    # post everything due now, then stop
npm run ig:watch   # keep running; posts each row when its time comes
```

Results go to `state/posted.json` (post link or error per row). Posted rows are never posted twice. Failed rows are skipped next time unless you add `--retry-failed`. The script checks Instagram's 24-hour publishing limit before each post.

## 2. Veo clips in Google Flow

Google has no API for Flow, so this script drives the Flow website in your own Chrome. It spends your Google AI plan's Flow credits.

**Account risk:** automating Flow may break Google's terms, and Google can change the page at any time. If Google shows a sign-in or verification screen, the script stops and you handle it yourself.

### First time

1. `npm run flow:chrome` opens Chrome with its own profile. Sign in to Google there.
2. In that window, open Flow, create a project, and set the model (e.g. Veo 3.1 Fast), **9:16** and the number of outputs by hand.
3. Copy the project's URL into `.env` as `FLOW_PROJECT_URL`.
4. Keep that Chrome window open whenever you run the Flow scripts.

### Fill the jobs: `data/video-jobs.csv`

| Column | Notes |
|---|---|
| id | Unique; also the clip file name (`job-001_1.mp4`) |
| character | Name of a sheet in `data/characters/` (without `.md`) |
| prompt | Full Veo prompt. If empty, Claude writes one from `scene` |
| scene | Short description of what happens (used when `prompt` is empty) |
| start_frame | Optional image (e.g. the character's face) to start the video from |
| outputs | How many clips Flow makes per prompt (match your project setting) |

Claude prompt writing needs `ANTHROPIC_API_KEY` in `.env`.

### Run

```
npm run flow:test       # types the first prompt into Flow, does not generate (no credits)
npm run flow:generate   # generates and downloads clips to output/clips/
npm run flow:inspect    # lists Flow's buttons/fields if a step stops working
```

Results and prompts go to `state/video-jobs.json`. Per run it does at most `FLOW_MAX_JOBS_PER_RUN` jobs, waiting `FLOW_DELAY_BETWEEN_JOBS_SEC` between them.

If Flow's page changes and a step fails, run `npm run flow:inspect` and update the matching line in `veo-flow/flow-page.js` (all page-specific selectors are at the top of that file).

## Connecting the two

Add each downloaded clip (`output/clips/job-001_1.mp4`) as a row in `data/posts.csv` with its caption and time.
