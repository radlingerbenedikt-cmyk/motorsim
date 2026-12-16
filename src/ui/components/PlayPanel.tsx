import { useStore } from '../../state/store';
import { N2O_PER_PS, NO_PLAY, type PlayTrim } from '../../physics/dyno/dynoSim';
import { Tip } from './Tip';

type SliderKey = 'fuel' | 'boost' | 'spark' | 'water' | 'wmi' | 'n2o';

const SLIDERS: { key: SliderKey; label: string; min: number; max: number; step: number; unit: string; left: string; right: string }[] = [
  { key: 'fuel', label: 'Sprit', min: -30, max: 30, step: 1, unit: '%', left: 'mager', right: 'fett' },
  { key: 'boost', label: 'Dampf', min: -1, max: 1.5, step: 0.05, unit: 'bar', left: 'weniger', right: 'mehr' },
  { key: 'spark', label: 'Zündung', min: -15, max: 15, step: 0.5, unit: '°', left: 'spät', right: 'früh' },
];

const AUX_SLIDERS: typeof SLIDERS = [
  { key: 'water', label: 'Wasser', min: 0, max: 60, step: 1, unit: '% vom Sprit', left: 'aus', right: 'viel' },
  { key: 'wmi', label: 'Wasser-Methanol 50/50', min: 0, max: 60, step: 1, unit: '% vom Sprit', left: 'aus', right: 'viel' },
  { key: 'n2o', label: 'Lachgas (N₂O)', min: 0, max: 300, step: 25, unit: 'PS-Düse', left: 'aus', right: 'Rakete' },
];

/**
 * "Spielwiese": three simple knobs on top of the calibration – fuel, boost ("Dampf"),
 * spark – switched on on demand, live while the test runs.
 */
export interface PlayLive {
  bottle: number;
  pressure: number;
  bottleT: number;
  flow: number;
}

