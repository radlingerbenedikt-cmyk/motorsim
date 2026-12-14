import { describe, expect, it } from 'vitest';
import { interp1, orificeMassFlow, throttleArea } from '../engine/flow';
import { woschniH } from '../engine/heatTransfer';
import { chenFlynnFmep, DEFAULT_FRICTION } from '../engine/friction';

const air = (p: number, T = 300) => ({ p, T, R: 287, gamma: 1.4 });

describe('compressible orifice flow', () => {
  it('choked flow equals the closed form', () => {
    const m = orificeMassFlow(1e-4, air(2e5), air(0.5e5));
    const ref = ((1e-4 * 2e5) / Math.sqrt(287 * 300)) * Math.sqrt(1.4) * Math.pow(2 / 2.4, 2.4 / 0.8);
    expect(m).toBeCloseTo(ref, 10);
    expect(m).toBeCloseTo(0.0467, 3);
  });
  it('is continuous at the critical pressure ratio and zero at Δp = 0', () => {
    const pc = 2e5 * Math.pow(2 / 2.4, 1.4 / 0.4);
    const a = orificeMassFlow(1e-4, air(2e5), air(pc * 0.99999));
    const b = orificeMassFlow(1e-4, air(2e5), air(pc * 1.00001));
    expect(a / b).toBeCloseTo(1, 4);
    expect(orificeMassFlow(1e-4, air(1e5), air(1e5))).toBe(0);
  });
  it('reverses sign with the pressure gradient', () => {
    expect(orificeMassFlow(1e-4, air(1e5), air(1.2e5))).toBeLessThan(0);
  });
  it('throttle area grows monotonically to the open area', () => {
    let prev = 0;
    for (let o = 0; o <= 1; o += 0.1) {
      const a = throttleArea(0.04, 0.006, o);
      expect(a).toBeGreaterThan(prev);
      prev = a;
    }
    expect(prev).toBeCloseTo(Math.PI * 0.0004 - 0.04 * 0.006 + Math.PI * 0.0004 * 0.002, 9);
  });
  it('table interpolation clamps', () => {
    expect(interp1([0, 1], [0, 2], 0.25)).toBe(0.5);
    expect(interp1([0, 1], [0, 2], 5)).toBe(2);
  });
});

describe('Woschni heat transfer', () => {
  it('reproduces the correlation by hand', () => {
    const h = woschniH({ bore: 0.1, meanPistonSpeed: 10, swirlRatio: 0, p: 5e6, T: 2000, phase: 'compression', Vd: 5e-4, pr: 1e5, Tr: 350, Vr: 5.5e-4, pMotored: 3e6 });
    const ref = 3.26 * Math.pow(0.1, -0.2) * Math.pow(5000, 0.8) * Math.pow(2000, -0.55) * Math.pow(22.8, 0.8);
    expect(h).toBeCloseTo(ref, 6);
    // typical peak values in SI engines: 1–3 kW/m²K (Heywood ch. 12)
    expect(h).toBeGreaterThan(700);
    expect(h).toBeLessThan(4000);
  });
  it('combustion term raises the velocity', () => {
    const i = { bore: 0.1, meanPistonSpeed: 10, swirlRatio: 0, p: 5e6, T: 2000, Vd: 5e-4, pr: 1e5, Tr: 350, Vr: 5.5e-4, pMotored: 3e6 };
    expect(woschniH({ ...i, phase: 'combustion' })).toBeGreaterThan(woschniH({ ...i, phase: 'compression' }));
  });
});

describe('Chen–Flynn friction', () => {
  it('typical SI magnitudes', () => {
    expect(chenFlynnFmep(DEFAULT_FRICTION, 60e5, 9) / 1e5).toBeCloseTo(1.03, 1);
    expect(chenFlynnFmep(DEFAULT_FRICTION, 60e5, 18)).toBeGreaterThan(chenFlynnFmep(DEFAULT_FRICTION, 60e5, 9));
  });
});
