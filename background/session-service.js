import { PLATFORM_META } from '../shared/platform-utils.js';

/**
 * Inspects local browser session cookies for Facebook, Instagram, and Threads.
 * Secret session tokens (xs / sessionid) are checked for presence only and never returned.
 * @returns {Promise<Record<string, { platform: string, label: string, connected: boolean, accountId: string | null, hasSessionToken: boolean, homeUrl: string }>>}
 */
export async function getSessionStatuses() {
  const [fbUser, fbXs, igUser, igSession, thUser, thSession] = await Promise.all([
    readCookie('https://www.facebook.com', 'c_user'),
    readCookie('https://www.facebook.com', 'xs'),
    readCookie('https://www.instagram.com', 'ds_user_id'),
    readCookie('https://www.instagram.com', 'sessionid'),
    readFirstCookie(['https://www.threads.com', 'https://www.threads.net'], 'ds_user_id'),
    readFirstCookie(['https://www.threads.com', 'https://www.threads.net'], 'sessionid'),
  ]);

  return {
    facebook: {
      platform: 'facebook',
      label: PLATFORM_META.facebook.label,
      connected: Boolean(fbUser && fbXs),
      accountId: maskId(fbUser),
      hasSessionToken: Boolean(fbXs),
      homeUrl: PLATFORM_META.facebook.homeUrl,
    },
    instagram: {
      platform: 'instagram',
      label: PLATFORM_META.instagram.label,
      connected: Boolean(igUser && igSession),
      accountId: maskId(igUser),
      hasSessionToken: Boolean(igSession),
      homeUrl: PLATFORM_META.instagram.homeUrl,
    },
    threads: {
      platform: 'threads',
      label: PLATFORM_META.threads.label,
      connected: Boolean(thUser && thSession),
      accountId: maskId(thUser),
      hasSessionToken: Boolean(thSession),
      homeUrl: PLATFORM_META.threads.homeUrl,
    },
  };
}

async function readCookie(url, name) {
  try {
    const cookie = await chrome.cookies.get({ url, name });
    return cookie?.value ?? null;
  } catch {
    return null;
  }
}

async function readFirstCookie(urls, name) {
  for (const url of urls) {
    const value = await readCookie(url, name);
    if (value) return value;
  }
  return null;
}

function maskId(rawId) {
  if (!rawId) return null;
  const text = String(rawId);
  if (text.length <= 4) return text;
  return `${text.slice(0, 3)}…${text.slice(-3)}`;
}
