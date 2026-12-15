/**
 * Engine damage model (Phase 5): component temperatures and damage accumulators,
 * updated once per engine cycle on the dyno from the cycle results. Nothing breaks
 * by rule of a single threshold on an input – the loads (temperatures, forces,
 * pressures, knock intensity, oil pressure) come from the cycle physics; the
 * component limits are material/strength data of the configuration.
 *
 * Components and failure mechanisms:
 *
 *  1. Piston crown temperature (lumped thermal mass, Heywood ch. 12.6;
 *     Pischinger "Verbrennungsmotoren" – Kolben):
 *       C_p·dT_p/dt = Q̇_p − (T_p − T_oil)/R_p,
 *     Q̇_p = share of the cylinder wall heat through the piston area (from the
 *     Woschni heat flow of the cycle) times the knock amplification
 *       f_k = min(1 + MAPO/2 bar, 4)
 *     (knock pressure waves scrub the thermal boundary layer: heat flux ×2–3 at heavy
 *     knock, Lee & Schaefer 1983, SAE 830508). R_p is set so that the crown runs at the
 *     configured piston wall temperature + 40 K at the reference full-load heat flow.
 *     T_p > melting limit (Al-Si: ≈ 770–800 K local) → piston crown melts (hole).
 *     Lean mixture and late burning raise the heat flux and the gas temperature,
 *     knock multiplies it – so "zu mager + heiß" and "Dauerklopfen" both end here.
 *  2. Knock erosion / ring-land fracture: Palmgren–Miner sum
 *       D_k += ((MAPO − 1 bar)/4 bar)³/300 per cycle (MAPO > 1 bar)
 *     – an estimate from reported durations (heavy knock 5 bar destroys ring lands
 *     within some hundred cycles, trace knock < 1 bar is tolerated indefinitely;
 *     Fitton & Nates 1996, SAE 962084). D_k ≥ 1 → ring land broken.
 *  3. Exhaust valve head temperature (first-order lag τ = 3 s to the steady value
 *       T_v,∞ = T_seat + 0.85·(T_exh,valve − T_seat),  T_seat = T_coolant + 150 K;
 *     Pischinger: exhaust valve head 700–850 °C at full load). T_v > limit for > 2 s
 *     → valve burnt (leaking seat).
 *  4. Valve-piston contact: minimum clearance of the dynamic valve lift (incl.
 *     float/bounce) to the piston from the geometry (valvetrain.ts) < 0 → bent valves.
 *  5. Valve float / bounce: seat impact fatigue D_f += (bounce/0.3 mm)²/2000 per cycle
 *     → broken valve spring / dropped valve.
 *  6. Connecting rod: inertia force at gas-exchange TDC (tension),
 *       F = m_osc·r·ω²·(1 + r/l) − (p_cyl − p_cc)·A_p,
 *     F > tensile limit → rod failure; F > 0.8 limit: fatigue (Basquin, exponent 10).
 *  7. Head gasket: p_max above the gasket limit lifts the head (bolt stretch):
 *       D_hg += (p_max − p_lim)/(15 bar) per cycle, instant at 1.15·p_lim
 *     → combustion gas leaks (cylinder leak + heat into the coolant).
 *  8. Turbocharger overspeed: n > n_max: fatigue D_t += ((n/n_max − 1)/0.05)² per
 *     cycle /500; n > 1.1·n_max: wheel burst → rotor seized.
 *  9. Oil pressure (pump, relief valve, bearing leakage):
 *       Q_pump = V_p·n·η_vol,  p = min(Q_pump·μ(T_oil)/K, p_relief),
 *     μ(T) of the oil from the Vogel equation ν = A·exp(B/(T − C)) fitted to the
 *     viscosity grade (ν40, ν100); bearings need p ≥ 0.5 bar per 1000 1/min
 *     (hydrodynamic lubrication rule, Affenzeller & Gläser "Lagerung und Schmierung
 *     von Verbrennungsmotoren"). Deficit → bearing damage D_b += deficit·dt/1.5 s →
 *     spun bearing / seizure.
 *     Delivery: Q_pump = V_p·n·η_vol·condition; the relief valve opens at p_relief and
 *     bypasses Q_pump − Q_bearing back to the sump, Q_bearing = p·K·wear/μ.
 * 10. Wear (no single failure, a rate): relative wear rate against cruising (= 1),
 *       w = f_cm · f_film · f_p · f_T
 *     f_cm   = (c_m / 15 m/s)²            ring/liner wear grows with sliding speed and
 *                                         inertia load (Pischinger: c_m > 20 m/s is the
 *                                         high-wear range of production engines)
 *     f_film = 1 + 6·(1 − Λ)² for Λ < 1    bearing film parameter
 *              Λ = √( (μ/μ_ref)·(n/3000) / (p_max/60 bar) )  (Hersey/Sommerfeld number
 *              relative to a warm engine at 3000 1/min, 60 bar; Λ < 1 = towards mixed
 *              friction: hot thin oil, low speed at high load, "Untertourig")
 *     f_p    = 1 + 3·(1.5 − p/p_req)/1.5 below 1.5× the required oil pressure
 *     f_T    = 2^((T_oil − 130 °C)/10 K) above 130 °C (oil ageing, Arrhenius rule)
 *     Accumulated as equivalent operating hours.
 * 11. Endurance forecast: with the heat inputs of the current cycle held constant the
 *     first-order models of oil (τ_o = C_o/UA_oc, T_o,∞ = T_c + Q̇_oil/UA_oc), piston crown
 *     (τ_p = C_p·R_p, following the rising oil) and exhaust valve (τ_v = 3 s) are
 *     integrated forward: time until oil limit, piston melting and valve limit.
 */
