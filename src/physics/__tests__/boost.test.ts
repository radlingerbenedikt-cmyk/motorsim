import { describe, expect, it } from 'vitest';
import { COMPRESSOR_PRESETS, compressorCharacteristic, compressorWork, correctedFlow, generateCompressorMap, physicalFlow } from '../boost/compressor';
import { turbineEfficiency, turbineFlow, turbineIsentropicDrop } from '../boost/turbine';
import { displacementCompressor } from '../boost/supercharger';
import { BOOST_PRESETS, defaultBoost, defaultTurbo } from '../boost/config';
import { ccvSigma, gaussian, ignitionDelay, knockBurnAngle, knockIntensity, makeRng, octaneIndex } from '../combustion/knock';
import { DEFAULT_LIMITS, oilPressure, oilViscosity } from '../engine/damage';
import { defaultEcuConfig, ecuEngineData } from '../ecu/config';
import { StandaloneEcu, type EcuSensors } from '../ecu/standalone';
import { mafVoltage } from '../ecu/sensors';
import { turboEngine } from '../engine/config';

describe('compressor map (Euler equation)', () => {
  const map = generateCompressorMap(COMPRESSOR_PRESETS.mittel.design);
  it('pressure ratio at the surge point rises with speed', () => {
    for (let i = 1; i < map.lines.length; i++) expect(map.lines[i].pr[0]).toBeGreaterThan(map.lines[i - 1].pr[0]);
  });
  it('speed lines fall from surge to choke, η ≤ η_max', () => {
    for (const l of map.lines) {
      expect(l.pr[l.pr.length - 1]).toBeLessThan(l.pr[0]);
      for (const e of l.eta) expect(e).toBeLessThanOrEqual(COMPRESSOR_PRESETS.mittel.design.etaMax + 1e-9);
    }
  });
  it('top speed line reaches Π ≈ 2.5–3.5 at 520 m/s (ψ·U²)', () => {
    const top = map.lines[map.lines.length - 1];
    expect(top.pr[0]).toBeGreaterThan(2.3);
    expect(top.pr[0]).toBeLessThan(3.8);
  });
  it('characteristic flags surge left and choke right of the line', () => {
    const l = map.lines[5];
    expect(compressorCharacteristic(map, l.speed, l.flow[0] * 0.5).surge).toBe(true);
    expect(compressorCharacteristic(map, l.speed, l.flow[l.flow.length - 1] * 1.1).choke).toBe(true);
    const mid = compressorCharacteristic(map, l.speed, (l.flow[0] + l.flow[l.flow.length - 1]) / 2);
    expect(mid.surge || mid.choke).toBe(false);
    expect(mid.slope).toBeLessThan(0);
  });
  it('compressor work = cp·T₁·(Π^k − 1)/η', () => {
    expect(compressorWork(300, 2, 0.75)).toBeCloseTo((1005 * 300 * (Math.pow(2, 0.4 / 1.4) - 1)) / 0.75, -1);
    expect(compressorWork(300, 1, 0.75)).toBe(0);
  });
  it('corrected ↔ physical flow are inverse', () => {
    expect(physicalFlow(correctedFlow(0.2, 320, 1.5e5), 320, 1.5e5)).toBeCloseTo(0.2, 12);
  });
});

describe('turbine', () => {
  const t = defaultTurbo().turbine;
  it('nozzle flow: zero without pressure drop, reversed for reversed drop, follows the cone law', () => {
    expect(turbineFlow(t.area, 1e5, 900, 1e5, 287, 1.33)).toBe(0);
    expect(turbineFlow(t.area, 1e5, 900, 2e5, 287, 1.33)).toBeLessThan(0);
    const m2 = turbineFlow(t.area, 2e5, 900, 1e5, 287, 1.33);
    const m4 = turbineFlow(t.area, 4e5, 900, 1e5, 287, 1.33);
    // Stodola cone law: ṁ ∝ p₃·√(1 − (p₄/p₃)²)
    expect(m4 / m2).toBeCloseTo((4 * Math.sqrt(1 - 1 / 16)) / (2 * Math.sqrt(1 - 1 / 4)), 9);
  });
  it('efficiency peaks at the optimum blade speed ratio', () => {
    const dh = turbineIsentropicDrop(950, 2e5, 1.05e5, 1150, 1.33);
    const wOpt = (2 * t.bsrOpt * Math.sqrt(2 * dh)) / t.tipDiameter;
    expect(turbineEfficiency(t, wOpt, dh)).toBeCloseTo(t.etaMax, 6);
    expect(turbineEfficiency(t, 0.6 * wOpt, dh)).toBeLessThan(t.etaMax);
    expect(turbineEfficiency(t, 1.4 * wOpt, dh)).toBeLessThan(t.etaMax);
  });
});

