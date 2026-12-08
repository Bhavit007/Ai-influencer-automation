// Local dashboard: upload a clip, write the caption, press Post (or schedule it).
// Start it by double-clicking "Start Dashboard.bat" (or `npm run dashboard`), then open http://localhost:3000
// Runs only on this computer (127.0.0.1); your token never leaves it except to Instagram.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { exec } from 'node:child_process';
import { fromRoot, readCsv, readState, writeState } from '../lib/files.js';
import { QUEUE, STATE, runOnce, appendPost, removePost, buildCaption } from '../instagram/queue.js';
import { writeCaption } from '../instagram/caption-writer.js';
import { listJobs, addJob, removeJob, resetJob, runJobs, STATE as FLOW_STATE } from '../veo-flow/runner.js';
import { openChrome, chromeIsOpen } from '../veo-flow/chrome.js';
import { writePrompt } from '../veo-flow/prompt-writer.js';

const PORT = Number(process.env.DASHBOARD_PORT || 3000);
const CLIPS = fromRoot('output/clips');
fs.mkdirSync(CLIPS, { recursive: true });

// ---- posting runner: one run at a time, plus a check every minute for scheduled posts ----
let busy = false;
const logs = [];
const log = (m) => {
  const line = `${new Date().toLocaleTimeString()}  ${m}`;
  console.log(line);
  logs.push(line);
  if (logs.length > 100) logs.shift();
};
async function run(opts = {}) {
  if (busy) return;
  busy = true;
  try {
    await runOnce({ ...opts, log });
  } catch (err) {
    log(`Run failed: ${err.message}`);
  } finally {
    busy = false;
  }
}
setInterval(run, 60_000);

// ---- Flow video runner: one batch at a time ----
let flowBusy = false;
async function runFlow(opts = {}) {
  if (flowBusy) return;
  flowBusy = true;
  try {
    await runJobs({ ...opts, log: (m) => log(`[video] ${m}`) });
  } catch (err) {
    log(`[video] Run failed: ${err.message}`);
  } finally {
    flowBusy = false;
  }
  // Videos added while this batch was running get their turn now.
  if (!opts.dryRun && !opts.only && listJobs().some((j) => j.status === 'queued')) setTimeout(runFlow, 1000);
}
// A video left "generating" when the dashboard was closed can't finish any more: mark it failed so it can be retried.
{
  const st = readState(FLOW_STATE);
  for (const [id, v] of Object.entries(st)) if (v.status === 'generating') st[id] = { ...v, status: 'failed', error: 'Interrupted (dashboard was closed). Press Retry.' };
  writeState(FLOW_STATE, st);
}

// ---- helpers ----
const send = (res, code, body, type = 'application/json') => {
  res.writeHead(code, { 'Content-Type': type });
  res.end(type === 'application/json' ? JSON.stringify(body) : body);
};
const readJson = (req) =>
  new Promise((resolve, reject) => {
    let data = '';
    req.on('data', (c) => (data += c));
    req.on('end', () => {
      try { resolve(JSON.parse(data || '{}')); } catch (e) { reject(e); }
    });
  });

function queueView() {
  const state = readState(STATE);
  const rows = fs.existsSync(fromRoot(QUEUE)) ? readCsv(QUEUE) : [];
  return rows.reverse().map((r) => {
    const s = state[r.id] || {};
    const status = s.status || (r.post_at && new Date(r.post_at.replace(' ', 'T')) > new Date() ? 'scheduled' : 'waiting');
    return { id: r.id, file: r.video_file, url: r.video_url, caption: r.caption, hashtags: r.hashtags, post_at: r.post_at, status, permalink: s.permalink, error: s.error };
  });
}

