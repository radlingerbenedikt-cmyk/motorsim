import { describe, expect, it } from 'vitest';
import { DEG } from '../constants';
import { cylDVdTheta, cylVolume, makeGeometry, meanPistonSpeed, pistonX } from '../engine/geometry';
import { durationAt, makeCam, valveLift, valveTiming } from '../engine/cam';
import { defaultEngine } from '../engine/config';

const base = defaultEngine().geometry;

describe('crank–slider geometry', () => {
  it('displacement and compression ratio without pin offset', () => {
    const g = makeGeometry({ ...base, pinOffset: 0 });
    expect(g.Vd).toBeCloseTo((Math.PI / 4) * base.bore ** 2 * base.stroke, 12);
    expect(cylVolume(g, 0)).toBeCloseTo(g.Vc, 12);
    expect(cylVolume(g, 180)).toBeCloseTo(g.Vc + g.Vd, 12);
    expect(cylVolume(g, 180) / cylVolume(g, 0)).toBeCloseTo(base.compressionRatio, 9);
  });
  it('with pin offset θ = 0 is the true TDC and stroke grows slightly', () => {
    const g = makeGeometry({ ...base, pinOffset: 0.002 });
    expect(pistonX(g, 0)).toBeGreaterThan(pistonX(g, 0.5));
    expect(pistonX(g, 0)).toBeGreaterThan(pistonX(g, -0.5));
    expect(Math.abs(cylDVdTheta(g, 0))).toBeLessThan(1e-12);
    expect(g.xTDC - g.xBDC).toBeGreaterThan(base.stroke);
    expect(g.thetaBDC).not.toBeCloseTo(180, 2);
    expect(cylVolume(g, g.thetaBDC) / cylVolume(g, 0)).toBeCloseTo(base.compressionRatio, 9);
  });
  it('analytic dV/dθ matches finite differences', () => {
    const g = makeGeometry(base);
    for (const th of [-170, -90, -20, 13, 77, 140]) {
      const h = 1e-4;
      const num = (cylVolume(g, th + h) - cylVolume(g, th - h)) / (2 * h * DEG);
      expect(cylDVdTheta(g, th) / num).toBeCloseTo(1, 6);
    }
  });
  it('mean piston speed = 2·S·n', () => {
    const g = makeGeometry({ ...base, pinOffset: 0 });
    expect(meanPistonSpeed(g, 6000)).toBeCloseTo(2 * base.stroke * 100, 9);
  });
});

describe('cam profile', () => {
  const c = { duration1mm: 240, maxLift: 0.01, centerline: 105, sharpness: 0.5 };
  const p = makeCam('intake', c);
  it('reproduces duration at 1 mm and max lift at centreline', () => {
    expect(durationAt(p, 0.001)).toBeCloseTo(240, 9);
    expect(valveLift(p, -360 + 105)).toBeCloseTo(0.01, 12);
    expect(valveLift(p, -360 + 105 + 120)).toBeCloseTo(0.001, 9);
  });
  it('symmetric about the centreline', () => {
    for (const d of [10, 50, 100]) expect(valveLift(p, -255 + d)).toBeCloseTo(valveLift(p, -255 - d), 12);
  });
  it('sharper profiles give fuller lift curves (more area)', () => {
    const mild = makeCam('intake', { ...c, sharpness: 0 });
    const hot = makeCam('intake', { ...c, sharpness: 1 });
    expect(valveLift(hot, -255 + 90)).toBeGreaterThan(valveLift(mild, -255 + 90));
  });
  it('timing at 1 mm: overlap and LSA', () => {
    const e = makeCam('exhaust', { ...c, centerline: 110 });
    const t = valveTiming(p, e, 0.001);
    expect(t.ivo).toBeCloseTo(120 - 105, 9);
    expect(t.evc).toBeCloseTo(120 - 110, 9);
    expect(t.overlap).toBeCloseTo(25, 9);
    expect(t.lsa).toBeCloseTo(107.5 / 2, 9);
    expect(t.ivc).toBeCloseTo(105 + 120 - 180, 9);
  });
});
