import { describe, expect, it } from 'vitest';
import { defaultDynoConfig, runDynoTest } from '../../../physics/dyno/dynoSim';
import { defaultEngine, defaultOperatingPoint, DEFAULT_SETTINGS } from '../../../physics/engine/config';
import { buildReport, pdfText, reportFileName, SECTIONS, TEMPLATES, type ReportInput } from '../pdfReport';

describe('PDF test report', () => {
  const cfg = defaultEngine();
  const d = defaultDynoConfig();
  d.test = { ...d.test, mode: 'ramp', startRpm: 3000, endRpm: 4200, rampRate: 800 };
  const r = runDynoTest(cfg, d, defaultOperatingPoint(), DEFAULT_SETTINGS);
  const meta = { title: 'Prüfbericht', company: 'Prüfstand Süd', operator: 'Test', customer: 'Kunde', vehicle: '', notes: 'Zeile 1\nλ ≈ 0,85 → fett', date: '16.12.2026' };
  const input = (sections: ReportInput['sections']): ReportInput => ({ result: r, cfg, dyno: d, standard: 'EWG80/1269', powerUnit: 'PS', torqueUnit: 'Nm', compare: [{ name: 'Vorher', result: r }], meta, sections });

  it('writes WinAnsi-safe text', () => {
    expect(pdfText('λ ≈ 1 → ok, ΔT ≤ 5 °C')).toBe('Lambda ca. 1 -> ok, dT <= 5 °C');
    expect(pdfText('Ölstand – gut')).toBe('Ölstand – gut');
  });

  it('every template builds a valid PDF; the full report has more pages than the compact one', () => {
    const pages: Record<string, number> = {};
    for (const t of TEMPLATES) {
      const doc = buildReport(input(t.sections));
      const bytes = doc.output('arraybuffer');
      expect(new TextDecoder().decode(new Uint8Array(bytes).slice(0, 5))).toBe('%PDF-');
      pages[t.id] = doc.getNumberOfPages();
    }
    expect(pages.power).toBeGreaterThanOrEqual(1);
    expect(pages.full).toBeGreaterThan(pages.power);
    expect(TEMPLATES.every((t) => t.sections.every((s) => SECTIONS.some((x) => x.id === s)))).toBe(true);
  }, 400000);

  it('contains the chosen sections only', () => {
    const txt = (sections: ReportInput['sections']) => buildReport(input(sections), { compress: false }).output();
    const a = txt(['summary', 'maxima']);
    expect(a).toContain('Kennwerte');
    expect(a).toContain('Maximalwerte mit Drehzahl');
    expect(a).not.toContain('Motordaten');
    expect(txt(['engine'])).toContain('Motordaten');
    expect(reportFileName({ cfg, meta })).toMatch(/^Pruefbericht_.*\.pdf$/);
  }, 400000);
});
