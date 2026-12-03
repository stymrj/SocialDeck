import { differenceById, loadAll } from './instagram.js';
import { diffFollowers } from './extras.js';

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

const stopped = (options) => {
  if (options.signal?.aborted) {
    throw new Error('Loading was stopped before the lists were read in full, so the result would be wrong. Load again and let it finish.');
  }
};
const quiet = (options) => ({ ...options, onProgress: undefined });

/**
 * Follower changes since the last time this tool ran. Keeps one compact snapshot
 * (`[id, username]` pairs) and a log of changes per account in `options.store`.
 */
const tracker = (profileUrl) => async (client, options = {}) => {
  const followers = await loadAll(client.sources.followers, options);
  stopped(options);
  // The list is saved under the account it was read for, never under one signed in meanwhile.
  if (options.ownerId && (await client.getSession()).userId !== options.ownerId) {
    throw new Error('The signed-in account changed while loading. Nothing was saved; load again.');
  }
  const key = `snapshot:${options.accountKey}`;
  const saved = (await options.store.get(key)) ?? { followers: null, events: [] };
  const { lost, gained } = diffFollowers(saved.followers, followers);
  const at = Date.now();
  const events = [
    ...lost.map(([id, name]) => ({ id, name, type: 'lost', at })),
    ...gained.map(([id, name]) => ({ id, name, type: 'gained', at })),
    ...saved.events,
  ].slice(0, 2000);
  await options.store.set(key, { at, followers: followers.map((item) => [item.id, item.title]), events });
  options.onNote?.(saved.followers
    ? `Compared with your snapshot from ${new Date(saved.at).toLocaleString()}: ${lost.length} unfollowed you, ${gained.length} new.`
    : `First snapshot saved (${followers.length} followers). Load again later to see who unfollowed you.`);
  return events.map((event) => ({
    id: `${event.type}:${event.id}:${event.at}`,
    kind: 'user',
    title: event.name,
    subtitle: `${event.type === 'lost' ? 'Unfollowed you' : 'New follower'} · seen ${new Date(event.at).toLocaleDateString()}`,
    image: '',
    url: profileUrl(event.name),
    list: event.type,
  }));
};
const TRACKER_LISTS = [['all', 'All changes'], ['list:lost', 'Unfollowed you'], ['list:gained', 'New followers']];

/** Followers, following and posts in one list, for a single export. */
const backup = async (client, options = {}) => {
  const lists = {};
  for (const name of ['followers', 'following', 'posts']) {
    lists[name] = await loadAll(client.sources[name], name === 'followers' ? options : quiet(options));
  }
  return Object.entries(lists).flatMap(([name, items]) => items.map((item) => ({ ...item, id: `${name}:${item.id}`, list: name })));
};
const BACKUP_LISTS = [['all', 'Everything'], ['list:followers', 'Followers'], ['list:following', 'Following'], ['list:posts', 'Posts']];

/** Followers who liked none of the most recent posts. */
const ghosts = async (client, options = {}) => {
  const followers = await loadAll(client.sources.followers, options);
  const posts = await loadAll(client.sources.posts, { ...quiet(options), maxPages: 1 });
  stopped(options);
  const active = new Set();
  for (const post of posts.slice(0, 12)) {
    for (const user of await client.likersOf(post.id)) active.add(user.id);
    if (!(await (options.sleep ?? (async () => true))(700, options.signal))) stopped({ signal: { aborted: true } });
  }
  options.onNote?.(`Checked the likes on your ${Math.min(posts.length, 12)} most recent posts. Instagram lists at most about 1,000 likes per post, so on very popular posts some active followers can show up here.`);
  return followers.filter((item) => !active.has(item.id));
};

