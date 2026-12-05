import { FatalToolError } from './runner.js';

const API_ROOT = 'https://www.instagram.com/api/v1/';
const WEB_APP_ID = '936619743392459';

/**
 * Signed-in web API session for a Meta site (Instagram or Threads). Requests go straight
 * from the extension to the site with the browser's own session; nothing is sent anywhere
 * else. The CSRF token is read only to fill the request header the site requires and is
 * never stored or shown.
 *
 * @param {object} site
 * @param {string} site.name Display name used in messages.
 * @param {string} site.apiRoot
 * @param {string} site.appId
 * @param {string[]} site.cookieUrls Tried in order; the first with a cookie wins.
 * @param {typeof fetch} [site.fetchImpl]
 * @param {(name: string) => Promise<string | null>} [site.readCookie]
 */
export function createApiSession({ name, apiRoot, appId, cookieUrls, fetchImpl, readCookie }) {
  const doFetch = fetchImpl ?? ((...args) => fetch(...args));
  const cookie = readCookie ?? (async (cookieName) => {
    for (const url of cookieUrls) {
      const found = await chrome.cookies.get({ url, name: cookieName });
      if (found?.value) return found.value;
    }
    return null;
  });
  async function getSession() {
    const [userId, csrfToken] = await Promise.all([cookie('ds_user_id'), cookie('csrftoken')]);
    if (!userId || !csrfToken) {
      throw new FatalToolError(`Sign in to ${name} in this browser, then try again.`, 'signed-out');
    }
    return { userId, csrfToken };
  }

  async function request(path, { method = 'GET', form = null } = {}) {
    const { csrfToken } = await getSession();
    const headers = {
      'X-CSRFToken': csrfToken,
      'X-IG-App-ID': appId,
      'X-Requested-With': 'XMLHttpRequest',
    };
    const init = { method, headers, credentials: 'include' };
    if (method !== 'GET') {
      headers['Content-Type'] = 'application/x-www-form-urlencoded';
      init.body = new URLSearchParams(form ?? {}).toString();
    }

    let response;
    try {
      response = await doFetch(apiRoot + path, init);
    } catch {
      throw new Error(`Network error while contacting ${name}.`);
    }

    let data = null;
    try {
      data = await response.json();
    } catch {
      data = null;
    }

    const message = String(data?.message ?? '');
    if (data?.require_login || response.status === 401 || (!data && /\/accounts\/login/.test(response.url ?? ''))) {
      throw new FatalToolError(`${name} asked you to sign in again. Sign in, then try again.`, 'signed-out');
    }
    if (/checkpoint|challenge/i.test(message) || data?.checkpoint_url) {
      throw new FatalToolError(`${name} wants you to confirm your identity. Open ${name} and complete the check.`, 'checkpoint');
    }
    if (response.status === 429 || data?.spam || /feedback_required|wait a few minutes|try again later/i.test(message)) {
      throw new FatalToolError(`${name} is limiting actions on this account right now. Wait a few hours before running more.`, 'rate-limited');
    }
    if (!response.ok || !data || data.status === 'fail') {
      throw new Error(message || `${name} returned an error (${response.status}).`);
    }
    return data;
  }

  const post = (path, form) => request(path, { method: 'POST', form });

  return { getSession, request, post };
}

/**
 * Full-size files of a post, one per photo or video (several for a carousel).
 * @returns {{ url: string, video: boolean }[]}
 */
export function mediaFiles(media) {
  const parts = media.carousel_media?.length ? media.carousel_media : [media];
  return parts
    .map((part) => {
      const video = part.video_versions?.[0]?.url;
      const image = part.image_versions2?.candidates?.[0]?.url;
      return video ? { url: video, video: true } : image ? { url: image, video: false } : null;
    })
    .filter(Boolean);
}

/**
 * Instagram tools client.
 * @param {object} [deps]
 * @param {typeof fetch} [deps.fetchImpl]
 * @param {(name: string) => Promise<string | null>} [deps.readCookie]
 */
