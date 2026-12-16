/**
 * Cylinder model: single-zone gas exchange + two-zone combustion.
 *
 * Open system, first law (Heywood ch. 14):
 *   dU = Σ h_in dm_in − Σ h_out dm_out − p dV − δQ_wall
 * The p·dV term is integrated implicitly (trapezoidal rule), so a motored, adiabatic,
 * closed cycle returns to its initial state (verified in tests). Mass and enthalpy
 * exchange through the valves is done by the gas network (network.ts); this class
 * completes the state update of the cylinder node.
 *
 * During combustion: two-zone model (unburned/burned, common pressure,
 * Heywood ch. 9; Ferguson & Kirkpatrick "Internal Combustion Engines" ch. 8):
 *  - unburned zone: closed, compressed with heat loss → ds = δq/T, solved with
 *    s°(T) from the NASA polynomials (exact variable-property isentrope);
 *  - burned zone: energy balance with entrained enthalpy h_u·dm_b;
 *  - pressure from the volume constraint V = V_u + V_b (solved iteratively).
 *  Heat-transfer area of the burned zone: A_b = A·sqrt(x_b) (Ferguson & Kirkpatrick).
 *
 * Angles: θ = 0 firing TDC of THIS cylinder, one cycle from −360° to +360°.
 */
import { burnAngles, type BurnResult } from '../combustion/burnRate';
import { equivalenceRatio, reactProducts } from '../combustion/products';
import { ccvSigma, gaussian, ignitionDelay, knockBurnAngle, knockIntensity, octaneIndex } from '../combustion/knock';
import { fitWiebe, wiebeAngleAt, wiebeX, type WiebeParams } from '../combustion/wiebe';
import { hardenburgHaseDelay, watsonAngleAt, watsonParams, watsonX, type WatsonParams } from '../combustion/diesel';
import type { FuelModel } from '../thermo/fuels';
import {
  cv,
  enthalpy,
  entropyStd,
  gamma,
  intEnergy,
  mixThermo,
  newComposition,
  newMixThermo,
  temperatureFromH,
  temperatureFromS0,
  temperatureFromU,
  totalMass,
  type Composition,
  type MixThermo,
  type ThermoContext,
} from '../thermo/mixture';
import { FUEL, NSPEC } from '../thermo/species';
import type { EngineConfig } from './config';
import { cylAreas, cylVolume, meanPistonSpeed, type Geometry } from './geometry';
import { woschniH, type WoschniPhase } from './heatTransfer';
import type { GasNode } from './network';

/** Switches used ONLY by the validation tests (idealised cycles). */
export interface TestMode {
  /** keep all valves shut: closed system */
  closedValves?: boolean;
  /** no wall heat transfer */
  adiabatic?: boolean;
  /** prescribed burn angles instead of the flame model */
  burnOverride?: { devAngle: number; rapidAngle: number };
  /** combustion efficiency override */
  etaC?: number;
  /** initial cylinder state at BDC (θ = −180°) */
  init?: { p: number; T: number };
}

interface TwoZone {
  m: number;
  mU: number;
  mB: number;
  Tu: number;
  Tb: number;
  p: number;
  Vb: number;
  thU: MixThermo;
  thP: MixThermo;
  yU: Composition;
  yP: Composition;
  x: number;
  /** residual tracer fraction of unburned mixture */
  xr: number;
}

interface BurnState {
  wiebe: WiebeParams;
  /** diesel: Watson premixed + diffusion burn (replaces the Wiebe function) */
  watson?: WatsonParams;
  yU: Composition;
  yP: Composition;
  xr: number;
  x: number;
  /** remaining unburned reactant mass (single-zone continuation after EVO) */
  mUrem: number;
  /** end-gas auto-ignition (knock): onset angle, burned fraction at onset, duration */
  knock: { theta: number; x: number; dTheta: number } | null;
  /** extra heat per kg of burning charge [J/kg]: decomposition of nitrous oxide (N2O → N2 + ½O2) */
  qx: number;
}

export type BurnInfo =
  | (BurnResult & {
      ca10: number;
      ca50: number;
      ca90: number;
      wiebe: WiebeParams;
      /** diesel only: Watson parameters, ignition delay [°KW], start of injection [°KW] */
      watson?: WatsonParams;
      ignitionDelay?: number;
      soi?: number;
    })
  | null;

/** burned fraction of a burn law (Wiebe or Watson) */
function lawX(b: { wiebe: WiebeParams; watson?: WatsonParams }, theta: number): number {
  return b.watson ? watsonX(b.watson, theta) : wiebeX(b.wiebe, theta);
}

