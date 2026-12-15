/**
 * Gas-dynamic network: 0D volumes, 1D pipes (staggered finite-volume grid) and
 * quasi-steady restrictions.
 *
 * Discretisation (staggered grid as in GT-Power / Winterbone & Pearson,
 * "Theory of Engine Manifold Design", ch. 3–4):
 *  - every pipe is split into cells (control volumes) that hold mass, species and
 *    internal energy – exactly like the filling-and-emptying volumes of Phase 1;
 *  - between neighbouring cells sits an INERTIAL link whose mass flow obeys the
 *    1D momentum equation integrated over the link length L:
 *
 *      L/A · dṁ/dt = (p_a + ½ρ_a u_a²) − (p_b + ½ρ_b u_b²)
 *                    − 4f·(L_f/D)·½ρ u|u|          (wall friction, Fanning f)
 *                    − ζ·½ρ u|u|                   (junction / component loss)
 *
 *    The total-pressure form (Bernoulli) makes junctions between a pipe and a
 *    0D volume physically correct: outflow from a volume accelerates the gas from
 *    rest (Δp = ½ρu²·(1+ζ_in)), a jet discharging into a volume loses its dynamic
 *    head (Borda–Carnot, ζ_out = 1). Friction factor after Blasius
 *    f = 0.0791·Re^−0.25 (turbulent), 16/Re (laminar) (White, "Fluid Mechanics").
 *  - restrictions (valves, throttle, orifices) are quasi-steady compressible
 *    nozzles (Heywood App. C) with C_D·A set by their owner every step.
 *
 * Pressure waves therefore travel at c ± u with the acoustic impedance of the gas,
 * reflect at volumes/open ends (inverted) and closed ends (same sign): runner and
 * exhaust tuning EMERGE from this model, nothing is prescribed.
 *
 * Time integration: symplectic (semi-implicit) Euler – first all link flows are
 * advanced with the current pressures, then all cells with the new flows. Stable for
 * ω·Δt < 2 of the fastest link oscillation, i.e. a CFL-type condition
 * Δt ≤ C·Δx/(c+|u|) (Courant, Friedrichs & Lewy). Transport is first-order upwind
 * (donor cell), which adds some numerical damping of high-frequency content.
 *
 * Energy: cells carry ABSOLUTE internal energy (incl. enthalpy of formation); flows
 * carry static enthalpy. Kinetic energy of the gas is not stored in the cells
 * (stagnation temperature ≈ static temperature): at 100 m/s the error is
 * u²/(2cp) ≈ 5 K – accepted and documented.
 *
 * Pipe wall heat: Dittus–Boelter, Nu = 0.023·Re^0.8·Pr^0.4 (Incropera & DeWitt ch. 8),
 * h = Nu·k/D, with a floor for pulsating/low-Re flow.
 */
import {
  enthalpy,
  gamma,
  intEnergy,
  mixThermo,
  newComposition,
  newMixThermo,
  temperatureFromU,
  totalMass,
  viscosity,
  cp as cpOf,
  type Composition,
  type MixThermo,
  type ThermoContext,
} from '../thermo/mixture';
import { NSPEC } from '../thermo/species';
import { R_UNIVERSAL } from '../constants';
import { orificeMassFlow, type FlowSide } from './flow';

export type NodeKind = 'volume' | 'pipe' | 'boundary' | 'cylinder';

export interface GasNode {
  id: number;
  name: string;
  kind: NodeKind;
  V: number;
  /** species masses [kg] (boundary: mass fractions) */
  m: Composition;
  /** burned-gas tracer mass [kg] */
  mb: number;
  T: number;
  p: number;
  mass: number;
  /** absolute internal energy [J] */
  U: number;
  th: MixThermo;
  /** cross-section for velocity (pipe cells), 0 for 0D volumes [m²] */
  A: number;
  /** hydraulic diameter [m] */
  D: number;
  /** wall area [m²] */
  wallArea: number;
  /** wall temperature [K] */
  Twall: number;
  /** fixed heat-transfer coefficient (0D volumes) [W/(m²K)]; < 0 → Dittus–Boelter */
  hWall: number;
  // per-step caches
  y: Composition;
  yb: number;
  h: number;
  gam: number;
  /** Σ|ṁ| through the node / 2 [kg/s] (for velocity) */
  flowAbs: number;
  /** cumulated mass / energy change in the current sub-step */
  dm: number;
  dU: number;
  /** cylinders and boundaries are updated by their owner */
  external: boolean;
  /**
   * extensive NASA coefficients Σ m_i·a_i·R/M_i (low 0–6, high 7–13) and Σ m_i·R/M_i (14):
   * linear in the species masses, so a transfer only adds dm × (mass-specific
   * coefficients of the donor) – no full mixture evaluation per step.
   */
  ext: Float64Array;
  /** velocity head ½ρu² (per step cache) [Pa] */
  q: number;
}

