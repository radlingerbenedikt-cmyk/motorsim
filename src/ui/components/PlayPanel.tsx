import { useStore } from '../../state/store';
import { NO_PLAY, type PlayTrim } from '../../physics/dyno/dynoSim';
import { Tip } from './Tip';

const SLIDERS: { key: 'fuel' | 'boost' | 'spark'; label: string; min: number; max: number; step: number; unit: string; left: string; right: string }[] = [
  { key: 'fuel', label: 'Sprit', min: -30, max: 30, step: 1, unit: '%', left: 'mager', right: 'fett' },
  { key: 'boost', label: 'Dampf', min: -1, max: 1.5, step: 0.05, unit: 'bar', left: 'weniger', right: 'mehr' },
  { key: 'spark', label: 'Zündung', min: -15, max: 15, step: 0.5, unit: '°', left: 'spät', right: 'früh' },
];

/**
 * "Spielwiese": three simple knobs on top of the calibration – fuel, boost ("Dampf"),
 * spark – switched on on demand, live while the test runs.
 */
export function PlayPanel() {
  const { dyno, set, cfg } = useStore();
  const P: PlayTrim = dyno.play ?? NO_PLAY;
  const boosted = !!cfg.boost && (cfg.boost.kind === 'turbo' || cfg.boost.kind === 'compound');
  const upd = (q: Partial<PlayTrim>) => set({ dyno: { ...dyno, play: { ...P, ...q } } });
  return (
    <div className={`rounded border p-2 text-xs ${P.enabled ? 'border-fuchsia-600/70 bg-fuchsia-950/20' : 'border-slate-700'}`} data-testid="play-panel">
      <label className="flex items-center gap-2 font-semibold text-fuchsia-300">
        <input type="checkbox" checked={P.enabled} onChange={(e) => upd({ enabled: e.target.checked })} data-testid="play-enabled" />
        Spielwiese: Sprit · Dampf · Zündung
        <Tip text="Einfach mal drehen: mehr/weniger Kraftstoff, Ladedruck und Zündung – sofort, auch während der Messung. Ohne ECU wirken die Regler auf λ, Zündkennlinie und den Ladedruckregler des Prüfstands, mit ECU auf ihre Ausgänge (Einspritzmenge, Zündwinkel) und ihr Ladedruck-Soll. Ohne ECU kann der Prüfstandsregler den Ladedruck nur über das hinaus anheben, was das Wastegate von selbst hält (Druckdose/Federdruck); der Sollwert läuft mit 0,15 bar/s nach. Klopfregelung, Überladedruck-Abschaltung und das Schadensmodell bleiben aktiv – zu viel Dampf mit zu früher Zündung kostet Kolben." />
        {P.enabled && (
          <button className="btn ml-auto px-2 py-0 text-[11px]" onClick={() => upd({ fuel: 0, boost: 0, spark: 0 })}>
            Null
          </button>
        )}
      </label>
      {P.enabled && (
        <div className="mt-1 space-y-1">
          {SLIDERS.map((s) => {
            const off = s.key === 'boost' && !boosted;
            const val = P[s.key];
            return (
              <div key={s.key} className={off ? 'opacity-40' : ''}>
                <div className="flex justify-between">
                  <span className="font-semibold text-slate-200">{s.label}</span>
                  <span className="font-mono text-slate-100">
                    {val > 0 ? '+' : ''}
                    {s.key === 'boost' ? val.toFixed(2) : val.toFixed(s.step < 1 ? 1 : 0)} {s.unit}
                  </span>
                </div>
                <div className="flex items-center gap-1">
                  <span className="w-12 text-[10px] text-slate-400">{s.left}</span>
                  <input
                    type="range"
                    className="flex-1 accent-fuchsia-500"
                    min={s.min}
                    max={s.max}
                    step={s.step}
                    value={val}
                    disabled={off}
                    onChange={(e) => upd({ [s.key]: Number(e.target.value) })}
                    data-testid={`play-${s.key}`}
                  />
                  <span className="w-12 text-right text-[10px] text-slate-400">{s.right}</span>
                </div>
              </div>
            );
          })}
          {!boosted && <div className="text-[10px] text-slate-400">Dampf wirkt nur bei Motoren mit Turbolader.</div>}
        </div>
      )}
    </div>
  );
}
