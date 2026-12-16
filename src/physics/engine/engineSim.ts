/**
 * Crank-angle resolved multi-cylinder engine simulation (Phase 2).
 *
 * Topology (built from the configuration):
 *
 *   ambient ─ inlet pipe ─ air box ─(filter ζ)─ duct ─ THROTTLE ─ plenum
 *   plenum ─ runner_i (1D) ─ intake valves_i ─ CYLINDER_i ─ exhaust valves_i
 *   ─ primary_i (1D) ─ [secondary (4-2-1)] ─ collector(bank) ─ [Y] ─ down pipe
 *   ─ catalyst (ζ) ─ mid pipe ─ silencer (ζ) ─ tail pipe ─ ambient
 *
 * Components with zero length/volume are left out, which reproduces the Phase-1
 * filling-and-emptying model (throttle → 0D plenum → valves → 0D manifold → C_D·A).
 *
 * Each cylinder runs on its own local crank angle θ_i = θ − φ_fire,i (firing
 * angles from the crank layout and firing order, layout.ts). The gas network is
 * advanced with sub-steps limited by the CFL condition of the pipes and by the
 * mass moved through the quasi-steady valves.
 *
 * Fuel (PFI), two fuel systems:
 *  - ideal test-bench fuelling (no ECU, engine characterisation): closed-valve
 *    injection into the intake port; the fuel mass per cycle follows the dry fresh
 *    air the cylinder inducted in its previous cycle at the target λ;
 *  - ECU-driven (setControl): the injected mass per cylinder comes from the injector
 *    model (injector.ts) for the pulse width the ECU commands. The fuel passes the
 *    port wall film and the cold-wall vaporisation loss (fuelFilm.ts), spark advance
 *    and spark enable are set per cylinder. λ is then a result, not an input.
 *
 * Wide-band λ: the cycle-mean composition of each bank collector (sensor position
 * after the merge) evaluated by the oxygen balance (products.ts: sampleLambda).
 *
 * Crank torque of cylinder i (Heywood ch. 2; Pischinger "Verbrennungsmotoren" –
 * Kurbeltrieb):
 *   T_i = [ −(p_i − p_crankcase)·A_p − m_osc·ω²·d²x/dφ² ] · dx/dφ
 * Free mass forces and cyclic irregularity: layout.ts.
 */
import { BoostSystem, type BoostResult } from '../boost/system';
import type { BoostCommand } from '../boost/config';
import { makeRng } from '../combustion/knock';
import { reactProducts, sampleLambda } from '../combustion/products';
import { airComposition, dryAirMass } from '../thermo/air';
import { buildFuel, FUELS, liquidFuelEnthalpy, type FuelModel } from '../thermo/fuels';
import { enthalpy, makeThermoContext, mixThermo, newComposition, newMixThermo, totalMass, type Composition, type ThermoContext } from '../thermo/mixture';
import { CO2, FUEL, H2O, MOLAR_MASS_FIXED, N2, NASA_FIXED, NSPEC, O2, speciesH } from '../thermo/species';
import { makeCam, valveLift, valveTiming, type CamInput, type ValveInput, type ValveTiming } from './cam';
import type { EngineConfig, OperatingPoint, PipeInput, SimSettings } from './config';
import { DEFAULT_SETTINGS } from './config';
import { Cylinder, type BurnInfo, type CylAcc, type TestMode } from './cylinder';
import { interp1, orificeMassFlow, throttleArea } from './flow';
import { chenFlynnFmep } from './friction';
import { filmEvaporation, filmParameters, type FilmParams } from './fuelFilm';
import { cylVolume, makeGeometry, meanPistonSpeed, pistonD2xDphi2, pistonDxDphi, type Geometry } from './geometry';
import { cycleFiringAngles, cyclicIrregularity, freeMassForces, type BalanceResult, type FiringResult } from './layout';
import { GasNetwork, type DonorOverride, type GasNode, type Link, type OrificeLink } from './network';
import { chamberSections, crankcaseVolume, reedCdA, rotaryPorts, scavengeOutflowBurned, twoStrokePorts } from './ports';
import type { Kinematics } from './geometry';
import {
  DEFAULT_VVA_STATE,
  effectiveCam,
  tableLift,
  valveDynamics,
  valvePistonClearance,
  type ClearanceResult,
  type ValveDynamicsResult,
} from './valvetrain';

export type { TestMode } from './cylinder';

/* ------------------------------------------------------------------ */
/* Results                                                              */
/* ------------------------------------------------------------------ */

export const TRACE_CHANNELS = [
  'theta',
  'p',
  'V',
  'T',
  'Tu',
  'Tb',
  'xb',
  'liftI',
  'liftE',
  'camLiftI',
  'camLiftE',
  'mdotI',
  'mdotE',
  'pPlenum',
  'pPort',
  'pExh',
  'pCollector',
  'hrr',
  'qWall',
  'torque',
  'pCharge',
  'pCrankcase',
  'turboRpm',
] as const;
export type TraceChannel = (typeof TRACE_CHANNELS)[number];
export type Trace = Record<TraceChannel, Float64Array>;

export interface CylinderResult {
  index: number;
  fireAngle: number;
  imepNet: number;
  imepGross: number;
  pMax: number;
  thetaPMax: number;
  ca50: number;
  mTrapped: number;
  residual: number;
  lambdaTrapped: number;
  /** dry air inducted [kg/cycle] */
  air: number;
  volEff: number;
  TexhValve: number;
  Qwall: number;
  /** knock: onset angle [°KW] (NaN: none), intensity MAPO [Pa], Livengood–Wu integral, octane index */
  knockOnset: number;
  mapo: number;
  knockIntegral: number;
  octaneIndex: number;
}

export interface ValvetrainResult {
  floatRpmI: number;
  floatRpmE: number;
  maxSeparationI: number;
  maxSeparationE: number;
  maxBounceI: number;
  maxBounceE: number;
  clearanceI: ClearanceResult;
  clearanceE: ClearanceResult;
  springForceMaxI: number;
  springForceMaxE: number;
  timing1mm: ValveTiming;
  timing050: ValveTiming;
  vtecHigh: boolean;
}

export interface EngineResult {
  nCyl: number;
  /** total displacement [m³] */
  displacement: number;
  /** net indicated work per cycle, all cylinders [J] */
  Wnet: number;
  Wgross: number;
  imepNet: number;
  imepGross: number;
  /** pumping mep (imep_g − imep_n) [Pa] */
  pmep: number;
  fmep: number;
  bmep: number;
  /** engine brake torque [Nm] */
  torque: number;
  /** engine brake power [W] */
  power: number;
  /** dry air per cycle, all cylinders [kg] */
  mAir: number;
  /** fuel that entered the gas (burned or unburned) per cycle [kg] */
  mFuel: number;
  /** fuel injected per cycle, all cylinders [kg] (= consumption) */
  mFuelInjected: number;
  /** liquid fuel lost on cold walls per cycle (HC / oil dilution) [kg] */
  mFuelLost: number;
  /** wall-film inventory, all ports [kg] */
  filmMass: number;
  /** wide-band λ at the collector of each bank (cycle mean) */
  lambdaExhaust: number[];
  /** cylinders that did not burn in this cycle (spark cut or misfire) */
  misfires: number;
  /** volumetric efficiency, dry air, ambient density reference (Heywood ch. 2) */
  volEff: number;
  volEffPlenum: number;
  /** cylinder means */
  mTrapped: number;
  residual: number;
  T_IVC: number;
  p_IVC: number;
  /** maximum over cylinders */
  pMax: number;
  thetaPMax: number;
  TMax: number;
  TbMax: number;
  TuMax: number;
  /** mass-averaged temperature through the exhaust valves (cylinder mean) [K] */
  TexhValve: number;
  /** mass-flow-weighted gas temperature leaving the collector(s) (EGT sensor) [K] */
  Texh: number;
  /**
   * steady reading of the EGT thermocouple at the sensor position [K] (egtProbe below):
   * convection-weighted gas temperature minus the radiation error
   */
  TexhProbe: number;
  TexhManifoldMean: number;
  pPlenumMean: number;
  pExhMean: number;
  Qwall: number;
  Qfuel: number;
  etaIndicatedGross: number;
  etaIndicatedNet: number;
  etaBrake: number;
  bsfc: number;
  isfc: number;
  lambdaTrapped: number;
  /** burn data of cylinder 1 */
  burn: BurnInfo;
  energyClosure: number;
  massClosure: number;
  cylinders: CylinderResult[];
  firing: FiringResult;
  balance: BalanceResult;
  /** Ungleichförmigkeitsgrad δ = ΔE/(J ω²) */
  irregularity: number;
  /** torque fluctuation energy ΔE [J] */
  deltaE: number;
  /** peak-to-peak instantaneous torque [Nm] */
  torquePeakToPeak: number;
  /** water / methanol / nitrous injection of this cycle (null: none) */
  aux: AuxResult | null;
  valvetrain: ValvetrainResult;
  /** wall-clock time / real time of the simulated cycle */
  simFactor: number;
  cycleMs: number;
  nodes: number;
  /** cylinder 1 + engine channels (global angle = cylinder-1 angle) */
  trace: Trace | null;
  /** cylinder pressures on the global angle grid */
  cylP: Float64Array[] | null;
  /** charging system (null: naturally aspirated) */
  boost: BoostResult | null;
  /** supercharger drive (crankshaft) mean torque [Nm] */
  superchargerTorque: number;
  /** largest knock intensity of the cycle [Pa] and number of knocking cylinders */
  mapoMax: number;
  knockCount: number;
  /** crank train (Phase 6) and shaft revolutions per working cycle of one cylinder */
  kinematics: Kinematics;
  revsPerCycle: number;
  /**
   * ported engines: trapping efficiency (fresh charge trapped / delivered through the
   * transfer or intake ports) and scavenging efficiency (fresh share of the trapped
   * charge); NaN for four-strokes
   */
  trappingEff: number;
  scavengingEff: number;
  /** two-stroke: mean crankcase pressure [Pa] and crankcase pumping work per cycle [J] */
  pCrankcaseMean: number;
  Wcrankcase: number;
}

/* ------------------------------------------------------------------ */

interface ValveSet {
  liftI: (theta: number) => number;
  liftE: (theta: number) => number;
  camI: (theta: number) => number;
  camE: (theta: number) => number;
  info: ValvetrainResult;
}

interface CylPorts {
  intake: OrificeLink;
  exhaust: OrificeLink;
  port: GasNode;
  exhPort: GasNode;
}

/** Actuator commands of an ECU for the next cycle (ECU-driven fuel system). */
/**
 * Additional injection ("Spielwiese"): water, water–methanol and nitrous oxide, sprayed
 * into the intake ports. Water and methanol follow the fuel mass, nitrous a fixed mass flow.
 */
export interface AuxInjection {
  /** water mass per fuel mass [-] */
  water: number;
  /** methanol mass per fuel mass [-] */
  methanol: number;
  /** nitrous oxide mass flow of the whole engine [kg/s] (0: off) */
  n2o: number;
  /** "wet" nitrous: extra fuel for the oxygen of the N2O at the operating λ */
  n2oWet: boolean;
}