/** per-cycle accumulators of one cylinder */
export interface CylAcc {
  work: number;
  Wgross: number;
  qWall: number;
  /** heat of N2O decomposition released in this cycle [J] (included in hrr) */
  qN2O: number;
  hrr: number;
  /** net mass through the intake valve (into the cylinder) [kg] */
  mIv: number;
  /** net dry fresh air through the intake valve [kg] */
  airIv: number;
  /** backflow cylinder → intake [kg] */
  backflow: number;
  mEv: number;
  mEvOut: number;
  mEvOutT: number;
  pMax: number;
  thetaPMax: number;
  TMax: number;
  TbMax: number;
  TuMax: number;
  ivc: { m: number; res: number; T: number; p: number; lambda: number } | null;
  /** fuel actually burned (combustion efficiency applied) [kg] */
  fuelBurned: number;
  /** knock: onset angle, burned fraction and pressure at onset, intensity MAPO [Pa] */
  knock: { theta: number; x: number; p: number; mapo: number } | null;
  /** Livengood–Wu integral reached at the end of combustion (≥ 1: knock) */
  knockIntegral: number;
  /** octane index used in this cycle */
  octaneIndex: number;
}

export function newCylAcc(): CylAcc {
  return {
    work: 0,
    Wgross: 0,
    qWall: 0,
    qN2O: 0,
    hrr: 0,
    mIv: 0,
    airIv: 0,
    backflow: 0,
    mEv: 0,
    mEvOut: 0,
    mEvOutT: 0,
    pMax: 0,
    thetaPMax: 0,
    TMax: 0,
    TbMax: 0,
    TuMax: 0,
    ivc: null,
    fuelBurned: 0,
    knock: null,
    knockIntegral: 0,
    octaneIndex: NaN,
  };
}

/** flammability limits of the fresh charge (see ignite) */
/** blending octane numbers of methanol in gasoline (low concentrations) */
const METHANOL_BRON = 129;
const METHANOL_BMON = 102;

export const PHI_LEAN_LIMIT = 0.5;
export const PHI_RICH_LIMIT = 3;

export class Cylinder {
  readonly index: number;
  readonly node: GasNode;
  readonly geo: Geometry;
  readonly cfg: EngineConfig;
  /**
   * Shift of the gas-side wall temperatures relative to the configured values [K]:
   * head and liner follow the coolant, the piston follows the oil (constant
   * wall-to-fluid temperature drop; set by the dyno thermal model, dyno/thermal.ts).
   */
  wallOffset = { coolant: 0, oil: 0 };
  readonly ctx: ThermoContext;
  readonly fuel: FuelModel;
  readonly test: TestMode;
  /** firing TDC of this cylinder in global crank angle (cyl 1 = 0) [°] */
  readonly fireAngle: number;

  /** SHAFT speed [1/min] (time per cycle degree: see cycleRpm) */
  rpm = 3000;
  /**
   * speed of the working cycle in four-stroke terms [1/min]: one cycle degree takes
   * 1/(6·cycleRpm) s (two-stroke: 2·rpm, Wankel chamber: rpm/1.5; geometry.ts)
   */
  get cycleRpm(): number {
    return this.rpm / this.geo.k;
  }
  sparkAdvance = 20;
  /** ignition enabled for the coming cycle (false: spark cut by the ECU) */
  sparkEnabled = true;
  /** cycles without combustion so far (spark cut or mixture outside the flammability limits) */
  misfires = 0;

  /** compression ignition (diesel): sparkAdvance is the start of injection */
  readonly ci: boolean;
  /** diesel: angle of auto-ignition of the current cycle (NaN: not yet known) */
  private ciIgnition = NaN;
  private ciDelay = NaN;
  private ciSoi = NaN;
  mode: 'single' | 'twoZone' = 'single';
  private tz: TwoZone | null = null;
  private burn: BurnState | null = null;
  burnInfo: BurnInfo = null;
  private ref = { p: 1e5, T: 300, V: 1e-4 };
  private woschniPhase: WoschniPhase = 'gasExchange';
  private sparkPending = true;
  private prevIntakeOpen = false;
  private prevAnyOpen = false;
  acc: CylAcc = newCylAcc();
  /** cycle-to-cycle variation: random source (null = mean cycle, steady-state analysis) */
  rng: (() => number) | null = null;
  /** knock (Livengood–Wu) integral of the current cycle */
  private knockI = 0;
  /** unburned temperature at 15 bar in the last compression (Kalghatgi's K) [K] */
  private T15 = 750;
  private reached15 = false;
  private phiIvc = 1;
  private ON = 95;
  /** knock detection disabled (test modes without auto-ignition) */
  knockEnabled = true;
  /**
   * nitrous oxide: decomposition heat of the N2O that entered this cylinder [J]
   * (the N2O itself enters the network as N2 + ½O2, its +1.86 MJ/kg formation enthalpy is
   * released here with the flame, proportional to the burned mass)
   */
  n2oHeat = 0;
  /** methanol mass share of the fuel (water–methanol injection): raises the octane index */
  meohShare = 0;
  private readonly tmpC = newComposition();

