/**
 * Engine and operating-point configuration (Phase 2: multi-cylinder, 1D intake and
 * exhaust pipes, valve-train dynamics, variable valve actuation).
 *
 * All values SI. Default: a 2.0 L naturally aspirated inline-four, 4-valve DOHC,
 * bore × stroke 86 × 86 mm (dimensions of the Honda K20A, Honda press data;
 * further values estimated/typical).
 * A single-cylinder reference configuration reproduces the Phase-1 model
 * (0D plenum, 0D manifold) and is used by the theory validation.
 */
import { BOOST_PRESETS, defaultBoost, type BoostInput } from '../boost/config';
import { DEFAULT_LIMITS, type EngineLimits } from './damage';
import { DEFAULT_INJECTOR, type InjectorInput } from './injector';
import type { GeometryInput } from './geometry';
import type { ValveInput } from './cam';
import { DEFAULT_EXHAUST_FLOW, DEFAULT_INTAKE_FLOW } from './flow';
import { DEFAULT_FRICTION, type FrictionInput } from './friction';
import { layoutPreset, type LayoutInput } from './layout';
import { DEFAULT_ROTARY_PORTS, DEFAULT_TWO_STROKE, type RotaryPortsInput, type TwoStrokeInput } from './ports';
import type { ValveSpringInput, VvaInput, VvaState } from './valvetrain';

export interface PipeInput {
  /** length [m] (0 = component not present) */
  length: number;
  /** inner diameter [m] */
  diameter: number;
}

export interface IntakeSystemInput {
  /** air-box volume [m³] (0 = the throttle/duct draws directly from ambient) */
  airboxVolume: number;
  /** air-filter loss coefficient ζ, referenced to the duct area [-] */
  filterZeta: number;
  /** intake duct / snorkel ambient → air box (resonator length) */
  inlet: PipeInput;
  /** duct air box → throttle */
  duct: PipeInput;
  /** throttle bore [m] */
  throttleDiameter: number;
  /** throttle shaft diameter [m] */
  throttleShaft: number;
  /** throttle discharge coefficient [-] */
  throttleCd: number;
  /** plenum (collector) volume [m³] */
  plenumVolume: number;
  /** individual runner incl. port, plenum → valves (length 0 = valves on the plenum) */
  runner: PipeInput;
  /** runner inlet loss (bell-mouth ≈ 0.05, sharp edge ≈ 0.5) [-] */
  bellmouthZeta: number;
  /** intake wall temperature (plenum, runners) [K] */
  wallTemp: number;
  /** plenum internal surface [m²] */
  wallArea: number;
  /** plenum heat-transfer coefficient [W/(m² K)] */
  hWall: number;
}

export type ManifoldType = 'log' | '4-1' | '4-2-1';

export interface ExhaustSystemInput {
  /** manifold topology per bank */
  manifold: ManifoldType;
  /** primary pipe per cylinder (length 0 = exhaust valves directly into the collector) */
  primary: PipeInput;
  /** secondary pipe per cylinder pair (4-2-1 only) */
  secondary: PipeInput;
  /** collector / log volume per bank [m³] */
  collectorVolume: number;
  /** V/boxer engines: banks joined (Y-pipe) or two separate systems */
  bankJoin: 'Y' | 'dual';
  /** down pipe collector → catalyst (length 0 = simple system: collector → C_D·A → ambient) */
  downpipe: PipeInput;
  /** catalyst gas volume [m³] (0 = no catalyst) */
  catVolume: number;
  /** catalyst loss coefficient ζ, referenced to the down-pipe area [-] */
  catZeta: number;
  midpipe: PipeInput;
  /** silencer volume [m³] */
  mufflerVolume: number;
  /** silencer loss coefficient, referenced to the mid-pipe area [-] */
  mufflerZeta: number;
  tailpipe: PipeInput;
  /** simple system only: effective exit area C_D·A [m²] */
  systemCdA: number;
  /** wall temperature of manifold / collector [K] */
  wallTemp: number;
  /** wall temperature of the rear system (after the down pipe) [K] */
  wallTempRear: number;
  /** collector internal surface [m²] */
  wallArea: number;
  /** collector heat-transfer coefficient [W/(m² K)] */
  hWall: number;
}

