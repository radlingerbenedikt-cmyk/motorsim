/**
 * Phase-1 validation against theory and textbook ranges.
 *
 * 1. Idealised closed cycles (valves shut, no wall heat) against an INDEPENDENT
 *    implementation of the fuel–air Otto cycle (Heywood ch. 5):
 *    isentropic compression → constant-volume combustion (u_R(T₂) = u_P(T₃)) →
 *    isentropic expansion, all with the variable-property NASA thermodynamics.
 * 2. Conservation: motored adiabatic cycle must return to its start state;
 *    open engine cycles must close mass and energy balances.
 * 3. Real engine behaviour must fall into textbook ranges (Heywood chs. 2, 5, 6, 9,
 *    12, 13) and show the right TRENDS (MBT, λ, ε, speed, altitude, throttling).
 */
import { buildFuel, FUELS } from '../thermo/fuels';
import {
  entropyStd,
  intEnergy,
  makeThermoContext,
  mixThermo,
  newComposition,
  newMixThermo,
  temperatureFromU,
  type Composition,
  type MixThermo,
} from '../thermo/mixture';
import { airComposition } from '../thermo/air';
import { reactProducts } from '../combustion/products';
import { FUEL, N2, NSPEC, O2 } from '../thermo/species';
import { defaultOperatingPoint, DEFAULT_SETTINGS, referenceSingleCylinder, type EngineConfig, type OperatingPoint } from '../engine/config';
import { EngineSim, type EngineResult } from '../engine/engineSim';
import { findMBT, lambdaSweep } from '../engine/sweeps';

export interface ValidationRow {
  group: string;
  name: string;
  value: number;
  unit: string;
  min: number;
  max: number;
  source: string;
  pass: boolean;
  note?: string;
}

export interface ValidationReport {
  title: string;
  created: string;
  engine: string;
  rows: ValidationRow[];
  passed: number;
  failed: number;
  runtimeMs: number;
}

function row(
  group: string,
  name: string,
  value: number,
  unit: string,
  min: number,
  max: number,
  source: string,
  note?: string,
): ValidationRow {
  return { group, name, value, unit, min, max, source, pass: Number.isFinite(value) && value >= min && value <= max, note };
}

/* ------------------------------------------------------------------ */
/* Independent fuel–air Otto cycle                                      */
/* ------------------------------------------------------------------ */

function solveT(f: (T: number) => number, lo = 200, hi = 4500): number {
  let flo = f(lo);
  for (let i = 0; i < 100; i++) {
    const mid = 0.5 * (lo + hi);
    const fm = f(mid);
    if (fm * flo > 0) {
      lo = mid;
      flo = fm;
    } else hi = mid;
  }
  return 0.5 * (lo + hi);
}

export interface FuelAirCycle {
  T2: number;
  T3: number;
  T4: number;
  p3OverP1: number;
  eta: number;
}

/**
 * Constant-volume fuel–air cycle (Heywood ch. 5) for a mixture `y` (mass fractions)
 * starting at T1, compression ratio eps, complete combustion.
 */
export function fuelAirCycle(fuelId: string, y: Composition, T1: number, eps: number): FuelAirCycle {
  const fuel = buildFuel(FUELS[fuelId]);
  const ctx = makeThermoContext(fuel);
  const thR: MixThermo = mixThermo(ctx, y, newMixThermo());
  const yP = reactProducts(ctx, y, 1, newComposition());
  const thP: MixThermo = mixThermo(ctx, yP, newMixThermo());
  const s1 = entropyStd(thR, T1);
  // compression: s°(T2) − R ln(p2/p1) = s°(T1), p2/p1 = ε T2/T1
  const T2 = solveT((T) => entropyStd(thR, T) - thR.R * Math.log((eps * T) / T1) - s1);
  // constant-volume combustion: u_P(T3) = u_R(T2)
  const T3 = temperatureFromU(thP, intEnergy(thR, T2), 2800);
  // p3/p2 = (R_P T3)/(R_R T2)
  const p3p1 = ((thP.R * T3) / (thR.R * T2)) * ((eps * T2) / T1);
  // expansion to v1: s°(T4) − R_P ln(p4/p3) = s°(T3), p4/p3 = T4/(ε T3)
  const s3 = entropyStd(thP, T3);
  const T4 = solveT((T) => entropyStd(thP, T) - thP.R * Math.log(T / (eps * T3)) - s3);
  const W = intEnergy(thR, T1) - intEnergy(thR, T2) + intEnergy(thP, T3) - intEnergy(thP, T4);
  const eta = W / (y[FUEL] * fuel.LHV);
  return { T2, T3, T4, p3OverP1: p3p1, eta };
}

