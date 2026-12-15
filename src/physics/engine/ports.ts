/**
 * Port-controlled gas exchange (Phase 6): two-stroke (piston-controlled exhaust and
 * transfer ports, crankcase pump with reed valve) and Wankel (rotor-controlled side
 * intake and peripheral exhaust ports).
 *
 * Two-stroke (Blair "Design and Simulation of Two-Stroke Engines" ch. 1–3; Heywood
 * ch. 6.6; Pischinger/Merker "Zweitaktmotoren"):
 *  - a port opens when the piston crown passes its upper edge. The open height is the
 *    piston drop below that edge, h(θ) = clamp(s(θ) − s_open, 0, s_BDC − s_open), with
 *    s(θ) = x_TDC − x(θ) from the exact crank kinematics; the open area is the effective
 *    (chordal) port width × h. Exhaust opens first (blow-down), then the transfer
 *    ports; both close symmetrically after BDC.
 *  - the crankcase under each piston is a gas volume that the piston underside
 *    compresses: V_cc(θ) = V_cc,min + A_p·(x(θ) − x_BDC), primary compression ratio
 *    ε_cc = V_cc,max/V_cc,min (≈ 1.3–1.5). It draws fresh mixture through a reed valve
 *    while the piston rises and delivers it through the transfer ports.
 *  - reed valve: check valve whose open area grows with the pressure difference up to
 *    full opening at Δp_full (petals as springs, inertia neglected), no back-flow.
 *  - scavenging: the cylinder is ONE zone for the thermodynamics, but the gas leaving
 *    the exhaust port during scavenging is not the cylinder mean. Its burned fraction
 *    follows the "exponential" scavenging model
 *        x_b,out = 1 − (1 − x_b)^n
 *    (n = 1: perfect mixing, Benson & Brandham; n → ∞: perfect displacement). Loop
 *    scavenging lies near n ≈ 2–3, cross scavenging near 1.3 (Blair ch. 3: measured
 *    SE–SR curves lie between the two limits). Short-circuit loss of fresh charge thus
 *    EMERGES from port timing, pressure waves and n.
 *
 * Wankel (Yamamoto "Rotary Engine"; Ansdale): side intake and peripheral exhaust ports
 * are opened and closed by the rotor apexes and flanks. Their timings are quoted in
 * eccentric-shaft degrees (intake opens after TDC, closes after BDC; exhaust opens before
 * BDC, closes after TDC). The open area follows a sin² ramp over the opening window
 * (rotor flank sweeping a port edge: area ∝ swept chord), full area A_max in the middle.
 */
import { pistonX, type Geometry } from './geometry';

export interface TwoStrokeInput {
  /** exhaust port opens [°crank after TDC] */
  exhaustOpen: number;
  /** effective total exhaust port width (main + auxiliary ports, chordal) [m] */
  exhaustWidth: number;
  /** exhaust port discharge coefficient [-] */
  exhaustCd: number;
  /** transfer ports open [°crank after TDC] */
  transferOpen: number;
  /** effective total transfer port width [m] */
  transferWidth: number;
  transferCd: number;
  /** primary (crankcase) compression ratio V_cc,max / V_cc,min [-] */
  crankcaseRatio: number;
  /** crankcase wall temperature [K] */
  crankcaseWallTemp: number;
  /** reed valve: full open flow area [m²] and discharge coefficient */
  reedArea: number;
  reedCd: number;
  /** pressure difference for full reed opening [Pa] */
  reedFullDp: number;
  /** scavenging exponent n (1 perfect mixing, ≈ 2–3 loop scavenging) [-] */
  scavengeExponent: number;
  /** expansion chamber per cylinder (header length 0: the standard exhaust system is used) */
  pipe: ExpansionChamberInput;
}

/**
 * Expansion chamber ("Resonanzauspuff", Blair ch. 5; Jennings "Two-Stroke Tuner's
 * Handbook"): header → diffuser cone → belly → baffle (reverse) cone → stinger →
 * silencer. The diffuser reflects the blow-down pulse as an expansion (suction) wave
 * that helps to pull fresh charge through the transfer ports; the baffle cone returns a
 * compression ("plugging") wave that pushes escaped charge back before the exhaust port
 * closes. Both emerge from the 1D gas dynamics; the cones are resolved as short
 * cylindrical steps (small area ratio → little Borda–Carnot loss).
 */
export interface ExpansionChamberInput {
  /** header (Krümmer) length and diameter [m]; length 0 = no expansion chamber (standard exhaust) */
  headerLength: number;
  headerDiameter: number;
  /** diffuser cone length [m] */
  diffuserLength: number;
  /** belly diameter and length [m] */
  bellyDiameter: number;
  bellyLength: number;
  /** baffle (reverse cone) length [m] */
  baffleLength: number;
  /** stinger (tail pipe) length and diameter [m] */
  stingerLength: number;
  stingerDiameter: number;
  /** silencer volume [m³] (0 = stinger opens to atmosphere) */
  silencerVolume: number;
  /** wall temperature [K] */
  wallTemp: number;
}

