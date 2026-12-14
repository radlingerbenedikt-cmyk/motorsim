/**
 * Fuel models.
 *
 * Every fuel is a single representative molecule CxHyOz (a "surrogate"). Blends
 * (E10, E85 …) are built from their components on an atom basis, so the
 * stoichiometric air/fuel ratio is COMPUTED from composition, not typed in.
 *
 *  AFR_st = (x + y/4 − z/2) · (M_O2 + 3.773·M_N2,atm) / M_fuel      (Heywood ch. 3)
 *
 * Vapour thermodynamics: cp(T) = cp_298 · [1 + s·(b·τ + c·τ²)], τ = (T − 298.15 K)/1000 K,
 * b = 3.075, c = −1.68 is a fit to iso-octane vapour (cp = 189 J/molK @298 K,
 * ≈290 @500 K, ≈400 @800 K, ≈440 @1000 K; NIST Webbook / Heywood App. D trends),
 * s scales the temperature rise for other molecules (alcohols rise less).
 * cp is held constant above 1000 K (fuel vapour only exists at such temperatures as the
 * small unburned-HC fraction in the burned gas).
 *
 * The enthalpy of formation of the surrogate is chosen so that complete
 * combustion to CO2 + H2O(g) at 298.15 K releases exactly the lower heating
 * value (LHV, "Heizwert Hu"):
 *   Δh_R = x·h_CO2 + (y/2)·h_H2O − h_fuel = −LHV·M_fuel
 *   ⇒ h_f,fuel = LHV·M_fuel + x·h_f,CO2 + (y/2)·h_f,H2O(g)
 * with h_f of the products taken from the same NASA polynomials (thermodynamic
 * consistency). The absolute entropy constant of the fuel vapour is arbitrary: only
 * entropy DIFFERENCES at fixed composition are used (unburned-zone compression).
 *
 * Laminar flame speed: Metghalchi & Keck (1982), Heywood ch. 9:
 *   S_L = S_L0 (T_u/298)^α (p/1 atm)^β (1 − 2.06·x_r^0.77)
 *   S_L0 = B_m + B_φ (φ − φ_m)²,  α = 2.18 − 0.8(φ−1),  β = −0.16 + 0.22(φ−1)
 * Coefficients from Heywood ch. 9 (gasoline, methanol, propane). Ethanol:
 * methanol values scaled by 0.95 (ethanol burns ≈5 % slower than methanol near
 * stoichiometry; Gülder 1982) – an approximation, documented as such. Blends: S_L0
 * mass-weighted (linear mixing rule – approximation).
 */
import { MW as AW, R_UNIVERSAL, T_REF } from '../constants';
import { CO2, H2O, MOLAR_MASS_FIXED, NASA_FIXED, hR, N2, O2 } from './species';

/** Moles of atmospheric N2 per mole O2 in air (Heywood ch. 3). */
export const N2_PER_O2 = 3.773;

export interface FlameSpeedCoeffs {
  /** φ at maximum flame speed */
  phiM: number;
  /** maximum S_L0 [m/s] */
  Bm: number;
  /** curvature [m/s] */
  Bphi: number;
}

export interface FuelComponent {
  id: string;
  name: string;
  /** atoms per molecule */
  C: number;
  H: number;
  O: number;
  /** lower heating value [J/kg] */
  LHV: number;
  /** heat of vaporisation at 25 °C [J/kg] */
  hVap: number;
  /** liquid density at 15 °C [kg/m³] */
  density: number;
  /** liquid specific heat [J/(kg K)] */
  cpLiquid: number;
  /** vapour cp at 298 K [J/(kg K)] */
  cpVap298: number;
  /** shape factor of cp(T) rise relative to iso-octane */
  cpShape: number;
  flame: FlameSpeedCoeffs;
}

export interface FuelSpec {
  id: string;
  name: string;
  /** Components with MASS fractions (sum = 1). */
  components: { comp: FuelComponent; massFraction: number }[];
  RON: number;
  MON: number;
  /** cetane number (diesel only, used in Phase 6) */
  cetane?: number;
  kind: 'otto' | 'diesel';
  /** Short explanation for tooltips. */
  note: string;
}

