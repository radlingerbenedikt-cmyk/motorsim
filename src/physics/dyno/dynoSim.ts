/**
 * Transient dynamometer simulation: engine dyno (Motorprüfstand) and chassis dyno
 * (Rollenprüfstand).
 *
 * Coupling (cycle-by-cycle): the engine is simulated crank-angle resolved for one
 * working cycle at the current speed (EngineSim, warm start). Its cycle-mean
 * effective torque T_e drives the mechanical system, which is integrated with
 * 1-ms substeps over the cycle duration Δt = 4π/ω together with the brake field lag,
 * the speed controller and the thermal model. Within one cycle the engine speed is
 * held constant for the gas exchange; the resulting error is of the order of the
 * cyclic irregularity (δ < 2 %, computed separately in EngineSim).
 *
 * Engine dyno, rigid shaft (Martyr & Plint, "Engine Testing", ch. 9–10):
 *   (J_e + J_shaft + J_rotor)·α = T_e − T_em − T_drag
 *   load cell:          T_lc   = T_em + T_drag   (trunnion-mounted brake)
 *   dyno software:      T_meas = T_lc + J_rotor·α [+ J_shaft·α] [+ J_e·α]   (inertia compensation)
 *
 * Chassis dyno: see vehicle.ts for the equations. The dyno measures the traction
 * force at the roller surface F_x = (J_r·α_r + T_em + T_bearing)/R_r (its own inertia
 * and bearing losses are known from calibration). Wheel power P_wheel = F_x·v.
 * After the run the clutch is opened and the vehicle coasts down: the power the
 * roller delivers back to the wheels is the drag ("Schleppleistung") P_loss(v).
 * Engine power estimate (MAHA/Bosch method): P_engine ≈ P_wheel(v) + P_loss(v).
 * The estimate misses the load-dependent tooth-mesh losses (absent while coasting)
 * and is therefore physically biased low — the simulation shows the true value.
 *
 * With an ECU (Phase 4) the engine is driven through the wiring harness
 * (ecu/harness.ts): the operator input becomes the accelerator pedal, fuel, spark,
 * throttle and cam phasing come from the ECU, λ is measured by the wide-band sensor.
 * Additional test modes:
 *  - load step (Lastsprung): pedal/throttle step at held speed (transient fuelling);
 *  - map sweep (Kennfeld abfahren): grid of speed × load (throttle or manifold
 *    pressure, held by a load controller on the pedal), each point settled and
 *    measured; optional VE autotune: the active fuel table is corrected with the
 *    measured λ error, VE_neu = VE·λ_ist/λ_soll: every cell gets the mean of the
 *    corrections of the points around it, weighted with the bilinear lookup weights,
 *    applied after the sweep (like "VE Analyze" of tuning software);
 *  - idle / start (Leerlauf/Start): brake open, the ECU idle control holds the speed;
 *    optional start from cranking speed with the starter motor
 *    T_St = T_St,0 · (1 − n/n_0)   (series-wound DC motor, linear characteristic;
 *    Bosch "Autoelektrik/Autoelektronik", Starter), T_St,0 = 120 Nm at the crank
 *    (ring-gear ratio ≈ 12), n_0 = 450 1/min, disengaged above 650 1/min.
 */
import { EngineSim, type EngineResult } from '../engine/engineSim';
import type { EngineConfig, OperatingPoint, SimSettings } from '../engine/config';
import { DEFAULT_SETTINGS, engineRedline } from '../engine/config';
import { interp1 } from '../engine/flow';
import type { EcuConfig, TableId } from '../ecu/config';
import { cloneEcu } from '../ecu/config';
import { EcuHarness } from '../ecu/harness';
import type { FaultSet } from '../ecu/faults';
import { FUELS } from '../thermo/fuels';
import { COMPONENT_NAMES, DEFAULT_LIMITS, DamageModel, forecastLimits, hydroFrictionFactor, oilCircuit, type DamageState } from '../engine/damage';
import type { EcuInfo, EcuSensors } from '../ecu/standalone';
import { cloneTable, lookup, lookupCells, type EcuTable } from '../ecu/tables';
import { makeGeometry } from '../engine/geometry';
import { brakeDrag, DEFAULT_EDDY_BRAKE, DEFAULT_ROLLER_BRAKE, EddyBrake, type EddyBrakeInput } from './brake';
import { DEFAULT_SPEED_CONTROLLER, SpeedController, type SpeedControllerInput } from './controller';
import { DEFAULT_THERMAL, ThermalModel, type ThermalInput } from './thermal';
import {
  DEFAULT_VEHICLE,
  dragTorque,
  drivenAxleLoad,
  drivetrainEfficiency,
  rollingResistanceOnRoller,
  slipFromForce,
  totalRatio,
  type RollerInput,
  type VehicleInput,
} from './vehicle';
import { defaultRoad, RoadVehicle, type RoadInput, type RoadSummary } from './road';
import { N2O_HEATER_T, N2oBottle } from './nitrous';

export type DynoType = 'engine' | 'chassis';
/** response time of the EGT thermocouple [s] */
const EGT_TAU = 1.0;

export type DynoMode = 'steady' | 'ramp' | 'inertia' | 'loadstep' | 'mapgrid' | 'idle' | 'manual' | 'program' | 'road';

export const MODE_NAMES: Record<DynoMode, string> = {
  steady: 'Stufentest (stationär, n = konst.)',
  ramp: 'Rampe (geregelte Beschleunigung)',
  inertia: 'Trägheitslauf (Bremse offen)',
  loadstep: 'Lastsprung (n = konst.)',
  mapgrid: 'Kennfeld abfahren (Raster n × Last)',
  idle: 'Leerlauf / Motorstart (Bremse offen)',
  manual: 'Manuell (Fahrhebel + Drehzahlregler)',
  program: 'Dauerlauf / Prüfprogramm',
  road: 'Streckenfahrt (virtuelles Fahrzeug)',
};

/**
 * "Spielwiese": simple trims on top of the calibration, switched on by the user –
 * more/less fuel, boost and spark, live while the test runs. Without ECU they act on the
 * bench set points (λ, spark table, bench boost controller), with ECU on its outputs
 * (injected fuel, spark) and on its boost target.
 */
export interface PlayTrim {
  enabled: boolean;
  /** fuel [%]: +10 = 10 % more fuel (richer) */
  fuel: number;
  /** boost [bar] added to the target */
  boost: number;
  /** spark [°KW]: + = earlier */
  spark: number;
  /** water injection [% of the fuel mass] */
  water?: number;
  /** water–methanol injection 50/50 [% of the fuel mass] */
  wmi?: number;
  /** nitrous oxide: nominal shot [PS] (jetted N2O flow N2O_PER_PS per PS), 0 = off */
  n2o?: number;
  /** nitrous: armed above this engine speed [1/min] (and with the pedal/throttle ≥ 90 %) */
  n2oRpm?: number;
  /** nitrous "dry" (no extra fuel; the mixture goes lean) instead of "wet" */
  n2oDry?: boolean;
  /** bottle filling [kg] (4.5 kg ≙ 10 lb) */
  n2oBottle?: number;
  /** bottle heater (thermostat ≈ 29 °C ≙ ≈ 920 psi) */
  n2oHeater?: boolean;
  /** refill: a new value fills the bottle again */
  n2oFill?: number;
  /** use the knock margin: the bench knock control may advance up to this much [°KW] (0 = off) */
  knockAdv?: number;
}

export const NO_PLAY: PlayTrim = { enabled: false, fuel: 0, boost: 0, spark: 0, water: 0, wmi: 0, n2o: 0, n2oRpm: 3000, n2oDry: false, n2oBottle: 4.5, n2oHeater: true, n2oFill: 0 };

/**
 * N2O jetting per nominal PS of the shot [kg/s]: 100 PS ≈ 2.2 kg/min (≈ 4.9 lb/min; a wet
 * system with ≈ 0.35 brake efficiency gains ≈ 45 PS per kg/min, motorsim and the usual
 * jet charts of the nitrous suppliers)
 */
export const N2O_PER_PS = 0.022 / 60;

/**
 * Test-bench knock control (without ECU): cylinder-selective spark retard from the
 * indicated knock intensity MAPO (maximum amplitude of the band-pass filtered cylinder
 * pressure, as the indicating system of the test bench measures it; AVL / Kistler
 * knock detection). Above the threshold the cylinder is retarded by one step per
 * knocking cycle, without knock the spark advances again at the recovery rate
 * (Bosch "Ottomotor-Management", Klopfregelung).
 */
export interface BenchKnockControl {
  enabled: boolean;
  /** knock threshold MAPO [bar] */
  threshold: number;
  /** retard per knocking cycle [°KW] */
  retardStep: number;
  /** maximum retard [°KW] */
  maxRetard: number;
  /** recovery rate [°KW/s] */
  recoveryRate: number;
  /**
   * use the knock margin: advance beyond the spark table by at most this much [°KW]
   * (0 = off), until knock or the best-torque phasing (MBT) is reached
   */
  advance?: number;
  /** MBT criterion: 50 % mass burned at this angle after TDC [°KW] */
  mbtCa50?: number;
}

export const DEFAULT_BENCH_KNOCK: BenchKnockControl = { enabled: true, threshold: 0.3, retardStep: 1.5, maxRetard: 12, recoveryRate: 1, advance: 0, mbtCa50: 8 };

/** physical starter motor (see header) */
export const STARTER = { T0: 120, n0: 450, nOff: 650 };

export interface SparkTable {
  rpm: number[];
  /** [°KW BTDC] */
  advance: number[];
}

/**
 * One step of a test program (Dauerlauf): ramp to the speed and pedal, then hold.
 * Times are endurance times (with time lapse the mechanics run faster, see ProgramInput).
 */
export interface ProgramStep {
  rpm: number;
  /** pedal (with ECU) or throttle (without) [%] */
  pedal: number;
  /** transition from the previous step [s] */
  ramp: number;
  /** hold time [s] */
  hold: number;
}

export interface ProgramInput {
  steps: ProgramStep[];
  /** number of passes through the steps, 0 = until stopped */
  repeat: number;
  /**
   * time lapse k ≥ 1: temperatures (coolant, oil, components) and component loading
   * age k times faster than the simulated mechanics, the program clock runs k times
   * faster. The engine cycles themselves stay real-time: the speed and charge settle
   * within seconds, the thermal masses need minutes – so the endurance behaviour
   * (piston and valve temperatures, oil, fatigue) is reproduced in a fraction of the
   * time. Speed changes keep at least |Δn| / 2000 1/min per s of simulated time.
   */
  timeLapse: number;
}

export const PROGRAM_PRESETS: { id: string; name: string; program: ProgramInput }[] = [
  {
    id: 'warmup-full',
    name: 'Warmlauf + Volllast-Dauerlauf',
    program: {
      repeat: 1,
      timeLapse: 60,
      steps: [
        { rpm: 1500, pedal: 15, ramp: 5, hold: 300 },
        { rpm: 3000, pedal: 40, ramp: 10, hold: 300 },
        { rpm: 5500, pedal: 100, ramp: 20, hold: 900 },
        { rpm: 2000, pedal: 10, ramp: 20, hold: 180 },
      ],
    },
  },
  {
    id: 'alternating',
    name: 'Wechsellast (Volllast / Schub)',
    program: {
      repeat: 10,
      timeLapse: 30,
      steps: [
        { rpm: 6000, pedal: 100, ramp: 10, hold: 120 },
        { rpm: 2500, pedal: 0, ramp: 10, hold: 60 },
      ],
    },
  },
  {
    id: 'rated-power',
    name: 'Nennleistungs-Dauerlauf',
    program: { repeat: 1, timeLapse: 120, steps: [{ rpm: 6000, pedal: 100, ramp: 30, hold: 3600 }] },
  },
];

export interface DynoTestInput {
  mode: DynoMode;
  /** throttle 0…1 */
  throttle: number;
  lambda: number;
  startRpm: number;
  endRpm: number;
  /** ramp rate [1/min per s] */
  rampRate: number;
  steadyPoints: number[];
  /** settling time per steady point [s] */
  settleTime: number;
  /** averaging time per steady point [s] */
  measureTime: number;
  /** chassis dyno: coast-down after the run to measure the drag losses */
  coastDown: boolean;
  /** coast-down end speed [km/h] */
  coastDownEnd: number;
  /** load step: throttle/pedal after the step 0…1, step time and run time after the step [s] */
  stepThrottle: number;
  stepTime: number;
  stepHold: number;
  /** map sweep: speeds [1/min], loads (throttle % or MAP kPa) */
  gridRpm: number[];
  gridLoad: number[];
  gridLoadKind: 'throttle' | 'map';
  /** map sweep with ECU: correct the active fuel table from the measured λ */
  autotune: boolean;
  /** idle: start the engine with the starter from standstill (cranking speed) */
  idleStart: boolean;
  /** idle: duration [s] */
  idleDuration: number;
  /**
   * test-bench boost controller (without ECU): target manifold pressure, absolute [kPa];
   * 0 = wastegate on its spring alone
   */
  boostTarget: number;
  /** endurance / test program */
  program: ProgramInput;
  /** road / track simulation (virtual vehicle, engine dyno) */
  road: RoadInput;
}

export interface DynoConfig {
  type: DynoType;
  /** engine dyno brake */
  brake: EddyBrakeInput;
  /** chassis dyno brake on the roller shaft (its inertia is included in roller.J) */
  rollerBrake: EddyBrakeInput;
  controller: SpeedControllerInput;
  /** engine dyno: coupling shaft inertia [kg m²] */
  shaftJ: number;
  roller: RollerInput;
  vehicle: VehicleInput;
  thermal: ThermalInput;
  spark: SparkTable;
  test: DynoTestInput;
  inertiaCompensation: { dyno: boolean; engine: boolean };
  /** engine driven by the ECU (calibration passed separately) */
  ecu: { enabled: boolean; vbat: number };
  /** damage model on (components can fail, the run stops at fatal damage) */
  damage: boolean;
  /** cycle-to-cycle variation of the combustion (seeded, reproducible) */
  ccv: boolean;
  /** seed of the cycle-to-cycle variation */
  ccvSeed: number;
  /** hidden plant-side faults of the training mode (null: none) */
  faults?: FaultSet | null;
  /** "Spielwiese": fuel / boost / spark trims (optional, live) */
  play?: PlayTrim;
  /** test-bench knock control without ECU (the ECU has its own) */
  benchKnock?: BenchKnockControl;
}

