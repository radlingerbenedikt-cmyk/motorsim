import { useStore } from '../state/store';
import { ecuDb } from '../storage/db';
import { cloneEcu, defaultEcuConfig, ecuEngineData, normalizeEcu, type EcuConfig, type TableId } from '../physics/ecu/config';
import { cloneTable, lookup, validateTable, type AxisInputs, type EcuTable } from '../physics/ecu/tables';
import { download } from './exportUtils';

const UNDO_DEPTH = 100;

/** replaces one table of the active calibration (with undo) */
export function commitTable(id: TableId, next: EcuTable) {
  const s = useStore.getState();
  const err = validateTable(next);
  if (err) {
    s.set({ error: `Kennfeld ${next.name}: ${err}` });
    return;
  }
  const prev = s.ecu.tables[id];
  const undo = [...s.ecuUndo, { id, table: cloneTable(prev) }].slice(-UNDO_DEPTH);
  s.set({ ecu: { ...s.ecu, tables: { ...s.ecu.tables, [id]: next } }, ecuUndo: undo, ecuRedo: [] });
}

export function undoTable() {
  const s = useStore.getState();
  const u = s.ecuUndo[s.ecuUndo.length - 1];
  if (!u) return;
  const cur = s.ecu.tables[u.id];
  s.set({
    ecu: { ...s.ecu, tables: { ...s.ecu.tables, [u.id]: u.table } },
    ecuUndo: s.ecuUndo.slice(0, -1),
    ecuRedo: [...s.ecuRedo, { id: u.id, table: cloneTable(cur) }],
    ecuTable: u.id,
  });
}

export function redoTable() {
  const s = useStore.getState();
  const r = s.ecuRedo[s.ecuRedo.length - 1];
  if (!r) return;
  const cur = s.ecu.tables[r.id];
  s.set({
    ecu: { ...s.ecu, tables: { ...s.ecu.tables, [r.id]: r.table } },
    ecuRedo: s.ecuRedo.slice(0, -1),
    ecuUndo: [...s.ecuUndo, { id: r.id, table: cloneTable(cur) }],
    ecuTable: r.id,
  });
}

/** changes a settings section of the active calibration */
export function setEcu<K extends keyof EcuConfig>(key: K, value: EcuConfig[K]) {
  const s = useStore.getState();
  s.set({ ecu: { ...s.ecu, [key]: value } });
}

/** takes the engine data (displacement, cylinders, fuel, injector size) from the engine build */
export function ecuFromEngine() {
  const s = useStore.getState();
  const e = ecuEngineData(s.cfg);
  s.set({
    ecu: {
      ...s.ecu,
      engine: { cylDisplacement: e.cylDisplacement, nCyl: e.nCyl, afrStoich: e.afrStoich, fuelDensity: e.fuelDensity },
      injector: { ...s.ecu.injector, flowCcMin: e.injectorFlow ?? s.ecu.injector.flowCcMin },
    },
  });
}

/** base calibration of the default engine (scaled for the current engine data) */
export function resetEcu() {
  const s = useStore.getState();
  s.set({ ecu: defaultEcuConfig(ecuEngineData(s.cfg)), ecuUndo: [], ecuRedo: [] });
}

/** A/B: stores the active calibration as B */
export function storeB() {
  const s = useStore.getState();
  s.set({ ecuB: cloneEcu(s.ecu) });
}

/** A/B: swaps active calibration and B */
export function swapAB() {
  const s = useStore.getState();
  if (!s.ecuB) return;
  s.set({ ecu: s.ecuB, ecuB: cloneEcu(s.ecu), ecuUndo: [], ecuRedo: [] });
}

/** fuel table used by the active fuel mode */
export function activeFuelTable(c: EcuConfig): TableId {
  return c.fuelMode === 'speedDensity' ? 've' : c.fuelMode === 'alphaN' ? 'veAlphaN' : 'mafCal';
}

/**
 * Moves the learned long-term trim into the active fuel table:
 * z_new = z · (1 + LTFT/100) at every break point (LTFT looked up at the break point),
 * then clears the LTFT table – the "accept adaptation" step of a calibration session.
 */