export interface InertialLink {
  kind: 'inertial';
  a: GasNode;
  b: GasNode;
  /** flow area [m²] */
  A: number;
  /** inertial length [m] */
  L: number;
  /** friction length (cell-centre distance inside pipes) [m] */
  Lf: number;
  D: number;
  /** loss coefficient for flow a→b / b→a, referenced to the link velocity */
  zetaFwd: number;
  zetaRev: number;
  mdot: number;
  /** report transfers to the observer */
  observe: boolean;
}

/** state of the gas actually leaving a node through a link (stratified donor) */
export interface DonorOverride {
  y: Composition;
  /** burned-gas tracer fraction */
  yb: number;
  /** specific absolute enthalpy [J/kg] */
  h: number;
  th: MixThermo;
}

export interface OrificeLink {
  kind: 'orifice';
  a: GasNode;
  b: GasNode;
  /** C_D·A for flow a→b and b→a [m²] */
  cdaFwd: number;
  cdaRev: number;
  mdot: number;
  observe: boolean;
  /**
   * optional composition of the gas leaving node a through this link when it differs
   * from the node mean (two-stroke scavenging: the exhaust port sees burned gas first;
   * ports.ts). null/undefined: perfectly mixed donor.
   */
  donor?: (() => DonorOverride | null) | null;
}

/**
 * Turbomachine / positive-displacement machine between two nodes (compressor,
 * turbine, supercharger). Its owner computes the mass flow from the node states
 * (characteristic map) and the specific work w exchanged with the shaft; the gas
 * leaving towards b carries the enthalpy h_a + w (steady-flow energy equation,
 * Heywood App. A / Dixon "Fluid Mechanics and Thermodynamics of Turbomachinery"
 * ch. 2: Δh₀ = w for an adiabatic machine). w > 0 compressor, w < 0 turbine.
 * Reverse flow (surge) carries the enthalpy of b without work.
 */
export interface MachineLink {
  kind: 'machine';
  a: GasNode;
  b: GasNode;
  /** sets mdot [kg/s] and w [J/kg] from the current states of a and b */
  model: (l: MachineLink, dt: number) => void;
  mdot: number;
  /** specific work added to the gas flowing a → b [J/kg] */
  w: number;
  observe: boolean;
}

export type Link = InertialLink | OrificeLink | MachineLink;

export interface PipeSpec {
  name: string;
  length: number;
  diameter: number;
  /** wall temperature [K] */
  Twall: number;
  /** target cell length [m] */
  dx: number;
  /** loss coefficient at the inlet (flow from upstream into the pipe) */
  zetaIn?: number;
  /** loss coefficient at the outlet (flow from the pipe into the downstream node) */
  zetaOut?: number;
}

export interface FlowObserver {
  (link: Link, from: GasNode, to: GasNode, dm: number, dU: number, dmb: number, y: Composition): void;
}

const PR = 0.7;
const PR04 = Math.pow(PR, 0.4);

export class GasNetwork {
  readonly ctx: ThermoContext;
  readonly nodes: GasNode[] = [];
  readonly links: Link[] = [];
  /** called for every transfer (accounting of the owner) */
  observer: FlowObserver | null = null;
  /** heat lost through walls of non-external nodes in the last step(s) [J] (owner resets) */
  qWall = 0;
  /** work added to the gas by machine links (compressor > 0, turbine < 0) [J] (owner resets) */
  wShaft = 0;

  constructor(ctx: ThermoContext) {
    this.ctx = ctx;
  }

