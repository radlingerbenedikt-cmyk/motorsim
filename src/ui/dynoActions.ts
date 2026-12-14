import { useStore } from '../state/store';
import { simClient } from '../worker/client';
import { runDb, type StoredRun } from '../storage/db';
import { DYNO_CHANNELS, type DynoChannel, type ManualControl } from '../physics/dyno/dynoSim';

/** Starts a dyno test in the worker; samples stream into the store (logger + instruments). */
export async function startDyno() {
  const s = useStore.getState();
  if (s.dynoRunning || s.busy) return;
  const live = Object.fromEntries(DYNO_CHANNELS.map((c) => [c.key, [] as number[]])) as unknown as Record<DynoChannel, number[]>;
  s.set({ dynoRunning: true, busy: true, error: null, ecuLive: null, dynoLive: live, dynoLast: null, dynoResult: null, dynoStatus: { message: 'Motor wird auf Startdrehzahl gebracht …', fraction: 0 } });
  try {
    const r = await simClient.request<'dyno'>(
      { type: 'dyno', cfg: s.cfg, op: s.op, settings: s.settings, dyno: s.dyno, ecu: s.dyno.ecu.enabled ? s.ecu : undefined, damage: validDamage() },
      undefined,
      (samples, message, fraction, ecu) => {
        for (const smp of samples) for (const c of DYNO_CHANNELS) live[c.key].push(smp[c.key]);
        const st = useStore.getState();
        st.set({ ecuLive: ecu, dynoTick: st.dynoTick + 1, dynoLast: samples.length ? samples[samples.length - 1] : st.dynoLast, dynoStatus: { message, fraction } });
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
    useStore.getState().set({ dynoRunning: false, busy: false });
  }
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
  simClient.send({ type: 'dynoStop' });
}

export function controlDyno(control: ManualControl) {
  simClient.send({ type: 'dynoControl', control });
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
