/**
 * Phase 7: presets of real production engines.
 *
 * Each preset is a complete EngineConfig built from published data (bore, stroke,
 * compression ratio, valve sizes, cam data where published, layout) plus estimates
 * for what manufacturers do not publish (port flow, pipe lengths, wall temperatures).
 * Every estimate is marked in the source comment of the preset.
 *
 * Validation target (Phase 7): rated power and peak torque from the full-load
 * simulation within ±8 % of the manufacturer's figures (validation/presets.ts).
 * The full-load operating point per speed (cam phasing, VTEC, boost target, λ) and
 * the knock-limited spark advance are part of the preset – they are the "factory
 * calibration" the manufacturer's figures were measured with. The spark table is
 * produced by `scripts/calibratePresets.ts` (knock-limited MBT search).
 */
import { BOOST_PRESETS, defaultBoost } from '../boost/config';
import { COMPRESSOR_PRESETS, generateCompressorMap } from '../boost/compressor';
import { defaultEngine, type EngineConfig, type OperatingPoint } from '../engine/config';
import { layoutPreset, rotaryLayout } from '../engine/layout';
import { makeGeometry } from '../engine/geometry';
import { DEFAULT_EXPANSION_CHAMBER, geometricFromTrapped } from '../engine/ports';
import type { VvaState } from '../engine/valvetrain';

export type RatingStandard = 'EWG80/1269' | 'SAE J1349' | 'DIN 70020';

export interface PresetReference {
  /** rated power [kW] */
  powerKW: number;
  /** speed of rated power [1/min] */
  powerRpm: number;
  /** peak torque [Nm] */
  torqueNm: number;
  /** speed (or plateau) of peak torque [1/min] */
  torqueRpm: number | [number, number];
  standard: RatingStandard;
  /** where the figures come from */
  source: string;
}

export interface EnginePreset {
  id: string;
  /** short display name */
  name: string;
  /** manufacturer engine code */
  code: string;
  /** vehicle(s) the rating belongs to */
  vehicle: string;
  description: string;
  build: () => EngineConfig;
  reference: PresetReference;
  /** factory full-load operating point at a given speed (cam phasing, boost, λ) */
  fullLoad: (rpm: number) => Omit<OperatingPoint, 'rpm' | 'throttle' | 'sparkAdvance' | 'ambient'>;
  /** knock-limited MBT at full load: [rpm, °KW BTDC] */
  sparkTable: [number, number][];
  /** speeds of the full-load validation curve [1/min] */
  curveRpms: number[];
  /** factory rev limit (start of the limiter) [1/min] */
  redline: number;
  /** what is estimated rather than published */
  estimated: string[];
  /** full-load bsfc used to size the injectors [kg/kWh] (default 0.32) */
  bsfcRated?: number;
  /**
   * validation tolerance if it differs from the ±8 % of the four-stroke presets, with
   * the reason (model limits documented in the README)
   */
  tolerance?: { value: number; reason: string };
}

/** interpolate a [x, y] table (clamped) */
export function interp(table: [number, number][], x: number): number {
  if (x <= table[0][0]) return table[0][1];
  for (let i = 1; i < table.length; i++) {
    if (x <= table[i][0]) {
      const [x0, y0] = table[i - 1];
      const [x1, y1] = table[i];
      return y0 + ((y1 - y0) * (x - x0)) / (x1 - x0);
    }
  }
  return table[table.length - 1][1];
}

/** flow-bench table scaled from the standard 4V table (heads with better ports) */
function scaledFlow(t: { lOverD: number[]; cf: number[] }, f: number) {
  return { lOverD: [...t.lOverD], cf: t.cf.map((c) => Math.round(c * f * 1000) / 1000) };
}

const vva = (intakeAdvance: number, exhaustRetard = 0, liftFraction = 1): VvaState => ({ intakeAdvance, exhaustRetard, liftFraction });

/* ------------------------------------------------------------------ */
/* Honda K20A2 – Civic Type R (EP3), 2.0 l R4, i-VTEC                  */
/* ------------------------------------------------------------------ */

function hondaK20A2(): EngineConfig {
  const e = defaultEngine();
  e.name = 'Honda K20A2 2,0 l i-VTEC (Civic Type R EP3)';
  e.geometry = { ...e.geometry, bore: 0.086, stroke: 0.086, conRod: 0.139, compressionRatio: 11.0 };
  // low-speed cam (VTC base position) and high-speed (VTEC) cam
  e.intakeValve = { ...e.intakeValve, diameter: 0.035, cam: { duration1mm: 222, maxLift: 0.0105, centerline: 130, sharpness: 0.55 } };
  e.exhaustValve = { ...e.exhaustValve, diameter: 0.030, cam: { duration1mm: 220, maxLift: 0.0098, centerline: 112, sharpness: 0.55 } };
  e.valvetrain = {
    ...e.valvetrain,
    vva: {
      ...e.valvetrain.vva,
      intakePhaser: true,
      phaserRange: 50,
      vtec: true,
      vtecSwitchRpm: 5800,
      intakeHigh: { duration1mm: 252, maxLift: 0.0119, centerline: 130, sharpness: 0.6 },
      exhaustHigh: { duration1mm: 246, maxLift: 0.0108, centerline: 112, sharpness: 0.6 },
    },
  };
  e.intake = { ...e.intake, throttleDiameter: 0.062, runner: { length: 0.34, diameter: 0.043 }, plenumVolume: 3.2e-3 };
  e.exhaust = { ...e.exhaust, manifold: '4-2-1' };
  e.fuelId = 'superplus98';
  return e;
}

/* ------------------------------------------------------------------ */
/* Mazda B6ZE – MX-5 NA 1.6, R4 4V DOHC                                 */
/* ------------------------------------------------------------------ */

function mazdaB6ZE(): EngineConfig {
  const e = defaultEngine();
  e.name = 'Mazda B6ZE 1,6 l 16V (MX-5 NA)';
  e.layout = layoutPreset('R4', 0.088);
  e.geometry = { ...e.geometry, bore: 0.078, stroke: 0.0836, conRod: 0.1333, compressionRatio: 9.4 };
  e.masses = { ...e.masses, piston: 0.32, conRod: 0.45 };
  e.intakeValve = { ...e.intakeValve, diameter: 0.029, cam: { duration1mm: 220, maxLift: 0.0075, centerline: 104, sharpness: 0.5 } };
  e.exhaustValve = { ...e.exhaustValve, diameter: 0.025, cam: { duration1mm: 220, maxLift: 0.0075, centerline: 106, sharpness: 0.5 } };
  e.valvetrain = {
    ...e.valvetrain,
    follower: 'bucket',
    vva: { ...e.valvetrain.vva, intakePhaser: false, exhaustPhaser: false, vtec: false, valvetronic: false },
  };
  // vane-type air-flow meter in the duct: higher loss coefficient than a plain filter
  e.intake = { ...e.intake, throttleDiameter: 0.055, filterZeta: 3.0, runner: { length: 0.40, diameter: 0.038 }, plenumVolume: 2.6e-3, duct: { length: 0.4, diameter: 0.06 } };
  e.exhaust = {
    ...e.exhaust,
    manifold: '4-2-1',
    primary: { length: 0.33, diameter: 0.035 },
    secondary: { length: 0.35, diameter: 0.042 },
    downpipe: { length: 0.5, diameter: 0.050 },
    midpipe: { length: 1.3, diameter: 0.050 },
    tailpipe: { length: 0.5, diameter: 0.050 },
  };
  e.combustion = { ...e.combustion, turbulence: 0.7 };
  e.fuelId = 'super95';
  return e;
}

