/**
 * Base calibration of the turbocharged default engine (src/physics/ecu/turboCalibration.ts)
 * from the engine model, on a "charge-air rig" like an engine test bed with external
 * charge-air supply (Martyr & Plint "Engine Testing", ch. 9: boosted engines are mapped
 * with conditioned charge air before the turbocharger is matched):
 *
 *  - turbo engine without turbocharger and cooler (boost.kind = 'none');
 *  - MAP ≤ 100 kPa: ambient intake, throttle searched for the MAP target;
 *  - MAP > 100 kPa: intake AND exhaust at the charge pressure (+3 kPa duct loss),
 *    charge air at 40 °C (after the charge-air cooler), wide-open throttle. The equal
 *    exhaust pressure stands for the turbine back pressure (p₃ ≈ p₂ in the middle of the
 *    map; the ECU's closed loop and knock control handle the remainder).
 *
 * Per point: MBT (golden section on bmep), knock check of the mean cycle (Livengood–Wu
 * integral, combustion/knock.ts); if the engine knocks at MBT: knock-limited spark
 * advance KLSA by bisection, table value KLSA − 1.5° (margin for cycle-to-cycle
 * variation). VE as the ECU defines it (speed density):
 *   VE = m_air · R_L · T_charge / (p_MAP · V_cyl).
 *
 *   grid <i> <n>   chunk i of n of the speed axis
 *   idle           throttle for zero brake torque at 800 1/min
 *   merge          writes src/physics/ecu/turboCalibration.ts
 */
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { turboEngine, defaultOperatingPoint, DEFAULT_SETTINGS, type OperatingPoint } from '../src/physics/engine/config';
import { EngineSim, type EngineResult } from '../src/physics/engine/engineSim';
import { findMBT } from '../src/physics/engine/sweeps';
import { defaultEcuConfig, ecuEngineData, lambdaTurbo, TURBO_MAP_AXIS } from '../src/physics/ecu/config';
import { CAL_RPM_AXIS } from '../src/physics/ecu/defaultCalibration';
import { lookup } from '../src/physics/ecu/tables';
import { R_AIR } from '../src/physics/ecu/standalone';

const DIR = 'calibration-parts/turbo';
mkdirSync(DIR, { recursive: true });
const IDLE_RESERVE = 10;
const MARGIN = 1.5;
const cfg = turboEngine();
cfg.boost.kind = 'none';
const op0 = defaultOperatingPoint();
const nCyl = cfg.layout.cylinders.length;
const ecu = defaultEcuConfig(ecuEngineData(turboEngine()));
const Vcyl = ecu.engine.cylDisplacement * 1e-6;
const CLT = 90;
const SETTINGS = { ...DEFAULT_SETTINGS, dTheta: 1 };
const [, , stage, iArg, nArg] = process.argv;
const chunk = Number(iArg ?? 0);
const nChunks = Number(nArg ?? 1);
const log = (m: string) => process.stderr.write(m + '\n');

const vvt = (rpm: number, mapKpa: number) => ({ ...op0.vva!, intakeAdvance: lookup(ecu.tables.vvtIntake, { rpm, map: Math.min(mapKpa, 105) }) });

function chargeTemp(airPerCyl: number, rpm: number, iat: number): number {
  const flow = airPerCyl * nCyl * (rpm / 120) * 3600;
  const k = lookup(ecu.tables.chargeBlend, { airflow: flow }) / 100;
  return iat + k * (CLT - iat) + 273.15;
}

function throttleFor(sim: EngineSim, op: OperatingPoint, mapPa: number): OperatingPoint | null {
  const at = (t: number) => {
    sim.setOperatingPoint({ ...op, throttle: t });
    return sim.runToSteadyState(false);
  };
  if (at(1).pPlenumMean < mapPa) return null;
  let lo = Math.log(0.002);
  let hi = 0;
  let best = 1;
  for (let k = 0; k < 14; k++) {
    const m = 0.5 * (lo + hi);
    const r = at(Math.exp(m));
    best = Math.exp(m);
    const err = (r.pPlenumMean - mapPa) / mapPa;
    if (Math.abs(err) < 0.004) break;
    if (err > 0) hi = m;
    else lo = m;
  }
  return { ...op, throttle: best };
}