  addNode(name: string, kind: NodeKind, V: number, opts: Partial<GasNode> = {}): GasNode {
    const n: GasNode = {
      id: this.nodes.length,
      name,
      kind,
      V,
      m: newComposition(),
      mb: 0,
      T: 300,
      p: 1e5,
      mass: 0,
      U: 0,
      th: newMixThermo(),
      A: 0,
      D: 0,
      wallArea: 0,
      Twall: 300,
      hWall: 0,
      y: newComposition(),
      yb: 0,
      h: 0,
      gam: 1.4,
      flowAbs: 0,
      dm: 0,
      dU: 0,
      external: kind === 'cylinder' || kind === 'boundary',
      ext: new Float64Array(15),
      q: 0,
      ...opts,
    };
    this.nodes.push(n);
    return n;
  }

  addInertial(a: GasNode, b: GasNode, A: number, L: number, Lf: number, D: number, zetaFwd = 0, zetaRev = 0): InertialLink {
    const l: InertialLink = { kind: 'inertial', a, b, A, L: Math.max(L, 1e-4), Lf, D, zetaFwd, zetaRev, mdot: 0, observe: false };
    this.links.push(l);
    return l;
  }

  addMachine(a: GasNode, b: GasNode, model: (l: MachineLink, dt: number) => void): MachineLink {
    const l: MachineLink = { kind: 'machine', a, b, model, mdot: 0, w: 0, observe: false };
    this.links.push(l);
    return l;
  }

  addOrifice(a: GasNode, b: GasNode, cda = 0): OrificeLink {
    const l: OrificeLink = { kind: 'orifice', a, b, cdaFwd: cda, cdaRev: cda, mdot: 0, observe: false };
    this.links.push(l);
    return l;
  }

  /**
   * Adds a pipe between `from` and `to` (either may be null: then the first/last
   * cell is returned unconnected). Returns its cells.
   *
   * Junction rules (Idelchik, "Handbook of Hydraulic Resistance"):
   *  - into a larger area (or a volume): Borda–Carnot loss (1 − A_s/A_l)² on the
   *    small-side velocity;
   *  - into a smaller area: contraction loss ≈ 0.5·(1 − A_s/A_l) on the small side
   *    (sharp edge; reduced by zetaIn for bell-mouths).
   */
  addPipe(spec: PipeSpec, from: GasNode | null, to: GasNode | null): GasNode[] {
    const A = (Math.PI * spec.diameter * spec.diameter) / 4;
    const n = Math.max(1, Math.round(spec.length / spec.dx));
    const dx = spec.length / n;
    const cells: GasNode[] = [];
    for (let i = 0; i < n; i++) {
      cells.push(
        this.addNode(`${spec.name}[${i}]`, 'pipe', A * dx, {
          A,
          D: spec.diameter,
          wallArea: Math.PI * spec.diameter * dx,
          Twall: spec.Twall,
          hWall: -1,
        }),
      );
    }
    for (let i = 0; i + 1 < n; i++) this.addInertial(cells[i], cells[i + 1], A, dx, dx, spec.diameter);
    if (from) this.joinEnd(from, cells[0], A, dx, spec.diameter, spec.zetaIn, true);
    if (to) this.joinEnd(cells[n - 1], to, A, dx, spec.diameter, spec.zetaOut, false);
    return cells;
  }

  /** link between a pipe end cell and another node (pipe cell or volume) */
  joinEnd(a: GasNode, b: GasNode, Apipe: number, dx: number, D: number, zeta: number | undefined, pipeIsB: boolean) {
    const other = pipeIsB ? a : b;
    const Aother = other.kind === 'pipe' ? other.A : Infinity;
    const As = Math.min(Apipe, Aother);
    const Al = Math.max(Apipe, Aother);
    const r = Number.isFinite(Al) ? As / Al : 0;
    const expansion = (1 - r) * (1 - r);
    const contraction = 0.5 * (1 - r);
    // direction a→b: from `a` into `b`
    const aIsSmall = (pipeIsB ? Aother : Apipe) <= (pipeIsB ? Apipe : Aother);
    let zF = aIsSmall ? expansion : contraction;
    const zR = aIsSmall ? contraction : expansion;
    // explicit override for the flow direction "into the pipe" (inlet, e.g. bell-mouth)
    // or "out of the pipe" (outlet) – both are the a→b direction of this link
    if (zeta !== undefined) zF = zeta;
    const otherDx = other.kind === 'pipe' ? other.V / other.A : 0;
    const L = 0.5 * dx + 0.5 * otherDx;
    this.addInertial(a, b, As, L, L, D, zF, zR);
  }

