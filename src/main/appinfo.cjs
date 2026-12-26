'use strict';
/**
 * Read-only parsers for the metadata Steam keeps in <Steam>/appcache.
 *
 * Steam has shipped several binary layouts:
 *   v39/v40  one appinfo.vdf, inline keys
 *   v41      one appinfo.vdf, shared key table at the end of the file
 *   v42      appcache/appinfo/appinfo_XX.vdf, 256 shards, each with an index and a key table
 * v42 is what current clients write; the single file no longer exists there.
 */
const fs = require('node:fs/promises');
const path = require('node:path');

const MAX_FILE = 768 * 1024 * 1024;
const MAX_APP_ID = 4294967295;

function cstring(buffer, pos, end) {
  const stop = buffer.indexOf(0, pos);
  if (stop < pos || stop >= end) throw Error('Unterminated string');
  return [buffer.toString('utf8', pos, stop), stop + 1];
}

/** Parses a binary KeyValues tree. `strings` is the shared key table, or null for inline keys. */
function parseKeyValues(buffer, start, end, strings = null) {
  let pos = start;
  const need = n => { if (pos + n > end) throw Error('Truncated value'); };
  function node(depth) {
    if (depth > 64) throw Error('Nested too deeply');
    const out = Object.create(null);
    while (pos < end) {
      const tag = buffer[pos++];
      if (tag === 8 || tag === 11) return out;
      let key;
      if (strings) {
        need(4);
        key = strings[buffer.readUInt32LE(pos)];
        pos += 4;
        if (key === undefined) throw Error('Unknown key index');
      } else [key, pos] = cstring(buffer, pos, end);
      key = key.toLowerCase();
      switch (tag) {
        case 0: out[key] = node(depth + 1); break;
        case 1: [out[key], pos] = cstring(buffer, pos, end); break;
        case 2: case 4: case 6: need(4); out[key] = buffer.readUInt32LE(pos); pos += 4; break;
        case 3: need(4); out[key] = buffer.readFloatLE(pos); pos += 4; break;
        case 7: need(8); out[key] = buffer.readBigUInt64LE(pos).toString(); pos += 8; break;
        case 10: need(8); out[key] = buffer.readBigInt64LE(pos).toString(); pos += 8; break;
        case 5: {
          let done = false;
          while (pos + 2 <= end) { const c = buffer.readUInt16LE(pos); pos += 2; if (!c) { done = true; break; } }
          if (!done) throw Error('Unterminated wide string');
          break;
        }
        default: throw Error('Unsupported value type ' + tag);
      }
    }
    return out;
  }
  return node(0);
}

function pickLocalized(value) {
  if (typeof value === 'string') return value || null;
  if (!value || typeof value !== 'object') return null;
  return value.english || Object.values(value).find(v => typeof v === 'string' && v) || null;
}

/** Relative image paths of an app. Newer apps keep images in hashed folders, which are part of the path. */
function assetsFromCommon(common) {
  const full = common.library_assets_full || {};
  return {
    portrait: pickLocalized(full.library_capsule?.image),
    header: pickLocalized(common.header_image) || pickLocalized(full.library_header?.image),
    capsule: pickLocalized(common.small_capsule)
  };
}

function summarize(tree) {
  const common = (tree.appinfo || tree).common;
  if (!common || typeof common.name !== 'string' || !common.name.trim()) return null;
  return {
    name: common.name.trim(),
    type: String(common.type || '').toLowerCase(),
    parent: Number(common.parent || 0) || null,
    assets: assetsFromCommon(common)
  };
}

function readStringTable(buffer, pos, end, count) {
  if (count > 1_000_000) throw Error('Unreasonable string table');
  const strings = [];
  for (let i = 0; i < count; i++) {
    const [value, next] = cstring(buffer, pos, end);
    strings.push(value);
    pos = next;
  }
  return strings;
}

function* shardEntries(buffer) {
  const HEADER = 44, ENTRY = 80, SHA1 = 20; // each record starts with its own checksum
  if (buffer.length < HEADER) return;
  const count = buffer.readUInt32LE(16), indexSize = buffer.readUInt32LE(20);
  const stringCount = buffer.readUInt32LE(24), stringSize = buffer.readUInt32LE(28);
  if (indexSize !== count * ENTRY) return;
  const stringsAt = HEADER + indexSize, dataAt = stringsAt + stringSize;
  if (dataAt > buffer.length) return;
  const strings = readStringTable(buffer, stringsAt, dataAt, stringCount);
  for (let i = 0; i < count; i++) {
    const at = HEADER + i * ENTRY;
    const start = dataAt + buffer.readUInt32LE(at + 4), end = start + buffer.readUInt32LE(at + 8);
    if (end <= buffer.length) yield { id: buffer.readUInt32LE(at), start: start + SHA1, end, strings };
  }
}