export interface FuelModel {
  spec: FuelSpec;
  /** atoms per surrogate molecule */
  C: number;
  H: number;
  O: number;
  /** molar mass [kg/mol] */
  M: number;
  LHV: number;
  hVap: number;
  density: number;
  cpLiquid: number;
  afrStoich: number;
  /** NASA-7 representation of the vapour */
  nasa: { low: number[]; high: number[] };
  flame: FlameSpeedCoeffs;
}

/* ------------------------------------------------------------------ */
/* Components                                                          */
/* ------------------------------------------------------------------ */

/** Hydrocarbon base gasoline, H/C = 1.9 (Heywood App. D: gasoline CH1.87). */
export const GASOLINE_HC: FuelComponent = {
  id: 'gasoline-hc',
  name: 'Ottokraftstoff (KW-Anteil)',
  C: 7,
  H: 13.3,
  O: 0,
  LHV: 43.0e6,
  hVap: 350e3,
  density: 740,
  cpLiquid: 2100,
  cpVap298: 1650,
  cpShape: 1,
  flame: { phiM: 1.21, Bm: 0.305, Bphi: -0.549 },
};

export const ETHANOL: FuelComponent = {
  id: 'ethanol',
  name: 'Ethanol',
  C: 2,
  H: 6,
  O: 1,
  LHV: 26.8e6,
  hVap: 920e3,
  density: 789,
  cpLiquid: 2440,
  cpVap298: 1420,
  cpShape: 0.8,
  flame: { phiM: 1.11, Bm: 0.369 * 0.95, Bphi: -1.405 * 0.95 },
};

export const METHANOL: FuelComponent = {
  id: 'methanol',
  name: 'Methanol',
  C: 1,
  H: 4,
  O: 1,
  LHV: 19.9e6,
  hVap: 1103e3,
  density: 791,
  cpLiquid: 2530,
  cpVap298: 1370,
  cpShape: 0.72,
  flame: { phiM: 1.11, Bm: 0.369, Bphi: -1.405 },
};

/** EU Autogas, propane/butane ≈ 60/40 → C3.4H8.8 */
export const LPG_COMP: FuelComponent = {
  id: 'lpg',
  name: 'Autogas (Propan/Butan)',
  C: 3.4,
  H: 8.8,
  O: 0,
  LHV: 46.0e6,
  hVap: 400e3,
  density: 540,
  cpLiquid: 2500,
  cpVap298: 1670,
  cpShape: 0.93,
  flame: { phiM: 1.08, Bm: 0.342, Bphi: -1.387 },
};

/** Diesel surrogate C12H23 (Heywood App. D: C10.8H18.7 … C12H26 range). */
export const DIESEL_COMP: FuelComponent = {
  id: 'diesel',
  name: 'Dieselkraftstoff',
  C: 12,
  H: 23,
  O: 0,
  LHV: 42.8e6,
  hVap: 250e3,
  density: 835,
  cpLiquid: 2000,
  cpVap298: 1700,
  cpShape: 1,
  flame: { phiM: 1.1, Bm: 0.3, Bphi: -0.8 },
};

/** Mass fraction of component A in a volumetric blend. */
export function volToMassFraction(volA: number, rhoA: number, rhoB: number): number {
  return (volA * rhoA) / (volA * rhoA + (1 - volA) * rhoB);
}

function blend(volEthanol: number) {
  const w = volToMassFraction(volEthanol, ETHANOL.density, GASOLINE_HC.density);
  return [
    { comp: GASOLINE_HC, massFraction: 1 - w },
    { comp: ETHANOL, massFraction: w },
  ];
}

