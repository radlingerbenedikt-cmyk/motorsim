/**
 * Wiebe mass-fraction-burned function (Wiebe 1962; Heywood ch. 9):
 *   x_b(θ) = 1 − exp(−a · ((θ − θ₀)/Δθ)^(m+1)),   a = 6.908 → x_b = 0.999 at θ₀ + Δθ
 *
 * Double Wiebe (e.g. Merker et al., "Grundlagen Verbrennungsmotoren", ch. 7):
 *   x_b = (1 − f₂)·W(θ; θ₀, Δθ₁, m₁) + f₂·W(θ; θ₀, Δθ₂, m₂)
 * component 1: main turbulent flame, component 2: slow burn-out near the walls and
 * in the crevice outflow region during late combustion.
 *
 * The parameters are NOT inputs: fitWiebe() derives m₁ and Δθ₁ such that the double
 * Wiebe reproduces the flame-development angle Δθ_d (0–10 %) and rapid-burning angle
 * Δθ_b (10–90 %) predicted by the physical burn-rate model (burnRate.ts).
 */
export const WIEBE_A = 6.908;

export interface WiebeParams {
  theta0: number;
  dur1: number;
  m1: number;
  dur2: number;
  m2: number;
  /** mass fraction burned by the slow component */
  f2: number;
}

function w(theta: number, theta0: number, dur: number, m: number): number {
  if (theta <= theta0) return 0;
  const y = (theta - theta0) / dur;
  return 1 - Math.exp(-WIEBE_A * Math.pow(y, m + 1));
}

export function wiebeX(p: WiebeParams, theta: number): number {
  return (1 - p.f2) * w(theta, p.theta0, p.dur1, p.m1) + p.f2 * w(theta, p.theta0, p.dur2, p.m2);
}

/** angle where the double Wiebe reaches fraction x (bisection) */
export function wiebeAngleAt(p: WiebeParams, x: number): number {
  let lo = p.theta0;
  let hi = p.theta0 + Math.max(p.dur1, p.dur2) * 3;
  for (let i = 0; i < 60; i++) {
    const mid = 0.5 * (lo + hi);
    if (wiebeX(p, mid) < x) lo = mid;
    else hi = mid;
  }
  return 0.5 * (lo + hi);
}

export interface WiebeFitInput {
  theta0: number;
  /** 0–10 % burn angle [°KW] */
  devAngle: number;
  /** 10–90 % burn angle [°KW] */
  rapidAngle: number;
  f2: number;
  /** Δθ₂ / Δθ₁ */
  slowFactor: number;
  m2: number;
}

export function fitWiebe(i: WiebeFitInput): WiebeParams {
  const make = (m1: number, dur1: number): WiebeParams => ({
    theta0: i.theta0,
    dur1,
    m1,
    dur2: dur1 * i.slowFactor,
    m2: i.m2,
    f2: i.f2,
  });
  const t10 = i.theta0 + i.devAngle;
  const t90 = t10 + i.rapidAngle;
  const durFor = (m1: number): number => {
    // x(t10) decreases monotonically with dur1
    let lo = 1e-3;
    let hi = 2000;
    for (let k = 0; k < 80; k++) {
      const mid = Math.sqrt(lo * hi);
      if (wiebeX(make(m1, mid), t10) > 0.1) lo = mid;
      else hi = mid;
    }
    return Math.sqrt(lo * hi);
  };
  let mLo = 0.2;
  let mHi = 8;
  for (let k = 0; k < 50; k++) {
    const m = 0.5 * (mLo + mHi);
    const g = wiebeX(make(m, durFor(m)), t90) - 0.9;
    if (g > 0) mHi = m;
    else mLo = m;
  }
  const m1 = 0.5 * (mLo + mHi);
  return make(m1, durFor(m1));
}
