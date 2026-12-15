/**
 * Crank-slider kinematics with piston-pin offset (Desachsierung).
 *
 * Crank radius a = S/2, connecting-rod length l, pin offset e (perpendicular to
 * the cylinder axis). With φ the crank angle measured from the cylinder axis,
 * the distance crank axis → piston pin is (Heywood ch. 2 generalised for offset,
 * cf. Pischinger/Merker "Verbrennungsmotoren", Kurbeltrieb):
 *   x(φ) = a·cos φ + sqrt(l² − (a·sin φ − e)²)
 * TDC/BDC are where crank and rod are aligned:
 *   x_TDC = sqrt((l + a)² − e²),  x_BDC = sqrt((l − a)² − e²)
 * so with offset the effective stroke is slightly larger than 2a and TDC is
 * shifted by φ_TDC = asin(e/(l + a)). The simulation angle θ is defined as
 * θ = φ − φ_TDC, i.e. θ = 0 is the TRUE top dead centre.
 *
 * Cylinder volume: V(θ) = V_c + A_p·(x_TDC − x),  V_c = V_d/(ε − 1)   (Heywood ch. 2)
 * Combustion-chamber surface: A = A_head + A_crown + π·B·(h_c + x_TDC − x)
 * with h_c = V_c/A_p (equivalent clearance height) – liner exposed above the piston.
 *
 * Working-cycle angle θ vs. shaft angle (Phase 6: two-stroke and Wankel)
 * ---------------------------------------------------------------------
 * The whole simulation runs on the WORKING-CYCLE angle θ ∈ [−360°, 360°): θ = 0 is the
 * firing top dead centre, ±360° the gas-exchange dead centre. The shaft turns by
 * k·θ (k = shaft degrees per cycle degree):
 *  - four-stroke  ('crank4'): k = 1   – 720° crank per cycle;
 *  - two-stroke   ('crank2'): k = 1/2 – one revolution per cycle, θ = ±360° is BDC,
 *    where the ports are open (scavenging);
 *  - Wankel       ('rotary'): k = 3/2 – each of the three chambers of a rotor runs a
 *    four-stroke cycle in three revolutions of the eccentric shaft (1080°).
 * All functions below take θ (cycle angle); derivatives dx/dφ are taken with respect to
 * the SHAFT angle φ, so the crank torque T = −p·A_p·dx/dφ holds for all three.
 *
 * Wankel chamber (Ansdale "The Wankel RC Engine"; Yamamoto "Rotary Engine"; trochoid
 * with eccentricity e, generating radius R, rotor width b):
 *   V(α) = V_min + V_h/2·(1 − cos(2α/3)),   V_h = 3√3·R·e·b   (α eccentric-shaft angle)
 * which with α = 1.5·θ is a pure cosine in θ – the chamber behaves like a crank
 * train with an infinitely long rod and an "equivalent piston" of area A = √3·R·b
 * (projected rotor flank) and equivalent stroke 3e. Torque: T = p·dV/dα.
 */
import { DEG } from '../constants';

export type Kinematics = 'crank4' | 'crank2' | 'rotary';

export interface RotaryGeometryInput {
  /** eccentricity e [m] */
  e: number;
  /** generating radius R (rotor centre → apex) [m] */
  R: number;
  /** rotor / housing width b [m] */
  b: number;
}

export interface GeometryInput {
  /** bore [m] */
  bore: number;
  /** stroke [m] (2 × crank radius) */
  stroke: number;
  /** connecting rod length, centre to centre [m] */
  conRod: number;
  /** piston-pin offset [m] */
  pinOffset: number;
  /** geometric compression ratio ε [-] */
  compressionRatio: number;
  /** head surface relative to bore area (flat = 1, pent-roof ≈ 1.15–1.3) */
  headAreaFactor: number;
  /** piston crown surface relative to bore area (flat = 1, domed/bowl > 1) */
  pistonAreaFactor: number;
  /** crank train of a four-stroke (default), two-stroke or Wankel rotor (Phase 6) */
  kinematics?: Kinematics;
  /** Wankel only: trochoid dimensions (bore/stroke/rod are then derived) */
  rotary?: RotaryGeometryInput;
}

