import { useStore } from '../state/store';
import { simClient } from '../worker/client';

/** Runs one operating point (optionally with MBT search) in the physics worker. */
export async function runPoint(mbt: boolean) {
  const s = useStore.getState();
  s.set({ busy: true, error: null, progress: { message: mbt ? 'MBT-Suche …' : 'Rechne bis zum periodischen Zustand …', fraction: 0.1 } });
  try {
    const r = await simClient.request<'point'>(
      { type: 'point', cfg: s.cfg, op: s.op, settings: s.settings, mbt },
      (message, fraction) => useStore.getState().set({ progress: { message, fraction } }),
    );
    const op = mbt && r.mbtAdvance !== null ? { ...useStore.getState().op, sparkAdvance: Math.round(r.mbtAdvance * 2) / 2 } : useStore.getState().op;
    useStore.getState().set({
      result: r.result,
      mbtAdvance: r.mbtAdvance,
      op,
      runInfo: `${r.cycles} Arbeitsspiele à ${s.settings.dTheta}°KW in ${(r.ms / 1000).toFixed(2)} s · Sim-Faktor ${r.result.simFactor.toFixed(1)}`,
    });
  } catch (e) {
    useStore.getState().set({ error: (e as Error).message });
  } finally {
    useStore.getState().set({ busy: false, progress: null });
  }
}