interface Pt {
  rpm: number;
  map: number;
  mapReal: number;
  spark: number;
  mbt: number;
  klsa: number | null;
  ve: number;
  torque: number;
}

/** computed load points per speed [kPa]; the table rows are interpolated over MAP */
const GRID_MAP = [20, 40, 60, 80, 100, 120, 150, 180, 210, 250];
const sims = new Map<number, EngineSim>();

function point(rpm: number, map: number): Pt | null {
  const boosted = map > 100;
  const iat = boosted ? 40 : op0.ambient.T - 273.15;
  const amb = boosted ? { p: map * 1000 + 3000, T: 313.15, rh: op0.ambient.rh } : { ...op0.ambient };
  let op: OperatingPoint = { ...op0, rpm, ambient: amb, throttle: 1, lambda: lambdaTurbo(rpm, map), sparkAdvance: 10, vva: vvt(rpm, map) };
  // one engine per speed, warm-started from the previous load point
  if (!sims.has(rpm)) sims.set(rpm, new EngineSim(cfg, op, SETTINGS));
  const sim = sims.get(rpm)!;
  sim.setOperatingPoint(op);
  if (!boosted) {
    const o = throttleFor(sim, op, map * 1000);
    if (!o) return null;
    op = o;
  }
  const run = (s: number): EngineResult => {
    sim.setOperatingPoint({ ...op, sparkAdvance: s });
    return sim.runToSteadyState(false);
  };
  const m = findMBT(sim, op, [-5, 50], 1);
  let spark = m.sparkAdvance;
  let klsa: number | null = null;
  let r = run(spark);
  if (r.knockCount > 0) {
    let lo = -15;
    let hi = spark;
    if (run(lo).knockCount > 0) {
      klsa = lo;
    } else {
      for (let k = 0; k < 7; k++) {
        const mid = 0.5 * (lo + hi);
        if (run(mid).knockCount > 0) hi = mid;
        else lo = mid;
      }
      klsa = lo;
    }
    spark = Math.max(klsa - MARGIN, -15);
    r = run(spark);
  }
  const air = r.mAir / nCyl;
  const ve = (100 * air * R_AIR * chargeTemp(air, rpm, iat)) / (r.pPlenumMean * Vcyl);
  return { rpm, map, mapReal: r.pPlenumMean / 1000, spark, mbt: m.sparkAdvance, klsa, ve, torque: r.torque };
}

