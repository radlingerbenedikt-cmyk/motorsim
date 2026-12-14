/**
 * Calibration tables ("Kennlinien" 1D and "Kennfelder" 2D) as used by engine ECUs.
 *
 * Lookup: piecewise-linear (1D) or bilinear (2D) interpolation between the break
 * points; outside the axis range the edge value is held (no extrapolation), as in
 * Bosch/MoTeC/Haltech calibration systems (ASAM MCD-2 MC "CURVE"/"MAP" with
 * break-point axes).
 */

/** input quantity of a table axis */
export type AxisSource =
  | 'rpm'
  | 'map'
  | 'tps'
  | 'pedal'
  | 'load'
  | 'airflow'
  | 'clt'
  | 'iat'
  | 'vbat'
  | 'baro'
  | 'mafVolt'
  | 'tpsDot'
  | 'mapDot'
  | 'time';

export const AXIS_INFO: Record<AxisSource, { label: string; unit: string }> = {
  rpm: { label: 'Drehzahl', unit: '1/min' },
  map: { label: 'Saugrohrdruck', unit: 'kPa' },
  tps: { label: 'Drosselklappe', unit: '%' },
  pedal: { label: 'Fahrpedal', unit: '%' },
  load: { label: 'Füllung (rel.)', unit: '%' },
  airflow: { label: 'Luftmasse', unit: 'kg/h' },
  clt: { label: 'Kühlmitteltemp.', unit: '°C' },
  iat: { label: 'Ansauglufttemp.', unit: '°C' },
  vbat: { label: 'Batteriespannung', unit: 'V' },
  baro: { label: 'Luftdruck', unit: 'kPa' },
  mafVolt: { label: 'LMM-Spannung', unit: 'V' },
  tpsDot: { label: 'DK-Gradient', unit: '%/s' },
  mapDot: { label: 'MAP-Gradient', unit: 'kPa/s' },
  time: { label: 'Zeit nach Start', unit: 's' },
};

export interface Axis {
  source: AxisSource;
  values: number[];
}

export interface EcuTable {
  id: string;
  name: string;
  unit: string;
  x: Axis;
  /** 2D tables: y axis (rows) */
  y?: Axis;
  /** values, row-major: z[iy * nx + ix] */
  z: number[];
  /** editing limits */
  min: number;
  max: number;
  decimals: number;
  help: string;
}

export type AxisInputs = Partial<Record<AxisSource, number>>;

/** index and fraction of x on a monotonically increasing axis (edges held) */
export function axisPos(values: number[], x: number): { i: number; f: number } {
  const n = values.length;
  if (n <= 1 || !(x > values[0])) return { i: 0, f: 0 };
  if (x >= values[n - 1]) return { i: n - 2, f: 1 };
  let lo = 0;
  let hi = n - 1;
  while (hi - lo > 1) {
    const m = (lo + hi) >> 1;
    if (values[m] <= x) lo = m;
    else hi = m;
  }
  const d = values[lo + 1] - values[lo];
  return { i: lo, f: d > 0 ? (x - values[lo]) / d : 0 };
}

export interface LookupWeights {
  ix: number;
  iy: number;
  fx: number;
  fy: number;
  /** fractional cell coordinates for the live cursor */
  cx: number;
  cy: number;
}

export function lookupWeights(t: EcuTable, inp: AxisInputs): LookupWeights {
  const x = inp[t.x.source] ?? 0;
  const px = axisPos(t.x.values, x);
  const nx = t.x.values.length;
  let py = { i: 0, f: 0 };
  if (t.y) py = axisPos(t.y.values, inp[t.y.source] ?? 0);
  return {
    ix: px.i,
    iy: py.i,
    fx: nx > 1 ? px.f : 0,
    fy: t.y && t.y.values.length > 1 ? py.f : 0,
    cx: px.i + (nx > 1 ? px.f : 0),
    cy: py.i + py.f,
  };
}

export function cellIndex(t: EcuTable, ix: number, iy: number): number {
  return iy * t.x.values.length + ix;
}

/** interpolated table value */
export function lookup(t: EcuTable, inp: AxisInputs): number {
  const w = lookupWeights(t, inp);
  const nx = t.x.values.length;
  const z = t.z;
  const ix1 = Math.min(w.ix + 1, nx - 1);
  if (!t.y) return z[w.ix] + w.fx * (z[ix1] - z[w.ix]);
  const ny = t.y.values.length;
  const iy1 = Math.min(w.iy + 1, ny - 1);
  const z00 = z[w.iy * nx + w.ix];
  const z10 = z[w.iy * nx + ix1];
  const z01 = z[iy1 * nx + w.ix];
  const z11 = z[iy1 * nx + ix1];
  return (1 - w.fy) * (z00 + w.fx * (z10 - z00)) + w.fy * (z01 + w.fx * (z11 - z01));
}