import type { EngineResult } from './engineSim';
import type { EngineConfig } from './config';
import { makeGeometry, meanPistonSpeed, type Geometry } from './geometry';

export interface EngineLimits {
  /** piston crown melting temperature (Al-Si alloy, local) [K] */
  pistonMeltTemp: number;
  /** exhaust valve head temperature limit (21-4N / Nimonic) [K] */
  exhaustValveMaxTemp: number;
  /** connecting rod tensile limit [N] */
  rodTensileLimit: number;
  /** head gasket (MLS) peak cylinder pressure limit [Pa] */
  headGasketPressure: number;
  /** piston crown heat capacity [J/K] */
  pistonCapacity: number;
  oil: {
    /** pump displacement per crank revolution [m³] */
    pumpDisplacement: number;
    /** relief valve pressure [Pa] */
    reliefPressure: number;
    /** kinematic viscosity at 40 °C and 100 °C [mm²/s] (SAE 5W-30: 64 / 10.5) */
    nu40: number;
    nu100: number;
    /** bearing wear: factor on the leakage conductance (1 = new) */
    bearingWear: number;
    /** pump condition: factor on the delivery (1 = new) */
    pumpCondition: number;
    /** critical oil temperature (film breakdown, oil coking) [K] */
    maxTemp?: number;
  };
}

export const DEFAULT_LIMITS: EngineLimits = {
  pistonMeltTemp: 790,
  // 21-4N / Nimonic 80A valve head: ≈ 900–950 °C admissible (the model's valve runs at
  // ≈ 860–910 °C at rated power of the standard engine)
  exhaustValveMaxTemp: 1200,
  rodTensileLimit: 26000,
  headGasketPressure: 125e5,
  pistonCapacity: 180,
  oil: { pumpDisplacement: 12e-6, reliefPressure: 5e5, nu40: 64, nu100: 10.5, bearingWear: 1, pumpCondition: 1, maxTemp: 423.15 },
};

export type ComponentId =
  | 'piston'
  | 'ringland'
  | 'exhaustValve'
  | 'valveContact'
  | 'valveSpring'
  | 'conrod'
  | 'headGasket'
  | 'turbo'
  | 'bearing';

