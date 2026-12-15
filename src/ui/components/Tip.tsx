import type { ReactNode } from 'react';

/** Info bubble that explains a parameter on hover/focus. */
export function Tip({ text, children }: { text: string; children?: ReactNode }) {
  return (
    <span className="group relative inline-flex items-center" tabIndex={0}>
      {children ?? <span className="ml-1 cursor-help select-none rounded-full border border-slate-500 px-1 text-[10px] leading-3 text-slate-400">i</span>}
      <span className="pointer-events-none absolute left-0 top-5 z-50 hidden w-72 max-w-[calc(100vw-2rem)] rounded-md border border-slate-600 bg-slate-900 p-2 text-xs font-normal leading-snug text-slate-200 shadow-xl group-hover:block group-focus:block">
        {text}
      </span>
    </span>
  );
}