describe('displacement supercharger', () => {
  it('delivers ≈ ρ·V·n without leakage, less with leakage and pressure rise', () => {
    const rho = 1e5 / (287 * 300);
    const ideal = displacementCompressor('roots', 1e-3, 100, 0, 1, 1, 1e5, 300, 1e5, 287, 1005);
    expect(ideal.mdot).toBeCloseTo(rho * 1e-3 * 100, 4);
    const leak = displacementCompressor('roots', 1e-3, 100, 1e-4, 1, 1, 1e5, 300, 1.5e5, 287, 1005);
    expect(leak.mdot).toBeLessThan(ideal.mdot);
    expect(leak.power).toBeGreaterThan(0);
  });
  it('Roots work is isochoric: w = (p₂ − p₁)/ρ₁ per kg displaced', () => {
    const r = displacementCompressor('roots', 1e-3, 100, 0, 1, 1, 1e5, 300, 1.5e5, 287, 1005);
    expect(r.w).toBeCloseTo((0.5e5 * 287 * 300) / 1e5, -1);
  });
});

describe('boost presets', () => {
  it('every preset produces a consistent configuration', () => {
    for (const [k, p] of Object.entries(BOOST_PRESETS)) {
      const b = defaultBoost();
      p.apply(b);
      expect(b.kind, k).toBeDefined();
      if (k === 'vtg') expect(b.turbo.turbine.vtg).toBe(true);
      if (k === 'sauger') expect(b.kind).toBe('none');
    }
  });
});

describe('knock model', () => {
  it('Kalghatgi octane index: OI = RON at K = 0, above RON for K < 0', () => {
    expect(octaneIndex(98, 88, 3.67 / 0.00497)).toBeCloseTo(98, 9);
    expect(octaneIndex(98, 88, 600)).toBeGreaterThan(98);
  });
  it('ignition delay falls with pressure and temperature, rises with octane', () => {
    const t0 = ignitionDelay(95, 30e5, 850);
    expect(ignitionDelay(95, 60e5, 850)).toBeLessThan(t0);
    expect(ignitionDelay(95, 30e5, 950)).toBeLessThan(t0);
    expect(ignitionDelay(100, 30e5, 850)).toBeGreaterThan(t0);
    expect(ignitionDelay(95, 60e5, 850) / t0).toBeCloseTo(Math.pow(2, -1.7), 9);
  });
  it('knock intensity ∝ end-gas fraction and pressure', () => {
    expect(knockIntensity(1, 50e5)).toBe(0);
    expect(knockIntensity(0.8, 50e5)).toBeCloseTo(0.5 * 0.2 * 50e5, 6);
    expect(knockBurnAngle(6000)).toBeGreaterThan(knockBurnAngle(2000));
  });
  it('seeded RNG is reproducible, Box-Muller has unit variance', () => {
    const a = makeRng(5);
    const b = makeRng(5);
    for (let k = 0; k < 10; k++) expect(a()).toBe(b());
    const r = makeRng(11);
    let s = 0;
    let s2 = 0;
    const n = 20000;
    for (let k = 0; k < n; k++) {
      const g = gaussian(r);
      s += g;
      s2 += g * g;
    }
    expect(Math.abs(s / n)).toBeLessThan(0.03);
    expect(s2 / n).toBeGreaterThan(0.95);
    expect(s2 / n).toBeLessThan(1.05);
  });
  it('CCV spread grows with residual gas and lean mixture', () => {
    const base = ccvSigma(0.05, 1).dev;
    expect(ccvSigma(0.25, 1).dev).toBeGreaterThan(base);
    expect(ccvSigma(0.05, 1.4).dev).toBeGreaterThan(base);
  });
});

describe('oil system (damage model)', () => {
  it('Vogel fit reproduces ν40 and ν100', () => {
    expect(oilViscosity(64, 10.5, 313.15) / 850 / 1e-6).toBeCloseTo(64, 6);
    expect(oilViscosity(64, 10.5, 373.15) / 850 / 1e-6).toBeCloseTo(10.5, 6);
  });
  it('pressure rises with speed, falls with temperature, capped by the relief valve', () => {
    const L = DEFAULT_LIMITS;
    expect(oilPressure(L, 2000, 373)).toBeLessThan(oilPressure(L, 3000, 373));
    expect(oilPressure(L, 3000, 413)).toBeLessThan(oilPressure(L, 3000, 373));
    expect(oilPressure(L, 7000, 300)).toBe(L.oil.reliefPressure);
  });
});

