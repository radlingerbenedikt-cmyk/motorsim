/**
 * Generates the base calibration of the default engine (src/physics/ecu/defaultCalibration.ts)
 * from the engine model, like a dyno calibration session:
 *
 *   mbt <i> <n>     MBT spark on a coarse grid (rpm × manifold pressure), chunk i of n
 *   fill <i> <n>    throttle sweep per table speed (WOT → closed, spark from the MBT grid,
 *                   λ and cam timing from the default tables at the reached MAP):
 *                   Alpha-N VE at the throttle break points, speed-density VE interpolated
 *                   over MAP between the sweep points
 *   merge           writes defaultCalibration.ts
 *
 * VE as the ECU defines it (ecu/standalone.ts):
 *   VE = m_air · R_L · T_Ladung / (p · V_Zyl),   p = MAP (SD) or p_baro (Alpha-N),
 *   T_Ladung from the ECU's charge temperature blend at IAT = 25 °C, CLT = 90 °C.
 * Parts are written to calibration-parts/ (not committed).
 */
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { defaultEngine, defaultOperatingPoint, DEFAULT_SETTINGS, type OperatingPoint } from '../src/physics/engine/config';
import { EngineSim, type EngineResult } from '../src/physics/engine/engineSim';
import { findMBT } from '../src/physics/engine/sweeps';
import { defaultEcuConfig, lambdaDefault } from '../src/physics/ecu/config';
import { CAL_MAP_AXIS, CAL_RPM_AXIS, CAL_TPS_AXIS } from '../src/physics/ecu/defaultCalibration';
import { lookup } from '../src/physics/ecu/tables';
import { R_AIR } from '../src/physics/ecu/standalone';

const DIR = 'calibration-parts';
/** spark retard from MBT in the idle region [°KW]: torque reserve for the idle-speed control
 *  (advancing towards MBT raises the torque within one cycle, Bosch "Ottomotor-Management":
 *  Zündwinkeleingriff der Leerlaufregelung); the idle of the default engine runs at ≈ 85 kPa (residual gas, see docs) */
const IDLE_RESERVE = 10;
mkdirSync(DIR, { recursive: true });
const cfg = defaultEngine();
const op0 = defaultOperatingPoint();
const nCyl = cfg.layout.cylinders.length;
const ecu = defaultEcuConfig();
const Vcyl = ecu.engine.cylDisplacement * 1e-6;
const IAT = op0.ambient.T - 273.15;
const CLT = 90;
const MBT_RPM = [800, 1500, 2500, 3500, 4500, 5500, 6500, 7500, 8000];
const MBT_MAP = [25, 40, 55, 70, 85, 0]; // 0 = wide open throttle

const [, , stage, iArg, nArg] = process.argv;
const chunk = Number(iArg ?? 0);
const nChunks = Number(nArg ?? 1);
const log = (m: string) => process.stderr.write(m + '\n');

/** intake cam advance of the default ECU calibration at the load point */
const vvt = (rpm: number, mapKpa: number) => ({ ...op0.vva!, intakeAdvance: lookup(ecu.tables.vvtIntake, { rpm, map: mapKpa }) });

function chargeTemp(airPerCyl: number, rpm: number): number {
  const flow = airPerCyl * nCyl * (rpm / 120) * 3600;
  const k = lookup(ecu.tables.chargeBlend, { airflow: flow }) / 100;
  return IAT + k * (CLT - IAT) + 273.15;
}

/** throttle for a manifold pressure target (bisection in log throttle); null if not reachable */
function throttleFor(sim: EngineSim, op: OperatingPoint, mapPa: number): { throttle: number; r: EngineResult } | null {
  const at = (t: number) => {
    sim.setOperatingPoint({ ...op, throttle: t });
    return sim.runToSteadyState(false);
  };
  const wot = at(1);
  if (wot.pPlenumMean < mapPa) return null;
  let lo = Math.log(0.002);
  let hi = 0;
  let best: { throttle: number; r: EngineResult } = { throttle: 1, r: wot };
  for (let k = 0; k < 14; k++) {
    const m = 0.5 * (lo + hi);
    const r = at(Math.exp(m));
    best = { throttle: Math.exp(m), r };
    const err = (r.pPlenumMean - mapPa) / mapPa;
    if (Math.abs(err) < 0.004) break;
    if (err > 0) hi = m;
    else lo = m;
  }
  return best;
}

