import { describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS, defaultEngine, defaultOperatingPoint, referenceSingleCylinder } from '../engine/config';
import { EngineSim } from '../engine/engineSim';
import { layoutPreset } from '../engine/layout';

describe('multi-cylinder engine', () => {
  const cfg = defaultEngine();
  const sim = new EngineSim(cfg, { ...defaultOperatingPoint(), rpm: 5000, sparkAdvance: 25 });
  const r = sim.runToSteadyState(true);

  it('reaches a periodic steady state with closed balances', () => {
    expect(Math.abs(r.energyClosure)).toBeLessThan(1e-3);
    expect(Math.abs(r.massClosure)).toBeLessThan(3e-3);
    expect(r.lambdaTrapped).toBeCloseTo(1, 1);
  });

  it('cylinders fire 180° apart in the order 1-3-4-2', () => {
    const fa = r.cylinders.map((c) => c.fireAngle);
    expect(fa).toEqual([0, 540, 180, 360]);
  });

  it('all cylinders deliver the same work in a symmetric system', () => {
    const im = r.cylinders.map((c) => c.imepNet);
    expect((Math.max(...im) - Math.min(...im)) / r.imepNet).toBeLessThan(0.02);
  });

  it('engine torque = Σ cylinders minus friction and plausible magnitude', () => {
    const sumW = r.cylinders.reduce((s, c) => s + c.imepNet, 0) * sim.geo.Vd;
    expect(sumW).toBeCloseTo(r.Wnet, 6);
    expect(r.torque).toBeGreaterThan(140);
    expect(r.torque).toBeLessThan(220);
  });

  it('records the per-cylinder pressure and crank torque traces', () => {
    expect(r.cylP!.length).toBe(4);
    const peaks = r.cylP!.map((p) => p.reduce((i, v, k, a) => (v > a[i] ? k : i), 0) * 0.5 - 360);
    // cylinder 3 fires 180° after cylinder 1
    expect(Math.abs(peaks[2] - peaks[0] - 180)).toBeLessThan(2);
    expect(r.trace!.torque.length).toBe(1441);
  });
});

describe('reference single cylinder (Phase-1 model)', () => {
  it('reproduces the Phase-1 operating point (3000 1/min WOT, 18° BTDC)', () => {
    const r = new EngineSim(referenceSingleCylinder(), { ...defaultOperatingPoint(), sparkAdvance: 18 }).runToSteadyState(false);
    expect(r.bmep / 1e5).toBeCloseTo(10.2, 0);
    expect(r.volEff).toBeCloseTo(0.823, 2);
    expect(r.etaIndicatedGross).toBeCloseTo(0.404, 2);
  });
});

describe('other layouts run', () => {
  it.each(['R3', 'V6-60', 'B4'] as const)('%s', (t) => {
    const cfg = defaultEngine();
    cfg.layout = layoutPreset(t);
    const r = new EngineSim(cfg, { ...defaultOperatingPoint(), rpm: 4000, sparkAdvance: 25 }, { ...DEFAULT_SETTINGS, dTheta: 1, maxCycles: 6, tolerance: 1e-3, minCycles: 3, cellFactor: 0.6 }).runToSteadyState(false);
    expect(r.nCyl).toBe(cfg.layout.cylinders.length);
    expect(r.torque).toBeGreaterThan(0);
    expect(Math.abs(r.energyClosure)).toBeLessThan(0.05);
  });
});