  constructor(
    index: number,
    node: GasNode,
    geo: Geometry,
    cfg: EngineConfig,
    ctx: ThermoContext,
    fuel: FuelModel,
    fireAngle: number,
    test: TestMode,
  ) {
    this.index = index;
    this.node = node;
    this.geo = geo;
    this.cfg = cfg;
    this.ctx = ctx;
    this.fuel = fuel;
    this.fireAngle = fireAngle;
    this.test = test;
    this.ci = fuel.spec.kind === 'diesel';
    if (this.ci) this.knockEnabled = false;
  }

  /** local angle θ ∈ [−360, 360) of this cylinder for global angle θ_g */
  local(thetaGlobal: number): number {
    let t = (thetaGlobal - this.fireAngle + 360) % 720;
    if (t < 0) t += 720;
    return t - 360;
  }

  /** set the initial state at local angle θ */
  init(y: Composition, T: number, p: number, theta: number) {
    const n = this.node;
    n.V = cylVolume(this.geo, theta);
    mixThermo(this.ctx, y, n.th);
    n.T = T;
    const m = (p * n.V) / (n.th.R * T);
    for (let i = 0; i < NSPEC; i++) n.m[i] = y[i] * m;
    n.mass = m;
    n.p = p;
    n.mb = 0;
    n.U = m * intEnergy(n.th, T);
    this.mode = 'single';
    this.tz = null;
    this.burn = null;
  }

  /** isentropic state at θ for a BDC state (validation init) */
  initFromBDC(y: Composition, pB: number, TB: number, theta: number) {
    const th = mixThermo(this.ctx, y, newMixThermo());
    const VB = cylVolume(this.geo, -180);
    const VT = cylVolume(this.geo, theta);
    const sB = entropyStd(th, TB);
    let lo = 100;
    let hi = 3000;
    for (let i = 0; i < 100; i++) {
      const T = 0.5 * (lo + hi);
      const f = entropyStd(th, T) - th.R * Math.log((T * VB) / (TB * VT)) - sB;
      if (f > 0) hi = T;
      else lo = T;
    }
    const TT = 0.5 * (lo + hi);
    this.init(y, TT, (pB * TT * VB) / (TB * VT), theta);
  }

  /** start of a new local cycle; spark only if θ is still before the spark angle */
  beginCycle(theta: number) {
    this.acc = newCylAcc();
    this.sparkPending = theta <= -this.sparkAdvance;
    this.burnInfo = null;
    this.ciIgnition = NaN;
  }

  /* ---------------- events at the start of a crank step ---------------- */

  /**
   * @param theta local angle at the start of the step
   * @param intakeOpen intake valve open during this step
   * @param open any valve open during this step
   */
  events(theta: number, intakeOpen: boolean, open: boolean) {
    if (this.mode === 'twoZone' && open) this.mergeZones();
    // trapping: four-stroke at intake-valve closure (IVC); ported engines (two-stroke,
    // Wankel) when the LAST port closes – the exhaust port of a two-stroke closes after
    // the transfer ports, and the charge leaving it until then is not trapped
    const trap = this.geo.kin === 'crank4' ? this.prevIntakeOpen && !intakeOpen : this.prevAnyOpen && !open;
    this.prevAnyOpen = open;
    if (trap && theta < 0) {
      // IVC: trapped state & Woschni reference
      const C = this.node;
      this.ref = { p: C.p, T: C.T, V: C.V };
      const yU = this.tmpC;
      for (let i = 0; i < NSPEC; i++) yU[i] = C.m[i] / C.mass;
      this.phiIvc = equivalenceRatio(this.ctx, yU);
      this.acc.ivc = { m: C.mass, res: C.mb / C.mass, T: C.T, p: C.p, lambda: 1 / this.phiIvc };
      this.woschniPhase = 'compression';
      // knock integral from IVC (Livengood–Wu), octane index from the last compression
      this.knockI = 0;
      this.reached15 = false;
      this.ON = octaneIndex(this.fuel.spec.RON, this.fuel.spec.MON, this.T15);
      if (this.meohShare > 0) {
        // linear blending by mass share with methanol's blending octane numbers
        // (RON ≈ 129, MON ≈ 102 at low concentrations; Anderson et al., SAE 2012-01-1274)
        const s = Math.min(this.meohShare, 1);
        this.ON += s * (octaneIndex(METHANOL_BRON, METHANOL_BMON, this.T15) - this.ON);
      }
      this.acc.octaneIndex = this.ON;
    }
    this.prevIntakeOpen = intakeOpen;
    if (open && this.woschniPhase !== 'gasExchange' && this.mode === 'single' && !this.burn) {
      this.woschniPhase = 'gasExchange';
    }
    const thetaSpark = -this.sparkAdvance;
    if (this.ci) {
      // diesel: start of injection → ignition delay → auto-ignition
      if (this.sparkPending && theta >= thetaSpark - 1e-9 && theta < 180) {
        this.sparkPending = false;
        if (!open && this.mode === 'single') this.scheduleAutoIgnition(theta);
        else this.misfires++;
      }
      if (Number.isFinite(this.ciIgnition) && theta >= this.ciIgnition - 1e-9) {
        const at = this.ciIgnition;
        this.ciIgnition = NaN;
        if (!open && this.mode === 'single' && this.node.m[FUEL] > 1e-12) this.igniteCI(Math.min(theta, at));
        else this.misfires++;
      }
      return;
    }
    if (this.sparkPending && theta >= thetaSpark - 1e-9 && theta < 180) {
      this.sparkPending = false;
      if (!open && this.mode === 'single' && this.sparkEnabled) this.ignite(theta);
      else {
        this.misfires++;
        this.n2oHeat = 0;
      }
    }
  }

