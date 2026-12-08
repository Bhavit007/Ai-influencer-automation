// Everything that depends on Flow's web page lives here, so it is the only file to fix when Google changes the UI.
// Checked against flow.google.com on 2026-12-07: a project page has an agent chat panel on the right with a
// "What do you want to create?" prompt box, an "Add ingredients" (+) button and a "Start generation" button.
// Run `npm run flow:inspect` to see the page's current buttons and fields if a step stops working.
import fs from 'node:fs';
import { chromium } from 'playwright-core';
import { requireEnv, sleep } from '../lib/files.js';

export const selectors = {
  promptBox: (page) => page.getByRole('textbox', { name: /what do you want to create/i }),
  generateButton: (page) => page.getByRole('button', { name: /start generation/i }),
  addIngredients: (page) => page.getByRole('button', { name: /add ingredients/i }).filter({ visible: true }).first(),
  uploadMedia: (page) => page.getByText(/upload media/i).filter({ visible: true }).first(),
  // If the project's "Confirm before generating" setting is "Always", the agent asks "kick off this generation,
  // costing N credits?" with Approve / Always approve in project / Reject. We press the one-time "Approve".
  confirmButton: (page) => page.getByRole('button', { name: /\bapprove\s*$/i }).filter({ visible: true }).last(),
};

// Tells Flow's agent to generate straight away instead of chatting about it.
const wrap = (prompt) => `Generate one video now using this project's video defaults. Don't ask questions. Video prompt: ${prompt}`;

export async function connect() {
  const port = process.env.CHROME_DEBUG_PORT || '9222';
  try {
    const browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`);
    return { browser, context: browser.contexts()[0] };
  } catch {
    throw new Error('Flow Chrome is not open. Open it first (dashboard button or `npm run flow:chrome`) and keep that window open.');
  }
}

export async function openProject(context) {
  const url = requireEnv('FLOW_PROJECT_URL');
  const page = context.pages().find((p) => p.url().startsWith(url)) || (await context.newPage());
  // Reload so no settings panel or old chat is in the way.
  await page.goto(url, { waitUntil: 'domcontentloaded' });
  await page.waitForLoadState('networkidle', { timeout: 30_000 }).catch(() => {});
  await assertUsable(page);
  await selectors.promptBox(page).waitFor({ state: 'visible', timeout: 30_000 }).catch(() => {
    throw new Error("Flow's prompt box didn't appear. Is the project open and the right-side agent panel showing?");
  });
  return page;
}

// Stops (never works around) sign-in screens, policy prompts and verification checks: a person handles those.
export async function assertUsable(page) {
  if (page.url().includes('accounts.google.com')) throw new Error('Google wants you to sign in. Do it in the Flow Chrome window, then try again.');
  const text = await page.locator('body').innerText().catch(() => '');
  if (/unusual traffic|verify it'?s you|captcha|not a robot/i.test(text)) {
    throw new Error('Google is showing a verification check. Complete it yourself in the Flow Chrome window, then try again.');
  }
  if (/review our privacy policy/i.test(text)) throw new Error('Flow is asking you to accept its privacy policy. Do it in the Flow Chrome window, then try again.');
}

async function videoSources(page) {
  return page.$$eval('video', (els) => els.map((v) => v.currentSrc || v.src || v.querySelector('source')?.src).filter(Boolean));
}

async function attachStartFrame(page, file) {
  const step = async (name, fn) => {
    try {
      return await fn();
    } catch (err) {
      throw new Error(`Start image: couldn't ${name} (${err.message.split('\n')[0]}). Try without a start image, or send the screenshot in state/flow-error.png.`);
    }
  };
  await step('open the "+" (Add ingredients) menu', () => selectors.addIngredients(page).click({ timeout: 15_000 }));
  const chooser = await step('click "Upload media"', async () => {
    const [c] = await Promise.all([page.waitForEvent('filechooser', { timeout: 15_000 }), selectors.uploadMedia(page).click({ timeout: 15_000 })]);
    return c;
  });
  await chooser.setFiles(file);
  await sleep(8000); // let Flow upload and attach it
  await page.keyboard.press('Escape').catch(() => {});
}

export async function submitPrompt(page, { prompt, startFrame, dryRun }) {
  if (startFrame) await attachStartFrame(page, startFrame);
  const box = selectors.promptBox(page);
  await box.click();
  await page.keyboard.press('Control+A');
  await page.keyboard.press('Delete');
  await page.keyboard.insertText(wrap(prompt));
  if (dryRun) return null;

  const before = new Set(await videoSources(page));
  await selectors.generateButton(page).click();
  return before;
}

export async function waitForNewVideos(page, before, { expected, timeoutMin }) {
  const deadline = Date.now() + timeoutMin * 60_000;
  let found = [];
  while (Date.now() < deadline) {
    await assertUsable(page);
    found = (await videoSources(page)).filter((s) => !before.has(s));
    if (found.length >= expected) return found;

    // Agent asked "shall I generate?": approve this one generation (you already pressed Generate in the dashboard).
    const confirm = selectors.confirmButton(page);
    if (!found.length && (await confirm.isVisible().catch(() => false))) {
      await confirm.click().catch(() => {});
    }
    const text = await page.locator('body').innerText().catch(() => '');
    if (/generation failed|couldn'?t generate|violat|content policy|not enough credits|out of credits/i.test(text) && !found.length) {
      throw new Error('Flow reported a problem (failed generation, content policy or no credits left). Check the Flow Chrome window.');
    }
    await sleep(10_000);
  }
  if (found.length) return found;
  throw new Error(`No new video after ${timeoutMin} min. Check the Flow Chrome window to see what the agent replied.`);
}

export async function downloadVideo(page, src, outFile) {
  let buffer;
  if (src.startsWith('blob:')) {
    const dataUrl = await page.evaluate(async (u) => {
      const blob = await (await fetch(u)).blob();
      return new Promise((res) => { const r = new FileReader(); r.onload = () => res(r.result); r.readAsDataURL(blob); });
    }, src);
    buffer = Buffer.from(dataUrl.split(',')[1], 'base64');
  } else {
    const res = await page.context().request.get(src);
    if (!res.ok()) throw new Error(`Download failed (${res.status()})`);
    buffer = await res.body();
  }
  fs.writeFileSync(outFile, buffer);
  return buffer.length;
}
