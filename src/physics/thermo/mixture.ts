/**
 * Ideal-gas mixture thermodynamics.
 *
 * Because NASA polynomials are linear in their coefficients, the properties of a
 * mixture with mass fractions y_i are those of ONE polynomial with coefficients
 *   c_k = R_u · Σ_i (y_i / M_i) · a_ik          [J/(kg K) based]
 * so cp, h, s of any mixture cost a single polynomial evaluation
 * (Gibbs–Dalton mixture rule, Heywood ch. 3 / Merker et al.).
 *
 * Specific internal energy: u = h − R T (ideal gas).
 * Entropy: s = s°(T) − R ln(p/p_std) (+ composition-dependent mixing term, which
 * is constant for a fixed composition and therefore omitted).
 */
import { P_STD, R_UNIVERSAL } from '../constants';
import type { FuelModel } from './fuels';
import { cpR, FUEL, hR, MOLAR_MASS_FIXED, NASA_FIXED, NSPEC, sR, T_MID } from './species';

/** Composition vector: species masses [kg] or mass fractions, length NSPEC. */
export type Composition = Float64Array;

export function newComposition(): Composition {
  return new Float64Array(NSPEC);
}

/** Thermodynamic context: fixed species + the fuel of this simulation. */
export interface ThermoContext {
  fuel: FuelModel;
  /** molar masses [kg/mol] */
  M: Float64Array;
  /** NASA coefficients per species */
  low: Float64Array[];
  high: Float64Array[];
}

export function makeThermoContext(fuel: FuelModel): ThermoContext {
  const M = new Float64Array(NSPEC);
  const low: Float64Array[] = [];
  const high: Float64Array[] = [];
  for (let i = 0; i < NSPEC; i++) {
    if (i === FUEL) {
      M[i] = fuel.M;
      low.push(Float64Array.from(fuel.nasa.low));
      high.push(Float64Array.from(fuel.nasa.high));
    } else {
      M[i] = MOLAR_MASS_FIXED[i];
      low.push(Float64Array.from(NASA_FIXED[i].low));
      high.push(Float64Array.from(NASA_FIXED[i].high));
    }
  }
  return { fuel, M, low, high };
}

/** Mass-specific mixture coefficients. */
export interface MixThermo {
  low: Float64Array;
  high: Float64Array;
  /** specific gas constant [J/(kg K)] */
  R: number;
  /** molar mass [kg/mol] */
  M: number;
}

export function newMixThermo(): MixThermo {
  return { low: new Float64Array(7), high: new Float64Array(7), R: 287, M: 0.029 };
}

/**
 * Builds mixture coefficients from a vector of species masses (any scale).
 * Writes into `out` (no allocation – called every integration step).
 */
export function mixThermo(ctx: ThermoContext, m: Composition, out: MixThermo): MixThermo {
  let mt = 0;
  for (let i = 0; i < NSPEC; i++) mt += m[i];
  const lo = out.low;
  const hi = out.high;
  lo.fill(0);
  hi.fill(0);
  let nPerKg = 0;
  if (mt <= 0) {
    out.R = 287;
    out.M = 0.029;
    return out;
  }
  for (let i = 0; i < NSPEC; i++) {
    if (m[i] === 0) continue;
    const w = (R_UNIVERSAL * m[i]) / (mt * ctx.M[i]);
    nPerKg += m[i] / (mt * ctx.M[i]);
    const a = ctx.low[i];
    const b = ctx.high[i];
    for (let k = 0; k < 7; k++) {
      lo[k] += w * a[k];
      hi[k] += w * b[k];
    }
  }
  out.R = R_UNIVERSAL * nPerKg;
  out.M = 1 / nPerKg;
  return out;
}

function coeffs(t: MixThermo, T: number): Float64Array {
  return T < T_MID ? t.low : t.high;
}

/** cp [J/(kg K)] */
export function cp(t: MixThermo, T: number): number {
  return cpR(coeffs(t, T), T);
}
/** cv [J/(kg K)] */
export function cv(t: MixThermo, T: number): number {
  return cpR(coeffs(t, T), T) - t.R;
}
/** absolute specific enthalpy h [J/kg] */
export function enthalpy(t: MixThermo, T: number): number {
  return hR(coeffs(t, T), T);
}
/** absolute specific internal energy u [J/kg] */
export function intEnergy(t: MixThermo, T: number): number {
  return hR(coeffs(t, T), T) - t.R * T;
}
/** standard-state specific entropy s°(T) [J/(kg K)] */
export function entropyStd(t: MixThermo, T: number): number {
  return sR(coeffs(t, T), T);
}
/** specific entropy at pressure p [J/(kg K)] (without constant mixing term) */
export function entropy(t: MixThermo, T: number, p: number): number {
  return sR(coeffs(t, T), T) - t.R * Math.log(p / P_STD);
}
/** ratio of specific heats */
export function gamma(t: MixThermo, T: number): number {
  const c = cp(t, T);
  return c / (c - t.R);
}

const T_MIN = 150;
const T_MAX = 4500;

function clampT(T: number) {
  return T < T_MIN ? T_MIN : T > T_MAX ? T_MAX : T;
}

/** Inverts u(T) = u by Newton iteration (u monotone in T, cv > 0). */
export function temperatureFromU(t: MixThermo, u: number, Tguess: number): number {
  let T = clampT(Tguess);
  for (let it = 0; it < 30; it++) {
    const f = intEnergy(t, T) - u;
    const d = cv(t, T);
    const dT = f / d;
    T = clampT(T - dT);
    if (Math.abs(dT) < 1e-7 * T) break;
  }
  return T;
}

/** Inverts h(T) = h. */
export function temperatureFromH(t: MixThermo, h: number, Tguess: number): number {
  let T = clampT(Tguess);
  for (let it = 0; it < 30; it++) {
    const f = enthalpy(t, T) - h;
    const dT = f / cp(t, T);
    T = clampT(T - dT);
    if (Math.abs(dT) < 1e-7 * T) break;
  }
  return T;
}

/** Inverts s°(T) = s (fixed composition). */
export function temperatureFromS0(t: MixThermo, s0: number, Tguess: number): number {
  let T = clampT(Tguess);
  for (let it = 0; it < 30; it++) {
    const f = entropyStd(t, T) - s0;
    const dT = f / (cp(t, T) / T);
    T = clampT(T - dT);
    if (Math.abs(dT) < 1e-7 * T) break;
  }
  return T;
}

/** Dynamic viscosity of air-like gas, Sutherland's law [Pa s] (White, Viscous Fluid Flow). */
export function viscosity(T: number): number {
  return (1.458e-6 * T * Math.sqrt(T)) / (T + 110.4);
}

/** Total mass of a composition vector. */
export function totalMass(m: Composition): number {
  let s = 0;
  for (let i = 0; i < NSPEC; i++) s += m[i];
  return s;
}
