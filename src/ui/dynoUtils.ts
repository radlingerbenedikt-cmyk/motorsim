import { correctionFactor, type CorrectionResult, type CorrectionStandard } from '../physics/dyno/correction';
import { DYNO_CHANNELS, type DynoChannel, type DynoPoint, type DynoRunResult } from '../physics/dyno/dynoSim';
import type { PowerUnit, TorqueUnit } from '../state/store';

/** 1 PS = 75 kp·m/s = 735.49875 W (DIN 66036); 1 hp (mechanical) = 745.6999 W; 1 lbf·ft = 1.355818 Nm */
export const POWER_UNITS: Record<PowerUnit, { f: number; label: string }> = {
  kW: { f: 1e-3, label: 'kW' },
  PS: { f: 1 / 735.49875, label: 'PS' },
  hp: { f: 1 / 745.6999, label: 'hp' },
};
export const TORQUE_UNITS: Record<TorqueUnit, { f: number; label: string }> = {
  Nm: { f: 1, label: 'Nm' },
  lbft: { f: 1 / 1.355818, label: 'lb·ft' },
};

/** correction factor of a run (CI: q from the mean fuel delivery at full load) */
export function runCorrection(r: DynoRunResult, std: CorrectionStandard): CorrectionResult {
  const qs = r.points.map((p) => p.q).filter(Number.isFinite);
  const q = qs.length ? qs.reduce((a, b) => a + b, 0) / qs.length : 0;
  return correctionFactor(std, { p: r.ambient.p, T: r.ambient.T, rh: r.ambient.rh, ignition: r.ignition, q, r: 1 });
}

export interface Peak {
  value: number;
  rpm: number;
}

export function peaks(points: DynoPoint[], key: 'power' | 'torque' | 'powerTrue' | 'torqueTrue' | 'wheelPower'): Peak {
  let best: Peak = { value: NaN, rpm: NaN };
  for (const p of points) {
    const v = p[key];
    if (Number.isFinite(v) && !(v <= best.value)) best = { value: v, rpm: p.rpm };
  }
  return best;
}

/**
 * Resamples the points of several runs onto a common speed grid (uPlot needs one x
 * array). Ramp data are averaged in each 50-rpm bin; empty bins → NaN.
 */
export function resample(runs: { points: DynoPoint[] }[], step = 50): { x: number[]; bins: (k: number, key: keyof DynoPoint) => number[] } {
  let lo = Infinity;
  let hi = -Infinity;
  for (const r of runs)
    for (const p of r.points)
      if (Number.isFinite(p.rpm)) {
        lo = Math.min(lo, p.rpm);
        hi = Math.max(hi, p.rpm);
      }
  if (!Number.isFinite(lo)) return { x: [], bins: () => [] };
  const x0 = Math.floor(lo / step) * step;
  const n = Math.floor((hi - x0) / step) + 1;
  const x = Array.from({ length: n }, (_, i) => x0 + i * step);
  const bins = (k: number, key: keyof DynoPoint) => {
    const sum = new Array<number>(n).fill(0);
    const cnt = new Array<number>(n).fill(0);
    for (const p of runs[k].points) {
      const v = p[key] as number;
      if (!Number.isFinite(v) || !Number.isFinite(p.rpm)) continue;
      const i = Math.round((p.rpm - x0) / step);
      if (i >= 0 && i < n) {
        sum[i] += v;
        cnt[i]++;
      }
    }
    return sum.map((s, i) => (cnt[i] ? s / cnt[i] : NaN));
  };
  return { x, bins };
}

export function loggerToCsv(samples: Record<DynoChannel, number[]>): string {
  const head = DYNO_CHANNELS.map((c) => `${c.label} [${c.unit}]`).join(';');
  const n = samples.t.length;
  const rows: string[] = [head];
  for (let i = 0; i < n; i++) {
    rows.push(DYNO_CHANNELS.map((c) => (Number.isFinite(samples[c.key][i]) ? samples[c.key][i].toFixed(4).replace('.', ',') : '')).join(';'));
  }
  return rows.join('\n');
}

export function pointsToCsv(r: DynoRunResult, std: CorrectionStandard): string {
  const cf = runCorrection(r, std).cf;
  const head = 'Drehzahl [1/min];Moment [Nm];Leistung [kW];Moment korr. [Nm];Leistung korr. [kW];Radleistung [kW];Schleppleistung [kW];Moment Simulation [Nm];Leistung Simulation [kW]';
  const f = (v: number, d = 2) => (Number.isFinite(v) ? v.toFixed(d).replace('.', ',') : '');
  return [
    `# ${r.engineName}; Prüfstand: ${r.type === 'engine' ? 'Motor' : 'Rolle'}; Korrektur: ${std} CF=${cf.toFixed(4)}; p=${(r.ambient.p / 100).toFixed(1)} hPa; T=${(r.ambient.T - 273.15).toFixed(1)} °C; rF=${(r.ambient.rh * 100).toFixed(0)} %`,
    head,
    ...r.points.map((p) =>
      [f(p.rpm, 0), f(p.torque), f(p.power / 1000), f(p.torque * cf), f((p.power * cf) / 1000), f(p.wheelPower / 1000), f(p.lossPower / 1000), f(p.torqueTrue), f(p.powerTrue / 1000)].join(';'),
    ),
  ].join('\n');
}
