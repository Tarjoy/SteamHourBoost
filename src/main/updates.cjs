'use strict';
/** Asks GitHub which version is the newest. Nothing is downloaded or installed: the user opens the release page. */
const { AppError } = require('./errors.cjs');
const LATEST = 'https://api.github.com/repos/Tarjoy/SteamHourBoost/releases/latest';
const PAGE = 'https://github.com/Tarjoy/SteamHourBoost/releases/latest';

const parts = version => /^v?(\d{1,6})\.(\d{1,6})\.(\d{1,6})$/.exec(String(version))?.slice(1).map(Number);
function isNewer(candidate, current) {
  const a = parts(candidate), b = parts(current);
  if (!a || !b) return false;
  const i = a.findIndex((n, k) => n !== b[k]);
  return i >= 0 && a[i] > b[i];
}

/** The newer version as "1.2.3", or null when this one is current. */
async function newerVersion(current, fetch) {
  let tag;
  try {
    const response = await fetch(LATEST, { headers: { accept: 'application/vnd.github+json' }, signal: AbortSignal.timeout(15000) });
    if (!response.ok) throw Error('status ' + response.status);
    tag = (await response.json()).tag_name;
  } catch { throw new AppError('update_failed'); }
  if (!parts(tag)) throw new AppError('update_failed');
  return isNewer(tag, current) ? parts(tag).join('.') : null;
}
module.exports = { newerVersion, isNewer, PAGE };
