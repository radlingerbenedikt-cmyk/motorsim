import { describe, expect, it } from 'vitest';
import { DynoSim, defaultDynoConfig, runDynoTest, type DynoConfig } from '../dyno/dynoSim';
import { defaultEngine, defaultOperatingPoint } from '../engine/config';
import { cloneEcu, defaultEcuConfig, ecuEngineData } from '../ecu/config';
import { defaultRoad, elevationProfile, RoadVehicle, routeLength, segmentLimit, tractionLimit } from '../dyno/road';
import { DEFAULT_VEHICLE } from '../dyno/vehicle';

/*
 * Road / track simulation (virtual vehicle on the engine dyno) and the "Spielwiese" trims.
 */

const op = defaultOperatingPoint();

function roadDyno(f: (d: DynoConfig) => void = () => {}): DynoConfig {
  const d = defaultDynoConfig();
  d.test.mode = 'road';
  d.damage = true;
  d.test.road = { ...defaultRoad(), name: 'Test', laps: 1, timeLapse: 10, segments: [{ length: 170, grade: 0, vmax: 0 }, { length: 50, grade: 0, vmax: 40 }] };
  d.vehicle = { ...d.vehicle, mu: 1 };
  f(d);
  return d;
}

describe('road vehicle model (without engine)', () => {
  it('route length and elevation profile', () => {
    const r = { ...defaultRoad(), segments: [{ length: 1000, grade: 10, vmax: 0 }, { length: 500, grade: -4, vmax: 0 }] };
    expect(routeLength(r)).toBe(1500);
    const e = elevationProfile(r);
    expect(e.h[1]).toBeCloseTo(1000 * Math.sin(Math.atan(0.1)), 6);
    expect(e.h[2]).toBeCloseTo(e.h[1] - 500 * Math.sin(Math.atan(0.04)), 6);
  });

  it('coasting on the flat: drag and rolling resistance decelerate as F = ½ρc_wAv² + f·m·g', () => {
    const veh = { ...DEFAULT_VEHICLE, dragC0: 0, dragC1: 0 };
    const road = { ...defaultRoad(), pedalMax: 0, segments: [{ length: 1e6, grade: 0, vmax: 0 }] };
    const rv = new RoadVehicle(road, veh, 0.15, 6500, 1.2);
    rv.state = 'shift';
    rv.v = 30;
    // clutch open (shift state), no engine torque: pure coasting for one short step
    const h = 1e-3;
    rv.step(h, 0, 3000);
    const F = 0.5 * 1.2 * road.cdA * 30 * 30 + veh.rollingResistance * veh.mass * 9.80665;
    const mRed = veh.mass + (veh.wheelJ + veh.drivelineJ) / veh.wheelRadius ** 2;
    expect((30 - rv.v) / h).toBeCloseTo(F / mRed, 3);
  });

  it('uphill: the grade force m·g·sin α acts on the vehicle', () => {
    const veh = { ...DEFAULT_VEHICLE, dragC0: 0, dragC1: 0, rollingResistance: 0 };
    const road = { ...defaultRoad(), cdA: 0, pedalMax: 0, segments: [{ length: 1e6, grade: 10, vmax: 0 }] };
    const rv = new RoadVehicle(road, veh, 0.15, 6500, 1.2);
    rv.state = 'shift';
    rv.v = 20;
    rv.step(1e-3, 0, 3000);
    const mRed = veh.mass + (veh.wheelJ + veh.drivelineJ) / veh.wheelRadius ** 2;
    expect((20 - rv.v) / 1e-3).toBeCloseTo((veh.mass * 9.80665 * Math.sin(Math.atan(0.1))) / mRed, 3);
  });
});

