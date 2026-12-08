// Instagram Login tokens last 60 days. Run this before they expire and paste the new token into .env.
import { getToken, loginType } from './api.js';

if (loginType() !== 'instagram') {
  console.log('EAA... tokens (Unified login system-user tokens, or Page tokens) do not expire by default. Nothing to refresh.');
  process.exit(0);
}
const url = `https://graph.instagram.com/refresh_access_token?grant_type=ig_refresh_token&access_token=${getToken()}`;
const json = await (await fetch(url)).json();
if (json.error) throw new Error(json.error.message);
console.log(`New token (valid ${Math.round(json.expires_in / 86400)} days). Put it in .env as IG_ACCESS_TOKEN:\n${json.access_token}`);