export interface CombustionInput {
  /** turbulence intensity factor u'/S̄p [-] */
  turbulence: number;
  /** flame travel distance / bore [-] (central plug ≈ 0.5) */
  flameTravelFactor: number;
  /** combustion efficiency (HC loss) [-] */
  etaC: number;
  /** slow-burn fraction of the double Wiebe [-] */
  slowFraction: number;
  /** slow-burn duration factor Δθ₂/Δθ₁ [-] */
  slowFactor: number;
  /** slow-burn shape exponent m₂ [-] */
  slowM: number;
  /**
   * multiplier on the Douaud–Eyzat ignition delay (engine calibration of the knock
   * model: the two-zone end gas is an adiabatic core, the real end gas lies partly in
   * the cooler thermal boundary layer and crevices; Heywood ch. 9.6.2)
   */
  knockFactor: number;
}

export interface HeatTransferInput {
  Thead: number;
  Tpiston: number;
  Tliner: number;
  /** multiplier on Woschni coefficient [-] */
  scale: number;
  swirlRatio: number;
}

export interface InjectionInput {
  /** fuel temperature [K] */
  fuelTemp: number;
  /**
   * fraction of the heat of vaporisation taken from the charge (rest from port
   * walls/valve). PFI warm engine ≈ 0.3–0.5, DI ≈ 1.0.
   */
  evapFromCharge: number;
  /**
   * end of injection, °KW before gas-exchange TDC (PFI, closed-valve injection: < 360;
   * direct injection into the intake stroke: > 360, e.g. 540 = intake BDC)
   */
  endOfInjection: number;
  /** injection duration used to spread the fuel mass [°KW] (ideal fuelling without ECU) */
  injectionWindow: number;
  /** injector and fuel pressure hardware (used when an ECU drives the engine) */
  injector: InjectorInput;
}

export interface MassesInput {
  /** piston incl. pin and rings [kg] */
  piston: number;
  /** connecting rod [kg] */
  conRod: number;
  /** fraction of the rod mass rotating with the big end (two-mass model ≈ 2/3) */
  conRodRotFraction: number;
  /** fraction of rotating mass balanced by counterweights [-] */
  rotBalance: number;
  /** crank train inertia (crank, damper, cams reduced) [kg m²] */
  crankJ: number;
  /** flywheel / dual-mass primary [kg m²] */
  flywheelJ: number;
}

export interface ValvetrainInput {
  /** follower: bucket tappet (mass acts fully) or roller finger (reduced mass J/i²) */
  follower: 'bucket' | 'rocker';
  springI: ValveSpringInput;
  springE: ValveSpringInput;
  /** simulate valve dynamics (float/bounce) instead of the kinematic cam lift */
  dynamics: boolean;
  vva: VvaInput;
}

export interface EngineConfig {
  /** charging system (Phase 5) */
  boost: BoostInput;
  /** component limits for the damage model (Phase 5) */
  limits: EngineLimits;
  /** factory rev limit [1/min]; unset: derived from the stroke (mean piston speed 20 m/s) */
  redlineRpm?: number;
  name: string;
  layout: LayoutInput;
  geometry: GeometryInput;
  masses: MassesInput;
  intakeValve: ValveInput;
  exhaustValve: ValveInput;
  valvetrain: ValvetrainInput;
  intake: IntakeSystemInput;
  exhaust: ExhaustSystemInput;
  combustion: CombustionInput;
  heat: HeatTransferInput;
  friction: FrictionInput;
  injection: InjectionInput;
  fuelId: string;
  /** two-stroke ports and crankcase (used with geometry.kinematics = 'crank2') */
  twoStroke: TwoStrokeInput;
  /** Wankel ports (used with geometry.kinematics = 'rotary') */
  rotaryPorts: RotaryPortsInput;
}

export interface Ambient {
  /** [Pa] */
  p: number;
  /** [K] */
  T: number;
  /** relative humidity 0…1 */
  rh: number;
}

export interface OperatingPoint {
  rpm: number;
  /** throttle opening 0…1 */
  throttle: number;
  /** air–fuel equivalence ratio λ */
  lambda: number;
  /** spark advance [°KW BTDC] */
  sparkAdvance: number;
  ambient: Ambient;
  /** cam phasers / variable lift (only effective if fitted) */
  vva?: VvaState;
  /**
   * test-bench boost controller: target manifold pressure above ambient [Pa]
   * (null/undefined: wastegate on its spring, VTG/actuators as commanded)
   */
  boostTarget?: number | null;
}