function* legacyEntries(buffer, version) {
  let cursor = 8, limit = buffer.length, strings = null;
  if (version === 41) {
    if (buffer.length < 16) return;
    const offset = Number(buffer.readBigUInt64LE(8));
    if (!Number.isSafeInteger(offset) || offset < 16 || offset + 4 > buffer.length) return;
    strings = readStringTable(buffer, offset + 4, buffer.length, buffer.readUInt32LE(offset));
    cursor = 16;
    limit = offset;
  }
  const skip = version >= 40 ? 60 : 40;
  while (cursor + 8 <= limit) {
    const id = buffer.readUInt32LE(cursor);
    if (!id) return;
    const end = cursor + 8 + buffer.readUInt32LE(cursor + 4), start = cursor + 8 + skip;
    if (end > limit || end < start) return;
    yield { id, start, end, strings };
    cursor = end;
  }
}

/** Returns Map<appid, {name,type,parent,assets}>. A damaged record is skipped, never guessed. */
function parseAppInfo(buffer) {
  const out = new Map();
  if (buffer.length < 8) return out;
  const magic = buffer.readUInt32LE(0), version = magic & 255;
  if (magic >>> 8 !== 0x075644 || version < 39 || version > 42) return out;
  try {
    for (const { id, start, end, strings } of version === 42 ? shardEntries(buffer) : legacyEntries(buffer, version)) {
      try {
        const info = summarize(parseKeyValues(buffer, start, end, strings));
        if (info) out.set(id, info);
      } catch { /* damaged record */ }
    }
  } catch { /* damaged table: keep what was read */ }
  return out;
}

/** Finds the end of an inline-key tree; packageinfo records carry no length field. */
function skipTree(buffer, start) {
  let pos = start, depth = 0;
  while (pos < buffer.length) {
    const tag = buffer[pos++];
    if (tag === 8) { if (--depth < 0) return pos; continue; }
    const skipString = () => { const stop = buffer.indexOf(0, pos); if (stop < 0) return false; pos = stop + 1; return true; };
    if (!skipString()) return -1;
    if (tag === 0) depth++;
    else if (tag === 1) { if (!skipString()) return -1; }
    else if (tag === 2 || tag === 3 || tag === 4 || tag === 6) pos += 4;
    else if (tag === 7 || tag === 10) pos += 8;
    else return -1;
  }
  return -1;
}

/** Returns Map<packageid, appid[]> from packageinfo.vdf (v39/v40). */
function parsePackageInfo(buffer) {
  const out = new Map();
  if (buffer.length < 8) return out;
  const magic = buffer.readUInt32LE(0), version = magic & 255;
  if (magic >>> 8 !== 0x065655 || (version !== 39 && version !== 40)) return out;
  const header = version === 40 ? 36 : 28;
  let pos = 8;
  while (pos + 4 <= buffer.length) {
    const id = buffer.readUInt32LE(pos);
    if (id === 0xffffffff) break;
    const start = pos + header, end = skipTree(buffer, start);
    if (end < 0) break;
    try {
      const tree = parseKeyValues(buffer, start, end);
      const pkg = tree[String(id)] || Object.values(tree)[0];
      const apps = Object.values(pkg?.appids || {}).filter(n => Number.isInteger(n) && n > 0 && n <= MAX_APP_ID);
      if (apps.length) out.set(id, apps);
    } catch { /* damaged package */ }
    pos = end;
  }
  return out;
}

async function readSmall(file) {
  const stat = await fs.stat(file);
  if (stat.size > MAX_FILE) throw Error('File too large');
  return fs.readFile(file);
}

/** All app metadata the local client knows, across every layout. */
async function loadAppInfo(root) {
  const cache = path.join(root, 'appcache'), shardDir = path.join(cache, 'appinfo');
  const shards = (await fs.readdir(shardDir).catch(() => [])).filter(f => /^appinfo_[0-9a-z]+\.vdf$/i.test(f));
  const files = [path.join(cache, 'appinfo.vdf'), ...shards.map(f => path.join(shardDir, f))];
  const all = new Map();
  for (const file of files) {
    try { for (const [id, info] of parseAppInfo(await readSmall(file))) all.set(id, info); } catch { /* absent or locked */ }
  }
  return all;
}

async function loadPackageInfo(root) {
  try { return parsePackageInfo(await readSmall(path.join(root, 'appcache', 'packageinfo.vdf'))); } catch { return new Map(); }
}

module.exports = { parseKeyValues, parseAppInfo, parsePackageInfo, loadAppInfo, loadPackageInfo, assetsFromCommon };
