import { describe, expect, it } from 'vitest';
import { ENGINE_PRESETS } from '../presets/presets';
import { presetFullLoadCurve, presetTolerance } from '../validation/presets';
import { makeGeometry, nominalDisplacement } from '../engine/geometry';

describe('Phase 7: real-engine presets', () => {
  it('ids are unique and the curve contains the rated speeds', () => {
    const ids = new Set(ENGINE_PRESETS.map((p) => p.id));
    expect(ids.size).toBe(ENGINE_PRESETS.length);
    for (const p of ENGINE_PRESETS) {
      const lo = p.curveRpms[0];
      const hi = p.curveRpms[p.curveRpms.length - 1];
      expect(p.reference.powerRpm).toBeGreaterThanOrEqual(lo);
      expect(p.reference.powerRpm).toBeLessThanOrEqual(hi);
    }
  });

  it('displacement follows from the published bore and stroke', () => {
    const disp: Record<string, number> = {
      'honda-k20a2': 1998,
      'mazda-b6ze': 1598,
      'bmw-s54': 3246,
      'gm-ls3': 6162,
      'vw-ea113-tfsi': 1984,
      'vw-19-sdi': 1896,
      'yamaha-rd350lc': 347,
      'mazda-13b': 1308,
      'bmw-m52b28': 2793,
      'bmw-n55-m2': 2979,
      'bmw-b58': 2998,
      'bmw-s58': 2993,
      'f1-v10': 3000,
    };
    for (const p of ENGINE_PRESETS) {
      const cfg = p.build();
      const vd = nominalDisplacement(makeGeometry(cfg.geometry), cfg.layout.cylinders.length) * 1e6;
      expect(Math.abs(vd / disp[p.id] - 1), p.name).toBeLessThan(0.005);
    }
  });

  it.each(ENGINE_PRESETS.map((p) => [p.name, p] as const))('%s: rated power and peak torque within tolerance (±8 %%)', (_n, p) => {
    const c = presetFullLoadCurve(p);
    const tol = presetTolerance(p);
    expect(Math.abs(c.powerError), `P ${c.maxPower.kW.toFixed(1)} kW vs ${p.reference.powerKW} kW`).toBeLessThanOrEqual(tol);
    expect(Math.abs(c.torqueError), `M ${c.maxTorque.Nm.toFixed(0)} Nm vs ${p.reference.torqueNm} Nm`).toBeLessThanOrEqual(tol);
    // the factory spark table is knock-limited: no knocking cylinder at full load
    for (const pt of c.points) expect(pt.knock, `${p.name} ${pt.rpm} 1/min`).toBe(0);
  });
});