export const COMPONENT_NAMES: Record<ComponentId, string> = {
  piston: 'Kolben (Kolbenboden angeschmolzen)',
  ringland: 'Kolben (Ringsteg gebrochen – Klopfschaden)',
  exhaustValve: 'Auslassventil verbrannt',
  valveContact: 'Ventil-Kolben-Kontakt (Ventile verbogen)',
  valveSpring: 'Ventilfeder gebrochen / Ventil abgerissen',
  conrod: 'Pleuel gebrochen (Massenkräfte)',
  headGasket: 'Zylinderkopfdichtung durchgebrannt',
  turbo: 'Turbolader zerstört (Überdrehzahl)',
  bearing: 'Pleuel-/Kurbelwellenlager gefressen (Ölmangel)',
};

export interface Failure {
  component: ComponentId;
  /** cylinder (1-based) or 0 for engine-level parts */
  cylinder: number;
  /** test time [s] */
  t: number;
  /** what happened, in plain words (German, for the post-mortem) */
  cause: string;
  /** relevant values at the time of failure */
  values: { label: string; value: number; unit: string }[];
  /** engine can no longer run */
  fatal: boolean;
}

export interface DamageState {
  pistonT: number[];
  valveT: number[];
  valveOverT: number[];
  knock: number[];
  float: number;
  rod: number[];
  gasket: number[];
  turbo: number[];
  bearing: number;
  oilPressure: number;
  /** pump delivery and flow through the bearings [m³/s]; relief valve open */
  oilFlow?: number;
  oilFlowBearing?: number;
  oilRelief?: boolean;
  /** dynamic viscosity of the oil [Pa·s] */
  oilVisc?: number;
  /** bearing film parameter Λ (1 = warm engine at 3000 1/min, < 1 towards mixed friction) */
  film?: number;
  /** relative wear rate (1 = cruising) and its factors */
  wearRate?: number;
  wearF?: { cm: number; film: number; press: number; temp: number };
  /** accumulated wear in equivalent operating hours */
  wearHours?: number;
  /** heat flow into each piston crown of the last cycle [W] and steady exhaust valve temperatures [K] */
  pistonQ?: number[];
  valveTss?: number[];
  /** cylinders with a leak (piston hole, burnt valve, gasket) */
  leaks: number[];
  turboSeized: boolean[];
  failures: Failure[];
  /** engine destroyed (stops) */
  dead: boolean;
}

export function newDamageState(nCyl: number, nTurbo = 0, Toil = 360): DamageState {
  return {
    pistonT: new Array(nCyl).fill(Toil + 40),
    valveT: new Array(nCyl).fill(Toil + 300),
    valveOverT: new Array(nCyl).fill(0),
    knock: new Array(nCyl).fill(0),
    float: 0,
    rod: new Array(nCyl).fill(0),
    gasket: new Array(nCyl).fill(0),
    turbo: new Array(nTurbo).fill(0),
    bearing: 0,
    oilPressure: 0,
    oilFlow: 0,
    oilFlowBearing: 0,
    oilRelief: false,
    oilVisc: NaN,
    film: 1,
    wearRate: 0,
    wearF: { cm: 1, film: 1, press: 1, temp: 1 },
    wearHours: 0,
    pistonQ: new Array(nCyl).fill(0),
    valveTss: new Array(nCyl).fill(Toil + 300),
    leaks: new Array(nCyl).fill(0),
    turboSeized: new Array(nTurbo).fill(false),
    failures: [],
    dead: false,
  };
}

/** Vogel viscosity [Pa·s] of the oil at T [K] (C = 95 K, density 850 kg/m³) */
export function oilViscosity(nu40: number, nu100: number, T: number): number {
  const C = 95;
  const B = Math.log(nu40 / nu100) / (1 / (313.15 - C) - 1 / (373.15 - C));
  const A = nu100 / Math.exp(B / (373.15 - C));
  return A * Math.exp(B / Math.max(T - C, 20)) * 1e-6 * 850;
}

/** reference viscosity: SAE 5W-30 at 100 °C [Pa·s] */
export const OIL_VISC_REF = oilViscosity(64, 10.5, 373.15);
// leakage conductance K calibrated: 3.5 bar at 3000 1/min, 100 °C, new engine
const K_LEAK = (12e-6 * 50 * 0.9 * OIL_VISC_REF) / 3.5e5;