describe('tyre grip, corners, gearbox', () => {
  const G = 9.80665;
  it('traction with axle-load shift: rear drive gains, front drive loses, all-wheel = μ·m·g', () => {
    const base = { ...DEFAULT_VEHICLE, mass: 1500, mu: 1.1, drivenAxleShare: 0.5, cgRatio: 0.2 };
    const stat = 1.1 * 1500 * G * 0.5;
    expect(tractionLimit({ ...base, drive: 'rwd' })).toBeCloseTo(stat / (1 - 1.1 * 0.2), 6);
    expect(tractionLimit({ ...base, drive: 'fwd' })).toBeCloseTo(stat / (1 + 1.1 * 0.2), 6);
    expect(tractionLimit({ ...base, drive: 'awd' })).toBeCloseTo(1.1 * 1500 * G, 6);
  });

  it('corner speed v = √(μ·g·R), the tighter of radius and limit wins', () => {
    expect(segmentLimit({ length: 50, grade: 0, vmax: 0, radius: 20 }, 1.2)).toBeCloseTo(Math.sqrt(1.2 * G * 20), 9);
    expect(segmentLimit({ length: 50, grade: 0, vmax: 30, radius: 200 }, 1.2)).toBeCloseTo(30 / 3.6, 9);
    expect(segmentLimit({ length: 50, grade: 0, vmax: 0 }, 1.2)).toBe(Infinity);
  });

  it('braking is limited by the tyre grip μ·g', () => {
    const veh = { ...DEFAULT_VEHICLE, mu: 0.6, dragC0: 0, dragC1: 0, rollingResistance: 0 };
    const road = { ...defaultRoad(), cdA: 0, brakeDecel: 12, segments: [{ length: 30, grade: 0, vmax: 0 }, { length: 1e5, grade: 0, vmax: 20 }] };
    const rv = new RoadVehicle(road, veh, 0.15, 6500, 1.2);
    expect(rv.brakeDecel).toBeCloseTo(0.6 * G, 9);
  });

  it('manual gearbox interrupts the traction during a shift, a powershift does not', () => {
    const veh = { ...DEFAULT_VEHICLE, dragC0: 0, dragC1: 0, rollingResistance: 0 };
    const dv = (powershift: boolean) => {
      const road = { ...defaultRoad(), cdA: 0, powershift, segments: [{ length: 1e6, grade: 0, vmax: 0 }] };
      const rv = new RoadVehicle(road, veh, 0.15, 6500, 1.2);
      rv.state = 'shift';
      rv.gear = 3;
      rv.v = 20;
      rv.step(1e-3, 200, 5000);
      return rv.v - 20;
    };
    expect(dv(false)).toBeCloseTo(0, 9);
    expect(dv(true)).toBeGreaterThan(0);
  });
});

describe('road simulation on the engine dyno', () => {
  it('standing start, shifts up, brakes for the limit, finishes the lap', { timeout: 600_000 }, () => {
    const cfg = defaultEngine();
    const d = roadDyno();
    const r = runDynoTest(cfg, d, op);
    expect(r.aborted).toBe(false);
    const R = r.road!;
    expect(R).toBeTruthy();
    expect(R.laps).toBe(1);
    expect(R.distanceKm).toBeCloseTo(0.22, 2);
    // time lapse: mileage counts 10×
    expect(R.equivKm).toBeCloseTo(R.distanceKm * 10, 6);
    const s = r.samples;
    const run = s.t.map((_, k) => k).filter((k) => s.phase[k] === 1);
    const gears = run.map((k) => s.gear[k]);
    expect(Math.max(...gears)).toBeGreaterThanOrEqual(3);
    expect(R.shifts).toBeGreaterThanOrEqual(2);
    // engine follows the vehicle: outside shifts the speed matches the set point
    const drive = run.filter((k) => s.rpmSet[k] > 0 && Math.abs(s.alpha[k]) < 2000 && s.roadBrake[k] === 0);
    const err = drive.map((k) => Math.abs(s.rpmTrue[k] - s.rpmSet[k]) / s.rpmSet[k]);
    expect(err.reduce((a, b) => a + b, 0) / err.length).toBeLessThan(0.03);
    // also while braking (overrun): the four-quadrant dyno motors the engine
    const braking = run.filter((k) => s.roadBrake[k] > 0 && s.rpmSet[k] > 0);
    expect(braking.length).toBeGreaterThan(0);
    const errB = braking.map((k) => Math.abs(s.rpmTrue[k] - s.rpmSet[k]) / s.rpmSet[k]);
    expect(errB.reduce((a, b) => a + b, 0) / errB.length).toBeLessThan(0.08);
    expect(Math.min(...braking.map((k) => s.torqueMeas[k]))).toBeLessThan(0);
    // braking before the 40 km/h section, the limit is met within it
    expect(Math.max(...run.map((k) => s.roadBrake[k]))).toBe(100);
    const inLimit = run.filter((k) => s.roadPos[k] > 0.18 && s.roadPos[k] < 0.22);
    expect(inLimit.length).toBeGreaterThan(0);
    for (const k of inLimit) expect(s.roadSpeed[k]).toBeLessThan(47);
    expect(R.vmax).toBeGreaterThan(70);
    expect(R.fuelL100).toBeGreaterThan(3);
    expect(R.fuelL100).toBeLessThan(200);
    // ram air (default): the engine bay and the intake air warm up over ambient
    const Ta = op.ambient.T - 273.15;
    const lastK = run[run.length - 1];
    expect(s.bayTemp[lastK]).toBeGreaterThan(Ta + 1);
    expect(s.intakeAir[lastK]).toBeGreaterThan(Ta + 0.2);
    expect(s.intakeAir[lastK]).toBeLessThan(s.bayTemp[lastK]);
  });

  it('without ram air the bench conditioning cools as on the dyno', { timeout: 600_000 }, () => {
    const r = runDynoTest(defaultEngine(), roadDyno((d) => (d.test.road.ramAir = false)), op);
    const s = r.samples;
    expect(r.aborted).toBe(false);
    expect(Math.max(...s.intakeAir)).toBeCloseTo(op.ambient.T - 273.15, 6);
    expect(s.bayTemp.every((x) => Number.isNaN(x))).toBe(true);
  });

  it('fast computation: same lap within 2 % with fewer computed cycles', { timeout: 600_000 }, () => {
    const cfg = defaultEngine();
    const exact = runDynoTest(cfg, roadDyno((d) => (d.test.road.calcSpeed = 0)), op);
    const fast = runDynoTest(cfg, roadDyno((d) => (d.test.road.calcSpeed = 2)), op);
    expect(fast.aborted).toBe(false);
    expect(fast.road!.lapTimes[0]).toBeCloseTo(exact.road!.lapTimes[0], 0);
    expect(Math.abs(fast.road!.lapTimes[0] / exact.road!.lapTimes[0] - 1)).toBeLessThan(0.02);
    expect(Math.abs(fast.road!.fuelL100 / exact.road!.fuelL100 - 1)).toBeLessThan(0.05);
    expect(fast.samples.t.length).toBeLessThan(exact.samples.t.length * 0.8);
  });

  it('runs only on the engine dyno; endless runs only interactively', () => {
    const cfg = defaultEngine();
    expect(() => new DynoSim(cfg, roadDyno((d) => (d.type = 'chassis')), op)).toThrow(/Motorprüfstand/);
    expect(() => runDynoTest(cfg, roadDyno((d) => (d.test.road.laps = 0)), op)).toThrow(/interaktiv/);
  });
});

