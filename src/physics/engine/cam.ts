/**
 * Cam / valve-lift profile.
 *
 * Profile family ("polynomial cam"):  L(u) = L_max · (1 − u²)^n,  u = |θ − θ_c| / (Θ/2)
 * For integer n this is an even polynomial in u (n = 2: 1 − 2u² + u⁴), continuous in
 * lift, velocity and (for n ≥ 2) acceleration at the seat, like the polynomial cams of
 * Dudley (1948) / Thoren et al. (1952); smaller n gives a "fuller", more aggressive
 * profile with higher accelerations ("Schärfe"). Clearance ramps are not modelled
 * separately: the low-lift tail of the polynomial plays that role.
 *
 * Inputs mirror a cam card: duration at 1 mm lift (crank degrees), max lift, centreline
 * (intake: °KW after gas-exchange TDC; exhaust: °KW before gas-exchange TDC).
 * The seat-to-seat duration Θ follows from
 *   1 mm = L_max (1 − u₁²)^n  ⇒  u₁ = sqrt(1 − (1 mm/L_max)^(1/n)),  Θ = D₁ / u₁.
 * Duration at any checking height h: D(h) = Θ · sqrt(1 − (h/L_max)^(1/n)).
 *
 * Angle convention: simulation θ, 0 = firing TDC, gas-exchange TDC at θ = ±360°.
 */
export interface CamInput {
  /** duration at 1 mm valve lift [°KW] */
  duration1mm: number;
  /** maximum valve lift [m] */
  maxLift: number;
  /** centreline [°KW] – intake: ATDC (gas exchange), exhaust: BTDC (gas exchange) */
  centerline: number;
  /** 0 = mild … 1 = very aggressive */
  sharpness: number;
}

export interface ValveInput {
  count: number;
  /** valve head (inner seat) diameter [m] */
  diameter: number;
  /** stem diameter [m] */
  stemDiameter: number;
  cam: CamInput;
  /** flow-bench coefficient table: L/D → C_f referenced to π D²/4 */
  flowTable: { lOverD: number[]; cf: number[] };
  /** C_f(reverse) / C_f(forward) */
  reverseFactor: number;
}

export type ValveKind = 'intake' | 'exhaust';

export interface CamProfile {
  kind: ValveKind;
  Lmax: number;
  n: number;
  /** seat-to-seat duration [°KW] */
  theta: number;
  /** centre angle in simulation coordinates [°] */
  thetaC: number;
}

export function sharpnessToExponent(s: number): number {
  const c = Math.min(Math.max(s, 0), 1);
  return 3.5 - 2.0 * c;
}

export function makeCam(kind: ValveKind, c: CamInput): CamProfile {
  const n = sharpnessToExponent(c.sharpness);
  const h1 = 0.001;
  if (c.maxLift <= h1) throw new Error('Max. Ventilhub muss > 1 mm sein');
  const u1 = Math.sqrt(1 - Math.pow(h1 / c.maxLift, 1 / n));
  const theta = c.duration1mm / u1;
  const thetaC = kind === 'intake' ? -360 + c.centerline : 360 - c.centerline;
  return { kind, Lmax: c.maxLift, n, theta, thetaC };
}

/** wraps an angle difference into [-360, 360) */
export function wrap720(d: number): number {
  let x = (d + 360) % 720;
  if (x < 0) x += 720;
  return x - 360;
}

/** valve lift [m] at simulation angle θ */
export function valveLift(p: CamProfile, thetaDeg: number): number {
  const d = wrap720(thetaDeg - p.thetaC);
  const u = Math.abs(d) / (p.theta / 2);
  if (u >= 1) return 0;
  return p.Lmax * Math.pow(1 - u * u, p.n);
}

/** dL/dθ [m/°KW] */
export function valveVelocity(p: CamProfile, thetaDeg: number): number {
  const d = wrap720(thetaDeg - p.thetaC);
  const half = p.theta / 2;
  const u = Math.abs(d) / half;
  if (u >= 1) return 0;
  const dLdu = -p.Lmax * p.n * Math.pow(1 - u * u, p.n - 1) * 2 * u;
  return (dLdu / half) * Math.sign(d);
}

/** d²L/dθ² [m/°KW²] */
export function valveAcceleration(p: CamProfile, thetaDeg: number): number {
  const h = 0.05;
  return (valveVelocity(p, thetaDeg + h) - valveVelocity(p, thetaDeg - h)) / (2 * h);
}

/** duration at a checking height [°KW] */
export function durationAt(p: CamProfile, h: number): number {
  if (h >= p.Lmax) return 0;
  return p.theta * Math.sqrt(1 - Math.pow(h / p.Lmax, 1 / p.n));
}

export interface ValveTiming {
  /** intake opens, °KW BTDC (gas exchange) */
  ivo: number;
  /** intake closes, °KW ABDC */
  ivc: number;
  /** exhaust opens, °KW BBDC */
  evo: number;
  /** exhaust closes, °KW ATDC (gas exchange) */
  evc: number;
  /** valve overlap [°KW] (negative = no overlap) */
  overlap: number;
  /** lobe separation angle [° cam] */
  lsa: number;
}

/** Control timings at a checking height h (1 mm or 0.05" = 1.27 mm). */
export function valveTiming(intake: CamProfile, exhaust: CamProfile, h: number): ValveTiming {
  const di = durationAt(intake, h);
  const de = durationAt(exhaust, h);
  const icl = intake.thetaC + 360; // ATDC
  const ecl = 360 - exhaust.thetaC; // BTDC
  const ivo = di / 2 - icl;
  const ivc = icl + di / 2 - 180;
  const evo = ecl + de / 2 - 180;
  const evc = de / 2 - ecl;
  return { ivo, ivc, evo, evc, overlap: ivo + evc, lsa: (icl + ecl) / 4 };
}
