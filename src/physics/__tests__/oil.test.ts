import { describe, expect, it } from 'vitest';
import { DEFAULT_LIMITS, forecastLimits, hydroFrictionFactor, oilCircuit, oilPressureNeed, wearZone } from '../engine/damage';
import { lampStates } from '../tuning/lamps';
import { defaultEngine } from '../engine/config';
import { energySplit, entropyPath, idealOtto, polytropicExponent } from '../thermo/cycleAnalysis';
import type { DynoSample } from '../dyno/dynoSim';

describe('oil circuit and viscosity', () => {
  it('cold oil: relief valve open, most of the delivery bypasses; hot oil: pressure falls', () => {
    const cold = oilCircuit(DEFAULT_LIMITS, 3000, 293.15);
    const warm = oilCircuit(DEFAULT_LIMITS, 3000, 373.15);
    const hot = oilCircuit(DEFAULT_LIMITS, 3000, 423.15);
    expect(cold.relief).toBe(true);
    expect(cold.Qb).toBeLessThan(0.2 * cold.Q);
    expect(warm.p / 1e5).toBeCloseTo(3.5, 1);
    expect(warm.Qb).toBeCloseTo(warm.Q, 9);
    expect(hot.p).toBeLessThan(warm.p * 0.5);
    expect(cold.mu).toBeGreaterThan(10 * warm.mu);
    // delivery proportional to speed
    expect(oilCircuit(DEFAULT_LIMITS, 6000, 373.15).Q).toBeCloseTo(2 * warm.Q, 12);
    expect(oilPressureNeed(4000)).toBeCloseTo(2e5, 6);
  });

  it('friction factor: 1 for warm oil, more when cold, less when hot, bounded', () => {
    expect(hydroFrictionFactor(DEFAULT_LIMITS, 373.15)).toBeCloseTo(1, 6);
    expect(hydroFrictionFactor(DEFAULT_LIMITS, 293.15)).toBeGreaterThan(2);
    expect(hydroFrictionFactor(DEFAULT_LIMITS, 293.15)).toBeLessThanOrEqual(3);
    expect(hydroFrictionFactor(DEFAULT_LIMITS, 413.15)).toBeLessThan(0.85);
  });

  it('wear zones', () => {
    expect(wearZone(1)).toBe('normal');
    expect(wearZone(2)).toBe('erhöht');
    expect(wearZone(5)).toBe('hoch');
  });
});

describe('endurance forecast', () => {
  const oil = { T: 380, Tc: 363, UA: 450, C: 16650, Tcrit: 423.15 };
  it('oil: closed form of the first-order model', () => {
    const q = 450 * 80; // steady state 80 K above coolant = 443 K > limit
    const f = forecastLimits({ ...oil, q }, null, null);
    const tau = oil.C / oil.UA;
    const Tinf = oil.Tc + q / oil.UA;
    expect(f.oil).toBeCloseTo(-tau * Math.log((Tinf - oil.Tcrit) / (Tinf - oil.T)), 6);
    // below the limit in steady state: endurance-proof
    expect(forecastLimits({ ...oil, q: 450 * 30 }, null, null).oil).toBe(Infinity);
  });

  it('piston follows the rising oil; valve closed form', () => {
    const q = 450 * 40; // oil settles at 403 K
    const R = 0.06;
    const piston = { T: [600, 620], Q: [4000, 4500], R, C: 180, Tcrit: 790 };
    const f = forecastLimits({ ...oil, q }, piston, { T: [1100], Tss: [1250], tau: 3, Tcrit: 1200 });
    // hottest cylinder: steady 403 + 4500·0.06 = 673 K < 790: no damage
    expect(f.piston).toBe(Infinity);
    const hot = forecastLimits({ ...oil, q }, { ...piston, Q: [4000, 7000] }, null);
    // 403 + 420 = 823 K > 790: melts after a finite time
    expect(hot.piston).toBeGreaterThan(0);
    expect(hot.piston).toBeLessThan(600);
    expect(f.valve).toBeCloseTo(-3 * Math.log(50 / 150), 6);
  });
});

describe('warning lamps', () => {
  const cfg = defaultEngine();
  const base: Partial<DynoSample> = { rpm: 4000, kr1: 0, mapo: 0.1, knockCyl: 0, egt: 850, valveTemp: 800, pMax: 70, pistonTemp: 250, oil: 110, oilPressure: 4, coolant: 92, wearRate: 1, limiter: 0, misfires: 0, overrunCut: 0, ttPiston: 3600 };
  const state = (s: Partial<DynoSample>, id: string) => lampStates(s, cfg).find((l) => l.id === id)!.state;
  it('all off at a healthy point, no measurement: off', () => {
    expect(lampStates(base, cfg).filter((l) => l.state === 'warn' || l.state === 'crit')).toEqual([]);
    expect(lampStates(null, cfg).every((l) => l.state === 'off')).toBe(true);
  });
  it('knock, exhaust temperature, cylinder pressure, oil, wear', () => {
    expect(state({ ...base, kr2: 4 }, 'knock')).toBe('crit');
    expect(state({ ...base, kr2: 2 }, 'knock')).toBe('warn');
    expect(state({ ...base, egt: 1000 }, 'egt')).toBe('crit');
    expect(state({ ...base, pMax: (cfg.limits.headGasketPressure / 1e5) * 0.95 }, 'pmax')).toBe('warn');
    expect(state({ ...base, pMax: (cfg.limits.headGasketPressure / 1e5) * 1.05 }, 'pmax')).toBe('crit');
    expect(state({ ...base, oil: 145 }, 'oilT')).toBe('crit');
    expect(state({ ...base, oilPressure: 1.5 }, 'oilP')).toBe('crit');
    expect(state({ ...base, oilPressure: 2.5 }, 'oilP')).toBe('warn');
    expect(state({ ...base, wearRate: 4 }, 'wear')).toBe('crit');
  });
});

describe('cycle analysis', () => {
  it('ideal Otto cycle: efficiency and work', () => {
    const c = idealOtto(1e5, 330, 550e-6, 10, 1500, 6e-4, 1.4);
    expect(c.eta).toBeCloseTo(1 - Math.pow(10, -0.4), 9);
    // work from the loop area equals η·Q
    let W = 0;
    for (let i = 1; i < c.V.length; i++) W += 0.5 * (c.p[i] + c.p[i - 1]) * (c.V[i] - c.V[i - 1]);
    expect(Math.abs(W) / c.W).toBeCloseTo(1, 2);
    expect(c.pMax).toBeGreaterThan(c.p[60]);
  });
  it('entropy constant on an isentrope, polytropic exponent recovers n', () => {
    const V = Array.from({ length: 50 }, (_, i) => 500e-6 - i * 9e-6);
    const p = V.map((v) => 1e5 * Math.pow(500e-6 / v, 1.4));
    const T = p.map((x, i) => (x * V[i]) / (6e-4 * 287));
    const s = entropyPath(p, T, 1004.5, 287);
    expect(Math.max(...s.map(Math.abs))).toBeLessThan(1);
    const n = polytropicExponent(p, V);
    expect(n[25]).toBeCloseTo(1.4, 3);
  });
  it('energy split adds up to the fuel energy', () => {
    const e = energySplit({ Qfuel: 3000, Wgross: 1100, Wnet: 1050, fmep: 1e5, bmep: 9e5, displacement: 1e-3, Qwall: 500 });
    expect(e.brake + e.friction + e.pumping + e.wall + e.exhaust + (1050 - 900 - 100)).toBeCloseTo(3000, 6);
    expect(e.etaBrake).toBeCloseTo(0.3, 6);
  });
});