export function defaultDynoConfig(): DynoConfig {
  return {
    type: 'engine',
    brake: { ...DEFAULT_EDDY_BRAKE },
    rollerBrake: { ...DEFAULT_ROLLER_BRAKE },
    controller: { ...DEFAULT_SPEED_CONTROLLER },
    shaftJ: 0.02,
    // single large roller per axle incl. flywheel masses: equivalent mass J/R² ≈ 1200 kg
    roller: { radius: 0.25, J: 75 },
    vehicle: { ...DEFAULT_VEHICLE, gears: [...DEFAULT_VEHICLE.gears] },
    thermal: { ...DEFAULT_THERMAL },
    // full-load MBT (λ = 0.9) of the default engine, from findMBT, rounded to 1°
    spark: { rpm: [1000, 2000, 3000, 4000, 5000, 6000, 7000, 8000], advance: [5, 18, 23, 21, 21, 25, 25, 25] },
    test: {
      mode: 'ramp',
      throttle: 1,
      lambda: 0.9,
      startRpm: 2000,
      endRpm: 7500,
      rampRate: 400,
      steadyPoints: [2000, 3000, 4000, 5000, 6000, 7000],
      settleTime: 1.5,
      measureTime: 0.5,
      coastDown: true,
      coastDownEnd: 30,
      stepThrottle: 0.6,
      stepTime: 1,
      stepHold: 2,
      gridRpm: [1500, 2500, 3500, 4500, 5500],
      gridLoad: [30, 50, 70, 90],
      gridLoadKind: 'map',
      autotune: true,
      idleStart: false,
      idleDuration: 10,
      boostTarget: 0,
      program: JSON.parse(JSON.stringify(PROGRAM_PRESETS[0].program)) as ProgramInput,
      road: defaultRoad(),
    },
    inertiaCompensation: { dyno: true, engine: false },
    ecu: { enabled: false, vbat: 14 },
    damage: true,
    ccv: false,
    ccvSeed: 1,
    play: { ...NO_PLAY },
    benchKnock: { ...DEFAULT_BENCH_KNOCK },
  };
}

/* ---------------- logger channels ---------------- */

export const DYNO_CHANNELS = [
  { key: 't', label: 'Zeit', unit: 's' },
  { key: 'phase', label: 'Phase (0 Stab., 1 Lauf, 2 Messen, 3 Auslauf)', unit: '-' },
  { key: 'rpm', label: 'Drehzahl (gemessen)', unit: '1/min' },
  { key: 'rpmTrue', label: 'Drehzahl Motor (wahr)', unit: '1/min' },
  { key: 'rpmSet', label: 'Drehzahl Sollwert', unit: '1/min' },
  { key: 'alpha', label: 'Drehzahlgradient', unit: '1/min/s' },
  { key: 'throttle', label: 'Drosselklappe', unit: '%' },
  { key: 'spark', label: 'Zündwinkel', unit: '°v.OT' },
  { key: 'lambda', label: 'Lambda (Breitband)', unit: '-' },
  { key: 'torqueLC', label: 'Moment Kraftmessdose', unit: 'Nm' },
  { key: 'torqueMeas', label: 'Moment gemessen (kompensiert)', unit: 'Nm' },
  { key: 'powerMeas', label: 'Leistung gemessen', unit: 'kW' },
  { key: 'torqueTrue', label: 'Motormoment Simulation (ohne Trägheit)', unit: 'Nm' },
  { key: 'powerTrue', label: 'Motorleistung Simulation (ohne Trägheit)', unit: 'kW' },
  { key: 'brake', label: 'Bremsenerregung', unit: '%' },
  { key: 'map', label: 'Saugrohrdruck', unit: 'bar' },
  { key: 'pExh', label: 'Abgasgegendruck', unit: 'bar' },
  { key: 'egt', label: 'Abgastemperatur (Thermoelement)', unit: '°C' },
  { key: 'egtGas', label: 'Abgastemperatur Gas, massengemittelt', unit: '°C' },
  { key: 'egtValve', label: 'Abgastemperatur Auslassventil (Gas)', unit: '°C' },
  { key: 'airFlow', label: 'Luftmassenstrom', unit: 'kg/h' },
  { key: 'waterFlow', label: 'Wasser-/Methanol-Einspritzung', unit: 'kg/h' },
  { key: 'n2oFlow', label: 'Lachgas (N2O)', unit: 'kg/min' },
  { key: 'n2oUsed', label: 'Lachgas verbraucht', unit: 'kg' },
  { key: 'n2oBottle', label: 'Lachgas-Flasche Inhalt', unit: 'kg' },
  { key: 'n2oPressure', label: 'Lachgas-Flaschendruck', unit: 'bar' },
  { key: 'n2oBottleT', label: 'Lachgas-Flaschentemperatur', unit: '°C' },
  { key: 'fuelFlow', label: 'Kraftstoffmassenstrom', unit: 'kg/h' },
  { key: 'bsfc', label: 'spez. Verbrauch', unit: 'g/kWh' },
  { key: 'volEff', label: 'Liefergrad', unit: '-' },
  { key: 'pMax', label: 'Spitzendruck', unit: 'bar' },
  { key: 'coolant', label: 'Kühlmitteltemperatur', unit: '°C' },
  { key: 'oil', label: 'Öltemperatur', unit: '°C' },
  { key: 'cooling', label: 'Kühlung (Ventil / Thermostat)', unit: '%' },
  { key: 'speed', label: 'Geschwindigkeit (Rolle)', unit: 'km/h' },
  { key: 'traction', label: 'Zugkraft an der Rolle', unit: 'N' },
  { key: 'wheelPower', label: 'Radleistung', unit: 'kW' },
  { key: 'lossPower', label: 'Schleppleistung (Auslauf)', unit: 'kW' },
  { key: 'slip', label: 'Reifenschlupf', unit: '%' },
  { key: 'simFactor', label: 'Sim-Faktor', unit: '×' },
  { key: 'pedal', label: 'Fahrpedal', unit: '%' },
  { key: 'lambdaTarget', label: 'Lambda-Soll (ECU)', unit: '-' },
  { key: 'stft', label: 'Lambdaregelung STFT', unit: '%' },
  { key: 'ltft', label: 'Adaption LTFT', unit: '%' },
  { key: 've', label: 'VE aus Kennfeld', unit: '%' },
  { key: 'airEcu', label: 'Luftmasse ECU-Modell', unit: 'mg/Zyl' },
  { key: 'airTrue', label: 'Luftmasse tatsächlich', unit: 'mg/Zyl' },
  { key: 'chargeTemp', label: 'Ladungstemperatur (ECU)', unit: '°C' },
  { key: 'fuelDesired', label: 'Kraftstoff Soll', unit: 'mg/Zyl' },
  { key: 'fuelInjected', label: 'Kraftstoff eingespritzt (Hardware)', unit: 'mg/Zyl' },
  { key: 'pw', label: 'Einspritzzeit', unit: 'ms' },
  { key: 'duty', label: 'Injektor-Tastverhältnis', unit: '%' },
  { key: 'deadTime', label: 'Totzeit (ECU)', unit: 'ms' },
  { key: 'warmup', label: 'Warmlauffaktor', unit: '%' },
  { key: 'afterStart', label: 'Nachstartanreicherung', unit: '%' },
  { key: 'accel', label: 'Beschleunigungsanreicherung', unit: '%' },
  { key: 'film', label: 'Wandfilm (Motor, je Zyl.)', unit: 'mg' },
  { key: 'sparkBase', label: 'Zündwinkel Basis', unit: '°v.OT' },
  { key: 'sparkCorr', label: 'Zündkorrekturen gesamt', unit: '°' },
  { key: 'idleTarget', label: 'Leerlauf-Solldrehzahl', unit: '1/min' },
  { key: 'idleThrottle', label: 'Leerlauf-DK-Anteil', unit: '%' },
  { key: 'cut', label: 'Abschaltung (Begrenzer/Schub)', unit: '%' },
  { key: 'limiter', label: 'Begrenzer (0 aus, 1 weich, 2 hart, 3 Launch, 4 Flat)', unit: '-' },
  { key: 'closedLoop', label: 'Lambdaregelung aktiv', unit: '-' },
  { key: 'overrunCut', label: 'Schubabschaltung', unit: '-' },
  { key: 'misfires', label: 'Zylinder ohne Verbrennung', unit: '-' },
  { key: 'vvtIntake', label: 'Einlassnocke (Ist)', unit: '°KW' },
  { key: 'fan', label: 'Kühlerlüfter', unit: '-' },
  { key: 'boost', label: 'Ladedruck (rel., vor Drosselklappe)', unit: 'bar' },
  { key: 'boostTarget', label: 'Ladedruck-Soll (abs.)', unit: 'bar' },
  { key: 'intakeAir', label: 'Ansaugluft (Luftfilter)', unit: '°C' },
  { key: 'bayTemp', label: 'Motorraum (Streckenfahrt)', unit: '°C' },
  { key: 'iatPre', label: 'Ladelufttemp. vor LLK', unit: '°C' },
  { key: 'iatPost', label: 'Ladelufttemp. nach LLK', unit: '°C' },
  { key: 'icCore', label: 'LLK-Netz Temperatur', unit: '°C' },
  { key: 'turboRpm', label: 'Turbodrehzahl', unit: '1/min' },
  { key: 'turboRpm2', label: 'Turbodrehzahl Lader 2', unit: '1/min' },
  { key: 'surgeMargin', label: 'Pumpgrenzabstand', unit: '%' },
  { key: 'wgDuty', label: 'WG-Tastverhältnis / VTG-Stellung (ECU)', unit: '%' },
  { key: 'wgPos', label: 'Wastegate-Öffnung', unit: '%' },
  { key: 'pTurbineIn', label: 'Druck vor Turbine', unit: 'bar' },
  { key: 'tTurbineIn', label: 'Gastemperatur vor Turbine', unit: '°C' },
  { key: 'scPower', label: 'Kompressor-Antriebsleistung', unit: 'kW' },
  { key: 'bov', label: 'Schubumluftventil offen', unit: '-' },
  { key: 'antiLag', label: 'Anti-Lag aktiv', unit: '-' },
  { key: 'mapo', label: 'Klopfintensität MAPO (max.)', unit: 'bar' },
  { key: 'knockCyl', label: 'klopfende Zylinder', unit: '-' },
  { key: 'kr1', label: 'Klopfrücknahme Zyl. 1', unit: '°' },
  { key: 'kr2', label: 'Klopfrücknahme Zyl. 2', unit: '°' },
  { key: 'kr3', label: 'Klopfrücknahme Zyl. 3', unit: '°' },
  { key: 'kr4', label: 'Klopfrücknahme Zyl. 4', unit: '°' },
  { key: 'kr5', label: 'Klopfrücknahme Zyl. 5', unit: '°' },
  { key: 'kr6', label: 'Klopfrücknahme Zyl. 6', unit: '°' },
  { key: 'kr7', label: 'Klopfrücknahme Zyl. 7', unit: '°' },
  { key: 'kr8', label: 'Klopfrücknahme Zyl. 8', unit: '°' },
  { key: 'oilPressure', label: 'Öldruck', unit: 'bar' },
  { key: 'pistonTemp', label: 'Kolbentemperatur (max.)', unit: '°C' },
  { key: 'valveTemp', label: 'Auslassventil-Temperatur (max.)', unit: '°C' },
  { key: 'oilFlow', label: 'Ölfördermenge Pumpe', unit: 'l/min' },
  { key: 'oilFlowBearing', label: 'Öldurchsatz Lager', unit: 'l/min' },
  { key: 'oilVisc', label: 'Ölviskosität (dynamisch)', unit: 'mPa·s' },
  { key: 'oilFilm', label: 'Schmierfilm-Kennzahl Λ', unit: '-' },
  { key: 'fricFactor', label: 'Reibungsfaktor aus Ölviskosität', unit: '×' },
  { key: 'fmep', label: 'Reibmitteldruck', unit: 'bar' },
  { key: 'wearRate', label: 'Verschleißrate (1 = Normalbetrieb)', unit: '×' },
  { key: 'wearHours', label: 'Verschleiß (Äquivalent-Betriebsstunden)', unit: 'h' },
  { key: 'ttOil', label: 'Zeit bis Öl kritisch (bei dieser Last)', unit: 's' },
  { key: 'ttPiston', label: 'Zeit bis Kolbenschaden (bei dieser Last)', unit: 's' },
  { key: 'ttValve', label: 'Zeit bis Auslassventil-Grenze (bei dieser Last)', unit: 's' },
  { key: 'progTime', label: 'Dauerlauf-Zeit (Zeitraffer)', unit: 'min' },
  { key: 'progStep', label: 'Programmschritt', unit: '-' },
  { key: 'roadSpeed', label: 'Fahrzeuggeschwindigkeit (Strecke)', unit: 'km/h' },
  { key: 'gear', label: 'Gang (Strecke)', unit: '-' },
  { key: 'roadKm', label: 'Laufleistung (mit Zeitraffer)', unit: 'km' },
  { key: 'roadPos', label: 'Position in der Runde', unit: 'km' },
  { key: 'roadGrade', label: 'Steigung', unit: '%' },
  { key: 'roadBrake', label: 'Fahrzeugbremse', unit: '%' },
  { key: 'roadLap', label: 'Runde', unit: '-' },
  { key: 'tyreTemp', label: 'Reifentemperatur (Lauffläche)', unit: '°C' },
  { key: 'tyreGrip', label: 'Reibwert Reifen μ', unit: '-' },
  { key: 'wheelspin', label: 'Durchdrehende Räder', unit: '-' },
] as const;