export interface SimSettings {
  /** crank-angle step [°KW] */
  dTheta: number;
  /** max cycles to reach periodic steady state */
  maxCycles: number;
  /** relative convergence tolerance on IMEP and trapped mass */
  tolerance: number;
  /** minimum cycles */
  minCycles: number;
  /** target pipe cell length relative to the bore [-] */
  cellFactor: number;
  /** steady-state runs: gain on the turbocharger speed change per cycle (boost/system.ts) */
  turboAccel: number;
}

export const DEFAULT_AMBIENT: Ambient = { p: 101325, T: 298.15, rh: 0.3 };

export const DEFAULT_SETTINGS: SimSettings = {
  dTheta: 0.5,
  maxCycles: 40,
  tolerance: 2e-4,
  minCycles: 4,
  cellFactor: 0.5,
  turboAccel: 6,
};

const DEFAULT_SPRING_I: ValveSpringInput = {
  rate: 45000,
  preload: 230,
  valveMass: 0.048,
  retainerMass: 0.008,
  springMass: 0.045,
  followerMass: 0.03,
  damping: 0.05,
  restitution: 0.3,
  valveAngle: 18,
  clearanceTDC: 0.0035,
};
const DEFAULT_SPRING_E: ValveSpringInput = { ...DEFAULT_SPRING_I, valveMass: 0.042, valveAngle: 20, clearanceTDC: 0.0045 };

function defaultVva(intake: ValveInput, exhaust: ValveInput): VvaInput {
  return {
    intakePhaser: false,
    exhaustPhaser: false,
    phaserRange: 50,
    valvetronic: false,
    minLiftFraction: 0.03,
    vtec: false,
    vtecSwitchRpm: 5800,
    intakeHigh: { ...intake.cam },
    exhaustHigh: { ...exhaust.cam },
  };
}

/** Default engine: 2.0 L R4 naturally aspirated (K20A dimensions). */
export function defaultEngine(): EngineConfig {
  const intakeValve: ValveInput = {
    count: 2,
    diameter: 0.035,
    stemDiameter: 0.0055,
    // centre line in the base (fully retarded) position of the intake cam phaser;
    // the default operating point advances it by 20° → 110° ATDC (Phase 1–3 timing)
    cam: { duration1mm: 240, maxLift: 0.0115, centerline: 130, sharpness: 0.55 },
    flowTable: DEFAULT_INTAKE_FLOW,
    reverseFactor: 0.9,
  };
  const exhaustValve: ValveInput = {
    count: 2,
    diameter: 0.030,
    stemDiameter: 0.0055,
    cam: { duration1mm: 236, maxLift: 0.0105, centerline: 112, sharpness: 0.55 },
    flowTable: DEFAULT_EXHAUST_FLOW,
    reverseFactor: 0.9,
  };
  return {
    name: 'Modell-R4 2,0 l Sauger (4V DOHC)',
    layout: layoutPreset('R4', 0.094),
    geometry: {
      bore: 0.086,
      stroke: 0.086,
      conRod: 0.139,
      pinOffset: 0.0005,
      compressionRatio: 11.0,
      headAreaFactor: 1.2,
      pistonAreaFactor: 1.05,
      kinematics: 'crank4',
      rotary: { e: 0.015, R: 0.105, b: 0.08 },
    },
    twoStroke: { ...DEFAULT_TWO_STROKE },
    rotaryPorts: { ...DEFAULT_ROTARY_PORTS },
    masses: { piston: 0.36, conRod: 0.48, conRodRotFraction: 0.67, rotBalance: 0.5, crankJ: 0.06, flywheelJ: 0.10 },
    intakeValve,
    exhaustValve,
    valvetrain: {
      follower: 'rocker',
      springI: { ...DEFAULT_SPRING_I },
      springE: { ...DEFAULT_SPRING_E },
      dynamics: true,
      // intake cam phaser (like Honda VTC on the K20): little overlap at idle and part
      // load (low residual gas), advanced at high load
      vva: { ...defaultVva(intakeValve, exhaustValve), intakePhaser: true },
    },
    intake: {
      airboxVolume: 8e-3,
      filterZeta: 1.5,
      inlet: { length: 0.3, diameter: 0.075 },
      duct: { length: 0.35, diameter: 0.065 },
      throttleDiameter: 0.062,
      throttleShaft: 0.008,
      throttleCd: 0.85,
      plenumVolume: 3.0e-3,
      runner: { length: 0.36, diameter: 0.042 },
      bellmouthZeta: 0.05,
      wallTemp: 330,
      wallArea: 0.12,
      hWall: 40,
    },
    exhaust: {
      manifold: '4-2-1',
      primary: { length: 0.40, diameter: 0.038 },
      secondary: { length: 0.40, diameter: 0.045 },
      collectorVolume: 0.25e-3,
      bankJoin: 'Y',
      downpipe: { length: 0.5, diameter: 0.057 },
      catVolume: 1.4e-3,
      catZeta: 1.0,
      midpipe: { length: 1.3, diameter: 0.060 },
      mufflerVolume: 9e-3,
      mufflerZeta: 1.0,
      tailpipe: { length: 0.6, diameter: 0.060 },
      systemCdA: 1.5e-3,
      wallTemp: 900,
      wallTempRear: 600,
      wallArea: 0.03,
      hWall: 150,
    },
    combustion: {
      turbulence: 0.75,
      flameTravelFactor: 0.5,
      etaC: 0.975,
      slowFraction: 0.12,
      slowFactor: 2.0,
      slowM: 1.0,
      // calibrated: the K20-like NA engine on Super Plus becomes knock-limited at
      // MBT around 2000 1/min WOT (typical for CR 11 port-injection engines)
      knockFactor: 2.3,
    },
    heat: { Thead: 520, Tpiston: 560, Tliner: 420, scale: 1.0, swirlRatio: 0 },
    friction: { ...DEFAULT_FRICTION },
    injection: { fuelTemp: 303, evapFromCharge: 0.4, endOfInjection: 60, injectionWindow: 120, injector: { ...DEFAULT_INJECTOR, deadTimeVolt: [...DEFAULT_INJECTOR.deadTimeVolt], deadTimeMs: [...DEFAULT_INJECTOR.deadTimeMs] } },
    fuelId: 'superplus98',
    boost: defaultBoost(),
    limits: structuredClone(DEFAULT_LIMITS),
  };
}

