import { useMemo, useState } from 'react';
import { useStore } from '../../state/store';
import { LAYOUT_NAMES, firingAngles, freeMassForces, layoutPreset, type LayoutType } from '../../physics/engine/layout';
import { makeCam, valveTiming } from '../../physics/engine/cam';
import { makeGeometry } from '../../physics/engine/geometry';
import { DEFAULT_VVA_STATE, effectiveCam, valveDynamics, valvePistonClearance } from '../../physics/engine/valvetrain';
import type { EngineConfig, ManifoldType } from '../../physics/engine/config';
import { Chart } from '../components/Chart';
import { Tip } from '../components/Tip';
import { ParamField } from '../components/ParamField';
import { BoostPanel } from '../components/BoostPanel';
import { setPath, U, type ParamDef } from '../params';

const MANIFOLDS: { id: ManifoldType; label: string; tip: string }[] = [
  { id: '4-2-1', label: '4-2-1 (Tri-Y)', tip: 'Je zwei Zylinder mit 360° Zündabstand in ein Sekundärrohr, dann ins Sammelrohr: breites Drehmomentband.' },
  { id: '4-1', label: '4-1', tip: 'Alle Primärrohre einer Bank in ein Sammelrohr: Spitzenleistung bei hoher Drehzahl.' },
  { id: 'log', label: 'Log-Krümmer', tip: 'Kurze Stutzen in ein großes Sammelvolumen: kompakt, kaum Wellenabstimmung (Primärrohrlänge klein wählen).' },
];

function Check({ label, tip, value, onChange }: { label: string; tip: string; value: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className="flex items-center gap-2 py-0.5 text-xs text-slate-300">
      <input type="checkbox" checked={value} onChange={(e) => onChange(e.target.checked)} />
      {label}
      <Tip text={tip} />
    </label>
  );
}

const fmt = (v: number, d = 0) => (Number.isFinite(v) ? v.toFixed(d) : '–');

