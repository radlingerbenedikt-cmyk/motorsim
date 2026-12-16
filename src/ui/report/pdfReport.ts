/**
 * Test report as PDF (jsPDF, vector graphics): the user picks the sections or a ready-made
 * template; charts are drawn as vector lines, tables break across pages.
 * Standard PDF fonts (Helvetica, WinAnsi): characters outside that set (λ, ≈, …) are
 * written out.
 */
import { jsPDF } from 'jspdf';
import type { DynoConfig, DynoRunResult } from '../../physics/dyno/dynoSim';
import { MODE_NAMES } from '../../physics/dyno/dynoSim';
import { STANDARD_NAMES, type CorrectionStandard } from '../../physics/dyno/correction';
import type { EngineConfig } from '../../physics/engine/config';
import { engineRedline } from '../../physics/engine/config';
import type { EcuConfig } from '../../physics/ecu/config';
import { LAYOUT_NAMES } from '../../physics/engine/layout';
import { FUELS } from '../../physics/thermo/fuels';
import { COMPONENT_NAMES } from '../../physics/engine/damage';
import type { PowerUnit, TorqueUnit } from '../../state/store';
import { maxValues, peaks, POWER_UNITS, runCorrection, TORQUE_UNITS } from '../dynoUtils';

import type { ReportMeta, SectionId } from './templates';
import { SECTIONS } from './templates';

export { SECTIONS, TEMPLATES, type ReportMeta, type SectionId } from './templates';

export interface ReportInput {
  result: DynoRunResult;
  cfg: EngineConfig;
  dyno: DynoConfig;
  ecu?: EcuConfig;
  standard: CorrectionStandard;
  powerUnit: PowerUnit;
  torqueUnit: TorqueUnit;
  /** comparison runs (saved runs selected for the overlay) */
  compare: { name: string; result: DynoRunResult }[];
  meta: ReportMeta;
  sections: SectionId[];
}

/* ---------------- text helpers ---------------- */

const REPL: [RegExp, string][] = [
  [/λ/g, 'Lambda'],
  [/≈/g, 'ca.'],
  [/→/g, '->'],
  [/←/g, '<-'],
  [/−/g, '-'],
  [/≤/g, '<='],
  [/≥/g, '>='],
  [/Δ/g, 'd'],
  [/ε/g, 'eps'],
  [/η/g, 'eta'],
  [/α/g, 'alpha'],
  [/μ/g, 'µ'],
  [/[✓✔]/g, 'ok'],
  [/[✕✗×]/g, 'x'],
  [/[“”„]/g, '"'],
  [/[‘’‚]/g, "'"],
  [/…/g, '...'],
];

/** text in the WinAnsi set of the standard PDF fonts */
export function pdfText(s: string): string {
  let t = s;
  for (const [a, b] of REPL) t = t.replace(a, b);
  // keep Latin-1 and the WinAnsi extras (en/em dash, middle dot, bullet, euro)
  return t.replace(/\t/g, ' ').replace(/[^\n -ÿ–—•€]/g, '?');
}

/** German number format */
const n = (v: number, d = 1) => (Number.isFinite(v) ? v.toFixed(d).replace('.', ',') : '–');

type RGB = [number, number, number];
const COLORS: RGB[] = [
  [217, 119, 6],
  [2, 132, 199],
  [22, 163, 74],
  [220, 38, 38],
  [147, 51, 234],
  [219, 39, 119],
  [13, 148, 136],
  [202, 138, 4],
];
const GRAY: RGB = [100, 116, 139];

/* ---------------- layout ---------------- */

interface Series {
  label: string;
  x: number[];
  y: number[];
  color: RGB;
  axis?: 0 | 1;
  dash?: boolean;
  width?: number;
}

interface Axis {
  label: string;
  /** start the axis at zero */
  zero?: boolean;
  /** smallest span shown (keeps nearly constant signals flat) */
  minSpan?: number;
}

function niceStep(span: number, target: number): number {
  const raw = span / Math.max(target, 1);
  const p = 10 ** Math.floor(Math.log10(raw));
  const f = raw / p;
  return (f < 1.5 ? 1 : f < 3 ? 2 : f < 7 ? 5 : 10) * p;
}

function niceRange(lo: number, hi: number, zero = false, minSpan = 0): { lo: number; hi: number; step: number } {
  if (!Number.isFinite(lo) || !Number.isFinite(hi)) return { lo: 0, hi: 1, step: 0.2 };
  if (hi - lo < minSpan) {
    const m = (hi + lo) / 2;
    lo = m - minSpan / 2;
    hi = m + minSpan / 2;
  }
  if (zero) lo = Math.min(lo, 0);
  if (hi - lo < 1e-9) {
    hi = lo + Math.max(Math.abs(lo) * 0.1, 1);
    lo = lo - (zero ? 0 : Math.max(Math.abs(lo) * 0.1, 1));
    if (zero) lo = Math.min(lo, 0);
  }
  const step = niceStep(hi - lo, 5);
  return { lo: Math.floor(lo / step) * step, hi: Math.ceil(hi / step) * step, step };
}

class Writer {
  readonly doc: jsPDF;
  readonly W = 210;
  readonly H = 297;
  readonly M = 15;
  y = 15;
  constructor(compress = true) {
    this.doc = new jsPDF({ unit: 'mm', format: 'a4', compress });
    this.doc.setFont('helvetica', 'normal');
  }

  get bottom() {
    return this.H - 18;
  }

  ensure(h: number) {
    if (this.y + h > this.bottom) this.newPage();
  }

  newPage() {
    this.doc.addPage();
    this.y = this.M + 4;
  }

  text(s: string, x: number, y: number, opt?: { size?: number; bold?: boolean; color?: RGB; align?: 'left' | 'right' | 'center' }) {
    const d = this.doc;
    d.setFont('helvetica', opt?.bold ? 'bold' : 'normal');
    d.setFontSize(opt?.size ?? 9);
    const c = opt?.color ?? [15, 23, 42];
    d.setTextColor(c[0], c[1], c[2]);
    d.text(pdfText(s), x, y, { align: opt?.align ?? 'left' });
  }

