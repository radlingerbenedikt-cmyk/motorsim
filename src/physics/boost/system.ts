/**
 * Charging system in the gas network (Phase 5).
 *
 * Intake (turbo, supercharger or compound):
 *
 *   duct ─ [SC (Roots/Schraube/Radial) ─ SC out ⟲ bypass] ─ compressor(s) ─ charge pipe
 *   ─ charge-air cooler (3 cells, core wall) ─ throttle pipe ─ THROTTLE ─ plenum
 *   blow-off valve: throttle pipe → atmosphere or → compressor inlet
 *
 * Exhaust (turbo): collector(s)/scroll(s) ─ turbine(s) ─ turbine outlet ─ down pipe …
 *                  wastegate: collector/scroll ─ orifice ─ turbine outlet
 *
 * Every component exchanges mass and energy through the network, so boost
 * pressure, turbo lag, surge, heat soak and back pressure follow from the
 * component physics:
 *
 *  - Compressor: lumped compression-system model (Greitzer 1976): the compressor
 *    duct is an inertial element L/A·dṁ/dt = Π(N, ṁ)·p₀₁ − p₂ with the map
 *    characteristic (compressor.ts); the specific work c_p·T₀₁·(Π^((κ−1)/κ) − 1)/η is
 *    added to the delivered gas (network machine link).
 *  - Turbine: Stodola ellipse law + η(U/c₀) on the pulsating manifold state
 *    (turbine.ts).
 *  - Rotor: J·ω·dω/dt = P_T − P_C − P_bearing, P_bearing = P_b,max·(ω/ω_max)²
 *    (hydrodynamic journal bearings, friction torque ∝ ω; Watson & Janota
 *    "Turbocharging the Internal Combustion Engine" ch. 6).
 *  - Wastegate actuator (Watson & Janota ch. 9): force balance on the diaphragm,
 *      p_can·A_d + 0.4·(p₃ − p₄)·A_v = F_0 + k·x,   F_0 = p_spring·A_d,
 *    the exhaust pressure acts on the flap through the lever (≈ 2.5 : 1). The can
 *    pressure is the compressor outlet pressure reduced by the bleed (frequency)
 *    valve: p_can = (1 − duty)·(p₂ − p_amb). Stroke lag τ = 50 ms (diaphragm volume
 *    filling). Valve area C_d·(π/4)·d²·x.
 *  - VTG: effective nozzle area A_min + v·(A − A_min), actuator lag τ = 100 ms.
 *  - Charge-air cooler: three volume cells in series (approximates the plug flow
 *    of the core) with the core as wall. Gas-side conductance hA ∝ ṁ^0.8
 *    (Dittus–Boelter in the tubes, Incropera ch. 8), core heat capacity C (heat
 *    soak), core cooled by the cooling air with constant hA (dyno fan):
 *      C·dT_core/dt = Q̇_gas − hA_air·(T_core − T_amb).
 *    hA at the nominal flow is solved from the specified effectiveness.
 *    Pressure drop: loss coefficients of the core links, ζ from Δp at the nominal
 *    flow (Δp = ζ·ṁ²/(2ρA²)).
 *  - Blow-off valve: diaphragm referenced to the manifold; opens when
 *    p_throttle-pipe − p_manifold exceeds the opening pressure (linear over 0.2 bar).
 *  - Superchargers: supercharger.ts (Roots/screw), radial supercharger with the
 *    compressor model at the belt-driven speed; the drive power (/η_m) is taken
 *    from the crankshaft.
 *
 * Steady-state acceleration: the rotor speed change over a cycle is multiplied by
 * `accel` (> 1 only while running to the periodic steady state). The in-cycle
 * speed fluctuation keeps the real inertia.
 */
import type { GasNetwork, GasNode, InertialLink, MachineLink, OrificeLink } from '../engine/network';
import { compressorCharacteristic, compressorWork, P_REF, T_REF, type CompressorMap } from './compressor';
import { DEFAULT_BOOST_COMMAND, type BoostCommand, type BoostInput, type TurboInput } from './config';
import { displacementCompressor } from './supercharger';
import { turbineEfficiency, turbineIsentropicDrop, turbineFlow } from './turbine';

const TWO_PI = 2 * Math.PI;
/** effective length of the compressor duct (inlet + impeller + volute) [m] */
const COMP_DUCT_L = 0.4;
const WG_TAU = 0.05;
const VTG_TAU = 0.1;
const REG_TAU = 0.1;
const BOV_TAU = 0.02;
const WG_LEVER = 0.4;
const CP_AL = 900;

