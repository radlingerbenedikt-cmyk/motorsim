/**
 * Combustion product composition from an arbitrary reactant mixture.
 *
 * Atom balance (C, H, O, N) over all species of the unburned mixture, i.e. residual
 * gas CO and H2 are oxidised as well.
 *
 * Lean / stoichiometric (O ≥ 2C + H/2):
 *   complete combustion → CO2, H2O, excess O2, N2   (Heywood ch. 4)
 * Rich (O < 2C + H/2):
 *   no O2 left; CO/H2 split by the water–gas shift equilibrium
 *     K = (n_CO2 · n_H2) / (n_CO · n_H2O) = 3.5
 *   (Heywood ch. 4 – K = 3.5 fits measured SI exhaust compositions,
 *   it corresponds to equilibrium frozen at ≈1740 K).
 *
 * Combustion inefficiency: a fraction (1 − η_c) of the fuel leaves unburned
 * (crevice and wall-quench HC, Heywood ch. 4). The chemical energy of
 * CO and H2 in rich combustion is accounted for automatically through the
 * absolute enthalpies – it is NOT released.
 *
 * Dissociation at flame temperature is neglected (frozen products). This overestimates
 * the peak burned-gas temperature by ~100–150 K at λ = 1, but the energy is largely
 * recovered by recombination during expansion, so its effect on work is ≈1–2 %
 * (Heywood ch. 5, fuel–air cycle comparison).
 */
import type { Composition, ThermoContext } from '../thermo/mixture';
import { CO, CO2, FUEL, H2, H2O, MOLAR_MASS_FIXED as MW, N2, NSPEC, O2 } from '../thermo/species';

export const K_WATER_GAS = 3.5;

/**
 * Computes product species masses for burning the reactant masses `r`.
 * Mass is conserved exactly (atom balance). Writes into `out`.
 */
export function reactProducts(ctx: ThermoContext, r: Composition, etaC: number, out: Composition): Composition {
  const f = ctx.fuel;
  const nFuel = r[FUEL] / f.M;
  let nUnreacted = (1 - etaC) * nFuel;
  const nCO2 = r[CO2] / MW[CO2];
  const nCO = r[CO] / MW[CO];
  const nH2O = r[H2O] / MW[H2O];
  const nH2 = r[H2] / MW[H2];
  const nO2 = r[O2] / MW[O2];
  const nN2 = r[N2] / MW[N2];

  let C = 0;
  let H = 0;
  let O = 0;
  // In extremely rich mixtures there may not be enough oxygen even for CO.
  // Then additional fuel stays unreacted (physically: soot/HC) until O ≥ C.
  for (let pass = 0; pass < 3; pass++) {
    const nReact = nFuel - nUnreacted;
    C = nReact * f.C + nCO2 + nCO;
    H = nReact * f.H + 2 * nH2O + 2 * nH2;
    O = nReact * f.O + 2 * nCO2 + nCO + nH2O + 2 * nO2;
    if (O >= C * 1.0001) break;
    // reduce reacting fuel so that O = C
    const cPerFuel = f.C - f.O;
    const excess = (C - O) / Math.max(cPerFuel, 1e-9);
    nUnreacted = Math.min(nFuel, nUnreacted + excess * 1.001);
  }

  out.fill(0);
  out[N2] = nN2 * MW[N2];
  out[FUEL] = nUnreacted * f.M;
  const Hh = H / 2;
  if (O >= 2 * C + Hh) {
    out[CO2] = C * MW[CO2];
    out[H2O] = Hh * MW[H2O];
    out[O2] = ((O - 2 * C - Hh) / 2) * MW[O2];
  } else {
    // a = CO2, b = CO, c = H2O, d = H2 ; a+b = C, c+d = Hh, 2a+b+c = O
    // ⇒ a = A − c with A = O − C; K·b·c = a·d
    // ⇒ (1−K)c² − (A + Hh + K(C − A))c + A·Hh = 0
    const K = K_WATER_GAS;
    const A = O - C;
    const qa = 1 - K;
    const qb = -(A + Hh + K * (C - A));
    const qc = A * Hh;
    const disc = Math.sqrt(Math.max(qb * qb - 4 * qa * qc, 0));
    const r1 = (-qb + disc) / (2 * qa);
    const r2 = (-qb - disc) / (2 * qa);
    const cMax = Math.min(A, Hh);
    let c = r1 >= -1e-15 && r1 <= cMax * (1 + 1e-12) ? r1 : r2;
    c = Math.min(Math.max(c, Math.max(0, A - C)), cMax);
    const a = A - c;
    const b = C - a;
    const d = Hh - c;
    out[CO2] = a * MW[CO2];
    out[CO] = b * MW[CO];
    out[H2O] = c * MW[H2O];
    out[H2] = d * MW[H2];
  }
  // remove round-off so mass is conserved to machine precision
  let mr = 0;
  let mp = 0;
  for (let i = 0; i < NSPEC; i++) {
    mr += r[i];
    mp += out[i];
  }
  if (mp > 0) {
    const s = mr / mp;
    for (let i = 0; i < NSPEC; i++) out[i] *= s;
  }
  return out;
}