/* ------------------------------------------------------------------ */
/* BMW S54B32 – M3 E46, 3.2 l R6, double VANOS                          */
/* ------------------------------------------------------------------ */

function bmwS54(): EngineConfig {
  const e = defaultEngine();
  e.name = 'BMW S54B32 3,2 l R6 (M3 E46)';
  e.layout = layoutPreset('R6', 0.091);
  e.geometry = { ...e.geometry, bore: 0.087, stroke: 0.091, conRod: 0.139, compressionRatio: 11.5 };
  e.masses = { ...e.masses, piston: 0.40, conRod: 0.55, crankJ: 0.09, flywheelJ: 0.12 };
  // motorsport-derived heads: ports ≈ 6–8 % better than the standard 4V table (estimated)
  e.intakeValve = { ...e.intakeValve, diameter: 0.035, flowTable: scaledFlow(e.intakeValve.flowTable, 1.06), cam: { duration1mm: 240, maxLift: 0.0118, centerline: 125, sharpness: 0.6 } };
  e.exhaustValve = { ...e.exhaustValve, diameter: 0.0305, flowTable: scaledFlow(e.exhaustValve.flowTable, 1.08), cam: { duration1mm: 240, maxLift: 0.0118, centerline: 110, sharpness: 0.6 } };
  e.valvetrain = {
    ...e.valvetrain,
    follower: 'bucket',
    springI: { ...e.valvetrain.springI, rate: 55000, preload: 280 },
    springE: { ...e.valvetrain.springE, rate: 55000, preload: 280 },
    vva: { ...e.valvetrain.vva, intakePhaser: true, exhaustPhaser: true, phaserRange: 60, vtec: false, valvetronic: false },
  };
  // six individual throttles → equivalent single throttle of the same total area
  e.intake = {
    ...e.intake,
    throttleDiameter: 0.0475 * Math.sqrt(6),
    plenumVolume: 6.0e-3,
    runner: { length: 0.48, diameter: 0.046 },
    duct: { length: 0.3, diameter: 0.09 },
    inlet: { length: 0.3, diameter: 0.09 },
    airboxVolume: 12e-3,
  };
  e.exhaust = {
    ...e.exhaust,
    manifold: '4-2-1',
    primary: { length: 0.80, diameter: 0.040 },
    secondary: { length: 0.25, diameter: 0.055 },
    // twin-pipe system (2 × 60 mm) as one pipe of the same area
    downpipe: { length: 0.5, diameter: 0.085 },
    catVolume: 2.4e-3,
    catZeta: 0.6,
    midpipe: { length: 1.3, diameter: 0.085 },
    mufflerVolume: 14e-3,
    mufflerZeta: 0.6,
    tailpipe: { length: 0.5, diameter: 0.085 },
  };
  e.fuelId = 'superplus98';
  return e;
}

/* ------------------------------------------------------------------ */
/* GM LS3 – Corvette C6, 6.2 l V8 OHV 2V                                */
/* ------------------------------------------------------------------ */

function gmLS3(): EngineConfig {
  const e = defaultEngine();
  e.name = 'GM LS3 6,2 l V8 OHV (Corvette C6)';
  e.layout = layoutPreset('V8-cross', 0.1118);
  e.geometry = { ...e.geometry, bore: 0.10325, stroke: 0.092, conRod: 0.1549, compressionRatio: 10.7, headAreaFactor: 1.15 };
  e.masses = { piston: 0.52, conRod: 0.62, conRodRotFraction: 0.67, rotBalance: 0.5, crankJ: 0.15, flywheelJ: 0.18 };
  // rectangular-port L92/LS3 heads: ≈ 320 cfm @ 28" H₂O on the 55 mm intake valve,
  // i.e. C_f ≈ 0.59 at L/D 0.28 (≈ +6 % on the standard table); exhaust ≈ +8 %
  const flowTable = scaledFlow(e.intakeValve.flowTable, 1.06);
  e.intakeValve = { count: 1, diameter: 0.055, stemDiameter: 0.008, cam: { duration1mm: 220, maxLift: 0.014, centerline: 116, sharpness: 0.5 }, flowTable, reverseFactor: 0.9 };
  e.exhaustValve = { count: 1, diameter: 0.0404, stemDiameter: 0.008, cam: { duration1mm: 228, maxLift: 0.0133, centerline: 118, sharpness: 0.5 }, flowTable: scaledFlow(e.exhaustValve.flowTable, 1.08), reverseFactor: 0.9 };
  const spring = { rate: 50000, preload: 400, valveMass: 0.095, retainerMass: 0.012, springMass: 0.07, followerMass: 0.09, damping: 0.05, restitution: 0.3, valveAngle: 15, clearanceTDC: 0.004 };
  e.valvetrain = {
    follower: 'rocker',
    springI: { ...spring },
    springE: { ...spring, valveMass: 0.085 },
    dynamics: true,
    vva: { ...e.valvetrain.vva, intakePhaser: false, exhaustPhaser: false, vtec: false, valvetronic: false, intakeHigh: { ...e.intakeValve.cam }, exhaustHigh: { ...e.exhaustValve.cam } },
  };
  e.intake = {
    ...e.intake,
    airboxVolume: 12e-3,
    filterZeta: 0.8,
    inlet: { length: 0.3, diameter: 0.10 },
    duct: { length: 0.4, diameter: 0.10 },
    throttleDiameter: 0.090,
    throttleShaft: 0.010,
    plenumVolume: 5.5e-3,
    runner: { length: 0.42, diameter: 0.052 },
  };
  e.exhaust = {
    ...e.exhaust,
    // cast "shorty" manifolds with individual runners into one collector per bank
    manifold: '4-1',
    primary: { length: 0.75, diameter: 0.045 },
    secondary: { length: 0, diameter: 0.05 },
    collectorVolume: 0.6e-3,
    bankJoin: 'dual',
    downpipe: { length: 0.6, diameter: 0.070 },
    catVolume: 2.0e-3,
    midpipe: { length: 1.8, diameter: 0.070 },
    mufflerVolume: 12e-3,
    tailpipe: { length: 0.6, diameter: 0.070 },
  };
  e.combustion = { ...e.combustion, flameTravelFactor: 0.55 };
  e.heat = { ...e.heat, Thead: 500 };
  e.fuelId = 'superplus98';
  return e;
}

/* ------------------------------------------------------------------ */
/* VW EA113 2.0 TFSI (BWA) – Golf V GTI, R4 turbo DI                    */
/* ------------------------------------------------------------------ */

