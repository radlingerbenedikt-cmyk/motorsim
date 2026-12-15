import { useStore } from '../state/store';
import { runSig } from '../physics/tuning/course';
import { isScreen, screenAction } from './screenSync';
import { simClient } from '../worker/client';
import { runDb, type StoredRun } from '../storage/db';
import { DYNO_CHANNELS, LIVE_ENGINE_KEYS, type DynoChannel, type LiveUpdate, type ManualControl } from '../physics/dyno/dynoSim';

const LIVE_MAX = 80_000;

/** Starts a dyno test in the worker; samples stream into the store (logger + instruments). */
export async function startDyno() {
  if (isScreen()) return screenAction({ name: 'start' });
  const s = useStore.getState();
  if (s.dynoRunning || s.busy) return;
  const live = Object.fromEntries(DYNO_CHANNELS.map((c) => [c.key, [] as number[]])) as unknown as Record<DynoChannel, number[]>;
  s.set({ dynoRunning: true, busy: true, error: null, ecuLive: null, dynoLive: live, dynoLast: null, dynoResult: null, dynoStatus: { message: 'Motor wird auf Startdrehzahl gebracht …', fraction: 0 } });
  s.set({ pedalOverride: false, dynoRunSig: runSig(s.cfg, s.ecu, s.dyno) });
  if (s.dyno.test.mode === 'manual') s.set({ pedal: Math.round(s.dyno.test.throttle * 100) });
  const unsubscribe = watchLiveChanges();
  try {
    const r = await simClient.request<'dyno'>(
      { type: 'dyno', cfg: s.cfg, op: s.op, settings: s.settings, dyno: s.dyno, ecu: s.dyno.ecu.enabled ? s.ecu : undefined, damage: validDamage() },
      undefined,
      (samples, message, fraction, ecu, liveMsg) => {
        for (const smp of samples) for (const c of DYNO_CHANNELS) live[c.key].push(smp[c.key]);
        // long endurance runs: keep the logger bounded (halve the resolution of the older record)
        if (live.t.length > LIVE_MAX) for (const c of DYNO_CHANNELS) live[c.key] = live[c.key].filter((_, k) => k % 2 === 0);
        const st = useStore.getState();
        st.set({ ecuLive: ecu, dynoTick: st.dynoTick + 1, dynoLast: samples.length ? samples[samples.length - 1] : st.dynoLast, dynoStatus: { message, fraction } });
        if (liveMsg) st.set({ liveNote: liveMsg });
      },
    );
    useStore.getState().set({
      dynoResult: r.result,
      engineDamage: r.result.damage,
      dynoStatus: { message: r.result.aborted ? `Abbruch: ${r.result.message}` : `fertig: ${r.result.simSeconds.toFixed(1)} s Prüfstandszeit in ${r.result.wallSeconds.toFixed(0)} s Rechenzeit`, fraction: 1 },
    });
  } catch (e) {
    useStore.getState().set({ error: (e as Error).message });
  } finally {
    unsubscribe();
    useStore.getState().set({ dynoRunning: false, busy: false });
  }
}

/**
 * While a test runs, edits of the ECU calibration and of the engine data the cycle model
 * reads every cycle (injection hardware, combustion, heat transfer, friction, limits) go
 * to the running engine at once (debounced 150 ms). All other engine edits (geometry,
 * valves, pipes, charging, masses, fuel) rebuild the running engine (debounced 400 ms).
 */
function watchLiveChanges(): () => void {
  let timer: ReturnType<typeof setTimeout> | null = null;
  let pending: LiveUpdate = {};
  const flush = () => {
    timer = null;
    if (pending.rebuild) pending.engine = undefined;
    if (pending.ecu || pending.engine || pending.rebuild) simClient.send({ type: 'dynoUpdate', update: pending });
    pending = {};
  };
  const unsub = useStore.subscribe((st, prev) => {
    if (!st.dynoRunning) return;
    let changed = false;
    if (st.ecu !== prev.ecu && st.dyno.ecu.enabled) {
      pending.ecu = st.ecu;
      changed = true;
    }
    if (st.cfg !== prev.cfg) {
      for (const k of LIVE_ENGINE_KEYS) {
        if (st.cfg[k] !== prev.cfg[k]) {
          pending.engine = { ...pending.engine, [k]: st.cfg[k] };
          changed = true;
        }
      }
      const others = (Object.keys(st.cfg) as (keyof typeof st.cfg)[]).filter((k) => !(LIVE_ENGINE_KEYS as readonly string[]).includes(k) && k !== 'name' && st.cfg[k] !== prev.cfg[k]);
      if (others.length) {
        // geometry, valves, pipes, charging …: the running engine is rebuilt
        pending.rebuild = st.cfg;
        changed = true;
      }
    }
    // "Spielwiese" trims: straight to the running test
    if (st.dyno.play !== prev.dyno.play && st.dyno.play) controlDyno({ play: st.dyno.play });
    if (changed) {
      if (pending.rebuild) st.set({ liveNote: 'Motor wird im Lauf umgebaut …' });
      if (timer) clearTimeout(timer);
      timer = setTimeout(flush, pending.rebuild ? 400 : 150);
    }
  });
  return () => {
    if (timer) {
      clearTimeout(timer);
      flush();
    }
    unsub();
    useStore.getState().set({ liveNote: null });
  };
}