export type DynoChannel = (typeof DYNO_CHANNELS)[number]['key'];
export type DynoSample = Record<DynoChannel, number>;

export interface DynoPoint {
  /** engine speed as the dyno reports it [1/min] */
  rpm: number;
  /** measured engine torque (engine dyno) or engine torque estimate (chassis) [Nm] */
  torque: number;
  /** [W] */
  power: number;
  /** effective engine torque of the simulated cycle (before the inertia of the engine) [Nm] */
  torqueTrue: number;
  powerTrue: number;
  /** chassis only [W] */
  wheelPower: number;
  lossPower: number;
  /** fuel per cycle per litre swept volume [mg/(l·cycle)] (for the CI correction) */
  q: number;
  speed: number;
}

/** one measured point of a map sweep */
export interface GridPoint {
  rpm: number;
  /** load set point (throttle % or MAP kPa) */
  load: number;
  reached: boolean;
  map: number;
  throttle: number;
  lambda: number;
  lambdaTarget: number;
  torque: number;
  power: number;
  bsfc: number;
  egt: number;
  spark: number;
  /** air per cylinder: ECU model and true [mg] */
  airEcu: number;
  airTrue: number;
  /** autotune correction factor applied (λ_ist/λ_soll) */
  correction: number;
}

export interface DynoRunResult {
  type: DynoType;
  mode: DynoMode;
  engineName: string;
  displacement: number;
  ignition: 'si' | 'ci';
  ambient: { p: number; T: number; rh: number };
  gear: number;
  vehicleName: string;
  samples: Record<DynoChannel, number[]>;
  points: DynoPoint[];
  coast: { speed: number[]; loss: number[] } | null;
  aborted: boolean;
  message: string;
  /** operator hints (e.g. ramp too steep for the engine) */
  warnings: string[];
  /** energy bookkeeping (chassis): engine work = losses + brake + ΔE_kin, relative residual */
  energyClosure: number;
  simSeconds: number;
  wallSeconds: number;
  /** map sweep points */
  grid: GridPoint[];
  /** ECU state after the run: learned LTFT and the autotuned table (if any) */
  ecu: { ltft: EcuTable; tunedId: TableId | null; tuned: EcuTable | null; hits: number[] | null } | null;
  /** damage state at the end of the run (post-mortem), null with the damage model off */
  damage: DamageState | null;
  /** road / track simulation: lap times, mileage, consumption */
  road?: RoadSummary | null;
}

/** ECU snapshot for the live display ("what did the ECU do and why") */
export interface EcuLive {
  info: EcuInfo;
  sensors: EcuSensors;
  /** spark per cylinder [°v.OT] */
  spark: number[];
  /** pulse width per cylinder [ms] */
  pw: number[];
}

export interface ManualControl {
  throttle?: number;
  /** test program: back from the operator's pedal to the programmed pedal */
  programPedal?: boolean;
  rpmSet?: number;
  speedControl?: boolean;
  launch?: boolean;
  clutch?: boolean;
  /** "Spielwiese" trims */
  play?: PlayTrim;
}

/** engine data groups that can change while a test runs (read by the cycle model every cycle) */
export const LIVE_ENGINE_KEYS = ['injection', 'combustion', 'heat', 'friction', 'limits'] as const;
export type LiveEngineKey = (typeof LIVE_ENGINE_KEYS)[number];

export interface LiveUpdate {
  ecu?: EcuConfig;
  engine?: Partial<Pick<EngineConfig, LiveEngineKey>>;
  /**
   * complete new engine (geometry, valves, pipes, charging, masses, fuel …): the cycle
   * model is rebuilt between two cycles, the running state is carried over
   */
  rebuild?: EngineConfig;
}

/** copies src into target in place (nested objects too), so held references see the change */
function assignDeep(target: Record<string, unknown>, src: Record<string, unknown>) {
  for (const [k, v] of Object.entries(src)) {
    const t = target[k];
    if (v && typeof v === 'object' && !Array.isArray(v) && t && typeof t === 'object' && !Array.isArray(t)) assignDeep(t as Record<string, unknown>, v as Record<string, unknown>);
    else target[k] = Array.isArray(v) ? [...v] : v;
  }
}

type Phase = 'stabilize' | 'run' | 'coast' | 'done';
const PHASE_CODE: Record<Phase, number> = { stabilize: 0, run: 1, coast: 3, done: 4 };
const W = Math.PI / 30;

export class DynoSim {
  sim: EngineSim;
  readonly brake: EddyBrake;
  /** parameters of the active brake (engine dyno or roller) */
  readonly brakeP: EddyBrakeInput;
  readonly ctrl: SpeedController;
  readonly thermal: ThermalModel;
  readonly samples: Record<DynoChannel, number[]>;
  private phase: Phase = 'stabilize';
  private t = 0;
  private tPhase = 0;
  /** engine-dyno shaft speed or chassis roller speed [rad/s] */
  private omega = 0;
  private omegaSet = 0;
  private alphaSet = 0;
  private slip = 0;
  private ratioMeasured = 1;
  private throttle: number;
  private speedControl = true;
  private steadyIdx = 0;
  private steadyAcc: { n: number; sums: Partial<Record<DynoChannel, number>> } = { n: 0, sums: {} };
  private steadyPts: DynoPoint[] = [];
  private coast: { speed: number[]; loss: number[] } = { speed: [], loss: [] };
  private lastTin = 1;
  private aborted = false;
  private message = '';
  private wallStart = 0;
  private wallUsed = 0;
  /** EGT thermocouple temperature with its response lag [K] */
  private egtTc = NaN;
  /** cycles represented by the last computed cycle (road simulation, fast computation) */
  cycleMul = 1;
  private energy = { engine: 0, losses: 0, brake: 0, ke0: 0 };
  Je: number;
  Vd: number;
  /** shaft revolutions per working cycle (geometry.ts) */
  rpc: number;
  private readonly i: number;
  private readonly eta: number;
  private readonly Fz: number;
  private readonly frr: number;
  /** last engine cycle (for the UI: indicator diagrams of the running engine) */
  last: EngineResult | null = null;
  cfg: EngineConfig;
  readonly dyno: DynoConfig;
  private readonly settings: SimSettings;
  /** what the last live change did (for the UI; read once) */
  private liveMsg: string | null = null;
  readonly op: OperatingPoint;
  /** ECU and wiring harness (null: ideal test-bench fuelling with the spark table) */
  readonly harness: EcuHarness | null = null;
  private launch = false;
  private clutch = false;
  private lastDt = 0.04;
  private starterOn = false;
  private gridIdx = 0;
  private gridPts: GridPoint[] = [];
  private gridAcc = { n: 0, lam: 0, lamT: 0, map: 0, thr: 0, T: 0, P: 0, fuel: 0, egt: 0, spark: 0, airE: 0, airT: 0, rpm: 0, axis: {} as Record<string, number> };
  private tunedId: TableId | null = null;
  private hits: number[] | null = null;
  /** Σ weight·(λ/λ_target) per cell of the tuned table */
  private corrSum: number[] | null = null;
  /** damage model (null: off) */
  damage: DamageModel | null = null;
  /** time lapse of the thermal and damage models (test program only, else 1) */
  readonly timeLapse: number = 1;
  /** test program state: pass, step, segment, endurance time [s] */
  private prog = { pass: 0, step: 0, seg: 'ramp' as 'ramp' | 'hold', tSeg: 0, time: 0, fromRpm: 0, fromPedal: 0 };
  /** operator's pedal overrides the programmed pedal */
  private pedalOverride = false;
  /** road / track simulation: virtual vehicle with driver (null: other modes) */
  road: RoadVehicle | null = null;
  /** effective engine torque of the running cycle (road simulation) */
  private curTe = 0;
  /** "Spielwiese" trims in effect */
  private play: PlayTrim = { ...NO_PLAY };
  /** manifold boost (gauge) while no boost trim acts: reference of the "Dampf" knob [Pa] */
  private boostRef = NaN;
  /**
   * boost offset in effect [bar]: follows the knob at 0.15 bar/s (a target step larger than
   * the integral window of the bench boost controller would otherwise stall it)
   */
  private playBoost = 0;
  /** test-bench knock control: retard per cylinder [°KW] (≥ 0) */
  private benchKr: number[] = [];

  /**
   * @param damage damage state of the engine from earlier runs (the engine keeps its
   *   damage until the user resets it)
   */
  constructor(cfg: EngineConfig, dyno: DynoConfig, op: OperatingPoint, settings: SimSettings = DEFAULT_SETTINGS, ecu?: EcuConfig, damage?: DamageState | null) {
    this.cfg = cfg;
    this.dyno = dyno;
    this.settings = settings;
    this.op = { ...op, boostTarget: dyno.ecu.enabled && ecu ? null : dyno.test.boostTarget > 0 ? dyno.test.boostTarget * 1000 - op.ambient.p : null };
    if (dyno.damage) this.damage = new DamageModel(cfg, damage ?? undefined);
    const T = dyno.test;
    // idle test: driver's foot off the pedal, the idle controller holds the speed
    this.throttle = T.mode === 'idle' ? 0 : T.throttle;
    if (T.mode === 'program') {
      const st0 = T.program.steps[0];
      this.timeLapse = Math.max(T.program.timeLapse || 1, 1);
      if (st0) {
        this.throttle = Math.min(Math.max(st0.pedal / 100, 0), 1);
        this.prog.fromRpm = st0.rpm;
        this.prog.fromPedal = st0.pedal;
      }
    }
    if (T.mode === 'road') {
      if (dyno.type === 'chassis') throw new Error('Die Streckenfahrt läuft auf dem Motorprüfstand: das Fahrzeug ist virtuell, die Bremse lässt den Motor der Fahrzeugdrehzahl folgen. Bitte Motorprüfstand wählen.');
      this.timeLapse = Math.max(T.road.timeLapse || 1, 1);
      this.throttle = Math.min(Math.max(T.road.pedalMax / 100, 0), 1);
    }
    if (dyno.ecu.enabled && ecu && FUELS[cfg.fuelId]?.kind === 'diesel')
      throw new Error('Die Standalone-ECU steuert Ottomotoren. Dieselmotoren bitte ohne ECU prüfen (Spritzbeginn-Kennlinie und λ als Last).');
    if (dyno.ecu.enabled && ecu) {
      const e = cloneEcu(ecu);
      if (T.mode === 'mapgrid' && T.autotune) {
        // autotune measures the open-loop error of the fuel table
        e.closedLoop.enabled = false;
        e.closedLoop.ltft = false;
        this.tunedId = e.fuelMode === 'speedDensity' ? 've' : e.fuelMode === 'alphaN' ? 'veAlphaN' : 'mafCal';
        this.hits = new Array(e.tables[this.tunedId].z.length).fill(0);
        this.corrSum = new Array(e.tables[this.tunedId].z.length).fill(0);
      }
      const starting = T.mode === 'idle' && T.idleStart;
      this.harness = new EcuHarness(e, !starting, this.throttle, dyno.faults);
    }
    this.Je = cfg.masses.crankJ + cfg.masses.flywheelJ;
    if (T.mode === 'road') {
      // automatic shift speed: just below the redline, or below the ECU's soft limiter
      const lim = this.harness ? Math.min(engineRedline(cfg), this.harness.ecu.cfg.limiter.soft - 100) : engineRedline(cfg);
      const rho = op.ambient.p / (287.05 * op.ambient.T);
      this.road = new RoadVehicle(T.road, dyno.vehicle, this.Je, lim, rho, op.ambient.T);
    }
    this.setPlay(dyno.play ?? NO_PLAY);
    const geo = makeGeometry(cfg.geometry);
    this.Vd = geo.Vd * cfg.layout.cylinders.length;
    // shaft revolutions per working cycle: four-stroke 2, two-stroke 1, Wankel chamber 3
    this.rpc = geo.revsPerCycle;
    const v = dyno.vehicle;
    this.i = totalRatio(v);
    this.eta = drivetrainEfficiency(v);
    this.Fz = drivenAxleLoad(v);
    this.frr = rollingResistanceOnRoller(v, dyno.roller.radius);
    this.brakeP = dyno.type === 'chassis' ? dyno.rollerBrake : dyno.brake;
    this.brake = new EddyBrake(this.brakeP);
    // road-load simulation needs a four-quadrant AC dyno (overrun, rev-matching)
    this.brake.motoring = dyno.type !== 'chassis' && dyno.test.mode === 'road';
    this.ctrl = new SpeedController(dyno.controller, this.inertiaAtShaft(), this.brakeP.tau);
    this.thermal = new ThermalModel(dyno.thermal);
    this.samples = Object.fromEntries(DYNO_CHANNELS.map((c) => [c.key, [] as number[]])) as unknown as Record<DynoChannel, number[]>;
    const rpm0 =
      T.mode === 'steady'
        ? T.steadyPoints[0] ?? T.startRpm
        : T.mode === 'mapgrid'
          ? T.gridRpm[0] ?? T.startRpm
          : T.mode === 'idle'
            ? T.idleStart
              ? 200
              : this.idleGuess()
            : T.mode === 'program'
              ? T.program.steps[0]?.rpm ?? T.startRpm
              : T.mode === 'road' && this.road
                ? this.road.launchRpm
                : T.startRpm;
    this.sim = new EngineSim(cfg, this.engineOp(rpm0), settings);
    if (this.damage) this.sim.applyDamage(this.damage.s.leaks, this.damage.s.turboSeized);
    this.omega = this.shaftOmegaFromEngine(rpm0 * W);
    this.omegaSet = this.omega;
  }

  /* ---------------- helpers ---------------- */

  private get chassis() {
    return this.dyno.type === 'chassis';
  }

  /** total inertia seen by the controlled shaft (engine shaft or roller) [kg m²] */
  private inertiaAtShaft(): number {
    const d = this.dyno;
    if (!this.chassis) return this.Je + d.shaftJ + d.brake.J;
    const k = d.roller.radius / d.vehicle.wheelRadius;
    const v = d.vehicle;
    return d.roller.J + k * k * (v.wheelJ + v.drivelineJ + this.i * this.i * (this.Je + v.inputJ));
  }