/** statistics of one compressor over a cycle */
interface CompStat {
  m: number;
  mCorr: number;
  mEta: number;
  mPr: number;
  surgeT: number;
  chokeT: number;
  margin: number;
  marginT: number;
  T1: number;
  T2: number;
  t: number;
}

interface Compressor {
  link: MachineLink;
  map: CompressorMap;
  /** A/L of the duct [m] */
  aL: number;
  /** current corrected speed provider [1/min] */
  speed: () => number;
  /** shut-off valve closed (sequential, not yet switched in) */
  blocked: () => boolean;
  surge: boolean;
  choke: boolean;
  st: CompStat;
}

export interface TurboUnit {
  index: number;
  cfg: TurboInput;
  omega: number;
  comp: Compressor;
  turbines: { link: MachineLink; frac: number }[];
  wastegates: OrificeLink[];
  wgPos: number;
  vtgPos: number;
  /** sequential: valve position of the turbine shut-off valve (1 = open) */
  register: number;
  secondary: boolean;
  seized: boolean;
  // cycle accumulators
  eT: number;
  eC: number;
  eF: number;
  omegaStart: number;
  omegaMin: number;
  omegaMax: number;
  omegaSum: number;
  p3: number;
  T3: number;
  p4: number;
  wgSum: number;
  mTurb: number;
  mWg: number;
  n: number;
  /** maximum rotor speed seen since the last reset [1/min] */
  peakRpm: number;
  /** steady-state acceleration: current gain and last cycle speed change */
  gain: number;
  lastDw: number;
}

export interface TurboResult {
  index: number;
  rpm: number;
  rpmMin: number;
  rpmMax: number;
  /** compressor */
  pr: number;
  flowCorr: number;
  eta: number;
  surge: number;
  choke: number;
  /** surge margin (1 − Π/Π_surge) at the operating speed, cycle mean [-] */
  surgeMargin: number;
  T1: number;
  T2: number;
  /** turbine */
  p3: number;
  T3: number;
  p4: number;
  powerTurbine: number;
  powerCompressor: number;
  powerBearing: number;
  wgPos: number;
  vtgPos: number;
  /** share of the exhaust mass flow through the wastegate [-] */
  wgFlowShare: number;
  register: number;
  overspeed: boolean;
  seized: boolean;
}

export interface BoostResult {
  kind: BoostInput['kind'];
  /** compressor outlet / charge pipe [Pa], [K] (cycle mean) */
  p2: number;
  T2: number;
  /** after the charge-air cooler (throttle pipe) */
  pIC: number;
  TIC: number;
  /** core temperature of the cooler [K] */
  Tcore: number;
  /** heat removed by the cooler [W] */
  icHeat: number;
  /** charge-air pressure loss across the cooler [Pa] */
  icDp: number;
  turbos: TurboResult[];
  /** supercharger: rotor speed [1/min], drive power from the crank [W], Π, outlet T */
  scRpm: number;
  scPower: number;
  scPr: number;
  scT2: number;
  scFlow: number;
  /** compressor/turbine work exchanged with the gas over the cycle [J] */
  bovOpen: number;
  command: BoostCommand;
}

export class BoostSystem {
  readonly cfg: BoostInput;
  readonly net: GasNetwork;
  readonly turbos: TurboUnit[] = [];
  /** cycle-gain on the rotor speed change (steady-state acceleration) */
  accel = 1;
  /**
   * cycle multiple k (dyno road simulation, fast computation): the cycle just computed
   * stands for k cycles – rotor speed, intercooler core temperature and the bench boost
   * integral change k times as much (explicit Euler over k·T_cycle).
   */
  cycleMultiple = 1;
  private TcoreStart = 298;
  cmd: BoostCommand = { ...DEFAULT_BOOST_COMMAND };
  /** test-bench boost controller: target manifold pressure (gauge) [Pa], null = actuators open loop */
  target: number | null = null;
  /** integral state of the test-bench boost controller */
  benchI = 0;
  rpm = 3000;
  /**
   * test-bench actuator rules when no ECU drives the charging system: register
   * turbocharger switched in above `sequentialRpm`, compound clutch open above
   * `clutchOffRpm`, supercharger bypass opened with the throttle closing
   * (vacuum-actuated bypass of OEM superchargers: fully open below 30 % throttle).
   */
  auto = true;
  ambientP = 101325;
  ambientT = 298;

