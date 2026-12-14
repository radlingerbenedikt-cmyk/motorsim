import { describe, expect, it } from 'vitest';
import {
  addValue,
  copySel,
  interpolateSel,
  lookup,
  lookupCells,
  makeTable1D,
  makeTable2D,
  pasteAt,
  resampleTable,
  scalePercent,
  setValue,
  smoothSel,
  validateTable,
} from '../ecu/tables';
import { DEFAULT_INJECTOR, injectedMass, injectorDeadTime, injectorDeltaP, injectorMassFlow } from '../engine/injector';
import { filmEvaporation, filmParameters } from '../engine/fuelFilm';
import { lag, mafFlowFromVoltage, mafVoltage } from '../ecu/sensors';
import { defaultEcuConfig, ecuEngineData, normalizeEcu, type EcuConfig } from '../ecu/config';
import { R_AIR, StandaloneEcu, type EcuSensors } from '../ecu/standalone';
import { defaultEngine } from '../engine/config';
import { buildFuel, FUELS } from '../thermo/fuels';
import { makeThermoContext } from '../thermo/mixture';
import { sampleLambda } from '../combustion/products';
import { N2, O2, CO2, H2O, FUEL, NSPEC as NS } from '../thermo/species';

const opt = { min: -1000, max: 1000, decimals: 2, help: '' };

describe('ECU tables', () => {
  const t2 = makeTable2D('t', 'T', '-', { source: 'rpm', values: [1000, 2000, 4000] }, { source: 'map', values: [20, 100] }, (x, y) => x / 100 + y, opt);

  it('interpolates bilinearly and holds the edges', () => {
    expect(lookup(t2, { rpm: 1000, map: 20 })).toBeCloseTo(30, 10);
    expect(lookup(t2, { rpm: 3000, map: 60 })).toBeCloseTo(30 + 60, 10);
    // outside the axes: edge value, no extrapolation
    expect(lookup(t2, { rpm: 500, map: 10 })).toBeCloseTo(30, 10);
    expect(lookup(t2, { rpm: 9000, map: 200 })).toBeCloseTo(140, 10);
    const t1 = makeTable1D('c', 'C', '-', 'clt', [0, 100], [0, 200], opt);
    expect(lookup(t1, { clt: 25 })).toBeCloseTo(50, 10);
  });

  it('cell weights sum to one and reproduce the lookup', () => {
    const inp = { rpm: 2700, map: 47 };
    const cells = lookupCells(t2, inp);
    expect(cells.reduce((a, c) => a + c.weight, 0)).toBeCloseTo(1, 12);
    expect(cells.reduce((a, c) => a + c.weight * t2.z[c.index], 0)).toBeCloseTo(lookup(t2, inp), 10);
  });

  it('editing operations: set, add, percent, limits', () => {
    const all = { x0: 0, y0: 0, x1: 2, y1: 1 };
    expect(setValue(t2, { x0: 1, y0: 0, x1: 1, y1: 0 }, 5).z[1]).toBe(5);
    expect(addValue(t2, all, 1).z).toEqual(t2.z.map((v) => v + 1));
    expect(scalePercent(t2, all, 10).z[0]).toBeCloseTo(33, 10);
    expect(setValue(t2, all, 5000).z.every((v) => v === 1000)).toBe(true);
    // the source table is not modified
    expect(t2.z[0]).toBe(30);
  });

  it('interpolation reproduces a linear field exactly', () => {
    const lin = makeTable2D('l', 'L', '-', { source: 'rpm', values: [0, 1, 3, 4] }, { source: 'map', values: [0, 2, 5] }, (x, y) => 3 * x + 2 * y, opt);
    const broken = setValue(lin, { x0: 1, y0: 1, x1: 2, y1: 1 }, 0);
    const sel = { x0: 0, y0: 0, x1: 3, y1: 2 };
    for (const mode of ['x', 'y', 'xy'] as const) {
      const fixed = interpolateSel(broken, sel, mode);
      fixed.z.forEach((v, k) => expect(v).toBeCloseTo(lin.z[k], 6));
    }
  });

  it('smoothing keeps a constant field and reduces a spike', () => {
    const c = makeTable2D('c', 'C', '-', { source: 'rpm', values: [1, 2, 3] }, { source: 'map', values: [1, 2, 3] }, () => 7, opt);
    expect(smoothSel(c, { x0: 0, y0: 0, x1: 2, y1: 2 }).z.every((v) => Math.abs(v - 7) < 1e-9)).toBe(true);
    const spike = setValue(c, { x0: 1, y0: 1, x1: 1, y1: 1 }, 23);
    const s = smoothSel(spike, { x0: 1, y0: 1, x1: 1, y1: 1 });
    expect(s.z[4]).toBeCloseTo((4 * 23 + 12 * 7) / 16, 6);
  });

  it('copy / paste round trip (TSV, decimal comma accepted)', () => {
    const sel = { x0: 0, y0: 0, x1: 1, y1: 1 };
    const text = copySel(t2, sel);
    const blank = setValue(t2, { x0: 0, y0: 0, x1: 2, y1: 1 }, 0);
    const back = pasteAt(blank, sel, text);
    expect([back.z[0], back.z[1], back.z[3], back.z[4]]).toEqual([t2.z[0], t2.z[1], t2.z[3], t2.z[4]]);
    expect(pasteAt(blank, { x0: 2, y0: 1, x1: 2, y1: 1 }, '1,5').z[5]).toBe(1.5);
  });

  it('resampling onto new break points keeps the interpolated values', () => {
    const r = resampleTable(t2, [1000, 1500, 2000, 3000, 4000], [20, 60, 100]);
    expect(r.z.length).toBe(15);
    expect(lookup(r, { rpm: 1500, map: 60 })).toBeCloseTo(lookup(t2, { rpm: 1500, map: 60 }), 10);
    expect(validateTable(r)).toBeNull();
  });

  it('validation rejects non-monotonic axes and wrong sizes', () => {
    expect(validateTable({ ...t2, x: { source: 'rpm', values: [1000, 900, 4000] } })).not.toBeNull();
    expect(validateTable({ ...t2, z: t2.z.slice(1) })).not.toBeNull();
  });
});

