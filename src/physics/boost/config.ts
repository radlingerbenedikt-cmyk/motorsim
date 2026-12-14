/**
 * Configuration of the charging system (Phase 5): turbocharger(s), mechanical
 * supercharger, compound charging, charge-air cooler and blow-off valve.
 *
 * All components are physical models in the gas network (boost/system.ts); the
 * values here are geometry, maps and actuator data as found on data sheets.
 */
import { COMPRESSOR_PRESETS, generateCompressorMap, type CompressorDesign, type CompressorMap } from './compressor';
import type { SuperchargerKind } from './supercharger';
import type { TurbineInput } from './turbine';

export type BoostKind = 'none' | 'turbo' | 'supercharger' | 'compound';
/**
 * single: one turbocharger; twin: two identical turbochargers in parallel (one per
 * bank or per half of the firing order); sequential: register charging – the second
 * turbocharger is switched in by a turbine and a compressor valve.
 */
export type TurboArrangement = 'single' | 'twin' | 'sequential';

export interface WastegateInput {
  /** valve (port) diameter [m]; 0 = no wastegate */
  diameter: number;
  /** spring preload expressed as pressure on the diaphragm (cracking pressure) [Pa gauge] */
  springPressure: number;
  /** additional pressure on the diaphragm for full stroke [Pa] */
  fullOpenDelta: number;
  /** diaphragm area [m²] */
  diaphragmArea: number;
  /** discharge coefficient of the open valve [-] */
  cd: number;
}

export interface TurboInput {
  arrangement: TurboArrangement;
  /** divided turbine housing: two scrolls fed by cylinders 360°/n apart in firing order */
  twinScroll: boolean;
  compressor: CompressorDesign;
  /** compressor map (corrected quantities), editable; generated from `compressor` */
  map: CompressorMap;
  turbine: TurbineInput;
  /** polar moment of inertia of the rotor (both wheels + shaft) [kg·m²] */
  inertia: number;
  /** permissible rotor speed (burst/fatigue limit) [1/min] */
  maxSpeed: number;
  /** bearing + seal friction at maxSpeed (journal bearings, ∝ ω²) [W] */
  bearingLoss: number;
  wastegate: WastegateInput;
  /** sequential: engine speed at which the second turbocharger is switched in [1/min] */
  sequentialRpm: number;
}

export interface SuperchargerInput {
  kind: SuperchargerKind;
  /** displaced volume per rotor revolution (Roots/screw) [m³] */
  displacement: number;
  /** rotor speed / crankshaft speed (belt and step-up gear) [-] */
  driveRatio: number;
  /** effective clearance (leakage) area (Roots/screw) [m²] */
  leakArea: number;
  /** built-in volume ratio (screw) [-] */
  volumeRatio: number;
  /** mechanical efficiency of drive and gears [-] */
  mechEff: number;
  /** centrifugal supercharger: impeller (map generated like for the turbo) */
  compressor: CompressorDesign;
  map: CompressorMap;
  /** bypass valve diameter (recirculation at part load) [m] */
  bypassDiameter: number;
  /** compound: magnetic clutch opens above this engine speed [1/min] */
  clutchOffRpm: number;
}

export interface IntercoolerInput {
  enabled: boolean;
  /** effectiveness (T₂ − T_IC)/(T₂ − T_amb) at the nominal flow, warm steady state [-] */
  effectiveness: number;
  /** nominal charge-air flow [kg/s] */
  nominalFlow: number;
  /** pressure drop at the nominal flow [Pa] */
  pressureDrop: number;
  /** charge-air volume of the core incl. end tanks [m³] */
  volume: number;
  /** core mass (aluminium) → heat capacity, heat soak [kg] */
  coreMass: number;
}

export interface BovInput {
  /** valve diameter [m]; 0 = none */
  diameter: number;
  /** vent to atmosphere ('vent') or back to the compressor inlet ('recirc') */
  mode: 'vent' | 'recirc';
  /** pressure difference charge pipe − manifold at which the valve starts to open [Pa] */
  openDelta: number;
}

export interface BoostInput {
  kind: BoostKind;
  turbo: TurboInput;
  supercharger: SuperchargerInput;
  intercooler: IntercoolerInput;
  bov: BovInput;
  /** volume of the charge pipes compressor → cooler [m³] */
  chargePipeVolume: number;
  /** volume of the pipe cooler → throttle [m³] */
  throttlePipeVolume: number;
  /** volume of the turbine outlet (elbow) [m³] */
  turbineOutletVolume: number;
}

/** commands of the boost actuators (ECU or test bench) */
export interface BoostCommand {
  /** duty cycle of the wastegate bleed (frequency) valve 0…1: 1 = can vented, WG stays shut */
  wgDuty: number;
  /** VTG vane position 0 = closed (smallest area) … 1 = open */
  vtgPos: number;
  /** sequential: second turbocharger switched in */
  seqOpen: boolean;
  /** supercharger bypass valve 0…1 */
  scBypass: number;
  /** supercharger clutch engaged (compound) */
  scClutch: boolean;
  /** anti-lag active (ignition retard + throttle kick are set by the ECU) */
  antiLag: boolean;
}

export const DEFAULT_BOOST_COMMAND: BoostCommand = { wgDuty: 0, vtgPos: 0.5, seqOpen: true, scBypass: 0, scClutch: true, antiLag: false };