/** stored damage only if it belongs to the current engine (same cylinder count) */
function validDamage() {
  const s = useStore.getState();
  const d = s.engineDamage;
  return d && d.pistonT.length === s.cfg.layout.cylinders.length ? d : null;
}

/** Reset: new engine (all damage and accumulated fatigue removed). */
export function resetDamage() {
  useStore.getState().set({ engineDamage: null });
}

export function stopDyno() {
  if (isScreen()) return screenAction({ name: 'stop' });
  simClient.send({ type: 'dynoStop' });
}

export function controlDyno(control: ManualControl) {
  if (isScreen()) return screenAction({ name: 'control', arg: control });
  simClient.send({ type: 'dynoControl', control });
}

/** operator's pedal: kept in the store (shared by the dyno view and the dashboard), sent to a running test */
export function setPedal(v: number) {
  if (isScreen()) {
    useStore.getState().set({ pedal: v });
    return screenAction({ name: 'pedal', arg: v });
  }
  const s = useStore.getState();
  s.set({ pedal: v });
  if (s.dynoRunning && (s.dyno.test.mode === 'manual' || s.dyno.test.mode === 'program')) {
    controlDyno({ throttle: v / 100 });
    if (s.dyno.test.mode === 'program') s.set({ pedalOverride: true });
  }
}

/** test program: hand the pedal back to the program */
export function releasePedal() {
  if (isScreen()) return screenAction({ name: 'release' });
  controlDyno({ programPedal: true });
  useStore.getState().set({ pedalOverride: false });
}

export async function loadRuns() {
  try {
    const runs = await runDb.list();
    runs.sort((a, b) => b.savedAt.localeCompare(a.savedAt));
    useStore.getState().set({ runs });
  } catch (e) {
    useStore.getState().set({ error: `Läufe konnten nicht geladen werden: ${(e as Error).message}` });
  }
}

export async function saveRun(name: string) {
  const s = useStore.getState();
  if (!s.dynoResult) return;
  const run: StoredRun = {
    id: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
    name: name.trim() || `${s.cfg.name} ${new Date().toLocaleString('de-DE')}`,
    savedAt: new Date().toISOString(),
    cfg: s.cfg,
    dyno: s.dyno,
    result: s.dynoResult,
    ecu: s.dyno.ecu.enabled ? s.ecu : undefined,
  };
  await runDb.save(run);
  await loadRuns();
  const st = useStore.getState();
  st.set({ overlay: [...st.overlay, run.id] });
}

export async function deleteRun(id: string) {
  await runDb.remove(id);
  const st = useStore.getState();
  st.set({ overlay: st.overlay.filter((x) => x !== id) });
  await loadRuns();
}

/** Full-load MBT spark curve of the current engine (rpm sweep with MBT search) → dyno spark table. */
export async function mbtSparkTable() {
  const s = useStore.getState();
  if (s.busy) return;
  s.set({ busy: true, error: null, progress: { message: 'MBT-Kennlinie …', fraction: 0 } });
  try {
    const rpms = s.dyno.spark.rpm;
    const r = await simClient.request<'sweep'>(
      { type: 'sweep', kind: 'rpm', cfg: s.cfg, op: { ...s.op, throttle: s.dyno.test.throttle, lambda: s.dyno.test.lambda }, settings: s.settings, values: rpms, mbt: true },
      (message, fraction) => useStore.getState().set({ progress: { message: `MBT-Kennlinie: ${message}`, fraction } }),
    );
    const st = useStore.getState();
    st.set({ dyno: { ...st.dyno, spark: { rpm: [...rpms], advance: r.points.map((p) => Math.round(p.spark)) } } });
  } catch (e) {
    useStore.getState().set({ error: (e as Error).message });
  } finally {
    useStore.getState().set({ busy: false, progress: null });
  }
}