  /** wrapped paragraph */
  para(s: string, opt?: { size?: number; color?: RGB; indent?: number }) {
    const d = this.doc;
    const size = opt?.size ?? 9;
    d.setFont('helvetica', 'normal');
    d.setFontSize(size);
    const x = this.M + (opt?.indent ?? 0);
    const lines = d.splitTextToSize(pdfText(s), this.W - this.M - x) as string[];
    const lh = size * 0.45;
    for (const l of lines) {
      this.ensure(lh);
      this.text(l, x, this.y + lh * 0.8, { size, color: opt?.color });
      this.y += lh;
    }
    this.y += 1;
  }

  /** section heading; `keep` = room needed below it so it is not left alone at the page bottom */
  heading(s: string, keep = 30) {
    this.ensure(14 + keep);
    this.y += 3;
    const d = this.doc;
    d.setFillColor(217, 119, 6);
    d.rect(this.M, this.y, 1.6, 6, 'F');
    this.text(s, this.M + 4, this.y + 4.6, { size: 12, bold: true });
    this.y += 9;
  }

  /** label/value pairs in two columns */
  kv(rows: [string, string][], cols = 2) {
    const colW = (this.W - 2 * this.M) / cols;
    const lh = 5;
    const d = this.doc;
    const fits = (v: string) => {
      d.setFont('helvetica', 'bold');
      d.setFontSize(9);
      return d.getTextWidth(pdfText(v)) <= colW * 0.58 - 2;
    };
    const wide = rows.filter((r) => cols > 1 && !fits(r[1]));
    const narrow = rows.filter((r) => !wide.includes(r));
    for (let i = 0; i < narrow.length; i += cols) {
      this.ensure(lh);
      for (let c = 0; c < cols; c++) {
        const r = narrow[i + c];
        if (!r) continue;
        const x = this.M + c * colW;
        this.text(r[0], x, this.y + 3.6, { size: 8, color: GRAY });
        this.text(r[1], x + colW * 0.42, this.y + 3.6, { size: 9, bold: true });
      }
      this.y += lh;
    }
    for (const r of wide) {
      this.ensure(lh);
      this.text(r[0], this.M, this.y + 3.6, { size: 8, color: GRAY });
      let v = pdfText(r[1]);
      while (v.length > 4 && d.getTextWidth(v) > this.W - 2 * this.M - colW * 0.42) v = v.slice(0, -2) + '.';
      this.text(v, this.M + colW * 0.42, this.y + 3.6, { size: 9, bold: true });
      this.y += lh;
    }
    this.y += 1;
  }

  /** table with header, zebra rows and page breaks (header repeated) */
  table(head: string[], rows: string[][], widths: number[], align?: ('l' | 'r')[]) {
    const d = this.doc;
    const total = widths.reduce((a, b) => a + b, 0);
    const scale = (this.W - 2 * this.M) / total;
    const w = widths.map((x) => x * scale);
    const lh = 5;
    const header = () => {
      d.setFillColor(226, 232, 240);
      d.rect(this.M, this.y, this.W - 2 * this.M, lh, 'F');
      let x = this.M;
      head.forEach((h, i) => {
        const a = align?.[i] ?? (i === 0 ? 'l' : 'r');
        this.text(h, a === 'l' ? x + 1 : x + w[i] - 1, this.y + 3.6, { size: 7.5, bold: true, align: a === 'l' ? 'left' : 'right' });
        x += w[i];
      });
      this.y += lh;
    };
    this.ensure(lh * Math.min(rows.length + 1, 6));
    header();
    rows.forEach((r, k) => {
      if (this.y + lh > this.bottom) {
        this.newPage();
        header();
      }
      if (k % 2 === 1) {
        d.setFillColor(248, 250, 252);
        d.rect(this.M, this.y, this.W - 2 * this.M, lh, 'F');
      }
      let x = this.M;
      r.forEach((c, i) => {
        const a = align?.[i] ?? (i === 0 ? 'l' : 'r');
        const maxW = w[i] - 2;
        d.setFontSize(8);
        let t = pdfText(c);
        while (t.length > 3 && d.getTextWidth(t) > maxW) t = t.slice(0, -2) + '.';
        this.text(t, a === 'l' ? x + 1 : x + w[i] - 1, this.y + 3.6, { size: 8, align: a === 'l' ? 'left' : 'right' });
        x += w[i];
      });
      this.y += lh;
    });
    this.y += 2;
  }