function vwEA113(): EngineConfig {
  const e = defaultEngine();
  e.name = 'VW EA113 2,0 TFSI (Golf V GTI, BWA)';
  e.geometry = { ...e.geometry, bore: 0.0825, stroke: 0.0928, conRod: 0.144, compressionRatio: 10.3 };
  e.layout = layoutPreset('R4', 0.088);
  e.masses = { ...e.masses, piston: 0.42, conRod: 0.55 };
  e.intakeValve = { ...e.intakeValve, diameter: 0.033, cam: { duration1mm: 216, maxLift: 0.0097, centerline: 128, sharpness: 0.55 } };
  e.exhaustValve = { ...e.exhaustValve, diameter: 0.028, cam: { duration1mm: 216, maxLift: 0.0097, centerline: 106, sharpness: 0.55 } };
  e.valvetrain = { ...e.valvetrain, vva: { ...e.valvetrain.vva, intakePhaser: true, phaserRange: 42, vtec: false, valvetronic: false } };
  e.intake = { ...e.intake, duct: { length: 0.45, diameter: 0.06 }, throttleDiameter: 0.060, plenumVolume: 2.5e-3, runner: { length: 0.25, diameter: 0.040 } };
  e.exhaust = {
    ...e.exhaust,
    manifold: 'log',
    primary: { length: 0.20, diameter: 0.035 },
    secondary: { length: 0, diameter: 0.045 },
    collectorVolume: 0.35e-3,
    downpipe: { length: 0.5, diameter: 0.060 },
    midpipe: { length: 1.3, diameter: 0.060 },
    tailpipe: { length: 0.6, diameter: 0.060 },
    wallTemp: 1000,
    wallTempRear: 650,
  };
  e.injection = { ...e.injection, evapFromCharge: 1.0, endOfInjection: 240 };
  e.combustion = { ...e.combustion, turbulence: 0.85 };
  const b = defaultBoost();
  BOOST_PRESETS.turbo.apply(b);
  // K03-sized turbine with a larger wastegate port (holds the boost target to 6500 1/min)
  b.turbo.turbine = { ...b.turbo.turbine, area: 5.5e-4 };
  b.turbo.wastegate = { ...b.turbo.wastegate, diameter: 0.046 };
  e.boost = b;
  e.limits = { ...e.limits, pistonMeltTemp: 800, headGasketPressure: 140e5 };
  e.fuelId = 'superplus98';
  return e;
}

/* ------------------------------------------------------------------ */
/* VW 1.9 SDI (AQM) – Golf IV SDI, R4 naturally aspirated diesel DI     */
/* ------------------------------------------------------------------ */

function vwSDI(): EngineConfig {
  const e = defaultEngine();
  e.name = 'VW 1,9 SDI Saugdiesel (Golf IV, AQM)';
  e.layout = layoutPreset('R4', 0.088);
  // flat cylinder head, combustion bowl in the piston (larger piston surface)
  e.geometry = { bore: 0.0795, stroke: 0.0955, conRod: 0.144, pinOffset: 0, compressionRatio: 19.5, headAreaFactor: 1.0, pistonAreaFactor: 1.3 };
  e.masses = { ...e.masses, piston: 0.55, conRod: 0.60, flywheelJ: 0.14 };
  e.intakeValve = { ...e.intakeValve, count: 1, diameter: 0.036, stemDiameter: 0.008, cam: { duration1mm: 210, maxLift: 0.0098, centerline: 110, sharpness: 0.5 } };
  e.exhaustValve = { ...e.exhaustValve, count: 1, diameter: 0.031, stemDiameter: 0.008, cam: { duration1mm: 214, maxLift: 0.0100, centerline: 112, sharpness: 0.5 } };
  e.valvetrain = {
    ...e.valvetrain,
    follower: 'bucket',
    dynamics: false,
    vva: { ...e.valvetrain.vva, intakePhaser: false, exhaustPhaser: false, vtec: false, valvetronic: false, intakeHigh: { ...e.intakeValve.cam }, exhaustHigh: { ...e.exhaustValve.cam } },
  };
  // swirl ports of the DI diesel (Woschni swirl term)
  e.heat = { ...e.heat, swirlRatio: 2.0, Tpiston: 600, Thead: 480 };
  e.combustion = { ...e.combustion, etaC: 0.995 };
  e.injection = { ...e.injection, evapFromCharge: 1.0 };
  e.intake = { ...e.intake, throttleDiameter: 0.065, runner: { length: 0.30, diameter: 0.036 } };
  e.exhaust = { ...e.exhaust, manifold: 'log', primary: { length: 0.15, diameter: 0.035 }, secondary: { length: 0, diameter: 0.04 } };
  e.fuelId = 'diesel';
  return e;
}

/* ------------------------------------------------------------------ */
/* Yamaha RD 350 LC (4L0) – two-stroke twin, reed valves, 1980         */
/* ------------------------------------------------------------------ */

function yamahaRD350LC(): EngineConfig {
  const e = defaultEngine();
  e.name = 'Yamaha RD 350 LC Zweitakt-Twin (4L0)';
  // parallel twin, crank pins 180° apart → one firing every 180°
  const L = layoutPreset('R2', 0.07);
  L.cylinders = L.cylinders.map((c, i) => ({ ...c, throw: i * 180 }));
  e.layout = L;
  // ε is fixed by the quoted trapped ratio at the nominal port edge (97° ATDC); the effective
  // exhaust timing of the model is earlier, since the 1-D single-zone port lacks the
  // auxiliary exhaust ports and the gradual opening of the bridged main port
  const exhaustOpen = 92;
  const exhaustOpenQuoted = 97;
  e.geometry = { ...e.geometry, bore: 0.064, stroke: 0.054, conRod: 0.11, pinOffset: 0, compressionRatio: 10, headAreaFactor: 1.15, pistonAreaFactor: 1.05, kinematics: 'crank2' };
  // Yamaha quotes the trapped ratio 6.2 : 1 (from exhaust-port closure)
  e.geometry.compressionRatio = Math.round(geometricFromTrapped(makeGeometry(e.geometry), exhaustOpenQuoted, 6.2) * 100) / 100;
  e.masses = { ...e.masses, piston: 0.2, conRod: 0.18, conRodRotFraction: 0.67, rotBalance: 0.6, crankJ: 0.012, flywheelJ: 0.02 };
  e.twoStroke = {
    ...e.twoStroke,
    exhaustOpen,
    exhaustWidth: 0.056,
    exhaustCd: 0.75,
    transferOpen: 119,
    transferWidth: 0.11,
    transferCd: 0.65,
    crankcaseRatio: 1.5,
    reedArea: 2e-3,
    reedCd: 0.6,
    reedFullDp: 5e3,
    scavengeExponent: 3,
    pipe: { ...DEFAULT_EXPANSION_CHAMBER },
  };
  // two Mikuni VM26 carburettors → one equivalent throttle, short reed-block intake
  e.intake = { ...e.intake, airboxVolume: 4e-3, throttleDiameter: 0.037, plenumVolume: 1e-4, runner: { length: 0.12, diameter: 0.034 } };
  e.exhaust = { ...e.exhaust, wallTemp: 750, wallTempRear: 550 };
  e.heat = { ...e.heat, Tpiston: 560, Thead: 440, Tliner: 420 };
  // no valve train, roller bearings: lower friction than a four-stroke
  e.friction = { A: 0.15e5, B: 0.003, C: 0.02e5, D: 0.0004e5 };
  e.fuelId = 'super95';
  return e;
}

