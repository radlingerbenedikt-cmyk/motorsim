import { describe, expect, it } from 'vitest';
import { DynoSim, defaultDynoConfig, runDynoTest, type DynoConfig } from '../dyno/dynoSim';
import { defaultEngine, defaultOperatingPoint } from '../engine/config';
import { cloneEcu, defaultEcuConfig, ecuEngineData, type EcuConfig } from '../ecu/config';
import { lookup } from '../ecu/tables';

const cfg = defaultEngine();
const op = defaultOperatingPoint();
const baseEcu = defaultEcuConfig(ecuEngineData(cfg));

function dyno(f: (d: DynoConfig) => void): DynoConfig {
  const d = defaultDynoConfig();
  d.ecu.enabled = true;
  f(d);
  return d;
}

describe('dyno with ECU', () => {
  it('load step: the port wall film keeps the mixture lean, x-τ compensation reduces it', () => {
    const leanExcess = (wallFilm: boolean) => {
      const e = cloneEcu(baseEcu);
      e.closedLoop.enabled = false;
      e.accel.enabled = false;
      e.accel.wallFilm = wallFilm;
      const d = dyno((d) => {
        d.test.mode = 'loadstep';
        d.test.startRpm = 2500;
        d.test.throttle = 0.12;
        d.test.stepThrottle = 0.6;
        d.test.stepTime = 0.4;
        d.test.stepHold = 0.8;
      });
      const r = runDynoTest(cfg, d, op, undefined, undefined, e);
      const s = r.samples;
      // The first 1–2 cycles after the tip-in are lean whatever the film does: the ECU meters
      // the fuel from the manifold pressure before the intake stroke, the air of that stroke
      // is already larger (acceleration enrichment's job, disabled here). The wall film
      // (τ ≈ 0.1–0.3 s) keeps the mixture lean afterwards: evaluated 0.3…0.7 s after the step.
      let before = 0;
      let nb = 0;
      let tStep = Infinity;
      for (let k = 0; k < s.t.length; k++) {
        if (s.phase[k] !== 1) continue;
        if (s.pedal[k] < 30) {
          before += s.lambda[k] / s.lambdaTarget[k];
          nb++;
        } else tStep = Math.min(tStep, s.t[k]);
      }
      before /= nb;
      let sum = 0;
      let n = 0;
      for (let k = 0; k < s.t.length; k++) {
        if (s.phase[k] !== 1 || s.t[k] < tStep + 0.3 || s.t[k] > tStep + 0.7) continue;
        sum += s.lambda[k] / s.lambdaTarget[k] / before - 1;
        n++;
      }
      return sum / n;
    };
    const exPlain = leanExcess(false);
    const exComp = leanExcess(true);
    // mean lean excursion relative to the steady mixture before the step
    expect(exPlain).toBeGreaterThan(0.05);
    expect(exComp).toBeLessThan(exPlain * 0.5);
  }, 240_000);

  it('map sweep with autotune removes a VE error in one pass', () => {
    const e = cloneEcu(baseEcu);
    e.tables.ve.z = e.tables.ve.z.map((v) => Math.round(v * 0.85 * 10) / 10);
    const d = dyno((d) => {
      d.test.mode = 'mapgrid';
      d.test.gridRpm = [3000];
      d.test.gridLoad = [60];
      d.test.gridLoadKind = 'map';
      d.test.autotune = true;
      d.test.settleTime = 1.2;
      d.test.measureTime = 0.3;
    });
    const r1 = runDynoTest(cfg, d, op, undefined, undefined, e);
    const p1 = r1.grid[0];
    expect(p1.reached).toBe(true);
    expect(p1.lambda / p1.lambdaTarget).toBeGreaterThan(1.1);
    expect(r1.ecu?.tunedId).toBe('ve');
    const tuned = cloneEcu(e);
    tuned.tables.ve = r1.ecu!.tuned!;
    const r2 = runDynoTest(cfg, d, op, undefined, undefined, tuned);
    const p2 = r2.grid[0];
    expect(Math.abs(p2.lambda / p2.lambdaTarget - 1)).toBeLessThan(0.025);
  }, 240_000);

  it('starts with the starter motor and holds the idle speed', () => {
    const e: EcuConfig = cloneEcu(baseEcu);
    const d = dyno((d) => {
      d.test.mode = 'idle';
      d.test.idleStart = true;
      // the after-start flare (full manifold at the first firing) decays within ≈ 5 s
      d.test.idleDuration = 8;
    });
    const ds = new DynoSim(cfg, d, op, undefined, e);
    ds.prepare();
    let guard = 0;
    while (!ds.done && guard++ < 5000) ds.step();
    const r = ds.result();
    expect(r.aborted).toBe(false);
    const s = r.samples;
    const n = s.t.length;
    // cranking speed at the beginning, running engine at the end
    expect(Math.min(...s.rpm.slice(0, 3))).toBeLessThan(400);
    const target = lookup(e.tables.idleTarget, { clt: d.thermal.initCoolant - 273.15 });
    const tail = s.rpm.slice(Math.floor(n * 0.8));
    const mean = tail.reduce((a, b) => a + b, 0) / tail.length;
    expect(Math.abs(mean - target)).toBeLessThan(150);
  }, 240_000);
});