export function defaultTurbo(): TurboInput {
  const design = { ...COMPRESSOR_PRESETS.mittel.design };
  return {
    arrangement: 'single',
    twinScroll: false,
    compressor: design,
    map: generateCompressorMap(design),
    turbine: { tipDiameter: 0.048, area: 4.5e-4, etaMax: 0.72, bsrOpt: 0.68, vtg: false, vtgMinArea: 0.35 },
    inertia: 2.8e-5,
    maxSpeed: 205000,
    bearingLoss: 1200,
    wastegate: { diameter: 0.026, springPressure: 0.6e5, fullOpenDelta: 0.5e5, diaphragmArea: 2.0e-3, cd: 0.7 },
    sequentialRpm: 3200,
  };
}

export function defaultSupercharger(): SuperchargerInput {
  const design: CompressorDesign = { exducer: 0.09, trim: 50, workCoeff: 0.7, etaMax: 0.76, maxTipSpeed: 500 };
  return {
    kind: 'roots',
    displacement: 0.9e-3,
    driveRatio: 1.9,
    leakArea: 1.2e-4,
    volumeRatio: 1.5,
    mechEff: 0.92,
    compressor: design,
    map: generateCompressorMap(design),
    bypassDiameter: 0.04,
    clutchOffRpm: 3500,
  };
}

export function defaultBoost(): BoostInput {
  return {
    kind: 'none',
    turbo: defaultTurbo(),
    supercharger: defaultSupercharger(),
    intercooler: { enabled: true, effectiveness: 0.75, nominalFlow: 0.2, pressureDrop: 0.08e5, volume: 4e-3, coreMass: 4.5 },
    bov: { diameter: 0.025, mode: 'recirc', openDelta: 0.35e5 },
    chargePipeVolume: 1.5e-3,
    throttlePipeVolume: 1.0e-3,
    turbineOutletVolume: 0.6e-3,
  };
}

/** presets of the charging system (Builder "Aufladung") */
export const BOOST_PRESETS: Record<string, { name: string; apply: (b: BoostInput) => void }> = {
  sauger: { name: 'Saugmotor', apply: (b) => void (b.kind = 'none') },
  turbo: {
    name: 'Turbo (Wastegate)',
    apply: (b) => {
      b.kind = 'turbo';
      b.turbo = defaultTurbo();
    },
  },
  twinscroll: {
    name: 'Twin-Scroll-Turbo',
    apply: (b) => {
      b.kind = 'turbo';
      b.turbo = { ...defaultTurbo(), twinScroll: true };
    },
  },
  vtg: {
    name: 'VTG-Turbo (variable Turbinengeometrie)',
    apply: (b) => {
      b.kind = 'turbo';
      const t = defaultTurbo();
      t.turbine = { ...t.turbine, area: 1.1e-3, vtg: true, vtgMinArea: 0.3 };
      t.wastegate = { ...t.wastegate, diameter: 0 };
      b.turbo = t;
    },
  },
  biturbo: {
    name: 'Bi-Turbo parallel (2 × klein)',
    apply: (b) => {
      b.kind = 'turbo';
      const t = defaultTurbo();
      t.arrangement = 'twin';
      t.compressor = { ...COMPRESSOR_PRESETS.klein.design };
      t.map = generateCompressorMap(t.compressor);
      t.turbine = { ...t.turbine, tipDiameter: 0.043, area: 3.0e-4 };
      t.inertia = 1.8e-5;
      t.maxSpeed = 230000;
      t.bearingLoss = 900;
      t.wastegate = { ...t.wastegate, diameter: 0.02 };
      b.turbo = t;
    },
  },
  sequenziell: {
    name: 'Bi-Turbo sequenziell (Registeraufladung)',
    apply: (b) => {
      b.kind = 'turbo';
      const t = defaultTurbo();
      t.arrangement = 'sequential';
      t.compressor = { ...COMPRESSOR_PRESETS.klein.design };
      t.map = generateCompressorMap(t.compressor);
      t.turbine = { ...t.turbine, tipDiameter: 0.043, area: 3.0e-4 };
      t.inertia = 1.8e-5;
      t.maxSpeed = 230000;
      t.bearingLoss = 900;
      t.wastegate = { ...t.wastegate, diameter: 0.022 };
      b.turbo = t;
    },
  },
  roots: {
    name: 'Kompressor Roots',
    apply: (b) => {
      b.kind = 'supercharger';
      b.supercharger = defaultSupercharger();
    },
  },
  schraube: {
    name: 'Kompressor Schraube (Lysholm)',
    apply: (b) => {
      b.kind = 'supercharger';
      b.supercharger = { ...defaultSupercharger(), kind: 'screw', displacement: 0.8e-3, driveRatio: 2.2, leakArea: 0.8e-4, volumeRatio: 1.6 };
    },
  },
  radial: {
    name: 'Kompressor Radial (riemengetrieben)',
    apply: (b) => {
      b.kind = 'supercharger';
      b.supercharger = { ...defaultSupercharger(), kind: 'radial', driveRatio: 18, bypassDiameter: 0.035 };
      b.supercharger.compressor = { exducer: 0.07, trim: 56, workCoeff: 0.7, etaMax: 0.77, maxTipSpeed: 520 };
      b.supercharger.map = generateCompressorMap(b.supercharger.compressor);
    },
  },
  compound: {
    name: 'Compound (Roots + Turbo)',
    apply: (b) => {
      b.kind = 'compound';
      b.supercharger = { ...defaultSupercharger(), displacement: 0.7e-3, driveRatio: 1.8 };
      b.turbo = defaultTurbo();
    },
  },
};
