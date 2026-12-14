import { describe, expect, it } from 'vitest';
import { R_UNIVERSAL, T_REF } from '../constants';
import { saturationPressure, airComposition } from '../thermo/air';
import { buildFuel, FUELS, laminarFlameSpeed, liquidFuelEnthalpy, fuelFormationEnthalpy } from '../thermo/fuels';
import { cp, enthalpy, gamma, makeThermoContext, mixThermo, newMixThermo, temperatureFromU, intEnergy } from '../thermo/mixture';
import { CO, CO2, H2, H2O, N2, NASA_FIXED, O2, speciesCp, speciesH, speciesS, T_MID } from '../thermo/species';

describe('NASA species data', () => {
  // reference: NIST-JANAF tables
  it.each([
    [N2, 29.12],
    [O2, 29.38],
    [CO2, 37.12],
    [H2O, 33.59],
    [CO, 29.14],
    [H2, 28.84],
  ])('cp(298 K) of species %i ≈ %f J/molK', (i, ref) => {
    expect(speciesCp(NASA_FIXED[i], 298.15)).toBeCloseTo(ref, 0);
  });
  it.each([
    [CO2, -393.52e3],
    [H2O, -241.83e3],
    [CO, -110.53e3],
    [N2, 0],
    [O2, 0],
    [H2, 0],
  ])('formation enthalpy of species %i = %f J/mol', (i, ref) => {
    expect(Math.abs(speciesH(NASA_FIXED[i], T_REF) - ref)).toBeLessThan(150);
  });
  it('polynomials are continuous at 1000 K', () => {
    for (const s of NASA_FIXED) {
      const a = T_MID - 1e-6;
      const b = T_MID + 1e-6;
      expect(Math.abs(speciesCp(s, a) - speciesCp(s, b)) / speciesCp(s, a)).toBeLessThan(5e-3);
      expect(Math.abs(speciesH(s, a) - speciesH(s, b))).toBeLessThan(30);
      expect(Math.abs(speciesS(s, a) - speciesS(s, b))).toBeLessThan(0.1);
    }
  });
  it('N2 enthalpy at 2000 K matches JANAF (56.14 kJ/mol sensible)', () => {
    expect(speciesH(NASA_FIXED[N2], 2000) / 1000).toBeCloseTo(56.14, 0);
  });
});

describe('air', () => {
  const ctx = makeThermoContext(buildFuel(FUELS.super95));
  it('dry air: R = 287.05 J/kgK, cp ≈ 1005, γ = 1.40', () => {
    const y = airComposition(298.15, 101325, 0);
    const th = mixThermo(ctx, y, newMixThermo());
    expect(th.R).toBeCloseTo(287.05, 0);
    expect(cp(th, 300)).toBeGreaterThan(995);
    expect(cp(th, 300)).toBeLessThan(1012);
    expect(gamma(th, 300)).toBeCloseTo(1.4, 2);
  });
  it('saturation pressure of water at 20 °C ≈ 2339 Pa', () => {
    expect(saturationPressure(293.15)).toBeGreaterThan(2320);
    expect(saturationPressure(293.15)).toBeLessThan(2360);
  });
  it('humid air contains water vapour', () => {
    expect(airComposition(303, 101325, 0.8)[H2O]).toBeGreaterThan(0.015);
  });
  it('T(u) inversion', () => {
    const th = mixThermo(ctx, airComposition(298, 1e5, 0), newMixThermo());
    for (const T of [250, 600, 1500, 2800]) expect(temperatureFromU(th, intEnergy(th, T), 1000)).toBeCloseTo(T, 6);
  });
});

describe('fuels', () => {
  it('stoichiometric AFR from composition', () => {
    expect(buildFuel(FUELS.racing102).afrStoich).toBeGreaterThan(14.5);
    expect(buildFuel(FUELS.racing102).afrStoich).toBeLessThan(14.8);
    expect(buildFuel(FUELS.super95).afrStoich).toBeGreaterThan(13.9);
    expect(buildFuel(FUELS.super95).afrStoich).toBeLessThan(14.3);
    expect(buildFuel(FUELS.e100).afrStoich).toBeCloseTo(8.98, 1);
    expect(buildFuel(FUELS.methanol).afrStoich).toBeCloseTo(6.46, 1);
    expect(buildFuel(FUELS.e85).afrStoich).toBeGreaterThan(9.5);
    expect(buildFuel(FUELS.e85).afrStoich).toBeLessThan(10.2);
  });
  it('enthalpy of formation reproduces the LHV exactly', () => {
    for (const id of Object.keys(FUELS)) {
      const f = buildFuel(FUELS[id]);
      const hProd = f.C * speciesH(NASA_FIXED[CO2], T_REF) + (f.H / 2) * speciesH(NASA_FIXED[H2O], T_REF);
      const lhv = (fuelFormationEnthalpy(f) - hProd) / f.M;
      expect(lhv / f.LHV).toBeCloseTo(1, 9);
    }
  });
  it('liquid fuel enthalpy is lower than vapour by h_vap', () => {
    const f = buildFuel(FUELS.e100);
    const ctx = makeThermoContext(f);
    const y = new Float64Array(7);
    y[6] = 1;
    const th = mixThermo(ctx, y, newMixThermo());
    expect(enthalpy(th, T_REF) - liquidFuelEnthalpy(f, T_REF)).toBeCloseTo(f.hVap, 3);
  });
  it('laminar flame speed: Metghalchi–Keck reference values and trends', () => {
    const f = buildFuel(FUELS.racing102);
    // gasoline, φ = 1, 298 K, 1 atm: 0.305 − 0.549·0.21² = 0.281 m/s
    expect(laminarFlameSpeed(f, 1, 298, 101325, 0)).toBeCloseTo(0.281, 3);
    expect(laminarFlameSpeed(f, 1, 700, 101325, 0)).toBeGreaterThan(laminarFlameSpeed(f, 1, 298, 101325, 0) * 5);
    expect(laminarFlameSpeed(f, 1, 700, 2e6, 0)).toBeLessThan(laminarFlameSpeed(f, 1, 700, 1e6, 0));
    expect(laminarFlameSpeed(f, 0.7, 700, 2e6, 0)).toBeLessThan(laminarFlameSpeed(f, 1, 700, 2e6, 0));
    expect(laminarFlameSpeed(f, 1, 700, 2e6, 0.15)).toBeLessThan(laminarFlameSpeed(f, 1, 700, 2e6, 0) * 0.75);
  });
  it('R_universal consistency', () => {
    expect(R_UNIVERSAL).toBeCloseTo(8.314, 3);
  });
});
