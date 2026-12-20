import { describe, expect, it } from 'vitest';
import { defaultEngine, defaultOperatingPoint } from '../engine/config';
import { EngineSim, N2O_DECOMP, probeH, probeReading, type AuxInjection, type EngineResult } from '../engine/engineSim';
import { defaultDynoConfig, N2O_PER_PS, runDynoTest } from '../dyno/dynoSim';
import { defaultRoad, ROAD_PRESETS, RoadVehicle, TIMESLIP_MARKS, tyreGripFactor } from '../dyno/road';
import { DEFAULT_VEHICLE } from '../dyno/vehicle';
import { N2O_P_REF, N2oBottle, n2oLatentHeat, n2oVapourPressure } from '../dyno/nitrous';

/*
 * Exhaust-gas thermocouple, water / water–methanol / nitrous injection, drag strip and
 * top-speed run.
 */

describe('EGT thermocouple', () => {
  it('heat-transfer coefficient rises with the mass flux (Churchill–Bernstein)', () => {
    const h1 = probeH(5, 1100);
    const h2 = probeH(50, 1100);
    expect(h1).toBeGreaterThan(50);
    expect(h2).toBeGreaterThan(h1 * 2);
    expect(h2).toBeLessThan(h1 * 4); // ≈ √G for the laminar boundary layer
  });

  it('reads the gas temperature without wall radiation, lower with a colder wall', () => {
    expect(probeReading(1200, 400, 1200)).toBeCloseTo(1200, 3);
    const r = probeReading(1200, 400, 700);
    expect(r).toBeLessThan(1200);
    expect(r).toBeGreaterThan(1000);
    // balance h·(T_gas − T_tc) = ε·σ·(T_tc⁴ − T_wall⁴)
    expect(400 * (1200 - r)).toBeCloseTo(0.8 * 5.670374e-8 * (r ** 4 - 700 ** 4), 0);
    // more convection: closer to the gas
    expect(probeReading(1200, 1500, 700)).toBeGreaterThan(r);
  });
});

describe('water, water–methanol and nitrous injection', () => {
  const cfg = defaultEngine();
  const op = { ...defaultOperatingPoint(), rpm: 4000, throttle: 1 };
  const run = (a: AuxInjection | null): EngineResult => {
    const sim = new EngineSim(cfg, op);
    sim.setAux(a);
    return sim.runToSteadyState(true);
  };
  const base = run(null);
  const water = run({ water: 0.3, methanol: 0, n2o: 0, n2oWet: true });
  const wmi = run({ water: 0.15, methanol: 0.15, n2o: 0, n2oWet: true });
  const n2o = run({ water: 0, methanol: 0, n2o: 1 / 60, n2oWet: true });
  const dry = run({ water: 0, methanol: 0, n2o: 1 / 60, n2oWet: false });

  it('energy and mass balances stay closed', () => {
    for (const r of [water, wmi, n2o, dry]) {
      expect(Math.abs(r.energyClosure)).toBeLessThan(1e-3);
      expect(Math.abs(r.massClosure)).toBeLessThan(1e-2);
    }
  });

  it('water cools the charge and the end gas: less knock tendency, λ unchanged', () => {
    expect(water.T_IVC).toBeLessThan(base.T_IVC - 10);
    expect(water.TuMax).toBeLessThan(base.TuMax - 30);
    expect(water.cylinders[0].knockIntegral).toBeLessThan(base.cylinders[0].knockIntegral * 0.85);
    expect(water.lambdaTrapped).toBeCloseTo(base.lambdaTrapped, 1);
    // the injected mass per cycle follows the fuel
    expect(water.aux!.water / base.mFuel).toBeGreaterThan(0.25);
    expect(water.aux!.water / base.mFuel).toBeLessThan(0.35);
    // no miracle: a few % at most without using the knock margin
    expect(water.torque / base.torque).toBeLessThan(1.06);
  });

  it('methanol burns along (richer) and raises the octane index', () => {
    expect(wmi.lambdaTrapped).toBeLessThan(base.lambdaTrapped - 0.02);
    expect(wmi.cylinders[0].octaneIndex).toBeGreaterThan(base.cylinders[0].octaneIndex + 2);
  });

  it('nitrous: oxygen plus decomposition heat → much more torque, wet keeps λ, dry goes lean', () => {
    expect(n2o.torque / base.torque).toBeGreaterThan(1.15);
    expect(Math.abs(n2o.lambdaTrapped / base.lambdaTrapped - 1)).toBeLessThan(0.03);
    expect(dry.lambdaTrapped).toBeGreaterThan(base.lambdaTrapped * 1.1);
    expect(n2o.aux!.n2oFuel).toBeGreaterThan(0);
    expect(dry.aux!.n2oFuel).toBe(0);
    // decomposition heat released ≈ injected N2O × 1.86 MJ/kg
    expect(n2o.aux!.qN2O / (n2o.aux!.n2o * N2O_DECOMP)).toBeGreaterThan(0.9);
    expect(n2o.aux!.qN2O / (n2o.aux!.n2o * N2O_DECOMP)).toBeLessThan(1.1);
    // the valve tracer does not count the N2O as air; the N2O gas displaces some air
    // (≈ 16 % of the inducted moles here), partly offset by its evaporative cooling
    expect(n2o.cylinders[0].air / base.cylinders[0].air).toBeGreaterThan(0.8);
    expect(n2o.cylinders[0].air / base.cylinders[0].air).toBeLessThan(1);
  });

  it('on the dyno nitrous is armed only at full throttle above the set speed', { timeout: 300_000 }, () => {
    const steady = (n2oRpm: number) => {
      const d = defaultDynoConfig();
      d.test.mode = 'steady';
      d.test.steadyPoints = [4000];
      d.test.throttle = 1;
      d.test.settleTime = 0.5;
      d.test.measureTime = 0.2;
      d.damage = false;
      d.play = { enabled: true, fuel: 0, boost: 0, spark: 0, water: 0, wmi: 0, n2o: 50, n2oRpm };
      return runDynoTest(cfg, d, defaultOperatingPoint());
    };
    const on = steady(3000);
    const off = steady(6000);
    const last = (a: number[]) => a[a.length - 1];
    // nominal jet at 900 psi; the heated bottle (≈ 63 bar) cools a little during the shot
    expect(last(on.samples.n2oFlow) / (50 * N2O_PER_PS * 60)).toBeGreaterThan(0.95);
    expect(last(on.samples.n2oFlow) / (50 * N2O_PER_PS * 60)).toBeLessThan(1.03);
    expect(last(on.samples.n2oBottle)).toBeLessThan(4.5);
    expect(last(on.samples.n2oPressure)).toBeGreaterThan(55);
    expect(last(on.samples.n2oUsed)).toBeGreaterThan(0);
    expect(last(off.samples.n2oFlow)).toBe(0);
    expect(last(on.samples.torqueTrue)).toBeGreaterThan(last(off.samples.torqueTrue) * 1.05);
  });
});

