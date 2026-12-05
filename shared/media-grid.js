import { MESSAGE_TYPES } from '../background/config.js';
import { PLATFORM_META } from './platform-utils.js';
import { saveToLibrary } from './storage-service.js';
import { showToast } from './toast.js';
import { button, icon } from './ui.js';

export function previewOf(media) {
  const src = media.kind === 'image' ? media.url : media.posterUrl;
  return src && src.startsWith('https://') ? src : '';
}

export function canDownload(media) {
  return !media.isBlobStream && typeof media.url === 'string' && media.url.startsWith('https://');
}

export async function downloadMedia(media, platform, { silent = false } = {}) {
  const res = await chrome.runtime.sendMessage({
    type: MESSAGE_TYPES.DOWNLOAD_MEDIA,
    url: media.url,
    kind: media.kind,
    platform,
  });
  if (!silent) {
    showToast(res?.ok ? 'Download started.' : res?.error || 'Download failed.', {
      tone: res?.ok ? 'success' : 'error',
    });
  }
  return Boolean(res?.ok);
}

export async function saveMedia(media, snapshot, { silent = false } = {}) {
  const { added } = await saveToLibrary({
    platform: snapshot.platform,
    kind: media.kind,
    title: media.alt || snapshot.title,
    // Stream placeholders and signed CDN files stop working; the post link does not.
    url: media.postUrl && (media.isBlobStream || media.source === 'page-data') ? media.postUrl : media.url,
    previewUrl: previewOf(media),
  });
  if (!silent) {
    showToast(added ? 'Saved to Library.' : 'Already in your Library.', { tone: added ? 'success' : 'info' });
  }
  return added;
}

export async function savePost(post, snapshot, { silent = false } = {}) {
  const { added } = await saveToLibrary({
    platform: snapshot.platform,
    kind: 'post',
    title: post.snippet.slice(0, 120),
    url: post.url,
    previewUrl: post.previewUrl || '',
  });
  if (!silent) {
    showToast(added ? 'Post saved to Library.' : 'Post already saved.', { tone: added ? 'success' : 'info' });
  }
  return added;
}

/** Filters a snapshot into a flat list of `{ type: 'media' | 'post', data }` entries. */
export function filterSnapshot(snapshot, filter = 'all') {
  const items = [];
  if (!snapshot) return items;
  if (filter !== 'post') {
    for (const media of snapshot.mediaItems ?? []) {
      if (filter === 'all' || media.kind === filter) items.push({ type: 'media', data: media });
    }
  }
  if (filter === 'all' || filter === 'post') {
    for (const post of snapshot.postLinks ?? []) items.push({ type: 'post', data: post });
  }
  return items;
}

/**
 * Image/video tile with hover actions.
 * @param {object} media
 * @param {object} snapshot
 * @param {{ onDetails?: (media: object, trigger: HTMLElement) => void }} [options]
 */
