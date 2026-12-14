/**
 * Phase-3 validation: power correction standards, dynamometer, chassis dyno.
 *
 * Correction (DIN 70020; Richtlinie 80/1269/EWG = ISO 1585; SAE J1349):
 *  - each factor is exactly 1 at its own reference conditions and matches hand
 *    calculations;
 *  - physical cross-check: the engine simulation knows nothing about the standards.
 *    Power simulated in very different ambient air and corrected to standard
 *    conditions must reproduce the power simulated directly at the reference
 *    conditions. EWG/ISO and SAE (dry pressure, p^1.2 resp. friction term) are
 *    expected within a few percent; DIN 70020 uses the total pressure (humidity
 *    ignored) and is known to be less accurate (Martyr & Plint ch. 13).
 * Dynamometer (Martyr & Plint ch. 9–10):
 *  - steady point: load-cell torque = engine torque;
 *  - ramp: mechanical energy balance closes; without engine-inertia compensation the
 *    measured torque is low by exactly J_e·α; with compensation it matches;
 *  - speed controller follows the ramp.
 * Chassis dyno:
 *  - energy balance (engine work = losses + brake + ΔE_kin) closes;
 *  - coast-down drag vs. the loss model (drivetrain drag + drum rolling resistance):
 *    lower by the share of the wheel-side inertia that feeds its own losses while
 *    coasting (J_r / (J_r + J_wheel,reflected));
 *  - engine power from wheel + drag power is biased low (load-dependent tooth-mesh
 *    losses, slip, inertia).
 */
import { correctionFactor, type CorrectionStandard } from '../dyno/correction';
import { defaultDynoConfig, runDynoTest } from '../dyno/dynoSim';
import { dragTorque, drivenAxleLoad, rollingResistanceOnRoller, totalRatio } from '../dyno/vehicle';
import { defaultEngine, defaultOperatingPoint, DEFAULT_SETTINGS } from '../engine/config';
import { EngineSim } from '../engine/engineSim';
import type { ValidationRow } from './theory';

function row(group: string, name: string, value: number, unit: string, min: number, max: number, source: string, note?: string): ValidationRow {
  return { group, name, value, unit, min, max, source, pass: Number.isFinite(value) && value >= min && value <= max, note };
}

const si = (p: number, T: number, rh: number) => ({ p, T, rh, ignition: 'si' as const });

