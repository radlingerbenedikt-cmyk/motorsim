/**
 * Phase 6: diesel (compression-ignition, direct injection) combustion.
 *
 * Ignition delay – Hardenburg & Hase (1979), SAE 790493 (Heywood eq. 10.37):
 *   τ_id [°KW] = (0.36 + 0.22·S̄p) · exp[ E_A·(1/(R̃·T) − 1/17190) · (21.2/(p − 12.4))^0.63 ]
 *   E_A = 618 840/(CN + 25) [J/mol],  p in bar, T in K, S̄p in m/s.
 * The correlation was fitted to the charge state at the start of injection; for an
 * injection before TDC the charge is compressed further during the delay, so the
 * state is taken isentropically at TDC (or at SOI, if later) like the published
 * applications of the correlation (Heywood ch. 10.6.4).
 *
 * Heat release – Watson, Pilley & Marzouk (1980), SAE 800029 (Heywood ch. 14.4.4):
 * a premixed and a diffusion (mixing-controlled) part,
 *   x(t) = β·f₁(t) + (1 − β)·f₂(t),     t = (θ − θ_ign)/Δθ_ref
 *   f₁ = 1 − (1 − t^K₁)^K₂,             K₁ = 2 + 1.25·10⁻⁸·(τ_id·n)^2.4,  K₂ = 5000
 *   f₂ = 1 − exp(−K₃·t^K₄),             K₃ = 14.2/φ^0.644,  K₄ = 0.79·K₃^0.25
 *   β  = 1 − a·φ^b/τ_id^c,              a = 0.926, b = 0.37, c = 0.26  (τ_id in ms)
 * with the overall equivalence ratio φ and the reference duration Δθ_ref = 125 °KW of
 * the original publication. A long ignition delay (cold, low cetane, early injection)
 * gives a large premixed fraction → steep pressure rise (diesel knock), a short delay a
 * mixing-controlled, "soft" combustion.
 */
import { R_UNIVERSAL } from '../constants';

export const WATSON_REF_DEG = 125;

export interface HardenburgInput {
  cetane: number;
  meanPistonSpeed: number;
  /** [Pa] */
  p: number;
  /** [K] */
  T: number;
}

/** ignition delay [°KW] (Hardenburg & Hase) */
export function hardenburgHaseDelay(i: HardenburgInput): number {
  const EA = 618840 / (i.cetane + 25);
  const pBar = Math.max(i.p / 1e5, 12.9);
  const ex = EA * (1 / (R_UNIVERSAL * i.T) - 1 / 17190) * Math.pow(21.2 / (pBar - 12.4), 0.63);
  return (0.36 + 0.22 * i.meanPistonSpeed) * Math.exp(ex);
}

export interface WatsonParams {
  theta0: number;
  beta: number;
  K1: number;
  K2: number;
  K3: number;
  K4: number;
  dRef: number;
}

/**
 * @param phi overall equivalence ratio (fuel/air relative to stoichiometric)
 * @param delayDeg ignition delay [°KW]
 */
export function watsonParams(theta0: number, phi: number, delayDeg: number, rpm: number): WatsonParams {
  const tauMs = (delayDeg / (6 * rpm)) * 1000;
  const ph = Math.min(Math.max(phi, 0.05), 1.2);
  const beta = Math.min(Math.max(1 - (0.926 * Math.pow(ph, 0.37)) / Math.pow(Math.max(tauMs, 0.05), 0.26), 0.02), 0.95);
  const K1 = 2 + 1.25e-8 * Math.pow(tauMs * rpm, 2.4);
  const K3 = 14.2 / Math.pow(ph, 0.644);
  return { theta0, beta, K1, K2: 5000, K3, K4: 0.79 * Math.pow(K3, 0.25), dRef: WATSON_REF_DEG };
}

export function watsonX(w: WatsonParams, theta: number): number {
  if (theta <= w.theta0) return 0;
  const t = Math.min((theta - w.theta0) / w.dRef, 1);
  const f1 = 1 - Math.pow(1 - Math.pow(t, w.K1), w.K2);
  const f2 = 1 - Math.exp(-w.K3 * Math.pow(t, w.K4));
  // normalised so that combustion is complete at t = 1
  const f2End = 1 - Math.exp(-w.K3);
  return Math.min(w.beta * f1 + (1 - w.beta) * (f2 / f2End), 1);
}

export function watsonAngleAt(w: WatsonParams, x: number): number {
  let lo = w.theta0;
  let hi = w.theta0 + w.dRef;
  for (let i = 0; i < 60; i++) {
    const mid = 0.5 * (lo + hi);
    if (watsonX(w, mid) < x) lo = mid;
    else hi = mid;
  }
  return 0.5 * (lo + hi);
}
