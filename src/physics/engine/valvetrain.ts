/**
 * Valve-train dynamics, variable valve actuation and valve-to-piston clearance.
 *
 * Single-degree-of-freedom valve (lumped mass at the valve, rigid cam contact):
 *   effective moving mass  m_eff = m_valve + m_retainer + m_spring/3 + m_follower,red
 *   (1/3 of the spring mass: classic Rayleigh equivalent mass of a uniform spring)
 *   contact force          N = m_eff · ẍ_cam + k·x + F₀ + c·ẋ
 * The cam can only PUSH (N ≥ 0). When N would become negative the valve separates
 * ("Ventilflattern / float") and moves ballistically under the spring:
 *   m_eff ẍ = −(k·x + F₀) − c·ẋ
 * until it meets the cam again (impact) or hits the seat (bounce, coefficient of
 * restitution e). Float limit speed from N = 0 at the most critical cam angle:
 *   ω_float = min_φ sqrt( (k·x(φ) + F₀) / (m_eff · (−d²x/dφ²)) )   for d²x/dφ² < 0
 * (Pischinger/Merker, Ventiltrieb; Norton "Cam Design and Manufacturing Handbook",
 * single-mass model). Spring surge (internal resonance) is not modelled.
 *
 * Variable valve actuation (operating-point inputs):
 *  - cam phasers (VANOS / Doppel-VANOS / VVT): shift of the lobe centreline,
 *  - Valvetronic-type variable lift: lift scaled by f, duration at 1 mm scaled by
 *    (0.35 + 0.65·f) – approximation of a continuously variable lift mechanism whose
 *    duration shrinks with lift,
 *  - VTEC-type profile switching above a switch speed.
 *
 * Valve-to-piston clearance along the valve axis (inclined by α):
 *   s(θ) = s₀ + (x_TDC − x(θ))·cos α − L_valve(θ)
 * s₀: clearance of the CLOSED valve to the piston (incl. valve pocket) at TDC.
 */
import type { CamInput, CamProfile, ValveKind } from './cam';
import { makeCam, valveAcceleration, valveLift } from './cam';
import type { Geometry } from './geometry';
import { pistonX } from './geometry';
import { DEG } from '../constants';

export interface ValveSpringInput {
  /** spring rate [N/m] */
  rate: number;
  /** installed preload at the seat [N] */
  preload: number;
  valveMass: number;
  retainerMass: number;
  springMass: number;
  /** follower mass reduced to the valve (bucket: full mass; rocker: J/i²) [kg] */
  followerMass: number;
  /** viscous damping ratio ζ [-] */
  damping: number;
  /** seat coefficient of restitution [-] */
  restitution: number;
  /** valve axis angle to the cylinder axis [°] */
  valveAngle: number;
  /** clearance of the closed valve to the piston at TDC, along the valve axis [m] */
  clearanceTDC: number;
}

export interface VvaInput {
  intakePhaser: boolean;
  exhaustPhaser: boolean;
  /** phaser authority [°KW] */
  phaserRange: number;
  valvetronic: boolean;
  /** minimum Valvetronic lift fraction */
  minLiftFraction: number;
  vtec: boolean;
  vtecSwitchRpm: number;
  intakeHigh: CamInput;
  exhaustHigh: CamInput;
}

export interface VvaState {
  /** intake cam advance [°KW], positive = earlier */
  intakeAdvance: number;
  /** exhaust cam retard [°KW], positive = later */
  exhaustRetard: number;
  /** Valvetronic lift fraction 0…1 */
  liftFraction: number;
}

export const DEFAULT_VVA_STATE: VvaState = { intakeAdvance: 0, exhaustRetard: 0, liftFraction: 1 };

export function effectiveMass(s: ValveSpringInput): number {
  return s.valveMass + s.retainerMass + s.springMass / 3 + s.followerMass;
}

/** Cam actually in use for the given VVA configuration and state. */
export function effectiveCam(kind: ValveKind, base: CamInput, vva: VvaInput, st: VvaState, rpm: number): CamInput {
  let c = { ...base };
  if (vva.vtec && rpm >= vva.vtecSwitchRpm) c = { ...(kind === 'intake' ? vva.intakeHigh : vva.exhaustHigh) };
  const clampP = (x: number) => Math.min(Math.max(x, 0), vva.phaserRange);
  if (kind === 'intake' && vva.intakePhaser) c.centerline -= clampP(st.intakeAdvance);
  if (kind === 'exhaust' && vva.exhaustPhaser) c.centerline -= clampP(st.exhaustRetard);
  if (kind === 'intake' && vva.valvetronic) {
    const f = Math.min(Math.max(st.liftFraction, vva.minLiftFraction), 1);
    c.maxLift = Math.max(c.maxLift * f, 0.0011);
    c.duration1mm = c.duration1mm * (0.35 + 0.65 * f);
  }
  return c;
}

export interface ValveDynamicsResult {
  /** lift table [m] on θ = −360 … +360 with resolution `step` */
  lift: Float64Array;
  step: number;
  /** kinematic (cam) lift for comparison */
  camLift: Float64Array;
  /** float limit speed [1/min] */
  floatRpm: number;
  /** maximum separation valve–cam [m] */
  maxSeparation: number;
  /** maximum seat bounce height [m] */
  maxBounce: number;
  /** minimum contact force [N] (negative = cam would have to pull) */
  minContactForce: number;
  /** spring force at max lift [N] */
  springForceMax: number;
  floating: boolean;
}

