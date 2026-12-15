import { PROGRAM_PRESETS, type ProgramInput, type ProgramStep } from '../../physics/dyno/dynoSim';
import { Tip } from './Tip';

const clone = (p: ProgramInput): ProgramInput => JSON.parse(JSON.stringify(p)) as ProgramInput;
const fmt = (s: number) => {
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const ss = Math.round(s % 60);
  return h ? `${h} h ${m} min` : m ? `${m} min ${ss ? ss + ' s' : ''}` : `${ss} s`;
};
const programDuration = (p: ProgramInput) => p.steps.reduce((a, s) => a + s.ramp + s.hold, 0);

/** editor of the endurance test program: steps (speed, pedal, ramp, hold), repeats, time lapse */
export function ProgramEditor({ program, onChange, ecu }: { program: ProgramInput; onChange: (p: ProgramInput) => void; ecu: boolean }) {
  const P = program;
  const setStep = (i: number, k: keyof ProgramStep, v: number) => {
    const q = clone(P);
    q.steps[i][k] = v;
    onChange(q);
  };
  const dur = programDuration(P);
  const cols: [keyof ProgramStep, string, number, number, number][] = [
    ['rpm', '1/min', 600, 12000, 100],
    ['pedal', ecu ? 'Pedal %' : 'DK %', 0, 100, 1],
    ['ramp', 'Rampe s', 0, 3600, 1],
    ['hold', 'Halten s', 0, 86400, 10],
  ];
  return (
    <div className="space-y-1.5 text-xs text-slate-300" data-testid="program-editor">
      <label className="flex items-center justify-between gap-2">
        Vorlage
        <select
          className="max-w-52 rounded border border-slate-600 bg-slate-800 px-1 py-0.5"
          value=""
          onChange={(e) => {
            const pr = PROGRAM_PRESETS.find((x) => x.id === e.target.value);
            if (pr) onChange(clone(pr.program));
          }}
        >
          <option value="">– Programm laden –</option>
          {PROGRAM_PRESETS.map((x) => (
            <option key={x.id} value={x.id}>
              {x.name}
            </option>
          ))}
        </select>
      </label>
      <div className="overflow-x-auto">
        <table className="w-full text-right font-mono">
          <thead className="text-[10px] text-slate-400">
            <tr>
              <th className="text-left">#</th>
              {cols.map((c) => (
                <th key={c[0]} className="px-0.5 font-normal">
                  {c[1]}
                </th>
              ))}
              <th />
            </tr>
          </thead>
          <tbody>
            {P.steps.map((s, i) => (
              <tr key={i}>
                <td className="text-left text-slate-500">{i + 1}</td>
                {cols.map(([k, , lo, hi, st]) => (
                  <td key={k} className="px-0.5">
                    <input
                      type="number"
                      className="w-full min-w-12 rounded border border-slate-600 bg-slate-800 px-1 py-0.5 text-right"
                      value={s[k]}
                      min={lo}
                      max={hi}
                      step={st}
                      onChange={(e) => {
                        const v = Number(e.target.value);
                        if (Number.isFinite(v)) setStep(i, k, Math.min(hi, Math.max(lo, v)));
                      }}
                    />
                  </td>
                ))}
                <td>
                  <button
                    className="px-1 text-rose-400 hover:text-rose-300 disabled:opacity-30"
                    title="Schritt löschen"
                    disabled={P.steps.length <= 1}
                    onClick={() => {
                      const q = clone(P);
                      q.steps.splice(i, 1);
                      onChange(q);
                    }}
                  >
                    ✕
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <button
        className="btn w-full"
        onClick={() => {
          const q = clone(P);
          const last = q.steps[q.steps.length - 1];
          q.steps.push({ ...last, ramp: 10, hold: 300 });
          onChange(q);
        }}
      >
        + Schritt
      </button>
      <label className="flex items-center justify-between gap-2">
        <span>
          Durchläufe <Tip text="0 = Endlos-Dauerlauf, bis „Beenden“ gedrückt wird (oder ein Bauteil versagt)." />
        </span>
        <input
          type="number"
          min={0}
          max={1000}
          className="w-20 rounded border border-slate-600 bg-slate-800 px-1 py-0.5 text-right font-mono"
          value={P.repeat}
          onChange={(e) => onChange({ ...clone(P), repeat: Math.max(0, Math.round(Number(e.target.value) || 0)) })}
        />
      </label>
      <label className="flex items-center justify-between gap-2">
        <span>
          Zeitraffer{' '}
          <Tip text="Temperaturen (Kühlwasser, Öl, Kolben, Ventile, Turbine) und Bauteilbelastung altern k-mal schneller als die Motormechanik, die Programmuhr läuft k-mal schneller. Drehzahl und Füllung stellen sich in Sekunden ein, die Wärmekapazitäten brauchen Minuten – so wird das Dauerlaufverhalten in einem Bruchteil der Zeit sichtbar. 1× = Echtzeit-Prüflauf." />
        </span>
        <select
          className="rounded border border-slate-600 bg-slate-800 px-1 py-0.5"
          value={P.timeLapse}
          onChange={(e) => onChange({ ...clone(P), timeLapse: Number(e.target.value) })}
        >
          {[1, 10, 30, 60, 120, 300].map((k) => (
            <option key={k} value={k}>
              {k}×
            </option>
          ))}
        </select>
      </label>
      <div className="rounded bg-slate-800/60 px-2 py-1 text-[11px] text-slate-400">
        Programmdauer {fmt(dur)}
        {P.repeat === 0 ? ' je Durchlauf, endlos' : P.repeat > 1 ? ` × ${P.repeat} = ${fmt(dur * P.repeat)}` : ''}
        {P.timeLapse > 1 && ` · im Zeitraffer ≈ ${fmt((dur * Math.max(P.repeat, 1)) / P.timeLapse)} Simulationszeit`}
      </div>
    </div>
  );
}
