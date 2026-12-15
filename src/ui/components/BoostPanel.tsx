import { useMemo, useState } from 'react';
import { useStore } from '../../state/store';
import { BOOST_PRESETS, type BoostInput } from '../../physics/boost/config';
import { COMPRESSOR_PRESETS, generateCompressorMap, type CompressorMap } from '../../physics/boost/compressor';
import type { EngineConfig } from '../../physics/engine/config';
import { ParamField } from './ParamField';
import { Tip } from './Tip';
import { setPath, U, type ParamDef, type Unit } from '../params';

const lin = (label: string, f: number): Unit => ({ label, to: (v) => v * f, from: (v) => v / f });
const KU = {
  kgs: lin('kg/s', 1),
  l: lin('l', 1000),
  kg: lin('kg', 1),
  ms: lin('m/s', 1),
  w: lin('W', 1),
  gcm2: lin('kg·cm²', 1e4),
  krpm: lin('1/min', 1),
};
const d = (path: string, label: string, unit: Unit, min: number, max: number, step: number, tip: string): ParamDef => ({ target: 'cfg', path, label, unit, min, max, step, tip });

const TURBO_PARAMS: ParamDef[] = [
  d('boost.turbo.compressor.exducer', 'Verdichterrad Ø (Exducer)', U.mm, 30, 100, 0.5, 'Bestimmt mit der Umfangsgeschwindigkeit das Druckverhältnis (Euler: Δh = ψ·U²) und mit dem Trim den Durchsatz.'),
  d('boost.turbo.compressor.trim', 'Trim', U.none, 30, 70, 1, 'Trim = 100·(D_Inducer/D_Exducer)². Größer = mehr Durchsatz, Pumpgrenze nach rechts.'),
  d('boost.turbo.compressor.etaMax', 'Verdichter η max.', U.pct, 50, 85, 0.5, 'Höchster isentroper Wirkungsgrad im Kennfeld (Wirkungsgradinsel).'),
  d('boost.turbo.compressor.maxTipSpeed', 'Umfangsgeschw. oberste Linie', KU.ms, 350, 600, 5, 'Höchste Drehzahllinie des Kennfelds (Alu-Rad: ≈ 500–550 m/s).'),
  d('boost.turbo.turbine.tipDiameter', 'Turbinenrad Ø', U.mm, 25, 90, 0.5, 'Umfangsgeschwindigkeit der Turbine → Schaufelgeschwindigkeitsverhältnis U/c₀ → Wirkungsgrad.'),
  d('boost.turbo.turbine.area', 'Turbine wirksamer Querschnitt', U.mm2, 100, 2000, 5, 'Bestimmt den Abgasgegendruck (Schluckkennlinie, Durchflussgleichung). Klein = früher Ladedruck, hoher Gegendruck oben (A/R klein).'),
  d('boost.turbo.turbine.etaMax', 'Turbine η max.', U.pct, 40, 85, 0.5, 'Total-statischer Wirkungsgrad im Optimum U/c₀.'),
  d('boost.turbo.inertia', 'Läufer-Trägheitsmoment', KU.gcm2, 0.05, 2, 0.01, 'Beide Räder + Welle. Bestimmt das Turboloch: J·ω·dω/dt = P_Turbine − P_Verdichter − P_Lager.'),
  d('boost.turbo.maxSpeed', 'zulässige Läuferdrehzahl', KU.krpm, 80000, 350000, 1000, 'Darüber Ermüdung, über 110 % Berstgefahr des Verdichterrads (Schadensmodell).'),
  d('boost.turbo.bearingLoss', 'Lagerreibung bei n max.', KU.w, 0, 5000, 50, 'Gleitlager-Reibleistung ∝ ω².'),
  d('boost.turbo.wastegate.diameter', 'Wastegate Ø (0 = ohne)', U.mm, 0, 50, 0.5, 'Bypass um die Turbine.'),
  d('boost.turbo.wastegate.springPressure', 'Wastegate Federvorspannung', U.bar, 0.1, 2.5, 0.05, 'Steuerdruck auf der Dose, ab dem die Klappe öffnet (Grundladedruck ohne Taktventil).'),
  d('boost.turbo.wastegate.fullOpenDelta', 'WG Druck für vollen Hub', U.bar, 0.05, 1.5, 0.05, 'Zusätzlicher Dosendruck bis zur vollen Öffnung (Federsteifigkeit).'),
  d('boost.turbo.sequentialRpm', 'Register: Zuschaltdrehzahl', U.rpm, 1500, 6000, 50, 'Sequenziell: ab dieser Drehzahl öffnen Turbinen- und Verdichterschaltventil des zweiten Laders (Prüfstand ohne ECU; mit ECU: Parameter der ECU).'),
  d('boost.turbo.turbine.vtgMinArea', 'VTG kleinster Querschnitt', U.pct, 10, 90, 1, 'Leitschaufeln ganz zu, relativ zum offenen Querschnitt.'),
];
const SC_PARAMS: ParamDef[] = [
  d('boost.supercharger.displacement', 'Fördervolumen je Umdrehung', U.l, 0.1, 3, 0.01, 'Roots/Schraube: geometrisches Fördervolumen pro Rotorumdrehung.'),
  d('boost.supercharger.driveRatio', 'Übersetzung Rotor/Kurbelwelle', U.none, 0.5, 30, 0.05, 'Riemen- und Stufengetriebe. Radialkompressor: 10–20.'),
  d('boost.supercharger.leakArea', 'Spaltfläche (Leckage)', U.mm2, 0, 500, 1, 'Rückströmung durch die Spalte ∝ √Δp – verringert den Liefergrad bei kleiner Drehzahl.'),
  d('boost.supercharger.volumeRatio', 'inneres Volumenverhältnis', U.none, 1, 3, 0.05, 'Schraube: innere Verdichtung. Roots: 1 (isochore Rückströmung beim Öffnen).'),
  d('boost.supercharger.mechEff', 'mech. Wirkungsgrad Antrieb', U.pct, 70, 100, 0.5, 'Riemen, Zahnräder, Lager.'),
  d('boost.supercharger.bypassDiameter', 'Bypassklappe Ø', U.mm, 0, 80, 0.5, 'Umluft in Teillast: entlastet den Kompressor.'),
  d('boost.supercharger.clutchOffRpm', 'Compound: Kupplung öffnet ab', U.rpm, 1500, 7000, 50, 'Über dieser Drehzahl liefert der Turbo allein den Ladedruck.'),
];
const IC_PARAMS: ParamDef[] = [
  d('boost.intercooler.effectiveness', 'LLK Wirkungsgrad', U.pct, 0, 98, 0.5, 'ε = (T₂ − T_nach)/(T₂ − T_Umg) beim Nenndurchsatz; bei größerem Durchsatz kleiner (NTU-Methode, hA ∝ ṁ^0,8).'),
  d('boost.intercooler.nominalFlow', 'LLK Nenndurchsatz', KU.kgs, 0.02, 1, 0.01, 'Durchsatz, für den Wirkungsgrad und Druckverlust gelten.'),
  d('boost.intercooler.pressureDrop', 'LLK Druckverlust (Nenn)', U.bar, 0, 0.5, 0.005, 'Δp ∝ ṁ²/ρ.'),
  d('boost.intercooler.coreMass', 'LLK Netzmasse', KU.kg, 0.5, 20, 0.1, 'Wärmekapazität des Netzes: Heat Soak – nach Volllast heizt das warme Netz die Ladeluft nach.'),
  d('boost.intercooler.volume', 'LLK Volumen', KU.l, 0.5, 20, 0.1, 'Luftvolumen des Netzes inkl. Kästen (Füllzeit, Turboloch).'),
  d('boost.bov.diameter', 'Schubumluftventil Ø (0 = ohne)', U.mm, 0, 50, 0.5, 'Öffnet bei geschlossener Drosselklappe (Druck vor DK − Saugrohr): verhindert Pumpen beim Gaswegnehmen.'),
  d('boost.bov.openDelta', 'Schubumluftventil Öffnungsdruck', U.bar, 0.05, 1, 0.01, 'Druckdifferenz Ladeluftstrecke − Saugrohr, ab der das Ventil öffnet.'),
];
const LIMIT_PARAMS: ParamDef[] = [
  d('limits.pistonMeltTemp', 'Kolben: Schmelzgrenze (lokal)', U.degC, 400, 700, 5, 'Al-Si-Legierung ≈ 500–530 °C lokal am Kolbenboden (Muldenrand).'),
  d('limits.exhaustValveMaxTemp', 'Auslassventil: Grenztemperatur', U.degC, 700, 1100, 5, 'Ventilteller 21-4N/Nimonic ≈ 850–900 °C.'),
  d('limits.rodTensileLimit', 'Pleuel: zulässige Zugkraft', U.newton, 5000, 80000, 500, 'Aus Querschnitt und Werkstoff (Schmiedestahl ≈ 20–35 kN bei Pkw).'),
  d('limits.headGasketPressure', 'Kopfdichtung: max. Spitzendruck', U.bar, 60, 250, 1, 'Grenze aus Schraubenvorspannung und Dichtungsbauart (MLS).'),
  d('limits.pistonCapacity', 'Kolbenboden Wärmekapazität', lin('J/K', 1), 30, 1000, 5, 'Thermische Trägheit des Kolbenbodens.'),
  d('limits.oil.pumpDisplacement', 'Ölpumpe Fördervolumen/U', lin('cm³', 1e6), 2, 40, 0.5, 'Förderstrom ∝ Drehzahl, begrenzt durch das Überdruckventil.'),
  d('limits.oil.reliefPressure', 'Überdruckventil Öl', U.bar, 2, 8, 0.1, 'Maximaler Öldruck.'),
  d('limits.oil.nu100', 'Ölviskosität bei 100 °C', lin('mm²/s', 1), 4, 25, 0.1, '0W-20: 8,5 · 5W-30: 10,5 · 10W-60: 24. Dünnes Öl → niedriger Heißöldruck.'),
  d('limits.oil.bearingWear', 'Lagerspiel (1 = neu)', U.none, 1, 4, 0.05, 'Verschleiß vergrößert die Leckage der Lager → weniger Öldruck.'),
  d('limits.oil.pumpCondition', 'Ölpumpe Zustand (1 = neu)', U.none, 0.2, 1, 0.01, 'Verschlissene Pumpe fördert weniger.'),
];

