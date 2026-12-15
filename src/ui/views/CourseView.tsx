import { useEffect, useMemo, useState } from 'react';
import { saveCourseProgress, useStore, type CourseProgress } from '../../state/store';
import { calSig, LESSONS, summarize, type CheckResult, type CourseApi, type Lesson, type RunSummary, type Step } from '../../physics/tuning/course';
import { courseEcu, courseEngine } from '../../physics/tuning/courseSetup';
import { TOPICS, type TopicId } from '../../physics/tuning/knowledge';
import { PROGRAM_PRESETS } from '../../physics/dyno/dynoSim';
import { defaultOperatingPoint } from '../../physics/engine/config';
import { AdvisorPanel, TopicCard } from '../components/AdvisorPanel';

const stars = (n: number) => '★'.repeat(n) + '☆'.repeat(3 - n);

/** store-backed implementation of the course actions */
function courseApi(): CourseApi {
  const st = () => useStore.getState();
  return {
    cfg: () => st().cfg,
    ecu: () => st().ecu,
    setCfg: (c) => st().set({ cfg: c, presetId: null }),
    setEcu: (e) => st().set({ ecu: e }),
    load: (c, e) => {
      const s = st();
      s.set({
        cfg: c,
        ecu: e,
        op: defaultOperatingPoint(),
        presetId: null,
        training: null,
        engineDamage: null,
        dynoResult: null,
        dynoLive: null,
        dynoRunSig: null,
        dyno: {
          ...s.dyno,
          type: 'engine',
          faults: null,
          damage: true,
          ecu: { ...s.dyno.ecu, enabled: true },
          test: { ...s.dyno.test, mode: 'ramp', startRpm: 2000, endRpm: 6500, rampRate: 500, throttle: 1 },
        },
      });
    },
    dyno: (p) => {
      const s = st();
      const test = { ...s.dyno.test };
      if (p.mode) test.mode = p.mode;
      if (p.startRpm !== undefined) test.startRpm = p.startRpm;
      if (p.endRpm !== undefined) test.endRpm = p.endRpm;
      if (p.rampRate !== undefined) test.rampRate = p.rampRate;
      if (p.program) {
        const pr = PROGRAM_PRESETS.find((x) => x.id === p.program);
        if (pr) test.program = JSON.parse(JSON.stringify(pr.program)) as typeof test.program;
      }
      s.set({ dyno: { ...s.dyno, test } });
    },
  };
}

function setProgress(f: (c: CourseProgress) => CourseProgress) {
  const s = useStore.getState();
  const next = f(s.course);
  saveCourseProgress(next);
  s.set({ course: next });
}

/** summary of the last finished run, tagged with the set-up it was measured with */
function useLastRun(): RunSummary | null {
  const { dynoResult, dynoRunSig, dynoRunning } = useStore();
  return useMemo(() => (dynoResult && dynoRunSig && !dynoRunning ? summarize(dynoResult, dynoRunSig) : null), [dynoResult, dynoRunSig, dynoRunning]);
}