describe('using the knock margin (bench knock control advances)', () => {
  it('advances beyond the spark table only while knock-free and before MBT', { timeout: 300_000 }, () => {
    const cfg = defaultEngine();
    const run = (knockAdv: number, throttle: number) => {
      const d = defaultDynoConfig();
      d.test.mode = 'steady';
      d.test.steadyPoints = [3000];
      d.test.throttle = throttle;
      d.test.settleTime = 4;
      d.test.measureTime = 0.3;
      d.damage = false;
      d.play = { enabled: true, fuel: 0, boost: 0, spark: 0, knockAdv };
      return runDynoTest(cfg, d, defaultOperatingPoint());
    };
    const last = (a: number[]) => a[a.length - 1];
    // part load, knock-free: advance (or hold at MBT), never retard
    const base = run(0, 0.35);
    const adv = run(10, 0.35);
    expect(last(base.samples.kr1)).toBe(0);
    expect(last(adv.samples.kr1)).toBeLessThanOrEqual(0);
    expect(last(adv.samples.kr1)).toBeGreaterThanOrEqual(-10);
    expect(last(adv.samples.spark)).toBeGreaterThanOrEqual(last(base.samples.spark));
    expect(last(adv.samples.torqueTrue)).toBeGreaterThan(last(base.samples.torqueTrue) * 0.99);
    // full load at the knock limit: stays at the knock limit, not beyond
    const wot = run(10, 1);
    expect(last(wot.samples.kr1)).toBeGreaterThan(-3);
  });
});

describe('drag strip and top speed (vehicle model, constant torque)', () => {
  const drive = (road: ReturnType<typeof defaultRoad>, T: number, tMax: number) => {
    const rv = new RoadVehicle(road, { ...DEFAULT_VEHICLE }, 0.15, 7000, 1.2);
    let rpm = 1500;
    let done = false;
    for (let t = 0; t < tMax && !done; t += 0.005) {
      const c = rv.step(0.005, T * c0(rv), rpm);
      rpm = c.rpm;
      done = c.finished;
    }
    return { rv, done, s: rv.summary(1, 745) };
  };
  // engine torque follows the pedal
  const c0 = (rv: RoadVehicle) => rv.pedal;

  it('timeslip marks in order, interpolated distance times', () => {
    const p = ROAD_PRESETS.find((x) => x.id === 'drag4')!;
    const { done, s } = drive({ ...defaultRoad(), ...p.road }, 250, 60);
    expect(done).toBe(true);
    const ts = s.timeslip;
    expect(ts.map((x) => x.dist)).toEqual(TIMESLIP_MARKS.map((m) => m.dist));
    for (let k = 1; k < 5; k++) expect(ts[k].t).toBeGreaterThan(ts[k - 1].t);
    expect(ts[4].t).toBeCloseTo(s.quarterMile!, 1);
    expect(Number.isFinite(ts[5].t)).toBe(false);
  });

  it('top-speed run stops when the speed no longer rises', () => {
    const p = ROAD_PRESETS.find((x) => x.id === 'vmax')!;
    const { done, s } = drive({ ...defaultRoad(), ...p.road }, 250, 400);
    expect(done).toBe(true);
    const v = s.vmaxRun!;
    expect(v).toBeTruthy();
    expect(v.v).toBeGreaterThan(120);
    expect(v.vEq).toBeGreaterThanOrEqual(v.v - 5);
    expect(['drag', 'rpm']).toContain(v.limit);
  });
});