  compIn!: GasNode;
  charge!: GasNode;
  throttlePipe!: GasNode;
  icNodes: GasNode[] = [];
  icLinks: InertialLink[] = [];
  bov: OrificeLink | null = null;
  bovPos = 0;
  plenum: GasNode | null = null;
  turbOut: GasNode | null = null;
  // supercharger
  sc: MachineLink | null = null;
  scComp: Compressor | null = null;
  scBypass: OrificeLink | null = null;
  scOut: GasNode | null = null;
  private scE = 0;
  private scM = 0;
  private scPrSum = 0;
  private scT2Sum = 0;
  // cooler
  Tcore = 298;
  private hAgasNom = 0;
  private hAair = 0;
  /**
   * cooling air of the charge-air cooler relative to the dyno fan (road: ram air
   * ∝ (u/u_ref)^0.8) and its temperature (null: ambient)
   */
  coolAirFactor = 1;
  coolAirT: number | null = null;
  private Ccore = 1;
  private icQ = 0;
  // cycle means
  private t = 0;
  private p2Sum = 0;
  private T2Sum = 0;
  private pICSum = 0;
  private TICSum = 0;
  private bovSum = 0;

  constructor(cfg: BoostInput, net: GasNetwork) {
    this.cfg = cfg;
    this.net = net;
  }

  get hasTurbo(): boolean {
    return this.cfg.kind === 'turbo' || this.cfg.kind === 'compound';
  }
  get hasSupercharger(): boolean {
    return this.cfg.kind === 'supercharger' || this.cfg.kind === 'compound';
  }

  /** number of turbine inlets a single exhaust bank has to be split into */
  scrollsPerBank(banks: number): number {
    if (!this.hasTurbo) return 1;
    const t = this.cfg.turbo;
    if (t.arrangement === 'twin') return banks >= 2 ? 1 : 2;
    return t.twinScroll ? 2 : 1;
  }

  private newStat(): CompStat {
    return { m: 0, mCorr: 0, mEta: 0, mPr: 0, surgeT: 0, chokeT: 0, margin: 0, marginT: 0, T1: 0, T2: 0, t: 0 };
  }

  /** compressor link with Greitzer duct dynamics */
  private addCompressor(a: GasNode, b: GasNode, map: CompressorMap, inducer: number, speed: () => number, blocked: () => boolean): Compressor {
    const Ain = (Math.PI * inducer * inducer) / 4;
    const c: Compressor = { link: null as unknown as MachineLink, map, aL: Ain / COMP_DUCT_L, speed, blocked, surge: false, choke: false, st: this.newStat() };
    c.link = this.net.addMachine(a, b, (l, dt) => {
      const A = l.a;
      const B = l.b;
      if (c.blocked()) {
        l.mdot = 0;
        l.w = 0;
        return;
      }
      const T1 = A.T;
      const p1 = A.p;
      const th = Math.sqrt(T1 / T_REF);
      const pc = p1 / P_REF;
      const Nc = c.speed() / th;
      const ch = compressorCharacteristic(map, Nc, (l.mdot * th) / pc);
      const k = dt * c.aL;
      const dF = (ch.slope * th * p1) / pc;
      l.mdot += (k * (ch.pr * p1 - B.p)) / (1 + k * Math.max(-dF, 0));
      const cp = (A.gam * A.th.R) / (A.gam - 1);
      l.w = l.mdot > 0 ? compressorWork(T1, ch.pr, ch.eta, cp, (A.gam - 1) / A.gam) : 0;
      c.surge = ch.surge;
      c.choke = ch.choke;
      const s = c.st;
      s.t += dt;
      if (ch.surge) s.surgeT += dt;
      if (ch.choke) s.chokeT += dt;
      if (l.mdot > 0) {
        const dm = l.mdot * dt;
        s.m += dm;
        s.mCorr += ((l.mdot * th) / pc) * dt;
        s.mEta += ch.eta * dm;
        s.mPr += (B.p / p1) * dm;
        s.T1 += T1 * dm;
        s.T2 += (T1 + l.w / cp) * dm;
      }
      s.margin += (1 - B.p / p1 / ch.prSurge) * dt;
      s.marginT += dt;
    });
    return c;
  }

  /* ---------------- construction ---------------- */

