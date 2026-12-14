/**
 * Physical constants and reference states.
 * All physics code works in SI units: Pa, K, m, m^3, kg, s, J, W.
 * Crank angles are in degrees (°KW), 0° = firing TDC (ZOT), cycle spans -360..+360.
 */

/** Universal gas constant [J/(mol·K)] (CODATA 2018) */
export const R_UNIVERSAL = 8.314462618;

/** Standard reference temperature for formation enthalpies [K] */
export const T_REF = 298.15;

/** Standard pressure for entropy reference [Pa] */
export const P_STD = 101325;

/** Molar masses [kg/mol] (IUPAC) */
export const MW = {
  C: 0.0120107,
  H: 0.00100794,
  O: 0.0159994,
  N: 0.0140067,
} as const;

export const DEG = Math.PI / 180;