  /* ---------------- heat transfer ---------------- */

  private heatCoeff(theta: number, p: number, T: number): { hA: number; hATw: number } {
    const g = this.geo;
    const Sp = meanPistonSpeed(g, this.rpm);
    const V = cylVolume(g, theta);
    const n = 1.33; // polytropic exponent of the motored reference curve
    const pm = this.ref.p * Math.pow(this.ref.V / V, n);
    const h =
      (this.test.adiabatic ? 0 : this.cfg.heat.scale) *
      woschniH({
        bore: g.bore,
        meanPistonSpeed: Sp,
        swirlRatio: this.cfg.heat.swirlRatio,
        p,
        T,
        phase: this.woschniPhase,
        Vd: g.Vd,
        pr: this.ref.p,
        Tr: this.ref.T,
        Vr: this.ref.V,
        pMotored: pm,
      });
    const A = cylAreas(g, theta);
    const ht = this.cfg.heat;
    const hA = h * (A.head + A.piston + A.liner);
    const dc = this.wallOffset.coolant;
    const hATw = h * (A.head * (ht.Thead + dc) + A.piston * (ht.Tpiston + this.wallOffset.oil) + A.liner * (ht.Tliner + dc));
    return { hA, hATw };
  }

  /* ---------------- ignition ---------------- */