  /** initialise a node with a mixture at (T, p) */
  fill(n: GasNode, y: Composition, T: number, p: number) {
    mixThermo(this.ctx, y, n.th);
    n.T = T;
    if (n.kind === 'boundary') {
      n.m.set(y);
      n.mass = 1;
      n.p = p;
      n.U = 0;
    } else {
      const m = (p * n.V) / (n.th.R * T);
      for (let i = 0; i < NSPEC; i++) n.m[i] = y[i] * m;
      n.mass = m;
      n.p = p;
      n.U = m * intEnergy(n.th, T);
      this.resync(n);
    }
  }

  /** rebuilds the extensive coefficients of a node from its species masses */
  resync(n: GasNode) {
    if (n.external) return;
    mixThermo(this.ctx, n.m, n.th);
    n.mass = totalMass(n.m);
    const e = n.ext;
    for (let k = 0; k < 7; k++) {
      e[k] = n.mass * n.th.low[k];
      e[7 + k] = n.mass * n.th.high[k];
    }
    e[14] = n.mass * n.th.R;
  }

  resyncAll() {
    for (const n of this.nodes) this.resync(n);
  }

  /**
   * Adds a species mass with its (absolute) energy to an internal node, keeping the
   * extensive coefficients consistent (injection). Uses the species' own NASA data.
   */
  addSpecies(n: GasNode, species: number, dm: number, dU: number) {
    n.m[species] += dm;
    n.mass += dm;
    n.dU += dU;
    if (n.external) return;
    const w = (dm * R_UNIVERSAL) / this.ctx.M[species];
    const lo = this.ctx.low[species];
    const hi = this.ctx.high[species];
    const e = n.ext;
    for (let k = 0; k < 7; k++) {
      e[k] += w * lo[k];
      e[7 + k] += w * hi[k];
    }
    e[14] += w;
  }

  /** refresh caches (composition, enthalpy, γ) of all nodes */
  prepare() {
    for (const n of this.nodes) {
      const inv = n.kind === 'boundary' ? 1 : 1 / n.mass;
      for (let i = 0; i < NSPEC; i++) n.y[i] = n.m[i] * inv;
      n.yb = n.kind === 'boundary' ? n.mb : n.mb * inv;
      n.h = enthalpy(n.th, n.T);
      n.gam = gamma(n.th, n.T);
      n.flowAbs = 0;
      n.dm = 0;
    }
    for (const l of this.links) {
      const f = Math.abs(l.mdot) * 0.5;
      l.a.flowAbs += f;
      l.b.flowAbs += f;
    }
    for (const n of this.nodes) {
      if (n.kind !== 'pipe') {
        n.q = 0;
        continue;
      }
      const rho = n.mass / n.V;
      // cell velocity, at most sonic (choking) – see step()
      const c2 = n.gam * n.th.R * n.T;
      const u2 = Math.min((n.flowAbs / (rho * n.A)) ** 2, c2);
      n.q = 0.5 * rho * u2;
    }
  }

  private static side(n: GasNode): FlowSide {
    return { p: n.p, T: n.T, R: n.th.R, gamma: n.gam };
  }

  private degree: Map<GasNode, number> | null = null;