describe('injector hardware', () => {
  it('flow scales with √Δp; returnless Δp follows the manifold', () => {
    const q3 = injectorMassFlow(DEFAULT_INJECTOR, 3e5, 745);
    expect(q3).toBeCloseTo((250e-6 / 60) * 745, 12);
    expect(injectorMassFlow(DEFAULT_INJECTOR, 4e5, 745) / q3).toBeCloseTo(Math.sqrt(4 / 3), 10);
    expect(injectorDeltaP(DEFAULT_INJECTOR, 30e3, 1e5)).toBe(3e5);
    const rl = { ...DEFAULT_INJECTOR, regulator: 'returnless' as const };
    expect(injectorDeltaP(rl, 30e3, 1e5)).toBeCloseTo(3.7e5, 6);
  });

  it('dead time rises at low battery voltage', () => {
    expect(injectorDeadTime(DEFAULT_INJECTOR, 14, 3e5)).toBeCloseTo(0.83e-3, 9);
    expect(injectorDeadTime(DEFAULT_INJECTOR, 10, 3e5)).toBeGreaterThan(injectorDeadTime(DEFAULT_INJECTOR, 14, 3e5));
    expect(injectorDeadTime(DEFAULT_INJECTOR, 14, 4e5) - injectorDeadTime(DEFAULT_INJECTOR, 14, 3e5)).toBeCloseTo(0.1e-3, 9);
  });

  it('pulse width: below dead time nothing, linear above, static at 100 % duty', () => {
    const period = 0.03;
    const td = injectorDeadTime(DEFAULT_INJECTOR, 14, 3e5);
    expect(injectedMass(DEFAULT_INJECTOR, td * 0.9, period, 14, 50e3, 1e5, 745).mass).toBe(0);
    const a = injectedMass(DEFAULT_INJECTOR, td + 5e-3, period, 14, 50e3, 1e5, 745);
    const b = injectedMass(DEFAULT_INJECTOR, td + 10e-3, period, 14, 50e3, 1e5, 745);
    expect(b.mass / a.mass).toBeCloseTo(2, 6);
    const s = injectedMass(DEFAULT_INJECTOR, 0.05, period, 14, 50e3, 1e5, 745);
    expect(s.static).toBe(true);
    expect(s.duty).toBeCloseTo(1, 6);
  });
});