function mbtSparkTable(): (rpm: number, mapKpa: number) => number {
  const pts: { rpm: number; map: number; spark: number }[] = [];
  for (const f of readdirSync(DIR).filter((f) => f.startsWith('mbt-'))) pts.push(...JSON.parse(readFileSync(`${DIR}/${f}`, 'utf8')));
  const rpms = [...new Set(pts.map((p) => p.rpm))].sort((a, b) => a - b);
  const interp = (xs: number[], ys: number[], x: number) => {
    if (x <= xs[0]) return ys[0];
    if (x >= xs[xs.length - 1]) return ys[ys.length - 1];
    let i = 0;
    while (x > xs[i + 1]) i++;
    return ys[i] + ((x - xs[i]) / (xs[i + 1] - xs[i])) * (ys[i + 1] - ys[i]);
  };
  const perRpm = (rpm: number, map: number) => {
    const row = pts.filter((p) => p.rpm === rpm).sort((a, b) => a.map - b.map);
    return interp(row.map((p) => p.map), row.map((p) => p.spark), map);
  };
  return (rpm, map) => {
    const vals = rpms.map((r) => perRpm(r, map));
    return interp(rpms, vals, rpm);
  };
}

if (stage === 'mbt') {
  const out: { rpm: number; map: number; spark: number }[] = [];
  // RPMS=800,1500 overrides the chunking (re-distribution of slow speeds)
  const only = process.env.RPMS?.split(',').map(Number);
  const jobs = only ?? MBT_RPM.filter((_, k) => k % nChunks === chunk);
  for (const rpm of jobs) {
    const op0r = { ...op0, rpm, lambda: 1, sparkAdvance: 25 };
    const sim = new EngineSim(cfg, op0r, DEFAULT_SETTINGS);
    // THR=0.2,1,4,100 (throttle %) instead of MAP targets: no throttle search, the MBT
    // table is interpolated over the reached MAP anyway (used for the slow low speeds)
    const thrList = process.env.THR?.split(',').map(Number);
    if (thrList) {
      let mapGuess = 50;
      for (const tp of thrList) {
        let o: OperatingPoint = { ...op0r, throttle: tp / 100, vva: vvt(rpm, mapGuess) };
        sim.setOperatingPoint(o);
        mapGuess = sim.runToSteadyState(false).pPlenumMean / 1000;
        o = { ...o, vva: vvt(rpm, mapGuess), lambda: lambdaDefault(rpm, mapGuess) };
        const m = findMBT(sim, o, [0, 50], 1);
        const mapReal = m.result.pPlenumMean / 1000;
        out.push({ rpm, map: mapReal, spark: m.sparkAdvance });
        log(`MBT ${rpm} 1/min DK ${tp} % ${mapReal.toFixed(1)} kPa: ${m.sparkAdvance.toFixed(1)}° (${m.result.torque.toFixed(1)} Nm)`);
        writeFileSync(`${DIR}/mbt-t${rpm}.json`, JSON.stringify(out.filter((p) => p.rpm === rpm)));
      }
      continue;
    }
    for (const map of MBT_MAP) {
      const op = { ...op0r, vva: vvt(rpm, map === 0 ? 100 : map) };
      let o: OperatingPoint;
      let mapReal: number;
      if (map === 0) {
        o = { ...op, throttle: 1 };
        sim.setOperatingPoint(o);
        mapReal = sim.runToSteadyState(false).pPlenumMean / 1000;
      } else {
        const t = throttleFor(sim, op, map * 1000);
        if (!t) continue;
        o = { ...op, throttle: t.throttle };
        mapReal = t.r.pPlenumMean / 1000;
      }
      o.lambda = lambdaDefault(rpm, mapReal);
      const m = findMBT(sim, o, [0, 50], 1);
      out.push({ rpm, map: mapReal, spark: m.sparkAdvance });
      log(`MBT ${rpm} 1/min ${mapReal.toFixed(1)} kPa: ${m.sparkAdvance.toFixed(1)}° (${(m.result.torque).toFixed(1)} Nm)`);
    }
  }
  writeFileSync(`${DIR}/mbt-${only ? `r${only.join('_')}` : chunk}.json`, JSON.stringify(out));
} else if (stage === 'fill') {
  // One throttle sweep per speed (WOT → closed, warm start from point to point) gives
  // (throttle, MAP, air) samples. Alpha-N VE is read directly at the throttle break points,
  // speed-density VE is interpolated over MAP between the samples (VE is smooth in MAP).
  const spark = mbtSparkTable();
  const out: { rpm: number; tps: number; map: number; air: number }[] = [];
  const only = process.env.RPMS?.split(',').map(Number);
  const jobs = only ?? CAL_RPM_AXIS.filter((_, k) => k % nChunks === chunk);
  const thr = [...new Set([...CAL_TPS_AXIS, 40, 25, 12, 0.7, 0.5, 0.35, 0.2])].sort((a, b) => b - a);
  for (const rpm of jobs) {
    const sim = new EngineSim(cfg, { ...op0, rpm, throttle: 1 }, DEFAULT_SETTINGS);
    let map = 100;
    for (const tps of thr) {
      let r: EngineResult | null = null;
      // λ, spark and cam timing belong to the reached MAP: repeat while it moves
      for (let pass = 0; pass < 3; pass++) {
        sim.setOperatingPoint({ ...op0, rpm, throttle: tps / 100, lambda: lambdaDefault(rpm, map), sparkAdvance: spark(rpm, map), vva: vvt(rpm, map) });
        r = sim.runToSteadyState(false);
        const m = r.pPlenumMean / 1000;
        const moved = Math.abs(m - map);
        map = m;
        if (moved < 2) break;
      }
      out.push({ rpm, tps, map, air: r!.mAir / nCyl });
      log(`n ${rpm} 1/min DK ${tps} %: MAP ${map.toFixed(1)} kPa, Luft ${(r!.mAir / nCyl * 1e6).toFixed(1)} mg/Zyl`);
    }
  }
  writeFileSync(`${DIR}/fill-${only ? `r${only.join('_')}` : chunk}.json`, JSON.stringify(out));
} else if (stage === 'idle') {
  // Base idle opening: throttle at which the warm engine holds the idle speed with zero
  // brake torque (no load, Heywood ch. 13: idle = friction + pumping + accessories
  // balanced by the indicated work) at the idle spark (MBT − torque reserve, see merge).
  // Bisection on the throttle, MAP-dependent λ, spark and cam timing re-evaluated.
  const spark = mbtSparkTable();
  const rpm = 800;
  const sim = new EngineSim(cfg, { ...op0, rpm, throttle: 0.02 }, DEFAULT_SETTINGS);
  const torqueAt = (tps: number) => {
    let map = 70;
    let r: EngineResult | null = null;
    for (let pass = 0; pass < 3; pass++) {
      sim.setOperatingPoint({ ...op0, rpm, throttle: tps / 100, lambda: lambdaDefault(rpm, map), sparkAdvance: Math.min(spark(rpm, map), 45) - IDLE_RESERVE, vva: vvt(rpm, map) });
      r = sim.runToSteadyState(false);
      const m = r.pPlenumMean / 1000;
      const moved = Math.abs(m - map);
      map = m;
      if (moved < 1) break;
    }
    log(`Leerlauf ${rpm} 1/min DK ${tps.toFixed(2)} %: MAP ${map.toFixed(1)} kPa, Moment ${r!.torque.toFixed(2)} Nm`);
    return { torque: r!.torque, map };
  };
  let lo = 1;
  let hi = 12;
  for (let k = 0; k < 9; k++) {
    const mid = 0.5 * (lo + hi);
    if (torqueAt(mid).torque < 0) lo = mid;
    else hi = mid;
  }
  const tps = 0.5 * (lo + hi);
  writeFileSync(`${DIR}/idle.json`, JSON.stringify({ rpm, tps, map: torqueAt(tps).map }));
} else if (stage === 'merge') {
  const read = <T>(p: string): T[] => readdirSync(DIR).filter((f) => f.startsWith(p)).flatMap((f) => JSON.parse(readFileSync(`${DIR}/${f}`, 'utf8')) as T[]);
  const fill = read<{ rpm: number; tps: number; map: number; air: number }>('fill-');
  const spark = mbtSparkTable();
  const r1 = (v: number) => Math.round(v * 10) / 10;
  const pBaro = op0.ambient.p;
  const veSD = (p: { rpm: number; map: number; air: number }) => (100 * p.air * R_AIR * chargeTemp(p.air, p.rpm)) / (p.map * 1000 * Vcyl);
  const veAN = (p: { rpm: number; air: number }) => (100 * p.air * R_AIR * chargeTemp(p.air, p.rpm)) / (pBaro * Vcyl);
  const VE = CAL_MAP_AXIS.map((m) =>
    CAL_RPM_AXIS.map((r) => {
      const pts = fill.filter((p) => p.rpm === r).sort((a, b) => a.map - b.map);
      if (!pts.length) throw new Error(`keine Messpunkte für ${r} 1/min`);
      // outside the reachable MAP range the edge value is held (WOT above, closed throttle below)
      if (m <= pts[0].map) return r1(veSD(pts[0]));
      if (m >= pts[pts.length - 1].map) return r1(veSD(pts[pts.length - 1]));
      let i = 0;
      while (m > pts[i + 1].map) i++;
      const f = (m - pts[i].map) / (pts[i + 1].map - pts[i].map);
      return r1(veSD(pts[i]) + f * (veSD(pts[i + 1]) - veSD(pts[i])));
    }),
  );
  const VEA = CAL_TPS_AXIS.map((t) => CAL_RPM_AXIS.map((r) => r1(veAN(fill.find((p) => p.rpm === r && p.tps === t)!))));
  // ignition: MBT, limited to 45°; idle region retarded by up to 10° for torque reserve
  const IGN = CAL_MAP_AXIS.map((m) =>
    CAL_RPM_AXIS.map((r) => {
      let s = Math.min(spark(r, m), 45);
      const reserve = r <= 1000 && m <= 90 ? IDLE_RESERVE : r <= 1500 && m <= 90 ? IDLE_RESERVE / 2 : 0;
      s -= reserve;
      return Math.round(s * 2) / 2;
    }),
  );
  const idle = JSON.parse(readFileSync(`${DIR}/idle.json`, 'utf8')) as { rpm: number; tps: number; map: number };
  const fmt = (z: number[][]) => '[\n' + z.map((row) => '  [' + row.join(', ') + '],').join('\n') + '\n]';
  const date = new Date().toISOString().slice(0, 10);
  const src = `/**
 * Base calibration of the default engine (Modell-R4 2,0 l Sauger), generated by
 * scripts/calibrate.ts on ${date} from the engine model (steady-state operating points of a
 * throttle sweep per speed, MBT by golden-section search, λ and intake cam advance from the
 * default ECU tables,
 * IAT 25 °C, CLT 90 °C). Not hand-tuned.
 * Rows: manifold pressure (CAL_MAP_AXIS) resp. throttle (CAL_TPS_AXIS); columns: rpm.
 * Cells above the full-load (below the closed-throttle) manifold pressure of a speed hold the
 * edge value.
 * Ignition: MBT (no knock limit before Phase 5), max. 45°, idle region (≤ 90 kPa) 5–10°
 * retarded (torque reserve for the idle-speed control).
 * Idle: throttle for zero brake torque at ${idle.rpm} 1/min with the idle spark (warm engine).
 */
export const CAL_SOURCE = 'Basiswerte aus dem Motormodell erzeugt (scripts/calibrate.ts).';
export const CAL_RPM_AXIS = ${JSON.stringify(CAL_RPM_AXIS)};
export const CAL_MAP_AXIS = ${JSON.stringify(CAL_MAP_AXIS)};
export const CAL_TPS_AXIS = ${JSON.stringify(CAL_TPS_AXIS)};
export const CAL_VE: number[][] = ${fmt(VE)};
export const CAL_VE_ALPHAN: number[][] = ${fmt(VEA)};
export const CAL_IGN: number[][] = ${fmt(IGN)};
/** warm idle: throttle [%] and manifold pressure [kPa] for zero brake torque */
export const CAL_IDLE_THROTTLE = ${Math.round(idle.tps * 100) / 100};
export const CAL_IDLE_MAP = ${Math.round(idle.map * 10) / 10};
`;
  writeFileSync('src/physics/ecu/defaultCalibration.ts', src);
  log('defaultCalibration.ts geschrieben');
}
