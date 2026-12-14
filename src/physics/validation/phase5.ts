/**
 * Phase-5 validation: charging, knock, cycle-to-cycle variation, ECU boost and knock
 * control, damage model.
 *
 * Charging (turbo engine, test-bench boost controller):
 *  - rotor power balance in the steady state: P_T − P_C − P_Lager = J·ω·dω/dt → 0;
 *  - compressor outlet temperature from the first law with the isentropic efficiency of
 *    the map: T₂ = T₁·(1 + (Π^((κ−1)/κ) − 1)/η_s,C)  (Heywood eq. 6.33; Pischinger Bd. II);
 *  - energy and mass closure of the coupled engine/turbo gas network (< 1 % / 0.5 %);
 *  - torque scales with the charge density: (M_T/M_S)/(p_Saug,T/p_Saug,S) ≈ 0.8…1.05 (charge
 *    temperature after the cooler, exhaust back pressure; Heywood ch. 6.8);
 *  - charge-air cooler effectiveness ε = (T₂ − T_LLK)/(T₂ − T_U) within 0.5…0.95;
 *  - wastegate on its spring alone: boost between the spring cracking pressure and
 *    cracking + full-stroke pressure (+ throttle/cooler losses);
 *  - turbo lag: plenum pressure t₉₀ after a throttle step 0.2…3 s, rising with the rotor
 *    inertia (J·ω·dω/dt = ΔP);
 *  - Roots blower (positive displacement): boost already at 2000 1/min.
 * Knock (Douaud-Eyzat ignition delay, Livengood–Wu integral):
 *  - ignition delay equals the published correlation (SAE 780080) at a reference point;
 *  - higher octane number, cooler charge air (intercooler) and later spark reduce the knock
 *    intensity (Heywood ch. 9.6).
 * Cycle-to-cycle variation: COV(imep) at λ = 1 part load 0.5–5 % (Heywood ch. 9.4: < 10 %
 *  for drivability, typical 1–3 %), larger for lean mixture.
 * ECU: boost PID holds the target within ±3 kPa; knock control retards a knocking engine.
 * Damage: conrod tension threshold from m·r·ω²·(1 + λ_Pl); sustained knock breaks the ring
 *  land; oil pressure falls with temperature (Vogel viscosity) and is capped by the relief
 *  valve; turbo overspeed above 110 % bursts the wheel in one cycle.
 */
import { defaultEngine, defaultOperatingPoint, DEFAULT_SETTINGS, turboEngine, type EngineConfig, type OperatingPoint } from '../engine/config';
import { EngineSim, type EngineResult } from '../engine/engineSim';
import { BOOST_PRESETS } from '../boost/config';
import { ignitionDelay } from '../combustion/knock';
import { DamageModel, oilPressure } from '../engine/damage';
import { makeGeometry } from '../engine/geometry';
import { defaultDynoConfig, runDynoTest } from '../dyno/dynoSim';
import { defaultEcuConfig, ecuEngineData } from '../ecu/config';
import type { ValidationRow } from './theory';

function row(group: string, name: string, value: number, unit: string, min: number, max: number, source: string, note?: string): ValidationRow {
  return { group, name, value, unit, min, max, source, pass: Number.isFinite(value) && value >= min && value <= max, note };
}

const KAPPA_AIR = 1.4;

function steady(cfg: EngineConfig, op: OperatingPoint): EngineResult {
  return new EngineSim(cfg, op, DEFAULT_SETTINGS).runToSteadyState(false);
}

