/**
 * Standalone engine control unit (MoTeC M1 / Haltech Elite / Link G4-like).
 *
 * The ECU is evaluated once per engine cycle (720 °KW) for all cylinders. Real ECUs
 * update per segment (720°/z) or faster; at the cycle-resolved coupling of the
 * simulation the difference is one segment of delay (≤ 180 °KW for z = 4).
 *
 * 1. Air mass per cylinder and cycle (load model), selectable:
 *    Speed-Density:  m_L = VE(n, p_MAP) · p_MAP · V_Zyl / (R_L · T_Ladung)
 *    Alpha-N:        m_L = VE_αN(n, α_DK) · p_baro · V_Zyl / (R_L · T_Ladung) · k_baro
 *    MAF:            m_L = ṁ_LMM · 60·i / (n · z)       (ṁ_LMM from the sensor curve; i = revolutions
 *                                                      per working cycle: 2 four-stroke, 1 two-stroke)
 *    R_L = 287.05 J/(kg K); charge temperature (blend of intake air and coolant,
 *    MoTeC/Haltech "charge temperature estimation"):
 *    T_Ladung = T_Ansaug + k(ṁ)·(T_Kühlmittel − T_Ansaug)
 *    (Heywood ch. 7.2 / Merker "Grundlagen Verbrennungsmotoren", Ladungserwärmung)
 * 2. Fuel mass:
 *    m_K = m_L / (L_st · λ_soll) · f_Warmlauf · (1 + f_Nachstart) · (1 + f_Beschl)
 *          · (1 + (STFT + LTFT)/100)
 *    optional x-τ wall-film compensation (inverse of the Aquino model with the
 *    ECU's own X/τ estimates, Hendricks & Sorenson SAE 910257):
 *    m_inj = (m_K − β·m_f,est)/(1 − X),  β = 1 − e^(−T_Zyklus/τ),
 *    m_f,est ← (1 − β)·m_f,est + X·m_inj
 * 3. Injection time:  t_i = m_inj / (ρ_K · Q_stat · √(Δp/Δp_ref)) + t_Totzeit(U_B)
 *    (Bosch "Ottomotor-Management"; Δp from the regulator type, compensated if set)
 * 4. Ignition:  α_Z = α_Basis(n, p) + Δα_IAT + Δα_KM + Δα_Leerlauf − Δα_Begrenzer
 * 5. Closed-loop λ (wide-band): PI controller on the relative λ error
 *    e = λ_ist/λ_soll − 1;  STFT = k_p·e + ∫k_i·e dt  (limited),
 *    LTFT learning: the cells next to the operating point take over the integral
 *    part with the rate r (bilinear weights); applied in open loop as well.
 * 6. Idle: PI on the speed error to the throttle (slow path) + P-correction of the
 *    spark advance (fast path, uses the torque reserve of the retarded base spark;
 *    Bosch "Ottomotor-Management", Leerlaufregelung).
 * 7. Overrun fuel cut, rev limiter (soft: retard + partial cut; hard: full cut),
 *    launch control and flat shift: cut patterns distributed over the cylinders with
 *    an accumulator (each cylinder cut once per 1/f cycles).
 * 8. Boost control (charged engines): target p_soll(n, pedal); actuator command
 *    u = u_FF(n, p_soll) + k_p·e + ∫k_i·e dt + k_d·de/dt,  e = p_soll − p_MAP [kPa]
 *    (anti-windup: integral clamped, frozen while the actuator saturates), overboost
 *    protection by fuel cut above p_soll + Δp_OB (Bosch "Ottomotor-Management",
 *    Ladedruckregelung; Pischinger "Verbrennungsmotoren" Bd. II, Abgasturboaufladung).
 * 9. Knock control per cylinder: band-pass sensor amplitude s_i above the threshold →
 *    Δα_i −= step (limited), otherwise Δα_i += rate·dt back towards 0
 *    (Bosch "Ottomotor-Management", zylinderselektive Klopfregelung).
 * 10. Anti-lag: pedal released above rpm_min → spark far retarded, throttle held open,
 *    enrichment, wastegate shut; the late combustion raises the turbine enthalpy.
 */
import type { BoostCommand } from '../boost/config';
import type { CutMode, EcuConfig } from './config';
import { lookup, lookupCells, type AxisInputs } from './tables';

export const R_AIR = 287.05;
/** reference density for the relative load: 101.325 kPa, 20 °C */
export const RHO_STD = 101325 / (R_AIR * 293.15);

