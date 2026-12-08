// Prints which kind of token you have and the Instagram account ID to put in IG_USER_ID.
import { graph, loginType } from './api.js';

const type = loginType();
console.log(`Token type: ${type === 'instagram' ? 'Instagram Login (IGAA...)' : 'Unified / Facebook Login (EAA...)'}`);

if (type === 'instagram') {
  const me = await graph('GET', 'me', { fields: 'user_id,username,account_type' });
  console.log(`Account: @${me.username} (${me.account_type})`);
  console.log(`IG_USER_ID=${me.user_id}`);
  console.log('Note: with this token type each clip needs a public video_url in posts.csv.');
} else {
  // Unified login (new Meta apps): a system-user token with Instagram accounts assigned to it, no Facebook Page.
  const assigned = await graph('GET', 'me/assigned_instagram_accounts', { fields: 'id,username' }).catch((err) => {
    if (!err.message.startsWith('Instagram API')) throw err; // network problems should show, not be hidden
    return { data: [] };
  });
  for (const a of assigned.data || []) {
    console.log(`Assigned account: @${a.username}`);
    console.log(`IG_USER_ID=${a.id}`);
  }

  // Older Facebook Login setup: Instagram account linked to a Facebook Page.
  const { data } = assigned.data?.length ? { data: [] } : await graph('GET', 'me/accounts', { fields: 'name,instagram_business_account{id,username}' });
  const linked = (data || []).filter((p) => p.instagram_business_account);
  if (!assigned.data?.length && !linked.length) console.log('No Instagram account found for this token. In the app\'s "API setup with Unified login" configuration, make sure your Instagram account is selected as an asset, then generate a new token.');
  for (const p of linked) {
    console.log(`Page "${p.name}" -> @${p.instagram_business_account.username}`);
    console.log(`IG_USER_ID=${p.instagram_business_account.id}`);
  }
}