  /**
   * Largest stable time step of the inertial links [s]. The linearised acoustic
   * system dṁ_k/dt = A_k/L_k·Δp, dp_n/dt = c²/V_n·Σṁ has eigen-frequencies bounded by
   * Gershgorin's theorem: ω_k² ≤ (c+|u|)²·A_k/L_k·(deg_a/V_a + deg_b/V_b); symplectic
   * Euler is stable for ω·Δt < 2 (uniform pipe: Δt < Δx/(c+|u|), the CFL condition).
   */
  stableDt(): number {
    if (!this.degree) {
      const d = new Map<GasNode, number>();
      for (const l of this.links) {
        if (l.kind !== 'inertial') continue;
        d.set(l.a, (d.get(l.a) ?? 0) + 1);
        d.set(l.b, (d.get(l.b) ?? 0) + 1);
      }
      this.degree = d;
    }
    const deg = this.degree;
    let dt = Infinity;
    for (const l of this.links) {
      if (l.kind !== 'inertial') continue;
      const a = l.a;
      const b = l.b;
      const inv = (a.kind === 'boundary' ? 0 : deg.get(a)! / a.V) + (b.kind === 'boundary' ? 0 : deg.get(b)! / b.V);
      const c = Math.sqrt(Math.max(a.gam * a.th.R * a.T, b.gam * b.th.R * b.T));
      const rho = Math.min(a.kind === 'boundary' ? Infinity : a.mass / a.V, b.kind === 'boundary' ? Infinity : b.mass / b.V);
      const u = Math.min(Math.abs(l.mdot) / (rho * l.A), c);
      const w = (c + u) * Math.sqrt((l.A / l.L) * inv);
      dt = Math.min(dt, 1.8 / w);
    }
    return dt;
  }

  /**
   * One explicit step: flows, transport, wall heat, state update of internal nodes.
   * Cylinder/boundary nodes only receive dm/dU and composition changes; their
   * owner completes the update.
   */
  step(dt: number) {
    this.prepare();
    const side = GasNetwork.side;
    // 1) link flows
    for (const l of this.links) {
      if (l.kind === 'orifice') {
        const fwd = l.a.p >= l.b.p;
        const cda = fwd ? l.cdaFwd : l.cdaRev;
        l.mdot = cda > 0 ? orificeMassFlow(cda, side(l.a), side(l.b)) : 0;
      } else if (l.kind === 'machine') {
        l.model(l, dt);
        // positivity (as for the inertial links)
        const don = l.mdot >= 0 ? l.a : l.b;
        if (don.kind !== 'boundary') {
          const lim = (0.5 * don.mass) / dt;
          if (l.mdot > lim) l.mdot = lim;
          else if (l.mdot < -lim) l.mdot = -lim;
        }
      } else {
        const a = l.a;
        const b = l.b;
        const up = l.mdot >= 0 ? a : b;
        const rhoUp = up.kind === 'boundary' ? up.p / (up.th.R * up.T) : up.mass / up.V;
        const u = l.mdot / (rhoUp * l.A);
        const q = 0.5 * rhoUp * u * Math.abs(u);
        let fr = 0;
        if (l.Lf > 0 && l.D > 0) {
          const Re = (Math.abs(u) * rhoUp * l.D) / viscosity(up.T);
          const f = Re < 2300 ? 16 / Math.max(Re, 1) : 0.0791 / Math.sqrt(Math.sqrt(Re));
          fr = 4 * f * (l.Lf / l.D) * q;
        }
        const zeta = l.mdot >= 0 ? l.zetaFwd : l.zetaRev;
        const dp = a.p + a.q - (b.p + b.q) - fr - zeta * q;
        let md = l.mdot + ((dt * l.A) / l.L) * dp;
        // choking: the mass flux through a duct cannot exceed the sonic flux ρ*·c*·A of
        // the donor state (Heywood App. C; isentropic, from stagnation ≈ cell state)
        const don = md >= 0 ? a : b;
        const rhoD = don.kind === 'boundary' ? don.p / (don.th.R * don.T) : don.mass / don.V;
        const g = don.gam;
        const mMax = rhoD * Math.sqrt(g * don.th.R * don.T) * l.A * Math.pow(2 / (g + 1), (g + 1) / (2 * (g - 1)));
        if (md > mMax) md = mMax;
        else if (md < -mMax) md = -mMax;
        // positivity: one link may not take more than half of the donor's mass in a step
        if (don.kind !== 'boundary') {
          const lim = (0.5 * don.mass) / dt;
          if (md > lim) md = lim;
          else if (md < -lim) md = -lim;
        }
        l.mdot = md;
      }
    }
    // 2) transport (donor cell)
    const obs = this.observer;
    for (const l of this.links) {
      if (l.mdot === 0) continue;
      const from = l.mdot > 0 ? l.a : l.b;
      const to = l.mdot > 0 ? l.b : l.a;
      const dm = Math.abs(l.mdot) * dt;
      // machine work enters with the flow a → b (shaft power = ṁ·w)
      const wk = l.kind === 'machine' && l.mdot > 0 ? l.w * dm : 0;
      this.wShaft += wk;
      const ov = l.kind === 'orifice' && l.donor && from === l.a ? l.donor() : null;
      const dU = (ov ? ov.h : from.h) * dm + wk;
      const y = ov ? ov.y : from.y;
      const dmb = (ov ? ov.yb : from.yb) * dm;
      const tth = ov ? ov.th : from.th;
      const tl = tth.low;
      const th = tth.high;
      const tR = tth.R;
      if (from.kind !== 'boundary') {
        for (let i = 0; i < NSPEC; i++) from.m[i] -= y[i] * dm;
        from.mb -= dmb;
        from.dm -= dm;
        from.dU -= dU - wk;
        if (!from.external) {
          const e = from.ext;
          for (let k = 0; k < 7; k++) {
            e[k] -= dm * tl[k];
            e[7 + k] -= dm * th[k];
          }
          e[14] -= dm * tR;
        }
      }
      if (to.kind !== 'boundary') {
        for (let i = 0; i < NSPEC; i++) to.m[i] += y[i] * dm;
        to.mb += dmb;
        to.dm += dm;
        to.dU += dU;
        if (!to.external) {
          const e = to.ext;
          for (let k = 0; k < 7; k++) {
            e[k] += dm * tl[k];
            e[7 + k] += dm * th[k];
          }
          e[14] += dm * tR;
        }
      }
      if (obs && l.observe) obs(l, from, to, dm, dU, dmb, y);
    }
    // 3) wall heat + state of internal nodes
    for (const n of this.nodes) {
      if (n.external) continue;
      let h = n.hWall;
      if (h < 0) {
        // Dittus–Boelter on the cell velocity
        const rho = n.mass / n.V;
        const mu = viscosity(n.T);
        const u = n.flowAbs / (rho * n.A);
        const Re = Math.max((rho * u * n.D) / mu, 1);
        const k = (mu * cpOf(n.th, n.T)) / PR;
        h = Math.max((0.023 * Math.exp(0.8 * Math.log(Re)) * PR04 * k) / n.D, 15);
      }
      const Q = h * n.wallArea * (n.T - n.Twall) * dt;
      n.dU -= Q;
      this.qWall += Q;
      this.updateState(n);
    }
  }

