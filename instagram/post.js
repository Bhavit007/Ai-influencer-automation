// Posts every due row of data/posts.csv as an Instagram Reel.
//   npm run ig:check   -> validate the queue, post nothing
//   npm run ig:post    -> post everything that is due now, then exit
//   npm run ig:watch   -> keep running and post rows as their time arrives
// Add --retry-failed to try failed rows again. Prefer a browser? Use `npm run dashboard`.
import { sleep } from '../lib/files.js';
import { QUEUE, runOnce } from './queue.js';

const args = new Set(process.argv.slice(2));
const opts = { dryRun: args.has('--dry-run'), retryFailed: args.has('--retry-failed'), log: (m) => console.log(`${new Date().toLocaleTimeString()}  ${m}`) };

if (args.has('--watch')) {
  const minutes = Number(process.env.IG_POLL_MINUTES || 5);
  console.log(`Watching ${QUEUE} every ${minutes} min. Press Ctrl+C to stop.`);
  for (;;) {
    await runOnce(opts).catch((err) => console.error(`Run failed: ${err.message}`));
    await sleep(minutes * 60_000);
  }
} else {
  await runOnce(opts);
}
