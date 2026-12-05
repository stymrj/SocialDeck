/**
 * Pure helpers for the tools that go beyond bulk actions: follower snapshots,
 * ZIP archives, direct video links and scheduled batches.
 */

/**
 * Compares the current followers with the previous snapshot.
 * @param {[string, string][] | null} previous Pairs of `[id, username]`, or null on the first run.
 * @param {{ id: string, title: string }[]} current
 * @returns {{ lost: [string, string][], gained: [string, string][] }}
 */
export function diffFollowers(previous, current) {
  if (!previous) return { lost: [], gained: [] };
  const now = new Set(current.map((item) => item.id));
  const before = new Set(previous.map(([id]) => id));
  return {
    lost: previous.filter(([id]) => !now.has(id)),
    gained: current.filter((item) => !before.has(item.id)).map((item) => [item.id, item.title]),
  };
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

export function crc32(bytes) {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) crc = CRC_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

/**
 * Builds a ZIP archive without compression (photos and videos are already compressed).
 * Stays under the 4 GB limit of the plain ZIP format; `add` throws beyond it.
 */
export function createZip() {
  const encoder = new TextEncoder();
  const parts = [];
  const directory = [];
  const names = new Set();
  let offset = 0;

  const header = (signature, size) => {
    const view = new DataView(new ArrayBuffer(size));
    view.setUint32(0, signature, true);
    return view;
  };

  return {
    get count() {
      return directory.length;
    },
    /** @param {string} name @param {Uint8Array} bytes */
    add(name, bytes) {
      let unique = name;
      for (let n = 2; names.has(unique); n++) unique = name.replace(/(\.[^.]*)?$/, `-${n}$1`);
      names.add(unique);
      const nameBytes = encoder.encode(unique);
      if (offset + bytes.length + nameBytes.length + 30 > 0xfff00000) {
        throw new Error('The archive is full (4 GB). Download it and run the rest separately.');
      }
      const crc = crc32(bytes);
      const local = header(0x04034b50, 30);
      local.setUint16(4, 20, true);
      local.setUint16(6, 0x0800, true); // UTF-8 names
      local.setUint16(12, 0x21, true); // 1980-01-01, the earliest valid date
      local.setUint32(14, crc, true);
      local.setUint32(18, bytes.length, true);
      local.setUint32(22, bytes.length, true);
      local.setUint16(26, nameBytes.length, true);
      parts.push(local.buffer, nameBytes, bytes);
      directory.push({ nameBytes, crc, size: bytes.length, offset });
      offset += 30 + nameBytes.length + bytes.length;
      return unique;
    },
    /** @returns {Blob} */
    finish() {
      const out = [...parts];
      let size = 0;
      for (const entry of directory) {
        const central = header(0x02014b50, 46);
        central.setUint16(4, 20, true);
        central.setUint16(6, 20, true);
        central.setUint16(8, 0x0800, true);
        central.setUint16(14, 0x21, true);
        central.setUint32(16, entry.crc, true);
        central.setUint32(20, entry.size, true);
        central.setUint32(24, entry.size, true);
        central.setUint16(28, entry.nameBytes.length, true);
        central.setUint32(42, entry.offset, true);
        out.push(central.buffer, entry.nameBytes);
        size += 46 + entry.nameBytes.length;
      }
      const end = header(0x06054b50, 22);
      end.setUint16(8, directory.length, true);
      end.setUint16(10, directory.length, true);
      end.setUint32(12, size, true);
      end.setUint32(16, offset, true);
      out.push(end.buffer);
      return new Blob(out, { type: 'application/zip' });
    },
  };
}

/** File name for one media file of a post: date, post id and position. */
export function mediaFileName(item, index, file) {
  const day = item.timestamp ? new Date(item.timestamp).toISOString().slice(0, 10) : 'undated';
  let extension = file.video ? 'mp4' : 'jpg';
  try {
    const found = new URL(file.url).pathname.match(/\.(jpe?g|png|webp|heic|mp4|mov)$/i);
    if (found) extension = found[1].toLowerCase();
  } catch {
    // Keep the default extension.
  }
  const safeId = String(item.id).replace(/[^\w-]/g, '_');
  return `${day}_${item.flags?.story ? 'story_' : ''}${safeId}${index ? `_${index + 1}` : ''}.${extension}`;
}

/**
 * Finds complete video files in the JSON an Instagram or Threads page embeds in its
 * script tags (`"video_versions":[{…,"url":"…"}]`, best quality first).
 *
 * @param {string} text
 * @returns {{ id: string, url: string, posterUrl: string }[]}
 */
export function extractMetaVideos(text) {
  if (typeof text !== 'string' || !text.includes('video_versions')) return [];
  const STRING = '"(?:[^"\\\\]|\\\\.)*"';
  const decode = (literal) => {
    try {
      const value = JSON.parse(literal);
      return typeof value === 'string' && value.startsWith('https://') ? value : '';
    } catch {
      return '';
    }
  };
  const pathOf = (url) => {
    try {
      return new URL(url).pathname;
    } catch {
      return url;
    }
  };
  const lists = [...text.matchAll(/"video_versions":\[/g)].map((match) => {
    const start = match.index + match[0].length;
    const end = text.indexOf(']', start);
    return { start: match.index, end: end < 0 ? start : end, body: end < 0 ? '' : text.slice(start, end) };
  });
  const seen = new Set();
  const videos = [];
  for (const [index, list] of lists.entries()) {
    const first = list.body.match(new RegExp(`"url":(${STRING})`));
    const url = first ? decode(first[1]) : '';
    if (!url || seen.has(pathOf(url))) continue;
    seen.add(pathOf(url));
    // Metadata is read only up to the neighbouring videos, so it cannot come from one of them.
    const floor = index > 0 ? lists[index - 1].end : 0;
    const ceiling = index + 1 < lists.length ? lists[index + 1].start : text.length;
    const around = text.slice(Math.max(floor, list.start - 4000), Math.min(ceiling, list.end + 4000));
    const code = around.match(/"code":"([\w-]{5,})"/);
    const poster = around.match(new RegExp(`"image_versions2":\\{"candidates":\\[\\{[^\\]]*?"url":(${STRING})`));
    videos.push({ id: code ? code[1] : '', url, posterUrl: poster ? decode(poster[1]) : '' });
  }
  return videos;
}

/** Local calendar day, used to count a schedule's daily batch. */
export const dayKey = (time = Date.now()) => {
  const date = new Date(time);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
};

/**
 * Items a schedule may act on now: what is left of today's allowance.
 * @param {{ queue: object[], perDay: number, day?: string, doneToday?: number, paused?: boolean }} schedule
 */
export function dueItems(schedule, now = Date.now()) {
  if (schedule.paused || !schedule.queue?.length) return [];
  const used = schedule.day === dayKey(now) ? schedule.doneToday ?? 0 : 0;
  return schedule.queue.slice(0, Math.max(0, schedule.perDay - used));
}
