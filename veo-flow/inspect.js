// Lists the buttons and fields on your Flow project page and saves a screenshot,
// so selectors in flow-page.js can be fixed when Google changes the UI.
import fs from 'node:fs';
import { fromRoot } from '../lib/files.js';
import { connect, openProject } from './flow-page.js';

const { context } = await connect();
const page = await openProject(context);
const items = await page.$$eval('button, [role="button"], textarea, input, [contenteditable="true"], video', (els) =>
  els.map((e) => [
    e.tagName.toLowerCase(),
    e.getAttribute('role') || '',
    e.getAttribute('type') || '',
    e.getAttribute('aria-label') || '',
    e.getAttribute('placeholder') || '',
    (e.innerText || '').replace(/\s+/g, ' ').slice(0, 60),
  ].join(' | ')),
);
fs.mkdirSync(fromRoot('state'), { recursive: true });
fs.writeFileSync(fromRoot('state/flow-inspect.txt'), items.join('\n'));
await page.screenshot({ path: fromRoot('state/flow-inspect.png'), fullPage: true });
console.log(`${items.length} elements written to state/flow-inspect.txt (+ screenshot state/flow-inspect.png)`);
process.exit(0); // leaves your Chrome window open
