/**
 * Operating-point sweeps built on the steady-state simulation.
 * MBT ("minimum spark advance for best torque", Heywood ch. 9) is FOUND by
 * golden-section search on brake mean effective pressure – it is not a table.
 */
import type { EngineConfig, OperatingPoint, SimSettings } from './config';
import { DEFAULT_SETTINGS } from './config';
import { EngineSim, type EngineResult } from './engineSim';

const GR = (Math.sqrt(5) - 1) / 2;

export interface SweepPoint {
  x: number;
  result: EngineResult;
}

/** warm-started evaluation on an existing simulator */
function evalAt(sim: EngineSim, op: OperatingPoint, record = false): EngineResult {
  sim.setOperatingPoint(op);
  return sim.runToSteadyState(record);
}

export interface MbtResult {
  sparkAdvance: number;
  result: EngineResult;
  evaluations: number;
}

/**
 * Golden-section search for the spark advance with maximum BMEP.
 * @param range search interval [°KW BTDC]
 */
export function findMBT(
  sim: EngineSim,
  op: OperatingPoint,
  range: [number, number] = [-5, 55],
  tolDeg = 0.5,
): MbtResult {
  let a = range[0];
  let b = range[1];
  let c = b - GR * (b - a);
  let d = a + GR * (b - a);
  let n = 0;
  const f = (s: number) => {
    n++;
    return evalAt(sim, { ...op, sparkAdvance: s }).bmep;
  };
  let fc = f(c);
  let fd = f(d);
  while (b - a > tolDeg) {
    if (fc > fd) {
      b = d;
      d = c;
      fd = fc;
      c = b - GR * (b - a);
      fc = f(c);
    } else {
      a = c;
      c = d;
      fc = fd;
      d = a + GR * (b - a);
      fd = f(d);
    }
  }
  const best = 0.5 * (a + b);
  const result = evalAt(sim, { ...op, sparkAdvance: best }, true);
  return { sparkAdvance: best, result, evaluations: n + 1 };
}

export function sparkSweep(
  cfg: EngineConfig,
  op: OperatingPoint,
  advances: number[],
  settings: SimSettings = DEFAULT_SETTINGS,
): SweepPoint[] {
  const sim = new EngineSim(cfg, op, settings);
  return advances.map((s) => ({ x: s, result: evalAt(sim, { ...op, sparkAdvance: s }) }));
}

export function lambdaSweep(
  cfg: EngineConfig,
  op: OperatingPoint,
  lambdas: number[],
  mbt: boolean,
  settings: SimSettings = DEFAULT_SETTINGS,
): SweepPoint[] {
  const sim = new EngineSim(cfg, op, settings);
  return lambdas.map((l) => {
    const o = { ...op, lambda: l };
    const result = mbt ? findMBT(sim, o).result : evalAt(sim, o);
    return { x: l, result };
  });
}

/** Full-load (or fixed-throttle) speed sweep, spark at MBT if requested. */
export function rpmSweep(
  cfg: EngineConfig,
  op: OperatingPoint,
  rpms: number[],
  mbt: boolean,
  settings: SimSettings = DEFAULT_SETTINGS,
): SweepPoint[] {
  const sim = new EngineSim(cfg, op, settings);
  return rpms.map((n) => {
    const o = { ...op, rpm: n };
    const result = mbt ? findMBT(sim, o).result : evalAt(sim, o);
    return { x: n, result };
  });
}
