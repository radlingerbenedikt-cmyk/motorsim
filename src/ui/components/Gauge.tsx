/**
 * Analog round instrument (SVG): 270° scale, red zone, needle and digital readout.
 */
interface Props {
  label: string;
  unit: string;
  value: number;
  min: number;
  max: number;
  /** start of the red zone (scale units) */
  red?: number;
  /** values below this are shown in blue (cold) */
  cold?: number;
  /** major tick step */
  step: number;
  /** scale label divisor, e.g. 1000 for rpm ×1000 */
  scaleDiv?: number;
  digits?: number;
  size?: number;
}

const A0 = 135; // start angle (deg, SVG: 0 = 3 o'clock, clockwise)
const SWEEP = 270;

function polar(cx: number, cy: number, r: number, deg: number) {
  const a = (deg * Math.PI) / 180;
  return [cx + r * Math.cos(a), cy + r * Math.sin(a)];
}

function arc(cx: number, cy: number, r: number, d0: number, d1: number) {
  const [x0, y0] = polar(cx, cy, r, d0);
  const [x1, y1] = polar(cx, cy, r, d1);
  const large = d1 - d0 > 180 ? 1 : 0;
  return `M ${x0} ${y0} A ${r} ${r} 0 ${large} 1 ${x1} ${y1}`;
}

export function Gauge({ label, unit, value, min, max, red, cold, step, scaleDiv = 1, digits = 0, size = 150 }: Props) {
  const c = size / 2;
  const R = size / 2 - 8;
  const ang = (v: number) => A0 + (SWEEP * (Math.min(Math.max(v, min), max) - min)) / (max - min);
  const ticks: number[] = [];
  for (let v = min; v <= max + 1e-9; v += step) ticks.push(v);
  const valid = Number.isFinite(value);
  const over = valid && red !== undefined && value >= red;
  const isCold = valid && cold !== undefined && value < cold;
  const [nx, ny] = polar(c, c, R - 14, ang(valid ? value : min));
  return (
    <div className="flex flex-col items-center">
      <svg width="100%" viewBox={`0 0 ${size} ${size * 0.9}`} style={{ maxWidth: size }}>
        <path d={arc(c, c, R, A0, A0 + SWEEP)} stroke="var(--color-slate-700)" strokeWidth={6} fill="none" />
        {red !== undefined && red < max && <path d={arc(c, c, R, ang(red), A0 + SWEEP)} stroke="#dc2626" strokeWidth={6} fill="none" />}
        {cold !== undefined && cold > min && <path d={arc(c, c, R, A0, ang(cold))} stroke="#2563eb" strokeWidth={6} fill="none" />}
        {ticks.map((v) => {
          const [x0, y0] = polar(c, c, R - 4, ang(v));
          const [x1, y1] = polar(c, c, R - 12, ang(v));
          const [tx, ty] = polar(c, c, R - 22, ang(v));
          return (
            <g key={v}>
              <line x1={x0} y1={y0} x2={x1} y2={y1} stroke="var(--color-slate-300)" strokeWidth={1.5} />
              <text x={tx} y={ty + 3} fontSize={size / 15} fill="var(--color-slate-400)" textAnchor="middle">
                {+(v / scaleDiv).toFixed(1)}
              </text>
            </g>
          );
        })}
        <line x1={c} y1={c} x2={nx} y2={ny} stroke={over ? '#ef4444' : 'var(--color-amber-500)'} strokeWidth={3} strokeLinecap="round" />
        <circle cx={c} cy={c} r={5} fill="var(--color-amber-500)" />
        <text x={c} y={c + R * 0.45} fontSize={size / 7.5} fill={over ? '#f87171' : isCold ? '#60a5fa' : 'var(--color-slate-50)'} textAnchor="middle" fontFamily="monospace">
          {valid ? value.toFixed(digits) : '–'}
        </text>
        <text x={c} y={c + R * 0.68} fontSize={size / 13} fill="var(--color-slate-400)" textAnchor="middle">
          {unit}
        </text>
      </svg>
      <div className="-mt-2 text-xs text-slate-300">
        {label}
        {scaleDiv !== 1 && <span className="text-slate-500"> (Skala ×{scaleDiv})</span>}
      </div>
    </div>
  );
}
