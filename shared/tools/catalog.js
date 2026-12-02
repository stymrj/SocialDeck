import { differenceById, loadAll } from './instagram.js';

/**
 * Items of one list that are missing from another. Both lists must be complete: a
 * half-read second list would make accounts on its unread pages look absent.
 */
const onlyIn = (base, other) => async (client, options = {}) => {
  const first = await loadAll(client.sources[base], options);
  const second = await loadAll(client.sources[other], { ...options, onProgress: undefined });
  if (options.signal?.aborted) {
    throw new Error('Loading was stopped before both lists were read, so the comparison would be wrong. Load again and let it finish.');
  }
  return differenceById(first, second);
};

/**
 * Tool catalogue. A tool is "load a list, pick items, run one action on each".
 * `load(client, options)` returns the items; `action` names the client action to run.
 * `confirmed: false` means the request shape has not been checked against a signed-in
 * account yet, and the UI labels the tool as untested.
 */
const all = (source) => (client, options) => loadAll(client.sources[source], options);

export const INSTAGRAM_TOOLS = Object.freeze([
  {
    id: 'ig-unfollow',
    group: 'Following',
    title: 'Unfollow',
    desc: 'See everyone you follow and unfollow in bulk.',
    load: all('following'),
    action: 'unfollow',
    verb: 'Unfollow',
    noun: 'account',
  },
  {
    id: 'ig-unfollow-non-followers',
    group: 'Following',
    title: 'Unfollow non-followers',
    desc: "Find accounts that don't follow you back and unfollow them.",
    load: onlyIn('following', 'followers'),
    action: 'unfollow',
    verb: 'Unfollow',
    noun: 'account',
  },
  {
    id: 'ig-mute',
    group: 'Following',
    title: 'Mute',
    desc: 'Mute posts and stories without unfollowing.',
    load: all('following'),
    action: 'mute',
    verb: 'Mute',
    noun: 'account',
  },
  {
    id: 'ig-block-following',
    group: 'Following',
    title: 'Block following',
    desc: 'Block accounts from your following list.',
    load: all('following'),
    action: 'block',
    verb: 'Block',
    noun: 'account',
  },
  {
    id: 'ig-restrict-following',
    group: 'Following',
    title: 'Restrict following',
    desc: 'Restrict accounts from your following list.',
    load: all('following'),
    action: 'restrict',
    verb: 'Restrict',
    noun: 'account',
  },
  {
    id: 'ig-follow-back',
    group: 'Followers',
    title: 'Follow back',
    desc: "Follow the accounts that follow you and you don't follow yet.",
    load: onlyIn('followers', 'following'),
    action: 'follow',
    verb: 'Follow',
    noun: 'account',
  },
  {
    id: 'ig-remove-followers',
    group: 'Followers',
    title: 'Remove followers',
    desc: 'Review your followers and remove any of them.',
    load: all('followers'),
    action: 'removeFollower',
    verb: 'Remove',
    noun: 'follower',
  },
  {
    id: 'ig-block-followers',
    group: 'Followers',
    title: 'Block followers',
    desc: 'Block accounts from your followers list.',
    load: all('followers'),
    action: 'block',
    verb: 'Block',
    noun: 'follower',
  },
  {
    id: 'ig-restrict-followers',
    group: 'Followers',
    title: 'Restrict followers',
    desc: 'Restrict accounts from your followers list.',
    load: all('followers'),
    action: 'restrict',
    verb: 'Restrict',
    noun: 'follower',
  },
  {
    id: 'ig-hide-story',
    group: 'Followers',
    title: 'Hide story from followers',
    desc: 'Hide your story from chosen followers.',
    load: all('followers'),
    action: 'hideStory',
    verb: 'Hide story from',
    noun: 'follower',
  },
  {
    id: 'ig-make-close-friends',
    group: 'Followers',
    title: 'Make close friends',
    desc: 'Add followers to your close friends list.',
    load: all('followers'),
    action: 'addCloseFriend',
    verb: 'Add',
    noun: 'close friend',
  },
  {
    id: 'ig-delete-posts',
    group: 'Posts',
    title: 'Delete posts',
    desc: 'See all your posts and delete them in bulk. Deleted posts cannot be restored here.',
    load: all('posts'),
    action: 'deletePost',
    verb: 'Delete',
    noun: 'post',
  },
  {
    id: 'ig-remove-saved',
    group: 'Posts',
    title: 'Remove saved items',
    desc: 'Review your saved posts and reels and remove them from Saved.',
    load: all('saved'),
    action: 'unsave',
    verb: 'Unsave',
    noun: 'saved item',
  },
  {
    id: 'ig-unblock',
    group: 'Lists',
    title: 'Unblock',
    desc: 'Review your blocked accounts and unblock them.',
    load: all('blocked'),
    action: 'unblock',
    verb: 'Unblock',
    noun: 'account',
  },
  {
    id: 'ig-remove-close-friends',
    group: 'Lists',
    title: 'Remove close friends',
    desc: 'See your close friends and remove any of them.',
    load: all('closeFriends'),
    action: 'removeCloseFriend',
    verb: 'Remove',
    noun: 'close friend',
  },
].map((tool) => Object.freeze({ platform: 'instagram', confirmed: false, ...tool })));

