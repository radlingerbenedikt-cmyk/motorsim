/**
 * Engine sensors (physical side): what the ECU actually sees.
 *
 * All sensors are first-order lag elements, exact discrete form over Δt:
 *   y ← y + (x − y)·(1 − e^(−Δt/τ))
 * Time constants (Bosch, "Sensoren im Kraftfahrzeug", 2. Aufl.; Bosch LSU 4.9 and
 * HFM 5 data sheets; thermistor data of NTC intake air / coolant sensors):
 *   MAP (piezo-resistive)            τ ≈ 5 ms     (ECU averages over the segment)
 *   hot-film air-mass meter (HFM)    τ ≈ 15 ms
 *   wide-band λ sensor (LSU 4.9)     τ ≈ 80 ms    (+ gas transport to the sensor,
 *                                                 emerges from the exhaust model)
 *   intake air NTC in the air stream τ ≈ 8 s
 *   coolant NTC (in a sleeve)        τ ≈ 3 s
 *
 * Hot-film air-mass meter: constant-temperature anemometer. King's law
 * (King 1914; Bosch "Sensoren im Kraftfahrzeug", Heißfilm-Luftmassenmesser):
 *   heat loss  P = (A + B·ṁ^n)·ΔT  →  bridge voltage  U² = U0² + k·ṁ^n,  n ≈ 0.5
 * Output 1.0 V at zero flow, 4.6 V at 640 kg/h, clipped at 5.0 V (≈ 900 kg/h):
 *   U = √(1.0² + 0.797·ṁ^0.5)   [V, ṁ in kg/h]
 * The ECU converts the voltage back with its calibration curve ("LMM-Kennlinie").
 */

export const MAF_U0 = 1.0;
export const MAF_K = 0.797;
export const MAF_UMAX = 5.0;

/** air-mass meter output voltage for the mass flow [kg/h] */
export function mafVoltage(kgPerH: number): number {
  const m = Math.max(kgPerH, 0);
  return Math.min(Math.sqrt(MAF_U0 * MAF_U0 + MAF_K * Math.sqrt(m)), MAF_UMAX);
}

/** inverse of mafVoltage (the "true" calibration curve) [kg/h] */
export function mafFlowFromVoltage(U: number): number {
  const s = Math.max(U * U - MAF_U0 * MAF_U0, 0) / MAF_K;
  return s * s;
}

export const SENSOR_TAU = {
  map: 0.005,
  maf: 0.015,
  lambda: 0.08,
  iat: 8,
  clt: 3,
} as const;

export function lag(y: number, x: number, dt: number, tau: number): number {
  if (!Number.isFinite(y)) return x;
  if (!Number.isFinite(x)) return y;
  return y + (x - y) * (1 - Math.exp(-dt / Math.max(tau, 1e-9)));
}
