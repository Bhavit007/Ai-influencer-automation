import fs from 'node:fs';
import path from 'node:path';
import dns from 'node:dns';
import net from 'node:net';
import { fileURLToPath } from 'node:url';
import { parse } from 'csv-parse/sync';
import dotenv from 'dotenv';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
dotenv.config({ path: path.join(ROOT, '.env'), quiet: true });

// Some networks have a broken IPv6 route to Meta's servers, which makes Node's fetch time out
// ("fetch failed") even though the browser works. Connect over IPv4 only.
dns.setDefaultResultOrder('ipv4first');
net.setDefaultAutoSelectFamily(false);

export const fromRoot = (p) => (path.isAbsolute(p) ? p : path.join(ROOT, p));

export function readCsv(file) {
  const text = fs.readFileSync(fromRoot(file), 'utf8');
  return parse(text, { columns: true, skip_empty_lines: true, trim: true, bom: true });
}

// Rewrites a whole CSV (fails with a clear message if the file is open in Excel).
export function writeCsv(file, columns, rows) {
  const quote = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const text = [columns.join(','), ...rows.map((r) => columns.map((c) => quote(r[c])).join(','))].join('\n') + '\n';
  try {
    fs.writeFileSync(fromRoot(file), text);
  } catch (err) {
    if (err.code === 'EBUSY' || err.code === 'EPERM') throw new Error(`${file} is open in another program (Excel?). Close it and try again.`);
    throw err;
  }
}

// State lives in JSON (not in the CSV) so the CSV can stay open in Excel while scripts run.
export function readState(file) {
  const p = fromRoot(file);
  return fs.existsSync(p) ? JSON.parse(fs.readFileSync(p, 'utf8')) : {};
}

export function writeState(file, state) {
  const p = fromRoot(file);
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, JSON.stringify(state, null, 2));
}

export function requireEnv(name) {
  const v = process.env[name];
  if (!v) throw new Error(`Missing ${name} in .env (see .env.example)`);
  return v;
}

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