  /** line chart with one or two y axes and a legend below */
  chart(title: string, xLabel: string, axes: [Axis, Axis?], series: Series[], h = 78) {
    const s0 = series.filter((s) => s.x.some((x, i) => Number.isFinite(x) && Number.isFinite(s.y[i])));
    if (!s0.length) return;
    const legendRows = Math.ceil(s0.length / 3);
    this.ensure(h + legendRows * 4.5 + 4);
    const d = this.doc;
    const two = !!axes[1] && s0.some((s) => s.axis === 1);
    const x0 = this.M + 13;
    const x1 = this.W - this.M - (two ? 13 : 3);
    const yT = this.y + 11;
    const yB = this.y + h - 9;
    this.text(title, this.M, this.y + 3.5, { size: 9.5, bold: true });
    // ranges
    let xl = Infinity;
    let xh = -Infinity;
    const yl = [Infinity, Infinity];
    const yh = [-Infinity, -Infinity];
    for (const s of s0)
      s.x.forEach((x, i) => {
        const y = s.y[i];
        if (!Number.isFinite(x) || !Number.isFinite(y)) return;
        const a = s.axis ?? 0;
        xl = Math.min(xl, x);
        xh = Math.max(xh, x);
        yl[a] = Math.min(yl[a], y);
        yh[a] = Math.max(yh[a], y);
      });
    const xr = niceRange(xl, xh);
    if (xr.lo < xl - xr.step * 0.999) xr.lo += xr.step;
    const yr = [niceRange(yl[0], yh[0], axes[0].zero, axes[0].minSpan), niceRange(yl[1], yh[1], axes[1]?.zero, axes[1]?.minSpan)];
    const px = (x: number) => x0 + ((x - xr.lo) / (xr.hi - xr.lo || 1)) * (x1 - x0);
    const py = (y: number, a: number) => yB - ((y - yr[a].lo) / (yr[a].hi - yr[a].lo || 1)) * (yB - yT);
    // grid and ticks
    d.setLineWidth(0.1);
    d.setDrawColor(203, 213, 225);
    for (let v = yr[0].lo; v <= yr[0].hi + 1e-9; v += yr[0].step) {
      const y = py(v, 0);
      d.line(x0, y, x1, y);
      this.text(fmtTick(v, yr[0].step), x0 - 1, y + 1, { size: 6.5, color: GRAY, align: 'right' });
    }
    if (two) for (let v = yr[1].lo; v <= yr[1].hi + 1e-9; v += yr[1].step) this.text(fmtTick(v, yr[1].step), x1 + 1, py(v, 1) + 1, { size: 6.5, color: GRAY });
    for (let v = xr.lo; v <= xr.hi + 1e-9; v += xr.step) {
      const x = px(v);
      if (x < x0 - 0.01 || x > x1 + 0.01) continue;
      d.line(x, yT, x, yB);
      this.text(fmtTick(v, xr.step), x, yB + 3.5, { size: 6.5, color: GRAY, align: 'center' });
    }
    d.setDrawColor(71, 85, 105);
    d.setLineWidth(0.25);
    d.rect(x0, yT, x1 - x0, yB - yT);
    this.text(xLabel, (x0 + x1) / 2, yB + 7, { size: 7, color: GRAY, align: 'center' });
    this.text(axes[0].label, this.M, yT - 1.5, { size: 7, color: GRAY });
    if (two && axes[1]) this.text(axes[1].label, x1 + 12, yT - 1.5, { size: 7, color: GRAY, align: 'right' });
    // series
    for (const s of s0) {
      const a = s.axis ?? 0;
      d.setDrawColor(s.color[0], s.color[1], s.color[2]);
      d.setLineWidth(s.width ?? 0.45);
      d.setLineDashPattern(s.dash ? [1.6, 1] : [], 0);
      let prev: [number, number] | null = null;
      const step = Math.max(1, Math.floor(s.x.length / 800));
      for (let i = 0; i < s.x.length; i += step) {
        const x = s.x[i];
        const y = s.y[i];
        if (!Number.isFinite(x) || !Number.isFinite(y)) {
          prev = null;
          continue;
        }
        const p: [number, number] = [px(x), Math.min(Math.max(py(y, a), yT), yB)];
        if (prev) d.line(prev[0], prev[1], p[0], p[1]);
        prev = p;
      }
      d.setLineDashPattern([], 0);
    }
    // legend
    this.y = yB + 9;
    const colW = (this.W - 2 * this.M) / 3;
    s0.forEach((s, i) => {
      const cx = this.M + (i % 3) * colW;
      const cy = this.y + Math.floor(i / 3) * 4.5;
      d.setDrawColor(s.color[0], s.color[1], s.color[2]);
      d.setLineWidth(0.8);
      d.setLineDashPattern(s.dash ? [1.6, 1] : [], 0);
      d.line(cx, cy + 1.5, cx + 6, cy + 1.5);
      d.setLineDashPattern([], 0);
      this.text(s.label + (two ? (s.axis === 1 ? ' (rechts)' : ' (links)') : ''), cx + 7.5, cy + 2.6, { size: 7 });
    });
    this.y += legendRows * 4.5 + 3;
  }
}

function fmtTick(v: number, step: number): string {
  const d = step >= 1 ? 0 : step >= 0.1 ? 1 : step >= 0.01 ? 2 : 3;
  return n(Math.abs(v) < 1e-9 ? 0 : v, d);
}

/* ---------------- data helpers ---------------- */

const KR = ['kr1', 'kr2', 'kr3', 'kr4', 'kr5', 'kr6', 'kr7', 'kr8'] as const;

/** samples of the run (stabilisation and coast-down excluded) */
function runIdx(r: DynoRunResult): number[] {
  const S = r.samples;
  const out: number[] = [];
  for (let k = 0; k < S.t.length; k++) if (S.phase[k] === 1 || S.phase[k] === 2) out.push(k);
  return out;
}

type XMode = 'rpm' | 'time' | 'km' | 'prog';

function xMode(r: DynoRunResult): XMode {
  if (r.mode === 'ramp' || r.mode === 'steady' || r.mode === 'inertia') return 'rpm';
  if (r.mode === 'road') return 'km';
  if (r.mode === 'program') return 'prog';
  return 'time';
}

const X_LABEL: Record<XMode, string> = { rpm: 'Drehzahl [1/min]', time: 'Zeit [s]', km: 'Laufleistung [km]', prog: 'Dauerlauf-Zeit [min]' };

/** x values and channel series; speed modes binned to 100-rpm classes */
function seriesData(r: DynoRunResult, keys: string[]): { x: number[]; y: Record<string, number[]> } {
  const S = r.samples as unknown as Record<string, number[]>;
  const idx = runIdx(r);
  const mode = xMode(r);
  const get = (key: string, k: number) => (key === 'krMax' ? KR.reduce((m, q) => (Number.isFinite(S[q][k]) ? Math.max(m, S[q][k]) : m), NaN) : S[key][k]);
  if (mode !== 'rpm') {
    const xk = mode === 'time' ? 't' : mode === 'km' ? 'roadKm' : 'progTime';
    return { x: idx.map((k) => S[xk][k]), y: Object.fromEntries(keys.map((key) => [key, idx.map((k) => get(key, k))])) };
  }
  const step = 100;
  const bins = new Map<number, { n: Record<string, number>; s: Record<string, number> }>();
  for (const k of idx) {
    const rpm = S.rpmTrue[k];
    if (!Number.isFinite(rpm)) continue;
    const b = Math.round(rpm / step) * step;
    let e = bins.get(b);
    if (!e) {
      e = { n: {}, s: {} };
      bins.set(b, e);
    }
    for (const key of keys) {
      const v = get(key, k);
      if (!Number.isFinite(v)) continue;
      e.s[key] = (e.s[key] ?? 0) + v;
      e.n[key] = (e.n[key] ?? 0) + 1;
    }
  }
  const xs = [...bins.keys()].sort((a, b) => a - b);
  return { x: xs, y: Object.fromEntries(keys.map((key) => [key, xs.map((b) => (bins.get(b)!.n[key] ? bins.get(b)!.s[key] / bins.get(b)!.n[key] : NaN))])) };
}