/**
 * Valve motion over one cycle at the given speed. The valve follows the cam until
 * the required force would be negative, then flies freely.
 */
export function valveDynamics(cam: CamProfile, spring: ValveSpringInput, rpm: number, step = 0.25): ValveDynamicsResult {
  const n = Math.round(720 / step) + 1;
  const lift = new Float64Array(n);
  const camLift = new Float64Array(n);
  const m = effectiveMass(spring);
  const k = spring.rate;
  const F0 = spring.preload;
  const omega = (rpm * 2 * Math.PI) / 60;
  const c = 2 * spring.damping * Math.sqrt(k * m);

  // float limit speed (closed form)
  let wMin = Infinity;
  let minN = Infinity;
  const degToRad2 = 1 / (DEG * DEG);
  for (let t = cam.thetaC - cam.theta / 2; t <= cam.thetaC + cam.theta / 2; t += 0.25) {
    const x = valveLift(cam, t);
    const a = valveAcceleration(cam, t) * degToRad2; // m/rad²
    const N = m * a * omega * omega + k * x + F0;
    if (N < minN) minN = N;
    if (a < 0) wMin = Math.min(wMin, Math.sqrt((k * x + F0) / (m * -a)));
  }
  const floatRpm = (wMin * 60) / (2 * Math.PI);

  // time integration (crank-angle based, sub-stepped). Start at the base circle
  // half a cycle away from the lobe so the valve is seated.
  const dt = (step * DEG) / omega;
  const sub = 8;
  const h = dt / sub;
  let x = 0;
  let v = 0;
  let inContact = true;
  let maxSep = 0;
  let maxBounce = 0;
  const startTheta = cam.thetaC + 360;
  // two passes: the first settles initial conditions, the second is recorded
  for (let pass = 0; pass < 2; pass++) {
    for (let i = 0; i < n; i++) {
      const th = startTheta + i * step;
      for (let s = 0; s < sub; s++) {
        const thS = th + (s * step) / sub;
        const xc = valveLift(cam, thS);
        const vc = ((valveLift(cam, thS + 0.01) - valveLift(cam, thS - 0.01)) / (0.02 * DEG)) * omega;
        const ac = valveAcceleration(cam, thS) * degToRad2 * omega * omega;
        if (inContact) {
          const N = m * ac + k * xc + F0 + c * vc;
          if (N < 0 && xc > 0) {
            inContact = false;
            x = xc;
            v = vc;
          } else {
            x = xc;
            v = vc;
            continue;
          }
        }
        // free flight (velocity Verlet, 2nd order – consistent with the cam's own
        // Taylor expansion so contact is not re-established spuriously)
        const acc = -(k * Math.max(x, 0) + F0) / m - (c / m) * v;
        x += v * h + 0.5 * acc * h * h;
        const acc2 = -(k * Math.max(x, 0) + F0) / m - (c / m) * v;
        v += 0.5 * (acc + acc2) * h;
        const xcN = valveLift(cam, thS + step / sub);
        if (x <= xcN && xcN > 0) {
          // re-contact with the cam
          inContact = true;
          x = xcN;
        } else if (x <= 0 && xcN <= 0) {
          // seat impact: bounce
          x = 0;
          v = Math.abs(v) * spring.restitution;
          if (v < 1e-3) {
            v = 0;
            inContact = true;
          }
        }
        if (pass === 1) {
          maxSep = Math.max(maxSep, x - xcN);
          if (xcN <= 0) maxBounce = Math.max(maxBounce, x);
        }
      }
      if (pass === 1) {
        // store on the simulation grid θ = −360 … +360
        const thGrid = th - 720 * Math.floor((th + 360) / 720);
        const j = Math.round((thGrid + 360) / step);
        if (j >= 0 && j < n) {
          lift[j] = Math.max(x, 0);
          camLift[j] = valveLift(cam, thGrid);
        }
      }
    }
  }
  lift[n - 1] = lift[0];
  camLift[n - 1] = camLift[0];
  return {
    lift,
    step,
    camLift,
    floatRpm,
    maxSeparation: maxSep,
    maxBounce,
    minContactForce: minN,
    springForceMax: k * cam.Lmax + F0,
    floating: maxSep > 1e-5 || maxBounce > 1e-5,
  };
}

/** lift from a dynamics table at simulation angle θ (linear interpolation, periodic) */
export function tableLift(r: ValveDynamicsResult, thetaDeg: number): number {
  let t = (thetaDeg + 360) % 720;
  if (t < 0) t += 720;
  const f = t / r.step;
  const i = Math.floor(f);
  const a = r.lift[i];
  const b = r.lift[Math.min(i + 1, r.lift.length - 1)];
  return a + (f - i) * (b - a);
}

export interface ClearanceResult {
  /** minimum clearance [m] (negative = contact) */
  min: number;
  /** crank angle of minimum [°] */
  theta: number;
}

/** Valve-to-piston clearance over the cycle with the actual (dynamic) lift. */
export function valvePistonClearance(g: Geometry, dyn: ValveDynamicsResult, s: ValveSpringInput): ClearanceResult {
  const cosA = Math.cos(s.valveAngle * DEG);
  let min = Infinity;
  let theta = 0;
  for (let i = 0; i < dyn.lift.length; i++) {
    const th = -360 + i * dyn.step;
    const drop = (g.xTDC - pistonX(g, th)) * cosA;
    const cl = s.clearanceTDC + drop - dyn.lift[i];
    if (cl < min) {
      min = cl;
      theta = th;
    }
  }
  return { min, theta };
}

export { makeCam };
