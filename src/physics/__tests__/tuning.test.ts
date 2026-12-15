import { describe, expect, it } from 'vitest';
import { advise, adviseRun, type Sample } from '../tuning/advisor';
import { calSig, LESSONS } from '../tuning/course';
import * as S from '../tuning/courseSetup';
import { TOPICS, topicById } from '../tuning/knowledge';
import type { DynoChannel } from '../dyno/dynoSim';

const cfg = S.courseEngine();
const ctx = { cfg, ecu: true };
const healthy: Sample = { rpm: 4000, throttle: 100, map: 1.8, boostTarget: 1.8, lambda: 0.82, lambdaTarget: 0.82, pistonTemp: 230, valveTemp: 800, tTurbineIn: 950, egt: 900, duty: 75, kr1: 0, oil: 110, coolant: 92, oilPressure: 3.5, iatPost: 40, turboRpm: 160000, surgeMargin: 30 };

describe('tuning advisor', () => {
  it('stays quiet on a healthy operating point', () => {
    expect(advise(healthy, ctx).filter((a) => a.level !== 'info')).toEqual([]);
  });

  it('reports knock, hot turbine inlet and lean mixture with knobs', () => {
    const a = advise({ ...healthy, kr2: 4, tTurbineIn: 1100, lambda: 0.95 }, ctx);
    const ids = a.map((x) => x.id);
    expect(ids).toContain('knock');
    expect(ids).toContain('egt');
    expect(a[0].level).toBe('crit');
    for (const x of a) {
      expect(x.knobs.length).toBeGreaterThan(0);
      expect(topicById(x.topic)).toBeTruthy();
    }
    expect(a.find((x) => x.id === 'knock')!.knobs.some((k) => k.target.kind === 'ecuTable' && k.target.table === 'ign')).toBe(true);
  });

  it('reports lean mixture at load when the turbine is not yet hot', () => {
    expect(advise({ ...healthy, lambda: 0.95 }, ctx).map((x) => x.id)).toContain('lean');
  });

  it('flags injector duty and missing boost', () => {
    const ids = advise({ ...healthy, duty: 95, map: 1.4, boostTarget: 1.8 }, ctx).map((x) => x.id);
    expect(ids).toContain('duty');
    expect(ids).toContain('boost-low');
  });

  it('adviseRun finds the worst moment of a run', () => {
    const n = 40;
    const L = {} as Record<DynoChannel, number[]>;
    for (const [k, v] of Object.entries(healthy)) L[k as DynoChannel] = Array(n).fill(v);
    L.phase = Array(n).fill(2);
    L.t = Array.from({ length: n }, (_, i) => i * 0.1);
    L.pistonTemp = L.pistonTemp.map((v, i) => (i >= 20 && i < 30 ? cfg.limits.pistonMeltTemp - 273.15 - 50 : v));
    const a = adviseRun(L, ctx);
    expect(a.map((x) => x.id)).toContain('piston');
  });
});

describe('tuning course', () => {
  it('has explanations for every topic and valid topic links in lessons', () => {
    for (const t of TOPICS) {
      expect(t.body.length).toBeGreaterThan(0);
      expect(t.where.length).toBeGreaterThan(0);
    }
    for (const l of LESSONS) for (const s of l.steps) for (const t of s.topics ?? []) expect(topicById(t)).toBeTruthy();
  });

  it('course helpers change the calibration as intended', () => {
    const e0 = S.courseEcu(cfg);
    const s0 = calSig(e0);
    const s1 = calSig(S.raiseBoost(e0, 30));
    expect(s1.boostWot - s0.boostWot).toBeCloseTo(30, 0);
    const s2 = calSig(S.shiftSpark(e0, -2, 160));
    expect(s2.ignHigh - s0.ignHigh).toBeLessThan(-1);
    const s3 = calSig(S.enrichBoost(e0, -0.03));
    expect(s3.lamHigh - s0.lamHigh).toBeCloseTo(-0.03, 2);
    // tables stay inside their limits
    const big = S.raiseBoost(e0, 500);
    expect(Math.max(...big.tables.boostTarget.z)).toBeLessThanOrEqual(big.tables.boostTarget.max);
  });

  it('hardware steps change the engine', () => {
    expect(S.installDownpipe(cfg).exhaust.downpipe.diameter).toBeGreaterThan(cfg.exhaust.downpipe.diameter);
    expect(S.installIntercooler(cfg).boost.intercooler!.effectiveness).toBeGreaterThan(cfg.boost.intercooler!.effectiveness);
    expect(S.installBigTurbo(cfg).boost.turbo!.compressor.exducer).toBeGreaterThan(cfg.boost.turbo!.compressor.exducer);
    expect(S.installInjectors(cfg, 630).injection.injector.flowCcMin).toBe(630);
  });
});

describe('rev limiter follows the engine', () => {
  it('base calibration takes the rev limit of the engine', async () => {
    const { defaultEcuConfig, ecuEngineData } = await import('../ecu/config');
    const { defaultEngine, engineRedline } = await import('../engine/config');
    const { ENGINE_PRESETS } = await import('../presets/presets');
    expect(engineRedline(defaultEngine())).toBe(7000);
    for (const p of ENGINE_PRESETS) {
      const ecu = defaultEcuConfig(ecuEngineData(p.build()));
      expect(ecu.limiter.soft).toBe(p.redline);
      expect(ecu.limiter.hard).toBeGreaterThan(ecu.limiter.soft);
      // the preset's full-load curve lies below the limiter
      expect(Math.max(...p.curveRpms)).toBeLessThan(ecu.limiter.soft);
    }
    const s54 = ENGINE_PRESETS.find((p) => p.id === 'bmw-s54')!;
    expect(defaultEcuConfig(ecuEngineData(s54.build())).limiter.soft).toBeGreaterThan(8200);
    // short-stroke engine without factory value revs higher than the long-stroke one
    const short = defaultEngine();
    short.geometry = { ...short.geometry, stroke: 0.07 };
    expect(engineRedline(short)).toBeGreaterThan(8000);
  });
});
