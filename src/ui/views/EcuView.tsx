import { useEffect, useMemo, useRef, useState } from 'react';
import { useStore } from '../../state/store';
import { MapEditor } from '../components/MapEditor';
import { Tip } from '../components/Tip';
import { CUT_MODE_NAMES, FUEL_MODE_NAMES, TABLE_GROUPS, type CutMode, type EcuConfig, type FuelMode } from '../../physics/ecu/config';
import type { AxisInputs } from '../../physics/ecu/tables';
import type { EcuLive } from '../../physics/dyno/dynoSim';
import {
  activeFuelTable,
  adoptRunLtft,
  adoptRunTuned,
  commitTable,
  deleteEcu,
  ecuFromEngine,
  exportEcu,
  foldLtft,
  importEcu,
  loadEcu,
  loadSavedEcus,
  redoTable,
  resetEcu,
  saveEcu,
  setEcu,
  storeB,
  swapAB,
  undoTable,
} from '../ecuActions';

/** operating point of the ECU for the live cursor in the maps */
function liveAxisInputs(l: EcuLive | null): AxisInputs | null {
  if (!l) return null;
  const s = l.sensors;
  return {
    rpm: s.rpm,
    map: s.map,
    tps: s.tps,
    pedal: s.pedal,
    clt: s.clt,
    iat: s.iat,
    vbat: s.vbat,
    baro: s.baro,
    mafVolt: s.mafVolt,
    airflow: l.info.airflow,
    load: l.info.load,
    tpsDot: l.info.tpsDot,
  };
}

