import { useStore } from '../../state/store';
import { lampStates, type LampState } from '../../physics/tuning/lamps';

const STYLE: Record<LampState, string> = {
  off: 'border-slate-700 bg-slate-900 text-slate-500',
  info: 'border-sky-500 bg-sky-500/25 text-sky-200',
  warn: 'border-amber-400 bg-amber-400/30 text-amber-100',
  crit: 'lamp-crit border-rose-500 bg-rose-600/60 text-white',
};

/** warning lamp row of the control desk (knock, exhaust temperature, cylinder pressure, oil, …) */
export function WarningLamps({ compact = false }: { compact?: boolean }) {
  const s = useStore((st) => st.dynoLast);
  const cfg = useStore((st) => st.cfg);
  const lamps = lampStates(s, cfg);
  return (
    <div className={`grid gap-1.5 ${compact ? 'grid-cols-3 sm:grid-cols-4' : 'grid-cols-3 sm:grid-cols-6 xl:grid-cols-11'}`} data-testid="lamps">
      {lamps.map((l) => (
        <div key={l.id} title={l.detail} className={`flex min-w-0 items-center justify-center gap-1 rounded border px-1 py-1.5 text-center text-[11px] font-semibold uppercase leading-tight tracking-wide ${STYLE[l.state]}`} data-state={l.state} data-lamp={l.id}>
          <span className={`inline-block h-2 w-2 shrink-0 rounded-full ${l.state === 'off' ? 'bg-slate-700' : l.state === 'info' ? 'bg-sky-300' : l.state === 'warn' ? 'bg-amber-300' : 'bg-rose-200'}`} />
          <span className="truncate">{l.label}</span>
        </div>
      ))}
    </div>
  );
}
