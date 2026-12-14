/**
 * Phase-6 validation (diesel): VW 1.9 SDI naturally aspirated DI diesel at 2400 1/min.
 *
 *  - energy and mass closure of the cycle with fuel injected into the closed cylinder;
 *  - ignition delay in the simulation equals the Hardenburg–Hase correlation evaluated
 *    by hand with the cylinder state at TDC (consistency of the implementation);
 *  - trends of the correlation (Heywood ch. 10.6): colder charge and lower cetane
 *    number lengthen the delay; a longer delay raises the premixed fraction β (Watson);
 *  - textbook ranges: full-load b_e of a small DI diesel 200–250 g/kWh, peak pressure
 *    60–110 bar (naturally aspirated, ε ≈ 19), exhaust temperature at the smoke limit
 *    550–800 °C (Heywood ch. 14/15; Mollenhauer "Handbuch Dieselmotoren");
 *  - load by quantity: more fuel (λ 2.0 → 1.3) → more torque and hotter exhaust;
 *    earlier start of injection → higher peak pressure and earlier MFB50.
 */
import { DEFAULT_SETTINGS, type OperatingPoint } from '../engine/config';
import { EngineSim, type EngineResult } from '../engine/engineSim';
import { hardenburgHaseDelay, watsonParams } from '../combustion/diesel';
import { meanPistonSpeed, makeGeometry } from '../engine/geometry';
import { presetById } from '../presets/presets';
import { FUELS } from '../thermo/fuels';
import type { ValidationRow } from './theory';
import { presetOperatingPoint } from './presets';

function row(group: string, name: string, value: number, unit: string, min: number, max: number, source: string, note?: string): ValidationRow {
  return { group, name, value, unit, min, max, source, pass: Number.isFinite(value) && value >= min && value <= max, note };
}

