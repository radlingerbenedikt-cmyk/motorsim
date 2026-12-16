/**
 * Speed controller of the dynamometer (n-constant / ramp mode).
 *
 * Plant seen by the controller: shaft inertia J (integrator) in series with the
 * field lag of the eddy-current brake τ:   G(s) = 1 / (J·s·(1 + τ·s)).
 * PI controller tuned with the symmetric optimum (Kessler 1958; Föllinger,
 * "Regelungstechnik", ch. 9), which is the standard design for an integrating plant
 * with one dominant lag:
 *   K_p = J / (a·τ),   T_i = a²·τ,   K_i = K_p / T_i
 * crossover ω_c = 1/(a·τ), phase margin φ = arcsin((a² − 1)/(a² + 1)); a = 2.5 → 46°.
 * Discrete form with conditional integration (anti-windup by clamping):
 *   e = ω_set − ω  (positive → shaft too slow → LESS brake torque)
 *   T_cmd = T_ff − (K_p·e + K_i·∫e dt),  T_ff = −J·dω_set/dt (ramp feed-forward)
 * With integral action and a ramp set point the loop is of type 2: no steady error on
 * a constant-rate ramp (Martyr & Plint ch. 9, dynamometer control modes).
 */
export interface SpeedControllerInput {
  /** symmetric-optimum factor a (> 1; larger = slower, better damped) [-] */
  a: number;
}

export const DEFAULT_SPEED_CONTROLLER: SpeedControllerInput = { a: 2.5 };

export class SpeedController {
  private integral = 0;
  kp: number;
  ki: number;
  J: number;
  private readonly a: number;
  private readonly t: number;
  constructor(p: SpeedControllerInput, J: number, tau: number) {
    this.J = J;
    this.a = Math.max(p.a, 1.2);
    this.t = Math.max(tau, 0.01);
    this.kp = J / (this.a * this.t);
    this.ki = this.kp / (this.a * this.a * this.t);
  }

  /** new inertia (engine changed while running): gains follow, the integral torque is kept */
  retune(J: number) {
    const torque = this.ki * this.integral;
    this.J = J;
    this.kp = J / (this.a * this.t);
    this.ki = this.kp / (this.a * this.a * this.t);
    this.integral = this.ki > 0 ? torque / this.ki : 0;
  }

  reset(integralTorque = 0) {
    // integral state expressed so that the initial command equals integralTorque
    this.integral = this.ki > 0 ? -integralTorque / this.ki : 0;
  }

  /**
   * @returns brake torque command [Nm], limited to [0, Tmax]
   */
  /**
   * @param Tmin lowest torque command (0: brake only; < 0: four-quadrant machine can motor)
   * @param Tff  feed-forward of the load torque (road simulation: engine torque of the
   *             running cycle), so the integrator does not have to follow load steps
   */
  update(omegaSet: number, omega: number, alphaSet: number, Tmax: number, dt: number, Tmin = 0, Tff = 0): number {
    const e = omegaSet - omega;
    // feed-forward: inertia torque of the set acceleration (+ known load torque Tff)
    const ff = Tff - this.J * alphaSet;
    const raw = ff - this.kp * e - this.ki * (this.integral + e * dt);
    // conditional integration: freeze the integrator while saturated in the direction of e
    const satLow = raw <= Tmin && e > 0;
    const satHigh = raw >= Tmax && e < 0;
    if (!satLow && !satHigh) this.integral += e * dt;
    const out = ff - this.kp * e - this.ki * this.integral;
    return Math.min(Math.max(out, Tmin), Tmax);
  }
}