  /** roller (or shaft) speed for a given engine speed */
  private shaftOmegaFromEngine(we: number): number {
    if (!this.chassis) return we;
    return (we / this.i) * (this.dyno.vehicle.wheelRadius / this.dyno.roller.radius) * (1 - this.slip);
  }

  private wheelFactor(): number {
    return this.dyno.roller.radius / (this.dyno.vehicle.wheelRadius * (1 - this.slip));
  }

  private engineOmega(): number {
    return this.chassis ? this.omega * this.wheelFactor() * this.i : this.omega;
  }

  sparkAt(rpm: number): number {
    const s = this.dyno.spark;
    return interp1(s.rpm, s.advance, rpm);
  }

  private engineOp(rpm: number): OperatingPoint {
    const h = this.harness;
    const pl = this.play;
    // road with ram air: the engine breathes the intake air (heat soak), same absolute humidity
    let ambient = this.op.ambient;
    if (Number.isFinite(this.iat) && this.road && this.dyno.test.road.ramAir !== false && this.iat !== ambient.T) {
      const ps = (T: number) => Math.exp((17.62 * (T - 273.15)) / (T - 30.03));
      ambient = { ...ambient, T: this.iat, rh: (ambient.rh * ps(ambient.T)) / ps(this.iat) };
    }
    return {
      ...this.op,
      ambient,
      rpm,
      throttle: h ? h.throttle : this.throttle,
      // "Spielwiese" without ECU: fuel trim on λ, spark offset, boost offset on the bench controller
      lambda: this.dyno.test.lambda / Math.max(1 + pl.fuel / 100, 0.2),
      sparkAdvance: this.sparkAt(rpm) + pl.spark,
      boostTarget: this.benchBoostTarget(),
      vva: h ? { ...h.vva } : this.op.vva,
    };
  }

  /** bench boost target (gauge) incl. the "Spielwiese" offset (without ECU) [Pa] */
  private benchBoostTarget(): number | null {
    const base = this.op.boostTarget ?? null;
    const b = this.cfg.boost;
    if (this.harness || !this.playBoost || !b || (b.kind !== 'turbo' && b.kind !== 'compound')) return base;
    // without a bench target the wastegate alone sets the boost: the offset counts from the
    // boost the engine had before the knob was turned (else from the spring pressure)
    const ref = base ?? (Number.isFinite(this.boostRef) ? this.boostRef : b.turbo.wastegate.springPressure);
    return Math.max(ref + this.playBoost * 1e5, 0);
  }

  /** test-bench knock control (without ECU): retard of the next cycle from this cycle's MAPO */
  private benchKnockStep(r: EngineResult, dt: number) {
    const k = this.dyno.benchKnock;
    if (this.harness || !k || !k.enabled) {
      if (this.benchKr.length) {
        this.benchKr = [];
        this.sim.setSparkTrim(null);
      }
      return;
    }
    const n = r.cylinders.length;
    if (this.benchKr.length !== n) this.benchKr = new Array(n).fill(0);
    const adv = Math.max(k.advance ?? 0, this.play.knockAdv ?? 0, 0);
    const mbt = k.mbtCa50 ?? 8;
    for (let i = 0; i < n; i++) {
      const c = r.cylinders[i];
      const knock = c.mapo / 1e5 > k.threshold;
      let kr = this.benchKr[i];
      if (knock) kr = Math.min(kr + k.retardStep, k.maxRetard);
      else if (adv > 0) {
        // knock-limited / MBT spark search: advance while knock-free and the burn is later
        // than the MBT phasing (CA50 ≈ 8° after TDC, Heywood ch. 9.2); past MBT back slowly
        const ca50 = c.ca50 * this.sim.geo.k;
        // (without knock never later than the spark table)
        if (Number.isFinite(ca50) && ca50 < mbt - 1) kr = kr < 0 ? Math.min(kr + 0.5 * k.recoveryRate * dt, 0) : Math.max(kr - k.recoveryRate * dt, 0);
        else if (!Number.isFinite(ca50) || ca50 > mbt) kr = Math.max(kr - k.recoveryRate * dt, -adv);
        else if (kr > 0) kr = Math.max(kr - k.recoveryRate * dt, 0);
      } else kr = Math.max(kr - k.recoveryRate * dt, 0);
      this.benchKr[i] = kr;
    }
    this.sim.setSparkTrim(this.benchKr.map((x) => -x));
  }

  /** mean bench knock retard [°KW] */
  private get benchKrMean(): number {
    return this.benchKr.length ? this.benchKr.reduce((a, b) => a + b, 0) / this.benchKr.length : 0;
  }

  /** "Spielwiese" trims (live): bench set points or ECU outputs */
  private setPlay(p: PlayTrim) {
    this.play = p.enabled ? { ...p } : { ...NO_PLAY };
    // nitrous bottle: (re)filled at the start, on a new size and on "refill"
    const cap = Math.max(p.n2oBottle ?? 4.5, 0.5);
    const key = `${cap}|${p.n2oFill ?? 0}`;
    if (p.enabled && (p.n2o ?? 0) > 0 && (!this.bottle || key !== this.bottleKey)) {
      this.bottle = new N2oBottle(cap, (p.n2oHeater ?? true) ? N2O_HEATER_T : this.op.ambient.T);
      this.bottleKey = key;
    }
    if (this.harness) this.harness.trim = { fuel: 1 + this.play.fuel / 100, spark: this.play.spark, boostKpa: this.play.boost * 100 };
  }

  /** idle speed target of the ECU at the initial coolant temperature */
  private idleGuess(): number {
    const h = this.harness;
    if (!h) return 900;
    return lookup(h.ecu.cfg.tables.idleTarget, { clt: this.dyno.thermal.initCoolant - 273.15 });
  }

  /** throttle the ECU will command for the pedal (feed-forward part, no idle PI) */
  private ecuThrottleGuess(rpm: number): number {
    const h = this.harness!;
    const T = h.ecu.cfg.tables;
    const inp = { rpm, pedal: this.input * 100, clt: this.thermal.s.Tc - 273.15 };
    return Math.min(Math.max((lookup(T.pedalMap, inp) + (h.ecu.cfg.idle.enabled ? lookup(T.idleBase, inp) : 0)) / 100, 0.001), 1);
  }

  /**
   * Road: engine bay and intake air (heat soak). The bay is ventilated by the radiator
   * air, ṁ·c_p = ρ·A·u·c_p with A ≈ 0.35 m² and the face velocity u = max(u_vehicle/4, 1.5 m/s)
   * (radiator face velocity ≈ 0.2–0.3 × driving speed, fan / natural draught at standstill); it receives the radiator heat, the heat of the engine block
   * (UA ≈ 60 W/K to the coolant temperature) and ≈ 2 % of the fuel power radiated by the
   * exhaust manifold; time constant 60 s (bay structure, hoses, air box). The air filter
   * draws ≈ 35 % bay air (Wolff, Ramsauer, SAE 2005-01-2054: intake +5…+25 K over ambient
   * in slow driving). The charge-air cooler gets ram air, conductance ∝ (u/20 m/s)^0.8 of
   * the dyno fan (20 m/s), at least 12 % (natural draught).
   */
  private bayT = NaN;
  private iat = NaN;

  private ramAirStep(r: EngineResult, rpm: number, dt: number) {
    const Ta = this.op.ambient.T;
    if (!Number.isFinite(this.bayT)) this.bayT = Ta;
    const u = Math.max(this.road!.v, 0);
    const mcp = 1.2 * 0.35 * Math.max(0.25 * u, 1.5) * 1005;
    const pFuel = r.mFuel * this.sim.fuel.LHV * (rpm / (60 * this.rpc));
    const Q = this.thermal.s.qReject + 60 * Math.max(this.thermal.s.Tc - this.bayT, 0) + 0.02 * pFuel;
    const Tss = Ta + Q / mcp;
    this.bayT += (Tss - this.bayT) * (1 - Math.exp(-dt / 60));
    // quantised: the engine rebuilds its inlet composition on every change
    this.iat = Math.round((Ta + 0.35 * (this.bayT - Ta)) * 4) / 4;
    this.sim.setCoolingAir(Math.max(Math.pow(u / 20, 0.8), 0.12), Ta);
  }

  /** "Spielwiese" water / water–methanol / nitrous for this cycle (nitrous armed at WOT above n2oRpm) */
  private n2oUsed = 0;
  private n2oOn = false;
  private bottle: N2oBottle | null = null;
  private bottleKey = '';

  private auxInjection(rpm: number) {
    const p = this.play;
    if (!p.enabled || this.starterOn || this.phase === 'coast') {
      this.n2oOn = false;
      return null;
    }
    const wmi = (p.wmi ?? 0) / 100;
    const pedal = this.input;
    // hysteresis: armed at ≥ 90 % input and n ≥ n2oRpm, off below 85 % or 100 1/min under
    const lim = p.n2oRpm ?? 3000;
    const b = this.bottle;
    this.n2oOn = (p.n2o ?? 0) > 0 && !!b && !b.empty && (this.n2oOn ? pedal >= 0.85 && rpm >= lim - 100 : pedal >= 0.9 && rpm >= lim);
    // jet flow from the bottle pressure against the port pressure
    const pPort = this.last ? this.last.pPlenumMean : this.op.ambient.p;
    return {
      water: (p.water ?? 0) / 100 + wmi / 2,
      methanol: wmi / 2,
      n2o: this.n2oOn && b ? b.flow((p.n2o ?? 0) * N2O_PER_PS, pPort) : 0,
      n2oWet: !p.n2oDry,
    };
  }

  /** highest engine speed the test asks for [1/min] */
  private fricF = 1;

  private maxTestRpm(): number {
    const T = this.dyno.test;
    if (T.mode === 'steady') return Math.max(...T.steadyPoints, T.startRpm);
    if (T.mode === 'mapgrid') return Math.max(...T.gridRpm, T.startRpm);
    if (T.mode === 'loadstep') return T.startRpm;
    if (T.mode === 'program') return Math.max(...T.program.steps.map((x) => x.rpm), 1000);
    if (T.mode === 'road' && this.road) return Math.max(this.road.shiftRpm, this.road.launchRpm, engineRedline(this.cfg));
    return T.endRpm;
  }

  private gridList(): { rpm: number; load: number }[] {
    const T = this.dyno.test;
    const out: { rpm: number; load: number }[] = [];
    for (const rpm of T.gridRpm) for (const load of [...T.gridLoad].sort((a, b) => a - b)) out.push({ rpm, load });
    return out;
  }

  /** operator input: pedal (with ECU) or throttle (without) */
  private get input(): number {
    return this.throttle;
  }

  private harnessInputs(rpm: number, dt: number) {
    const d = this.dyno;
    return {
      rpm,
      pedal: this.input,
      coolant: this.thermal.s.Tc,
      pAmb: this.op.ambient.p,
      Tamb: this.op.ambient.T,
      vbat: d.ecu.vbat,
      speed: this.chassis ? this.omega * d.roller.radius * 3.6 : 0,
      launch: this.launch,
      clutch: this.clutch,
      dt,
    };
  }

  /** set points in engine speed [1/min] → controlled shaft */
  private setTarget(rpm: number, rpmPerS: number) {
    const f = this.shaftOmegaFromEngine(1);
    this.omegaSet = rpm * W * f;
    this.alphaSet = rpmPerS * W * f;
  }

  private kineticEnergy(): number {
    const d = this.dyno;
    if (!this.chassis) return 0.5 * this.inertiaAtShaft() * this.omega * this.omega;
    const ww = this.omega * this.wheelFactor();
    const we = ww * this.i;
    const v = d.vehicle;
    const clutchClosed = this.phase !== 'coast';
    return (
      0.5 * d.roller.J * this.omega * this.omega +
      0.5 * (v.wheelJ + v.drivelineJ) * ww * ww +
      0.5 * (v.inputJ + (clutchClosed ? this.Je : 0)) * we * we
    );
  }

  /* ---------------- public control ---------------- */

  /** last ECU computation with all corrections and sensor readings (null without ECU) */
  get ecuLive(): EcuLive | null {
    const l = this.harness?.last;
    return l ? { info: l.out.info, sensors: l.sensors, spark: l.out.spark, pw: l.out.pw.map((x) => x * 1000) } : null;
  }

  control(c: ManualControl) {
    if (c.launch !== undefined) this.launch = c.launch;
    if (c.clutch !== undefined) this.clutch = c.clutch;
    if (c.throttle !== undefined) {
      this.throttle = Math.min(Math.max(c.throttle, 0), 1);
      if (this.dyno.test.mode === 'program') this.pedalOverride = true;
    }
    if (c.programPedal) this.pedalOverride = false;
    if (c.speedControl !== undefined) this.speedControl = c.speedControl;
    if (c.rpmSet !== undefined) this.setTarget(c.rpmSet, 0);
    if (c.play) this.setPlay(c.play);
  }

  /**
   * Live changes while the test runs: the ECU calibration (tables and settings; the
   * learned long-term trim of the running ECU is kept) and the engine data that the
   * cycle model reads every cycle (injection hardware, combustion, heat transfer,
   * friction, component limits). Geometry, valves, pipes and charging build the gas
   * network and need a new run. Returns the groups taken over.
   */
  liveUpdate(u: LiveUpdate): string[] {
    const done: string[] = [];
    if (u.rebuild) {
      const err = this.rebuildEngine(u.rebuild);
      this.liveMsg = err ?? 'Motor im Lauf umgebaut – neue Daten wirken ab dem nächsten Arbeitsspiel.';
      if (!err) done.push('Motor');
    }
    const h = this.harness;
    if (u.ecu && h && !this.tunedId) {
      const e = cloneEcu(u.ecu);
      e.tables.ltft = h.ecu.cfg.tables.ltft;
      h.ecu.cfg = e;
      done.push('ECU');
    }
    if (u.engine) {
      for (const k of LIVE_ENGINE_KEYS) {
        const v = u.engine[k];
        if (v === undefined) continue;
        assignDeep(this.cfg[k] as unknown as Record<string, unknown>, v as unknown as Record<string, unknown>);
        done.push(k);
      }
    }
    return done;
  }