/**
 * Equivalence ratio φ of a reactant mixture (fuel/air relative to stoichiometric),
 * based on available O2 and oxidisable species. λ = 1/φ.
 */
export function equivalenceRatio(ctx: ThermoContext, r: Composition): number {
  const f = ctx.fuel;
  const nFuel = r[FUEL] / f.M;
  const o2Need = nFuel * (f.C + f.H / 4 - f.O / 2) + 0.5 * (r[CO] / MW[CO] + r[H2] / MW[H2]);
  const o2Avail = r[O2] / MW[O2];
  if (o2Avail <= 0) return 10;
  return o2Need / o2Avail;
}

/**
 * Air–fuel equivalence ratio λ of an arbitrary gas sample (fresh mixture, burned or
 * partly burned exhaust) from its atom balance, as a wide-band λ sensor (Nernst cell
 * with catalytic electrode, oxygen balance, e.g. Bosch LSU 4.9) reports it:
 *
 *   O_need = 2·n_C + n_H/2            O atoms to oxidise all C to CO2 and all H to H2O
 *   O_have = all O atoms in the sample
 *   λ = (O_have − O_fuel) / (O_need − O_fuel)
 *
 * O_fuel (oxygen bound in oxygenated fuels) is subtracted on both sides so that λ is
 * the ratio of the air actually present to the stoichiometric air (Heywood ch. 3.5,
 * eq. 4.9 ff.; Brettschneider, Bosch Techn. Berichte 6 (1979)).
 * Water vapour and CO2 of the humid intake air carry no oxygen demand; they are removed
 * via the inert N2: n_x,air = n_N2·(x/N2)_ambient (`airH2O`, `airCO2` = ambient molar
 * ratios to N2).
 */
export function sampleLambda(ctx: ThermoContext, y: ArrayLike<number>, airH2O = 0, airCO2 = 0): number {
  const f = ctx.fuel;
  const nN2 = y[N2] / MW[N2];
  const nF = y[FUEL] / f.M;
  const nCO2 = y[CO2] / MW[CO2] - airCO2 * nN2;
  const nCO = y[CO] / MW[CO];
  const nH2O = y[H2O] / MW[H2O] - airH2O * nN2;
  const nH2 = y[H2] / MW[H2];
  const nO2 = y[O2] / MW[O2];
  const nC = nF * f.C + nCO2 + nCO;
  const nH = nF * f.H + 2 * nH2O + 2 * nH2;
  const nO = nF * f.O + 2 * nCO2 + nCO + nH2O + 2 * nO2;
  // fuel-bound oxygen: all carbon stems from the fuel
  const oFuel = f.C > 0 ? (nC * f.O) / f.C : 0;
  const need = 2 * nC + nH / 2 - oFuel;
  if (need <= 1e-15) return Infinity;
  return (nO - oFuel) / need;
}
