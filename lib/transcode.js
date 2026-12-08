// Re-encodes a clip to Instagram's Reels spec (H.264, AAC 128 kbps / 48 kHz, ≤1080 px wide, 30 fps, fast start).
// Used automatically when Instagram rejects the original file.
import { spawn } from 'node:child_process';
import path from 'node:path';

export async function makeInstagramSafe(input) {
  // Loaded only when needed, so the dashboard still starts if `npm install` hasn't been run yet.
  const ffmpegPath = await import('ffmpeg-static').then((m) => m.default).catch(() => null);
  if (!ffmpegPath) throw new Error('Video converter missing: stop the dashboard, run `npm install`, then start it again.');
  if (path.parse(input).name.endsWith('_ig')) return input;
  const out = path.join(path.dirname(input), `${path.parse(input).name}_ig.mp4`);
  const args = [
    '-y', '-i', input,
    '-vf', "scale='min(1080,iw)':-2,fps=30",
    '-c:v', 'libx264', '-profile:v', 'high', '-level', '4.1', '-pix_fmt', 'yuv420p',
    '-preset', 'medium', '-b:v', '5M', '-maxrate', '6M', '-bufsize', '10M', '-g', '60',
    '-c:a', 'aac', '-b:a', '128k', '-ar', '48000', '-ac', '2',
    '-movflags', '+faststart',
    out,
  ];
  return new Promise((resolve, reject) => {
    const p = spawn(ffmpegPath, args, { stdio: ['ignore', 'ignore', 'pipe'] });
    let log = '';
    p.stderr.on('data', (d) => (log = (log + d).slice(-2000)));
    p.on('error', reject);
    p.on('close', (code) => (code === 0 ? resolve(out) : reject(new Error(`Could not convert the clip: ${log.split('\n').slice(-3).join(' ')}`))));
  });
}
