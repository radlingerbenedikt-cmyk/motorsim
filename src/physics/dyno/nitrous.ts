/**
 * Nitrous-oxide bottle: liquid N2O under its own vapour pressure.
 *
 * - Vapour pressure p_sat(T): ESDU 91022 correlation (as used in hybrid-rocket work),
 *     ln(p/p_c) = (T_c/T)·(b1·τ + b2·τ^1.5 + b3·τ^2.5 + b4·τ^5),  τ = 1 − T/T_c,
 *   T_c = 309.57 K, p_c = 72.51 bar → 50.5 bar at 20 °C, 62 bar (≈ 900 psi) at 28 °C.
 * - The jet is a liquid orifice: ṁ ∝ √(p_bottle − p_port). Its nominal size holds at
 *   900 psi (62.05 bar) bottle pressure – the reference pressure of the usual jet charts.
 * - Evaporation inside the bottle (the liquid that leaves is replaced by vapour above it)
 *   cools the bottle: (m·c_l + C_shell)·dT/dt = −ṁ·h_fg(T) + UA·(T_amb − T) + Q_heater.
 *   h_fg after Watson from 376 kJ/kg at the normal boiling point (184.7 K).
 *   The pressure falls during a pass; a bottle heater (thermostat) brings it back.
 * - Siphon tube: liquid flows until ≈ 4 % of the filling is left, then only vapour (the
 *   shot collapses) – the bottle is empty.
 */

const TC = 309.57;
const PC = 72.51e5;
const B = [-6.71893, 1.35966, -1.3779, -4.051];
const T_NBP = 184.7;
const HFG_NBP = 376e3;
/** jet reference pressure (900 psi) [Pa] */
export const N2O_P_REF = 62.05e5;
const CP_LIQ = 2000;
const C_SHELL = 4500;
const UA = 5;
const HEATER_W = 400;
/** heater thermostat [K]: ≈ 29 °C → ≈ 63 bar (≈ 920 psi) */
export const N2O_HEATER_T = 302.15;
const RESIDUAL = 0.04;

/** saturated vapour pressure of N2O [Pa] */
export function n2oVapourPressure(T: number): number {
  const t = Math.min(T, TC - 0.05);
  const tau = 1 - t / TC;
  return PC * Math.exp((TC / t) * (B[0] * tau + B[1] * tau ** 1.5 + B[2] * tau ** 2.5 + B[3] * tau ** 5));
}

/** latent heat of N2O [J/kg] (Watson) */
export function n2oLatentHeat(T: number): number {
  const tau = Math.max(1 - Math.min(T, TC) / TC, 0);
  return HFG_NBP * Math.pow(tau / (1 - T_NBP / TC), 0.38);
}

export class N2oBottle {
  /** N2O left [kg] */
  m: number;
  /** liquid temperature [K] */
  T: number;
  /** filling [kg] */
  readonly capacity: number;
  constructor(capacity: number, T0: number) {
    this.capacity = capacity;
    this.m = capacity;
    this.T = Math.min(T0, TC - 1);
  }

  get pressure(): number {
    return this.m > 0 ? n2oVapourPressure(this.T) : 0;
  }

  get empty(): boolean {
    return this.m <= RESIDUAL * this.capacity;
  }

  /** N2O mass flow through a jet of nominal flow ṁ_nom (at 900 psi) into a port at p_port [kg/s] */
  flow(mNom: number, pPort: number): number {
    if (this.empty || mNom <= 0) return 0;
    const dp = Math.max(this.pressure - pPort, 0);
    return mNom * Math.sqrt(dp / (N2O_P_REF - 1e5));
  }

  /** withdraw dm [kg] over dt [s]; heat exchange with the surroundings at Tamb, optional heater */
  step(dm: number, dt: number, Tamb: number, heater: boolean) {
    const out = Math.min(Math.max(dm, 0), this.m);
    const C = this.m * CP_LIQ + C_SHELL;
    let Q = -out * n2oLatentHeat(this.T) + UA * (Tamb - this.T) * dt;
    if (heater && this.T < N2O_HEATER_T) Q += Math.min(HEATER_W * dt, (N2O_HEATER_T - this.T) * C + out * n2oLatentHeat(this.T));
    this.m -= out;
    this.T = Math.min(this.T + Q / C, TC - 1);
  }
}
