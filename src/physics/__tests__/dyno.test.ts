import { describe, expect, it } from 'vitest';
import { correctionFactor, dryPressure } from '../dyno/correction';
import { brakeCapacity, DEFAULT_EDDY_BRAKE, EddyBrake } from '../dyno/brake';
import { DEFAULT_SPEED_CONTROLLER, SpeedController } from '../dyno/controller';
import { DEFAULT_THERMAL, ThermalModel } from '../dyno/thermal';
import { DEFAULT_VEHICLE, drivetrainEfficiency, rollingResistanceOnRoller, slipFromForce, totalRatio } from '../dyno/vehicle';
import { defaultDynoConfig, runDynoTest } from '../dyno/dynoSim';
import { defaultEngine, defaultOperatingPoint, DEFAULT_SETTINGS } from '../engine/config';

const si = (p: number, T: number, rh = 0) => ({ p, T, rh, ignition: 'si' as const });

describe('power correction', () => {
  it('is 1 at the reference conditions of each standard', () => {
    expect(correctionFactor('DIN70020', si(101300, 293)).cf).toBeCloseTo(1, 12);
    expect(correctionFactor('EWG80/1269', si(99000, 298)).cf).toBeCloseTo(1, 12);
    expect(correctionFactor('SAEJ1349', si(99000, 298)).cf).toBeCloseTo(1, 12);
    expect(correctionFactor('none', si(80000, 320)).cf).toBe(1);
  });

  it('matches hand-calculated values', () => {
    // DIN: 1013/950 · √(303/293) = 1.066316 · 1.016922
    expect(correctionFactor('DIN70020', si(95000, 303)).cf).toBeCloseTo(1.08436, 4);
    // EWG SI: (99/90)^1.2 · (308/298)^0.6 = 1.121170 · 1.020001
    const ewg = correctionFactor('EWG80/1269', si(90000, 308));
    expect(ewg.cf).toBeCloseTo(1.14359, 4);
    expect(ewg.valid).toBe(false); // > 1.07
    // SAE SI: 1.18 · 99/90 · √(308/298) − 0.18
    expect(correctionFactor('SAEJ1349', si(90000, 308)).cf).toBeCloseTo(1.139605, 4);
  });

  it('uses the dry pressure (EWG/SAE) but the total pressure (DIN)', () => {
    const pd = dryPressure(100000, 298.15, 0.5);
    expect(pd).toBeLessThan(100000);
    expect(100000 - pd).toBeCloseTo(0.5 * 3162, -1); // p_sat(25 °C) ≈ 3.16 kPa (Magnus)
    expect(correctionFactor('EWG80/1269', si(100000, 298, 0.5)).cf).toBeGreaterThan(correctionFactor('EWG80/1269', si(100000, 298, 0)).cf);
    expect(correctionFactor('DIN70020', si(100000, 298, 0.5)).cf).toBeCloseTo(correctionFactor('DIN70020', si(100000, 298, 0)).cf, 12);
  });

  it('raises the factor for thin and hot air', () => {
    for (const std of ['DIN70020', 'EWG80/1269', 'SAEJ1349'] as const) {
      expect(correctionFactor(std, si(95000, 298)).cf).toBeGreaterThan(correctionFactor(std, si(100000, 298)).cf);
      expect(correctionFactor(std, si(99000, 308)).cf).toBeGreaterThan(correctionFactor(std, si(99000, 293)).cf);
    }
  });

  it('diesel: f_m limited to 0.2…1.2', () => {
    const lo = correctionFactor('EWG80/1269', { p: 95000, T: 303, rh: 0, ignition: 'ci', q: 10, r: 1 });
    const hi = correctionFactor('EWG80/1269', { p: 95000, T: 303, rh: 0, ignition: 'ci', q: 200, r: 1 });
    const fa = (99 / 95) * Math.pow(303 / 298, 0.7);
    expect(lo.cf).toBeCloseTo(Math.pow(fa, 0.2), 10);
    expect(hi.cf).toBeCloseTo(Math.pow(fa, 1.2), 10);
  });
});