/** corrected power/torque curve of a run on 50-rpm classes */
function curveOf(r: DynoRunResult, std: CorrectionStandard, pu: number, tu: number) {
  const cf = runCorrection(r, std).cf;
  const bins = new Map<number, { P: number; T: number; c: number }>();
  for (const p of r.points) {
    if (!Number.isFinite(p.rpm) || !Number.isFinite(p.power)) continue;
    const b = Math.round(p.rpm / 50) * 50;
    const e = bins.get(b) ?? { P: 0, T: 0, c: 0 };
    e.P += p.power;
    e.T += p.torque;
    e.c++;
    bins.set(b, e);
  }
  const counts = [...bins.values()].map((e) => e.c).sort((a, b) => a - b);
  const med = counts[Math.floor(counts.length / 2)] ?? 0;
  const x = [...bins.keys()].filter((b) => bins.get(b)!.c >= med * 0.5).sort((a, b) => a - b);
  return { x, P: x.map((b) => (bins.get(b)!.P / bins.get(b)!.c) * cf * pu), T: x.map((b) => (bins.get(b)!.T / bins.get(b)!.c) * cf * tu), cf };
}

const hasData = (a: number[]) => a.some(Number.isFinite);

/* ---------------- report ---------------- */

export function buildReport(inp: ReportInput, opt?: { compress?: boolean }): jsPDF {
  const { result: r, cfg, dyno, meta } = inp;
  const w = new Writer(opt?.compress ?? true);
  const pu = POWER_UNITS[inp.powerUnit];
  const tu = TORQUE_UNITS[inp.torqueUnit];
  const cf = runCorrection(r, inp.standard);
  const boosted = !!cfg.boost && cfg.boost.kind !== 'none';
  const want = new Set(inp.sections);
  const mode = xMode(r);

  // ---- title block ----
  const d = w.doc;
  d.setFillColor(15, 23, 42);
  d.rect(0, 0, w.W, 30, 'F');
  w.text(meta.title || 'Prüfbericht Motorprüfstand', w.M, 13, { size: 17, bold: true, color: [255, 255, 255] });
  w.text(meta.company || 'MotorSim', w.M, 20.5, { size: 10, color: [251, 191, 36] });
  w.text(meta.date, w.W - w.M, 13, { size: 9, color: [203, 213, 225], align: 'right' });
  w.text('Simulation – keine reale Messung', w.W - w.M, 20.5, { size: 8, color: [203, 213, 225], align: 'right' });
  w.y = 36;
  w.kv(
    [
      ['Motor', cfg.name],
      ['Prüfmodus', `${MODE_NAMES[r.mode]}`],
      ['Fahrzeug', meta.vehicle || (r.type === 'chassis' || r.mode === 'road' ? r.vehicleName : '–')],
      ['Prüfstand', r.type === 'chassis' ? `Rollenprüfstand, ${r.gear}. Gang` : 'Motorprüfstand (Wirbelstrombremse)'],
      ['Kunde', meta.customer || '–'],
      ['Prüfer', meta.operator || '–'],
    ],
    2,
  );

  for (const sec of SECTIONS) {
    if (!want.has(sec.id)) continue;
    switch (sec.id) {
      case 'summary': {
        w.heading('Kennwerte');
        let P = peaks(r.points, 'power');
        let T = peaks(r.points, 'torque');
        const fromMax = !Number.isFinite(P.value);
        if (fromMax) {
          // modes without a measured curve: peaks of the simulated engine
          const mx = maxValues(r);
          const pm = mx.find((x) => x.key === 'powerTrue-max');
          const tm = mx.find((x) => x.key === 'torqueTrue-max');
          P = { value: pm ? pm.value * 1000 : NaN, rpm: pm?.rpm ?? NaN };
          T = { value: tm?.value ?? NaN, rpm: tm?.rpm ?? NaN };
        }
        const k = fromMax ? 1 : cf.cf;
        // big numbers
        w.ensure(20);
        const bx = (x: number, label: string, val: string, sub: string) => {
          d.setFillColor(241, 245, 249);
          d.roundedRect(x, w.y, 86, 17, 1.5, 1.5, 'F');
          w.text(label, x + 3, w.y + 4.5, { size: 7.5, color: GRAY });
          w.text(val, x + 3, w.y + 12, { size: 15, bold: true, color: [180, 83, 9] });
          w.text(sub, x + 83, w.y + 12, { size: 8, color: GRAY, align: 'right' });
        };
        bx(w.M, `Max. Leistung${fromMax ? ' (Simulation)' : ` (${STANDARD_NAMES[inp.standard]})`}`, `${n(P.value * k * pu.f, 1)} ${pu.label}`, `bei ${n(P.rpm, 0)} 1/min`);
        bx(w.M + 94, `Max. Drehmoment${fromMax ? ' (Simulation)' : ` (${STANDARD_NAMES[inp.standard]})`}`, `${n(T.value * k * tu.f, 1)} ${tu.label}`, `bei ${n(T.rpm, 0)} 1/min`);
        w.y += 21;
        w.kv(
          [
            ['Leistung unkorrigiert', `${n(P.value * pu.f, 1)} ${pu.label}`],
            ['Moment unkorrigiert', `${n(T.value * tu.f, 1)} ${tu.label}`],
            ['Korrekturfaktor', fromMax ? '–' : `${n(cf.cf, 4)} (${STANDARD_NAMES[inp.standard]})${cf.note ? ` ${cf.note}` : ''}`],
            ['Umgebung', `${n(r.ambient.p / 100, 1)} hPa · ${n(r.ambient.T - 273.15, 1)} °C · ${n(r.ambient.rh * 100, 0)} % rF`],
            ['Prüfdauer', `${n(r.simSeconds, 1)} s Prüfstandszeit`],
            ['Ergebnis', r.aborted ? `Abbruch: ${r.message}` : 'Lauf vollständig'],
          ],
          2,
        );
        break;
      }
      case 'engine': {
        w.heading('Motordaten');
        const g = cfg.geometry;
        const kin = g.kinematics ?? 'crank4';
        const z = cfg.layout.cylinders.length;
        const fuel = FUELS[cfg.fuelId];
        w.kv(
          [
            ['Bauart', kin === 'rotary' ? 'Kreiskolbenmotor (Wankel)' : kin === 'crank2' ? 'Zweitakt' : 'Viertakt-Hubkolbenmotor'],
            ['Anordnung', `${LAYOUT_NAMES[cfg.layout.type] ?? cfg.layout.type}, ${z} ${kin === 'rotary' ? 'Scheiben' : 'Zylinder'}`],
            ['Hubraum', `${n(r.displacement * 1e6, 0)} cm³`],
            ['Bohrung × Hub', kin === 'rotary' ? '–' : `${n(g.bore * 1000, 1)} × ${n(g.stroke * 1000, 1)} mm`],
            ['Pleuellänge', kin === 'rotary' ? '–' : `${n(g.conRod * 1000, 1)} mm`],
            ['Verdichtung', `${n(g.compressionRatio, 1)} : 1`],
            ['Aufladung', boosted ? (cfg.boost.kind === 'turbo' ? 'Abgasturbolader' : cfg.boost.kind === 'supercharger' ? 'Kompressor' : 'Turbo + Kompressor') : 'Saugmotor'],
            ['Kraftstoff', fuel ? `${fuel.name} (ROZ ${fuel.RON})` : cfg.fuelId],
            ['Nenndrehzahlgrenze', `${n(engineRedline(cfg), 0)} 1/min`],
            ['Motorsteuerung', dyno.ecu.enabled ? 'Standalone-ECU' : 'Prüfstandsbetrieb (Zündkennlinie, Lambda-Soll)'],
          ],
          2,
        );
        break;
      }
      case 'curve': {
        if (r.mode === 'mapgrid' || r.mode === 'road' || r.points.length < 3) break;
        const runs = [{ name: 'Messung', result: r }, ...inp.compare];
        const series: Series[] = [];
        runs.forEach((run, k) => {
          const c = curveOf(run.result, inp.standard, pu.f, tu.f);
          const col = COLORS[k % COLORS.length];
          const nm = runs.length > 1 ? `${run.name}: ` : '';
          series.push({ label: `${nm}P [${pu.label}]`, x: c.x, y: c.P, color: col, axis: 0, width: 0.6 });
          series.push({ label: `${nm}M [${tu.label}]`, x: c.x, y: c.T, color: col, axis: 1, dash: true });
        });
        w.heading('Leistungsdiagramm');
        w.chart(`Leistung und Drehmoment (${STANDARD_NAMES[inp.standard]})`, 'Drehzahl [1/min]', [{ label: `P [${pu.label}]`, zero: true }, { label: `M [${tu.label}]`, zero: true }], series, 95);
        if (inp.compare.length) {
          const rows = runs.map((run) => {
            const P = peaks(run.result.points, 'power');
            const T = peaks(run.result.points, 'torque');
            const c = runCorrection(run.result, inp.standard).cf;
            return [run.name, `${n(P.value * c * pu.f, 1)} ${pu.label}`, n(P.rpm, 0), `${n(T.value * c * tu.f, 1)} ${tu.label}`, n(T.rpm, 0)];
          });
          const p0 = peaks(r.points, 'power').value * cf.cf;
          rows.forEach((row, k) => {
            if (k === 0) return;
            const run = runs[k].result;
            const pk = peaks(run.points, 'power').value * runCorrection(run, inp.standard).cf;
            row[0] = `${row[0]} (Messung ${p0 >= pk ? '+' : ''}${n(((p0 - pk) / pk) * 100, 1)} %)`;
          });
          w.table(['Lauf', 'P max', 'bei 1/min', 'M max', 'bei 1/min'], rows, [70, 30, 22, 30, 22]);
        }
        break;
      }
      case 'table': {
        w.heading('Messwerttabelle');
        const keys = ['rpmTrue', 'torqueTrue', 'powerTrue', 'torqueMeas', 'powerMeas', 'lambda', 'spark', 'boost', 'egt', 'bsfc', 'coolant', 'oil', 'roadSpeed'];
        const sd = seriesData(r, keys);
        const N = sd.x.length;
        if (!N) {
          w.para('Keine Messwerte.');
          break;
        }
        // at most ≈ 32 rows
        const rows: string[][] = [];
        const useMeas = mode === 'rpm' && hasData(sd.y.torqueMeas) && r.type === 'engine';
        const stepTarget = Math.max(1, Math.ceil(N / 32));
        let lastRpm = -Infinity;
        const rpmStep = mode === 'rpm' ? Math.max(250, Math.ceil(((sd.x[N - 1] - sd.x[0]) / 30) / 250) * 250) : 0;
        for (let i = 0; i < N; i++) {
          if (mode === 'rpm') {
            if (sd.x[i] - lastRpm < rpmStep - 1e-6 && i !== N - 1) continue;
            lastRpm = sd.x[i];
          } else if (i % stepTarget !== 0 && i !== N - 1) continue;
          const T = useMeas ? sd.y.torqueMeas[i] * cf.cf : sd.y.torqueTrue[i];
          const P = useMeas ? sd.y.powerMeas[i] * 1000 * cf.cf : sd.y.powerTrue[i] * 1000;
          const row = [mode === 'rpm' ? n(sd.x[i], 0) : n(sd.x[i], mode === 'km' ? 2 : 1)];
          if (mode !== 'rpm') row.push(n(sd.y.rpmTrue[i], 0));
          row.push(n(T * tu.f, 1), n(P * pu.f, 1), n(sd.y.lambda[i], 3), n(sd.y.spark[i], 1));
          if (boosted) row.push(n(sd.y.boost[i], 2));
          row.push(n(sd.y.egt[i], 0), n(sd.y.bsfc[i], 0));
          if (mode !== 'rpm') row.push(n(sd.y.coolant[i], 0), n(sd.y.oil[i], 0));
          if (mode === 'km') row.push(n(sd.y.roadSpeed[i], 0));
          rows.push(row);
        }
        const head = [mode === 'rpm' ? 'n [1/min]' : X_LABEL[mode]];
        if (mode !== 'rpm') head.push('n [1/min]');
        head.push(`M [${tu.label}]`, `P [${pu.label}]`, 'Lambda', 'Zünd. [°]');
        if (boosted) head.push('Ladedr. [bar]');
        head.push('Abgas [°C]', 'b_e [g/kWh]');
        if (mode !== 'rpm') head.push('Kühlm. [°C]', 'Öl [°C]');
        if (mode === 'km') head.push('v [km/h]');
        w.table(head, rows, head.map((_, i) => (i === 0 ? 22 : 18)));
        w.para(
          useMeas
            ? `Moment und Leistung: gemessen, korrigiert nach ${STANDARD_NAMES[inp.standard]} (CF ${n(cf.cf, 4)}). Werte je Drehzahlklasse gemittelt.`
            : 'Moment und Leistung: effektive Werte des simulierten Motors (ohne Trägheit, unkorrigiert).',
          { size: 7.5, color: GRAY },
        );
        break;
      }
      case 'maxima': {
        const rows = maxValues(r);
        if (!rows.length) break;
        w.heading('Maximalwerte mit Drehzahl');
        w.table(
          ['Größe', 'Wert', 'Einheit', 'bei Drehzahl [1/min]', 'bei t [s]'],
          rows.map((x) => [x.label, n(x.value, x.digits), x.unit, n(x.rpm, 0), n(x.t, 1)]),
          [70, 25, 18, 32, 22],
          ['l', 'r', 'l', 'r', 'r'],
        );
        break;
      }
      case 'temps': {
        const keys = ['egt', 'egtValve', 'tTurbineIn', 'pistonTemp', 'valveTemp', 'coolant', 'oil', 'iatPost'];
        const names: Record<string, string> = {
          egt: 'Abgas (Thermoelement)',
          egtValve: 'Abgas Auslassventil (Gas)',
          tTurbineIn: 'vor Turbine',
          pistonTemp: 'Kolben',
          valveTemp: 'Auslassventil',
          coolant: 'Kühlmittel',
          oil: 'Öl',
          iatPost: 'Ladeluft n. LLK',
        };
        const sd = seriesData(r, keys);
        const hot = ['egt', 'egtValve', 'tTurbineIn', 'pistonTemp', 'valveTemp'].filter((k) => hasData(sd.y[k]));
        const cool = ['coolant', 'oil', 'iatPost'].filter((k) => hasData(sd.y[k]));
        if (!hot.length && !cool.length) break;
        w.heading('Temperaturen');
        w.chart(
          'Abgas- und Bauteiltemperaturen',
          X_LABEL[mode],
          [{ label: '°C' }],
          hot.map((k, i) => ({ label: names[k], x: sd.x, y: sd.y[k], color: COLORS[(i + 3) % COLORS.length] })),
          72,
        );
        w.chart(
          'Kühlmittel, Öl, Ladeluft',
          X_LABEL[mode],
          [{ label: '°C' }],
          cool.map((k, i) => ({ label: names[k], x: sd.x, y: sd.y[k], color: COLORS[(i + 1) % COLORS.length] })),
          62,
        );
        break;
      }
      case 'mixture': {
        const sd = seriesData(r, ['lambda', 'spark', 'boost', 'krMax', 'mapo', 'boostTarget']);
        if (!hasData(sd.y.lambda) && !hasData(sd.y.spark)) break;
        w.heading('Gemisch, Zündung, Ladedruck');
        w.chart(
          'Lambda und Zündwinkel',
          X_LABEL[mode],
          [{ label: 'Lambda', minSpan: 0.1 }, { label: 'Zündung [°v.OT]', minSpan: 4 }],
          [
            { label: 'Lambda', x: sd.x, y: sd.y.lambda, color: COLORS[1], axis: 0 },
            { label: 'Zündwinkel', x: sd.x, y: sd.y.spark, color: COLORS[3], axis: 1 },
          ],
          62,
        );
        const s2: Series[] = [];
        if (boosted && hasData(sd.y.boost)) s2.push({ label: 'Ladedruck rel. [bar]', x: sd.x, y: sd.y.boost, color: COLORS[0], axis: 0 });
        if (hasData(sd.y.krMax)) s2.push({ label: 'Klopfrücknahme max. [°]', x: sd.x, y: sd.y.krMax, color: COLORS[3], axis: 1 });
        if (hasData(sd.y.mapo) && sd.y.mapo.some((x) => x > 0)) s2.push({ label: 'Klopfintensität MAPO [bar]', x: sd.x, y: sd.y.mapo, color: COLORS[4], axis: 1, dash: true });
        if (s2.length) w.chart(boosted ? 'Ladedruck und Klopfen' : 'Klopfen', X_LABEL[mode], [{ label: boosted ? 'bar' : '', zero: true }, { label: '° / bar', zero: true }], s2, 62);
        break;
      }
      case 'knock': {
        const S = r.samples;
        const idx = runIdx(r);
        const z = Math.min(cfg.layout.cylinders.length, 8);
        const rows: string[][] = [];
        for (let i = 0; i < z; i++) {
          const a = idx.map((k) => S[KR[i]][k]).filter(Number.isFinite);
          if (!a.length) continue;
          const mx = Math.max(...a);
          let at = NaN;
          for (const k of idx) if (S[KR[i]][k] === mx) at = S.rpmTrue[k];
          rows.push([`Zylinder ${i + 1}`, n(mx, 1), n(a.reduce((x, y) => x + y, 0) / a.length, 2), mx > 0 ? n(at, 0) : '–', n((a.filter((x) => x > 0).length / a.length) * 100, 0)]);
        }
        w.heading('Klopfen je Zylinder');
        if (!rows.length) {
          w.para('Keine Klopfregelung aktiv (weder ECU noch Prüfstands-Klopfregelung) – keine Rücknahme aufgezeichnet.');
          break;
        }
        w.table(['Zylinder', 'Rücknahme max. [°]', 'Mittel [°]', 'max. bei [1/min]', 'Anteil mit Rückn. [%]'], rows, [30, 30, 25, 30, 32]);
        w.para(dyno.ecu.enabled ? 'Klopfregelung der ECU (Klopfsensor).' : `Klopfregelung des Prüfstands (Indizierung): Schwelle MAPO ${n(dyno.benchKnock?.threshold ?? NaN, 2)} bar, ${n(dyno.benchKnock?.retardStep ?? NaN, 1)}° je Ereignis, max. ${n(dyno.benchKnock?.maxRetard ?? NaN, 1)}°.`, {
          size: 7.5,
          color: GRAY,
        });
        break;
      }
      case 'road': {
        const R = r.road;
        if (!R) break;
        w.heading('Streckenfahrt');
        w.kv(
          [
            ['Strecke', `${R.route}, ${R.laps} Runde(n)`],
            ['Gefahren', `${n(R.distanceKm, 2)} km in ${n(R.time / 60, 1)} min`],
            ['Laufleistung (Belastung)', `${n(R.equivKm, R.equivKm < 100 ? 1 : 0)} km${R.timeLapse > 1 ? ` (Zeitraffer ${R.timeLapse}×)` : ''}`],
            ['Geschwindigkeit', `max. ${n(R.vmax, 1)} / Schnitt ${n(R.vavg, 1)} km/h`],
            ['0–100 / 0–200 km/h', `${n(R.t100, 2)} s / ${n(R.t200, 2)} s`],
            ['Viertelmeile', `${n(R.quarterMile, 2)} s bei ${n(R.quarterMileSpeed, 0)} km/h`],
            ['Verbrauch', `${n(R.fuelL100, 1)} l/100 km`],
            ['Volllastanteil / Schaltungen', `${n(R.fullLoadShare * 100, 0)} % / ${R.shifts}`],
          ],
          2,
        );
        if (R.vmaxRun)
          w.kv([['Höchstgeschwindigkeit', `${n(R.vmaxRun.v, 1)} km/h im ${R.vmaxRun.gear}. Gang bei ${n(R.vmaxRun.rpm, 0)} 1/min (${R.vmaxRun.limit === 'rpm' ? 'Drehzahlgrenze' : `Luftwiderstand, Gleichgewicht ca. ${n(R.vmaxRun.vEq, 0)} km/h`})`]], 1);
        const slip = (R.timeslip ?? []).filter((x) => Number.isFinite(x.t));
        if (slip.length) w.table(['Zeitzettel', 'Zeit [s]', 'Geschwindigkeit [km/h]'], slip.map((x) => [x.label, n(x.t, 3), n(x.v, 1)]), [40, 30, 40]);
        if (R.lapTimes.length) {
          const best = Math.min(...R.lapTimes);
          w.table(
            ['Runde', 'Zeit', 'Abstand zur besten'],
            R.lapTimes.map((t, k) => [`${k + 1}`, `${Math.floor(t / 60)}:${(t % 60).toFixed(2).padStart(5, '0').replace('.', ',')}`, t === best ? 'beste' : `+${n(t - best, 2)} s`]),
            [20, 30, 40],
          );
        }
        const S = r.samples;
        const idx = runIdx(r);
        w.chart(
          'Geschwindigkeit und Drehzahl über der Fahrzeit',
          'Zeit [s]',
          [{ label: 'km/h', zero: true }, { label: '1/min', zero: true }],
          [
            { label: 'Geschwindigkeit', x: idx.map((k) => S.t[k]), y: idx.map((k) => S.roadSpeed[k]), color: COLORS[1], axis: 0 },
            { label: 'Drehzahl', x: idx.map((k) => S.t[k]), y: idx.map((k) => S.rpmTrue[k]), color: COLORS[0], axis: 1, width: 0.25 },
          ],
          65,
        );
        break;
      }
      case 'grid': {
        if (!r.grid?.length) break;
        w.heading('Kennfeldraster');
        w.table(
          ['n [1/min]', 'Last', 'MAP [kPa]', 'DK [%]', 'Lambda', 'Soll', `M [Nm]`, 'P [kW]', 'b_e', 'Abgas [°C]', 'Korr.'],
          r.grid.map((g) => [n(g.rpm, 0), n(g.load, 0), n(g.map, 0), n(g.throttle, 1), n(g.lambda, 3), n(g.lambdaTarget, 3), n(g.torque, 1), n(g.power / 1000, 1), n(g.bsfc, 0), n(g.egt, 0), n(g.correction, 3)]),
          [16, 11, 14, 12, 14, 12, 14, 13, 11, 15, 12],
        );
        break;
      }
      case 'damage': {
        const D = r.damage;
        w.heading('Motorzustand');
        if (!D) {
          w.para('Schadensmodell war ausgeschaltet.');
          break;
        }
        const pct = (x: number) => `${n(x * 100, 0)} %`;
        w.table(
          ['Zylinder', 'Klopfermüdung', 'Kopfdichtung', 'Pleuel', 'undicht'],
          D.pistonT.map((_, i) => [`${i + 1}`, pct(D.knock[i]), pct(D.gasket[i]), pct(D.rod[i]), D.leaks[i] > 0 ? 'ja' : 'nein']),
          [20, 30, 30, 30, 20],
        );
        w.kv(
          [
            ['Ventilfedern (Flattern)', pct(D.float)],
            ['Lager (Ölmangel)', pct(D.bearing)],
            ...D.turbo.map((x, k): [string, string] => [`Turbolader ${k + 1}`, D.turboSeized[k] ? 'zerstört' : pct(x)]),
            ['Zustand', D.dead ? 'Motor zerstört' : D.failures.length ? 'beschädigt' : 'ohne Schaden'],
          ],
          2,
        );
        for (const f of D.failures) {
          w.para(`${f.fatal ? 'SCHADEN' : 'Schaden'}: ${COMPONENT_NAMES[f.component]}${f.cylinder ? ` (Zylinder ${f.cylinder})` : ''} nach ${n(f.t, 2)} s – ${f.cause}`, { size: 8.5 });
          w.para(f.values.map((v) => `${v.label}: ${n(v.value, Math.abs(v.value) >= 100 ? 0 : 2)} ${v.unit}`).join(' · '), { size: 7.5, color: GRAY, indent: 4 });
        }
        break;
      }
      case 'setup': {
        w.heading('Prüfstand & Abstimmung');
        const T = dyno.test;
        const rows: [string, string][] = [
          ['Prüfstand', r.type === 'chassis' ? 'Rollenprüfstand' : 'Motorprüfstand'],
          ['Bremse', r.type === 'chassis' ? `${n(dyno.rollerBrake.Pmax / 1000, 0)} kW / ${n(dyno.rollerBrake.Tsat, 0)} Nm` : `${n(dyno.brake.Pmax / 1000, 0)} kW / ${n(dyno.brake.Tsat, 0)} Nm`],
          ['Steuerung', dyno.ecu.enabled ? 'Standalone-ECU' : 'Prüfstand (Zündkennlinie)'],
          ['Lambda-Soll', dyno.ecu.enabled ? 'aus ECU-Kennfeld' : n(T.lambda, 2)],
          ['Ladedruck-Soll', dyno.ecu.enabled ? 'aus ECU-Kennfeld' : T.boostTarget > 0 ? `${n(T.boostTarget / 100, 2)} bar abs.` : 'Wastegate (Feder)'],
          ['Klopfregelung', dyno.ecu.enabled ? (inp.ecu?.knock.enabled ? 'ECU' : 'ECU: aus') : dyno.benchKnock?.enabled ? 'Prüfstand (Indizierung)' : 'aus'],
          ['Schadensmodell', dyno.damage ? 'an' : 'aus'],
          ['Zyklenschwankungen', dyno.ccv ? `an (Startwert ${dyno.ccvSeed})` : 'aus'],
        ];
        if (dyno.play?.enabled) rows.push(['Spielwiese', `Sprit ${n(dyno.play.fuel, 0)} % · Dampf ${n(dyno.play.boost, 2)} bar · Zündung ${n(dyno.play.spark, 1)}°`]);
        if (inp.ecu && dyno.ecu.enabled) rows.push(['Drehzahlbegrenzer', `${n(inp.ecu.limiter.soft, 0)} / ${n(inp.ecu.limiter.hard, 0)} 1/min`]);
        w.kv(rows, 2);
        if (!dyno.ecu.enabled) {
          w.table(
            ['Zündkennlinie', ...dyno.spark.rpm.map((x) => n(x, 0))],
            [['Zündung [°v.OT]', ...dyno.spark.advance.map((x) => n(x, 1))]],
            [30, ...dyno.spark.rpm.map(() => 12)],
          );
        }
        break;
      }
      case 'warnings': {
        const list = [...(r.aborted ? [`Abbruch: ${r.message}`] : []), ...(r.warnings ?? [])];
        w.heading('Hinweise', 8);
        if (!list.length) w.para('Keine Hinweise – der Lauf verlief ohne Auffälligkeiten.');
        for (const x of list) w.para(`• ${x}`);
        break;
      }
      case 'notes': {
        if (!meta.notes.trim()) break;
        w.heading('Bemerkungen', 8);
        for (const l of meta.notes.split('\n')) w.para(l || ' ');
        break;
      }
      case 'signature': {
        w.ensure(30);
        w.y += 12;
        const cw = (w.W - 2 * w.M - 10) / 3;
        ['Ort, Datum', 'Prüfer', 'Kunde'].forEach((l, i) => {
          const x = w.M + i * (cw + 5);
          d.setDrawColor(71, 85, 105);
          d.setLineWidth(0.25);
          d.line(x, w.y, x + cw, w.y);
          w.text(l, x, w.y + 4, { size: 8, color: GRAY });
        });
        w.y += 8;
        break;
      }
    }
  }

  // footer on every page
  const pages = d.getNumberOfPages();
  for (let p = 1; p <= pages; p++) {
    d.setPage(p);
    d.setDrawColor(203, 213, 225);
    d.setLineWidth(0.2);
    d.line(w.M, w.H - 12, w.W - w.M, w.H - 12);
    w.text(`${meta.company || 'MotorSim'} · ${cfg.name}`, w.M, w.H - 8, { size: 7, color: GRAY });
    w.text('Simulationsergebnis MotorSim', w.W / 2, w.H - 8, { size: 7, color: GRAY, align: 'center' });
    w.text(`Seite ${p} / ${pages}`, w.W - w.M, w.H - 8, { size: 7, color: GRAY, align: 'right' });
  }
  d.setProperties({ title: pdfText(meta.title || 'Prüfbericht'), subject: pdfText(cfg.name), creator: 'MotorSim' });
  return d;
}

export function reportFileName(inp: Pick<ReportInput, 'cfg' | 'meta'>): string {
  const base = `${inp.meta.title || 'Pruefbericht'} ${inp.cfg.name}`
    .replace(/[äÄ]/g, 'ae')
    .replace(/[öÖ]/g, 'oe')
    .replace(/[üÜ]/g, 'ue')
    .replace(/ß/g, 'ss')
    .replace(/[^A-Za-z0-9_-]+/g, '_')
    .replace(/_+/g, '_')
    .slice(0, 80);
  return `${base}.pdf`;
}
