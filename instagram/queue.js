// Shared posting logic used by both the terminal script (post.js) and the dashboard.
import fs from 'node:fs';
import path from 'node:path';
import { readCsv, writeCsv, readState, writeState, requireEnv, fromRoot, ROOT } from '../lib/files.js';
import { makeInstagramSafe } from '../lib/transcode.js';
import { loginType, createReelContainer, uploadLocalVideo, waitUntilReady, publish, publishingQuota } from './api.js';

export const QUEUE = 'data/posts.csv';
export const STATE = 'state/posted.json';
const COLUMNS = ['id', 'video_file', 'video_url', 'caption', 'hashtags', 'post_at', 'share_to_feed', 'thumb_offset_ms', 'cover_url'];

// "2026-12-05 18:30" is read as your computer's local time. Empty = post now.
export function dueTime(row) {
  return row.post_at ? new Date(row.post_at.replace(' ', 'T')) : new Date(0);
}

export function buildCaption(row) {
  const caption = [row.caption, row.hashtags].filter(Boolean).join('\n\n');
  const tags = (caption.match(/#[\p{L}\p{N}_]+/gu) || []).length;
  if (caption.length > 2200) throw new Error(`caption is ${caption.length} characters (Instagram max 2200)`);
  if (tags > 30) throw new Error(`${tags} hashtags (Instagram max 30)`);
  return caption;
}

function checkRow(row) {
  if (!row.id) throw new Error('row has no id');
  if (Number.isNaN(dueTime(row).getTime())) throw new Error(`post_at "${row.post_at}" is not a date like 2026-12-05 18:30`);
  if (!row.video_url && !row.video_file) throw new Error('needs video_file or video_url');
  if (!row.video_url) {
    if (loginType() === 'instagram') throw new Error('your token is an Instagram Login token: it cannot upload local files, so fill video_url with a public link to the clip');
    if (!fs.existsSync(fromRoot(row.video_file))) throw new Error(`file not found: ${row.video_file}`);
  }
  return buildCaption(row);
}

async function postRow(igUserId, row, caption, log) {
  const make = () => createReelContainer(igUserId, {
    caption,
    videoUrl: row.video_url || undefined,
    shareToFeed: row.share_to_feed?.toLowerCase() !== 'false',
    coverUrl: row.cover_url || undefined,
    thumbOffsetMs: row.thumb_offset_ms || undefined,
  });
  let file = row.video_url ? null : fromRoot(row.video_file);
  if (file) {
    // Convert first: Instagram accepts the result, and the smaller file uploads faster on a shaky connection.
    try {
      log(`  converting the clip to Instagram's Reels format ...`);
      file = await makeInstagramSafe(file);
      log(`  converted: ${path.relative(ROOT, file)} (${(fs.statSync(file).size / 1e6).toFixed(1)} MB)`);
    } catch (err) {
      log(`  could not convert (${err.message}); uploading the original`);
    }
  }
  const containerId = await make();
  if (file) {
    log(`  uploading ...`);
    await uploadLocalVideo(containerId, file);
  }
  await waitUntilReady(containerId);
  return publish(igUserId, containerId);
}

export async function runOnce({ dryRun = false, retryFailed = false, log = console.log } = {}) {
  const igUserId = requireEnv('IG_USER_ID');
  const state = readState(STATE);
  const rows = readCsv(QUEUE);
  const pending = rows.filter((r) => {
    const s = state[r.id]?.status;
    return s !== 'posted' && (s !== 'failed' || retryFailed);
  });
  const due = pending.filter((r) => dueTime(r) <= new Date());
  log(`queue: ${rows.length} rows, ${pending.length} not posted, ${due.length} due`);

  for (const row of dryRun ? pending : due) {
    let caption;
    try {
      caption = checkRow(row);
    } catch (err) {
      log(`✗ ${row.id}: ${err.message}`);
      if (!dryRun) {
        state[row.id] = { status: 'failed', error: err.message, at: new Date().toISOString() };
        writeState(STATE, state);
      }
      continue;
    }
    if (dryRun) {
      log(`✓ ${row.id}: ok, posts ${row.post_at || 'now'} (${caption.length} chars)`);
      continue;
    }

    const { used, limit } = await publishingQuota(igUserId);
    if (limit && used >= limit) {
      log(`Instagram limit reached (${used}/${limit} posts in 24 h). Remaining rows wait for the next run.`);
      break;
    }

    try {
      log(`→ posting ${row.id} ...`);
      state[row.id] = { status: 'posting', at: new Date().toISOString() };
      writeState(STATE, state);
      const { mediaId, permalink } = await postRow(igUserId, row, caption, log);
      state[row.id] = { status: 'posted', media_id: mediaId, permalink, at: new Date().toISOString() };
      log(`✓ ${row.id} posted ${permalink || mediaId}`);
    } catch (err) {
      state[row.id] = { status: 'failed', error: err.message, at: new Date().toISOString() };
      log(`✗ ${row.id}: ${err.message}`);
    }
    writeState(STATE, state);
  }
}

const writeQueue = (rows) => writeCsv(QUEUE, COLUMNS, rows);

const readQueue = () => (fs.existsSync(fromRoot(QUEUE)) ? readCsv(QUEUE) : []);

// Adds one row to posts.csv.
export function appendPost(row) {
  writeQueue([...readQueue(), row]);
}

// Removes a row from posts.csv (the clip file is kept; a posted Reel stays on Instagram).
export function removePost(id) {
  const state = readState(STATE);
  if (state[id]?.status === 'posting') throw new Error('This post is uploading right now. Wait until it finishes.');
  writeQueue(readQueue().filter((r) => r.id !== id));
  delete state[id];
  writeState(STATE, state);
}
