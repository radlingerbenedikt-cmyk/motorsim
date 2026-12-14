/**
 * Mechanically driven superchargers (positive displacement: Roots, screw).
 * The centrifugal ("Radial") supercharger uses the compressor map of
 * compressor.ts at the belt-driven speed.
 *
 * Delivered mass flow (Stone "Introduction to Internal Combustion Engines" ch. 9;
 * Watson & Janota ch. 2): displacement per revolution V_U at the rotor speed n,
 * minus the internal leakage back through the clearances, which grows with the
 * pressure difference and is independent of speed (orifice flow) – so the volumetric
 * efficiency falls at low speed and high pressure ratio:
 *
 *   ṁ = ρ₁·V_U·n − C_L·A_gap·√(2·ρ₁·Δp)
 *
 * Indicated work per kg of delivered air:
 *  - Roots (no internal compression): the gas is pushed out against p₂ and
 *    compressed by backflow (isochoric): w = (p₂ − p₁)/ρ₁ (Stone ch. 9);
 *  - screw (Lysholm) with built-in volume ratio v_i: isentropic to
 *    p_i = p₁·v_i^κ, then isochoric to p₂:
 *      w = c_p·T₁·(v_i^(κ−1) − 1) + (p₂ − p_i)/(ρ₁·v_i)
 *    (over-compression if p₂ < p_i costs work as well).
 * The leakage is compressed and re-expanded: its work counts as loss, i.e. the
 * work of the displaced (not of the delivered) mass enters the gas. The drive power
 * additionally covers the mechanical losses (η_m).
 */

export type SuperchargerKind = 'roots' | 'screw' | 'radial';

export interface PdState {
  mdot: number;
  /** work per kg delivered to the gas [J/kg] */
  w: number;
  /** shaft power from the crankshaft [W] */
  power: number;
}

const KAPPA = 1.4;

export function displacementCompressor(
  kind: 'roots' | 'screw',
  dispPerRev: number,
  rotorRps: number,
  leakArea: number,
  volumeRatio: number,
  mechEff: number,
  p1: number,
  T1: number,
  p2: number,
  R: number,
  cp: number,
): PdState {
  const rho1 = p1 / (R * T1);
  const mDisp = rho1 * dispPerRev * Math.max(rotorRps, 0);
  const dp = p2 - p1;
  const leak = 0.6 * leakArea * Math.sqrt(2 * rho1 * Math.abs(dp)) * Math.sign(dp);
  const mdot = mDisp - leak;
  let wDisp: number;
  if (kind === 'roots') {
    wDisp = dp / rho1;
  } else {
    const pi = p1 * Math.pow(volumeRatio, KAPPA);
    wDisp = cp * T1 * (Math.pow(volumeRatio, KAPPA - 1) - 1) + (p2 - pi) / (rho1 * volumeRatio);
  }
  const workGas = Math.max(mDisp * wDisp, 0);
  return { mdot, w: mdot > 1e-6 ? workGas / mdot : 0, power: workGas / Math.max(mechEff, 0.3) };
}
