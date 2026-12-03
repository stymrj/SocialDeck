import { createApiSession, mediaFiles } from './instagram.js';

const API_ROOT = 'https://www.threads.com/api/v1/';
const WEB_APP_ID = '238260118697367';

/**
 * Threads tools client. Same contract as the Instagram client: `sources` are page
 * loaders returning `{ items, cursor }`, `actions` take one item and throw on failure.
 *
 * @param {object} [deps]
 * @param {typeof fetch} [deps.fetchImpl]
 * @param {(name: string) => Promise<string | null>} [deps.readCookie]
 */
export function createThreadsClient({ fetchImpl, readCookie } = {}) {
  const { getSession, request, post } = createApiSession({
    name: 'Threads',
    apiRoot: API_ROOT,
    appId: WEB_APP_ID,
    cookieUrls: ['https://www.threads.com', 'https://www.threads.net'],
    fetchImpl,
    readCookie,
  });

  const toUser = (user) => ({
    id: String(user.pk ?? user.pk_id ?? user.id ?? user.user_id),
    kind: 'user',
    title: user.username ?? '',
    subtitle: user.full_name ?? '',
    image: user.profile_pic_url ?? '',
    url: `https://www.threads.com/@${user.username ?? ''}`,
    flags: { verified: Boolean(user.is_verified), private: Boolean(user.is_private || user.text_post_app_is_private) },
  });

  const toPost = (media) => {
    const candidates = media.image_versions2?.candidates
      ?? media.carousel_media?.[0]?.image_versions2?.candidates
      ?? [];
    const smallest = candidates.length ? candidates[candidates.length - 1] : null;
    const text = String(media.caption?.text ?? '').replace(/\s+/g, ' ').trim();
    const timestamp = Number(media.taken_at) * 1000 || 0;
    const username = media.user?.username ?? '';
    return {
      id: String(media.pk ?? String(media.id ?? '').split('_')[0]),
      kind: 'post',
      title: text.slice(0, 140) || '(no text)',
      subtitle: timestamp ? new Date(timestamp).toLocaleDateString() : '',
      image: smallest?.url ?? '',
      url: media.code && username ? `https://www.threads.com/@${username}/post/${media.code}` : '',
      timestamp,
      flags: {
        video: media.media_type === 2,
        carousel: media.media_type === 8,
        media: Boolean(smallest) || media.media_type === 2,
      },
      stats: { likes: media.like_count ?? null, comments: media.text_post_app_info?.direct_reply_count ?? null },
      media: mediaFiles(media),
    };
  };

  const userList = (segment) => async (cursor) => {
    const { userId } = await getSession();
    const query = new URLSearchParams({ count: '100' });
    if (cursor) query.set('max_id', cursor);
    const data = await request(`friendships/${userId}/${segment}/?${query}`);
    return { items: (data.users ?? []).map(toUser), cursor: data.next_max_id ? String(data.next_max_id) : null };
  };

  /** Every post inside a profile feed page, flattened from its thread groups. */
  const feedPosts = (data) => (data.threads ?? []).flatMap((thread) => (thread.thread_items ?? [])
    .map((entry, index) => (entry.post ? { media: entry.post, index } : null))
    .filter(Boolean));

  const feed = (suffix, pick) => async (cursor) => {
    const { userId } = await getSession();
    const query = cursor ? `?max_id=${encodeURIComponent(cursor)}` : '';
    const data = await request(`text_feed/${userId}/profile/${suffix}${query}`);
    return {
      items: feedPosts(data).flatMap(({ media, index }) => pick(media, userId, index)),
      cursor: data.next_max_id ? String(data.next_max_id) : null,
    };
  };

  const isMine = (media, userId) => String(media.user?.pk ?? media.user?.id ?? '') === String(userId);
  const isRepost = (media) => Boolean(media.text_post_app_info?.share_info?.reposted_post);
  /** A reply says so itself; without that field, anything after the first item of a thread is one. */
  const isReply = (media, index) => {
    const info = media.text_post_app_info ?? {};
    if (typeof info.is_reply === 'boolean') return info.is_reply;
    return Boolean(info.reply_to_author) || index > 0;
  };

  const sources = {
    following: userList('following'),
    followers: userList('followers'),
    async blocked(cursor) {
      const query = cursor ? `?max_id=${encodeURIComponent(cursor)}` : '';
      const data = await request(`users/blocked_list/${query}`);
      return {
        items: (data.blocked_list ?? []).map(toUser),
        cursor: data.next_max_id ? String(data.next_max_id) : null,
      };
    },
    /** Own posts, without the reposts that the profile feed mixes in. */
    posts: feed('', (media, userId, index) => (
      isMine(media, userId) && !isRepost(media) && !isReply(media, index) ? [toPost(media)] : []
    )),
    /** Own posts that carry a photo or video. */
    media: feed('', (media, userId, index) => (
      isMine(media, userId) && !isRepost(media) && !isReply(media, index) && mediaFiles(media).length > 0 ? [toPost(media)] : []
    )),
    async restricted() {
      const data = await request('restrict_action/restricted_users/');
      return { items: (data.users ?? []).map(toUser), cursor: null };
    },
    async muted() {
      const data = await request('friendships/muted_reels/');
      return { items: (data.users ?? []).map(toUser), cursor: null };
    },
    /** Own replies only; the feed also returns the posts they answer, which can be the user's own. */
    replies: feed('replies/', (media, userId, index) => (
      isMine(media, userId) && isReply(media, index) ? [toPost(media)] : []
    )),
    /** Reposts, identified by the original post so they can be undone. */
    reposts: feed('reposts/', (media) => {
      const original = media.text_post_app_info?.share_info?.reposted_post ?? media;
      return [toPost(original)];
    }),
  };

  const ownMedia = async (item, verb, form) => {
    const { userId } = await getSession();
    return post(`media/${item.id}_${userId}/${verb}/`, form);
  };

  const actions = {
    unfollow: (item) => post(`friendships/destroy/${item.id}/`),
    follow: (item) => post(`friendships/create/${item.id}/`),
    removeFollower: (item) => post(`friendships/remove_follower/${item.id}/`),
    block: (item) => post(`friendships/block/${item.id}/`),
    unblock: (item) => post(`friendships/unblock/${item.id}/`),
    restrict: (item) => post('restrict_action/restrict/', { target_user_id: item.id }),
    mute: (item) => post('friendships/mute_posts_or_story_from_follow/', { target_posts_author_id: item.id }),
    async deletePost(item) {
      const { userId } = await getSession();
      return post(`media/${item.id}_${userId}/delete/?media_type=TEXT_POST`);
    },
    unrestrict: (item) => post('restrict_action/unrestrict/', { target_user_id: item.id }),
    unmute: (item) => post('friendships/unmute_posts_or_story_from_follow/', { target_posts_author_id: item.id }),
    archive: (item) => ownMedia(item, 'only_me'),
    hideCounts: (item) => ownMedia(item, 'update_like_and_view_counts_visibility', { like_and_view_counts_disabled: '1' }),
    showCounts: (item) => ownMedia(item, 'update_like_and_view_counts_visibility', { like_and_view_counts_disabled: '0' }),
    unrepost: (item) => post('repost/delete_text_app_repost/', { original_media_id: item.id }),
  };

  return { getSession, request, sources, actions };
}
