'use strict';
/**
 * Runs in its own process. Talks to the running Steam client through Valve's own steamclient64.dll,
 * without announcing an AppID, so nothing shows up as being played. It only asks questions:
 * which apps the account owns, whether friends can see it, and which game is running.
 */
const path = require('node:path');
const [, , root, apiDll] = process.argv;
const port = process.parentPort;
const send = message => port.postMessage(message);

function open() {
  const koffi = require('koffi');
  process.env.PATH = root + ';' + process.env.PATH;
  const client = koffi.load(path.join(root, 'steamclient64.dll'));
  const api = koffi.load(apiDll);
  const advapi = koffi.load('advapi32.dll');
  const handle = client.func('void* CreateInterface(const char* name, int* code)')('SteamClient020', null);
  if (!handle) throw Error('No client interface');
  const pipe = api.func('int SteamAPI_ISteamClient_CreateSteamPipe(void* self)')(handle);
  const user = pipe && api.func('int SteamAPI_ISteamClient_ConnectToGlobalUser(void* self, int pipe)')(handle, pipe);
  if (!user) throw Error('No signed-in user');
  const get = (fn, version) => api.func(`void* SteamAPI_ISteamClient_${fn}(void* self, int user, int pipe, const char* version)`)(handle, user, pipe, version);
  const apps = get('GetISteamApps', 'STEAMAPPS_INTERFACE_VERSION008');
  const friends = get('GetISteamFriends', 'SteamFriends017');
  if (!apps) throw Error('No apps interface');
  const subscribed = api.func('bool SteamAPI_ISteamApps_BIsSubscribedApp(void* self, uint32_t app)');
  // GetPersonaState keeps saying Online after Invisible is picked in the current Steam interface.
  // Asking for the account's own entry gives the state Steam really uses.
  const persona = api.func('int SteamAPI_ISteamFriends_GetFriendPersonaState(void* self, uint64_t id)');
  const regGet = advapi.func('long __stdcall RegGetValueA(intptr_t key, const char* sub, const char* name, uint32_t flags, void* type, _Out_ uint32_t* data, _Inout_ uint32_t* size)');
  const HKCU = -2147483647;
  const dword = (sub, name) => {
    const data = [0], size = [4];
    return regGet(HKCU, sub, name, 0x10, null, data, size) === 0 ? data[0] : 0;
  };
  return {
    status() {
      const pid = dword('Software\\Valve\\Steam\\ActiveProcess', 'pid');
      let alive = false;
      try { process.kill(pid, 0); alive = pid > 0; } catch (error) { alive = error.code === 'EPERM'; }
      const accountId = dword('Software\\Valve\\Steam\\ActiveProcess', 'ActiveUser');
      return {
        alive, accountId,
        persona: friends && accountId ? persona(friends, 76561197960265728n + BigInt(accountId)) : null,
        runningApp: dword('Software\\Valve\\Steam', 'RunningAppID')
      };
    },
    owned: ids => ids.filter(id => subscribed(apps, id))
  };
}

try {
  const bridge = open();
  port.on('message', ({ data }) => {
    try { send({ id: data.id, value: bridge[data.method](data.arg) }); } catch { send({ id: data.id, failed: true }); }
  });
  send({ ready: true });
} catch {
  send({ ready: false });
  setTimeout(() => process.exit(1), 50);
}