export function runPhase5Validation(onProgress?: (msg: string, frac: number) => void): ValidationRow[] {
  const rows: ValidationRow[] = [];
  const step = (m: string, f: number) => onProgress?.(m, f);
  const op0 = defaultOperatingPoint();
  const pAmb = op0.ambient.p;

  // ---------------- charging ----------------
  const gB = 'Aufladung';
  step('Turbomotor Volllast 3000 1/min', 0);
  const tcfg = turboEngine();
  const opT: OperatingPoint = { ...op0, rpm: 3000, throttle: 1, lambda: 0.85, sparkAdvance: 12, boostTarget: 0.8e5 };
  const rT = steady(tcfg, opT);
  const tu = rT.boost!.turbos[0];
  rows.push(
    row(gB, 'Läufer-Leistungsbilanz (P_T − P_V − P_Lager)/P_T', (tu.powerTurbine - tu.powerCompressor - tu.powerBearing) / tu.powerTurbine, '-', -0.03, 0.03, 'J·ω·dω/dt = P_T − P_V − P_L = 0 im Beharrungszustand'),
  );
  const kExp = (KAPPA_AIR - 1) / KAPPA_AIR;
  const T2calc = tu.T1 * (1 + (Math.pow(tu.pr, kExp) - 1) / tu.eta);
  rows.push(row(gB, 'Verdichteraustrittstemperatur T₂ / T₂(Isentrope, η_s)', rT.boost!.T2 / T2calc, '-', 0.97, 1.03, 'Heywood Gl. 6.33: T₂ = T₁(1 + (Π^((κ−1)/κ) − 1)/η_s)', `T₂ ${(rT.boost!.T2 - 273.15).toFixed(0)} °C, Π ${tu.pr.toFixed(2)}, η ${tu.eta.toFixed(3)}`));
  rows.push(row(gB, 'Energiebilanz Motor + Turbolader', rT.energyClosure, '-', -0.01, 0.01, '1. Hauptsatz über das Arbeitsspiel inkl. Wellenarbeit der Strömungsmaschinen'));
  rows.push(row(gB, 'Massenbilanz Motor + Turbolader', rT.massClosure, '-', -0.005, 0.005, 'Massenerhaltung im Gasnetz'));
  rows.push(row(gB, 'Saugrohrdruck − Soll (Prüfstands-Ladedruckregler)', (rT.pPlenumMean - pAmb - opT.boostTarget!) / 1000, 'kPa', -4, 4, 'Integralregler auf das Wastegate'));
  step('Saugmotor-Vergleich', 0.1);
  const ncfg = turboEngine();
  BOOST_PRESETS.sauger.apply(ncfg.boost);
  const rN = steady(ncfg, { ...opT, boostTarget: null });
  rows.push(
    row(gB, 'Moment-/Dichteverhältnis (M_T/M_S)/(p_T/p_S)', rT.torque / rN.torque / (rT.pPlenumMean / rN.pPlenumMean), '-', 0.75, 1.05, 'Heywood Kap. 6.8: Moment ∝ Ladungsdichte; Abzüge durch Ladelufttemperatur und Abgasgegendruck', `${rN.torque.toFixed(0)} → ${rT.torque.toFixed(0)} Nm`),
  );
  const b = rT.boost!;
  rows.push(row(gB, 'Ladeluftkühler-Wirkungsgrad ε im Betrieb', (b.T2 - b.TIC) / (b.T2 - op0.ambient.T), '-', 0.5, 0.95, 'ε = (T₂ − T_LLK)/(T₂ − T_U), NTU-Methode (VDI-Wärmeatlas)'));
  step('Wastegate nur Feder', 0.2);
  const rW = steady(tcfg, { ...opT, rpm: 4500, boostTarget: null });
  const wg = tcfg.boost.turbo.wastegate;
  rows.push(
    row(gB, 'Grundladedruck nur mit Wastegate-Feder (rel.)', (rW.pPlenumMean - pAmb) / 1e5, 'bar', (wg.springPressure - 0.15e5) / 1e5, (wg.springPressure + wg.fullOpenDelta + 0.2e5) / 1e5, 'Kräftegleichgewicht an der Dose: (p₂ − p_U)·A_Dose = F_Feder + c·Hub'),
  );
  step('Turboloch (Lastsprung)', 0.3);
  const lag = (J: number) => {
    const c = turboEngine();
    c.boost.turbo.inertia = J;
    const d = defaultDynoConfig();
    d.damage = false;
    d.test.mode = 'loadstep';
    d.test.startRpm = 2500;
    d.test.throttle = 0.05;
    d.test.stepThrottle = 1;
    d.test.stepTime = 0.5;
    d.test.stepHold = 3.5;
    d.test.boostTarget = 180;
    const r = runDynoTest(c, d, { ...op0, lambda: 0.85 }, DEFAULT_SETTINGS);
    const S = r.samples;
    const tStep = S.t.find((t, k) => S.phase[k] === 1 && t > 0)! + d.test.stepTime;
    let p0 = NaN;
    let pEnd = NaN;
    for (let k = 0; k < S.t.length; k++) {
      if (S.t[k] <= tStep) p0 = S.map[k];
      pEnd = S.map[k];
    }
    const p90 = p0 + 0.9 * (pEnd - p0);
    const k90 = S.t.findIndex((t, k) => t > tStep && S.map[k] >= p90);
    return { t90: k90 >= 0 ? S.t[k90] - tStep : NaN, p0, pEnd };
  };
  const J0 = tcfg.boost.turbo.inertia;
  const l1 = lag(J0);
  step('Turboloch, 3-fache Läuferträgheit', 0.45);
  const l3 = lag(3 * J0);
  rows.push(row(gB, 'Turboloch t₉₀ Saugrohrdruck nach Vollgas-Sprung (2500 1/min)', l1.t90, 's', 0.2, 3, 'Läuferträgheit + Füllung der Ladeluftstrecke', `${l1.p0.toFixed(2)} → ${l1.pEnd.toFixed(2)} bar`));
  rows.push(row(gB, 'Turboloch: t₉₀(3·J)/t₉₀(J)', l3.t90 / l1.t90, '-', 1.3, 4, 'J·ω·dω/dt = ΔP: größere Trägheit → langsamerer Hochlauf'));
  step('Roots-Kompressor', 0.6);
  const rcfg = turboEngine();
  BOOST_PRESETS.roots.apply(rcfg.boost);
  const rR = steady(rcfg, { ...opT, rpm: 2000, boostTarget: null });
  rows.push(row(gB, 'Roots-Kompressor: Saugrohrdruck bei 2000 1/min', rR.pPlenumMean / 1e5, 'bar', 1.15, 2, 'Verdränger: Fördermenge ∝ Drehzahl, Ladedruck ab niedriger Drehzahl', `Antriebsmoment ${rR.superchargerTorque.toFixed(1)} Nm`));

  // ---------------- knock ----------------
  const gK = 'Klopfen';
  // Douaud & Eyzat (SAE 780080): τ = 17.68 ms·(ON/100)^3.402·p[atm]^−1.7·exp(3800/T)
  const tauRef = 17.68e-3 * Math.pow(0.95, 3.402) * Math.pow(40, -1.7) * Math.exp(3800 / 900);
  rows.push(row(gK, 'Zündverzug Douaud-Eyzat (OZ 95, 40 atm, 900 K, φ = 1)', ignitionDelay(95, 40 * 101325, 900, 1) / tauRef, '-', 0.999, 1.001, 'Douaud & Eyzat 1978, SAE 780080', `τ = ${(tauRef * 1e3).toFixed(3)} ms`));
  step('Klopfen: Oktanzahl / Ansaugtemperatur / Zündung', 0.65);
  const ncfg2 = { ...defaultEngine(), fuelId: 'super95' };
  const opK: OperatingPoint = { ...op0, rpm: 2000, throttle: 1, lambda: 0.9, sparkAdvance: 34 };
  const k95 = steady(ncfg2, opK).mapoMax;
  const k102 = steady({ ...ncfg2, fuelId: 'racing102' }, opK).mapoMax;
  const kLate = steady(ncfg2, { ...opK, sparkAdvance: 16 }).mapoMax;
  rows.push(row(gK, 'Klopfintensität bei 34° v.OT, Super 95', k95 / 1e5, 'bar', 0.1, 20, 'Heywood Kap. 9.6: Volllast, früher Zündwinkel klopft'));
  rows.push(row(gK, 'MAPO Racing 102 / Super 95', k102 / k95, '-', 0, 0.8, 'höhere Oktanzahl → längerer Zündverzug'));
  // charge-air temperature: turbo engine with and without intercooler, same boost and spark
  const icOn = steady(tcfg, { ...opT, sparkAdvance: 16 });
  const noIc = turboEngine();
  noIc.boost.intercooler.enabled = false;
  const icOff = steady(noIc, { ...opT, sparkAdvance: 16 });
  rows.push(
    row(gK, 'Klopfbeginn ohne LLK − mit LLK (heißere Ladeluft)', icOff.cylinders[0].knockOnset - icOn.cylinders[0].knockOnset, '°KW', -40, -3, 'heißere Endgasladung → kürzerer Zündverzug (Heywood Kap. 9.6.3)', `Ladeluft ${(icOn.boost!.TIC - 273.15).toFixed(0)} / ${(icOff.boost!.TIC - 273.15).toFixed(0)} °C, MAPO ${(icOn.mapoMax / 1e5).toFixed(1)} / ${(icOff.mapoMax / 1e5).toFixed(1)} bar`),
  );
  rows.push(row(gK, 'MAPO bei 16° v.OT', kLate / 1e5, 'bar', 0, 0.05, 'Spätzündung: niedrigerer Druck/Temperatur im Endgas'));

  // ---------------- cycle-to-cycle variation ----------------
  const gC = 'Zyklenschwankungen';
  step('Zyklenschwankungen', 0.72);
  const cov = (lambda: number) => {
    const sim = new EngineSim(defaultEngine(), { ...op0, rpm: 2000, throttle: 0.25, lambda, sparkAdvance: 30 }, DEFAULT_SETTINGS);
    sim.runToSteadyState(false);
    sim.setCycleVariation(7);
    const v: number[] = [];
    for (let k = 0; k < 40; k++) v.push(sim.runCycle(false).imepNet);
    const m = v.reduce((a, x) => a + x, 0) / v.length;
    const sd = Math.sqrt(v.reduce((a, x) => a + (x - m) ** 2, 0) / (v.length - 1));
    return sd / m;
  };
  const c1 = cov(1);
  const c13 = cov(1.3);
  rows.push(row(gC, 'COV(p_mi) Teillast λ = 1', c1 * 100, '%', 0.7, 5, 'Heywood Kap. 9.4: typ. 1–3 %, Fahrbarkeitsgrenze 10 %'));
  rows.push(row(gC, 'COV(p_mi) λ = 1,3 / λ = 1', c13 / c1, '-', 1.2, 20, 'mageres Gemisch: langsamere Flammenkernbildung, größere Streuung'));

  // ---------------- ECU ----------------
  const gE = 'ECU Ladedruck & Klopfregelung';
  step('ECU Ladedruckregelung', 0.78);
  const ecu = defaultEcuConfig(ecuEngineData(tcfg));
  const dE = defaultDynoConfig();
  dE.ecu.enabled = true;
  dE.damage = false;
  dE.test.mode = 'steady';
  dE.test.steadyPoints = [3500];
  dE.test.settleTime = 3;
  dE.test.measureTime = 0.5;
  dE.thermal.initCoolant = 360;
  const rE = runDynoTest(tcfg, dE, op0, DEFAULT_SETTINGS, undefined, ecu);
  const nE = rE.samples.t.length - 1;
  rows.push(row(gE, 'Saugrohrdruck − Ladedruck-Soll (PID, 3500 1/min)', (rE.samples.map[nE] - rE.samples.boostTarget[nE]) * 100, 'kPa', -3, 3, 'PID mit Vorsteuerung auf das Wastegate-Taktventil'));
  step('ECU Klopfregelung', 0.86);
  const ecuK = defaultEcuConfig(ecuEngineData(tcfg));
  ecuK.tables.ign.z = ecuK.tables.ign.z.map((v) => v + 10);
  const dK = structuredClone(dE);
  dK.test.settleTime = 2;
  const rK = runDynoTest(tcfg, dK, op0, DEFAULT_SETTINGS, undefined, ecuK);
  const S = rK.samples;
  const nK = S.t.length - 1;
  const krMean = (S.kr1[nK] + S.kr2[nK] + S.kr3[nK] + S.kr4[nK]) / 4;
  rows.push(row(gE, 'Klopfrücknahme bei Zündkennfeld +10°', krMean, '°KW', 2, 12, 'zylinderselektive Klopfregelung (Bosch, Ottomotor-Management)'));

  // ---------------- damage ----------------
  const gD = 'Schadensmodell';
  step('Schadensmodell', 0.93);
  const dcfg = defaultEngine();
  const g = makeGeometry(dcfg.geometry);
  const mOsc = dcfg.masses.piston + (1 - dcfg.masses.conRodRotFraction) * dcfg.masses.conRod;
  const lam = g.stroke / 2 / g.conRod;
  const wLim = 6000 * (Math.PI / 30);
  dcfg.limits.rodTensileLimit = mOsc * (g.stroke / 2) * wLim * wLim * (1 + lam);
  const rodAt = (rpm: number) => {
    const r = steady(dcfg, { ...op0, rpm, throttle: 0.15, lambda: 1, sparkAdvance: 25 });
    const dm = new DamageModel(dcfg);
    dm.update(r, rpm, 120 / rpm, 0, 363, 363, []);
    return dm.s.failures.some((f) => f.component === 'conrod') ? 1 : 0;
  };
  rows.push(row(gD, 'Pleuel: Bruch bei 6300 1/min (Grenze aus m·r·ω²(1+λ) bei 6000)', rodAt(6300), '-', 1, 1, 'Massenkraft im Ladungswechsel-OT'));
  rows.push(row(gD, 'Pleuel: kein Bruch bei 5000 1/min', rodAt(5000), '-', 0, 0, 'Massenkraft unter der Festigkeit'));
  // sustained knock: the same heavily knocking cycle repeated
  const rKn = steady(tcfg, { ...opT, sparkAdvance: 24 });
  const dmK = new DamageModel(tcfg);
  const dtK = 120 / 3000;
  let tFail = NaN;
  for (let k = 0; k < 1500 && !Number.isFinite(tFail); k++) {
    dmK.update(rKn, 3000, dtK, k * dtK, 373, 363, [0]);
    const f = dmK.s.failures.find((x) => x.component === 'ringland' || x.component === 'headGasket' || x.component === 'piston');
    if (f) tFail = f.t;
  }
  rows.push(row(gD, 'Dauerklopfen (Zündung 24° bei 1,8 bar): Zeit bis Kolben-/Dichtungsschaden', tFail, 's', 0, 60, 'Fitton & Nates SAE 962084: Schwerklopfen zerstört Ringstege in Sekunden', `MAPO ${(rKn.mapoMax / 1e5).toFixed(1)} bar, p_max ${(rKn.pMax / 1e5).toFixed(0)} bar`));
  const lim = dcfg.limits;
  rows.push(row(gD, 'Öldruck 3000 1/min, 100 °C (Abgleichpunkt)', oilPressure(lim, 3000, 373.15) / 1e5, 'bar', 3.3, 3.7, 'Pumpe ∝ n, Lagerleckage ∝ p/μ'));
  rows.push(row(gD, 'Öldruck 150 °C / 100 °C', oilPressure(lim, 3000, 423.15) / oilPressure(lim, 3000, 373.15), '-', 0.3, 0.8, 'Vogel-Viskosität: dünneres Heißöl → weniger Druck'));
  rows.push(row(gD, 'Öldruck kalt (20 °C, 6000 1/min) = Überdruckventil', oilPressure(lim, 6000, 293.15) / lim.oil.reliefPressure, '-', 0.999, 1.001, 'Überdruckventil begrenzt'));
  const dmT = new DamageModel(tcfg);
  dmT.update(rT, 3000, dtK, 0, 373, 363, [tcfg.boost.turbo.maxSpeed * 1.12]);
  rows.push(row(gD, 'Turbo-Überdrehzahl 112 %: Verdichterrad geborsten', dmT.s.turboSeized[0] ? 1 : 0, '-', 1, 1, 'Berstdrehzahl ≈ 110 % der zulässigen Drehzahl'));
  step('fertig', 1);
  return rows;
}
