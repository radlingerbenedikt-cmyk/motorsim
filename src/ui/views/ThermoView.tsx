import { useMemo, useState } from 'react';
import { useStore } from '../../state/store';
import { runPoint } from '../actions';
import { XYPlot, type XYCurve } from '../components/XYPlot';
import { energySplit, entropyPath, idealOtto, polytropicExponent } from '../../physics/thermo/cycleAnalysis';
import { hydroFrictionFactor, oilCircuit, oilPressureNeed, oilViscosity } from '../../physics/engine/damage';

const arr = (a: ArrayLike<number>, f: (v: number) => number) => Array.from(a, f);

function Card({ title, children, note }: { title: string; children: React.ReactNode; note?: string }) {
  return (
    <div className="panel space-y-2">
      <div className="text-sm font-semibold text-amber-300">{title}</div>
      {children}
      {note && <p className="text-xs leading-snug text-slate-400">{note}</p>}
    </div>
  );
}

function EnergyBar({ parts }: { parts: { label: string; value: number; color: string }[] }) {
  const total = parts.reduce((a, p) => a + Math.max(p.value, 0), 0);
  return (
    <div className="space-y-2" data-testid="energy-bar">
      <div className="flex h-9 overflow-hidden rounded border border-slate-700">
        {parts.map((p) =>
          p.value > 0 ? (
            <div key={p.label} className="flex items-center justify-center text-[11px] font-semibold text-slate-950" style={{ width: `${(p.value / total) * 100}%`, background: p.color }} title={`${p.label}: ${((p.value / total) * 100).toFixed(1)} %`}>
              {(p.value / total) * 100 > 7 ? `${((p.value / total) * 100).toFixed(0)} %` : ''}
            </div>
          ) : null,
        )}
      </div>
      <div className="grid grid-cols-2 gap-x-4 gap-y-0.5 text-xs sm:grid-cols-3">
        {parts.map((p) => (
          <div key={p.label} className="flex items-center gap-1.5">
            <span className="inline-block h-2.5 w-2.5 rounded-sm" style={{ background: p.color }} />
            <span className="text-slate-300">{p.label}</span>
            <span className="ml-auto font-mono text-slate-100">{((p.value / total) * 100).toFixed(1)} %</span>
          </div>
        ))}
      </div>
    </div>
  );
}