/** the four (or two) cells that contribute to a lookup with their bilinear weights */
export function lookupCells(t: EcuTable, inp: AxisInputs): { index: number; weight: number }[] {
  const w = lookupWeights(t, inp);
  const nx = t.x.values.length;
  const ix1 = Math.min(w.ix + 1, nx - 1);
  const out: { index: number; weight: number }[] = [];
  const add = (index: number, weight: number) => {
    if (weight <= 1e-9) return;
    const e = out.find((o) => o.index === index);
    if (e) e.weight += weight;
    else out.push({ index, weight });
  };
  if (!t.y) {
    add(w.ix, 1 - w.fx);
    add(ix1, w.fx);
    return out;
  }
  const iy1 = Math.min(w.iy + 1, t.y.values.length - 1);
  add(w.iy * nx + w.ix, (1 - w.fx) * (1 - w.fy));
  add(w.iy * nx + ix1, w.fx * (1 - w.fy));
  add(iy1 * nx + w.ix, (1 - w.fx) * w.fy);
  add(iy1 * nx + ix1, w.fx * w.fy);
  return out;
}

export function makeTable1D(
  id: string,
  name: string,
  unit: string,
  source: AxisSource,
  xs: number[],
  zs: number[],
  opt: { min: number; max: number; decimals: number; help: string },
): EcuTable {
  return { id, name, unit, x: { source, values: [...xs] }, z: [...zs], ...opt };
}

export function makeTable2D(
  id: string,
  name: string,
  unit: string,
  x: Axis,
  y: Axis,
  f: (x: number, y: number) => number,
  opt: { min: number; max: number; decimals: number; help: string },
): EcuTable {
  const z: number[] = [];
  for (const yv of y.values) for (const xv of x.values) z.push(f(xv, yv));
  return { id, name, unit, x: { source: x.source, values: [...x.values] }, y: { source: y.source, values: [...y.values] }, z, ...opt };
}

export function cloneTable(t: EcuTable): EcuTable {
  return { ...t, x: { ...t.x, values: [...t.x.values] }, y: t.y ? { ...t.y, values: [...t.y.values] } : undefined, z: [...t.z] };
}

/** checks a table for consistency (strictly increasing axes, matching sizes, finite values) */
export function validateTable(t: EcuTable): string | null {
  const inc = (v: number[]) => v.every((x, i) => i === 0 || x > v[i - 1]);
  if (!t.x.values.length || !inc(t.x.values)) return `${t.name}: X-Achse muss streng steigend sein`;
  if (t.y && (!t.y.values.length || !inc(t.y.values))) return `${t.name}: Y-Achse muss streng steigend sein`;
  const n = t.x.values.length * (t.y ? t.y.values.length : 1);
  if (t.z.length !== n) return `${t.name}: ${t.z.length} Werte statt ${n}`;
  if (!t.z.every(Number.isFinite)) return `${t.name}: ungültige Werte`;
  return null;
}

/* ---------------- editing operations (map editor) ---------------- */

