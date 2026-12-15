/**
 * Standalone ECU configuration (MoTeC/Haltech/Link-like): settings and calibration
 * tables. See standalone.ts for the functions that use them.
 */
import type { RegulatorKind } from '../engine/injector';
import { engineRedline, type EngineConfig } from '../engine/config';
import { makeGeometry } from '../engine/geometry';
import { buildFuel, FUELS } from '../thermo/fuels';
import { CAL_IDLE_THROTTLE, CAL_IGN, CAL_MAP_AXIS, CAL_RPM_AXIS, CAL_VE, CAL_VE_ALPHAN, CAL_TPS_AXIS, CAL_SOURCE } from './defaultCalibration';
import { CALT_IDLE_THROTTLE, CALT_IGN, CALT_SOURCE, CALT_VE } from './turboCalibration';
import { makeTable1D, makeTable2D, type Axis, type EcuTable } from './tables';
import { mafFlowFromVoltage } from './sensors';

export type FuelMode = 'speedDensity' | 'alphaN' | 'maf';

export const FUEL_MODE_NAMES: Record<FuelMode, string> = {
  speedDensity: 'Speed-Density (MAP · VE)',
  alphaN: 'Alpha-N (Drosselklappe · VE)',
  maf: 'Luftmassenmesser (MAF)',
};

export type CutMode = 'spark' | 'fuel' | 'both';

export const CUT_MODE_NAMES: Record<CutMode, string> = {
  spark: 'Zündunterbrechung',
  fuel: 'Kraftstoffabschaltung',
  both: 'Zündung + Kraftstoff',
};

export type TableId =
  | 've'
  | 'veAlphaN'
  | 'mafCal'
  | 'lambda'
  | 'ign'
  | 'ignIat'
  | 'ignClt'
  | 'eoi'
  | 'deadTime'
  | 'warmup'
  | 'afterStart'
  | 'crankFuel'
  | 'accelTps'
  | 'accelClt'
  | 'filmX'
  | 'filmTau'
  | 'idleTarget'
  | 'idleBase'
  | 'chargeBlend'
  | 'baroCorr'
  | 'pedalMap'
  | 'vvtIntake'
  | 'vvtExhaust'
  | 'ltft'
  | 'boostTarget'
  | 'wgDuty'
  | 'vtgBase'
  | 'torqueDemand'
  | 'torqueLoss';

