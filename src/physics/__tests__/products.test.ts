import { describe, expect, it } from 'vitest';
import { equivalenceRatio, K_WATER_GAS, reactProducts } from '../combustion/products';
import { airComposition } from '../thermo/air';
import { buildFuel, FUELS } from '../thermo/fuels';
import { enthalpy, makeThermoContext, mixThermo, newComposition, newMixThermo, temperatureFromH } from '../thermo/mixture';
import { CO, CO2, FUEL, H2, H2O, MOLAR_MASS_FIXED as MW, N2, NSPEC, O2 } from '../thermo/species';

const fuel = buildFuel(FUELS.racing102);
const ctx = makeThermoContext(fuel);

function mixture(lambda: number) {
  const y = newComposition();
  y.set(airComposition(298.15, 101325, 0));
  y[FUEL] = (y[O2] + y[N2]) / (lambda * fuel.afrStoich);
  const s = y.reduce((a, b) => a + b, 0);
  for (let i = 0; i < NSPEC; i++) y[i] /= s;
  return y;
}
function atoms(m: Float64Array) {
  const n = (i: number) => m[i] / MW[i];
  const nf = m[FUEL] / fuel.M;
  return {
    C: nf * fuel.C + n(CO2) + n(CO),
    H: nf * fuel.H + 2 * n(H2O) + 2 * n(H2),
    O: nf * fuel.O + 2 * n(CO2) + n(CO) + n(H2O) + 2 * n(O2),
    N: n(N2),
  };
}

describe('combustion products', () => {
  it.each([0.6, 0.8, 0.9, 1.0, 1.2, 1.6])('conserves mass and atoms at λ = %f', (lam) => {
    const r = mixture(lam);
    const p = reactProducts(ctx, r, 0.97, newComposition());
    const ar = atoms(r);
    const ap = atoms(p);
    expect(p.reduce((a, b) => a + b, 0)).toBeCloseTo(1, 12);
    for (const k of ['C', 'H', 'O', 'N'] as const) expect(ap[k] / ar[k]).toBeCloseTo(1, 9);
  });
  it('equivalence ratio is recovered', () => {
    expect(equivalenceRatio(ctx, mixture(0.85))).toBeCloseTo(1 / 0.85, 6);
  });
  it('stoichiometric complete combustion leaves no O2 or CO', () => {
    const p = reactProducts(ctx, mixture(1), 1, newComposition());
    expect(p[O2]).toBeLessThan(1e-12);
    expect(p[CO]).toBeLessThan(1e-12);
    expect(p[FUEL]).toBe(0);
  });
  it('rich products satisfy water–gas equilibrium K = 3.5', () => {
    const p = reactProducts(ctx, mixture(0.8), 1, newComposition());
    const n = (i: number) => p[i] / MW[i];
    expect((n(CO2) * n(H2)) / (n(CO) * n(H2O))).toBeCloseTo(K_WATER_GAS, 6);
    expect(p[O2]).toBe(0);
  });
  it('heat of reaction equals η_c · m_f · LHV', () => {
    const r = mixture(1.1);
    const p = reactProducts(ctx, r, 0.97, newComposition());
    const thR = mixThermo(ctx, r, newMixThermo());
    const thP = mixThermo(ctx, p, newMixThermo());
    const q = enthalpy(thR, 298.15) - enthalpy(thP, 298.15);
    expect(q / (0.97 * r[FUEL] * fuel.LHV)).toBeCloseTo(1, 9);
  });
  it('adiabatic flame temperature (frozen, no dissociation) at λ = 1 from 298 K', () => {
    const r = mixture(1);
    const p = reactProducts(ctx, r, 1, newComposition());
    const thR = mixThermo(ctx, r, newMixThermo());
    const thP = mixThermo(ctx, p, newMixThermo());
    const Tad = temperatureFromH(thP, enthalpy(thR, 298.15), 2000);
    // without dissociation ≈ 2350–2400 K (with dissociation ≈ 2275 K, Heywood ch. 3)
    expect(Tad).toBeGreaterThan(2300);
    expect(Tad).toBeLessThan(2450);
  });
});