export function BuilderView() {
  const { cfg, op, set, result } = useStore();
  const [foText, setFoText] = useState<string | null>(null);
  const L = cfg.layout;
  const n = L.cylinders.length;
  const setCfg = (c: EngineConfig) => set({ cfg: c });
  const upd = (path: string, v: unknown) => setCfg(setPath(cfg, path, v as number));

  const firing = useMemo(() => firingAngles(L), [L]);
  const g = useMemo(() => makeGeometry(cfg.geometry), [cfg.geometry]);
  const balance = useMemo(() => {
    const m = cfg.masses;
    return freeMassForces(L, { r: g.stroke / 2, l: g.conRod, mOsc: m.piston + (1 - m.conRodRotFraction) * m.conRod, mRot: m.conRodRotFraction * m.conRod, rotBalance: m.rotBalance }, op.rpm);
  }, [L, g, cfg.masses, op.rpm]);

  const valves = useMemo(() => {
    try {
      const vva = cfg.valvetrain.vva;
      const st = op.vva ?? DEFAULT_VVA_STATE;
      const ci = makeCam('intake', effectiveCam('intake', cfg.intakeValve.cam, vva, st, op.rpm));
      const ce = makeCam('exhaust', effectiveCam('exhaust', cfg.exhaustValve.cam, vva, st, op.rpm));
      const di = valveDynamics(ci, cfg.valvetrain.springI, op.rpm, 0.5);
      const de = valveDynamics(ce, cfg.valvetrain.springE, op.rpm, 0.5);
      const theta = Float64Array.from(di.lift, (_v, i) => -360 + i * di.step);
      return {
        ok: true as const,
        di,
        de,
        t1: valveTiming(ci, ce, 0.001),
        clI: valvePistonClearance(g, di, cfg.valvetrain.springI),
        clE: valvePistonClearance(g, de, cfg.valvetrain.springE),
        data: [theta, Float64Array.from(di.camLift, (v) => v * 1000), Float64Array.from(di.lift, (v) => v * 1000), Float64Array.from(de.camLift, (v) => v * 1000), Float64Array.from(de.lift, (v) => v * 1000)],
      };
    } catch (e) {
      return { ok: false as const, err: (e as Error).message };
    }
  }, [cfg.intakeValve.cam, cfg.exhaustValve.cam, cfg.valvetrain, op.rpm, op.vva, g]);

  const setLayout = (t: LayoutType) => {
    const l = layoutPreset(t, L.spacing);
    setFoText(null);
    setCfg({ ...cfg, layout: l, exhaust: { ...cfg.exhaust, manifold: l.cylinders.length % 2 === 0 || cfg.exhaust.manifold !== '4-2-1' ? cfg.exhaust.manifold : '4-1' } });
  };
  const commitFo = () => {
    if (foText === null) return;
    const fo = foText.split(/[^0-9]+/).filter(Boolean).map(Number);
    setFoText(null);
    setCfg({ ...cfg, layout: { ...L, firingOrder: fo } });
  };
  const vvaDef = (path: string, label: string, tip: string, unit = U.deg, min = 100, max = 340, step = 1): ParamDef => ({ target: 'cfg', path, label, unit, min, max, step, tip });

  const polar = useMemo(() => {
    const R = 70;
    let max = 1e-9;
    for (let i = 0; i < balance.Fx.length; i++) max = Math.max(max, Math.hypot(balance.Fx[i], balance.Fy[i]));
    const pts = Array.from(balance.Fx, (fx, i) => `${80 + (fx / max) * R},${80 - (balance.Fy[i] / max) * R}`).join(' ');
    return { pts, max };
  }, [balance]);

  return (
    <div className="grid grid-cols-1 gap-3 p-3 xl:grid-cols-2">
      <div className="panel space-y-2">
        <div className="text-sm font-semibold text-amber-300">Bauform, Zündfolge, Kröpfung</div>
        <label className="flex items-center justify-between text-xs text-slate-300">
          Bauform
          <select className="rounded border border-slate-600 bg-slate-800 px-1 py-0.5" value={L.type} onChange={(e) => setLayout(e.target.value as LayoutType)}>
            {(Object.keys(LAYOUT_NAMES) as LayoutType[]).map((t) => (
              <option key={t} value={t}>
                {LAYOUT_NAMES[t]}
              </option>
            ))}
          </select>
        </label>
        <label className="flex items-center justify-between text-xs text-slate-300">
          <span className="flex items-center">
            Zündfolge
            <Tip text="Reihenfolge der Zündungen, z. B. 1-3-4-2. Muss zur Kröpfung passen: der nächste Zylinder in der Folge braucht seinen Zünd-OT im gewünschten Abstand." />
          </span>
          <input
            className="w-48 rounded border border-slate-600 bg-slate-800 px-1 py-0.5 text-right font-mono"
            value={foText ?? L.firingOrder.join('-')}
            onChange={(e) => setFoText(e.target.value)}
            onBlur={commitFo}
            onKeyDown={(e) => e.key === 'Enter' && commitFo()}
          />
        </label>
        <div className="text-xs text-slate-400">
          Bankwinkel:{' '}
          {L.bankAngles.map((b, i) => (
            <input
              key={i}
              type="number"
              className="mx-1 w-16 rounded border border-slate-600 bg-slate-800 px-1 text-right font-mono text-slate-100"
              value={b}
              onChange={(e) => setCfg({ ...cfg, layout: { ...L, bankAngles: L.bankAngles.map((x, k) => (k === i ? Number(e.target.value) : x)) } })}
            />
          ))}
          °
        </div>
        <div className="overflow-x-auto [&_td]:whitespace-nowrap [&_th]:whitespace-nowrap">
          <table className="w-full text-xs">
            <thead className="text-slate-400">
              <tr>
                <th className="text-left">Zyl.</th>
                <th>Bank</th>
                <th>
                  Kröpfung [°]
                  <Tip text="Winkel des Hubzapfens relativ zu Zylinder 1 (in Drehrichtung). Aus der Kröpfung und dem Bankwinkel folgt der Zünd-OT jedes Zylinders." />
                </th>
                <th>Zünd-OT [°KW]</th>
              </tr>
            </thead>
            <tbody>
              {L.cylinders.map((c, i) => (
                <tr key={i} className="font-mono">
                  <td>{i + 1}</td>
                  <td className="text-center">{c.bank + 1}</td>
                  <td className="text-center">
                    <input
                      type="number"
                      step={15}
                      className="w-20 rounded border border-slate-600 bg-slate-800 px-1 text-right"
                      value={c.throw}
                      onChange={(e) => setCfg({ ...cfg, layout: { ...L, cylinders: L.cylinders.map((x, k) => (k === i ? { ...x, throw: Number(e.target.value) } : x)) } })}
                    />
                  </td>
                  <td className="text-center">{fmt(firing.fireAngles[i], 1)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className={`text-xs ${firing.valid ? 'text-emerald-300' : 'text-rose-300'}`}>
          {firing.valid ? `Zündabstände: ${firing.intervals.map((x) => fmt(x, 0)).join(' · ')} °KW` : firing.message}
          {firing.valid && firing.intervals.some((x) => Math.abs(x - 720 / n) > 0.5) && ' – ungleichmäßig (Drehungleichförmigkeit, Vibrationen)'}
        </div>
      </div>

      <div className="panel space-y-2">
        <div className="text-sm font-semibold text-amber-300">
          Freie Massenwirkungen bei {op.rpm} 1/min
          <Tip text="Aus der exakten Kolbenkinematik (Kurbeltrieb) aller Zylinder, zerlegt in 1. und 2. Ordnung. Freie Kräfte/Momente erzeugen Motorvibrationen, die über die Lager in die Karosserie gehen." />
        </div>
        <div className="flex gap-4">
          <svg width={160} height={160} className="shrink-0 rounded bg-slate-950">
            <circle cx={80} cy={80} r={70} fill="none" stroke="#334155" />
            <line x1={10} y1={80} x2={150} y2={80} stroke="#1e293b" />
            <line x1={80} y1={10} x2={80} y2={150} stroke="#1e293b" />
            <polyline points={polar.pts} fill="none" stroke="#f59e0b" strokeWidth={1.5} />
            <text x={4} y={156} fontSize={9} fill="#94a3b8">
              max {fmt(polar.max)} N
            </text>
          </svg>
          <div className="overflow-x-auto [&_td]:whitespace-nowrap [&_th]:whitespace-nowrap">
            <table className="text-xs">
              <tbody className="font-mono">
                <tr><td className="pr-3 text-slate-400">Kraft 1. Ordnung</td><td>{fmt(balance.force1)} N</td></tr>
                <tr><td className="pr-3 text-slate-400">Kraft 2. Ordnung</td><td>{fmt(balance.force2)} N</td></tr>
                <tr><td className="pr-3 text-slate-400">Moment 1. Ordnung</td><td>{fmt(balance.moment1)} Nm</td></tr>
                <tr><td className="pr-3 text-slate-400">Moment 2. Ordnung</td><td>{fmt(balance.moment2)} Nm</td></tr>
                {result && result.nCyl === n && (
                  <>
                    <tr><td className="pr-3 text-slate-400">Ungleichförmigkeit δ</td><td>{fmt(result.irregularity, 4)}</td></tr>
                    <tr><td className="pr-3 text-slate-400">Momentenschwankung</td><td>{fmt(result.torquePeakToPeak)} Nm (Spitze-Spitze)</td></tr>
                  </>
                )}
              </tbody>
            </table>
          </div>
        </div>
        <div className="text-[11px] text-slate-400">Polardiagramm: resultierende freie Massenkraft über eine Umdrehung (Kraftrichtung im Motorquerschnitt).</div>
      </div>

      <div className="panel space-y-1">
        <div className="text-sm font-semibold text-amber-300">Saug- und Abgasanlage</div>
        <div className="flex flex-wrap gap-2 text-xs">
          {MANIFOLDS.map((m) => (
            <button key={m.id} title={m.tip} className={cfg.exhaust.manifold === m.id ? 'btn-primary' : 'btn'} onClick={() => upd('exhaust.manifold', m.id)}>
              {m.label}
            </button>
          ))}
          {L.bankAngles.some((b) => b !== 0) && (
            <>
              <button className={cfg.exhaust.bankJoin === 'Y' ? 'btn-primary' : 'btn'} onClick={() => upd('exhaust.bankJoin', 'Y')} title="Beide Bänke über ein Y-Rohr in eine Anlage">
                Y-Zusammenführung
              </button>
              <button className={cfg.exhaust.bankJoin === 'dual' ? 'btn-primary' : 'btn'} onClick={() => upd('exhaust.bankJoin', 'dual')} title="Zwei getrennte Anlagen">
                Doppelflutig
              </button>
            </>
          )}
        </div>
        <pre className="overflow-x-auto rounded bg-slate-950 p-2 text-[11px] leading-4 text-slate-300">
{`Umgebung ─ Schnorchel ${fmt(cfg.intake.inlet.length * 1000)} mm ─ [Filterkasten ${fmt(cfg.intake.airboxVolume * 1000, 1)} l]
  ─ Ansaugrohr ${fmt(cfg.intake.duct.length * 1000)} mm ─ DK Ø${fmt(cfg.intake.throttleDiameter * 1000)} ─ [Sammler ${fmt(cfg.intake.plenumVolume * 1000, 1)} l]
  ─ ${n}× Schwingrohr ${fmt(cfg.intake.runner.length * 1000)} × Ø${fmt(cfg.intake.runner.diameter * 1000)} mm ─ Einlassventile ─ Zylinder
Zylinder ─ ${n}× Krümmerrohr ${fmt(cfg.exhaust.primary.length * 1000)} × Ø${fmt(cfg.exhaust.primary.diameter * 1000)} mm${cfg.exhaust.manifold === '4-2-1' ? ` ─ Sekundär ${fmt(cfg.exhaust.secondary.length * 1000)} mm` : ''} ─ [Sammelrohr]
  ${cfg.exhaust.downpipe.length > 0 ? `─ Hosenrohr ${fmt(cfg.exhaust.downpipe.length * 1000)} mm ─ [Kat ζ=${cfg.exhaust.catZeta}] ─ Mittelrohr ─ [ESD ${fmt(cfg.exhaust.mufflerVolume * 1000, 1)} l] ─ Endrohr ─ Umgebung` : `─ C_D·A ${fmt(cfg.exhaust.systemCdA * 1e6)} mm² ─ Umgebung (vereinfacht)`}`}
        </pre>
        {result && <div className="text-[11px] text-slate-400">Letzte Rechnung: {result.nodes} Gasvolumina/Rohrzellen, Sim-Faktor {fmt(result.simFactor, 1)} (Rechenzeit / Echtzeit eines Arbeitsspiels).</div>}
        <div className="text-[11px] text-slate-400">Rohrlängen und -durchmesser im Seitenmenü „Ansaugsystem“ / „Abgasanlage“.</div>
      </div>

      <div className="panel space-y-1">
        <div className="text-sm font-semibold text-amber-300">Ventiltrieb & variable Steuerzeiten</div>
        <label className="flex items-center justify-between text-xs text-slate-300">
          <span className="flex items-center">
            Ventilbetätigung
            <Tip text="Tassenstößel: Stößelmasse wirkt voll am Ventil. Rollenschlepphebel: nur das reduzierte Trägheitsmoment J/i² – leichter, höhere Grenzdrehzahl." />
          </span>
          <select className="rounded border border-slate-600 bg-slate-800 px-1 py-0.5" value={cfg.valvetrain.follower} onChange={(e) => upd('valvetrain.follower', e.target.value)}>
            <option value="bucket">Tassenstößel</option>
            <option value="rocker">Rollenschlepphebel</option>
          </select>
        </label>
        <Check label="Ventiltrieb-Dynamik rechnen (Flattern, Springen)" tip="Ventil als Einmassenschwinger mit Feder: hebt bei zu hoher Drehzahl vom Nocken ab und springt beim Aufsetzen. Aus: kinematischer Hub." value={cfg.valvetrain.dynamics} onChange={(v) => upd('valvetrain.dynamics', v)} />
        <Check label="Einlass-Nockenversteller (VANOS/VVT)" tip="Verschiebt die Einlass-Mittellinie (Betriebspunkt: „Einlassnocken früh“)." value={cfg.valvetrain.vva.intakePhaser} onChange={(v) => upd('valvetrain.vva.intakePhaser', v)} />
        <Check label="Auslass-Nockenversteller (Doppel-VANOS)" tip="Verschiebt die Auslass-Mittellinie nach spät (Betriebspunkt: „Auslassnocken spät“)." value={cfg.valvetrain.vva.exhaustPhaser} onChange={(v) => upd('valvetrain.vva.exhaustPhaser', v)} />
        <Check label="Vollvariabler Ventilhub (Valvetronic)" tip="Einlasshub und -dauer stufenlos verringert (Betriebspunkt: „Variabler Ventilhub“). Näherung: Dauer @1 mm ∝ 0,35 + 0,65·Hubanteil." value={cfg.valvetrain.vva.valvetronic} onChange={(v) => upd('valvetrain.vva.valvetronic', v)} />
        <Check label="Nockenumschaltung (VTEC)" tip="Oberhalb der Umschaltdrehzahl arbeitet ein zweites, schärferes Nockenprofil." value={cfg.valvetrain.vva.vtec} onChange={(v) => upd('valvetrain.vva.vtec', v)} />
        {cfg.valvetrain.vva.vtec && (
          <div className="rounded border border-slate-700 p-1">
            {[
              vvaDef('valvetrain.vva.intakeHigh.duration1mm', 'VTEC Einlass Dauer @1 mm', 'Öffnungsdauer des Hochleistungsnockens.'),
              vvaDef('valvetrain.vva.intakeHigh.maxLift', 'VTEC Einlass Hub', 'Hub des Hochleistungsnockens.', U.mm, 3, 16, 0.1),
              vvaDef('valvetrain.vva.exhaustHigh.duration1mm', 'VTEC Auslass Dauer @1 mm', 'Öffnungsdauer des Hochleistungsnockens.'),
              vvaDef('valvetrain.vva.exhaustHigh.maxLift', 'VTEC Auslass Hub', 'Hub des Hochleistungsnockens.', U.mm, 3, 16, 0.1),
            ].map((d) => (
              <ParamField key={d.path} def={d} source={cfg} onChange={(v) => upd(d.path, v)} />
            ))}
          </div>
        )}
        {valves.ok ? (
          <div className="overflow-x-auto [&_td]:whitespace-nowrap [&_th]:whitespace-nowrap">
            <table className="mt-1 w-full text-xs">
              <tbody className="font-mono">
                <tr><td className="text-slate-400">Steuerzeiten @1 mm (wirksam)</td><td>ES {fmt(valves.t1.ivo)}°v.OT / {fmt(valves.t1.ivc)}°n.UT · AS {fmt(valves.t1.evo)}°v.UT / {fmt(valves.t1.evc)}°n.OT · Ü {fmt(valves.t1.overlap)}°</td></tr>
                <tr><td className="text-slate-400">Grenzdrehzahl Flattern (E / A)</td><td className={valves.di.floatRpm < op.rpm || valves.de.floatRpm < op.rpm ? 'text-rose-300' : ''}>{fmt(valves.di.floatRpm)} / {fmt(valves.de.floatRpm)} 1/min</td></tr>
                <tr><td className="text-slate-400">Abheben / Springen bei {op.rpm}</td><td>{fmt(valves.di.maxSeparation * 1000, 2)} / {fmt(valves.di.maxBounce * 1000, 2)} mm (Einlass)</td></tr>
                <tr><td className="text-slate-400">Min. Freigang Ventil–Kolben</td><td className={Math.min(valves.clI.min, valves.clE.min) < 0.001 ? 'text-rose-300' : ''}>E {fmt(valves.clI.min * 1000, 2)} mm @ {fmt(valves.clI.theta)}° · A {fmt(valves.clE.min * 1000, 2)} mm @ {fmt(valves.clE.theta)}°</td></tr>
                <tr><td className="text-slate-400">Federkraft bei Maximalhub</td><td>E {fmt(valves.di.springForceMax)} N · A {fmt(valves.de.springForceMax)} N</td></tr>
              </tbody>
            </table>
          </div>
        ) : (
          <div className="text-xs text-rose-300">{valves.err}</div>
        )}
      </div>

      <BoostPanel />

      {valves.ok && (
        <div className="panel xl:col-span-2">
          <Chart
            title={`Ventilhub bei ${op.rpm} 1/min: Nocken (kinematisch) und Ventil (dynamisch)`}
            xLabel="°KW"
            xRange={[-360, 360]}
            data={valves.data}
            series={[
              { label: 'Nocken Einlass [mm]', color: '#22c55e', scale: 'l', dash: [4, 3], width: 1 },
              { label: 'Ventil Einlass [mm]', color: '#22c55e', scale: 'l' },
              { label: 'Nocken Auslass [mm]', color: '#ef4444', scale: 'l', dash: [4, 3], width: 1 },
              { label: 'Ventil Auslass [mm]', color: '#ef4444', scale: 'l' },
            ]}
            axes={[{ scale: 'l', label: 'Hub [mm]' }]}
            height={220}
          />
        </div>
      )}
    </div>
  );
}
