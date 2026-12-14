import { describe, expect, it } from 'vitest';
import { airComposition } from '../thermo/air';
import { buildFuel, FUELS } from '../thermo/fuels';
import { makeThermoContext } from '../thermo/mixture';
import { GasNetwork } from '../engine/network';
import { pipeFrictionFlow, pipeResonance } from '../validation/phase2';

const ctx = makeThermoContext(buildFuel(FUELS.super95));
const y = airComposition(300, 1e5, 0);

describe('gas network', () => {
  it('closed network conserves mass and energy exactly', () => {
    const net = new GasNetwork(ctx);
    const v = net.addNode('v', 'volume', 2e-3);
    net.fill(v, y, 400, 2e5);
    const cells = net.addPipe({ name: 'p', length: 0.6, diameter: 0.03, Twall: 300, dx: 0.03 }, v, null);
    for (const c of cells) net.fill(c, y, 300, 1e5);
    for (const n of net.nodes) n.hWall = 0;
    for (const c of cells) c.wallArea = 0;
    const m0 = net.nodes.reduce((s, n) => s + n.mass, 0);
    const U0 = net.energyInternal();
    const dt = 0.8 * net.stableDt();
    for (let i = 0; i < 4000; i++) net.step(dt);
    const m1 = net.nodes.reduce((s, n) => s + n.mass, 0);
    expect(Math.abs(m1 - m0) / m0).toBeLessThan(1e-12);
    expect(Math.abs(net.energyInternal() - U0) / Math.abs(U0)).toBeLessThan(1e-12);
  });

  it('pressure equalises between two volumes through a pipe', () => {
    const net = new GasNetwork(ctx);
    const a = net.addNode('a', 'volume', 1e-3);
    const b = net.addNode('b', 'volume', 1e-3);
    net.fill(a, y, 300, 1.5e5);
    net.fill(b, y, 300, 1.0e5);
    const cells = net.addPipe({ name: 'p', length: 0.3, diameter: 0.02, Twall: 300, dx: 0.03 }, a, b);
    for (const c of cells) net.fill(c, y, 300, 1.2e5);
    const dt = 0.8 * net.stableDt();
    for (let i = 0; i < 40000; i++) net.step(dt);
    expect(Math.abs(a.p - b.p) / a.p).toBeLessThan(2e-3);
  });

  it('quarter-wave and half-wave resonances match c/4L and c/2L', () => {
    const q = pipeResonance(0.7, 300, true);
    expect(q.f / q.fRef).toBeGreaterThan(0.97);
    expect(q.f / q.fRef).toBeLessThan(1.02);
    const h = pipeResonance(0.7, 600, false);
    expect(h.f / h.fRef).toBeCloseTo(1, 1);
  });

  it('steady pipe flow matches Bernoulli + Borda–Carnot + Blasius', () => {
    const r = pipeFrictionFlow();
    expect(r.mdot / r.mdotRef).toBeGreaterThan(0.95);
    expect(r.mdot / r.mdotRef).toBeLessThan(1.05);
  });

  it('flow through a duct never exceeds the sonic (choked) mass flux', () => {
    const net = new GasNetwork(ctx);
    const a = net.addNode('a', 'boundary', 1);
    const b = net.addNode('b', 'boundary', 1);
    net.fill(a, y, 300, 5e5);
    net.fill(b, y, 300, 1e5);
    const cells = net.addPipe({ name: 'p', length: 0.2, diameter: 0.02, Twall: 300, dx: 0.02 }, a, b);
    for (const c of cells) net.fill(c, y, 300, 3e5);
    const dt = 0.5 * net.stableDt();
    for (let i = 0; i < 20000; i++) net.step(dt);
    const A = Math.PI * 0.01 ** 2;
    const rho0 = 5e5 / (287 * 300);
    const mChoked = A * rho0 * Math.sqrt(1.4 * 287 * 300) * Math.pow(2 / 2.4, 2.4 / 0.8);
    for (const l of net.links) expect(l.mdot).toBeLessThanOrEqual(mChoked * 1.02);
    for (const n of net.nodes) expect(Number.isFinite(n.p) && n.p > 0).toBe(true);
  });
});
