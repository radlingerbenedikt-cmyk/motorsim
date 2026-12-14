/**
 * Phase-4 validation: injection hardware, mixture formation, wide-band λ, ECU.
 *
 * Engine side (independent of any calibration):
 *  - injector: delivered mass = ρ·Q_ref·√(Δp/Δp_ref)·(t_i − t_d) (Bosch, Ottomotor-Management);
 *  - ECU-driven fuel system with the same fuel as the ideal test-bench fuelling gives the
 *    same torque (the coupling adds no energy and loses none, apart from the liquid wall
 *    loss on the warm port, < 1 %);
 *  - wall film (x-τ, Aquino SAE 810494): in steady state the film delivers what is
 *    deposited – consumption = gas-phase fuel + liquid loss;
 *  - wide-band λ from the exhaust atom balance equals the supplied air/fuel ratio in the
 *    steady state (O balance, Brettschneider 1979; the trapped λ differs by the residual gas);
 *  - per-cylinder spark cut: with half of the cylinders cut the torque lies between the
 *    motored and the fired engine; the fired cylinders keep the work per unit of inducted air
 *    of the fully fired engine (their air itself changes with the exhaust gas dynamics).
 * ECU (needs the base calibration):
 *  - speed-density open loop: λ within ±6 % of the target with the generated VE table
 *    (charge-temperature model and table interpolation are the remaining errors);
 *  - closed loop: an injector entered 10 % too large in the ECU is corrected to the λ
 *    target; STFT + LTFT ≈ +10 %;
 *  - autotune: two correction steps z·(λ/λ_target) on the cells around the point remove a
 *    deliberate −15 % VE error (the first lands within a few %, MAP feedback).
 */
import { defaultEngine, defaultOperatingPoint, DEFAULT_SETTINGS, type EngineConfig, type OperatingPoint } from '../engine/config';
import { EngineSim, type EngineResult } from '../engine/engineSim';
import { DEFAULT_INJECTOR, injectedMass, injectorDeadTime, injectorMassFlow } from '../engine/injector';
import { cloneEcu, defaultEcuConfig, ecuEngineData, type EcuConfig } from '../ecu/config';
import { EcuHarness, type HarnessInputs } from '../ecu/harness';
import { lookup, lookupCells } from '../ecu/tables';
import type { ValidationRow } from './theory';

function row(group: string, name: string, value: number, unit: string, min: number, max: number, source: string, note?: string): ValidationRow {
  return { group, name, value, unit, min, max, source, pass: Number.isFinite(value) && value >= min && value <= max, note };
}

/** runs the engine at fixed speed under ECU control; returns the last cycle and the harness */
function ecuPoint(cfg: EngineConfig, ecu: EcuConfig, op0: OperatingPoint, rpm: number, pedal: number, cycles: number) {
  const h = new EcuHarness(ecu, true, 0.2);
  const inp: HarnessInputs = { rpm, pedal, coolant: 363, pAmb: op0.ambient.p, Tamb: op0.ambient.T, vbat: 14, speed: 0, launch: false, clutch: false, dt: 120 / rpm };
  const sim = new EngineSim(cfg, { ...op0, rpm, throttle: 0.2 }, DEFAULT_SETTINGS);
  let r: EngineResult = sim.runToSteadyState(false);
  for (let k = 0; k < cycles; k++) {
    const a = h.apply(sim, r, inp, k === 0);
    sim.setOperatingPoint({ ...op0, rpm, throttle: a.throttle, vva: a.vva });
    r = sim.runCycle(false);
  }
  return { r, h };
}

const meanLambda = (r: EngineResult) => r.lambdaExhaust.reduce((a, b) => a + b, 0) / r.lambdaExhaust.length;