describe('eddy-current brake', () => {
  const b = DEFAULT_EDDY_BRAKE;
  it('rises with speed, saturates and follows the power hyperbola', () => {
    const w = (n: number) => (n * Math.PI) / 30;
    expect(brakeCapacity(b, w(300))).toBeLessThan(brakeCapacity(b, w(1500)));
    expect(brakeCapacity(b, w(2500))).toBeGreaterThan(0.9 * b.Tsat);
    expect(brakeCapacity(b, w(8000)) * w(8000)).toBeCloseTo(b.Pmax, 3);
  });

  it('field lag reaches 63 % after τ', () => {
    const br = new EddyBrake(b);
    for (let k = 0; k < 100; k++) br.step(1, 300, b.tau / 100);
    expect(br.u).toBeCloseTo(1 - Math.exp(-1), 6);
  });
});

describe('speed controller (symmetric optimum)', () => {
  // ideal plant J·dω/dt = T_engine − T_brake with the brake field lag
  function simulate(setpoint: (t: number) => [number, number], Te: (w: number) => number, tEnd: number) {
    const J = 0.4;
    const br = new EddyBrake(DEFAULT_EDDY_BRAKE);
    const c = new SpeedController(DEFAULT_SPEED_CONTROLLER, J, DEFAULT_EDDY_BRAKE.tau);
    let w = setpoint(0)[0];
    c.reset(Te(w));
    br.u = br.command(Te(w), w);
    const h = 0.001;
    const err: number[] = [];
    for (let t = 0; t < tEnd; t += h) {
      const [ws, as] = setpoint(t);
      const Tb = br.step(br.command(c.update(ws, w, as, 750, h), w), w, h);
      w += (h * (Te(w) - Tb)) / J;
      err.push(ws - w);
    }
    return { err, ki: c.ki };
  }

  it('holds a constant speed against a torque step without steady error', () => {
    const { err } = simulate(() => [314, 0], (w) => 150 + (w > 0 ? 30 : 0), 4);
    expect(Math.abs(err[err.length - 1])).toBeLessThan(0.05);
  });

  it('tracks a ramp; constant error only from the torque rise of the engine (= Ṫ_e / K_i)', () => {
    const rate = (500 * Math.PI) / 30;
    // constant engine torque: type-2 loop, no error on the ramp apart from the field lag
    // acting on the rising excitation along the power hyperbola (< 1 1/min)
    const flat = simulate((t) => [314 + rate * t, rate], () => 150, 6).err;
    expect(Math.abs(flat[flat.length - 1])).toBeLessThan(0.1);
    // torque rising with speed acts as a ramp disturbance: e_ss = (dT/dω · α) / K_i
    const { err, ki } = simulate((t) => [314 + rate * t, rate], (w) => 120 + 0.3 * w, 6);
    // the shaft runs AHEAD of the set point (negative error); tolerance covers the field-lag share
    expect(err[err.length - 1]).toBeCloseTo(-(0.3 * rate) / ki, 1);
  });
});

describe('vehicle on the roller', () => {
  it('ratio, efficiency, drum rolling resistance', () => {
    expect(totalRatio(DEFAULT_VEHICLE)).toBeCloseTo(DEFAULT_VEHICLE.gears[DEFAULT_VEHICLE.gear - 1] * DEFAULT_VEHICLE.finalDrive, 12);
    expect(drivetrainEfficiency(DEFAULT_VEHICLE)).toBeCloseTo(0.985 ** 2, 12);
    // ISO 28580: f_drum = f_flat · √(1 + r/R)
    expect(rollingResistanceOnRoller(DEFAULT_VEHICLE, 0.25)).toBeCloseTo(0.01 * Math.sqrt(1 + 0.305 / 0.25), 12);
  });
  it('slip is linear in the force and saturates at μ·Fz', () => {
    const Fz = 7000;
    expect(slipFromForce(DEFAULT_VEHICLE, 1000, Fz)).toBeCloseTo(1000 / (DEFAULT_VEHICLE.slipStiffness * Fz), 12);
    expect(slipFromForce(DEFAULT_VEHICLE, 2 * DEFAULT_VEHICLE.mu * Fz, Fz)).toBe(0.3);
  });
});