describe('Spielwiese (fuel / boost / spark trims)', () => {
  function steady(f: (d: DynoConfig) => void) {
    const d = defaultDynoConfig();
    d.test.mode = 'steady';
    d.test.steadyPoints = [3000];
    d.test.settleTime = 1;
    d.test.measureTime = 0.3;
    d.damage = false;
    f(d);
    return d;
  }
  const meanLast = (a: number[]) => a.slice(-5).reduce((x, y) => x + y, 0) / 5;

  it('without ECU: fuel trim on λ, spark offset on the spark table; off = no effect', { timeout: 300_000 }, () => {
    const cfg = defaultEngine();
    const base = runDynoTest(cfg, steady(() => {}), op);
    const off = runDynoTest(cfg, steady((d) => (d.play = { enabled: false, fuel: 20, boost: 0, spark: 5 })), op);
    const on = runDynoTest(cfg, steady((d) => (d.play = { enabled: true, fuel: 20, boost: 0, spark: -5 })), op);
    expect(meanLast(off.samples.lambda)).toBeCloseTo(meanLast(base.samples.lambda), 3);
    expect(meanLast(on.samples.lambda)).toBeCloseTo(meanLast(base.samples.lambda) / 1.2, 1);
    expect(meanLast(on.samples.spark)).toBeCloseTo(meanLast(base.samples.spark) - 5, 3);
  });

  it('with ECU: more fuel enriches, the trim is changed live', { timeout: 300_000 }, () => {
    const cfg = defaultEngine();
    const ecu = cloneEcu(defaultEcuConfig(ecuEngineData(cfg)));
    ecu.closedLoop.enabled = false;
    const d = defaultDynoConfig();
    d.test.mode = 'manual';
    d.test.startRpm = 3000;
    d.test.throttle = 0.6;
    d.ecu.enabled = true;
    d.damage = false;
    const ds = new DynoSim(cfg, d, op, undefined, ecu);
    ds.prepare();
    const run = (n: number) => {
      const out: number[] = [];
      const sp: number[] = [];
      for (let k = 0; k < n; k++) {
        const s = ds.step()!;
        out.push(s.lambda);
        sp.push(s.spark);
      }
      return { lam: meanLast(out), spark: meanLast(sp) };
    };
    const a = run(60);
    ds.control({ play: { enabled: true, fuel: 15, boost: 0, spark: 3 } });
    const b = run(80);
    expect(b.lam).toBeLessThan(a.lam * 0.93);
    expect(b.spark).toBeGreaterThan(a.spark + 2);
    ds.control({ play: { enabled: false, fuel: 15, boost: 0, spark: 3 } });
    const c = run(80);
    expect(c.lam).toBeCloseTo(a.lam, 1);
  });
});