/** injected masses of one engine cycle [kg] and N2O decomposition heat released [J] */
export interface AuxResult {
  water: number;
  methanol: number;
  n2o: number;
  n2oFuel: number;
  qN2O: number;
}

/** latent heat of water at 25 °C [J/kg] */
export const HFG_WATER = 2.442e6;
/** methanol: lower heating value [J/kg] and latent heat at 25 °C [J/kg] */
export const METHANOL_LHV = 19.9e6;
export const METHANOL_HVAP = 1.17e6;
/** N2O: oxygen mass fraction, formation enthalpy (released on decomposition) [J/kg] */
export const N2O_O2_FRACTION = 15.999 / 44.013;
export const N2O_DECOMP = 82.05e3 / 44.013e-3;
/**
 * latent heat of liquid N2O leaving the bottle [J/kg]: 376 kJ/kg at the normal boiling point,
 * → 0 at the critical point (36.4 °C); ≈ 0.2–0.3 MJ/kg at usual bottle temperatures
 */
export const N2O_HVAP = 0.25e6;
/**
 * share of the water's latent heat taken from the charge in the intake (before IVC); the
 * rest of the droplets evaporates in the cylinder during compression (−150…−30 °KW).
 * Port water injection at full load: roughly half (Hoppe et al., SAE 2016-01-0675; Böhm et
 * al., MTZ 2016) – the in-cylinder part lowers the compression temperature (knock) but
 * does not raise the inducted air mass.
 */
export const WATER_PORT_EVAP = 0.4;
const WATER_CYL_FROM = -150;
const WATER_CYL_TO = -30;
/** oxygen mass fraction of dry air */
const AIR_O2 = 0.2314;

export interface EngineControl {
  /** injected fuel mass per cylinder [kg] (from the injector model) */
  fuel: number[];
  /** injection duration per cylinder [°KW] */
  injAngle: number[];
  /** end of injection [°KW before gas-exchange TDC] */
  eoi: number;
  /** spark advance per cylinder [°KW BTDC] */
  spark: number[];
  /** spark enabled per cylinder */
  ignite: boolean[];
}

/** max. fraction of a node mass moved by one valve flow per sub-step */
export let FRAC_LIMIT = 0.08;
export function setFracLimit(f: number) {
  FRAC_LIMIT = f;
}

export class EngineSim {
  readonly cfg: EngineConfig;
  op: OperatingPoint;
  readonly settings: SimSettings;
  readonly test: TestMode;
  readonly geo: Geometry;
  readonly fuel: FuelModel;
  /** compression ignition (diesel, direct injection) */
  readonly ci: boolean;
  readonly ctx: ThermoContext;
  readonly net: GasNetwork;
  readonly cyls: Cylinder[] = [];
  readonly ports: CylPorts[] = [];
  readonly firing: FiringResult;
  readonly nCyl: number;

  private ambIn!: GasNode;
  private ambOut!: GasNode;
  plenum!: GasNode;
  collectors: GasNode[] = [];
  private throttle!: OrificeLink;
  /** leak orifices of the cylinders (damage) */
  private leaks: OrificeLink[] = [];
  private leakArea: number[] = [];
  /** charging system (turbo / supercharger), null for naturally aspirated engines */
  boost: BoostSystem | null = null;
  private inletLinks = new Set<Link>();
  private outletLinks = new Set<Link>();
  private egtLinks = new Set<Link>();
  private valveLinkMap = new Map<Link, { cyl: number; intake: boolean }>();
  private readonly yAir: Composition;
  private dryAirFracAmb = 0.98;
  /** dry-air share of the fresh (humid air) charge */
  private dryFracHumid = 0.99;
  private valves!: ValveSet;
  private valveKey = '';
  /** fuel to inject per cylinder this cycle [kg] and air estimate */
  private fuelPlan: number[] = [];
  private aux: AuxInjection | null = null;
  private auxAcc: AuxResult = { water: 0, methanol: 0, n2o: 0, n2oFuel: 0, qN2O: 0 };
  /** non-fuel mass injected into each port this / last cycle (counted as "fresh" by the intake-valve tracer) [kg] */
  private auxCyl: number[] = [];
  private auxCylLast: number[] = [];
  /** latent heat still to be taken from each cylinder's charge in the compression stroke [J] */
  private latentPend: number[] = [];
  private latentNow: number[] = [];
  private airLast: number[] = [];
  /** closed-loop λ correction factor per cylinder */
  private lambdaCorr: number[] = [];
  /** injection into the plenum with the throttle air flow (no runners: single point) */
  private tbi = false;
  private hFuel = 0;
  /** ECU commands (null: ideal test-bench fuelling) */
  private control: EngineControl | null = null;
  /** control of the ECU in use (null: open loop from the operating point) */
  get currentControl(): EngineControl | null {
    return this.control;
  }
  /** wall-film mass per port [kg] */
  private film: number[] = [];
  /** port wall temperature (≈ coolant temperature) [K] */
  private portWallT = 363;
  private pManLast = 1e5;
  private filmP: FilmParams = { X: 0.3, tau: 0.1, liquidLoss: 0 };
  private injected = 0;
  private lost = 0;
  private prevLocal: number[] = [];
  private lastAcc: (CylAcc | null)[] = [];
  private lastBurn: BurnInfo[] = [];
  private acc = { hIn: 0, hOut: 0, air: 0, fuel: 0, hFuel: 0, mIn: 0, mOut: 0, mOutT: 0, egtM: 0, egtMT: 0, hAux: 0, mAux: 0 };
  cycles = 0;
  /** two-stroke crankcases and reed valves per cylinder (null otherwise) */
  private crankcases: (GasNode | null)[] = [];
  private reeds: (OrificeLink | null)[] = [];
  /** ported engines: C_D·A of intake/transfer and exhaust ports over the cycle angle */
  private portArea: { I: (t: number) => number; E: (t: number) => number } | null = null;
  /** crankcase work of the current cycle (done BY the gas) [J] */
  private wcc = 0;
  private readonly yOut = newComposition();
  private readonly thOut = newMixThermo();

  constructor(cfg: EngineConfig, op: OperatingPoint, settings: SimSettings = DEFAULT_SETTINGS, test: TestMode = {}) {
    this.cfg = cfg;
    this.op = { ...op, ambient: { ...op.ambient }, vva: { ...(op.vva ?? DEFAULT_VVA_STATE) } };
    this.settings = { ...DEFAULT_SETTINGS, ...settings };
    this.test = test;
    this.geo = makeGeometry(cfg.geometry);
    const spec = FUELS[cfg.fuelId];
    if (!spec) throw new Error(`Unbekannter Kraftstoff ${cfg.fuelId}`);
    this.fuel = buildFuel(spec);
    this.ci = spec.kind === 'diesel';
    this.ctx = makeThermoContext(this.fuel);
    this.firing = cycleFiringAngles(cfg.layout, this.geo.kin);
    if (!this.firing.valid) throw new Error(this.firing.message);
    this.nCyl = cfg.layout.cylinders.length;
    this.yAir = airComposition(op.ambient.T, op.ambient.p, op.ambient.rh);
    this.updateAirFractions();
    this.net = new GasNetwork(this.ctx);
    this.build();
    this.updateValves();
    this.initState();
    this.net.observer = (l, from, to, dm, dU, dmb, y) => this.observe(l, from, to, dm, dU, dmb, y);
    for (const l of [...this.inletLinks, ...this.outletLinks, ...this.egtLinks, ...this.valveLinkMap.keys(), this.throttle]) l.observe = true;
    if (this.geo.kin === 'crank2') this.ports.forEach((pt, i) => (pt.exhaust.donor = () => this.scavengeDonor(i)));
  }

  /**
   * Two-stroke: state of the gas leaving the cylinder through the exhaust port while
   * the transfer ports deliver fresh charge (exponential scavenging model, ports.ts).
   * The cylinder mean is split into a fresh part (crankcase composition) and a burned
   * part; the outflow carries burned gas preferentially.
   */
  private scavengeDonor(i: number): DonorOverride | null {
    const C = this.cyls[i].node;
    const cc = this.crankcases[i];
    if (!cc || C.mass <= 0 || this.ports[i].intake.cdaFwd <= 0) return null;
    const xb = C.mb / C.mass;
    const ybF = Math.min(cc.yb, 0.99);
    const xr = (xb - ybF) / (1 - ybF);
    if (!(xr > 1e-4 && xr < 0.9999)) return null;
    const xo = scavengeOutflowBurned(xr, this.cfg.twoStroke.scavengeExponent);
    const mF = C.mass * (1 - xr);
    const mB = C.mass * xr;
    const y = this.yOut;
    let sum = 0;
    for (let q = 0; q < NSPEC; q++) {
      const yB = Math.max((C.m[q] - mF * cc.y[q]) / mB, 0);
      const v = xo * yB + (1 - xo) * cc.y[q];
      y[q] = v;
      sum += v;
    }
    if (!(sum > 0)) return null;
    for (let q = 0; q < NSPEC; q++) y[q] /= sum;
    mixThermo(this.ctx, y, this.thOut);
    return { y, yb: xo + (1 - xo) * ybF, h: enthalpy(this.thOut, C.T), th: this.thOut };
  }

  private updateAirFractions() {
    const y = this.yAir;
    this.dryAirFracAmb = y[O2] + y[N2];
    this.dryFracHumid = (y[O2] + y[N2]) / (y[O2] + y[N2] + y[H2O]);
  }

  /* ---------------- network construction ---------------- */

