import { describe, expect, it } from 'vitest';
import { fitWiebe, wiebeAngleAt, wiebeX } from '../combustion/wiebe';
import { burnAngles } from '../combustion/burnRate';
import { buildFuel, FUELS } from '../thermo/fuels';

describe('double Wiebe fit', () => {
  it.each([
    [10, 20],
    [15, 25],
    [25, 40],
  ])('reproduces 0–10 %% = %f° and 10–90 %% = %f°', (dev, rapid) => {
    const w = fitWiebe({ theta0: -20, devAngle: dev, rapidAngle: rapid, f2: 0.12, slowFactor: 2, m2: 1 });
    expect(wiebeAngleAt(w, 0.1) - -20).toBeCloseTo(dev, 2);
    expect(wiebeAngleAt(w, 0.9) - wiebeAngleAt(w, 0.1)).toBeCloseTo(rapid, 2);
  });
  it('is monotone and bounded', () => {
    const w = fitWiebe({ theta0: 0, devAngle: 12, rapidAngle: 25, f2: 0.1, slowFactor: 2, m2: 1 });
    let prev = 0;
    for (let t = -5; t < 200; t += 0.5) {
      const x = wiebeX(w, t);
      expect(x).toBeGreaterThanOrEqual(prev);
      expect(x).toBeLessThanOrEqual(1);
      prev = x;
    }
    expect(prev).toBeGreaterThan(0.999);
  });
});

describe('flame-based burn angles', () => {
  const fuel = buildFuel(FUELS.superplus98);
  const base = { fuel, bore: 0.082, hc: 0.0095, meanPistonSpeed: 9.46, rpm: 3000, turbulence: 0.75, p: 25e5, Tu: 750, rhoU: 11.5, phi: 1, xr: 0.05, sigma: 4.2, flameTravel: 0.041 };
  it('lean and diluted mixtures burn slower', () => {
    const r0 = burnAngles(base);
    expect(burnAngles({ ...base, phi: 0.75 }).devAngle).toBeGreaterThan(r0.devAngle);
    expect(burnAngles({ ...base, xr: 0.2 }).rapidAngle).toBeGreaterThan(r0.rapidAngle);
  });
  it('more charge motion shortens combustion', () => {
    expect(burnAngles({ ...base, turbulence: 1.2 }).rapidAngle).toBeLessThan(burnAngles(base).rapidAngle);
  });
  it('burn angle in °KW grows less than proportionally with speed', () => {
    const a = burnAngles(base);
    const b = burnAngles({ ...base, rpm: 6000, meanPistonSpeed: 18.92 });
    expect(b.devAngle / a.devAngle).toBeGreaterThan(1);
    expect(b.devAngle / a.devAngle).toBeLessThan(2);
  });
});
