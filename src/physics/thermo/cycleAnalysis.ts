/**
 * Thermodynamic evaluation of a simulated cycle for teaching plots:
 *  - ideal constant-volume (Otto) comparison cycle through the real IVC state,
 *  - T-s path of the cylinder charge (ideal gas, constant properties),
 *  - polytropic exponent n = −d ln p / d ln V,
 *  - energy balance of the fuel energy (brake work, friction, pumping, wall heat, exhaust).
 * References: Heywood ch. 5 (ideal cycles), ch. 3/4 (properties); Pischinger/Merker
 * "Grundlagen Verbrennungsmotoren" (Gleichraumprozess, Energiebilanz).
 */

export interface IdealCycle {
  /** closed path: compression, constant-volume heat addition, expansion, constant-volume heat rejection */
  V: number[];
  p: number[];
  T: number[];
  /** thermal efficiency 1 − ε^(1−κ) */
  eta: number;
  /** work per cycle and cylinder [J] */
  W: number;
  pMax: number;
  TMax: number;
}

/**
 * Ideal Otto cycle (constant κ) from the IVC state with the heat Q [J] of one cylinder
 * added at TDC. Vmax: cylinder volume at BDC [m³], eps: compression ratio, m: trapped mass [kg].
 */
export function idealOtto(p1: number, T1: number, Vmax: number, eps: number, Q: number, m: number, kappa = 1.35, R = 287, n = 60): IdealCycle {
  const Vc = Vmax / eps;
  const cv = R / (kappa - 1);
  const V: number[] = [];
  const p: number[] = [];
  const T: number[] = [];
  // 1 → 2 isentropic compression
  for (let i = 0; i <= n; i++) {
    const v = Vmax - ((Vmax - Vc) * i) / n;
    const pp = p1 * Math.pow(Vmax / v, kappa);
    V.push(v);
    p.push(pp);
    T.push((pp * v) / (m * R));
  }
  const T2 = T[T.length - 1];
  const p2 = p[p.length - 1];
  // 2 → 3 heat addition at constant volume
  const T3 = T2 + Q / (m * cv);
  const p3 = (p2 * T3) / T2;
  // 3 → 4 isentropic expansion
  for (let i = 0; i <= n; i++) {
    const v = Vc + ((Vmax - Vc) * i) / n;
    const pp = p3 * Math.pow(Vc / v, kappa);
    V.push(v);
    p.push(pp);
    T.push((pp * v) / (m * R));
  }
  // 4 → 1 heat rejection at constant volume
  V.push(Vmax);
  p.push(p1);
  T.push(T1);
  const eta = 1 - Math.pow(eps, 1 - kappa);
  return { V, p, T, eta, W: eta * Q, pMax: p3, TMax: T3 };
}

/** specific entropy relative to the first point, s − s₀ = c_p ln(T/T₀) − R ln(p/p₀) [J/(kg K)] */
export function entropyPath(p: ArrayLike<number>, T: ArrayLike<number>, cp = 1150, R = 287, i0 = 0): number[] {
  const out: number[] = [];
  const p0 = p[i0];
  const T0 = T[i0];
  for (let i = 0; i < p.length; i++) out.push(p[i] > 0 && T[i] > 0 ? cp * Math.log(T[i] / T0) - R * Math.log(p[i] / p0) : NaN);
  return out;
}

/** local polytropic exponent n = −Δln p / Δln V (NaN where the volume hardly changes) */
export function polytropicExponent(p: ArrayLike<number>, V: ArrayLike<number>): number[] {
  const out: number[] = [];
  for (let i = 0; i < p.length; i++) {
    const a = Math.max(i - 1, 0);
    const b = Math.min(i + 1, p.length - 1);
    const dlv = Math.log(V[b] / V[a]);
    const dlp = Math.log(p[b] / p[a]);
    out.push(Math.abs(dlv) > 2e-3 && Number.isFinite(dlp) ? -dlp / dlv : NaN);
  }
  return out;
}

export interface EnergySplit {
  /** fuel energy per cycle [J] (all cylinders) */
  fuel: number;
  brake: number;
  friction: number;
  pumping: number;
  wall: number;
  /** exhaust enthalpy, incomplete combustion and the rest */
  exhaust: number;
  etaBrake: number;
  etaIndicatedGross: number;
  etaMech: number;
}

export function energySplit(r: { Qfuel: number; Wgross: number; Wnet: number; fmep: number; bmep: number; displacement: number; Qwall: number }): EnergySplit {
  const fuel = r.Qfuel;
  const brake = r.bmep * r.displacement;
  const friction = r.fmep * r.displacement;
  const pumping = r.Wgross - r.Wnet;
  const wall = r.Qwall;
  const exhaust = fuel - r.Wgross - wall;
  return {
    fuel,
    brake,
    friction,
    pumping,
    wall,
    exhaust,
    etaBrake: fuel > 0 ? brake / fuel : NaN,
    etaIndicatedGross: fuel > 0 ? r.Wgross / fuel : NaN,
    etaMech: r.Wnet > 0 ? brake / r.Wnet : NaN,
  };
}
