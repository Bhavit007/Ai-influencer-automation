// Generates a Veo clip in Google Flow for every pending row of data/video-jobs.csv.
//   npm run flow:test      -> types the first job's prompt into Flow but does NOT generate (no credits used)
//   npm run flow:generate  -> generates and downloads clips into output/clips/
// Add --only <id> to run one job, --retry-failed to retry failed jobs. Prefer a browser? Use `npm run dashboard`.
import { runJobs } from './runner.js';

const argv = process.argv.slice(2);
await runJobs({
  dryRun: argv.includes('--dry-run'),
  only: argv.includes('--only') ? argv[argv.indexOf('--only') + 1] : null,
  retryFailed: argv.includes('--retry-failed'),
  log: (m) => console.log(`${new Date().toLocaleTimeString()}  ${m}`),
});
process.exit(0);