/* ------------------------------------------------------------------ */
/* Mazda 13B (RX-7 FC, naturally aspirated) – twin-rotor Wankel        */
/* ------------------------------------------------------------------ */

function mazda13B(): EngineConfig {
  const e = defaultEngine();
  e.name = 'Mazda 13B Kreiskolben 2 × 654 cm³ (RX-7 FC)';
  e.layout = rotaryLayout(2);
  // trochoid: e = 15 mm, R = 105 mm, b = 80 mm → 654 cm³ per chamber
  e.geometry = { ...e.geometry, kinematics: 'rotary', rotary: { e: 0.015, R: 0.105, b: 0.08 }, compressionRatio: 9.4, headAreaFactor: 1.0, pistonAreaFactor: 1.15, pinOffset: 0 };
  e.masses = { ...e.masses, piston: 0, conRod: 0, crankJ: 0.03, flywheelJ: 0.12 };
  // side intake ports, peripheral exhaust port (FC 13B: IO 32° ATDC, IC 50° ABDC,
  // EO 75° BBDC, EC 48° ATDC eccentric-shaft angle)
  e.rotaryPorts = { intakeOpen: 32, intakeClose: 70, exhaustOpen: 75, exhaustClose: 48, intakeArea: 9.5e-4, exhaustArea: 1.1e-3, intakeCd: 0.7, exhaustCd: 0.75 };
  e.intake = { ...e.intake, throttleDiameter: 0.06, plenumVolume: 3e-3, runner: { length: 0.35, diameter: 0.045 } };
  e.exhaust = { ...e.exhaust, manifold: 'log', primary: { length: 0.25, diameter: 0.045 } };
  // housing coolant-cooled, rotor oil-cooled; long, flat chamber (two plugs, leading and
  // trailing) → long flame travel, higher HC loss in the trailing apex region
  e.heat = { ...e.heat, Thead: 430, Tpiston: 480, Tliner: 400 };
  e.combustion = { ...e.combustion, flameTravelFactor: 1.2, etaC: 0.94 };
  e.friction = { A: 0.1e5, B: 0.002, C: 0.012e5, D: 0.0003e5 };
  e.fuelId = 'super95';
  return e;
}

/* ------------------------------------------------------------------ */
/* BMW M52B28 – 328i (E36), 2.8 l R6, single VANOS                      */
/* ------------------------------------------------------------------ */

function bmwM52B28(): EngineConfig {
  const e = defaultEngine();
  e.name = 'BMW M52B28 2,8 l R6 (328i E36)';
  e.layout = layoutPreset('R6', 0.091);
  e.geometry = { ...e.geometry, bore: 0.084, stroke: 0.084, conRod: 0.135, compressionRatio: 10.2 };
  e.masses = { ...e.masses, piston: 0.40, conRod: 0.54, crankJ: 0.085, flywheelJ: 0.15 };
  // valves 33 / 30.5 mm (published); cam data estimated (mild touring cams)
  e.intakeValve = { ...e.intakeValve, diameter: 0.033, cam: { duration1mm: 212, maxLift: 0.009, centerline: 128, sharpness: 0.55 } };
  e.exhaustValve = { ...e.exhaustValve, diameter: 0.0305, cam: { duration1mm: 228, maxLift: 0.0090, centerline: 114, sharpness: 0.55 } };
  e.valvetrain = {
    ...e.valvetrain,
    follower: 'bucket',
    // single (intake) VANOS, two positions 25° crank apart
    vva: { ...e.valvetrain.vva, intakePhaser: true, exhaustPhaser: false, phaserRange: 25, vtec: false, valvetronic: false },
  };
  e.intake = { ...e.intake, throttleDiameter: 0.068, plenumVolume: 5.0e-3, runner: { length: 0.43, diameter: 0.036 }, duct: { length: 0.45, diameter: 0.075 }, airboxVolume: 10e-3 };
  e.exhaust = {
    ...e.exhaust,
    // two cast 3-into-1 manifolds joined to one system
    manifold: '4-1',
    primary: { length: 0.35, diameter: 0.038 },
    secondary: { length: 0, diameter: 0.05 },
    collectorVolume: 0.5e-3,
    downpipe: { length: 0.6, diameter: 0.055 },
    catVolume: 2.5e-3,
    midpipe: { length: 1.4, diameter: 0.055 },
    mufflerVolume: 14e-3,
    tailpipe: { length: 0.5, diameter: 0.055 },
  };
  e.fuelId = 'super95';
  return e;
}

/* ------------------------------------------------------------------ */
/* BMW N55B30T0 – M2 (F87), 3.0 l R6 turbo, twin-scroll, Valvetronic    */
/* ------------------------------------------------------------------ */

function bmwN55(): EngineConfig {
  const e = defaultEngine();
  e.name = 'BMW N55B30T0 3,0 l R6 Turbo (M2 F87)';
  e.layout = layoutPreset('R6', 0.091);
  e.geometry = { ...e.geometry, bore: 0.084, stroke: 0.0896, conRod: 0.14435, compressionRatio: 10.2 };
  e.masses = { ...e.masses, piston: 0.42, conRod: 0.56, crankJ: 0.09, flywheelJ: 0.13 };
  e.intakeValve = { ...e.intakeValve, diameter: 0.032, cam: { duration1mm: 230, maxLift: 0.0099, centerline: 130, sharpness: 0.55 } };
  e.exhaustValve = { ...e.exhaustValve, diameter: 0.028, cam: { duration1mm: 230, maxLift: 0.0097, centerline: 110, sharpness: 0.55 } };
  e.valvetrain = {
    ...e.valvetrain,
    follower: 'rocker',
    vva: { ...e.valvetrain.vva, intakePhaser: true, exhaustPhaser: true, phaserRange: 50, vtec: false, valvetronic: true },
  };
  e.intake = { ...e.intake, duct: { length: 0.5, diameter: 0.065 }, throttleDiameter: 0.070, plenumVolume: 3.5e-3, runner: { length: 0.28, diameter: 0.040 } };
  e.exhaust = {
    ...e.exhaust,
    manifold: 'log',
    primary: { length: 0.22, diameter: 0.036 },
    secondary: { length: 0, diameter: 0.05 },
    collectorVolume: 0.5e-3,
    downpipe: { length: 0.5, diameter: 0.075 },
    midpipe: { length: 1.4, diameter: 0.070 },
    tailpipe: { length: 0.6, diameter: 0.070 },
    wallTemp: 1000,
    wallTempRear: 650,
  };
  // direct injection in the intake stroke after exhaust closing (no fuel lost while scavenging)
  e.injection = { ...e.injection, evapFromCharge: 1.0, endOfInjection: 540 };
  e.combustion = { ...e.combustion, turbulence: 0.85 };
  const b = defaultBoost();
  BOOST_PRESETS.twinscroll.apply(b);
  b.turbo.compressor = { ...COMPRESSOR_PRESETS.gross.design };
  b.turbo.map = generateCompressorMap(b.turbo.compressor);
  b.turbo.turbine = { ...b.turbo.turbine, tipDiameter: 0.052, area: 6.5e-4 };
  b.turbo.inertia = 3.4e-5;
  // electric wastegate actuator: large force, hardly pushed open by the exhaust pressure
  b.turbo.wastegate = { ...b.turbo.wastegate, diameter: 0.034, springPressure: 0.3e5, diaphragmArea: 8e-3 };
  e.boost = b;
  e.limits = { ...e.limits, pistonMeltTemp: 800, headGasketPressure: 150e5 };
  e.fuelId = 'superplus98';
  return e;
}