const KIND_NAMES: Record<BoostInput['kind'], string> = { none: 'Saugmotor', turbo: 'Abgasturbolader', supercharger: 'mechanischer Lader', compound: 'Compound (Kompressor + Turbo)' };

/** SVG compressor map: speed lines coloured by efficiency, surge line, operating points */
export function CompressorMapPlot({ map, points = [], etaMax }: { map: CompressorMap; points?: { flow: number; pr: number; label: string }[]; etaMax: number }) {
  const W = 420;
  const H = 260;
  const m = { l: 40, r: 10, t: 10, b: 30 };
  let fMax = 0;
  let pMax = 1;
  for (const l of map.lines) for (let k = 0; k < l.flow.length; k++) {
    fMax = Math.max(fMax, l.flow[k]);
    pMax = Math.max(pMax, l.pr[k]);
  }
  for (const p of points) {
    fMax = Math.max(fMax, p.flow);
    pMax = Math.max(pMax, p.pr);
  }
  fMax *= 1.05;
  pMax = Math.ceil(pMax * 2) / 2;
  const x = (f: number) => m.l + (f / fMax) * (W - m.l - m.r);
  const y = (p: number) => H - m.b - ((p - 1) / (pMax - 1)) * (H - m.t - m.b);
  const col = (eta: number) => {
    const r = Math.min(Math.max((eta - (etaMax - 0.2)) / 0.2, 0), 1);
    return `hsl(${(1 - r) * 220 + r * 30}, 85%, ${45 + r * 15}%)`;
  };
  const ticksP: number[] = [];
  for (let p = 1; p <= pMax + 1e-9; p += 0.5) ticksP.push(p);
  const fStep = fMax > 0.4 ? 0.1 : 0.05;
  const ticksF: number[] = [];
  for (let f = 0; f <= fMax; f += fStep) ticksF.push(f);
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="w-full max-w-2xl rounded bg-slate-950">
      {ticksP.map((p) => (
        <g key={p}>
          <line x1={m.l} x2={W - m.r} y1={y(p)} y2={y(p)} stroke="var(--color-slate-800)" />
          <text x={m.l - 4} y={y(p) + 3} fontSize={9} fill="var(--color-slate-400)" textAnchor="end">
            {p.toFixed(1)}
          </text>
        </g>
      ))}
      {ticksF.map((f) => (
        <g key={f}>
          <line x1={x(f)} x2={x(f)} y1={m.t} y2={H - m.b} stroke="var(--color-slate-800)" />
          <text x={x(f)} y={H - m.b + 12} fontSize={9} fill="var(--color-slate-400)" textAnchor="middle">
            {f.toFixed(2)}
          </text>
        </g>
      ))}
      <text x={W / 2} y={H - 4} fontSize={10} fill="var(--color-slate-400)" textAnchor="middle">
        korrigierter Massenstrom [kg/s]
      </text>
      <text x={10} y={H / 2} fontSize={10} fill="var(--color-slate-400)" textAnchor="middle" transform={`rotate(-90 10 ${H / 2})`}>
        Druckverhältnis Π
      </text>
      {map.lines.map((l, i) =>
        l.flow.slice(1).map((f, k) => <line key={`${i}-${k}`} x1={x(l.flow[k])} y1={y(l.pr[k])} x2={x(f)} y2={y(l.pr[k + 1])} stroke={col((l.eta[k] + l.eta[k + 1]) / 2)} strokeWidth={2} />),
      )}
      {map.lines.map((l, i) => (
        <text key={i} x={x(l.flow[l.flow.length - 1]) + 2} y={y(l.pr[l.pr.length - 1]) + 3} fontSize={8} fill="var(--color-slate-500)">
          {(l.speed / 1000).toFixed(0)}k
        </text>
      ))}
      <polyline points={map.lines.map((l) => `${x(l.flow[0])},${y(l.pr[0])}`).join(' ')} fill="none" stroke="#ef4444" strokeWidth={1.5} strokeDasharray="5 3" />
      {points.map((p, k) => (
        <g key={k}>
          <circle cx={x(p.flow)} cy={y(p.pr)} r={4} fill="var(--color-amber-400)" stroke="#000" />
          <text x={x(p.flow) + 6} y={y(p.pr) - 4} fontSize={9} fill="var(--color-amber-400)">
            {p.label}
          </text>
        </g>
      ))}
      <text x={W - m.r - 4} y={m.t + 10} fontSize={9} fill="#ef4444" textAnchor="end">
        – – Pumpgrenze
      </text>
    </svg>
  );
}

