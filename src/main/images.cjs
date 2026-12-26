'use strict';
/** Cover lookup: own cache, Steam's local cache, Steam's CDNs, then store metadata. */
const fs = require('node:fs/promises');
const path = require('node:path');

const HOSTS = ['shared.akamai.steamstatic.com', 'shared.fastly.steamstatic.com'];
const MISS_TTL = 24 * 3600e3, MAX_BYTES = 8 * 1024 * 1024;
const safePath = value => typeof value === 'string' && /^(?:[0-9a-f]{40}\/)?[\w.-]+\.(?:jpg|jpeg|png)$/i.test(value);

function imageType(buffer) {
  if (buffer.length > 3 && buffer[0] === 0xff && buffer[1] === 0xd8) return 'image/jpeg';
  if (buffer.length > 8 && buffer.readUInt32BE(0) === 0x89504e47) return 'image/png';
  return null;
}

/** Every remote address worth trying, most specific first. Hashed folders only exist on the new hosts. */
function coverUrls(id, assets = {}) {
  const names = [...new Set([assets.portrait, 'library_600x900.jpg', assets.header, 'header.jpg', assets.capsule].filter(safePath))];
  const urls = [];
  for (const name of names) for (const host of HOSTS) urls.push(`https://${host}/store_item_assets/steam/apps/${id}/${name}`);
  return urls;
}

class ImageStore {
  constructor({ dir, fetch = globalThis.fetch, lookup, concurrency = 6 }) {
    Object.assign(this, { dir, fetch, lookup, free: concurrency, waiting: [], jobs: new Map(), misses: new Map(), root: null, assets: new Map() });
  }

  setLibrary(root, items) { this.root = root; this.assets = new Map(items.map(item => [item.id, item.assets])); this.misses.clear(); }

  get(id) {
    if (!this.jobs.has(id)) this.jobs.set(id, this.load(id).finally(() => this.jobs.delete(id)));
    return this.jobs.get(id);
  }

  async load(id) {
    const file = path.join(this.dir, id + '.img');
    const read = async target => { try { const data = await fs.readFile(target); return imageType(data) ? data : null; } catch { return null; } };
    const cached = await read(file) || await this.fromSteam(id, read);
    if (cached) return { data: cached, type: imageType(cached) };
    if (Date.now() - (this.misses.get(id) || 0) < MISS_TTL) return null;
    const { data, offline } = await this.limited(() => this.fromNetwork(id));
    if (!data) { if (!offline) this.misses.set(id, Date.now()); return null; }
    try { await fs.mkdir(this.dir, { recursive: true }); await fs.writeFile(file, data); } catch { /* cache is optional */ }
    return { data, type: imageType(data) };
  }

  async fromSteam(id, read) {
    if (!this.root) return null;
    const base = path.join(this.root, 'appcache', 'librarycache', String(id));
    const assets = this.assets.get(id) || {};
    for (const name of [assets.portrait, 'library_600x900.jpg', 'library_capsule.jpg'].filter(safePath)) {
      const data = await read(path.join(base, name));
      if (data) return data;
    }
    for (const entry of await fs.readdir(base, { withFileTypes: true }).catch(() => [])) {
      if (!entry.isDirectory()) continue;
      for (const name of ['library_capsule.jpg', 'library_600x900.jpg']) {
        const data = await read(path.join(base, entry.name, name));
        if (data) return data;
      }
    }
    return null;
  }

  async fromNetwork(id) {
    let offline = false;
    const attempt = async url => {
      try {
        const response = await this.fetch(url, { signal: AbortSignal.timeout(10000) });
        if (!response.ok) { if (response.status === 429 || response.status >= 500) offline = true; return null; }
        const data = Buffer.from(await response.arrayBuffer());
        return data.length <= MAX_BYTES && imageType(data) ? data : null;
      } catch { offline = true; return null; }
    };
    const tried = new Set();
    const tryAll = async assets => {
      for (const url of coverUrls(id, assets)) {
        if (tried.has(url)) continue;
        tried.add(url);
        const data = await attempt(url);
        if (data) return data;
      }
      return null;
    };
    let data = await tryAll(this.assets.get(id));
    if (!data && this.lookup) try { const info = await this.lookup(id); if (info?.assets) data = await tryAll(info.assets); } catch { offline = true; }
    return { data, offline };
  }

  async limited(task) {
    if (this.free > 0) this.free--; else await new Promise(resolve => this.waiting.push(resolve));
    try { return await task(); } finally { const next = this.waiting.pop(); if (next) next(); else this.free++; } // newest first: what is on screen now
  }

  async clear() { await fs.rm(this.dir, { recursive: true, force: true }); this.misses.clear(); }
}
module.exports = { ImageStore, coverUrls, imageType };