export interface Geometry extends GeometryInput {
  a: number;
  Ap: number;
  /** displacement per cylinder [m³] (computed from kinematics) */
  Vd: number;
  /** clearance volume [m³] */
  Vc: number;
  xTDC: number;
  xBDC: number;
  phiTDC: number;
  /** angle of BDC relative to true TDC [°] (180° without offset) */
  thetaBDC: number;
  /** equivalent clearance height [m] */
  hc: number;
  kin: Kinematics;
  /** shaft degrees per working-cycle degree (four-stroke 1, two-stroke 1/2, Wankel 3/2) */
  k: number;
  /** shaft revolutions per working cycle of one cylinder / chamber (= 2k) */
  revsPerCycle: number;
}

/** shaft degrees per cycle degree of a kinematics */
export function cycleFactor(kin: Kinematics | undefined): number {
  return kin === 'crank2' ? 0.5 : kin === 'rotary' ? 1.5 : 1;
}

export function makeGeometry(g: GeometryInput): Geometry {
  const kin: Kinematics = g.kinematics ?? 'crank4';
  const k = cycleFactor(kin);
  if (kin === 'rotary') {
    const r = g.rotary;
    if (!r || !(r.e > 0 && r.R > 3 * r.e && r.b > 0)) throw new Error('Kreiskolben: e > 0, R > 3·e und Breite > 0 nötig');
    if (g.compressionRatio <= 1) throw new Error('Verdichtung muss > 1 sein');
    const Ap = Math.sqrt(3) * r.R * r.b;
    const S = 3 * r.e;
    const Vd = Ap * S;
    const Vc = Vd / (g.compressionRatio - 1);
    // "rod" = very long (pure cosine); xTDC chosen as a nominal 2R
    const xTDC = 2 * r.R;
    return {
      ...g,
      bore: Math.sqrt((4 * Ap) / Math.PI),
      stroke: S,
      conRod: 1e3,
      pinOffset: 0,
      a: S / 2,
      Ap,
      Vd,
      Vc,
      xTDC,
      xBDC: xTDC - S,
      phiTDC: 0,
      thetaBDC: 180,
      hc: Vc / Ap,
      kin,
      k,
      revsPerCycle: 2 * k,
    };
  }
  const a = g.stroke / 2;
  const l = g.conRod;
  const e = g.pinOffset;
  if (l <= a + Math.abs(e)) throw new Error('Pleuel zu kurz für Hub/Desachsierung');
  if (g.compressionRatio <= 1) throw new Error('Verdichtung muss > 1 sein');
  const Ap = (Math.PI * g.bore * g.bore) / 4;
  const xTDC = Math.sqrt((l + a) ** 2 - e * e);
  const xBDC = Math.sqrt((l - a) ** 2 - e * e);
  const Vd = Ap * (xTDC - xBDC);
  const Vc = Vd / (g.compressionRatio - 1);
  const phiTDC = Math.asin(e / (l + a));
  const phiBDC = Math.PI + Math.asin(e / (l - a));
  return {
    ...g,
    a,
    Ap,
    Vd,
    Vc,
    xTDC,
    xBDC,
    phiTDC,
    thetaBDC: (phiBDC - phiTDC) / DEG / k,
    hc: Vc / Ap,
    kin,
    k,
    revsPerCycle: 2 * k,
  };
}

/**
 * Nominal displacement as quoted by manufacturers [m³]: Σ swept volume of the
 * cylinders; Wankel: chamber volume × number of ROTORS (Mazda convention, 2 × 654 cm³
 * for the 13B), i.e. the chambers counted once per rotor.
 */