export interface OilCircuit {
  /** oil pressure [Pa] */
  p: number;
  /** pump delivery [m³/s] */
  Q: number;
  /** flow through the bearings [m³/s] (rest bypasses through the relief valve) */
  Qb: number;
  relief: boolean;
  /** dynamic viscosity [Pa·s] */
  mu: number;
}

/** oil pump, relief valve and bearing leakage at engine speed and oil temperature */
export function oilCircuit(lim: EngineLimits, rpm: number, Toil: number): OilCircuit {
  const o = lim.oil;
  const Q = o.pumpDisplacement * (Math.max(rpm, 0) / 60) * 0.9 * o.pumpCondition;
  const mu = oilViscosity(o.nu40, o.nu100, Toil);
  const G = (K_LEAK * o.bearingWear) / mu;
  const pFree = Q / G;
  const relief = pFree > o.reliefPressure;
  const p = relief ? o.reliefPressure : pFree;
  return { p, Q, Qb: p * G, relief, mu };
}

/** oil pressure [Pa] at engine speed and oil temperature */
export function oilPressure(lim: EngineLimits, rpm: number, Toil: number): number {
  return oilCircuit(lim, rpm, Toil).p;
}

/** required oil pressure of the bearings [Pa] (0.5 bar per 1000 1/min) */
export const oilPressureNeed = (rpm: number) => 0.5e5 * (rpm / 1000);

/** friction factor of the hydrodynamic term from the oil viscosity (warm oil = 1) */
export function hydroFrictionFactor(lim: EngineLimits, Toil: number): number {
  const r = oilViscosity(lim.oil.nu40, lim.oil.nu100, Toil) / OIL_VISC_REF;
  // Petroff: bearing friction ∝ μ·n; with the film getting thicker the shear rate falls,
  // the engine-level exponent is ≈ 0.5 (motored friction at 20 °C oil ≈ 1.6–2× of the warm
  // engine, Shayler et al. SAE 2005-01-1654); capped at 3 (pressure relief limits the flow)
  return Math.min(Math.max(Math.pow(r, 0.5), 0.5), 3);
}

/** wear-rate classification */
export function wearZone(rate: number): 'normal' | 'erhöht' | 'hoch' {
  return rate < 1.5 ? 'normal' : rate < 3 ? 'erhöht' : 'hoch';
}

export interface Forecast {
  /** seconds until the limit at the current load; Infinity: stays below */
  oil: number;
  piston: number;
  valve: number;
}

/** leak C_D·A of a damaged cylinder [m²] per component */
export const LEAK_AREA: Partial<Record<ComponentId, number>> = {
  piston: 1.2e-4,
  ringland: 2.5e-5,
  exhaustValve: 1.5e-5,
  headGasket: 1.0e-5,
};

export class DamageModel {
  readonly cfg: EngineConfig;
  readonly lim: EngineLimits;
  s: DamageState;
  private readonly fPiston: number;
  private readonly Ap: number;
  private readonly mOsc: number;
  private readonly r: number;
  private readonly lambdaRod: number;
  private Rp = 0;

  constructor(cfg: EngineConfig, state?: DamageState) {
    this.cfg = cfg;
    this.lim = cfg.limits ?? DEFAULT_LIMITS;
    const g = makeGeometry(cfg.geometry);
    const n = cfg.layout.cylinders.length;
    const nT = cfg.boost && (cfg.boost.kind === 'turbo' || cfg.boost.kind === 'compound') ? (cfg.boost.turbo.arrangement === 'single' ? 1 : 2) : 0;
    this.s = state ? structuredClone(state) : newDamageState(n, nT);
    // piston share of the chamber surface (head ≈ piston·headAreaFactor, liner ≈ half-stroke band)
    const Ap = g.Ap * cfg.geometry.pistonAreaFactor;
    const Ah = g.Ap * cfg.geometry.headAreaFactor;
    const Al = Math.PI * g.bore * g.stroke * 0.25;
    this.fPiston = Ap / (Ap + Ah + Al);
    this.Ap = g.Ap;
    this.mOsc = cfg.masses.piston + (1 - cfg.masses.conRodRotFraction) * cfg.masses.conRod;
    this.r = g.stroke / 2;
    this.lambdaRod = g.stroke / 2 / g.conRod;
    this.geo = g;
  }

