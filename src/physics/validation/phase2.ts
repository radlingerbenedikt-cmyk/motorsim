/**
 * Phase-2 validation: gas dynamics, crank train, valve train and the multi-cylinder
 * engine.
 *
 * Gas dynamics (Winterbone & Pearson, "Theory of Engine Manifold Design"; Kinsler et
 * al., "Fundamentals of Acoustics"):
 *  - pipe closed at one end, open to a reservoir at the other: quarter-wave
 *    resonance f = c/(4L); closed at both ends: half-wave f = c/(2L)
 *    (no end correction is modelled, see network.ts);
 *  - steady flow between two reservoirs: Δp = ½ρu²·(ζ_in + 4f·L/D + 1) with the
 *    Blasius friction factor (White, "Fluid Mechanics").
 * Crank train (Pischinger, "Verbrennungsmotoren"; Heywood ch. 2):
 *  - 2nd-order free force of an inline four: F₂ = 4·m_osc·r·ω²·A₂ with the exact
 *    harmonic coefficient A₂ = λ_s + λ_s³/4 + 15λ_s⁵/128 (λ_s = r/l);
 *  - inline six / V12 / flat six fully balanced, cross-plane V8 only a rotating
 *    1st-order moment, flat-plane V8 a 2nd-order force √2 × that of one bank.
 * Valve train: float onset of the dynamic simulation vs. the closed-form limit
 * speed (valvetrain.ts).
 * Engine: closure of balances, crank-torque consistency, ranges from the project
 * specification (VE 0.85–1.05 for NA engines, BSFC best point 230–260 g/kWh,
 * full-load EGT 850–1000 °C) and the trend of runner tuning (longer runner → VE peak
 * at lower speed, Heywood ch. 7).
 */
import { airComposition } from '../thermo/air';
import { buildFuel, FUELS } from '../thermo/fuels';
import { gamma, makeThermoContext, mixThermo, newMixThermo, viscosity } from '../thermo/mixture';
import { makeCam } from '../engine/cam';
import { defaultEngine, defaultOperatingPoint, type EngineConfig } from '../engine/config';
import { EngineSim, type EngineResult } from '../engine/engineSim';
import { firingAngles, freeMassForces, layoutPreset, LAYOUT_NAMES, type LayoutType } from '../engine/layout';
import { GasNetwork } from '../engine/network';
import { findMBT } from '../engine/sweeps';
import { effectiveCam, valveDynamics, DEFAULT_VVA_STATE } from '../engine/valvetrain';
import { valveTiming } from '../engine/cam';
import type { ValidationRow } from './theory';

function row(group: string, name: string, value: number, unit: string, min: number, max: number, source: string, note?: string): ValidationRow {
  return { group, name, value, unit, min, max, source, pass: Number.isFinite(value) && value >= min && value <= max, note };
}

function ctxAir() {
  const ctx = makeThermoContext(buildFuel(FUELS.super95));
  const y = airComposition(300, 1e5, 0);
  return { ctx, y };
}

/** resonance frequency of a pipe: open (reservoir) or closed at the start, closed at the end */
export function pipeResonance(L: number, T: number, openStart: boolean): { f: number; fRef: number } {
  const { ctx, y } = ctxAir();
  const net = new GasNetwork(ctx);
  const amb = net.addNode('amb', 'boundary', 1);
  net.fill(amb, y, T, 1e5);
  const cells = net.addPipe({ name: 'p', length: L, diameter: 0.04, Twall: T, dx: 0.025 }, openStart ? amb : null, null);
  const n = cells.length;
  cells.forEach((c, i) => {
    // fundamental-mode shaped initial disturbance
    const x = (i + 0.5) / n;
    const shape = openStart ? Math.sin((Math.PI / 2) * x) : Math.cos(Math.PI * x);
    net.fill(c, y, T, 1e5 * (1 + 0.01 * shape));
  });
  const dt = 0.8 * net.stableDt();
  const tEnd = (8 * (openStart ? 4 : 2) * L) / Math.sqrt(1.4 * 287 * T);
  const rec: number[] = [];
  const end = cells[n - 1];
  let t = 0;
  while (t < tEnd) {
    net.step(dt);
    t += dt;
    rec.push(end.p);
  }
  const mean = rec.reduce((s, v) => s + v, 0) / rec.length;
  const zc: number[] = [];
  for (let i = 1; i < rec.length; i++) if (rec[i - 1] < mean && rec[i] >= mean) zc.push(i * dt);
  const f = (zc.length - 1) / (zc[zc.length - 1] - zc[0]);
  const th = mixThermo(ctx, y, newMixThermo());
  const c = Math.sqrt(gamma(th, T) * th.R * T);
  return { f, fRef: c / ((openStart ? 4 : 2) * L) };
}

