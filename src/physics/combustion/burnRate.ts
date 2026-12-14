/**
 * Burn-duration model for premixed (spark-ignition) combustion.
 *
 * Based on the turbulent entrainment ("eddy burn-up") concept of Blizard & Keck (1974)
 * and Tabaczynski et al. (1977), summarised in Heywood ch. 9:
 *   - turbulence intensity at TDC scales with mean piston speed:  u' = c_t · S̄p
 *     (Heywood ch. 8: u'_TDC ≈ 0.5·S̄p without swirl; tumble/squish raise c_t)
 *   - integral length scale ≈ clearance height:  L_I = h_c          (Heywood ch. 8)
 *   - Taylor microscale (isotropic turbulence, Heywood ch. 8):
 *       λ_T = L_I · sqrt(15) · Re_t^−0.5,   Re_t = u'·L_I/ν
 *   - characteristic eddy burn-up time:  τ_b = λ_T / S_L            (Heywood ch. 9)
 *   - entrainment velocity u_e = u' + S_L; the flame front moves relative to the walls
 *     with σ·u_e, σ = ρ_u/ρ_b (expansion ratio of the burned gas).
 *
 * From these the two characteristic burn angles follow:
 *   flame development (0–10 %):   Δt_d = C_d · τ_b
 *   rapid burning   (10–90 %):    Δt_b = C_r · R_f / (σ·u_e) + τ_b,  R_f = flame travel
 *                                 distance (B/2 for a central plug)
 *   Δθ = 6·n·Δt   (n in rpm, Δt in s, θ in °KW)
 *
 * The model therefore reproduces the well-known trends (Heywood ch. 9):
 *  - burn angle in °KW rises only weakly with speed (turbulence scales with S̄p),
 *  - lean or diluted (residual/EGR) mixtures burn slower (via S_L),
 *  - late spark (lower p, T at flame start) lengthens combustion,
 *  - more charge motion (c_t) shortens it.
 *
 * Calibration constants C_d, C_r: fitted ONCE against typical burn angles of
 * modern 4-valve engines (Heywood ch. 9: 0–10 % ≈ 15–25°KW, 10–90 % ≈ 20–35°KW
 * at mid speed, full load). They are global (not per preset) and documented here.
 */
import { laminarFlameSpeed, type FuelModel } from '../thermo/fuels';
import { viscosity } from '../thermo/mixture';

export const C_DEV = 2.6;
export const C_RAPID = 1.0;

export interface BurnInput {
  fuel: FuelModel;
  bore: number;
  /** clearance height [m] */
  hc: number;
  meanPistonSpeed: number;
  rpm: number;
  /** turbulence factor c_t (u'/S̄p) */
  turbulence: number;
  /** characteristic unburned state for the flame (≈ at TDC or at spark if later) */
  p: number;
  Tu: number;
  /** unburned density [kg/m³] */
  rhoU: number;
  phi: number;
  /** burned-gas mass fraction in the charge (residual + EGR) */
  xr: number;
  /** expansion ratio ρ_u/ρ_b */
  sigma: number;
  /** flame travel distance [m] */
  flameTravel: number;
}

export interface BurnResult {
  SL: number;
  uPrime: number;
  taylorScale: number;
  tauB: number;
  devAngle: number;
  rapidAngle: number;
}

export function burnAngles(i: BurnInput): BurnResult {
  const SL = laminarFlameSpeed(i.fuel, i.phi, i.Tu, i.p, i.xr);
  const uPrime = Math.max(i.turbulence * i.meanPistonSpeed, 0.1);
  const LI = i.hc;
  const nu = viscosity(i.Tu) / i.rhoU;
  const Ret = (uPrime * LI) / nu;
  const lambdaT = LI * Math.sqrt(15) * Math.pow(Ret, -0.5);
  const tauB = lambdaT / SL;
  const degPerSec = 6 * i.rpm;
  const tDev = C_DEV * tauB;
  const tRapid = (C_RAPID * i.flameTravel) / (i.sigma * (uPrime + SL)) + tauB;
  const clamp = (x: number) => Math.min(Math.max(x, 3), 150);
  return {
    SL,
    uPrime,
    taylorScale: lambdaT,
    tauB,
    devAngle: clamp(tDev * degPerSec),
    rapidAngle: clamp(tRapid * degPerSec),
  };
}
