import { useEffect, useRef } from 'react';
import { cssVar, useTheme } from '../theme';

export interface XYCurve {
  x: ArrayLike<number>;
  y: ArrayLike<number>;
  color: string;
  label: string;
  dash?: number[];
  width?: number;
}

export interface XYMarker {
  x: number;
  y: number;
  color: string;
  label?: string;
}

interface Props {
  curves: XYCurve[];
  markers?: XYMarker[];
  title: string;
  xLabel: string;
  yLabel: string;
  logX?: boolean;
  logY?: boolean;
  height?: number;
  /** fixed ranges (otherwise from the data) */
  xRange?: [number, number];
  yRange?: [number, number];
}

function ticks(lo: number, hi: number, log: boolean): number[] {
  if (log) {
    const out: number[] = [];
    for (let e = Math.floor(lo); e <= Math.ceil(hi); e++) for (const m of [1, 2, 5]) {
      const v = Math.log10(m * 10 ** e);
      if (v >= lo && v <= hi) out.push(v);
    }
    return out;
  }
  const span = hi - lo;
  const raw = span / 6;
  const p = 10 ** Math.floor(Math.log10(Math.max(raw, 1e-12)));
  const f = raw / p;
  const step = (f < 1.5 ? 1 : f < 3 ? 2 : f < 7 ? 5 : 10) * p;
  const out: number[] = [];
  for (let v = Math.ceil(lo / step) * step; v <= hi + 1e-9; v += step) out.push(v);
  return out;
}

function fmt(v: number): string {
  const a = Math.abs(v);
  if (a >= 1000) return v.toFixed(0);
  if (a >= 10) return v.toFixed(0);
  if (a >= 1) return v.toFixed(1);
  if (a === 0) return '0';
  return v.toPrecision(2);
}