  private build() {
    const cfg = this.cfg;
    const net = this.net;
    const ia = cfg.intake;
    const ex = cfg.exhaust;
    const dx = this.settings.cellFactor * this.geo.bore;
    const vol = (name: string, V: number, Tw: number, h: number, A?: number) =>
      net.addNode(name, 'volume', V, { wallArea: A ?? 6 * Math.pow(V, 2 / 3), Twall: Tw, hWall: h });
    const pipe = (name: string, p: PipeInput, Tw: number, dxx = dx) => ({ name, length: p.length, diameter: p.diameter, Twall: Tw, dx: dxx });
    const Tamb = this.op.ambient.T;

    this.ambIn = net.addNode('Umgebung (Ansaug)', 'boundary', 1);
    this.ambOut = net.addNode('Umgebung (Abgas)', 'boundary', 1);

    // ---- intake ----
    let upstream: GasNode = this.ambIn;
    if (ia.airboxVolume > 0) {
      const box = vol('Luftfilterkasten', ia.airboxVolume, Tamb, 10);
      if (ia.inlet.length > 0) {
        const c = net.addPipe({ ...pipe('Ansaugschnorchel', ia.inlet, Tamb), zetaIn: 0.3 }, this.ambIn, box);
        for (const l of net.links) if (l.a === this.ambIn && l.b === c[0]) this.inletLinks.add(l);
      } else {
        const A = (Math.PI * ia.inlet.diameter ** 2) / 4;
        this.inletLinks.add(net.addInertial(this.ambIn, box, A, 0.05, 0, ia.inlet.diameter, 0.5, 1));
      }
      upstream = box;
    }
    if (ia.duct.length > 0) {
      const before = net.links.length;
      const c = net.addPipe({ ...pipe('Ansaugrohr', ia.duct, ia.wallTemp), zetaIn: ia.airboxVolume > 0 ? ia.filterZeta : 0.3 }, upstream, null);
      if (upstream === this.ambIn) for (const l of net.links.slice(before)) if (l.a === this.ambIn) this.inletLinks.add(l);
      upstream = c[c.length - 1];
    }
    if (cfg.boost && cfg.boost.kind !== 'none') {
      const before = net.links.length;
      this.boost = new BoostSystem(cfg.boost, net);
      this.boost.target = this.op.boostTarget ?? null;
      upstream = this.boost.buildIntake(upstream, Tamb, ia.wallTemp);
      for (const l of net.links.slice(before)) if (l.a === this.ambIn) this.inletLinks.add(l);
    }
    this.plenum = vol('Sammler', ia.plenumVolume, ia.wallTemp, ia.hWall, ia.wallArea);
    this.throttle = net.addOrifice(upstream, this.plenum, 0);
    if (upstream === this.ambIn) this.inletLinks.add(this.throttle);
    const bov = this.boost?.attachBov(this.plenum, this.ambOut);
    if (bov && bov.b === this.ambOut) this.outletLinks.add(bov);

    // ---- cylinders ----
    for (let i = 0; i < this.nCyl; i++) {
      const node = net.addNode(`Zylinder ${i + 1}`, 'cylinder', cylVolume(this.geo, -360));
      this.cyls.push(new Cylinder(i, node, this.geo, cfg, this.ctx, this.fuel, this.firing.fireAngles[i], this.test));
      // leak path of a damaged cylinder (piston hole, burnt valve, head gasket) to the
      // crankcase/atmosphere, closed while the engine is intact (damage.ts)
      const leak = net.addOrifice(node, this.ambOut, 0);
      this.leaks.push(leak);
      this.outletLinks.add(leak);
    }

    // runners + intake valves (two-stroke: runner → reed valve → crankcase → transfer
    // ports; Wankel: one runner per rotor feeding its three chambers)
    const kin = this.geo.kin;
    const intakeLinks: OrificeLink[] = [];
    const ports: GasNode[] = [];
    const rotorPort = new Map<number, GasNode>();
    for (let i = 0; i < this.nCyl; i++) {
      const rotor = kin === 'rotary' ? Math.floor(i / 3) : i;
      let port = rotorPort.get(rotor);
      if (!port) {
        port = this.plenum;
        if (ia.runner.length > 0) {
          const name = kin === 'rotary' ? `Saugkanal Läufer ${rotor + 1}` : `Saugrohr ${i + 1}`;
          const c = net.addPipe({ ...pipe(name, ia.runner, ia.wallTemp), zetaIn: ia.bellmouthZeta }, this.plenum, null);
          port = c[c.length - 1];
        }
        rotorPort.set(rotor, port);
      }
      ports.push(port);
      let feed: GasNode = port;
      this.crankcases[i] = null;
      this.reeds[i] = null;
      if (kin === 'crank2') {
        const ts = cfg.twoStroke;
        const cc = vol(`Kurbelkammer ${i + 1}`, crankcaseVolume(this.geo, ts, -360), ts.crankcaseWallTemp, 30);
        this.crankcases[i] = cc;
        this.reeds[i] = net.addOrifice(port, cc, 0);
        feed = cc;
      }
      const l = net.addOrifice(feed, this.cyls[i].node, 0);
      intakeLinks.push(l);
      this.valveLinkMap.set(l, { cyl: i, intake: true });
    }

    // ---- exhaust ----
    let exhLinks: OrificeLink[] = new Array(this.nCyl);
    let exhPorts: GasNode[] = new Array(this.nCyl);
    const ec = cfg.twoStroke.pipe;
    if (kin === 'crank2' && ec.headerLength > 0) {
      // two-stroke: one expansion chamber per cylinder (ports.ts)
      const collectors: GasNode[] = [];
      for (let i = 0; i < this.nCyl; i++) {
        let prev: GasNode | null = null;
        let first: GasNode | null = null;
        chamberSections(ec).forEach((sec, k) => {
          const start = net.links.length;
          const c = net.addPipe(pipe(`${sec.name}${this.nCyl > 1 ? ` ${i + 1}` : ''}`, { length: sec.length, diameter: sec.diameter }, k === 0 ? ex.wallTemp : ec.wallTemp), prev, null);
          // λ/EGT sensor at the end of the header
          if (k === 1 && prev) for (const l of net.links.slice(start)) if (l.a === prev) this.egtLinks.add(l);
          if (!first) first = c[0];
          if (k === 0) collectors.push(c[c.length - 1]);
          prev = c[c.length - 1];
        });
        let last = prev!;
        const Ast = (Math.PI * ec.stingerDiameter ** 2) / 4;
        if (ec.silencerVolume > 0) {
          const sil = vol(`Schalldämpfer${this.nCyl > 1 ? ` ${i + 1}` : ''}`, ec.silencerVolume, ex.wallTempRear - 100, 20);
          net.joinEnd(last, sil, Ast, 0.05, ec.stingerDiameter, undefined, false);
          last = sil;
        }
        const s0 = net.links.length;
        net.addInertial(last, this.ambOut, Ast, 0.05, 0, ec.stingerDiameter, 1, 0.5);
        for (const l of net.links.slice(s0)) this.outletLinks.add(l);
        const l = net.addOrifice(this.cyls[i].node, first!, 0);
        exhLinks[i] = l;
        exhPorts[i] = first!;
        this.valveLinkMap.set(l, { cyl: i, intake: false });
      }
      this.collectors = collectors;
    } else {
    const groups = new Map<number, number[]>();
    cfg.layout.cylinders.forEach((c, i) => {
      // two-stroke with separate systems ("dual"): one expansion chamber per cylinder
      const s = kin === 'crank2' && ex.bankJoin === 'dual' ? 10 + i : Math.sign(cfg.layout.bankAngles[c.bank] ?? 0);
      if (!groups.has(s)) groups.set(s, []);
      groups.get(s)!.push(i);
    });
    // turbine inlets: twin-scroll housings / parallel turbochargers on one bank get
    // two manifold groups, cylinders alternating in the firing order (e.g. R4
    // 1-3-4-2: scrolls 1+4 and 2+3, 360° apart → no pulse interference)
    let groupList = [...groups.entries()].sort((a, b) => a[0] - b[0]).map((g) => g[1]);
    const split = this.boost ? this.boost.scrollsPerBank(groupList.length) : 1;
    if (split > 1) {
      const fa = this.firing.fireAngles;
      groupList = groupList.flatMap((m) => {
        const order = [...m].sort((a, b) => fa[a] - fa[b]);
        return [order.filter((_, k) => k % 2 === 0), order.filter((_, k) => k % 2 === 1)];
      });
    }
    exhLinks = new Array(this.nCyl);
    exhPorts = new Array(this.nCyl);
    const collectors: GasNode[] = [];
    let gi = 0;
    for (const members of groupList) {
      const name = split > 1 ? `Krümmer Flut ${gi + 1}` : groupList.length > 1 ? `Sammelrohr Bank ${gi + 1}` : 'Abgaskrümmer/Sammler';
      const coll = vol(name, ex.collectorVolume / split, ex.wallTemp, ex.hWall, ex.wallArea / split);
      collectors.push(coll);
      // primaries
      const primEnds: GasNode[] = new Array(this.nCyl);
      const rotorPrim = new Map<number, GasNode>();
      for (const i of members) {
        let first: GasNode = coll;
        if (ex.primary.length > 0) {
          const rotor = kin === 'rotary' ? Math.floor(i / 3) : -1;
          const shared = rotorPrim.get(rotor);
          if (shared) first = shared;
          else {
            const name = kin === 'rotary' ? `Auslasskanal Läufer ${rotor + 1}` : kin === 'crank2' ? `Krümmer ${i + 1}` : `Krümmerrohr ${i + 1}`;
            const c = net.addPipe(pipe(name, ex.primary, ex.wallTemp), null, null);
            first = c[0];
            primEnds[i] = c[c.length - 1];
            if (rotor >= 0) rotorPrim.set(rotor, first);
          }
        }
        const l = net.addOrifice(this.cyls[i].node, first, 0);
        exhLinks[i] = l;
        exhPorts[i] = first;
        this.valveLinkMap.set(l, { cyl: i, intake: false });
      }
      if (ex.primary.length > 0) {
        const pairs = ex.manifold === '4-2-1' && kin === 'crank4' ? this.pairCylinders(members) : null;
        const Ap = (Math.PI * ex.primary.diameter ** 2) / 4;
        const dxp = ex.primary.length / Math.max(1, Math.round(ex.primary.length / dx));
        if (pairs && ex.secondary.length > 0) {
          for (const pr of pairs) {
            const sec = net.addPipe(pipe(`Sekundärrohr ${pr.map((k) => k + 1).join('-')}`, ex.secondary, ex.wallTemp), null, coll);
            for (const i of pr) net.joinEnd(primEnds[i], sec[0], Ap, dxp, ex.primary.diameter, undefined, false);
          }
        } else {
          for (const i of members) if (primEnds[i]) net.joinEnd(primEnds[i], coll, Ap, dxp, ex.primary.diameter, undefined, false);
        }
      }
      gi++;
    }
    this.collectors = collectors;

    const chain = (from: GasNode, tag: string) => {
      if (ex.downpipe.length <= 0) {
        const l = net.addOrifice(from, this.ambOut, ex.systemCdA);
        this.outletLinks.add(l);
        return;
      }
      const dxr = 2 * dx;
      const dp = net.addPipe(pipe(`Hosenrohr${tag}`, ex.downpipe, ex.wallTemp), from, null);
      let last = dp[dp.length - 1];
      const Adp = (Math.PI * ex.downpipe.diameter ** 2) / 4;
      const dxd = ex.downpipe.length / dp.length;
      if (ex.catVolume > 0) {
        const cat = vol(`Katalysator${tag}`, ex.catVolume, ex.wallTempRear + 150, 40);
        // pressure loss of the substrate: ζ on the down-pipe velocity + expansion loss
        net.joinEnd(last, cat, Adp, dxd, ex.downpipe.diameter, 1 + ex.catZeta, false);
        last = cat;
      }
      if (ex.midpipe.length > 0) {
        const mp = net.addPipe(pipe(`Mittelrohr${tag}`, ex.midpipe, ex.wallTempRear, dxr), last, null);
        last = mp[mp.length - 1];
      }
      if (ex.mufflerVolume > 0) {
        const mu = vol(`Schalldämpfer${tag}`, ex.mufflerVolume, ex.wallTempRear - 150, 20);
        const Am = (Math.PI * ex.midpipe.diameter ** 2) / 4;
        net.joinEnd(last, mu, Am, ex.midpipe.length > 0 ? ex.midpipe.length / Math.max(1, Math.round(ex.midpipe.length / dxr)) : dxd, ex.midpipe.diameter, 1 + ex.mufflerZeta, false);
        last = mu;
      }
      const before = net.links.length;
      if (ex.tailpipe.length > 0) {
        net.addPipe(pipe(`Endrohr${tag}`, ex.tailpipe, ex.wallTempRear - 200, dxr), last, this.ambOut);
      } else {
        const A = (Math.PI * ex.downpipe.diameter ** 2) / 4;
        net.addInertial(last, this.ambOut, A, 0.05, 0, ex.downpipe.diameter, 1, 0.5);
      }
      for (const l of net.links.slice(before)) if (l.b === this.ambOut) this.outletLinks.add(l);
    };
    const markEgt = (from: GasNode, start: number) => {
      for (const l of net.links.slice(start)) if (l.a === from) this.egtLinks.add(l);
    };
    if (this.boost?.hasTurbo) {
      // turbine(s) + wastegate(s); EGT sensor in front of the turbine
      const s0 = net.links.length;
      const out = this.boost.buildExhaust(collectors, ex.wallTemp, ex.hWall);
      for (const c of collectors) markEgt(c, s0);
      chain(out, '');
    } else if (collectors.length > 1 && ex.bankJoin === 'Y') {
      const y = vol('Y-Rohr', Math.max(ex.collectorVolume, 0.2e-3), ex.wallTemp, ex.hWall);
      const Ad = (Math.PI * ex.downpipe.diameter ** 2) / 4;
      for (const c of collectors) {
        const s = net.links.length;
        net.addInertial(c, y, Ad, 0.15, 0.15, ex.downpipe.diameter, 0.5, 0.5);
        markEgt(c, s);
      }
      chain(y, '');
    } else {
      collectors.forEach((c, k) => {
        const s = net.links.length;
        chain(c, collectors.length > 1 ? ` ${k + 1}` : '');
        markEgt(c, s);
      });
    }
    }

    for (let i = 0; i < this.nCyl; i++) {
      this.ports.push({ intake: intakeLinks[i], exhaust: exhLinks[i], port: ports[i], exhPort: exhPorts[i] });
    }
  }