export const THREADS_TOOLS = Object.freeze([
  {
    id: 'th-unfollow',
    group: 'Following',
    title: 'Unfollow',
    desc: 'See everyone you follow on Threads and unfollow in bulk.',
    load: all('following'),
    action: 'unfollow',
    verb: 'Unfollow',
    noun: 'account',
  },
  {
    id: 'th-unfollow-non-followers',
    group: 'Following',
    title: 'Unfollow non-followers',
    desc: "Find accounts that don't follow you back and unfollow them.",
    load: onlyIn('following', 'followers'),
    action: 'unfollow',
    verb: 'Unfollow',
    noun: 'account',
  },
  {
    id: 'th-mute',
    group: 'Following',
    title: 'Mute',
    desc: 'Mute accounts without unfollowing.',
    load: all('following'),
    action: 'mute',
    verb: 'Mute',
    noun: 'account',
  },
  {
    id: 'th-block-following',
    group: 'Following',
    title: 'Block following',
    desc: 'Block accounts from your following list.',
    load: all('following'),
    action: 'block',
    verb: 'Block',
    noun: 'account',
  },
  {
    id: 'th-restrict-following',
    group: 'Following',
    title: 'Restrict following',
    desc: 'Restrict accounts from your following list.',
    load: all('following'),
    action: 'restrict',
    verb: 'Restrict',
    noun: 'account',
  },
  {
    id: 'th-follow-back',
    group: 'Followers',
    title: 'Follow back',
    desc: "Follow the accounts that follow you and you don't follow yet.",
    load: onlyIn('followers', 'following'),
    action: 'follow',
    verb: 'Follow',
    noun: 'account',
  },
  {
    id: 'th-remove-followers',
    group: 'Followers',
    title: 'Remove followers',
    desc: 'Review your followers and remove any of them.',
    load: all('followers'),
    action: 'removeFollower',
    verb: 'Remove',
    noun: 'follower',
  },
  {
    id: 'th-block-followers',
    group: 'Followers',
    title: 'Block followers',
    desc: 'Block accounts from your followers list.',
    load: all('followers'),
    action: 'block',
    verb: 'Block',
    noun: 'follower',
  },
  {
    id: 'th-restrict-followers',
    group: 'Followers',
    title: 'Restrict followers',
    desc: 'Restrict accounts from your followers list.',
    load: all('followers'),
    action: 'restrict',
    verb: 'Restrict',
    noun: 'follower',
  },
  {
    id: 'th-delete-posts',
    group: 'Posts',
    title: 'Delete posts',
    desc: 'See all your threads and delete them in bulk. Deleted posts cannot be restored here.',
    load: all('posts'),
    action: 'deletePost',
    verb: 'Delete',
    noun: 'post',
  },
  {
    id: 'th-delete-replies',
    group: 'Posts',
    title: 'Delete replies',
    desc: 'See all your replies and delete them in bulk.',
    load: all('replies'),
    action: 'deletePost',
    verb: 'Delete',
    noun: 'reply',
  },
  {
    id: 'th-remove-reposts',
    group: 'Posts',
    title: 'Remove reposts',
    desc: 'Review what you reposted and undo any of them.',
    load: all('reposts'),
    action: 'unrepost',
    verb: 'Remove',
    noun: 'repost',
  },
  {
    id: 'th-unblock',
    group: 'Lists',
    title: 'Unblock',
    desc: 'Review your blocked accounts and unblock them.',
    load: all('blocked'),
    action: 'unblock',
    verb: 'Unblock',
    noun: 'account',
  },
].map((tool) => Object.freeze({ platform: 'threads', confirmed: false, ...tool })));

