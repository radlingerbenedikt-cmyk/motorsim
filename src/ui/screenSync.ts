/**
 * Second screen: a dashboard window (same app, `?screen=dash`) for a second monitor.
 *
 * The main window owns the physics worker and stays the "host". Over a BroadcastChannel it
 * sends the live state (instrument values, logger samples, run status) to the screen
 * windows; the engine, ECU and dyno set-up are kept in step in both directions, so a map
 * edited on the second screen goes to the running engine. Actions that need the worker
 * (start, stop, pedal, manual control) are forwarded from the screen to the host.
 */
import { useStore, type State as AppState } from '../state/store';
import { setTheme } from './theme';
import { DYNO_CHANNELS, type DynoChannel, type ManualControl } from '../physics/dyno/dynoSim';

const CHANNEL = 'motorsim-screen';

export const SCREEN: string | null = typeof location !== 'undefined' ? new URLSearchParams(location.search).get('screen') : null;
export const isScreen = () => SCREEN !== null;

/** kept equal in both windows */
const SHARED = ['cfg', 'ecu', 'dyno', 'op', 'pedal', 'pedalOverride', 'presetId', 'settings'] as const;
/** host → screen only */
const HOST = ['dynoRunning', 'busy', 'dynoStatus', 'dynoLast', 'ecuLive', 'dynoResult', 'engineDamage', 'dynoRunSig', 'error'] as const;

type Key = (typeof SHARED)[number] | (typeof HOST)[number];
type Patch = Partial<Pick<AppState, Key>>;

export type ScreenAction = { name: 'start' } | { name: 'stop' } | { name: 'control'; arg: ManualControl } | { name: 'pedal'; arg: number } | { name: 'release' };

type Msg =
  | { type: 'hello'; full?: boolean }
  | { type: 'set'; patch: Patch }
  | { type: 'live-full'; live: Record<DynoChannel, number[]> | null }
  | { type: 'live-append'; data: Record<DynoChannel, number[]> }
  | { type: 'action'; action: ScreenAction };

let chan: BroadcastChannel | null = null;
let applying = false;
const channel = () => {
  if (!chan && typeof BroadcastChannel !== 'undefined') chan = new BroadcastChannel(CHANNEL);
  return chan;
};
const post = (m: Msg) => {
  try {
    channel()?.postMessage(m);
  } catch {
    /* closed */
  }
};

function pick(s: AppState, keys: readonly Key[]): Patch {
  const p: Record<string, unknown> = {};
  for (const k of keys) p[k] = s[k];
  return p as Patch;
}

function applyRemote(patch: Patch) {
  applying = true;
  try {
    useStore.getState().set(patch);
  } finally {
    applying = false;
  }
}

/* ------------------------------------------------------------------ */
/* host (main window)                                                 */

/** number of screens that said hello within the last seconds */
let lastHello = 0;
const screensOpen = () => Date.now() - lastHello < 6000;

export function initScreenHost(actions: { start: () => void; stop: () => void; control: (c: ManualControl) => void; pedal: (v: number) => void; release: () => void }) {
  const ch = channel();
  if (!ch) return () => {};
  let sentLen = 0;
  const sendFull = () => {
    const s = useStore.getState();
    post({ type: 'set', patch: pick(s, [...SHARED, ...HOST]) });
    post({ type: 'live-full', live: s.dynoLive });
    sentLen = s.dynoLive ? s.dynoLive.t.length : 0;
  };
  ch.onmessage = (e: MessageEvent<Msg>) => {
    const m = e.data;
    if (m.type === 'hello') {
      const fresh = !screensOpen();
      lastHello = Date.now();
      if (fresh || m.full !== false) sendFull();
    } else if (m.type === 'set') applyRemote(m.patch);
    else if (m.type === 'action') {
      const a = m.action;
      if (a.name === 'start') actions.start();
      else if (a.name === 'stop') actions.stop();
      else if (a.name === 'control') actions.control(a.arg);
      else if (a.name === 'pedal') actions.pedal(a.arg);
      else if (a.name === 'release') actions.release();
    }
  };
  const unsub = useStore.subscribe((s, prev) => {
    if (!screensOpen()) return;
    // also edits that came from a screen: the other screens follow (the sender ignores the echo)
    const changed = [...SHARED, ...HOST].filter((k) => s[k] !== prev[k]);
    if (changed.length) post({ type: 'set', patch: pick(s, changed) });
    // logger: new run → full copy, otherwise only the new samples
    if (s.dynoLive !== prev.dynoLive) {
      post({ type: 'live-full', live: s.dynoLive });
      sentLen = s.dynoLive ? s.dynoLive.t.length : 0;
    } else if (s.dynoTick !== prev.dynoTick && s.dynoLive) {
      const L = s.dynoLive;
      const n = L.t.length;
      if (n < sentLen) {
        post({ type: 'live-full', live: L });
      } else if (n > sentLen) {
        const data = {} as Record<DynoChannel, number[]>;
        for (const c of DYNO_CHANNELS) data[c.key] = L[c.key].slice(sentLen);
        post({ type: 'live-append', data });
      }
      sentLen = n;
    }
  });
  return () => {
    unsub();
    ch.onmessage = null;
  };
}