/** XY line plot on a canvas (indicator diagrams, T-s, property curves), linear or logarithmic axes */
export function XYPlot({ curves, markers = [], title, xLabel, yLabel, logX = false, logY = false, height = 280, xRange, yRange }: Props) {
  const ref = useRef<HTMLCanvasElement>(null);
  const theme = useTheme();
  useEffect(() => {
    const cv = ref.current;
    if (!cv) return;
    const draw = () => {
      const dpr = window.devicePixelRatio || 1;
      const w = cv.clientWidth;
      const h = height;
      if (!w) return;
      cv.width = w * dpr;
      cv.height = h * dpr;
      const g = cv.getContext('2d')!;
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      g.fillStyle = cssVar('--color-slate-900', '#0f172a');
      g.fillRect(0, 0, w, h);
      const tx = (v: number) => (logX ? Math.log10(v) : v);
      const ty = (v: number) => (logY ? Math.log10(v) : v);
      const ok = (x: number, y: number) => Number.isFinite(x) && Number.isFinite(y) && (!logX || x > 0) && (!logY || y > 0);
      let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
      for (const c of curves)
        for (let i = 0; i < c.x.length; i++)
          if (ok(c.x[i], c.y[i])) {
            x0 = Math.min(x0, tx(c.x[i]));
            x1 = Math.max(x1, tx(c.x[i]));
            y0 = Math.min(y0, ty(c.y[i]));
            y1 = Math.max(y1, ty(c.y[i]));
          }
      for (const m of markers)
        if (ok(m.x, m.y)) {
          x0 = Math.min(x0, tx(m.x));
          x1 = Math.max(x1, tx(m.x));
          y0 = Math.min(y0, ty(m.y));
          y1 = Math.max(y1, ty(m.y));
        }
      if (xRange) [x0, x1] = [tx(xRange[0]), tx(xRange[1])];
      if (yRange) [y0, y1] = [ty(yRange[0]), ty(yRange[1])];
      const text = cssVar('--color-slate-300', '#cbd5e1');
      const muted = cssVar('--color-slate-500', '#64748b');
      const grid = cssVar('--color-slate-800', '#1e293b');
      g.font = '12px system-ui';
      g.fillStyle = text;
      g.fillText(title, 8, 16);
      if (!Number.isFinite(x0) || !Number.isFinite(y0)) {
        g.fillStyle = muted;
        g.fillText('keine Daten', w / 2 - 30, h / 2);
        return;
      }
      if (x1 - x0 < 1e-12) [x0, x1] = [x0 - 1, x1 + 1];
      if (y1 - y0 < 1e-12) [y0, y1] = [y0 - 1, y1 + 1];
      const px = (x1 - x0) * 0.03;
      const py = (y1 - y0) * 0.05;
      if (!xRange) [x0, x1] = [x0 - px, x1 + px];
      if (!yRange) [y0, y1] = [y0 - py, y1 + py];
      const L = { l: 58, r: 14, t: 26, b: 38 };
      const X = (v: number) => L.l + ((tx(v) - x0) / (x1 - x0)) * (w - L.l - L.r);
      const Y = (v: number) => h - L.b - ((ty(v) - y0) / (y1 - y0)) * (h - L.t - L.b);
      // grid and ticks
      g.font = '11px system-ui';
      g.strokeStyle = grid;
      g.lineWidth = 1;
      g.fillStyle = muted;
      for (const t of ticks(x0, x1, logX)) {
        const v = logX ? 10 ** t : t;
        const xx = X(v);
        g.beginPath();
        g.moveTo(xx, L.t);
        g.lineTo(xx, h - L.b);
        g.stroke();
        g.fillText(fmt(v), xx - 10, h - L.b + 14);
      }
      for (const t of ticks(y0, y1, logY)) {
        const v = logY ? 10 ** t : t;
        const yy = Y(v);
        g.beginPath();
        g.moveTo(L.l, yy);
        g.lineTo(w - L.r, yy);
        g.stroke();
        g.fillText(fmt(v), 6, yy + 4);
      }
      g.fillStyle = text;
      g.fillText(xLabel, w / 2 - g.measureText(xLabel).width / 2, h - 6);
      g.save();
      g.translate(12, h / 2 + g.measureText(yLabel).width / 2);
      g.rotate(-Math.PI / 2);
      g.fillText(yLabel, 0, 0);
      g.restore();
      // clip to the plot area
      g.save();
      g.beginPath();
      g.rect(L.l, L.t, w - L.l - L.r, h - L.t - L.b);
      g.clip();
      for (const c of curves) {
        g.strokeStyle = c.color;
        g.lineWidth = c.width ?? 1.6;
        g.setLineDash(c.dash ?? []);
        g.beginPath();
        let pen = false;
        for (let i = 0; i < c.x.length; i++) {
          if (!ok(c.x[i], c.y[i])) {
            pen = false;
            continue;
          }
          const a = X(c.x[i]);
          const b = Y(c.y[i]);
          if (pen) g.lineTo(a, b);
          else g.moveTo(a, b);
          pen = true;
        }
        g.stroke();
      }
      g.setLineDash([]);
      for (const m of markers) {
        if (!ok(m.x, m.y)) continue;
        g.fillStyle = m.color;
        g.beginPath();
        g.arc(X(m.x), Y(m.y), 4.5, 0, 2 * Math.PI);
        g.fill();
        if (m.label) {
          g.fillStyle = text;
          g.fillText(m.label, X(m.x) + 7, Y(m.y) - 6);
        }
      }
      g.restore();
      // legend
      let lx = L.l + 8;
      g.font = '11px system-ui';
      for (const c of curves) {
        g.strokeStyle = c.color;
        g.lineWidth = 2;
        g.setLineDash(c.dash ?? []);
        g.beginPath();
        g.moveTo(lx, L.t + 10);
        g.lineTo(lx + 16, L.t + 10);
        g.stroke();
        g.setLineDash([]);
        g.fillStyle = text;
        g.fillText(c.label, lx + 20, L.t + 14);
        lx += 30 + g.measureText(c.label).width;
      }
    };
    draw();
    const ro = new ResizeObserver(draw);
    ro.observe(cv);
    return () => ro.disconnect();
  }, [curves, markers, title, xLabel, yLabel, logX, logY, height, xRange, yRange, theme]);
  return <canvas ref={ref} className="block w-full rounded" style={{ height }} />;
}
