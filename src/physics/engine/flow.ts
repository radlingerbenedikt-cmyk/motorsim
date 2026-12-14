/**
 * Quasi-steady compressible flow through a restriction (valve, throttle, orifice).
 *
 * Heywood, App. C (isentropic nozzle with discharge coefficient):
 *   subsonic  (p_T/p_0 > p_crit):
 *     ṁ = C_D·A_R·p_0/sqrt(R·T_0) · (p_T/p_0)^(1/γ) · sqrt( 2γ/(γ−1) · [1 − (p_T/p_0)^((γ−1)/γ)] )
 *   choked    (p_T/p_0 ≤ (2/(γ+1))^(γ/(γ−1))):
 *     ṁ = C_D·A_R·p_0/sqrt(R·T_0) · sqrt(γ) · (2/(γ+1))^((γ+1)/(2(γ−1)))
 * The sign gives direction: positive means flow from side 1 to side 2.
 */
export interface FlowSide {
  p: number;
  T: number;
  R: number;
  gamma: number;
}

export function orificeMassFlow(CdA: number, s1: FlowSide, s2: FlowSide): number {
  if (CdA <= 0) return 0;
  let up = s1;
  let pT = s2.p;
  let sign = 1;
  if (s2.p > s1.p) {
    up = s2;
    pT = s1.p;
    sign = -1;
  }
  const g = up.gamma;
  const pr = pT / up.p;
  const prCrit = Math.pow(2 / (g + 1), g / (g - 1));
  const base = (CdA * up.p) / Math.sqrt(up.R * up.T);
  let m: number;
  if (pr <= prCrit) {
    m = base * Math.sqrt(g) * Math.pow(2 / (g + 1), (g + 1) / (2 * (g - 1)));
  } else {
    const t = 1 - Math.pow(pr, (g - 1) / g);
    m = base * Math.pow(pr, 1 / g) * Math.sqrt(((2 * g) / (g - 1)) * Math.max(t, 0));
  }
  return sign * m;
}

/** Linear table interpolation with end clamping. */
export function interp1(xs: readonly number[], ys: readonly number[], x: number): number {
  const n = xs.length;
  if (x <= xs[0]) return ys[0];
  if (x >= xs[n - 1]) return ys[n - 1];
  let i = 1;
  while (xs[i] < x) i++;
  const t = (x - xs[i - 1]) / (xs[i] - xs[i - 1]);
  return ys[i - 1] + t * (ys[i] - ys[i - 1]);
}

/**
 * Typical flow-bench coefficients of modern 4-valve ports, C_f referenced to the
 * inner seat area π D²/4. Shape after Heywood ch. 6 (low lift: curtain-area
 * limited, C_f ≈ 2.2·L/D·C_D,curtain; high lift: port-limited plateau) and
 * Blair "Design and Simulation of Four-Stroke Engines" ch. 4.
 */
export const DEFAULT_INTAKE_FLOW = {
  lOverD: [0, 0.025, 0.05, 0.1, 0.15, 0.2, 0.25, 0.3, 0.35, 0.4],
  cf: [0, 0.07, 0.14, 0.28, 0.39, 0.47, 0.53, 0.56, 0.575, 0.58],
};
export const DEFAULT_EXHAUST_FLOW = {
  lOverD: [0, 0.025, 0.05, 0.1, 0.15, 0.2, 0.25, 0.3, 0.35, 0.4],
  cf: [0, 0.075, 0.15, 0.29, 0.4, 0.48, 0.53, 0.56, 0.57, 0.575],
};

/**
 * Geometric opening area of a butterfly throttle (Heywood ch. 7, throttle-body flow;
 * Harrington & Bolt, SAE 700079):
 *   A_th = (π D²/4 − D·d_shaft) · [1 − cos ψ / cos ψ₀]
 * ψ: plate angle from the perpendicular-to-flow position, ψ₀: closed angle.
 * Opening fraction 0…1 maps linearly to ψ₀ … 90°. The shaft always blocks D·d_shaft.
 * A leakage area of 0.2 % of the bore remains when closed. The discharge coefficient
 * is applied separately by the caller.
 */
export function throttleArea(D: number, shaftD: number, opening: number, psi0Deg = 7): number {
  const psi0 = (psi0Deg * Math.PI) / 180;
  const o = Math.min(Math.max(opening, 0), 1);
  const psi = psi0 + o * (Math.PI / 2 - psi0);
  const Abore = (Math.PI * D * D) / 4;
  const geo = (Abore - D * shaftD) * (1 - Math.cos(psi) / Math.cos(psi0));
  const leak = Abore * 0.002;
  return Math.max(geo, 0) + leak;
}