/** steady pipe flow between two reservoirs vs. Bernoulli + losses + Blasius */
export function pipeFrictionFlow(): { mdot: number; mdotRef: number } {
  const { ctx, y } = ctxAir();
  const net = new GasNetwork(ctx);
  const T = 300;
  const p1 = 1.03e5;
  const p2 = 1.0e5;
  const L = 2;
  const D = 0.03;
  const a = net.addNode('a', 'boundary', 1);
  const b = net.addNode('b', 'boundary', 1);
  net.fill(a, y, T, p1);
  net.fill(b, y, T, p2);
  const cells = net.addPipe({ name: 'p', length: L, diameter: D, Twall: T, dx: 0.05 }, a, b);
  for (const c of cells) net.fill(c, y, T, 0.5 * (p1 + p2));
  const dt = 0.8 * net.stableDt();
  for (let i = 0; i < 60000; i++) net.step(dt);
  const links = net.links;
  const mdot = links.reduce((s, l) => s + l.mdot, 0) / links.length;
  // reference: incompressible at mean density, iterate on Re
  const th = mixThermo(ctx, y, newMixThermo());
  const rho = (0.5 * (p1 + p2)) / (th.R * T);
  const A = (Math.PI * D * D) / 4;
  let u = 20;
  for (let it = 0; it < 100; it++) {
    const Re = (rho * u * D) / viscosity(T);
    const f = Re < 2300 ? 16 / Re : 0.0791 * Math.pow(Re, -0.25);
    u = Math.sqrt((2 * (p1 - p2)) / (rho * (0.5 + 4 * f * (L / D) + 1)));
  }
  return { mdot, mdotRef: rho * u * A };
}

/** lowest speed at which the dynamic valve separates from the cam (> 0.05 mm) */
export function floatOnset(cfg: EngineConfig): { onset: number; closedForm: number } {
  const cam = makeCam('intake', effectiveCam('intake', cfg.intakeValve.cam, cfg.valvetrain.vva, DEFAULT_VVA_STATE, 3000));
  const sp = cfg.valvetrain.springI;
  const closedForm = valveDynamics(cam, sp, 3000).floatRpm;
  let onset = NaN;
  for (let n = Math.round(closedForm * 0.85); n < closedForm * 1.3; n += 25) {
    if (valveDynamics(cam, sp, n).maxSeparation > 5e-5) {
      onset = n;
      break;
    }
  }
  return { onset, closedForm };
}

function runSweep(cfg: EngineConfig, rpms: number[], spark: number): EngineResult[] {
  const op0 = { ...defaultOperatingPoint(), sparkAdvance: spark };
  const sim = new EngineSim(cfg, { ...op0, rpm: rpms[0] });
  return rpms.map((rpm) => {
    sim.setOperatingPoint({ ...op0, rpm });
    return sim.runToSteadyState(false);
  });
}