  /**
   * Builds the charged intake downstream of `inlet` (end of the intake duct) and
   * returns the node in front of the throttle.
   */
  buildIntake(inlet: GasNode, Tamb: number, wallT: number): GasNode {
    const net = this.net;
    const b = this.cfg;
    const vol = (name: string, V: number, Tw: number, h: number) => net.addNode(name, 'volume', V, { wallArea: 6 * Math.pow(V, 2 / 3), Twall: Tw, hWall: h });
    this.compIn = inlet;
    let up = inlet;
    if (this.hasSupercharger) {
      const s = b.supercharger;
      const out = vol(b.kind === 'compound' ? 'Kompressor-Austritt' : 'Ladeluftrohr (Kompressor)', 0.8e-3, wallT + 20, 30);
      this.scOut = out;
      if (s.kind === 'radial') {
        this.scComp = this.addCompressor(up, out, s.map, s.compressor.exducer * Math.sqrt(s.compressor.trim / 100), () => (this.cmd.scClutch ? this.rpm * s.driveRatio : 0), () => false);
        this.sc = this.scComp.link;
      } else {
        this.sc = net.addMachine(up, out, (l) => {
          const A = l.a;
          const B = l.b;
          const cp = (A.gam * A.th.R) / (A.gam - 1);
          const rps = this.cmd.scClutch ? (this.rpm * s.driveRatio) / 60 : 0;
          const r = displacementCompressor(s.kind === 'screw' ? 'screw' : 'roots', s.displacement, rps, s.leakArea, s.volumeRatio, s.mechEff, A.p, A.T, B.p, A.th.R, cp);
          l.mdot = r.mdot;
          l.w = r.w;
        });
      }
      if (s.bypassDiameter > 0) this.scBypass = net.addOrifice(out, up, 0);
      up = out;
    }
    const charge = vol('Ladeluftrohr', b.chargePipeVolume, wallT + 20, 30);
    this.charge = charge;
    if (this.hasTurbo) {
      // turbo compressors (created here, the rotors are completed with the turbines)
      const t = b.turbo;
      const n = t.arrangement === 'single' ? 1 : 2;
      for (let i = 0; i < n; i++) {
        const unit: TurboUnit = {
          index: i,
          cfg: t,
          omega: 0.35 * ((t.maxSpeed * TWO_PI) / 60),
          comp: null as unknown as Compressor,
          turbines: [],
          wastegates: [],
          wgPos: 0,
          vtgPos: this.cmd.vtgPos,
          register: 1,
          secondary: t.arrangement === 'sequential' && i === 1,
          seized: false,
          eT: 0,
          eC: 0,
          eF: 0,
          omegaStart: 0,
          omegaMin: 0,
          omegaMax: 0,
          omegaSum: 0,
          p3: 0,
          T3: 0,
          p4: 0,
          wgSum: 0,
          mTurb: 0,
          mWg: 0,
          n: 0,
          peakRpm: 0,
          gain: 1,
          lastDw: 0,
        };
        if (unit.secondary) {
          unit.register = 0;
          unit.omega *= 0.3;
        }
        unit.comp = this.addCompressor(
          up,
          charge,
          t.map,
          t.compressor.exducer * Math.sqrt(t.compressor.trim / 100),
          () => (unit.omega * 60) / TWO_PI,
          // compressor shut-off (check) valve of the register turbocharger
          () => unit.secondary && unit.register < 0.9,
        );
        this.turbos.push(unit);
      }
    } else {
      net.addInertial(up, charge, (Math.PI * 0.055 ** 2) / 4, 0.3, 0.3, 0.055, 0.2, 0.5);
    }
    // charge-air cooler
    const tp = vol('Ladeluftrohr zur Drosselklappe', b.throttlePipeVolume, wallT + 10, 30);
    this.throttlePipe = tp;
    const D = 0.055;
    const A = (Math.PI * D * D) / 4;
    const ic = b.intercooler;
    if (ic.enabled) {
      const cells = [0, 1, 2].map((k) => vol(`Ladeluftkühler ${k + 1}`, ic.volume / 3, Tamb, 0));
      this.icNodes = cells;
      // ζ of the core from Δp at the nominal flow, density at Π ≈ 2 and 320 K
      const rho = 2e5 / (287 * 320);
      const zeta = (ic.pressureDrop * 2 * rho * A * A) / Math.max(ic.nominalFlow, 1e-3) ** 2;
      this.icLinks.push(net.addInertial(charge, cells[0], A, 0.15, 0.15, D, 0.3, 0.3));
      this.icLinks.push(net.addInertial(cells[0], cells[1], A, 0.25, 0.25, D, zeta / 2, zeta / 2));
      this.icLinks.push(net.addInertial(cells[1], cells[2], A, 0.25, 0.25, D, zeta / 2, zeta / 2));
      this.icLinks.push(net.addInertial(cells[2], tp, A, 0.15, 0.15, D, 0.3, 0.3));
      this.Ccore = ic.coreMass * CP_AL;
      this.Tcore = Tamb;
      this.sizeCooler();
    } else {
      this.icLinks.push(net.addInertial(charge, tp, A, 0.4, 0.4, D, 0.3, 0.3));
    }
    return tp;
  }