export function nominalDisplacement(g: Geometry, nCyl: number): number {
  return g.kin === 'rotary' ? (g.Vd * nCyl) / 3 : g.Vd * nCyl;
}

/** pin position x [m] at cycle angle θ [°] */
export function pistonX(g: Geometry, thetaDeg: number): number {
  if (g.kin === 'rotary') return g.xTDC - (g.stroke / 2) * (1 - Math.cos(thetaDeg * DEG));
  const phi = thetaDeg * g.k * DEG + g.phiTDC;
  const s = g.a * Math.sin(phi) - g.pinOffset;
  return g.a * Math.cos(phi) + Math.sqrt(g.conRod * g.conRod - s * s);
}

/** dx/dφ [m/rad] at cycle angle θ, φ = SHAFT angle */
export function pistonDxDphi(g: Geometry, thetaDeg: number): number {
  if (g.kin === 'rotary') return (-(g.stroke / 2) * Math.sin(thetaDeg * DEG)) / g.k;
  const phi = thetaDeg * g.k * DEG + g.phiTDC;
  const s = g.a * Math.sin(phi) - g.pinOffset;
  const r = Math.sqrt(g.conRod * g.conRod - s * s);
  return -g.a * Math.sin(phi) - (s * g.a * Math.cos(phi)) / r;
}

/** d²x/dφ² [m/rad²] (shaft angle; numerical, used for inertia forces) */
export function pistonD2xDphi2(g: Geometry, thetaDeg: number): number {
  const h = 0.01;
  return (pistonDxDphi(g, thetaDeg + h) - pistonDxDphi(g, thetaDeg - h)) / (2 * h * g.k * DEG);
}

/** Cylinder volume [m³] */
export function cylVolume(g: Geometry, thetaDeg: number): number {
  return g.Vc + g.Ap * (g.xTDC - pistonX(g, thetaDeg));
}

/** dV/dφ [m³/rad] (shaft angle) */
export function cylDVdTheta(g: Geometry, thetaDeg: number): number {
  return -g.Ap * pistonDxDphi(g, thetaDeg);
}

/** Heat-transfer surfaces [m²] */
export function cylAreas(g: Geometry, thetaDeg: number): { head: number; piston: number; liner: number } {
  if (g.kin === 'rotary' && g.rotary) {
    // trochoid housing arc ≈ rotor flank chord × 1.1, rotor flank incl. recess,
    // two side housings with the chamber cross-section V/b
    const flank = Math.sqrt(3) * g.rotary.R * g.rotary.b;
    return { head: 1.1 * flank * g.headAreaFactor, piston: flank * g.pistonAreaFactor, liner: (2 * cylVolume(g, thetaDeg)) / g.rotary.b };
  }
  return {
    head: g.Ap * g.headAreaFactor,
    piston: g.Ap * g.pistonAreaFactor,
    liner: Math.PI * g.bore * (g.hc + g.xTDC - pistonX(g, thetaDeg)),
  };
}

/**
 * Mean piston speed [m/s] at SHAFT speed rpm (Heywood ch. 2). Wankel: the mean sliding
 * speed of the rotor flank along the housing, 2π·R·n/3 (rotor turns at n/3) – the
 * characteristic gas velocity used for heat transfer and turbulence.
 */
export function meanPistonSpeed(g: Geometry, rpm: number): number {
  if (g.kin === 'rotary' && g.rotary) return (2 * Math.PI * g.rotary.R * rpm) / 180;
  return (2 * (g.xTDC - g.xBDC) * rpm) / 60;
}

/** Instantaneous piston speed [m/s] at cycle angle θ and shaft speed rpm */
export function pistonSpeed(g: Geometry, thetaDeg: number, rpm: number): number {
  const omega = (rpm * 2 * Math.PI) / 60;
  return -pistonDxDphi(g, thetaDeg) * omega;
}
