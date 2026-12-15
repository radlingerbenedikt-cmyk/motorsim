/**
 * Guided tuning course: lessons made of steps. A step explains (theory), gives a task on
 * the dyno or in the ECU, offers one-click actions for the mechanical part (fit a
 * downpipe, load the stage-1 state …) and checks the result automatically from the
 * last dyno run – the run carries a fingerprint of the set-up it was measured with, so
 * a check knows whether the change was really measured.
 *
 * The checks only look at measurements; how the engine reacts is the physics of the
 * simulation, not scripted.
 */
import type { DynoChannel, DynoConfig, DynoMode, DynoRunResult } from '../dyno/dynoSim';
import type { EngineConfig } from '../engine/config';
import type { EcuConfig } from '../ecu/config';
import type { EcuTable } from '../ecu/tables';
import type { TopicId } from './knowledge';
import * as S from './courseSetup';

/* ---------------- run fingerprint and summary ---------------- */

export interface RunSig {
  engineName: string;
  mode: DynoMode;
  ecu: boolean;
  /** mean base spark at ≥ 160 kPa [°] */
  ignHigh: number;
  /** mean λ target at ≥ 160 kPa, ≥ 3000 1/min */
  lamHigh: number;
  /** mean full-pedal boost target 3000…6000 1/min [kPa abs] */
  boostWot: number;
  /** mean intake cam advance 1500…3000 1/min from 110 kPa [°] */
  vvtLow: number;
  injHw: number;
  injEcu: number;
  downpipe: number;
  catZeta: number;
  icEff: number;
  exducer: number;
  at: number;
}

function tableMean(t: EcuTable, pred: (x: number, y: number) => boolean): number {
  const nx = t.x.values.length;
  let sum = 0;
  let n = 0;
  t.z.forEach((v, k) => {
    const x = t.x.values[k % nx];
    const y = t.y ? t.y.values[Math.floor(k / nx)] : 0;
    if (pred(x, y)) {
      sum += v;
      n++;
    }
  });
  return n ? sum / n : NaN;
}

export interface CalSig {
  ignHigh: number;
  lamHigh: number;
  boostWot: number;
  vvtLow: number;
}

export function calSig(ecu: EcuConfig): CalSig {
  return {
    ignHigh: tableMean(ecu.tables.ign, (_r, m) => m >= 160),
    lamHigh: tableMean(ecu.tables.lambda, (r, m) => m >= 160 && r >= 3000),
    boostWot: tableMean(ecu.tables.boostTarget, (r, p) => p >= 100 && r >= 3000 && r <= 6000),
    vvtLow: tableMean(ecu.tables.vvtIntake, (r, m) => r >= 1500 && r <= 3000 && m >= 110),
  };
}

export function runSig(cfg: EngineConfig, ecu: EcuConfig, dyno: DynoConfig): RunSig {
  return {
    engineName: cfg.name,
    mode: dyno.test.mode,
    ecu: dyno.ecu.enabled,
    ...calSig(ecu),
    injHw: cfg.injection.injector.flowCcMin,
    injEcu: ecu.injector.flowCcMin,
    downpipe: cfg.exhaust.downpipe.diameter,
    catZeta: cfg.exhaust.catZeta,
    icEff: cfg.boost.intercooler.enabled ? cfg.boost.intercooler.effectiveness : 0,
    exducer: cfg.boost.turbo.compressor.exducer,
    at: Date.now(),
  };
}

export interface RunSummary {
  sig: RunSig;
  aborted: boolean;
  message: string;
  failures: number;
  pMax: number;
  mMax: number;
  m2500: number;
  map2500: number;
  pTi2500: number;
  mapMax: number;
  pTiMax: number;
  piston: number;
  valve: number;
  /** turbine inlet (charged) or manifold temperature [°C] */
  egt: number;
  kr: number;
  duty: number;
  turbo: number;
  iat: number;
  /** largest |λ/λ_target − 1| at full load [-] */
  lamDev: number;
  /** sign of that deviation (+ lean) */
  lamDevSign: number;
  oil: number;
}

export function summarize(r: DynoRunResult, sig: RunSig): RunSummary {
  const s = r.samples;
  const n = s.t.length;
  const run = (k: number) => s.phase[k] >= 1 && s.phase[k] <= 2;
  const max = (c: DynoChannel) => {
    let m = -Infinity;
    for (let k = 0; k < n; k++) if (run(k) && Number.isFinite(s[c][k])) m = Math.max(m, s[c][k]);
    return Number.isFinite(m) ? m : NaN;
  };
  const near = (c: DynoChannel, rpm: number) => {
    let sum = 0;
    let cnt = 0;
    for (let k = 0; k < n; k++) if (run(k) && Math.abs(s.rpm[k] - rpm) < 100 && Number.isFinite(s[c][k])) {
      sum += s[c][k];
      cnt++;
    }
    return cnt ? sum / cnt : NaN;
  };
  let kr = 0;
  for (const c of ['kr1', 'kr2', 'kr3', 'kr4', 'kr5', 'kr6', 'kr7', 'kr8'] as DynoChannel[]) if (s[c]) kr = Math.max(kr, max(c) || 0);
  let lamDev = 0;
  let lamDevSign = 0;
  for (let k = 0; k < n; k++) {
    if (!run(k) || !(s.throttle[k] > 90) || s.cut[k] > 0 || !(s.lambdaTarget[k] > 0) || s.rpm[k] < 2500) continue;
    const e = s.lambda[k] / s.lambdaTarget[k] - 1;
    if (Math.abs(e) > Math.abs(lamDev)) {
      lamDev = Math.abs(e);
      lamDevSign = Math.sign(e);
    }
  }
  const tTi = max('tTurbineIn');
  return {
    sig,
    aborted: r.aborted,
    message: r.message,
    failures: r.damage?.failures.length ?? 0,
    pMax: max('powerMeas'),
    mMax: max('torqueMeas'),
    m2500: near('torqueMeas', 2500),
    map2500: near('map', 2500),
    pTi2500: near('pTurbineIn', 2500),
    mapMax: max('map'),
    pTiMax: max('pTurbineIn'),
    piston: max('pistonTemp'),
    valve: max('valveTemp'),
    egt: Number.isFinite(tTi) ? tTi : max('egt'),
    kr,
    duty: max('duty'),
    turbo: max('turboRpm'),
    iat: max('iatPost'),
    lamDev,
    lamDevSign,
    oil: max('oil'),
  };
}

/* ---------------- lessons ---------------- */

export interface CheckResult {
  ok: boolean;
  msg: string;
}