  /** 4-2-1 pairing: cylinders firing 360° apart share a secondary pipe */
  private pairCylinders(members: number[]): number[][] | null {
    const fa = this.firing.fireAngles;
    const left = [...members];
    const pairs: number[][] = [];
    while (left.length >= 2) {
      const a = left.shift()!;
      let best = -1;
      let bestErr = Infinity;
      left.forEach((b, k) => {
        const d = Math.abs((((fa[b] - fa[a]) % 720) + 720) % 720 - 360);
        if (d < bestErr) {
          bestErr = d;
          best = k;
        }
      });
      pairs.push([a, left.splice(best, 1)[0]]);
    }
    if (left.length) pairs.push([left[0]]);
    return pairs;
  }

  /* ---------------- valves ---------------- */

  private camFor(kind: 'intake' | 'exhaust'): CamInput {
    const v = kind === 'intake' ? this.cfg.intakeValve : this.cfg.exhaustValve;
    return effectiveCam(kind, v.cam, this.cfg.valvetrain.vva, this.op.vva ?? DEFAULT_VVA_STATE, this.op.rpm);
  }

  /** (re)computes valve lift tables when speed or VVA changed */
  private updateValves() {
    if (this.geo.kin !== 'crank4') {
      if (this.valveKey === 'ports') return;
      this.valveKey = 'ports';
      let I: (t: number) => number;
      let E: (t: number) => number;
      let timing: ValveTiming;
      if (this.geo.kin === 'crank2') {
        const tp = twoStrokePorts(this.geo, this.cfg.twoStroke);
        I = tp.transfer;
        E = tp.exhaust;
        const t = tp.timing;
        // in valve terms: "intake" = transfer ports, both around BDC (°crank before/after BDC)
        timing = { ivo: 180 - t.to, ivc: t.tc - 180, evo: 180 - t.eo, evc: t.ec - 180, overlap: t.tc - t.to, lsa: NaN };
      } else {
        const r = this.cfg.rotaryPorts;
        const rp = rotaryPorts(this.geo, r);
        I = rp.intake;
        E = rp.exhaust;
        timing = { ivo: -r.intakeOpen, ivc: r.intakeClose, evo: r.exhaustOpen, evc: r.exhaustClose, overlap: r.exhaustClose - r.intakeOpen, lsa: NaN };
      }
      this.portArea = { I, E };
      const none = { min: Infinity, theta: 0 };
      this.valves = {
        liftI: I,
        liftE: E,
        camI: I,
        camE: E,
        info: {
          floatRpmI: Infinity,
          floatRpmE: Infinity,
          maxSeparationI: 0,
          maxSeparationE: 0,
          maxBounceI: 0,
          maxBounceE: 0,
          clearanceI: none,
          clearanceE: none,
          springForceMaxI: 0,
          springForceMaxE: 0,
          timing1mm: timing,
          timing050: timing,
          vtecHigh: false,
        },
      };
      return;
    }
    const vt = this.cfg.valvetrain;
    const ci = this.camFor('intake');
    const ce = this.camFor('exhaust');
    const key = JSON.stringify([ci, ce, vt.dynamics ? this.op.rpm : 0]);
    if (key === this.valveKey) return;
    this.valveKey = key;
    const pi = makeCam('intake', ci);
    const pe = makeCam('exhaust', ce);
    const di: ValveDynamicsResult = valveDynamics(pi, vt.springI, this.op.rpm);
    const de: ValveDynamicsResult = valveDynamics(pe, vt.springE, this.op.rpm);
    const dyn = vt.dynamics;
    this.valves = {
      liftI: dyn ? (t) => tableLift(di, t) : (t) => valveLift(pi, t),
      liftE: dyn ? (t) => tableLift(de, t) : (t) => valveLift(pe, t),
      camI: (t) => valveLift(pi, t),
      camE: (t) => valveLift(pe, t),
      info: {
        floatRpmI: di.floatRpm,
        floatRpmE: de.floatRpm,
        maxSeparationI: dyn ? di.maxSeparation : 0,
        maxSeparationE: dyn ? de.maxSeparation : 0,
        maxBounceI: dyn ? di.maxBounce : 0,
        maxBounceE: dyn ? de.maxBounce : 0,
        clearanceI: valvePistonClearance(this.geo, di, vt.springI),
        clearanceE: valvePistonClearance(this.geo, de, vt.springE),
        springForceMaxI: di.springForceMax,
        springForceMaxE: de.springForceMax,
        timing1mm: valveTiming(pi, pe, 0.001),
        timing050: valveTiming(pi, pe, 0.00127),
        vtecHigh: vt.vva.vtec && this.op.rpm >= vt.vva.vtecSwitchRpm,
      },
    };
    if (!dyn) {
      // clearance with the kinematic lift
      const kin = (p: ReturnType<typeof makeCam>, d: ValveDynamicsResult): ValveDynamicsResult => {
        const lift = new Float64Array(d.lift.length);
        for (let i = 0; i < lift.length; i++) lift[i] = valveLift(p, -360 + i * d.step);
        return { ...d, lift };
      };
      this.valves.info.clearanceI = valvePistonClearance(this.geo, kin(pi, di), vt.springI);
      this.valves.info.clearanceE = valvePistonClearance(this.geo, kin(pe, de), vt.springE);
    }
  }

  private valveCdA(v: ValveInput, lift: number, reverse: boolean): number {
    if (lift <= 0) return 0;
    const cf = interp1(v.flowTable.lOverD, v.flowTable.cf, lift / v.diameter);
    const A = v.count * cf * Math.PI * v.diameter * v.diameter * 0.25;
    return reverse ? A * v.reverseFactor : A;
  }

  /* ---------------- state ---------------- */

  /** factor on the hydrodynamic friction term (oil viscosity relative to warm oil, dyno thermal model) */
  private fricHydro = 1;

  /**
   * Oil viscosity effect on friction: the speed-proportional (hydrodynamic) Chen–Flynn
   * term C·S̄p scales with this factor (1 = warm oil, the calibration state).
   */
  setFrictionHydroFactor(f: number) {
    this.fricHydro = Number.isFinite(f) && f > 0 ? f : 1;
  }

  /** Wall-temperature shift from the coolant/oil temperatures (dyno thermal model) [K]. */
  setWallOffsets(coolant: number, oil: number) {
    for (const c of this.cyls) {
      c.wallOffset.coolant = coolant;
      c.wallOffset.oil = oil;
    }
  }

  /** Port wall temperature for the fuel film (≈ coolant temperature) [K]. */
  setPortWallTemp(T: number) {
    this.portWallT = T;
  }

  /**
   * ECU-driven fuel system and ignition for the following cycles (null: back to the
   * ideal test-bench fuelling). With `initFilm` the port wall films are set to their
   * steady-state inventory for the commanded fuel (warm start from a running engine):
   * m_f = X·m_inj / (1 − e^(−T_cycle/τ)).
   */
  /** per-cylinder spark offset on the operating-point spark without ECU control [°KW] (test-bench knock control) */
  private sparkTrim: number[] | null = null;

  /** cycle multiple for the slow states of the charging system (boost/system.ts) */
  setCycleMultiple(k: number) {
    if (this.boost) this.boost.cycleMultiple = Math.max(1, Math.round(k));
  }

  /** cooling air of the charge-air cooler: factor on the dyno-fan conductance, air temperature [K] */
  setCoolingAir(factor: number, T: number | null) {
    if (!this.boost) return;
    this.boost.coolAirFactor = Math.max(factor, 0);
    this.boost.coolAirT = T;
  }

  /** water / water–methanol / nitrous injection (null or all zero: off) */
  setAux(a: AuxInjection | null) {
    this.aux = a && (a.water > 0 || a.methanol > 0 || a.n2o > 0) ? { ...a } : null;
    for (const c of this.cyls) {
      c.meohShare = this.aux ? this.aux.methanol / (1 + this.aux.methanol) : 0;
      if (!this.aux || !(this.aux.n2o > 0)) c.n2oHeat = 0;
    }
  }

  setSparkTrim(t: number[] | null) {
    this.sparkTrim = t ? [...t] : null;
  }

  setControl(c: EngineControl | null, initFilm = false) {
    this.control = c;
    if (c && initFilm) {
      const fp = filmParameters(this.pManLast, this.portWallT, this.op.rpm);
      const Tc = (60 * this.geo.revsPerCycle) / this.op.rpm;
      for (let i = 0; i < this.nCyl; i++) {
        const mDirect = c.fuel[i] * (1 - Math.min(fp.liquidLoss, 1 - fp.X));
        this.film[i] = (fp.X * c.fuel[i] * (mDirect > 0 ? 1 : 0)) / (1 - Math.exp(-Tc / fp.tau));
      }
    }
  }

  /**
   * Cycle-to-cycle variation of the combustion (knock.ts: ccvSigma) with a seeded
   * random source per cylinder; null switches back to the mean cycle (steady-state
   * analysis, sweeps). Used by the dyno, where knock then occurs stochastically.
   */
  setCycleVariation(seed: number | null) {
    this.cyls.forEach((c, i) => (c.rng = seed === null ? null : makeRng(seed * 7919 + i * 104729 + 1)));
  }

  /**
   * Damage effects (damage.ts): leak C_D·A per cylinder [m²] and seized turbochargers.
   */
  applyDamage(leaks: number[], turboSeized: boolean[]) {
    leaks.forEach((a, i) => {
      this.leakArea[i] = a;
    });
    this.boost?.turbos.forEach((u, k) => {
      if (turboSeized[k]) u.seized = true;
    });
  }

