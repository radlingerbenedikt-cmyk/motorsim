import { useEffect, useMemo, useState } from 'react';
import { useStore, type PowerUnit, type TorqueUnit } from '../../state/store';
import { DEFAULT_BENCH_KNOCK, DYNO_CHANNELS, MODE_NAMES, type DynoChannel, type DynoMode, type DynoRunResult } from '../../physics/dyno/dynoSim';
import { STANDARD_NAMES, type CorrectionStandard } from '../../physics/dyno/correction';
import { totalRatio } from '../../physics/dyno/vehicle';
import { engineRedline } from '../../physics/engine/config';
import { adoptRunTuned } from '../ecuActions';
import { deleteRun, loadRuns, mbtSparkTable, resetDamage, saveRun, startDyno, stopDyno } from '../dynoActions';
import { COMPONENT_NAMES, type DamageState } from '../../physics/engine/damage';
import { loggerToCsv, maxValues, peaks, pointsToCsv, POWER_UNITS, resample, runCorrection, TORQUE_UNITS } from '../dynoUtils';
import { download } from '../exportUtils';
import { Chart } from '../components/Chart';
import { Gauge } from '../components/Gauge';
import { ParamField } from '../components/ParamField';
import { Tip } from '../components/Tip';
import { OperatorPanel } from '../components/OperatorPanel';
import { AdvisorPanel } from '../components/AdvisorPanel';
import { WarningLamps } from '../components/WarningLamps';
import { EnduranceCountdown, OilWearPanel } from '../components/EndurancePanel';
import { openSecondScreen } from '../screenSync';
import { ProgramEditor } from '../components/ProgramEditor';
import { RoadEditor, RoadLive, RoadResult } from '../components/RoadPanel';
import { PlayPanel } from '../components/PlayPanel';
import { ReportDialog } from '../components/ReportDialog';
import { PROGRAM_PRESETS, type ProgramInput } from '../../physics/dyno/dynoSim';
import { setPath, U, type ParamDef, type Unit } from '../params';

const lin = (label: string, f: number): Unit => ({ label, to: (v) => v * f, from: (v) => v / f });
const DU = {
  kW: lin('kW', 1e-3),
  Nm: lin('Nm', 1),
  s: lin('s', 1),
  rpmps: lin('1/min/s', 1),
  kmh: lin('km/h', 1),
  kg: lin('kg', 1),
  m: lin('m', 1),
  nmPerRad: lin('Nm·s', 1),
};
const p = (path: string, label: string, unit: Unit, min: number, max: number, step: number, tip: string): ParamDef => ({ target: 'cfg', path, label, unit, min, max, step, tip });

const TEST_PARAMS: ParamDef[] = [
  p('test.throttle', 'Drosselklappe', U.pct, 0, 100, 1, 'Fahrhebelstellung während der Messung. Volllastkurven: 100 %.'),
  p('test.lambda', 'Lambda', U.none, 0.6, 1.5, 0.01, 'Ziel-Luftverhältnis. Volllast: üblich 0,85–0,9 (Bauteilschutz, Leistungsoptimum).'),
  p('test.startRpm', 'Startdrehzahl', U.rpm, 800, 19000, 50, 'Drehzahl, auf die der Motor vor der Messung gebracht und stabilisiert wird.'),
  p('test.endRpm', 'Enddrehzahl', U.rpm, 1000, 20000, 50, 'Ende der Rampe / des Trägheitslaufs. Überdrehzahl-Abschaltung 800 1/min darüber.'),
  p('test.rampRate', 'Rampensteigung', DU.rpmps, 20, 3000, 10, 'Drehzahlanstieg in der Rampe. Langsam (100–300 1/min/s) → nahe an stationären Werten. Schnell → Trägheitseinfluss sichtbar.'),
  p('test.settleTime', 'Stufen: Einregelzeit', DU.s, 0.2, 20, 0.1, 'Wartezeit je Drehzahlstufe bis zur Messung (Regler, Gasdynamik, Temperaturen).'),
  p('test.measureTime', 'Stufen: Messzeit', DU.s, 0.1, 10, 0.1, 'Mittelungszeit je Stufe.'),
  p('test.stepThrottle', 'Lastsprung: Drosselklappe/Pedal danach', U.pct, 0, 100, 1, 'Stellung nach dem Sprung. Vor dem Sprung gilt die Drosselklappe/das Pedal oben.'),
  p('test.stepTime', 'Lastsprung: Zeitpunkt', DU.s, 0.1, 20, 0.1, 'Zeit nach Messbeginn, zu der gesprungen wird.'),
  p('test.stepHold', 'Lastsprung: Beobachtungszeit', DU.s, 0.2, 30, 0.1, 'Messdauer nach dem Sprung (Gemischabweichung durch Wandfilm, Regelung).'),
  p('test.idleDuration', 'Leerlauf: Dauer', DU.s, 1, 120, 1, 'Dauer des Leerlauf-/Startversuchs.'),
];
const BRAKE_PARAMS: ParamDef[] = [
  p('brake.Tsat', 'Max. Bremsmoment', DU.Nm, 50, 5000, 10, 'Sättigungsmoment der Wirbelstrombremse bei voller Erregung.'),
  p('brake.nKnee', 'Kennliniendrehzahl', U.rpm, 100, 5000, 50, 'Unterhalb dieser Drehzahl steigt das verfügbare Bremsmoment erst an (Wirbelströme ∝ Relativgeschwindigkeit).'),
  p('brake.Pmax', 'Max. Bremsleistung', DU.kW, 10, 2000, 5, 'Grenze durch die Kühlwassermenge: oberhalb gilt T_max = P_max/ω.'),
  p('brake.J', 'Rotor-Trägheit', U.kgm2, 0.01, 5, 0.01, 'Massenträgheitsmoment des Bremsenrotors. Wird von der Prüfstandssoftware kompensiert.'),
  p('brake.tau', 'Erreger-Zeitkonstante', DU.s, 0.01, 0.5, 0.005, 'Verzögerung des Bremsmoments gegenüber dem Sollwert (Spulen-Induktivität mit Stromregler).'),
  p('controller.a', 'Regler: Faktor a (Symm. Optimum)', U.none, 1.5, 6, 0.1, 'Größer = langsamer, besser gedämpft. a = 2 … 3 üblich.'),
  p('shaftJ', 'Gelenkwelle Trägheit', U.kgm2, 0, 1, 0.005, 'Verbindungswelle Motor–Bremse (Motorprüfstand).'),
];
const CHASSIS_PARAMS: ParamDef[] = [
  p('roller.radius', 'Rollenradius', DU.m, 0.1, 1, 0.005, 'Kleine Rollen → stärkere Reifenwalkung (höherer Rollwiderstand, ISO 28580).'),
  p('roller.J', 'Rollen-Trägheit inkl. Schwungmasse', U.kgm2, 1, 500, 1, 'Äquivalente Fahrzeugmasse = J/R². Beim Trägheitslauf misst der Prüfstand P = J·α·ω.'),
  p('vehicle.finalDrive', 'Achsübersetzung', U.none, 2, 6, 0.01, 'Übersetzung des Achsantriebs.'),
  p('vehicle.wheelRadius', 'dyn. Reifenradius', DU.m, 0.2, 0.5, 0.001, 'Abrollradius des Antriebsrades.'),
  p('vehicle.mass', 'Fahrzeugmasse', DU.kg, 500, 4000, 10, 'Bestimmt mit dem Achslastanteil die Radlast auf der Rolle.'),
  p('vehicle.drivenAxleShare', 'Achslastanteil Antriebsachse', U.pct, 30, 100, 1, 'Anteil des Gewichts auf der angetriebenen Achse (Frontantrieb ≈ 60 %).'),
  p('vehicle.meshEfficiency', 'Wirkungsgrad je Zahneingriff', U.pct, 90, 100, 0.1, 'Lastabhängige Verzahnungsverluste – fehlen in der Schleppleistung des Auslaufs!'),
  p('vehicle.dragC0', 'Schleppmoment konstant (Rad)', DU.Nm, 0, 50, 0.5, 'Lastunabhängige Getriebeverluste (Dichtungen, Lager), auf das Rad bezogen.'),
  p('vehicle.dragC1', 'Schleppmoment ∝ Drehzahl (Rad)', DU.nmPerRad, 0, 1, 0.005, 'Ölplanschen, drehzahlproportional.'),
  p('vehicle.wheelJ', 'Trägheit Antriebsräder', U.kgm2, 0.2, 10, 0.05, 'Beide Antriebsräder inkl. Reifen und Bremsscheiben.'),
  p('vehicle.rollingResistance', 'Rollwiderstand (Straße)', U.none, 0.005, 0.03, 0.001, 'Wird für die gekrümmte Rolle umgerechnet: f_Rolle = f·√(1 + r/R).'),
  p('vehicle.slipStiffness', 'Schlupfsteifigkeit C_x', U.none, 5, 40, 0.5, 'F_x = C_x·F_z·Schlupf. Pkw-Reifen ≈ 15–20.'),
];
const THERMAL_PARAMS: ParamDef[] = [
  p('thermal.coolantSetpoint', 'Kühlmittel-Sollwert (Konditionierung)', U.degC, 60, 120, 1, 'Motorprüfstand: die Konditionieranlage regelt das Kühlmittel auf diesen Wert.'),
  p('thermal.initCoolant', 'Kühlmittel Start', U.degC, -20, 120, 1, 'Starttemperatur. Kalt starten zeigt die Erwärmung und den Einfluss auf die Wandwärme.'),
  p('thermal.initOil', 'Öl Start', U.degC, -20, 150, 1, 'Starttemperatur des Öls.'),
];