export function PlayPanel({ live }: { live?: PlayLive }) {
  const { dyno, set, cfg } = useStore();
  const benchKnock = !dyno.ecu.enabled && !!dyno.benchKnock?.enabled;
  const P: PlayTrim = dyno.play ?? NO_PLAY;
  const boosted = !!cfg.boost && (cfg.boost.kind === 'turbo' || cfg.boost.kind === 'compound');
  const upd = (q: Partial<PlayTrim>) => set({ dyno: { ...dyno, play: { ...P, ...q } } });
  return (
    <div className={`rounded border p-2 text-xs ${P.enabled ? 'border-fuchsia-600/70 bg-fuchsia-950/20' : 'border-slate-700'}`} data-testid="play-panel">
      <label className="flex items-center gap-2 font-semibold text-fuchsia-300">
        <input type="checkbox" checked={P.enabled} onChange={(e) => upd({ enabled: e.target.checked })} data-testid="play-enabled" />
        Spielwiese: Sprit · Dampf · Zündung · Wasser · Lachgas
        <Tip text="Einfach mal drehen: mehr/weniger Kraftstoff, Ladedruck und Zündung – sofort, auch während der Messung. Ohne ECU wirken die Regler auf λ, Zündkennlinie und den Ladedruckregler des Prüfstands, mit ECU auf ihre Ausgänge (Einspritzmenge, Zündwinkel) und ihr Ladedruck-Soll. Ohne ECU kann der Prüfstandsregler den Ladedruck nur über das hinaus anheben, was das Wastegate von selbst hält (Druckdose/Federdruck); der Sollwert läuft mit 0,15 bar/s nach. Klopfregelung, Überladedruck-Abschaltung und das Schadensmodell bleiben aktiv – zu viel Dampf mit zu früher Zündung kostet Kolben." />
        {P.enabled && (
          <button className="btn ml-auto px-2 py-0 text-[11px]" onClick={() => upd({ fuel: 0, boost: 0, spark: 0, water: 0, wmi: 0, n2o: 0 })}>
            Null
          </button>
        )}
      </label>
      {P.enabled && (
        <div className="mt-1 space-y-1">
          {SLIDERS.map((s) => {
            const off = s.key === 'boost' && !boosted;
            const val = P[s.key] ?? 0;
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
          <div className="mt-2 flex items-center gap-1 border-t border-slate-700 pt-1 font-semibold text-sky-300">
            Wasser · Methanol · Lachgas
            <Tip text="Wasser und Wasser-Methanol werden mit dem Kraftstoff in die Saugkanäle gesprüht (Menge in % der Kraftstoffmasse). Das Verdampfen kühlt die Ladung – etwa 40 % davon noch im Kanal (mehr Luft im Zylinder), der Rest in der Verdichtung: niedrigere Endgastemperatur, weniger Klopfen, kühleres Abgas. Mehr Leistung bringt Wasser vor allem, wenn man den Klopfabstand mit früherer Zündung oder mehr Dampf nutzt. Methanol verbrennt mit (19,9 MJ/kg, macht das Gemisch fetter) und hebt die Oktanzahl (Mischwert ROZ ≈ 129). Lachgas (N₂O) kommt flüssig aus der Flasche, verdampft (kühlt) und bringt Sauerstoff: 36 % seiner Masse sind O₂, beim Zerfall in der Flamme werden zusätzlich 1,86 MJ/kg frei. Es wird erst scharf bei ≥ 90 % Gas und ab der eingestellten Drehzahl. ‚Nass‘ spritzt passend Kraftstoff dazu (λ bleibt), ‚trocken‘ nicht – dann magert der Motor ab und wird heiß. Klopfen, Zylinderdruck und Kolben bleiben im Schadensmodell: zu viel Lachgas mit zu früher Zündung kostet Kolben." />
          </div>
          {AUX_SLIDERS.map((s) => {
            const val = P[s.key] ?? 0;
            return (
              <div key={s.key}>
                <div className="flex justify-between">
                  <span className="font-semibold text-slate-200">{s.label}</span>
                  <span className="font-mono text-slate-100">
                    {val.toFixed(0)} {s.unit}
                    {s.key === 'n2o' && val > 0 ? ` · ${(val * N2O_PER_PS * 60).toFixed(2)} kg/min` : ''}
                  </span>
                </div>
                <div className="flex items-center gap-1">
                  <span className="w-12 text-[10px] text-slate-400">{s.left}</span>
                  <input
                    type="range"
                    className="flex-1 accent-sky-500"
                    min={s.min}
                    max={s.max}
                    step={s.step}
                    value={val}
                    onChange={(e) => upd({ [s.key]: Number(e.target.value) })}
                    data-testid={`play-${s.key}`}
                  />
                  <span className="w-12 text-right text-[10px] text-slate-400">{s.right}</span>
                </div>
              </div>
            );
          })}
          <label className={`flex items-center gap-1 text-[11px] ${benchKnock ? '' : 'opacity-50'}`}>
            <input
              type="checkbox"
              checked={(P.knockAdv ?? 0) > 0}
              disabled={!benchKnock}
              onChange={(e) => upd({ knockAdv: e.target.checked ? 10 : 0 })}
              data-testid="play-knock-adv"
            />
            Klopfabstand nutzen: Zündung bis an die Klopfgrenze (max. +10°)
            <Tip text="Die Klopfregelung des Prüfstands stellt die Zündung ohne Klopfen über die Kennlinie hinaus vor – bis es klopft oder bis zum besten Drehmoment (MBT, CA50 ≈ 8° n.OT). Erst damit wird aus Wasser oder Methanol Leistung: die Ladung ist kühler, die Klopfgrenze liegt früher. Grüne Balken in der Klopfanzeige = Frühverstellung. Nur ohne ECU und mit eingeschalteter Prüfstands-Klopfregelung." />
          </label>
          {(P.n2o ?? 0) > 0 && (
            <div className="flex flex-wrap items-center gap-2 text-[11px]">
              <label className="flex items-center gap-1">
                scharf ab
                <input
                  type="number"
                  className="w-16 rounded border border-slate-600 bg-slate-800 px-1 py-0 text-right font-mono"
                  min={1000}
                  max={15000}
                  step={250}
                  value={P.n2oRpm ?? 3000}
                  onChange={(e) => upd({ n2oRpm: Number(e.target.value) || 3000 })}
                  data-testid="play-n2o-rpm"
                />
                1/min, Gas ≥ 90 %
              </label>
              <label className="flex items-center gap-1">
                <input type="checkbox" checked={!!P.n2oDry} onChange={(e) => upd({ n2oDry: e.target.checked })} data-testid="play-n2o-dry" />
                trocken (ohne Zusatzsprit)
              </label>
              <label className="flex items-center gap-1">
                Flasche
                <select
                  className="rounded border border-slate-600 bg-slate-800 px-1 py-0"
                  value={P.n2oBottle ?? 4.5}
                  onChange={(e) => upd({ n2oBottle: Number(e.target.value) })}
                  data-testid="play-n2o-bottle"
                >
                  {[
                    [1.1, '1,1 kg (2,5 lb)'],
                    [2.3, '2,3 kg (5 lb)'],
                    [4.5, '4,5 kg (10 lb)'],
                    [6.8, '6,8 kg (15 lb)'],
                  ].map(([v, l]) => (
                    <option key={v} value={v}>
                      {l}
                    </option>
                  ))}
                </select>
              </label>
              <label className="flex items-center gap-1">
                <input type="checkbox" checked={P.n2oHeater ?? true} onChange={(e) => upd({ n2oHeater: e.target.checked })} data-testid="play-n2o-heater" />
                Flaschenheizung (29 °C)
                <Tip text="Flüssiges Lachgas steht unter seinem eigenen Dampfdruck: 50 bar bei 20 °C, 63 bar bei 29 °C. Die Düsen sind für 62 bar (900 psi) bemessen; der Durchfluss geht mit der Wurzel des Druckgefälles. Beim Schuss verdampft in der Flasche Lachgas nach – die Flasche kühlt ab, der Druck und damit der Schub fallen. Die Heizung (400 W, Thermostat) holt das zwischen den Läufen wieder auf. Ist die Flüssigkeit verbraucht (≈ 4 % Rest), ist die Flasche leer." />
              </label>
              <button className="btn px-2 py-0 text-[11px]" onClick={() => upd({ n2oFill: (P.n2oFill ?? 0) + 1 })} data-testid="play-n2o-fill">
                Flasche füllen
              </button>
              <span className="text-[10px] text-slate-400">
                ≈ {((P.n2oBottle ?? 4.5) * 0.96 / ((P.n2o ?? 0) * N2O_PER_PS)).toFixed(0)} s Vollgas je Füllung
              </span>
            </div>
          )}
          {(P.n2o ?? 0) > 0 && live && Number.isFinite(live.bottle) && (
            <div className={`rounded px-1 font-mono text-[11px] ${live.bottle <= 0.04 * (P.n2oBottle ?? 4.5) + 1e-6 ? 'bg-rose-900/50 text-rose-200' : 'bg-slate-800 text-slate-200'}`} data-testid="play-n2o-live">
              {live.bottle <= 0.04 * (P.n2oBottle ?? 4.5) + 1e-6 ? 'Flasche leer · ' : live.flow > 0 ? 'Lachgas AN · ' : 'bereit · '}
              {live.bottle.toFixed(2)} kg · {live.pressure.toFixed(1)} bar · {live.bottleT.toFixed(1)} °C{live.flow > 0 ? ` · ${live.flow.toFixed(2)} kg/min` : ''}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
