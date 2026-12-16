/**
 * Vehicle on a chassis dynamometer (Rollenprüfstand): drivetrain, driven wheels, tyre
 * on the roller.
 *
 * Drivetrain losses (Naunheimer et al., "Fahrzeuggetriebe", Springer, ch. 4;
 * Kirchner, "Leistungsübertragung in Fahrzeuggetrieben"):
 *   - load-dependent tooth-mesh losses: efficiency η per gear mesh (≈ 0.98–0.99);
 *     power flowing engine → wheel:  T_out = η_tot · i · T_in
 *     power flowing wheel → engine (coasting): T_out = i · T_in / η_tot
 *   - load-independent drag (oil churning, seals, bearings), referred to the wheel:
 *     T_drag = c0 + c1·ω_w
 *
 * Tyre on the roller:
 *   - longitudinal force from slip with linear slip stiffness (small-slip range of the
 *     tyre characteristic, Pacejka "Tire and Vehicle Dynamics" ch. 1):
 *       F_x = C_x · F_z · s,  s = (v_wheel − v_roller)/v_wheel,  |F_x| ≤ μ·F_z
 *   - rolling resistance on a drum is higher than on a flat road because of the
 *     curvature; ISO 28580 (Clark's relation):  f_drum = f_flat · √(1 + r_tyre/R_drum)
 *     F_rr = f_drum · F_z acting at the wheel radius.
 *
 * Equivalent model used by the dyno simulation (rigid kinematics, slip treated
 * quasi-statically: the speed ratio wheel/roller is updated from the last force):
 *   ω_w = k·ω_r with k = R_r / (r_w·(1 − s)),  ω_e = i·ω_w (clutch closed)
 *   Roller:  J_r·α_r = F_x·R_r − T_brake − T_bearing
 *   Wheel:   J_w·α_w = T_axle − F_x·r_w − F_rr·r_w
 *   Axle:    T_axle  = c·i·(T_e − J_e·α_e) − T_drag − J_dl·α_w,   c = η_tot or 1/η_tot
 * Eliminating F_x gives one linear equation for α_r (see dynoSim.ts).
 */

export interface VehicleInput {
  name: string;
  /** gear ratios, 1st … nth */
  gears: number[];
  /** final drive ratio */
  finalDrive: number;
  /** gear used for the run (1-based) */
  gear: number;
  /** dynamic rolling radius [m] */
  wheelRadius: number;
  /** vehicle mass [kg] */
  mass: number;
  /** share of the weight on the driven axle [-] */
  drivenAxleShare: number;
  /** efficiency per tooth mesh [-] */
  meshEfficiency: number;
  /** number of meshes in the power path in a non-direct gear (gearbox + final drive) */
  meshes: number;
  /** drag torque at the wheels: constant part [Nm] */
  dragC0: number;
  /** drag torque at the wheels: speed-proportional part [Nm/(rad/s)] */
  dragC1: number;
  /** rotating inertia of both driven wheels incl. tyres and brake discs [kg m²] */
  wheelJ: number;
  /** driveline inertia (output shaft, differential, drive shafts) at the wheels [kg m²] */
  drivelineJ: number;
  /** clutch disc + gearbox input shaft inertia at the engine [kg m²] */
  inputJ: number;
  /** rolling resistance coefficient on a flat road [-] */
  rollingResistance: number;
  /** normalised longitudinal slip stiffness C_x [1/unit slip] */
  slipStiffness: number;
  /** friction coefficient tyre–roller [-] (road simulation: tyre–road) */
  mu: number;
  /** driven axle (road simulation: dynamic axle load shift); default from drivenAxleShare */
  drive?: 'fwd' | 'rwd' | 'awd';
  /** centre-of-gravity height / wheelbase [-] (road simulation, axle load shift), default 0.2 */
  cgRatio?: number;
}

/** example front-wheel-drive compact car with a 2.0-l engine (estimated values) */
export const DEFAULT_VEHICLE: VehicleInput = {
  name: 'Beispiel Kompaktwagen FWD, 6-Gang (geschätzt)',
  gears: [3.36, 2.1, 1.48, 1.16, 0.94, 0.78],
  finalDrive: 4.39,
  gear: 4,
  wheelRadius: 0.305,
  mass: 1250,
  drivenAxleShare: 0.6,
  meshEfficiency: 0.985,
  meshes: 2,
  dragC0: 3,
  dragC1: 0.08,
  wheelJ: 1.8,
  drivelineJ: 0.25,
  inputJ: 0.012,
  rollingResistance: 0.01,
  slipStiffness: 18,
  mu: 0.8,
};

export const G = 9.80665;

export interface RollerInput {
  /** roller radius [m] */
  radius: number;
  /** total roller inertia incl. flywheel masses [kg m²] */
  J: number;
}

export function totalRatio(v: VehicleInput): number {
  const g = v.gears[Math.min(Math.max(Math.round(v.gear), 1), v.gears.length) - 1];
  return g * v.finalDrive;
}

export function drivetrainEfficiency(v: VehicleInput): number {
  return Math.pow(v.meshEfficiency, v.meshes);
}

export function drivenAxleLoad(v: VehicleInput): number {
  return v.mass * v.drivenAxleShare * G;
}

/** ISO 28580 drum-to-flat relation (inverse): rolling resistance coefficient on the roller */
export function rollingResistanceOnRoller(v: VehicleInput, rollerRadius: number): number {
  return v.rollingResistance * Math.sqrt(1 + v.wheelRadius / rollerRadius);
}

export function dragTorque(v: VehicleInput, omegaWheel: number): number {
  if (Math.abs(omegaWheel) < 1e-6) return 0;
  return Math.sign(omegaWheel) * (v.dragC0 * Math.min(Math.abs(omegaWheel) / 2, 1) + v.dragC1 * Math.abs(omegaWheel));
}

/** slip from longitudinal force (linear range, saturated at μ) */
export function slipFromForce(v: VehicleInput, Fx: number, Fz: number): number {
  const lim = v.mu * Fz;
  const F = Math.min(Math.max(Fx, -lim), lim);
  // at the friction limit the slip grows without bound; cap at 0.3 (beyond the peak)
  if (Math.abs(Fx) >= lim) return Math.sign(Fx) * 0.3;
  return F / (v.slipStiffness * Fz);
}