  private ignite(theta: number) {
    const c = this.node;
    const ctx = this.ctx;
    const yU = newComposition();
    for (let i = 0; i < NSPEC; i++) yU[i] = c.m[i] / c.mass;
    const xr = c.mb / c.mass;
    const etaC = this.test.etaC ?? this.cfg.combustion.etaC;
    const yP = reactProducts(ctx, yU, etaC, newComposition());
    const thU = newMixThermo();
    const thP = newMixThermo();
    mixThermo(ctx, yU, thU);
    mixThermo(ctx, yP, thP);
    const phi = equivalenceRatio(ctx, yU);
    // Flammability limits: no self-sustaining flame kernel outside φ ≈ 0.5…3
    // (gasoline–air lean limit φ ≈ 0.5–0.55 at engine conditions, rich limit ≈ 3–4;
    // Heywood ch. 9.4 (lean operating limit); Glassman "Combustion" ch. 4 (flammability limits)).
    // The charge then leaves the cylinder unburned (misfire).
    if (!(phi >= PHI_LEAN_LIMIT && phi <= PHI_RICH_LIMIT)) {
      this.misfires++;
      return;
    }

    // characteristic flame state: isentropic from spark to max(spark, TDC)
    const thetaCh = Math.max(theta, 0);
    const V = cylVolume(this.geo, theta);
    const Vch = cylVolume(this.geo, thetaCh);
    const g = gamma(thU, c.T);
    const pCh = c.p * Math.pow(V / Vch, g);
    const TCh = c.T * Math.pow(V / Vch, g - 1);
    const rhoU = pCh / (thU.R * TCh);
    const Tad = temperatureFromH(thP, enthalpy(thU, TCh), 2300);
    const sigma = (thU.M / thP.M) * (Tad / TCh);

    const res = burnAngles({
      fuel: this.fuel,
      bore: this.geo.bore,
      hc: this.geo.hc,
      meanPistonSpeed: meanPistonSpeed(this.geo, this.rpm),
      rpm: this.cycleRpm,
      turbulence: this.cfg.combustion.turbulence,
      p: pCh,
      Tu: TCh,
      rhoU,
      phi,
      xr,
      sigma,
      flameTravel: this.cfg.combustion.flameTravelFactor * this.geo.bore,
    });
    const cb = this.cfg.combustion;
    if (this.test.burnOverride) {
      res.devAngle = this.test.burnOverride.devAngle;
      res.rapidAngle = this.test.burnOverride.rapidAngle;
    }
    if (this.rng) {
      // cycle-to-cycle variation of flame development and rapid burn (knock.ts)
      const sg = ccvSigma(xr, phi > 0 ? 1 / phi : 1);
      const clip = (v: number) => Math.min(Math.max(v, -2.5), 2.5);
      res.devAngle *= Math.max(1 + sg.dev * clip(gaussian(this.rng)), 0.4);
      res.rapidAngle *= Math.max(1 + sg.rapid * clip(gaussian(this.rng)), 0.4);
    }
    const wiebe = fitWiebe({
      theta0: -this.sparkAdvance,
      devAngle: res.devAngle,
      rapidAngle: res.rapidAngle,
      f2: cb.slowFraction,
      slowFactor: cb.slowFactor,
      m2: cb.slowM,
    });
    this.burnInfo = {
      ...res,
      ca10: wiebeAngleAt(wiebe, 0.1),
      ca50: wiebeAngleAt(wiebe, 0.5),
      ca90: wiebeAngleAt(wiebe, 0.9),
      wiebe,
    };
    const x0 = wiebeX(wiebe, theta);
    this.burn = { wiebe, yU, yP, xr, x: x0, mUrem: c.mass, knock: null, qx: this.takeN2oHeat(c.mass) };
    this.tz = { m: c.mass, mU: c.mass * (1 - x0), mB: c.mass * x0, Tu: c.T, Tb: Tad, p: c.p, Vb: 0, thU, thP, yU, yP, x: x0, xr };
    if (x0 > 0) this.tz.Vb = (this.tz.mB * thP.R * Tad) / c.p;
    this.mode = 'twoZone';
    this.woschniPhase = 'combustion';
  }

  /* ---------------- diesel auto-ignition ---------------- */

  /** ignition delay from the charge state at SOI, compressed isentropically to TDC if SOI is earlier */
  private scheduleAutoIgnition(theta: number) {
    const c = this.node;
    const thetaCh = Math.max(theta, 0);
    const V = cylVolume(this.geo, theta);
    const Vch = cylVolume(this.geo, thetaCh);
    const g = gamma(c.th, c.T);
    const p = c.p * Math.pow(V / Vch, g);
    const T = c.T * Math.pow(V / Vch, g - 1);
    const delay = Math.min(
      hardenburgHaseDelay({ cetane: this.fuel.spec.cetane ?? 50, meanPistonSpeed: meanPistonSpeed(this.geo, this.rpm), p, T }) / this.geo.k,
      90,
    );
    this.ciSoi = theta;
    this.ciDelay = delay;
    this.ciIgnition = theta + delay;
  }

  /** auto-ignition: two-zone combustion with the Watson burn law */
  private igniteCI(theta: number) {
    const c = this.node;
    const ctx = this.ctx;
    const yU = newComposition();
    for (let i = 0; i < NSPEC; i++) yU[i] = c.m[i] / c.mass;
    const xr = c.mb / c.mass;
    const etaC = this.test.etaC ?? this.cfg.combustion.etaC;
    const yP = reactProducts(ctx, yU, etaC, newComposition());
    const thU = newMixThermo();
    const thP = newMixThermo();
    mixThermo(ctx, yU, thU);
    mixThermo(ctx, yP, thP);
    const phi = equivalenceRatio(ctx, yU);
    const watson = watsonParams(theta, phi, this.ciDelay, this.cycleRpm);
    const Tad = temperatureFromH(thP, enthalpy(thU, c.T), 2300);
    const wiebe: WiebeParams = { theta0: theta, dur1: watson.dRef, m1: 2, dur2: watson.dRef, m2: 1, f2: 0 };
    const ca10 = watsonAngleAt(watson, 0.1);
    const ca90 = watsonAngleAt(watson, 0.9);
    this.burnInfo = {
      SL: NaN,
      uPrime: NaN,
      taylorScale: NaN,
      tauB: NaN,
      devAngle: ca10 - this.ciSoi,
      rapidAngle: ca90 - ca10,
      ca10,
      ca50: watsonAngleAt(watson, 0.5),
      ca90,
      wiebe,
      watson,
      ignitionDelay: this.ciDelay,
      soi: this.ciSoi,
    };
    const x0 = watsonX(watson, theta);
    this.burn = { wiebe, watson, yU, yP, xr, x: x0, mUrem: c.mass, knock: null, qx: this.takeN2oHeat(c.mass) };
    this.tz = { m: c.mass, mU: c.mass * (1 - x0), mB: c.mass * x0, Tu: c.T, Tb: Tad, p: c.p, Vb: 0, thU, thP, yU, yP, x: x0, xr };
    if (x0 > 0) this.tz.Vb = (this.tz.mB * thP.R * Tad) / c.p;
    this.mode = 'twoZone';
    this.woschniPhase = 'combustion';
  }