/* ------------------------------------------------------------------ */
/* BMW B58B30M1 – M340i (G20), 3.0 l R6 turbo, twin-scroll              */
/* ------------------------------------------------------------------ */

function bmwB58(): EngineConfig {
  const e = bmwN55();
  e.name = 'BMW B58B30M1 3,0 l R6 Turbo (M340i G20)';
  e.geometry = { ...e.geometry, bore: 0.082, stroke: 0.0946, conRod: 0.1443, compressionRatio: 11.0 };
  // modular engine family (500 cm³ per cylinder), closed deck, charge-air cooler in the intake manifold
  e.intake = { ...e.intake, plenumVolume: 2.8e-3, runner: { length: 0.26, diameter: 0.040 } };
  e.combustion = { ...e.combustion, turbulence: 0.95 };
  const b = e.boost!;
  b.turbo.turbine = { ...b.turbo.turbine, area: 6.8e-4 };
  b.turbo.wastegate = { ...b.turbo.wastegate, diameter: 0.05 };
  b.intercooler = { ...b.intercooler, effectiveness: 0.8, volume: 3e-3, nominalFlow: 0.35 };
  e.limits = { ...e.limits, pistonMeltTemp: 820, headGasketPressure: 160e5 };
  return e;
}

/* ------------------------------------------------------------------ */
/* BMW S58B30T0 – M3 Competition (G80), 3.0 l R6, two turbochargers     */
/* ------------------------------------------------------------------ */

function bmwS58(): EngineConfig {
  const e = defaultEngine();
  e.name = 'BMW S58B30T0 3,0 l R6 Biturbo (M3 Competition G80)';
  e.layout = layoutPreset('R6', 0.091);
  e.geometry = { ...e.geometry, bore: 0.084, stroke: 0.090, conRod: 0.1443, compressionRatio: 9.3 };
  e.masses = { ...e.masses, piston: 0.40, conRod: 0.55, crankJ: 0.09, flywheelJ: 0.10 };
  e.intakeValve = { ...e.intakeValve, diameter: 0.033, flowTable: scaledFlow(e.intakeValve.flowTable, 1.05), cam: { duration1mm: 240, maxLift: 0.0105, centerline: 128, sharpness: 0.55 } };
  e.exhaustValve = { ...e.exhaustValve, diameter: 0.029, flowTable: scaledFlow(e.exhaustValve.flowTable, 1.05), cam: { duration1mm: 240, maxLift: 0.0100, centerline: 110, sharpness: 0.55 } };
  e.valvetrain = {
    ...e.valvetrain,
    follower: 'rocker',
    vva: { ...e.valvetrain.vva, intakePhaser: true, exhaustPhaser: true, phaserRange: 50, vtec: false, valvetronic: false },
  };
  e.intake = { ...e.intake, duct: { length: 0.5, diameter: 0.08 }, throttleDiameter: 0.080, plenumVolume: 3.0e-3, runner: { length: 0.25, diameter: 0.042 } };
  e.exhaust = {
    ...e.exhaust,
    // two 3-into-1 manifolds (cylinders 1–3 and 4–6), each to its own turbocharger
    manifold: 'log',
    bankJoin: 'dual',
    primary: { length: 0.25, diameter: 0.038 },
    secondary: { length: 0, diameter: 0.05 },
    collectorVolume: 0.4e-3,
    downpipe: { length: 0.5, diameter: 0.070 },
    midpipe: { length: 1.4, diameter: 0.085 },
    tailpipe: { length: 0.6, diameter: 0.085 },
    wallTemp: 1000,
    wallTempRear: 650,
  };
  // direct injection in the intake stroke after exhaust closing (no fuel lost while scavenging)
  e.injection = { ...e.injection, evapFromCharge: 1.0, endOfInjection: 540 };
  e.combustion = { ...e.combustion, turbulence: 0.95 };
  const b = defaultBoost();
  BOOST_PRESETS.biturbo.apply(b);
  b.turbo.compressor = { ...COMPRESSOR_PRESETS.mittel.design };
  b.turbo.map = generateCompressorMap(b.turbo.compressor);
  b.turbo.turbine = { ...b.turbo.turbine, tipDiameter: 0.046, area: 4.0e-4 };
  b.turbo.inertia = 2.4e-5;
  b.turbo.maxSpeed = 215000;
  // electric wastegate actuators: large force, hardly pushed open by the exhaust pressure
  b.turbo.wastegate = { ...b.turbo.wastegate, diameter: 0.026, springPressure: 0.7e5, diaphragmArea: 4e-3 };
  // large indirect charge-air cooler (water/air), pressure drop 0.1 bar at 0.5 kg/s
  b.intercooler = { ...b.intercooler, effectiveness: 0.85, volume: 5e-3, pressureDrop: 0.1e5, nominalFlow: 0.5 };
  e.boost = b;
  e.limits = { ...e.limits, pistonMeltTemp: 840, headGasketPressure: 190e5 };
  e.fuelId = 'superplus98';
  return e;
}

/* ------------------------------------------------------------------ */
/* Formula 1 V10, 3.0 l, era 2004/05 (typical published figures)        */
/* ------------------------------------------------------------------ */