/** table editor of one speed line of the map */
function MapLineEditor({ map, onChange }: { map: CompressorMap; onChange: (m: CompressorMap) => void }) {
  const [li, setLi] = useState(Math.floor(map.lines.length / 2));
  const l = map.lines[Math.min(li, map.lines.length - 1)];
  if (!l) return null;
  const setVal = (key: 'flow' | 'pr' | 'eta', k: number, v: number) => {
    if (!Number.isFinite(v)) return;
    const lines = map.lines.map((x, i) => (i === li ? { ...x, [key]: x[key].map((y, j) => (j === k ? v : y)) } : x));
    onChange({ lines });
  };
  return (
    <div className="space-y-1 text-[11px]">
      <label className="flex items-center gap-2 text-slate-300">
        Drehzahllinie
        <select className="rounded border border-slate-600 bg-slate-800 px-1" value={li} onChange={(e) => setLi(Number(e.target.value))}>
          {map.lines.map((x, i) => (
            <option key={i} value={i}>
              {Math.round(x.speed)} 1/min (korr.)
            </option>
          ))}
        </select>
        <Tip text="Messpunkte der Drehzahllinie von der Pumpgrenze (erster Punkt) bis zur Stopfgrenze. Werte wie aus dem Herstellerkennfeld eintragen; zwischen den Linien wird linear interpoliert." />
      </label>
      <div className="overflow-x-auto">
        <table className="font-mono">
          <tbody>
            {(
              [
                ['ṁ korr [kg/s]', 'flow', 4],
                ['Π [-]', 'pr', 3],
                ['η [-]', 'eta', 3],
              ] as const
            ).map(([lab, key, dec]) => (
              <tr key={key}>
                <td className="pr-1 text-slate-400">{lab}</td>
                {l[key].map((v, k) => (
                  <td key={k}>
                    <input
                      className="w-14 rounded border border-slate-700 bg-slate-800 px-0.5 text-right"
                      defaultValue={v.toFixed(dec)}
                      key={`${li}-${key}-${k}-${v}`}
                      onBlur={(e) => setVal(key, k, Number(e.target.value.replace(',', '.')))}
                    />
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export function BoostPanel() {
  const { cfg, set, result } = useStore();
  const b = cfg.boost;
  const setCfg = (c: EngineConfig) => set({ cfg: c });
  const upd = (path: string, v: unknown) => setCfg(setPath(cfg, path, v as number));
  const field = (p: ParamDef) => <ParamField key={p.path} def={p} source={cfg} onChange={(v) => upd(p.path, v)} />;
  const applyPreset = (key: string) => {
    const nb = structuredClone(b);
    BOOST_PRESETS[key].apply(nb);
    setCfg({ ...cfg, boost: nb });
  };
  const hasTurbo = b.kind === 'turbo' || b.kind === 'compound';
  const hasSc = b.kind === 'supercharger' || b.kind === 'compound';
  const radial = hasSc && b.supercharger.kind === 'radial';
  const regen = () => setCfg(setPath(cfg, 'boost.turbo.map', generateCompressorMap(b.turbo.compressor)));
  const pts = useMemo(() => {
    const r = result?.boost;
    if (!r) return [];
    return r.turbos.map((t, k) => ({ flow: t.flowCorr, pr: t.pr, label: `${r.turbos.length > 1 ? `L${k + 1} ` : ''}${Math.round(t.rpm / 1000)}k 1/min` }));
  }, [result]);
  return (
    <div className="panel space-y-2 xl:col-span-2">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-sm font-semibold text-amber-300">Aufladung</span>
        <span className="text-xs text-slate-400">{KIND_NAMES[b.kind]}</span>
        <select className="ml-auto rounded border border-slate-600 bg-slate-800 px-1 py-0.5 text-xs" value="" onChange={(e) => e.target.value && applyPreset(e.target.value)} data-testid="boost-preset">
          <option value="">Preset wählen …</option>
          {Object.entries(BOOST_PRESETS).map(([k, p]) => (
            <option key={k} value={k}>
              {p.name}
            </option>
          ))}
        </select>
      </div>
      {b.kind === 'none' ? (
        <div className="text-xs text-slate-400">Saugmotor. Ein Preset wählen, um Turbolader, Kompressor oder Compound-Aufladung einzubauen; Ladeluftkühler und Schubumluftventil kommen mit.</div>
      ) : (
        <div className="grid grid-cols-1 gap-3 lg:grid-cols-3">
          {hasTurbo && (
            <div className="space-y-1">
              <div className="text-xs font-semibold text-slate-300">Turbolader</div>
              <label className="flex items-center justify-between text-xs text-slate-300">
                Anordnung
                <select className="rounded border border-slate-600 bg-slate-800 px-1 py-0.5" value={b.turbo.arrangement} onChange={(e) => upd('boost.turbo.arrangement', e.target.value)}>
                  <option value="single">ein Lader</option>
                  <option value="twin">Bi-Turbo parallel</option>
                  <option value="sequential">Registeraufladung (sequenziell)</option>
                </select>
              </label>
              <label className="flex items-center gap-2 text-xs text-slate-300">
                <input type="checkbox" checked={b.turbo.twinScroll} onChange={(e) => upd('boost.turbo.twinScroll', e.target.checked)} />
                Twin-Scroll (geteiltes Turbinengehäuse)
                <Tip text="Je eine Flut für die Zylinder mit 360° Zündabstand: die Abgasstöße stören sich nicht, Stoßaufladung bei niedriger Drehzahl." />
              </label>
              <label className="flex items-center gap-2 text-xs text-slate-300">
                <input type="checkbox" checked={b.turbo.turbine.vtg} onChange={(e) => upd('boost.turbo.turbine.vtg', e.target.checked)} />
                VTG (verstellbare Leitschaufeln)
              </label>
              {TURBO_PARAMS.filter((p) => (p.path.includes('vtgMinArea') ? b.turbo.turbine.vtg : p.path.includes('sequentialRpm') ? b.turbo.arrangement === 'sequential' : true)).map(field)}
            </div>
          )}
          {hasSc && (
            <div className="space-y-1">
              <div className="text-xs font-semibold text-slate-300">Kompressor</div>
              <label className="flex items-center justify-between text-xs text-slate-300">
                Bauart
                <select className="rounded border border-slate-600 bg-slate-800 px-1 py-0.5" value={b.supercharger.kind} onChange={(e) => upd('boost.supercharger.kind', e.target.value)}>
                  <option value="roots">Roots</option>
                  <option value="screw">Schraube (Lysholm)</option>
                  <option value="radial">Radial (riemengetrieben)</option>
                </select>
              </label>
              {SC_PARAMS.filter((p) => !(radial && (p.path.endsWith('displacement') || p.path.endsWith('leakArea') || p.path.endsWith('volumeRatio'))) && (b.kind === 'compound' || !p.path.endsWith('clutchOffRpm'))).map(field)}
            </div>
          )}
          <div className="space-y-1">
            <div className="text-xs font-semibold text-slate-300">Ladeluftkühler & Schubumluft</div>
            <label className="flex items-center gap-2 text-xs text-slate-300">
              <input type="checkbox" checked={b.intercooler.enabled} onChange={(e) => upd('boost.intercooler.enabled', e.target.checked)} />
              Ladeluftkühler eingebaut
            </label>
            {IC_PARAMS.filter((p) => b.intercooler.enabled || p.path.startsWith('boost.bov')).map(field)}
            <label className="flex items-center justify-between text-xs text-slate-300">
              Schubumluftventil
              <select className="rounded border border-slate-600 bg-slate-800 px-1 py-0.5" value={b.bov.mode} onChange={(e) => upd('boost.bov.mode', e.target.value)}>
                <option value="recirc">Umluft (zurück vor den Verdichter)</option>
                <option value="vent">Abblasen ins Freie (Blow-Off)</option>
              </select>
            </label>
          </div>
          {(hasTurbo || radial) && (
            <div className="space-y-1 lg:col-span-2">
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <span className="font-semibold text-slate-300">Verdichterkennfeld {radial && !hasTurbo ? '(Radialkompressor)' : ''}</span>
                {hasTurbo && (
                  <>
                    <select
                      className="rounded border border-slate-600 bg-slate-800 px-1 py-0.5"
                      value=""
                      onChange={(e) => {
                        const p = COMPRESSOR_PRESETS[e.target.value];
                        if (!p) return;
                        const c = setPath(setPath(cfg, 'boost.turbo.compressor', { ...p.design }), 'boost.turbo.map', generateCompressorMap(p.design));
                        setCfg(c);
                      }}
                    >
                      <option value="">Kennfeld-Preset …</option>
                      {Object.entries(COMPRESSOR_PRESETS).map(([k, p]) => (
                        <option key={k} value={k}>
                          {p.name}
                        </option>
                      ))}
                    </select>
                    <button className="btn" onClick={regen} title="Kennfeld aus Raddurchmesser, Trim, η max. und Umfangsgeschwindigkeit neu erzeugen (Euler-Gleichung, Arbeits- und Durchflusszahl)">
                      aus Radgeometrie neu erzeugen
                    </button>
                  </>
                )}
                <Tip text="Druckverhältnis über korrigiertem Massenstrom (bezogen auf 25 °C, 1 bar). Farbe = isentroper Wirkungsgrad (blau niedrig → orange hoch). Links der roten Linie pumpt der Verdichter (Strömungsabriss, Rückströmung), rechts fällt die Linie steil ab (Stopfgrenze). Gelb: Betriebspunkt der letzten Einzelpunkt-Rechnung." />
              </div>
              <CompressorMapPlot map={hasTurbo ? b.turbo.map : b.supercharger.map} points={hasTurbo ? pts : []} etaMax={hasTurbo ? b.turbo.compressor.etaMax : b.supercharger.compressor.etaMax} />
              <MapLineEditor map={hasTurbo ? b.turbo.map : b.supercharger.map} onChange={(mp) => upd(hasTurbo ? 'boost.turbo.map' : 'boost.supercharger.map', mp)} />
            </div>
          )}
        </div>
      )}
      <details className="rounded border border-slate-700">
        <summary className="cursor-pointer px-2 py-1 text-xs font-semibold text-amber-300">Bauteilgrenzen (Schadensmodell) & Ölkreislauf</summary>
        <div className="grid grid-cols-1 gap-x-4 px-2 pb-2 md:grid-cols-2">{LIMIT_PARAMS.map(field)}</div>
      </details>
    </div>
  );
}