export function ThermoView() {
  const { result: r, busy, cfg, op, dynoLast } = useStore();
  const [logPV, setLogPV] = useState(false);
  const [kappa, setKappa] = useState(1.35);

  const a = useMemo(() => {
    if (!r?.trace) return null;
    const t = r.trace;
    const V = arr(t.V, (v) => v);
    const Vmax = Math.max(...V);
    const eps = cfg.geometry.compressionRatio;
    const Qcyl = r.Qfuel / r.nCyl;
    // heat that the real combustion releases (burned share), into the ideal cycle at TDC
    const otto = idealOtto(r.p_IVC, r.T_IVC, Vmax, eps, Qcyl * Math.max(...arr(t.xb, (x) => x), 0.9), r.mTrapped, kappa);
    // T-s from the start of compression (BDC, maximum volume)
    let iBdc = 0;
    for (let i = 0; i < V.length; i++) if (V[i] > V[iBdc]) iBdc = i;
    // closed part of the cycle only (both valves shut): the charge mass is constant there
    const closed = Array.from(t.liftI, (li, i) => li < 1e-5 && t.liftE[i] < 1e-5);
    let iIvc = iBdc;
    for (let k = 0; k < V.length; k++) {
      const i = (iBdc + k) % V.length;
      if (closed[i]) {
        iIvc = i;
        break;
      }
    }
    const s = entropyPath(t.p, t.T, 1150, 287, iIvc).map((v, i) => (closed[i] ? v : NaN));
    const n = polytropicExponent(t.p, t.V).map((v, i) => (closed[i] ? v : NaN));
    return { t, otto, s, n, Vmax, eps, split: energySplit(r) };
  }, [r, cfg.geometry.compressionRatio, kappa]);

  // oil properties over temperature (engine's oil grade), with the current dyno point
  const oil = useMemo(() => {
    const L = cfg.limits;
    const T = Array.from({ length: 31 }, (_, i) => -10 + i * 5);
    const rpm = dynoLast && Number.isFinite(dynoLast.rpm) ? dynoLast.rpm : 3000;
    return {
      rpm,
      T,
      mu: T.map((x) => oilViscosity(L.oil.nu40, L.oil.nu100, x + 273.15) * 1000),
      fric: T.map((x) => hydroFrictionFactor(L, x + 273.15)),
      p: T.map((x) => oilCircuit(L, rpm, x + 273.15).p / 1e5),
      need: T.map(() => oilPressureNeed(rpm) / 1e5),
      now: dynoLast && Number.isFinite(dynoLast.oil) ? dynoLast.oil : NaN,
      grade: `ν40 ${L.oil.nu40} / ν100 ${L.oil.nu100} mm²/s`,
    };
  }, [cfg.limits, dynoLast]);

  const pv: XYCurve[] = a
    ? [
        { x: arr(a.t.V, (v) => v * 1e6), y: arr(a.t.p, (v) => v / 1e5), color: '#f59e0b', label: 'Simulation (Zyl. 1)' },
        { x: a.otto.V.map((v) => v * 1e6), y: a.otto.p.map((v) => v / 1e5), color: '#38bdf8', label: `Gleichraumprozess κ = ${kappa}`, dash: [5, 4] },
      ]
    : [];
  const sp = a?.split;

  return (
    <div className="space-y-3 p-3" data-testid="thermo">
      <div className="flex flex-wrap items-center gap-2">
        <button className="btn-primary" disabled={busy} onClick={() => runPoint(false)}>
          ▶ Betriebspunkt rechnen
        </button>
        <span className="text-xs text-slate-400">
          {r ? `${op.rpm} 1/min, Drosselklappe ${(op.throttle * 100).toFixed(0)} %, Zündung ${op.sparkAdvance} °v.OT – Werte aus „Betriebspunkt & Indizierung“ (Seitenmenü).` : 'Noch kein Betriebspunkt gerechnet.'}
        </span>
        <label className="ml-auto flex items-center gap-1 text-xs text-slate-300">
          Isentropenexponent κ (Vergleichsprozess)
          <select className="rounded border border-slate-600 bg-slate-800 px-1 py-0.5" value={kappa} onChange={(e) => setKappa(Number(e.target.value))}>
            {[1.25, 1.3, 1.35, 1.4].map((k) => (
              <option key={k} value={k}>
                {k}
              </option>
            ))}
          </select>
        </label>
      </div>

      {!a && (
        <div className="rounded border border-dashed border-slate-700 p-6 text-center text-sm text-slate-400">
          Erst einen Betriebspunkt rechnen – dann erscheinen p-V- und T-s-Diagramm, Vergleichsprozess, Polytropenexponent und Energiebilanz.
        </div>
      )}

      {a && sp && (
        <div className="grid gap-3 xl:grid-cols-2">
          <Card
            title="p-V-Diagramm mit Gleichraumprozess"
            note={`Die Fläche der Schleife ist die Arbeit je Arbeitsspiel. Der Vergleichsprozess (gestrichelt, ε = ${a.eps}) verdichtet und entspannt verlustfrei und setzt die Wärme schlagartig im OT frei. Die Lücke zur Simulation: endliche Brenndauer, Wandwärme, Ladungswechsel und reale Stoffwerte.`}
          >
            <div className="flex gap-2 text-xs">
              <button className={!logPV ? 'btn-primary' : 'btn'} onClick={() => setLogPV(false)}>
                linear
              </button>
              <button className={logPV ? 'btn-primary' : 'btn'} onClick={() => setLogPV(true)}>
                log-log
              </button>
              <span className="self-center text-slate-500">log-log: Verdichtung und Expansion als Geraden mit der Steigung −n</span>
            </div>
            <XYPlot curves={pv} title="Zylinderdruck über Volumen" xLabel="V [cm³]" yLabel="p [bar]" logX={logPV} logY={logPV} />
          </Card>

          <Card title="T-s-Diagramm" note="Entropie der Zylinderladung relativ zu „Einlass schließt“, nur solange beide Ventile zu sind (ideales Gas, konstante Stoffwerte c_p = 1150 J/(kg·K)). Verdichtung fast senkrecht (fast adiabat), Verbrennung nach rechts oben (Wärmezufuhr), Expansion mit Wandwärmeverlust leicht nach links.">
            <XYPlot curves={[{ x: a.s, y: arr(a.t.T, (v) => v), color: '#f97316', label: 'Ladung Zyl. 1 (Ventile geschlossen)' }]} title="Temperatur über Entropie" xLabel="s − s(Einlass schließt) [J/(kg·K)]" yLabel="T [K]" />
          </Card>

          <Card title="Energiebilanz des Kraftstoffs" note="Woher der Wirkungsgrad kommt: Nur der Anteil „Nutzarbeit“ kommt an der Kurbelwelle an. Abgas ist alles, was den Brennraum heiß verlässt (inkl. unvollständiger Verbrennung) – davon lebt der Turbolader.">
            <EnergyBar
              parts={[
                { label: 'Nutzarbeit (effektiv)', value: sp.brake, color: '#22c55e' },
                { label: 'Reibung', value: sp.friction, color: '#eab308' },
                { label: 'Ladungswechsel', value: sp.pumping, color: '#a855f7' },
                { label: 'Wandwärme (Kühlung, Öl)', value: sp.wall, color: '#38bdf8' },
                { label: 'Abgas + Rest', value: sp.exhaust, color: '#ef4444' },
              ]}
            />
            <table className="w-full text-xs">
              <tbody className="font-mono">
                {(
                  [
                    ['Gleichraumprozess κ = 1,4 (Luft)', 1 - Math.pow(a.eps, -0.4)],
                    [`Gleichraumprozess κ = ${kappa}`, a.otto.eta],
                    ['innerer Wirkungsgrad (Hochdruck)', sp.etaIndicatedGross],
                    ['mechanischer Wirkungsgrad', sp.etaMech],
                    ['effektiver Wirkungsgrad', sp.etaBrake],
                  ] as [string, number][]
                ).map(([l, v]) => (
                  <tr key={l} className="border-t border-slate-800">
                    <td className="py-0.5 font-sans text-slate-300">{l}</td>
                    <td className="text-right text-slate-100">{Number.isFinite(v) ? `${(v * 100).toFixed(1)} %` : '–'}</td>
                  </tr>
                ))}
                <tr className="border-t border-slate-800">
                  <td className="py-0.5 font-sans text-slate-300">Spitzendruck Simulation / Vergleichsprozess</td>
                  <td className="text-right text-slate-100">
                    {(r!.pMax / 1e5).toFixed(0)} / {(a.otto.pMax / 1e5).toFixed(0)} bar
                  </td>
                </tr>
                <tr className="border-t border-slate-800">
                  <td className="py-0.5 font-sans text-slate-300">Spitzentemperatur Simulation (verbrannt) / Vergleichsprozess (ohne Dissoziation)</td>
                  <td className="text-right text-slate-100">
                    {r!.TbMax.toFixed(0)} / {a.otto.TMax.toFixed(0)} K
                  </td>
                </tr>
              </tbody>
            </table>
          </Card>

          <Card title="Polytropenexponent n über Kurbelwinkel" note="n = −d ln p / d ln V. Verdichtung: n ≈ 1,3 (kleiner als κ, weil die Ladung Wärme an die Wand abgibt – anfangs nimmt sie sogar Wärme auf). Verbrennung: n springt (Wärmezufuhr), Expansion: n ≈ 1,25–1,35.">
            <XYPlot
              curves={[{ x: arr(a.t.theta, (v) => v), y: a.n.map((v) => (Math.abs(v) < 4 ? v : NaN)), color: '#a855f7', label: 'n (Ventile geschlossen)' }]}
              title="Polytropenexponent"
              xLabel="Kurbelwinkel [°KW n. Zünd-OT]"
              yLabel="n [-]"
              yRange={[0.9, 1.8]}
            />
          </Card>
        </div>
      )}

      <div className="grid gap-3 xl:grid-cols-2">
        <Card title={`Motoröl: Viskosität über Temperatur (${oil.grade})`} note="Die Viskosität fällt mit der Temperatur steil ab (Vogel-Gleichung). Kaltes Öl: dicker Schmierfilm, aber viel Reibung und hoher Öldruck (Überdruckventil öffnet). Heißes Öl: wenig Reibung, aber dünner Film und sinkender Öldruck – unter dem Bedarf der Lager droht Mischreibung.">
          <XYPlot
            curves={[{ x: oil.T, y: oil.mu, color: '#f59e0b', label: 'dyn. Viskosität' }]}
            markers={Number.isFinite(oil.now) ? [{ x: oil.now, y: oilViscosity(cfg.limits.oil.nu40, cfg.limits.oil.nu100, oil.now + 273.15) * 1000, color: '#ef4444', label: `Prüfstand ${oil.now.toFixed(0)} °C` }] : []}
            title="Viskosität"
            xLabel="Öltemperatur [°C]"
            yLabel="η [mPa·s]"
            logY
          />
        </Card>
        <Card title={`Öldruck und Reibung über Öltemperatur (bei ${oil.rpm.toFixed(0)} 1/min)`} note="Öldruck = Fördermenge × Viskosität / Lagerspiel, begrenzt durch das Überdruckventil. Die Reibung (hydrodynamischer Anteil) wächst mit der Wurzel der Viskosität – deshalb hat ein kalter Motor weniger Leistung und wärmt sein Öl schneller auf.">
          <XYPlot
            curves={[
              { x: oil.T, y: oil.p, color: '#38bdf8', label: 'Öldruck [bar]' },
              { x: oil.T, y: oil.need, color: '#ef4444', label: 'Bedarf der Lager [bar]', dash: [5, 4] },
              { x: oil.T, y: oil.fric, color: '#22c55e', label: 'Reibungsfaktor [×]' },
            ]}
            title="Ölkreislauf"
            xLabel="Öltemperatur [°C]"
            yLabel="bar / ×"
          />
        </Card>
      </div>
    </div>
  );
}