function f1V10(): EngineConfig {
  const e = defaultEngine();
  e.name = 'Formel-1-V10 3,0 l (Ära 2004/05)';
  e.layout = layoutPreset('V10-90', 0.106);
  // 3.0 l, bore/stroke ≈ 2.4 (typical: bore 97 mm, stroke 40.6 mm)
  e.geometry = { ...e.geometry, bore: 0.097, stroke: 0.0406, conRod: 0.100, compressionRatio: 13.5, headAreaFactor: 1.2, pistonAreaFactor: 1.05 };
  e.masses = { ...e.masses, piston: 0.24, conRod: 0.28, conRodRotFraction: 0.67, rotBalance: 0.5, crankJ: 0.025, flywheelJ: 0.012 };
  // very large valves (≈ 40 / 32 mm), high lift, long duration; pneumatic valve springs
  e.intakeValve = { ...e.intakeValve, diameter: 0.040, stemDiameter: 0.005, flowTable: scaledFlow(e.intakeValve.flowTable, 1.08), cam: { duration1mm: 300, maxLift: 0.0175, centerline: 108, sharpness: 0.45 } };
  e.exhaustValve = { ...e.exhaustValve, diameter: 0.032, stemDiameter: 0.005, flowTable: scaledFlow(e.exhaustValve.flowTable, 1.08), cam: { duration1mm: 290, maxLift: 0.016, centerline: 110, sharpness: 0.45 } };
  e.valvetrain = {
    ...e.valvetrain,
    follower: 'bucket',
    // pneumatic springs: no float in the operating range – rigid valvetrain model
    dynamics: false,
    vva: { ...e.valvetrain.vva, intakePhaser: false, exhaustPhaser: false, vtec: false, valvetronic: false },
  };
  // ten individual trumpets in a ram-air box → equivalent single throttle of the same area
  e.intake = {
    ...e.intake,
    airboxVolume: 12e-3,
    filterZeta: 0.2,
    inlet: { length: 0.2, diameter: 0.16 },
    duct: { length: 0.2, diameter: 0.16 },
    throttleDiameter: 0.05 * Math.sqrt(10),
    plenumVolume: 8e-3,
    runner: { length: 0.16, diameter: 0.056 },
  };
  e.exhaust = {
    ...e.exhaust,
    // 5-into-1 per bank, open tail pipes (no catalyst, no silencer)
    manifold: '4-1',
    bankJoin: 'dual',
    primary: { length: 0.65, diameter: 0.044 },
    secondary: { length: 0, diameter: 0.06 },
    collectorVolume: 0.4e-3,
    downpipe: { length: 0.25, diameter: 0.075 },
    catVolume: 0,
    midpipe: { length: 0.1, diameter: 0.075 },
    mufflerVolume: 0,
    tailpipe: { length: 0.1, diameter: 0.075 },
    wallTemp: 1100,
    wallTempRear: 1000,
  };
  e.heat = { ...e.heat, Thead: 470, Tpiston: 560, Tliner: 430 };
  // compact pent-roof chamber with strong tumble: 10–90 % burn in ≈ 40 °KW at 18 000 1/min
  e.combustion = { ...e.combustion, turbulence: 1.5 };
  // open-valve injection from the trumpet injectors (fuel follows the air into the cylinder)
  e.injection = { ...e.injection, evapFromCharge: 0.6, endOfInjection: 480 };
  // friction at 19 000 1/min with low-viscosity oil (estimated)
  e.friction = { A: 0.3e5, B: 0.004, C: 0.03e5, D: 0.00035e5 };
  e.limits = { ...e.limits, pistonMeltTemp: 820, headGasketPressure: 140e5 };
  e.fuelId = 'superplus98';
  return e;
}

/* ------------------------------------------------------------------ */