  /**
   * Gas-side conductance hA_g (= air side hA_a) for the specified effectiveness at
   * the nominal flow. Steady state of three stirred cells over a core at T_c:
   *   r = (1 + hA_g/(3ṁc_p))^−3,  ε = (1 − r)·hA_a/(hA_a + ṁc_p(1 − r)).
   */
  private sizeCooler() {
    const ic = this.cfg.intercooler;
    const W = ic.nominalFlow * 1005;
    const eps = Math.min(Math.max(ic.effectiveness, 0.05), 0.97);
    const f = (H: number) => {
      const r = Math.pow(1 + H / (3 * W), -3);
      return ((1 - r) * H) / (H + W * (1 - r));
    };
    let lo = 0;
    let hi = 1e6;
    for (let i = 0; i < 80; i++) {
      const m = 0.5 * (lo + hi);
      if (f(m) < eps) lo = m;
      else hi = m;
    }
    this.hAgasNom = this.hAair = 0.5 * (lo + hi);
  }

  /** blow-off valve and the reference of its diaphragm (manifold) */
  attachBov(plenum: GasNode, ambient: GasNode): OrificeLink | null {
    this.plenum = plenum;
    const b = this.cfg.bov;
    if (b.diameter <= 0 || this.cfg.kind === 'none') return null;
    const to = b.mode === 'recirc' ? this.compIn : ambient;
    this.bov = this.net.addOrifice(this.throttlePipe, to, 0);
    return this.bov;
  }

  /**
   * Turbines and wastegates: `inlets` are the collectors/scrolls (one per turbine
   * inlet), returns the turbine outlet node.
   */
  buildExhaust(inlets: GasNode[], wallT: number, hWall: number): GasNode {
    const net = this.net;
    const t = this.cfg.turbo;
    const out = net.addNode('Turbinenaustritt', 'volume', this.cfg.turbineOutletVolume, {
      wallArea: 6 * Math.pow(this.cfg.turbineOutletVolume, 2 / 3),
      Twall: wallT - 100,
      hWall,
    });
    this.turbOut = out;
    const addTurb = (u: TurboUnit, inlet: GasNode, frac: number) => {
      const link = net.addMachine(inlet, out, (l) => {
        let A = t.turbine.area * frac;
        if (t.turbine.vtg) A *= t.turbine.vtgMinArea + u.vtgPos * (1 - t.turbine.vtgMinArea);
        if (u.secondary) A *= u.register;
        const a = l.a;
        const b = l.b;
        if (a.p >= b.p) {
          l.mdot = turbineFlow(A, a.p, a.T, b.p, a.th.R, a.gam);
          const cp = (a.gam * a.th.R) / (a.gam - 1);
          const dh = turbineIsentropicDrop(a.T, a.p, b.p, cp, a.gam);
          l.w = -turbineEfficiency(t.turbine, u.seized ? 0 : u.omega, dh, u.vtgPos) * dh;
        } else {
          l.mdot = -turbineFlow(A, b.p, b.T, a.p, b.th.R, b.gam);
          l.w = 0;
        }
      });
      u.turbines.push({ link, frac });
    };
    const addWg = (u: TurboUnit, inlet: GasNode) => {
      if (t.wastegate.diameter <= 0) return;
      u.wastegates.push(net.addOrifice(inlet, out, 0));
    };
    if (t.arrangement === 'twin') {
      // one turbocharger per inlet group (bank / half of the firing order)
      this.turbos.forEach((u, k) => {
        const mine = inlets.filter((_, j) => j % 2 === k);
        for (const inl of mine) {
          addTurb(u, inl, 1 / mine.length);
          addWg(u, inl);
        }
      });
    } else {
      // single (twin-scroll: one turbine with one link per scroll) or sequential
      for (const u of this.turbos) {
        for (const inl of inlets) {
          addTurb(u, inl, 1 / inlets.length);
          if (!u.secondary) addWg(u, inl);
        }
      }
    }
    return out;
  }