/** opens the dashboard window; on a second monitor when the browser can tell where it is */
export async function openSecondScreen() {
  const url = `${location.pathname}?screen=dash`;
  let features = 'popup,width=1600,height=900';
  try {
    // Window Management API (Chromium): place the window on another screen
    const w = window as unknown as { getScreenDetails?: () => Promise<{ screens: { isPrimary: boolean; availLeft: number; availTop: number; availWidth: number; availHeight: number }[]; currentScreen: unknown }> };
    if (w.getScreenDetails) {
      const d = await w.getScreenDetails();
      const other = d.screens.find((sc) => sc !== d.currentScreen);
      if (other) features = `popup,left=${other.availLeft},top=${other.availTop},width=${other.availWidth},height=${other.availHeight}`;
    }
  } catch {
    /* permission refused: normal window */
  }
  const win = window.open(url, 'motorsim-screen2', features);
  if (!win) alert('Das Fenster wurde vom Browser blockiert. Bitte Pop-ups für diese Seite erlauben.');
}

/* ------------------------------------------------------------------ */
/* screen window                                                      */

/** last time the host answered (for the connection display) */
let lastHost = 0;
export const hostAlive = () => Date.now() - lastHost < 5000;

export function initScreenClient() {
  const ch = channel();
  if (!ch) return () => {};
  ch.onmessage = (e: MessageEvent<Msg>) => {
    const m = e.data;
    lastHost = Date.now();
    if (m.type === 'set') applyRemote(m.patch);
    else if (m.type === 'live-full') {
      const live = m.live ? (Object.fromEntries(DYNO_CHANNELS.map((c) => [c.key, [...(m.live![c.key] ?? [])]])) as Record<DynoChannel, number[]>) : null;
      const st = useStore.getState();
      st.set({ dynoLive: live, dynoTick: st.dynoTick + 1 });
    } else if (m.type === 'live-append') {
      const st = useStore.getState();
      const L = st.dynoLive;
      if (!L) return;
      for (const c of DYNO_CHANNELS) {
        const a = m.data[c.key];
        if (a) for (const v of a) L[c.key].push(v);
      }
      st.set({ dynoTick: st.dynoTick + 1 });
    }
  };
  // engine / ECU / set-up edits made on the screen go back to the host
  const unsub = useStore.subscribe((s, prev) => {
    if (applying) return;
    const changed = SHARED.filter((k) => s[k] !== prev[k]);
    if (changed.length) post({ type: 'set', patch: pick(s, changed) });
  });
  post({ type: 'hello' });
  const hb = setInterval(() => post({ type: 'hello', full: false }), 2000);
  // skin follows the main window
  const onStorage = (e: StorageEvent) => {
    if (e.key === 'motorsim.theme' && e.newValue) setTheme(e.newValue);
  };
  window.addEventListener('storage', onStorage);
  return () => {
    window.removeEventListener('storage', onStorage);
    clearInterval(hb);
    unsub();
    ch.onmessage = null;
  };
}

/** forwards a worker action from the screen window to the host */
export function screenAction(action: ScreenAction) {
  post({ type: 'action', action });
}
