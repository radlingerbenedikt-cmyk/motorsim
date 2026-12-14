/**
 * Port-injection fuel transport: wall film and incomplete vaporisation.
 *
 * Wall film ("x-τ model", Aquino, SAE 810494, 1981; Hendricks & Sorenson,
 * SAE 910257; Heywood ch. 7.6.3): of the fuel injected into the port the fraction X
 * deposits on the port wall and intake valve and forms a film; the rest enters the
 * cylinder with the air. The film evaporates with the time constant τ:
 *
 *   dm_f/dt = X·ṁ_inj − m_f/τ
 *   ṁ_cyl  = (1 − X)·ṁ_inj + m_f/τ
 *
 * In the steady state the film is transparent (ṁ_cyl = ṁ_inj). On tip-in the larger
 * fuel quantity partly fills the film first (lean spike), on tip-out the film keeps
 * supplying fuel (rich spike). This is the physical reason for acceleration
 * enrichment and wall-film compensation in ECUs.
 *
 * X and τ: correlations of the measured trends (Aquino; Hendricks; Shayler, Teo &
 * Scarisbrick SAE 950067): X rises with manifold pressure (less flash evaporation)
 * and with cold port walls; τ rises with manifold pressure and cold walls and falls
 * with speed (higher air velocity):
 *
 *   X = 0.15 + 0.15·(p_man/p_ref) + 0.15·max(0, (T_ref − T_wall)/70 K)      (clamped 0.05…0.8)
 *   τ = 0.12 s · (p_man/p_ref)^0.6 · (3000 / n)^0.5 · exp((T_ref − T_wall)/35 K)
 *   p_ref = 100 kPa, T_ref = 363 K (warm engine)
 *
 * The coefficients are estimates that reproduce the published ranges (warm engine
 * X ≈ 0.2–0.35, τ ≈ 0.05–0.3 s; cold X up to ≈ 0.5, τ up to ≈ 1 s).
 *
 * Incomplete vaporisation on cold walls (Heywood ch. 7.6.3 and 11.3.2: liquid fuel
 * reaching the cylinder of a cold engine partly does not take part in the
 * combustion and leaves as HC or dilutes the oil): fraction of the injected fuel
 *
 *   f_liq = 0.15 · exp(−(T_wall − 293 K)/22 K)       (clamped to 0…0.5)
 *
 * i.e. ≈ 15 % at 20 °C, ≈ 2.5 % at 60 °C, < 1 % at 90 °C — the order of the
 * warm-up enrichment that real engines need (≈ 20–30 % at 20 °C including margin).
 */

export const FILM_P_REF = 1e5;
export const FILM_T_REF = 363;

export interface FilmParams {
  X: number;
  tau: number;
  liquidLoss: number;
}

export function filmParameters(pMan: number, Twall: number, rpm: number): FilmParams {
  const pr = Math.max(pMan / FILM_P_REF, 0.05);
  const cold = Math.max(0, (FILM_T_REF - Twall) / 70);
  const X = Math.min(Math.max(0.15 + 0.15 * pr + 0.15 * cold, 0.05), 0.8);
  const tau = 0.12 * Math.pow(pr, 0.6) * Math.sqrt(3000 / Math.max(rpm, 100)) * Math.exp((FILM_T_REF - Twall) / 35);
  const liquidLoss = Math.min(Math.max(0.15 * Math.exp(-(Twall - 293) / 22), 0), 0.5);
  return { X, tau, liquidLoss };
}

/**
 * Exact discrete update over Δt for a constant injection rate (linear ODE):
 * returns the fuel mass that evaporates from the film into the gas during Δt.
 */
export function filmEvaporation(mFilm: number, tau: number, dt: number): number {
  return mFilm * (1 - Math.exp(-dt / Math.max(tau, 1e-6)));
}