export const ENGINE_PRESETS: EnginePreset[] = [
  {
    id: 'honda-k20a2',
    name: 'Honda K20A2',
    code: 'K20A2',
    vehicle: 'Honda Civic Type R (EP3), 2001–2005',
    description: '2,0-l-Reihenvierzylinder, 4V DOHC, i-VTEC (Nockenumschaltung + Einlass-VTC), Saugrohreinspritzung, Drehzahlgrenze 8000 1/min.',
    build: hondaK20A2,
    reference: { powerKW: 147, powerRpm: 7400, torqueNm: 196, torqueRpm: 5900, standard: 'EWG80/1269', source: 'Honda Pressemappe Civic Type R (EP3), EU-Ausführung' },
    fullLoad: (rpm) => ({ lambda: 0.9, vva: vva(rpm < 5800 ? 30 : 20) }),
    sparkTable: [[2500, 20], [4000, 18], [5000, 23], [5900, 26], [6500, 26], [7400, 26], [8000, 25]],
    // Abregeldrehzahl ≈ 8200 1/min (rote Linie 8000)
    redline: 8200,
    curveRpms: [2500, 4000, 5000, 5900, 6500, 7400, 8000],
    estimated: ['Nockendaten (Öffnungsdauer, Hub, Spreizung)', 'Saugrohr-/Krümmerlängen', 'Kanaldurchfluss (Standard-C_f-Tabelle)'],
  },
  {
    id: 'mazda-b6ze',
    name: 'Mazda B6ZE',
    code: 'B6ZE',
    vehicle: 'Mazda MX-5 (NA) 1.6, 1989–1993',
    description: '1,6-l-Reihenvierzylinder, 4V DOHC mit Tassenstößeln, feste Steuerzeiten, Saugrohreinspritzung mit Luftmengenmesser.',
    build: mazdaB6ZE,
    reference: { powerKW: 85, powerRpm: 6500, torqueNm: 136, torqueRpm: 5500, standard: 'DIN 70020', source: 'Mazda Pressedaten MX-5 (NA) 1.6, 115 PS' },
    fullLoad: () => ({ lambda: 0.9, vva: vva(0) }),
    sparkTable: [[2500, 24], [3500, 25], [4500, 25], [5500, 28], [6500, 30], [7000, 32]],
    // rote Linie 7000, Begrenzer ≈ 7200
    redline: 7200,
    curveRpms: [2500, 3500, 4500, 5500, 6500, 7000],
    estimated: ['Ventildurchmesser', 'Nockendaten', 'Saugrohr-/Krümmerlängen'],
  },
  {
    id: 'bmw-s54',
    name: 'BMW S54B32',
    code: 'S54B32',
    vehicle: 'BMW M3 (E46), 2000–2006',
    description: '3,2-l-Reihensechszylinder, 4V DOHC, Doppel-VANOS, sechs Einzeldrosselklappen, Drehzahlgrenze 8000 1/min.',
    build: bmwS54,
    reference: { powerKW: 252, powerRpm: 7900, torqueNm: 365, torqueRpm: 4900, standard: 'EWG80/1269', source: 'BMW Pressemappe M3 (E46), 343 PS' },
    fullLoad: (rpm) => ({ lambda: 0.88, vva: vva(interp([[5500, 30], [7000, 10]], rpm), interp([[5500, 10], [7000, 0]], rpm)) }),
    sparkTable: [[3000, 16], [4000, 20], [4900, 19], [6000, 21], [7000, 23], [7900, 24], [8200, 24]],
    // Begrenzer ≈ 8000–8300 1/min
    redline: 8300,
    curveRpms: [3000, 4000, 4900, 6000, 7000, 7900, 8200],
    estimated: ['Nockendaten', 'VANOS-Kennfeld bei Volllast', 'Saugrohr-/Krümmerlängen', 'Einzeldrosseln als eine Ersatzdrosselklappe'],
  },
  {
    id: 'gm-ls3',
    name: 'GM LS3',
    code: 'LS3',
    vehicle: 'Chevrolet Corvette (C6), 2008–2013',
    description: '6,2-l-V8 90° Cross-plane, OHV mit Stoßstangen, 2 Ventile je Zylinder, feste Steuerzeiten, Saugrohreinspritzung.',
    build: gmLS3,
    reference: { powerKW: 321, powerRpm: 5900, torqueNm: 575, torqueRpm: 4600, standard: 'SAE J1349', source: 'GM Powertrain Datenblatt LS3 (436 hp SAE certified)' },
    fullLoad: () => ({ lambda: 0.88, vva: vva(0) }),
    sparkTable: [[2500, 18], [3500, 21], [4600, 23], [5300, 25], [5900, 26], [6500, 28]],
    // Begrenzer 6600 1/min
    redline: 6600,
    curveRpms: [2500, 3500, 4600, 5300, 5900, 6500],
    estimated: ['Nockendaten @ 1 mm aus den Werten @ 0,050"', 'Saugrohr-/Krümmerlängen', 'Ventilmassen und Federn'],
  },
  {
    id: 'vw-ea113-tfsi',
    name: 'VW EA113 2.0 TFSI',
    code: 'BWA',
    vehicle: 'VW Golf V GTI, 2004–2008',
    description: '2,0-l-Reihenvierzylinder, 4V DOHC, Direkteinspritzung, Abgasturbolader mit Wastegate und Ladeluftkühler, Einlass-Nockenversteller.',
    build: vwEA113,
    reference: { powerKW: 147, powerRpm: 5100, torqueNm: 280, torqueRpm: [1800, 5000], standard: 'EWG80/1269', source: 'VW Pressemappe Golf V GTI, 200 PS' },
    fullLoad: (rpm) => ({ lambda: rpm > 4500 ? 0.85 : 0.95, vva: vva(rpm < 4000 ? 30 : 15), boostTarget: interp([[1800, 0.55e5], [4000, 0.5e5], [5000, 0.42e5], [6000, 0.38e5]], rpm) }),
    sparkTable: [[2000, 4], [3000, 13], [4000, 19], [5000, 19], [5500, 19], [6000, 19]],
    // Begrenzer ≈ 6800 1/min
    redline: 6800,
    curveRpms: [2000, 3000, 4000, 5000, 5500, 6000],
    estimated: ['Turbolader (Standard-Kennfeld „mittel“)', 'Ladedruck-Sollwerte', 'Nockendaten', 'Saugrohr-/Krümmerlängen'],
  },
  {
    id: 'vw-19-sdi',
    name: 'VW 1.9 SDI (Diesel)',
    code: 'AQM',
    vehicle: 'VW Golf IV SDI, 1997–2003',
    description: '1,9-l-Reihenvierzylinder-Saugdiesel, Direkteinspritzung mit Verteilereinspritzpumpe (VP37), 2 Ventile je Zylinder, ε = 19,5.',
    build: vwSDI,
    reference: { powerKW: 50, powerRpm: 4200, torqueNm: 133, torqueRpm: [2200, 2600], standard: 'EWG80/1269', source: 'VW Pressedaten Golf IV SDI, 68 PS' },
    // full-load fuel quantity of the pump: smoke-limited λ ≈ 1,25 at low speed, leaner
    // towards rated speed (Bosch „Dieselmotor-Management“: Volllastmengenkennlinie)
    fullLoad: (rpm) => ({ lambda: interp([[2600, 1.25], [3200, 1.33], [4200, 1.45], [4800, 1.55]], rpm), vva: vva(0) }),
    // start of injection for best torque (search as for the knock-limited MBT of the SI engines)
    sparkTable: [[1800, 7], [2400, 9], [3200, 11], [4200, 13], [4800, 14]],
    // Abregeldrehzahl ≈ 5000 1/min
    redline: 5000,
    curveRpms: [1800, 2400, 3200, 4200, 4800],
    estimated: ['Volllast-Einspritzmenge (λ über Drehzahl)', 'Spritzbeginn', 'Nockendaten', 'Kanaldurchfluss'],
  },
  {
    id: 'yamaha-rd350lc',
    name: 'Yamaha RD 350 LC (Zweitakt)',
    code: '4L0',
    vehicle: 'Yamaha RD 350 LC, 1980–1982',
    description: '347-cm³-Zweitakt-Reihenzweizylinder, Wasserkühlung, Membraneinlass, Schlitzsteuerung, Resonanzauspuff je Zylinder, Kurbelkammerspülung, 180°-Kurbelwelle.',
    build: yamahaRD350LC,
    reference: { powerKW: 34.6, powerRpm: 8500, torqueNm: 40, torqueRpm: 8000, standard: 'DIN 70020', source: 'Yamaha Prospekt RD 350 LC, 47 PS / 4,1 mkp' },
    fullLoad: () => ({ lambda: 0.86, vva: vva(0) }),
    sparkTable: [[5000, 24], [6500, 25], [7500, 25], [8000, 25], [8500, 24], [9000, 25], [9500, 25]],
    redline: 10000,
    curveRpms: [5000, 6500, 7500, 8000, 8500, 9000, 9500],
    estimated: ['Steuerzeiten und Schlitzbreiten', 'Resonanzauspuff (Längen, Durchmesser)', 'Kurbelkammer-Verdichtung', 'Spülexponent', 'Membranquerschnitt'],
    bsfcRated: 0.55,
  },
  {
    id: 'mazda-13b',
    name: 'Mazda 13B (Wankel)',
    code: '13B',
    vehicle: 'Mazda RX-7 (FC) Sauger, 1986–1988',
    description: 'Zweischeiben-Kreiskolbenmotor 2 × 654 cm³, Seiteneinlass, Umfangsauslass, zwei Zündkerzen je Läufer, Saugrohreinspritzung.',
    build: mazda13B,
    reference: { powerKW: 109, powerRpm: 6500, torqueNm: 187, torqueRpm: 3500, standard: 'SAE J1349', source: 'Mazda Pressedaten RX-7 (FC) 1986, 146 hp / 138 lb-ft' },
    fullLoad: () => ({ lambda: 0.88, vva: vva(0) }),
    sparkTable: [[2500, 10.5], [3500, 16], [4500, 21], [5500, 25.5], [6500, 29], [7000, 31]],
    redline: 7500,
    curveRpms: [2500, 3500, 4500, 5500, 6500, 7000],
    estimated: ['Steuerzeiten (Zwischenwerte der 6-Port-Variante)', 'Kanalquerschnitte', 'Saugrohr-/Auslasslängen', 'Flammenweg und Ausbrand der langen Kammer'],
    bsfcRated: 0.36,
  },
  {
    id: 'bmw-m52b28',
    name: 'BMW M52B28',
    code: 'M52B28',
    vehicle: 'BMW 328i (E36), 1995–1998',
    description: '2,8-l-Reihensechszylinder, 4V DOHC mit Tassenstößeln, Einlass-VANOS, Saugrohreinspritzung, Aluminium-Kurbelgehäuse.',
    build: bmwM52B28,
    reference: { powerKW: 142, powerRpm: 5300, torqueNm: 280, torqueRpm: 3950, standard: 'EWG80/1269', source: 'BMW Pressemappe 328i (E36), 193 PS' },
    fullLoad: (rpm) => ({ lambda: 0.9, vva: vva(rpm > 1500 && rpm < 5000 ? 25 : 0) }),
    sparkTable: [[2000, 13], [3000, 19], [3950, 21], [4500, 22], [5300, 24], [6000, 26], [6500, 27]],
    // rote Linie 6500, Begrenzer ≈ 6700
    redline: 6700,
    curveRpms: [2000, 3000, 3950, 4500, 5300, 6000, 6500],
    estimated: ['Nockendaten', 'VANOS-Umschaltdrehzahlen bei Volllast', 'Saugrohr-/Krümmerlängen'],
  },
  {
    id: 'bmw-n55-m2',
    name: 'BMW N55B30T0 (M2)',
    code: 'N55B30T0',
    vehicle: 'BMW M2 (F87), 2016–2018',
    description: '3,0-l-Reihensechszylinder, 4V DOHC, Valvetronic + Doppel-VANOS, Direkteinspritzung, Twin-Scroll-Turbolader mit Ladeluftkühler.',
    build: bmwN55,
    reference: { powerKW: 272, powerRpm: 6500, torqueNm: 465, torqueRpm: [1400, 5560], standard: 'EWG80/1269', source: 'BMW Pressemappe M2 Coupé (F87), 370 PS / 465 Nm (500 Nm mit Overboost)' },
    fullLoad: (rpm) => ({ lambda: rpm > 5000 ? 0.85 : 0.95, vva: vva(rpm < 4500 ? 30 : 15, rpm < 4500 ? 10 : 0), boostTarget: interp([[1500, 0.45e5], [2500, 0.5e5], [4000, 0.5e5], [4500, 0.54e5], [5560, 0.65e5], [6500, 0.72e5], [7000, 0.7e5]], rpm) }),
    sparkTable: [[1500, 4], [2500, 12], [3500, 12], [4500, 16], [5560, 19], [6500, 20], [7000, 22]],
    // Begrenzer ≈ 7000 1/min
    redline: 7200,
    curveRpms: [1500, 2500, 3500, 4500, 5560, 6500, 7000],
    estimated: ['Turbolader (Kennfeld „groß“, Twin-Scroll)', 'Ladedruck-Sollwerte', 'Nockendaten', 'Saugrohr-/Krümmerlängen'],
  },
  {
    id: 'bmw-b58',
    name: 'BMW B58B30M1',
    code: 'B58B30M1',
    vehicle: 'BMW M340i (G20), 2019–2022',
    description: '3,0-l-Reihensechszylinder (Baukasten 500 cm³/Zylinder), 4V DOHC, Valvetronic + Doppel-VANOS, Direkteinspritzung 350 bar, Twin-Scroll-Turbolader, Ladeluftkühler im Saugrohr.',
    build: bmwB58,
    reference: { powerKW: 275, powerRpm: 5800, torqueNm: 500, torqueRpm: [1900, 5000], standard: 'EWG80/1269', source: 'BMW Pressemappe M340i (G20), 374 PS / 500 Nm' },
    fullLoad: (rpm) => ({ lambda: rpm > 5000 ? 0.85 : 0.95, vva: vva(rpm < 4500 ? 30 : 15, rpm < 4500 ? 10 : 0), boostTarget: interp([[1500, 0.45e5], [2000, 0.5e5], [4000, 0.5e5], [5000, 0.62e5], [5800, 0.75e5], [6500, 0.68e5]], rpm) }),
    sparkTable: [[1900, 4], [3000, 11], [4000, 12], [5000, 14], [5800, 13], [6500, 15]],
    // Begrenzer ≈ 7000 1/min
    redline: 7000,
    curveRpms: [1900, 3000, 4000, 5000, 5800, 6500],
    estimated: ['Turbolader (Kennfeld „groß“, Twin-Scroll)', 'Ladedruck-Sollwerte', 'Nockendaten', 'Saugrohr-/Krümmerlängen'],
  },
  {
    id: 'bmw-s58',
    name: 'BMW S58B30T0',
    code: 'S58B30T0',
    vehicle: 'BMW M3 Competition (G80), 2021–',
    description: '3,0-l-Reihensechszylinder, Closed-Deck, geschmiedete Kurbelwelle, 4V DOHC, Doppel-VANOS, Direkteinspritzung, zwei Mono-Scroll-Turbolader (je drei Zylinder), Drehzahlgrenze 7200 1/min.',
    build: bmwS58,
    reference: { powerKW: 375, powerRpm: 6250, torqueNm: 650, torqueRpm: [2750, 5500], standard: 'EWG80/1269', source: 'BMW Pressemappe M3 Competition (G80), 510 PS / 650 Nm' },
    fullLoad: (rpm) => ({ lambda: rpm > 5000 ? 0.82 : 0.9, vva: vva(rpm < 4500 ? 30 : 15, rpm < 4500 ? 10 : 0), boostTarget: interp([[2000, 0.9e5], [2750, 1.0e5], [5000, 1.0e5], [5500, 1.15e5], [6250, 1.3e5], [7200, 1.25e5]], rpm) }),
    sparkTable: [[2000, 5], [2750, 9], [4000, 15], [5500, 17], [6250, 16], [7000, 18]],
    // Begrenzer 7200 1/min
    redline: 7300,
    curveRpms: [2000, 2750, 4000, 5500, 6250, 7000],
    estimated: ['Turbolader (2 × Kennfeld „mittel“)', 'Ladedruck-Sollwerte', 'Pleuellänge', 'Nockendaten', 'Saugrohr-/Krümmerlängen'],
    bsfcRated: 0.3,
  },
  {
    id: 'f1-v10',
    name: 'Formel-1-V10 (2004/05)',
    code: 'V10 3,0 l',
    vehicle: 'Formel-1-Rennwagen, Reglement 2004/05 (typische Werte)',
    description: '3,0-l-V10 90°, 4V DOHC mit pneumatischen Ventilfedern, Einzeltrichter in der Staudruck-Airbox, Drehzahl bis ≈ 19 000 1/min. Kein bestimmter Hersteller: Abmessungen und Leistung sind typische Werte aus der Fachpresse.',
    build: f1V10,
    reference: { powerKW: 690, powerRpm: 18500, torqueNm: 370, torqueRpm: 16000, standard: 'DIN 70020', source: 'Fachpresse 2004/05: ≈ 900–950 PS bei ≈ 18 500–19 000 1/min (keine Herstellerangabe veröffentlicht)' },
    fullLoad: () => ({ lambda: 0.88, vva: vva(0) }),
    sparkTable: [[12000, 21], [14000, 22], [16000, 24], [17000, 24], [18000, 24], [18500, 25], [19000, 25]],
    redline: 19200,
    curveRpms: [12000, 14000, 16000, 17000, 18000, 18500, 19000],
    estimated: ['alle Daten: Bohrung/Hub, Ventile, Nocken, Trichterlängen und Leistung sind typische Werte, kein Datenblatt eines Herstellers'],
    bsfcRated: 0.3,
    tolerance: {
      value: 0.25,
      reason: 'Kein Staudruck der Airbox, Einzeltrichter als ein Ersatzsaugrohr, keine variablen Trichterlängen: Liefergrad im Modell ≈ 0,95–1,0 statt ≈ 1,1–1,2 – Leistung und Moment liegen ≈ 17–20 % unter den Pressewerten',
    },
  },
];

// the built engine carries its factory rev limit (the ECU base calibration takes it over)
for (const p of ENGINE_PRESETS) {
  const build = p.build;
  p.build = () => {
    const cfg: EngineConfig = { ...build(), redlineRpm: p.redline };
    // injectors sized like the factory: rated power at ≈ 80 % duty (bsfc ≈ 0.32 kg/kWh at full load)
    const perCyl = p.reference.powerKW / cfg.layout.cylinders.length;
    const flow = Math.round((((perCyl * (p.bsfcRated ?? 0.32) * 1000) / 60 / 0.745) / 0.8) / 10) * 10;
    cfg.injection = { ...cfg.injection, injector: { ...cfg.injection.injector, flowCcMin: Math.max(flow, cfg.injection.injector.flowCcMin) } };
    return cfg;
  };
}

export function presetById(id: string): EnginePreset | undefined {
  return ENGINE_PRESETS.find((p) => p.id === id);
}