  /* ---------------- per cycle / per step ---------------- */

  setCommand(c: Partial<BoostCommand>) {
    this.cmd = { ...this.cmd, ...c };
  }

  beginCycle(rpm: number, ambientP: number, ambientT: number, throttle: number) {
    this.rpm = rpm;
    if (this.auto) {
      const c = this.cfg;
      this.cmd.seqOpen = rpm >= c.turbo.sequentialRpm;
      this.cmd.scClutch = c.kind !== 'compound' || rpm < c.supercharger.clutchOffRpm;
      this.cmd.scBypass = Math.min(Math.max((0.7 - throttle) / 0.4, 0), 1);
    }
    this.ambientP = ambientP;
    this.ambientT = ambientT;
    this.t = 0;
    this.p2Sum = this.T2Sum = this.pICSum = this.TICSum = this.bovSum = 0;
    this.icQ = 0;
    this.TcoreStart = this.Tcore;
    this.scE = this.scM = this.scPrSum = this.scT2Sum = 0;
    for (const u of this.turbos) {
      u.eT = u.eC = u.eF = 0;
      u.omegaStart = u.omega;
      u.omegaMin = u.omegaMax = u.omega;
      u.omegaSum = 0;
      u.p3 = u.T3 = u.p4 = 0;
      u.wgSum = 0;
      u.mTurb = u.mWg = 0;
      u.n = 0;
      u.comp.st = this.newStat();
    }
    if (this.scComp) this.scComp.st = this.newStat();
    const cmd = this.cmd;
    // supercharger bypass (ECU command)
    if (this.scBypass) {
      const d = this.cfg.supercharger.bypassDiameter;
      const open = this.cmd.scClutch ? cmd.scBypass : 1;
      this.scBypass.cdaFwd = this.scBypass.cdaRev = 0.7 * ((Math.PI * d * d) / 4) * Math.min(Math.max(open, 0), 1);
    }
  }