export interface EcuConfig {
  name: string;
  fuelMode: FuelMode;
  /** engine data entered in the ECU */
  engine: {
    /** charged engine: boost control, knock-limited 3-bar calibration */
    boosted?: boolean;
    /** swept volume per cylinder [cm³] */
    cylDisplacement: number;
    nCyl: number;
    /** stoichiometric AFR of the fuel as set in the ECU */
    afrStoich: number;
    /** fuel density as set in the ECU [kg/m³] */
    fuelDensity: number;
    /** shaft revolutions per working cycle (four-stroke 2, two-stroke 1, Wankel 3) */
    revsPerCycle?: number;
  };
  /** injector data as set in the ECU (may differ from the hardware!) */
  injector: {
    flowCcMin: number;
    /** rating pressure [kPa] */
    refPressure: number;
    /** regulator set pressure [kPa] */
    fuelPressure: number;
    regulator: RegulatorKind;
    /** compensate the flow for the actual differential pressure (returnless systems) */
    pressureComp: boolean;
  };
  closedLoop: {
    enabled: boolean;
    cltMin: number;
    rpmMin: number;
    rpmMax: number;
    /** above this manifold pressure the ECU runs open loop [kPa] */
    mapMax: number;
    /** delay after start [s] */
    delay: number;
    /** proportional gain [% STFT per % λ error] */
    kp: number;
    /** integral gain [% STFT per % λ error and s] */
    ki: number;
    /** STFT limit [%] */
    limit: number;
    ltft: boolean;
    /** transfer rate STFT → LTFT [1/s] */
    ltftRate: number;
    ltftLimit: number;
  };
  accel: {
    enabled: boolean;
    /** threshold [%/s] */
    tpsDotMin: number;
    /** decay time constant [s] */
    decay: number;
    /** enleanment on tip-out [%] (0 = off) */
    decelPercent: number;
    /** x-τ wall-film compensation instead of/in addition to accel enrichment */
    wallFilm: boolean;
  };
  afterStartDecay: number;
  cranking: { rpmMax: number; spark: number };
  idle: {
    enabled: boolean;
    /** active below pedal [%] */
    pedalMax: number;
    /** throttle PI [% throttle per 100 1/min], [% per 100 1/min and s] */
    kp: number;
    ki: number;
    /** dashpot: throttle opening while the speed falls [% per (100 1/min)/s] */
    kd: number;
    /** integrator limits [% throttle] */
    iMin: number;
    iMax: number;
    sparkControl: boolean;
    /** spark correction [° per 100 1/min] */
    sparkKp: number;
    sparkMin: number;
    sparkMax: number;
    /** minimum throttle opening [% of the base opening] */
    minOpen: number;
    /** idle control active up to target + window [1/min] */
    window: number;
  };
  overrun: { enabled: boolean; rpmCut: number; rpmResume: number; delay: number; cltMin: number };
  limiter: { mode: CutMode; soft: number; hard: number; softRetard: number };
  launch: { enabled: boolean; rpm: number; retard: number; maxSpeed: number; mode: CutMode };
  flatShift: { enabled: boolean; tpsMin: number; retard: number; mode: CutMode };
  fan: { on: number; off: number };
  vvt: { enabled: boolean };
  chargeTemp: { enabled: boolean };
  /**
   * boost control (charged engines): target table over speed and pedal, feed-forward
   * table of the actuator (wastegate bleed-valve duty or VTG position) over speed and
   * target, PID on the manifold pressure error; overboost protection (fuel cut)
   */
  boost: {
    enabled: boolean;
    actuator: 'wastegate' | 'vtg';
    /** PID gains in %/kPa, %/(kPa·s), %·s/kPa */
    kp: number;
    ki: number;
    kd: number;
    iLimit: number;
    /** overboost: cut above target + this [kPa] */
    overboost: number;
    /** register charging: second turbocharger above [1/min] */
    sequentialRpm: number;
    /** compound: supercharger clutch opens above [1/min] */
    clutchOffRpm: number;
    /** supercharger bypass fully open below this throttle [%] */
    bypassTps: number;
  };
  /**
   * knock control per cylinder: the knock-sensor signal (band-pass amplitude) above
   * the detection threshold retards this cylinder by a step, recovery at a constant rate
   */
  knock: { enabled: boolean; threshold: number; retardStep: number; maxRetard: number; recoveryRate: number };
  /**
   * anti-lag (Zünd-/Luft-Anti-Lag): with the pedal released above rpmMin the spark is
   * retarded far after TDC, the throttle held open and the mixture enriched – the late
   * combustion continues into the exhaust and keeps the turbine spinning
   */
  antiLag: { enabled: boolean; rpmMin: number; pedalMax: number; spark: number; throttle: number; lambda: number };
  /**
   * torque-based engine management (OEM Momentenstruktur, Bosch ME7): the pedal becomes a
   * driver torque demand (relative to the full-load torque at the speed), coordinated with
   * the torque limit; the slow air path sets the relative charge (throttle with feed-forward
   * and PI on the load), the fast ignition path retards the spark (ignition efficiency) to
   * hold a torque reserve and to cut torque faster than the manifold can empty.
   */
  torque: {
    enabled: boolean;
    /** torque reserve under load [% of the demand]: more air, spark retarded by the same amount */
    reserve: number;
    /** torque reserve at idle [%]: the spark-based idle control gets room upwards */
    reserveIdle: number;
    /** torque limit (gearbox / component protection) [% of the full-load torque] */
    limit: number;
    /** lowest ignition efficiency the fast path may use [0…1] */
    effMin: number;
    /** air path PI on the relative load [% throttle per % load], [% per % load and s] */
    kp: number;
    ki: number;
  };
  tables: Record<TableId, EcuTable>;
}

/* ---------------- defaults ---------------- */

const RPM = CAL_RPM_AXIS;
/** MAF voltage break points 1.0…5.0 V in 0.05 V steps (linear interpolation error < 0.3 %) */
const MAF_VOLT = Array.from({ length: 81 }, (_, k) => Math.round((1 + 0.05 * k) * 100) / 100);
const CLT = [-20, 0, 20, 40, 60, 80, 90, 110];
const rpmAxis: Axis = { source: 'rpm', values: RPM };