export function createInstagramClient({ fetchImpl, readCookie } = {}) {
  const { getSession, request, post } = createApiSession({
    name: 'Instagram',
    apiRoot: API_ROOT,
    appId: WEB_APP_ID,
    cookieUrls: ['https://www.instagram.com'],
    fetchImpl,
    readCookie,
  });

  const toUser = (user) => ({
    id: String(user.pk ?? user.pk_id ?? user.id ?? user.user_id),
    kind: 'user',
    title: user.username ?? '',
    subtitle: user.full_name ?? '',
    image: user.profile_pic_url ?? '',
    url: `https://www.instagram.com/${user.username ?? ''}/`,
    flags: { verified: Boolean(user.is_verified), private: Boolean(user.is_private) },
  });

  const toPost = (media) => {
    const candidates = media.image_versions2?.candidates
      ?? media.carousel_media?.[0]?.image_versions2?.candidates
      ?? [];
    const smallest = candidates.length ? candidates[candidates.length - 1] : null;
    const caption = String(media.caption?.text ?? '').replace(/\s+/g, ' ').trim();
    const timestamp = Number(media.taken_at) * 1000 || 0;
    return {
      id: String(media.pk ?? String(media.id ?? '').split('_')[0]),
      kind: 'post',
      title: caption.slice(0, 140) || '(no caption)',
      subtitle: timestamp ? new Date(timestamp).toLocaleDateString() : '',
      image: smallest?.url ?? '',
      url: media.code ? `https://www.instagram.com/p/${media.code}/` : '',
      timestamp,
      flags: { video: media.media_type === 2, carousel: media.media_type === 8 },
      stats: { likes: media.like_count ?? null, comments: media.comment_count ?? null },
      media: mediaFiles(media),
    };
  };

  const feedOf = (userId) => async (cursor) => {
    const query = new URLSearchParams({ count: '33' });
    if (cursor) query.set('max_id', cursor);
    const data = await request(`feed/user/${userId}/?${query}`);
    return {
      items: (data.items ?? []).map(toPost),
      cursor: data.more_available && data.next_max_id ? String(data.next_max_id) : null,
    };
  };

  /** Numeric id of a profile, or the signed-in account when no username is given. */
  async function resolveUser(username) {
    const name = String(username ?? '').trim().replace(/^@/, '').replace(/^https?:\/\/(www\.)?instagram\.com\//, '').split(/[/?#]/)[0];
    if (!name) return (await getSession()).userId;
    const data = await request(`users/web_profile_info/?username=${encodeURIComponent(name)}`);
    const id = data.data?.user?.id;
    if (!id) throw new Error(`Could not find the Instagram profile "${name}".`);
    return String(id);
  }

  /** Current stories of a profile, as post items. */
  async function storiesOf(userId) {
    const data = await request(`feed/reels_media/?reel_ids=${userId}`);
    const reel = data.reels?.[userId] ?? data.reels_media?.[0];
    return (reel?.items ?? []).map((media) => ({ ...toPost(media), title: 'Story', flags: { video: media.media_type === 2, story: true } }));
  }

  /** Accounts that liked a post. Instagram returns at most about a thousand. */
  async function likersOf(mediaId) {
    const data = await request(`media/${mediaId}/likers/`);
    return (data.users ?? []).map(toUser);
  }

  /** Page loaders: each takes a cursor (null for the first page) and returns `{ items, cursor }`. */
  const sources = {
    async following(cursor) {
      const { userId } = await getSession();
      const query = new URLSearchParams({ count: '100' });
      if (cursor) query.set('max_id', cursor);
      const data = await request(`friendships/${userId}/following/?${query}`);
      return { items: (data.users ?? []).map(toUser), cursor: data.next_max_id ? String(data.next_max_id) : null };
    },
    async followers(cursor) {
      const { userId } = await getSession();
      const query = new URLSearchParams({ count: '100' });
      if (cursor) query.set('max_id', cursor);
      const data = await request(`friendships/${userId}/followers/?${query}`);
      return { items: (data.users ?? []).map(toUser), cursor: data.next_max_id ? String(data.next_max_id) : null };
    },
    async closeFriends() {
      const data = await request('friendships/besties/');
      return { items: (data.users ?? []).map(toUser), cursor: null };
    },
    async blocked(cursor) {
      const query = cursor ? `?max_id=${encodeURIComponent(cursor)}` : '';
      const data = await request(`users/blocked_list/${query}`);
      return {
        items: (data.blocked_list ?? []).map(toUser),
        cursor: data.next_max_id ? String(data.next_max_id) : null,
      };
    },
    async posts(cursor) {
      const { userId } = await getSession();
      return feedOf(userId)(cursor);
    },
    async restricted() {
      const data = await request('restrict_action/restricted_users/');
      return { items: (data.users ?? []).map(toUser), cursor: null };
    },
    async muted() {
      const data = await request('friendships/muted_reels/');
      return { items: (data.users ?? []).map(toUser), cursor: null };
    },
    /** Accounts your story is hidden from. */
    async storyHidden() {
      const data = await post('friendships/blocked_reels/');
      return { items: (data.users ?? []).map(toUser), cursor: null };
    },
    async saved(cursor) {
      const query = cursor ? `?max_id=${encodeURIComponent(cursor)}` : '';
      const data = await request(`feed/saved/posts/${query}`);
      return {
        items: (data.items ?? []).map((entry) => toPost(entry.media ?? entry)),
        cursor: data.more_available && data.next_max_id ? String(data.next_max_id) : null,
      };
    },
  };

  /** Single-item actions. Each resolves on success and throws otherwise. */
  const actions = {
    unfollow: (item) => post(`friendships/destroy/${item.id}/`),
    follow: (item) => post(`friendships/create/${item.id}/`),
    removeFollower: (item) => post(`friendships/remove_follower/${item.id}/`),
    block: (item) => post(`web/friendships/${item.id}/block/`),
    unblock: (item) => post(`web/friendships/${item.id}/unblock/`),
    restrict: (item) => post('web/restrict_action/restrict/', { target_user_id: item.id }),
    mute: (item) => post('friendships/mute_posts_or_story_from_follow/', {
      target_posts_author_id: item.id,
      target_reel_author_id: item.id,
    }),
    hideStory: (item) => post(`friendships/block_friend_reel/${item.id}/`),
    addCloseFriend: (item) => post('friendships/set_besties/', { add: JSON.stringify([item.id]), remove: '[]' }),
    removeCloseFriend: (item) => post('friendships/set_besties/', { add: '[]', remove: JSON.stringify([item.id]) }),
    deletePost: (item) => post(`web/create/${item.id}/delete/`),
    unsave: (item) => post(`web/save/${item.id}/unsave/`),
    unrestrict: (item) => post('web/restrict_action/unrestrict/', { target_user_id: item.id }),
    unmute: (item) => post('friendships/unmute_posts_or_story_from_follow/', {
      target_posts_author_id: item.id,
      target_reel_author_id: item.id,
    }),
    showStory: (item) => post(`friendships/unblock_friend_reel/${item.id}/`),
    hideCounts: (item) => post(`media/${item.id}/update_like_and_view_counts_visibility/`, { like_and_view_counts_disabled: '1' }),
    showCounts: (item) => post(`media/${item.id}/update_like_and_view_counts_visibility/`, { like_and_view_counts_disabled: '0' }),
    disableComments: (item) => post(`media/${item.id}/disable_comments/`),
    enableComments: (item) => post(`media/${item.id}/enable_comments/`),
    /** Changes nothing: reports when the account last posted. */
    async checkActivity(item) {
      const data = await request(`feed/user/${item.id}/?count=1`);
      const latest = Number(data.items?.[0]?.taken_at) * 1000 || 0;
      if (!latest) return { note: item.flags?.private ? 'Private or no posts' : 'No posts' };
      const days = Math.floor((Date.now() - latest) / 86400000);
      return { note: days <= 0 ? 'Posted today' : `Last post ${days} day${days === 1 ? '' : 's'} ago` };
    },
  };

  return { getSession, request, sources, actions, feedOf, resolveUser, storiesOf, likersOf };
}

/**
 * Loads every page of a source, pausing between pages.
 * @param {(cursor: string | null) => Promise<{ items: object[], cursor: string | null }>} loadPage
 * @param {object} [options]
 * @param {(loaded: number) => void} [options.onProgress]
 * @param {AbortSignal} [options.signal]
 * @param {(ms: number, signal?: AbortSignal) => Promise<boolean>} [options.sleep]
 * @param {number} [options.maxPages=400]
 */
export async function loadAll(loadPage, { onProgress, signal, sleep, maxPages = 400 } = {}) {
  const pause = sleep ?? (async () => true);
  const seen = new Set();
  const items = [];
  let cursor = null;
  for (let page = 0; page < maxPages; page++) {
    if (signal?.aborted) break;
    const result = await loadPage(cursor);
    for (const item of result.items) {
      if (!item.id || seen.has(item.id)) continue;
      seen.add(item.id);
      items.push(item);
    }
    onProgress?.(items.length);
    // A repeated cursor means the server is not advancing; stop instead of looping.
    if (!result.cursor || result.cursor === cursor) break;
    cursor = result.cursor;
    const completed = await pause(600 + Math.random() * 600, signal);
    if (!completed) break;
  }
  return items;
}

/** Items of `a` whose id is not in `b`. */
export function differenceById(a, b) {
  const ids = new Set(b.map((item) => item.id));
  return a.filter((item) => !ids.has(item.id));
}