export const DEFAULT_EXPANSION_CHAMBER: ExpansionChamberInput = {
  headerLength: 0.3,
  headerDiameter: 0.04,
  diffuserLength: 0.3,
  bellyDiameter: 0.11,
  bellyLength: 0.25,
  baffleLength: 0.18,
  stingerLength: 0.25,
  stingerDiameter: 0.024,
  silencerVolume: 2.5e-3,
  wallTemp: 650,
};

/** cylindrical sections of the chamber, cones split into `n` steps */
export function chamberSections(c: ExpansionChamberInput, n = 5): { name: string; length: number; diameter: number }[] {
  const out: { name: string; length: number; diameter: number }[] = [{ name: 'Krümmer', length: c.headerLength, diameter: c.headerDiameter }];
  const cone = (name: string, L: number, d0: number, d1: number) => {
    if (L <= 0) return;
    for (let k = 0; k < n; k++) out.push({ name: `${name} ${k + 1}`, length: L / n, diameter: d0 + ((d1 - d0) * (k + 0.5)) / n });
  };
  cone('Diffusor', c.diffuserLength, c.headerDiameter, c.bellyDiameter);
  if (c.bellyLength > 0) out.push({ name: 'Bauch', length: c.bellyLength, diameter: c.bellyDiameter });
  cone('Gegenkonus', c.baffleLength, c.bellyDiameter, c.stingerDiameter);
  if (c.stingerLength > 0) out.push({ name: 'Endrohr', length: c.stingerLength, diameter: c.stingerDiameter });
  return out;
}

/** port → baffle distance [m] (sets the plugging-pulse timing) and → diffuser start */
export function chamberTuning(c: ExpansionChamberInput): { toDiffuser: number; toBaffle: number } {
  return { toDiffuser: c.headerLength, toBaffle: c.headerLength + c.diffuserLength + c.bellyLength + 0.5 * c.baffleLength };
}

export interface RotaryPortsInput {
  /** side intake port opens [°shaft after (gas-exchange) TDC] */
  intakeOpen: number;
  /** intake closes [°shaft after BDC] */
  intakeClose: number;
  /** peripheral exhaust port opens [°shaft before BDC] */
  exhaustOpen: number;
  /** exhaust closes [°shaft after (gas-exchange) TDC] */
  exhaustClose: number;
  /** full intake / exhaust port area per chamber [m²] */
  intakeArea: number;
  exhaustArea: number;
  intakeCd: number;
  exhaustCd: number;
}

export const DEFAULT_TWO_STROKE: TwoStrokeInput = {
  exhaustOpen: 98,
  exhaustWidth: 0.04,
  exhaustCd: 0.75,
  transferOpen: 118,
  transferWidth: 0.05,
  transferCd: 0.65,
  crankcaseRatio: 1.4,
  crankcaseWallTemp: 330,
  reedArea: 9e-4,
  reedCd: 0.6,
  reedFullDp: 15e3,
  scavengeExponent: 2.2,
  pipe: { headerLength: 0, headerDiameter: 0.04, diffuserLength: 0.3, bellyDiameter: 0.11, bellyLength: 0.25, baffleLength: 0.18, stingerLength: 0.25, stingerDiameter: 0.024, silencerVolume: 2.5e-3, wallTemp: 650 },
};

/** Mazda 13B-like timing (side intake, peripheral exhaust) */
export const DEFAULT_ROTARY_PORTS: RotaryPortsInput = {
  intakeOpen: 32,
  intakeClose: 40,
  exhaustOpen: 75,
  exhaustClose: 48,
  intakeArea: 9e-4,
  exhaustArea: 1.1e-3,
  intakeCd: 0.7,
  exhaustCd: 0.75,
};

/* ------------------------------------------------------------------ */
/* two-stroke                                                           */
/* ------------------------------------------------------------------ */

/** piston drop below TDC [m] at cycle angle θ */
function drop(g: Geometry, theta: number): number {
  return g.xTDC - pistonX(g, theta);
}

/** cycle angle (two-stroke: θ = 2·crank angle) of a crank angle after TDC */
const cyc = (g: Geometry, crankDeg: number) => crankDeg / g.k;

export interface TwoStrokePorts {
  /** effective flow area C_D·A of exhaust / transfer ports at cycle angle θ [m²] */
  exhaust: (theta: number) => number;
  transfer: (theta: number) => number;
  /** port heights [m] */
  hExhaust: number;
  hTransfer: number;
  /** timings in crank degrees (open after TDC, close = 360 − open) */
  timing: { eo: number; ec: number; to: number; tc: number; blowdown: number };
}

