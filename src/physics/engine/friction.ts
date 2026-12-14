/**
 * Friction mean effective pressure – Chen & Flynn (1965), SAE 650733:
 *   FMEP = A + B·p_max + C·S̄p + D·S̄p²
 * A: accessories/constant part, B: load (gas-force) dependent bearing & ring friction,
 * C: hydrodynamic (∝ speed), D: windage/high-speed (∝ speed²).
 * Default coefficients give total FMEP ≈ 1.0 bar at S̄p = 9 m/s and ≈ 1.6 bar at
 * 18 m/s, which matches the range of modern SI engines incl. oil/water pump
 * (Heywood ch. 13; Pischinger/Merker: total friction mep 0.8–2 bar).
 */
export interface FrictionInput {
  /** [Pa] */
  A: number;
  /** [-] (Pa per Pa of peak cylinder pressure) */
  B: number;
  /** [Pa/(m/s)] */
  C: number;
  /** [Pa/(m/s)²] */
  D: number;
}

export const DEFAULT_FRICTION: FrictionInput = {
  A: 0.3e5,
  B: 0.005,
  C: 0.04e5,
  D: 0.0009e5,
};

export function chenFlynnFmep(f: FrictionInput, pMax: number, Sp: number): number {
  return f.A + f.B * pMax + f.C * Sp + f.D * Sp * Sp;
}
