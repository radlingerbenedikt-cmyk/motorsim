/**
 * Phase-7 validation: full-load curves of the real-engine presets against the
 * manufacturer's rated power and peak torque (target ±8 %).
 *
 * Procedure (like a manufacturer's full-load measurement, ISO 1585 / SAE J1349):
 *  - throttle fully open, ambient at the reference conditions of the rating standard
 *    (EWG 80/1269 and SAE J1349: 99 kPa dry air, 25 °C; DIN 70020: 101.3 kPa, 20 °C);
 *  - per speed: the factory full-load point of the preset (cam phasing, VTEC, boost
 *    target, λ) and the knock-limited MBT spark advance;
 *  - rated power = maximum of the simulated power curve, peak torque = maximum of the
 *    torque curve (the curve contains the manufacturer's rated speeds).
 * The comparison is made on corrected brake values; the simulation runs directly at
 * the reference conditions, so the correction factor is 1.
 */
import { DEFAULT_SETTINGS, type Ambient, type OperatingPoint, type SimSettings } from '../engine/config';
import { EngineSim, type EngineResult } from '../engine/engineSim';
import { findMBT } from '../engine/sweeps';
import { ENGINE_PRESETS, interp, type EnginePreset, type RatingStandard } from '../presets/presets';
import type { ValidationRow } from './theory';

export const PRESET_TOLERANCE = 0.08;

/** validation tolerance of a preset (ported engines: wider, with documented reason) */
export function presetTolerance(p: EnginePreset): number {
  return p.tolerance?.value ?? PRESET_TOLERANCE;
}

/** reference ambient of a rating standard (dry pressure + 30 % rel. humidity) */
export function ratingAmbient(std: RatingStandard): Ambient {
  if (std === 'DIN 70020') return { p: 101325, T: 293.15, rh: 0 };
  // 99 kPa dry at 25 °C; with 30 % humidity the vapour adds ≈ 0.95 kPa
  return { p: 99000 + 0.3 * 3169, T: 298.15, rh: 0.3 };
}

export function presetOperatingPoint(p: EnginePreset, rpm: number, sparkAdvance?: number): OperatingPoint {
  return {
    rpm,
    throttle: 1,
    sparkAdvance: sparkAdvance ?? interp(p.sparkTable, rpm),
    ambient: ratingAmbient(p.reference.standard),
    ...p.fullLoad(rpm),
  };
}

export interface SparkSearch {
  sparkAdvance: number;
  mbt: number;
  knockLimited: boolean;
  result: EngineResult;
}

/**
 * Knock-limited MBT: MBT by golden-section search; if the engine knocks there, the
 * spark is retarded in 1° steps until the knock model reports no knocking cylinder.
 */
export function knockLimitedSpark(sim: EngineSim, op: OperatingPoint, range: [number, number] = [0, 50]): SparkSearch {
  const m = findMBT(sim, op, range, 1);
  let s = m.sparkAdvance;
  let r = m.result;
  let limited = false;
  while (r.knockCount > 0 && s > range[0]) {
    s -= 1;
    limited = true;
    sim.setOperatingPoint({ ...op, sparkAdvance: s });
    r = sim.runToSteadyState(false);
  }
  return { sparkAdvance: s, mbt: m.sparkAdvance, knockLimited: limited, result: r };
}

export interface CurvePoint {
  rpm: number;
  spark: number;
  torque: number;
  power: number;
  bsfc: number;
  volEff: number;
  knock: number;
  boost: number;
}

export interface PresetCurve {
  preset: EnginePreset;
  points: CurvePoint[];
  maxPower: { kW: number; rpm: number };
  maxTorque: { Nm: number; rpm: number };
  powerError: number;
  torqueError: number;
}

/** full-load curve of a preset (spark from the preset table, or searched) */
export function presetFullLoadCurve(
  p: EnginePreset,
  opts: { searchSpark?: boolean; rpms?: number[]; settings?: SimSettings; onPoint?: (pt: CurvePoint) => void } = {},
): PresetCurve {
  const cfg = p.build();
  const rpms = opts.rpms ?? p.curveRpms;
  const sim = new EngineSim(cfg, presetOperatingPoint(p, rpms[0]), opts.settings ?? DEFAULT_SETTINGS);
  const points: CurvePoint[] = [];
  for (const rpm of rpms) {
    const op = presetOperatingPoint(p, rpm);
    let r: EngineResult;
    let spark = op.sparkAdvance;
    if (opts.searchSpark) {
      const s = knockLimitedSpark(sim, op);
      r = s.result;
      spark = s.sparkAdvance;
    } else {
      sim.setOperatingPoint(op);
      r = sim.runToSteadyState(false);
    }
    const pt: CurvePoint = {
      rpm,
      spark,
      torque: r.torque,
      power: r.power,
      bsfc: r.bsfc,
      volEff: r.volEff,
      knock: r.knockCount,
      boost: r.pPlenumMean - op.ambient.p,
    };
    points.push(pt);
    opts.onPoint?.(pt);
  }
  const pMax = points.reduce((a, b) => (b.power > a.power ? b : a));
  const tMax = points.reduce((a, b) => (b.torque > a.torque ? b : a));
  return {
    preset: p,
    points,
    maxPower: { kW: pMax.power / 1000, rpm: pMax.rpm },
    maxTorque: { Nm: tMax.torque, rpm: tMax.rpm },
    powerError: pMax.power / 1000 / p.reference.powerKW - 1,
    torqueError: tMax.torque / p.reference.torqueNm - 1,
  };
}

const fmtRpm = (r: number | [number, number]) => (Array.isArray(r) ? `${r[0]}–${r[1]}` : `${r}`);

export function presetRows(c: PresetCurve): ValidationRow[] {
  const p = c.preset;
  const g = `Preset ${p.name}`;
  const tol = presetTolerance(p);
  const mk = (name: string, err: number, source: string, note: string): ValidationRow => ({
    group: g,
    name,
    value: err * 100,
    unit: '%',
    min: -tol * 100,
    max: tol * 100,
    source,
    note,
    pass: Number.isFinite(err) && Math.abs(err) <= tol,
  });
  return [
    mk(
      'Nennleistung: Abweichung Simulation/Hersteller',
      c.powerError,
      `${p.reference.source} (${p.reference.standard})`,
      `Sim ${c.maxPower.kW.toFixed(1)} kW @ ${c.maxPower.rpm} · Hersteller ${p.reference.powerKW} kW @ ${p.reference.powerRpm} 1/min`,
    ),
    mk(
      'Max. Drehmoment: Abweichung Simulation/Hersteller',
      c.torqueError,
      `${p.reference.source} (${p.reference.standard})`,
      `Sim ${c.maxTorque.Nm.toFixed(0)} Nm @ ${c.maxTorque.rpm} · Hersteller ${p.reference.torqueNm} Nm @ ${fmtRpm(p.reference.torqueRpm)} 1/min`,
    ),
  ];
}

export function runPresetValidation(onProgress?: (msg: string, frac: number) => void): { rows: ValidationRow[]; curves: PresetCurve[] } {
  const rows: ValidationRow[] = [];
  const curves: PresetCurve[] = [];
  ENGINE_PRESETS.forEach((p, i) => {
    onProgress?.(`Preset ${p.name}: Volllastkurve`, i / ENGINE_PRESETS.length);
    const c = presetFullLoadCurve(p);
    curves.push(c);
    rows.push(...presetRows(c));
  });
  return { rows, curves };
}
