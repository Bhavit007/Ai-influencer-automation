// Shared Flow job logic used by both the terminal script (generate.js) and the dashboard.
import fs from 'node:fs';
import path from 'node:path';
import { readCsv, writeCsv, readState, writeState, fromRoot, sleep } from '../lib/files.js';
import { connect, openProject, submitPrompt, waitForNewVideos, downloadVideo } from './flow-page.js';
import { writePrompt } from './prompt-writer.js';

export const JOBS = 'data/video-jobs.csv';
export const STATE = 'state/video-jobs.json';
const COLUMNS = ['id', 'character', 'prompt', 'scene', 'start_frame', 'outputs'];
const OUT = fromRoot('output/clips');

const readJobs = () => (fs.existsSync(fromRoot(JOBS)) ? readCsv(JOBS) : []);

export function listJobs() {
  const state = readState(STATE);
  return readJobs().map((j) => ({ ...j, ...state[j.id], status: state[j.id]?.status || 'queued' }));
}

export function addJob(job) {
  const row = { id: `vid-${Date.now()}`, outputs: '1', ...job };
  writeCsv(JOBS, COLUMNS, [...readJobs(), row]);
  return row.id;
}

export function removeJob(id) {
  const state = readState(STATE);
  if (state[id]?.status === 'generating') throw new Error('This video is generating right now. Wait until it finishes.');
  writeCsv(JOBS, COLUMNS, readJobs().filter((j) => j.id !== id));
  delete state[id];
  writeState(STATE, state);
}

export function resetJob(id) {
  const state = readState(STATE);
  delete state[id];
  writeState(STATE, state);
}

export async function runJobs({ dryRun = false, only = null, retryFailed = false, log = console.log } = {}) {
  const max = dryRun ? 1 : Number(process.env.FLOW_MAX_JOBS_PER_RUN || 5);
  const timeoutMin = Number(process.env.FLOW_JOB_TIMEOUT_MIN || 15);
  const delaySec = Number(process.env.FLOW_DELAY_BETWEEN_JOBS_SEC || 30);

  const state = readState(STATE);
  const jobs = readJobs()
    .filter((j) => !only || j.id === only)
    .filter((j) => {
      const s = state[j.id]?.status;
      return s !== 'done' && s !== 'generating' && (s !== 'failed' || retryFailed);
    })
    .slice(0, max);
  if (!jobs.length) return log('No videos waiting to be generated.');

  fs.mkdirSync(OUT, { recursive: true });
  const { context } = await connect();
  const page = await openProject(context);

  for (const [i, job] of jobs.entries()) {
    try {
      let prompt = job.prompt || state[job.id]?.prompt;
      if (!prompt) {
        if (!job.scene) throw new Error('needs a prompt or a scene');
        log(`${job.id}: writing prompt with Claude ...`);
        prompt = await writePrompt(job.character, job.scene);
      }
      const startFrame = job.start_frame ? fromRoot(job.start_frame) : null;
      if (startFrame && !fs.existsSync(startFrame)) throw new Error(`start image not found: ${job.start_frame}`);

      log(`${job.id}: ${dryRun ? 'typing prompt (test, nothing generated)' : 'generating in Flow ...'}`);
      if (!dryRun) {
        state[job.id] = { status: 'generating', prompt, at: new Date().toISOString() };
        writeState(STATE, state);
      }
      const before = await submitPrompt(page, { prompt, startFrame, dryRun });
      if (dryRun) {
        log('Prompt typed into Flow. Check the Flow Chrome window; nothing was generated.');
        break;
      }

      const sources = await waitForNewVideos(page, before, { expected: Number(job.outputs || 1), timeoutMin });
      const files = [];
      for (const [n, src] of sources.entries()) {
        const file = path.join(OUT, `${job.id}_${n + 1}.mp4`);
        const bytes = await downloadVideo(page, src, file);
        files.push(path.relative(fromRoot('.'), file).replaceAll('\\', '/'));
        log(`✓ saved ${files.at(-1)} (${(bytes / 1e6).toFixed(1)} MB)`);
      }
      state[job.id] = { status: 'done', prompt, files, at: new Date().toISOString() };
    } catch (err) {
      // Save what the Flow page looked like, to see which step broke.
      await page.screenshot({ path: fromRoot('state/flow-error.png') }).catch(() => {});
      state[job.id] = { ...state[job.id], status: 'failed', error: err.message, at: new Date().toISOString() };
      log(`✗ ${job.id}: ${err.message}`);
      if (/sign in|verification|privacy policy|not open/i.test(err.message)) {
        writeState(STATE, state);
        break;
      }
    }
    writeState(STATE, state);
    if (i < jobs.length - 1) await sleep(delaySec * 1000);
  }
}