export const FACEBOOK_TOOLS = Object.freeze([
  {
    id: 'fb-unfriend',
    group: 'Friends',
    title: 'Unfriend',
    desc: 'See your friends list and unfriend in bulk.',
    load: all('friends'),
    action: 'unfriend',
    verb: 'Unfriend',
    noun: 'friend',
  },
  {
    id: 'fb-unfollow-friends',
    group: 'Friends',
    title: 'Unfollow friends',
    desc: 'Stop seeing posts from chosen friends while staying friends.',
    load: all('friends'),
    action: 'unfollow',
    verb: 'Unfollow',
    noun: 'friend',
  },
  {
    id: 'fb-unfollow',
    group: 'Following',
    title: 'Unfollow pages and people',
    desc: 'Review the pages and people you follow and unfollow them.',
    load: all('following'),
    action: 'unfollow',
    verb: 'Unfollow',
    noun: 'account',
  },
  {
    id: 'fb-leave-groups',
    group: 'Groups',
    title: 'Leave groups',
    desc: 'See the groups you joined and leave them in bulk.',
    load: all('groups'),
    action: 'leaveGroup',
    verb: 'Leave',
    noun: 'group',
  },
  {
    id: 'fb-delete-posts',
    group: 'Posts',
    title: 'Delete posts',
    desc: 'Move your posts, photos and videos to the trash from the activity log.',
    load: all('posts'),
    action: 'deletePost',
    verb: 'Delete',
    noun: 'post',
  },
  {
    id: 'fb-remove-likes',
    group: 'Activity',
    title: 'Remove likes and reactions',
    desc: 'Go through your activity log and unlike posts you reacted to.',
    load: all('likes'),
    action: 'unlike',
    verb: 'Unlike',
    noun: 'like',
  },
  {
    id: 'fb-delete-comments',
    group: 'Activity',
    title: 'Delete comments',
    desc: 'Delete comments you wrote, straight from the activity log.',
    load: all('comments'),
    action: 'deleteComment',
    verb: 'Delete',
    noun: 'comment',
  },
  {
    id: 'fb-remove-tags',
    group: 'Activity',
    title: 'Remove tags',
    desc: "Remove tags of you from other people's posts.",
    load: all('tags'),
    action: 'removeTag',
    verb: 'Untag',
    noun: 'tag',
  },
].map((tool) => Object.freeze({ platform: 'facebook', confirmed: false, ...tool })));

export const PLATFORM_TOOLS = Object.freeze({ instagram: INSTAGRAM_TOOLS, threads: THREADS_TOOLS, facebook: FACEBOOK_TOOLS });

export const TOOL_GROUPS = Object.freeze(['Friends', 'Following', 'Followers', 'Groups', 'Posts', 'Activity', 'Lists']);

/** The key an item is protected under: a stable one when its id can change. */
export const protectKey = (item) => item.protectKey ?? item.id;

/**
 * Filters loaded items by text and by the chips the tool view offers.
 * @param {object[]} items
 * @param {{ query?: string, flag?: string, from?: number, to?: number, protectedIds?: Set<string>, hideProtected?: boolean }} filter
 */
export function filterItems(items, { query = '', flag = 'all', from = 0, to = 0, protectedIds, hideProtected = false } = {}) {
  const needle = query.trim().toLowerCase();
  return items.filter((item) => {
    if (hideProtected && protectedIds?.has(protectKey(item))) return false;
    if (needle && !`${item.title} ${item.subtitle}`.toLowerCase().includes(needle)) return false;
    if (flag === 'verified' && !item.flags?.verified) return false;
    if (flag === 'not-verified' && item.flags?.verified) return false;
    if (flag === 'private' && !item.flags?.private) return false;
    if (flag === 'public' && item.flags?.private) return false;
    if (flag === 'video' && !item.flags?.video) return false;
    if (flag === 'photo' && item.flags?.video) return false;
    if (flag === 'media' && !item.flags?.media) return false;
    if (flag === 'text' && item.flags?.media) return false;
    if (from && (item.timestamp ?? 0) < from) return false;
    if (to && (item.timestamp ?? 0) > to) return false;
    return true;
  });
}

/** Quotes a cell and neutralises spreadsheet formulas (a leading = + - @ tab or CR). */
function csvCell(value) {
  let text = String(value ?? '');
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return `"${text.replace(/"/g, '""')}"`;
}

export function itemsToCsv(items) {
  const rows = [['id', 'title', 'subtitle', 'url']];
  for (const item of items) rows.push([item.id, item.title, item.subtitle, item.url]);
  return rows
    .map((cols) => cols.map(csvCell).join(','))
    .join('\r\n');
}
