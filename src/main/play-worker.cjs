'use strict';
/** One process per AppID: Steam ties "in game" to a process. Nothing is written to disk. */
const port = process.parentPort;
const id = Number(process.argv[2]), expected = String(process.argv[3] || '');
const fail = code => { port.postMessage({ ok: false, code }); setTimeout(() => process.exit(1), 50); };
try {
  if (!Number.isSafeInteger(id) || id <= 0 || !/^\d{17}$/.test(expected)) throw Error();
  const client = require('steamworks.js').init(id);
  const account = () => String(client.localplayer.getSteamId().steamId64);
  if (account() !== expected) fail('account_changed');
  else if (!client.apps.isSubscribedApp(id)) fail('not_owned');
  else {
    port.postMessage({ ok: true });
    setInterval(() => { try { if (account() !== expected) fail('account_changed'); } catch { fail('steam_closed'); } }, 3000);
    port.on('message', event => { if (event.data === 'stop') process.exit(0); });
  }
} catch { fail('worker_refused'); }