function Group({ title, children, open = false }: { title: string; children: React.ReactNode; open?: boolean }) {
  return (
    <details open={open} className="rounded border border-slate-700">
      <summary className="cursor-pointer select-none px-2 py-1 text-xs font-semibold text-amber-300">{title}</summary>
      <div className="px-2 pb-2">{children}</div>
    </details>
  );
}

function NumList({ label, values, min, max, onChange }: { label: string; values: number[]; min: number; max: number; onChange: (v: number[]) => void }) {
  const [text, setText] = useState<string | null>(null);
  return (
    <label className="flex items-center justify-between gap-2 py-0.5 text-xs text-slate-300">
      {label}
      <input
        className="w-44 rounded border border-slate-600 bg-slate-800 px-1 py-0.5 text-right font-mono"
        value={text ?? values.join(' ')}
        onChange={(e) => setText(e.target.value)}
        onBlur={() => {
          if (text === null) return;
          const v = text.split(/[^0-9.]+/).filter(Boolean).map(Number).filter((x) => x >= min && x <= max);
          setText(null);
          if (v.length) onChange(v);
        }}
      />
    </label>
  );
}

function Setup() {
  const { dyno, set, dynoRunning, busy, cfg, ecu } = useStore();
  const cfgBoosted = cfg.boost && cfg.boost.kind !== 'none';
  const upd = (path: string, v: unknown) => set({ dyno: setPath(dyno, path, v as number) });
  const field = (d: ParamDef) => <ParamField key={d.path} def={d} source={dyno} onChange={(v) => upd(d.path, v)} />;
  const [pts, setPts] = useState<string | null>(null);
  const [gears, setGears] = useState<string | null>(null);
  const T = dyno.test;
  const chassis = dyno.type === 'chassis';
  return (
    <fieldset disabled={dynoRunning} className="space-y-2">
      <div className="flex gap-1">
        {(['engine', 'chassis'] as const).map((t) => (
          <button key={t} className={dyno.type === t ? 'btn-primary flex-1' : 'btn flex-1'} onClick={() => upd('type', t)}>
            {t === 'engine' ? 'Motorprüfstand' : 'Rollenprüfstand'}
          </button>
        ))}
      </div>
      <label className="flex items-center justify-between text-xs text-slate-300">
        Prüfmodus
        <select className="rounded border border-slate-600 bg-slate-800 px-1 py-0.5" value={T.mode} onChange={(e) => upd('test.mode', e.target.value as DynoMode)}>
          {(Object.keys(MODE_NAMES) as DynoMode[]).map((m) => (
            <option key={m} value={m}>
              {MODE_NAMES[m]}
            </option>
          ))}
        </select>
      </label>
      <Group title="Motorsteuerung" open>
        <label className="flex items-center gap-2 py-0.5 text-xs text-slate-300">
          <input type="checkbox" checked={dyno.ecu.enabled} onChange={(e) => upd('ecu.enabled', e.target.checked)} data-testid="ecu-enabled" />
          ECU steuert den Motor
          <Tip text="Aus: idealer Prüfstandsbetrieb (Lambda exakt, Zündkennlinie unten). Ein: die Standalone-ECU aus dem Reiter „ECU & Kennfelder“ berechnet Einspritzzeit, Zündung, Drosselklappe und Nockenwelle aus ihren Sensoren – Abweichungen ihrer Kennfelder vom wahren Motor zeigen sich im Gemisch." />
        </label>
        {dyno.ecu.enabled && (
          <>
            {field(p('ecu.vbat', 'Bordnetzspannung', lin('V', 1), 9, 16, 0.1, 'Bestimmt die Totzeit der Einspritzventile (Hardware). Kennt die ECU die Totzeit-Kennlinie richtig, gleicht sie das aus.'))}
            <button className="btn w-full text-xs" onClick={() => set({ tab: 'ecu' })}>
              Kennfelder bearbeiten →
            </button>
          </>
        )}
      </Group>
      <Group title="Messablauf" open>
        {TEST_PARAMS.filter((d) => {
          if (d.path.startsWith('test.settle') || d.path.startsWith('test.measure')) return T.mode === 'steady';
          if (d.path === 'test.rampRate') return T.mode === 'ramp';
          if (d.path === 'test.endRpm') return T.mode === 'ramp' || T.mode === 'inertia';
          if (d.path.startsWith('test.step')) return T.mode === 'loadstep';
          if (d.path === 'test.idleDuration') return T.mode === 'idle';
          if (d.path === 'test.startRpm') return T.mode !== 'idle' && T.mode !== 'mapgrid' && T.mode !== 'steady' && T.mode !== 'road';
          if (d.path === 'test.throttle') return T.mode !== 'idle' && T.mode !== 'mapgrid' && T.mode !== 'program' && T.mode !== 'road';
          if (T.mode === 'program' && d.path === 'test.startRpm') return false;
          // with ECU the λ target comes from the calibration
          if (d.path === 'test.lambda') return !dyno.ecu.enabled;
          return true;
        })
          .map((d) => (d.path === 'test.throttle' && dyno.ecu.enabled ? { ...d, label: 'Fahrpedal', tip: 'Mit ECU gibt der Fahrhebel das Pedal vor; die ECU stellt daraus über die Pedalkennlinie (+ Leerlaufregelung) die Drosselklappe.' } : d))
          .map(field)}
        {dyno.ecu.enabled && (T.mode === 'ramp' || T.mode === 'inertia') && T.endRpm > ecu.limiter.soft && (
          <div className="my-1 rounded border border-amber-700/60 bg-amber-950/30 px-2 py-1 text-xs text-amber-200" data-testid="limiter-hint">
            Enddrehzahl {T.endRpm} 1/min liegt über dem Drehzahlbegrenzer der ECU ({ecu.limiter.soft} / {ecu.limiter.hard} 1/min) – der Motor regelt vorher ab.{' '}
            <button className="underline" onClick={() => set({ tab: 'ecu' })}>
              Begrenzer in der ECU ändern
            </button>
          </div>
        )}
        {T.mode === 'program' && (
          <ProgramEditor
            program={T.program ?? (JSON.parse(JSON.stringify(PROGRAM_PRESETS[0].program)) as ProgramInput)}
            ecu={dyno.ecu.enabled}
            onChange={(v) => upd('test.program', v)}
          />
        )}
        {T.mode === 'road' && (
          <>
            {chassis && <div className="rounded border border-rose-700 bg-rose-950/30 px-2 py-1 text-rose-200">Die Streckenfahrt läuft auf dem Motorprüfstand – oben „Motorprüfstand“ wählen.</div>}
            <RoadEditor />
          </>
        )}
        {T.mode === 'mapgrid' && (
          <>
            <NumList label="Raster: Drehzahlen" values={T.gridRpm} min={600} max={20000} onChange={(v) => upd('test.gridRpm', v)} />
            <label className="flex items-center justify-between py-0.5 text-xs text-slate-300">
              Raster: Lastgröße
              <select className="rounded border border-slate-600 bg-slate-800 px-1 py-0.5" value={T.gridLoadKind} onChange={(e) => upd('test.gridLoadKind', e.target.value)}>
                <option value="map">Saugrohrdruck [kPa] (geregelt)</option>
                <option value="throttle">Drosselklappe/Pedal [%]</option>
              </select>
            </label>
            <NumList label={`Raster: Lasten [${T.gridLoadKind === 'map' ? 'kPa' : '%'}]`} values={T.gridLoad} min={1} max={T.gridLoadKind === 'map' ? 300 : 100} onChange={(v) => upd('test.gridLoad', v)} />
            {dyno.ecu.enabled && (
              <label className="flex items-center gap-2 py-0.5 text-xs text-slate-300">
                <input type="checkbox" checked={T.autotune} onChange={(e) => upd('test.autotune', e.target.checked)} />
                Autotune der Füllungstabelle
                <Tip text="Lambdaregelung und Adaption werden abgeschaltet; je Rasterpunkt wird die aktive Füllungstabelle um λ_ist/λ_soll korrigiert (gewichtet nach den Interpolationsanteilen der Stützstellen). Ergebnis im Reiter ECU übernehmen." />
              </label>
            )}
            {field(p('test.settleTime', 'Einregelzeit je Punkt', DU.s, 0.2, 20, 0.1, 'Wartezeit je Rasterpunkt bis zur Messung.'))}
            {field(p('test.measureTime', 'Messzeit je Punkt', DU.s, 0.1, 10, 0.1, 'Mittelungszeit je Rasterpunkt.'))}
          </>
        )}
        {T.mode === 'idle' && (
          <label className="flex items-center gap-2 py-0.5 text-xs text-slate-300">
            <input type="checkbox" checked={T.idleStart} onChange={(e) => upd('test.idleStart', e.target.checked)} disabled={!dyno.ecu.enabled} />
            Motorstart mit Anlasser aus dem Stand
            <Tip text="Der Anlasser (Moment-Drehzahl-Kennlinie eines Gleichstrom-Reihenschlussmotors) schleppt den Motor; die ECU erkennt die Startphase, spritzt die Startmenge ein und regelt danach den Leerlauf. Nur mit ECU." />
          </label>
        )}
        {T.mode === 'steady' && (
          <label className="flex items-center justify-between gap-2 py-0.5 text-xs text-slate-300">
            Drehzahlstufen
            <input
              className="w-44 rounded border border-slate-600 bg-slate-800 px-1 py-0.5 text-right font-mono"
              value={pts ?? T.steadyPoints.join(' ')}
              onChange={(e) => setPts(e.target.value)}
              onBlur={() => {
                if (pts === null) return;
                const v = pts.split(/[^0-9]+/).filter(Boolean).map(Number).filter((x) => x >= 600 && x <= 20000);
                setPts(null);
                if (v.length) upd('test.steadyPoints', v);
              }}
            />
          </label>
        )}
        {chassis && (
          <>
            <label className="flex items-center gap-2 py-0.5 text-xs text-slate-300">
              <input type="checkbox" checked={T.coastDown} onChange={(e) => upd('test.coastDown', e.target.checked)} />
              Auslauf messen (Schleppleistung)
              <Tip text="Nach dem Lauf wird ausgekuppelt; aus der Verzögerung der Rolle ergibt sich die Verlustleistung von Antriebsstrang und Reifen. Motorleistung ≈ Radleistung + Schleppleistung." />
            </label>
            {T.coastDown && field(p('test.coastDownEnd', 'Auslauf bis', DU.kmh, 5, 200, 1, 'Geschwindigkeit, bis zu der ausgerollt wird.'))}
          </>
        )}
        {!chassis && (
          <div className="mt-1 space-y-0.5 text-xs text-slate-300">
            <label className="flex items-center gap-2">
              <input type="checkbox" checked={dyno.inertiaCompensation.dyno} onChange={(e) => upd('inertiaCompensation.dyno', e.target.checked)} />
              Trägheit Bremse/Welle kompensieren
              <Tip text="Die Kraftmessdose misst nur das Reaktionsmoment am Stator. Beim Beschleunigen muss J_Rotor·α addiert werden." />
            </label>
            <label className="flex items-center gap-2">
              <input type="checkbox" checked={dyno.inertiaCompensation.engine} onChange={(e) => upd('inertiaCompensation.engine', e.target.checked)} />
              Trägheit Motor (Kurbelwelle + Schwungrad) kompensieren
              <Tip text="Ohne Kompensation zeigt eine schnelle Rampe weniger Moment als der stationäre Motor – die Differenz beschleunigt das Schwungrad." />
            </label>
          </div>
        )}
      </Group>
      {chassis && (
        <Group title="Rolle & Fahrzeug" open>
          <label className="flex items-center justify-between text-xs text-slate-300">
            Gang
            <select className="rounded border border-slate-600 bg-slate-800 px-1 py-0.5" value={dyno.vehicle.gear} onChange={(e) => upd('vehicle.gear', Number(e.target.value))}>
              {dyno.vehicle.gears.map((g, i) => (
                <option key={i} value={i + 1}>
                  {i + 1}. ({g.toFixed(2)})
                </option>
              ))}
            </select>
          </label>
          <label className="flex items-center justify-between gap-2 py-0.5 text-xs text-slate-300">
            Getriebeübersetzungen
            <input
              className="w-44 rounded border border-slate-600 bg-slate-800 px-1 py-0.5 text-right font-mono"
              value={gears ?? dyno.vehicle.gears.join(' ')}
              onChange={(e) => setGears(e.target.value)}
              onBlur={() => {
                if (gears === null) return;
                const v = gears.replace(/,/g, '.').split(/[^0-9.]+/).filter(Boolean).map(Number).filter((x) => x > 0.3 && x < 8);
                setGears(null);
                if (v.length) set({ dyno: { ...dyno, vehicle: { ...dyno.vehicle, gears: v, gear: Math.min(dyno.vehicle.gear, v.length) } } });
              }}
            />
          </label>
          <div className="text-[11px] text-slate-400">
            Gesamtübersetzung {totalRatio(dyno.vehicle).toFixed(2)} · {((1000 / totalRatio(dyno.vehicle)) * ((2 * Math.PI) / 60) * dyno.vehicle.wheelRadius * 3.6).toFixed(1)} km/h je 1000 1/min · äquiv. Rollenmasse {(dyno.roller.J / dyno.roller.radius ** 2).toFixed(0)} kg
          </div>
          {CHASSIS_PARAMS.map(field)}
        </Group>
      )}
      <Group title={chassis ? 'Rollenbremse & Regler' : 'Wirbelstrombremse & Regler'}>
        {BRAKE_PARAMS.filter((d) => !(chassis && (d.path === 'shaftJ' || d.path === 'brake.J')))
          .map((d) => (chassis && d.path.startsWith('brake.') ? { ...d, path: d.path.replace('brake.', 'rollerBrake.') } : d))
          .map(field)}
      </Group>
      <Group title="Aufladung, Klopfen & Schäden" open={!!cfgBoosted}>
        {cfgBoosted && !dyno.ecu.enabled &&
          field(
            p('test.boostTarget', 'Ladedruck-Soll (abs.)', lin('kPa', 1), 0, 350, 5, 'Prüfstands-Ladedruckregler (ohne ECU): stellt Wastegate/VTG so, dass dieser Saugrohrdruck erreicht wird. 0 = Wastegate nur über die Feder (Grundladedruck).'),
          )}
        {!dyno.ecu.enabled && (
          <>
            <label className="flex items-center gap-2 py-0.5 text-xs text-slate-300">
              <input type="checkbox" checked={!!dyno.benchKnock?.enabled} onChange={(e) => upd('benchKnock', { ...(dyno.benchKnock ?? DEFAULT_BENCH_KNOCK), enabled: e.target.checked })} data-testid="bench-knock" />
              Klopfregelung des Prüfstands (Zündwinkelrücknahme)
              <Tip text="Ohne ECU: Die Indizierung des Prüfstands misst je Zylinder die Klopfintensität MAPO. Über der Schwelle wird die Zündung dieses Zylinders je klopfendem Arbeitsspiel um einen Schritt zurückgenommen (bis zur max. Rücknahme), ohne Klopfen langsam wieder vorgestellt. Mit ECU regelt deren eigene Klopfregelung." />
            </label>
            {dyno.benchKnock?.enabled && (
              <>
                {field(p('benchKnock.threshold', 'Klopfschwelle MAPO', lin('bar', 1), 0.05, 5, 0.05, 'Klopfintensität (Maximalamplitude des hochpassgefilterten Zylinderdrucks), ab der zurückgenommen wird.'))}
                {field(p('benchKnock.retardStep', 'Rücknahme je Klopfereignis', lin('°KW', 1), 0.1, 5, 0.1, 'Spätverstellung des klopfenden Zylinders je klopfendem Arbeitsspiel.'))}
                {field(p('benchKnock.maxRetard', 'max. Rücknahme', lin('°KW', 1), 1, 30, 0.5, 'Grenze der Spätverstellung.'))}
                {field(p('benchKnock.recoveryRate', 'Rückregelung', lin('°KW/s', 1), 0.1, 10, 0.1, 'Wie schnell die Zündung ohne Klopfen wieder in Richtung Kennlinie vorgestellt wird.'))}
                {field(p('benchKnock.advance', 'Klopfabstand nutzen: max. Frühverstellung', lin('°KW', 1), 0, 20, 0.5, '0 = aus. Sonst stellt der Prüfstand die Zündung ohne Klopfen über die Kennlinie hinaus vor – bis zur Klopfgrenze oder bis zum besten Wirkungsgrad (MBT: 50 % Umsatz bei CA50 ≈ 8° n.OT), höchstens um diesen Wert. So wird z. B. der Gewinn aus Wasser- oder Methanoleinspritzung sichtbar.'))}
                {field(p('benchKnock.mbtCa50', 'MBT-Lage CA50', lin('°KW n.OT', 1), 4, 14, 0.5, 'Schwerpunktlage der Verbrennung bei bestem Drehmoment; früher bringt nichts mehr.'))}
              </>
            )}
          </>
        )}
        <label className="flex items-center gap-2 py-0.5 text-xs text-slate-300">
          <input type="checkbox" checked={dyno.damage} onChange={(e) => upd('damage', e.target.checked)} />
          Schadensmodell aktiv
          <Tip text="Bauteiltemperaturen, Klopfermüdung, Massenkräfte, Spitzendruck, Ventiltrieb, Turbodrehzahl und Öldruck werden je Arbeitsspiel bewertet. Schäden bleiben über Läufe hinweg erhalten, bis „Motor erneuern“ gedrückt wird." />
        </label>
        <label className="flex items-center gap-2 py-0.5 text-xs text-slate-300">
          <input type="checkbox" checked={dyno.ccv} onChange={(e) => upd('ccv', e.target.checked)} />
          Zyklenschwankungen
          <Tip text="Brenndauer und Brennbeginn schwanken von Arbeitsspiel zu Arbeitsspiel (turbulente Flammenkernbildung); die Streuung wächst mit Restgas und magerem Gemisch. Einzelne schnelle Zyklen klopfen zuerst." />
        </label>
        {dyno.ccv && field(p('ccvSeed', 'Startwert Zufallsgenerator', lin('-', 1), 1, 99999, 1, 'Gleicher Startwert = exakt reproduzierbarer Lauf.'))}
      </Group>
      <Group title="Kühlung (Kühlmittel / Öl)">{THERMAL_PARAMS.filter((d) => !(chassis && d.path === 'thermal.coolantSetpoint')).map(field)}</Group>
      <Group title="Zündkennlinie (Volllast)">
        <div className="text-[11px] text-slate-400">Zündwinkel [°v.OT] über Drehzahl. Steuert die Zündung im idealen Prüfstandsbetrieb (ohne ECU). Mit ECU gilt das Zündkennfeld der ECU.</div>
        <div className="overflow-x-auto [&_td]:whitespace-nowrap [&_th]:whitespace-nowrap">
          <table className="mt-1 w-full text-[11px]">
            <tbody>
              <tr>
                {dyno.spark.rpm.map((r) => (
                  <td key={r} className="text-center text-slate-400">
                    {r}
                  </td>
                ))}
              </tr>
              <tr>
                {dyno.spark.advance.map((a, i) => (
                  <td key={i}>
                    <input
                      type="number"
                      className="w-full rounded border border-slate-600 bg-slate-800 px-0.5 text-right font-mono"
                      value={a}
                      onChange={(e) => upd('spark.advance', dyno.spark.advance.map((x, k) => (k === i ? Number(e.target.value) : x)))}
                    />
                  </td>
                ))}
              </tr>
            </tbody>
          </table>
        </div>
        <button className="btn mt-1 w-full" disabled={busy} onClick={() => mbtSparkTable()}>
          MBT-Kennlinie für aktuellen Motor ermitteln
        </button>
      </Group>
      <div className="text-[11px] text-slate-400">Umgebungsbedingungen (Luftdruck, Temperatur, Feuchte) im Seitenmenü „Betriebspunkt“.</div>
    </fieldset>
  );
}

