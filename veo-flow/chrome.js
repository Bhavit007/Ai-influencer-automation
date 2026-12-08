// Opens your installed Chrome with its own profile for Flow, so the scripts can drive it.
// Sign in to Google in that window the first time; the login is kept in .flow-chrome-profile/.
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { ROOT } from '../lib/files.js';

const port = () => process.env.CHROME_DEBUG_PORT || '9222';

export function openChrome() {
  const candidates = [
    process.env.CHROME_PATH,
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, 'Google\\Chrome\\Application\\chrome.exe'),
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/usr/bin/google-chrome',
  ].filter(Boolean);
  const chrome = candidates.find((p) => fs.existsSync(p));
  if (!chrome) throw new Error('Chrome not found. Set CHROME_PATH in .env');
  const url = process.env.FLOW_PROJECT_URL || 'https://flow.google.com';
  spawn(chrome, [`--remote-debugging-port=${port()}`, `--user-data-dir=${path.join(ROOT, '.flow-chrome-profile')}`, '--no-first-run', url], {
    detached: true,
    stdio: 'ignore',
  }).unref();
}

export async function chromeIsOpen() {
  try {
    const res = await fetch(`http://127.0.0.1:${port()}/json/version`, { signal: AbortSignal.timeout(1500) });
    return res.ok;
  } catch {
    return false;
  }
}