/**
 * Turbocharged variant of the default engine (Phase 5): same crank train, lower
 * compression ratio (9.6, typical for port-injected turbo engines with ≈ 1 bar boost,
 * e.g. VW EA113 2.0 TFSI 9.8, Honda K20C1 9.8), shorter cams with less overlap,
 * turbo manifold with short primaries feeding the turbine, charge-air cooler and
 * a 60 mm compressor wheel with wastegate turbine (boost/config.ts).
 */
export function turboEngine(): EngineConfig {
  const e = defaultEngine();
  e.name = 'Modell-R4 2,0 l Turbo (4V DOHC)';
  e.geometry = { ...e.geometry, compressionRatio: 9.6 };
  e.intakeValve = { ...e.intakeValve, cam: { duration1mm: 228, maxLift: 0.0105, centerline: 128, sharpness: 0.55 } };
  e.exhaustValve = { ...e.exhaustValve, cam: { duration1mm: 226, maxLift: 0.0098, centerline: 110, sharpness: 0.55 } };
  e.valvetrain = { ...e.valvetrain, vva: { ...defaultVva(e.intakeValve, e.exhaustValve), intakePhaser: true } };
  e.intake = {
    ...e.intake,
    duct: { length: 0.45, diameter: 0.06 },
    throttleDiameter: 0.06,
    plenumVolume: 2.5e-3,
    runner: { length: 0.26, diameter: 0.04 },
  };
  e.exhaust = {
    ...e.exhaust,
    manifold: 'log',
    primary: { length: 0.22, diameter: 0.036 },
    secondary: { length: 0, diameter: 0.045 },
    collectorVolume: 0.35e-3,
    downpipe: { length: 0.5, diameter: 0.065 },
    midpipe: { length: 1.3, diameter: 0.063 },
    tailpipe: { length: 0.6, diameter: 0.063 },
    wallTemp: 1000,
    wallTempRear: 650,
  };
  e.masses = { ...e.masses, piston: 0.40 };
  e.combustion = { ...e.combustion, turbulence: 0.8 };
  const b = defaultBoost();
  BOOST_PRESETS.turbo.apply(b);
  e.boost = b;
  // forged pistons, stronger MLS gasket of the turbo engine
  e.limits = { ...e.limits, pistonMeltTemp: 800, headGasketPressure: 140e5 };
  return e;
}

/**
 * Single-cylinder reference (Phase-1 model): 0.5 L cylinder (82 × 94.6 mm, rod
 * 144.35 mm like BMW B48/B58), throttle → 0D plenum → valves → 0D manifold →
 * C_D·A → ambient, kinematic valve lift. Used by the theory validation.
 */
