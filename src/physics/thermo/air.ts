/**
 * Ambient air composition including humidity.
 *
 * Dry air: 1 mol O2 + 3.773 mol atmospheric N2 (Heywood ch. 3).
 * Water vapour: x_w = φ·p_sat(T)/p, saturation pressure from the Magnus formula
 * with the coefficients of Alduchov & Eskridge (1996), J. Appl. Meteor. 35:
 *   p_sat = 610.94 Pa · exp(17.625·t / (t + 243.04)),  t in °C.
 */
import { newComposition, type Composition } from './mixture';
import { MOLAR_MASS_FIXED, H2O, N2, O2 } from './species';
import { N2_PER_O2 } from './fuels';

export function saturationPressure(T: number): number {
  const t = T - 273.15;
  return 610.94 * Math.exp((17.625 * t) / (t + 243.04));
}

/** Mass-fraction composition of (humid) air. */
export function airComposition(T: number, p: number, relHumidity: number): Composition {
  const xw = Math.min(0.2, (relHumidity * saturationPressure(T)) / p);
  const nO2 = (1 - xw) / (1 + N2_PER_O2);
  const nN2 = nO2 * N2_PER_O2;
  const y = newComposition();
  y[O2] = nO2 * MOLAR_MASS_FIXED[O2];
  y[N2] = nN2 * MOLAR_MASS_FIXED[N2];
  y[H2O] = xw * MOLAR_MASS_FIXED[H2O];
  const s = y[O2] + y[N2] + y[H2O];
  for (let i = 0; i < y.length; i++) y[i] /= s;
  return y;
}

/** Mass of DRY air contained in a composition vector [kg] (O2 + its N2). */
export function dryAirMass(m: Composition): number {
  // Only meaningful for unburned fresh charge; O2 is the tracer.
  const nO2 = m[O2] / MOLAR_MASS_FIXED[O2];
  return nO2 * (MOLAR_MASS_FIXED[O2] + N2_PER_O2 * MOLAR_MASS_FIXED[N2]);
}
