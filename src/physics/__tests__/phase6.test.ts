import { describe, expect, it } from 'vitest';
import { runPhase6Validation } from '../validation/phase6';
import { hardenburgHaseDelay, watsonAngleAt, watsonParams, watsonX } from '../combustion/diesel';

describe('Phase 6: diesel combustion', () => {
  it('Hardenburg–Hase against a hand calculation', () => {
    // CN 52, S̄p 7.64 m/s, 55 bar, 900 K: E_A = 8036.9 J/mol
    // exponent = 8036.9·(1/(8.3145·900) − 1/17190)·(21.2/42.6)^0.63 = 0.3906 → τ = 2.041·e^0.3906
    expect(hardenburgHaseDelay({ cetane: 52, meanPistonSpeed: 7.64, p: 55e5, T: 900 })).toBeCloseTo(2.0408 * Math.exp(0.3906), 2);
  });

  it('Watson burn law is monotonic and complete', () => {
    const w = watsonParams(0, 0.5, 6, 2000);
    let prev = 0;
    for (let t = 0; t <= 130; t += 0.5) {
      const x = watsonX(w, t);
      expect(x).toBeGreaterThanOrEqual(prev - 1e-12);
      prev = x;
    }
    expect(watsonX(w, 125)).toBeCloseTo(1, 6);
    expect(watsonAngleAt(w, 0.5)).toBeGreaterThan(0);
  });

  const rows = runPhase6Validation();
  it.each(rows.map((r) => [`${r.group}: ${r.name}`, r] as const))('%s', (_n, r) => {
    expect(r.value, `${r.value} not in [${r.min}, ${r.max}] (${r.source})`).toBeGreaterThanOrEqual(r.min);
    expect(r.value).toBeLessThanOrEqual(r.max);
  });
});
