import { useMemo } from 'react';
import { useStore } from '../../state/store';
import { runPoint } from '../actions';
import { Chart } from '../components/Chart';
import { LoopPlot } from '../components/LoopPlot';
import { Kpi } from '../components/Kpi';
import { download, resultToJson, traceToCsv } from '../exportUtils';
import type { EngineResult } from '../../physics/engine/engineSim';

const map = (a: ArrayLike<number>, f: (v: number) => number) => Float64Array.from(a as ArrayLike<number>, f);

function Kpis({ r, reference: ref }: { r: EngineResult; reference: EngineResult | null }) {
  const k = (label: string, v: number, unit: string, rv?: number | null, tip?: string, warn?: boolean) => (
    <Kpi key={label} label={label} value={v} unit={unit} refValue={ref && rv != null ? rv : undefined} tip={tip} warn={warn} />
  );
  return (
    <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 xl:grid-cols-8">
      {k('Drehmoment', r.torque, 'Nm', ref?.torque, 'Effektives Drehmoment des gesamten Motors an der Kurbelwelle (Mittelwert über das Arbeitsspiel, nach Reibung).')}
      {k('Leistung', r.power / 1000, 'kW', ref && ref.power / 1000, `= ${(r.power / 735.5).toFixed(1)} PS`)}
      {k('p_me', r.bmep / 1e5, 'bar', ref && ref.bmep / 1e5, 'Effektiver Mitteldruck: Arbeit pro Arbeitsspiel / Hubraum.')}
      {k('p_mi (netto)', r.imepNet / 1e5, 'bar', ref && ref.imepNet / 1e5, 'Indizierter Mitteldruck über 720°KW (inkl. Ladungswechsel).')}
      {k('p_mL Ladungswechsel', r.pmep / 1e5, 'bar', ref && ref.pmep / 1e5, 'Ladungswechselverlust (positiv = Verlust). Steigt stark bei Drosselung.')}
      {k('p_mr Reibung', r.fmep / 1e5, 'bar', ref && ref.fmep / 1e5, 'Reibmitteldruck nach Chen-Flynn.')}
      {k('Liefergrad λ_L', r.volEff, '-', ref?.volEff, 'Zugeführte trockene Luftmasse / (Dichte der Umgebungsluft × Hubraum). Entsteht aus Nocken, Strömung, Drosselung, Restgas und Aufheizung.')}
      {k('Restgas', r.residual * 100, '%', ref && ref.residual * 100, 'Anteil verbrannten Gases an der eingeschlossenen Ladung bei „Einlass schließt“.')}
      {r.kinematics === 'crank2' && (
        <>
          {k('Fanggrad', r.trappingEff * 100, '%', ref?.trappingEff !== undefined ? ref.trappingEff * 100 : undefined, 'Trapping efficiency: im Zylinder verbliebene Frischladung / zugeführte Frischladung. Der Rest geht beim Spülen direkt in den Auspuff.')}
          {k('Spülgrad', r.scavengingEff * 100, '%', ref?.scavengingEff !== undefined ? ref.scavengingEff * 100 : undefined, 'Scavenging efficiency: Frischladung / gesamte eingeschlossene Ladung bei Auslass-Schließt.')}
          {k('p Kurbelkammer (Mittel)', r.pCrankcaseMean / 1e5, 'bar', ref?.pCrankcaseMean !== undefined ? ref.pCrankcaseMean / 1e5 : undefined, 'Mittlerer Druck der Kurbelkammerpumpe.')}
        </>
      )}
      {k('p_max', r.pMax / 1e5, 'bar', ref && ref.pMax / 1e5)}
      {k('Lage p_max', r.thetaPMax, '°n.OT', ref?.thetaPMax, 'Bei MBT liegt der Spitzendruck typisch 12–18° nach OT.')}
      {k('MFB50', r.burn?.ca50 ?? NaN, '°n.OT', ref?.burn?.ca50 ?? undefined, 'Verbrennungsschwerpunkt (50 % umgesetzt). Bei MBT ca. 6–10° n. OT.')}
      {k('Brennd. 10–90 %', r.burn?.rapidAngle ?? NaN, '°KW', ref?.burn?.rapidAngle ?? undefined, 'Aus dem Flammenmodell: Turbulenz (∝ Kolbengeschwindigkeit) und laminare Flammengeschwindigkeit (λ, Restgas, p, T).')}
      {k('η_e', r.etaBrake * 100, '%', ref && ref.etaBrake * 100, 'Effektiver Wirkungsgrad: Kurbelwellenarbeit / Kraftstoffenergie.')}
      {k('b_e', r.bsfc, 'g/kWh', ref?.bsfc, 'Spezifischer Kraftstoffverbrauch.')}
      {k('EGT (Messfühler)', r.TexhProbe - 273.15, '°C', ref && ref.TexhProbe - 273.15, 'Anzeige eines 3-mm-Thermoelements an der Messstelle (vor Turbine bzw. Sammelrohr): konvektiv gewichtete Gastemperatur abzüglich Strahlungsverlust an die Rohrwand – das, was ein realer Abgasfühler zeigt.', r.TexhProbe - 273.15 > 980)}
      {k('EGT Gas', r.Texh - 273.15, '°C', ref && ref.Texh - 273.15, 'Massengemittelte Gastemperatur am Krümmeraustritt (physikalischer Wert, ≈ 50–100 K über der Fühleranzeige).', r.Texh - 273.15 > 1050)}
      {k('λ eingeschl.', r.lambdaTrapped, '-', ref?.lambdaTrapped, 'Luftverhältnis der im Zylinder eingeschlossenen Ladung.')}
      {k('EGT Auslassventil', r.TexhValve - 273.15, '°C', ref && ref.TexhValve - 273.15, 'Massengemittelte Gastemperatur direkt hinter dem Auslassventil (heißer als am Krümmeraustritt).')}
      {k('p Abgas (Mittel)', r.pExhMean / 1e5, 'bar', ref && ref.pExhMean / 1e5, 'Mittlerer Abgasgegendruck im Sammelrohr (absolut).')}
      {k('Ungleichförmigkeit δ', r.irregularity, '-', ref?.irregularity, 'Drehungleichförmigkeit δ = ΔE/(J·ω²) mit Kurbelwellen- und Schwungrad-Trägheit. Wenige Zylinder → großes δ.')}
      {k('M Spitze-Spitze', r.torquePeakToPeak, 'Nm', ref?.torquePeakToPeak, 'Schwankung des momentanen Kurbelwellen-Drehmoments (Gas- und Massenkräfte) über das Arbeitsspiel.')}
      {k('Flattern Einlass ab', r.valvetrain.floatRpmI, '1/min', ref?.valvetrain.floatRpmI, 'Drehzahl, ab der das Einlassventil vom Nocken abhebt (Federkraft < Massenkraft).', r.valvetrain.maxSeparationI > 1e-4)}
      {k('Freigang Ventil–Kolben', Math.min(r.valvetrain.clearanceI.min, r.valvetrain.clearanceE.min) * 1000, 'mm', ref && Math.min(ref.valvetrain.clearanceI.min, ref.valvetrain.clearanceE.min) * 1000, 'Kleinster Abstand Ventilteller–Kolben über das Arbeitsspiel (mit Ventildynamik). < 0 → Kollision.', Math.min(r.valvetrain.clearanceI.min, r.valvetrain.clearanceE.min) < 0.001)}
      {k('Sim-Faktor', r.simFactor, '×', undefined, 'Rechenzeit eines Arbeitsspiels / reale Dauer eines Arbeitsspiels. < 1 → schneller als Echtzeit.')}
      {k('Gasknoten', r.nodes, '-', undefined, 'Anzahl der Volumina und Rohrzellen im 1D-Gasnetz.')}
    </div>
  );
}

