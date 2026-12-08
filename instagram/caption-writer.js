// Writes a Reels caption + hashtags with Claude, from a frame of the clip and an optional note.
import Anthropic from '@anthropic-ai/sdk';
import { requireEnv } from '../lib/files.js';

const SYSTEM = `You write Instagram Reels captions for an AI influencer account aimed at young Indian viewers.
Look at the frame from the clip (and the creator's note, if any) and write:
- caption: 1-2 short, punchy lines that fit what is happening, in English or Hinglish, 1-2 emojis max, no hashtags
- hashtags: 8-12 relevant hashtags in one line, mixing broad and niche ones
Reply with only JSON: {"caption": "...", "hashtags": "#a #b ..."}`;

export async function writeCaption({ imageBase64, note }) {
  const client = new Anthropic({ apiKey: requireEnv('ANTHROPIC_API_KEY') });
  const content = [];
  if (imageBase64) content.push({ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: imageBase64 } });
  content.push({ type: 'text', text: note ? `Creator's note about the clip: ${note}` : 'No note from the creator; go by the frame.' });

  const msg = await client.messages.create({
    model: process.env.CLAUDE_MODEL || 'claude-sonnet-5-5',
    max_tokens: 1024,
    system: SYSTEM,
    messages: [{ role: 'user', content }],
  });
  const text = msg.content.filter((b) => b.type === 'text').map((b) => b.text).join('');
  const json = JSON.parse(text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1));
  return { caption: String(json.caption || '').trim(), hashtags: String(json.hashtags || '').trim() };
}
