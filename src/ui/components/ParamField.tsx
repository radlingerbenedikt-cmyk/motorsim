import { useState } from 'react';
import type { ParamDef } from '../params';
import { getPath } from '../params';
import { Tip } from './Tip';

function fmt(v: number, step: number): string {
  const dec = step >= 1 ? 0 : Math.min(6, Math.ceil(-Math.log10(step)));
  return v.toFixed(dec);
}

export function ParamField({ def, source, onChange }: { def: ParamDef; source: unknown; onChange: (siValue: number) => void }) {
  const si = getPath(source, def.path);
  const shown = def.unit.to(si);
  // local text only while the user is typing; otherwise show the store value
  const [editing, setEditing] = useState<string | null>(null);
  const text = editing ?? fmt(shown, def.step);
  const commit = () => {
    if (editing === null) return;
    const v = Number(editing.replace(',', '.'));
    setEditing(null);
    if (!Number.isFinite(v)) return;
    const c = Math.min(Math.max(v, def.min), def.max);
    onChange(def.unit.from(c));
  };
  return (
    <label className="flex items-center justify-between gap-2 py-0.5 text-xs">
      <span className="flex items-center text-slate-300">
        {def.label}
        <Tip text={def.tip} />
      </span>
      <span className="flex items-center gap-1">
        <input
          className="w-20 rounded border border-slate-600 bg-slate-800 px-1 py-0.5 text-right font-mono text-slate-100 focus:border-amber-400 focus:outline-none"
          value={text}
          onChange={(e) => setEditing(e.target.value)}
          onBlur={commit}
          onKeyDown={(e) => e.key === 'Enter' && commit()}
        />
        <span className="w-12 text-slate-500">{def.unit.label}</span>
      </span>
    </label>
  );
}