export function runPhase6Validation(onProgress?: (msg: string, frac: number) => void): ValidationRow[] {
  const rows: ValidationRow[] = [];
  const g = 'Diesel (VW 1.9 SDI, 2400 1/min)';
  const p = presetById('vw-19-sdi')!;
  const cfg = p.build();
  const op0: OperatingPoint = { ...presetOperatingPoint(p, 2400), lambda: 1.25, sparkAdvance: 8 };
  const sim = new EngineSim(cfg, op0, DEFAULT_SETTINGS);
  const run = (o: Partial<OperatingPoint>): EngineResult => {
    sim.setOperatingPoint({ ...op0, ...o });
    return sim.runToSteadyState(false);
  };
  onProgress?.('Volllast', 0);
  const r = run({});
  rows.push(row(g, 'Energiebilanz geschlossen', Math.abs(r.energyClosure), '-', 0, 1e-3, '1. Hauptsatz, Kraftstoff in den geschlossenen Zylinder eingespritzt'));
  rows.push(row(g, 'Massenbilanz geschlossen', Math.abs(r.massClosure), '-', 0, 2e-3, 'Massenerhaltung'));
  rows.push(row(g, 'λ im Zylinder = λ-Vorgabe (Einspritzmenge aus der Luftmasse)', r.lambdaTrapped / op0.lambda, '-', 0.98, 1.02, 'Mengenregelung: m_K = m_L/(λ·L_st)'));
  rows.push(row(g, 'Spez. Verbrauch b_e an der Rauchgrenze', r.bsfc, 'g/kWh', 200, 250, 'Heywood ch. 15; Mollenhauer: kleiner DI-Saugdiesel 205–240 g/kWh'));
  rows.push(row(g, 'Spitzendruck', r.pMax / 1e5, 'bar', 60, 110, 'Saugdiesel ε ≈ 19 (Mollenhauer, Handbuch Dieselmotoren)'));
  rows.push(row(g, 'Abgastemperatur an der Rauchgrenze', r.Texh - 273.15, '°C', 550, 800, 'Heywood ch. 14'));

  // ignition delay: simulation vs. hand calculation with the state at TDC
  onProgress?.('Zündverzug', 0.3);
  const rT = new EngineSim(cfg, op0, DEFAULT_SETTINGS);
  const rr = rT.runToSteadyState(true);
  const tr = rr.trace!;
  let k0 = 0;
  for (let k = 0; k < tr.theta.length; k++) if (Math.abs(tr.theta[k]) < Math.abs(tr.theta[k0])) k0 = k;
  const soi = -op0.sparkAdvance;
  let kS = 0;
  for (let k = 0; k < tr.theta.length; k++) if (Math.abs(tr.theta[k] - soi) < Math.abs(tr.theta[kS] - soi)) kS = k;
  const geo = makeGeometry(cfg.geometry);
  const hand = hardenburgHaseDelay({ cetane: FUELS.diesel.cetane!, meanPistonSpeed: meanPistonSpeed(geo, op0.rpm), p: tr.p[kS] * Math.pow(tr.V[kS] / tr.V[k0], 1.35), T: tr.T[kS] * Math.pow(tr.V[kS] / tr.V[k0], 0.35) });
  const simDelay = rr.burn?.ignitionDelay ?? NaN;
  rows.push(row(g, 'Zündverzug Simulation / Handrechnung Hardenburg-Hase', simDelay / hand, '-', 0.9, 1.1, 'Hardenburg & Hase, SAE 790493 (Heywood Gl. 10.37)', `${simDelay.toFixed(2)} °KW = ${((simDelay / (6 * op0.rpm)) * 1000).toFixed(2)} ms`));
  rows.push(row(g, 'Zündverzug im Bereich direkteinspritzender Diesel', simDelay, '°KW', 1, 15, 'Heywood ch. 10.6'));
  const T = 900;
  const P = 55e5;
  const Sp = meanPistonSpeed(geo, 2400);
  rows.push(row(g, 'Kältere Ladung (−100 K) verlängert den Zündverzug', hardenburgHaseDelay({ cetane: 52, meanPistonSpeed: Sp, p: P, T: T - 100 }) / hardenburgHaseDelay({ cetane: 52, meanPistonSpeed: Sp, p: P, T }), '×', 1.02, 3, 'Arrhenius-Ansatz, Heywood ch. 10.6', 'bei 55 bar schwache Temperaturabhängigkeit; stärker bei niedrigem Druck (Kaltstart)'));
  rows.push(row(g, 'Cetanzahl 40 statt 52 verlängert den Zündverzug', hardenburgHaseDelay({ cetane: 40, meanPistonSpeed: Sp, p: P, T }) / hardenburgHaseDelay({ cetane: 52, meanPistonSpeed: Sp, p: P, T }), '×', 1.02, 2, 'E_A = 618 840/(CZ + 25)'));
  rows.push(
    row(g, 'Längerer Zündverzug → größerer vorgemischter Anteil β (Watson)', watsonParams(0, 0.4, 20, 2000).beta - watsonParams(0, 0.4, 4, 2000).beta, '-', 0.05, 1, 'Watson, Pilley & Marzouk, SAE 800029'),
  );

  onProgress?.('Last über die Menge', 0.6);
  const lean = run({ lambda: 2.0 });
  rows.push(row(g, 'Mehr Kraftstoff (λ 2,0 → 1,25): Drehmoment steigt', r.torque / lean.torque, '×', 1.3, 1.8, 'Qualitätsregelung des Diesels'));
  rows.push(row(g, 'Mehr Kraftstoff: Abgastemperatur steigt', r.Texh - lean.Texh, 'K', 80, 500, 'Heywood ch. 14'));
  onProgress?.('Spritzbeginn', 0.8);
  const early = run({ sparkAdvance: 14 });
  const late = run({ sparkAdvance: 2 });
  rows.push(row(g, 'Früherer Spritzbeginn (14° statt 2° v. OT): Spitzendruck steigt', (early.pMax - late.pMax) / 1e5, 'bar', 5, 60, 'Heywood ch. 10'));
  rows.push(row(g, 'Früherer Spritzbeginn: Verbrennungsschwerpunkt früher', (late.burn?.ca50 ?? NaN) - (early.burn?.ca50 ?? NaN), '°KW', 6, 14, 'Verschiebung ≈ Spritzbeginn-Differenz'));
  return rows;
}
