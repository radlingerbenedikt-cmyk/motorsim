import { describe, expect, it } from 'vitest';
import { cyclicIrregularity, evenFiringThrows, firingAngles, freeMassForces, layoutPreset, LAYOUT_NAMES, type LayoutType } from '../engine/layout';

const m = { r: 0.043, l: 0.139, mOsc: 0.5, mRot: 0.3, rotBalance: 0.5 };
const w = (6000 * Math.PI) / 30;
const single = m.mOsc * m.r * w * w;

describe('crank layouts', () => {
  it.each(Object.keys(LAYOUT_NAMES) as LayoutType[])('%s fires evenly (720°/z)', (t) => {
    const l = layoutPreset(t);
    const f = firingAngles(l);
    expect(f.valid).toBe(true);
    for (const x of f.intervals) expect(x).toBeCloseTo(720 / l.cylinders.length, 9);
  });

  it('rejects an incomplete firing order', () => {
    const l = { ...layoutPreset('R4'), firingOrder: [1, 3, 3, 2] };
    expect(firingAngles(l).valid).toBe(false);
  });

  it('detects a firing order that does not fit the crank', () => {
    // R4 flat crank (throws 0-180-180-0) with firing order 1-2-3-4: cylinder 4 can only
    // fire 360° after cylinder 1 – the firing sequence cannot close within 720°
    const l = { ...layoutPreset('R4'), firingOrder: [1, 2, 3, 4] };
    const f = firingAngles(l);
    expect(f.valid).toBe(false);
    expect(f.message).toMatch(/nicht realisierbar/);
  });

  it('derives the R6 crank 0-120-240 mirrored from 1-5-3-6-2-4', () => {
    const l = layoutPreset('R6');
    const t = evenFiringThrows(l.bankAngles, l.cylinders.map((c) => c.bank), l.firingOrder);
    expect(t[0]).toBe(0);
    expect(t[5]).toBeCloseTo(0, 9); // cylinders 1 and 6 share the throw direction
  });

  it('R4: no 1st-order force, 2nd-order force = 4·m·r·ω²·A₂', () => {
    const b = freeMassForces(layoutPreset('R4'), m, 6000);
    const ls = m.r / m.l;
    const A2 = ls + ls ** 3 / 4 + (15 * ls ** 5) / 128;
    expect(b.force1 / single).toBeLessThan(1e-9);
    expect(b.force2 / (4 * single * A2)).toBeCloseTo(1, 3);
  });

  it.each(['R6', 'V12-60', 'B6'] as LayoutType[])('%s is free of 1st/2nd-order forces and moments', (t) => {
    const b = freeMassForces(layoutPreset(t), m, 6000);
    expect(Math.max(b.force1, b.force2, b.moment1, b.moment2) / single).toBeLessThan(1e-9);
  });

  it('V8 cross-plane: 1st-order moment only; flat-plane: √2 × R4 2nd-order force', () => {
    const c = freeMassForces(layoutPreset('V8-cross'), m, 6000);
    expect(c.force2 / single).toBeLessThan(1e-9);
    expect(c.moment1).toBeGreaterThan(0.1 * single * 0.09);
    const f = freeMassForces(layoutPreset('V8-flat'), m, 6000);
    const r4 = freeMassForces(layoutPreset('R4'), m, 6000);
    expect(f.force2 / r4.force2).toBeCloseTo(Math.SQRT2, 6);
  });

  it('R3 has free 1st/2nd-order moments but no free forces', () => {
    const b = freeMassForces(layoutPreset('R3'), m, 6000);
    expect(Math.max(b.force1, b.force2) / single).toBeLessThan(1e-9);
    expect(b.moment1).toBeGreaterThan(0);
    expect(b.moment2).toBeGreaterThan(0);
  });

  it('cyclic irregularity δ = ΔE/(J ω²) of a sinusoidal torque', () => {
    const n = 720;
    const T = new Float64Array(n);
    for (let i = 0; i < n; i++) T[i] = 100 + 50 * Math.sin((2 * Math.PI * i) / n);
    const r = cyclicIrregularity(T, 1, 0.2, 3000);
    // ΔE = 2 · 50 · (720°/2π in rad) / 1 … amplitude of ∫ = 50 · 4π/(2π) = 100 J·… → 2·50·(4π/2π)
    const dE = 2 * 50 * ((720 * Math.PI) / 180 / (2 * Math.PI));
    expect(r.mean).toBeCloseTo(100, 6);
    expect(r.deltaE).toBeCloseTo(dE, 1);
    expect(r.delta).toBeCloseTo(dE / (0.2 * (3000 * Math.PI / 30) ** 2), 6);
  });
});