  /** message of the last live change (read once) */
  takeLiveMessage(): string | null {
    const m = this.liveMsg;
    this.liveMsg = null;
    return m;
  }

  /**
   * Rebuilds the cycle model for a changed engine while the test runs. Kept: shaft speed,
   * dyno and brake state, coolant/oil temperatures, ECU state (the calibration is not
   * adapted – like a real engine rebuilt without new tuning), damage and test progress.
   * The gas network of the new engine starts from rest and runs a few warm-up cycles at
   * the current operating point. Cylinder count and engine type need a new test, since
   * the ECU and the damage model keep per-cylinder state. Returns an error text or null.
   */
  rebuildEngine(cfg: EngineConfig): string | null {
    const n0 = this.cfg.layout.cylinders.length;
    const k0 = this.cfg.geometry.kinematics ?? 'crank4';
    if (cfg.layout.cylinders.length !== n0 || (cfg.geometry.kinematics ?? 'crank4') !== k0)
      return 'Zylinderzahl und Bauart lassen sich nur zwischen zwei Messungen ändern (ECU und Schadensmodell führen Werte je Zylinder).';
    if (this.harness && FUELS[cfg.fuelId]?.kind === 'diesel') return 'Die Standalone-ECU steuert Ottomotoren – Kraftstoffwechsel auf Diesel erst bei der nächsten Messung.';
    const c = structuredClone(cfg);
    const rpmE = Math.max(this.engineOmega() / W, 300);
    let sim: EngineSim;
    try {
      sim = new EngineSim(c, this.engineOp(rpmE), this.settings);
    } catch (e) {
      return `Umbau nicht möglich: ${e instanceof Error ? e.message : String(e)}`;
    }
    const off = this.thermal.wallOffsets();
    const prepare = () => {
      sim.setWallOffsets(off.coolant, off.oil);
      sim.setPortWallTemp(this.thermal.s.Tc);
      sim.setFrictionHydroFactor(hydroFrictionFactor(c.limits ?? DEFAULT_LIMITS, this.thermal.s.To));
      sim.setOperatingPoint(this.engineOp(rpmE));
    };
    // damage: same cylinders, so the state carries over; the new geometry sets the loads
    let damage: DamageModel | null = null;
    if (this.damage) {
      damage = new DamageModel(c, this.damage.s);
      sim.applyDamage(damage.s.leaks, damage.s.turboSeized);
    }
    // warm-up: the ECU keeps commanding from its own state (control of the last cycle)
    const ctl = this.sim.currentControl;
    if (ctl) sim.setControl(ctl);
    let r: EngineResult | null = null;
    try {
      for (let i = 0; i < 4; i++) {
        prepare();
        r = sim.runCycle(false);
      }
    } catch (e) {
      return `Umbau nicht möglich: ${e instanceof Error ? e.message : String(e)}`;
    }
    if (!r || !Number.isFinite(r.torque)) return 'Umbau nicht möglich: der neue Motor läuft an diesem Betriebspunkt nicht stabil.';
    if (this.ccvOn) sim.setCycleVariation(this.dyno.ccvSeed);
    // swap
    const ke = this.kineticEnergy();
    this.sim = sim;
    if (this.benchKr.length) sim.setSparkTrim(this.benchKr.map((x) => -x));
    this.cfg = c;
    this.damage = damage;
    this.last = r;
    const geo = makeGeometry(c.geometry);
    this.Vd = geo.Vd * c.layout.cylinders.length;
    this.rpc = geo.revsPerCycle;
    this.Je = c.masses.crankJ + c.masses.flywheelJ;
    this.road?.setEngineInertia(this.Je);
    this.ctrl.retune(this.inertiaAtShaft());
    // energy bookkeeping: the flywheel may have changed its inertia
    this.energy.ke0 += this.kineticEnergy() - ke;
    return null;
  }

  abort(message = 'abgebrochen') {
    this.aborted = true;
    this.message = message;
    this.phase = 'done';
  }

  get done() {
    return this.phase === 'done';
  }

  get time() {
    return this.t;
  }

  /** progress of the test 0…1 (manual mode: 0) */
  progress(): { fraction: number; text: string } {
    const T = this.dyno.test;
    const rpm = this.engineOmega() / W;
    if (this.phase === 'stabilize') return { fraction: 0, text: 'Stabilisieren' };
    if (this.phase === 'coast') {
      const v = this.omega * this.dyno.roller.radius * 3.6;
      const v0 = this.coast.speed[0] ?? v;
      const f = v0 > T.coastDownEnd ? (v0 - v) / (v0 - T.coastDownEnd) : 1;
      return { fraction: 0.8 + 0.2 * Math.min(Math.max(f, 0), 1), text: `Auslauf ${v.toFixed(0)} km/h` };
    }
    if (this.phase === 'done') return { fraction: 1, text: this.aborted ? this.message : 'fertig' };
    const share = this.chassis && T.coastDown ? 0.8 : 1;
    if (T.mode === 'steady') {
      const n = Math.max(T.steadyPoints.length, 1);
      return { fraction: share * (this.steadyIdx / n), text: `Stufe ${this.steadyIdx + 1}/${n}: ${T.steadyPoints[this.steadyIdx] ?? ''} 1/min` };
    }
    if (T.mode === 'manual') return { fraction: 0, text: 'Manuell' };
    if (T.mode === 'program') {
      const P = T.program;
      const g = this.prog;
      const per = P.steps.reduce((a, x) => a + x.ramp + x.hold, 0);
      const total = P.repeat > 0 ? per * P.repeat : 0;
      const mm = (x: number) => `${Math.floor(x / 60)}:${String(Math.floor(x % 60)).padStart(2, '0')}`;
      const st = P.steps[g.step];
      const pass = P.repeat > 0 ? ` · Durchlauf ${g.pass + 1}/${P.repeat}` : ` · Durchlauf ${g.pass + 1}`;
      const ovr = this.pedalOverride ? ' · Pedal: Bediener' : '';
      return {
        fraction: total > 0 ? Math.min(g.time / total, 1) : 0,
        text: `Dauerlauf ${mm(g.time)}${total > 0 ? ` / ${mm(total)}` : ''} · Schritt ${g.step + 1}/${P.steps.length}${st ? ` (${st.rpm} 1/min, ${st.pedal} %, ${g.seg === 'ramp' ? 'Übergang' : 'Halten'})` : ''}${pass}${ovr}`,
      };
    }
    if (T.mode === 'road' && this.road) {
      const rv = this.road;
      const R = T.road;
      const seg = rv.segmentAt(rv.x).seg;
      const lapF = rv.x / Math.max(R.segments.reduce((a, x) => a + x.length, 0), 1);
      const km = (rv.distance / 1000) * this.timeLapse;
      const st = rv.state === 'launch' ? 'Anfahren' : rv.state === 'shift' ? 'Schalten' : rv.brake > 0 ? 'Bremsen' : `${Math.round(rv.pedal * 100)} % Gas`;
      return {
        fraction: R.laps > 0 ? Math.min((rv.lap + lapF) / R.laps, 1) : 0,
        text: `${R.name}: Runde ${rv.lap + 1}${R.laps > 0 ? `/${R.laps}` : ''} · ${seg.name ?? ''} ${seg.grade ? `${seg.grade > 0 ? '+' : ''}${seg.grade} %` : ''} · ${(rv.v * 3.6).toFixed(0)} km/h · ${rv.gear}. Gang · ${st} · ${km.toFixed(km < 10 ? 2 : 0)} km${this.timeLapse > 1 ? ` (Zeitraffer ${this.timeLapse}×)` : ''} · Fahrzeit ${Math.floor(rv.time / 60)}:${(rv.time % 60).toFixed(1).padStart(4, '0')}${this.realtimeFactor() > 1.05 ? ` (Rechnung ${this.realtimeFactor().toFixed(0)}× langsamer als Echtzeit)` : ''}`,
      };
    }
    if (T.mode === 'loadstep') return { fraction: Math.min(this.tPhase / Math.max(T.stepTime + T.stepHold, 1e-3), 1), text: this.tPhase < T.stepTime ? 'vor dem Sprung' : 'nach dem Sprung' };
    if (T.mode === 'idle')
      return { fraction: Math.min(this.tPhase / Math.max(T.idleDuration, 1e-3), 1), text: this.starterOn ? `Anlasser ${rpm.toFixed(0)} 1/min` : `Leerlauf ${rpm.toFixed(0)} 1/min` };
    if (T.mode === 'mapgrid') {
      const pts = this.gridList();
      const c = pts[this.gridIdx];
      return { fraction: this.gridIdx / Math.max(pts.length, 1), text: c ? `Punkt ${this.gridIdx + 1}/${pts.length}: ${c.rpm} 1/min, ${c.load} ${T.gridLoadKind === 'map' ? 'kPa' : '%'}` : 'fertig' };
    }
    const f = (rpm - T.startRpm) / Math.max(T.endRpm - T.startRpm, 1);
    return { fraction: share * Math.min(Math.max(f, 0), 1), text: `${rpm.toFixed(0)} 1/min` };
  }

  /** computing time per simulated second (> 1: slower than real time) */
  realtimeFactor(): number {
    return this.t > 0.5 ? this.wallUsed / 1000 / this.t : 0;
  }

  /** brings the engine to the start speed (periodic steady state, brake holds speed) */
  prepare(): DynoSample {
    this.wallStart = now();
    const rpm0 = this.engineOmega() / W;
    const T = this.dyno.test;
    const h = this.harness;
    this.sim.setPortWallTemp(this.thermal.s.Tc);
    if (T.mode === 'mapgrid') this.throttle = T.gridLoadKind === 'throttle' ? (T.gridLoad[0] ?? 20) / 100 : 0.15;
    if (h && T.mode === 'idle' && T.idleStart) {
      // engine at cranking speed, not yet fired: motored cycles without fuel
      h.throttle = this.ecuThrottleGuess(rpm0);
      this.sim.setOperatingPoint(this.engineOp(rpm0));
      const z = this.sim.nCyl;
      this.sim.setControl({ fuel: new Array(z).fill(0), injAngle: new Array(z).fill(1), eoi: 60, spark: new Array(z).fill(5), ignite: new Array(z).fill(false) });
      this.sim.runCycle(false);
      const r0 = this.sim.runCycle(false);
      this.last = r0;
      this.starterOn = true;
      this.speedControl = false;
      this.brake.u = 0;
      this.ctrl.reset(0);
      this.energy.ke0 = this.kineticEnergy();
      this.wallUsed += now() - this.wallStart;
      return this.record(r0, { Tlc: 0, Tmeas: 0, alpha: 0, Tem: 0, Fx: NaN, lossP: NaN });
    }
    let r: EngineResult;
    if (h) {
      // ideal start state at the ECU's throttle, λ target and base spark, then a few
      // ECU-driven cycles at held speed (fills the wall films and the sensor filters)
      h.throttle = this.ecuThrottleGuess(rpm0);
      const tb = h.ecu.cfg.tables;
      const guessMap = 60;
      const inp = { rpm: rpm0, map: guessMap, clt: this.thermal.s.Tc - 273.15 };
      this.sim.setOperatingPoint({ ...this.engineOp(rpm0), lambda: lookup(tb.lambda, inp), sparkAdvance: lookup(tb.ign, inp) });
      r = this.sim.runToSteadyState(false);
      for (let k = 0; k < 10; k++) {
        h.apply(this.sim, r, this.harnessInputs(rpm0, (60 * this.rpc) / rpm0), k === 0);
        this.sim.setOperatingPoint(this.engineOp(rpm0));
        r = this.sim.runCycle(false);
      }
    } else {
      this.sim.setOperatingPoint(this.engineOp(rpm0));
      r = this.sim.runToSteadyState(false);
    }
    this.last = r;
    if (this.chassis) {
      // steady slip for the traction force at the start speed (fixed-point, converges in a few steps)
      const we = rpm0 * W;
      for (let k = 0; k < 6; k++) {
        this.omega = this.shaftOmegaFromEngine(we);
        const Fx = (this.roadTorqueAtRoller(r.torque) + brakeDrag(this.brakeP, this.omega)) / this.dyno.roller.radius;
        this.slip = slipFromForce(this.dyno.vehicle, Fx, this.Fz);
      }
      this.omega = this.shaftOmegaFromEngine(we);
      this.setTarget(rpm0, 0);
    }
    // initial brake state: holds the engine torque
    const T0 = this.chassis ? this.roadTorqueAtRoller(r.torque) : r.torque;
    const T0em = Math.max(T0 - brakeDrag(this.brakeP, this.omega), 0);
    this.brake.u = this.brake.command(T0em, this.omega);
    this.ctrl.reset(T0em);
    this.ratioMeasured = this.engineOmega() / this.omega;
    this.energy.ke0 = this.kineticEnergy();
    this.wallUsed += now() - this.wallStart;
    const Fx0 = (T0em + brakeDrag(this.brakeP, this.omega)) / this.dyno.roller.radius;
    return this.record(r, { Tlc: T0, Tmeas: this.chassis ? NaN : T0, alpha: 0, Tem: T0em, Fx: this.chassis ? Fx0 : NaN, lossP: NaN });
  }

  /** brake torque needed at the roller to hold speed (steady, chassis) */
  private roadTorqueAtRoller(Te: number): number {
    const d = this.dyno;
    const ww = this.omega * this.wheelFactor();
    const Tax = this.eta * this.i * Te - dragTorque(d.vehicle, ww);
    const Fx = Tax / d.vehicle.wheelRadius - this.frr * this.Fz;
    return Math.max(Fx * d.roller.radius - brakeDrag(this.brakeP, this.omega), 0);
  }

  /* ---------------- one step = one engine cycle (or a coast interval) ---------------- */

  step(): DynoSample | null {
    if (this.phase === 'done') return null;
    // cycle-to-cycle variation from the first transient cycle on (the start state is
    // the mean periodic cycle)
    if (this.dyno.ccv && !this.ccvOn) {
      this.sim.setCycleVariation(this.dyno.ccvSeed);
      this.ccvOn = true;
    }
    const w0 = now();
    const out = this.phase === 'coast' ? this.coastStep() : this.cycleStep();
    this.wallUsed += now() - w0;
    return out;
  }

