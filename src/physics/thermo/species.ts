/**
 * Species thermodynamic data (ideal gas).
 *
 * Model: NASA 7-coefficient polynomials (two ranges, split at 1000 K):
 *   cp/R   = a1 + a2 T + a3 T^2 + a4 T^3 + a5 T^4
 *   h/(RT) = a1 + a2 T/2 + a3 T^2/3 + a4 T^3/4 + a5 T^4/5 + a6/T
 *   s°/R   = a1 ln T + a2 T + a3 T^2/2 + a4 T^3/3 + a5 T^4/4 + a7
 * Source: McBride, Gordon & Reno, NASA TM-4513 (1993); coefficient values from
 * the GRI-Mech 3.0 thermodynamic database (Smith et al., 1999). Enthalpies are
 * ABSOLUTE (they include the enthalpy of formation at 298.15 K), so heat release
 * in combustion is not an input: it follows from conservation of energy between
 * reactants and products (Heywood, Internal Combustion Engine Fundamentals, ch. 3 and 4).
 *
 * Argon (0.93 vol-% of air) is lumped into N2 as "atmospheric nitrogen"
 * (M = 28.16 g/mol, 3.773 mol per mol O2; Heywood ch. 3). This reproduces the
 * molar mass of dry air (28.96 g/mol) exactly; the cp error of treating Ar as N2
 * is < 0.4 %.
 */
import { MW as AW, R_UNIVERSAL } from '../constants';

/** Species indices of the composition vector used everywhere in the engine model. */
export const N2 = 0;
export const O2 = 1;
export const CO2 = 2;
export const H2O = 3;
export const CO = 4;
export const H2 = 5;
/** Fuel vapour (the actual fuel is set per simulation, see fuels.ts). */
export const FUEL = 6;
export const NSPEC = 7;

export const SPECIES_NAMES = ['N2', 'O2', 'CO2', 'H2O', 'CO', 'H2', 'Kraftstoff'] as const;

/** Coefficients [low(200–1000 K) a1..a7, high(1000–3500 K) a1..a7] */
export interface Nasa7 {
  low: readonly number[];
  high: readonly number[];
}

export const T_MID = 1000;

/**
 * Molar masses [kg/mol] of the fixed species, built from the IUPAC atomic masses so
 * that atom balances in combustion close to machine precision.
 */
export const MOLAR_MASS_FIXED: readonly number[] = [
  0.02816, // N2 – 'atmospheric nitrogen' incl. Ar, M = 28.16 g/mol (Heywood ch. 3)
  2 * AW.O, // O2
  AW.C + 2 * AW.O, // CO2
  2 * AW.H + AW.O, // H2O
  AW.C + AW.O, // CO
  2 * AW.H, // H2
];

/** GRI-Mech 3.0 coefficients. */
export const NASA_FIXED: readonly Nasa7[] = [
  {
    // N2
    low: [3.298677, 1.4082404e-3, -3.963222e-6, 5.641515e-9, -2.444854e-12, -1020.8999, 3.950372],
    high: [2.92664, 1.4879768e-3, -5.68476e-7, 1.0097038e-10, -6.753351e-15, -922.7977, 5.980528],
  },
  {
    // O2
    low: [3.78245636, -2.99673416e-3, 9.84730201e-6, -9.68129509e-9, 3.24372837e-12, -1063.94356, 3.65767573],
    high: [3.28253784, 1.48308754e-3, -7.57966669e-7, 2.09470555e-10, -2.16717794e-14, -1088.45772, 5.45323129],
  },
  {
    // CO2
    low: [2.35677352, 8.98459677e-3, -7.12356269e-6, 2.45919022e-9, -1.43699548e-13, -48371.9697, 9.90105222],
    high: [3.85746029, 4.41437026e-3, -2.21481404e-6, 5.23490188e-10, -4.72084164e-14, -48759.166, 2.27163806],
  },
  {
    // H2O
    low: [4.19864056, -2.0364341e-3, 6.52040211e-6, -5.48797062e-9, 1.77197817e-12, -30293.7267, -0.849032208],
    high: [3.03399249, 2.17691804e-3, -1.64072518e-7, -9.7041987e-11, 1.68200992e-14, -30004.2971, 4.9667701],
  },
  {
    // CO
    low: [3.57953347, -6.1035368e-4, 1.01681433e-6, 9.07005884e-10, -9.04424499e-13, -14344.086, 3.50840928],
    high: [2.71518561, 2.06252743e-3, -9.98825771e-7, 2.30053008e-10, -2.03647716e-14, -14151.8724, 7.81868772],
  },
  {
    // H2
    low: [2.34433112, 7.98052075e-3, -1.9478151e-5, 2.01572094e-8, -7.37611761e-12, -917.935173, 0.683010238],
    high: [3.3372792, -4.94024731e-5, 4.99456778e-7, -1.79566394e-10, 2.00255376e-14, -950.158922, -3.20502331],
  },
];

/** cp/R of one coefficient set */
export function cpR(a: ArrayLike<number>, T: number): number {
  return a[0] + T * (a[1] + T * (a[2] + T * (a[3] + T * a[4])));
}
/** h/R [K] of one coefficient set (h/(RT) · T) */
export function hR(a: ArrayLike<number>, T: number): number {
  return T * (a[0] + T * (a[1] / 2 + T * (a[2] / 3 + T * (a[3] / 4 + T * (a[4] / 5))))) + a[5];
}
/** s°/R of one coefficient set */
export function sR(a: ArrayLike<number>, T: number): number {
  return a[0] * Math.log(T) + T * (a[1] + T * (a[2] / 2 + T * (a[3] / 3 + T * (a[4] / 4)))) + a[6];
}

export function nasaCoeffs(s: Nasa7, T: number): readonly number[] {
  return T < T_MID ? s.low : s.high;
}

/** Molar properties of a single species (mainly for tests/diagnostics). */
export function speciesCp(s: Nasa7, T: number): number {
  return R_UNIVERSAL * cpR(nasaCoeffs(s, T), T);
}
export function speciesH(s: Nasa7, T: number): number {
  return R_UNIVERSAL * hR(nasaCoeffs(s, T), T);
}
export function speciesS(s: Nasa7, T: number): number {
  return R_UNIVERSAL * sR(nasaCoeffs(s, T), T);
}