export function foldLtft() {
  const s = useStore.getState();
  const id = activeFuelTable(s.ecu);
  const t = s.ecu.tables[id];
  const l = s.ecu.tables.ltft;
  const out = cloneTable(t);
  const nx = t.x.values.length;
  const ys = t.y ? t.y.values : [0];
  const ltftInputs = (ix: number, iy: number): AxisInputs => {
    // the LTFT table is over rpm × MAP; for Alpha-N/MAF tables the cell's MAP is unknown → use
    // the LTFT averaged over the MAP axis at that rpm (rpm-only correction)
    const inp: AxisInputs = { [t.x.source]: t.x.values[ix] };
    if (t.y) inp[t.y.source] = ys[iy];
    return inp;
  };
  const avgOverMap = (rpm: number) => {
    const maps = l.y!.values;
    return maps.reduce((a, m) => a + lookup(l, { rpm, map: m }), 0) / maps.length;
  };
  for (let iy = 0; iy < ys.length; iy++)
    for (let ix = 0; ix < nx; ix++) {
      const inp = ltftInputs(ix, iy);
      const trim = inp.map !== undefined && inp.rpm !== undefined ? lookup(l, inp) : inp.rpm !== undefined ? avgOverMap(inp.rpm) : 0;
      const k = iy * nx + ix;
      out.z[k] = Math.min(Math.max(t.z[k] * (1 + trim / 100), t.min), t.max);
      out.z[k] = Math.round(out.z[k] * 10 ** t.decimals) / 10 ** t.decimals;
    }
  commitTable(id, out);
  const st = useStore.getState();
  st.set({ ecu: { ...st.ecu, tables: { ...st.ecu.tables, ltft: { ...l, z: l.z.map(() => 0) } } } });
}

/** takes the learned LTFT of the last dyno run into the active calibration */
export function adoptRunLtft() {
  const s = useStore.getState();
  const e = s.dynoResult?.ecu;
  if (!e) return;
  commitTable('ltft', cloneTable(e.ltft));
}

/** takes the autotuned fuel table of the last map sweep into the active calibration */
export function adoptRunTuned() {
  const s = useStore.getState();
  const e = s.dynoResult?.ecu;
  if (!e || !e.tuned || !e.tunedId) return;
  commitTable(e.tunedId, cloneTable(e.tuned));
  useStore.getState().set({ ecuTable: e.tunedId });
}

export function exportEcu() {
  const s = useStore.getState();
  download(`${s.ecu.name.replace(/[^\w.-]+/g, '_') || 'ecu'}.json`, JSON.stringify(s.ecu, null, 1), 'application/json');
}

export async function importEcu(file: File) {
  try {
    const c = normalizeEcu(JSON.parse(await file.text()));
    for (const t of Object.values(c.tables)) {
      const err = validateTable(t);
      if (err) throw new Error(`${t.name}: ${err}`);
    }
    useStore.getState().set({ ecu: c, ecuUndo: [], ecuRedo: [] });
  } catch (e) {
    useStore.getState().set({ error: `Import fehlgeschlagen: ${(e as Error).message}` });
  }
}

export async function loadSavedEcus() {
  try {
    const list = await ecuDb.list();
    list.sort((a, b) => b.savedAt.localeCompare(a.savedAt));
    useStore.getState().set({ ecuSaved: list });
  } catch (e) {
    useStore.getState().set({ error: `Abstimmungen konnten nicht geladen werden: ${(e as Error).message}` });
  }
}

export async function saveEcu(name: string) {
  const s = useStore.getState();
  const n = name.trim() || s.ecu.name;
  await ecuDb.save({ name: n, savedAt: new Date().toISOString(), ecu: { ...cloneEcu(s.ecu), name: n } });
  useStore.getState().set({ ecu: { ...useStore.getState().ecu, name: n } });
  await loadSavedEcus();
}

export function loadEcu(name: string) {
  const s = useStore.getState();
  const e = s.ecuSaved.find((x) => x.name === name);
  if (e) s.set({ ecu: normalizeEcu(e.ecu), ecuUndo: [], ecuRedo: [] });
}

export async function deleteEcu(name: string) {
  await ecuDb.remove(name);
  await loadSavedEcus();
}
