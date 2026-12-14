/**
 * In-cylinder wall heat transfer – Woschni (1967), SAE 670931; Heywood ch. 12:
 *
 *   h_c = 3.26 · B^−0.2 · p^0.8 · T^−0.55 · w^0.8        [W/(m² K)]  (B in m, p in kPa, T in K)
 *   w   = C₁ · S̄p + C₂ · (V_d · T_r / (p_r · V_r)) · (p − p_m)
 *
 *   gas exchange:          C₁ = 6.18 + 0.417·v_s/S̄p,  C₂ = 0
 *   compression:           C₁ = 2.28 + 0.308·v_s/S̄p,  C₂ = 0
 *   combustion/expansion:  C₁ = 2.28 + 0.308·v_s/S̄p,  C₂ = 3.24·10⁻³ m/(s K)
 * v_s: swirl velocity (here: swirl ratio · S̄p·π/2 ≈ paddle-wheel definition), p_m the
 * motored pressure (polytropic from the reference state at IVC), r = reference at IVC.
 *
 * Wall heat flux: Q̇ = h_c · Σ A_i (T_gas − T_wall,i)
 */
export type WoschniPhase = 'gasExchange' | 'compression' | 'combustion';

export interface WoschniInput {
  bore: number;
  meanPistonSpeed: number;
  swirlRatio: number;
  p: number;
  T: number;
  phase: WoschniPhase;
  /** displacement [m³] */
  Vd: number;
  /** reference state at IVC */
  pr: number;
  Tr: number;
  Vr: number;
  /** motored pressure at current volume [Pa] */
  pMotored: number;
}

export function woschniVelocity(i: WoschniInput): number {
  const vsRatio = i.swirlRatio * (Math.PI / 2);
  const C1 = i.phase === 'gasExchange' ? 6.18 + 0.417 * vsRatio : 2.28 + 0.308 * vsRatio;
  let w = C1 * i.meanPistonSpeed;
  if (i.phase === 'combustion' && i.pr > 0) {
    const C2 = 3.24e-3;
    w += C2 * ((i.Vd * i.Tr) / (i.pr * i.Vr)) * Math.max(i.p - i.pMotored, 0);
  }
  return w;
}

/** Heat transfer coefficient [W/(m² K)] */
export function woschniH(i: WoschniInput): number {
  const w = woschniVelocity(i);
  return 3.26 * Math.pow(i.bore, -0.2) * Math.pow(i.p / 1000, 0.8) * Math.pow(i.T, -0.55) * Math.pow(w, 0.8);
}
