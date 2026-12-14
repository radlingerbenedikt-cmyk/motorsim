import { describe, expect, it } from 'vitest';
import { defaultDynoConfig, runDynoTest, type DynoConfig } from '../dyno/dynoSim';
import { defaultEngine, defaultOperatingPoint } from '../engine/config';
import { cloneEcu, defaultEcuConfig, ecuEngineData, type EcuConfig } from '../ecu/config';
import { StandaloneEcu, sparkEfficiency, sparkRetardFor, type EcuSensors } from '../ecu/standalone';
import { lookup } from '../ecu/tables';
import { mafVoltage } from '../ecu/sensors';

/*
 * Phase 6: torque-based engine management (OEM Momentenstruktur, Bosch ME7).
 */

const cfg = defaultEngine();
const op = defaultOperatingPoint();
const baseEcu = defaultEcuConfig(ecuEngineData(cfg));

function sensors(over: Partial<EcuSensors> = {}): EcuSensors {
  return { rpm: 3000, map: 60, baro: 100, iat: 25, clt: 90, tps: 20, pedal: 20, mafVolt: mafVoltage(60), lambda: 1, vbat: 14, speed: 0, launchSwitch: false, clutchSwitch: false, ...over };
}

function torqueEcu(f: (e: EcuConfig) => void = () => {}): EcuConfig {
  const e = cloneEcu(baseEcu);
  e.torque.enabled = true;
  e.closedLoop.enabled = false;
  f(e);
  return e;
}

describe('torque structure – ECU', () => {
  it('ignition efficiency: quadratic in the retard, inverse consistent', () => {
    expect(sparkEfficiency(0)).toBe(1);
    expect(sparkEfficiency(10)).toBeCloseTo(0.955, 3);
    expect(sparkEfficiency(20)).toBeCloseTo(0.82, 3);
    for (const eff of [0.6, 0.8, 0.9, 0.99]) expect(sparkEfficiency(sparkRetardFor(eff))).toBeCloseTo(eff, 9);
  });

  it('off by default: the spark and throttle are those of the conventional ECU', () => {
    const a = new StandaloneEcu(cloneEcu(baseEcu)).update(sensors(), 0.04);
    expect(a.info.torqueMode).toBe(false);
    expect(a.info.sparkTorque).toBe(0);
    expect(a.throttle * 100).toBeCloseTo(lookup(baseEcu.tables.pedalMap, { rpm: 3000, pedal: 20 }) + a.info.idleThrottle, 9);
  });

  it('demand from the pedal, capped by the torque limit; fast path retards on surplus charge', () => {
    // high manifold pressure (charge from before a tip-out) and a small pedal: the spark
    // takes the surplus at once, down to the lowest efficiency allowed
    const ecu = new StandaloneEcu(torqueEcu((e) => (e.torque.limit = 40)));
    const o = ecu.update(sensors({ map: 95, pedal: 15 }), 0.04);
    expect(o.info.torqueMode).toBe(true);
    expect(o.info.torqueDemand).toBeCloseTo(lookup(baseEcu.tables.torqueDemand, { rpm: 3000, pedal: 15 }), 9);
    expect(o.info.sparkEff).toBeCloseTo(0.6, 9);
    expect(o.info.sparkTorque).toBeCloseTo(-sparkRetardFor(0.6), 9);
    const full = new StandaloneEcu(torqueEcu((e) => (e.torque.limit = 40))).update(sensors({ map: 95, pedal: 100 }), 0.04);
    expect(full.info.torqueDemand).toBe(40);
  });

  it('reserve: charge set point raised, spark efficiency 1/(1 + reserve) once the charge is there', () => {
    const e = torqueEcu((c) => (c.torque.reserve = 10));
    const ecu = new StandaloneEcu(e);
    const probe = ecu.update(sensors({ pedal: 50 }), 0.04);
    const loss = lookup(e.tables.torqueLoss, { rpm: 3000 });
    const ind = loss + (probe.info.torqueDemand * (100 - loss)) / 100;
    expect(probe.info.loadTarget).toBeCloseTo(ind * 1.1, 6);
    // find the manifold pressure that delivers the set charge, then check the fast path
    let lo = 20;
    let hi = 100;
    for (let k = 0; k < 40; k++) {
      const m = (lo + hi) / 2;
      const r = new StandaloneEcu(e).update(sensors({ pedal: 50, map: m }), 0.04);
      if (r.info.loadRel < r.info.loadTarget) lo = m;
      else hi = m;
    }
    const at = new StandaloneEcu(e).update(sensors({ pedal: 50, map: lo }), 0.04);
    expect(at.info.sparkEff).toBeCloseTo(1 / 1.1, 3);
    expect(at.info.torqueActual).toBeCloseTo(at.info.torqueDemand, 1);
  });

  it('idle: no air path, the idle reserve is held with the spark', () => {
    const o = new StandaloneEcu(torqueEcu((c) => (c.torque.reserveIdle = 8))).update(sensors({ rpm: 850, map: 35, pedal: 0, tps: 2 }), 0.04);
    expect(o.info.idleActive).toBe(true);
    expect(o.info.sparkEff).toBeCloseTo(1 / 1.08, 9);
    expect(o.throttle * 100).toBeCloseTo(o.info.idleThrottle, 9);
  });
});