  /** pending N2O decomposition heat per kg of charge; consumed by the ignition */
  private takeN2oHeat(m: number): number {
    const q = m > 0 ? this.n2oHeat / m : 0;
    this.n2oHeat = 0;
    return q;
  }

  /** merge both zones into a single zone (end of combustion or EVO) */
  mergeZones() {
    const tz = this.tz;
    if (!tz) return;
    const c = this.node;
    const U = tz.mU * intEnergy(tz.thU, tz.Tu) + tz.mB * intEnergy(tz.thP, tz.Tb);
    for (let i = 0; i < NSPEC; i++) c.m[i] = tz.mU * tz.yU[i] + tz.mB * tz.yP[i];
    c.mb = tz.mB + tz.mU * tz.xr;
    mixThermo(this.ctx, c.m, c.th);
    c.mass = totalMass(c.m);
    c.T = temperatureFromU(c.th, U / c.mass, (tz.mU * tz.Tu + tz.mB * tz.Tb) / tz.m);
    c.p = (c.mass * c.th.R * c.T) / c.V;
    c.U = U;
    if (this.burn) {
      this.burn.x = tz.x;
      this.burn.mUrem = tz.mU;
    }
    this.tz = null;
    this.mode = 'single';
  }

  /* ---------------- two-zone crank step ---------------- */

  /** advances the closed cylinder over one crank step in two-zone mode */
  twoZoneAdvance(theta: number, dTheta: number, dt: number) {
    const dx = this.xAt(theta + dTheta) - this.xAt(theta);
    // adaptive sub-division: at most 2 % of the charge burned per sub-step
    const nz = Math.min(Math.max(Math.ceil(dx / 0.02), 1), 200);
    for (let j = 0; j < nz; j++) this.twoZoneStep(theta + (j * dTheta) / nz, dTheta / nz, dt / nz);
    const tz = this.tz!;
    const a = this.acc;
    if (tz.Tb > a.TbMax && tz.mB > 1e-4 * tz.m) a.TbMax = tz.Tb;
    if (tz.Tu > a.TuMax) a.TuMax = tz.Tu;
    if (tz.x >= 0.99999) this.mergeZones();
  }

