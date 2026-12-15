import { describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS, defaultEngine, defaultOperatingPoint } from '../engine/config';
import { EngineSim } from '../engine/engineSim';
import { cycleFactor, makeGeometry, nominalDisplacement, pistonDxDphi, pistonX } from '../engine/geometry';
import { cycleFiringAngles, layoutPreset, rotaryLayout } from '../engine/layout';
import {
  DEFAULT_ROTARY_PORTS,
  DEFAULT_TWO_STROKE,
  crankcaseVolume,
  geometricFromTrapped,
  reedCdA,
  rotaryPorts,
  scavengeOutflowBurned,
  trappedCompressionRatio,
  twoStrokePorts,
  windowShaftDeg,
} from '../engine/ports';
import { presetById } from '../presets/presets';
import { presetOperatingPoint } from '../validation/presets';

const g2 = () => makeGeometry({ ...defaultEngine().geometry, bore: 0.064, stroke: 0.054, conRod: 0.11, pinOffset: 0, compressionRatio: 10, kinematics: 'crank2' });
const gR = () => makeGeometry({ ...defaultEngine().geometry, kinematics: 'rotary', rotary: { e: 0.015, R: 0.105, b: 0.08 }, compressionRatio: 9.4 });

describe('Kinematics: cycle angle ↔ shaft angle', () => {
  it('cycle factors', () => {
    expect(cycleFactor('crank4')).toBe(1);
    expect(cycleFactor('crank2')).toBe(0.5);
    expect(cycleFactor('rotary')).toBe(1.5);
    expect(g2().revsPerCycle).toBe(1);
    expect(gR().revsPerCycle).toBe(3);
  });

  it('two-stroke: ±360° cycle angle is BDC, 0 TDC, one stroke per 180° crank', () => {
    const g = g2();
    expect(pistonX(g, 0)).toBeCloseTo(g.xTDC, 9);
    expect(pistonX(g, 360)).toBeCloseTo(g.xBDC, 9);
    expect(pistonX(g, -360)).toBeCloseTo(g.xBDC, 9);
    expect(g.xTDC - g.xBDC).toBeCloseTo(0.054, 9);
    // identical to the four-stroke position at the same crank angle
    const g4 = makeGeometry({ ...defaultEngine().geometry, bore: 0.064, stroke: 0.054, conRod: 0.11, pinOffset: 0, compressionRatio: 10 });
    for (const crank of [-150, -40, 25, 90, 170]) expect(pistonX(g, crank * 2)).toBeCloseTo(pistonX(g4, crank), 9);
  });

  it('dx/dφ is the derivative with respect to the shaft angle', () => {
    for (const g of [g2(), gR()]) {
      for (const th of [-250, -100, 30, 140, 300]) {
        const h = 1e-3;
        const num = (pistonX(g, th + h) - pistonX(g, th - h)) / (((2 * h * g.k) * Math.PI) / 180);
        expect(pistonDxDphi(g, th)).toBeCloseTo(num, 6);
      }
    }
  });
});