  /** after each network sub-step: rotors, actuators, cooler, statistics */
  afterStep(dt: number) {
    const cfg = this.cfg;
    const cmd = this.cmd;
    const pAmb = this.ambientP;
    this.t += dt;
    // turbochargers
    for (const u of this.turbos) {
      const t = u.cfg;
      let Pt = 0;
      let mT = 0;
      for (const tb of u.turbines) {
        if (tb.link.mdot > 0) {
          Pt -= tb.link.mdot * tb.link.w;
          mT += tb.link.mdot;
        }
      }
      const cl = u.comp.link;
      const Pc = cl.mdot > 0 ? cl.mdot * cl.w : 0;
      const wMax = (t.maxSpeed * TWO_PI) / 60;
      const Pf = t.bearingLoss * (u.omega / wMax) ** 2;
      if (u.seized) u.omega = 0;
      else {
        u.omega += ((Pt - Pc - Pf) / (t.inertia * Math.max(u.omega, 0.02 * wMax))) * dt;
        if (u.omega < 0) u.omega = 0;
      }
      u.eT += Pt * dt;
      u.eC += Pc * dt;
      u.eF += Pf * dt;
      u.omegaSum += u.omega * dt;
      u.omegaMin = Math.min(u.omegaMin, u.omega);
      u.omegaMax = Math.max(u.omegaMax, u.omega);
      const rpmNow = (u.omega * 60) / TWO_PI;
      if (rpmNow > u.peakRpm) u.peakRpm = rpmNow;
      // turbine inlet state (flow-weighted) and wastegate
      const inl = u.turbines[0]?.link.a;
      const outN = this.turbOut!;
      if (inl) {
        u.p3 += inl.p * dt;
        u.T3 += inl.T * dt;
        u.p4 += outN.p * dt;
      }
      let mW = 0;
      if (u.wastegates.length && inl) {
        const wg = t.wastegate;
        const Ad = wg.diaphragmArea;
        const Av = (Math.PI * wg.diameter * wg.diameter) / 4;
        const pCan = Math.max(this.charge.p - pAmb, 0) * (1 - Math.min(Math.max(cmd.wgDuty, 0), 1));
        const x = (pCan + (WG_LEVER * (inl.p - outN.p) * Av) / Ad - wg.springPressure) / Math.max(wg.fullOpenDelta, 1);
        const xs = Math.min(Math.max(x, 0), 1);
        u.wgPos += (xs - u.wgPos) * Math.min(dt / WG_TAU, 1);
        const cda = (wg.cd * Av * u.wgPos) / u.wastegates.length;
        for (const w of u.wastegates) {
          w.cdaFwd = w.cdaRev = cda;
          if (w.mdot > 0) mW += w.mdot;
        }
      }
      u.wgSum += u.wgPos * dt;
      u.mTurb += mT * dt;
      u.mWg += mW * dt;
      if (t.turbine.vtg) u.vtgPos += (Math.min(Math.max(cmd.vtgPos, 0), 1) - u.vtgPos) * Math.min(dt / VTG_TAU, 1);
      if (u.secondary) u.register += ((cmd.seqOpen ? 1 : 0) - u.register) * Math.min(dt / REG_TAU, 1);
      u.n++;
    }
    // supercharger drive power (from the crankshaft)
    if (this.sc) {
      const l = this.sc;
      const s = cfg.supercharger;
      if (l.mdot > 0) {
        const A = l.a;
        const cp = (A.gam * A.th.R) / (A.gam - 1);
        let P: number;
        if (s.kind === 'radial') P = (l.mdot * l.w) / s.mechEff;
        else {
          const rps = cmd.scClutch ? (this.rpm * s.driveRatio) / 60 : 0;
          P = displacementCompressor(s.kind === 'screw' ? 'screw' : 'roots', s.displacement, rps, s.leakArea, s.volumeRatio, s.mechEff, A.p, A.T, l.b.p, A.th.R, cp).power;
        }
        this.scE += P * dt;
        this.scM += l.mdot * dt;
        this.scPrSum += (l.b.p / A.p) * l.mdot * dt;
        this.scT2Sum += (A.T + l.w / cp) * l.mdot * dt;
      }
    }
    // charge-air cooler: gas-side conductance ∝ ṁ^0.8, core energy balance
    if (this.icNodes.length) {
      const ic = cfg.intercooler;
      const md = Math.abs(this.icLinks[1].mdot);
      const hA = this.hAgasNom * Math.max(Math.pow(md / ic.nominalFlow, 0.8), 0.03);
      let Q = 0;
      for (const n of this.icNodes) {
        n.hWall = hA / 3 / n.wallArea;
        n.Twall = this.Tcore;
        Q += (hA / 3) * (n.T - this.Tcore);
      }
      this.icQ += Q * dt;
      this.Tcore += ((Q - this.hAair * this.coolAirFactor * (this.Tcore - (this.coolAirT ?? this.ambientT))) / this.Ccore) * dt;
    }
    // blow-off valve: diaphragm between throttle pipe and manifold
    if (this.bov && this.plenum) {
      const b = cfg.bov;
      const x = Math.min(Math.max((this.throttlePipe.p - this.plenum.p - b.openDelta) / 0.2e5, 0), 1);
      this.bovPos += (x - this.bovPos) * Math.min(dt / BOV_TAU, 1);
      this.bov.cdaFwd = 0.7 * ((Math.PI * b.diameter * b.diameter) / 4) * this.bovPos;
      this.bov.cdaRev = 0;
      this.bovSum += this.bovPos * dt;
    }
    this.p2Sum += this.charge.p * dt;
    this.T2Sum += this.charge.T * dt;
    this.pICSum += this.throttlePipe.p * dt;
    this.TICSum += this.throttlePipe.T * dt;
  }

