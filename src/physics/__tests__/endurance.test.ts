import { describe, expect, it } from 'vitest';
import { DynoSim, defaultDynoConfig, runDynoTest, type DynoConfig } from '../dyno/dynoSim';
import { defaultEngine, defaultOperatingPoint } from '../engine/config';
import { cloneEcu, defaultEcuConfig, ecuEngineData } from '../ecu/config';

/*
 * Test program (Dauerlauf) with time lapse, operator pedal and live changes while running.
 */

const op = defaultOperatingPoint();

function programDyno(f: (d: DynoConfig) => void = () => {}): DynoConfig {
  const d = defaultDynoConfig();
  d.test.mode = 'program';
  d.damage = true;
  f(d);
  return d;
}

describe('test program (Dauerlauf)', () => {
  it('runs the steps in order; the time lapse ages the temperatures, not the mechanics', () => {
    const cfg = defaultEngine();
    const d = programDyno((d) => {
      d.test.program = {
        repeat: 1,
        timeLapse: 60,
        steps: [
          { rpm: 2000, pedal: 20, ramp: 0, hold: 60 },
          { rpm: 4500, pedal: 100, ramp: 30, hold: 240 },
        ],
      };
    });
    const r = runDynoTest(cfg, d, op);
    expect(r.aborted).toBe(false);
    const s = r.samples;
    const last = s.t.length - 1;
    // endurance clock ≈ 60 + 30 + 240 s = 5.5 min, simulated time far less
    expect(s.progTime[last]).toBeGreaterThan(5.3);
    expect(s.progTime[last]).toBeLessThan(5.7);
    expect(s.t[last]).toBeLessThan(10);
    // second step reached: full throttle at 4500 1/min
    expect(Math.abs(s.rpm[last] - 4500)).toBeLessThan(80);
    expect(s.throttle[last]).toBeCloseTo(100, 0);
    // pistons and oil heat up over the endurance minutes
    const k0 = s.t.findIndex((t) => t > 1.2);
    expect(s.pistonTemp[last] - s.pistonTemp[k0]).toBeGreaterThan(20);
    expect(s.oil[last]).toBeGreaterThan(s.oil[k0] + 1);
    // full-load oil stays in the usual range (oil cooler), the engine survives
    expect(s.oil[last]).toBeGreaterThan(105);
    expect(s.oil[last]).toBeLessThan(135);
  }, 240_000);

  it('repeats the passes; the operator pedal overrides until handed back', () => {
    const cfg = defaultEngine();
    const d = programDyno((d) => {
      d.test.program = { repeat: 0, timeLapse: 30, steps: [{ rpm: 3000, pedal: 30, ramp: 0, hold: 30 }, { rpm: 3000, pedal: 60, ramp: 0, hold: 30 }] };
    });
    const ds = new DynoSim(cfg, d, op);
    ds.prepare();
    while (ds.time < 3.2) ds.step();
    const p = ds.progress();
    expect(p.text).toMatch(/Durchlauf [2-9]/);
    ds.control({ throttle: 0.9 });
    let s = ds.step()!;
    for (let k = 0; k < 30; k++) s = ds.step()!;
    expect(s.throttle).toBeCloseTo(90, 5);
    ds.control({ programPedal: true });
    for (let k = 0; k < 30; k++) s = ds.step()!;
    expect([30, 60]).toContain(Math.round(s.throttle));
    expect(() => runDynoTest(cfg, d, op)).toThrow(/interaktiv/);
  }, 400_000);
});

describe('live changes while the test runs', () => {
  it('injector flow changed on the running engine: the mixture follows at once', () => {
    const cfg = defaultEngine();
    const ecu = defaultEcuConfig(ecuEngineData(cfg));
    ecu.closedLoop.enabled = false;
    const d = defaultDynoConfig();
    d.test.mode = 'manual';
    d.test.startRpm = 3000;
    d.test.throttle = 0.4;
    d.ecu.enabled = true;
    const ds = new DynoSim(cfg, d, op, undefined, ecu);
    ds.prepare();
    let s = ds.step()!;
    while (ds.time < 1.5) s = ds.step()!;
    const lam0 = s.lambda;
    // hardware injector 20 % larger, the ECU still believes the old flow: richer
    const eng = structuredClone(cfg);
    eng.injection.injector.flowCcMin *= 1.2;
    expect(ds.liveUpdate({ engine: { injection: eng.injection } })).toEqual(['injection']);
    while (ds.time < 2.5) s = ds.step()!;
    expect(s.lambda / lam0).toBeLessThan(0.9);
    // ECU told the new flow live: the mixture returns
    const e2 = cloneEcu(ecu);
    e2.injector.flowCcMin *= 1.2;
    expect(ds.liveUpdate({ ecu: e2 })).toEqual(['ECU']);
    while (ds.time < 3.5) s = ds.step()!;
    expect(Math.abs(s.lambda / lam0 - 1)).toBeLessThan(0.03);
  }, 400_000);

  it('stroke and con rod changed on the running engine: rebuilt between two cycles', () => {
    const cfg = defaultEngine();
    const d = defaultDynoConfig();
    d.test.mode = 'manual';
    d.test.startRpm = 3000;
    d.test.throttle = 1;
    d.damage = true;
    const ds = new DynoSim(cfg, d, op);
    ds.prepare();
    let s = ds.step()!;
    while (ds.time < 1) s = ds.step()!;
    const T0 = s.torqueTrue;
    const rpm0 = s.rpm;
    const Tc0 = s.coolant;
    // 10 % more stroke, longer rod: more displacement → more torque at full load
    const eng = structuredClone(cfg);
    eng.geometry.stroke *= 1.1;
    eng.geometry.conRod += 0.005;
    expect(ds.liveUpdate({ rebuild: eng })).toEqual(['Motor']);
    expect(ds.takeLiveMessage()).toMatch(/umgebaut/);
    expect(ds.cfg.geometry.stroke).toBeCloseTo(cfg.geometry.stroke * 1.1, 9);
    expect(ds.Vd).toBeGreaterThan(1.09 * cfg.layout.cylinders.length * Math.PI * 0.25 * cfg.geometry.bore ** 2 * cfg.geometry.stroke);
    // the running state carries over: speed and coolant temperature continue
    s = ds.step()!;
    expect(Math.abs(s.rpm - rpm0)).toBeLessThan(150);
    expect(Math.abs(s.coolant - Tc0)).toBeLessThan(2);
    while (ds.time < 2) s = ds.step()!;
    expect(s.torqueTrue / T0).toBeGreaterThan(1.05);
    expect(s.torqueTrue / T0).toBeLessThan(1.2);
    expect(ds.done).toBe(false);
  }, 400_000);

  it('cylinder count is refused while running', () => {
    const cfg = defaultEngine();
    const d = defaultDynoConfig();
    d.test.mode = 'manual';
    const ds = new DynoSim(cfg, d, op);
    ds.prepare();
    ds.step();
    const eng = structuredClone(cfg);
    eng.layout = { ...eng.layout, cylinders: eng.layout.cylinders.slice(0, 2) };
    expect(ds.liveUpdate({ rebuild: eng })).toEqual([]);
    expect(ds.takeLiveMessage()).toMatch(/Zylinderzahl/);
    expect(ds.cfg).toBe(cfg);
  }, 400_000);
});