  private updateSchedule(dt: number) {
    const T = this.dyno.test;
    const rpmE = this.engineOmega() / W;
    this.tPhase += dt;
    if (this.phase === 'stabilize') {
      const hold = T.mode === 'manual' || T.mode === 'idle' ? 0 : 1.0;
      if (this.tPhase >= hold) {
        this.phase = 'run';
        this.tPhase = 0;
        if (T.mode === 'idle') {
          this.speedControl = false;
          this.ctrl.reset(0);
        }
        // chassis dyno: speed ratio engine/roller determined now, under load (like the
        // rpm-pickup calibration of a real dyno); later slip changes show up as rpm error
        if (this.chassis) this.ratioMeasured = this.engineOmega() / this.omega;
        if (T.mode === 'manual') this.setTarget(rpmE, 0);
      }
      return;
    }
    if (T.mode === 'ramp') {
      const target = Math.min(T.startRpm + T.rampRate * this.tPhase, T.endRpm);
      this.setTarget(target, target < T.endRpm ? T.rampRate : 0);
      if (rpmE >= T.endRpm - 5) this.finishRun();
    } else if (T.mode === 'inertia') {
      this.speedControl = false;
      if (rpmE >= T.endRpm) this.finishRun();
    } else if (T.mode === 'loadstep') {
      this.setTarget(T.startRpm, 0);
      this.throttle = this.tPhase < T.stepTime ? T.throttle : T.stepThrottle;
      if (this.tPhase >= T.stepTime + T.stepHold) this.finishRun();
    } else if (T.mode === 'idle') {
      this.speedControl = false;
      if (this.starterOn && (rpmE > STARTER.nOff || this.tPhase > 6)) this.starterOn = false;
      if (T.idleStart && this.tPhase > 8 && rpmE < 400) this.abort('Motor springt nicht an');
      if (this.tPhase >= T.idleDuration) this.finishRun();
    } else if (T.mode === 'mapgrid') {
      const pts = this.gridList();
      const cur = pts[this.gridIdx];
      if (!cur) {
        this.finishRun();
        return;
      }
      const prevRpm = this.gridIdx > 0 ? pts[this.gridIdx - 1].rpm : cur.rpm;
      const moveTime = Math.abs(cur.rpm - prevRpm) / 1000;
      const frac = moveTime > 0 ? Math.min(this.tPhase / moveTime, 1) : 1;
      this.setTarget(prevRpm + (cur.rpm - prevRpm) * frac, frac < 1 ? Math.sign(cur.rpm - prevRpm) * 1000 : 0);
      if (T.gridLoadKind === 'throttle') this.throttle = cur.load / 100;
      if (this.tPhase >= moveTime + T.settleTime + T.measureTime) {
        this.closeGridPoint(cur);
        this.gridIdx++;
        this.tPhase = 0;
        if (this.gridIdx >= pts.length) this.finishRun();
      }
    } else if (T.mode === 'program') {
      this.programSchedule(dt);
    } else if (T.mode === 'road' && this.road) {
      const c = this.road.step(dt, this.curTe, rpmE);
      this.setTarget(c.rpm, c.rpmRate);
      this.throttle = Math.min(Math.max(c.pedal, 0), 1);
      if (c.finished) this.finishRun();
    } else if (T.mode === 'steady') {
      const pts = T.steadyPoints;
      const local = this.tPhase;
      const target = pts[this.steadyIdx];
      const prevRpm = this.steadyIdx > 0 ? pts[this.steadyIdx - 1] : target;
      // move to the next point with 1000 1/min per second, then settle and measure
      const moveTime = Math.abs(target - prevRpm) / 1000;
      const frac = moveTime > 0 ? Math.min(local / moveTime, 1) : 1;
      this.setTarget(prevRpm + (target - prevRpm) * frac, frac < 1 ? Math.sign(target - prevRpm) * 1000 : 0);
      if (local >= moveTime + T.settleTime + T.measureTime) {
        this.closeSteadyPoint();
        this.steadyIdx++;
        this.tPhase = 0;
        this.steadyAcc = { n: 0, sums: {} };
        if (this.steadyIdx >= pts.length) this.finishRun();
      }
    }
  }

  /** test program: ramp/hold segments in simulated time, endurance clock k times faster */
  private programSchedule(dt: number) {
    const P = this.dyno.test.program;
    const g = this.prog;
    const st = P.steps[g.step];
    if (!st) {
      this.finishRun();
      return;
    }
    const k = this.timeLapse;
    const rampSim = Math.max(st.ramp / k, Math.abs(st.rpm - g.fromRpm) / 2000, 1e-3);
    const holdSim = Math.max(st.hold / k, 0.3);
    g.tSeg += dt;
    let pedal: number;
    if (g.seg === 'ramp') {
      const f = Math.min(g.tSeg / rampSim, 1);
      pedal = g.fromPedal + (st.pedal - g.fromPedal) * f;
      this.setTarget(g.fromRpm + (st.rpm - g.fromRpm) * f, f < 1 ? (st.rpm - g.fromRpm) / rampSim : 0);
      g.time += dt * (st.ramp / rampSim);
      if (f >= 1) {
        g.seg = 'hold';
        g.tSeg = 0;
      }
    } else {
      pedal = st.pedal;
      this.setTarget(st.rpm, 0);
      g.time += dt * (st.hold / holdSim);
      if (g.tSeg >= holdSim) {
        g.fromRpm = st.rpm;
        g.fromPedal = st.pedal;
        g.seg = 'ramp';
        g.tSeg = 0;
        g.step++;
        if (g.step >= P.steps.length) {
          g.step = 0;
          g.pass++;
          if (P.repeat > 0 && g.pass >= P.repeat) this.finishRun();
        }
      }
    }
    if (!this.pedalOverride) this.throttle = Math.min(Math.max(pedal / 100, 0), 1);
  }

  /** endurance time of the test program [s] */
  get programTime(): number {
    return this.prog.time;
  }

  private inMeasureWindow(): boolean {
    const T = this.dyno.test;
    if (this.phase !== 'run') return false;
    if (T.mode === 'mapgrid') {
      const pts = this.gridList();
      const cur = pts[this.gridIdx];
      if (!cur) return false;
      const prevRpm = this.gridIdx > 0 ? pts[this.gridIdx - 1].rpm : cur.rpm;
      return this.tPhase >= Math.abs(cur.rpm - prevRpm) / 1000 + T.settleTime;
    }
    if (T.mode !== 'steady') return false;
    const pts = T.steadyPoints;
    const target = pts[this.steadyIdx];
    const prevRpm = this.steadyIdx > 0 ? pts[this.steadyIdx - 1] : target;
    const moveTime = Math.abs(target - prevRpm) / 1000;
    return this.tPhase >= moveTime + T.settleTime;
  }

  private finishRun() {
    // energy bookkeeping covers the driven part of the test (clutch still closed)
    if (this.chassis && this.dyno.test.coastDown) {
      this.closeEnergy();
      this.phase = 'coast';
      this.tPhase = 0;
      this.speedControl = false;
      this.brake.u = 0;
    } else {
      this.closeEnergy();
      this.phase = 'done';
    }
  }

  private energyResidual = 0;
  private ccvOn = false;
  private closeEnergy() {
    const dKE = this.kineticEnergy() - this.energy.ke0;
    const E = this.energy.engine;
    this.energyResidual = E !== 0 ? (E - this.energy.losses - this.energy.brake - dKE) / Math.abs(E) : 0;
  }

  private cycleStep(): DynoSample {
    const d = this.dyno;
    const rpmE = this.engineOmega() / W;
    const mode = d.test.mode;
    const minRpm = mode === 'idle' ? 120 : 400;
    if (rpmE < minRpm) {
      this.abort(`Motor abgewürgt (Drehzahl < ${minRpm} 1/min)`);
      return this.lastSample();
    }
    if (rpmE > Math.max(this.maxTestRpm() + 800, 1000) && mode !== 'manual' && mode !== 'idle') {
      this.abort('Überdrehzahl – Not-Aus');
      return this.lastSample();
    }
    if (rpmE > Math.max(12000, engineRedline(this.cfg) + 1500)) {
      this.abort('Überdrehzahl – Not-Aus');
      return this.lastSample();
    }
    const off = this.thermal.wallOffsets();
    this.sim.setWallOffsets(off.coolant, off.oil);
    const dB = 0.15 * this.lastDt;
    this.playBoost += Math.min(Math.max(this.play.boost - this.playBoost, -dB), dB);
    // map sweep: load controller on the operator input (pedal or throttle), once per cycle
    if (mode === 'mapgrid' && d.test.gridLoadKind === 'map' && this.phase === 'run' && this.last) {
      const cur = this.gridList()[this.gridIdx];
      if (cur) {
        const map = this.last.pPlenumMean / 1000;
        const u = this.throttle * Math.exp(Math.min(Math.max((0.6 * (cur.load - map)) / Math.max(map, 10), -0.4), 0.4));
        this.throttle = Math.min(Math.max(u, 0.002), 1);
      }
    }
    if (this.harness) this.harness.apply(this.sim, this.last, this.harnessInputs(rpmE, this.lastDt));
    this.sim.setPortWallTemp(this.thermal.s.Tc);
    // oil viscosity → hydrodynamic friction (cold oil: more friction, hot oil: less)
    this.fricF = hydroFrictionFactor(this.cfg.limits ?? DEFAULT_LIMITS, this.thermal.s.To);
    this.sim.setFrictionHydroFactor(this.fricF);
    this.sim.setOperatingPoint(this.engineOp(rpmE));
    // road simulation, fast computation: in steady driving one computed cycle stands for
    // kMul cycles (mechanics, turbo, heat, fuel and wear integrate kMul·T_cycle)
    let kMul = 1;
    if (this.road && this.phase === 'run' && this.road.steady) {
      const win = [0, 0.05, 0.12][d.test.road.calcSpeed ?? 0] ?? 0;
      const Tc = (2 * Math.PI * this.rpc) / Math.max(this.engineOmega(), 1);
      kMul = Math.min(Math.max(Math.floor(win / Tc), 1), 8);
    }
    this.cycleMul = kMul;
    this.sim.setCycleMultiple(kMul);
    this.sim.setAux(this.auxInjection(rpmE));
    const r = this.sim.runCycle(false);
    if (r.aux) this.n2oUsed += r.aux.n2o * kMul;
    if (this.bottle) this.bottle.step(r.aux ? r.aux.n2o * kMul : 0, (kMul * 60 * this.rpc) / Math.max(rpmE, 50), this.op.ambient.T, this.play.n2oHeater ?? true);
    this.last = r;
    this.benchKnockStep(r, (kMul * 60 * this.rpc) / Math.max(rpmE, 50));
    // damage: component loads of this cycle; leaks/seized rotors act from the next cycle on
    const dm = this.damage;
    if (dm && !this.starterOn) {
      const nFail = dm.s.failures.length;
      const turboMax = r.boost ? r.boost.turbos.map((u) => u.rpmMax) : [];
      dm.update(r, rpmE, ((kMul * 60 * this.rpc) / Math.max(rpmE, 50)) * this.timeLapse, this.t, this.thermal.s.To, this.thermal.s.Tc, turboMax);
      if (dm.s.failures.length > nFail) this.sim.applyDamage(dm.s.leaks, dm.s.turboSeized);
      if (dm.s.dead) {
        const f = dm.s.failures[dm.s.failures.length - 1];
        this.abort(`Motorschaden: ${COMPONENT_NAMES[f.component]}${f.cylinder ? ` (Zyl. ${f.cylinder})` : ''}`);
        this.closeEnergy();
        return this.record(r, { Tlc: 0, Tmeas: 0, alpha: 0, Tem: 0, Fx: NaN, lossP: NaN });
      }
    }
    // starter motor (idle/start mode): linear characteristic
    const Tst = this.starterOn ? Math.max(STARTER.T0 * (1 - rpmE / STARTER.n0), 0) : 0;
    const Te = r.torque + Tst;
    this.curTe = r.torque;
    if (!this.play.boost && !this.playBoost && r.boost) this.boostRef = r.pPlenumMean - this.op.ambient.p;
    const roadFuel = !!this.road && this.phase === 'run';
    const Dt = (kMul * 2 * Math.PI * this.rpc) / Math.max(this.engineOmega(), 1);
    this.lastDt = Dt;
    const nSub = Math.max(Math.ceil(Dt / 0.001), 4);
    const h = Dt / nSub;
    const nOne = Math.ceil(nSub / kMul);
    let sumTlc = 0;
    let sumTem = 0;
    let sumFx = 0;
    const om0 = this.omega;
    const t0 = this.t;
    const Tmax = this.brakeP.Tsat;
    let done = 0;
    let angle = 0;
    for (let k = 0; k < nSub; k++) {
      this.updateSchedule(h);
      if (this.phase === 'done' || this.phase === 'coast') {
        // finish the remaining part of the cycle with the old dynamics is unnecessary:
        // the run ended inside this cycle
        break;
      }
      const uCmd = this.speedControl ? this.brake.command(this.ctrl.update(this.omegaSet, this.omega, this.alphaSet, Tmax, h, this.brake.motoring ? -Tmax : 0, this.brake.motoring ? Te : 0), this.omega) : 0;
      const Tem = this.brake.step(uCmd, this.omega, h);
      const Tdrag = brakeDrag(this.brakeP, this.omega);
      let alpha: number;
      if (!this.chassis) {
        alpha = (Te - Tem - Tdrag) / this.inertiaAtShaft();
        this.energy.engine += Te * this.omega * h;
        this.energy.brake += (Tem + Tdrag) * this.omega * h;
      } else {
        alpha = this.chassisAlpha(Te, Tem + Tdrag, true, h);
        sumFx += (d.roller.J * alpha + Tem + Tdrag) / d.roller.radius;
      }
      sumTlc += Tem + Tdrag;
      sumTem += Tem;
      angle += this.omega * h;
      this.omega += alpha * h;
      this.t += h;
      done++;
      // cycle multiple: the window ends as soon as the driver shifts, brakes or moves the
      // pedal (after at least one cycle) – the next cycle is computed at the new state
      if (kMul > 1 && done >= nOne && this.road && !this.road.steady) break;
    }
    const n = Math.max(done, 1);
    // road simulation: fuel of the cycles actually turned (crank angle; with a cycle
    // multiple the engine speed changes within the window)
    if (roadFuel && this.road) this.road.fuelKg += (r.mFuel * angle) / (2 * Math.PI * this.rpc);
    const alphaMean = this.t > t0 ? (this.omega - om0) / (this.t - t0) : 0;
    const Tlc = sumTlc / n;
    let Tmeas: number;
    let Fx = NaN;
    if (!this.chassis) {
      const comp = d.inertiaCompensation;
      Tmeas = Tlc + (comp.dyno ? (d.brake.J + d.shaftJ) * alphaMean : 0) + (comp.engine ? this.Je * alphaMean : 0);
    } else {
      Fx = sumFx / n;
      Tmeas = NaN;
    }
    // EGT thermocouple: first-order response (3-mm sheath, τ ≈ 1 s in exhaust flow)
    const dtReal = this.t - t0 || Dt;
    this.egtTc = Number.isFinite(this.egtTc) ? this.egtTc + (r.TexhProbe - this.egtTc) * (1 - Math.exp(-dtReal / EGT_TAU)) : r.TexhProbe;
    // thermal model: heat flows of the cycle just simulated
    const qWall = r.Qwall * (rpmE / (60 * this.rpc));
    const pFric = (r.fmep * this.Vd * rpmE * W) / (2 * Math.PI * this.rpc);
    const ram = this.road && d.test.road.ramAir !== false;
    const air = this.chassis
      ? { kind: 'vehicle' as const, airSpeed: this.omega * d.roller.radius, Tamb: this.op.ambient.T }
      : ram
        ? { kind: 'vehicle' as const, airSpeed: this.road!.v, Tamb: this.op.ambient.T, fan: true }
        : { kind: 'dyno' as const };
    // time lapse: the thermal masses integrate k·Dt in sub-steps of ≤ 1 s (explicit Euler,
    // shortest time constant ≈ 10 s)
    const DtTh = (kMul > 1 ? this.t - t0 : Dt) * this.timeLapse;
    const nTh = Math.max(Math.ceil(DtTh / 1), 1);
    for (let k = 0; k < nTh; k++) this.thermal.step(DtTh / nTh, qWall, pFric, air);
    if (ram) this.ramAirStep(r, rpmE, DtTh);
    return this.record(r, { Tlc, Tmeas, alpha: alphaMean, Tem: sumTem / n, Fx, lossP: NaN });
  }