/** Posts and current stories of a profile, with their full-size files. */
const profileMedia = async (client, options = {}) => {
  const userId = await client.resolveUser(options.input);
  const posts = await loadAll(client.feedOf(userId), options);
  let stories = [];
  try {
    stories = await client.storiesOf(userId);
  } catch {
    options.onNote?.('Stories could not be read; posts are listed.');
  }
  return [...stories, ...posts].filter((item) => item.media?.length);
};
const withMedia = (source) => async (client, options) => (await loadAll(client.sources[source], options)).filter((item) => item.media?.length);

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
  {
    id: 'ig-hide-counts',
    group: 'Posts',
    title: 'Hide like counts',
    desc: 'Hide the like and view counts on your posts.',
    load: all('posts'),
    action: 'hideCounts',
    verb: 'Hide counts on',
    noun: 'post',
  },
  {
    id: 'ig-show-counts',
    group: 'Posts',
    title: 'Show like counts',
    desc: 'Show the like and view counts on your posts again.',
    load: all('posts'),
    action: 'showCounts',
    verb: 'Show counts on',
    noun: 'post',
  },
  {
    id: 'ig-disable-comments',
    group: 'Posts',
    title: 'Turn off comments',
    desc: 'Turn off commenting on your posts.',
    load: all('posts'),
    action: 'disableComments',
    verb: 'Turn off comments on',
    noun: 'post',
  },
  {
    id: 'ig-enable-comments',
    group: 'Posts',
    title: 'Turn on comments',
    desc: 'Turn commenting back on for your posts.',
    load: all('posts'),
    action: 'enableComments',
    verb: 'Turn on comments on',
    noun: 'post',
  },
  {
    id: 'ig-unmute',
    group: 'Lists',
    title: 'Unmute',
    desc: 'Review the accounts you muted and unmute them.',
    load: all('muted'),
    action: 'unmute',
    verb: 'Unmute',
    noun: 'account',
  },
  {
    id: 'ig-unrestrict',
    group: 'Lists',
    title: 'Unrestrict',
    desc: 'Review your restricted accounts and unrestrict them.',
    load: all('restricted'),
    action: 'unrestrict',
    verb: 'Unrestrict',
    noun: 'account',
  },
  {
    id: 'ig-show-story',
    group: 'Lists',
    title: 'Show story again',
    desc: 'Review the accounts your story is hidden from and show it to them again.',
    load: all('storyHidden'),
    action: 'showStory',
    verb: 'Show story to',
    noun: 'account',
  },
  {
    id: 'ig-tracker',
    group: 'Insights',
    title: 'Follower tracker',
    desc: 'Saves a snapshot of your followers each time and shows who unfollowed you and who is new since the last one.',
    load: tracker((name) => `https://www.instagram.com/${name}/`),
    action: null,
    noun: 'change',
    lists: TRACKER_LISTS,
  },
  {
    id: 'ig-ghosts',
    group: 'Insights',
    title: 'Ghost followers',
    desc: 'Followers who liked none of your 12 most recent posts. Remove the ones you pick.',
    load: ghosts,
    action: 'removeFollower',
    verb: 'Remove',
    noun: 'follower',
  },
  {
    id: 'ig-inactive',
    group: 'Insights',
    title: 'Inactive accounts',
    desc: 'Check when the accounts you follow last posted. Changes nothing on your account.',
    load: all('following'),
    action: 'checkActivity',
    verb: 'Check',
    noun: 'account',
    readOnly: true,
    doneLabel: 'Checked',
  },
  {
    id: 'ig-backup',
    group: 'Backup & downloads',
    title: 'Back up account lists',
    desc: 'Load your followers, following and posts together and export them as CSV or JSON.',
    load: backup,
    action: null,
    noun: 'entry',
    lists: BACKUP_LISTS,
  },
  {
    id: 'ig-download',
    group: 'Backup & downloads',
    title: 'Download profile media',
    desc: 'All photos, videos, reels and current stories of a profile in one ZIP file.',
    load: profileMedia,
    action: 'zip',
    verb: 'Download',
    noun: 'post',
    readOnly: true,
    doneLabel: 'Saved',
    input: { label: 'Profile', placeholder: '@username or profile link (empty = your own)' },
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
  {
    id: 'th-archive-posts',
    group: 'Posts',
    title: 'Archive posts',
    desc: 'Move your posts to the archive, where only you can see them.',
    load: all('posts'),
    action: 'archive',
    verb: 'Archive',
    noun: 'post',
  },
  {
    id: 'th-hide-counts-posts',
    group: 'Posts',
    title: 'Hide counts on posts',
    desc: 'Hide the like and share counts on your posts.',
    load: all('posts'),
    action: 'hideCounts',
    verb: 'Hide counts on',
    noun: 'post',
  },
  {
    id: 'th-show-counts-posts',
    group: 'Posts',
    title: 'Show counts on posts',
    desc: 'Show the like and share counts on your posts again.',
    load: all('posts'),
    action: 'showCounts',
    verb: 'Show counts on',
    noun: 'post',
  },
  {
    id: 'th-archive-replies',
    group: 'Posts',
    title: 'Archive replies',
    desc: 'Move your replies to the archive, where only you can see them.',
    load: all('replies'),
    action: 'archive',
    verb: 'Archive',
    noun: 'reply',
  },
  {
    id: 'th-hide-counts-replies',
    group: 'Posts',
    title: 'Hide counts on replies',
    desc: 'Hide the like and share counts on your replies.',
    load: all('replies'),
    action: 'hideCounts',
    verb: 'Hide counts on',
    noun: 'reply',
  },
  {
    id: 'th-show-counts-replies',
    group: 'Posts',
    title: 'Show counts on replies',
    desc: 'Show the like and share counts on your replies again.',
    load: all('replies'),
    action: 'showCounts',
    verb: 'Show counts on',
    noun: 'reply',
  },
  {
    id: 'th-delete-media',
    group: 'Posts',
    title: 'Delete media posts',
    desc: 'See your posts that have a photo or video and delete them in bulk.',
    load: all('media'),
    action: 'deletePost',
    verb: 'Delete',
    noun: 'post',
  },
  {
    id: 'th-archive-media',
    group: 'Posts',
    title: 'Archive media posts',
    desc: 'Move your media posts to the archive, where only you can see them.',
    load: all('media'),
    action: 'archive',
    verb: 'Archive',
    noun: 'post',
  },
  {
    id: 'th-hide-counts-media',
    group: 'Posts',
    title: 'Hide counts on media posts',
    desc: 'Hide the like and share counts on your media posts.',
    load: all('media'),
    action: 'hideCounts',
    verb: 'Hide counts on',
    noun: 'post',
  },
  {
    id: 'th-show-counts-media',
    group: 'Posts',
    title: 'Show counts on media posts',
    desc: 'Show the like and share counts on your media posts again.',
    load: all('media'),
    action: 'showCounts',
    verb: 'Show counts on',
    noun: 'post',
  },
  {
    id: 'th-unmute',
    group: 'Lists',
    title: 'Unmute',
    desc: 'Review the accounts you muted and unmute them.',
    load: all('muted'),
    action: 'unmute',
    verb: 'Unmute',
    noun: 'account',
  },
  {
    id: 'th-unrestrict',
    group: 'Lists',
    title: 'Unrestrict',
    desc: 'Review your restricted accounts and unrestrict them.',
    load: all('restricted'),
    action: 'unrestrict',
    verb: 'Unrestrict',
    noun: 'account',
  },
  {
    id: 'th-tracker',
    group: 'Insights',
    title: 'Follower tracker',
    desc: 'Saves a snapshot of your followers each time and shows who unfollowed you and who is new since the last one.',
    load: tracker((name) => `https://www.threads.com/@${name}`),
    action: null,
    noun: 'change',
    lists: TRACKER_LISTS,
  },
  {
    id: 'th-backup',
    group: 'Backup & downloads',
    title: 'Back up account lists',
    desc: 'Load your followers, following and posts together and export them as CSV or JSON.',
    load: backup,
    action: null,
    noun: 'entry',
    lists: BACKUP_LISTS,
  },
  {
    id: 'th-download',
    group: 'Backup & downloads',
    title: 'Download post media',
    desc: 'The photos and videos of your own posts in one ZIP file.',
    load: withMedia('posts'),
    action: 'zip',
    verb: 'Download',
    noun: 'post',
    readOnly: true,
    doneLabel: 'Saved',
  },
].map((tool) => Object.freeze({ platform: 'threads', confirmed: false, ...tool })));