function Instruments() {
  const { dynoLast: s, dyno, cfg } = useStore();
  const v = (k: DynoChannel) => (s ? s[k] : NaN);
  const chassis = dyno.type === 'chassis';
  const nMax = Math.max(Math.ceil((Math.max(dyno.test.mode === 'road' || dyno.test.mode === 'program' ? engineRedline(cfg) : dyno.test.endRpm, 6000) + 1000) / 1000) * 1000, 7000);
  const tMax = Math.ceil((cfg.layout.cylinders.length * 50) / 50) * 50 + 50;
  const pMax = Math.ceil((cfg.layout.cylinders.length * 30) / 50) * 50 + 50;
  const torque = chassis ? v('traction') : v('torqueMeas');
  const boosted = !!cfg.boost && cfg.boost.kind !== 'none';
  const hasTurbo = boosted && (cfg.boost.kind === 'turbo' || cfg.boost.kind === 'compound');
  const turboMax = cfg.boost.turbo.maxSpeed;
  return (
    <div className="space-y-2">
      {dyno.test.mode === 'road' && <RoadLive />}
      <div className="grid grid-cols-2 gap-1 sm:grid-cols-4">
        <Gauge label="Drehzahl" unit="1/min" value={v('rpm')} min={0} max={nMax} red={dyno.test.endRpm} step={1000} scaleDiv={1000} />
        {chassis ? (
          <Gauge label="Zugkraft Rolle" unit="N" value={torque} min={0} max={8000} step={1000} scaleDiv={1000} />
        ) : (
          <Gauge label="Drehmoment" unit="Nm" value={torque} min={0} max={tMax} step={tMax > 400 ? 100 : 50} />
        )}
        <Gauge label={chassis ? 'Radleistung' : 'Leistung'} unit="kW" value={v('powerMeas')} min={0} max={pMax} step={pMax > 300 ? 100 : 25} />
        {chassis ? (
          <Gauge label="Geschwindigkeit" unit="km/h" value={v('speed')} min={0} max={260} step={20} />
        ) : (
          <Gauge label="Saugrohrdruck (abs.)" unit="bar" value={v('map')} min={0} max={boosted ? 3 : 1.2} step={boosted ? 0.5 : 0.2} digits={2} />
        )}
        <Gauge label="Lambda" unit="λ" value={v('lambda')} min={0.6} max={1.4} step={0.1} digits={2} />
        <Gauge label="Abgastemperatur" unit="°C" value={v('egt')} min={0} max={1100} red={950} step={200} />
        <Gauge label="Kühlmittel" unit="°C" value={v('coolant')} min={40} max={130} red={112} cold={70} step={10} digits={1} />
        <Gauge label="Öl" unit="°C" value={v('oil')} min={40} max={160} red={140} cold={70} step={20} digits={1} />
      </div>
      {(boosted || dyno.damage) && (
        <div className="grid grid-cols-2 gap-1 sm:grid-cols-4">
          {boosted && <Gauge label="Ladedruck (rel.)" unit="bar" value={v('boost')} min={-1} max={2.5} red={2} step={0.5} digits={2} />}
          {hasTurbo && <Gauge label="Turbodrehzahl" unit="1/min" value={v('turboRpm')} min={0} max={turboMax * 1.2} red={turboMax} step={50000} scaleDiv={1000} />}
          {boosted && <Gauge label="Ladeluft vor LLK" unit="°C" value={v('iatPre')} min={0} max={250} red={200} step={50} />}
          {boosted && <Gauge label="Ladeluft nach LLK" unit="°C" value={v('iatPost')} min={0} max={120} red={70} step={20} />}
          {dyno.damage && <Gauge label="Öldruck" unit="bar" value={v('oilPressure')} min={0} max={7} red={6} cold={1} step={1} digits={2} />}
          {dyno.damage && <Gauge label="Kolben (max.)" unit="°C" value={v('pistonTemp')} min={0} max={600} red={cfg.limits.pistonMeltTemp - 273.15 - 60} step={100} />}
          {dyno.damage && <Gauge label="Auslassventil (max.)" unit="°C" value={v('valveTemp')} min={0} max={1000} red={cfg.limits.exhaustValveMaxTemp - 273.15} step={200} />}
          <Gauge label="Klopfen MAPO" unit="bar" value={v('mapo')} min={0} max={10} red={2} step={2} digits={2} />
        </div>
      )}
      {(dyno.ecu.enabled || dyno.benchKnock?.enabled) && <KnockBars s={s} n={cfg.layout.cylinders.length} ecu={dyno.ecu.enabled} />}
      <div className="grid grid-cols-3 gap-1 text-xs sm:grid-cols-6">
        {(
          [
            ['Zündung', v('spark'), '°v.OT', 1],
            ['Kraftstoff', v('fuelFlow'), 'kg/h', 1],
            ['Luft', v('airFlow'), 'kg/h', 0],
            ['b_e', v('bsfc'), 'g/kWh', 0],
            ['Liefergrad', v('volEff'), '-', 3],
            ['p_max', v('pMax'), 'bar', 1],
            ['Gradient', v('alpha'), '1/min/s', 0],
            ['Bremse', v('brake'), '%', 0],
            ['Kühlung', v('cooling'), '%', 0],
            ['Abgasdruck', v('pExh'), 'bar', 2],
            [chassis ? 'Schlupf' : 'Moment Dose', chassis ? v('slip') : v('torqueLC'), chassis ? '%' : 'Nm', chassis ? 2 : 1],
            ['Sim-Faktor', v('simFactor'), '×', 1],
            ...((boosted
              ? [
                  ['Ladedruck-Soll', v('boostTarget'), 'bar abs.', 2],
                  [cfg.boost.turbo.turbine.vtg ? 'VTG-Stellung' : 'WG-Tastverh.', v('wgDuty'), '%', 0],
                  ['WG offen', v('wgPos'), '%', 0],
                  ['Pumpgrenzabst.', v('surgeMargin'), '%', 1],
                  ['p vor Turbine', v('pTurbineIn'), 'bar', 2],
                  ['T vor Turbine', v('tTurbineIn'), '°C', 0],
                  ['Kompressor', v('scPower'), 'kW', 1],
                  ['LLK-Netz', v('icCore'), '°C', 0],
                ]
              : []) as [string, number, string, number][]),
            ...((dyno.ecu.enabled
              ? [
                  ['λ-Soll (ECU)', v('lambdaTarget'), '-', 3],
                  ['STFT', v('stft'), '%', 1],
                  ['LTFT', v('ltft'), '%', 1],
                  ['Einspritzzeit', v('pw'), 'ms', 2],
                  ['Tastverh.', v('duty'), '%', 0],
                  ['Luft ECU/real', v('airEcu') / v('airTrue'), '×', 3],
                ]
              : []) as [string, number, string, number][]),
          ] as [string, number, string, number][]
        ).map(([l, x, u, d]) => (
          <div key={l} className="rounded border border-slate-700 bg-slate-800/60 px-1.5 py-1">
            <div className="text-[10px] uppercase text-slate-400">{l}</div>
            <div className="font-mono text-slate-100">
              {Number.isFinite(x) ? x.toFixed(d) : '–'} <span className="text-[10px] text-slate-400">{u}</span>
            </div>
          </div>
        ))}
      </div>
      {(dyno.test.mode === 'manual' || dyno.test.mode === 'program') && (
        <div className="rounded border border-amber-600/50 p-2">
          <OperatorPanel pedalHeight={170} />
        </div>
      )}
      <PlayPanel live={{ bottle: v('n2oBottle'), pressure: v('n2oPressure'), bottleT: v('n2oBottleT'), flow: v('n2oFlow') }} />
    </div>
  );
}