  private geo: Geometry;

  private fail(component: ComponentId, cylinder: number, t: number, cause: string, values: Failure['values'], fatal: boolean) {
    const s = this.s;
    if (s.failures.some((f) => f.component === component && f.cylinder === cylinder)) return;
    s.failures.push({ component, cylinder, t, cause, values, fatal });
    if (cylinder > 0 && LEAK_AREA[component]) s.leaks[cylinder - 1] = Math.max(s.leaks[cylinder - 1], LEAK_AREA[component]!);
    if (fatal) s.dead = true;
  }

  /**
   * Update after one engine cycle of duration dt [s] at test time t.
   * Toil/Tcool: oil and coolant temperature [K].
   */
  update(r: EngineResult, rpm: number, dt: number, t: number, Toil: number, Tcool: number, turboMax: number[]) {
    const s = this.s;
    const L = this.lim;
    const n = r.nCyl;
    if (s.dead) return;
    const bar = (p: number) => p / 1e5;
    // piston thermal resistance: the crown runs at the configured piston wall
    // temperature + 40 K (crown centre hotter than the mean) with oil at 90 °C and the
    // rated mean piston heat flux of a gasoline engine, 0.6 MW/m² (Heywood ch. 12.6)
    if (this.Rp === 0) this.Rp = Math.max(this.cfg.heat.Tpiston + 40 - 363, 60) / (0.6e6 * this.Ap);
    for (let i = 0; i < n; i++) {
      const c = r.cylinders[i];
      if (!c) continue;
      const mapo = c.mapo;
      // 1) piston crown
      const fk = Math.min(1 + mapo / 2e5, 4);
      const Qp = (c.Qwall * this.fPiston * fk) / Math.max((60 * this.geo.revsPerCycle) / rpm, 1e-3);
      const Tss = Toil + Qp * this.Rp;
      const tau = L.pistonCapacity * this.Rp;
      if (s.pistonQ) s.pistonQ[i] = Qp;
      s.pistonT[i] += (Tss - s.pistonT[i]) * Math.min(dt / tau, 1);
      if (s.pistonT[i] > L.pistonMeltTemp)
        this.fail('piston', i + 1, t, 'Kolbenboden über Schmelztemperatur: Wärmestrom (Verbrennung, Klopfen) größer als die Kühlung über Ringe/Ölspritzdüse. Loch im Kolbenboden, Kompressionsverlust, Blow-by.', [
          { label: 'Kolbentemperatur', value: s.pistonT[i] - 273.15, unit: '°C' },
          { label: 'Klopfintensität MAPO', value: bar(mapo), unit: 'bar' },
          { label: 'λ im Zylinder', value: c.lambdaTrapped, unit: '-' },
          { label: 'Abgastemp. Auslassventil', value: c.TexhValve - 273.15, unit: '°C' },
          { label: 'Drehzahl', value: rpm, unit: '1/min' },
        ], false);
      // 2) knock erosion
      if (mapo > 1e5) {
        s.knock[i] += ((mapo - 1e5) / 4e5) ** 3 / 300;
        if (s.knock[i] >= 1)
          this.fail('ringland', i + 1, t, 'Dauerklopfen: Druckwellen der Endgas-Selbstzündung haben Kolbenboden und Ringsteg erodiert, der Ringsteg ist gebrochen.', [
            { label: 'Klopfintensität MAPO', value: bar(mapo), unit: 'bar' },
            { label: 'Klopfbeginn', value: c.knockOnset, unit: '°KW n.OT' },
            { label: 'Oktanindex', value: c.octaneIndex, unit: '-' },
            { label: 'Zylinderspitzendruck', value: bar(c.pMax), unit: 'bar' },
            { label: 'Drehzahl', value: rpm, unit: '1/min' },
          ], false);
      }
      // 3) exhaust valve
      if (Number.isFinite(c.TexhValve)) {
        const Tseat = Tcool + 150;
        const Tv = Tseat + 0.85 * (c.TexhValve - Tseat);
        if (s.valveTss) s.valveTss[i] = Tv;
        s.valveT[i] += (Tv - s.valveT[i]) * Math.min(dt / 3, 1);
        s.valveOverT[i] = s.valveT[i] > L.exhaustValveMaxTemp ? s.valveOverT[i] + dt : 0;
        if (s.valveOverT[i] > 2)
          this.fail('exhaustValve', i + 1, t, 'Auslassventil zu heiß (magere/späte Verbrennung, hohe Abgastemperatur): Ventilteller angeschmolzen, Ventil dichtet nicht mehr.', [
            { label: 'Ventiltemperatur', value: s.valveT[i] - 273.15, unit: '°C' },
            { label: 'Abgastemp. Auslassventil', value: c.TexhValve - 273.15, unit: '°C' },
            { label: 'λ im Zylinder', value: c.lambdaTrapped, unit: '-' },
            { label: 'Drehzahl', value: rpm, unit: '1/min' },
          ], false);
      }
      // 6) connecting rod (tension at gas-exchange TDC, cylinder near exhaust pressure)
      const w = (rpm * 2 * Math.PI) / 60;
      // the cylinder is near the exhaust back pressure at gas-exchange TDC: its excess
      // over the crankcase pressure pushes the piston down and relieves the rod
      const F = this.mOsc * this.r * w * w * (1 + this.lambdaRod) - Math.max(r.pExhMean - 1.01325e5, 0) * this.Ap;
      if (F > L.rodTensileLimit)
        this.fail('conrod', i + 1, t, 'Massenkraft im Ladungswechsel-OT größer als die Zugfestigkeit des Pleuels (Überdrehzahl). Pleuel gerissen, Motorblock durchschlagen.', [
          { label: 'Massenkraft', value: F / 1000, unit: 'kN' },
          { label: 'Zugfestigkeit Pleuel', value: L.rodTensileLimit / 1000, unit: 'kN' },
          { label: 'Drehzahl', value: rpm, unit: '1/min' },
          { label: 'oszillierende Masse', value: this.mOsc * 1000, unit: 'g' },
        ], true);
      else if (F > 0.8 * L.rodTensileLimit) {
        s.rod[i] += (F / L.rodTensileLimit) ** 10 / 2e5;
        if (s.rod[i] >= 1)
          this.fail('conrod', i + 1, t, 'Dauerbruch des Pleuels: zu viele Lastwechsel nahe der Festigkeitsgrenze (hohe Drehzahl).', [
            { label: 'Massenkraft', value: F / 1000, unit: 'kN' },
            { label: 'Zugfestigkeit Pleuel', value: L.rodTensileLimit / 1000, unit: 'kN' },
            { label: 'Drehzahl', value: rpm, unit: '1/min' },
          ], true);
      }
      // 7) head gasket
      const pLim = L.headGasketPressure;
      if (c.pMax > pLim) {
        s.gasket[i] += c.pMax > 1.15 * pLim ? 1 : (c.pMax - pLim) / 15e5;
        if (s.gasket[i] >= 1)
          this.fail('headGasket', i + 1, t, 'Zylinderspitzendruck über der Grenze der Kopfdichtung: Kopf hebt ab, Brennraumgas drückt die Dichtung durch (Abgas im Kühlwasser).', [
            { label: 'Spitzendruck', value: bar(c.pMax), unit: 'bar' },
            { label: 'Grenze Kopfdichtung', value: bar(pLim), unit: 'bar' },
            { label: 'Klopfintensität MAPO', value: bar(mapo), unit: 'bar' },
            { label: 'Drehzahl', value: rpm, unit: '1/min' },
          ], false);
      }
    }
    // 4) / 5) valve train
    const vt = r.valvetrain;
    const clr = Math.min(vt.clearanceI.min, vt.clearanceE.min);
    if (clr < 0)
      this.fail('valveContact', 0, t, 'Ventil berührt den Kolben: Ventilhub (inkl. Abheben/Prellen bei Überdrehzahl) größer als der Freigang aus der Geometrie. Ventile verbogen.', [
        { label: 'min. Freigang', value: clr * 1000, unit: 'mm' },
        { label: 'Ventil-Abheben Einlass', value: vt.maxSeparationI * 1000, unit: 'mm' },
        { label: 'Ventil-Abheben Auslass', value: vt.maxSeparationE * 1000, unit: 'mm' },
        { label: 'Drehzahl', value: rpm, unit: '1/min' },
      ], true);
    const bounce = Math.max(vt.maxBounceI, vt.maxBounceE, vt.maxSeparationI, vt.maxSeparationE);
    if (bounce > 0.05e-3) {
      s.float += (bounce / 0.3e-3) ** 2 / 2000;
      if (s.float >= 1)
        this.fail('valveSpring', 0, t, 'Ventilflattern: wiederholtes Abheben und Aufschlagen der Ventile (Drehzahl über der Abhebedrehzahl der Feder). Feder gebrochen, Ventil in den Brennraum gefallen.', [
          { label: 'max. Abheben/Prellen', value: bounce * 1000, unit: 'mm' },
          { label: 'Abhebedrehzahl Einlass', value: vt.floatRpmI, unit: '1/min' },
          { label: 'Abhebedrehzahl Auslass', value: vt.floatRpmE, unit: '1/min' },
          { label: 'Drehzahl', value: rpm, unit: '1/min' },
        ], true);
    }
    // 8) turbocharger
    const tc = this.cfg.boost?.turbo;
    if (tc)
      turboMax.forEach((nT, k) => {
        if (s.turboSeized[k]) return;
        const ratio = nT / tc.maxSpeed;
        if (ratio > 1) s.turbo[k] += ((ratio - 1) / 0.05) ** 2 / 500 + (ratio > 1.1 ? 1 : 0);
        if (s.turbo[k] >= 1) {
          s.turboSeized[k] = true;
          this.fail('turbo', 0, t, `Turbolader ${k + 1}: Überdrehzahl – das Verdichterrad ist geborsten (Fliehkraft), der Läufer blockiert. Kein Ladedruck mehr.`, [
            { label: 'Turbodrehzahl', value: nT, unit: '1/min' },
            { label: 'zulässige Drehzahl', value: tc.maxSpeed, unit: '1/min' },
            { label: 'Ladedruck (rel.)', value: r.boost ? bar(r.boost.p2 - 1.01325e5) : 0, unit: 'bar' },
          ], false);
        }
      });
    // 9) oil pressure and bearings
    const oc = oilCircuit(L, rpm, Toil);
    s.oilPressure = oc.p;
    s.oilFlow = oc.Q;
    s.oilFlowBearing = oc.Qb;
    s.oilRelief = oc.relief;
    s.oilVisc = oc.mu;
    const need = oilPressureNeed(rpm);
    // 10) wear rate
    // mean piston speed (Wankel: rotor-flank sliding speed of the apex seals)
    const cm = meanPistonSpeed(this.geo, rpm);
    const pMaxMean = r.cylinders.reduce((a, c) => a + (c ? c.pMax : 0), 0) / Math.max(n, 1);
    const film = Math.sqrt(((oc.mu / OIL_VISC_REF) * (Math.max(rpm, 1) / 3000)) / Math.max(pMaxMean / 60e5, 0.3));
    const pr = need > 0 ? oc.p / need : 9;
    const wf = {
      cm: (cm / 15) ** 2,
      film: film < 1 ? 1 + 6 * (1 - film) ** 2 : 1,
      press: pr < 1.5 ? 1 + (3 * (1.5 - Math.max(pr, 0))) / 1.5 : 1,
      temp: Toil > 403.15 ? Math.pow(2, (Toil - 403.15) / 10) : 1,
    };
    s.film = film;
    s.wearF = wf;
    s.wearRate = rpm > 300 ? wf.cm * wf.film * wf.press * wf.temp : 0;
    s.wearHours = (s.wearHours ?? 0) + (s.wearRate * dt) / 3600;
    if (s.oilPressure < need && rpm > 300) {
      s.bearing += ((need - s.oilPressure) / need) * (dt / 1.5);
      if (s.bearing >= 1)
        this.fail('bearing', 0, t, 'Öldruck zu niedrig für die Drehzahl (heißes, dünnes Öl / Pumpe / Lagerverschleiß): Schmierfilm reißt ab, Lager gefressen.', [
          { label: 'Öldruck', value: bar(s.oilPressure), unit: 'bar' },
          { label: 'erforderlich', value: bar(need), unit: 'bar' },
          { label: 'Öltemperatur', value: Toil - 273.15, unit: '°C' },
          { label: 'Drehzahl', value: rpm, unit: '1/min' },
        ], true);
    } else s.bearing = Math.max(s.bearing - dt / 600, 0);
  }

