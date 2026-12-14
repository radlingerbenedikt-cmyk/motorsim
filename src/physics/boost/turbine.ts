/**
 * Radial turbine (turbocharger), quasi-steady per time step – the pulsating
 * exhaust pressure of the manifold is resolved, so pulse energy and the benefit of
 * divided (twin-scroll) housings emerge from the gas dynamics.
 *
 * Swallowing capacity: Stodola's ellipse law (cone law) for the reduced mass flow
 * (Dixon "Fluid Mechanics and Thermodynamics of Turbomachinery" ch. 4; Watson &
 * Janota ch. 5 for radial turbines):
 *
 *   ṁ·√(R·T₀₃)/p₀₃ = A_eff·√κ·(2/(κ+1))^((κ+1)/(2(κ−1)))·√(1 − (p₄/p₀₃)²)
 *
 * i.e. the flow of a nozzle of area A_eff that chokes only asymptotically (stator +
 * rotor in series). A_eff stands for the housing size (A/R) and, for a variable
 * turbine geometry (VTG), for the vane position: A_eff = A_min + v·(A_max − A_min).
 * The dependence on rotor speed is neglected (< 5 % in the operating range).
 *
 * Efficiency over the blade speed ratio U/c₀ (Watson & Janota ch. 5; Baines
 * "Radial Turbines" in Moustapha et al.): c₀ = √(2·Δh_is) the isentropic spouting
 * velocity, maximum at U/c₀ ≈ 0.7:
 *
 *   η_T = η_max·(1 − ((U/c₀ − ν_opt)/ν_opt)²) ≥ 0
 *
 * Power P_T = ṁ·η_T·c_p·T₀₃·(1 − (p₄/p₀₃)^((κ−1)/κ)).
 * Static node states stand in for total states (velocity head neglected, as in the
 * network).
 */

export interface TurbineInput {
  /** rotor tip diameter [m] */
  tipDiameter: number;
  /** effective flow area A_eff (fully open for VTG) [m²] */
  area: number;
  /** peak total-to-static efficiency [-] */
  etaMax: number;
  /** optimum blade speed ratio U/c₀ [-] */
  bsrOpt: number;
  /** variable turbine geometry */
  vtg: boolean;
  /** VTG: smallest effective area relative to `area` [-] */
  vtgMinArea: number;
}

export function turbineFlowParameter(A: number, gam: number): number {
  return A * Math.sqrt(gam) * Math.pow(2 / (gam + 1), (gam + 1) / (2 * (gam - 1)));
}

/** mass flow through the turbine [kg/s], positive from inlet (3) to outlet (4) */
export function turbineFlow(A: number, p3: number, T3: number, p4: number, R: number, gam: number): number {
  if (p3 >= p4) {
    const r = p4 / p3;
    return (turbineFlowParameter(A, gam) * p3 * Math.sqrt(1 - r * r)) / Math.sqrt(R * T3);
  }
  return -turbineFlow(A, p4, T3, p3, R, gam);
}

/** isentropic enthalpy drop [J/kg] */
export function turbineIsentropicDrop(T3: number, p3: number, p4: number, cp: number, gam: number): number {
  if (p3 <= p4) return 0;
  return cp * T3 * (1 - Math.pow(p4 / p3, (gam - 1) / gam));
}

export function turbineEfficiency(t: TurbineInput, omega: number, dhIs: number, vtgPos = 1): number {
  if (dhIs <= 0) return 0;
  const U = (omega * t.tipDiameter) / 2;
  const c0 = Math.sqrt(2 * dhIs);
  const nu = U / c0;
  const d = (nu - t.bsrOpt) / t.bsrOpt;
  // VTG: closed vanes add incidence/leakage losses (−8 % at the smallest area)
  const vtgLoss = t.vtg ? 1 - 0.08 * (1 - vtgPos) : 1;
  return Math.max(t.etaMax * (1 - d * d) * vtgLoss, 0);
}
