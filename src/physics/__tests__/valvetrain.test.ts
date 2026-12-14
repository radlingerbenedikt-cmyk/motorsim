import { describe, expect, it } from 'vitest';
import { makeCam, valveLift, valveTiming } from '../engine/cam';
import { defaultEngine } from '../engine/config';
import { makeGeometry } from '../engine/geometry';
import { DEFAULT_VVA_STATE, effectiveCam, effectiveMass, tableLift, valveDynamics, valvePistonClearance } from '../engine/valvetrain';

const cfg = defaultEngine();
const cam = makeCam('intake', cfg.intakeValve.cam);
const sp = cfg.valvetrain.springI;

describe('valve dynamics', () => {
  it('effective mass includes 1/3 of the spring (Rayleigh)', () => {
    expect(effectiveMass(sp)).toBeCloseTo(sp.valveMass + sp.retainerMass + sp.springMass / 3 + sp.followerMass, 12);
  });

  it('follows the cam well below the float speed', () => {
    const r = valveDynamics(cam, sp, 3000);
    expect(r.maxSeparation).toBeLessThan(1e-6);
    expect(r.maxBounce).toBeLessThan(1e-6);
    for (let t = -360; t < 360; t += 7) expect(tableLift(r, t)).toBeCloseTo(valveLift(cam, t), 4);
  });

  it('floats above the closed-form limit speed, not below', () => {
    const r = valveDynamics(cam, sp, 3000);
    expect(valveDynamics(cam, sp, 0.95 * r.floatRpm).maxSeparation).toBeLessThan(2e-5);
    expect(valveDynamics(cam, sp, 1.15 * r.floatRpm).maxSeparation).toBeGreaterThan(1e-4);
  });

  it('stiffer spring raises the float speed ∝ sqrt(k)', () => {
    const a = valveDynamics(cam, { ...sp, preload: 0 }, 3000).floatRpm;
    const b = valveDynamics(cam, { ...sp, preload: 0, rate: 4 * sp.rate }, 3000).floatRpm;
    expect(b / a).toBeCloseTo(2, 2);
  });
});

describe('variable valve actuation', () => {
  const vva = { ...cfg.valvetrain.vva, intakePhaser: true, exhaustPhaser: true, valvetronic: true, vtec: true, vtecSwitchRpm: 5500 };
  it('phasers shift the centre line and change overlap 1:1', () => {
    const ci = effectiveCam('intake', cfg.intakeValve.cam, vva, { ...DEFAULT_VVA_STATE, intakeAdvance: 30 }, 3000);
    expect(ci.centerline).toBeCloseTo(cfg.intakeValve.cam.centerline - 30, 9);
    const t0 = valveTiming(makeCam('intake', cfg.intakeValve.cam), makeCam('exhaust', cfg.exhaustValve.cam), 0.001);
    const t1 = valveTiming(makeCam('intake', ci), makeCam('exhaust', cfg.exhaustValve.cam), 0.001);
    expect(t1.overlap - t0.overlap).toBeCloseTo(30, 6);
    expect(t1.ivc - t0.ivc).toBeCloseTo(-30, 6);
  });
  it('phaser authority is limited', () => {
    const ci = effectiveCam('intake', cfg.intakeValve.cam, vva, { ...DEFAULT_VVA_STATE, intakeAdvance: 500 }, 3000);
    expect(cfg.intakeValve.cam.centerline - ci.centerline).toBeCloseTo(vva.phaserRange, 9);
  });
  it('variable lift reduces lift and duration', () => {
    const ci = effectiveCam('intake', cfg.intakeValve.cam, vva, { ...DEFAULT_VVA_STATE, liftFraction: 0.3 }, 3000);
    expect(ci.maxLift).toBeCloseTo(0.3 * cfg.intakeValve.cam.maxLift, 9);
    expect(ci.duration1mm).toBeLessThan(cfg.intakeValve.cam.duration1mm);
  });
  it('VTEC switches to the high cam above the switch speed', () => {
    const hi = { ...vva, intakeHigh: { ...cfg.intakeValve.cam, maxLift: 0.0125 } };
    expect(effectiveCam('intake', cfg.intakeValve.cam, hi, DEFAULT_VVA_STATE, 5000).maxLift).toBe(cfg.intakeValve.cam.maxLift);
    expect(effectiveCam('intake', cfg.intakeValve.cam, hi, DEFAULT_VVA_STATE, 6000).maxLift).toBe(0.0125);
  });
});

describe('valve-to-piston clearance', () => {
  it('equals the TDC clearance with the valve shut and shrinks with lift at TDC', () => {
    const g = makeGeometry(cfg.geometry);
    const shut = valveDynamics({ ...cam, Lmax: 0 }, sp, 3000);
    expect(valvePistonClearance(g, shut, sp).min).toBeCloseTo(sp.clearanceTDC, 9);
    const r = valveDynamics(cam, sp, 3000);
    const c = valvePistonClearance(g, r, sp);
    expect(c.min).toBeLessThan(sp.clearanceTDC);
    expect(Math.abs(Math.abs(c.theta) - 360)).toBeLessThan(40); // near gas-exchange TDC
  });
});