export function referenceSingleCylinder(): EngineConfig {
  const e = defaultEngine();
  e.name = 'Referenz-Einzylinder 0,5 l (Phase-1-Modell, 0D)';
  e.layout = layoutPreset('R1');
  e.geometry = {
    bore: 0.082,
    stroke: 0.0946,
    conRod: 0.14435,
    pinOffset: 0.0006,
    compressionRatio: 11.0,
    headAreaFactor: 1.2,
    pistonAreaFactor: 1.05,
  };
  e.intakeValve = {
    ...e.intakeValve,
    diameter: 0.0314,
    cam: { duration1mm: 238, maxLift: 0.0099, centerline: 108, sharpness: 0.5 },
  };
  e.exhaustValve = {
    ...e.exhaustValve,
    diameter: 0.027,
    cam: { duration1mm: 236, maxLift: 0.0093, centerline: 110, sharpness: 0.5 },
  };
  e.valvetrain = { ...e.valvetrain, dynamics: false, vva: defaultVva(e.intakeValve, e.exhaustValve) };
  e.intake = {
    ...e.intake,
    airboxVolume: 0,
    inlet: { length: 0, diameter: 0.04 },
    duct: { length: 0, diameter: 0.04 },
    throttleDiameter: 0.04,
    throttleShaft: 0.006,
    plenumVolume: 1.5e-3,
    runner: { length: 0, diameter: 0.035 },
    wallTemp: 320,
    wallArea: 0.08,
    hWall: 40,
  };
  e.exhaust = {
    ...e.exhaust,
    manifold: 'log',
    primary: { length: 0, diameter: 0.035 },
    collectorVolume: 1.2e-3,
    downpipe: { length: 0, diameter: 0.045 },
    systemCdA: 4.5e-4,
    wallTemp: 700,
    wallArea: 0.06,
    hWall: 120,
  };
  e.masses = { piston: 0.42, conRod: 0.5, conRodRotFraction: 0.67, rotBalance: 0.5, crankJ: 0.02, flywheelJ: 0.1 };
  return e;
}

export function defaultOperatingPoint(): OperatingPoint {
  return {
    rpm: 3000,
    throttle: 1,
    lambda: 1.0,
    sparkAdvance: 20,
    ambient: { ...DEFAULT_AMBIENT },
    vva: { intakeAdvance: 20, exhaustRetard: 0, liftFraction: 1 },
  };
}

function isObj(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function deepMerge<T>(base: T, over: unknown): T {
  if (!isObj(base) || !isObj(over)) return (over === undefined ? base : (over as T));
  const out: Record<string, unknown> = { ...base };
  for (const [k, v] of Object.entries(over)) {
    if (!(k in out)) continue; // drop fields of older formats
    out[k] = isObj(out[k]) && isObj(v) ? deepMerge(out[k], v) : v;
  }
  return out as T;
}

/**
 * Completes a (possibly older or partial) configuration with the defaults, e.g. a
 * Phase-1 engine file without layout, pipes or valve springs.
 */
export function normalizeConfig(c: unknown): EngineConfig {
  const cfg = deepMerge(defaultEngine(), c);
  // Phase-1 files: single cylinder with 0D manifold
  if (isObj(c) && !('layout' in c)) {
    const ref = referenceSingleCylinder();
    cfg.layout = ref.layout;
    cfg.intake = deepMerge(ref.intake, (c as Record<string, unknown>).intake);
    cfg.exhaust = deepMerge(ref.exhaust, (c as Record<string, unknown>).exhaust);
    const ex = (c as { exhaust?: { manifoldVolume?: number } }).exhaust;
    if (ex?.manifoldVolume) cfg.exhaust.collectorVolume = ex.manifoldVolume;
  }
  return cfg;
}

/**
 * Rev limit of the engine [1/min]: the factory value if known, otherwise the speed of
 * 20 m/s mean piston speed (typical for production engines), rounded to 100 1/min.
 */
export function engineRedline(cfg: EngineConfig): number {
  if (cfg.redlineRpm && cfg.redlineRpm > 0) return cfg.redlineRpm;
  const kin = cfg.geometry.kinematics ?? 'crank4';
  // Wankel: apex-seal speed rather than piston speed; ≈ 9000 1/min for 13B-size rotors
  if (kin === 'rotary') return 9000;
  const n = (20 * 60) / (2 * cfg.geometry.stroke);
  return Math.min(Math.max(Math.round(n / 100) * 100, 3000), kin === 'crank2' ? 13000 : 9500);
}