/**
 * Default λ target: λ = 1 at part load (three-way catalyst window), enrichment at
 * full load for exhaust temperature and knock margin, from 80 kPa upwards
 * (typical OEM practice, Bosch "Ottomotor-Management", Volllastanreicherung).
 */
export function lambdaDefault(rpm: number, map: number): number {
  if (map <= 80) return 1;
  const f = Math.min((map - 80) / 20, 1);
  const wot = rpm < 2500 ? 0.95 : rpm < 4000 ? 0.92 : 0.88;
  return Math.round((1 + f * (wot - 1)) * 100) / 100;
}

/** manifold-pressure axis of charged engines [kPa] (MAP sensor 3 bar) */
export const TURBO_MAP_AXIS = [20, 30, 40, 50, 60, 70, 80, 90, 100, 120, 140, 160, 180, 200, 220, 250];

/**
 * λ target of charged engines: as the NA target up to 100 kPa, above further enrichment
 * with the charge pressure (component protection: exhaust temperature at the turbine
 * inlet ≤ 950–1000 °C, knock margin; Bosch "Ottomotor-Management", Bauteilschutz),
 * −0.07 per 100 kPa, not below 0.78.
 */
export function lambdaTurbo(rpm: number, map: number): number {
  if (map <= 100) return lambdaDefault(rpm, map);
  return Math.round(Math.max(lambdaDefault(rpm, 100) - (0.07 * (map - 100)) / 100, 0.78) * 100) / 100;
}

/**
 * Intake cam advance: base (retarded) position at idle and light load – small valve
 * overlap, low residual gas, stable combustion; advanced to the full-load timing
 * (20°, centre line 110° ATDC of the default engine):
 *  - from 2000 1/min: ramp 40 → 70 kPa (part-load internal EGR, less pumping work);
 *  - up to 1000 1/min: only towards wide-open throttle (85 → 100 kPa). At low speed the
 *    overlap lasts long in milliseconds and the exhaust (≈ 100 kPa) pushes back into the
 *    throttled manifold: with 20° advance at 800 1/min and 80 kPa the model shows ≈ 50 %
 *    residual gas and a third of the torque (Merker "Grundlagen Verbrennungsmotoren",
 *    variable Ventilsteuerung: Leerlauf mit minimaler Ventilüberschneidung);
 *  - linear blend in between.
 */
function vvtDefault(rpm: number, map: number): number {
  const high = Math.min(Math.max((map - 40) / 30, 0), 1);
  const low = Math.min(Math.max((map - 85) / 15, 0), 1);
  const w = Math.min(Math.max((rpm - 1000) / 1000, 0), 1);
  return Math.round((w * high + (1 - w) * low) * 20);
}

/** end of injection: closed-valve injection at low speed, earlier at high speed */
function eoiDefault(rpm: number): number {
  return rpm < 3000 ? 60 : rpm < 5000 ? 90 : 150;
}

export interface EcuEngineData {
  /** charged engine (MAP axis to 250 kPa, boost control) */
  boosted?: boolean;
  boostActuator?: 'wastegate' | 'vtg';
  cylDisplacement: number;
  nCyl: number;
  afrStoich: number;
  fuelDensity: number;
  injectorFlow?: number;
  /** rev limit of the engine [1/min] (start of the soft limiter) */
  redline?: number;
  /**
   * shaft revolutions per working cycle of one cylinder (four-stroke 2, two-stroke 1,
   * Wankel chamber 3): sets the cycle period of the fuel calculation
   */
  revsPerCycle?: number;
}

/**
 * Engine data the ECU is programmed with, taken from the engine build: displacement per
 * cylinder [cm³], cylinder count, stoichiometric AFR and liquid density of the fuel, and the
 * fitted injector size [cm³/min].
 */
export function ecuEngineData(cfg: EngineConfig): EcuEngineData {
  const spec = FUELS[cfg.fuelId];
  if (!spec) throw new Error(`Unbekannter Kraftstoff ${cfg.fuelId}`);
  const f = buildFuel(spec);
  return {
    cylDisplacement: Math.round(makeGeometry(cfg.geometry).Vd * 1e7) / 10,
    nCyl: cfg.layout.cylinders.length,
    afrStoich: Math.round(f.afrStoich * 100) / 100,
    fuelDensity: Math.round(f.density),
    injectorFlow: cfg.injection.injector.flowCcMin,
    boosted: !!cfg.boost && cfg.boost.kind !== 'none',
    boostActuator: cfg.boost?.turbo.turbine.vtg ? 'vtg' : 'wastegate',
    redline: engineRedline(cfg),
    revsPerCycle: makeGeometry(cfg.geometry).revsPerCycle,
  };
}