  /**
   * Chassis dyno: roller acceleration from the coupled equations (vehicle.ts).
   * Also updates slip and the energy bookkeeping.
   */
  private chassisAlpha(Te: number, Tbrake: number, clutchClosed: boolean, h: number): number {
    const d = this.dyno;
    const v = d.vehicle;
    const R = d.roller.radius;
    const rw = v.wheelRadius;
    const k = this.wheelFactor();
    const i = this.i;
    const Jei = v.inputJ + (clutchClosed ? this.Je : 0);
    const c = this.lastTin >= 0 ? this.eta : 1 / this.eta;
    const ww = this.omega * k;
    const Tdrag = dragTorque(v, ww);
    const Frr = ww > 0 ? this.frr * this.Fz : 0;
    const Te_ = clutchClosed ? Te : 0;
    const den = v.wheelJ * k + c * i * i * k * Jei + v.drivelineJ * k + (rw * d.roller.J) / R;
    const num = c * i * Te_ - Tdrag - Frr * rw - (rw / R) * Tbrake;
    const alpha = num / den;
    const Tin = Te_ - Jei * i * k * alpha;
    this.lastTin = Tin;
    const Fx = (d.roller.J * alpha + Tbrake) / R;
    // power bookkeeping
    const we = ww * i;
    if (clutchClosed) {
      this.energy.engine += Te_ * we * h;
      const pMesh = Tin * we * (1 - (Tin >= 0 ? this.eta : 1 / this.eta));
      const pSlip = Fx * (ww * rw - this.omega * R);
      this.energy.losses += (pMesh + Tdrag * ww + Frr * rw * ww + pSlip) * h;
      this.energy.brake += Tbrake * this.omega * h;
    }
    // quasi-static slip from the transmitted force (relaxes over ~10 substeps)
    const sNew = slipFromForce(v, Fx, this.Fz);
    this.slip += (sNew - this.slip) * 0.1;
    return alpha;
  }

  private coastStep(): DynoSample {
    const d = this.dyno;
    const dt = 0.002;
    const nSub = 25;
    let sumFx = 0;
    const om0 = this.omega;
    for (let k = 0; k < nSub; k++) {
      const Tdrag = brakeDrag(this.brakeP, this.omega);
      const alpha = this.chassisAlpha(0, Tdrag, false, dt);
      sumFx += (d.roller.J * alpha + Tdrag) / d.roller.radius;
      this.omega += alpha * dt;
      this.t += dt;
      this.tPhase += dt;
    }
    const Fx = sumFx / nSub;
    const vRoll = this.omega * d.roller.radius;
    const lossP = -Fx * vRoll;
    this.coast.speed.push(vRoll * 3.6);
    this.coast.loss.push(lossP);
    const alphaMean = (this.omega - om0) / (dt * nSub);
    if (vRoll * 3.6 <= d.test.coastDownEnd || this.tPhase > 120) this.phase = 'done';
    this.thermal.step(dt * nSub, 0, 0, { kind: 'vehicle', airSpeed: vRoll, Tamb: this.op.ambient.T });
    return this.record(null, { Tlc: 0, Tmeas: NaN, alpha: alphaMean, Tem: 0, Fx, lossP });
  }

  /* ---------------- recording ---------------- */

  private lastSample(): DynoSample {
    const s = {} as DynoSample;
    for (const c of DYNO_CHANNELS) {
      const a = this.samples[c.key];
      s[c.key] = a.length ? a[a.length - 1] : NaN;
    }
    return s;
  }

  private record(
    r: EngineResult | null,
    m: { Tlc: number; Tmeas: number; alpha: number; Tem: number; Fx: number; lossP: number },
  ): DynoSample {
    const d = this.dyno;
    const ch = this.chassis;
    const rpmTrue = this.phase === 'coast' ? NaN : this.engineOmega() / W;
    const rpmMeas = ch ? (this.omega * this.ratioMeasured) / W : this.omega / W;
    const f = ch ? this.ratioMeasured : 1;
    const vRoll = this.omega * d.roller.radius;
    const wheelP = ch && Number.isFinite(m.Fx) ? m.Fx * vRoll : NaN;
    const th = this.thermal.s;
    const h = this.harness;
    const inf = h && h.last ? h.last.out.info : null;
    const lamExh = r && r.lambdaExhaust.length ? r.lambdaExhaust.reduce((a, b) => a + b, 0) / r.lambdaExhaust.length : NaN;
    const LIM: Record<string, number> = { aus: 0, weich: 1, hart: 2, Launch: 3, 'Flat-Shift': 4, Überladedruck: 5 };
    const b = r?.boost ?? null;
    const tu = b?.turbos ?? [];
    const ds = this.damage?.s ?? null;
    // oil circuit (also without the damage model) and endurance forecast at this load
    const lim = this.cfg.limits ?? DEFAULT_LIMITS;
    const oc = r && Number.isFinite(rpmTrue) ? oilCircuit(lim, rpmTrue, th.To) : null;
    const oilF = { T: th.To, Tc: th.Tc, q: th.qOil, UA: this.thermal.p.oilCoolerUA, C: this.thermal.p.oilCapacity };
    const fc = !r ? null : this.damage ? this.damage.forecast(oilF) : forecastLimits({ ...oilF, Tcrit: lim.oil.maxTemp ?? 423.15 }, null, null);
    const cap = (x: number) => (Number.isFinite(x) ? x : 3600);
    const kr = (i: number) => (inf ? (i < inf.knockRetard.length ? -inf.knockRetard[i] : NaN) : i < this.benchKr.length ? this.benchKr[i] : NaN);
    const nC = this.sim.nCyl;
    const s: DynoSample = {
      t: this.t,
      // the first 0.5 s of a ramp (controller catches the acceleration) is not evaluated
      phase: this.inMeasureWindow() ? 2 : this.phase === 'run' && this.dyno.test.mode === 'ramp' && this.tPhase < 0.5 ? 0 : PHASE_CODE[this.phase],
      rpm: this.phase === 'coast' ? NaN : rpmMeas,
      rpmTrue,
      rpmSet: (this.omegaSet * f) / W,
      alpha: (m.alpha * f) / W,
      throttle: this.phase === 'coast' ? 0 : (h ? h.throttle : this.throttle) * 100,
      // effective spark: mean over the cylinders after the knock retard
      spark: r ? (inf && h && h.last ? h.last.out.spark.reduce((x, y) => x + y, 0) / h.last.out.spark.length : this.sparkAt(rpmTrue) + this.play.spark - this.benchKrMean) : NaN,
      lambda: r ? (h && h.last ? h.last.sensors.lambda : lamExh) : NaN,
      torqueLC: ch ? NaN : m.Tlc,
      torqueMeas: m.Tmeas,
      powerMeas: ch ? (Number.isFinite(wheelP) ? wheelP / 1000 : NaN) : (m.Tmeas * this.omega) / 1000,
      torqueTrue: r ? r.torque : NaN,
      powerTrue: r ? (r.torque * rpmTrue * W) / 1000 : NaN,
      brake: this.brake.u * 100,
      map: r ? r.pPlenumMean / 1e5 : NaN,
      pExh: r ? r.pExhMean / 1e5 : NaN,
      egt: Number.isFinite(this.egtTc) ? this.egtTc - 273.15 : r ? r.TexhProbe - 273.15 : NaN,
      egtGas: r ? r.Texh - 273.15 : NaN,
      egtValve: r ? r.TexhValve - 273.15 : NaN,
      airFlow: r ? r.mAir * (rpmTrue / (60 * this.rpc)) * 3600 : NaN,
      fuelFlow: r ? r.mFuel * (rpmTrue / (60 * this.rpc)) * 3600 : NaN,
      waterFlow: r && r.aux ? (r.aux.water + r.aux.methanol) * (rpmTrue / (60 * this.rpc)) * 3600 : 0,
      n2oFlow: r && r.aux ? r.aux.n2o * (rpmTrue / (60 * this.rpc)) * 60 : 0,
      n2oUsed: this.n2oUsed,
      n2oBottle: this.bottle ? this.bottle.m : NaN,
      n2oPressure: this.bottle ? this.bottle.pressure / 1e5 : NaN,
      n2oBottleT: this.bottle ? this.bottle.T - 273.15 : NaN,
      bsfc: r ? r.bsfc : NaN,
      volEff: r ? r.volEff : NaN,
      pMax: r ? r.pMax / 1e5 : NaN,
      coolant: th.Tc - 273.15,
      oil: th.To - 273.15,
      cooling: th.opening * 100,
      speed: ch ? vRoll * 3.6 : NaN,
      traction: ch ? m.Fx : NaN,
      wheelPower: ch ? wheelP / 1000 : NaN,
      lossPower: ch ? m.lossP / 1000 : NaN,
      slip: ch ? this.slip * 100 : NaN,
      simFactor: r ? r.simFactor : NaN,
      pedal: this.phase === 'coast' ? 0 : this.input * 100,
      lambdaTarget: inf ? inf.lambdaTarget : this.dyno.test.lambda,
      stft: inf ? inf.stft : NaN,
      ltft: inf ? inf.ltft : NaN,
      ve: inf ? inf.ve : NaN,
      airEcu: inf ? inf.airMass : NaN,
      airTrue: r ? (r.mAir / nC) * 1e6 : NaN,
      chargeTemp: inf ? inf.chargeTemp : NaN,
      fuelDesired: inf ? inf.fuelDesired : NaN,
      fuelInjected: r ? (r.mFuelInjected / nC) * 1e6 : NaN,
      pw: inf ? inf.pw : NaN,
      duty: inf ? inf.duty : NaN,
      deadTime: inf ? inf.deadTime : NaN,
      warmup: inf ? inf.warmup : NaN,
      afterStart: inf ? inf.afterStart : NaN,
      accel: inf ? inf.accel : NaN,
      film: r ? (r.filmMass / nC) * 1e6 : NaN,
      sparkBase: inf ? inf.sparkBase : NaN,
      sparkCorr: inf ? inf.spark - inf.sparkBase : NaN,
      idleTarget: inf ? inf.idleTarget : NaN,
      idleThrottle: inf ? inf.idleThrottle : NaN,
      cut: inf ? (inf.overrunCut ? 100 : inf.cut * 100) : NaN,
      limiter: inf ? LIM[inf.limiter] : NaN,
      closedLoop: inf ? (inf.closedLoop ? 1 : 0) : NaN,
      overrunCut: inf ? (inf.overrunCut ? 1 : 0) : NaN,
      misfires: r ? r.misfires : NaN,
      vvtIntake: h ? h.vva.intakeAdvance : NaN,
      fan: inf ? (inf.fan ? 1 : 0) : NaN,
      boost: b ? (b.p2 - this.op.ambient.p) / 1e5 : NaN,
      boostTarget: inf && Number.isFinite(inf.boostTarget) ? inf.boostTarget / 100 : this.op.boostTarget != null ? (this.op.boostTarget + this.op.ambient.p) / 1e5 : NaN,
      intakeAir: (Number.isFinite(this.iat) ? this.iat : this.op.ambient.T) - 273.15,
      bayTemp: Number.isFinite(this.bayT) ? this.bayT - 273.15 : NaN,
      iatPre: b ? b.T2 - 273.15 : NaN,
      iatPost: b ? b.TIC - 273.15 : NaN,
      icCore: b ? b.Tcore - 273.15 : NaN,
      turboRpm: tu.length ? tu[0].rpm : NaN,
      turboRpm2: tu.length > 1 ? tu[1].rpm : NaN,
      surgeMargin: tu.length ? Math.min(...tu.map((u) => u.surgeMargin)) * 100 : NaN,
      wgDuty: inf && Number.isFinite(inf.boostTarget) ? (this.cfg.boost?.turbo.turbine.vtg ? inf.vtgPos : inf.wgDuty) : NaN,
      wgPos: tu.length ? tu[0].wgPos * 100 : NaN,
      pTurbineIn: tu.length ? tu[0].p3 / 1e5 : NaN,
      tTurbineIn: tu.length ? tu[0].T3 - 273.15 : NaN,
      scPower: b && b.scPower ? b.scPower / 1000 : NaN,
      bov: b ? (b.bovOpen ? 1 : 0) : NaN,
      antiLag: inf ? (inf.antiLag ? 1 : 0) : NaN,
      mapo: r ? r.mapoMax / 1e5 : NaN,
      knockCyl: r ? r.knockCount : NaN,
      kr1: kr(0),
      kr2: kr(1),
      kr3: kr(2),
      kr4: kr(3),
      kr5: kr(4),
      kr6: kr(5),
      kr7: kr(6),
      kr8: kr(7),
      oilPressure: ds ? ds.oilPressure / 1e5 : NaN,
      pistonTemp: ds ? Math.max(...ds.pistonT) - 273.15 : NaN,
      valveTemp: ds ? Math.max(...ds.valveT) - 273.15 : NaN,
      oilFlow: oc ? oc.Q * 60000 : NaN,
      oilFlowBearing: oc ? oc.Qb * 60000 : NaN,
      oilVisc: oc ? oc.mu * 1000 : NaN,
      oilFilm: ds && ds.film !== undefined ? ds.film : NaN,
      fricFactor: this.fricF,
      fmep: r ? r.fmep / 1e5 : NaN,
      wearRate: ds && ds.wearRate !== undefined ? ds.wearRate : NaN,
      wearHours: ds && ds.wearHours !== undefined ? ds.wearHours : NaN,
      ttOil: fc ? cap(fc.oil) : NaN,
      ttPiston: fc && ds ? cap(fc.piston) : NaN,
      ttValve: fc && ds ? cap(fc.valve) : NaN,
      progTime: d.test.mode === 'program' ? this.prog.time / 60 : NaN,
      progStep: d.test.mode === 'program' ? this.prog.step + 1 : NaN,
      roadSpeed: this.road ? this.road.v * 3.6 : NaN,
      gear: this.road ? this.road.gear : NaN,
      roadKm: this.road ? (this.road.distance / 1000) * this.timeLapse : NaN,
      roadPos: this.road ? this.road.x / 1000 : NaN,
      roadGrade: this.road ? this.road.grade : NaN,
      roadBrake: this.road ? this.road.brake * 100 : NaN,
      roadLap: this.road ? this.road.lap + 1 : NaN,
      tyreTemp: this.road ? this.road.tyreT - 273.15 : NaN,
      tyreGrip: this.road ? this.road.mu : NaN,
      wheelspin: this.road ? (this.road.wheelspin ? 1 : 0) : NaN,
    };
    for (const c of DYNO_CHANNELS) this.samples[c.key].push(s[c.key]);
    if (this.inMeasureWindow() && this.dyno.test.mode === 'mapgrid' && r) {
      const a = this.gridAcc;
      a.n++;
      a.lam += s.lambda;
      a.lamT += s.lambdaTarget;
      a.map += r.pPlenumMean / 1000;
      a.thr += s.throttle;
      a.T += s.torqueTrue;
      a.P += s.powerTrue;
      a.fuel += r.mFuelInjected;
      a.egt += s.egt;
      a.spark += s.spark;
      a.airE += s.airEcu;
      a.airT += s.airTrue;
      a.rpm += rpmTrue;
      if (h && h.last) {
        const sn = h.last.sensors;
        for (const [k, v] of Object.entries({ rpm: sn.rpm, map: sn.map, tps: sn.tps, mafVolt: sn.mafVolt })) a.axis[k] = (a.axis[k] ?? 0) + v;
      }
    } else if (this.inMeasureWindow()) {
      this.steadyAcc.n++;
      for (const k of ['rpm', 'torqueMeas', 'powerMeas', 'torqueTrue', 'powerTrue', 'wheelPower', 'speed', 'fuelFlow', 'rpmTrue'] as const) {
        this.steadyAcc.sums[k] = (this.steadyAcc.sums[k] ?? 0) + s[k];
      }
    }
    return s;
  }