export function runPhase2Validation(onProgress?: (msg: string, frac: number) => void): ValidationRow[] {
  const rows: ValidationRow[] = [];
  const step = (m: string, f: number) => onProgress?.(m, f);

  // ---- gas dynamics ----
  step('Rohrschwingungen (λ/4, λ/2)', 0.02);
  const g = 'Gasdynamik (1D-Rohr)';
  for (const [L, T] of [[0.5, 300], [1.0, 300], [1.0, 900]] as const) {
    const r = pipeResonance(L, T, true);
    rows.push(row(g, `λ/4-Resonanz offen/geschlossen, L = ${L} m, T = ${T} K: f_sim / (c/4L)`, r.f / r.fRef, '-', 0.95, 1.03, 'Winterbone & Pearson; Kinsler et al.', `f = ${r.f.toFixed(1)} Hz, c/4L = ${r.fRef.toFixed(1)} Hz (ohne Mündungskorrektur)`));
  }
  const hw = pipeResonance(0.8, 300, false);
  rows.push(row(g, 'λ/2-Resonanz beidseitig geschlossen, L = 0,8 m: f_sim / (c/2L)', hw.f / hw.fRef, '-', 0.97, 1.03, 'Kinsler et al.', `f = ${hw.f.toFixed(1)} Hz`));
  step('Rohrreibung', 0.08);
  const fr = pipeFrictionFlow();
  rows.push(row(g, 'Stationäre Rohrströmung (2 m × 30 mm, Δp = 30 mbar): ṁ_sim / ṁ_Bernoulli+Blasius', fr.mdot / fr.mdotRef, '-', 0.95, 1.05, 'White: Darcy–Weisbach mit Blasius, Borda–Carnot', `ṁ = ${(fr.mdot * 1000).toFixed(2)} g/s`));

  // ---- crank train ----
  step('Kurbeltrieb: Zündabstände und Massenkräfte', 0.12);
  const k = 'Kurbeltrieb';
  const types = Object.keys(LAYOUT_NAMES) as LayoutType[];
  let even = 0;
  for (const t of types) {
    const l = layoutPreset(t);
    const f = firingAngles(l);
    const n = l.cylinders.length;
    const ok = f.valid && f.intervals.every((x) => Math.abs(x - 720 / n) < 1e-6);
    if (ok) even++;
  }
  rows.push(row(k, `Gleichmäßige Zündabstände 720°/z für alle ${types.length} Bauformen-Presets`, even, 'Anzahl', types.length, types.length, 'Zündfolge × Kröpfung'));
  const m = { r: 0.043, l: 0.139, mOsc: 0.5, mRot: 0.3, rotBalance: 0.5 };
  const rpm = 6000;
  const w = (rpm * Math.PI) / 30;
  const ls = m.r / m.l;
  const A2 = ls + ls ** 3 / 4 + (15 * ls ** 5) / 128;
  const single = m.mOsc * m.r * w * w;
  const r4 = freeMassForces(layoutPreset('R4'), m, rpm);
  rows.push(row(k, 'R4: freie Massenkraft 2. Ordnung / (4·m_osz·r·ω²·A₂)', r4.force2 / (4 * single * A2), '-', 0.99, 1.01, 'Pischinger: Massenausgleich'));
  rows.push(row(k, 'R4: freie Massenkraft 1. Ordnung / (m_osz·r·ω²)', r4.force1 / single, '-', 0, 1e-6, 'Pischinger'));
  for (const t of ['R6', 'V12-60', 'B6'] as LayoutType[]) {
    const b = freeMassForces(layoutPreset(t), m, rpm);
    const worst = Math.max(b.force1, b.force2, b.moment1 / 0.1, b.moment2 / 0.1) / single;
    rows.push(row(k, `${LAYOUT_NAMES[t]}: freie Kräfte und Momente 1./2. Ordnung (bezogen)`, worst, '-', 0, 1e-6, 'Pischinger: vollständig ausgeglichen'));
  }
  const v8c = freeMassForces(layoutPreset('V8-cross'), m, rpm);
  rows.push(row(k, 'V8 Cross-Plane: Massenkraft 2. Ordnung (bezogen)', v8c.force2 / single, '-', 0, 1e-6, 'Pischinger'));
  rows.push(row(k, 'V8 Cross-Plane: umlaufendes Moment 1. Ordnung vorhanden (bezogen auf m·r·ω²·a)', v8c.moment1 / (single * 0.091), '-', 0.5, 20, 'Pischinger: Ausgleich mit Gegengewichten'));
  const v8f = freeMassForces(layoutPreset('V8-flat'), m, rpm);
  rows.push(row(k, 'V8 Flat-Plane: F₂ / F₂(R4)', v8f.force2 / r4.force2, '-', Math.SQRT2 - 1e-3, Math.SQRT2 + 1e-3, 'zwei R4-Bänke unter 90° → √2'));

  // ---- valve train ----
  step('Ventiltrieb', 0.18);
  const v = 'Ventiltrieb';
  const cfg = defaultEngine();
  const fo = floatOnset(cfg);
  rows.push(row(v, 'Ventilflattern: Beginn in der Dynamiksimulation / geschlossene Grenzdrehzahl', fo.onset / fo.closedForm, '-', 0.97, 1.1, 'Einmassenschwinger (Pischinger/Merker; Norton)', `n_Grenz = ${fo.closedForm.toFixed(0)} 1/min, Abheben ab ${fo.onset} 1/min`));
  const vva = { ...cfg.valvetrain.vva, intakePhaser: true };
  const t0 = valveTiming(makeCam('intake', effectiveCam('intake', cfg.intakeValve.cam, vva, DEFAULT_VVA_STATE, 3000)), makeCam('exhaust', cfg.exhaustValve.cam), 0.001);
  const t20 = valveTiming(makeCam('intake', effectiveCam('intake', cfg.intakeValve.cam, vva, { ...DEFAULT_VVA_STATE, intakeAdvance: 20 }, 3000)), makeCam('exhaust', cfg.exhaustValve.cam), 0.001);
  rows.push(row(v, 'Einlass-Nockenversteller +20°KW früh: Zunahme der Überschneidung', t20.overlap - t0.overlap, '°KW', 19.99, 20.01, 'Geometrie der Steuerzeiten'));

  // ---- multi-cylinder engine ----
  step('R4: Drehzahlhochlauf Volllast', 0.25);
  const e = `Mehrzylinder: ${cfg.name}`;
  const rpms = [2000, 3000, 4000, 5000, 6000, 7000, 8000];
  const sweep = runSweep(cfg, rpms, 25);
  const r6 = sweep[rpms.indexOf(6000)];
  rows.push(row(e, 'Energiebilanz geschlossen (6000 1/min)', Math.abs(r6.energyClosure), '-', 0, 1e-3, '1. Hauptsatz'));
  rows.push(row(e, 'Massenbilanz geschlossen (6000 1/min)', Math.abs(r6.massClosure), '-', 0, 3e-3, 'Massenerhaltung'));
  const ves = r6.cylinders.map((c) => c.volEff);
  rows.push(row(e, 'Liefergrad-Streuung der Zylinder (symmetrische 4-2-1-Anlage)', (Math.max(...ves) - Math.min(...ves)) / r6.volEff, '-', 0, 0.03, 'symmetrische Saug-/Abgasanlage'));
  const trace = new EngineSim(cfg, { ...defaultOperatingPoint(), rpm: 4000, sparkAdvance: 25 }).runToSteadyState(true);
  const tq = trace.trace!.torque;
  let mean = 0;
  for (let i = 1; i < tq.length; i++) mean += tq[i];
  mean /= tq.length - 1;
  rows.push(row(e, 'Mittelwert des Kurbelwellen-Momentenverlaufs / effektives Moment aus p·dV', mean / trace.torque, '-', 0.99, 1.01, 'Heywood ch. 2: Kurbeltriebskinematik'));
  let best = sweep[0];
  for (const r of sweep) if (r.volEff > best.volEff) best = r;
  rows.push(row(e, 'Max. Liefergrad Saugmotor (Volllast-Hochlauf)', best.volEff, '-', 0.85, 1.05, 'Spezifikation; Heywood ch. 6'));
  const rated = sweep[rpms.indexOf(7000)];
  rows.push(row(e, 'Abgastemperatur bei Nennleistung (7000 1/min, Volllast)', rated.Texh - 273.15, '°C', 850, 1000, 'Spezifikation; Pischinger', 'massengemittelt am Sammelrohr-Austritt'));
  rows.push(row(e, 'Abgasgegendruck bei Nennleistung (Sammelrohr, Mittelwert)', rated.pExhMean / 1e5, 'bar(a)', 1.05, 1.45, 'typ. Serien-Abgasanlage'));
  step('R4: Bestpunkt b_e (MBT)', 0.6);
  const sim = new EngineSim(cfg, { ...defaultOperatingPoint(), rpm: 3500 });
  const mbt = findMBT(sim, { ...defaultOperatingPoint(), rpm: 3500 }, [5, 45], 1);
  rows.push(row(e, 'Spez. Verbrauch b_e Bestpunkt (3500 1/min, Volllast, MBT, λ = 1)', mbt.result.bsfc, 'g/kWh', 230, 260, 'Spezifikation; Heywood ch. 15'));

  step('Schwingrohr-Abstimmung', 0.75);
  const tune = (len: number) => {
    const c2: EngineConfig = { ...cfg, intake: { ...cfg.intake, runner: { ...cfg.intake.runner, length: len } } };
    const grid = [2500, 3000, 3500, 4000, 4500, 5000, 5500, 6000, 6500, 7000, 7500, 8000];
    const s = runSweep(c2, grid, 25);
    let bi = 0;
    s.forEach((r, i) => {
      if (r.volEff > s[bi].volEff) bi = i;
    });
    return { n: grid[bi], ve: s[bi].volEff };
  };
  const longR = tune(0.55);
  const shortR = tune(0.2);
  rows.push(row(e, 'Schwingrohr: Drehzahl max. Liefergrad kurz (0,2 m) / lang (0,55 m)', shortR.n / longR.n, '×', 1.15, 3.0, 'Heywood ch. 7: Resonanzdrehzahl ∝ 1/L', `lang: ${longR.n} 1/min (λ_L ${longR.ve.toFixed(3)}), kurz: ${shortR.n} 1/min (λ_L ${shortR.ve.toFixed(3)})`));
  step('fertig', 1);
  return rows;
}