describe('thermal model', () => {
  it('conditioning unit holds the coolant set point and the energy balance closes', () => {
    const m = new ThermalModel({ ...DEFAULT_THERMAL, initCoolant: 340, initOil: 350 });
    const E0 = m.storedEnergy();
    for (let t = 0; t < 1200; t += 0.05) m.step(0.05, 30e3, 6e3, { kind: 'dyno' });
    expect(m.s.Tc).toBeCloseTo(DEFAULT_THERMAL.coolantSetpoint, 0);
    expect(m.s.To).toBeGreaterThan(m.s.Tc);
    const dE = m.storedEnergy() - E0;
    expect(Math.abs(m.energyIn - m.energyOut - dE) / m.energyIn).toBeLessThan(1e-9);
  });
  it('vehicle radiator: closed thermostat when cold', () => {
    const m = new ThermalModel({ ...DEFAULT_THERMAL, initCoolant: 330, initOil: 330 });
    m.step(1, 10e3, 2e3, { kind: 'vehicle', airSpeed: 20, Tamb: 293 });
    expect(m.s.opening).toBe(0);
    expect(m.s.qReject).toBe(0);
  });
});

describe('dyno simulation (engine coupled)', () => {
  const cfg = defaultEngine();
  const op = defaultOperatingPoint();

  it('engine dyno, steady point: load cell torque = engine torque', () => {
    const d = defaultDynoConfig();
    d.test = { ...d.test, mode: 'steady', steadyPoints: [4000], settleTime: 0.8, measureTime: 0.3 };
    const r = runDynoTest(cfg, d, op, DEFAULT_SETTINGS);
    expect(r.points.length).toBe(1);
    const p = r.points[0];
    expect(Math.abs(p.rpm - 4000)).toBeLessThan(10);
    expect(Math.abs(p.torque / p.torqueTrue - 1)).toBeLessThan(0.005);
  }, 400000);

  it('engine dyno, ramp: energy closes; without engine-inertia compensation the torque is low by J_e·α', () => {
    const d = defaultDynoConfig();
    d.test = { ...d.test, mode: 'ramp', startRpm: 3000, endRpm: 3800, rampRate: 600 };
    const r = runDynoTest(cfg, d, op, DEFAULT_SETTINGS);
    expect(Math.abs(r.energyClosure)).toBeLessThan(1e-3);
    const S = r.samples;
    const Je = cfg.masses.crankJ + cfg.masses.flywheelJ;
    let n = 0;
    let sum = 0;
    for (let k = 0; k < S.t.length; k++) {
      if (S.phase[k] !== 1) continue;
      const deficit = S.torqueTrue[k] - S.torqueMeas[k];
      const expected = (Je * S.alpha[k] * Math.PI) / 30;
      sum += deficit - expected;
      n++;
    }
    expect(n).toBeGreaterThan(5);
    expect(Math.abs(sum / n)).toBeLessThan(1.5); // Nm, mean over the ramp
  }, 180000);

  it('chassis dyno: energy closes, engine power estimate (wheel + drag) is biased low', () => {
    const d = defaultDynoConfig();
    d.type = 'chassis';
    d.test = { ...d.test, mode: 'ramp', startRpm: 3000, endRpm: 3600, rampRate: 300, coastDown: true, coastDownEnd: 70 };
    const r = runDynoTest(cfg, d, op, DEFAULT_SETTINGS);
    expect(Math.abs(r.energyClosure)).toBeLessThan(5e-3);
    expect(r.coast).not.toBeNull();
    const mid = r.points[Math.floor(r.points.length / 2)];
    expect(mid.wheelPower).toBeLessThan(mid.power);
    expect(mid.power).toBeLessThan(mid.powerTrue);
    expect(mid.power / mid.powerTrue).toBeGreaterThan(0.85);
  }, 240000);
});