  private twoZoneStep(theta: number, dTheta: number, dt: number) {
    const tz = this.tz!;
    const acc = this.acc;
    const g = this.geo;
    const th1 = theta + dTheta;
    const V0 = cylVolume(g, theta);
    const V1 = cylVolume(g, th1);
    const x1 = Math.min(Math.max(this.xAt(th1), tz.x), 1);
    const mB1 = tz.m * x1;
    const mU1 = tz.m - mB1;
    const dm = mB1 - tz.mB;

    const Tmean = (tz.p * V0) / (tz.mU * tz.thU.R + tz.mB * tz.thP.R);
    const { hA, hATw } = this.heatCoeff(theta + dTheta / 2, tz.p, Tmean);
    const fb = Math.sqrt(Math.max(tz.x, 0));
    const Twall = hA > 0 ? hATw / hA : 0;
    const Qu = hA * (1 - fb) * (tz.Tu - Twall) * dt;
    const Qb = hA * fb * (tz.Tb - Twall) * dt;

    const s0U = entropyStd(tz.thU, tz.Tu);
    const RU = tz.thU.R;
    const RB = tz.thP.R;
    const EbOld = tz.mB > 0 ? tz.mB * intEnergy(tz.thP, tz.Tb) : 0;
    const qx = this.burn ? this.burn.qx : 0;
    let TuNew = tz.Tu;
    let TbNew = tz.Tb;
    let VbNew = tz.Vb;

    const resid = (p1: number): number => {
      const ds = RU * Math.log(p1 / tz.p) - (tz.mU > 0 ? Qu / tz.mU / tz.Tu : 0);
      const Tu1 = mU1 > 0 ? temperatureFromS0(tz.thU, s0U + ds, TuNew) : tz.Tu;
      const Vu1 = (mU1 * RU * Tu1) / p1;
      const Vb1 = V1 - Vu1;
      if (Vb1 <= 1e-14 * V1) return p1;
      const hU = enthalpy(tz.thU, 0.5 * (tz.Tu + Tu1));
      const E = EbOld + dm * (hU + qx) - 0.5 * (tz.p + p1) * (Vb1 - tz.Vb) - Qb;
      if (mB1 <= 0) return 0;
      const Tb1 = temperatureFromU(tz.thP, E / mB1, TbNew);
      TuNew = Tu1;
      TbNew = Tb1;
      VbNew = Vb1;
      return (mB1 * RB * Tb1) / Vb1 - p1;
    };

    let p1: number;
    if (mB1 <= 0) {
      const pGuess = tz.p * Math.pow(V0 / V1, gamma(tz.thU, tz.Tu));
      p1 = solveP(pGuess, (p) => {
        const ds = RU * Math.log(p / tz.p) - Qu / tz.mU / tz.Tu;
        const Tu1 = temperatureFromS0(tz.thU, s0U + ds, TuNew);
        TuNew = Tu1;
        return (mU1 * RU * Tu1) / V1 - p;
      });
      VbNew = 0;
    } else {
      const pGuess = tz.p * Math.pow(V0 / V1, 1.3) * (1 + (dm / tz.m) * 6);
      p1 = solveP(pGuess, resid);
      resid(p1);
    }

    const dW = 0.5 * (tz.p + p1) * (V1 - V0);
    acc.work += dW;
    if ((th1 > -180 && th1 <= 180) || this.geo.kin === 'crank2') acc.Wgross += dW;
    acc.qWall += Qu + Qb;
    const burned = dm * this.burn!.yU[FUEL] * (this.test.etaC ?? this.cfg.combustion.etaC);
    acc.hrr += burned * this.fuel.LHV + dm * qx;
    acc.qN2O += dm * qx;
    acc.fuelBurned += burned;
    // Livengood–Wu integral on the end-gas state; onset → rapid end-gas burn
    const b = this.burn!;
    if (this.knockEnabled && !b.knock && mU1 > 1e-6 * tz.m) {
      this.knockI += dt / (this.cfg.combustion.knockFactor * ignitionDelay(this.ON, p1, TuNew, this.phiIvc));
      acc.knockIntegral = this.knockI;
      if (this.knockI >= 1 && x1 < 0.995) {
        b.knock = { theta: th1, x: x1, dTheta: knockBurnAngle(this.cycleRpm) };
        acc.knock = { theta: th1, x: x1, p: p1, mapo: knockIntensity(x1, p1) };
      }
    }
    tz.p = p1;
    tz.Tu = TuNew;
    tz.Tb = TbNew;
    tz.Vb = VbNew;
    tz.mB = mB1;
    tz.mU = mU1;
    tz.x = x1;
    const n = this.node;
    n.V = V1;
    n.p = p1;
    n.T = (p1 * V1) / (mU1 * RU + mB1 * RB);
  }

  /* ---------------- single-zone sub-step (after network transport) ---------------- */