// ---- routes ----
const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://localhost:${PORT}`);
  try {
    if (req.method === 'GET' && url.pathname === '/') {
      return send(res, 200, fs.readFileSync(fromRoot('dashboard/index.html')), 'text/html; charset=utf-8');
    }

    if (req.method === 'GET' && url.pathname === '/api/queue') {
      return send(res, 200, { rows: queueView(), busy, logs, ready: Boolean(process.env.IG_ACCESS_TOKEN && process.env.IG_USER_ID), claude: Boolean(process.env.ANTHROPIC_API_KEY) });
    }

    // Raw file upload: the browser sends the video bytes as the body, the name in a header.
    if (req.method === 'POST' && url.pathname === '/api/upload') {
      const original = decodeURIComponent(req.headers['x-filename'] || 'clip.mp4');
      const name = `${Date.now()}_${path.basename(original).replace(/[^\w.-]/g, '_')}`;
      const folder = url.searchParams.get('kind') === 'image' ? 'data/frames' : 'output/clips';
      fs.mkdirSync(fromRoot(folder), { recursive: true });
      const out = fs.createWriteStream(path.join(fromRoot(folder), name));
      req.pipe(out);
      out.on('finish', () => send(res, 200, { file: `${folder}/${name}` }));
      out.on('error', (err) => send(res, 500, { error: err.message }));
      return;
    }

    if (req.method === 'POST' && url.pathname === '/api/posts') {
      const b = await readJson(req);
      if (!b.file) return send(res, 400, { error: 'Add a clip first.' });
      const row = {
        id: `post-${Date.now()}`,
        video_file: b.file,
        caption: b.caption || '',
        hashtags: b.hashtags || '',
        post_at: b.post_at ? b.post_at.replace('T', ' ') : '',
        share_to_feed: 'true',
      };
      buildCaption(row); // throws if too long / too many hashtags
      appendPost(row);
      log(`added ${row.id} (${row.post_at ? `scheduled ${row.post_at}` : 'post now'})`);
      if (!row.post_at) run();
      return send(res, 200, { id: row.id });
    }

    // Claude writes a caption + hashtags from a frame of the clip (sent by the browser) and an optional note.
    if (req.method === 'POST' && url.pathname === '/api/caption') {
      const b = await readJson(req);
      if (!process.env.ANTHROPIC_API_KEY) return send(res, 400, { error: 'Add ANTHROPIC_API_KEY to .env to let Claude write captions.' });
      const out = await writeCaption({ imageBase64: b.image, note: b.note });
      log('Claude wrote a caption');
      return send(res, 200, out);
    }

    if (req.method === 'POST' && url.pathname === '/api/delete') {
      const { id } = await readJson(req);
      removePost(id);
      log(`removed ${id} from the queue`);
      return send(res, 200, { ok: true });
    }

    if (req.method === 'POST' && url.pathname === '/api/retry') {
      const { id } = await readJson(req);
      const state = readState(STATE);
      delete state[id];
      writeState(STATE, state);
      log(`retrying ${id}`);
      run();
      return send(res, 200, { ok: true });
    }

    // ---- Flow (Veo) video generation ----
    if (req.method === 'GET' && url.pathname === '/api/flow') {
      const characters = fs.existsSync(fromRoot('data/characters'))
        ? fs.readdirSync(fromRoot('data/characters')).filter((f) => f.endsWith('.md')).map((f) => f.slice(0, -3))
        : [];
      return send(res, 200, {
        jobs: listJobs().reverse(),
        busy: flowBusy,
        chrome: await chromeIsOpen(),
        project: Boolean(process.env.FLOW_PROJECT_URL),
        claude: Boolean(process.env.ANTHROPIC_API_KEY),
        characters,
      });
    }
    if (req.method === 'POST' && url.pathname === '/api/flow/chrome') {
      openChrome();
      return send(res, 200, { ok: true });
    }
    if (req.method === 'POST' && url.pathname === '/api/flow/prompt') {
      const b = await readJson(req);
      if (!process.env.ANTHROPIC_API_KEY) return send(res, 400, { error: 'Add ANTHROPIC_API_KEY to .env to use Claude.' });
      return send(res, 200, { prompt: await writePrompt(b.character, b.idea) });
    }
    if (req.method === 'POST' && url.pathname === '/api/flow/jobs') {
      const b = await readJson(req);
      if (!b.prompt?.trim()) return send(res, 400, { error: 'Write a prompt first.' });
      const id = addJob({ prompt: b.prompt.trim(), character: b.character || '', start_frame: b.start_frame || '' });
      if (b.test) {
        // Test: type the prompt into Flow without generating, then forget the job (no credits used).
        if (flowBusy) { removeJob(id); return send(res, 409, { error: 'A video is generating right now. Test again when it finishes.' }); }
        runFlow({ only: id, dryRun: true }).finally(() => removeJob(id));
        return send(res, 200, { id, test: true });
      }
      log(`[video] added ${id}`);
      runFlow();
      return send(res, 200, { id });
    }
    if (req.method === 'POST' && url.pathname === '/api/flow/retry') {
      const { id } = await readJson(req);
      resetJob(id);
      runFlow({ only: id });
      return send(res, 200, { ok: true });
    }
    if (req.method === 'POST' && url.pathname === '/api/flow/delete') {
      const { id } = await readJson(req);
      removeJob(id);
      log(`[video] removed ${id}`);
      return send(res, 200, { ok: true });
    }
    if (req.method === 'GET' && url.pathname.startsWith('/frames/')) {
      const file = path.join(fromRoot('data/frames'), path.basename(decodeURIComponent(url.pathname.slice(8))));
      if (!fs.existsSync(file)) return send(res, 404, { error: 'not found' });
      res.writeHead(200, { 'Content-Type': 'image/' + (path.extname(file).slice(1).replace('jpg', 'jpeg') || 'png') });
      return fs.createReadStream(file).pipe(res);
    }

    // Video previews for clips in output/clips
    if (req.method === 'GET' && url.pathname.startsWith('/clips/')) {
      const file = path.join(CLIPS, path.basename(decodeURIComponent(url.pathname.slice(7))));
      if (!fs.existsSync(file)) return send(res, 404, { error: 'not found' });
      res.writeHead(200, { 'Content-Type': 'video/mp4' });
      return fs.createReadStream(file).pipe(res);
    }

    send(res, 404, { error: 'not found' });
  } catch (err) {
    send(res, 400, { error: err.message });
  }
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`Dashboard running: http://localhost:${PORT}  (keep this window open, close it to stop)`);
  if (process.platform === 'win32' && !process.env.NO_BROWSER) exec(`start "" http://localhost:${PORT}`);
});