export interface EcuSensors {
  rpm: number;
  /** manifold pressure [kPa] */
  map: number;
  /** ambient pressure [kPa] */
  baro: number;
  /** intake air temperature [°C] */
  iat: number;
  /** coolant temperature [°C] */
  clt: number;
  /** throttle position [%] */
  tps: number;
  /** accelerator pedal [%] */
  pedal: number;
  /** air-mass meter voltage [V] */
  mafVolt: number;
  /** wide-band λ (mean of the banks) */
  lambda: number;
  /** battery voltage [V] */
  vbat: number;
  /** vehicle speed [km/h] */
  speed: number;
  launchSwitch: boolean;
  clutchSwitch: boolean;
  /** knock-sensor signal per cylinder (band-pass pressure amplitude) [bar] */
  knock?: number[];
}

export type LimiterState = 'aus' | 'weich' | 'hart' | 'Launch' | 'Flat-Shift' | 'Überladedruck';

/** everything the ECU computed in this cycle – the "why" of its actions */
export interface EcuInfo {
  cranking: boolean;
  /** estimated air per cylinder [mg] */
  airMass: number;
  /** relative load (air / (ρ_std V_cyl)) [%] */
  load: number;
  /** VE value used (SD / Alpha-N) [%] */
  ve: number;
  /** air mass flow used by the ECU [kg/h] */
  airflow: number;
  chargeTemp: number;
  lambdaTarget: number;
  warmup: number;
  afterStart: number;
  accel: number;
  baroCorr: number;
  /** closed-loop correction [%] */
  stft: number;
  ltft: number;
  closedLoop: boolean;
  /** desired fuel per cylinder [mg] */
  fuelDesired: number;
  /** commanded injected fuel per cylinder (after wall-film compensation) [mg] */
  fuelInjected: number;
  filmEstimate: number;
  deadTime: number;
  /** pulse width [ms] */
  pw: number;
  duty: number;
  injectorLimit: boolean;
  sparkBase: number;
  sparkIat: number;
  sparkClt: number;
  sparkIdle: number;
  sparkLimiter: number;
  spark: number;
  idleActive: boolean;
  idleTarget: number;
  idleThrottle: number;
  throttleTarget: number;
  overrunCut: boolean;
  limiter: LimiterState;
  /** fraction of cylinders cut 0…1 */
  cut: number;
  fan: boolean;
  vvtIntake: number;
  vvtExhaust: number;
  eoi: number;
  tpsDot: number;
  /** boost control */
  boostTarget: number;
  boostError: number;
  boostP: number;
  boostI: number;
  boostD: number;
  wgDuty: number;
  vtgPos: number;
  overboost: boolean;
  antiLag: boolean;
  seqOpen: boolean;
  /** knock retard per cylinder [°KW] (≤ 0) and the sensor signal [bar] */
  knockRetard: number[];
  knockSignal: number[];
  /** torque structure (NaN / 0 with the structure off) */
  torqueMode: boolean;
  /** driver demand after the limit [% full-load torque] */
  torqueDemand: number;
  /** estimated clutch torque: relative charge × ignition efficiency − losses [% full load] */
  torqueActual: number;
  torqueReserve: number;
  /** relative charge set point of the air path and the actual [% of full load] */
  loadTarget: number;
  loadRel: number;
  /** ignition efficiency demanded by the fast path [0…1] and its spark retard [°] */
  sparkEff: number;
  sparkTorque: number;
}

export interface EcuOutput {
  /** pulse width per cylinder [s] (0 = no injection) */
  pw: number[];
  spark: number[];
  ignite: boolean[];
  eoi: number;
  /** throttle set point [0…1] */
  throttle: number;
  vvtIntake: number;
  vvtExhaust: number;
  fan: boolean;
  /** boost actuators (null on naturally aspirated engines) */
  boost: BoostCommand | null;
  info: EcuInfo;
}

export interface EcuState {
  stftI: number;
  stft: number;
  accel: number;
  idleI: number;
  film: number;
  lastTps: number;
  tpsDot: number;
  lastRpm: number;
  /** filtered engine acceleration [1/min per s] */
  rpmDot: number;
  runTime: number;
  cranking: boolean;
  overrunTimer: number;
  overrunCut: boolean;
  fan: boolean;
  cutAcc: number;
  cutRot: number;
  flatRpm: number;
  boostI: number;
  lastBoostErr: number;
  boostD: number;
  overboost: boolean;
  seqOpen: boolean;
  knockRetard: number[];
  /** adapted gain of the torque air path [% throttle per (% charge · 1000 1/min)] */
  torqueI: number;
}

