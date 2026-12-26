import { errorText } from './i18n.js';
import { toast } from './overlay.js';

/** Shared state. `state` mirrors the main process; `library` is sent separately because it is large. */
export const store = { state: null, library: [], byId: new Map(), version: '', update: null, view: 'home', maximized: false };

export function setLibrary({ items }) {
  store.library = items;
  store.byId = new Map(items.map(item => [item.id, item]));
}

/** Runs a main-process action and shows a translated message if it fails. Returns undefined on failure. */
export async function act(name, ...args) {
  const result = await window.shb[name](...args);
  if (result.ok) return result.value ?? true;
  if (result.code !== 'cancelled') toast(errorText(result.code), true);
  return undefined;
}

let received = 0;
export function setState(state) { store.state = state; received = performance.now(); }
export function elapsed() {
  const { session } = store.state;
  return session.status === 'running' ? session.elapsed + (performance.now() - received) / 1000 : session.elapsed;
}
/** Seconds this game has been running in the current session. */
export const playedFor = id => Math.max(0, elapsed() - (store.state.session.since[id] || 0));
export const connected = () => ['ready', 'offline'].includes(store.state.connection.status) || (store.state.connection.status === 'loading' && store.library.length > 0);
