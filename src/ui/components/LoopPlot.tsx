import { useEffect, useRef } from 'react';

interface Curve {
  x: ArrayLike<number>;
  y: ArrayLike<number>;
  color: string;
  label: string;
}

/** Closed-loop XY plot with logarithmic axes (p–V indicator diagram). */
export function LoopPlot({ curves, title, xLabel, yLabel, height = 260 }: { curves: Curve[]; title: string; xLabel: string; yLabel: string; height?: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const cv = ref.current;
    if (!cv) return;
    const draw = () => {
      const dpr = window.devicePixelRatio || 1;
      const w = cv.clientWidth;
      const h = height;
      cv.width = w * dpr;
      cv.height = h * dpr;
      const g = cv.getContext('2d')!;
      g.scale(dpr, dpr);
      g.fillStyle = '#0f172a';
      g.fillRect(0, 0, w, h);
      let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
      for (const c of curves)
        for (let i = 0; i < c.x.length; i++) {
          if (c.x[i] > 0 && c.y[i] > 0) {
            x0 = Math.min(x0, c.x[i]); x1 = Math.max(x1, c.x[i]);
            y0 = Math.min(y0, c.y[i]); y1 = Math.max(y1, c.y[i]);
          }
        }
      if (!Number.isFinite(x0)) return;
      const L = { l: 56, r: 12, t: 28, b: 36 };
      const lx0 = Math.log10(x0) - 0.03, lx1 = Math.log10(x1) + 0.03;
      const ly0 = Math.log10(y0) - 0.05, ly1 = Math.log10(y1) + 0.05;
      const X = (v: number) => L.l + ((Math.log10(v) - lx0) / (lx1 - lx0)) * (w - L.l - L.r);
      const Y = (v: number) => h - L.b - ((Math.log10(v) - ly0) / (ly1 - ly0)) * (h - L.t - L.b);
      g.font = '11px system-ui';
      g.fillStyle = '#e2e8f0';
      g.textAlign = 'center';
      g.fillText(title, w / 2, 16);
      g.strokeStyle = '#1e293b';
      g.fillStyle = '#94a3b8';
      for (let d = Math.floor(ly0); d <= Math.ceil(ly1); d++)
        for (const m of [1, 2, 5]) {
          const v = m * 10 ** d;
          if (Math.log10(v) < ly0 || Math.log10(v) > ly1) continue;
          g.beginPath(); g.moveTo(L.l, Y(v)); g.lineTo(w - L.r, Y(v)); g.stroke();
          g.textAlign = 'right'; g.fillText(String(+v.toPrecision(3)), L.l - 4, Y(v) + 4);
        }
      for (let d = Math.floor(lx0); d <= Math.ceil(lx1); d++)
        for (const m of [1, 2, 5]) {
          const v = m * 10 ** d;
          if (Math.log10(v) < lx0 || Math.log10(v) > lx1) continue;
          g.beginPath(); g.moveTo(X(v), L.t); g.lineTo(X(v), h - L.b); g.stroke();
          g.textAlign = 'center'; g.fillText(String(+v.toPrecision(3)), X(v), h - L.b + 14);
        }
      g.fillText(xLabel, (w + L.l) / 2, h - 6);
      g.save(); g.translate(12, h / 2); g.rotate(-Math.PI / 2); g.fillText(yLabel, 0, 0); g.restore();
      curves.forEach((c, k) => {
        g.strokeStyle = c.color; g.lineWidth = 1.5; g.beginPath();
        let started = false;
        for (let i = 0; i < c.x.length; i++) {
          if (!(c.x[i] > 0 && c.y[i] > 0)) continue;
          if (!started) { g.moveTo(X(c.x[i]), Y(c.y[i])); started = true; } else g.lineTo(X(c.x[i]), Y(c.y[i]));
        }
        g.stroke();
        g.fillStyle = c.color; g.textAlign = 'right'; g.fillText(c.label, w - L.r - 4, L.t + 12 + k * 14);
      });
    };
    draw();
    const ro = new ResizeObserver(draw);
    ro.observe(cv);
    return () => ro.disconnect();
  }, [curves, title, xLabel, yLabel, height]);
  return <canvas ref={ref} className="w-full" style={{ height }} />;
}