export function defaultEcuConfig(engine?: EcuEngineData): EcuConfig {
  const e = engine ?? { cylDisplacement: 499.6, nCyl: 4, afrStoich: 14.2, fuelDensity: 745 };
  const rnd = (v: number, d: number) => Math.round(v * 10 ** d) / 10 ** d;
  // charged engines: 3-bar MAP axis and the turbo base calibration (turboCalibration.ts)
  const turbo = !!e.boosted;
  const MAPK = turbo ? TURBO_MAP_AXIS : CAL_MAP_AXIS;
  const mapAxis: Axis = { source: 'map', values: MAPK };
  /** grid helper: values given row by row (MAP rows, rpm columns) */
  const grid = (id: TableId, name: string, unit: string, z: number[][], x: Axis, y: Axis, opt: { min: number; max: number; decimals: number; help: string }) =>
    makeTable2D(id, name, unit, x, y, (xv, yv) => z[y.values.indexOf(yv)][x.values.indexOf(xv)], opt);
  const lam = turbo ? lambdaTurbo : lambdaDefault;
  const vvtAt = (r: number, m: number) => vvtDefault(r, Math.min(m, 105));
  const idleThr = turbo ? CALT_IDLE_THROTTLE : CAL_IDLE_THROTTLE;
  const src = turbo ? CALT_SOURCE : CAL_SOURCE;
  const tables: Record<TableId, EcuTable> = {
    ve: grid('ve', 'Füllung VE (Speed-Density)', '%', turbo ? CALT_VE : CAL_VE, rpmAxis, mapAxis, {
      min: 0,
      max: 150,
      decimals: 1,
      help: `Volumetrischer Wirkungsgrad, bezogen auf Saugrohrdruck und Ladungstemperatur: m_Luft = VE · p_MAP · V_Zyl / (R · T_Ladung). ${src}`,
    }),
    veAlphaN: grid('veAlphaN', 'Füllung VE (Alpha-N)', '%', CAL_VE_ALPHAN, rpmAxis, { source: 'tps', values: CAL_TPS_AXIS }, {
      min: 0,
      max: 150,
      decimals: 1,
      help: `Füllung über Drosselklappenwinkel und Drehzahl, bezogen auf Umgebungsdruck und Ladungstemperatur: m_Luft = VE · p_baro · V_Zyl / (R · T_Ladung). ${CAL_SOURCE}`,
    }),
    mafCal: makeTable1D(
      'mafCal',
      'LMM-Kennlinie',
      'kg/h',
      'mafVolt',
      MAF_VOLT,
      MAF_VOLT.map((u) => rnd(mafFlowFromVoltage(u), 2)),
      { min: 0, max: 2000, decimals: 2, help: 'Umrechnung der Ausgangsspannung des Heißfilm-Luftmassenmessers in den Luftmassenstrom (Herstellerkennlinie). Die Kennlinie ist stark nichtlinear (Luftmasse ∝ U⁸), daher feine Stützstellen (0,05 V) wie in Serien-Steuergeräten.' },
    ),
    lambda: grid('lambda', 'Lambda-Soll', 'λ', MAPK.map((m) => RPM.map((r) => lam(r, m))), rpmAxis, mapAxis, {
      min: 0.6,
      max: 1.3,
      decimals: 2,
      help: 'Ziel-Lambda. Teillast λ = 1 (Katalysator), Volllast fett für Bauteilschutz (Abgastemperatur) und Klopfreserve.',
    }),
    ign: grid('ign', 'Zündwinkel Basis', '°v.OT', turbo ? CALT_IGN : CAL_IGN, rpmAxis, mapAxis, {
      min: -10,
      max: 50,
      decimals: 1,
      help: `Grundzündwinkel. Im Leerlaufbereich bewusst später als MBT (Momentenreserve für die Leerlaufregelung über die Zündung)${turbo ? ', im Ladebereich klopfbegrenzt' : ''}. ${src}`,
    }),
    ignIat: makeTable1D('ignIat', 'Zündkorrektur Ansauglufttemp.', '°', 'iat', [-20, 0, 20, 40, 50, 60, 80], [1, 1, 0, -1, -2, -3, -5], {
      min: -20,
      max: 10,
      decimals: 1,
      help: 'Spätverstellung bei heißer Ansaugluft (Klopfneigung steigt mit der Endgastemperatur).',
    }),
    ignClt: makeTable1D('ignClt', 'Zündkorrektur Kühlmitteltemp.', '°', 'clt', CLT, [6, 5, 4, 2, 1, 0, 0, -2], {
      min: -20,
      max: 15,
      decimals: 1,
      help: 'Frühverstellung bei kaltem Motor (langsamere Verbrennung), Spätverstellung bei Überhitzung.',
    }),
    eoi: grid('eoi', 'Einspritzende', '°KW v. LW-OT', MAPK.map(() => RPM.map((r) => eoiDefault(r))), rpmAxis, mapAxis, {
      min: 0,
      max: 360,
      decimals: 0,
      help: 'Einspritzende in °KW vor dem Ladungswechsel-OT (Saugrohreinspritzung, vorgelagert bei geschlossenem Einlassventil).',
    }),
    deadTime: makeTable1D('deadTime', 'Injektor-Totzeit', 'ms', 'vbat', [8, 10, 12, 13, 14, 15, 16], [2.2, 1.45, 1.05, 0.93, 0.83, 0.76, 0.7], {
      min: 0,
      max: 5,
      decimals: 3,
      help: 'Ansprechverzug des Einspritzventils über der Batteriespannung (Öffnungs- minus Schließverzug). Muss zum verbauten Injektor passen.',
    }),
    warmup: makeTable1D('warmup', 'Warmlaufanreicherung', '%', 'clt', CLT, [150, 135, 122, 112, 105, 101, 100, 100], {
      min: 50,
      max: 300,
      decimals: 0,
      help: 'Kraftstoffmenge in % bei kaltem Motor (schlechte Verdampfung an kalten Kanalwänden).',
    }),
    afterStart: makeTable1D('afterStart', 'Nachstartanreicherung', '%', 'clt', CLT, [60, 45, 30, 20, 12, 6, 4, 2], {
      min: 0,
      max: 200,
      decimals: 0,
      help: 'Zusätzlicher Kraftstoff direkt nach dem Start, klingt mit der Nachstart-Zeitkonstante ab.',
    }),
    crankFuel: makeTable1D('crankFuel', 'Startmenge', 'mg/Zyl', 'clt', CLT, [180, 130, 95, 70, 55, 45, 42, 40], {
      min: 0,
      max: 500,
      decimals: 0,
      help: 'Kraftstoffmasse je Zylinder und Arbeitsspiel beim Anlassen (Wandfilm muss erst aufgebaut werden).',
    }),
    accelTps: makeTable1D('accelTps', 'Beschleunigungsanreicherung', '%', 'tpsDot', [20, 50, 100, 200, 400, 800, 1600], [5, 10, 18, 28, 40, 55, 70], {
      min: 0,
      max: 300,
      decimals: 0,
      help: 'Zusatzmenge in % über der Öffnungsgeschwindigkeit der Drosselklappe (gleicht den Wandfilmaufbau aus).',
    }),
    accelClt: makeTable1D('accelClt', 'Beschl.-Anreicherung Temperaturfaktor', '%', 'clt', CLT, [250, 200, 160, 130, 110, 100, 100, 100], {
      min: 0,
      max: 500,
      decimals: 0,
      help: 'Faktor auf die Beschleunigungsanreicherung bei kaltem Motor (größerer Wandfilm).',
    }),
    filmX: makeTable1D('filmX', 'Wandfilm: Anlagerungsanteil X', '%', 'map', [20, 40, 60, 80, 100], [18, 21, 24, 27, 30], {
      min: 0,
      max: 90,
      decimals: 0,
      help: 'Anteil des eingespritzten Kraftstoffs, der sich als Film an der Kanalwand anlagert (Modell der ECU, x-τ nach Aquino).',
    }),
    filmTau: makeTable2D(
      'filmTau',
      'Wandfilm: Verdampfungszeitkonstante τ',
      's',
      { source: 'rpm', values: [800, 1500, 3000, 5000, 8000] },
      { source: 'clt', values: [20, 40, 60, 80, 90] },
      (r, c) => rnd(0.12 * 0.7 * Math.sqrt(3000 / r) * Math.exp((363 - (c + 273.15)) / 35), 3),
      { min: 0.005, max: 5, decimals: 3, help: 'Zeitkonstante, mit der der Wandfilm verdampft (Modell der ECU).' },
    ),
    idleTarget: makeTable1D('idleTarget', 'Leerlauf-Solldrehzahl', '1/min', 'clt', CLT, [1300, 1200, 1100, 1000, 900, 820, 800, 850], {
      min: 400,
      max: 3000,
      decimals: 0,
      help: 'Solldrehzahl im Leerlauf über der Kühlmitteltemperatur.',
    }),
    // warm value from the base calibration (zero brake torque at 800 1/min), cold values
    // scaled with the relative air demand of the cold engine (higher friction and idle speed)
    idleBase: makeTable1D('idleBase', 'Leerlauf-Grundöffnung', '%', 'clt', CLT, [2.05, 1.82, 1.59, 1.36, 1.18, 1.05, 1, 1.05].map((f) => rnd(f * idleThr, 2)), {
      min: 0,
      max: 20,
      decimals: 2,
      help: 'Vorsteuerung der Drosselklappenöffnung im Leerlauf (Luftbedarf für Reibung und Nebenaggregate).',
    }),
    chargeBlend: makeTable1D('chargeBlend', 'Ladungstemperatur: Anteil Kühlmittel', '%', 'airflow', [10, 30, 60, 120, 250, 500], [40, 30, 20, 12, 7, 4], {
      min: 0,
      max: 100,
      decimals: 0,
      help: 'Ladungstemperatur = T_Ansaug + Anteil · (T_Kühlmittel − T_Ansaug). Bei wenig Luftdurchsatz wird die Luft stärker an den Kanalwänden erwärmt.',
    }),
    baroCorr: makeTable1D('baroCorr', 'Höhenkorrektur (Alpha-N)', '%', 'baro', [70, 80, 90, 100, 105], [100, 100, 100, 100, 100], {
      min: 50,
      max: 150,
      decimals: 1,
      help: 'Zusätzliche Korrektur im Alpha-N-Modus über dem Umgebungsdruck (der Druck selbst ist in der Luftdichte schon enthalten).',
    }),
    pedalMap: makeTable2D(
      'pedalMap',
      'Fahrpedal → Drosselklappe',
      '%',
      { source: 'rpm', values: [800, 2000, 4000, 6000, 8000] },
      { source: 'pedal', values: [0, 5, 10, 20, 30, 40, 50, 60, 70, 80, 90, 100] },
      (_r, p) => rnd(100 * Math.pow(p / 100, 1.6), 1),
      { min: 0, max: 100, decimals: 1, help: 'E-Gas: Drosselklappen-Sollwert über Fahrpedal und Drehzahl (progressiv für feinfühlige Teillast).' },
    ),
    vvtIntake: grid('vvtIntake', 'Einlassnocken-Verstellung', '°KW früh', MAPK.map((m) => RPM.map((r) => vvtAt(r, m))), rpmAxis, mapAxis, {
      min: 0,
      max: 60,
      decimals: 0,
      help: 'Sollwert der Einlass-Nockenwellenverstellung (nur wirksam, wenn der Motor einen Versteller hat).',
    }),
    vvtExhaust: grid('vvtExhaust', 'Auslassnocken-Verstellung', '°KW', MAPK.map(() => RPM.map(() => 0)), rpmAxis, mapAxis, {
      min: 0,
      max: 60,
      decimals: 0,
      help: 'Sollwert der Auslass-Nockenwellenverstellung (nur wirksam, wenn der Motor einen Versteller hat).',
    }),
    ltft: grid('ltft', 'Langzeitadaption (LTFT)', '%', MAPK.map(() => RPM.map(() => 0)), rpmAxis, mapAxis, {
      min: -25,
      max: 25,
      decimals: 1,
      help: 'Gelernte Gemischkorrektur je Betriebspunkt. Wird bei aktiver Lambdaregelung aus der Kurzzeitkorrektur übernommen.',
    }),
    boostTarget: makeTable2D(
      'boostTarget',
      'Ladedruck-Soll',
      'kPa abs.',
      { source: 'rpm', values: [1000, 1500, 2000, 2500, 3000, 4000, 5000, 6000, 7000] },
      { source: 'pedal', values: [0, 20, 40, 60, 80, 100] },
      (r, p) => {
        // full-load curve: rising from 1500 1/min to the plateau of 200 kPa, slightly
        // lower at the top end (turbine choke / exhaust temperature); part pedal blends
        // from ambient towards the full-load value
        const wot = r <= 1500 ? 140 : r <= 2500 ? 140 + ((r - 1500) / 1000) * 60 : r <= 5000 ? 200 : 200 - ((r - 5000) / 2000) * 20;
        return Math.round(100 + Math.max((p - 30) / 70, 0) * (wot - 100));
      },
      { min: 80, max: 300, decimals: 0, help: 'Soll-Saugrohrdruck (absolut) über Drehzahl und Fahrpedal. Unter Umgebungsdruck regelt die Drosselklappe die Last.' },
    ),
    wgDuty: makeTable2D(
      'wgDuty',
      'Wastegate-Tastverhältnis (Vorsteuerung)',
      '%',
      { source: 'rpm', values: [1500, 2500, 3500, 4500, 5500, 6500] },
      { source: 'map', values: [100, 140, 180, 220, 260] },
      (_r, m) => Math.round(Math.min(Math.max((m - 150) * 0.6, 0), 80)),
      {
        min: 0,
        max: 100,
        decimals: 0,
        help: 'Vorsteuerung des Taktventils über Drehzahl und Ladedruck-Soll (y-Achse). 0 % = voller Steuerdruck auf der Dose (Wastegate öffnet bei Federdruck), 100 % = Dose entlüftet (Wastegate bleibt zu).',
      },
    ),
    vtgBase: makeTable2D(
      'vtgBase',
      'VTG-Position (Vorsteuerung)',
      '% offen',
      { source: 'rpm', values: [1000, 2000, 3000, 4000, 5000, 6000, 7000] },
      { source: 'map', values: [100, 140, 180, 220, 260] },
      (r, m) => Math.round(Math.min(Math.max(20 + (r - 1000) / 80 - (m - 100) / 6, 5), 100)),
      { min: 0, max: 100, decimals: 0, help: 'Vorsteuerung der Leitschaufelstellung über Drehzahl und Ladedruck-Soll. Kleine Werte = Schaufeln zu (kleiner Querschnitt, mehr Ladedruck).' },
    ),
    torqueDemand: makeTable2D(
      'torqueDemand',
      'Fahrerwunsch-Moment',
      '% Volllast',
      { source: 'rpm', values: [800, 2000, 4000, 6000, 8000] },
      { source: 'pedal', values: [0, 10, 20, 30, 40, 50, 60, 70, 80, 90, 100] },
      (_r, p) => rnd(100 * Math.pow(p / 100, 1.3), 1),
      {
        min: 0,
        max: 100,
        decimals: 1,
        help: 'Momentenstruktur: Fahrpedal → Wunschmoment (an der Kupplung) in % des Volllastmoments bei dieser Drehzahl. Nur wirksam, wenn die Momentenstruktur eingeschaltet ist.',
      },
    ),
    torqueLoss: makeTable1D('torqueLoss', 'Verlustmoment (Reibung + Ladungswechsel)', '% Volllast', 'rpm', [800, 2000, 3000, 4000, 6000, 8000], [16, 17, 18, 19, 22, 26], {
      min: 0,
      max: 60,
      decimals: 1,
      help: 'Momentenstruktur: Reibung, Ladungswechsel und Nebenaggregate in % des inneren Volllastmoments. Die Füllung für das Wunschmoment ist Verlust + Wunsch · (1 − Verlust); bei 0 % Pedal deckt sie gerade die Verluste (Moment an der Kupplung ≈ 0).',
    }),
  };
  return {
    name: 'Basis-Kalibrierung',
    fuelMode: 'speedDensity',
    engine: { boosted: turbo, cylDisplacement: e.cylDisplacement, nCyl: e.nCyl, afrStoich: e.afrStoich, fuelDensity: e.fuelDensity, revsPerCycle: e.revsPerCycle ?? 2 },
    injector: { flowCcMin: e.injectorFlow ?? 250, refPressure: 300, fuelPressure: 300, regulator: 'manifold', pressureComp: true },
    closedLoop: { enabled: true, cltMin: 60, rpmMin: 600, rpmMax: e.redline ?? 7000, mapMax: 85, delay: 5, kp: 0.1, ki: 1.0, limit: 25, ltft: true, ltftRate: 0.2, ltftLimit: 20 },
    accel: { enabled: true, tpsDotMin: 20, decay: 0.25, decelPercent: 0, wallFilm: false },
    afterStartDecay: 15,
    cranking: { rpmMax: 400, spark: 5 },
    idle: { enabled: true, pedalMax: 1, kp: 0.1, ki: 0.25, kd: 0.8, iMin: -0.5, iMax: 2, minOpen: 70, sparkControl: true, sparkKp: 3, sparkMin: -10, sparkMax: 10, window: 600 },
    overrun: { enabled: true, rpmCut: 1600, rpmResume: 1200, delay: 0.5, cltMin: 40 },
    limiter: { mode: 'spark', soft: e.redline ?? 7000, hard: (e.redline ?? 7000) + 300, softRetard: 5 },
    launch: { enabled: false, rpm: 4000, retard: 10, maxSpeed: 5, mode: 'spark' },
    flatShift: { enabled: false, tpsMin: 80, retard: 10, mode: 'spark' },
    fan: { on: 98, off: 92 },
    vvt: { enabled: true },
    chargeTemp: { enabled: true },
    boost: { enabled: turbo, actuator: e.boostActuator ?? 'wastegate', kp: 0.6, ki: 2.0, kd: 0.02, iLimit: 40, overboost: 40, sequentialRpm: 3200, clutchOffRpm: 3500, bypassTps: 60 },
    knock: { enabled: true, threshold: 0.6, retardStep: 1.5, maxRetard: 12, recoveryRate: 1 },
    antiLag: { enabled: false, rpmMin: 3000, pedalMax: 5, spark: -25, throttle: 20, lambda: 0.85 },
    torque: { enabled: false, reserve: 0, reserveIdle: 0, limit: 100, effMin: 0.6, kp: 0.05, ki: 10 },
    tables,
  };
}