/**
 * Ignition efficiency over the retard from the optimum spark: η = 1 − C·Δ². With
 * C = 4.5·10⁻⁴ 1/°² a 10° retard costs ≈ 4.5 %, 20° ≈ 18 %, 30° ≈ 40 % of the indicated
 * torque (Heywood, "Internal Combustion Engine Fundamentals", Fig. 15-14; Bosch ME7
 * Zündwirkungsgrad-Kennlinie).
 */
/** start value of the air-path gain (default engine at 3000 1/min: 15.5 % throttle for 60 % charge) */
export const TORQUE_G0 = 0.09;

export const SPARK_EFF_C = 4.5e-4;
export function sparkEfficiency(retard: number): number {
  return Math.max(1 - SPARK_EFF_C * retard * retard, 0);
}
/** retard [° ≥ 0] for an ignition efficiency η */
export function sparkRetardFor(eff: number): number {
  return Math.sqrt(Math.max(1 - Math.min(eff, 1), 0) / SPARK_EFF_C);
}

export class StandaloneEcu {
  cfg: EcuConfig;
  st: EcuState;
  /** offset on the boost target [kPa] ("Spielwiese" on the dyno; 0 = calibration) */
  boostTrim = 0;

  constructor(cfg: EcuConfig, running = true) {
    this.cfg = cfg;
    this.st = {
      stftI: 0,
      stft: 0,
      accel: 0,
      idleI: 0,
      film: NaN,
      lastTps: NaN,
      tpsDot: 0,
      lastRpm: NaN,
      rpmDot: 0,
      runTime: running ? 1e4 : 0,
      cranking: !running,
      overrunTimer: 0,
      overrunCut: false,
      fan: false,
      cutAcc: 0,
      cutRot: 0,
      flatRpm: 0,
      boostI: 0,
      lastBoostErr: NaN,
      boostD: 0,
      overboost: false,
      seqOpen: false,
      knockRetard: new Array(Math.max(cfg.engine.nCyl, 1)).fill(0),
      torqueI: TORQUE_G0,
    };
  }

  /** axis inputs of all tables for the current sensors */
  axisInputs(s: EcuSensors, extra: Partial<AxisInputs> = {}): AxisInputs {
    return {
      rpm: s.rpm,
      map: s.map,
      tps: s.tps,
      pedal: s.pedal,
      clt: s.clt,
      iat: s.iat,
      vbat: s.vbat,
      baro: s.baro,
      mafVolt: s.mafVolt,
      time: this.st.runTime,
      tpsDot: this.st.tpsDot,
      ...extra,
    };
  }

  /** air mass per cylinder [kg] and the quantities used */
  airModel(s: EcuSensors): { air: number; ve: number; airflow: number; chargeTemp: number; baroCorr: number } {
    const c = this.cfg;
    const T = c.tables;
    const Vcyl = c.engine.cylDisplacement * 1e-6;
    const z = Math.max(c.engine.nCyl, 1);
    const rpm = Math.max(s.rpm, 50);
    // MAF: needed first for the charge temperature blend in every mode
    const mafKgH = lookup(T.mafCal, { mafVolt: s.mafVolt });
    const rev = 60 * (c.engine.revsPerCycle ?? 2);
    const prelimAir = c.fuelMode === 'maf' ? (mafKgH / 3600) * (rev / (rpm * z)) : 0;
    const blendFlow = (airPerCyl: number) => airPerCyl * z * (rpm / rev) * 3600;
    const chargeT = (flow: number) => {
      if (!c.chargeTemp.enabled) return s.iat;
      const k = lookup(T.chargeBlend, { airflow: flow }) / 100;
      return s.iat + k * (s.clt - s.iat);
    };
    let ve = NaN;
    let baroCorr = 100;
    let air: number;
    if (c.fuelMode === 'maf') {
      air = prelimAir;
    } else {
      // charge temperature depends on the air flow, which depends on it: two passes
      let Tc = s.iat;
      air = 0;
      for (let pass = 0; pass < 2; pass++) {
        const TK = Tc + 273.15;
        if (c.fuelMode === 'speedDensity') {
          ve = lookup(T.ve, this.axisInputs(s));
          air = ((ve / 100) * s.map * 1000 * Vcyl) / (R_AIR * TK);
        } else {
          ve = lookup(T.veAlphaN, this.axisInputs(s));
          baroCorr = lookup(T.baroCorr, { baro: s.baro });
          air = ((((ve / 100) * s.baro * 1000 * Vcyl) / (R_AIR * TK)) * baroCorr) / 100;
        }
        Tc = chargeT(blendFlow(air));
      }
    }
    const airflow = blendFlow(air);
    return { air, ve, airflow, chargeTemp: chargeT(airflow), baroCorr };
  }

