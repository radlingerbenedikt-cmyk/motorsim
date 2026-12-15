import { useEffect, useRef } from 'react';
import uPlot from 'uplot';
import 'uplot/dist/uPlot.min.css';
import { cssVar, useTheme } from '../theme';

export interface ChartSeries {
  label: string;
  color: string;
  scale?: string;
  dash?: number[];
  width?: number;
}

export interface ChartAxis {
  scale: string;
  label: string;
  side?: 0 | 1 | 2 | 3;
  range?: [number, number];
}

interface Props {
  title: string;
  xLabel: string;
  data: (ArrayLike<number | null> | null)[];
  series: ChartSeries[];
  axes: ChartAxis[];
  height?: number;
  xRange?: [number, number];
}

/** uPlot needs null (gap) instead of NaN */
function sanitize(data: Props['data']): uPlot.AlignedData {
  return data.map((a) => {
    if (!a) return [];
    let hasNaN = false;
    for (let i = 0; i < a.length; i++) {
      const v = a[i];
      if (v !== null && !Number.isFinite(v)) {
        hasNaN = true;
        break;
      }
    }
    if (!hasNaN) return a;
    return Array.from(a, (v) => (v !== null && Number.isFinite(v) ? v : null));
  }) as uPlot.AlignedData;
}


/** uPlot wrapper (fast canvas charts for live data). */
export function Chart({ title, xLabel, data, series, axes, height = 260, xRange }: Props) {
  const ref = useRef<HTMLDivElement>(null);
  const plot = useRef<uPlot | null>(null);
  const theme = useTheme();
  const key = JSON.stringify({ series, axes, xRange, title, theme });

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const gridCol = cssVar('--color-slate-800', '#1e293b');
    const AXIS = { stroke: cssVar('--color-slate-400', '#94a3b8'), grid: { stroke: gridCol }, ticks: { stroke: cssVar('--color-slate-700', '#334155') } };
    const opts: uPlot.Options = {
      title,
      width: el.clientWidth || 600,
      height,
      scales: {
        x: { time: false, ...(xRange ? { range: xRange } : {}) },
        ...Object.fromEntries(axes.map((a) => [a.scale, a.range ? { auto: false, range: a.range } : { auto: true }])),
      },
      axes: [
        { ...AXIS, label: xLabel },
        ...axes.map((a, i) => ({ ...AXIS, scale: a.scale, label: a.label, side: a.side ?? (i === 0 ? 3 : 1), grid: { show: i === 0, stroke: gridCol } })),
      ],
      series: [{ label: xLabel }, ...series.map((s) => ({ label: s.label, stroke: s.color, scale: s.scale ?? axes[0].scale, width: s.width ?? 1.5, dash: s.dash, spanGaps: false, points: { show: false } }))],
      legend: { live: true },
      cursor: { drag: { x: true, y: false } },
    };
    const u = new uPlot(opts, sanitize(data), el);
    plot.current = u;
    const ro = new ResizeObserver(() => u.setSize({ width: el.clientWidth, height }));
    ro.observe(el);
    return () => {
      ro.disconnect();
      u.destroy();
      plot.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, height]);

  useEffect(() => {
    plot.current?.setData(sanitize(data));
  }, [data]);

  return <div ref={ref} className="uplot-dark w-full" />;
}
