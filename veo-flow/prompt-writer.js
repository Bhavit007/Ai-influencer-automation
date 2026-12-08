// Turns a short scene description into a full Veo prompt with Claude, using the character's sheet.
import fs from 'node:fs';
import Anthropic from '@anthropic-ai/sdk';
import { fromRoot, requireEnv } from '../lib/files.js';

const SYSTEM = `You write prompts for Google Veo 3.1 (8-second, vertical 9:16 video with native audio).
Write ONE prompt as a single paragraph, no headings or lists. Include, in this order:
the character exactly as described in their sheet (face, hair, outfit), the action, the setting,
camera framing and movement, lighting and mood, any dialogue in quotes with the language and tone,
and ambient sound. Keep it under 120 words. Output only the prompt.`;

export async function writePrompt(character, scene) {
  const sheetPath = fromRoot(`data/characters/${character}.md`);
  const sheet = fs.existsSync(sheetPath) ? fs.readFileSync(sheetPath, 'utf8') : '(no character sheet found)';
  const client = new Anthropic({ apiKey: requireEnv('ANTHROPIC_API_KEY') });
  const msg = await client.messages.create({
    model: process.env.CLAUDE_MODEL || 'claude-sonnet-5-5',
    max_tokens: 1024,
    system: SYSTEM,
    messages: [{ role: 'user', content: `Character sheet:\n${sheet}\n\nScene: ${scene}` }],
  });
  return msg.content.filter((b) => b.type === 'text').map((b) => b.text).join('').trim();
}
