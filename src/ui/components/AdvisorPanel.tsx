import { useMemo, useState } from 'react';
import { useStore } from '../../state/store';
import { advise, adviseRun, tailAverage, type Advice, type KnobTarget } from '../../physics/tuning/advisor';
import { topicById, type TopicId } from '../../physics/tuning/knowledge';
import { goToKnob } from '../tuningNav';

const LEVEL = {
  crit: { cls: 'border-rose-600 bg-rose-950/50', dot: 'bg-rose-500', label: 'kritisch' },
  warn: { cls: 'border-orange-500/70 bg-orange-950/30', dot: 'bg-orange-400', label: 'Achtung' },
  info: { cls: 'border-sky-700/70 bg-sky-950/30', dot: 'bg-sky-400', label: 'Hinweis' },
} as const;

function knobButtonLabel(t: KnobTarget): string {
  if (t.kind === 'ecuTable') return 'Kennfeld öffnen';
  if (t.kind === 'ecuSettings') return `ECU: ${t.section}`;
  return t.place.split('→')[0].trim();
}

export function TopicCard({ id, onClose }: { id: TopicId; onClose?: () => void }) {
  const t = topicById(id);
  if (!t) return null;
  return (
    <div className="space-y-1.5 rounded border border-slate-700 bg-slate-900 p-2 text-xs text-slate-300" data-testid={`topic-${id}`}>
      <div className="flex items-center gap-2">
        <span className="text-sm font-semibold text-amber-300">{t.title}</span>
        {onClose && (
          <button className="ml-auto text-slate-500 hover:text-slate-200" onClick={onClose} aria-label="schließen">
            ✕
          </button>
        )}
      </div>
      <p className="italic text-slate-400">{t.short}</p>
      {t.body.map((p, i) => (
        <p key={i}>{p}</p>
      ))}
      {t.rules && (
        <>
          <div className="pt-1 text-[11px] uppercase text-slate-500">Faustwerte</div>
          <ul className="list-disc pl-4">
            {t.rules.map((r) => (
              <li key={r}>{r}</li>
            ))}
          </ul>
        </>
      )}
      <div className="pt-1 text-[11px] uppercase text-slate-500">Wo einstellen?</div>
      <ul className="list-disc pl-4">
        {t.where.map((r) => (
          <li key={r}>{r}</li>
        ))}
      </ul>
    </div>
  );
}

function AdviceCard({ a, open, toggle }: { a: Advice; open: boolean; toggle: () => void }) {
  const L = LEVEL[a.level];
  const [topic, setTopic] = useState(false);
  return (
    <div className={`rounded border p-2 text-xs ${L.cls}`} data-testid={`advice-${a.id}`}>
      <button className="flex w-full items-center gap-2 text-left" onClick={toggle}>
        <span className={`h-2.5 w-2.5 shrink-0 rounded-full ${L.dot}`} />
        <span className="font-semibold text-slate-100">{a.title}</span>
        <span className="ml-auto text-[10px] uppercase text-slate-400">{L.label}</span>
        <span className="text-slate-500">{open ? '▾' : '▸'}</span>
      </button>
      <div className="mt-1 text-slate-300">{a.observation}</div>
      {open && (
        <div className="mt-1.5 space-y-1.5">
          <div className="text-slate-400">
            <b className="text-slate-300">Warum: </b>
            {a.why}
          </div>
          <div className="text-[11px] uppercase text-slate-500">Stellschrauben</div>
          <ol className="space-y-1">
            {a.knobs.map((k, i) => (
              <li key={i} className="flex items-start gap-2">
                <span className="mt-0.5 font-mono text-amber-400">{i + 1}.</span>
                <div className="min-w-0 flex-1">
                  <div className="font-semibold text-slate-200">{k.label}</div>
                  <div className="text-slate-400">{k.detail}</div>
                  {k.target.kind !== 'ecuTable' && k.target.kind !== 'ecuSettings' && <div className="text-[11px] text-slate-500">{k.target.place}</div>}
                </div>
                <button className="btn shrink-0 px-1.5 py-0.5 text-[11px]" onClick={() => goToKnob(k.target)}>
                  {knobButtonLabel(k.target)} →
                </button>
              </li>
            ))}
          </ol>
          <button className="text-[11px] text-sky-300 underline" onClick={() => setTopic(!topic)}>
            {topic ? 'Erklärung ausblenden' : `Mehr dazu: ${topicById(a.topic)?.title}`}
          </button>
          {topic && <TopicCard id={a.topic} />}
        </div>
      )}
    </div>
  );
}

/**
 * Advisor: during a run it looks at the last ≈ 0.5 s of the logger, after a run at the
 * whole run (worst occurrence of every finding).
 */
export function AdvisorPanel({ compact = false }: { compact?: boolean }) {
  const { dynoLive, dynoTick, dynoRunning, dynoResult, cfg, dyno } = useStore();
  const [openId, setOpenId] = useState<string | null>(null);
  const ctx = useMemo(() => ({ cfg, ecu: dyno.ecu.enabled }), [cfg, dyno.ecu.enabled]);
  // live: throttle the evaluation to every 5th tick
  const tickBucket = Math.floor(dynoTick / 5);
  const list = useMemo(() => {
    if (dynoRunning && dynoLive && dynoLive.t.length > 5) return advise(tailAverage(dynoLive, 25), ctx);
    if (!dynoRunning && dynoResult) return adviseRun(dynoResult.samples, ctx);
    return null;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dynoRunning, tickBucket, dynoResult, ctx]);
  return (
    <div className="space-y-1.5" data-testid="advisor">
      {!compact && (
        <div className="flex items-center gap-2 text-xs">
          <span className="font-semibold text-amber-300">Berater: Stellschrauben</span>
          <span className="text-slate-500">{dynoRunning ? 'live' : dynoResult ? 'Auswertung des letzten Laufs' : ''}</span>
        </div>
      )}
      {list === null && <div className="text-xs text-slate-500">Starte eine Messung – der Berater zeigt, was zu heiß läuft oder nicht passt, warum, und wo du es verstellst.</div>}
      {list && list.length === 0 && <div className="rounded border border-emerald-800 bg-emerald-950/30 p-2 text-xs text-emerald-300">Alles im grünen Bereich: kein Klopfen, Temperaturen, Gemisch und Ladedruck in Ordnung.</div>}
      {list?.map((a) => (
        <AdviceCard key={a.id} a={a} open={openId === a.id || (openId === null && a === list[0] && a.level !== 'info')} toggle={() => setOpenId(openId === a.id ? '' : a.id)} />
      ))}
    </div>
  );
}
