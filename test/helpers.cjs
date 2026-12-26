'use strict';
/** Builds small binary files in Steam's own formats, so parsers are tested without anyone's real data. */
const u32 = n => { const b = Buffer.alloc(4); b.writeUInt32LE(n >>> 0); return b; };
const str = s => Buffer.concat([Buffer.from(s), Buffer.from([0])]);

function keyValues(tree, table = null) {
  const key = k => { if (!table) return str(k); let i = table.indexOf(k); if (i < 0) i = table.push(k) - 1; return u32(i); };
  const node = object => Buffer.concat([...Object.entries(object).flatMap(([k, v]) =>
    typeof v === 'object' ? [Buffer.from([0]), key(k), node(v)] : typeof v === 'number' ? [Buffer.from([2]), key(k), u32(v)] : [Buffer.from([1]), key(k), str(v)]), Buffer.from([8])]);
  return node(tree);
}
const app = (id, name, type, extra = {}) => ({ appinfo: { appid: id, common: { name, type, ...extra } } });

function shard(apps) {
  const table = [], records = apps.map(a => Buffer.concat([Buffer.alloc(20, 7), keyValues(a, table)]));
  const strings = Buffer.concat(table.map(str)), data = Buffer.concat(records);
  let offset = 0;
  const index = records.map((record, i) => { const e = Buffer.alloc(80); e.writeUInt32LE(apps[i].appinfo.appid, 0); e.writeUInt32LE(offset, 4); e.writeUInt32LE(record.length, 8); offset += record.length; return e; });
  return Buffer.concat([u32(0x0756442a), u32(1), u32(0), u32(256), u32(apps.length), u32(apps.length * 80), u32(table.length), u32(strings.length), u32(data.length), u32(0), u32(0), ...index, strings, data]);
}
function legacy(version, apps) {
  const table = version === 41 ? [] : null, skip = version >= 40 ? 60 : 40;
  const body = Buffer.concat([...apps.map(a => { const kv = keyValues(a, table); return Buffer.concat([u32(a.appinfo.appid), u32(skip + kv.length), Buffer.alloc(skip), kv]); }), u32(0)]);
  const head = Buffer.concat([u32(0x07564400 | version), u32(1)]);
  if (!table) return Buffer.concat([head, body]);
  const offset = Buffer.alloc(8);
  offset.writeBigUInt64LE(BigInt(16 + body.length));
  return Buffer.concat([head, offset, body, u32(table.length), ...table.map(str)]);
}
const packages = list => Buffer.concat([u32(0x06565528), u32(1), ...list.map(([id, apps]) => Buffer.concat([u32(id), Buffer.alloc(32), keyValues({ [id]: { packageid: id, appids: Object.fromEntries(apps.map((a, i) => [i, a])) } })])), u32(0xffffffff)]);

const badgeRow = ({ id, name, text, hours = '1.5', have = 2, of = 6 }) => `<div id="badge_gamebadge_${id}_1_0" data-panel="{&quot;clickOnActivate&quot;:&quot;firstChild&quot;}" role="button" class="badge_row is_link">
<a class="badge_row_overlay" href="https://steamcommunity.com/id/x/gamecards/${id}/"></a><div class="badge_row_inner">
<div class="badge_title_row"><div class="badge_title_stats"><div class="badge_title_stats_content"><div class="badge_title_stats_drops"><span class="progress_info_bold">${text}</span></div><div class="badge_title_stats_playtime">&nbsp;${hours} hrs on record</div></div></div>
<div class="badge_title">\n\t${name}&nbsp;<span class="badge_view_details">View details</span></div></div><div class="badge_progress_info">${have} of ${of} cards collected</div></div></div>`;
const badgePage = (rows, { pages = 1, signedIn = true } = {}) => `<script>g_steamID = ${signedIn ? '"76561198000000001"' : 'false'};</script>${pages > 1 ? `<a class="pagelink" href="?p=2">2</a><a class="pagelink" href="?p=${pages}">${pages}</a>` : ''}${rows.map(badgeRow).join('')}`;
module.exports = { app, shard, legacy, packages, badgePage };
