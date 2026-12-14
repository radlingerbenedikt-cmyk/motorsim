/**
 * Knock (end-gas auto-ignition) of spark-ignition engines.
 *
 * Auto-ignition of the unburned end gas is predicted by the Livengood–Wu
 * integral of the ignition delay along the unburned-zone state from IVC:
 *
 *   I(θ) = ∫ dt / τ(p, T_u),   knock onset when I ≥ 1 before the flame has
 *   consumed the charge (Livengood & Wu 1955; Heywood ch. 9.6.2).
 *
 * Ignition delay of Douaud & Eyzat (1978, SAE 780080, "Four-octane-number method
 * for predicting the anti-knock behavior of fuels and engines"):
 *
 *   τ = 17.68 ms · (ON/100)^3.402 · (p/atm)^(−1.7) · exp(3800 K / T_u)
 *
 * Octane number of the fuel at the actual engine conditions: octane index of
 * Kalghatgi (2001, SAE 2001-01-3584; 2005, SAE 2005-01-0239)
 *
 *   OI = RON − K·S,  S = RON − MON (sensitivity),
 *   K  = 0.00497·T_comp15 − 3.67   (T_comp15: unburned temperature at 15 bar
 *   during compression, Kalghatgi's correlation of K with the compression history:
 *   K ≈ 0 at RON conditions, K < 0 in boosted, cooler-charged engines where
 *   sensitive fuels resist knock better than their RON).
 *
 * Mixture strength: chemical ignition delays of gasoline surrogates fall with the
 * equivalence ratio, τ ∝ φ^(−0.7) (shock-tube data of Fieweger, Blumenthal &
 * Adomeit 1997, Combust. Flame 109, for iso-octane/n-heptane at 40 bar). The
 * stronger effect of rich mixtures (charge cooling by fuel evaporation, higher heat
 * capacity) is contained in T_u of the two-zone model.
 *
 * Knock intensity: the end gas burns almost at constant volume within ≈ 0.1 ms;
 * the pressure oscillation (MAPO, maximum amplitude of the band-pass filtered
 * cylinder pressure) grows with the unburned mass fraction and the pressure at
 * onset. Correlation used here (Douaud & Eyzat 1978; Worret et al. 2002, SAE
 * 2002-01-1668 show MAPO ∝ (1 − x_b,k)·p_k):
 *
 *   MAPO ≈ 0.5·(1 − x_k)·p_k
 *
 * e.g. x_k = 0.97 at 60 bar → 0.9 bar (trace knock), x_k = 0.85 → 4.5 bar (heavy).
 */

export const DOUAUD_EYZAT = { A: 17.68e-3, onExp: 3.402, pExp: -1.7, B: 3800 };

/** Kalghatgi octane index */
export function octaneIndex(RON: number, MON: number, Tcomp15: number): number {
  const K = 0.00497 * Tcomp15 - 3.67;
  return RON - K * (RON - MON);
}

/** ignition delay [s] at pressure p [Pa], unburned temperature T [K], equivalence ratio φ */
export function ignitionDelay(ON: number, p: number, T: number, phi = 1): number {
  const on = Math.max(ON, 20) / 100;
  const pAtm = Math.max(p, 1e3) / 101325;
  return (
    DOUAUD_EYZAT.A *
    Math.pow(on, DOUAUD_EYZAT.onExp) *
    Math.pow(pAtm, DOUAUD_EYZAT.pExp) *
    Math.exp(DOUAUD_EYZAT.B / Math.max(T, 200)) *
    Math.pow(Math.min(Math.max(phi, 0.3), 3), -0.7)
  );
}

/** knock intensity MAPO [Pa] from the burned fraction and the pressure at onset */
export function knockIntensity(xk: number, pk: number): number {
  return 0.5 * Math.max(1 - xk, 0) * pk;
}

/**
 * Duration of the end-gas auto-ignition [°KW]: ≈ 0.1 ms (heat-release duration of
 * knocking combustion, Heywood ch. 9.6), at least 0.5°.
 */
export function knockBurnAngle(rpm: number): number {
  return Math.max(6 * rpm * 1e-4, 0.5);
}

/** small deterministic PRNG (mulberry32) for cycle-to-cycle variations */
export function makeRng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** standard normal deviate (Box–Muller) */
export function gaussian(rng: () => number): number {
  const u = Math.max(rng(), 1e-12);
  const v = rng();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}

/**
 * Cycle-to-cycle variation of the combustion: the flame-kernel growth and the
 * turbulent burning rate vary from cycle to cycle (mixture inhomogeneity at the
 * plug, turbulence, residual gas; Heywood ch. 9.4; Ozdor, Dulger & Sher 1994,
 * SAE 940987). The relative standard deviation of the flame-development and
 * rapid-burn angles is modelled as
 *   σ = σ₀ + 0.8·max(x_r − 0.08, 0) + 0.6·max(λ − 1.05, 0) + 0.2·max(0.9 − λ, 0)
 * with σ₀ = 0.12 (development, 0–10 %) / 0.07 (rapid burn, 10–90 %) – the measured
 * spread of the burn angles in Ozdor et al. is 8–15 % resp. 5–10 % of the mean.
 * Residual gas and lean mixtures slow the laminar flame speed and amplify the
 * variation; COV(imep) ≈ 1–3 % at stoichiometric part load, rising towards the
 * lean and dilution limits.
 */
export function ccvSigma(xr: number, lambda: number): { dev: number; rapid: number } {
  const extra = 0.8 * Math.max(xr - 0.08, 0) + 0.6 * Math.max(lambda - 1.05, 0) + 0.2 * Math.max(0.9 - lambda, 0);
  return { dev: 0.12 + extra, rapid: 0.07 + 0.5 * extra };
}