describe('ECU boost and knock control', () => {
  const sensors = (over: Partial<EcuSensors> = {}): EcuSensors => ({
    rpm: 4000,
    map: 150,
    baro: 100,
    iat: 30,
    clt: 90,
    tps: 100,
    pedal: 100,
    mafVolt: mafVoltage(300),
    lambda: 0.85,
    vbat: 14,
    speed: 0,
    launchSwitch: false,
    clutchSwitch: false,
    ...over,
  });
  const cfg = () => defaultEcuConfig(ecuEngineData(turboEngine()));
  it('turbo engine gets the 3-bar axis and boost control', () => {
    const c = cfg();
    expect(c.engine.boosted).toBe(true);
    expect(Math.max(...c.tables.ve.y!.values)).toBeGreaterThanOrEqual(250);
    expect(c.boost.enabled).toBe(true);
  });
  it('wastegate duty rises when boost is below target (integral action)', () => {
    const ecu = new StandaloneEcu(cfg());
    const a = ecu.update(sensors({ map: 150 }), 0.03).boost!.wgDuty;
    let b = a;
    for (let k = 0; k < 20; k++) b = ecu.update(sensors({ map: 150 }), 0.03).boost!.wgDuty;
    expect(b).toBeGreaterThan(a);
  });
  it('overboost cuts the fuel', () => {
    const ecu = new StandaloneEcu(cfg());
    const o = ecu.update(sensors({ map: 300 }), 0.03);
    expect(o.info.overboost).toBe(true);
    expect(o.pw.every((p) => p === 0)).toBe(true);
  });
  it('knock above the threshold retards only that cylinder, then recovers', () => {
    const c = cfg();
    const ecu = new StandaloneEcu(c);
    const o1 = ecu.update(sensors({ map: 180, knock: [0.1, 2, 0.1, 0.1] }), 0.03);
    expect(o1.info.knockRetard[1]).toBeCloseTo(-c.knock.retardStep, 9);
    expect(o1.info.knockRetard[0]).toBe(0);
    expect(o1.spark[1]).toBeLessThan(o1.spark[0]);
    const o2 = ecu.update(sensors({ map: 180, knock: [0.1, 0.1, 0.1, 0.1] }), 0.5);
    expect(o2.info.knockRetard[1]).toBeGreaterThan(o1.info.knockRetard[1]);
  });
  it('anti-lag: late spark, open throttle, wastegate shut with the pedal released', () => {
    const c = cfg();
    c.antiLag.enabled = true;
    const o = new StandaloneEcu(c).update(sensors({ pedal: 0, tps: 0, map: 90 }), 0.03);
    expect(o.info.antiLag).toBe(true);
    expect(o.spark[0]).toBe(c.antiLag.spark);
    expect(o.throttle).toBeGreaterThanOrEqual(c.antiLag.throttle / 100);
    expect(o.boost!.wgDuty).toBe(1);
  });
});

describe('damage on the dyno', () => {
  it('heavy knock at high boost destroys parts; the damage carries over to the next run until reset', async () => {
    const { defaultDynoConfig, runDynoTest } = await import('../dyno/dynoSim');
    const { defaultOperatingPoint, DEFAULT_SETTINGS } = await import('../engine/config');
    const cfg = turboEngine();
    const d = defaultDynoConfig();
    d.test.mode = 'steady';
    d.test.steadyPoints = [3000];
    d.test.settleTime = 0.6;
    d.test.measureTime = 0.2;
    d.test.lambda = 0.85;
    d.test.boostTarget = 220;
    d.spark = { rpm: [1000, 8000], advance: [28, 28] };
    // the bench knock control protects the engine: with it, no knock failure
    const guarded = runDynoTest(cfg, d, defaultOperatingPoint(), DEFAULT_SETTINGS, undefined, undefined, null);
    expect(guarded.damage!.failures.length).toBe(0);
    expect(Math.max(...guarded.samples.kr1.filter(Number.isFinite))).toBeGreaterThan(2);
    // without knock control the engine knocks itself to pieces
    d.benchKnock = { ...d.benchKnock!, enabled: false };
    const r = runDynoTest(cfg, d, defaultOperatingPoint(), DEFAULT_SETTINGS);
    expect(r.damage).not.toBeNull();
    const f = r.damage!.failures;
    expect(f.length).toBeGreaterThan(0);
    expect(f.some((x) => x.component === 'headGasket' || x.component === 'ringland' || x.component === 'piston')).toBe(true);
    expect(r.damage!.leaks.some((a) => a > 0)).toBe(true);
    // second run with the damaged engine: leaking cylinders → less boost and torque at a safe spark
    d.spark = { rpm: [1000, 8000], advance: [10, 10] };
    const healthy = runDynoTest(cfg, d, defaultOperatingPoint(), DEFAULT_SETTINGS, undefined, undefined, null);
    const damaged = runDynoTest(cfg, d, defaultOperatingPoint(), DEFAULT_SETTINGS, undefined, undefined, r.damage);
    expect(damaged.points[0].torqueTrue).toBeLessThan(healthy.points[0].torqueTrue * 0.97);
    expect(damaged.damage!.failures.length).toBeGreaterThanOrEqual(f.length);
  }, 400000);
});