function LiveCharts() {
  const { dynoLive: L, dynoTick, dyno } = useStore();
  const chassis = dyno.type === 'chassis';
  const data = useMemo(() => {
    if (!L || L.t.length < 2) return null;
    const idx: number[] = [];
    for (let k = 0; k < L.t.length; k++) if (L.phase[k] === 1 || L.phase[k] === 2) idx.push(k);
    const pick = (a: number[]) => idx.map((k) => a[k]);
    const road = dyno.test.mode === 'road';
    return {
      road: road
        ? {
            time: [L.t.slice(), L.roadSpeed.slice(), L.rpmTrue.slice(), L.gear.slice(), L.pedal.slice(), L.roadBrake.slice(), L.roadGrade.slice()],
            km: [L.roadKm.slice(), L.pistonTemp.slice(), L.valveTemp.slice(), L.egt.slice(), L.oil.slice(), L.coolant.slice(), L.roadSpeed.slice()],
          }
        : null,
      curve: !road && idx.length > 1 ? [pick(L.rpm), pick(chassis ? L.traction : L.torqueMeas), pick(L.torqueTrue), pick(L.powerMeas), pick(L.powerTrue)] : null,
      time: [L.t.slice(), L.rpm.slice(), L.rpmSet.slice(), L.brake.slice(), L.throttle.slice()],
      endurance: dyno.test.mode === 'program' ? [L.progTime.slice(), L.pistonTemp.slice(), L.valveTemp.slice(), L.egt.slice(), L.oil.slice(), L.coolant.slice(), L.rpm.slice(), L.pedal.slice()] : null,
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [L, dynoTick, chassis, dyno.test.mode]);
  if (!data) return <div className="rounded border border-slate-700 bg-slate-800/40 p-4 text-sm text-slate-400">Noch keine Messung. Prüfmodus wählen und <b>Messung starten</b>.</div>;
  return (
    <div className="grid grid-cols-1 gap-2 2xl:grid-cols-2">
      {data.road && (
        <>
          <div className="panel 2xl:col-span-2" data-testid="road-chart">
            <Chart
              title="Streckenfahrt: Geschwindigkeit, Drehzahl, Gang, Gas, Bremse, Steigung"
              xLabel="s"
              data={data.road.time}
              series={[
                { label: 'v [km/h]', color: '#38bdf8', scale: 'v' },
                { label: 'n [1/min]', color: '#f59e0b', scale: 'n', width: 1 },
                { label: 'Gang', color: '#e2e8f0', scale: 'g', width: 1 },
                { label: 'Gas [%]', color: '#22c55e', scale: 'pct', width: 1 },
                { label: 'Bremse [%]', color: '#ef4444', scale: 'pct', width: 1 },
                { label: 'Steigung [%]', color: '#a855f7', scale: 'g', width: 1, dash: [4, 3] },
              ]}
              axes={[
                { scale: 'v', label: 'km/h' },
                { scale: 'n', label: '1/min' },
                { scale: 'g', label: 'Gang / %', side: 1 },
                { scale: 'pct', label: '%', range: [0, 105], side: 1 },
              ]}
              height={260}
            />
          </div>
          <div className="panel 2xl:col-span-2">
            <Chart
              title="Streckenfahrt: Bauteil- und Medientemperaturen über der Laufleistung"
              xLabel="km"
              data={data.road.km}
              series={[
                { label: 'Kolben [°C]', color: '#f97316', scale: 'T' },
                { label: 'Auslassventil [°C]', color: '#ef4444', scale: 'T' },
                { label: 'Abgas Krümmer [°C]', color: '#a855f7', scale: 'T', width: 1 },
                { label: 'Öl [°C]', color: '#eab308', scale: 'T' },
                { label: 'Kühlmittel [°C]', color: '#38bdf8', scale: 'T' },
                { label: 'v [km/h]', color: '#94a3b8', scale: 'v', width: 1, dash: [4, 3] },
              ]}
              axes={[
                { scale: 'T', label: '°C' },
                { scale: 'v', label: 'km/h', side: 1 },
              ]}
              height={240}
            />
          </div>
        </>
      )}
      {data.endurance && (
        <div className="panel 2xl:col-span-2" data-testid="endurance-chart">
          <Chart
            title="Dauerlauf: Bauteil- und Medientemperaturen über der Dauerlauf-Zeit"
            xLabel="min"
            data={data.endurance}
            series={[
              { label: 'Kolben [°C]', color: '#f97316', scale: 'T' },
              { label: 'Auslassventil [°C]', color: '#ef4444', scale: 'T' },
              { label: 'Abgas Krümmer [°C]', color: '#a855f7', scale: 'T', width: 1 },
              { label: 'Öl [°C]', color: '#eab308', scale: 'T' },
              { label: 'Kühlmittel [°C]', color: '#38bdf8', scale: 'T' },
              { label: 'n [1/min]', color: '#94a3b8', scale: 'n', width: 1, dash: [4, 3] },
              { label: 'Pedal [%]', color: '#22c55e', scale: 'pct', width: 1 },
            ]}
            axes={[
              { scale: 'T', label: '°C' },
              { scale: 'n', label: '1/min' },
              { scale: 'pct', label: '%', range: [0, 105], side: 1 },
            ]}
            height={280}
          />
        </div>
      )}
      {data.curve && (
        <div className="panel">
          <Chart
            title={chassis ? 'Laufende Messung: Zugkraft und Radleistung' : 'Laufende Messung: Moment und Leistung (unkorrigiert)'}
            xLabel="1/min"
            data={data.curve}
            series={[
              { label: chassis ? 'Zugkraft [N]' : 'M gemessen [Nm]', color: '#f59e0b', scale: 'T' },
              { label: 'M Motor Simulation, ohne Trägheit [Nm]', color: '#f59e0b', scale: chassis ? 'T2' : 'T', dash: [4, 3], width: 1 },
              { label: chassis ? 'P Rad [kW]' : 'P gemessen [kW]', color: '#38bdf8', scale: 'P' },
              { label: 'P Motor Simulation, ohne Trägheit [kW]', color: '#38bdf8', scale: 'P', dash: [4, 3], width: 1 },
            ]}
            axes={[
              { scale: 'T', label: chassis ? 'F [N]' : 'M [Nm]' },
              { scale: 'P', label: 'P [kW]' },
              ...(chassis ? [{ scale: 'T2', label: 'M Motor [Nm]', side: 1 as const }] : []),
            ]}
            height={240}
          />
        </div>
      )}
      <div className="panel">
        <Chart
          title="Zeitverlauf"
          xLabel="s"
          data={data.time}
          series={[
            { label: 'n [1/min]', color: '#f59e0b', scale: 'n' },
            { label: 'n Soll [1/min]', color: '#e2e8f0', scale: 'n', dash: [4, 3], width: 1 },
            { label: 'Bremse [%]', color: '#ef4444', scale: 'pct', width: 1 },
            { label: 'Fahrhebel [%]', color: '#22c55e', scale: 'pct', width: 1 },
          ]}
          axes={[
            { scale: 'n', label: '1/min' },
            { scale: 'pct', label: '%', range: [0, 105] },
          ]}
          height={240}
        />
      </div>
    </div>
  );
}

/** knock retard per cylinder (bars) and sensor signal */
function KnockBars({ s, n, ecu }: { s: Record<DynoChannel, number> | null; n: number; ecu: boolean }) {
  const keys = ['kr1', 'kr2', 'kr3', 'kr4', 'kr5', 'kr6', 'kr7', 'kr8'] as const;
  const max = 12;
  return (
    <div className="rounded border border-slate-700 bg-slate-800/60 p-1.5 text-xs">
      <div className="mb-1 text-[10px] uppercase text-slate-400">
        Klopfrücknahme je Zylinder [°KW]{ecu ? ' (ECU)' : ' (Prüfstand)'}
        <Tip text="Die Klopfregelung nimmt bei Überschreiten der Erkennungsschwelle die Zündung des betroffenen Zylinders um einen Schritt zurück und regelt sie danach langsam wieder vor. Grün/negativ: Der Prüfstand nutzt den Klopfabstand und zündet früher als die Kennlinie." />
      </div>
      <div className="flex gap-1">
        {keys.slice(0, Math.min(n, 8)).map((k, i) => {
          const x = s ? s[k] : NaN;
          // negative: the bench advances beyond the spark table (knock margin used)
          const f = Number.isFinite(x) ? Math.min(Math.abs(x) / max, 1) : 0;
          return (
            <div key={k} className="flex-1 text-center">
              <div className="relative mx-auto h-12 w-4 overflow-hidden rounded bg-slate-900">
                <div className={`absolute bottom-0 w-full ${x < 0 ? 'bg-emerald-500' : 'bg-rose-500'}`} style={{ height: `${f * 100}%` }} />
              </div>
              <div className="font-mono text-[10px]">{Number.isFinite(x) ? x.toFixed(1) : '–'}</div>
              <div className="text-[10px] text-slate-500">Z{i + 1}</div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

/** state of a fatigue accumulator / temperature margin as a bar */
function Wear({ label, f, text }: { label: string; f: number; text: string }) {
  const c = f >= 1 ? 'bg-rose-600' : f > 0.6 ? 'bg-amber-500' : 'bg-emerald-600';
  return (
    <div className="text-[11px]">
      <div className="flex justify-between text-slate-300">
        <span>{label}</span>
        <span className="font-mono text-slate-400">{text}</span>
      </div>
      <div className="h-1.5 overflow-hidden rounded bg-slate-800">
        <div className={`h-full ${c}`} style={{ width: `${Math.min(Math.max(f, 0), 1) * 100}%` }} />
      </div>
    </div>
  );
}

/** post-mortem: what failed, when, with which values; reset = new engine */
function PostMortem() {
  const { engineDamage: d, cfg, dynoRunning } = useStore();
  const n = cfg.layout.cylinders.length;
  const valid = d && d.pistonT.length === n;
  const pct = (x: number) => `${(x * 100).toFixed(0)} %`;
  return (
    <div className="panel space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-sm font-semibold text-amber-300">Motorzustand / Obduktion</span>
        {valid && d.dead && <span className="rounded bg-rose-700 px-2 py-0.5 text-xs font-semibold text-white">Motor zerstört</span>}
        {valid && !d.dead && d.failures.length > 0 && <span className="rounded bg-amber-700 px-2 py-0.5 text-xs text-white">beschädigt – läuft weiter</span>}
        {(!valid || d.failures.length === 0) && <span className="rounded bg-emerald-800 px-2 py-0.5 text-xs text-white">keine Schäden</span>}
        <button className="btn ml-auto" disabled={dynoRunning} onClick={() => resetDamage()} data-testid="reset-damage">
          ↺ Motor erneuern (Reset)
        </button>
      </div>
      {valid ? (
        <>
          <div className="grid grid-cols-1 gap-x-4 gap-y-1 md:grid-cols-2">
            {d.pistonT.map((_, i) => (
              <div key={i} className="space-y-0.5 rounded border border-slate-800 p-1">
                <div className="text-[11px] font-semibold text-slate-300">Zylinder {i + 1}{d.leaks[i] > 0 ? ' – undicht' : ''}</div>
                <Wear label="Klopfermüdung Ringsteg" f={d.knock[i]} text={pct(d.knock[i])} />
                <Wear label="Kopfdichtung" f={d.gasket[i]} text={pct(d.gasket[i])} />
                <Wear label="Pleuel (Dauerfestigkeit)" f={d.rod[i]} text={pct(d.rod[i])} />
              </div>
            ))}
            <div className="space-y-0.5 rounded border border-slate-800 p-1">
              <div className="text-[11px] font-semibold text-slate-300">Motor</div>
              <Wear label="Ventilfedern (Flattern)" f={d.float} text={pct(d.float)} />
              <Wear label="Lager (Ölmangel)" f={d.bearing} text={pct(d.bearing)} />
              {d.turbo.map((x, k) => (
                <Wear key={k} label={`Turbolader ${k + 1} (Überdrehzahl)`} f={d.turboSeized[k] ? 1 : x} text={d.turboSeized[k] ? 'zerstört' : pct(x)} />
              ))}
            </div>
          </div>
          <FailureList d={d} />
        </>
      ) : (
        <div className="text-xs text-slate-400">Neuer Motor. Schäden und Ermüdung werden nach jeder Messung hier angezeigt und bleiben bis zum Reset erhalten.</div>
      )}
    </div>
  );
}

function FailureList({ d }: { d: DamageState }) {
  if (!d.failures.length) return null;
  return (
    <div className="space-y-1">
      {d.failures.map((f, k) => (
        <div key={k} className={`rounded border p-2 text-xs ${f.fatal ? 'border-rose-600 bg-rose-950/40' : 'border-amber-600 bg-amber-950/30'}`}>
          <div className="font-semibold text-slate-100">
            {COMPONENT_NAMES[f.component]}
            {f.cylinder > 0 && ` – Zylinder ${f.cylinder}`} <span className="font-normal text-slate-400">nach {f.t.toFixed(2)} s{f.fatal ? ' · Motor steht' : ''}</span>
          </div>
          <div className="text-slate-300">{f.cause}</div>
          <div className="mt-1 flex flex-wrap gap-x-4 font-mono text-[11px] text-slate-400">
            {f.values.map((v) => (
              <span key={v.label}>
                {v.label}: <span className="text-slate-200">{Number.isFinite(v.value) ? v.value.toFixed(Math.abs(v.value) >= 100 ? 0 : 2) : '–'}</span> {v.unit}
              </span>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}

/** maximum values of the run with the engine speed at which they occurred */
function MaxTable({ r }: { r: DynoRunResult }) {
  const rows = useMemo(() => maxValues(r), [r]);
  if (!rows.length) return null;
  return (
    <div className="overflow-x-auto" data-testid="max-table">
      <div className="mb-1 text-xs font-semibold text-amber-300">Maximalwerte und Drehzahl</div>
      <table className="w-full text-xs [&_td]:whitespace-nowrap">
        <thead className="text-[10px] text-slate-400">
          <tr>
            <th className="text-left font-normal">Größe</th>
            <th className="text-right font-normal">Wert</th>
            <th className="text-right font-normal">bei Drehzahl</th>
            <th className="text-right font-normal">bei t</th>
          </tr>
        </thead>
        <tbody className="font-mono">
          {rows.map((x) => (
            <tr key={x.key} className="border-t border-slate-800">
              <td className="font-sans text-slate-300">{x.label}</td>
              <td className="text-right text-amber-200">
                {x.value.toFixed(x.digits)} <span className="text-[10px] text-slate-400">{x.unit}</span>
              </td>
              <td className="text-right">{Number.isFinite(x.rpm) ? `${x.rpm.toFixed(0)} 1/min` : '–'}</td>
              <td className="text-right text-slate-400">{x.t.toFixed(1)} s</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function fmt(v: number, d = 1) {
  return Number.isFinite(v) ? v.toFixed(d) : '–';
}

function ResultTable({ r }: { r: DynoRunResult }) {
  const { standard, powerUnit, torqueUnit } = useStore();
  const cf = runCorrection(r, standard);
  const pu = POWER_UNITS[powerUnit];
  const tu = TORQUE_UNITS[torqueUnit];
  const P = peaks(r.points, 'power');
  const T = peaks(r.points, 'torque');
  const Pt = peaks(r.points, 'powerTrue');
  const Tt = peaks(r.points, 'torqueTrue');
  const chassis = r.type === 'chassis';
  const Pw = peaks(r.points, 'wheelPower');
  const atP = r.points.find((x) => x.rpm === P.rpm);
  return (
    <div className="overflow-x-auto [&_td]:whitespace-nowrap [&_th]:whitespace-nowrap">
      <table className="w-full text-xs">
        <tbody className="font-mono">
          <tr>
            <td className="text-slate-400">Korrektur {STANDARD_NAMES[standard]}</td>
            <td className={cf.valid ? '' : 'text-rose-300'}>
              CF = {cf.cf.toFixed(4)} {cf.note && `(${cf.note})`}
            </td>
          </tr>
          <tr>
            <td className="text-slate-400">{chassis ? 'Motorleistung (Rad + Schlepp), korr.' : 'Max. Leistung korr.'}</td>
            <td>
              <b className="text-amber-300">{fmt(P.value * cf.cf * pu.f)}</b> {pu.label} bei {fmt(P.rpm, 0)} 1/min (unkorr. {fmt(P.value * pu.f)})
            </td>
          </tr>
          <tr>
            <td className="text-slate-400">Max. Drehmoment korr.</td>
            <td>
              <b className="text-amber-300">{fmt(T.value * cf.cf * tu.f)}</b> {tu.label} bei {fmt(T.rpm, 0)} 1/min (unkorr. {fmt(T.value * tu.f)})
            </td>
          </tr>
          {chassis && (
            <tr>
              <td className="text-slate-400">Radleistung max. / Schleppleistung dort</td>
              <td>
                {fmt(Pw.value * pu.f)} {pu.label} bei {fmt(Pw.rpm, 0)} 1/min / {fmt((atP?.lossPower ?? NaN) * pu.f)} {pu.label}
                {!r.coast && <span className="text-rose-300"> – kein Auslauf gemessen</span>}
              </td>
            </tr>
          )}
          <tr>
            <td className="text-slate-400">
              Simulation: Motor ohne Trägheit
              <Tip text="Die Simulation kennt das effektive Moment, das der Motor im jeweiligen Arbeitsspiel an der Kurbelwelle erzeugt – bevor ein Teil davon die eigene Schwungmasse beschleunigt. Abweichungen der Messung zeigen Trägheit, Schlupf, Getriebeverluste und Messprinzip." />
            </td>
            <td>
              {fmt(Pt.value * pu.f)} {pu.label} bei {fmt(Pt.rpm, 0)} · {fmt(Tt.value * tu.f)} {tu.label} bei {fmt(Tt.rpm, 0)} (unkorr.) → Messung {fmt(((P.value - Pt.value) / Pt.value) * 100)} %
            </td>
          </tr>
          <tr>
            <td className="text-slate-400">Umgebung</td>
            <td>
              {fmt(r.ambient.p / 100, 1)} hPa · {fmt(r.ambient.T - 273.15, 1)} °C · {fmt(r.ambient.rh * 100, 0)} % rF · p_trocken {fmt(cf.pDry / 100, 1)} hPa
            </td>
          </tr>
          <tr>
            <td className="text-slate-400">Lauf</td>
            <td>
              {MODE_NAMES[r.mode]}
              {chassis && `, ${r.gear}. Gang`} · {fmt(r.simSeconds, 1)} s Prüfstandszeit · Rechenzeit {fmt(r.wallSeconds, 0)} s
              {chassis && ` · Energiebilanz ${fmt(r.energyClosure * 100, 2)} %`}
              {r.aborted && <span className="text-rose-300"> · Abbruch: {r.message}</span>}
            </td>
          </tr>
          {(r.warnings ?? []).map((w) => (
            <tr key={w}>
              <td className="text-amber-400">Hinweis</td>
              <td className="text-amber-200">{w}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}


/** results of the map sweep (one row per grid point) */
function GridTable({ r }: { r: DynoRunResult }) {
  const { set } = useStore();
  if (!r.grid?.length) return null;
  const e = r.ecu;
  const f = (x: number, d = 1) => (Number.isFinite(x) ? x.toFixed(d) : '–');
  return (
    <div className="space-y-1">
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <span className="font-semibold text-slate-200">Kennfeld-Raster ({r.grid.length} Punkte)</span>
        <button className="btn" onClick={() => download('raster.csv', gridToCsv(r), 'text/csv')}>
          Raster als CSV
        </button>
        {e?.tuned && (
          <button
            className="btn-primary"
            onClick={() => {
              adoptRunTuned();
              set({ tab: 'ecu' });
            }}
          >
            Autotune-Ergebnis in die ECU übernehmen
          </button>
        )}
      </div>
      <div className="max-h-72 overflow-auto">
        <table className="w-full text-right font-mono text-[11px]">
          <thead className="sticky top-0 bg-slate-900 text-slate-400">
            <tr>
              <th>n [1/min]</th>
              <th>Last</th>
              <th>MAP [kPa]</th>
              <th>DK [%]</th>
              <th>λ ist</th>
              <th>λ soll</th>
              <th>Luft ECU/real [mg]</th>
              <th>M [Nm]</th>
              <th>P [kW]</th>
              <th>b_e [g/kWh]</th>
              <th>EGT [°C]</th>
              <th>Zündung [°]</th>
              <th>Korrektur</th>
            </tr>
          </thead>
          <tbody>
            {r.grid.map((g, k) => (
              <tr key={k} className={g.reached ? '' : 'text-slate-500'}>
                <td>{g.rpm}</td>
                <td>{g.load}</td>
                <td>{f(g.map)}</td>
                <td>{f(g.throttle)}</td>
                <td className={Math.abs(g.lambda / g.lambdaTarget - 1) > 0.03 ? 'text-amber-300' : ''}>{f(g.lambda, 3)}</td>
                <td>{f(g.lambdaTarget, 3)}</td>
                <td>
                  {f(g.airEcu, 0)}/{f(g.airTrue, 0)}
                </td>
                <td>{f(g.torque)}</td>
                <td>{f(g.power / 1000)}</td>
                <td>{f(g.bsfc, 0)}</td>
                <td>{f(g.egt, 0)}</td>
                <td>{f(g.spark)}</td>
                <td>{Number.isFinite(g.correction) ? `${((g.correction - 1) * 100).toFixed(1)} %` : '–'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="text-[11px] text-slate-500">Graue Zeilen: Lastpunkt nicht erreichbar (z. B. MAP über Volllast).</div>
    </div>
  );
}

function gridToCsv(r: DynoRunResult): string {
  const head = 'n [1/min];Last;MAP [kPa];DK [%];lambda ist;lambda soll;Luft ECU [mg];Luft real [mg];M [Nm];P [kW];b_e [g/kWh];EGT [°C];Zündung [°v.OT];Korrektur [-];erreicht';
  return [head, ...r.grid.map((g) => [g.rpm, g.load, g.map, g.throttle, g.lambda, g.lambdaTarget, g.airEcu, g.airTrue, g.torque, g.power / 1000, g.bsfc, g.egt, g.spark, g.correction, g.reached ? 1 : 0].map((x) => (typeof x === 'number' ? String(x).replace('.', ',') : x)).join(';'))].join('\n');
}

const RUN_COLORS = ['#f59e0b', '#38bdf8', '#22c55e', '#ef4444', '#a855f7', '#f472b6', '#14b8a6', '#eab308'];

function Overlay() {
  const { runs, overlay, set, standard, powerUnit, torqueUnit, dynoResult } = useStore();
  const shown = useMemo(() => {
    const list: { name: string; r: DynoRunResult }[] = [];
    if (dynoResult) list.push({ name: 'aktuelle Messung', r: dynoResult });
    for (const run of runs) if (overlay.includes(run.id)) list.push({ name: run.name, r: run.result });
    return list;
  }, [runs, overlay, dynoResult]);
  const chart = useMemo(() => {
    if (!shown.length) return null;
    const rs = resample(shown.map((s) => s.r));
    if (!rs.x.length) return null;
    const pu = POWER_UNITS[powerUnit];
    const tu = TORQUE_UNITS[torqueUnit];
    const data: number[][] = [rs.x];
    const series: { label: string; color: string; scale: string; dash?: number[]; width?: number }[] = [];
    shown.forEach((s, k) => {
      const cf = runCorrection(s.r, standard).cf;
      const col = RUN_COLORS[k % RUN_COLORS.length];
      data.push(rs.bins(k, 'power').map((v) => v * cf * pu.f));
      series.push({ label: `${s.name}: P [${pu.label}]`, color: col, scale: 'P' });
      data.push(rs.bins(k, 'torque').map((v) => v * cf * tu.f));
      series.push({ label: `${s.name}: M [${tu.label}]`, color: col, scale: 'M', dash: [5, 3], width: 1.2 });
    });
    return { data, series, pu, tu };
  }, [shown, standard, powerUnit, torqueUnit]);
  return (
    <div className="panel space-y-2">
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <span className="text-sm font-semibold text-amber-300">Leistungsdiagramm / Vergleich</span>
        <select className="rounded border border-slate-600 bg-slate-800 px-1 py-0.5" value={standard} onChange={(e) => set({ standard: e.target.value as CorrectionStandard })}>
          {(Object.keys(STANDARD_NAMES) as CorrectionStandard[]).map((k) => (
            <option key={k} value={k}>
              {STANDARD_NAMES[k]}
            </option>
          ))}
        </select>
        <select className="rounded border border-slate-600 bg-slate-800 px-1 py-0.5" value={powerUnit} onChange={(e) => set({ powerUnit: e.target.value as PowerUnit })}>
          {(Object.keys(POWER_UNITS) as PowerUnit[]).map((k) => (
            <option key={k}>{k}</option>
          ))}
        </select>
        <select className="rounded border border-slate-600 bg-slate-800 px-1 py-0.5" value={torqueUnit} onChange={(e) => set({ torqueUnit: e.target.value as TorqueUnit })}>
          {(Object.keys(TORQUE_UNITS) as TorqueUnit[]).map((k) => (
            <option key={k} value={k}>
              {TORQUE_UNITS[k].label}
            </option>
          ))}
        </select>
        <Tip text="Korrigierte Werte: Leistung und Moment werden mit dem Korrekturfaktor der jeweiligen Messung (aus deren Umgebungsbedingungen) auf Normbedingungen umgerechnet. Rollenprüfstand: Motorleistung = Radleistung + Schleppleistung." />
      </div>
      {chart ? (
        <Chart
          title={`Leistung und Drehmoment (${STANDARD_NAMES[standard]})`}
          xLabel="1/min"
          data={chart.data}
          series={chart.series}
          axes={[
            { scale: 'P', label: `P [${chart.pu.label}]` },
            { scale: 'M', label: `M [${chart.tu.label}]` },
          ]}
          height={300}
        />
      ) : (
        <div className="text-xs text-slate-400">Messung durchführen oder gespeicherte Läufe auswählen.</div>
      )}
      <div className="max-h-48 overflow-y-auto">
        <table className="w-full text-xs">
          <tbody>
            {runs.map((run) => {
              const P = peaks(run.result.points, 'power');
              const cf = runCorrection(run.result, standard).cf;
              return (
                <tr key={run.id} className="border-t border-slate-800">
                  <td>
                    <input
                      type="checkbox"
                      checked={overlay.includes(run.id)}
                      onChange={(e) => set({ overlay: e.target.checked ? [...overlay, run.id] : overlay.filter((x) => x !== run.id) })}
                    />
                  </td>
                  <td className="px-1">{run.name}</td>
                  <td className="px-1 text-slate-400">{run.result.type === 'engine' ? 'Motor' : `Rolle, ${run.result.gear}. Gang`}</td>
                  <td className="px-1 font-mono">
                    {fmt(P.value * cf * POWER_UNITS[powerUnit].f)} {powerUnit} @ {fmt(P.rpm, 0)}
                  </td>
                  <td className="px-1 text-slate-500">{new Date(run.savedAt).toLocaleString('de-DE')}</td>
                  <td className="text-right">
                    <button className="text-rose-300 hover:text-rose-200" title="Lauf löschen" onClick={() => deleteRun(run.id)}>
                      ✕
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function Logger() {
  const { dynoLive: L, dynoTick } = useStore();
  const [chans, setChans] = useState<DynoChannel[]>(['rpm', 'egt', 'coolant', 'lambda']);
  const data = useMemo(() => {
    if (!L || L.t.length < 2) return null;
    return [L.t.slice(), ...chans.map((c) => L[c].slice())];
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [L, dynoTick, chans]);
  const info = (k: DynoChannel) => DYNO_CHANNELS.find((c) => c.key === k)!;
  return (
    <div className="panel space-y-2">
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <span className="text-sm font-semibold text-amber-300">Messdaten-Logger</span>
        {chans.map((c, i) => (
          <select
            key={i}
            className="rounded border border-slate-600 bg-slate-800 px-1 py-0.5"
            value={c}
            onChange={(e) => setChans(chans.map((x, k) => (k === i ? (e.target.value as DynoChannel) : x)))}
          >
            {DYNO_CHANNELS.filter((d) => d.key !== 't').map((d) => (
              <option key={d.key} value={d.key}>
                {d.label} [{d.unit}]
              </option>
            ))}
          </select>
        ))}
        {L && (
          <button className="btn" onClick={() => download('logger.csv', loggerToCsv(L), 'text/csv')}>
            CSV ({L.t.length} Zeilen × {DYNO_CHANNELS.length} Kanäle)
          </button>
        )}
      </div>
      {data ? (
        <Chart
          title="Kanäle über der Zeit (je Kanal eigene Skala)"
          xLabel="s"
          data={data}
          series={chans.map((c, i) => ({ label: `${info(c).label} [${info(c).unit}]`, color: RUN_COLORS[i], scale: `s${i}` }))}
          axes={chans.map((c, i) => ({ scale: `s${i}`, label: info(c).unit, side: (i % 2 === 0 ? 3 : 1) as 1 | 3 }))}
          height={260}
        />
      ) : (
        <div className="text-xs text-slate-400">Der Logger zeichnet während jeder Messung alle Kanäle je Arbeitsspiel auf.</div>
      )}
    </div>
  );
}

export function DynoView() {
  const { dynoRunning, dynoStatus, dynoResult, busy, standard, dyno } = useStore();
  const [name, setName] = useState('');
  const [report, setReport] = useState(false);
  useEffect(() => {
    loadRuns();
  }, []);
  return (
    <div className="grid grid-cols-1 gap-3 p-3 xl:grid-cols-[360px_minmax(0,1fr)]">
      <div className="panel h-fit">
        <Setup />
      </div>
      <div className="min-w-0 space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          <button className="btn-primary" disabled={dynoRunning || busy} onClick={() => startDyno()}>
            ▶ Messung starten
          </button>
          <button className="rounded bg-red-600 px-3 py-1 text-sm font-semibold text-white hover:bg-red-500 disabled:opacity-40" disabled={!dynoRunning} onClick={() => stopDyno()}>
            ■ {dyno.test.mode === 'manual' ? 'Beenden' : 'Not-Aus'}
          </button>
          <div className="h-2 w-48 overflow-hidden rounded bg-slate-800">
            <div className="h-full bg-amber-400 transition-all" style={{ width: `${dynoStatus.fraction * 100}%` }} />
          </div>
          <span className="text-xs text-slate-400">{dynoStatus.message}</span>
          <button className="btn ml-auto" onClick={() => openSecondScreen()} title="Dashboard in einem eigenen Fenster für den zweiten Monitor öffnen (läuft live mit)">
            🖥 Zweiter Bildschirm
          </button>
        </div>
        <div className="panel">
          <WarningLamps />
        </div>
        <div className="panel">
          <Instruments />
        </div>
        <div className="grid gap-3 lg:grid-cols-2">
          <div className="panel">
            <EnduranceCountdown />
          </div>
          <div className="panel">
            <OilWearPanel />
          </div>
        </div>
        <div className="panel">
          <AdvisorPanel />
        </div>
        <LiveCharts />
        {dynoResult && !dynoRunning && (
          <div className="panel space-y-2">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-sm font-semibold text-amber-300">Ergebnis</span>
              <input className="w-64 rounded border border-slate-600 bg-slate-800 px-1 py-0.5 text-xs" placeholder="Name des Laufs" value={name} onChange={(e) => setName(e.target.value)} />
              <button className="btn" onClick={() => saveRun(name).then(() => setName(''))}>
                Lauf speichern
              </button>
              <button className="btn" onClick={() => download('leistungskurve.csv', pointsToCsv(dynoResult, standard), 'text/csv')}>
                Kurve als CSV
              </button>
              <button className="btn" onClick={() => setReport(true)} data-testid="report-open" title="Prüfbericht mit Vorlagen und wählbaren Abschnitten als PDF">
                📄 Prüfbericht (PDF)
              </button>
            </div>
            {report && <ReportDialog onClose={() => setReport(false)} />}
            {dynoResult.road && <RoadResult r={dynoResult.road} wall={dynoResult.wallSeconds} />}
            {dynoResult.mode !== 'mapgrid' && dynoResult.mode !== 'road' && <ResultTable r={dynoResult} />}
            <GridTable r={dynoResult} />
            <MaxTable r={dynoResult} />
          </div>
        )}
        {dyno.damage && <PostMortem />}
        <Overlay />
        <Logger />
      </div>
    </div>
  );
}