  /** Boost actuator commands from an ECU (disables the test-bench actuator rules). */
  setBoostCommand(c: Partial<BoostCommand> | null) {
    if (!this.boost) return;
    if (c) {
      this.boost.auto = false;
      this.boost.setCommand(c);
    } else this.boost.auto = true;
  }

  /** Current wall-film parameters (X, τ, liquid loss) of the ports. */
  get filmState(): FilmParams & { mass: number[] } {
    return { ...this.filmP, mass: [...this.film] };
  }

  /** Change the operating point keeping the current gas state (warm start). */
  setOperatingPoint(op: OperatingPoint) {
    const a = op.ambient;
    const ambChanged = a.p !== this.op.ambient.p || a.T !== this.op.ambient.T || a.rh !== this.op.ambient.rh;
    this.op = { ...op, ambient: { ...a }, vva: { ...(op.vva ?? DEFAULT_VVA_STATE) } };
    if (this.boost) this.boost.target = op.boostTarget ?? null;
    if (ambChanged) {
      this.yAir.set(airComposition(a.T, a.p, a.rh));
      this.updateAirFractions();
      this.setBoundaries();
    }
    this.updateValves();
  }

  private setBoundaries() {
    const a = this.op.ambient;
    this.net.fill(this.ambIn, this.yAir, a.T, a.p);
    this.net.fill(this.ambOut, this.yAir, a.T, a.p);
  }

  private freshMixture(): Composition {
    const y = newComposition();
    y.set(this.yAir);
    // diesel: the intake carries air only, the fuel is injected into the cylinder
    y[FUEL] = this.ci ? 0 : this.dryAirFracAmb / (this.op.lambda * this.fuel.afrStoich);
    const s = totalMass(y);
    for (let i = 0; i < NSPEC; i++) y[i] /= s;
    return y;
  }

  private initState() {
    this.setBoundaries();
    const a = this.op.ambient;
    const net = this.net;
    const fresh = this.freshMixture();
    const prod = reactProducts(this.ctx, fresh, 1, newComposition());
    const pIntake = a.p * (0.3 + 0.7 * this.op.throttle);
    const exhaustSide = new Set<GasNode>();
    // classify nodes: everything reachable downstream of the exhaust valves is exhaust
    const stack: GasNode[] = this.ports.map((p) => p.exhPort);
    const adj = new Map<GasNode, GasNode[]>();
    for (const l of net.links) {
      if (l.a.kind === 'cylinder' || l.b.kind === 'cylinder') continue;
      if (!adj.has(l.a)) adj.set(l.a, []);
      if (!adj.has(l.b)) adj.set(l.b, []);
      adj.get(l.a)!.push(l.b);
      adj.get(l.b)!.push(l.a);
    }
    while (stack.length) {
      const n = stack.pop()!;
      if (exhaustSide.has(n) || n.kind === 'boundary') continue;
      exhaustSide.add(n);
      for (const m of adj.get(n) ?? []) stack.push(m);
    }
    for (const n of net.nodes) {
      if (n.kind === 'boundary' || n.kind === 'cylinder') continue;
      if (exhaustSide.has(n)) {
        net.fill(n, prod, 800, a.p * 1.05);
        n.mb = n.mass;
      } else {
        // intake: fuel only in the ports / plenum (PFI), air elsewhere
        const beforeThrottle = this.isUpstreamOfThrottle(n);
        const tbi = this.cfg.intake.runner.length <= 0;
        net.fill(n, beforeThrottle || !tbi ? this.yAir : fresh, a.T, beforeThrottle ? a.p : pIntake);
      }
    }
    this.pManLast = pIntake;
    const Vd = this.geo.Vd;
    const rho = (pIntake * this.dryAirFracAmb) / (287 * a.T);
    for (let i = 0; i < this.nCyl; i++) {
      const c = this.cyls[i];
      c.rpm = this.op.rpm;
      // the operating point gives the spark in shaft degrees (°KW / °EW), the cylinder works in cycle degrees
      c.sparkAdvance = this.op.sparkAdvance / this.geo.k;
      const theta = c.local(-360);
      if (this.test.init) c.initFromBDC(fresh, this.test.init.p, this.test.init.T, theta);
      else c.init(fresh, 900, a.p, theta);
      this.airLast[i] = 0.9 * rho * Vd;
      this.lambdaCorr[i] = 1;
      this.fuelPlan[i] = 0;
      this.film[i] = 0;
      this.prevLocal[i] = theta;
      const cc = this.crankcases[i];
      if (cc) {
        cc.V = crankcaseVolume(this.geo, this.cfg.twoStroke, theta);
        this.net.fill(cc, this.yAir, a.T, a.p);
      }
      this.lastAcc[i] = null;
      this.lastBurn[i] = null;
      c.beginCycle(theta);
    }
  }

  private upstreamCache: Set<GasNode> | null = null;
  private isUpstreamOfThrottle(n: GasNode): boolean {
    if (!this.upstreamCache) {
      const s = new Set<GasNode>();
      const stack = [this.throttle.a];
      while (stack.length) {
        const x = stack.pop()!;
        if (s.has(x) || x.kind === 'boundary') continue;
        s.add(x);
        for (const l of this.net.links) {
          if (l === this.throttle) continue;
          if (l.a === x) stack.push(l.b);
          if (l.b === x) stack.push(l.a);
        }
      }
      this.upstreamCache = s;
    }
    return this.upstreamCache.has(n);
  }

  /* ---------------- accounting ---------------- */

  private observe(l: Link, from: GasNode, to: GasNode, dm: number, dU: number, dmb: number, y: Composition) {
    const a = this.acc;
    if (l === this.throttle && this.tbi && to === this.plenum && !this.test.closedValves && !this.control) {
      // single-point injection proportional to the fresh air entering the plenum
      const dF = ((dm * this.dryAirFracAmb) / (this.op.lambda * this.fuel.afrStoich)) * this.lambdaCorr[0];
      this.injected += dF;
      this.net.addSpecies(to, FUEL, dF, dF * this.hFuel);
      a.fuel += dF;
      a.hFuel += dF * this.hFuel;
    }
    if (this.inletLinks.has(l)) {
      if (from === this.ambIn) {
        a.hIn += dU;
        a.air += dm * this.dryAirFracAmb;
        a.mIn += dm;
      } else {
        a.hIn -= dU;
        const dry = (y[O2] / (this.yAir[O2] || 1)) * this.dryAirFracAmb;
        a.air -= dm * Math.min(dry, 1);
        a.mIn -= dm * (1 - y[FUEL]);
        // fuel blown back out of the intake is not consumed by the engine
        a.fuel -= dm * y[FUEL];
      }
      return;
    }
    if (this.outletLinks.has(l)) {
      if (to === this.ambOut) {
        a.hOut += dU;
        a.mOut += dm;
        a.mOutT += dm * from.T;
      } else {
        a.hOut -= dU;
        a.mOut -= dm;
      }
    }
    if (this.egtLinks.has(l) && from === l.a) {
      a.egtM += dm;
      a.egtMT += dm * from.T;
    }
    const v = this.valveLinkMap.get(l);
    if (!v) return;
    const c = this.cyls[v.cyl].acc;
    const cylNode = this.cyls[v.cyl].node;
    if (v.intake) {
      const fresh = Math.max(dm - dmb - dm * y[FUEL], 0) * this.dryFracHumid;
      if (to === cylNode) {
        c.mIv += dm;
        c.airIv += fresh;
      } else {
        c.mIv -= dm;
        c.airIv -= fresh;
        c.backflow += dm;
      }
    } else if (from === cylNode) {
      c.mEv += dm;
      c.mEvOut += dm;
      c.mEvOutT += dm * from.T;
    } else {
      c.mEv -= dm;
    }
  }

  private totalEnergy(): number {
    let U = this.net.energyInternal();
    for (const c of this.cyls) U += c.energy();
    return U;
  }

  /* ---------------- cycle ---------------- */

