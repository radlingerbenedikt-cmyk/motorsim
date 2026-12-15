import { useRef, useState } from 'react';

/**
 * Accelerator pedal: drag the pedal plate (mouse, touch, pen), mouse wheel, keyboard
 * (↑/↓ 5 %, Bild↑/↓ 25 %, Pos1 = 0 %, Ende = 100 %). With spring return the pedal
 * goes back to 0 % when released – like a real pedal.
 */
export function Pedal({
  value,
  onChange,
  disabled,
  height = 220,
  springReturn = false,
}: {
  value: number;
  onChange: (v: number) => void;
  disabled?: boolean;
  height?: number;
  springReturn?: boolean;
}) {
  const ref = useRef<SVGSVGElement>(null);
  const [drag, setDrag] = useState(false);
  const W = height * 0.55;
  const top = 14;
  const travel = height - 40;
  const clamp = (v: number) => Math.min(Math.max(Math.round(v), 0), 100);
  const fromEvent = (e: React.PointerEvent) => {
    const r = ref.current!.getBoundingClientRect();
    const y = ((e.clientY - r.top) / r.height) * height;
    onChange(clamp(((y - top) / travel) * 100));
  };
  const y = top + (travel * value) / 100;
  // pedal plate leans back when released, upright when pressed (pivot at the floor)
  const tilt = 22 - (value / 100) * 18;
  return (
    <div className={`flex select-none flex-col items-center ${disabled ? 'opacity-40' : ''}`}>
      <svg
        ref={ref}
        width={W}
        height={height}
        viewBox={`0 0 ${W} ${height}`}
        className="touch-none cursor-ns-resize rounded-lg outline-none focus-visible:ring-2 focus-visible:ring-amber-400"
        tabIndex={disabled ? -1 : 0}
        role="slider"
        aria-label="Gaspedal"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={value}
        data-testid="pedal"
        onPointerDown={(e) => {
          if (disabled) return;
          (e.target as Element).setPointerCapture?.(e.pointerId);
          setDrag(true);
          fromEvent(e);
        }}
        onPointerMove={(e) => drag && !disabled && fromEvent(e)}
        onPointerUp={() => {
          setDrag(false);
          if (springReturn && !disabled) onChange(0);
        }}
        onPointerCancel={() => setDrag(false)}
        onWheel={(e) => !disabled && onChange(clamp(value + (e.deltaY > 0 ? 2 : -2)))}
        onKeyDown={(e) => {
          if (disabled) return;
          const step: Record<string, number> = { ArrowUp: -5, ArrowDown: 5, ArrowLeft: -5, ArrowRight: 5, PageUp: -25, PageDown: 25 };
          if (e.key in step) onChange(clamp(value + step[e.key]));
          else if (e.key === 'Home') onChange(0);
          else if (e.key === 'End') onChange(100);
          else return;
          e.preventDefault();
        }}
      >
        <rect x={0} y={0} width={W} height={height} rx={10} fill="var(--color-slate-900)" stroke="var(--color-slate-700)" />
        {/* travel scale */}
        {[0, 25, 50, 75, 100].map((p) => (
          <g key={p}>
            <line x1={W - 16} x2={W - 6} y1={top + (travel * p) / 100} y2={top + (travel * p) / 100} stroke="var(--color-slate-500)" />
            <text x={W - 18} y={top + (travel * p) / 100 + 3} fontSize={9} textAnchor="end" fill="var(--color-slate-400)">
              {p}
            </text>
          </g>
        ))}
        {/* fill: pedal position */}
        <rect x={8} y={top} width={6} height={travel} rx={3} fill="var(--color-slate-800)" />
        <rect x={8} y={top} width={6} height={(travel * value) / 100} rx={3} fill="var(--color-amber-500)" />
        {/* pedal plate */}
        <g transform={`translate(${W / 2 - 4}, ${y}) rotate(${-tilt})`}>
          <rect x={-W * 0.27} y={-10} width={W * 0.54} height={34} rx={6} fill="var(--color-slate-600)" stroke="var(--color-amber-400)" strokeWidth={drag ? 2 : 1} />
          {[0, 1, 2, 3].map((k) => (
            <line key={k} x1={-W * 0.22} x2={W * 0.22} y1={-3 + k * 7} y2={-3 + k * 7} stroke="var(--color-slate-800)" strokeWidth={2} />
          ))}
        </g>
        <rect x={W / 2 - 8} y={height - 14} width={12} height={10} rx={2} fill="var(--color-slate-700)" />
      </svg>
      <div className="mt-1 font-mono text-lg text-slate-100">{value.toFixed(0)} %</div>
      <div className="flex gap-1">
        {[0, 50, 100].map((p) => (
          <button key={p} className="btn px-1.5 py-0 text-[11px]" disabled={disabled} onClick={() => onChange(p)}>
            {p}
          </button>
        ))}
      </div>
    </div>
  );
}
