import { describe, expect, it } from 'vitest';
import { runTheoryValidation } from '../validation/theory';
import { runPhase2Validation } from '../validation/phase2';

const check = (r: { value: number; min: number; max: number; source: string }) => {
  expect(r.value, `${r.value} not in [${r.min}, ${r.max}] (${r.source})`).toBeGreaterThanOrEqual(r.min);
  expect(r.value).toBeLessThanOrEqual(r.max);
};

describe('Phase-1 validation report (theory + textbook ranges)', () => {
  const report = runTheoryValidation();
  it.each(report.rows.map((r) => [`${r.group}: ${r.name}`, r] as const))('%s', (_n, r) => check(r));
});

describe('Phase-2 validation (gas dynamics, crank & valve train, multi-cylinder)', () => {
  const rows = runPhase2Validation();
  it.each(rows.map((r) => [`${r.group}: ${r.name}`, r] as const))('%s', (_n, r) => check(r));
});