  /** time until oil / piston / valve limits at the current load (see forecastLimits) */
  forecast(oil: { T: number; Tc: number; q: number; UA: number; C: number }, horizon = 3600): Forecast {
    const s = this.s;
    const L = this.lim;
    const o = { ...oil, Tcrit: L.oil.maxTemp ?? 423.15 };
    if (this.Rp === 0 || !s.pistonQ || !s.valveTss) return forecastLimits(o, null, null, horizon);
    return forecastLimits(
      o,
      { T: s.pistonT, Q: s.pistonQ, R: this.Rp, C: L.pistonCapacity, Tcrit: L.pistonMeltTemp },
      { T: s.valveT, Tss: s.valveTss, tau: 3, Tcrit: L.exhaustValveMaxTemp },
      horizon,
    );
  }
}

/**
 * Time until oil, piston crown and exhaust valve reach their limits when the heat inputs of
 * the current cycle are held (see 11. in the header). Oil: lumped model against the coolant
 * (held at its current temperature). Horizon: `horizon` seconds (Infinity beyond).
 */
export function forecastLimits(
  oil: { T: number; Tc: number; q: number; UA: number; C: number; Tcrit: number },
  piston: { T: number[]; Q: number[]; R: number; C: number; Tcrit: number } | null,
  valve: { T: number[]; Tss: number[]; tau: number; Tcrit: number } | null,
  horizon = 3600,
): Forecast {
  const out: Forecast = { oil: Infinity, piston: Infinity, valve: Infinity };
  // oil: closed form T(t) = T∞ + (T0 − T∞)·e^(−t/τ)
  const tauO = oil.C / Math.max(oil.UA, 1e-6);
  const TinfO = oil.Tc + oil.q / Math.max(oil.UA, 1e-6);
  const oilAt = (t: number) => TinfO + (oil.T - TinfO) * Math.exp(-t / tauO);
  if (oil.T >= oil.Tcrit) out.oil = 0;
  else if (TinfO > oil.Tcrit) out.oil = -tauO * Math.log((TinfO - oil.Tcrit) / (TinfO - oil.T));
  if (out.oil > horizon) out.oil = Infinity;
  // valve: closed form per cylinder
  if (valve)
    for (let i = 0; i < valve.T.length; i++) {
      const T0 = valve.T[i];
      const Ts = valve.Tss[i];
      let t = Infinity;
      if (T0 >= valve.Tcrit) t = 0;
      else if (Ts > valve.Tcrit) t = -valve.tau * Math.log((Ts - valve.Tcrit) / (Ts - T0));
      out.valve = Math.min(out.valve, t);
    }
  // piston: follows the rising oil – integrate (hottest cylinder first)
  if (piston) {
    const tauP = piston.C * piston.R;
    for (let i = 0; i < piston.T.length; i++) {
      let T = piston.T[i];
      if (T >= piston.Tcrit) {
        out.piston = 0;
        break;
      }
      // quick reject: even with the oil at its final value the crown stays below the limit
      if (Math.max(TinfO, oil.T) + piston.Q[i] * piston.R < piston.Tcrit) continue;
      let t = 0;
      while (t < Math.min(horizon, out.piston)) {
        const h = Math.min(t < 60 ? 0.25 : 2, tauP / 2);
        const Tss = oilAt(t) + piston.Q[i] * piston.R;
        T += (Tss - T) * (1 - Math.exp(-h / tauP));
        t += h;
        if (T >= piston.Tcrit) {
          out.piston = Math.min(out.piston, t);
          break;
        }
      }
    }
  }
  if (out.valve > horizon) out.valve = Infinity;
  return out;
}