export function runPhase3Validation(onProgress?: (msg: string, frac: number) => void): ValidationRow[] {
  const rows: ValidationRow[] = [];
  const step = (m: string, f: number) => onProgress?.(m, f);
  const cfg = defaultEngine();
  const op0 = defaultOperatingPoint();

  // ---- correction formulas ----
  const k = 'Leistungskorrektur';
  rows.push(row(k, 'DIN 70020 bei Bezugsbedingungen (1013 hPa, 20 °C)', correctionFactor('DIN70020', si(101300, 293, 0)).cf, '-', 0.99999, 1.00001, 'DIN 70020'));
  rows.push(row(k, 'EWG 80/1269 bei Bezugsbedingungen (99 kPa trocken, 25 °C)', correctionFactor('EWG80/1269', si(99000, 298, 0)).cf, '-', 0.99999, 1.00001, '80/1269/EWG, ISO 1585'));
  rows.push(row(k, 'SAE J1349 bei Bezugsbedingungen (99 kPa trocken, 25 °C)', correctionFactor('SAEJ1349', si(99000, 298, 0)).cf, '-', 0.99999, 1.00001, 'SAE J1349'));
  rows.push(row(k, 'DIN 70020, 950 hPa / 30 °C: CF / Handrechnung 1,08436', correctionFactor('DIN70020', si(95000, 303, 0)).cf / 1.08436, '-', 0.9999, 1.0001, 'DIN 70020'));
  rows.push(row(k, 'EWG 80/1269 Otto, 90 kPa / 35 °C: CF / Handrechnung 1,14359', correctionFactor('EWG80/1269', si(90000, 308, 0)).cf / 1.14359, '-', 0.9999, 1.0001, '80/1269/EWG Anh. I'));
  rows.push(row(k, 'SAE J1349 Otto, 90 kPa / 35 °C: CF / Handrechnung 1,13961', correctionFactor('SAEJ1349', si(90000, 308, 0)).cf / 1.139605, '-', 0.9999, 1.0001, 'SAE J1349'));

  // ---- physical cross-check: ambient influence vs. standards ----
  step('Umgebungseinfluss: Motor bei verschiedenen Luftzuständen', 0.05);
  const g = 'Umgebungseinfluss (Physik gegen Norm)';
  const opBase = { ...op0, rpm: 5000, throttle: 1, lambda: 0.9, sparkAdvance: 21 };
  const sim = new EngineSim(cfg, opBase, DEFAULT_SETTINGS);
  const power = (a: { p: number; T: number; rh: number }) => {
    sim.setOperatingPoint({ ...opBase, ambient: { ...a } });
    return sim.runToSteadyState(false).power;
  };
  const refs: Record<CorrectionStandard, { p: number; T: number; rh: number }> = {
    none: { p: 101300, T: 293.15, rh: 0 },
    DIN70020: { p: 101300, T: 293.15, rh: 0 },
    'EWG80/1269': { p: 99000, T: 298.15, rh: 0 },
    SAEJ1349: { p: 99000, T: 298.15, rh: 0 },
  };
  const Pref = { DIN70020: power(refs.DIN70020), 'EWG80/1269': power(refs['EWG80/1269']) } as Record<string, number>;
  Pref.SAEJ1349 = Pref['EWG80/1269'];
  const climates = [
    { name: 'heiß/hoch/feucht (920 hPa, 35 °C, 40 % rF)', a: { p: 92000, T: 308.15, rh: 0.4 } },
    { name: 'kalt (1020 hPa, 15 °C, 60 % rF)', a: { p: 102000, T: 288.15, rh: 0.6 } },
    { name: 'Höhe (850 hPa, 20 °C, 30 % rF)', a: { p: 85000, T: 293.15, rh: 0.3 } },
  ];
  climates.forEach((c, i) => {
    step(`Umgebungseinfluss: ${c.name}`, 0.08 + 0.05 * i);
    const P = power(c.a);
    for (const std of ['EWG80/1269', 'SAEJ1349', 'DIN70020'] as const) {
      const cf = correctionFactor(std, si(c.a.p, c.a.T, c.a.rh)).cf;
      const din = std === 'DIN70020';
      rows.push(
        row(
          g,
          `${c.name}: P·CF(${std}) / P bei Bezugsbedingungen`,
          (P * cf) / Pref[std],
          '-',
          din ? 0.92 : 0.97,
          din ? 1.08 : 1.03,
          din ? 'DIN 70020; Martyr & Plint ch. 13' : std === 'SAEJ1349' ? 'SAE J1349' : 'ISO 1585 / 80/1269/EWG',
          `P = ${(P / 1000).toFixed(1)} kW, CF = ${cf.toFixed(4)}, P_Bezug = ${(Pref[std] / 1000).toFixed(1)} kW${din ? ' (DIN: Gesamtdruck, Feuchte unberücksichtigt)' : ''}`,
        ),
      );
    }
  });

  // ---- engine dyno ----
  const e = 'Motorprüfstand (Wirbelstrombremse, Drehzahlregler)';
  step('Motorprüfstand: Stufentest', 0.25);
  const dS = defaultDynoConfig();
  dS.test = { ...dS.test, mode: 'steady', steadyPoints: [3000, 5000], settleTime: 1.0, measureTime: 0.4 };
  const steady = runDynoTest(cfg, dS, op0, DEFAULT_SETTINGS);
  for (const p of steady.points) {
    rows.push(row(e, `Stufentest ${Math.round(p.rpm / 100) * 100} 1/min: Moment Kraftmessdose / Motormoment`, p.torque / p.torqueTrue, '-', 0.995, 1.005, 'Martyr & Plint ch. 10 (Pendelmaschine)', `${p.torque.toFixed(1)} / ${p.torqueTrue.toFixed(1)} Nm`));
  }
  const devS = steady.points.length ? Math.max(...steady.points.map((p, i) => Math.abs(p.rpm - dS.test.steadyPoints[i]))) : NaN;
  rows.push(row(e, 'Stufentest: max. Drehzahlabweichung im Messfenster', devS, '1/min', 0, 10, 'Martyr & Plint ch. 9 (n-Regelung)'));

  step('Motorprüfstand: Rampe ohne Motor-Trägheitskompensation', 0.4);
  const dR = defaultDynoConfig();
  dR.test = { ...dR.test, mode: 'ramp', startRpm: 3000, endRpm: 4200, rampRate: 600 };
  const ramp = runDynoTest(cfg, dR, op0, DEFAULT_SETTINGS);
  rows.push(row(e, 'Rampe 600 1/min/s: Energiebilanz Welle (Motorarbeit = Bremsarbeit + ΔE_kin)', Math.abs(ramp.energyClosure), '-', 0, 1e-3, '1. Hauptsatz (Mechanik)'));
  const Je = cfg.masses.crankJ + cfg.masses.flywheelJ;
  let def = 0;
  let exp = 0;
  let trk = 0;
  let n = 0;
  const S = ramp.samples;
  for (let i = 0; i < S.t.length; i++) {
    if (S.phase[i] !== 1) continue;
    def += S.torqueTrue[i] - S.torqueMeas[i];
    exp += (Je * S.alpha[i] * Math.PI) / 30;
    trk += Math.abs(S.rpm[i] - S.rpmSet[i]);
    n++;
  }
  rows.push(row(e, 'Rampe: Momentendefizit gegenüber Motor / J_Motor·α', def / exp, '-', 0.9, 1.1, 'Newton: J·α beschleunigt das Schwungrad', `mittleres Defizit ${(def / n).toFixed(2)} Nm, J·α ${(exp / n).toFixed(2)} Nm`));
  rows.push(row(e, 'Rampe: mittlere Regelabweichung Drehzahl', trk / n, '1/min', 0, 30, 'Kessler, symmetrisches Optimum (Typ-2-Regelkreis)', 'Typ-2-Kreis: Rest aus steigendem Motormoment e ≈ −dT/dt / K_i'));

  step('Motorprüfstand: Rampe mit Motor-Trägheitskompensation', 0.55);
  const dC = defaultDynoConfig();
  dC.test = { ...dR.test };
  dC.inertiaCompensation = { dyno: true, engine: true };
  const comp = runDynoTest(cfg, dC, op0, DEFAULT_SETTINGS);
  let rel = 0;
  let m = 0;
  for (let i = 0; i < comp.samples.t.length; i++) {
    if (comp.samples.phase[i] !== 1) continue;
    rel += comp.samples.torqueMeas[i] / comp.samples.torqueTrue[i];
    m++;
  }
  rows.push(row(e, 'Rampe mit vollständiger Trägheitskompensation: Messmoment / Motormoment (Mittel)', rel / m, '-', 0.99, 1.01, 'Martyr & Plint ch. 10'));

  // ---- chassis dyno ----
  const c = 'Rollenprüfstand (Fahrzeug, Reifen, Auslauf)';
  step('Rollenprüfstand: Rampe im 4. Gang mit Auslauf', 0.7);
  const dV = defaultDynoConfig();
  dV.type = 'chassis';
  dV.test = { ...dV.test, mode: 'ramp', startRpm: 3000, endRpm: 4500, rampRate: 150, coastDown: true, coastDownEnd: 60 };
  const ch = runDynoTest(cfg, dV, op0, DEFAULT_SETTINGS);
  rows.push(row(c, 'Energiebilanz (Motorarbeit = Verluste + Bremse + ΔE_kin)', Math.abs(ch.energyClosure), '-', 0, 5e-3, '1. Hauptsatz (Mechanik)', 'Rest: quasistatische Schlupfnachführung'));
  const v = dV.vehicle;
  const vRef = 80;
  const vk = vRef / 3.6;
  const ww = vk / v.wheelRadius;
  const Ploss = dragTorque(v, ww) * ww + rollingResistanceOnRoller(v, dV.roller.radius) * drivenAxleLoad(v) * vk;
  const coast = ch.coast;
  let Pmeas = NaN;
  if (coast) {
    for (let i = 0; i < coast.speed.length - 1; i++)
      if (coast.speed[i] >= vRef && coast.speed[i + 1] < vRef) {
        const f = (coast.speed[i] - vRef) / (coast.speed[i] - coast.speed[i + 1]);
        Pmeas = coast.loss[i] + f * (coast.loss[i + 1] - coast.loss[i]);
      }
  }
  const kk = dV.roller.radius / v.wheelRadius;
  const i = totalRatio(v);
  const Jside = kk * kk * (v.wheelJ + v.drivelineJ + i * i * v.inputJ);
  const share = dV.roller.J / (dV.roller.J + Jside);
  rows.push(
    row(c, 'Auslauf: Schleppleistung bei 80 km/h / Verlustmodell × J_R/(J_R + J_Rad)', Pmeas / (Ploss * share), '-', 0.97, 1.03, 'ISO 28580 (Rollwiderstand auf der Rolle); Naunheimer (Getriebeverluste)', `gemessen ${(Pmeas / 1000).toFixed(2)} kW, Modell ${(Ploss / 1000).toFixed(2)} kW, Trägheitsanteil Rolle ${share.toFixed(3)}`),
  );
  const mid = ch.points.filter((p) => Number.isFinite(p.power));
  let ratio = 0;
  for (const p of mid) ratio += p.power / p.powerTrue;
  ratio /= Math.max(mid.length, 1);
  rows.push(row(c, 'Motorleistung aus Rad + Schlepp / wahre Motorleistung (Mittel der Rampe)', ratio, '-', 0.88, 1.0, 'Verfahren Radleistung + Schleppleistung', 'systematisch zu niedrig: lastabhängige Verzahnungsverluste, Schlupf, Trägheit'));
  step('fertig', 1);
  return rows;
}