  /** constant-volume update of an internal node from its accumulated dU */
  updateState(n: GasNode) {
    n.U += n.dU;
    let neg = false;
    for (let i = 0; i < NSPEC; i++)
      if (n.m[i] < 0) {
        n.m[i] = 0;
        neg = true;
      }
    if (neg) this.resync(n);
    else {
      const mass = totalMass(n.m);
      const inv = 1 / mass;
      const e = n.ext;
      const lo = n.th.low;
      const hi = n.th.high;
      for (let k = 0; k < 7; k++) {
        lo[k] = e[k] * inv;
        hi[k] = e[7 + k] * inv;
      }
      n.th.R = e[14] * inv;
      n.th.M = R_UNIVERSAL / n.th.R;
      n.mass = mass;
    }
    n.T = temperatureFromU(n.th, n.U / n.mass, n.T);
    n.p = (n.mass * n.th.R * n.T) / n.V;
    n.dU = 0;
  }

  /** total internal energy of all non-boundary nodes except cylinders [J] */
  energyInternal(): number {
    let U = 0;
    for (const n of this.nodes) if (n.kind === 'volume' || n.kind === 'pipe') U += n.U;
    return U;
  }

  /** largest fraction of a node's mass moved by one link in dt (explicit limiter) */
  maxMassFraction(dt: number): number {
    let r = 0;
    for (const l of this.links) {
      const dm = Math.abs(l.mdot) * dt;
      if (dm === 0) continue;
      if (l.a.kind !== 'boundary') r = Math.max(r, dm / l.a.mass);
      if (l.b.kind !== 'boundary') r = Math.max(r, dm / l.b.mass);
    }
    return r;
  }
}
