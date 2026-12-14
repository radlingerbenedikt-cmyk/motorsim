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
 */
import { DEG } from '../constants';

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
}

export function makeGeometry(g: GeometryInput): Geometry {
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
    thetaBDC: (phiBDC - phiTDC) / DEG,
    hc: Vc / Ap,
  };
}

/** pin position x [m] at simulation angle θ [°] */
export function pistonX(g: Geometry, thetaDeg: number): number {
  const phi = thetaDeg * DEG + g.phiTDC;
  const s = g.a * Math.sin(phi) - g.pinOffset;
  return g.a * Math.cos(phi) + Math.sqrt(g.conRod * g.conRod - s * s);
}

/** dx/dθ [m/rad] */
export function pistonDxDphi(g: Geometry, thetaDeg: number): number {
  const phi = thetaDeg * DEG + g.phiTDC;
  const s = g.a * Math.sin(phi) - g.pinOffset;
  const r = Math.sqrt(g.conRod * g.conRod - s * s);
  return -g.a * Math.sin(phi) - (s * g.a * Math.cos(phi)) / r;
}

/** d²x/dθ² [m/rad²] (numerical, used for inertia forces) */
export function pistonD2xDphi2(g: Geometry, thetaDeg: number): number {
  const h = 0.01;
  return (pistonDxDphi(g, thetaDeg + h) - pistonDxDphi(g, thetaDeg - h)) / (2 * h * DEG);
}

/** Cylinder volume [m³] */
export function cylVolume(g: Geometry, thetaDeg: number): number {
  return g.Vc + g.Ap * (g.xTDC - pistonX(g, thetaDeg));
}

/** dV/dθ [m³/rad] */
export function cylDVdTheta(g: Geometry, thetaDeg: number): number {
  return -g.Ap * pistonDxDphi(g, thetaDeg);
}

/** Heat-transfer surfaces [m²] */
export function cylAreas(g: Geometry, thetaDeg: number): { head: number; piston: number; liner: number } {
  return {
    head: g.Ap * g.headAreaFactor,
    piston: g.Ap * g.pistonAreaFactor,
    liner: Math.PI * g.bore * (g.hc + g.xTDC - pistonX(g, thetaDeg)),
  };
}

/** Mean piston speed [m/s] (Heywood ch. 2) */
export function meanPistonSpeed(g: Geometry, rpm: number): number {
  return (2 * (g.xTDC - g.xBDC) * rpm) / 60;
}

/** Instantaneous piston speed [m/s] */
export function pistonSpeed(g: Geometry, thetaDeg: number, rpm: number): number {
  const omega = (rpm * 2 * Math.PI) / 60;
  return -pistonDxDphi(g, thetaDeg) * omega;
}