export interface CheckCtx {
  cfg: EngineConfig;
  ecu: EcuConfig;
  dyno: DynoConfig;
  /** last finished run (with the fingerprint of its set-up) */
  run: RunSummary | null;
  /** reference run of this lesson */
  base: RunSummary | null;
  /** calibration fingerprint of the production ECU */
  serie: CalSig;
}

export interface CourseApi {
  cfg(): EngineConfig;
  ecu(): EcuConfig;
  setCfg(c: EngineConfig): void;
  setEcu(e: EcuConfig): void;
  /** load engine + ECU and set the dyno up for the course (ramp with ECU) */
  load(c: EngineConfig, e: EcuConfig): void;
  dyno(p: Partial<{ mode: DynoMode; startRpm: number; endRpm: number; rampRate: number; program: string }>): void;
}

export interface StepAction {
  label: string;
  run: (api: CourseApi) => void;
}

export interface Step {
  id: string;
  title: string;
  body: string[];
  /** the task in one or two sentences */
  task?: string;
  topics?: TopicId[];
  actions?: StepAction[];
  check?: (c: CheckCtx) => CheckResult;
  /** a passing check stores the run as the lesson's reference */
  baseline?: boolean;
  /** show the comparison table reference ↔ last run */
  compare?: boolean;
}

export interface Lesson {
  id: string;
  title: string;
  level: 1 | 2 | 3;
  summary: string;
  steps: Step[];
}

/* ---------------- helpers ---------------- */

const near = (a: number, b: number, tol: number) => Math.abs(a - b) <= tol;
const pct = (a: number, b: number) => `${a >= b ? '+' : ''}${(((a - b) / b) * 100).toFixed(1)} %`;
const d0 = (a: number, b: number, u: string) => `${a >= b ? '+' : ''}${(a - b).toFixed(0)} ${u}`;
const isCourse = (c: CheckCtx) => c.cfg.name.startsWith('Kursmotor');

/** last run must exist, be a ramp/program with ECU and match the set-up predicate */
function measured(c: CheckCtx, what: string, pred: (s: RunSig) => boolean, mode: DynoMode = 'ramp'): CheckResult | RunSummary {
  const r = c.run;
  if (!r) return { ok: false, msg: 'Noch keine Messung. Im Prüfstand oder Dashboard „Messung starten“.' };
  if (r.sig.mode !== mode) return { ok: false, msg: `Der letzte Lauf war kein ${mode === 'ramp' ? 'Rampenlauf' : 'Dauerlauf'} – Prüfmodus prüfen (Aktion „Prüfstand einrichten“).` };
  if (!r.sig.ecu) return { ok: false, msg: 'Der letzte Lauf war ohne ECU – „ECU steuert den Motor“ einschalten.' };
  if (r.aborted && r.failures > 0) return { ok: false, msg: `Der Lauf wurde abgebrochen: ${r.message}. Schaden im Prüfstand zurücksetzen und mit vorsichtigerer Abstimmung erneut messen.` };
  if (!pred(r.sig)) return { ok: false, msg: `Der letzte Lauf wurde noch nicht ${what} gemessen. Änderung machen, dann neu messen.` };
  return r;
}
const isRes = (x: CheckResult | RunSummary): x is CheckResult => 'ok' in x;

const limitsText = (r: RunSummary, c: CheckCtx) =>
  `Klopfrücknahme ${r.kr.toFixed(1)} °, ${c.cfg.boost.kind !== 'none' ? 'vor Turbine' : 'Abgas'} ${r.egt.toFixed(0)} °C, Kolben ${r.piston.toFixed(0)} °C, Tastverhältnis ${r.duty.toFixed(0)} %`;

/** goal check with the usual limits; returns the first violated limit */
function limits(r: RunSummary, c: CheckCtx, o: { kr?: number; egt?: number; duty?: number; turbo?: number }): string | null {
  if (o.kr !== undefined && r.kr > o.kr) return `Der Motor klopft noch (Rücknahme ${r.kr.toFixed(1)} ° > ${o.kr} °). Zündung im Ladedruckbereich zurücknehmen.`;
  if (o.egt !== undefined && r.egt > o.egt) return `Abgastemperatur ${r.egt.toFixed(0)} °C > ${o.egt} °C. Anfetten (Lambda-Soll) oder oben herum weniger Ladedruck.`;
  if (o.duty !== undefined && r.duty > o.duty) return `Einspritzventile bei ${r.duty.toFixed(0)} % Tastverhältnis (> ${o.duty} %). Weniger Ladedruck oben herum – oder größere Ventile (spätere Lektion).`;
  const tmax = c.cfg.boost.turbo.maxSpeed;
  if (o.turbo !== undefined && r.turbo > o.turbo * tmax) return `Laderdrehzahl ${(r.turbo / 1000).toFixed(0)}k 1/min (> ${((o.turbo * tmax) / 1000).toFixed(0)}k). Ladedruck oben herum zurücknehmen.`;
  const melt = c.cfg.limits.pistonMeltTemp - 273.15;
  if (r.piston > melt - 150) return `Kolben ${r.piston.toFixed(0)} °C – zu nah an der Grenze (${melt.toFixed(0)} °C).`;
  return null;
}

const serieState = (api: CourseApi) => {
  const c = S.courseEngine();
  api.load(c, S.courseEcu(c));
};
const stage1State = (api: CourseApi) => {
  const c = S.courseEngine();
  const e = S.raiseBoost(S.courseEcu(c), 30);
  e.name = 'Kursmotor Stage 1';
  c.name = 'Kursmotor 2,0 l Turbo (Stage 1)';
  api.load(c, e);
};
const stage2State = (api: CourseApi) => {
  const c = S.installIntercooler(S.installDownpipe(S.courseEngine()));
  c.name = 'Kursmotor 2,0 l Turbo (Stage 2: Downpipe, LLK)';
  const e = S.raiseBoost(S.courseEcu(c), 30);
  e.name = 'Kursmotor Stage 2';
  api.load(c, e);
};

const refStep = (what: string, pred: (c: CheckCtx, s: RunSig) => boolean, rpm = '2000 → 6500'): Step => ({
  id: 'ref',
  title: `Referenzlauf (${what})`,
  body: [
    'Jede Änderung wird gegen einen Referenzlauf verglichen. Gemessen wird immer gleich: Volllast-Rampe mit ECU, gleiche Drehzahlspanne, gleiche Rampensteigung, Schadensmodell an.',
    'Starte die Messung im Reiter „Prüfstand“ oder im Dashboard. Während der Messung zeigt der Berater live, was heiß läuft. Nach dem Lauf kommst du hierher zurück und prüfst den Schritt.',
  ],
  task: `Volllast-Rampe ${rpm} 1/min mit dem Stand „${what}“ fahren.`,
  baseline: true,
  check: (c) => {
    const r = measured(c, `mit dem Stand „${what}“`, (s) => pred(c, s));
    if (isRes(r)) return r;
    return { ok: true, msg: `Referenz gespeichert: ${r.pMax.toFixed(1)} kW, ${r.mMax.toFixed(0)} Nm; ${limitsText(r, c)}.` };
  },
});