export interface Selection {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

export function selCells(t: EcuTable, s: Selection): number[] {
  const nx = t.x.values.length;
  const out: number[] = [];
  for (let iy = Math.min(s.y0, s.y1); iy <= Math.max(s.y0, s.y1); iy++)
    for (let ix = Math.min(s.x0, s.x1); ix <= Math.max(s.x0, s.x1); ix++) out.push(iy * nx + ix);
  return out;
}

const clampT = (t: EcuTable, v: number) => Math.min(Math.max(v, t.min), t.max);
const roundT = (t: EcuTable, v: number) => {
  const k = Math.pow(10, Math.max(t.decimals, 0) + 2);
  return Math.round(v * k) / k;
};

/** z := f(z) on the selected cells; returns a new table */
export function mapCells(t: EcuTable, s: Selection, f: (v: number, ix: number, iy: number) => number): EcuTable {
  const out = cloneTable(t);
  const nx = t.x.values.length;
  for (const k of selCells(t, s)) out.z[k] = roundT(t, clampT(t, f(t.z[k], k % nx, Math.floor(k / nx))));
  return out;
}

export const setValue = (t: EcuTable, s: Selection, v: number) => mapCells(t, s, () => v);
export const addValue = (t: EcuTable, s: Selection, d: number) => mapCells(t, s, (v) => v + d);
export const scalePercent = (t: EcuTable, s: Selection, pct: number) => mapCells(t, s, (v) => v * (1 + pct / 100));

/**
 * Linear interpolation inside the selection between its edge values: along x (rows),
 * along y (columns) or bilinear from the four corners.
 */
export function interpolateSel(t: EcuTable, s: Selection, mode: 'x' | 'y' | 'xy'): EcuTable {
  const nx = t.x.values.length;
  const xa = Math.min(s.x0, s.x1);
  const xb = Math.max(s.x0, s.x1);
  const ya = Math.min(s.y0, s.y1);
  const yb = Math.max(s.y0, s.y1);
  const X = t.x.values;
  const Y = t.y ? t.y.values : [0];
  const z = (ix: number, iy: number) => t.z[iy * nx + ix];
  const fx = (ix: number) => (xb > xa ? (X[ix] - X[xa]) / (X[xb] - X[xa]) : 0);
  const fy = (iy: number) => (yb > ya ? (Y[iy] - Y[ya]) / (Y[yb] - Y[ya]) : 0);
  return mapCells(t, s, (v, ix, iy) => {
    if (mode === 'x') return xb > xa ? z(xa, iy) + fx(ix) * (z(xb, iy) - z(xa, iy)) : v;
    if (mode === 'y') return yb > ya ? z(ix, ya) + fy(iy) * (z(ix, yb) - z(ix, ya)) : v;
    const a = z(xa, ya) + fx(ix) * (z(xb, ya) - z(xa, ya));
    const b = z(xa, yb) + fx(ix) * (z(xb, yb) - z(xa, yb));
    return a + fy(iy) * (b - a);
  });
}

/**
 * Smoothing: weighted 3×3 average (centre 4, edges 2, corners 1 – binomial kernel)
 * over the cells inside the table, applied to the selection.
 */
export function smoothSel(t: EcuTable, s: Selection): EcuTable {
  const nx = t.x.values.length;
  const ny = t.y ? t.y.values.length : 1;
  return mapCells(t, s, (_v, ix, iy) => {
    let sum = 0;
    let w = 0;
    for (let dy = -1; dy <= 1; dy++)
      for (let dx = -1; dx <= 1; dx++) {
        const x = ix + dx;
        const y = iy + dy;
        if (x < 0 || y < 0 || x >= nx || y >= ny) continue;
        const k = (dx === 0 ? 2 : 1) * (dy === 0 ? 2 : 1);
        sum += k * t.z[y * nx + x];
        w += k;
      }
    return sum / w;
  });
}

/** tab-separated text of the selection (spreadsheet compatible, rows from top = low y) */
export function copySel(t: EcuTable, s: Selection): string {
  const nx = t.x.values.length;
  const rows: string[] = [];
  for (let iy = Math.min(s.y0, s.y1); iy <= Math.max(s.y0, s.y1); iy++) {
    const r: string[] = [];
    for (let ix = Math.min(s.x0, s.x1); ix <= Math.max(s.x0, s.x1); ix++) r.push(String(t.z[iy * nx + ix]));
    rows.push(r.join('\t'));
  }
  return rows.join('\n');
}

/** pastes tab/semicolon separated text at the top-left corner of the selection */
export function pasteAt(t: EcuTable, s: Selection, text: string): EcuTable {
  const nx = t.x.values.length;
  const ny = t.y ? t.y.values.length : 1;
  const out = cloneTable(t);
  const x0 = Math.min(s.x0, s.x1);
  const y0 = Math.min(s.y0, s.y1);
  text
    .trim()
    .split(/\r?\n/)
    .forEach((line, r) => {
      line.split(/[\t;]/).forEach((cell, c) => {
        const v = Number(cell.trim().replace(',', '.'));
        const ix = x0 + c;
        const iy = y0 + r;
        if (Number.isFinite(v) && ix < nx && iy < ny) out.z[iy * nx + ix] = roundT(t, clampT(t, v));
      });
    });
  return out;
}

/**
 * Re-samples a table onto new axis break points (bilinear lookup of the old table),
 * e.g. when the user changes the axis values.
 */
export function resampleTable(t: EcuTable, xs: number[], ys?: number[]): EcuTable {
  const out = cloneTable(t);
  out.x.values = [...xs];
  if (out.y && ys) out.y.values = [...ys];
  out.z = [];
  const Y = out.y ? out.y.values : [0];
  for (const yv of Y)
    for (const xv of xs) {
      const inp: AxisInputs = { [t.x.source]: xv };
      if (t.y) inp[t.y.source] = yv;
      out.z.push(lookup(t, inp));
    }
  return out;
}