export const FUELS: Record<string, FuelSpec> = {
  super95: {
    id: 'super95',
    name: 'Super 95 (E10)',
    components: blend(0.1),
    RON: 95,
    MON: 85,
    kind: 'otto',
    note: 'DIN EN 228, 10 Vol-% Ethanol. ROZ 95 / MOZ 85.',
  },
  superplus98: {
    id: 'superplus98',
    name: 'Super Plus 98 (E5)',
    components: blend(0.05),
    RON: 98,
    MON: 88,
    kind: 'otto',
    note: 'DIN EN 228, 5 Vol-% Ethanol. ROZ 98 / MOZ 88.',
  },
  racing102: {
    id: 'racing102',
    name: 'Racing 102',
    components: [{ comp: GASOLINE_HC, massFraction: 1 }],
    RON: 102,
    MON: 90,
    kind: 'otto',
    note: 'Hochoktaniger Ottokraftstoff ohne Ethanol. ROZ 102 / MOZ 90.',
  },
  e85: {
    id: 'e85',
    name: 'E85',
    components: blend(0.85),
    RON: 104,
    MON: 88,
    kind: 'otto',
    note: '85 Vol-% Ethanol (DIN EN 15293). Hohe Verdampfungswärme kühlt die Ladung, ca. 40 % mehr Kraftstoffmasse nötig.',
  },
  e100: {
    id: 'e100',
    name: 'E100 (Ethanol)',
    components: [{ comp: ETHANOL, massFraction: 1 }],
    RON: 108.6,
    MON: 89.7,
    kind: 'otto',
    note: 'Reines Ethanol, AFR_st ≈ 9,0.',
  },
  methanol: {
    id: 'methanol',
    name: 'Methanol',
    components: [{ comp: METHANOL, massFraction: 1 }],
    RON: 108.7,
    MON: 88.6,
    kind: 'otto',
    note: 'AFR_st ≈ 6,5, sehr hohe Verdampfungswärme.',
  },
  lpg: {
    id: 'lpg',
    name: 'LPG (Autogas)',
    components: [{ comp: LPG_COMP, massFraction: 1 }],
    RON: 105,
    MON: 92,
    kind: 'otto',
    note: 'Propan/Butan-Gemisch (DIN EN 589). Gasförmige Einblasung im Saugrohr verdrängt Luft.',
  },
  diesel: {
    id: 'diesel',
    name: 'Diesel',
    components: [{ comp: DIESEL_COMP, massFraction: 1 }],
    RON: 25,
    MON: 20,
    cetane: 52,
    kind: 'diesel',
    note: 'DIN EN 590, Cetanzahl ≥ 51. Nur für Dieselmotoren (Selbstzündung, hohe Verdichtung ε ≈ 16–22): Zündzeitpunkt = Spritzbeginn, λ = Last.',
  },
};

/* ------------------------------------------------------------------ */
/* Building the thermodynamic fuel model                               */
/* ------------------------------------------------------------------ */

const CP_B = 3.075;
const CP_C = -1.68;

export function buildFuel(spec: FuelSpec): FuelModel {
  // Atoms per kg of blend → surrogate normalised to the blend's mean molar mass.
  let molesPerKg = 0;
  let cPerKg = 0;
  let hPerKg = 0;
  let oPerKg = 0;
  let LHV = 0;
  let hVap = 0;
  let invRho = 0;
  let cpL = 0;
  let cpV = 0;
  let shapeW = 0;
  const flame = { phiM: 0, Bm: 0, Bphi: 0 };
  for (const { comp, massFraction: w } of spec.components) {
    const Mc = comp.C * AW.C + comp.H * AW.H + comp.O * AW.O;
    const n = w / Mc;
    molesPerKg += n;
    cPerKg += n * comp.C;
    hPerKg += n * comp.H;
    oPerKg += n * comp.O;
    LHV += w * comp.LHV;
    hVap += w * comp.hVap;
    invRho += w / comp.density;
    cpL += w * comp.cpLiquid;
    cpV += w * comp.cpVap298;
    shapeW += w * comp.cpShape;
    flame.phiM += w * comp.flame.phiM;
    flame.Bm += w * comp.flame.Bm;
    flame.Bphi += w * comp.flame.Bphi;
  }
  const C = cPerKg / molesPerKg;
  const H = hPerKg / molesPerKg;
  const O = oPerKg / molesPerKg;
  const M = 1 / molesPerKg;

  const MairPerO2 = MOLAR_MASS_FIXED[O2] + N2_PER_O2 * MOLAR_MASS_FIXED[N2];
  const afrStoich = ((C + H / 4 - O / 2) * MairPerO2) / M;

  const nasa = fuelNasa(cpV, shapeW, M, LHV, C, H);

  return {
    spec,
    C,
    H,
    O,
    M,
    LHV,
    hVap,
    density: 1 / invRho,
    cpLiquid: cpL,
    afrStoich,
    nasa,
    flame,
  };
}

