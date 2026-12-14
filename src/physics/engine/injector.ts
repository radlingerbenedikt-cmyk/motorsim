/**
 * Port fuel injector and fuel pressure (physical hardware, "plant" side).
 *
 * Solenoid injector (Bosch, Kraftfahrtechnisches Taschenbuch, ch. "Benzineinspritzung";
 * Robert Bosch GmbH, "Ottomotor-Management"; Heywood ch. 7.3):
 *   - Static flow through the metering orifice, incompressible Bernoulli flow:
 *       Q = Q_ref · √(Δp / Δp_ref)                      [volume flow]
 *     Q_ref is the rated flow ("cc/min") at the rating pressure Δp_ref (usually 3 bar).
 *   - Opening and closing are not instantaneous. Opening delay − closing delay
 *     = "dead time" t_d (offset); it grows strongly at low battery voltage (the coil
 *     current rises more slowly, L/R and V) and slightly with Δp. In the linear range
 *       m_inj = ρ_fuel · Q · (t_i − t_d(U_B, Δp))
 *     t_d(U_B) from a measured table, Δp influence ≈ +0.1 ms per 100 kPa above the
 *     rating pressure (typical of high-impedance injectors, e.g. Bosch EV14 datasheets).
 *   - Static flow is the limit: t_i ≥ cycle period → duty cycle 100 %, the injector
 *     stays open ("statisch").
 *
 * Fuel pressure regulator:
 *   - manifold referenced (return system): Δp = p_set (constant across the injector)
 *   - returnless: rail pressure constant against ambient → Δp = p_set + p_amb − p_man
 *     (the injector flow then depends on the manifold pressure; the ECU has to
 *     compensate this, see ecu/standalone.ts)
 */

export type RegulatorKind = 'manifold' | 'returnless';

export interface InjectorInput {
  /** rated static flow at the rating pressure [cm³/min] */
  flowCcMin: number;
  /** rating differential pressure [Pa] */
  refPressure: number;
  /** dead time table: battery voltage [V] → dead time [ms] */
  deadTimeVolt: number[];
  deadTimeMs: number[];
  regulator: RegulatorKind;
  /** regulator set pressure (Δp for 'manifold', gauge rail pressure for 'returnless') [Pa] */
  fuelPressure: number;
}

export const DEFAULT_INJECTOR: InjectorInput = {
  // ≈ Bosch EV14 "realistic OEM 2.0 l" size: 250 cm³/min @ 3 bar
  flowCcMin: 250,
  refPressure: 3e5,
  deadTimeVolt: [8, 10, 12, 13, 14, 15, 16],
  deadTimeMs: [2.2, 1.45, 1.05, 0.93, 0.83, 0.76, 0.7],
  regulator: 'manifold',
  fuelPressure: 3e5,
};

function interp(xs: number[], ys: number[], x: number): number {
  const n = xs.length;
  if (n === 0) return 0;
  if (x <= xs[0]) return ys[0];
  if (x >= xs[n - 1]) return ys[n - 1];
  for (let i = 0; i < n - 1; i++) {
    if (x <= xs[i + 1]) {
      const f = (x - xs[i]) / (xs[i + 1] - xs[i] || 1);
      return ys[i] + f * (ys[i + 1] - ys[i]);
    }
  }
  return ys[n - 1];
}

/** differential pressure across the injector [Pa] */
export function injectorDeltaP(inj: InjectorInput, pMan: number, pAmb: number): number {
  return inj.regulator === 'manifold' ? inj.fuelPressure : Math.max(inj.fuelPressure + pAmb - pMan, 1e4);
}

/** true dead time [s] at battery voltage U [V] and differential pressure Δp [Pa] */
export function injectorDeadTime(inj: InjectorInput, U: number, dp: number): number {
  return (interp(inj.deadTimeVolt, inj.deadTimeMs, U) + 0.1 * ((dp - inj.refPressure) / 1e5)) * 1e-3;
}

/** static mass flow [kg/s] */
export function injectorMassFlow(inj: InjectorInput, dp: number, density: number): number {
  return ((inj.flowCcMin * 1e-6) / 60) * Math.sqrt(Math.max(dp, 0) / inj.refPressure) * density;
}

export interface InjectionResult {
  /** injected mass [kg] */
  mass: number;
  /** effective pulse width (limited by the cycle period) [s] */
  pulse: number;
  /** duty cycle 0…1 */
  duty: number;
  /** injector held open the whole cycle */
  static: boolean;
  dp: number;
}

/**
 * Mass delivered for the commanded pulse width t_i [s] during one cycle of period
 * T_cycle [s].
 */
export function injectedMass(
  inj: InjectorInput,
  ti: number,
  cyclePeriod: number,
  U: number,
  pMan: number,
  pAmb: number,
  density: number,
): InjectionResult {
  const dp = injectorDeltaP(inj, pMan, pAmb);
  const pulse = Math.min(Math.max(ti, 0), cyclePeriod);
  const isStatic = ti >= cyclePeriod;
  const td = injectorDeadTime(inj, U, dp);
  // fully open: no opening/closing transient within the cycle
  const open = isStatic ? cyclePeriod : Math.max(pulse - td, 0);
  return { mass: injectorMassFlow(inj, dp, density) * open, pulse, duty: pulse / cyclePeriod, static: isStatic, dp };
}