describe('port wall film (x-τ)', () => {
  it('more deposition and slower evaporation when cold and at high manifold pressure', () => {
    const warm = filmParameters(40e3, 363, 2000);
    const cold = filmParameters(40e3, 283, 2000);
    const wot = filmParameters(100e3, 363, 2000);
    expect(cold.X).toBeGreaterThan(warm.X);
    expect(cold.tau).toBeGreaterThan(warm.tau);
    expect(wot.X).toBeGreaterThan(warm.X);
    expect(wot.tau).toBeGreaterThan(warm.tau);
    expect(warm.liquidLoss).toBeLessThan(0.01);
    expect(cold.liquidLoss).toBeGreaterThan(warm.liquidLoss);
  });

  it('steady state: the film delivers exactly what is deposited (transparent)', () => {
    const { X, tau } = filmParameters(60e3, 363, 3000);
    const period = 0.04;
    const inj = 20e-6;
    let film = 0;
    let out = 0;
    for (let k = 0; k < 2000; k++) {
      film += X * inj;
      const ev = filmEvaporation(film, tau, period);
      film -= ev;
      out = (1 - X) * inj + ev;
    }
    expect(out / inj).toBeCloseTo(1, 6);
  });
});

describe('sensors', () => {
  it('MAF characteristic is invertible and saturates at 5 V', () => {
    for (const q of [3, 20, 150, 400]) expect(mafFlowFromVoltage(mafVoltage(q))).toBeCloseTo(q, 6);
    expect(mafVoltage(5000)).toBe(5);
    expect(mafVoltage(100)).toBeGreaterThan(mafVoltage(50));
  });

  it('first-order lag reaches 63 % after one time constant', () => {
    let y = 0;
    for (let k = 0; k < 1000; k++) y = lag(y, 1, 1e-4, 0.1);
    expect(y).toBeCloseTo(1 - Math.exp(-1), 3);
  });
});

describe('wide-band λ from the atom balance', () => {
  const fuel = buildFuel(FUELS[defaultEngine().fuelId]);
  const ctx = makeThermoContext(fuel);
  const mix = (lambda: number) => {
    const y = new Array(NS).fill(0);
    // dry air by mass
    y[O2] = 0.2314;
    y[N2] = 0.7686;
    y[FUEL] = 1 / (lambda * fuel.afrStoich);
    const s = y.reduce((a, b) => a + b, 0);
    return y.map((v) => v / s);
  };
  it('fresh mixture gives the set λ', () => {
    for (const l of [0.8, 1, 1.25]) expect(sampleLambda(ctx, mix(l))).toBeCloseTo(l, 2);
  });
  it('completely burned lean exhaust keeps the λ', () => {
    // λ = 1.2: burn all fuel to CO2/H2O by hand
    const y = mix(1.2);
    const nF = y[FUEL] / fuel.M;
    const o2 = nF * (fuel.C + fuel.H / 4 - fuel.O / 2);
    const b = [...y];
    b[FUEL] = 0;
    b[O2] -= o2 * 0.032;
    b[CO2] += nF * fuel.C * 0.04401;
    b[H2O] += ((nF * fuel.H) / 2) * 0.018015;
    expect(sampleLambda(ctx, b)).toBeCloseTo(1.2, 2);
  });
});

/* ------------------------------------------------------------------ */
/* ECU functions                                                       */

function sensors(over: Partial<EcuSensors> = {}): EcuSensors {
  return {
    rpm: 3000,
    map: 60,
    baro: 100,
    iat: 25,
    clt: 90,
    tps: 20,
    pedal: 20,
    mafVolt: mafVoltage(60),
    lambda: 1,
    vbat: 14,
    speed: 0,
    launchSwitch: false,
    clutchSwitch: false,
    ...over,
  };
}

const ecuCfg = (): EcuConfig => {
  const c = defaultEcuConfig(ecuEngineData(defaultEngine()));
  c.accel.enabled = false;
  return c;
};