  /**
   * full-load air per cylinder [kg] at the current speed, as the ECU's own air model sees it:
   * manifold at ambient (naturally aspirated) or at the full-pedal boost target
   */
  fullLoadAir(s: EcuSensors, chargeTemp: number): number {
    const c = this.cfg;
    const T = c.tables;
    const Vcyl = c.engine.cylDisplacement * 1e-6;
    const TK = chargeTemp + 273.15;
    if (c.fuelMode === 'alphaN') {
      const ve = lookup(T.veAlphaN, this.axisInputs(s, { tps: 100 }));
      const bc = lookup(T.baroCorr, { baro: s.baro });
      return ((((ve / 100) * s.baro * 1000 * Vcyl) / (R_AIR * TK)) * bc) / 100;
    }
    const pFull = c.engine.boosted && c.boost.enabled ? Math.max(lookup(T.boostTarget, this.axisInputs(s, { pedal: 100 })), s.baro) : s.baro;
    const ve = lookup(T.ve, this.axisInputs(s, { map: pFull }));
    return ((ve / 100) * pFull * 1000 * Vcyl) / (R_AIR * TK);
  }

  /** effective injector mass flow as the ECU believes it [kg/s] */
  injectorFlow(s: EcuSensors): number {
    const inj = this.cfg.injector;
    let dp = inj.fuelPressure;
    if (inj.regulator === 'returnless' && inj.pressureComp) dp = inj.fuelPressure + s.baro - s.map;
    const corr = inj.pressureComp || inj.regulator === 'manifold' ? Math.sqrt(Math.max(dp, 10) / inj.refPressure) : 1;
    return ((inj.flowCcMin * 1e-6) / 60) * corr * this.cfg.engine.fuelDensity;
  }