  /** closes a map-sweep point; autotune of the active fuel table */
  private closeGridPoint(cur: { rpm: number; load: number }) {
    const a = this.gridAcc;
    this.gridAcc = { n: 0, lam: 0, lamT: 0, map: 0, thr: 0, T: 0, P: 0, fuel: 0, egt: 0, spark: 0, airE: 0, airT: 0, rpm: 0, axis: {} };
    if (a.n === 0) return;
    const m = (x: number) => x / a.n;
    const T = this.dyno.test;
    const map = m(a.map);
    const reached = T.gridLoadKind === 'throttle' || Math.abs(map - cur.load) <= Math.max(2, 0.03 * cur.load);
    const lam = m(a.lam);
    const lamT = m(a.lamT);
    const rpm = m(a.rpm);
    const powerW = m(a.P) * 1000;
    const fuelKgS = m(a.fuel) * (rpm / (60 * this.rpc));
    let corr = NaN;
    const h = this.harness;
    if (h && this.tunedId && this.hits && this.corrSum && reached && Number.isFinite(lam) && lam > 0.5 && lam < 2 && Number.isFinite(lamT)) {
      // the table stays unchanged during the sweep; every cell collects the corrections of
      // the points around it, weighted with its interpolation share ("VE analyze")
      corr = lam / lamT;
      const tb = h.ecu.cfg.tables[this.tunedId];
      const axis: Record<string, number> = {};
      for (const [k, v] of Object.entries(a.axis)) axis[k] = v / a.n;
      for (const c of lookupCells(tb, axis)) {
        this.corrSum[c.index] += c.weight * corr;
        this.hits[c.index] += c.weight;
      }
    }
    this.gridPts.push({
      rpm,
      load: cur.load,
      reached,
      map,
      throttle: m(a.thr),
      lambda: lam,
      lambdaTarget: lamT,
      torque: m(a.T),
      power: powerW,
      bsfc: powerW > 0 ? (fuelKgS / powerW) * 3.6e9 : NaN,
      egt: m(a.egt),
      spark: m(a.spark),
      airEcu: m(a.airE),
      airTrue: m(a.airT),
      correction: corr,
    });
  }

  private closeSteadyPoint() {
    const a = this.steadyAcc;
    if (a.n === 0) return;
    const m = (k: DynoChannel) => (a.sums[k] ?? NaN) / a.n;
    this.steadyPts.push(this.makePoint(m('rpm'), m('torqueMeas'), m('powerMeas') * 1000, m('torqueTrue'), m('powerTrue') * 1000, m('wheelPower') * 1000, m('speed'), m('fuelFlow'), m('rpmTrue')));
  }

  private makePoint(rpm: number, torque: number, power: number, torqueTrue: number, powerTrue: number, wheelPower: number, speed: number, fuelFlow: number, rpmTrue: number): DynoPoint {
    // q = fuel mass per cycle per litre swept volume [mg/(l·cycle)]
    const q = rpmTrue > 0 ? ((fuelFlow / 3600) * 1e6) / (rpmTrue / (60 * this.rpc)) / (this.Vd * 1000) : NaN;
    return { rpm, torque, power, torqueTrue, powerTrue, wheelPower, lossPower: NaN, q, speed };
  }

  /* ---------------- result ---------------- */

  result(): DynoRunResult {
    const d = this.dyno;
    const S = this.samples;
    let points: DynoPoint[];
    if (d.test.mode === 'steady') {
      points = this.steadyPts;
    } else {
      points = [];
      for (let k = 0; k < S.t.length; k++) {
        if (S.phase[k] !== 1) continue;
        points.push(
          this.makePoint(S.rpm[k], S.torqueMeas[k], S.powerMeas[k] * 1000, S.torqueTrue[k], S.powerTrue[k] * 1000, S.wheelPower[k] * 1000, S.speed[k], S.fuelFlow[k], S.rpmTrue[k]),
        );
      }
    }
    const coast = this.chassis && this.coast.speed.length > 3 ? this.coastCurve() : null;
    if (this.chassis) {
      for (const p of points) {
        p.lossPower = coast ? interpDesc(coast.speed, coast.loss, p.speed) : NaN;
        p.power = p.wheelPower + (Number.isFinite(p.lossPower) ? p.lossPower : 0);
        p.torque = p.rpm > 0 ? p.power / (p.rpm * W) : NaN;
      }
    }
    return {
      type: d.type,
      mode: d.test.mode,
      engineName: this.cfg.name,
      displacement: this.Vd,
      ignition: 'si',
      ambient: { ...this.op.ambient },
      gear: d.vehicle.gear,
      vehicleName: d.vehicle.name,
      samples: S,
      points,
      coast,
      aborted: this.aborted,
      message: this.message,
      warnings: this.warnings(),
      energyClosure: this.energyResidual,
      simSeconds: this.t,
      wallSeconds: this.wallUsed / 1000,
      grid: this.gridPts,
      ecu: this.harness
        ? {
            ltft: cloneTable(this.harness.ecu.cfg.tables.ltft),
            tunedId: this.tunedId,
            tuned: this.tunedTable(),
            hits: this.hits ? [...this.hits] : null,
          }
        : null,
      damage: this.damage ? structuredClone(this.damage.s) : null,
      road: this.road ? this.road.summary(this.timeLapse, this.sim.fuel.density) : null,
    };
  }

  /**
   * Autotune result: z_i · Σ(w·λ/λ_t)/Σw for every cell touched by a measured point
   * (a single point between four cells corrects all four by its factor, so the table
   * is exact at the point; several points are averaged with their weights).
   */
  private tunedTable(): EcuTable | null {
    if (!this.tunedId || !this.harness || !this.hits || !this.corrSum) return null;
    const t = cloneTable(this.harness.ecu.cfg.tables[this.tunedId]);
    const k = 10 ** t.decimals;
    t.z = t.z.map((v, i) => {
      if (this.hits![i] < 1e-6) return v;
      const nv = Math.min(Math.max(v * (this.corrSum![i] / this.hits![i]), t.min), t.max);
      return Math.round(nv * k) / k;
    });
    return t;
  }

  private warnings(): string[] {
    const S = this.samples;
    const w: string[] = [];
    let lag = 0;
    let n = 0;
    for (let k = 0; k < S.t.length; k++) {
      if (S.phase[k] !== 1) continue;
      n++;
      if (S.brake[k] < 0.5 && S.rpmSet[k] - S.rpm[k] > 15) lag++;
    }
    if (this.dyno.test.mode === 'ramp' && n > 0 && lag / n > 0.2)
      w.push(
        `Bremse in ${Math.round((100 * lag) / n)} % der Rampe offen: der Motor kann der Rampe nicht folgen (zu steil für die Trägheit). Rampensteigung verringern${this.chassis ? ' oder höheren Gang wählen' : ''}.`,
      );
    let sat = 0;
    for (let k = 0; k < S.t.length; k++) if (S.phase[k] >= 1 && S.phase[k] <= 2 && S.brake[k] > 99.5) sat++;
    if (sat > 3) w.push('Bremse an der Belastungsgrenze (100 % Erregung): Drehzahl kann nicht gehalten werden.');
    return w;
  }

  /** coast-down loss curve, smoothed with a moving average over 5 samples */
  private coastCurve(): { speed: number[]; loss: number[] } {
    const { speed, loss } = this.coast;
    const n = speed.length;
    const out = { speed: [] as number[], loss: [] as number[] };
    for (let k = 0; k < n; k++) {
      let s = 0;
      let c = 0;
      for (let j = Math.max(0, k - 2); j <= Math.min(n - 1, k + 2); j++) {
        s += loss[j];
        c++;
      }
      out.speed.push(speed[k]);
      out.loss.push(s / c);
    }
    return out;
  }
}

/** interpolation on a monotonically decreasing abscissa (coast-down) */
function interpDesc(xs: number[], ys: number[], x: number): number {
  const n = xs.length;
  if (x >= xs[0]) return ys[0];
  if (x <= xs[n - 1]) return ys[n - 1];
  for (let k = 0; k < n - 1; k++) {
    if (x <= xs[k] && x >= xs[k + 1]) {
      const f = (xs[k] - x) / (xs[k] - xs[k + 1] || 1);
      return ys[k] + f * (ys[k + 1] - ys[k]);
    }
  }
  return ys[n - 1];
}

function now(): number {
  return typeof performance !== 'undefined' ? performance.now() : Date.now();
}

/** Runs a complete (non-manual) test synchronously; for tests and validation. */
export function runDynoTest(
  cfg: EngineConfig,
  dyno: DynoConfig,
  op: OperatingPoint,
  settings?: SimSettings,
  onSample?: (s: DynoSample) => void,
  ecu?: EcuConfig,
  damage?: DamageState | null,
): DynoRunResult {
  if (dyno.test.mode === 'manual') throw new Error('Manueller Modus läuft nur interaktiv');
  if (dyno.test.mode === 'program' && !(dyno.test.program.repeat > 0)) throw new Error('Endloses Prüfprogramm läuft nur interaktiv');
  if (dyno.test.mode === 'road' && !(dyno.test.road.laps > 0)) throw new Error('Endlose Streckenfahrt läuft nur interaktiv');
  const ds = new DynoSim(cfg, dyno, op, settings, ecu, damage);
  const s0 = ds.prepare();
  onSample?.(s0);
  let guard = 0;
  while (!ds.done && guard++ < 200000) {
    const s = ds.step();
    if (s) onSample?.(s);
  }
  return ds.result();
}