function CylinderTable({ r }: { r: EngineResult }) {
  const f = (v: number, d: number) => (Number.isFinite(v) ? v.toFixed(d) : '–');
  return (
    <div className="panel overflow-x-auto [&_td]:whitespace-nowrap [&_td]:pr-3 [&_th]:whitespace-nowrap [&_th]:pr-3">
      <div className="mb-1 text-sm font-semibold text-amber-300">Zylinderindividuelle Werte</div>
      <div className="overflow-x-auto [&_td]:whitespace-nowrap [&_th]:whitespace-nowrap">
        <table className="w-full text-xs">
          <thead className="text-slate-400">
            <tr className="text-right">
              <th className="text-left">Zyl.</th>
              <th>Zünd-OT [°KW]</th>
              <th>p_mi netto [bar]</th>
              <th>p_max [bar]</th>
              <th>Lage p_max [°]</th>
              <th>MFB50 [°]</th>
              <th>Liefergrad [-]</th>
              <th>Restgas [%]</th>
              <th>λ [-]</th>
              <th>T Auslassventil [°C]</th>
            </tr>
          </thead>
          <tbody className="font-mono">
            {r.cylinders.map((c) => (
              <tr key={c.index} className="text-right">
                <td className="text-left">{c.index}</td>
                <td>{f(c.fireAngle, 0)}</td>
                <td>{f(c.imepNet / 1e5, 2)}</td>
                <td>{f(c.pMax / 1e5, 1)}</td>
                <td>{f(c.thetaPMax, 1)}</td>
                <td>{f(c.ca50, 1)}</td>
                <td>{f(c.volEff, 3)}</td>
                <td>{f(c.residual * 100, 1)}</td>
                <td>{f(c.lambdaTrapped, 3)}</td>
                <td>{f(c.TexhValve - 273.15, 0)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

const CYL_COLORS = ['#f59e0b', '#38bdf8', '#22c55e', '#ef4444', '#a855f7', '#f472b6', '#14b8a6', '#eab308', '#94a3b8', '#fb923c', '#84cc16', '#6366f1'];

function EnergyBar({ r }: { r: EngineResult }) {
  const parts = [
    { k: 'Kurbelwelle (effektiv)', v: r.bmep * (r.Wnet / r.imepNet), c: '#22c55e' },
    { k: 'Reibung', v: r.fmep * (r.Wnet / r.imepNet), c: '#a855f7' },
    { k: 'Ladungswechsel', v: Math.max(r.Wgross - r.Wnet, 0), c: '#eab308' },
    { k: 'Wandwärme', v: r.Qwall, c: '#f97316' },
  ];
  const used = parts.reduce((a, p) => a + p.v, 0);
  parts.push({ k: 'Abgas, unverbrannt u. a.', v: Math.max(r.Qfuel - used, 0), c: '#64748b' });
  return (
    <div>
      <div className="mb-1 text-xs text-slate-400">Energiebilanz (bezogen auf Kraftstoffenergie {r.Qfuel.toFixed(0)} J/Arbeitsspiel)</div>
      <div className="flex h-5 w-full overflow-hidden rounded">
        {parts.map((p) => (
          <div key={p.k} style={{ width: `${(p.v / r.Qfuel) * 100}%`, background: p.c }} title={`${p.k}: ${((p.v / r.Qfuel) * 100).toFixed(1)} %`} />
        ))}
      </div>
      <div className="mt-1 flex flex-wrap gap-3 text-[11px] text-slate-300">
        {parts.map((p) => (
          <span key={p.k}>
            <span className="mr-1 inline-block h-2 w-2 rounded-sm" style={{ background: p.c }} />
            {p.k} {((p.v / r.Qfuel) * 100).toFixed(1)} %
          </span>
        ))}
      </div>
    </div>
  );
}

export function PointView() {
  const { result: r, reference, busy, runInfo, mbtAdvance, op, set } = useStore();
  const charts = useMemo(() => {
    if (!r?.trace) return null;
    const t = r.trace;
    const rt = reference?.trace && reference.trace.theta.length === t.theta.length ? reference.trace : null;
    // ported engines (two-stroke, Wankel) record the effective port area C_d·A instead of a lift
    const ls = r.kinematics && r.kinematics !== 'crank4' ? 1e4 : 1000;
    return {
      ports: ls !== 1000,
      p: [t.theta, map(t.p, (v) => v / 1e5), ...(rt ? [map(rt.p, (v) => v / 1e5)] : []), map(t.liftI, (v) => v * ls), map(t.liftE, (v) => v * ls)],
      hasRef: !!rt,
      burn: [t.theta, map(t.xb, (v) => v * 100), t.hrr],
      temp: [t.theta, t.T, t.Tu, t.Tb],
      gx: [t.theta, map(t.mdotI, (v) => v * 1000), map(t.mdotE, (v) => v * 1000), map(t.pPlenum, (v) => v / 1e5), map(t.pPort, (v) => v / 1e5), map(t.pExh, (v) => v / 1e5), map(t.pCollector, (v) => v / 1e5), map(t.p, (v) => v / 1e5)],
      lift: [t.theta, map(t.camLiftI, (v) => v * 1000), map(t.liftI, (v) => v * 1000), map(t.camLiftE, (v) => v * 1000), map(t.liftE, (v) => v * 1000)],
      torque: [t.theta, t.torque],
      cylP: r.cylP ? [t.theta, ...r.cylP.map((a) => map(a, (v) => v / 1e5))] : null,
      pv: [
        { x: map(t.V, (v) => v * 1e6), y: map(t.p, (v) => v / 1e5), color: '#f59e0b', label: 'aktuell' },
        ...(rt ? [{ x: map(rt.V, (v) => v * 1e6), y: map(rt.p, (v) => v / 1e5), color: '#38bdf8', label: 'Referenz' }] : []),
      ],
    };
  }, [r, reference]);

  return (
    <div className="space-y-3 p-3">
      <div className="flex flex-wrap items-center gap-2">
        <button className="btn-primary" disabled={busy} onClick={() => runPoint(false)}>
          ▶ Betriebspunkt rechnen
        </button>
        <button className="btn" disabled={busy} onClick={() => runPoint(true)}>
          MBT-Zündwinkel suchen
        </button>
        <button className="btn" disabled={!r} onClick={() => set({ reference: r })}>
          Als Referenz (A/B) merken
        </button>
        {reference && (
          <button className="btn" onClick={() => set({ reference: null })}>
            Referenz löschen
          </button>
        )}
        {r?.trace && (
          <>
            <button className="btn" onClick={() => download('zyklus.csv', traceToCsv(r.trace!), 'text/csv')}>
              CSV (Kurbelwinkel-Daten)
            </button>
            <button className="btn" onClick={() => download('ergebnis.json', resultToJson(r), 'application/json')}>
              JSON (Kennwerte)
            </button>
          </>
        )}
        <span className="text-xs text-slate-400">
          {runInfo}
          {mbtAdvance !== null && ` · MBT = ${mbtAdvance.toFixed(1)}° v.OT (übernommen: ${op.sparkAdvance}°)`}
        </span>
      </div>

      {!r && (
        <div className="rounded border border-slate-700 bg-slate-800/50 p-6 text-sm text-slate-300">
          Parameter im Seitenmenü (am Handy: „☰ Motor“) einstellen und <b>Betriebspunkt rechnen</b> drücken. Der Motor wird kurbelwinkelaufgelöst (Schrittweite 0,5°KW) bis zum
          periodisch eingeschwungenen Zustand gerechnet: Füllung, Restgas, Brennverlauf, Wandwärme und Leistung entstehen aus der Physik.
        </div>
      )}

      {r && (
        <>
          <Kpis r={r} reference={reference} />
          <EnergyBar r={r} />
          {r.nCyl > 1 && <CylinderTable r={r} />}
        </>
      )}

      {charts && (
        <div className="grid grid-cols-1 gap-3 2xl:grid-cols-2">
          <div className="panel">
            <Chart
              title={charts.ports ? 'Zylinderdruck p(θ) und wirksame Schlitzfläche' : 'Zylinderdruck p(φ) und Ventilhub'}
              xLabel={charts.ports ? '° Arbeitsspiel' : '°KW'}
              xRange={[-360, 360]}
              data={charts.p}
              series={[
                { label: 'p [bar]', color: '#f59e0b', scale: 'p' },
                ...(charts.hasRef ? [{ label: 'p Referenz [bar]', color: '#38bdf8', scale: 'p', dash: [4, 3] }] : []),
                { label: charts.ports ? (r?.kinematics === 'crank2' ? 'C_d·A Überström [cm²]' : 'C_d·A Einlass [cm²]') : 'Hub Einlass [mm]', color: '#22c55e', scale: 'l', width: 1 },
                { label: charts.ports ? 'C_d·A Auslass [cm²]' : 'Hub Auslass [mm]', color: '#ef4444', scale: 'l', width: 1 },
              ]}
              axes={[
                { scale: 'p', label: 'p [bar]' },
                { scale: 'l', label: charts.ports ? 'C_d·A [cm²]' : 'Ventilhub [mm]' },
              ]}
            />
          </div>
          <div className="panel">
            <LoopPlot curves={charts.pv} title="p-V-Diagramm (log-log)" xLabel="V [cm³]" yLabel="p [bar]" />
          </div>
          <div className="panel">
            <Chart
              title="Brennverlauf"
              xLabel="°KW"
              xRange={[-60, 120]}
              data={charts.burn}
              series={[
                { label: 'x_b [%]', color: '#f59e0b', scale: 'xb' },
                { label: 'dQ_B/dφ [J/°KW]', color: '#ef4444', scale: 'q' },
              ]}
              axes={[
                { scale: 'xb', label: 'Umsatz [%]' },
                { scale: 'q', label: 'Heizverlauf [J/°KW]' },
              ]}
            />
          </div>
          <div className="panel">
            <Chart
              title="Gastemperaturen (Zweizonen-Modell)"
              xLabel="°KW"
              xRange={[-360, 360]}
              data={charts.temp}
              series={[
                { label: 'T Mittel [K]', color: '#e2e8f0', scale: 'T' },
                { label: 'T unverbrannt [K]', color: '#38bdf8', scale: 'T' },
                { label: 'T verbrannt [K]', color: '#ef4444', scale: 'T' },
              ]}
              axes={[{ scale: 'T', label: 'T [K]' }]}
            />
          </div>
          <div className="panel 2xl:col-span-2">
            <Chart
              title="Ladungswechsel"
              xLabel="°KW"
              xRange={[-360, 360]}
              data={charts.gx}
              series={[
                { label: 'ṁ Einlass [g/s]', color: '#22c55e', scale: 'm' },
                { label: 'ṁ Auslass [g/s]', color: '#ef4444', scale: 'm' },
                { label: 'p Sammler [bar]', color: '#38bdf8', scale: 'p', width: 1 },
                { label: 'p Einlasskanal [bar]', color: '#0ea5e9', scale: 'p' },
                { label: 'p Auslasskanal [bar]', color: '#f97316', scale: 'p' },
                { label: 'p Sammelrohr [bar]', color: '#fb7185', scale: 'p', width: 1 },
                { label: 'p Zylinder [bar]', color: '#f59e0b', scale: 'p', width: 1, dash: [2, 2] },
              ]}
              axes={[
                { scale: 'm', label: 'ṁ [g/s]' },
                { scale: 'p', label: 'p [bar]', range: [0, 3] },
              ]}
            />
          </div>
          {!charts.ports && <div className="panel">
            <Chart
              title="Ventilhub: Nocken (kinematisch) und Ventil (dynamisch), Zylinder 1"
              xLabel="°KW"
              xRange={[-360, 360]}
              data={charts.lift}
              series={[
                { label: 'Nocken Einlass [mm]', color: '#22c55e', scale: 'l', dash: [4, 3], width: 1 },
                { label: 'Ventil Einlass [mm]', color: '#22c55e', scale: 'l' },
                { label: 'Nocken Auslass [mm]', color: '#ef4444', scale: 'l', dash: [4, 3], width: 1 },
                { label: 'Ventil Auslass [mm]', color: '#ef4444', scale: 'l' },
              ]}
              axes={[{ scale: 'l', label: 'Hub [mm]' }]}
            />
          </div>}
          <div className="panel">
            <Chart
              title="Momentanes Kurbelwellen-Drehmoment (Gas- + Massenkräfte − Reibung)"
              xLabel="°KW"
              xRange={[-360, 360]}
              data={charts.torque}
              series={[{ label: 'M [Nm]', color: '#f59e0b', scale: 'M' }]}
              axes={[{ scale: 'M', label: 'M [Nm]' }]}
            />
          </div>
          {charts.cylP && charts.cylP.length > 2 && (
            <div className="panel 2xl:col-span-2">
              <Chart
                title="Zylinderdruck aller Zylinder (über Kurbelwinkel Zylinder 1)"
                xLabel="°KW"
                xRange={[-360, 360]}
                data={charts.cylP}
                series={charts.cylP.slice(1).map((_a, i) => ({ label: `Zyl. ${i + 1} [bar]`, color: CYL_COLORS[i % CYL_COLORS.length], scale: 'p', width: 1 }))}
                axes={[{ scale: 'p', label: 'p [bar]' }]}
              />
            </div>
          )}
        </div>
      )}
    </div>
  );
}