export function runPhase4Validation(onProgress?: (msg: string, frac: number) => void): ValidationRow[] {
  const rows: ValidationRow[] = [];
  const step = (m: string, f: number) => onProgress?.(m, f);
  const cfg = defaultEngine();
  const op0 = defaultOperatingPoint();
  const nCyl = cfg.layout.cylinders.length;

  // ---- injector ----
  const g = 'Einspritzventil & Gemischbildung';
  {
    const ti = 6e-3;
    const m = injectedMass(DEFAULT_INJECTOR, ti, 0.04, 14, 50e3, 1e5, 745).mass;
    const exact = injectorMassFlow(DEFAULT_INJECTOR, 3e5, 745) * (ti - injectorDeadTime(DEFAULT_INJECTOR, 14, 3e5));
    rows.push(row(g, 'Einspritzmenge / ρ·Q·(t_i − t_tot), 6 ms @ 14 V', m / exact, '-', 0.999999, 1.000001, 'Bosch Ottomotor-Management'));
  }

  // ---- ECU-driven fuel system vs ideal fuelling ----
  step('Motor mit ECU-Kraftstoffsystem gegen ideale Gemischbildung', 0.05);
  const opW = { ...op0, rpm: 4000, throttle: 1, lambda: 0.9, sparkAdvance: 22 };
  const sim = new EngineSim(cfg, opW, DEFAULT_SETTINGS);
  const ideal = sim.runToSteadyState(false);
  const fuelCyl = ideal.mAir / nCyl / (0.9 * sim.fuel.afrStoich);
  const z = nCyl;
  sim.setControl({ fuel: new Array(z).fill(fuelCyl), injAngle: new Array(z).fill(120), eoi: 90, spark: new Array(z).fill(22), ignite: new Array(z).fill(true) }, true);
  let rc = sim.runCycle(false);
  for (let k = 0; k < 25; k++) rc = sim.runCycle(false);
  rows.push(row(g, '4000 1/min Volllast: Moment ECU-Kraftstoffsystem / ideal (gleiche Menge)', rc.torque / ideal.torque, '-', 0.99, 1.01, 'Energieerhaltung', `${rc.torque.toFixed(1)} / ${ideal.torque.toFixed(1)} Nm`));
  rows.push(
    row(g, 'Wandfilm stationär: Verbrauch / (Gasphase + Flüssigverlust)', rc.mFuelInjected / (rc.mFuel + rc.mFuelLost), '-', 0.99, 1.01, 'x-τ-Modell, Aquino SAE 810494', `Film ${((rc.filmMass / z) * 1e6).toFixed(1)} mg je Kanal`),
  );
  // The probe sees the exhaust: in the steady state its λ is the supplied air/fuel ratio.
  // (λ im Zylinder additionally counts the O₂/air of the residual gas.)
  const lamSupplied = rc.mAir / (rc.mFuel * sim.fuel.afrStoich);
  rows.push(row(g, 'Breitband-λ (Abgas-Atombilanz) / zugeführtes Luft-Kraftstoff-Verhältnis', meanLambda(rc) / lamSupplied, '-', 0.98, 1.02, 'Brettschneider 1979; Heywood Kap. 4.9', `λ zugeführt ${lamSupplied.toFixed(3)}`));

  // ---- per-cylinder spark cut ----
  step('Zündunterbrechung je Zylinder', 0.15);
  {
    const opC = { ...op0, rpm: 5000, throttle: 1, lambda: 0.9, sparkAdvance: 24 };
    const s2 = new EngineSim(cfg, opC, DEFAULT_SETTINGS);
    const fired = s2.runToSteadyState(false);
    const f = fired.mAir / nCyl / (0.9 * s2.fuel.afrStoich);
    const ctl = (ignite: boolean[]) => ({ fuel: new Array(z).fill(f), injAngle: new Array(z).fill(150), eoi: 150, spark: new Array(z).fill(24), ignite });
    s2.setControl(ctl(new Array(z).fill(false)), true);
    let mot = s2.runCycle(false);
    for (let k = 0; k < 8; k++) mot = s2.runCycle(false);
    s2.setControl(ctl(Array.from({ length: z }, (_, i) => i % 2 === 0)), false);
    let half = s2.runCycle(false);
    for (let k = 0; k < 8; k++) half = s2.runCycle(false);
    // The torque is not simply the mean of fired and motored: the cold, low-pressure exhaust
    // pulses of the cut cylinders change the scavenging of the fired ones (tuned exhaust,
    // Heywood ch. 6.8), so these breathe differently. The work per unit of inducted air of a
    // fired cylinder must stay that of the fully fired engine (same λ-range, same spark).
    const firedCyl = half.cylinders.filter((_, i) => i % 2 === 0);
    const perAir = (c: { imepGross: number; air: number }) => c.imepGross / c.air;
    const halfPerAir = firedCyl.reduce((a, c) => a + perAir(c), 0) / firedCyl.length;
    const fullPerAir = fired.cylinders.reduce((a, c) => a + perAir(c), 0) / fired.cylinders.length;
    const airRatio = firedCyl.reduce((a, c) => a + c.air, 0) / firedCyl.length / (fired.cylinders.reduce((a, c) => a + c.air, 0) / fired.cylinders.length);
    rows.push(
      row('Begrenzer (Zündunterbrechung)', '50 % ohne Zündung: Moment zwischen geschleppt und gefeuert (Anteil)', (half.torque - mot.torque) / (fired.torque - mot.torque), '-', 0.3, 0.6, 'Arbeit je Zylinder, Gasdynamik', `${half.torque.toFixed(1)} Nm; gefeuert ${fired.torque.toFixed(1)}, geschleppt ${mot.torque.toFixed(1)} Nm; Luft der gefeuerten Zylinder ${((airRatio - 1) * 100).toFixed(0)} %`),
    );
    rows.push(
      row('Begrenzer (Zündunterbrechung)', 'gefeuerte Zylinder: p_mi je Luftmasse / voll gefeuert', halfPerAir / fullPerAir, '-', 0.93, 1.05, 'Heywood Kap. 5.5 (Wirkungsgrad über λ)', `λ der gefeuerten Zylinder ${(firedCyl.reduce((a, c) => a + c.lambdaTrapped, 0) / firedCyl.length).toFixed(2)}`),
    );
    rows.push(row('Begrenzer (Zündunterbrechung)', 'Aussetzerzähler bei 2 von 4 Zylindern ohne Zündung', half.misfires, '-', 2, 2, 'Zählung je Arbeitsspiel'));
  }

  // ---- ECU with the base calibration ----
  const base = defaultEcuConfig(ecuEngineData(cfg));
  const g2 = 'ECU Speed-Density (Basiskalibrierung)';
  const pts: [number, number][] = [
    [2000, 0.25],
    [3500, 0.4],
    [5000, 1],
  ];
  pts.forEach(([rpm, pedal], i) => {
    step(`ECU offen: ${rpm} 1/min, Pedal ${pedal * 100} %`, 0.25 + 0.15 * i);
    const e = cloneEcu(base);
    e.closedLoop.enabled = false;
    e.closedLoop.ltft = false;
    const { r, h } = ecuPoint(cfg, e, op0, rpm, pedal, 30);
    const info = h.last!.out.info;
    rows.push(
      row(g2, `${rpm} 1/min, Pedal ${pedal * 100} % (MAP ${(r.pPlenumMean / 1000).toFixed(0)} kPa): λ_ist / λ_soll ohne Regelung`, meanLambda(r) / info.lambdaTarget, '-', 0.94, 1.06, 'Kennfeld aus dem Motormodell erzeugt', `Luft ECU ${info.airMass.toFixed(0)} / real ${((r.mAir / nCyl) * 1e6).toFixed(0)} mg`),
    );
  });

  // ---- closed loop corrects an injector error ----
  step('Lambdaregelung: Einspritzventil in der ECU 10 % zu groß', 0.75);
  {
    const e = cloneEcu(base);
    e.injector.flowCcMin *= 1.1;
    const { r, h } = ecuPoint(cfg, e, op0, 3000, 0.2, 160);
    const info = h.last!.out.info;
    rows.push(row('ECU Lambdaregelung', 'Injektor 10 % zu groß eingetragen: λ_ist / λ_soll nach 6 s', meanLambda(r) / info.lambdaTarget, '-', 0.985, 1.015, 'Bosch Lambda-Regelung', `STFT ${info.stft.toFixed(1)} %, LTFT ${info.ltft.toFixed(1)} %`));
    rows.push(row('ECU Lambdaregelung', 'Gesamtkorrektur STFT + LTFT (erwartet ≈ +10 %)', info.stft + info.ltft, '%', 7, 13, 'Q_ECU/Q_real = 1,1'));
  }

  // ---- autotune ----
  step('Autotune: VE 15 % zu niedrig', 0.88);
  {
    const e = cloneEcu(base);
    e.closedLoop.enabled = false;
    e.closedLoop.ltft = false;
    const ratio = (p: ReturnType<typeof ecuPoint>) => meanLambda(p.r) / p.h.last!.out.info.lambdaTarget;
    const ref = ratio(ecuPoint(cfg, e, op0, 3000, 0.3, 30));
    e.tables.ve.z = e.tables.ve.z.map((v) => v * 0.85);
    // Speed-density: the leaner mixture changes the manifold pressure slightly and with it
    // the ECU's air estimate (VE rises steeply with MAP at part load) – so one step does not
    // land exactly; like the "VE Analyze" of standalone ECUs the map is driven twice.
    const corrs: number[] = [];
    let last = ecuPoint(cfg, e, op0, 3000, 0.3, 30);
    for (let it = 0; it < 2; it++) {
      const s = last.h.last!.sensors;
      const corr = ratio(last);
      corrs.push(corr);
      // single measured point: the cells around it take its factor (weighted mean of one point)
      for (const c of lookupCells(e.tables.ve, { rpm: s.rpm, map: s.map })) if (c.weight > 0) e.tables.ve.z[c.index] *= corr;
      last = ecuPoint(cfg, e, op0, 3000, 0.3, 30);
    }
    const s = last.h.last!.sensors;
    rows.push(row('ECU Autotune', 'VE −15 %: (λ_ist/λ_soll) / Wert ohne Fehler, erwartet 1/0,85 = 1,176', corrs[0] / ref, '-', 1.12, 1.24, 'λ ∝ 1/VE_ECU, MAP-Rückwirkung', `Schritt 1: ${corrs[0].toFixed(3)}, Schritt 2: ${corrs[1].toFixed(3)}`));
    rows.push(
      row('ECU Autotune', 'nach zwei Korrekturschritten z·(λ_ist/λ_soll)', ratio(last), '-', 0.98, 1.02, 'Kennfeld-Abfahren mit Breitbandsonde', `VE am Punkt ${lookup(e.tables.ve, { rpm: s.rpm, map: s.map }).toFixed(1)} %`),
    );
  }
  step('fertig', 1);
  return rows;
}