/** Facebook friends whose row in the friends list shows no mutual friends. */
const strangers = async (client, options) => (await loadAll(client.sources.friends, options)).filter((item) => !/mutual friend/i.test(item.subtitle));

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
  {
    id: 'fb-block',
    group: 'Friends',
    title: 'Block friends',
    desc: 'Block chosen friends. This also unfriends them.',
    load: all('friends'),
    action: 'block',
    verb: 'Block',
    noun: 'friend',
  },
  {
    id: 'fb-poke',
    group: 'Friends',
    title: 'Poke friends',
    desc: 'Send a poke to chosen friends.',
    load: all('friends'),
    action: 'poke',
    verb: 'Poke',
    noun: 'friend',
  },
  {
    id: 'fb-add-friends',
    group: 'Friends',
    title: 'Add suggested friends',
    desc: 'Send friend requests to people Facebook suggests.',
    load: all('suggestions'),
    action: 'addFriend',
    verb: 'Add',
    noun: 'person',
  },
  {
    id: 'fb-accept-requests',
    group: 'Friends',
    title: 'Accept friend requests',
    desc: 'Accept the friend requests you received.',
    load: all('requests'),
    action: 'acceptRequest',
    verb: 'Accept',
    noun: 'request',
  },
  {
    id: 'fb-decline-requests',
    group: 'Friends',
    title: 'Decline friend requests',
    desc: 'Delete the friend requests you received.',
    load: all('requests'),
    action: 'declineRequest',
    verb: 'Decline',
    noun: 'request',
  },
  {
    id: 'fb-cancel-requests',
    group: 'Friends',
    title: 'Cancel sent requests',
    desc: 'Cancel friend requests you sent that were never answered.',
    load: all('sentRequests'),
    action: 'cancelRequest',
    verb: 'Cancel',
    noun: 'request',
  },
  {
    id: 'fb-unlike-pages',
    group: 'Following',
    title: 'Unlike pages',
    desc: 'Review the pages you liked and unlike them.',
    load: all('likedPages'),
    action: 'unlikePage',
    verb: 'Unlike',
    noun: 'page',
  },
  {
    id: 'fb-join-groups',
    group: 'Groups',
    title: 'Join suggested groups',
    desc: 'Join groups from the Discover list.',
    load: all('discoverGroups'),
    action: 'joinGroup',
    verb: 'Join',
    noun: 'group',
  },
  {
    id: 'fb-unfollow-groups',
    group: 'Groups',
    title: 'Unfollow groups',
    desc: 'Stay a member but stop seeing a group in your feed.',
    load: all('groups'),
    action: 'unfollowGroup',
    verb: 'Unfollow',
    noun: 'group',
  },
  {
    id: 'fb-mute-groups',
    group: 'Groups',
    title: 'Mute group notifications',
    desc: 'Turn off notifications for chosen groups.',
    load: all('groups'),
    action: 'muteGroup',
    verb: 'Mute',
    noun: 'group',
  },
  {
    id: 'fb-archive-posts',
    group: 'Posts',
    title: 'Archive posts',
    desc: 'Move your posts to the archive, where only you can see them.',
    load: all('posts'),
    action: 'archivePost',
    verb: 'Archive',
    noun: 'post',
  },
  {
    id: 'fb-hide-posts',
    group: 'Posts',
    title: 'Hide posts from profile',
    desc: 'Hide chosen posts from your profile without deleting them.',
    load: all('posts'),
    action: 'hidePost',
    verb: 'Hide',
    noun: 'post',
  },
  {
    id: 'fb-restore-archived',
    group: 'Posts',
    title: 'Restore archived posts',
    desc: 'Put archived posts back on your profile.',
    load: all('archived'),
    action: 'restore',
    verb: 'Restore',
    noun: 'post',
  },
  {
    id: 'fb-restore-trashed',
    group: 'Posts',
    title: 'Restore trashed posts',
    desc: 'Bring posts back from the trash.',
    load: all('trashed'),
    action: 'restore',
    verb: 'Restore',
    noun: 'post',
  },
  {
    id: 'fb-empty-trash',
    group: 'Posts',
    title: 'Delete trashed posts for good',
    desc: 'Permanently delete posts that are in the trash. This cannot be undone.',
    load: all('trashed'),
    action: 'deleteEntry',
    verb: 'Delete',
    noun: 'post',
  },
  {
    id: 'fb-delete-group-posts',
    group: 'Activity',
    title: 'Delete group posts',
    desc: 'Delete posts you made in groups.',
    load: all('groupPosts'),
    action: 'deleteEntry',
    verb: 'Delete',
    noun: 'post',
  },
  {
    id: 'fb-remove-group-reactions',
    group: 'Activity',
    title: 'Remove group reactions',
    desc: 'Remove your reactions on group posts.',
    load: all('groupReactions'),
    action: 'deleteEntry',
    verb: 'Remove',
    noun: 'reaction',
  },
  {
    id: 'fb-clear-search',
    group: 'Activity',
    title: 'Clear search history',
    desc: 'Delete entries from your Facebook search history.',
    load: all('searches'),
    action: 'deleteEntry',
    verb: 'Delete',
    noun: 'search',
  },
  {
    id: 'fb-clear-watched',
    group: 'Activity',
    title: 'Clear watched videos',
    desc: 'Delete entries from your watched videos history.',
    load: all('watched'),
    action: 'deleteEntry',
    verb: 'Delete',
    noun: 'video',
  },
  {
    id: 'fb-unfriend-strangers',
    group: 'Friends',
    title: 'Unfriend strangers',
    desc: 'Friends with no mutual friends shown in your friends list.',
    load: strangers,
    action: 'unfriend',
    verb: 'Unfriend',
    noun: 'friend',
  },
  {
    id: 'fb-check-friends',
    group: 'Friends',
    title: 'Find inactive and deactivated friends',
    desc: 'Opens each friend and notes whether the profile is available and when it last posted. Changes nothing.',
    load: all('friends'),
    action: 'checkProfile',
    verb: 'Check',
    noun: 'friend',
    readOnly: true,
    doneLabel: 'Checked',
  },
  {
    id: 'fb-unfriend-inactive',
    group: 'Friends',
    title: 'Unfriend inactive friends',
    desc: 'Opens each chosen friend and unfriends only those whose latest visible post is over a year old. The others are kept.',
    load: all('friends'),
    action: 'unfriendInactive',
    verb: 'Check and unfriend',
    noun: 'friend',
    doneLabel: 'Checked',
  },
  {
    id: 'fb-unfriend-deactivated',
    group: 'Friends',
    title: 'Unfriend deactivated friends',
    desc: 'Opens each chosen friend and unfriends only those whose profile is no longer available. The others are kept.',
    load: all('friendRows'),
    action: 'unfriendDeactivated',
    verb: 'Check and unfriend',
    noun: 'friend',
    doneLabel: 'Checked',
  },
  {
    id: 'fb-limit-comments',
    group: 'Posts',
    title: 'Comments manager',
    desc: 'Limit who can comment on chosen posts to Friends.',
    load: all('posts'),
    action: 'limitComments',
    verb: 'Limit comments on',
    noun: 'post',
  },
  {
    id: 'fb-restrict-friends',
    group: 'Friends',
    title: 'Restrict friends',
    desc: 'Add chosen friends to your Restricted list.',
    load: all('friends'),
    action: 'restrictFriend',
    verb: 'Restrict',
    noun: 'friend',
  },
  {
    id: 'fb-block-messages',
    group: 'Friends',
    title: 'Block messages from friends',
    desc: 'Block messages and calls from chosen friends without blocking them on Facebook.',
    load: all('friends'),
    action: 'blockMessages',
    verb: 'Block messages from',
    noun: 'friend',
  },
  {
    id: 'fb-restore-hidden',
    group: 'Posts',
    title: 'Restore hidden posts',
    desc: 'Show posts on your profile again that you had hidden.',
    load: all('hidden'),
    action: 'unhidePost',
    verb: 'Restore',
    noun: 'post',
  },
  {
    id: 'fb-delete-timeline-posts',
    group: 'Activity',
    title: 'Delete your timeline posts',
    desc: 'Delete status updates and posts you made on your own timeline.',
    load: all('timelinePosts'),
    action: 'deleteEntry',
    verb: 'Delete',
    noun: 'post',
  },
  {
    id: 'fb-delete-wall-posts',
    group: 'Activity',
    title: 'Delete posts on your wall',
    desc: 'Delete posts other people left on your timeline.',
    load: all('wallPosts'),
    action: 'deleteEntry',
    verb: 'Delete',
    noun: 'post',
  },
  {
    id: 'fb-remove-story-reactions',
    group: 'Activity',
    title: 'Remove story reactions',
    desc: 'Remove your reactions to stories.',
    load: all('storyReactions'),
    action: 'deleteEntry',
    verb: 'Remove',
    noun: 'reaction',
  },
  {
    id: 'fb-clear-connections',
    group: 'Activity',
    title: 'Clear friend history',
    desc: 'Delete "became friends" entries from your activity log.',
    load: all('connections'),
    action: 'deleteEntry',
    verb: 'Delete',
    noun: 'entry',
  },
  {
    id: 'fb-clear-following-history',
    group: 'Activity',
    title: 'Clear following history',
    desc: 'Delete follow and unfollow entries from your activity log.',
    load: all('followHistory'),
    action: 'deleteEntry',
    verb: 'Delete',
    noun: 'entry',
  },
  {
    id: 'fb-delete-anon-posts',
    group: 'Activity',
    title: 'Delete anonymous posts',
    desc: 'Delete posts you made anonymously in groups.',
    load: all('anonPosts'),
    action: 'deleteEntry',
    verb: 'Delete',
    noun: 'post',
  },
  {
    id: 'fb-end-sessions',
    group: 'Activity',
    title: 'Log out other sessions',
    desc: 'See where you are logged in and log out chosen devices.',
    load: all('sessions'),
    action: 'endSession',
    verb: 'Log out',
    noun: 'session',
  },
  {
    id: 'fb-unblock',
    group: 'Lists',
    title: 'Unblock',
    desc: 'Review the people you blocked and unblock them.',
    load: all('blocked'),
    action: 'unblock',
    verb: 'Unblock',
    noun: 'person',
  },
  {
    id: 'fb-unrestrict',
    group: 'Lists',
    title: 'Unrestrict',
    desc: 'Remove people from your Restricted list.',
    load: all('restrictedList'),
    action: 'unrestrict',
    verb: 'Unrestrict',
    noun: 'person',
  },
  {
    id: 'fb-unblock-messages',
    group: 'Lists',
    title: 'Unblock messages',
    desc: 'Review the people whose messages you blocked and unblock them.',
    load: all('messageBlocked'),
    action: 'unblockMessages',
    verb: 'Unblock',
    noun: 'person',
  },
  {
    id: 'fb-unsave',
    group: 'Lists',
    title: 'Remove saved items',
    desc: 'Review your saved posts, videos and links and unsave them.',
    load: all('saved'),
    action: 'unsave',
    verb: 'Unsave',
    noun: 'item',
  },
  {
    id: 'fb-friends-export',
    group: 'Insights',
    title: 'Friends list export',
    desc: 'Your full friends list with mutual-friend notes; export it as CSV or JSON.',
    load: all('friends'),
    action: null,
    verb: 'Export',
    noun: 'friend',
  },
  {
    id: 'fb-posts-export',
    group: 'Insights',
    title: 'Posts list export',
    desc: 'Every post, photo and video in your activity log; export it as CSV or JSON.',
    load: all('posts'),
    action: null,
    verb: 'Export',
    noun: 'post',
  },
  {
    id: 'fb-group-members',
    group: 'Backup & downloads',
    title: 'Extract group members',
    desc: 'List the members of a group you can see; export as CSV or JSON.',
    load: (client, options) => loadAll(client.groupMembers(options.input), options),
    action: null,
    verb: 'Export',
    noun: 'member',
    input: { label: 'Group', placeholder: 'Group link, e.g. https://www.facebook.com/groups/123' },
  },
  {
    id: 'fb-engagement',
    group: 'Backup & downloads',
    title: 'Extract post reactions',
    desc: 'List the people who reacted to a post; export as CSV or JSON.',
    load: (client, options) => loadAll(client.reactorsOf(options.input), options),
    action: null,
    verb: 'Export',
    noun: 'person',
    input: { label: 'Post', placeholder: 'Link to the post' },
  },
  {
    id: 'fb-messages',
    group: 'Backup & downloads',
    title: 'Download messages',
    desc: 'Read one conversation from the newest message upwards; export as CSV or JSON.',
    load: (client, options) => loadAll(client.messagesOf(options.input), options),
    action: null,
    verb: 'Export',
    noun: 'message',
    input: { label: 'Conversation', placeholder: 'facebook.com/messages/t/...' },
  },
  {
    id: 'fb-bulk-video',
    group: 'Backup & downloads',
    title: 'Bulk video download',
    desc: 'List the videos of a profile or page and save each one as an MP4 in your Downloads folder.',
    load: (client, options) => loadAll(client.videosOf(options.input), options),
    action: 'downloadVideo',
    verb: 'Download',
    noun: 'video',
    readOnly: true,
    doneLabel: 'Saved',
    input: { label: 'Profile or page', placeholder: 'Link or username' },
  },
  {
    id: 'fb-find-id',
    group: 'Backup & downloads',
    title: 'Find Facebook ID',
    desc: 'Show the numeric ID of a profile, page or group.',
    load: (client, options) => loadAll(client.idOf(options.input), options),
    action: null,
    verb: 'Export',
    noun: 'ID',
    input: { label: 'Link', placeholder: 'Profile, page or group link' },
  },
].map((tool) => Object.freeze({ platform: 'facebook', confirmed: false, ...tool })));

export const PLATFORM_TOOLS = Object.freeze({ instagram: INSTAGRAM_TOOLS, threads: THREADS_TOOLS, facebook: FACEBOOK_TOOLS });

export const TOOL_GROUPS = Object.freeze(['Friends', 'Following', 'Followers', 'Groups', 'Posts', 'Activity', 'Lists', 'Insights', 'Backup & downloads']);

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
    if (flag.startsWith('list:') && item.list !== flag.slice(5)) return false;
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
  const listed = items.some((item) => item.list);
  const rows = [['id', 'title', 'subtitle', 'url', ...(listed ? ['list'] : [])]];
  for (const item of items) rows.push([item.id, item.title, item.subtitle, item.url, ...(listed ? [item.list ?? ''] : [])]);
  return rows
    .map((cols) => cols.map(csvCell).join(','))
    .join('\r\n');
}

/** Loaded items as JSON, without the display-only fields. */
export function itemsToJson(items) {
  return JSON.stringify(items.map(({ image, kind, protectKey: key, ...rest }) => rest), null, 2);
}