  /** closes the cycle: steady-state acceleration, test-bench boost controller, results */
  endCycle(pPlenumMean: number): BoostResult {
    const T = Math.max(this.t, 1e-9);
    const turbos: TurboResult[] = this.turbos.map((u) => {
      const t = u.cfg;
      if (this.accel !== 1 && !u.seized) {
        // adaptive: the gain is halved whenever the speed change reverses (the boost
        // control loop would otherwise be over-amplified) and recovers slowly
        const dw = u.omega - u.omegaStart;
        u.gain = dw * u.lastDw < 0 ? Math.max(1, u.gain / 2) : Math.min(this.accel, u.gain * 1.3);
        u.lastDw = dw;
        const d = (u.gain - 1) * dw;
        const lim = 0.25 * Math.max(u.omega, 0.1 * ((t.maxSpeed * TWO_PI) / 60));
        u.omega = Math.max(u.omega + Math.min(Math.max(d, -lim), lim), 0);
      }
      if (this.cycleMultiple > 1 && !u.seized) {
        const d = (this.cycleMultiple - 1) * (u.omega - u.omegaStart);
        const lim = 0.3 * Math.max(u.omega, 0.1 * ((t.maxSpeed * TWO_PI) / 60));
        u.omega = Math.max(u.omega + Math.min(Math.max(d, -lim), lim), 0);
      }
      const s = u.comp.st;
      const m = Math.max(s.m, 1e-12);
      const rpmMean = (u.omegaSum / T / TWO_PI) * 60;
      const mExh = u.mTurb + u.mWg;
      return {
        index: u.index + 1,
        rpm: rpmMean,
        rpmMin: (u.omegaMin * 60) / TWO_PI,
        rpmMax: (u.omegaMax * 60) / TWO_PI,
        pr: s.m > 0 ? s.mPr / m : this.charge.p / this.compIn.p,
        flowCorr: s.mCorr / T,
        eta: s.m > 0 ? s.mEta / m : 0,
        surge: s.t > 0 ? s.surgeT / s.t : 0,
        choke: s.t > 0 ? s.chokeT / s.t : 0,
        surgeMargin: s.marginT > 0 ? s.margin / s.marginT : 0,
        T1: s.m > 0 ? s.T1 / m : this.compIn.T,
        T2: s.m > 0 ? s.T2 / m : this.charge.T,
        p3: u.p3 / T,
        T3: u.T3 / T,
        p4: u.p4 / T,
        powerTurbine: u.eT / T,
        powerCompressor: u.eC / T,
        powerBearing: u.eF / T,
        wgPos: u.wgSum / T,
        vtgPos: u.vtgPos,
        wgFlowShare: mExh > 0 ? u.mWg / mExh : 0,
        register: u.register,
        overspeed: (u.omegaMax * 60) / TWO_PI > t.maxSpeed,
        seized: u.seized,
      };
    });
    // test-bench boost controller, PI per cycle on the actuator (WG duty or VTG closing
    // 1 − position) with conditional integration (anti-windup: the integral is frozen
    // while the output saturates or the error is large, otherwise the spool-up winds it
    // up and the boost overshoots; Åström & Hägglund "PID Controllers", ch. 3.5)
    if (this.target !== null && this.hasTurbo) {
      const e = (this.target - (pPlenumMean - this.ambientP)) / 1e5;
      const vtg = this.cfg.turbo.turbine.vtg;
      const kp = vtg ? 0.3 : 0.6;
      const ki = vtg ? 0.06 : 0.1;
      const raw = this.benchI + kp * e;
      // at part load the throttle controls the manifold pressure (pressure drop across it):
      // the boost loop has no authority, its integral decays instead of winding up
      const throttled = this.pICSum / T - pPlenumMean > 0.15e5;
      // integral activation window |e| < 0.15 bar (as in motorsport ECUs): during spool-up
      // the large error is handled by the P part, the integral only trims the steady state
      if (throttled) this.benchI *= 0.8;
      else if (Math.abs(e) < 0.15 && (raw < 1 || e < 0) && (raw > 0 || e > 0)) this.benchI = Math.min(Math.max(this.benchI + ki * e * this.cycleMultiple, 0), 1);
      const u = Math.min(Math.max(this.benchI + kp * e, 0), 1);
      if (vtg) this.cmd.vtgPos = 1 - u;
      else this.cmd.wgDuty = u;
    }
    if (this.cycleMultiple > 1) this.Tcore += (this.cycleMultiple - 1) * (this.Tcore - this.TcoreStart);
    const s = this.cfg.supercharger;
    return {
      kind: this.cfg.kind,
      p2: this.p2Sum / T,
      T2: this.T2Sum / T,
      pIC: this.pICSum / T,
      TIC: this.TICSum / T,
      Tcore: this.Tcore,
      icHeat: this.icQ / T,
      icDp: (this.p2Sum - this.pICSum) / T,
      turbos,
      scRpm: this.hasSupercharger && this.cmd.scClutch ? this.rpm * s.driveRatio : 0,
      scPower: this.scE / T,
      scPr: this.scM > 0 ? this.scPrSum / this.scM : 1,
      scT2: this.scM > 0 ? this.scT2Sum / this.scM : this.ambientT,
      scFlow: this.scM / T,
      bovOpen: this.bovSum / T,
      command: { ...this.cmd },
    };
  }

  /** rotor speeds for the convergence test [1/min] */
  rotorRpm(): number[] {
    return this.turbos.map((u) => (u.omega * 60) / TWO_PI);
  }
}
