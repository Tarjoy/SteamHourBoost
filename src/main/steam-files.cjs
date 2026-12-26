'use strict';
/** Read-only access to the local Steam installation: accounts, installed apps, playtime, licenses. */
const fs = require('node:fs/promises');
const path = require('node:path');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const { AppError } = require('./errors.cjs');

const exec = promisify(execFile);
const ID_BASE = 76561197960265728n;
const toAccountId = steamId => Number(BigInt(steamId) - ID_BASE);
const toSteamId = accountId => String(ID_BASE + BigInt(accountId));

/** Parses text KeyValues (.vdf/.acf). Keys are lower-cased. */
function parseVdf(text) {
  const tokens = [];
  const re = /"((?:\\.|[^"\\])*)"|([{}])|\/\/[^\n]*/g;
  for (let m; (m = re.exec(text));) {
    if (m[2]) tokens.push({ brace: m[2] });
    else if (m[1] !== undefined) tokens.push({ text: m[1].replace(/\\(["\\])/g, '$1') });
  }
  let i = 0;
  function object() {
    const out = Object.create(null);
    while (i < tokens.length) {
      const key = tokens[i++];
      if (key.brace === '}') break;
      if (key.brace) continue;
      const value = tokens[i++];
      if (!value || value.brace === '}') break;
      out[key.text.toLowerCase()] = value.brace ? object() : value.text;
    }
    return out;
  }
  return object();
}

async function registry(key, value) {
  try {
    const { stdout } = await exec('reg.exe', ['query', key, '/v', value], { windowsHide: true, timeout: 5000 });
    return stdout.match(/REG_\w+\s+(.+)/)?.[1].trim() ?? null;
  } catch { return null; }
}

async function steamRoot() {
  if (process.platform !== 'win32') throw new AppError('unsupported_os');
  const found = await registry('HKCU\\Software\\Valve\\Steam', 'SteamPath');
  return path.normalize(found || path.join(process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)', 'Steam'));
}

async function steamRunning() {
  if (process.platform !== 'win32') return false;
  const pid = Number(await registry('HKCU\\Software\\Valve\\Steam\\ActiveProcess', 'pid'));
  if (!pid) return false;
  try { process.kill(pid, 0); } catch (error) { if (error.code !== 'EPERM') return false; }
  try {
    const { stdout } = await exec('tasklist.exe', ['/FI', 'PID eq ' + pid, '/FO', 'CSV', '/NH'], { windowsHide: true, timeout: 5000 });
    return /"steam\.exe"/i.test(stdout);
  } catch { return false; }
}

/** The account signed in to the running client, or null while Steam shows its sign-in window. */
async function activeAccount(root) {
  const active = Number(await registry('HKCU\\Software\\Valve\\Steam\\ActiveProcess', 'ActiveUser'));
  if (!active) return null;
  const steamId = toSteamId(active);
  let users = {};
  try { users = parseVdf(await fs.readFile(path.join(root, 'config', 'loginusers.vdf'), 'utf8')).users || {}; } catch { /* name is optional */ }
  return { steamId, accountId: active, name: users[steamId]?.personaname || users[steamId]?.accountname || 'Steam' };
}

async function installedApps(root) {
  const locations = new Set([path.normalize(root).toLowerCase()]);
  try {
    const folders = parseVdf(await fs.readFile(path.join(root, 'steamapps', 'libraryfolders.vdf'), 'utf8')).libraryfolders || {};
    for (const entry of Object.values(folders)) {
      const dir = typeof entry === 'string' ? entry : entry?.path;
      if (typeof dir === 'string' && path.isAbsolute(dir)) locations.add(path.normalize(dir).toLowerCase());
    }
  } catch { /* only the main folder */ }
  const apps = new Map();
  for (const dir of locations) {
    const appdir = path.join(dir, 'steamapps');
    for (const file of await fs.readdir(appdir).catch(() => [])) {
      if (!/^appmanifest_\d+\.acf$/i.test(file)) continue;
      try {
        const state = parseVdf(await fs.readFile(path.join(appdir, file), 'utf8')).appstate;
        const id = Number(state.appid);
        if (Number.isSafeInteger(id) && id > 0 && state.name) apps.set(id, state.name);
      } catch { /* unreadable manifest */ }
    }
  }
  return apps;
}

/** Minutes played per app as the client last synced them. */
async function localPlaytimes(root, accountId) {
  const out = new Map();
  try {
    const tree = parseVdf(await fs.readFile(path.join(root, 'userdata', String(accountId), 'config', 'localconfig.vdf'), 'utf8'));
    const apps = Object.values(tree)[0]?.software?.valve?.steam?.apps || {};
    for (const [id, app] of Object.entries(apps)) {
      const minutes = Number(app?.playtime);
      if (minutes > 0) out.set(Number(id), minutes);
    }
  } catch { /* optional */ }
  return out;
}

/** Valve's uniform random stream; the client uses it to mask the per-account license cache. */
class RandomStream {
  constructor(seed) { this.idum = -Math.abs(seed | 0); this.iy = 0; this.iv = []; }
  step() {
    const k = Math.trunc(this.idum / 127773);
    this.idum = 16807 * (this.idum - k * 127773) - 2836 * k;
    if (this.idum < 0) this.idum += 2147483647;
  }
  next() {
    if (this.idum <= 0 || !this.iy) {
      this.idum = -this.idum < 1 ? 1 : -this.idum;
      for (let j = 39; j >= 0; j--) { this.step(); if (j < 32) this.iv[j] = this.idum; }
      this.iy = this.iv[0];
    }
    this.step();
    const j = Math.trunc(this.iy / 67108864);
    this.iy = this.iv[j];
    this.iv[j] = this.idum;
    return this.iy;
  }
  int(low, high) {
    const span = high - low + 1, max = 0x7fffffff - (0x80000000 % span);
    let n;
    do n = this.next(); while (n > max);
    return low + (n % span);
  }
}

function unmaskLicenses(buffer, accountId) {
  const out = Buffer.from(buffer), random = new RandomStream(accountId);
  for (let i = 0; i < out.length; i++) out[i] ^= random.int(32, 126);
  return out.subarray(0, Math.max(0, out.length - 4));
}

/** Minimal protobuf walk over CMsgClientLicenseList. Only package id and owner id are read. */
function parseLicenses(buffer) {
  const varint = (buf, pos) => {
    let value = 0n, shift = 0n;
    for (;;) {
      if (pos >= buf.length || shift > 63n) throw Error('Bad varint');
      const byte = buf[pos++];
      value |= BigInt(byte & 127) << shift;
      if (byte < 128) return [value, pos];
      shift += 7n;
    }
  };
  const fields = function* (buf) {
    let pos = 0;
    while (pos < buf.length) {
      let tag;
      [tag, pos] = varint(buf, pos);
      const wire = Number(tag & 7n), field = Number(tag >> 3n);
      if (wire === 0) { let v; [v, pos] = varint(buf, pos); yield [field, Number(v)]; }
      else if (wire === 2) {
        let n;
        [n, pos] = varint(buf, pos);
        const end = pos + Number(n);
        if (end > buf.length) throw Error('Truncated field');
        yield [field, buf.subarray(pos, end)];
        pos = end;
      } else if (wire === 5) pos += 4;
      else if (wire === 1) pos += 8;
      else throw Error('Bad wire type');
    }
  };
  const list = [];
  for (const [field, value] of fields(buffer)) {
    if (field !== 2 || !Buffer.isBuffer(value)) continue;
    const license = { packageId: 0, ownerId: 0 };
    for (const [f, v] of fields(value)) {
      if (f === 1) license.packageId = v;
      else if (f === 12) license.ownerId = v;
    }
    list.push(license);
  }
  return list;
}

async function localLicenses(root, accountId) {
  try {
    const raw = await fs.readFile(path.join(root, 'userdata', String(accountId), 'config', 'licensecache'));
    return parseLicenses(unmaskLicenses(raw, accountId));
  } catch { return []; }
}

module.exports = { parseVdf, steamRoot, steamRunning, activeAccount, installedApps, localPlaytimes, localLicenses, parseLicenses, unmaskLicenses, toAccountId, toSteamId };