export function cloneEcu(c: EcuConfig): EcuConfig {
  return JSON.parse(JSON.stringify(c)) as EcuConfig;
}

/** completes a stored (older or partial) ECU configuration with the defaults */
export function normalizeEcu(c: unknown): EcuConfig {
  const d = defaultEcuConfig();
  if (!c || typeof c !== 'object') return d;
  const o = c as Partial<EcuConfig>;
  const out = cloneEcu(d);
  for (const k of Object.keys(d) as (keyof EcuConfig)[]) {
    if (k === 'tables') continue;
    const v = (o as Record<string, unknown>)[k];
    if (v === undefined) continue;
    const base = out[k];
    (out as unknown as Record<string, unknown>)[k] = base && typeof base === 'object' && !Array.isArray(base) ? { ...(base as object), ...(v as object) } : v;
  }
  if (o.tables) for (const id of Object.keys(d.tables) as TableId[]) if (o.tables[id]) out.tables[id] = o.tables[id];
  return out;
}

export const TABLE_GROUPS: { title: string; ids: TableId[] }[] = [
  { title: 'Kraftstoff', ids: ['ve', 'veAlphaN', 'mafCal', 'lambda', 'eoi', 'deadTime', 'chargeBlend', 'baroCorr', 'ltft'] },
  { title: 'Zündung', ids: ['ign', 'ignIat', 'ignClt'] },
  { title: 'Start & Warmlauf', ids: ['crankFuel', 'afterStart', 'warmup'] },
  { title: 'Übergang', ids: ['accelTps', 'accelClt', 'filmX', 'filmTau'] },
  { title: 'Leerlauf & E-Gas', ids: ['idleTarget', 'idleBase', 'pedalMap', 'torqueDemand', 'torqueLoss'] },
  { title: 'Nockenwellen', ids: ['vvtIntake', 'vvtExhaust'] },
  { title: 'Aufladung', ids: ['boostTarget', 'wgDuty', 'vtgBase'] },
];
