import { Tip } from './Tip';

export function Kpi({ label, value, unit, tip, warn, refValue }: { label: string; value: number; unit: string; tip?: string; warn?: boolean; refValue?: number }) {
  const digits = Math.abs(value) >= 100 ? 0 : Math.abs(value) >= 10 ? 1 : 2;
  const delta = refValue !== undefined && Number.isFinite(refValue) ? value - refValue : null;
  return (
    <div className={`rounded-md border px-2 py-1.5 ${warn ? 'border-red-500 bg-red-950/40' : 'border-slate-700 bg-slate-800/60'}`}>
      <div className="flex items-center text-[10px] uppercase tracking-wide text-slate-400">
        {label}
        {tip && <Tip text={tip} />}
      </div>
      <div className="font-mono text-lg leading-tight text-slate-50">
        {Number.isFinite(value) ? value.toFixed(digits) : '–'} <span className="text-xs text-slate-400">{unit}</span>
      </div>
      {delta !== null && (
        <div className={`font-mono text-[10px] ${delta >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
          Δ {delta >= 0 ? '+' : ''}
          {delta.toFixed(digits)} ggü. Referenz
        </div>
      )}
    </div>
  );
}