/**
 * Converts the cp(T) fit into NASA-7 form so the fuel can be summed into mixture
 * coefficient arrays exactly like any other species.
 */
function fuelNasa(cp298mass: number, shape: number, M: number, LHV: number, C: number, H: number) {
  const T0 = T_REF;
  const k = (cp298mass * M) / R_UNIVERSAL; // cp/R at 298 K
  const b = (shape * CP_B) / 1000;
  const c = (shape * CP_C) / 1e6;
  // cp/R = k[1 + b(T−T0) + c(T−T0)²] = a1 + a2 T + a3 T²
  const a1 = k * (1 - b * T0 + c * T0 * T0);
  const a2 = k * (b - 2 * c * T0);
  const a3 = k * c;
  const low = [a1, a2, a3, 0, 0, 0, 0];

  // Formation enthalpy from LHV (products at 298.15 K, water as vapour).
  const hfCO2 = R_UNIVERSAL * hR(NASA_FIXED[CO2].low, T0);
  const hfH2O = R_UNIVERSAL * hR(NASA_FIXED[H2O].low, T0);
  const hfFuel = LHV * M + C * hfCO2 + (H / 2) * hfH2O;
  // a6 so that h(T0) = hfFuel
  low[5] = hfFuel / R_UNIVERSAL - (a1 * T0 + (a2 * T0 * T0) / 2 + (a3 * T0 * T0 * T0) / 3);
  // entropy constant arbitrary (only differences used): s/R(298) = 40
  low[6] = 40 - (a1 * Math.log(T0) + a2 * T0 + (a3 * T0 * T0) / 2);

  // High range: constant cp equal to cp(1000 K), continuous h and s.
  const Tm = 1000;
  const cpm = a1 + a2 * Tm + a3 * Tm * Tm;
  const hm = a1 * Tm + (a2 * Tm * Tm) / 2 + (a3 * Tm ** 3) / 3 + low[5];
  const sm = a1 * Math.log(Tm) + a2 * Tm + (a3 * Tm * Tm) / 2 + low[6];
  const high = [cpm, 0, 0, 0, 0, hm - cpm * Tm, sm - cpm * Math.log(Tm)];
  return { low, high };
}

/** Molar enthalpy of formation of the fuel vapour at 298.15 K [J/mol]. */
export function fuelFormationEnthalpy(f: FuelModel): number {
  return R_UNIVERSAL * hR(f.nasa.low, T_REF);
}

/** Specific enthalpy of the LIQUID fuel at temperature T [J/kg] (absolute scale). */
export function liquidFuelEnthalpy(f: FuelModel, T: number): number {
  const hVap298 = (R_UNIVERSAL * hR(f.nasa.low, T_REF)) / f.M;
  return hVap298 - f.hVap + f.cpLiquid * (T - T_REF);
}

/**
 * Laminar flame speed [m/s], Metghalchi & Keck (Heywood ch. 9).
 * @param phi fuel/air equivalence ratio (1/λ)
 * @param Tu unburned gas temperature [K]
 * @param p pressure [Pa]
 * @param xr burned-gas (residual + EGR) mass fraction
 */
export function laminarFlameSpeed(f: FuelModel, phi: number, Tu: number, p: number, xr: number): number {
  const { phiM, Bm, Bphi } = f.flame;
  const SL0 = Math.max(0.02, Bm + Bphi * (phi - phiM) ** 2);
  const alpha = 2.18 - 0.8 * (phi - 1);
  const beta = -0.16 + 0.22 * (phi - 1);
  const dil = Math.max(0.05, 1 - 2.06 * Math.pow(Math.max(xr, 0), 0.77));
  return SL0 * Math.pow(Tu / 298, alpha) * Math.pow(p / 101325, beta) * dil;
}