  runCycle(record: boolean): EngineResult {
    const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const s = this.settings;
    const op = this.op;
    const cfg = this.cfg;
    const net = this.net;
    const dTheta = s.dTheta;
    const nSteps = Math.round(720 / dTheta);
    const kin = this.geo.kin;
    const kc = this.geo.k;
    // one cycle degree = k shaft degrees (geometry.ts)
    const dt = (dTheta * kc) / (6 * op.rpm);
    const omega = (op.rpm * 2 * Math.PI) / 60;
    const ts = cfg.twoStroke;
    this.wcc = 0;
    let pCcSum = 0;
    this.updateValves();
    const V = this.valves;
    const ctl = this.control;
    this.cyls.forEach((c, i) => {
      c.rpm = op.rpm;
      c.sparkAdvance = (ctl ? ctl.spark[i] : op.sparkAdvance + (this.sparkTrim ? this.sparkTrim[i] ?? 0 : 0)) / this.geo.k;
      c.sparkEnabled = ctl ? ctl.ignite[i] : true;
    });
    const misf0 = this.cyls.reduce((a, c) => a + c.misfires, 0);
    this.injected = 0;
    this.lost = 0;
    const fp = (this.filmP = filmParameters(this.pManLast, this.portWallT, op.rpm));
    const lambdaSum = this.collectors.map(() => new Float64Array(NSPEC));
    this.acc = { hIn: 0, hOut: 0, air: 0, fuel: 0, hFuel: 0, mIn: 0, mOut: 0, mOutT: 0, egtM: 0, egtMT: 0, hAux: 0, mAux: 0 };
    net.qWall = 0;
    net.wShaft = 0;
    net.resyncAll();
    const boost = this.boost;
    boost?.beginCycle(op.rpm, op.ambient.p, op.ambient.T, op.throttle);
    const g = this.geo;
    // Wankel: the rotor's eccentric motion is a pure rotation, balanced by counterweights
    const mOsc = kin === 'rotary' ? 0 : cfg.masses.piston + (1 - cfg.masses.conRodRotFraction) * cfg.masses.conRod;
    const aThr = cfg.intake.throttleCd * throttleArea(cfg.intake.throttleDiameter, cfg.intake.throttleShaft, op.throttle);
    this.throttle.cdaFwd = aThr;
    this.throttle.cdaRev = aThr;

    const trace: Trace | null = record
      ? (Object.fromEntries(TRACE_CHANNELS.map((c) => [c, new Float64Array(nSteps + 1)])) as Trace)
      : null;
    const cylP = record ? this.cyls.map(() => new Float64Array(nSteps + 1)) : null;
    const torque = new Float64Array(nSteps);

    let TcollSum = 0;
    // EGT thermocouple: Σh, Σh·T_gas, Σ T_wall over the steps
    let tcH = 0;
    let tcHT = 0;
    let tcW = 0;
    let tcN = 0;
    let pPlSum = 0;
    let pExSum = 0;
    const U0 = this.totalEnergy();
    const inj = cfg.injection;
    // up to 720° before gas-exchange TDC: > 360 ends the injection in the intake stroke
    // (direct injection after exhaust closing, no fuel lost to scavenging)
    const eoi = Math.min(Math.max(ctl ? ctl.eoi : inj.endOfInjection, 0), 715);
    const injEnd = 360 - eoi;
    // per-cylinder injection window [°KW]: ideal fuelling uses the configured spread,
    // the ECU the commanded pulse width (at least one step, at most one cycle)
    const winOf = (i: number) => Math.min(Math.max(ctl ? ctl.injAngle[i] : inj.injectionWindow, dTheta), 720 - dTheta);
    const lossFrac = Math.min(fp.liquidLoss, 1 - fp.X);
    const hFuel = liquidFuelEnthalpy(this.fuel, inj.fuelTemp) + (1 - inj.evapFromCharge) * this.fuel.hVap;
    this.hFuel = hFuel;
    // additional injection: specific enthalpies of the liquids/gases entering the port
    const aux = this.test.closedValves ? null : this.aux;
    const auxA = (this.auxAcc = { water: 0, methanol: 0, n2o: 0, n2oFuel: 0, qN2O: 0 });
    this.auxCylLast = this.auxCyl;
    this.auxCyl = this.cyls.map(() => 0);
    let hW = 0;
    let feqM = 0;
    let hFeqM = 0;
    let hWM = 0;
    let hN2 = 0;
    let hO2 = 0;
    if (aux) {
      const Tl = inj.fuelTemp;
      // liquid water, evaporated by the charge
      hW = speciesH(NASA_FIXED[H2O], Tl) / MOLAR_MASS_FIXED[H2O] - WATER_PORT_EVAP * HFG_WATER;
      // methanol ≙ fuel of the same heating value + water (energy, O2 demand, CO2/H2O within
      // a few %); the water part carries the rest of methanol's latent heat
      feqM = Math.min(METHANOL_LHV / this.fuel.LHV, 1);
      hFeqM = liquidFuelEnthalpy(this.fuel, Tl);
      hWM = speciesH(NASA_FIXED[H2O], Tl) / MOLAR_MASS_FIXED[H2O] - WATER_PORT_EVAP * (feqM < 1 ? (METHANOL_HVAP - feqM * this.fuel.hVap) / (1 - feqM) : 0);
      // nitrous: enters as N2 + ½O2 (atoms exact), cooled by its evaporation; the
      // decomposition heat is released with the flame (Cylinder.n2oHeat)
      hN2 = speciesH(NASA_FIXED[N2], Tl) / MOLAR_MASS_FIXED[N2] - N2O_HVAP;
      hO2 = speciesH(NASA_FIXED[O2], Tl) / MOLAR_MASS_FIXED[O2] - N2O_HVAP;
    }
    this.tbi = cfg.intake.runner.length <= 0;
    const thetaLocal = new Float64Array(this.nCyl);
    const isOpen = new Uint8Array(this.nCyl);
    const recordAt = (i: number) => {
      if (!trace) return;
      const c1 = this.cyls[0];
      const C = c1.node;
      const th = thetaLocal[0];
      const z = c1.zones;
      trace.theta[i] = i === 0 ? -360 : -360 + i * dTheta;
      trace.p[i] = C.p;
      trace.V[i] = C.V;
      trace.T[i] = C.T;
      trace.Tu[i] = z ? z.Tu : NaN;
      trace.Tb[i] = z ? z.Tb : NaN;
      trace.xb[i] = c1.burnFraction(th);
      trace.liftI[i] = this.test.closedValves ? 0 : V.liftI(th);
      trace.liftE[i] = this.test.closedValves ? 0 : V.liftE(th);
      trace.camLiftI[i] = V.camI(th);
      trace.camLiftE[i] = V.camE(th);
      trace.mdotI[i] = this.ports[0].intake.mdot;
      trace.mdotE[i] = this.ports[0].exhaust.mdot;
      trace.pPlenum[i] = this.plenum.p;
      trace.pPort[i] = this.ports[0].port.p;
      trace.pExh[i] = this.ports[0].exhPort.p;
      trace.pCollector[i] = this.collectors[0].p;
      trace.pCharge[i] = this.boost ? this.boost.throttlePipe.p : NaN;
      trace.pCrankcase[i] = this.crankcases[0] ? this.crankcases[0].p : NaN;
      trace.turboRpm[i] = this.boost && this.boost.turbos.length ? (this.boost.turbos[0].omega * 60) / (2 * Math.PI) : NaN;
      if (cylP) for (let k = 0; k < this.nCyl; k++) cylP[k][i] = this.cyls[k].node.p;
    };

    for (let k = 0; k < nSteps; k++) {
      const theta = -360 + k * dTheta;
      const thMidG = theta + dTheta / 2;
      // per-cylinder events and valve areas
      for (let i = 0; i < this.nCyl; i++) {
        const c = this.cyls[i];
        const tl = c.local(theta);
        thetaLocal[i] = tl;
        if (tl < this.prevLocal[i] - 1) {
          // local cycle complete
          this.lastAcc[i] = c.acc;
          this.lastBurn[i] = c.burnInfo;
          c.beginCycle(tl);
        }
        this.prevLocal[i] = tl;
        const tm = c.local(thMidG);
        const lI = this.test.closedValves ? 0 : V.liftI(tm);
        const lE = this.test.closedValves ? 0 : V.liftE(tm);
        const open = lI > 0 || lE > 0;
        isOpen[i] = open ? 1 : 0;
        c.events(tl, lI > 0, open);
        const p = this.ports[i];
        if (this.portArea) {
          // ported engines: the "lift" functions already return C_D·A [m²]
          p.intake.cdaFwd = p.intake.cdaRev = lI;
          p.exhaust.cdaFwd = p.exhaust.cdaRev = lE;
        } else {
          p.intake.cdaFwd = this.valveCdA(cfg.intakeValve, lI, false);
          p.intake.cdaRev = this.valveCdA(cfg.intakeValve, lI, true);
          p.exhaust.cdaFwd = this.valveCdA(cfg.exhaustValve, lE, false);
          p.exhaust.cdaRev = this.valveCdA(cfg.exhaustValve, lE, true);
        }
        const reed = this.reeds[i];
        if (reed) {
          reed.cdaFwd = reedCdA(ts, reed.a.p - reed.b.p);
          reed.cdaRev = 0;
        }
        // two-zone combustion is a closed system (the leak acts in the single-zone parts)
        const la = this.leakArea[i] ?? 0;
        this.leaks[i].cdaFwd = this.leaks[i].cdaRev = c.mode === 'twoZone' ? 0 : la;
        if (c.mode === 'twoZone') {
          p.intake.cdaFwd = p.intake.cdaRev = p.exhaust.cdaFwd = p.exhaust.cdaRev = 0;
        }
        if (this.ci) {
          // diesel: direct injection into the closed cylinder at the start of injection
          // (spray and evaporation are not resolved: the fuel enters as vapour, its heat of
          // vaporisation is taken from the charge; combustion/diesel.ts)
          const soi = -c.sparkAdvance;
          if (!open && tl <= soi + 1e-9 && soi < tl + dTheta - 1e-9) {
            const mF = ctl ? ctl.fuel[i] : dryAirMass(c.node.m) / (op.lambda * this.fuel.afrStoich);
            if (mF > 0) {
              // trapped λ of the diesel: air at IVC against the injected fuel
              if (c.acc.ivc) c.acc.ivc.lambda = dryAirMass(c.node.m) / ((mF + c.node.m[FUEL]) * this.fuel.afrStoich);
              this.injected += mF;
              this.net.addSpecies(c.node, FUEL, mF, mF * hFuel);
              this.acc.fuel += mF;
              this.acc.hFuel += mF * hFuel;
            }
          }
        } else {
          // fuel injection into the port, window [injEnd − win, injEnd) in local angle
          // (wraps around −360/360 for long pulses)
          const win = winOf(i);
          const injStart = injEnd - win;
          const rel = (((tl - injStart) % 720) + 720) % 720;
          if (!this.test.closedValves && rel < dTheta - 1e-9) {
            this.fuelPlan[i] = ctl ? ctl.fuel[i] : (this.airLast[i] / (op.lambda * this.fuel.afrStoich)) * this.lambdaCorr[i];
          }
          if (!this.tbi && !this.test.closedValves && rel < win - 1e-9) {
            const dF = (this.fuelPlan[i] * dTheta) / win;
            if (dF > 0) {
              this.injected += dF;
              let gas = dF;
              if (ctl) {
                // wall film and cold-wall liquid loss (fuelFilm.ts)
                const lost = lossFrac * dF;
                const toFilm = fp.X * dF;
                this.lost += lost;
                this.film[i] += toFilm;
                gas = dF - lost - toFilm;
              }
              if (gas > 0) {
                this.net.addSpecies(this.ports[i].port, FUEL, gas, gas * hFuel);
                this.acc.fuel += gas;
                this.acc.hFuel += gas * hFuel;
              }
            }
          }
          if (ctl && !this.tbi && this.film[i] > 0) {
            const ev = filmEvaporation(this.film[i], fp.tau, dt);
            this.film[i] -= ev;
            this.net.addSpecies(this.ports[i].port, FUEL, ev, ev * hFuel);
            this.acc.fuel += ev;
            this.acc.hFuel += ev * hFuel;
          }
        }
      }
      if (aux) {
        for (let i = 0; i < this.nCyl; i++) {
          const node = this.ports[i].port;
          const fRef = (ctl ? ctl.fuel[i] : this.airLast[i] / (op.lambda * this.fuel.afrStoich)) / nSteps;
          const c = this.cyls[i];
          const tl = thetaLocal[i];
          if (tl >= WATER_CYL_FROM && tl - dTheta < WATER_CYL_FROM) {
            this.latentNow[i] = this.latentPend[i] ?? 0;
            this.latentPend[i] = 0;
          }
          if ((this.latentNow[i] ?? 0) > 0 && tl >= WATER_CYL_FROM && tl < WATER_CYL_TO && !isOpen[i] && c.mode === 'single') {
            const q = Math.min((this.latentNow[i] * dTheta) / Math.max(WATER_CYL_TO - tl, dTheta), this.latentNow[i]);
            c.node.dU -= q;
            this.latentNow[i] -= q;
            this.acc.hAux -= q;
          }
          if (aux.water > 0 && fRef > 0) {
            const m = aux.water * fRef;
            this.net.addSpecies(node, H2O, m, m * hW);
            this.latentPend[i] = (this.latentPend[i] ?? 0) + m * (1 - WATER_PORT_EVAP) * HFG_WATER;
            this.acc.hAux += m * hW;
            this.acc.mAux += m;
            this.auxCyl[i] += m;
            auxA.water += m;
          }
          if (aux.methanol > 0 && fRef > 0) {
            const m = aux.methanol * fRef;
            const mf = m * feqM;
            const mw = m - mf;
            this.net.addSpecies(node, FUEL, mf, mf * hFeqM);
            if (mw > 0) {
              this.net.addSpecies(node, H2O, mw, mw * hWM);
              this.latentPend[i] = (this.latentPend[i] ?? 0) + (mw * (1 - WATER_PORT_EVAP) * (METHANOL_HVAP - feqM * this.fuel.hVap)) / (1 - feqM);
            }
            this.acc.hAux += mf * hFeqM + mw * hWM;
            this.acc.mAux += m;
            this.auxCyl[i] += mw;
            auxA.methanol += m;
          }
          if (aux.n2o > 0) {
            const m = (aux.n2o * dt) / this.nCyl;
            const mO = m * N2O_O2_FRACTION;
            this.net.addSpecies(node, O2, mO, mO * hO2);
            this.net.addSpecies(node, N2, m - mO, (m - mO) * hN2);
            this.cyls[i].n2oHeat += m * N2O_DECOMP;
            this.acc.hAux += mO * hO2 + (m - mO) * hN2 + m * N2O_DECOMP;
            this.acc.mAux += m;
            this.auxCyl[i] += m;
            auxA.n2o += m;
            if (aux.n2oWet) {
              const mf = (mO / AIR_O2 / (op.lambda * this.fuel.afrStoich)) * (this.ci ? 0 : 1);
              if (mf > 0) {
                this.net.addSpecies(node, FUEL, mf, mf * hFuel);
                this.injected += mf;
                this.acc.fuel += mf;
                this.acc.hFuel += mf * hFuel;
                auxA.n2oFuel += mf;
              }
            }
          }
        }
      }
      if (ctl && this.tbi && !this.ci && !this.test.closedValves) {
        // single-point (throttle-body) injection: commanded mass spread evenly over the cycle
        let tot = 0;
        for (let i = 0; i < this.nCyl; i++) tot += ctl.fuel[i];
        const dF = tot / nSteps;
        if (dF > 0) {
          this.injected += dF;
          this.net.addSpecies(this.plenum, FUEL, dF, dF * hFuel);
          this.acc.fuel += dF;
          this.acc.hFuel += dF * hFuel;
        }
      }
      if (k === 0) recordAt(0);
      const hrr0 = this.cyls[0].acc.hrr;
      const qw0 = this.cyls[0].acc.qWall;

      // sub-stepping: CFL of the pipes and ≤ 5 % mass per valve flow and sub-step
      net.prepare();
      let frac = 0;
      for (let i = 0; i < this.nCyl; i++) {
        if (!isOpen[i]) continue;
        for (const l of [this.ports[i].intake, this.ports[i].exhaust, this.leaks[i]]) {
          const cda = Math.max(l.cdaFwd, l.cdaRev);
          if (cda <= 0) continue;
          const sa = { p: l.a.p, T: l.a.T, R: l.a.th.R, gamma: l.a.gam };
          const sb = { p: l.b.p, T: l.b.T, R: l.b.th.R, gamma: l.b.gam };
          const m = Math.abs(orificeMassFlow(cda, sa, sb)) * dt;
          frac = Math.max(frac, m / Math.min(l.a.mass, l.b.mass));
        }
      }
      frac = Math.max(frac, net.maxMassFraction(dt));
      const nCfl = Math.ceil(dt / (0.9 * net.stableDt()));
      const nsub = Math.min(Math.max(nCfl, Math.ceil(frac / FRAC_LIMIT), 1), 2000);
      const h = dTheta / nsub;
      const dts = dt / nsub;
      for (let j = 0; j < nsub; j++) {
        net.step(dts);
        if (boost) boost.afterStep(dts);
        if (kin === 'crank2') {
          // crankcase pump: volume follows the piston underside, p·dV work on the shaft
          for (let i = 0; i < this.nCyl; i++) {
            const cc = this.crankcases[i]!;
            const Vn = crankcaseVolume(g, ts, thetaLocal[i] + (j + 1) * h);
            const dV = Vn - cc.V;
            this.wcc += cc.p * dV;
            cc.dU = -cc.p * dV;
            cc.V = Vn;
            net.updateState(cc);
          }
        }
        for (let i = 0; i < this.nCyl; i++) {
          const c = this.cyls[i];
          if (c.mode === 'single') c.singleZoneUpdate(thetaLocal[i] + j * h, h, dts);
        }
      }
      let Tq = 0;
      for (let i = 0; i < this.nCyl; i++) {
        const c = this.cyls[i];
        if (c.mode === 'twoZone') c.twoZoneAdvance(thetaLocal[i], dTheta, dt);
        const thEnd = thetaLocal[i] + dTheta;
        c.track(thEnd);
        // instantaneous crank torque of this cylinder
        const xp = pistonDxDphi(g, thEnd);
        const xpp = pistonD2xDphi2(g, thEnd);
        const pBack = kin === 'crank2' ? this.crankcases[i]!.p : op.ambient.p;
        Tq += (-(c.node.p - pBack) * g.Ap - mOsc * omega * omega * xpp) * xp;
        if (kin === 'crank2') pCcSum += this.crankcases[i]!.p / this.nCyl;
      }
      torque[k] = Tq;
      this.collectors.forEach((cn, b) => {
        const ls = lambdaSum[b];
        for (let q = 0; q < NSPEC; q++) ls[q] += cn.m[q] / cn.mass;
      });
      TcollSum += this.collectors[0].T;
      for (const l of this.egtLinks) {
        const n = l.a;
        const Tg = l.mdot >= 0 ? n.T : l.b.T;
        const A = n.A > 0 ? n.A : l.kind === 'inertial' ? l.A : (Math.PI * Math.max(n.D, 0.03) ** 2) / 4;
        const h = probeH(Math.abs(l.mdot) / Math.max(A, 1e-5), Tg);
        tcH += h;
        tcHT += h * Tg;
        tcW += n.Twall;
        tcN++;
      }
      pPlSum += this.plenum.p;
      pExSum += this.collectors[0].p;
      if (trace) {
        for (let i = 0; i < this.nCyl; i++) thetaLocal[i] = this.cyls[i].local(theta + dTheta);
        recordAt(k + 1);
        trace.hrr[k + 1] = (this.cyls[0].acc.hrr - hrr0) / dTheta;
        trace.qWall[k + 1] = (this.cyls[0].acc.qWall - qw0) / dTheta;
      }
    }
    this.cycles++;
    this.pManLast = pPlSum / nSteps;
    const boostRes = boost ? boost.endCycle(pPlSum / nSteps) : null;
    const yA = this.yAir;
    const airH2O = yA[H2O] / MOLAR_MASS_FIXED[H2O] / (yA[N2] / MOLAR_MASS_FIXED[N2]);
    const airCO2 = yA[CO2] / MOLAR_MASS_FIXED[CO2] / (yA[N2] / MOLAR_MASS_FIXED[N2]);
    const lambdaExhaust = lambdaSum.map((ls) => sampleLambda(this.ctx, ls, airH2O, airCO2));
    const misfires = this.cyls.reduce((a, c) => a + c.misfires, 0) - misf0;

    // close the local cycle of cylinder 1 (aligned with the global cycle)
    for (let i = 0; i < this.nCyl; i++) {
      const c = this.cyls[i];
      if (c.fireAngle === 0) {
        this.lastAcc[i] = c.acc;
        this.lastBurn[i] = c.burnInfo;
        c.beginCycle(-360);
        this.prevLocal[i] = -Infinity;
      }
    }
    // cylinders whose local cycle is not yet complete in the very first cycle: use running acc
    const accs = this.cyls.map((c, i) => this.lastAcc[i] ?? c.acc);
    // fuel plan for next cycle from the measured (net) intake air
    // Port injection: feed-forward from the measured air (all injected fuel reaches the
    // cylinder in the periodic steady state). Single-point injection into a plenum
    // that is open to ambient: closed-loop λ control on the trapped mixture (ideal λ
    // controller of the test bench) compensates fuel blown back out of the intake.
    accs.forEach((a, i) => {
      // the valve tracer counts injected water/N2O as fresh charge: take it out of the air
      const airIv = a.airIv - (this.auxCylLast[i] ?? 0);
      if (airIv > 0) this.airLast[i] = airIv;
      if (this.tbi && a.ivc && Number.isFinite(a.ivc.lambda) && a.ivc.lambda > 0) {
        // integral controller, gain 0.5 (the port/plenum fuel inventory delays the response)
        const r = Math.min(Math.max(a.ivc.lambda / op.lambda, 0.8), 1.25);
        this.lambdaCorr[i] = Math.min(Math.max(this.lambdaCorr[i] * Math.pow(r, 0.5), 0.5), 2);
      }
    });

    const U1 = this.totalEnergy();
    const n = this.nCyl;
    const Vd1 = g.Vd;
    const VdT = Vd1 * n;
    let Wnet = 0;
    let Wgross = 0;
    let qWall = 0;
    let pMax = 0;
    let thetaPMax = 0;
    let TMax = 0;
    let TbMax = 0;
    let TuMax = 0;
    let mTr = 0;
    let res = 0;
    let Tivc = 0;
    let pivc = 0;
    let lam = 0;
    let nIvc = 0;
    let evM = 0;
    let evMT = 0;
    let pMaxMean = 0;
    const a0 = this.op.ambient;
    const pv = this.yAir[H2O] / MOLAR_MASS_FIXED[H2O] / this.molesPerKgAir();
    const rhoDry = (a0.p * (1 - pv)) / (287.05 * a0.T);
    const cylinders: CylinderResult[] = accs.map((a, i) => {
      Wnet += a.work;
      Wgross += a.Wgross;
      qWall += a.qWall;
      pMaxMean += a.pMax / n;
      if (a.pMax > pMax) {
        pMax = a.pMax;
        thetaPMax = a.thetaPMax;
      }
      TMax = Math.max(TMax, a.TMax);
      TbMax = Math.max(TbMax, a.TbMax);
      TuMax = Math.max(TuMax, a.TuMax);
      if (a.ivc) {
        mTr += a.ivc.m;
        res += a.ivc.res;
        Tivc += a.ivc.T;
        pivc += a.ivc.p;
        lam += a.ivc.lambda;
        nIvc++;
      }
      evM += a.mEvOut;
      evMT += a.mEvOutT;
      const b = this.lastBurn[i] ?? this.cyls[i].burnInfo;
      return {
        index: i + 1,
        fireAngle: this.cyls[i].fireAngle,
        imepNet: a.work / Vd1,
        imepGross: a.Wgross / Vd1,
        pMax: a.pMax,
        thetaPMax: a.thetaPMax,
        ca50: b ? b.ca50 : NaN,
        mTrapped: a.ivc ? a.ivc.m : NaN,
        residual: a.ivc ? a.ivc.res : NaN,
        lambdaTrapped: a.ivc ? a.ivc.lambda : NaN,
        air: a.airIv - (this.auxCylLast[i] ?? 0),
        volEff: (a.airIv - (this.auxCylLast[i] ?? 0)) / (rhoDry * Vd1),
        TexhValve: a.mEvOut > 0 ? a.mEvOutT / a.mEvOut : NaN,
        Qwall: a.qWall,
        knockOnset: a.knock ? a.knock.theta : NaN,
        mapo: a.knock ? a.knock.mapo : 0,
        knockIntegral: a.knockIntegral,
        octaneIndex: a.octaneIndex,
      };
    });
    const nI = Math.max(nIvc, 1);
    // two-stroke: the crankcase pumping work belongs to the indicated work (like the
    // gas-exchange loop of a four-stroke)
    Wnet += this.wcc;
    let trapped = 0;
    let trappedFresh = 0;
    let delivered = 0;
    for (const a of accs) {
      if (a.ivc) {
        trapped += a.ivc.m;
        trappedFresh += a.ivc.m * (1 - a.ivc.res);
      }
      delivered += Math.max(a.mIv, 0);
    }
    const ported = kin !== 'crank4';
    const imepNet = Wnet / VdT;
    const imepGross = Wgross / VdT;
    const Sp = meanPistonSpeed(g, op.rpm);
    // Chen–Flynn gives the friction torque as a four-stroke mean pressure; per working
    // cycle of k·720° crank the friction work scales with k
    const fmep = (chenFlynnFmep(cfg.friction, pMaxMean, Sp) + cfg.friction.C * Sp * (this.fricHydro - 1)) * kc;
    // supercharger drive work taken from the crankshaft (like friction)
    const Tsc = boostRes ? boostRes.scPower / omega : 0;
    // shaft angle of one working cycle: 4π·k
    const cycAng = 4 * Math.PI * kc;
    const bmep = imepNet - fmep - (Tsc * cycAng) / VdT;
    const Tb = (bmep * VdT) / cycAng;
    const power = Tb * omega;
    const A = this.acc;
    const Qfuel = A.fuel * this.fuel.LHV;
    const Wb = bmep * VdT;
    const qNet = net.qWall;
    // net.wShaft: work of compressors (+) and turbines (−) on the gas
    const energyRes = A.hIn + A.hFuel + A.hAux + net.wShaft - A.hOut - Wnet - qWall - qNet - (U1 - U0);
    const rhoPl = (this.plenum.p * this.dryAirFracAmb) / (this.plenum.th.R * this.plenum.T);
    // crank torque: subtract the friction torque (constant) → brake torque trace
    const Tfric = (fmep * VdT) / cycAng + Tsc;
    for (let k = 0; k < nSteps; k++) torque[k] -= Tfric;
    if (trace) {
      trace.torque[0] = torque[nSteps - 1];
      for (let k = 1; k <= nSteps; k++) trace.torque[k] = torque[k - 1];
    }
    const J = cfg.masses.crankJ + cfg.masses.flywheelJ;
    const irr = cyclicIrregularity(torque, dTheta * kc, J, op.rpm);
    let tMin = Infinity;
    let tMax = -Infinity;
    for (let k = 0; k < nSteps; k++) {
      tMin = Math.min(tMin, torque[k]);
      tMax = Math.max(tMax, torque[k]);
    }
    const balance = freeMassForces(
      cfg.layout,
      { r: g.stroke / 2, l: g.conRod, mOsc, mRot: kin === 'rotary' ? 0 : cfg.masses.conRodRotFraction * cfg.masses.conRod, rotBalance: cfg.masses.rotBalance },
      op.rpm,
    );
    const t1 = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const cycleMs = t1 - t0;
    const realMs = (60000 * g.revsPerCycle) / op.rpm;
    const burn0 = this.lastBurn[0] ?? this.cyls[0].burnInfo;
    // Fuel consumption basis (what a fuel-flow meter on the test bed would read):
    //  - ECU control: everything the injectors delivered (incl. wall film, misfires);
    //  - ideal mixture: the net fuel mass that entered the cylinders (gas-phase fuel pushed
    //    back into the intake during valve overlap is re-inducted next cycle and must not be
    //    counted twice).  Heywood (1988) §2.10: sfc = m_f_dot / P.
    const consumed = this.control ? this.injected : A.fuel;

    return {
      nCyl: n,
      displacement: VdT,
      Wnet,
      Wgross,
      imepNet,
      imepGross,
      pmep: imepGross - imepNet,
      fmep,
      bmep,
      torque: Tb,
      power,
      mAir: A.air,
      mFuel: A.fuel,
      mFuelInjected: this.injected,
      mFuelLost: this.lost,
      filmMass: this.film.reduce((a, b) => a + b, 0),
      lambdaExhaust,
      misfires,
      volEff: A.air / (rhoDry * VdT),
      volEffPlenum: A.air / (rhoPl * VdT),
      mTrapped: mTr / nI,
      residual: res / nI,
      T_IVC: Tivc / nI,
      p_IVC: pivc / nI,
      pMax,
      thetaPMax,
      TMax,
      TbMax,
      TuMax,
      TexhValve: evM > 0 ? evMT / evM : NaN,
      Texh: A.egtM > 0 ? A.egtMT / A.egtM : A.mOut > 0 ? A.mOutT / A.mOut : TcollSum / nSteps,
      TexhProbe: tcN > 0 && tcH > 0 ? probeReading(tcHT / tcH, tcH / tcN, tcW / tcN) : A.egtM > 0 ? A.egtMT / A.egtM : TcollSum / nSteps,
      TexhManifoldMean: TcollSum / nSteps,
      pPlenumMean: pPlSum / nSteps,
      pExhMean: pExSum / nSteps,
      Qwall: qWall,
      Qfuel,
      etaIndicatedGross: Qfuel > 0 ? Wgross / Qfuel : 0,
      etaIndicatedNet: Qfuel > 0 ? Wnet / Qfuel : 0,
      etaBrake: consumed > 0 ? Wb / (consumed * this.fuel.LHV) : 0,
      bsfc: Wb > 0 ? (consumed / Wb) * 3.6e9 : Infinity,
      isfc: Wnet > 0 ? (consumed / Wnet) * 3.6e9 : Infinity,
      lambdaTrapped: lam / nI,
      burn: burn0,
      energyClosure: Qfuel > 0 ? energyRes / Qfuel : energyRes,
      massClosure: A.mIn !== 0 ? (A.mIn + A.fuel + A.mAux - A.mOut) / A.mIn : 0,
      cylinders,
      firing: this.firing,
      balance,
      irregularity: irr.delta,
      deltaE: irr.deltaE,
      torquePeakToPeak: tMax - tMin,
      aux: this.aux ? { ...this.auxAcc, qN2O: accs.reduce((a, c) => a + (c.qN2O || 0), 0) } : null,
      valvetrain: V.info,
      simFactor: cycleMs / realMs,
      cycleMs,
      nodes: net.nodes.length,
      trace,
      cylP,
      boost: boostRes,
      superchargerTorque: Tsc,
      mapoMax: cylinders.reduce((m, c) => Math.max(m, c.mapo), 0),
      knockCount: cylinders.filter((c) => c.mapo > 0).length,
      kinematics: kin,
      revsPerCycle: g.revsPerCycle,
      trappingEff: ported && delivered > 0 ? Math.min(trappedFresh / delivered, 1) : NaN,
      scavengingEff: ported && trapped > 0 ? trappedFresh / trapped : NaN,
      pCrankcaseMean: kin === 'crank2' ? pCcSum / nSteps : NaN,
      Wcrankcase: this.wcc,
    };
  }