if (stage === 'grid') {
  const only = process.env.RPMS?.split(',').map(Number);
  const jobs = only ?? CAL_RPM_AXIS.filter((_, k) => k % nChunks === chunk);
  for (const rpm of jobs) {
    const out: Pt[] = [];
    for (const map of GRID_MAP) {
      const p = point(rpm, map);
      if (!p) {
        log(`${rpm} 1/min ${map} kPa: nicht erreichbar`);
        continue;
      }
      out.push(p);
      log(`${rpm} 1/min ${map} kPa: VE ${p.ve.toFixed(1)} %, MBT ${p.mbt.toFixed(1)}°, KLSA ${p.klsa === null ? '–' : p.klsa.toFixed(1)}°, Zündung ${p.spark.toFixed(1)}°, ${p.torque.toFixed(1)} Nm`);
      writeFileSync(`${DIR}/grid-${rpm}.json`, JSON.stringify(out));
    }
  }
} else if (stage === 'idle') {
  const rpm = 800;
  const grid = loadGrid();
  const sparkAt = (map: number) => interpRow(grid.filter((p) => p.rpm === rpm), map, 'spark');
  const torqueAt = (tps: number) => {
    let map = 60;
    let r: EngineResult | null = null;
    const sim = new EngineSim(cfg, { ...op0, rpm, throttle: tps / 100 }, SETTINGS);
    for (let pass = 0; pass < 3; pass++) {
      sim.setOperatingPoint({ ...op0, rpm, throttle: tps / 100, lambda: lambdaTurbo(rpm, map), sparkAdvance: Math.min(sparkAt(map), 45) - IDLE_RESERVE, vva: vvt(rpm, map) });
      r = sim.runToSteadyState(false);
      const moved = Math.abs(r.pPlenumMean / 1000 - map);
      map = r.pPlenumMean / 1000;
      if (moved < 1) break;
    }
    log(`Leerlauf DK ${tps.toFixed(2)} %: MAP ${map.toFixed(1)} kPa, ${r!.torque.toFixed(2)} Nm`);
    return { torque: r!.torque, map };
  };
  let lo = 0.5;
  let hi = 10;
  let res = { torque: 0, map: 0 };
  for (let k = 0; k < 9; k++) {
    const mid = 0.5 * (lo + hi);
    res = torqueAt(mid);
    if (res.torque > 0) hi = mid;
    else lo = mid;
  }
  writeFileSync(`${DIR}/idle.json`, JSON.stringify({ throttle: 0.5 * (lo + hi), map: res.map }));
} else if (stage === 'merge') {
  const grid = loadGrid();
  const idle = JSON.parse(readFileSync(`${DIR}/idle.json`, 'utf8')) as { throttle: number; map: number };
  const r1 = (v: number) => Math.round(v * 10) / 10;
  const table = (key: 've' | 'spark') =>
    TURBO_MAP_AXIS.map((map) =>
      CAL_RPM_AXIS.map((rpm) => {
        const row = grid.filter((p) => p.rpm === rpm);
        let v = interpRow(row, map, key);
        // idle region: torque reserve for the idle-speed control (as for the NA engine)
        if (key === 'spark' && rpm <= 1000 && map <= 90) v -= IDLE_RESERVE;
        else if (key === 'spark' && rpm <= 1500 && map <= 90) v -= IDLE_RESERVE / 2;
        return r1(key === 'spark' ? Math.min(v, 45) : v);
      }),
    );
  const fmt = (z: number[][]) => '[\n' + z.map((r) => `  [${r.join(', ')}],`).join('\n') + '\n]';
  const date = new Date().toISOString().slice(0, 10);
  writeFileSync(
    'src/physics/ecu/turboCalibration.ts',
    `/**
 * Base calibration of the turbocharged default engine (Modell-R4 2,0 l Turbo), generated by
 * scripts/calibrateTurbo.ts on ${date} on the charge-air rig (engine without turbocharger,
 * intake and exhaust at the charge pressure, charge air 40 °C above 100 kPa; MBT by golden
 * section, knock-limited spark advance by bisection on the Livengood–Wu knock integral,
 * table value KLSA − ${MARGIN}°). Not hand-tuned.
 * Rows: manifold pressure (TURBO_MAP_AXIS, config.ts); columns: rpm (CAL_RPM_AXIS).
 * Idle region (≤ 90 kPa, ≤ 1000 1/min) ${IDLE_RESERVE}° retarded (torque reserve).
 */
export const CALT_SOURCE = 'Basiswerte des Turbomotors aus dem Motormodell erzeugt (scripts/calibrateTurbo.ts, Ladeluft-Prüfstand).';
export const CALT_VE: number[][] = ${fmt(table('ve'))};
export const CALT_IGN: number[][] = ${fmt(table('spark'))};
/** warm idle: throttle [%] and manifold pressure [kPa] for zero brake torque */
export const CALT_IDLE_THROTTLE = ${r1(idle.throttle * 10) / 10};
export const CALT_IDLE_MAP = ${r1(idle.map)};
`,
  );
  log('turboCalibration.ts geschrieben');
}

function loadGrid(): Pt[] {
  const pts: Pt[] = [];
  for (const f of readdirSync(DIR).filter((f) => f.startsWith('grid-'))) pts.push(...JSON.parse(readFileSync(`${DIR}/${f}`, 'utf8')));
  return pts;
}

/** value over MAP for one speed (missing points: nearest edge value) */
function interpRow(row: Pt[], map: number, key: 've' | 'spark'): number {
  const r = [...row].sort((a, b) => a.map - b.map);
  if (!r.length) return NaN;
  if (map <= r[0].map) return r[0][key];
  if (map >= r[r.length - 1].map) return r[r.length - 1][key];
  let i = 0;
  while (map > r[i + 1].map) i++;
  const f = (map - r[i].map) / (r[i + 1].map - r[i].map);
  return r[i][key] + f * (r[i + 1][key] - r[i][key]);
}