export function EcuView() {
  const { ecu, ecuTable, ecuB, ecuUndo, ecuRedo, ecuLive, ecuSaved, dynoResult, set } = useStore();
  const table = ecu.tables[ecuTable];
  const compare = ecuB ? ecuB.tables[ecuTable] : null;
  const live = useMemo(() => liveAxisInputs(ecuLive), [ecuLive]);
  const fuelTable = activeFuelTable(ecu);
  const [saveName, setSaveName] = useState('');
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    void loadSavedEcus();
  }, []);

  // global undo / redo of the map editor
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey)) return;
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      const k = e.key.toLowerCase();
      if (k === 'z' && !e.shiftKey) {
        e.preventDefault();
        undoTable();
      } else if (k === 'y' || (k === 'z' && e.shiftKey)) {
        e.preventDefault();
        redoTable();
      }
    };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, []);

  const runEcu = dynoResult?.ecu ?? null;
  const ltftUsed = ecu.tables.ltft.z.some((v) => Math.abs(v) > 0.05);

  return (
    <div className="flex min-h-0 flex-col md:h-full md:flex-row">
      {/* table list */}
      <aside className="max-h-56 shrink-0 overflow-y-auto border-b border-slate-800 bg-slate-900/50 p-2 text-sm md:max-h-none md:w-52 md:border-b-0 md:border-r">
        <label className="mb-2 block text-xs text-slate-400">
          Lastererfassung
          <select
            className="mt-1 w-full rounded border border-slate-600 bg-slate-800 px-1 py-1 text-slate-100"
            value={ecu.fuelMode}
            onChange={(e) => setEcu('fuelMode', e.target.value as FuelMode)}
            data-testid="fuel-mode"
          >
            {(Object.keys(FUEL_MODE_NAMES) as FuelMode[]).map((m) => (
              <option key={m} value={m}>
                {FUEL_MODE_NAMES[m]}
              </option>
            ))}
          </select>
        </label>
        {TABLE_GROUPS.map((g) => (
          <div key={g.title} className="mb-2">
            <div className="mb-0.5 text-[11px] uppercase tracking-wide text-slate-500">{g.title}</div>
            {g.ids.map((id) => (
              <button
                key={id}
                onClick={() => set({ ecuTable: id })}
                className={`block w-full rounded px-2 py-0.5 text-left text-xs ${ecuTable === id ? 'bg-amber-500 text-slate-950' : 'text-slate-300 hover:bg-slate-800'}`}
              >
                {ecu.tables[id].name}
                {id === fuelTable && <span className="ml-1 text-[10px] text-emerald-400">aktiv</span>}
                {ecuB && JSON.stringify(ecuB.tables[id].z) !== JSON.stringify(ecu.tables[id].z) && <span className="ml-1 text-[10px] text-amber-300">≠B</span>}
              </button>
            ))}
          </div>
        ))}
      </aside>

      {/* editor */}
      <section className="min-w-0 flex-1 overflow-y-auto p-2 md:p-4">
        <div className="mb-3 flex flex-wrap items-center gap-2 text-xs">
          <span className="text-sm font-semibold text-slate-100">{ecu.name}</span>
          <Bt onClick={undoTable} disabled={!ecuUndo.length} title="Rückgängig (Strg+Z)">
            ↶ Rückgängig
          </Bt>
          <Bt onClick={redoTable} disabled={!ecuRedo.length} title="Wiederholen (Strg+Y)">
            ↷ Wiederholen
          </Bt>
          <span className="mx-1 h-4 w-px bg-slate-700" />
          <Bt onClick={storeB} title="aktuelle Abstimmung als Vergleichsstand B merken">
            als B merken
          </Bt>
          <Bt onClick={swapAB} disabled={!ecuB} title="aktive Abstimmung (A) und B tauschen">
            A ⇄ B
          </Bt>
          {ecuB && (
            <Bt onClick={() => set({ ecuB: null })} title="Vergleichsstand verwerfen">
              B verwerfen
            </Bt>
          )}
          <span className="mx-1 h-4 w-px bg-slate-700" />
          <Bt onClick={exportEcu} title="Abstimmung als JSON-Datei speichern">
            Export JSON
          </Bt>
          <Bt onClick={() => fileRef.current?.click()} title="Abstimmung aus JSON-Datei laden">
            Import JSON
          </Bt>
          <input
            ref={fileRef}
            type="file"
            accept="application/json,.json"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void importEcu(f);
              e.target.value = '';
            }}
          />
          <Bt onClick={ecuFromEngine} title="Hubraum, Zylinderzahl, Kraftstoff und Ventilgröße aus dem Motor-Builder übernehmen">
            Motordaten übernehmen
          </Bt>
          <Bt
            onClick={() => {
              if (confirm('Basisabstimmung laden? Ungespeicherte Änderungen gehen verloren.')) resetEcu();
            }}
            title="Basisabstimmung des Standardmotors laden"
          >
            Basisabstimmung
          </Bt>
        </div>

        <div className="mb-2 flex items-baseline gap-2">
          <h2 className="text-base font-semibold text-amber-300">{table.name}</h2>
          <span className="text-xs text-slate-400">[{table.unit}]</span>
          <Tip text={table.help} />
          {ecuTable === fuelTable && <span className="rounded bg-emerald-900/60 px-1.5 text-[11px] text-emerald-300">aktive Füllungstabelle</span>}
        </div>
        <MapEditor key={ecuTable} table={table} compare={compare} live={live} onChange={(t) => commitTable(ecuTable, t)} />

        {(ltftUsed || runEcu) && (
          <div className="mt-4 rounded border border-slate-800 bg-slate-900/60 p-3 text-xs">
            <div className="mb-2 font-semibold text-slate-200">Abstimmung aus Messungen</div>
            <div className="flex flex-wrap gap-2">
              {ltftUsed && (
                <Bt onClick={foldLtft} title="gelernte Langzeitadaption in die aktive Füllungstabelle einrechnen und die Adaption löschen">
                  LTFT in {ecu.tables[fuelTable].name} übernehmen
                </Bt>
              )}
              {runEcu && (
                <Bt onClick={adoptRunLtft} title="die im letzten Prüfstandslauf gelernte Adaption übernehmen">
                  LTFT aus letztem Lauf übernehmen
                </Bt>
              )}
              {runEcu?.tuned && runEcu.tunedId && (
                <Bt onClick={adoptRunTuned} title="die beim Kennfeld-Abfahren korrigierte Füllungstabelle übernehmen">
                  Autotune-Ergebnis übernehmen ({ecu.tables[runEcu.tunedId].name}, {runEcu.hits?.filter((h) => h > 0).length ?? 0} Stützstellen)
                </Bt>
              )}
            </div>
          </div>
        )}

        <div className="mt-4 rounded border border-slate-800 bg-slate-900/60 p-3 text-xs">
          <div className="mb-2 font-semibold text-slate-200">Gespeicherte Abstimmungen</div>
          <div className="mb-2 flex gap-2">
            <input
              className="w-64 rounded border border-slate-600 bg-slate-800 px-1 py-0.5"
              placeholder={ecu.name}
              value={saveName}
              onChange={(e) => setSaveName(e.target.value)}
            />
            <Bt onClick={() => void saveEcu(saveName)}>Speichern</Bt>
          </div>
          {ecuSaved.length === 0 && <div className="text-slate-500">keine</div>}
          {ecuSaved.map((e) => (
            <div key={e.name} className="flex items-center gap-2 py-0.5">
              <span className="w-64 truncate text-slate-200">{e.name}</span>
              <span className="text-slate-500">{new Date(e.savedAt).toLocaleString('de-DE')}</span>
              <Bt onClick={() => loadEcu(e.name)}>laden</Bt>
              <Bt
                onClick={() => {
                  const st = useStore.getState();
                  const found = st.ecuSaved.find((x) => x.name === e.name);
                  if (found) st.set({ ecuB: found.ecu });
                }}
              >
                als B
              </Bt>
              <Bt onClick={() => void deleteEcu(e.name)}>löschen</Bt>
            </div>
          ))}
        </div>
      </section>

      {/* live + settings */}
      <aside className="shrink-0 overflow-y-auto border-t border-slate-800 md:w-80 md:border-l md:border-t-0 bg-slate-900/50 p-3 text-xs">
        <LivePanel />
        <EcuSettings ecu={ecu} />
      </aside>
    </div>
  );
}

