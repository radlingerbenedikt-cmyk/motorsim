/**
 * Combined validation report of all completed phases (auto-generated, see
 * scripts/validate.ts and the "Validierung" tab).
 */
import { runPhase2Validation } from './phase2';
import { runPhase3Validation } from './phase3';
import { runPhase4Validation } from './phase4';
import { runPhase5Validation } from './phase5';
import { runPresetValidation } from './presets';
import { runPhase6Validation } from './phase6';
import { runTheoryValidation, type ValidationReport } from './theory';
import { defaultEngine } from '../engine/config';

export function runFullValidation(onProgress?: (msg: string, frac: number) => void): ValidationReport {
  const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const p1 = runTheoryValidation((m, f) => onProgress?.(`Phase 1: ${m}`, 0.2 * f));
  const rows2 = runPhase2Validation((m, f) => onProgress?.(`Phase 2: ${m}`, 0.2 + 0.25 * f));
  const rows3 = runPhase3Validation((m, f) => onProgress?.(`Phase 3: ${m}`, 0.45 + 0.2 * f));
  const rows4 = runPhase4Validation((m, f) => onProgress?.(`Phase 4: ${m}`, 0.65 + 0.1 * f));
  const rows5 = runPhase5Validation((m, f) => onProgress?.(`Phase 5: ${m}`, 0.75 + 0.12 * f));
  const rows6 = runPhase6Validation((m, f) => onProgress?.(`Phase 6: ${m}`, 0.87 + 0.03 * f));
  const rows7 = runPresetValidation((m, f) => onProgress?.(`Phase 7: ${m}`, 0.9 + 0.1 * f)).rows;
  const rows = [...p1.rows, ...rows2, ...rows3, ...rows4, ...rows5, ...rows6, ...rows7];
  const passed = rows.filter((r) => r.pass).length;
  const t1 = typeof performance !== 'undefined' ? performance.now() : Date.now();
  return {
    title: 'Validierungsbericht Phase 1–7 – Physik-Kern, Gasdynamik, Kurbel- und Ventiltrieb, Mehrzylinder, Prüfstand, ECU, Aufladung, Klopfen, Schäden, Diesel, Serienmotoren',
    created: new Date().toISOString(),
    engine: `${p1.engine}; ${defaultEngine().name}`,
    rows,
    passed,
    failed: rows.length - passed,
    runtimeMs: t1 - t0,
  };
}