describe('nitrous bottle', () => {
  it('vapour pressure and latent heat of N2O', () => {
    // NIST: 50.6 bar at 20 °C, 63.5 bar at 29 °C (≈ 920 psi)
    expect(n2oVapourPressure(293.15) / 1e5).toBeCloseTo(50.5, 0);
    expect(n2oVapourPressure(302.15) / 1e5).toBeGreaterThan(61);
    expect(n2oVapourPressure(302.15) / 1e5).toBeLessThan(65);
    expect(n2oLatentHeat(184.7)).toBeCloseTo(376e3, -3);
    expect(n2oLatentHeat(293.15) / 1e3).toBeGreaterThan(150);
    expect(n2oLatentHeat(293.15) / 1e3).toBeLessThan(200);
  });

  it('the jet flows its nominal rate at 900 psi, √Δp otherwise', () => {
    const b = new N2oBottle(4.5, 300);
    const T900 = (() => {
      let lo = 290;
      let hi = 309;
      for (let i = 0; i < 60; i++) {
        const m = (lo + hi) / 2;
        if (n2oVapourPressure(m) > N2O_P_REF) hi = m;
        else lo = m;
      }
      return lo;
    })();
    b.T = T900;
    expect(b.flow(0.04, 1e5)).toBeCloseTo(0.04, 3);
    b.T = 293.15;
    expect(b.flow(0.04, 1e5) / 0.04).toBeCloseTo(Math.sqrt((n2oVapourPressure(293.15) - 1e5) / (N2O_P_REF - 1e5)), 6);
  });

  it('a pass cools the bottle and drops the pressure; the heater recovers it; empty ends the shot', () => {
    const b = new N2oBottle(4.5, 302.15);
    const p0 = b.pressure;
    // 10 s at 100 PS (2.2 kg/min) without heater
    for (let t = 0; t < 10; t += 0.05) b.step(b.flow(2.2 / 60, 1e5) * 0.05, 0.05, 293.15, false);
    expect(b.m).toBeLessThan(4.5 - 0.3);
    expect(b.pressure).toBeLessThan(p0 - 3e5);
    const pLow = b.pressure;
    for (let t = 0; t < 300; t += 1) b.step(0, 1, 293.15, true);
    expect(b.pressure).toBeGreaterThan(pLow + 2e5);
    // drain to the end of the liquid
    for (let k = 0; k < 100000 && !b.empty; k++) b.step(b.flow(2.2 / 60, 1e5) * 0.05, 0.05, 293.15, true);
    expect(b.empty).toBe(true);
    expect(b.flow(2.2 / 60, 1e5)).toBe(0);
    expect(b.m).toBeCloseTo(0.04 * 4.5, 1);
  });
});

describe('tyres: temperature, grip, wheelspin', () => {
  it('grip peaks in the working window; cold slicks lose much more than street tyres', () => {
    expect(tyreGripFactor('slick', 373.15)).toBeCloseTo(1, 9);
    expect(tyreGripFactor('slick', 298.15)).toBeCloseTo(0.6, 2);
    expect(tyreGripFactor('street', 298.15)).toBeGreaterThan(0.9);
    expect(tyreGripFactor('sport', 400)).toBeLessThan(1);
  });

  const launch = (tc: boolean, warm: boolean, T = 600) => {
    const p = ROAD_PRESETS.find((x) => x.id === 'drag8')!;
    const road = { ...defaultRoad(), ...p.road, tractionControl: tc, tyreWarm: warm };
    const rv = new RoadVehicle(road, { ...DEFAULT_VEHICLE }, 0.15, 7000, 1.2, 293.15);
    let rpm = 3000;
    let spun = false;
    for (let t = 0; t < 30; t += 0.005) {
      const c = rv.step(0.005, T * rv.pedal, rpm);
      rpm = c.rpm;
      spun ||= rv.wheelspin;
      if (c.finished) break;
    }
    return { rv, spun, s: rv.summary(1, 745) };
  };

  it('without traction control the wheels spin: slower 60 ft, hotter tyres', () => {
    const on = launch(true, true);
    const off = launch(false, true);
    expect(on.spun).toBe(false);
    expect(off.spun).toBe(true);
    expect(off.s.timeslip[0].t).toBeGreaterThan(on.s.timeslip[0].t + 0.05);
    expect(off.s.tyreTmax!).toBeGreaterThan(on.s.tyreTmax!);
  });

  it('cold tyres start at ambient, warm up and give less grip at first', () => {
    const cold = launch(true, false);
    const warm = launch(true, true);
    expect(cold.s.tyreTmax!).toBeGreaterThan(20);
    expect(cold.rv.tyreT).toBeGreaterThan(293.15);
    expect(cold.s.timeslip[0].t).toBeGreaterThan(warm.s.timeslip[0].t);
  });
});