/* ------------------------------------------------------------------ */
/* Validation runs                                                      */
/* ------------------------------------------------------------------ */

function freshY(cfg: EngineConfig, op: OperatingPoint): Composition {
  const fuel = buildFuel(FUELS[cfg.fuelId]);
  const y = airComposition(op.ambient.T, op.ambient.p, op.ambient.rh);
  const yy = newComposition();
  yy.set(y);
  yy[FUEL] = (y[O2] + y[N2]) / (op.lambda * fuel.afrStoich);
  let s = 0;
  for (let i = 0; i < NSPEC; i++) s += yy[i];
  for (let i = 0; i < NSPEC; i++) yy[i] /= s;
  return yy;
}

/** Closed adiabatic motored cycle: returns relative state error after 720°. */
export function motoredClosedCycle(cfg = referenceSingleCylinder()) {
  const op = { ...defaultOperatingPoint(), sparkAdvance: -999 };
  const sim = new EngineSim(cfg, op, { ...DEFAULT_SETTINGS }, {
    closedValves: true,
    adiabatic: true,
    init: { p: 1e5, T: 350 },
  });
  const cyl = sim.cyls[0].node;
  const T0 = cyl.T;
  const p0 = cyl.p;
  const r = sim.runCycle(true);
  const t = r.trace!;
  // reference isentrope from BDC (θ = −180°) to TDC (θ = 0)
  const iB = Math.round(180 / DEFAULT_SETTINGS.dTheta);
  const iT = Math.round(360 / DEFAULT_SETTINGS.dTheta);
  const ctx = makeThermoContext(buildFuel(FUELS[cfg.fuelId]));
  const y = newComposition();
  for (let i = 0; i < NSPEC; i++) y[i] = cyl.m[i];
  const th = mixThermo(ctx, y, newMixThermo());
  const TB = t.T[iB];
  const VB = t.V[iB];
  const VT = t.V[iT];
  const sB = entropyStd(th, TB);
  const TTref = solveT((T) => entropyStd(th, T) - th.R * Math.log((T * VB) / (TB * VT)) - sB);
  return {
    dT: Math.abs(cyl.T - T0) / T0,
    dp: Math.abs(cyl.p - p0) / p0,
    work: r.Wnet,
    TTDC: t.T[iT],
    TTDCref: TTref,
  };
}

/** Closed adiabatic fired cycle with very fast combustion at TDC vs. fuel–air cycle. */
export function idealFiredCycle(eps: number, lambda = 1, cfg0 = referenceSingleCylinder()) {
  const cfg: EngineConfig = { ...cfg0, geometry: { ...cfg0.geometry, compressionRatio: eps } };
  const op = { ...defaultOperatingPoint(), lambda, sparkAdvance: 0 };
  const sim = new EngineSim(cfg, op, { ...DEFAULT_SETTINGS }, {
    closedValves: true,
    adiabatic: true,
    burnOverride: { devAngle: 0.3, rapidAngle: 0.6 },
    etaC: 1,
    init: { p: 1e5, T: 350 },
  });
  const r = sim.runCycle(true);
  const t = r.trace!;
  const iB = Math.round(180 / DEFAULT_SETTINGS.dTheta);
  const y = freshY(cfg, op);
  const ref = fuelAirCycle(cfg.fuelId, y, t.T[iB], eps);
  // fuel mass in the closed charge
  let m = 0;
  for (let i = 0; i < NSPEC; i++) m += sim.cyls[0].node.m[i];
  const fuel = buildFuel(FUELS[cfg.fuelId]);
  const etaSim = r.Wgross / (m * y[FUEL] * fuel.LHV);
  return { etaSim, ref };
}