  /**
   * Completes the cylinder update for one network sub-step: the network has already
   * added/removed mass, species and enthalpy (node.dU); here: continued burn,
   * wall heat and the implicit p·dV work.
   */
  singleZoneUpdate(theta: number, h: number, dt: number) {
    const C = this.node;
    const acc = this.acc;
    if (this.woschniPhase === 'compression' && !this.burn) {
      // compression before the spark: knock integral on the (single-zone) charge
      if (this.knockEnabled) this.knockI += dt / (this.cfg.combustion.knockFactor * ignitionDelay(this.ON, C.p, C.T, this.phiIvc));
      acc.knockIntegral = this.knockI;
      if (!this.reached15 && C.p >= 15e5) {
        this.reached15 = true;
        this.T15 = C.T;
      }
    }
    let Uc = C.U + C.dU;
    C.dU = 0;
    for (let i = 0; i < NSPEC; i++) if (C.m[i] < 0) C.m[i] = 0;

    // continued in-place combustion after zone merge (late burn into EVO)
    if (this.burn && this.burn.mUrem > 0) {
      const b = this.burn;
      const x1 = Math.min(Math.max(lawX(b, theta + h), b.x), 1);
      const hazard = b.x < 1 ? (x1 - b.x) / (1 - b.x) : 1;
      const dm = Math.min(b.mUrem * hazard, b.mUrem);
      for (let i = 0; i < NSPEC; i++) C.m[i] = Math.max(C.m[i] + dm * (b.yP[i] - b.yU[i]), 0);
      C.mb += dm * (1 - b.xr);
      b.mUrem -= dm;
      b.x = x1;
      const burned = dm * b.yU[FUEL] * (this.test.etaC ?? this.cfg.combustion.etaC);
      acc.hrr += burned * this.fuel.LHV + dm * b.qx;
      acc.qN2O += dm * b.qx;
      Uc += dm * b.qx;
      acc.fuelBurned += burned;
      if (b.mUrem < 1e-9 * C.mass || x1 > 0.99999) this.burn = null;
    } else if (this.burn) this.burn = null;

    const V0 = cylVolume(this.geo, theta);
    const V1 = cylVolume(this.geo, theta + h);
    const { hA, hATw } = this.heatCoeff(theta + h / 2, C.p, C.T);
    const Q = (hA * C.T - hATw) * dt;
    acc.qWall += Q;
    const p0 = C.p;
    mixThermo(this.ctx, C.m, C.th);
    C.mass = totalMass(C.m);
    const m1 = C.mass;
    const R1 = C.th.R;
    Uc -= Q;
    const rhs = Uc - 0.5 * p0 * (V1 - V0);
    let T = C.T;
    const k = (0.5 * m1 * R1 * (V1 - V0)) / V1;
    for (let it = 0; it < 30; it++) {
      const f = m1 * intEnergy(C.th, T) + k * T - rhs;
      const d = m1 * cv(C.th, T) + k;
      const dT = f / d;
      T -= dT;
      if (T < 150) T = 150;
      if (Math.abs(dT) < 1e-8 * T) break;
    }
    C.T = T;
    C.V = V1;
    C.p = (m1 * R1 * T) / V1;
    C.U = m1 * intEnergy(C.th, T);
    const dW = 0.5 * (p0 + C.p) * (V1 - V0);
    acc.work += dW;
    const th1 = theta + h;
    if ((th1 > -180 && th1 <= 180) || this.geo.kin === 'crank2') acc.Wgross += dW;
  }

  /** peak tracking after a full crank step */
  track(thetaEnd: number) {
    const C = this.node;
    const a = this.acc;
    if (C.p > a.pMax) {
      a.pMax = C.p;
      a.thetaPMax = thetaEnd;
    }
    if (C.T > a.TMax) a.TMax = C.T;
  }

  /** total internal energy [J] */
  energy(): number {
    const tz = this.tz;
    if (this.mode === 'twoZone' && tz) return tz.mU * intEnergy(tz.thU, tz.Tu) + tz.mB * intEnergy(tz.thP, tz.Tb);
    return this.node.U;
  }

  get zones(): { Tu: number; Tb: number; x: number } | null {
    const tz = this.tz;
    return tz ? { Tu: tz.Tu, Tb: tz.Tb, x: tz.x } : null;
  }

  /** burned mass fraction: Wiebe function, after knock onset the end gas burns within dθ_k */
  private xAt(theta: number): number {
    const b = this.burn!;
    const xw = lawX(b, theta);
    const k = b.knock;
    if (!k) return xw;
    const f = Math.min(Math.max((theta - k.theta) / k.dTheta, 0), 1);
    return Math.max(xw, k.x + (1 - k.x) * f);
  }

  burnFraction(theta: number): number {
    if (this.tz) return this.tz.x;
    const b = this.burn;
    if (b) return lawX(b, theta);
    if (this.burnInfo) return theta > this.burnInfo.wiebe.theta0 ? Math.min(lawX(this.burnInfo, theta), 1) : 0;
    return 0;
  }
}

/** Root of a monotonically decreasing residual r(p): bracketing + Illinois. */
export function solveP(guess: number, r: (p: number) => number): number {
  let a = guess;
  let fa = r(a);
  if (Math.abs(fa) < 1e-10 * a) return a;
  let b = fa > 0 ? a * 1.02 : a / 1.02;
  let fb = r(b);
  let n = 0;
  while (fa * fb > 0 && n < 200) {
    a = b;
    fa = fb;
    b = fa > 0 ? b * 1.1 : b / 1.1;
    fb = r(b);
    n++;
  }
  let side = 0;
  for (let it = 0; it < 80; it++) {
    let c = (a * fb - b * fa) / (fb - fa);
    const lo = Math.min(a, b);
    const hi = Math.max(a, b);
    if (!Number.isFinite(c) || c <= lo || c >= hi) c = 0.5 * (a + b);
    const fc = r(c);
    if (Math.abs(fc) < 1e-10 * c || Math.abs(b - a) < 1e-12 * c) return c;
    if (fc * fb > 0) {
      b = c;
      fb = fc;
      if (side === -1) fa /= 2;
      side = -1;
    } else {
      a = c;
      fa = fc;
      if (side === 1) fb /= 2;
      side = 1;
    }
  }
  return (a * fb - b * fa) / (fb - fa);
}