const isSerie = (c: CheckCtx, s: RunSig) =>
  s.engineName.startsWith('Kursmotor') && near(s.ignHigh, c.serie.ignHigh, 0.3) && near(s.lamHigh, c.serie.lamHigh, 0.005) && near(s.boostWot, c.serie.boostWot, 2) && s.downpipe < 0.07 && s.exducer < 0.058;

export const LESSONS: Lesson[] = [
  /* ================================================================== */
  {
    id: 'grundlagen',
    title: 'Grundlagen: Zündung, Lambda, Klopfen',
    level: 1,
    summary: 'Was passiert, wenn man die Zündung früher oder später stellt und das Gemisch magerer oder fetter macht? Mit Referenzlauf, Klopfregelung, Abgas- und Kolbentemperatur.',
    steps: [
      {
        id: 'start',
        title: 'Kursmotor und Prüfstand vorbereiten',
        body: [
          'Für den ganzen Kurs wird ein Turbo-Vierzylinder benutzt: 2,0 l, Verdichtung 9,6, Abgasturbolader mit Wastegate und Ladeluftkühler, 440-cm³-Einspritzventile. Der Serienstand fährt 0,8 bar Ladedruck. Die Basisabstimmung der ECU wurde aus dem Motormodell erzeugt: Zündung an der Klopfgrenze minus 1,5 °, Volllastanreicherung nach Ladedruck.',
          'Gemessen wird mit einer Volllast-Rampe: Die Wirbelstrombremse zieht die Drehzahl mit 500 1/min pro Sekunde von 2000 auf 6500 1/min, die ECU regelt Einspritzung, Zündung und Ladedruck.',
        ],
        task: 'Kursmotor laden und den Prüfstand einrichten.',
        actions: [{ label: 'Kursmotor (Serie) laden + Prüfstand einrichten', run: serieState }],
        check: (c) =>
          !isCourse(c) ? { ok: false, msg: 'Der Kursmotor ist nicht geladen.' } : !c.dyno.ecu.enabled ? { ok: false, msg: 'Die ECU steuert den Motor nicht.' } : c.dyno.test.mode !== 'ramp' ? { ok: false, msg: 'Prüfmodus ist nicht „Rampe“.' } : { ok: true, msg: 'Kursmotor geladen, Prüfstand bereit.' },
      },
      refStep('Serie', isSerie),
      {
        id: 'spark-early',
        title: 'Zündung früher – was passiert?',
        topics: ['zuendung', 'klopfen'],
        body: [
          'Eine frühere Zündung verschiebt die Verbrennung näher an den oberen Totpunkt. Unterhalb von MBT bringt das Moment, oberhalb nur noch Druck, Temperatur und Klopfen.',
          'Die Basisabstimmung steht im Ladedruckbereich schon an der Klopfgrenze. Stell die Zündung dort 5 ° früher und beobachte im Prüfstand die Klopfrücknahme je Zylinder. Die Klopfregelung wird die Frühverstellung zum großen Teil wieder zurücknehmen.',
          'So geht es im Kennfeld: Im Reiter „ECU & Kennfelder“ die Tabelle „Zündwinkel Basis“ öffnen. Die Zeilen ab 160 kPa mit der Maus markieren, 5 eintragen und „+ addieren“ drücken. Oder die Aktion benutzen.',
        ],
        task: 'Zündwinkel Basis ab 160 kPa um +5 ° verstellen, dann neu messen.',
        actions: [{ label: 'Zündung +5 ° ab 160 kPa', run: (api) => api.setEcu(S.shiftSpark(api.ecu(), 5, 160)) }],
        compare: true,
        check: (c) => {
          const r = measured(c, 'mit früherer Zündung', (s) => s.ignHigh >= c.serie.ignHigh + 4);
          if (isRes(r)) return r;
          const b = c.base;
          return {
            ok: true,
            msg: b
              ? `Klopfrücknahme ${r.kr.toFixed(1)} ° (Referenz ${b.kr.toFixed(1)} °), Leistung ${pct(r.pMax, b.pMax)}, Abgas ${d0(r.egt, b.egt, 'K')}, Kolben ${d0(r.piston, b.piston, 'K')}. Ergebnis: Der Motor klopft, die Regelung nimmt die Zündung zurück – der Gewinn ist klein, die Belastung größer. An der Klopfgrenze bringt früher nichts.`
              : 'Gemessen. (Für den Vergleich fehlt der Referenzlauf.)',
          };
        },
      },
      {
        id: 'spark-late',
        title: 'Zündung später – wohin geht die Wärme?',
        topics: ['zuendung', 'abgastemperatur'],
        body: [
          'Jetzt das Gegenteil: 5 ° später als Serie. Die Verbrennung läuft in die Expansion hinein. Das Moment sinkt, und die Wärme, die nicht in Arbeit umgesetzt wird, geht ins Abgas.',
          'Achte im Vergleich auf die Temperatur vor der Turbine und am Auslassventil. Später Zündwinkel kühlt nicht den Motor, er verschiebt die Wärme in den Abgastrakt.',
        ],
        task: 'Zündwinkel Basis ab 160 kPa auf Serie −5 ° stellen, dann neu messen.',
        actions: [{ label: 'Zündung Serie −5 ° ab 160 kPa', run: (api) => api.setEcu(S.shiftSpark({ ...api.ecu(), tables: { ...api.ecu().tables, ign: S.courseEcu(api.cfg()).tables.ign } }, -5, 160)) }],
        compare: true,
        check: (c) => {
          const r = measured(c, 'mit späterer Zündung', (s) => s.ignHigh <= c.serie.ignHigh - 4);
          if (isRes(r)) return r;
          const b = c.base;
          return { ok: true, msg: b ? `Leistung ${pct(r.pMax, b.pMax)}, Abgas ${d0(r.egt, b.egt, 'K')}, Auslassventil ${d0(r.valve, b.valve, 'K')}, Klopfen ${r.kr.toFixed(1)} °. Weniger Moment, heißeres Abgas: Das ist auch der Grund, warum häufiges Klopfregeln die Turbine belastet.` : 'Gemessen.' };
        },
      },
      {
        id: 'lambda',
        title: 'Gemisch: mager unter Ladedruck',
        topics: ['lambda'],
        body: [
          'Die Serienabstimmung fettet unter Ladedruck an (λ ≈ 0,8). Stell die Zündung zurück auf Serie und das Lambda-Soll im Ladedruckbereich auf 0,90.',
          'Erwartung: etwas mehr Leistung pro Kraftstoff, aber heißere Verbrennung – Klopfen, Abgas- und Kolbentemperatur steigen. Genau deshalb wird unter Volllast angefettet.',
        ],
        task: 'Zündung auf Serie, Lambda-Soll ab 160 kPa auf 0,90, dann neu messen.',
        actions: [
          {
            label: 'Zündung Serie + λ 0,90 im Ladedruckbereich',
            run: (api) => {
              const serie = S.courseEcu(api.cfg());
              api.setEcu(S.setLambdaBoost({ ...api.ecu(), tables: { ...api.ecu().tables, ign: serie.tables.ign } }, 0.9));
            },
          },
        ],
        compare: true,
        check: (c) => {
          const r = measured(c, 'mit magerem Lambda-Soll', (s) => s.lamHigh >= 0.88 && near(s.ignHigh, c.serie.ignHigh, 0.5));
          if (isRes(r)) return r;
          const b = c.base;
          return { ok: true, msg: b ? `Abgas ${d0(r.egt, b.egt, 'K')}, Kolben ${d0(r.piston, b.piston, 'K')}, Klopfen ${r.kr.toFixed(1)} ° (Referenz ${b.kr.toFixed(1)} °), Leistung ${pct(r.pMax, b.pMax)}. Mager unter Last ist heißer und klopffreudiger.` : 'Gemessen.' };
        },
      },
      {
        id: 'reset',
        title: 'Zurück auf Serie – was haben wir gelernt?',
        body: [
          'Zündung früher: an der Klopfgrenze kein Gewinn, nur Belastung. Zündung später: weniger Moment, heißeres Abgas. Mager unter Last: heißer und klopffreudiger. Fett kühlt.',
          'Die richtige Reihenfolge beim Abstimmen: erst das Gemisch (VE stimmt, λ-Soll passend), dann die Zündung an die Klopfgrenze mit Reserve, dann die Temperaturen prüfen.',
        ],
        task: 'Die Serien-ECU wieder laden.',
        actions: [{ label: 'Serien-ECU laden', run: (api) => api.setEcu(S.courseEcu(api.cfg())) }],
        check: (c) => {
          const s = { ...c.serie };
          const now = calSig(c.ecu);
          return near(now.ignHigh, s.ignHigh, 0.3) && near(now.lamHigh, s.lamHigh, 0.005) ? { ok: true, msg: 'Serienstand wiederhergestellt. Weiter mit Stage 1.' } : { ok: false, msg: 'Die ECU ist noch nicht auf Serie.' };
        },
      },
    ],
  },
  /* ================================================================== */
  {
    id: 'stage1',
    title: 'Stage 1: Software-Optimierung',
    level: 1,
    summary: 'Nur Software: mehr Ladedruck, Gemisch und Zündung passend dazu. Wo liegen die Grenzen der Serienhardware?',
    steps: [
      {
        id: 'start',
        title: 'Was ist Stage 1?',
        topics: ['ladedruck'],
        body: [
          '„Stage 1“ heißt: Die Hardware bleibt Serie, nur die Abstimmung ändert sich. Bei Turbomotoren ist der größte Hebel der Ladedruck. Mit ihm müssen Gemisch, Zündung und Ladedruckregelung mitgehen.',
          'Grenzen der Serienhardware: Laderdrehzahl und -wirkungsgrad, Durchfluss der Einspritzventile, Abgastemperatur vor der Turbine, Klopfgrenze bei der Ladelufttemperatur des Serienkühlers.',
        ],
        task: 'Serienstand laden.',
        actions: [{ label: 'Kursmotor (Serie) laden + Prüfstand einrichten', run: serieState }],
        check: (c) => (isCourse(c) && c.dyno.ecu.enabled && near(calSig(c.ecu).boostWot, c.serie.boostWot, 2) ? { ok: true, msg: 'Serienstand geladen.' } : { ok: false, msg: 'Serienstand des Kursmotors laden (Aktion).' }),
      },
      refStep('Serie', isSerie),
      {
        id: 'boost',
        title: 'Ladedruck anheben',
        topics: ['ladedruck', 'ladedruckregelung'],
        body: [
          'Hebe das Ladedruck-Soll bei Volllast ab 2500 1/min um 0,3 bar an (auf ≈ 1,1 bar Überdruck). Im Kennfeld „Ladedruck-Soll“ sind die Zeilen das Fahrpedal: Die 100-%-Zeile ist Volllast, Teilpedal wird anteilig mitgezogen.',
          'Die ECU regelt den Ladedruck über das Wastegate-Taktventil: Vorsteuerung aus dem Kennfeld „Wastegate-Tastverhältnis“ plus PID-Regler. Bei größerem Sollwert muss die Vorsteuerung mitgehen, sonst arbeitet nur der Regler (langsam, Überschwinger).',
          'Die Zündung muss nicht von Hand mit: Das Zündkennfeld hat für den höheren Saugrohrdruck eigene Zeilen, die schon an der Klopfgrenze abgestimmt sind. Beim Messen bitte auf den Berater achten.',
        ],
        task: 'Ladedruck-Soll +30 kPa ab 2500 1/min, dann neu messen.',
        actions: [{ label: 'Ladedruck +30 kPa (Volllast)', run: (api) => api.setEcu(S.raiseBoost(api.ecu(), 30)) }],
        compare: true,
        check: (c) => {
          const r = measured(c, 'mit höherem Ladedruck', (s) => s.boostWot >= c.serie.boostWot + 25);
          if (isRes(r)) return r;
          const b = c.base;
          return {
            ok: true,
            msg: b
              ? `Ladedruck max. ${r.mapMax.toFixed(2)} bar (Referenz ${b.mapMax.toFixed(2)}), Leistung ${pct(r.pMax, b.pMax)}, Moment ${pct(r.mMax, b.mMax)}. ${limitsText(r, c)}. Laderdrehzahl ${(r.turbo / 1000).toFixed(0)}k 1/min.`
              : 'Gemessen.',
          };
        },
      },
      {
        id: 'protect',
        title: 'Bauteilschutz: Grenzen einhalten',
        topics: ['abgastemperatur', 'einspritzventile', 'klopfen'],
        body: [
          'Mehr Luft braucht mehr Kraftstoff, mehr Druck klopft eher, und die Abgastemperatur vor der Turbine steigt. Ziel für Stage 1: Mehrleistung bei sicheren Werten.',
          'Ziele: Klopfrücknahme ≤ 1,5 °, Temperatur vor Turbine ≤ 1020 °C, Tastverhältnis ≤ 92 %, Laderdrehzahl ≤ 97 % der Grenze, Kolben mit Abstand zur Grenze, und mindestens 4 % mehr Leistung als Serie.',
          'Werkzeuge: Lambda-Soll im Ladedruckbereich (anfetten kühlt), Zündung (Klopfen), Ladedruck oben herum leicht zurücknehmen (Abgas, Lader, Einspritzmenge). Der Berater nennt die passende Stellschraube.',
        ],
        task: 'So lange abstimmen und messen, bis alle Ziele erfüllt sind.',
        actions: [
          { label: 'λ −0,03 im Ladedruckbereich', run: (api) => api.setEcu(S.enrichBoost(api.ecu(), -0.03)) },
          { label: 'Zündung −1 ° ab 160 kPa', run: (api) => api.setEcu(S.shiftSpark(api.ecu(), -1, 160)) },
          { label: 'Ladedruck −10 kPa', run: (api) => api.setEcu(S.raiseBoost(api.ecu(), -10)) },
        ],
        compare: true,
        check: (c) => {
          const r = measured(c, 'mit Stage-1-Ladedruck', (s) => s.boostWot >= c.serie.boostWot + 15 && s.downpipe < 0.07 && s.exducer < 0.058);
          if (isRes(r)) return r;
          const lim = limits(r, c, { kr: 1.5, egt: 1020, duty: 92, turbo: 0.97 });
          if (lim) return { ok: false, msg: lim };
          const b = c.base;
          if (b && r.pMax < b.pMax * 1.04) return { ok: false, msg: `Sicher, aber kaum Mehrleistung (${pct(r.pMax, b.pMax)}). Ladedruck wieder etwas anheben.` };
          return { ok: true, msg: `Stage 1 fertig: ${r.pMax.toFixed(1)} kW${b ? ` (${pct(r.pMax, b.pMax)})` : ''}, ${r.mMax.toFixed(0)} Nm. ${limitsText(r, c)}.` };
        },
      },
      {
        id: 'limits',
        title: 'Was begrenzt Stage 1?',
        body: [
          'Schau dir im Vergleich an, welche Grenze zuerst erreicht wird: Meist sind es die Laderdrehzahl (der Serienlader ist für 0,8 bar ausgelegt) und die Temperatur vor der Turbine. Beim Serienkühler steigt außerdem die Ladelufttemperatur.',
          'Daher die typische Stage-2-Hardware: Downpipe (weniger Gegendruck → Lader arbeitet leichter, weniger Restgas) und größerer Ladeluftkühler (kühlere Luft → mehr Zündung, mehr Füllung).',
        ],
      },
    ],
  },
  /* ================================================================== */
  {
    id: 'stage2',
    title: 'Stage 2: Downpipe und Ladeluftkühler',
    level: 2,
    summary: 'Hardware für mehr Luftdurchsatz: Was ändern Downpipe und größerer Ladeluftkühler an Ladedruckaufbau, Gegendruck, Klopfen und Zündwinkel – und was muss in der ECU nachgezogen werden?',
    steps: [
      {
        id: 'start',
        title: 'Ausgangsstand Stage 1',
        body: ['Diese Lektion beginnt mit einem Stage-1-Stand: Serienhardware, Ladedruck +0,3 bar.'],
        task: 'Stage-1-Stand laden.',
        actions: [{ label: 'Stage-1-Stand laden + Prüfstand einrichten', run: stage1State }],
        check: (c) => (isCourse(c) && near(calSig(c.ecu).boostWot, c.serie.boostWot + 30, 3) && c.cfg.exhaust.downpipe.diameter < 0.07 ? { ok: true, msg: 'Stage-1-Stand geladen.' } : { ok: false, msg: 'Stage-1-Stand laden (Aktion).' }),
      },
      refStep('Stage 1', (c, s) => s.engineName.startsWith('Kursmotor') && near(s.boostWot, c.serie.boostWot + 30, 3) && s.downpipe < 0.07 && s.icEff < 0.8),
      {
        id: 'downpipe',
        title: 'Downpipe 76 mm mit Sportkat',
        topics: ['downpipe', 'ladedruckregelung'],
        body: [
          'Die Serien-Downpipe hat 65 mm, mit Serienkat. Der Umbau: 76 mm und ein Sportkat mit etwa einem Drittel des Strömungswiderstands.',
          'Erwartung: Der Druck nach der Turbine sinkt, die Turbine bekommt mehr Druckgefälle. Der Ladedruck kommt früher (vergleiche den Ladedruck bei 2500 1/min). Vor der Turbine und im Krümmer ist weniger Gegendruck, also weniger Restgas und weniger Klopfen.',
          'Achtung: Weil die Turbine leichter arbeitet, kann der Ladedruck über das Soll schießen. Dann die Wastegate-Vorsteuerung senken.',
        ],
        task: 'Downpipe einbauen (ECU unverändert), dann neu messen.',
        actions: [{ label: 'Downpipe 76 mm + Sportkat einbauen', run: (api) => api.setCfg(S.installDownpipe(api.cfg())) }],
        compare: true,
        check: (c) => {
          const r = measured(c, 'mit der Downpipe', (s) => s.downpipe >= 0.075);
          if (isRes(r)) return r;
          const b = c.base;
          return {
            ok: true,
            msg: b
              ? `Druck vor Turbine max. ${r.pTiMax.toFixed(2)} bar (Referenz ${b.pTiMax.toFixed(2)}), Ladedruck bei 2500 1/min ${r.map2500.toFixed(2)} bar (Referenz ${b.map2500.toFixed(2)}), Klopfrücknahme ${r.kr.toFixed(1)} ° (${b.kr.toFixed(1)} °), Leistung ${pct(r.pMax, b.pMax)}.`
              : 'Gemessen.',
          };
        },
      },
      {
        id: 'llk',
        title: 'Größerer Ladeluftkühler',
        topics: ['llk'],
        body: [
          'Ein größerer Frontkühler: Effektivität 0,86 statt 0,75, weniger Druckverlust, aber 80 % mehr Luftvolumen und mehr Masse.',
          'Erwartung: Ladelufttemperatur nach Kühler sinkt, die Füllung steigt leicht, die Klopfreserve wächst. Das größere Volumen macht den Ladedruckaufbau etwas träger.',
        ],
        task: 'Ladeluftkühler einbauen, dann neu messen.',
        actions: [{ label: 'Großen Ladeluftkühler einbauen', run: (api) => api.setCfg(S.installIntercooler(api.cfg())) }],
        compare: true,
        check: (c) => {
          const r = measured(c, 'mit dem großen Ladeluftkühler', (s) => s.icEff >= 0.85 && s.downpipe >= 0.075);
          if (isRes(r)) return r;
          const b = c.base;
          return { ok: true, msg: b ? `Ladeluft nach Kühler max. ${r.iat.toFixed(0)} °C (Referenz ${b.iat.toFixed(0)} °C), Leistung ${pct(r.pMax, b.pMax)}, Klopfen ${r.kr.toFixed(1)} °.` : 'Gemessen.' };
        },
      },
      {
        id: 'use',
        title: 'Den Gewinn nutzen',
        topics: ['ladedruck', 'zuendung', 'lader'],
        body: [
          'Weniger Gegendruck und kühlere Ladeluft geben Reserve: Bei gleichem Ladedruck-Soll steigt schon die Leistung, weil der Motor freier ausschiebt und die kühlere Luft dichter ist. Probier vorsichtig mehr Ladedruck (+10 kPa) und, wo es nicht klopft, 1 ° mehr Zündung.',
          'Ziele: mindestens 4 % mehr Leistung als der Stage-1-Referenzlauf, Klopfrücknahme ≤ 1,5 °, Temperatur vor Turbine ≤ 1040 °C, Laderdrehzahl ≤ 98 %, Tastverhältnis ≤ 95 %.',
          'Du wirst merken: Der Serienlader steht jetzt an seiner Drehzahlgrenze. Mehr geht nur mit einem größeren Lader.',
        ],
        task: 'Abstimmen, bis alle Ziele erfüllt sind.',
        actions: [
          { label: 'Ladedruck +10 kPa', run: (api) => api.setEcu(S.raiseBoost(api.ecu(), 10)) },
          { label: 'Ladedruck −10 kPa', run: (api) => api.setEcu(S.raiseBoost(api.ecu(), -10)) },
          { label: 'Zündung +1 ° ab 160 kPa', run: (api) => api.setEcu(S.shiftSpark(api.ecu(), 1, 160)) },
          { label: 'Zündung −1 ° ab 160 kPa', run: (api) => api.setEcu(S.shiftSpark(api.ecu(), -1, 160)) },
          { label: 'λ −0,02 im Ladedruckbereich', run: (api) => api.setEcu(S.enrichBoost(api.ecu(), -0.02)) },
        ],
        compare: true,
        check: (c) => {
          const r = measured(c, 'mit Stage-2-Hardware', (s) => s.icEff >= 0.85 && s.downpipe >= 0.075);
          if (isRes(r)) return r;
          const lim = limits(r, c, { kr: 1.5, egt: 1040, duty: 95, turbo: 0.98 });
          if (lim) return { ok: false, msg: lim };
          const b = c.base;
          if (b && r.pMax < b.pMax * 1.04) return { ok: false, msg: `Erst ${pct(r.pMax, b.pMax)} gegenüber Stage 1 – da geht noch mehr.` };
          return { ok: true, msg: `Stage 2 fertig: ${r.pMax.toFixed(1)} kW${b ? ` (${pct(r.pMax, b.pMax)} zu Stage 1)` : ''}. ${limitsText(r, c)}, Lader ${(r.turbo / 1000).toFixed(0)}k 1/min.` };
        },
      },
    ],
  },
  /* ================================================================== */
  {
    id: 'lader',
    title: 'Größerer Lader und Einspritzventile',
    level: 3,
    summary: 'Laderwechsel: späteres Ansprechen, mehr Luft oben heraus, neue Grenzen. Dann die Einspritzventile – und warum die ECU die neuen Daten kennen muss.',
    steps: [
      {
        id: 'start',
        title: 'Ausgangsstand Stage 2',
        body: ['Diese Lektion beginnt mit dem Stage-2-Stand: Downpipe, großer Ladeluftkühler, Ladedruck +0,3 bar (Stage-1-Software).'],
        task: 'Stage-2-Stand laden.',
        actions: [{ label: 'Stage-2-Stand laden + Prüfstand einrichten', run: stage2State }],
        check: (c) => (isCourse(c) && c.cfg.exhaust.downpipe.diameter >= 0.075 && c.cfg.boost.turbo.compressor.exducer < 0.058 ? { ok: true, msg: 'Stage-2-Stand geladen.' } : { ok: false, msg: 'Stage-2-Stand laden (Aktion).' }),
      },
      refStep('Stage 2', (_c, s) => s.engineName.startsWith('Kursmotor') && s.downpipe >= 0.075 && s.icEff >= 0.85 && s.exducer < 0.058 && s.injHw < 500),
      {
        id: 'turbo',
        title: 'Größeren Lader einbauen',
        topics: ['lader'],
        body: [
          'Der neue Lader: Verdichterrad 62 statt 54 mm, Turbine mit 30 % mehr Querschnitt, schwererer Rotor. Ändere zuerst nichts an der ECU und miss mit denselben Sollwerten.',
          'Erwartung: Unten herum kommt der Ladedruck später (vergleiche den Ladedruck bei 2500 1/min). Oben dreht der Lader weit unter seiner Grenze, und der Druck vor der Turbine sinkt.',
        ],
        task: 'Großen Lader einbauen, dann neu messen.',
        actions: [{ label: 'Großen Lader einbauen', run: (api) => api.setCfg(S.installBigTurbo(api.cfg())) }],
        compare: true,
        check: (c) => {
          const r = measured(c, 'mit dem großen Lader', (s) => s.exducer >= 0.06);
          if (isRes(r)) return r;
          const b = c.base;
          return {
            ok: true,
            msg: b
              ? `Ladedruck bei 2500 1/min ${r.map2500.toFixed(2)} bar (Referenz ${b.map2500.toFixed(2)}), Moment bei 2500 1/min ${r.m2500.toFixed(0)} Nm (${b.m2500.toFixed(0)}), Laderdrehzahl max. ${(r.turbo / 1000).toFixed(0)}k (${(b.turbo / 1000).toFixed(0)}k), Druck vor Turbine ${r.pTiMax.toFixed(2)} bar (${b.pTiMax.toFixed(2)}), Leistung ${pct(r.pMax, b.pMax)}.`
              : 'Gemessen.',
          };
        },
      },
      {
        id: 'boost',
        title: 'Mehr Ladedruck – bis die Ventile nicht mehr reichen',
        topics: ['ladedruck', 'einspritzventile'],
        body: [
          'Der große Lader hat oben herum Reserve. Hebe den Ladedruck um weitere 0,3 bar an. Beobachte das Tastverhältnis der Einspritzventile: Die 440er waren für die Serie ausgelegt.',
        ],
        task: 'Ladedruck +30 kPa, messen, Tastverhältnis ansehen.',
        actions: [{ label: 'Ladedruck +30 kPa', run: (api) => api.setEcu(S.raiseBoost(api.ecu(), 30)) }],
        compare: true,
        check: (c) => {
          const r = measured(c, 'mit großem Lader und mehr Ladedruck', (s) => s.exducer >= 0.06 && s.boostWot >= c.serie.boostWot + 55);
          if (isRes(r)) return r;
          return { ok: true, msg: `Tastverhältnis max. ${r.duty.toFixed(0)} %${r.duty > 90 ? ' – die Ventile sind am Ende, mehr Kraftstoff geht nicht.' : ''} Leistung ${r.pMax.toFixed(1)} kW, ${limitsText(r, c)}.` };
        },
      },
      {
        id: 'inj-hw',
        title: 'Größere Einspritzventile – nur die Hardware',
        topics: ['einspritzventile', 'fuellung'],
        body: [
          'Bau 630-cm³-Ventile ein, aber ändere die ECU-Daten absichtlich noch nicht. Die ECU rechnet weiter mit 440 cm³/min: Sie berechnet dieselbe Einspritzzeit, das Ventil liefert 43 % mehr.',
          'Erwartung: Das Gemisch ist viel fetter als das Lambda-Soll. Der Berater meldet „Gemisch fetter als Soll“. Das ist der häufigste Fehler nach einem Ventiltausch.',
        ],
        task: '630er Ventile einbauen (nur Hardware), dann neu messen.',
        actions: [{ label: '630er Ventile einbauen (nur Hardware)', run: (api) => api.setCfg(S.installInjectors(api.cfg(), 630)) }],
        check: (c) => {
          const r = measured(c, 'mit den neuen Ventilen (ECU alt)', (s) => s.injHw >= 600 && s.injEcu < 600);
          if (isRes(r)) return r;
          return { ok: true, msg: `Größte Lambda-Abweichung vom Soll unter Volllast: ${(r.lamDev * 100).toFixed(0)} % ${r.lamDevSign < 0 ? 'fetter' : 'magerer'}. Tastverhältnis ${r.duty.toFixed(0)} %. Die ECU kennt die neuen Ventile nicht.` };
        },
      },
      {
        id: 'inj-ecu',
        title: 'ECU-Ventildaten anpassen',
        topics: ['einspritzventile'],
        body: [
          'Trag in der ECU den neuen Durchfluss ein: „ECU & Kennfelder“ → Einstellungen → Einspritzventile → Durchfluss 630. Bei echten Ventilen gehören auch die Totzeit-Kennlinie und der Bezugsdruck aus dem Datenblatt dazu.',
        ],
        task: 'ECU-Durchfluss auf 630 cm³/min, dann neu messen.',
        actions: [{ label: 'ECU: Ventildurchfluss 630', run: (api) => api.setEcu(S.ecuInjector(api.ecu(), 630)) }],
        compare: true,
        check: (c) => {
          const r = measured(c, 'mit angepassten ECU-Ventildaten', (s) => s.injHw >= 600 && near(s.injEcu, s.injHw, 5));
          if (isRes(r)) return r;
          if (r.lamDev > 0.06) return { ok: false, msg: `Lambda weicht noch ${(r.lamDev * 100).toFixed(0)} % vom Soll ab. Stimmen Durchfluss und Druck in der ECU? Ggf. VE nachziehen (Kennfeld abfahren mit Autotune).` };
          return { ok: true, msg: `Lambda passt wieder (max. Abweichung ${(r.lamDev * 100).toFixed(1)} %), Tastverhältnis ${r.duty.toFixed(0)} %.` };
        },
      },
      {
        id: 'final',
        title: 'Abstimmung mit großem Lader',
        topics: ['zuendung', 'abgastemperatur', 'lader'],
        body: [
          'Jetzt alles zusammen: Ladedruck so weit, wie Klopfen, Abgastemperatur und Lader es zulassen. Unten herum wegen der Pumpgrenze nicht übertreiben. Zündung an der Klopfgrenze mit Reserve, Gemisch passend fett.',
          'Ziele: mindestens 10 % mehr Leistung als die Stage-2-Referenz, Klopfrücknahme ≤ 2 °, vor Turbine ≤ 1080 °C, Tastverhältnis ≤ 90 %, Laderdrehzahl ≤ 97 %.',
        ],
        task: 'Abstimmen, bis alle Ziele erfüllt sind.',
        actions: [
          { label: 'Ladedruck +10 kPa', run: (api) => api.setEcu(S.raiseBoost(api.ecu(), 10)) },
          { label: 'Ladedruck −10 kPa', run: (api) => api.setEcu(S.raiseBoost(api.ecu(), -10)) },
          { label: 'Zündung −1 ° ab 160 kPa', run: (api) => api.setEcu(S.shiftSpark(api.ecu(), -1, 160)) },
          { label: 'λ −0,02 im Ladedruckbereich', run: (api) => api.setEcu(S.enrichBoost(api.ecu(), -0.02)) },
        ],
        compare: true,
        check: (c) => {
          const r = measured(c, 'mit großem Lader und angepassten Ventildaten', (s) => s.exducer >= 0.06 && s.injHw >= 600 && near(s.injEcu, s.injHw, 5));
          if (isRes(r)) return r;
          const lim = limits(r, c, { kr: 2, egt: 1080, duty: 90, turbo: 0.97 });
          if (lim) return { ok: false, msg: lim };
          const b = c.base;
          if (b && r.pMax < b.pMax * 1.1) return { ok: false, msg: `Erst ${pct(r.pMax, b.pMax)} gegenüber Stage 2 – mehr Ladedruck oben herum.` };
          return { ok: true, msg: `Großer Lader fertig: ${r.pMax.toFixed(1)} kW${b ? ` (${pct(r.pMax, b.pMax)} zu Stage 2)` : ''}, ${r.mMax.toFixed(0)} Nm. ${limitsText(r, c)}.` };
        },
      },
    ],
  },
  /* ================================================================== */
  {
    id: 'spuelung',
    title: 'Spülung und Nockenwellenverstellung',
    level: 3,
    summary: 'Ventilüberschneidung bei Ladedruck: Wann spült die Frischluft das Restgas aus, und wann drückt das Abgas zurück?',
    steps: [
      {
        id: 'start',
        title: 'Ausgangsstand und Messbereich',
        body: [
          'Spülung wirkt vor allem unten herum, wenn der Ladedruck schon höher ist als der Druck vor der Turbine. Deshalb wird hier nur von 1500 bis 4500 1/min gemessen, mit langsamerer Rampe.',
        ],
        task: 'Stage-2-Stand laden, Prüfstand auf 1500 → 4500 1/min einrichten.',
        actions: [
          {
            label: 'Stage-2-Stand laden + Rampe 1500 → 4500',
            run: (api) => {
              stage2State(api);
              api.dyno({ startRpm: 1500, endRpm: 4500, rampRate: 300 });
            },
          },
        ],
        check: (c) => (isCourse(c) && c.dyno.test.startRpm <= 1600 && c.dyno.test.endRpm <= 5000 ? { ok: true, msg: 'Bereit.' } : { ok: false, msg: 'Stand laden und Prüfstand einrichten (Aktion).' }),
      },
      {
        ...refStep('Stage 2, Nocke Serie', (c, s) => s.engineName.startsWith('Kursmotor') && near(s.vvtLow, c.serie.vvtLow, 1), '1500 → 4500'),
      },
      {
        id: 'vvt',
        title: 'Einlassnocke früh: mehr Überschneidung',
        topics: ['spuelung'],
        body: [
          'Stell die Einlassnocke zwischen 1500 und 3000 1/min ab 110 kPa um 15 ° früher. Die Ventile sind dann länger gleichzeitig offen.',
          'Vergleiche bei 2500 1/min: Saugrohrdruck (Ladedruck) und Druck vor der Turbine. Ist der Ladedruck höher, strömt Frischluft durch und spült das Restgas aus: mehr Moment, weniger Klopfen, und der zusätzliche Massenstrom treibt die Turbine. Ist der Abgasdruck höher, passiert das Gegenteil.',
        ],
        task: 'Einlassnocke +15 ° (1500–3000 1/min, ab 110 kPa), dann neu messen.',
        actions: [{ label: 'Einlassnocke +15 ° unten herum', run: (api) => api.setEcu(S.advanceCamLow(api.ecu(), 15)) }],
        compare: true,
        check: (c) => {
          const r = measured(c, 'mit früher Einlassnocke', (s) => s.vvtLow >= c.serie.vvtLow + 10);
          if (isRes(r)) return r;
          const b = c.base;
          const scav = r.map2500 > r.pTi2500;
          return {
            ok: true,
            msg: b
              ? `Bei 2500 1/min: Moment ${r.m2500.toFixed(0)} Nm (Referenz ${b.m2500.toFixed(0)}), Saugrohr ${r.map2500.toFixed(2)} bar, vor Turbine ${r.pTi2500.toFixed(2)} bar → ${scav ? 'positives Spülgefälle: Frischluft spült das Restgas aus.' : 'der Abgasdruck ist höher: Abgas drückt zurück, die Überschneidung schadet hier.'}`
              : 'Gemessen.',
          };
        },
      },
    ],
  },
  /* ================================================================== */
  {
    id: 'thermik',
    title: 'Thermik im Dauerlauf',
    level: 2,
    summary: 'Kurze Volllastmessungen zeigen nicht alles: Kolben, Ventile und Öl werden erst im Dauerlauf richtig heiß.',
    steps: [
      {
        id: 'start',
        title: 'Dauerlauf einrichten',
        topics: ['kolben', 'oel'],
        body: [
          'Kolben, Ventile, Öl und Kühlmittel haben große Wärmekapazitäten: Ihre Temperatur steigt über Minuten. Eine 10-Sekunden-Rampe zeigt daher nur den Anfang.',
          'Der Dauerlauf fährt ein Prüfprogramm. Im Zeitraffer altern Temperaturen und Bauteilbelastung schneller als die Mechanik, so sieht man 20 Minuten Nennleistung in einer halben Minute Simulationszeit. Benutze die Dashboard-Vorlage „Dauerlauf“, um alle Temperaturen im Blick zu haben.',
        ],
        task: 'Stage-2-Stand mit dem Prüfprogramm „Nennleistungs-Dauerlauf“ einrichten.',
        actions: [
          {
            label: 'Stage-2-Stand + Nennleistungs-Dauerlauf',
            run: (api) => {
              stage2State(api);
              api.dyno({ mode: 'program', program: 'rated-power' });
            },
          },
        ],
        check: (c) => (isCourse(c) && c.dyno.test.mode === 'program' ? { ok: true, msg: 'Dauerlauf eingerichtet.' } : { ok: false, msg: 'Prüfmodus „Dauerlauf“ einrichten (Aktion).' }),
      },
      {
        id: 'run',
        title: 'Dauerlauf fahren und auswerten',
        topics: ['kolben', 'abgastemperatur', 'oel'],
        body: [
          'Fahr das Programm komplett durch. Der Berater zeigt live, welche Temperatur kritisch wird, und nennt die Stellschraube. Typisch: Abgas und Auslassventil bei Nennleistung → anfetten oder oben herum weniger Ladedruck; Öl → Kühlung.',
          'Ziel: Programm ohne Abbruch, Kolben mindestens 120 K unter der Schmelzgrenze, Auslassventil unter seiner Grenze, Öl unter 140 °C.',
        ],
        task: 'Dauerlauf fahren; bei Grenzüberschreitung nachstimmen und wiederholen.',
        actions: [
          { label: 'λ −0,03 im Ladedruckbereich', run: (api) => api.setEcu(S.enrichBoost(api.ecu(), -0.03)) },
          { label: 'Ladedruck −10 kPa', run: (api) => api.setEcu(S.raiseBoost(api.ecu(), -10)) },
        ],
        check: (c) => {
          const r = measured(c, 'im Dauerlauf', () => true, 'program');
          if (isRes(r)) return r;
          if (r.aborted) return { ok: false, msg: `Abgebrochen: ${r.message}.` };
          const melt = c.cfg.limits.pistonMeltTemp - 273.15;
          const vmax = c.cfg.limits.exhaustValveMaxTemp - 273.15;
          if (r.piston > melt - 120) return { ok: false, msg: `Kolben ${r.piston.toFixed(0)} °C – weniger als 120 K unter der Grenze (${melt.toFixed(0)} °C). Anfetten, Klopfen beseitigen, Ladedruck reduzieren.` };
          if (r.valve > vmax) return { ok: false, msg: `Auslassventil ${r.valve.toFixed(0)} °C über seiner Grenze (${vmax.toFixed(0)} °C). Anfetten oder Ladedruck oben herum reduzieren.` };
          if (r.oil > 140) return { ok: false, msg: `Öl ${r.oil.toFixed(0)} °C – zu heiß. Kühlung verbessern oder Last reduzieren.` };
          return { ok: true, msg: `Dauerlauf bestanden: Kolben max. ${r.piston.toFixed(0)} °C, Auslassventil ${r.valve.toFixed(0)} °C, Abgas ${r.egt.toFixed(0)} °C, Öl ${r.oil.toFixed(0)} °C.` };
        },
      },
    ],
  },
];

export const lessonById = (id: string) => LESSONS.find((l) => l.id === id);