describe('standalone ECU – fuel calculation', () => {
  it('speed-density: m_air = VE·MAP·V/(R·T) and pulse = m_f/(ρQ) + t_d', () => {
    const c = ecuCfg();
    c.closedLoop.enabled = false;
    c.chargeTemp.enabled = false;
    const e = new StandaloneEcu(c);
    const s = sensors();
    const o = e.update(s, 0.04);
    const ve = lookup(c.tables.ve, { rpm: 3000, map: 60 });
    const air = ((ve / 100) * 60e3 * c.engine.cylDisplacement * 1e-6) / (R_AIR * 298.15);
    expect(o.info.airMass).toBeCloseTo(air * 1e6, 6);
    const lt = lookup(c.tables.lambda, { rpm: 3000, map: 60 });
    const warm = lookup(c.tables.warmup, { clt: 90 }) / 100;
    const fuel = (air / (c.engine.afrStoich * lt)) * warm;
    expect(o.info.fuelDesired).toBeCloseTo(fuel * 1e6, 6);
    const q = ((c.injector.flowCcMin * 1e-6) / 60) * c.engine.fuelDensity;
    const td = lookup(c.tables.deadTime, { vbat: 14 }) * 1e-3;
    expect(o.pw[0]).toBeCloseTo(fuel / q + td, 9);
  });

  it('alpha-N uses the barometric pressure, MAF the meter characteristic', () => {
    const c = ecuCfg();
    c.closedLoop.enabled = false;
    c.chargeTemp.enabled = false;
    c.fuelMode = 'alphaN';
    const a = new StandaloneEcu(c).update(sensors({ map: 40 }), 0.04);
    const ve = lookup(c.tables.veAlphaN, { rpm: 3000, tps: 20 });
    const bc = lookup(c.tables.baroCorr, { baro: 100 }) / 100;
    expect(a.info.airMass).toBeCloseTo((((ve / 100) * 100e3 * c.engine.cylDisplacement * 1e-6) / (R_AIR * 298.15)) * bc * 1e6, 6);
    c.fuelMode = 'maf';
    const m = new StandaloneEcu(c).update(sensors(), 0.04);
    const kgh = lookup(c.tables.mafCal, { mafVolt: mafVoltage(60) });
    expect(m.info.airMass).toBeCloseTo((kgh / 3600) * (120 / (3000 * 4)) * 1e6, 6);
    // the default MAF calibration is the true sensor characteristic
    expect(Math.abs(kgh / 60 - 1)).toBeLessThan(0.005);
  });

  it('closed loop drives the injected fuel against a lean λ reading, LTFT learns', () => {
    const c = ecuCfg();
    const e = new StandaloneEcu(c);
    const before = e.update(sensors({ lambda: 1 }), 0.04).info.fuelDesired;
    let o = e.update(sensors({ lambda: 1.1 }), 0.04);
    for (let k = 0; k < 200; k++) o = e.update(sensors({ lambda: 1.1 }), 0.04);
    expect(o.info.closedLoop).toBe(true);
    expect(o.info.stft + o.info.ltft).toBeGreaterThan(9);
    expect(o.info.fuelDesired).toBeGreaterThan(before * 1.09);
    expect(o.info.ltft).toBeGreaterThan(1);
    // full load: open loop
    const w = e.update(sensors({ map: 98, lambda: 1.1 }), 0.04);
    expect(w.info.closedLoop).toBe(false);
  });

  it('closed loop waits for the start delay and the warm engine', () => {
    const c = ecuCfg();
    const e = new StandaloneEcu(c, false);
    e.update(sensors({ rpm: 200 }), 0.3); // cranking
    expect(e.update(sensors(), 0.04).info.closedLoop).toBe(false);
    const cold = new StandaloneEcu(c);
    expect(cold.update(sensors({ clt: 20 }), 0.04).info.closedLoop).toBe(false);
  });

  it('cranking uses the start fuel table and the start spark', () => {
    const c = ecuCfg();
    const o = new StandaloneEcu(c, false).update(sensors({ rpm: 200, clt: 20 }), 0.6);
    expect(o.info.cranking).toBe(true);
    expect(o.info.fuelDesired).toBeCloseTo(lookup(c.tables.crankFuel, { clt: 20 }), 6);
    expect(o.spark[0]).toBe(c.cranking.spark);
  });

  it('acceleration enrichment on a throttle step, decaying afterwards', () => {
    const c = ecuCfg();
    c.accel.enabled = true;
    c.closedLoop.enabled = false;
    const e = new StandaloneEcu(c);
    e.update(sensors({ tps: 10 }), 0.04);
    const step = e.update(sensors({ tps: 60 }), 0.04);
    expect(step.info.accel).toBeGreaterThan(5);
    let o = step;
    for (let k = 0; k < 50; k++) o = e.update(sensors({ tps: 60 }), 0.04);
    expect(o.info.accel).toBeLessThan(step.info.accel * 0.01);
  });

  it('wall-film compensation over-injects on a load step and is transparent in steady state', () => {
    const c = ecuCfg();
    c.accel.wallFilm = true;
    c.closedLoop.enabled = false;
    const e = new StandaloneEcu(c);
    let o = e.update(sensors({ map: 40 }), 0.04);
    for (let k = 0; k < 300; k++) o = e.update(sensors({ map: 40 }), 0.04);
    expect(o.info.fuelInjected / o.info.fuelDesired).toBeCloseTo(1, 4);
    o = e.update(sensors({ map: 90 }), 0.04);
    expect(o.info.fuelInjected).toBeGreaterThan(o.info.fuelDesired * 1.05);
  });

  it('soft limiter cuts a growing share of cylinders, hard limiter all', () => {
    const c = ecuCfg();
    const e = new StandaloneEcu(c);
    const mid = (c.limiter.soft + c.limiter.hard) / 2;
    let cut = 0;
    let total = 0;
    for (let k = 0; k < 40; k++) {
      const o = e.update(sensors({ rpm: mid }), 0.02);
      cut += o.ignite.filter((x) => !x).length;
      total += o.ignite.length;
      expect(o.info.limiter).toBe('weich');
    }
    expect(cut / total).toBeCloseTo(0.5, 1);
    const h = e.update(sensors({ rpm: c.limiter.hard + 10 }), 0.02);
    expect(h.ignite.every((x) => !x)).toBe(true);
    // spark cut leaves the fuel on
    expect(h.pw.every((x) => x > 0)).toBe(true);
    c.limiter.mode = 'fuel';
    const f = new StandaloneEcu(c).update(sensors({ rpm: c.limiter.hard + 10 }), 0.02);
    expect(f.pw.every((x) => x === 0)).toBe(true);
    expect(f.ignite.every((x) => x)).toBe(true);
  });

  it('overrun cut after the delay, resume below the resume speed', () => {
    const c = ecuCfg();
    const e = new StandaloneEcu(c);
    const off = { pedal: 0, tps: 1, map: 25 };
    let o = e.update(sensors({ ...off, rpm: 3000 }), 0.04);
    expect(o.info.overrunCut).toBe(false);
    for (let k = 0; k < 20; k++) o = e.update(sensors({ ...off, rpm: 3000 }), 0.04);
    expect(o.info.overrunCut).toBe(true);
    expect(o.pw.every((x) => x === 0)).toBe(true);
    o = e.update(sensors({ ...off, rpm: c.overrun.rpmResume - 50 }), 0.04);
    expect(o.info.overrunCut).toBe(false);
    expect(o.pw[0]).toBeGreaterThan(0);
  });

  it('idle control opens the throttle and advances the spark below the target', () => {
    const c = ecuCfg();
    const e = new StandaloneEcu(c);
    const target = lookup(c.tables.idleTarget, { clt: 90 });
    const atT = e.update(sensors({ pedal: 0, tps: 2, map: 35, rpm: target }), 0.15);
    const e2 = new StandaloneEcu(c);
    let low = e2.update(sensors({ pedal: 0, tps: 2, map: 35, rpm: target - 200 }), 0.15);
    expect(low.info.sparkIdle).toBeGreaterThan(0);
    expect(low.info.throttleTarget).toBeGreaterThan(atT.info.throttleTarget);
    for (let k = 0; k < 50; k++) low = e2.update(sensors({ pedal: 0, tps: 2, map: 35, rpm: target - 200 }), 0.15);
    // integral part keeps opening up to its limit
    expect(low.info.throttleTarget).toBeGreaterThan(atT.info.throttleTarget + c.idle.iMax * 0.9);
  });

  it('launch control limits at the launch speed while the switch is held', () => {
    const c = ecuCfg();
    c.launch.enabled = true;
    const e = new StandaloneEcu(c);
    const o = e.update(sensors({ rpm: c.launch.rpm + 150, launchSwitch: true, tps: 100, pedal: 100, map: 98 }), 0.02);
    expect(o.info.limiter).toBe('Launch');
    expect(o.info.cut).toBeGreaterThan(0);
    const free = new StandaloneEcu(c).update(sensors({ rpm: c.launch.rpm + 150, tps: 100, pedal: 100, map: 98 }), 0.02);
    expect(free.info.limiter).toBe('aus');
  });

  it('radiator fan with hysteresis', () => {
    const c = ecuCfg();
    const e = new StandaloneEcu(c);
    expect(e.update(sensors({ clt: c.fan.on + 1 }), 0.04).fan).toBe(true);
    expect(e.update(sensors({ clt: (c.fan.on + c.fan.off) / 2 }), 0.04).fan).toBe(true);
    expect(e.update(sensors({ clt: c.fan.off - 1 }), 0.04).fan).toBe(false);
  });

  it('stored calibrations are completed with defaults', () => {
    const n = normalizeEcu({ name: 'alt', closedLoop: { enabled: false } });
    expect(n.name).toBe('alt');
    expect(n.closedLoop.enabled).toBe(false);
    expect(n.closedLoop.kp).toBe(defaultEcuConfig().closedLoop.kp);
    expect(Object.keys(n.tables).length).toBe(Object.keys(defaultEcuConfig().tables).length);
  });
});