export function mediaTile(media, snapshot, { onDetails } = {}) {
  const tile = document.createElement('article');
  tile.className = 'media-tile';
  tile.dataset.kind = media.kind;

  const frame = document.createElement(onDetails ? 'button' : 'div');
  frame.className = 'media-frame';
  if (onDetails) {
    frame.type = 'button';
    frame.setAttribute('aria-label', `View details: ${media.alt || media.kind}`);
    frame.addEventListener('click', () => onDetails(media, frame));
  }

  const src = previewOf(media);
  if (src) {
    const img = document.createElement('img');
    img.src = src;
    img.alt = media.alt || `Collected ${media.kind}`;
    img.loading = 'lazy';
    img.decoding = 'async';
    img.referrerPolicy = 'no-referrer';
    img.addEventListener('error', () => {
      img.remove();
      frame.classList.add('is-missing');
    });
    frame.append(img);
  } else {
    frame.classList.add('is-missing');
  }
  if (media.kind === 'video') {
    const play = document.createElement('span');
    play.className = 'media-play';
    play.append(icon('video', 18));
    frame.append(play);
  }

  const badge = document.createElement('span');
  badge.className = 'media-badge tnum';
  badge.textContent = media.width && media.height ? `${media.width}×${media.height}` : media.kind;
  frame.append(badge);

  const bar = document.createElement('div');
  bar.className = 'media-actions';

  const saveBtn = button('Save', { icon: 'bookmark', variant: 'btn-sm' });
  saveBtn.addEventListener('click', () => saveMedia(media, snapshot));
  bar.append(saveBtn);

  if (canDownload(media)) {
    const dlBtn = button('', { icon: 'download', variant: 'btn-sm btn-icon btn-primary', title: 'Download' });
    dlBtn.addEventListener('click', () => downloadMedia(media, snapshot.platform));
    bar.append(dlBtn);
  }
  if (media.postUrl) {
    const open = document.createElement('a');
    open.className = 'btn btn-sm btn-icon';
    open.href = media.postUrl;
    open.target = '_blank';
    open.rel = 'noopener noreferrer';
    open.title = 'Open post';
    open.setAttribute('aria-label', 'Open post');
    open.append(icon('open', 14));
    bar.append(open);
  }

  const caption = document.createElement('p');
  caption.className = 'media-caption';
  caption.textContent = media.alt || (media.kind === 'video' ? 'Video' : 'Image');

  tile.append(frame, caption, bar);
  return tile;
}

export function postCard(post, snapshot) {
  const card = document.createElement('article');
  card.className = 'post-card';

  if (post.previewUrl) {
    const img = document.createElement('img');
    img.className = 'post-thumb';
    img.src = post.previewUrl;
    img.alt = '';
    img.loading = 'lazy';
    img.referrerPolicy = 'no-referrer';
    img.addEventListener('error', () => img.remove());
    card.append(img);
  }

  const body = document.createElement('div');
  body.className = 'post-body';

  const head = document.createElement('p');
  head.className = 'eyebrow';
  head.textContent = `${PLATFORM_META[snapshot.platform]?.label || 'Social'} post`;

  const text = document.createElement('p');
  text.className = 'post-snippet';
  text.textContent = post.snippet;

  const actions = document.createElement('div');
  actions.className = 'post-actions';
  const saveBtn = button('Save', { icon: 'bookmark', variant: 'btn-sm' });
  saveBtn.addEventListener('click', () => savePost(post, snapshot));
  const open = document.createElement('a');
  open.className = 'btn btn-sm btn-ghost';
  open.href = post.url;
  open.target = '_blank';
  open.rel = 'noopener noreferrer';
  open.append(icon('open', 14), document.createTextNode('Open'));
  actions.append(saveBtn, open);

  body.append(head, text, actions);
  card.append(body);
  return card;
}

/** Builds the "open a site and scan it" tiles used in empty states. */
export function launchTiles(onLaunch, { hint = 'Open & scan' } = {}) {
  const grid = document.createElement('div');
  grid.className = 'launch-grid';
  for (const key of ['instagram', 'facebook', 'threads']) {
    const tile = document.createElement('button');
    tile.type = 'button';
    tile.className = 'launch-tile';
    tile.dataset.platform = key;
    const mark = document.createElement('span');
    mark.className = 'platform-mark';
    mark.dataset.platform = key;
    mark.style.setProperty('--mark-size', '32px');
    mark.append(icon(key, 18));
    const text = document.createElement('span');
    text.className = 'launch-tile-text';
    const strong = document.createElement('strong');
    strong.textContent = PLATFORM_META[key].label;
    const sub = document.createElement('span');
    sub.textContent = hint;
    text.append(strong, sub);
    tile.append(mark, text);
    tile.addEventListener('click', async () => {
      tile.disabled = true;
      try {
        await onLaunch(key);
      } finally {
        tile.disabled = false;
      }
    });
    grid.append(tile);
  }
  return grid;
}