function Compare({ base, run, boosted }: { base: RunSummary; run: RunSummary; boosted: boolean }) {
  const rows: [string, keyof RunSummary, string, number, number][] = [
    // label, key, unit, digits, sign: +1 higher is better, -1 lower is better, 0 neutral
    ['Leistung max.', 'pMax', 'kW', 1, 1],
    ['Moment max.', 'mMax', 'Nm', 0, 1],
    ['Moment bei 2500 1/min', 'm2500', 'Nm', 0, 1],
    ...((boosted
      ? [
          ['Ladedruck max. (abs.)', 'mapMax', 'bar', 2, 0],
          ['Ladedruck bei 2500 1/min', 'map2500', 'bar', 2, 0],
          ['Druck vor Turbine max.', 'pTiMax', 'bar', 2, -1],
          ['Laderdrehzahl max.', 'turbo', '1/min', 0, -1],
          ['Ladeluft nach Kühler max.', 'iat', '°C', 0, -1],
        ]
      : []) as [string, keyof RunSummary, string, number, number][]),
    [boosted ? 'Abgas vor Turbine max.' : 'Abgastemperatur max.', 'egt', '°C', 0, -1],
    ['Auslassventil max.', 'valve', '°C', 0, -1],
    ['Kolben max.', 'piston', '°C', 0, -1],
    ['Klopfrücknahme max.', 'kr', '°', 1, -1],
    ['Tastverhältnis max.', 'duty', '%', 0, -1],
  ];
  return (
    <table className="w-full text-xs" data-testid="course-compare">
      <thead className="text-slate-400">
        <tr>
          <th className="text-left font-normal" />
          <th className="text-right font-normal">Referenz</th>
          <th className="text-right font-normal">letzter Lauf</th>
          <th className="text-right font-normal">Δ</th>
        </tr>
      </thead>
      <tbody className="font-mono">
        {rows.map(([l, k, u, d, sgn]) => {
          const a = base[k] as number;
          const b = run[k] as number;
          const delta = b - a;
          const good = sgn === 0 || Math.abs(delta) < 1e-9 ? '' : delta * sgn > 0 ? 'text-emerald-400' : 'text-rose-400';
          const f = (x: number) => (Number.isFinite(x) ? (u === '1/min' ? `${(x / 1000).toFixed(0)}k` : x.toFixed(d)) : '–');
          return (
            <tr key={k} className="border-t border-slate-800">
              <td className="py-0.5 font-sans text-slate-300">{l}</td>
              <td className="text-right text-slate-400">
                {f(a)} {u === '1/min' ? '' : u}
              </td>
              <td className="text-right text-slate-100">
                {f(b)} {u === '1/min' ? '' : u}
              </td>
              <td className={`text-right ${good}`}>{Number.isFinite(delta) ? `${delta >= 0 ? '+' : ''}${u === '1/min' ? `${(delta / 1000).toFixed(0)}k` : delta.toFixed(d)}` : ''}</td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

function StepView({ lesson, step, index, active, done, onSelect }: { lesson: Lesson; step: Step; index: number; active: boolean; done: boolean; onSelect: () => void }) {
  const st = useStore();
  const run = useLastRun();
  const base = st.course.base[lesson.id] ?? null;
  const [manual, setManual] = useState<{ at: number | undefined; r: CheckResult | null } | null>(null);
  const [topic, setTopic] = useState<TopicId | null>(null);
  const serie = useMemo(() => calSig(courseEcu(courseEngine())), []);

  const evaluate = () => (step.check ? step.check({ cfg: st.cfg, ecu: st.ecu, dyno: st.dyno, run, base, serie }) : null);
  // automatic check whenever a new run has finished (active step only)
  const runAt = run?.sig.at;
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const auto = useMemo(() => (active && run ? evaluate() : null), [runAt, active]);
  const result = manual && manual.at === runAt ? manual.r : auto;
  const markDone = (r: CheckResult | null) => {
    if (!r?.ok) return;
    setProgress((c) => ({
      ...c,
      done: c.done.includes(`${lesson.id}/${step.id}`) ? c.done : [...c.done, `${lesson.id}/${step.id}`],
      base: step.baseline && run ? { ...c.base, [lesson.id]: run } : c.base,
    }));
  };
  useEffect(() => {
    markDone(auto);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [auto]);
  const check = () => {
    const r = evaluate();
    setManual({ at: runAt, r });
    markDone(r);
  };

  const next = () => setProgress((c) => ({ ...c, step: { ...c.step, [lesson.id]: Math.min(index + 1, lesson.steps.length - 1) } }));
  const canNext = !step.check || done || result?.ok;

  return (
    <div className={`rounded border ${active ? 'border-amber-500/60 bg-slate-900' : 'border-slate-800 bg-slate-900/40'}`} data-testid={`step-${step.id}`}>
      <button className="flex w-full items-center gap-2 px-3 py-2 text-left" onClick={onSelect}>
        <span className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-xs font-semibold ${done ? 'bg-emerald-600 text-white' : active ? 'bg-amber-500 text-slate-950' : 'bg-slate-800 text-slate-400'}`}>{done ? '✓' : index + 1}</span>
        <span className={`text-sm ${active ? 'font-semibold text-slate-100' : 'text-slate-300'}`}>{step.title}</span>
      </button>
      {active && (
        <div className="space-y-2 px-3 pb-3 text-sm">
          {step.body.map((p, i) => (
            <p key={i} className="text-slate-300">
              {p}
            </p>
          ))}
          {step.topics && (
            <div className="flex flex-wrap items-center gap-1 text-xs">
              <span className="text-slate-500">Erklärung:</span>
              {step.topics.map((t) => (
                <button key={t} className={`rounded border px-1.5 py-0.5 ${topic === t ? 'border-sky-400 text-sky-300' : 'border-slate-600 text-slate-300 hover:border-sky-400'}`} onClick={() => setTopic(topic === t ? null : t)}>
                  {TOPICS.find((x) => x.id === t)?.title}
                </button>
              ))}
            </div>
          )}
          {topic && <TopicCard id={topic} onClose={() => setTopic(null)} />}
          {step.task && (
            <div className="rounded border border-amber-700/50 bg-amber-950/20 px-2 py-1.5 text-slate-200">
              <span className="text-[11px] font-semibold uppercase text-amber-400">Aufgabe: </span>
              {step.task}
            </div>
          )}
          <div className="flex flex-wrap gap-1.5">
            {step.actions?.map((a) => (
              <button
                key={a.label}
                className="btn"
                disabled={st.dynoRunning}
                onClick={() => {
                  a.run(courseApi());
                  setManual(null);
                }}
              >
                ⚙ {a.label}
              </button>
            ))}
            {step.check && (
              <>
                <button className="btn" onClick={() => st.set({ tab: 'dyno' })}>
                  → Prüfstand
                </button>
                <button className="btn" onClick={() => st.set({ tab: 'dashboard' })}>
                  → Dashboard
                </button>
                <button className="btn" onClick={() => st.set({ tab: 'ecu' })}>
                  → ECU
                </button>
              </>
            )}
          </div>
          {step.check && (
            <div className="flex flex-wrap items-center gap-2">
              <button className="btn-primary" onClick={check} data-testid="course-check">
                Schritt prüfen
              </button>
              {st.dynoRunning && <span className="text-xs text-slate-400">Messung läuft … {st.dynoStatus.message}</span>}
            </div>
          )}
          {result && <div className={`rounded border px-2 py-1.5 text-xs ${result.ok ? 'border-emerald-700 bg-emerald-950/40 text-emerald-200' : 'border-rose-800 bg-rose-950/30 text-rose-200'}`} data-testid="course-result">{result.msg}</div>}
          {step.compare && base && run && run.sig.at !== base.sig.at && (
            <div className="rounded border border-slate-700 p-2">
              <div className="mb-1 text-xs font-semibold text-slate-300">Vergleich mit der Referenz</div>
              <Compare base={base} run={run} boosted={st.cfg.boost.kind !== 'none'} />
            </div>
          )}
          {index < lesson.steps.length - 1 && (
            <button className="btn" disabled={!canNext} onClick={next} data-testid="course-next">
              Weiter →
            </button>
          )}
        </div>
      )}
    </div>
  );
}

export function CourseView() {
  const course = useStore((s) => s.course);
  const [lexicon, setLexicon] = useState<TopicId | null>(null);
  const lesson = LESSONS.find((l) => l.id === course.lesson) ?? null;
  const progressOf = (l: Lesson) => l.steps.filter((s, i) => (s.check ? course.done.includes(`${l.id}/${s.id}`) : (course.step[l.id] ?? 0) > i)).length;

  return (
    <div className="grid grid-cols-1 gap-3 p-3 lg:grid-cols-[260px_minmax(0,1fr)] 2xl:grid-cols-[280px_minmax(0,1fr)_380px]" data-testid="course">
      <aside className="space-y-2">
        <div className="text-sm font-semibold text-amber-300">Tuning-Kurs</div>
        <p className="text-xs text-slate-400">Geführte Lektionen am Kursmotor (2,0 l Turbo): erklären, ausprobieren, messen, automatisch prüfen.</p>
        {LESSONS.map((l) => {
          const p = progressOf(l);
          return (
            <button key={l.id} className={`block w-full rounded border p-2 text-left text-xs ${course.lesson === l.id ? 'border-amber-500 bg-slate-900' : 'border-slate-800 hover:border-slate-600'}`} onClick={() => setProgress((c) => ({ ...c, lesson: l.id }))} data-testid={`lesson-${l.id}`}>
              <div className="flex items-center gap-1">
                <span className="font-semibold text-slate-100">{l.title}</span>
                <span className="ml-auto text-amber-400">{stars(l.level)}</span>
              </div>
              <div className="mt-1 h-1 overflow-hidden rounded bg-slate-800">
                <div className="h-full bg-emerald-500" style={{ width: `${(p / l.steps.length) * 100}%` }} />
              </div>
              <div className="mt-0.5 text-slate-500">
                {p}/{l.steps.length} Schritte
              </div>
            </button>
          );
        })}
        <button
          className="text-[11px] text-slate-500 underline"
          onClick={() => {
            if (confirm('Kursfortschritt zurücksetzen?')) setProgress(() => ({ lesson: null, step: {}, done: [], base: {} }));
          }}
        >
          Fortschritt zurücksetzen
        </button>
      </aside>

      <main className="min-w-0 space-y-2">
        {!lesson ? (
          <div className="space-y-3">
            <div className="rounded border border-slate-700 bg-slate-900 p-3 text-sm text-slate-300">
              <div className="mb-1 text-base font-semibold text-amber-300">So funktioniert der Kurs</div>
              <p>Jede Lektion führt Schritt für Schritt durch eine typische Abstimmungsaufgabe. Ein Schritt erklärt erst die Physik, dann kommt eine Aufgabe. Die mechanischen Umbauten (Downpipe, Lader, Ventile) macht ein Klick, die Abstimmung machst du selbst im ECU-Kennfeld – oder mit den Schnellaktionen.</p>
              <p className="mt-2">Nach jeder Messung prüft der Kurs automatisch das Ergebnis: Er weiß, mit welchem Stand gemessen wurde, vergleicht mit dem Referenzlauf und sagt, was erreicht ist und was nicht. Der Berater nennt zu jedem Problem die Stellschrauben.</p>
              <p className="mt-2 text-xs text-slate-500">Eine Messung (Rampe 2000 → 6500 1/min) dauert je nach Rechner 1–2 Minuten.</p>
            </div>
            <div className="grid gap-2 md:grid-cols-2">
              {LESSONS.map((l) => (
                <button key={l.id} className="rounded border border-slate-800 p-3 text-left hover:border-amber-500" onClick={() => setProgress((c) => ({ ...c, lesson: l.id }))}>
                  <div className="flex items-center">
                    <span className="font-semibold text-slate-100">{l.title}</span>
                    <span className="ml-auto text-amber-400">{stars(l.level)}</span>
                  </div>
                  <p className="mt-1 text-xs text-slate-400">{l.summary}</p>
                </button>
              ))}
            </div>
          </div>
        ) : (
          <>
            <div className="flex items-center gap-2">
              <h2 className="text-lg font-semibold text-amber-300">{lesson.title}</h2>
              <span className="text-amber-400">{stars(lesson.level)}</span>
            </div>
            <p className="text-sm text-slate-400">{lesson.summary}</p>
            {lesson.steps.map((s, i) => (
              <StepView
                key={`${lesson.id}/${s.id}`}
                lesson={lesson}
                step={s}
                index={i}
                active={(course.step[lesson.id] ?? 0) === i}
                done={!s.check ? (course.step[lesson.id] ?? 0) > i : course.done.includes(`${lesson.id}/${s.id}`)}
                onSelect={() => setProgress((c) => ({ ...c, step: { ...c.step, [lesson.id]: i } }))}
              />
            ))}
            {course.base[lesson.id] && (
              <div className="text-xs text-slate-500">
                Referenzlauf dieser Lektion: {course.base[lesson.id].pMax.toFixed(1)} kW, {course.base[lesson.id].mMax.toFixed(0)} Nm.
              </div>
            )}
          </>
        )}
      </main>

      <aside className="min-w-0 space-y-3 lg:col-span-2 2xl:col-span-1">
        <div className="rounded border border-slate-800 bg-slate-900/50 p-2">
          <AdvisorPanel />
        </div>
        <div className="rounded border border-slate-800 bg-slate-900/50 p-2" data-testid="lexicon">
          <div className="mb-1 text-xs font-semibold text-amber-300">Wissen: Stellschrauben von A bis Z</div>
          <div className="flex flex-wrap gap-1">
            {TOPICS.map((t) => (
              <button key={t.id} className={`rounded border px-1.5 py-0.5 text-[11px] ${lexicon === t.id ? 'border-sky-400 text-sky-300' : 'border-slate-700 text-slate-300 hover:border-sky-400'}`} onClick={() => setLexicon(lexicon === t.id ? null : t.id)} title={t.short}>
                {t.title}
              </button>
            ))}
          </div>
          {lexicon && (
            <div className="mt-2">
              <TopicCard id={lexicon} onClose={() => setLexicon(null)} />
            </div>
          )}
        </div>
      </aside>
    </div>
  );
}