function Bt({ children, onClick, disabled, title }: { children: React.ReactNode; onClick: () => void; disabled?: boolean; title?: string }) {
  return (
    <button
      className="rounded border border-slate-700 bg-slate-800 px-2 py-0.5 text-slate-200 hover:border-amber-500 disabled:opacity-40 disabled:hover:border-slate-700"
      onClick={onClick}
      disabled={disabled}
      title={title}
    >
      {children}
    </button>
  );
}

/* ------------------------------------------------------------------ */
/* live corrections: what did the ECU do and why                       */

function Row({ k, v, why }: { k: string; v: string; why?: string }) {
  return (
    <div className="flex justify-between gap-2 border-b border-slate-800/70 py-0.5">
      <span className="text-slate-400">{k}</span>
      <span className="text-right font-mono text-slate-100" title={why}>
        {v}
      </span>
    </div>
  );
}

const sgn = (v: number, d = 1) => `${v >= 0 ? '+' : ''}${v.toFixed(d)}`;

function LivePanel() {
  const l = useStore((s) => s.ecuLive);
  const running = useStore((s) => s.dynoRunning);
  if (!l)
    return (
      <div className="mb-4 rounded border border-slate-800 p-2 text-slate-400">
        <div className="mb-1 font-semibold text-slate-200">Live: Was macht die ECU – und warum?</div>
        Prüfstandslauf mit eingeschalteter ECU starten (Reiter Prüfstand → „ECU steuert Motor“), dann erscheinen hier alle Eingänge, Korrekturen und Ausgänge.
      </div>
    );
  const i = l.info;
  const s = l.sensors;
  const sparkSum = i.sparkIat + i.sparkClt + i.sparkIdle + i.sparkLimiter + (i.sparkTorque ?? 0);
  return (
    <div className="mb-4 rounded border border-emerald-900 bg-emerald-950/20 p-2" data-testid="ecu-live">
      <div className="mb-1 font-semibold text-emerald-300">Live: Was macht die ECU – und warum? {running ? '' : '(letzter Stand)'}</div>
      <div className="mb-1 mt-2 text-[11px] uppercase text-slate-500">Sensoren</div>
      <Row k="Drehzahl" v={`${s.rpm.toFixed(0)} 1/min`} />
      <Row k="Saugrohrdruck / Baro" v={`${s.map.toFixed(1)} / ${s.baro.toFixed(1)} kPa`} />
      <Row k="Drosselklappe / Pedal" v={`${s.tps.toFixed(1)} / ${s.pedal.toFixed(0)} %`} />
      <Row k="LMM-Spannung" v={`${s.mafVolt.toFixed(2)} V`} />
      <Row k="Ansaugluft / Kühlmittel" v={`${s.iat.toFixed(0)} / ${s.clt.toFixed(0)} °C`} />
      <Row k="Lambda (Breitband)" v={s.lambda.toFixed(3)} />
      <Row k="Batterie" v={`${s.vbat.toFixed(1)} V`} />

      <div className="mb-1 mt-2 text-[11px] uppercase text-slate-500">Luft & Kraftstoff</div>
      <Row k="Luftmasse (Modell)" v={`${i.airMass.toFixed(0)} mg/Zyl`} why={`VE ${i.ve.toFixed(1)} %, Ladungstemperatur ${i.chargeTemp.toFixed(0)} °C, ${i.airflow.toFixed(1)} kg/h`} />
      <Row k="VE / rel. Füllung" v={`${i.ve.toFixed(1)} / ${i.load.toFixed(0)} %`} />
      <Row k="Ladungstemperatur" v={`${i.chargeTemp.toFixed(0)} °C`} />
      <Row k="Lambda-Soll" v={i.lambdaTarget.toFixed(3)} />
      <Row k="Warmlauf" v={`${i.warmup.toFixed(0)} %`} why="Faktor aus Kennlinie Warmlauf über Kühlmitteltemperatur" />
      <Row k="Nachstart" v={`${sgn(i.afterStart)} %`} />
      <Row k="Beschleunigung" v={`${sgn(i.accel)} %`} why={`DK-Gradient ${i.tpsDot.toFixed(0)} %/s`} />
      <Row k="Höhenkorrektur" v={`${i.baroCorr.toFixed(1)} %`} />
      <Row k={`Lambdaregelung ${i.closedLoop ? '(aktiv)' : '(aus)'}`} v={`STFT ${sgn(i.stft)} %`} />
      <Row k="Adaption" v={`LTFT ${sgn(i.ltft)} %`} />
      <Row k="Kraftstoff Soll / Befehl" v={`${i.fuelDesired.toFixed(1)} / ${i.fuelInjected.toFixed(1)} mg`} why={`Wandfilm-Schätzung ${i.filmEstimate.toFixed(1)} mg`} />
      <Row k="Einspritzzeit (inkl. Totzeit)" v={`${i.pw.toFixed(2)} ms`} why={`Totzeit ${i.deadTime.toFixed(2)} ms`} />
      <Row k="Tastverhältnis" v={`${i.duty.toFixed(0)} %${i.injectorLimit ? ' – BEGRENZT!' : ''}`} />
      <Row k="Einspritzende" v={`${i.eoi.toFixed(0)} °KW v.OT`} />

      <div className="mb-1 mt-2 text-[11px] uppercase text-slate-500">Zündung</div>
      <Row k="Basis (Kennfeld)" v={`${i.sparkBase.toFixed(1)} °`} />
      <Row k="Ansaugluftkorrektur" v={`${sgn(i.sparkIat)} °`} />
      <Row k="Kühlmittelkorrektur" v={`${sgn(i.sparkClt)} °`} />
      <Row k="Leerlaufregelung" v={`${sgn(i.sparkIdle)} °`} />
      <Row k="Begrenzer" v={`${sgn(i.sparkLimiter)} °`} />
      {i.torqueMode && <Row k="Momenteneingriff" v={`${sgn(i.sparkTorque)} °`} why={`Zündwirkungsgrad ${i.sparkEff.toFixed(2)}`} />}
      <Row k="Ergebnis" v={`${i.spark.toFixed(1)} ° v.OT (Σ Korr. ${sgn(sparkSum)} °)`} />

      <div className="mb-1 mt-2 text-[11px] uppercase text-slate-500">Funktionen</div>
      <Row k="Start" v={i.cranking ? 'Anlassen' : 'läuft'} />
      <Row k="Leerlaufregelung" v={i.idleActive ? `aktiv, Soll ${i.idleTarget.toFixed(0)} 1/min` : 'aus'} />
      <Row k="DK-Soll / Leerlaufanteil" v={`${i.throttleTarget.toFixed(1)} / ${i.idleThrottle.toFixed(2)} %`} />
      <Row k="Schubabschaltung" v={i.overrunCut ? 'AKTIV' : 'aus'} />
      <Row k="Begrenzer" v={i.limiter === 'aus' ? 'aus' : `${i.limiter} (${(i.cut * 100).toFixed(0)} % abgeschaltet)`} />
      {i.torqueMode && (
        <Row
          k="Momentenstruktur"
          v={`Wunsch ${i.torqueDemand.toFixed(0)} % / Ist ${i.torqueActual.toFixed(0)} %`}
          why={`Füllung Soll ${Number.isFinite(i.loadTarget) ? i.loadTarget.toFixed(0) : '–'} / Ist ${i.loadRel.toFixed(0)} %, Reserve ${i.torqueReserve.toFixed(0)} %, Zündwirkungsgrad ${i.sparkEff.toFixed(2)} (${sgn(i.sparkTorque)} °)`}
        />
      )}
      <Row k="Nockenwellen Ein/Aus" v={`${i.vvtIntake.toFixed(0)} / ${i.vvtExhaust.toFixed(0)} °KW`} />
      <Row k="Lüfter" v={i.fan ? 'EIN' : 'aus'} />
      {Number.isFinite(i.boostTarget) && (
        <>
          <div className="mb-1 mt-2 text-[11px] uppercase text-slate-500">Aufladung</div>
          <Row k="Ladedruck Soll / Ist" v={`${i.boostTarget.toFixed(0)} / ${s.map.toFixed(0)} kPa`} why={`Regelabweichung ${sgn(i.boostError)} kPa`} />
          <Row k="PID-Anteile P / I / D" v={`${sgn(i.boostP)} / ${sgn(i.boostI)} / ${sgn(i.boostD)} %`} />
          <Row k="WG-Tastverhältnis / VTG" v={`${i.wgDuty.toFixed(0)} % / ${i.vtgPos.toFixed(0)} % offen`} />
          <Row k="Überladedruck-Schutz" v={i.overboost ? 'ABSCHALTUNG' : 'aus'} />
          <Row k="Anti-Lag / Register" v={`${i.antiLag ? 'AKTIV' : 'aus'} / ${i.seqOpen ? '2 Lader' : '1 Lader'}`} />
        </>
      )}
      <div className="mb-1 mt-2 text-[11px] uppercase text-slate-500">Klopfregelung</div>
      <Row k="Klopfsignal je Zyl. [bar]" v={i.knockSignal.map((x) => x.toFixed(2)).join(' / ')} />
      <Row k="Rücknahme je Zyl. [°]" v={i.knockRetard.map((x) => x.toFixed(1)).join(' / ')} />
      <Row k="Zündung je Zylinder" v={l.spark.map((x) => x.toFixed(0)).join(' / ')} />
      <Row k="Einspritzzeit je Zyl. [ms]" v={l.pw.map((x) => x.toFixed(1)).join(' / ')} />
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* settings                                                            */

type NumField<S> = { k: keyof S & string; label: string; unit?: string; step?: number; tip?: string; kind?: 'num' };
type BoolField<S> = { k: keyof S & string; label: string; tip?: string; kind: 'bool' };
type CutField<S> = { k: keyof S & string; label: string; tip?: string; kind: 'cut' };
type RegField<S> = { k: keyof S & string; label: string; tip?: string; kind: 'reg' };
type ActField<S> = { k: keyof S & string; label: string; tip?: string; kind: 'act' };
type Field<S> = NumField<S> | BoolField<S> | CutField<S> | RegField<S> | ActField<S>;

interface Section<K extends keyof EcuConfig> {
  key: K;
  title: string;
  fields: Field<EcuConfig[K]>[];
}

const SECTIONS: Section<keyof EcuConfig>[] = [
  {
    key: 'engine',
    title: 'Motordaten in der ECU',
    fields: [
      { k: 'cylDisplacement', label: 'Hubraum je Zylinder', unit: 'cm³', step: 0.1 },
      { k: 'nCyl', label: 'Zylinderzahl', unit: '', step: 1 },
      { k: 'afrStoich', label: 'stöchiometrisches AFR', unit: '', step: 0.01, tip: 'Luftbedarf des eingestellten Kraftstoffs. Falsch eingestellt → Gemisch weicht vom Lambda-Soll ab.' },
      { k: 'fuelDensity', label: 'Kraftstoffdichte', unit: 'kg/m³', step: 1 },
      { k: 'boosted', label: 'aufgeladener Motor', kind: 'bool', tip: 'Schaltet Ladedruckregelung und Überladedruckschutz frei.' },
    ] as Field<unknown>[],
  },
  {
    key: 'injector',
    title: 'Einspritzventile',
    fields: [
      { k: 'flowCcMin', label: 'Durchfluss', unit: 'cm³/min', step: 1, tip: 'Nenndurchfluss beim Bezugsdruck. Abweichung zur Hardware (Motor-Builder) erzeugt einen proportionalen Gemischfehler.' },
      { k: 'refPressure', label: 'Bezugsdruck', unit: 'kPa', step: 1 },
      { k: 'regulator', label: 'Druckregler', kind: 'reg', tip: 'Saugrohrreferenziert: Differenzdruck am Ventil konstant. Rücklauffrei: Raildruck konstant gegen Umgebung, der Differenzdruck steigt bei Unterdruck im Saugrohr – ohne Kompensation läuft der Motor im Teillastbereich fett.' },
      { k: 'fuelPressure', label: 'Systemdruck', unit: 'kPa', step: 1 },
      { k: 'pressureComp', label: 'Differenzdruck-Kompensation', kind: 'bool', tip: 'Durchfluss mit √(Δp/Δp_ref) korrigieren (nötig bei rücklauffreien Systemen).' },
    ] as Field<unknown>[],
  },
  {
    key: 'closedLoop',
    title: 'Lambdaregelung',
    fields: [
      { k: 'enabled', label: 'aktiv', kind: 'bool' },
      { k: 'cltMin', label: 'ab Kühlmittel', unit: '°C' },
      { k: 'rpmMin', label: 'Drehzahl min', unit: '1/min' },
      { k: 'rpmMax', label: 'Drehzahl max', unit: '1/min' },
      { k: 'mapMax', label: 'Saugrohrdruck max', unit: 'kPa', tip: 'Oberhalb (Volllastanreicherung) läuft die ECU gesteuert.' },
      { k: 'delay', label: 'Freigabe nach Start', unit: 's' },
      { k: 'kp', label: 'P-Anteil', unit: '%/%', step: 0.01 },
      { k: 'ki', label: 'I-Anteil', unit: '%/(%·s)', step: 0.01 },
      { k: 'limit', label: 'Regelgrenze', unit: '%' },
      { k: 'ltft', label: 'Adaption (LTFT) lernen', kind: 'bool' },
      { k: 'ltftRate', label: 'Lernrate', unit: '1/s', step: 0.01 },
      { k: 'ltftLimit', label: 'Adaptionsgrenze', unit: '%' },
    ] as Field<unknown>[],
  },
  {
    key: 'accel',
    title: 'Beschleunigungsanreicherung',
    fields: [
      { k: 'enabled', label: 'aktiv', kind: 'bool' },
      { k: 'tpsDotMin', label: 'Schwelle DK-Gradient', unit: '%/s' },
      { k: 'decay', label: 'Abklingzeit', unit: 's', step: 0.01 },
      { k: 'decelPercent', label: 'Abmagerung bei Gaswegnahme', unit: '%' },
      { k: 'wallFilm', label: 'Wandfilm-Kompensation (x-τ)', kind: 'bool', tip: 'Modellbasierte Übergangskompensation nach Aquino statt (zusätzlich zu) der Gradienten-Anreicherung.' },
    ] as Field<unknown>[],
  },
  {
    key: 'idle',
    title: 'Leerlaufregelung',
    fields: [
      { k: 'enabled', label: 'aktiv', kind: 'bool' },
      { k: 'pedalMax', label: 'nur bis Pedal', unit: '%' },
      { k: 'kp', label: 'DK P-Anteil', unit: '%/100 1/min', step: 0.01 },
      { k: 'ki', label: 'DK I-Anteil', unit: '%/(100 1/min·s)', step: 0.01 },
      { k: 'kd', label: 'Dashpot (D-Anteil)', unit: '%/(100 1/min/s)', step: 0.05 },
      { k: 'iMin', label: 'I-Anteil min', unit: '%', step: 0.1 },
      { k: 'iMax', label: 'I-Anteil max', unit: '%', step: 0.1 },
      { k: 'sparkControl', label: 'Zündwinkel-Regelung', kind: 'bool' },
      { k: 'sparkKp', label: 'Zündung P-Anteil', unit: '°/100 1/min', step: 0.1 },
      { k: 'sparkMin', label: 'Zündeingriff min', unit: '°' },
      { k: 'sparkMax', label: 'Zündeingriff max', unit: '°' },
      { k: 'minOpen', label: 'Mindestöffnung', unit: '% der Grundöffnung' },
      { k: 'window', label: 'Regelfenster über Soll', unit: '1/min' },
    ] as Field<unknown>[],
  },
  {
    key: 'overrun',
    title: 'Schubabschaltung',
    fields: [
      { k: 'enabled', label: 'aktiv', kind: 'bool' },
      { k: 'rpmCut', label: 'Abschalten über', unit: '1/min' },
      { k: 'rpmResume', label: 'Wiedereinsetzen unter', unit: '1/min' },
      { k: 'delay', label: 'Verzögerung', unit: 's', step: 0.1 },
      { k: 'cltMin', label: 'ab Kühlmittel', unit: '°C' },
    ] as Field<unknown>[],
  },
  {
    key: 'limiter',
    title: 'Drehzahlbegrenzer',
    fields: [
      { k: 'mode', label: 'Art', kind: 'cut' },
      { k: 'soft', label: 'weich ab', unit: '1/min' },
      { k: 'hard', label: 'hart bei', unit: '1/min' },
      { k: 'softRetard', label: 'Spätverstellung weich', unit: '°' },
    ] as Field<unknown>[],
  },
  {
    key: 'launch',
    title: 'Launch Control',
    fields: [
      { k: 'enabled', label: 'aktiv', kind: 'bool' },
      { k: 'rpm', label: 'Startdrehzahl', unit: '1/min' },
      { k: 'retard', label: 'Spätverstellung', unit: '°' },
      { k: 'maxSpeed', label: 'nur unter', unit: 'km/h' },
      { k: 'mode', label: 'Art', kind: 'cut' },
    ] as Field<unknown>[],
  },
  {
    key: 'flatShift',
    title: 'Flat Shift',
    fields: [
      { k: 'enabled', label: 'aktiv', kind: 'bool' },
      { k: 'tpsMin', label: 'ab Drosselklappe', unit: '%' },
      { k: 'retard', label: 'Spätverstellung', unit: '°' },
      { k: 'mode', label: 'Art', kind: 'cut' },
    ] as Field<unknown>[],
  },
  {
    key: 'cranking',
    title: 'Start',
    fields: [
      { k: 'rpmMax', label: 'Startphase bis', unit: '1/min' },
      { k: 'spark', label: 'Startzündwinkel', unit: '°' },
    ] as Field<unknown>[],
  },
  {
    key: 'fan',
    title: 'Kühlerlüfter',
    fields: [
      { k: 'on', label: 'ein bei', unit: '°C' },
      { k: 'off', label: 'aus bei', unit: '°C' },
    ] as Field<unknown>[],
  },
  {
    key: 'boost',
    title: 'Ladedruckregelung',
    fields: [
      { k: 'enabled', label: 'aktiv', kind: 'bool', tip: 'Aus: Wastegate nur über die Feder (Grundladedruck), VTG offen.' },
      { k: 'actuator', label: 'Steller', kind: 'act' },
      { k: 'kp', label: 'P-Anteil', unit: '%/kPa', step: 0.01, tip: 'Stellgröße = Vorsteuerung (Kennfeld) + P·e + I·∫e + D·de/dt, e = Soll − Ist [kPa].' },
      { k: 'ki', label: 'I-Anteil', unit: '%/(kPa·s)', step: 0.01, tip: 'Zu groß: Überschwingen und Pendeln (der Turbo reagiert mit der Läuferträgheit verzögert).' },
      { k: 'kd', label: 'D-Anteil', unit: '%·s/kPa', step: 0.005, tip: 'Dämpft das Überschwingen beim Ladedruckaufbau.' },
      { k: 'iLimit', label: 'I-Anteil Grenze', unit: '%' },
      { k: 'overboost', label: 'Überladedruck-Abschaltung ab Soll +', unit: 'kPa', tip: 'Kraftstoffabschaltung aller Zylinder (Bauteilschutz), Wiedereinsetzen 10 kPa darunter.' },
      { k: 'sequentialRpm', label: 'Register: 2. Lader ab', unit: '1/min', tip: 'Registeraufladung: Schaltventile öffnen über dieser Drehzahl (200 1/min Hysterese).' },
      { k: 'clutchOffRpm', label: 'Compound: Kupplung aus ab', unit: '1/min' },
      { k: 'bypassTps', label: 'Kompressor-Bypass zu ab DK', unit: '%', tip: 'Unterhalb ist die Bypassklappe teilweise offen (Teillast: Kompressor fördert im Kreis).' },
    ] as Field<unknown>[],
  },
  {
    key: 'knock',
    title: 'Klopfregelung',
    fields: [
      { k: 'enabled', label: 'aktiv', kind: 'bool' },
      { k: 'threshold', label: 'Erkennungsschwelle', unit: 'bar', step: 0.05, tip: 'Signal des Klopfsensors (Bandpass-Amplitude) über dem drehzahlabhängigen Grundgeräusch. Zu niedrig: Fehlerkennung durch Ventilgeräusche bei hoher Drehzahl. Zu hoch: Klopfen bleibt unerkannt.' },
      { k: 'retardStep', label: 'Rücknahme je Klopfereignis', unit: '°', step: 0.1 },
      { k: 'maxRetard', label: 'max. Rücknahme', unit: '°', step: 0.5 },
      { k: 'recoveryRate', label: 'Rückregelung', unit: '°/s', step: 0.1, tip: 'Geschwindigkeit, mit der die Zündung ohne Klopfen wieder vorgestellt wird.' },
    ] as Field<unknown>[],
  },
  {
    key: 'antiLag',
    title: 'Anti-Lag',
    fields: [
      { k: 'enabled', label: 'aktiv', kind: 'bool', tip: 'Fuß vom Gas über der Mindestdrehzahl: Zündung weit nach OT, Drosselklappe offen, fettes Gemisch, Wastegate zu. Die Nachverbrennung im Krümmer hält den Turbo auf Drehzahl – hohe Abgastemperatur, Belastung von Krümmer, Turbine und Auslassventilen!' },
      { k: 'rpmMin', label: 'ab Drehzahl', unit: '1/min' },
      { k: 'pedalMax', label: 'bis Pedal', unit: '%' },
      { k: 'spark', label: 'Zündwinkel', unit: '° v.OT', tip: 'Negativ = nach OT.' },
      { k: 'throttle', label: 'Drosselklappe', unit: '%' },
      { k: 'lambda', label: 'Lambda', unit: '', step: 0.01 },
    ] as Field<unknown>[],
  },
  {
    key: 'torque',
    title: 'Momentenstruktur (OEM)',
    fields: [
      {
        k: 'enabled',
        label: 'aktiv',
        kind: 'bool',
        tip: 'Momentenbasierte Motorsteuerung wie in Serien-Steuergeräten (Bosch ME7): Fahrpedal → Wunschmoment (Kennfeld „Fahrerwunsch-Moment“), Luftpfad stellt die Füllung, Zündpfad nimmt Überschuss sofort weg (Gaswegnehmen, Momentenbegrenzung, Reserve).',
      },
      { k: 'reserve', label: 'Momentenreserve unter Last', unit: '%', step: 1, tip: 'Mehr Füllung, Zündung um denselben Anteil zurückgenommen: Das Moment kann ohne Verzögerung des Saugrohrs erhöht werden (z. B. Katheizen, Klimakompressor).' },
      { k: 'reserveIdle', label: 'Momentenreserve Leerlauf', unit: '%', step: 1, tip: 'Spätzündung im Leerlauf; die Leerlaufregelung öffnet die Drosselklappe dafür von selbst. Gibt der Zünd-Leerlaufregelung Spielraum nach früh.' },
      { k: 'limit', label: 'Momentenbegrenzung', unit: '% Volllast', step: 1, tip: 'Bauteilschutz (Getriebe, Kupplung): Der Fahrerwunsch wird hierauf begrenzt.' },
      { k: 'effMin', label: 'min. Zündwirkungsgrad', unit: '', step: 0.05, tip: 'Grenze des schnellen Pfads. η = 1 − 4,5·10⁻⁴·Δ² (Δ = Spätverstellung in °): 0,6 ≙ 30° spät.' },
      { k: 'kp', label: 'Luftpfad P-Anteil', unit: '% DK/% Füllung', step: 0.01 },
      { k: 'ki', label: 'Luftpfad Adaption', unit: '%/(%·s)', step: 0.5, tip: 'Die Vorsteuerung DK = g · Füllung · Drehzahl passt g mit dieser Rate an.' },
    ] as Field<unknown>[],
  },
  { key: 'vvt', title: 'Nockenwellenverstellung', fields: [{ k: 'enabled', label: 'aktiv', kind: 'bool' }] as Field<unknown>[] },
  {
    key: 'chargeTemp',
    title: 'Ladungstemperatur-Modell',
    fields: [{ k: 'enabled', label: 'Mischung IAT/CLT über Luftmasse', kind: 'bool', tip: 'Ohne Modell rechnet die ECU mit der Ansauglufttemperatur.' }] as Field<unknown>[],
  },
];

function EcuSettings({ ecu }: { ecu: EcuConfig }) {
  const [open, setOpen] = useState<string | null>('closedLoop');
  return (
    <div>
      <div className="mb-1 font-semibold text-slate-200">Einstellungen</div>
      <label className="mb-2 flex items-center justify-between gap-2">
        <span className="text-slate-300">Name</span>
        <input className="w-44 rounded border border-slate-600 bg-slate-800 px-1 py-0.5" value={ecu.name} onChange={(e) => setEcu('name', e.target.value)} />
      </label>
      {SECTIONS.map((sec) => {
        const obj = ecu[sec.key] as unknown as Record<string, unknown>;
        const isOpen = open === sec.key;
        return (
          <div key={sec.key} className="mb-1 rounded border border-slate-800">
            <button className="flex w-full justify-between px-2 py-1 text-left text-slate-200 hover:bg-slate-800" onClick={() => setOpen(isOpen ? null : sec.key)}>
              {sec.title}
              <span className="text-slate-500">{isOpen ? '▾' : '▸'}</span>
            </button>
            {isOpen && (
              <div className="px-2 pb-2">
                {sec.fields.map((f) => (
                  <FieldRow
                    key={f.k}
                    f={f as Field<Record<string, unknown>>}
                    value={obj[f.k]}
                    onChange={(v) => setEcu(sec.key, { ...obj, [f.k]: v } as unknown as EcuConfig[typeof sec.key])}
                  />
                ))}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

function FieldRow({ f, value, onChange }: { f: Field<Record<string, unknown>>; value: unknown; onChange: (v: unknown) => void }) {
  const [text, setText] = useState<string | null>(null);
  const label = (
    <span className="flex items-center text-slate-300">
      {f.label}
      {f.tip && <Tip text={f.tip} />}
    </span>
  );
  if (f.kind === 'bool')
    return (
      <label className="flex items-center justify-between py-0.5">
        {label}
        <input type="checkbox" checked={!!value} onChange={(e) => onChange(e.target.checked)} />
      </label>
    );
  if (f.kind === 'cut')
    return (
      <label className="flex items-center justify-between py-0.5">
        {label}
        <select className="rounded border border-slate-600 bg-slate-800 px-1 py-0.5" value={value as string} onChange={(e) => onChange(e.target.value as CutMode)}>
          {(Object.keys(CUT_MODE_NAMES) as CutMode[]).map((m) => (
            <option key={m} value={m}>
              {CUT_MODE_NAMES[m]}
            </option>
          ))}
        </select>
      </label>
    );
  if (f.kind === 'reg')
    return (
      <label className="flex items-center justify-between py-0.5">
        {label}
        <select className="rounded border border-slate-600 bg-slate-800 px-1 py-0.5" value={value as string} onChange={(e) => onChange(e.target.value)}>
          <option value="manifold">saugrohrreferenziert</option>
          <option value="returnless">rücklauffrei</option>
        </select>
      </label>
    );
  if (f.kind === 'act')
    return (
      <label className="flex items-center justify-between py-0.5">
        {label}
        <select className="rounded border border-slate-600 bg-slate-800 px-1 py-0.5" value={value as string} onChange={(e) => onChange(e.target.value)}>
          <option value="wastegate">Wastegate-Taktventil</option>
          <option value="vtg">VTG-Leitschaufeln</option>
        </select>
      </label>
    );
  const nf = f as NumField<Record<string, unknown>>;
  const commit = () => {
    if (text === null) return;
    const v = Number(text.replace(',', '.'));
    setText(null);
    if (Number.isFinite(v)) onChange(v);
  };
  const dec = nf.step && nf.step < 1 ? Math.ceil(-Math.log10(nf.step)) : 0;
  return (
    <label className="flex items-center justify-between gap-1 py-0.5">
      {label}
      <span className="flex items-center gap-1">
        <input
          className="w-16 rounded border border-slate-600 bg-slate-800 px-1 py-0.5 text-right font-mono"
          value={text ?? (value as number).toFixed(dec)}
          onChange={(e) => setText(e.target.value)}
          onBlur={commit}
          onKeyDown={(e) => e.key === 'Enter' && commit()}
        />
        <span className="w-14 truncate text-slate-500">{nf.unit}</span>
      </span>
    </label>
  );
}

