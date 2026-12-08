// Minimal Instagram Graph API client for publishing Reels.
// Docs: https://developers.facebook.com/documentation/instagram-platform/content-publishing
import fs from 'node:fs';
import { requireEnv, sleep } from '../lib/files.js';

const VERSION = process.env.IG_API_VERSION || 'v26.0';

export function getToken() {
  return requireEnv('IG_ACCESS_TOKEN');
}

// IGAA... tokens come from "Instagram Login" (graph.instagram.com).
// EAA... tokens come from "Facebook Login" (graph.facebook.com) and allow uploading local files.
export function loginType(token = getToken()) {
  return token.startsWith('IG') ? 'instagram' : 'facebook';
}

function host(token) {
  return loginType(token) === 'instagram' ? 'https://graph.instagram.com' : 'https://graph.facebook.com';
}

// Normal API calls retry only when the connection could not be opened (the request never reached Meta),
// so a retry can never post the same clip twice. The video upload may also retry when the connection
// drops midway, because sending the same bytes into the same container again is safe.
const CONNECT_ERRORS = ['UND_ERR_CONNECT_TIMEOUT', 'ECONNREFUSED', 'ENOTFOUND', 'EAI_AGAIN', 'ETIMEDOUT', 'ENETUNREACH', 'EHOSTUNREACH'];
const DROPPED_ERRORS = ['ECONNRESET', 'EPIPE', 'UND_ERR_SOCKET', 'UND_ERR_BODY_TIMEOUT', 'UND_ERR_HEADERS_TIMEOUT'];
async function fetchWithRetry(url, opts, { tries = 6, retryDropped = false } = {}) {
  const retryable = retryDropped ? [...CONNECT_ERRORS, ...DROPPED_ERRORS] : CONNECT_ERRORS;
  for (let i = 1; ; i++) {
    try {
      return await fetch(url, opts);
    } catch (err) {
      const code = err.cause?.code || err.code;
      if (!retryable.includes(code) || i >= tries) {
        throw new Error(`Could not reach Instagram (${code || err.message}). Your connection to Meta keeps dropping: try another network (e.g. phone hotspot) or turn off VPN / antivirus web protection.`);
      }
      await sleep(i * 5000);
    }
  }
}

export async function graph(method, path, params = {}) {
  const token = getToken();
  const url = new URL(`${host(token)}/${VERSION}/${path}`);
  const opts = { method };
  if (method === 'GET') {
    for (const [k, v] of Object.entries({ ...params, access_token: token })) url.searchParams.set(k, v);
  } else {
    opts.body = new URLSearchParams({ ...params, access_token: token });
  }
  const res = await fetchWithRetry(url, opts);
  const json = await res.json().catch(() => ({}));
  if (!res.ok || json.error) {
    const e = json.error || {};
    throw new Error(`Instagram API ${method} ${path}: ${e.message || res.statusText} (code ${e.code ?? res.status}${e.error_subcode ? `/${e.error_subcode}` : ''})`);
  }
  return json;
}

// Step 1: create a Reels container, either from a public URL or as a resumable upload of a local file.
export async function createReelContainer(igUserId, { caption, videoUrl, shareToFeed = true, coverUrl, thumbOffsetMs }) {
  const params = { media_type: 'REELS', caption, share_to_feed: String(shareToFeed) };
  if (videoUrl) params.video_url = videoUrl;
  else params.upload_type = 'resumable';
  if (coverUrl) params.cover_url = coverUrl;
  if (thumbOffsetMs) params.thumb_offset = String(thumbOffsetMs);
  const { id } = await graph('POST', `${igUserId}/media`, params);
  return id;
}

// Step 2 (local files only): send the video bytes to Meta's upload host.
// Meta sometimes rejects the first upload into a fresh container and accepts the same bytes on a second try.
export async function uploadLocalVideo(containerId, filePath) {
  const data = fs.readFileSync(filePath);
  let last;
  for (let i = 1; i <= 3; i++) {
    const res = await fetchWithRetry(`https://rupload.facebook.com/ig-api-upload/${VERSION}/${containerId}`, {
      method: 'POST',
      headers: { Authorization: `OAuth ${getToken()}`, offset: '0', file_size: String(data.length) },
      body: data,
    }, { retryDropped: true });
    const json = await res.json().catch(() => ({}));
    if (res.ok && json.success !== false) return;
    last = json.debug_info?.message || JSON.stringify(json);
    await sleep(3000);
  }
  throw new Error(`Instagram rejected the video: ${last}. Try a shorter clip (15-30 s).`);
}

// Step 3: wait until Instagram has processed the video.
export async function waitUntilReady(containerId, timeoutMin = 10) {
  const deadline = Date.now() + timeoutMin * 60_000;
  while (Date.now() < deadline) {
    const { status_code, status } = await graph('GET', containerId, { fields: 'status_code,status' });
    if (status_code === 'FINISHED') return;
    if (status_code === 'ERROR' || status_code === 'EXPIRED') throw new Error(`Instagram could not process the video: ${status_code} ${status || ''}`);
    await sleep(10_000);
  }
  throw new Error(`Video still processing after ${timeoutMin} min`);
}

// Step 4: publish.
export async function publish(igUserId, containerId) {
  const { id } = await graph('POST', `${igUserId}/media_publish`, { creation_id: containerId });
  const { permalink } = await graph('GET', id, { fields: 'permalink' }).catch(() => ({}));
  return { mediaId: id, permalink };
}

export async function publishingQuota(igUserId) {
  const { data } = await graph('GET', `${igUserId}/content_publishing_limit`, { fields: 'quota_usage,config' });
  const row = data?.[0] || {};
  return { used: row.quota_usage ?? 0, limit: row.config?.quota_total ?? null };
}