describe('Wankel geometry', () => {
  it('chamber volume V_h = 3√3·R·e·b (13B: 654 cm³ per chamber, 1308 cm³ nominal)', () => {
    const g = gR();
    expect(g.Vd * 1e6).toBeCloseTo(3 * Math.sqrt(3) * 0.105 * 0.015 * 0.08 * 1e6, 6);
    expect(g.Vd * 1e6).toBeCloseTo(654.6, 0);
    expect(nominalDisplacement(g, 6) * 1e6).toBeCloseTo(1309, 0);
  });

  it('volume cosine law: V(0) = V_c, V(±180) = V_c + V_h, ε = V_max/V_min', () => {
    const g = gR();
    const V = (th: number) => g.Vc + g.Ap * (g.xTDC - pistonX(g, th));
    expect(V(0)).toBeCloseTo(g.Vc, 12);
    expect(V(180)).toBeCloseTo(g.Vc + g.Vd, 12);
    expect(V(-180)).toBeCloseTo(g.Vc + g.Vd, 12);
    expect(V(180) / V(0)).toBeCloseTo(9.4, 9);
    expect(V(90)).toBeCloseTo(g.Vc + g.Vd / 2, 12);
  });

  it('port windows: timings in shaft degrees map onto the 720° cycle', () => {
    const g = gR();
    const p = rotaryPorts(g, DEFAULT_ROTARY_PORTS);
    const r = DEFAULT_ROTARY_PORTS;
    // intake: (gas-exchange TDC + IO) … (BDC + IC) = 270° − IO + IC shaft; exhaust: (BDC − EO) … (TDC + EC)
    expect(windowShaftDeg(g, p.windows.intake)).toBeCloseTo(270 - r.intakeOpen + r.intakeClose, 6);
    expect(windowShaftDeg(g, p.windows.exhaust)).toBeCloseTo(270 + r.exhaustOpen + r.exhaustClose, 6);
    // intake open during the gas-exchange BDC (θ = −180), closed at firing TDC; exhaust the other way round
    expect(p.intake(-180)).toBeGreaterThan(0);
    expect(p.intake(0)).toBe(0);
    expect(p.exhaust(270)).toBeGreaterThan(0);
    expect(p.exhaust(0)).toBe(0);
    expect(p.exhaust(-90)).toBe(0);
    for (let th = -360; th < 360; th += 5) {
      expect(p.intake(th)).toBeLessThanOrEqual(r.intakeArea * r.intakeCd + 1e-12);
      expect(p.exhaust(th)).toBeGreaterThanOrEqual(0);
    }
  });
});

describe('Two-stroke ports and crankcase', () => {
  it('port timings, heights and areas', () => {
    const g = g2();
    const t = { ...DEFAULT_TWO_STROKE, exhaustOpen: 97, transferOpen: 119 };
    const p = twoStrokePorts(g, t);
    expect(p.timing.ec).toBe(263);
    expect(p.timing.blowdown).toBe(22);
    // port height = piston drop between the port edge and BDC
    expect(p.hExhaust).toBeCloseTo(pistonX(g, 2 * 97) - g.xBDC, 9);
    expect(p.hExhaust).toBeGreaterThan(p.hTransfer);
    // closed before EO, open at BDC with the full window, symmetric about BDC
    expect(p.exhaust(2 * 96)).toBe(0);
    expect(p.transfer(2 * 118)).toBe(0);
    expect(p.exhaust(360)).toBeCloseTo(t.exhaustCd * t.exhaustWidth * p.hExhaust, 12);
    expect(p.exhaust(2 * 150)).toBeCloseTo(p.exhaust(-2 * 150), 12);
    expect(() => twoStrokePorts(g, { ...t, transferOpen: 90 })).toThrow();
  });

  it('crankcase volume: V_max/V_min = crankcase ratio, largest at TDC', () => {
    const g = g2();
    const t = { ...DEFAULT_TWO_STROKE, crankcaseRatio: 1.4 };
    const vT = crankcaseVolume(g, t, 0);
    const vB = crankcaseVolume(g, t, 360);
    expect(vT - vB).toBeCloseTo(g.Vd, 12);
    expect(vT / vB).toBeCloseTo(1.4, 9);
  });

  it('reed valve is a check valve, opening proportional to Δp', () => {
    const t = DEFAULT_TWO_STROKE;
    expect(reedCdA(t, -1000)).toBe(0);
    expect(reedCdA(t, 0)).toBe(0);
    expect(reedCdA(t, t.reedFullDp / 2)).toBeCloseTo(0.5 * t.reedCd * t.reedArea, 12);
    expect(reedCdA(t, 10 * t.reedFullDp)).toBeCloseTo(t.reedCd * t.reedArea, 12);
  });

  it('scavenging model limits: n = 1 perfect mixing, n → ∞ perfect displacement', () => {
    expect(scavengeOutflowBurned(0.3, 1)).toBeCloseTo(0.3, 12);
    expect(scavengeOutflowBurned(0.3, 200)).toBeCloseTo(1, 6);
    expect(scavengeOutflowBurned(0, 3)).toBe(0);
    expect(scavengeOutflowBurned(1, 3)).toBe(1);
    expect(scavengeOutflowBurned(0.5, 3)).toBeGreaterThan(0.5);
  });

  it('trapped compression ratio helper inverts', () => {
    const g0 = g2();
    const eps = geometricFromTrapped(g0, 97, 6.2);
    const g = makeGeometry({ ...defaultEngine().geometry, bore: 0.064, stroke: 0.054, conRod: 0.11, pinOffset: 0, compressionRatio: eps, kinematics: 'crank2' });
    expect(trappedCompressionRatio(g, 97)).toBeCloseTo(6.2, 6);
    expect(eps).toBeGreaterThan(6.2);
  });
});