export function twoStrokePorts(g: Geometry, t: TwoStrokeInput): TwoStrokePorts {
  if (!(t.transferOpen > t.exhaustOpen)) throw new Error('Zweitakt: Überströmer müssen nach dem Auslass öffnen');
  if (!(t.exhaustOpen > 30 && t.transferOpen < 180)) throw new Error('Zweitakt: Steuerzeiten zwischen 30° und 180° n. OT');
  const sB = drop(g, cyc(g, 180));
  const sE = drop(g, cyc(g, t.exhaustOpen));
  const sT = drop(g, cyc(g, t.transferOpen));
  const area = (s0: number, w: number, cd: number) => (theta: number) => {
    const h = Math.min(Math.max(drop(g, theta) - s0, 0), sB - s0);
    return h > 0 ? cd * w * h : 0;
  };
  return {
    exhaust: area(sE, t.exhaustWidth, t.exhaustCd),
    transfer: area(sT, t.transferWidth, t.transferCd),
    hExhaust: sB - sE,
    hTransfer: sB - sT,
    timing: { eo: t.exhaustOpen, ec: 360 - t.exhaustOpen, to: t.transferOpen, tc: 360 - t.transferOpen, blowdown: t.transferOpen - t.exhaustOpen },
  };
}

/** crankcase volume [m³] at cycle angle θ (largest at TDC) */
export function crankcaseVolume(g: Geometry, t: TwoStrokeInput, theta: number): number {
  const vMin = g.Vd / Math.max(t.crankcaseRatio - 1, 0.05);
  return vMin + g.Ap * (pistonX(g, theta) - g.xBDC);
}

/** reed valve effective area for the pressure difference upstream − crankcase [m²] */
export function reedCdA(t: TwoStrokeInput, dp: number): number {
  if (dp <= 0) return 0;
  return t.reedCd * t.reedArea * Math.min(dp / Math.max(t.reedFullDp, 1), 1);
}

/** burned fraction of the gas leaving the exhaust port (exponential scavenging model) */
export function scavengeOutflowBurned(xb: number, n: number): number {
  const x = Math.min(Math.max(xb, 0), 1);
  return 1 - Math.pow(1 - x, Math.max(n, 1));
}

/* ------------------------------------------------------------------ */
/* Wankel                                                               */
/* ------------------------------------------------------------------ */

export interface RotaryPorts {
  intake: (theta: number) => number;
  exhaust: (theta: number) => number;
  /** windows in cycle angle [open, close] (close may exceed 360: wraps) */
  windows: { intake: [number, number]; exhaust: [number, number] };
}

/**
 * Port areas of a Wankel chamber. Cycle angle θ: 0 = firing TDC, ±180 = BDC, ±360 =
 * gas-exchange TDC; shaft angle = 1.5·θ. Intake window from gas-exchange TDC + IO
 * to BDC (θ = −180) + IC; exhaust from expansion BDC (θ = 180) − EO to TDC + EC.
 */
export function rotaryPorts(g: Geometry, r: RotaryPortsInput): RotaryPorts {
  const k = g.k;
  const iO = 360 + r.intakeOpen / k; // after gas-exchange TDC (wraps to −360 + …)
  const iC = 720 - 180 + r.intakeClose / k; // −180 + IC, expressed after 360
  const eO = 180 - r.exhaustOpen / k;
  const eC = 360 + r.exhaustClose / k;
  const shape = (o: number, c: number, Amax: number, cd: number) => (theta: number) => {
    // map θ into [o, o + 720)
    let t = theta;
    while (t < o) t += 720;
    while (t >= o + 720) t -= 720;
    if (t >= c) return 0;
    const s = Math.sin((Math.PI * (t - o)) / (c - o));
    return cd * Amax * Math.min(1, 1.6 * s * s);
  };
  return {
    intake: shape(iO, iC, r.intakeArea, r.intakeCd),
    exhaust: shape(eO, eC, r.exhaustArea, r.exhaustCd),
    windows: { intake: [iO, iC], exhaust: [eO, eC] },
  };
}

/** length of a port window in shaft degrees */
export function windowShaftDeg(g: Geometry, w: [number, number]): number {
  return (w[1] - w[0]) * g.k;
}

/**
 * Two-stroke manufacturers quote the TRAPPED compression ratio (from exhaust-port
 * closure), ε_t = V(EC)/V_c. Geometric (full-stroke) ratio for a given ε_t:
 *   V_c = A_p·s(EO)·… → V_c = (V(EC) − V_c)/(ε_t − 1),  ε = (V_d + V_c)/V_c
 */
export function geometricFromTrapped(g: Geometry, exhaustOpen: number, trapped: number): number {
  const swept = g.Ap * (g.xTDC - pistonX(g, exhaustOpen / g.k));
  const Vc = swept / Math.max(trapped - 1, 0.1);
  return (g.Vd + Vc) / Vc;
}

/** trapped compression ratio of a two-stroke geometry */
export function trappedCompressionRatio(g: Geometry, exhaustOpen: number): number {
  const swept = g.Ap * (g.xTDC - pistonX(g, exhaustOpen / g.k));
  return (swept + g.Vc) / g.Vc;
}