  private molesPerKgAir(): number {
    let s = 0;
    for (let i = 0; i < NSPEC; i++) s += this.yAir[i] / this.ctx.M[i];
    return s;
  }

  /**
   * Runs cycles until the periodic steady state is reached (dyno holds speed).
   * The last cycle is recorded.
   */
  runToSteadyState(record = true): EngineResult {
    const s = this.settings;
    let prev: EngineResult | null = null;
    const turbo = !!this.boost?.hasTurbo;
    // turbochargers: cycle-wise acceleration of the rotor (boost/system.ts)
    if (turbo) this.boost!.accel = s.turboAccel;
    let rotor = this.boost ? this.boost.rotorRpm() : [];
    const maxCycles = turbo ? 3 * s.maxCycles : s.maxCycles;
    for (let c = 0; c < maxCycles; c++) {
      const r = this.runCycle(false);
      const rot = this.boost ? this.boost.rotorRpm() : [];
      const dR = rot.reduce((m, v, k) => Math.max(m, Math.abs(v - rotor[k]) / Math.max(v, 2e4)), 0);
      rotor = rot;
      if (prev && c + 1 >= s.minCycles && dR < 5 * s.tolerance) {
        const dI = Math.abs(r.imepNet - prev.imepNet) / Math.max(Math.abs(r.imepNet), 1e4);
        const dM = Math.abs(r.mTrapped - prev.mTrapped) / r.mTrapped;
        const dA = Math.abs(r.mAir - prev.mAir) / Math.max(r.mAir, 1e-9);
        const dL = Number.isFinite(r.lambdaTrapped) ? Math.abs(r.lambdaTrapped - prev.lambdaTrapped) : 0;
        if (dI < s.tolerance && dM < s.tolerance && dA < 5 * s.tolerance && dL < 10 * s.tolerance) break;
      }
      prev = r;
    }
    if (this.boost) this.boost.accel = 1;
    return this.runCycle(record);
  }
}