function steady(cfg: EngineConfig, op: OperatingPoint, mbt: boolean): EngineResult {
  const sim = new EngineSim(cfg, op);
  return mbt ? findMBT(sim, op).result : sim.runToSteadyState(true);
}

export function runTheoryValidation(onProgress?: (msg: string, frac: number) => void): ValidationReport {
  const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const rows: ValidationRow[] = [];
  const cfg = referenceSingleCylinder();
  const base = defaultOperatingPoint();
  const step = (msg: string, f: number) => onProgress?.(msg, f);

  // 1 – conservation, closed cycles
  step('Geschlossener Schleppzyklus', 0.02);
  const mot = motoredClosedCycle(cfg);
  rows.push(row('Erhaltung', 'Schlepp-Zyklus adiabat: Temperatur nach 720°KW (rel. Abweichung)', mot.dT, '-', 0, 1e-4, 'Energieerhaltung, 1. Hauptsatz'));
  rows.push(row('Erhaltung', 'Schlepp-Zyklus adiabat: Nettoarbeit', mot.work, 'J', -0.05, 0.05, 'reversibler Kreisprozess → W = 0'));
  rows.push(row('Erhaltung', 'Kompressionsend-Temperatur vs. exakte Isentrope', mot.TTDC / mot.TTDCref - 1, '-', -1e-3, 1e-3, 'Isentrope mit s°(T) aus NASA-Polynomen'));

  step('Gleichraum-Prozess (Kraftstoff-Luft)', 0.08);
  for (const eps of [8, 10, 12]) {
    const r = idealFiredCycle(eps);
    rows.push(row('Idealprozess', `η Simulation / η Kraftstoff-Luft-Kreisprozess, ε = ${eps}`, r.etaSim / r.ref.eta, '-', 0.985, 1.005, 'Heywood ch. 5', `η_ref = ${(r.ref.eta * 100).toFixed(1)} %, η_sim = ${(r.etaSim * 100).toFixed(1)} %`));
    const airStd = 1 - Math.pow(eps, -0.4);
    rows.push(row('Idealprozess', `η Kraftstoff-Luft < η Luft-Standard (1−ε^−0.4), ε = ${eps}`, r.ref.eta / airStd, '-', 0.7, 0.95, 'Heywood ch. 5: reale Stoffwerte senken η ggü. γ = 1,4'));
  }
  const lean = idealFiredCycle(10, 1.3);
  const st = idealFiredCycle(10, 1.0);
  rows.push(row('Idealprozess', 'η steigt bei Abmagerung (λ = 1,3 vs. 1,0), ε = 10', lean.ref.eta / st.ref.eta, '-', 1.02, 1.15, 'Heywood ch. 5'));

  // 2 – real engine at full load
  step('Volllast 3000 1/min, MBT-Suche', 0.2);
  const wot = steady(cfg, base, true);
  const g = 'Volllast 3000 1/min (MBT)';
  rows.push(row(g, 'Energiebilanz geschlossen', Math.abs(wot.energyClosure), '-', 0, 1e-3, '1. Hauptsatz, periodischer Zustand'));
  rows.push(row(g, 'Massenbilanz geschlossen', Math.abs(wot.massClosure), '-', 0, 2e-3, 'Massenerhaltung, periodischer Zustand'));
  rows.push(row(g, 'Liefergrad λ_L (ohne Schwingrohr-Effekte, Phase 1)', wot.volEff, '-', 0.75, 1.0, 'Heywood ch. 6'));
  rows.push(row(g, 'Innerer Wirkungsgrad (Hochdruck)', wot.etaIndicatedGross, '-', 0.36, 0.44, 'Heywood ch. 5'));
  rows.push(row(g, 'Spez. Verbrauch b_e', wot.bsfc, 'g/kWh', 225, 275, 'Heywood ch. 15; Pischinger: Otto-Bestpunkt 230–260'));
  rows.push(row(g, 'Wandwärmeverlust / Kraftstoffenergie', wot.Qwall / wot.Qfuel, '-', 0.12, 0.3, 'Heywood ch. 12'));
  rows.push(row(g, 'Restgasanteil', wot.residual, '-', 0.02, 0.1, 'Heywood ch. 6'));
  rows.push(row(g, 'Lage Spitzendruck bei MBT', wot.thetaPMax, '°KW n. ZOT', 10, 20, 'Heywood ch. 9: p_max ≈ 16° n. OT bei MBT'));
  rows.push(row(g, 'Schwerpunktlage MFB50 bei MBT', wot.burn?.ca50 ?? NaN, '°KW n. ZOT', 4, 12, 'Heywood ch. 9: 50 % umgesetzt ≈ 10° n. OT'));
  rows.push(row(g, 'Brennverzug 0–10 %', wot.burn?.devAngle ?? NaN, '°KW', 8, 30, 'Heywood ch. 9'));
  rows.push(row(g, 'Hauptverbrennung 10–90 %', wot.burn?.rapidAngle ?? NaN, '°KW', 15, 40, 'Heywood ch. 9'));
  rows.push(row(g, 'Spitzendruck', wot.pMax / 1e5, 'bar', 45, 90, 'typ. Sauger ε = 11'));
  rows.push(row(g, 'Abgastemperatur am Auslassventil (massengemittelt)', wot.TexhValve - 273.15, '°C', 800, 1050, 'Heywood ch. 14; Pischinger'));
  rows.push(row(g, 'Abgastemperatur am Krümmeraustritt (massengemittelt, 0D-Krümmer mit Wandwärme)', wot.Texh - 273.15, '°C', 650, 950, 'Heywood ch. 14', 'Phase 1 dividierte die Vorwärts-Enthalpie durch die Netto-Masse (Rückströmung am Austritt) und überschätzte so die EGT; in Phase 2 korrigiert'));
  rows.push(row(g, 'Reibmitteldruck', wot.fmep / 1e5, 'bar', 0.7, 1.6, 'Heywood ch. 13'));

  // 3 – part load
  step('Teillast (Drosselung)', 0.45);
  const pl = steady(cfg, { ...base, throttle: 0.1 }, true);
  const gp = 'Teillast 3000 1/min, DK 10 %';
  rows.push(row(gp, 'Saugrohrdruck', pl.pPlenumMean / 1e5, 'bar', 0.2, 0.75, 'gedrosselter Ottomotor'));
  rows.push(row(gp, 'Ladungswechselverlust p_mL', pl.pmep / 1e5, 'bar', 0.25, 0.9, 'Heywood ch. 5'));
  rows.push(row(gp, 'Restgasanteil höher als Volllast', pl.residual / wot.residual, '×', 1.3, 6, 'Heywood ch. 6 (Restgas steigt mit Drosselung)'));
  rows.push(row(gp, 'b_e höher als Volllast', pl.bsfc / wot.bsfc, '×', 1.1, 2.5, 'Muscheldiagramm, Heywood ch. 15'));
  rows.push(row(gp, 'Brenndauer 10–90 % länger als Volllast', (pl.burn?.rapidAngle ?? NaN) / (wot.burn?.rapidAngle ?? NaN), '×', 1.0, 2.0, 'Restgas senkt S_L, Heywood ch. 9'));

  // 4 – λ sweep
  step('λ-Variation (je MBT)', 0.55);
  const lams = [0.8, 0.85, 0.9, 0.95, 1.0, 1.1, 1.2, 1.3, 1.4, 1.5, 1.6];
  const ls = lambdaSweep(cfg, base, lams, true);
  let bestP = ls[0];
  let bestE = ls[0];
  for (const p of ls) {
    if (p.result.imepNet > bestP.result.imepNet) bestP = p;
    if (p.result.etaIndicatedGross > bestE.result.etaIndicatedGross) bestE = p;
  }
  rows.push(row('λ-Variation', 'λ für maximale Leistung', bestP.x, '-', 0.8, 0.95, 'Heywood ch. 15: max. Leistung bei λ ≈ 0,85–0,9'));
  rows.push(row('λ-Variation', 'λ für besten Wirkungsgrad (Maximum innerhalb des Sweeps)', bestE.x, '-', 1.05, 1.5, 'Heywood ch. 15: bester Wirkungsgrad mager; ohne Zyklenschwankungen (Phase 1) liegt das Optimum magerer als im realen Motor', 'Zyklenschwankungen und Teilbrände an der Magergrenze folgen mit dem Klopf-/Verbrennungsausbau in Phase 5'));

  // 5 – compression ratio
  step('Verdichtungs-Variation', 0.75);
  const e9 = steady({ ...cfg, geometry: { ...cfg.geometry, compressionRatio: 9 } }, base, true);
  const e12 = steady({ ...cfg, geometry: { ...cfg.geometry, compressionRatio: 12 } }, base, true);
  rows.push(row('Trends', 'η_i(ε = 12) / η_i(ε = 9)', e12.etaIndicatedGross / e9.etaIndicatedGross, '×', 1.03, 1.12, 'Heywood ch. 5 (real, mit Wandwärme)'));

  // 6 – speed & altitude
  step('Drehzahl- und Höhen-Trend', 0.85);
  const n2 = steady(cfg, { ...base, rpm: 2000 }, false);
  const n6 = steady(cfg, { ...base, rpm: 6000 }, false);
  rows.push(row('Trends', 'Brennverzug (°KW) 6000 / 2000 1/min', (n6.burn?.devAngle ?? NaN) / (n2.burn?.devAngle ?? NaN), '×', 1.1, 2.2, 'Heywood ch. 9: Brennwinkel steigt nur schwach mit n'));
  const alt = steady(cfg, { ...base, ambient: { ...base.ambient, p: 0.8e5 } }, false);
  const sea = steady(cfg, base, false);
  rows.push(row('Trends', 'p_mi bei 0,8 bar / 1,013 bar Umgebungsdruck', alt.imepNet / sea.imepNet, '×', 0.74, 0.83, 'Füllung ∝ Dichte (Höhenkorrektur)'));

  // 7 – numerics
  step('Numerische Konvergenz', 0.93);
  const coarse = new EngineSim(cfg, base, { ...DEFAULT_SETTINGS, dTheta: 1.0 }).runToSteadyState(false);
  rows.push(row('Numerik', 'p_mi(1,0°) / p_mi(0,5°) − 1', coarse.imepNet / sea.imepNet - 1, '-', -0.005, 0.005, 'Schrittweiten-Konvergenz'));

  step('fertig', 1);
  const t1 = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const passed = rows.filter((r) => r.pass).length;
  return {
    title: 'Validierungsbericht Phase 1 – Physik-Kern (Referenz-Einzylinder)',
    created: new Date().toISOString(),
    engine: cfg.name,
    rows,
    passed,
    failed: rows.length - passed,
    runtimeMs: t1 - t0,
  };
}

export function reportToMarkdown(r: ValidationReport): string {
  const fmt = (v: number) => (Math.abs(v) >= 100 || v === 0 ? v.toFixed(1) : Math.abs(v) < 0.01 ? v.toExponential(2) : v.toFixed(3));
  const lines: string[] = [];
  lines.push(`# ${r.title}`, '');
  lines.push(`Erstellt: ${r.created}  `, `Motor: ${r.engine}  `, `Ergebnis: **${r.passed} bestanden, ${r.failed} nicht bestanden** (Laufzeit ${(r.runtimeMs / 1000).toFixed(1)} s)`, '');
  let group = '';
  for (const x of r.rows) {
    if (x.group !== group) {
      group = x.group;
      lines.push('', `## ${group}`, '', '| Prüfung | Wert | Einheit | Soll | Quelle | Ergebnis |', '|---|---|---|---|---|---|');
    }
    lines.push(`| ${x.name}${x.note ? ` (${x.note})` : ''} | ${fmt(x.value)} | ${x.unit} | ${fmt(x.min)} … ${fmt(x.max)} | ${x.source} | ${x.pass ? '✅' : '❌'} |`);
  }
  return lines.join('\n') + '\n';
}
