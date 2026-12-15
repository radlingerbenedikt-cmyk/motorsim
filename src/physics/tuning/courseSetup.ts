/**
 * Starting point and hardware/software steps of the tuning course: the turbocharged
 * model engine (Modell-R4 2,0 l Turbo) with a production-like ("Serie") calibration and
 * the usual tuning stages. The steps change exactly what a tuner changes – the physics
 * decides what happens.
 */
import { turboEngine, type EngineConfig } from '../engine/config';
import { defaultEcuConfig, ecuEngineData, type EcuConfig } from '../ecu/config';
import type { EcuTable } from '../ecu/tables';
import { COMPRESSOR_PRESETS, generateCompressorMap } from '../boost/compressor';

/** production injector of the course engine [cm³/min @ 3 bar] */
export const COURSE_INJECTOR = 440;

/** apply f(value, x, y) to every cell of a table (returns a new table) */
export function mapTable(t: EcuTable, f: (v: number, x: number, y: number) => number): EcuTable {
  const nx = t.x.values.length;
  const z = t.z.map((v, k) => {
    const x = t.x.values[k % nx];
    const y = t.y ? t.y.values[Math.floor(k / nx)] : 0;
    const r = f(v, x, y);
    const p = 10 ** t.decimals;
    return Math.min(t.max, Math.max(t.min, Math.round(r * p) / p));
  });
  return { ...t, z };
}

export function courseEngine(): EngineConfig {
  const e = turboEngine();
  e.name = 'Kursmotor 2,0 l Turbo (Serie)';
  e.injection = { ...e.injection, injector: { ...e.injection.injector, flowCcMin: COURSE_INJECTOR } };
  return e;
}

/** production boost: 0,8 bar plateau from 2500 1/min, falling to 0,65 bar at 6500 1/min */
export function serieBoostWot(rpm: number): number {
  if (rpm <= 1500) return 140;
  if (rpm <= 2500) return 140 + ((rpm - 1500) / 1000) * 40;
  if (rpm <= 5000) return 180;
  return 180 - Math.min((rpm - 5000) / 1500, 1) * 15;
}

export function courseEcu(cfg: EngineConfig = courseEngine()): EcuConfig {
  const ecu = defaultEcuConfig(ecuEngineData(cfg));
  ecu.name = 'Kursmotor Serie';
  ecu.tables.boostTarget = mapTable(ecu.tables.boostTarget, (_v, r, p) => 100 + Math.max((p - 30) / 70, 0) * (serieBoostWot(r) - 100));
  return ecu;
}

/* ---------------- tuning steps (used by the course buttons) ---------------- */

/** raise the full-load boost target by dp [kPa] above 2500 1/min (part pedal proportionally) */
export function raiseBoost(ecu: EcuConfig, dp: number, rpmFrom = 2500): EcuConfig {
  const t = mapTable(ecu.tables.boostTarget, (v, r, p) => {
    const w = Math.min(Math.max((r - (rpmFrom - 1000)) / 1000, 0), 1) * Math.max((p - 30) / 70, 0);
    return v + dp * w;
  });
  return { ...ecu, tables: { ...ecu.tables, boostTarget: t } };
}

/** shift the λ target in the boost region (≥ 120 kPa) by dl */
export function enrichBoost(ecu: EcuConfig, dl: number, fromMap = 120): EcuConfig {
  const t = mapTable(ecu.tables.lambda, (v, _r, m) => (m >= fromMap ? v + dl * Math.min((m - fromMap + 20) / 40, 1) : v));
  return { ...ecu, tables: { ...ecu.tables, lambda: t } };
}

/** shift the base spark in the load region ≥ fromMap by d [°] */
export function shiftSpark(ecu: EcuConfig, d: number, fromMap = 120): EcuConfig {
  const t = mapTable(ecu.tables.ign, (v, _r, m) => (m >= fromMap ? v + d : v));
  return { ...ecu, tables: { ...ecu.tables, ign: t } };
}

/** 76 mm downpipe with a sports catalyst (≈ 35 % of the production loss coefficient) */
export function installDownpipe(cfg: EngineConfig): EngineConfig {
  return { ...cfg, exhaust: { ...cfg.exhaust, downpipe: { ...cfg.exhaust.downpipe, diameter: 0.076 }, catZeta: cfg.exhaust.catZeta * 0.35 } };
}

/** larger front-mount intercooler: better effectiveness, lower pressure drop, more volume and mass */
export function installIntercooler(cfg: EngineConfig): EngineConfig {
  const ic = cfg.boost.intercooler;
  return { ...cfg, boost: { ...cfg.boost, intercooler: { ...ic, enabled: true, effectiveness: 0.86, pressureDrop: ic.pressureDrop * 0.6, volume: ic.volume * 1.8, coreMass: ic.coreMass * 1.6 } } };
}

/** larger turbocharger: 62 mm compressor wheel, larger turbine (area +30 %, wheel 54 mm), heavier rotor */
export function installBigTurbo(cfg: EngineConfig): EngineConfig {
  const t = cfg.boost.turbo;
  const design = { ...COMPRESSOR_PRESETS.gross.design };
  return {
    ...cfg,
    boost: {
      ...cfg.boost,
      turbo: {
        ...t,
        compressor: design,
        map: generateCompressorMap(design),
        turbine: { ...t.turbine, area: t.turbine.area * 1.3, tipDiameter: 0.054 },
        inertia: t.inertia * 1.4,
        maxSpeed: 185000,
        wastegate: { ...t.wastegate, diameter: Math.max(t.wastegate.diameter, 0.03) },
      },
    },
  };
}

/** fit injectors of flow [cm³/min @ 3 bar]; with ecuToo the ECU gets the new data as well */
export function installInjectors(cfg: EngineConfig, flow: number): EngineConfig {
  return { ...cfg, injection: { ...cfg.injection, injector: { ...cfg.injection.injector, flowCcMin: flow } } };
}

export function ecuInjector(ecu: EcuConfig, flow: number): EcuConfig {
  return { ...ecu, injector: { ...ecu.injector, flowCcMin: flow } };
}

/** set the λ target in the boost region (≥ fromMap, blended from fromMap − 40 kPa) to a value */
export function setLambdaBoost(ecu: EcuConfig, value: number, fromMap = 160): EcuConfig {
  const t = mapTable(ecu.tables.lambda, (v, _r, m) => {
    const w = Math.min(Math.max((m - (fromMap - 40)) / 40, 0), 1);
    return v + w * (value - v);
  });
  return { ...ecu, tables: { ...ecu.tables, lambda: t } };
}

/** intake cam advance at low speed and boost (scavenging): +d° between rpmLo and rpmHi from 110 kPa */
export function advanceCamLow(ecu: EcuConfig, d: number, rpmLo = 1500, rpmHi = 3000): EcuConfig {
  const t = mapTable(ecu.tables.vvtIntake, (v, r, m) => (r >= rpmLo && r <= rpmHi && m >= 110 ? v + d : v));
  return { ...ecu, tables: { ...ecu.tables, vvtIntake: t } };
}