function dyno(f: (d: DynoConfig) => void): DynoConfig {
  const d = defaultDynoConfig();
  d.ecu.enabled = true;
  f(d);
  return d;
}

const grid = (pedals: number[], e: EcuConfig, rpm = 3000) =>
  runDynoTest(
    cfg,
    dyno((d) => {
      d.test.mode = 'mapgrid';
      d.test.gridRpm = [rpm];
      d.test.gridLoad = pedals;
      d.test.gridLoadKind = 'throttle';
      d.test.settleTime = 1.5;
      d.test.measureTime = 0.3;
    }),
    op,
    undefined,
    undefined,
    e,
  ).grid;

describe('torque structure – engine on the dyno', () => {
  it('clutch torque follows the demand; full pedal gives the full-load torque', () => {
    const g = grid([30, 60, 100], torqueEcu());
    const full = g[2].torque;
    const ref = grid([100], cloneEcu(baseEcu))[0].torque;
    expect(full / ref - 1).toBeGreaterThan(-0.01);
    expect(g[2].throttle).toBeGreaterThan(99);
    for (const p of g.slice(0, 2)) {
      const demand = lookup(baseEcu.tables.torqueDemand, { rpm: 3000, pedal: p.load });
      // relative clutch torque within ±5 points of the demand (loss table vs. the model's
      // friction and pumping work)
      expect(Math.abs((p.torque / full) * 100 - demand)).toBeLessThan(5);
    }
  }, 300_000);

  it('reserve: 10 % more charge, spark retarded, clutch torque about the same', () => {
    const [a] = grid([60], torqueEcu());
    const [b] = grid([60], torqueEcu((c) => (c.torque.reserve = 10)));
    expect(b.airEcu / a.airEcu).toBeCloseTo(1.1, 1);
    expect(a.spark - b.spark).toBeGreaterThan(sparkRetardFor(1 / 1.1) - 4);
    // the model's spark loss near the base spark is flatter than the ECU's efficiency curve
    // (the base table is not exactly at MBT): the torque rises a little with the reserve
    expect(Math.abs(b.torque / a.torque - 1)).toBeLessThan(0.15);
  }, 300_000);

  it('tip-out: the ignition path cuts the torque within the first cycles, the manifold lags', () => {
    const firstAfter = (tq: boolean) => {
      const e = tq ? torqueEcu() : cloneEcu(baseEcu);
      const r = runDynoTest(
        cfg,
        dyno((d) => {
          d.test.mode = 'loadstep';
          d.test.startRpm = 3000;
          d.test.throttle = 0.6;
          d.test.stepThrottle = 0.2;
          d.test.stepTime = 1.2;
          d.test.stepHold = 0.3;
        }),
        op,
        undefined,
        undefined,
        e,
      );
      const s = r.samples;
      let before = 0;
      let nb = 0;
      let after = NaN;
      for (let k = 0; k < s.t.length; k++) {
        if (s.phase[k] !== 1) continue;
        if (s.pedal[k] > 50) {
          before += s.torqueTrue[k];
          nb++;
        } else if (!Number.isFinite(after)) after = s.torqueTrue[k + 2];
      }
      return (after / (before / nb)) as number;
    };
    const conventional = firstAfter(false);
    const torque = firstAfter(true);
    expect(torque).toBeLessThan(conventional * 0.75);
  }, 300_000);
});
