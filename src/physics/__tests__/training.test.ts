import { describe, expect, it } from 'vitest';
import { defaultEngine, defaultOperatingPoint } from '../engine/config';
import { EngineSim, type EngineResult } from '../engine/engineSim';
import { EcuHarness } from '../ecu/harness';
import { defaultEcuConfig, ecuEngineData } from '../ecu/config';
import { fuelFactor, hasFaults, noFaults } from '../ecu/faults';
import { DIAGNOSES, SCENARIOS, score } from '../training/scenarios';
import { defaultDynoConfig, runDynoTest } from '../dyno/dynoSim';

const op = defaultOperatingPoint();
const steady = (cfg = defaultEngine(), o = op): EngineResult => new EngineSim(cfg, o).runToSteadyState(false);

describe('Phase 7: training scenarios', () => {
  it('every scenario has a valid answer, unique id and at least one hint', () => {
    expect(new Set(SCENARIOS.map((s) => s.id)).size).toBe(SCENARIOS.length);
    for (const s of SCENARIOS) {
      expect(DIAGNOSES.some((d) => d.id === s.answer), s.id).toBe(true);
      expect(s.hints.length).toBeGreaterThan(0);
      // exactly one place hides the fault: the harness or the engine
      const mech = JSON.stringify(s.engine()) !== JSON.stringify(defaultEngine());
      expect(mech !== hasFaults(s.faults()), s.id).toBe(true);
    }
  });

  it('scoring', () => {
    expect(score(0, 0)).toBe(100);
    expect(score(1, 2)).toBe(55);
    expect(score(9, 9)).toBe(0);
  });

  it('fuel factor: injector gain × √(fuel pressure)', () => {
    const f = { ...noFaults(), injectorGain: [1, 0.8], fuelPressureGain: 0.64 };
    expect(fuelFactor(f, 0)).toBeCloseTo(0.8, 10);
    expect(fuelFactor(f, 1)).toBeCloseTo(0.64, 10);
    expect(fuelFactor(f, 3)).toBeCloseTo(0.8, 10);
  });

  it('harness: sensor faults change only what the ECU sees', () => {
    const cfg = defaultEngine();
    const r = steady(cfg);
    const inp = { rpm: 3000, pedal: 1, coolant: 363, pAmb: 101325, Tamb: 298, vbat: 14, speed: 0, launch: false, clutch: false, dt: 0.04 };
    const ecu = defaultEcuConfig(ecuEngineData(cfg));
    const ok = new EcuHarness(ecu, true, 1).sensors(r, inp);
    const bad = new EcuHarness(ecu, true, 1, { ...noFaults(), cltOffset: -40, mapGain: 0.9, lambdaOffset: 0.08, iatOffset: 10 }).sensors(r, inp);
    expect(bad.clt - ok.clt).toBeCloseTo(-40, 6);
    expect(bad.iat - ok.iat).toBeCloseTo(10, 6);
    expect(bad.map / ok.map).toBeCloseTo(0.9, 6);
    expect(bad.lambda - ok.lambda).toBeCloseTo(0.08, 6);
  });

  it('harness: a dead coil never ignites, a clogged injector delivers less', () => {
    const cfg = defaultEngine();
    const sim = new EngineSim(cfg, op);
    const r = sim.runToSteadyState(false);
    const inp = { rpm: 3000, pedal: 1, coolant: 363, pAmb: 101325, Tamb: 298, vbat: 14, speed: 0, launch: false, clutch: false, dt: 0.04 };
    const ecu = defaultEcuConfig(ecuEngineData(cfg));
    const h0 = new EcuHarness(ecu, true, 1);
    h0.apply(sim, r, inp);
    const h = new EcuHarness(ecu, true, 1, { ...noFaults(), deadCoils: [1], injectorGain: [1, 1, 0.75, 1] });
    h.apply(sim, r, inp);
    expect(h.last!.control.ignite).toEqual([true, false, true, true]);
    expect(h.last!.control.fuel[2] / h0.last!.control.fuel[2]).toBeCloseTo(0.75, 6);
    expect(h.last!.control.fuel[0] / h0.last!.control.fuel[0]).toBeCloseTo(1, 6);
  });

  it('mechanical faults show the textbook symptom', () => {
    const base = steady();
    const byId = (id: string) => SCENARIOS.find((s) => s.id === id)!;
    // blocked catalyst: power loss and higher back pressure at high speed
    const hi = { ...op, rpm: 6500 };
    const okHi = steady(defaultEngine(), hi);
    const cat = steady(byId('kat').engine(), hi);
    expect(cat.torque / okHi.torque).toBeLessThan(0.95);
    expect(cat.pExhMean).toBeGreaterThan(okHi.pExhMean + 10e3);
    // clogged air filter: loss ∝ flow², manifold pressure at WOT clearly below the healthy engine at high speed
    const filt = steady(byId('luftfilter').engine(), hi);
    expect(filt.pPlenumMean).toBeLessThan(okHi.pPlenumMean - 8e3);
    expect(filt.torque / okHi.torque).toBeLessThan(0.9);
    expect(steady(byId('luftfilter').engine()).torque).toBeLessThan(base.torque);
    // cam timing one tooth late: less charge at low speed
    const lo = { ...op, rpm: 2000 };
    const belt = steady(byId('zahnriemen').engine(), lo);
    const okLo = steady(defaultEngine(), lo);
    expect(belt.volEff / okLo.volEff).toBeLessThan(0.95);
  });

  it('dead coil on the dyno: torque drops by about one cylinder', () => {
    const run = (deadCoils: number[]) => {
      const d = defaultDynoConfig();
      d.ecu.enabled = true;
      d.faults = { ...noFaults(), deadCoils };
      d.test.mode = 'steady';
      d.test.steadyPoints = [3000];
      d.test.throttle = 0.5;
      d.test.settleTime = 1.0;
      d.test.measureTime = 0.3;
      const cfg = defaultEngine();
      return runDynoTest(cfg, d, op, undefined, undefined, defaultEcuConfig(ecuEngineData(cfg))).points[0].torqueTrue;
    };
    const ok = run([]);
    const bad = run([1]);
    expect(bad / ok).toBeGreaterThan(0.55);
    expect(bad / ok).toBeLessThan(0.8);
  });
});