/** Convenience: simulate one operating point to steady state. */
export function simulatePoint(cfg: EngineConfig, op: OperatingPoint, settings?: SimSettings): EngineResult {
  return new EngineSim(cfg, op, settings).runToSteadyState(true);
}

/**
 * EGT thermocouple (3-mm mineral-insulated sheath, oxidised Inconel, ε ≈ 0.8) in the
 * pulsating exhaust flow. Convection: cylinder in cross flow, Churchill & Bernstein (1977)
 *   Nu = 0.3 + 0.62·Re^½·Pr^⅓ / [1 + (0.4/Pr)^⅔]^¼ · [1 + (Re/282000)^⅝]^⅘,
 * gas viscosity after Sutherland (air), k = μ·c_p/Pr. The probe sees the
 * convection-weighted (≈ ṁ^½-weighted) gas temperature – lower than the mass-averaged
 * one, because the hot blowdown carries most of the mass but adds little heat-transfer
 * time (Heywood ch. 6.5/14.4: thermocouple ≈ time-averaged, mass-averaged ≈ 50–100 K
 * higher) – and loses heat by radiation to the colder pipe wall:
 *   h̄·(T_conv − T_tc) = ε·σ·(T_tc⁴ − T_wall⁴).
 */
const PROBE_D = 0.003;
const PROBE_EPS = 0.8;
const SIGMA = 5.670374e-8;

/** heat-transfer coefficient of the probe at a mass flux G [kg/(m² s)] and gas temperature T [W/(m² K)] */
export function probeH(G: number, T: number): number {
  const mu = (1.458e-6 * T ** 1.5) / (T + 110.4);
  const Pr = 0.72;
  const k = (mu * 1150) / Pr;
  const Re = (G * PROBE_D) / mu;
  const Nu = 0.3 + ((0.62 * Math.sqrt(Re) * Pr ** (1 / 3)) / (1 + (0.4 / Pr) ** (2 / 3)) ** 0.25) * (1 + (Re / 282000) ** 0.625) ** 0.8;
  return (Nu * k) / PROBE_D;
}

/** steady probe temperature from the convective balance with radiation to the wall [K] */
export function probeReading(Tconv: number, h: number, Twall: number): number {
  let T = Tconv;
  for (let i = 0; i < 30; i++) {
    const f = h * (Tconv - T) - PROBE_EPS * SIGMA * (T ** 4 - Twall ** 4);
    const df = -h - 4 * PROBE_EPS * SIGMA * T ** 3;
    const dT = -f / df;
    T += dT;
    if (Math.abs(dT) < 1e-4) break;
  }
  return T;
}
