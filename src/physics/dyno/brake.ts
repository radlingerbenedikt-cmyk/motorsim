/**
 * Eddy-current dynamometer (Wirbelstrombremse).
 *
 * A toothed rotor turns between excitation coils. The field induces eddy currents in
 * the loss plates; the braking torque rises with speed and with the square of the
 * excitation current until the magnetic circuit saturates. At high speed the
 * absorbed power is limited by the cooling-water flow. Martyr & Plint, "Engine
 * Testing" (4th ed.), ch. 10 describe the characteristic envelope:
 *
 *   T_max(ω) = min( T_sat · (1 − exp(−ω/ω_k)),  P_max / ω )
 *
 * (rising branch: torque ∝ slip speed at low speed, saturating; power hyperbola).
 * The coil current lags the command:  τ · du/dt = u_cmd − u. The bare coil time
 * constant L/R is 0.1–0.3 s; dyno controllers drive the field with a current
 * controller and voltage forcing, giving an effective τ of about 30–80 ms
 * (Martyr & Plint ch. 10: response of modern eddy-current machines ≈ 0.1 s to 90 %).
 * Torque at excitation u (0…1):  T = u · T_max(ω), since T ∝ I² and u is defined
 * on the torque scale.
 *
 * An eddy-current brake can only absorb power, never drive.
 *
 * The machine is trunnion-mounted: the load cell measures the reaction torque on the
 * stator, which includes the electromagnetic torque and the rotor bearing / windage
 * drag (bearings sit in the cradle). It does NOT include the torque needed to
 * accelerate the rotor inertia J_rotor — the dyno software adds J_rotor·α
 * ("inertia compensation", Martyr & Plint ch. 10).
 */

export interface EddyBrakeInput {
  /** saturated torque at full excitation [Nm] */
  Tsat: number;
  /** characteristic speed of the rising branch [1/min] */
  nKnee: number;
  /** maximum absorbed power (cooling limit) [W] */
  Pmax: number;
  /** maximum permitted speed [1/min] */
  nMax: number;
  /** rotor inertia [kg m²] */
  J: number;
  /** field time constant [s] */
  tau: number;
  /** bearing drag: constant part [Nm] */
  dragT0: number;
  /** windage: quadratic part [Nm/(rad/s)²] */
  dragK2: number;
}

/** typical 230-kW passenger-car eddy-current dyno (estimated catalogue-type values) */
export const DEFAULT_EDDY_BRAKE: EddyBrakeInput = {
  Tsat: 750,
  nKnee: 900,
  Pmax: 230e3,
  nMax: 10000,
  J: 0.2,
  tau: 0.05,
  dragT0: 0.8,
  dragK2: 1.5e-6,
};

/**
 * eddy-current brake of a chassis dyno, directly on the roller shaft: low speed
 * (roller ≈ 300–1500 1/min), high torque; its rotor inertia is part of the roller
 * inertia (estimated catalogue-type values of a 260-kW passenger-car roller dyno)
 */
export const DEFAULT_ROLLER_BRAKE: EddyBrakeInput = {
  Tsat: 2600,
  nKnee: 180,
  Pmax: 260e3,
  nMax: 2500,
  J: 0,
  tau: 0.05,
  dragT0: 3,
  dragK2: 2e-4,
};

export function brakeCapacity(b: EddyBrakeInput, omega: number): number {
  const w = Math.max(omega, 0);
  const wk = (b.nKnee * Math.PI) / 30;
  const rise = b.Tsat * (1 - Math.exp(-w / wk));
  return w > 1e-6 ? Math.min(rise, b.Pmax / w) : 0;
}

export function brakeDrag(b: EddyBrakeInput, omega: number): number {
  const w = Math.abs(omega);
  const t = b.dragT0 * Math.min(w / 5, 1) + b.dragK2 * w * w;
  return Math.sign(omega) * t;
}

export class EddyBrake {
  /** effective excitation 0…1 (after field lag); −1…1 for the four-quadrant machine */
  u = 0;
  readonly p: EddyBrakeInput;
  /**
   * four-quadrant AC machine (road-load simulation, Martyr & Plint ch. 10): brakes and
   * motors with full torque from standstill up to the power limit, torque response
   * ≈ 10 ms. The eddy-current brake (false) only absorbs.
   */
  motoring = false;
  constructor(p: EddyBrakeInput) {
    this.p = p;
  }

  private capacity(omega: number): number {
    if (!this.motoring) return brakeCapacity(this.p, omega);
    const w = Math.max(Math.abs(omega), 1e-6);
    return Math.min(this.p.Tsat, this.p.Pmax / w);
  }

  /** advances the field lag and returns the electromagnetic torque [Nm] */
  step(uCmd: number, omega: number, dt: number): number {
    const c = Math.min(Math.max(uCmd, this.motoring ? -1 : 0), 1);
    const tau = this.motoring ? Math.min(this.p.tau, 0.01) : this.p.tau;
    // exact solution of the first-order lag over dt
    this.u = c + (this.u - c) * Math.exp(-dt / Math.max(tau, 1e-4));
    return this.u * this.capacity(omega);
  }

  /** excitation needed for a torque command (saturated) */
  command(Tcmd: number, omega: number): number {
    const cap = this.capacity(omega);
    return cap > 1e-9 ? Tcmd / cap : Math.sign(Tcmd) || 1;
  }
}