  /**
   * One ECU cycle. dt = time since the last call [s] (= cycle period).
   */
  update(s: EcuSensors, dt: number): EcuOutput {
    const c = this.cfg;
    const T = c.tables;
    const st = this.st;
    const z = Math.max(c.engine.nCyl, 1);
    const rpm = s.rpm;
    const cyclePeriod = (60 * (c.engine.revsPerCycle ?? 2)) / Math.max(rpm, 50);

    // ---- states ----
    st.cranking = rpm < c.cranking.rpmMax;
    if (st.cranking) {
      st.runTime = 0;
    } else {
      st.runTime += dt;
    }
    st.tpsDot = Number.isFinite(st.lastTps) && dt > 0 ? (s.tps - st.lastTps) / dt : 0;
    st.lastTps = s.tps;
    // engine acceleration for the idle dashpot, first-order filter (τ = 0.1 s) against the
    // cycle-to-cycle speed ripple
    if (Number.isFinite(st.lastRpm) && dt > 0) st.rpmDot += (((s.rpm - st.lastRpm) / dt - st.rpmDot) * Math.min(dt / 0.1, 1));
    st.lastRpm = s.rpm;
    const inp = this.axisInputs(s);
    const pedalOff = s.pedal <= c.idle.pedalMax;
    const boosted = !!c.engine.boosted && c.boost.enabled;
    // anti-lag: only on charged engines, pedal released, engine above the minimum speed
    const al = c.antiLag;
    const antiLag = boosted && al.enabled && !st.cranking && s.pedal <= al.pedalMax && rpm >= al.rpmMin;

    // ---- air & fuel ----
    const am = this.airModel(s);
    const Vcyl = c.engine.cylDisplacement * 1e-6;
    const load = (am.air / (RHO_STD * Vcyl)) * 100;
    const lambdaTarget = antiLag ? al.lambda : Math.max(lookup(T.lambda, inp), 0.5);
    const warmup = lookup(T.warmup, inp);
    const afterStart = st.cranking ? 0 : lookup(T.afterStart, inp) * Math.exp(-st.runTime / Math.max(c.afterStartDecay, 1e-3));

    // acceleration enrichment (TPS rate), decays exponentially
    st.accel *= Math.exp(-dt / Math.max(c.accel.decay, 1e-3));
    if (c.accel.enabled && !st.cranking) {
      if (st.tpsDot > c.accel.tpsDotMin) {
        const a = (lookup(T.accelTps, inp) * lookup(T.accelClt, inp)) / 100;
        st.accel = Math.max(st.accel, a);
      } else if (c.accel.decelPercent > 0 && st.tpsDot < -c.accel.tpsDotMin) {
        st.accel = Math.min(st.accel, -c.accel.decelPercent);
      }
    } else st.accel = 0;

    // overrun fuel cut (not while the anti-lag keeps the turbine spinning)
    const idleTarget = lookup(T.idleTarget, inp);
    if (c.overrun.enabled && pedalOff && !antiLag && !st.cranking && s.clt >= c.overrun.cltMin) {
      if (!st.overrunCut && rpm > c.overrun.rpmCut) {
        st.overrunTimer += dt;
        if (st.overrunTimer >= c.overrun.delay) st.overrunCut = true;
      }
      if (st.overrunCut && rpm < c.overrun.rpmResume) {
        st.overrunCut = false;
        st.overrunTimer = 0;
      }
    } else {
      st.overrunCut = false;
      st.overrunTimer = 0;
    }

    // closed loop λ: active in its window after the start delay; frozen (held) during
    // transient enrichment, reset to 0 in open loop
    const clWindow =
      c.closedLoop.enabled &&
      !st.cranking &&
      !st.overrunCut &&
      s.clt >= c.closedLoop.cltMin &&
      rpm >= c.closedLoop.rpmMin &&
      rpm <= c.closedLoop.rpmMax &&
      s.map <= c.closedLoop.mapMax &&
      st.runTime >= c.closedLoop.delay &&
      Number.isFinite(s.lambda);
    const clFrozen = clWindow && Math.abs(st.accel) >= 1;
    const clActive = clWindow && !clFrozen;
    if (clActive) {
      const e = (s.lambda / lambdaTarget - 1) * 100;
      const lim = c.closedLoop.limit;
      st.stftI = Math.min(Math.max(st.stftI + c.closedLoop.ki * e * dt, -lim), lim);
      st.stft = Math.min(Math.max(c.closedLoop.kp * e + st.stftI, -lim), lim);
      if (c.closedLoop.ltft) {
        // the cells around the operating point take over the integral part
        const tr = Math.min(c.closedLoop.ltftRate * dt, 1) * st.stftI;
        const cells = lookupCells(T.ltft, inp);
        for (const cl of cells) {
          T.ltft.z[cl.index] = Math.min(Math.max(T.ltft.z[cl.index] + cl.weight * tr, -c.closedLoop.ltftLimit), c.closedLoop.ltftLimit);
        }
        st.stftI -= tr;
      }
    } else if (!clFrozen) {
      st.stftI = 0;
      st.stft = 0;
    }
    const ltft = c.closedLoop.ltft ? lookup(T.ltft, inp) : 0;

    let fuelDesired: number;
    if (st.cranking) {
      fuelDesired = lookup(T.crankFuel, inp) * 1e-6;
    } else {
      fuelDesired =
        (am.air / (c.engine.afrStoich * lambdaTarget)) * (warmup / 100) * (1 + afterStart / 100) * (1 + st.accel / 100) * (1 + (st.stft + ltft) / 100);
    }
    if (st.overrunCut) fuelDesired = 0;

    // x-τ wall-film compensation
    let fuelInj = fuelDesired;
    if (c.accel.wallFilm && !st.cranking) {
      const X = Math.min(Math.max(lookup(T.filmX, inp) / 100, 0), 0.95);
      const tau = Math.max(lookup(T.filmTau, inp), 1e-3);
      const beta = 1 - Math.exp(-cyclePeriod / tau);
      if (!Number.isFinite(st.film)) st.film = (X * fuelDesired) / beta;
      fuelInj = Math.max((fuelDesired - beta * st.film) / (1 - X), 0);
      st.film = (1 - beta) * st.film + X * fuelInj;
    } else {
      st.film = NaN;
    }

    // injection time
    const flow = this.injectorFlow(s);
    const deadTime = lookup(T.deadTime, inp) * 1e-3;
    let pw = fuelInj > 0 ? fuelInj / flow + deadTime : 0;
    const injectorLimit = pw >= cyclePeriod;
    pw = Math.min(pw, cyclePeriod);

    // ---- ignition ----
    const sparkBase = st.cranking ? c.cranking.spark : lookup(T.ign, inp);
    const sparkIat = st.cranking ? 0 : lookup(T.ignIat, inp);
    const sparkClt = st.cranking ? 0 : lookup(T.ignClt, inp);

    // ---- idle control ----
    const idleActive = c.idle.enabled && pedalOff && !st.cranking && rpm < idleTarget + c.idle.window && !st.overrunCut;
    const errRpm = (idleTarget - rpm) / 100;
    let sparkIdle = 0;
    if (idleActive) {
      st.idleI = Math.min(Math.max(st.idleI + c.idle.ki * errRpm * dt, c.idle.iMin), c.idle.iMax);
      if (c.idle.sparkControl) sparkIdle = Math.min(Math.max(c.idle.sparkKp * errRpm, c.idle.sparkMin), c.idle.sparkMax);
    }
    // Dashpot / D share on the engine speed (Bosch: Leerlaufregelung mit D-Anteil): while the
    // speed falls towards the target the throttle opens in advance – the manifold refills only
    // with a delay of ≈ 0.5–1 s at idle airflow, a pure PI controller reacts too late.
    const dashpot = idleActive ? Math.max(0, -c.idle.kd * (st.rpmDot / 100)) : 0;
    // Minimum opening (Bosch: Leerlauf-Mindestluft): the controller may not close the throttle
    // below this fraction of the base opening, otherwise an after-start flare or a blip ends
    // with an empty manifold and a stall (the manifold refills only within seconds at idle flow).
    const idleBase = lookup(T.idleBase, inp);
    const idleThrottle = c.idle.enabled ? Math.max(idleBase + (idleActive ? c.idle.kp * errRpm : 0) + st.idleI + dashpot, (idleBase * c.idle.minOpen) / 100) : 0;
    // ---- torque structure (Momentenstruktur) ----
    // Driver demand relative to the full-load torque; the air path sets the relative charge
    // demand·(1 + reserve), the ignition path takes the surplus back with the spark (fast
    // torque path: tip-out, torque limit, reserve). Without reserve and in steady state the
    // spark stays at the optimum; a deadband of 3 % keeps the air path's tracking error from
    // retarding the spark (the efficiency curve is flat at the optimum, steep in Δ).
    const tq = c.torque;
    const torqueMode = !!tq?.enabled && !st.cranking && !antiLag;
    let torqueDemand = NaN;
    let torqueActual = NaN;
    let torqueReserve = 0;
    let loadTarget = NaN;
    let loadRel = NaN;
    let sparkEff = 1;
    let sparkTorque = 0;
    let pedalThrottle = lookup(T.pedalMap, inp);
    if (torqueMode) {
      const airFull = this.fullLoadAir(s, am.chargeTemp);
      loadRel = (am.air / Math.max(airFull, 1e-12)) * 100;
      torqueDemand = pedalOff ? 0 : Math.min(lookup(T.torqueDemand, inp), tq.limit);
      torqueReserve = pedalOff ? tq.reserveIdle : tq.reserve;
      const loss = lookup(T.torqueLoss, inp);
      let loadInd = loss;
      if (pedalOff) {
        // idle: the idle controller owns the throttle, the reserve is held with the spark only
        // (its PI opens the throttle by itself until the speed is back)
        pedalThrottle = 0;
        sparkEff = 1 / (1 + torqueReserve / 100);
      } else {
        // indicated demand: the losses (friction, pumping, auxiliaries) come on top of the
        // clutch torque; reserve only below full load: at full demand all air goes to torque
        loadInd = loss + (torqueDemand * (100 - loss)) / 100;
        loadTarget = Math.min(loadInd * (1 + torqueReserve / 100), Math.max(loadInd, 100));
        // Air path: feed-forward throttle = g · charge · n. With the throttle choked (part load)
        // the air flow ∝ throttle area, so the opening needed is ∝ charge × speed and g is nearly
        // constant; the controller adapts g (integral action, multiplicative) and adds a P term.
        // A load step then moves the throttle at once by the right proportion – an additive
        // integrator would have to wind through the manifold lag and over-/undershoot.
        const e = loadTarget - loadRel;
        const ffBase = Math.max(loadTarget, 0.5) * (Math.max(rpm, 300) / 1000);
        const raw = st.torqueI * ffBase + tq.kp * e;
        const sat = (raw >= 100 && e > 0) || (raw <= 0 && e < 0);
        if (!sat && !st.overrunCut) st.torqueI = Math.min(Math.max(st.torqueI * (1 + (tq.ki / 100) * e * dt), 0.005), 10);
        // full-load detection: near 100 % charge demand the throttle opens fully (the charge
        // over the throttle angle is flat close to wide-open, the loop would stall short of it)
        const fullLoad = Math.min(Math.max((loadTarget - 97) / 3, 0), 1);
        pedalThrottle = Math.min(Math.max(raw, fullLoad * 100, 0), 100);
        const eff = loadRel > 0 && fullLoad < 1 ? loadInd / loadRel : 1;
        sparkEff = torqueReserve <= 0 && eff > 0.97 ? 1 : eff;
      }
      if (st.overrunCut) sparkEff = 1;
      sparkEff = Math.min(Math.max(sparkEff, tq.effMin), 1);
      sparkTorque = -sparkRetardFor(sparkEff);
      torqueActual = ((loadRel * sparkEfficiency(-sparkTorque) - loss) / Math.max(100 - loss, 1)) * 100;
    }
    const throttleTarget = Math.min(Math.max(pedalThrottle + idleThrottle, antiLag ? al.throttle : 0), 100);

    // ---- boost control ----
    let boostTarget = NaN;
    let boostErr = 0;
    let pTerm = 0;
    let wgDuty = 0;
    let vtgPos = 1;
    let boost: BoostCommand | null = null;
    if (c.engine.boosted) {
      const b = c.boost;
      const vtg = b.actuator === 'vtg';
      boostTarget = lookup(T.boostTarget, inp);
      // torque structure: boost target from the charge set point (charge ∝ manifold pressure)
      if (torqueMode && Number.isFinite(loadTarget)) {
        const pFull = lookup(T.boostTarget, { ...inp, pedal: 100 });
        boostTarget = Math.max((loadTarget / 100) * pFull, lookup(T.boostTarget, { ...inp, pedal: 0 }));
      }
      boostTarget += this.boostTrim;
      boostErr = boostTarget - s.map;
      if (b.enabled) {
        // feed-forward over (n, p_soll); the y axis of the table is the target pressure
        const ff = vtg ? lookup(T.vtgBase, { ...inp, map: boostTarget }) : lookup(T.wgDuty, { ...inp, map: boostTarget });
        // above the target a closing VTG (smaller area) raises boost: the sign of the loop is
        // inverted for the vanes (% open)
        const sgn = vtg ? -1 : 1;
        pTerm = b.kp * boostErr;
        st.boostD = Number.isFinite(st.lastBoostErr) && dt > 0 ? b.kd * ((boostErr - st.lastBoostErr) / dt) : 0;
        st.lastBoostErr = boostErr;
        const raw = ff + sgn * (pTerm + st.boostI + st.boostD);
        const u = Math.min(Math.max(raw, 0), 100);
        // anti-windup: integrate only while the actuator is not saturated in the error's direction
        const sat = (raw >= 100 && sgn * boostErr > 0) || (raw <= 0 && sgn * boostErr < 0);
        // integrate only when boost is achievable (manifold near/above ambient): at part load the
        // throttle controls and the integrator would wind up
        if (!sat && s.map > s.baro * 0.95) st.boostI = Math.min(Math.max(st.boostI + b.ki * boostErr * dt, -b.iLimit), b.iLimit);
        else if (s.map <= s.baro * 0.95) st.boostI *= Math.exp(-dt / 0.5);
        if (vtg) vtgPos = u / 100;
        else wgDuty = u / 100;
      } else {
        // open loop: wastegate by spring alone / vanes fully open
        wgDuty = 0;
        vtgPos = 1;
      }
      if (antiLag) {
        wgDuty = 1;
        vtgPos = 0;
      }
      // overboost protection with 10 kPa hysteresis
      if (s.map > boostTarget + b.overboost) st.overboost = true;
      else if (s.map < boostTarget + b.overboost - 10) st.overboost = false;
      // register switching with 200 1/min hysteresis
      if (rpm > b.sequentialRpm) st.seqOpen = true;
      else if (rpm < b.sequentialRpm - 200) st.seqOpen = false;
      const scBypass = Math.min(Math.max(1 - s.tps / Math.max(b.bypassTps, 1), 0), 1);
      boost = { wgDuty, vtgPos, seqOpen: st.seqOpen, scBypass, scClutch: rpm < b.clutchOffRpm, antiLag };
    }

    // ---- limiters ----
    let limiter: LimiterState = 'aus';
    let cut = 0;
    let sparkLimiter = 0;
    let cutMode: CutMode = c.limiter.mode;
    const lim = c.limiter;
    if (rpm >= lim.hard) {
      limiter = 'hart';
      cut = 1;
    } else if (rpm >= lim.soft) {
      limiter = 'weich';
      cut = (rpm - lim.soft) / Math.max(lim.hard - lim.soft, 1);
      sparkLimiter = -lim.softRetard;
    }
    if (c.launch.enabled && s.launchSwitch && s.speed <= c.launch.maxSpeed && rpm > c.launch.rpm - 200) {
      const f = Math.min((rpm - (c.launch.rpm - 200)) / 200, 1);
      if (f > cut) {
        cut = f;
        limiter = 'Launch';
        cutMode = c.launch.mode;
      }
      sparkLimiter = Math.min(sparkLimiter, -c.launch.retard);
    }
    if (c.flatShift.enabled && s.clutchSwitch && s.tps >= c.flatShift.tpsMin) {
      if (st.flatRpm <= 0) st.flatRpm = rpm;
      if (rpm > st.flatRpm - 100) {
        const f = Math.min((rpm - (st.flatRpm - 100)) / 100, 1);
        if (f > cut) {
          cut = f;
          limiter = 'Flat-Shift';
          cutMode = c.flatShift.mode;
        }
        sparkLimiter = Math.min(sparkLimiter, -c.flatShift.retard);
      }
    } else st.flatRpm = 0;
    const spark = antiLag ? al.spark : Math.min(Math.max(sparkBase + sparkIat + sparkClt + sparkIdle + sparkLimiter + sparkTorque, -15), 55);
    if (st.overboost && boosted) {
      cut = 1;
      limiter = 'Überladedruck';
      cutMode = 'fuel';
    }

    // ---- knock control per cylinder ----
    const kc = c.knock;
    const knockSignal = s.knock ?? [];
    for (let i = 0; i < z; i++) {
      const sig = knockSignal[i] ?? 0;
      if (kc.enabled && !st.cranking && sig > kc.threshold) st.knockRetard[i] = Math.max(st.knockRetard[i] - kc.retardStep, -kc.maxRetard);
      else st.knockRetard[i] = Math.min(st.knockRetard[i] + kc.recoveryRate * dt, 0);
      if (!kc.enabled) st.knockRetard[i] = 0;
    }

    // cut pattern: accumulator over the cylinders, rotating start
    const cutCyl: boolean[] = new Array(z).fill(false);
    if (cut > 0) {
      for (let k = 0; k < z; k++) {
        const i = (k + st.cutRot) % z;
        st.cutAcc += cut;
        if (st.cutAcc >= 1 - 1e-9) {
          cutCyl[i] = true;
          st.cutAcc -= 1;
        }
      }
      st.cutRot = (st.cutRot + 1) % z;
    } else st.cutAcc = 0;
    const fuelCut = (i: number) => cutCyl[i] && (cutMode === 'fuel' || cutMode === 'both');
    const sparkCut = (i: number) => cutCyl[i] && (cutMode === 'spark' || cutMode === 'both');

    // fan
    if (s.clt >= c.fan.on) st.fan = true;
    else if (s.clt <= c.fan.off) st.fan = false;

    const vvtIntake = c.vvt.enabled ? lookup(T.vvtIntake, inp) : 0;
    const vvtExhaust = c.vvt.enabled ? lookup(T.vvtExhaust, inp) : 0;
    const eoi = lookup(T.eoi, inp);

    const info: EcuInfo = {
      cranking: st.cranking,
      airMass: am.air * 1e6,
      load,
      ve: am.ve,
      airflow: am.airflow,
      chargeTemp: am.chargeTemp,
      lambdaTarget,
      warmup,
      afterStart,
      accel: st.accel,
      baroCorr: am.baroCorr,
      stft: st.stft,
      ltft,
      closedLoop: clActive,
      fuelDesired: fuelDesired * 1e6,
      fuelInjected: fuelInj * 1e6,
      filmEstimate: Number.isFinite(st.film) ? st.film * 1e6 : NaN,
      deadTime: deadTime * 1e3,
      pw: pw * 1e3,
      duty: (pw / cyclePeriod) * 100,
      injectorLimit,
      sparkBase,
      sparkIat,
      sparkClt,
      sparkIdle,
      sparkLimiter,
      spark,
      idleActive,
      idleTarget,
      idleThrottle,
      throttleTarget,
      overrunCut: st.overrunCut,
      limiter,
      cut,
      fan: st.fan,
      vvtIntake,
      vvtExhaust,
      eoi,
      tpsDot: st.tpsDot,
      boostTarget,
      boostError: boostErr,
      boostP: pTerm,
      boostI: st.boostI,
      boostD: st.boostD,
      wgDuty: wgDuty * 100,
      vtgPos: vtgPos * 100,
      overboost: st.overboost,
      antiLag,
      seqOpen: st.seqOpen,
      knockRetard: st.knockRetard.slice(0, z),
      knockSignal: Array.from({ length: z }, (_, i) => knockSignal[i] ?? 0),
      torqueMode,
      torqueDemand,
      torqueActual,
      torqueReserve,
      loadTarget,
      loadRel,
      sparkEff,
      sparkTorque,
    };
    return {
      pw: Array.from({ length: z }, (_, i) => (fuelCut(i) ? 0 : pw)),
      spark: Array.from({ length: z }, (_, i) => (antiLag ? spark : Math.max(spark + st.knockRetard[i], -15))),
      ignite: Array.from({ length: z }, (_, i) => !sparkCut(i)),
      eoi,
      throttle: throttleTarget / 100,
      vvtIntake,
      vvtExhaust,
      fan: st.fan,
      boost,
      info,
    };
  }
}