describe('Firing order of ported engines', () => {
  it('two-stroke twin with 180° crank fires evenly every 180° crank (360° cycle)', () => {
    const L = layoutPreset('R2', 0.07);
    L.cylinders = L.cylinders.map((c, i) => ({ ...c, throw: i * 180 }));
    const f = cycleFiringAngles(L, 'crank2');
    expect(f.valid).toBe(true);
    expect(f.intervals.map((x) => Math.round(x))).toEqual([360, 360]);
  });

  it('two-rotor Wankel: one firing every 180° shaft = 120° cycle angle', () => {
    const f = cycleFiringAngles(rotaryLayout(2), 'rotary');
    expect(f.valid).toBe(true);
    expect(f.intervals.length).toBe(6);
    for (const x of f.intervals) expect(x).toBeCloseTo(120, 6);
    expect(cycleFiringAngles({ ...rotaryLayout(1), cylinders: rotaryLayout(1).cylinders.slice(0, 2) }, 'rotary').valid).toBe(false);
  });
});

describe('Cycle simulation of ported engines', () => {
  const settings = { ...DEFAULT_SETTINGS, maxCycles: 40 };

  it('two-stroke: energy and mass closure, crankcase pumping, torque = W/(2π)', () => {
    const p = presetById('yamaha-rd350lc')!;
    const sim = new EngineSim(p.build(), presetOperatingPoint(p, 7000), settings);
    const r = sim.runToSteadyState(false);
    expect(r.kinematics).toBe('crank2');
    expect(Math.abs(r.energyClosure)).toBeLessThan(0.01);
    expect(Math.abs(r.massClosure)).toBeLessThan(0.02);
    // the crankcase pump absorbs work, the mean crankcase pressure sits near ambient
    expect(r.Wcrankcase).toBeLessThan(0);
    expect(r.pCrankcaseMean).toBeGreaterThan(0.85e5);
    expect(r.pCrankcaseMean).toBeLessThan(1.3e5);
    expect(r.trappingEff).toBeGreaterThan(0.3);
    expect(r.trappingEff).toBeLessThanOrEqual(1);
    expect(r.scavengingEff).toBeGreaterThan(0.7);
    expect(r.scavengingEff).toBeLessThanOrEqual(1);
    // one cycle per revolution: T = bmep·V_d / (2π)
    expect(r.torque).toBeCloseTo((r.bmep * r.displacement) / (2 * Math.PI), 6);
    expect(r.power).toBeCloseTo((r.torque * 2 * Math.PI * 7000) / 60, 3);
  }, 600_000);

  it('Wankel: energy and mass closure, torque = W/(6π) per chamber cycle', () => {
    const p = presetById('mazda-13b')!;
    const sim = new EngineSim(p.build(), presetOperatingPoint(p, 4000), settings);
    const r = sim.runToSteadyState(false);
    expect(r.kinematics).toBe('rotary');
    expect(r.revsPerCycle).toBe(3);
    expect(Math.abs(r.energyClosure)).toBeLessThan(0.01);
    expect(Math.abs(r.massClosure)).toBeLessThan(0.02);
    expect(r.torque).toBeCloseTo((r.bmep * r.displacement) / (6 * Math.PI), 6);
    expect(r.volEff).toBeGreaterThan(0.6);
    expect(r.volEff).toBeLessThan(1.1);
  }, 600_000);

  it('four-stroke default unchanged by the kinematics abstraction (k = 1)', () => {
    const g = makeGeometry(defaultEngine().geometry);
    expect(g.k).toBe(1);
    expect(g.revsPerCycle).toBe(2);
    expect(defaultOperatingPoint().sparkAdvance).toBeGreaterThan(0);
  });
});
