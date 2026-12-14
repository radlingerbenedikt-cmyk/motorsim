/**
 * Centrifugal compressor: characteristic map and its evaluation.
 *
 * The map is stored as speed lines in corrected quantities (SAE J1826, as on the
 * manufacturer maps):
 *   ṁ_korr = ṁ·√(T₀₁/T_ref)/(p₀₁/p_ref),   N_korr = N/√(T₀₁/T_ref),
 *   T_ref = 298.15 K, p_ref = 100 kPa.
 * Each line runs from the surge line (index 0) to the choke line (last index) and
 * holds total pressure ratio Π and isentropic total-to-total efficiency η_is.
 *
 * Map generation from the wheel geometry (presets, "aus Geometrie erzeugen"):
 *  - Euler turbomachine equation with work coefficient ψ = Δh₀/U₂² (Dixon,
 *    "Fluid Mechanics and Thermodynamics of Turbomachinery", ch. 7): a backswept
 *    impeller delivers less work at higher flow, ψ = ψ₀·(1 − 0.45·(φ/φ_c)²);
 *  - flow coefficient φ = ṁ/(ρ₀₁·U₂·D₂²); choke at the inducer throat:
 *    φ_c = 0.26·(D₁/D₂)²·(1 − 0.05·M_u²) (the relative inducer Mach number rises with
 *    speed and limits the throat flow at high speed, Japikse "Centrifugal Compressor
 *    Design and Performance" ch. 4),
 *    surge at φ_s = φ_c·r_peak·(0.55 + 0.45·min(M_u/1.1, 1)), M_u = U₂/a₀₁, r_peak the
 *    flow of the maximum of η·ψ: at high speed a speed line is stable up to its
 *    pressure-ratio maximum (Greitzer 1976), at low speed (small B ∝ U₂, flat lines)
 *    also somewhat left of it; map width ṁ_choke/ṁ_surge ≈ 2.5–3 as on
 *    vaneless-diffuser maps (e.g. Garrett GT28, BorgWarner K04);
 *  - η_is(φ): maximum at φ ≈ 0.68·φ_c, steep fall towards choke (incidence and
 *    throat losses), flatter towards surge; small wheels at low tip speed lose by
 *    Reynolds/clearance effects (Watson & Janota "Turbocharging the Internal
 *    Combustion Engine" ch. 4);
 *  - Π = (1 + η_is·ψ·U₂²/(c_p·T₀₁))^(κ/(κ−1)).
 * Coefficients are estimates that reproduce the shape and the ranges of published
 * passenger-car maps (Π_max 2.8–3.5 at U₂ ≈ 500 m/s, η_max 0.74–0.78).
 */

export const T_REF = 298.15;
export const P_REF = 1e5;
const CP_AIR = 1005;
const KAPPA = 1.4;
const K_EXP = (KAPPA - 1) / KAPPA;
const R_AIR = 287.05;

export interface CompressorLine {
  /** corrected speed [1/min] */
  speed: number;
  /** corrected mass flow [kg/s], surge → choke */
  flow: number[];
  /** total pressure ratio [-] */
  pr: number[];
  /** isentropic efficiency [-] */
  eta: number[];
}

export interface CompressorDesign {
  /** exducer (tip) diameter D₂ [m] */
  exducer: number;
  /** trim = 100·(D₁/D₂)² [-] */
  trim: number;
  /** work coefficient at zero flow ψ₀ [-] (backsweep: ≈ 0.7) */
  workCoeff: number;
  /** peak isentropic efficiency [-] */
  etaMax: number;
  /** tip speed of the highest speed line [m/s] */
  maxTipSpeed: number;
}

export interface CompressorMap {
  lines: CompressorLine[];
}

/** relative flow r = φ/φ_c of the maximum of η(r)·ψ(r) (stable end of a speed line) */
const R_PEAK = (() => {
  let best = 0;
  let rb = 0.3;
  for (let r = 0.1; r <= 0.7; r += 0.001) {
    const dr = r - 0.68;
    const f = (1 - 0.8 * dr * dr) * (1 - 0.45 * r * r);
    if (f > best) {
      best = f;
      rb = r;
    }
  }
  return rb;
})();

export function generateCompressorMap(d: CompressorDesign, nLines = 9, nPts = 13): CompressorMap {
  const a01 = Math.sqrt(KAPPA * R_AIR * T_REF);
  const rho = P_REF / (R_AIR * T_REF);
  const nMax = (d.maxTipSpeed / (Math.PI * d.exducer)) * 60;
  const ratio = d.trim / 100;
  const lines: CompressorLine[] = [];
  for (let i = 0; i < nLines; i++) {
    const f = 0.3 + (0.7 * i) / (nLines - 1);
    const N = f * nMax;
    const U = (Math.PI * d.exducer * N) / 60;
    const Mu = U / a01;
    const phiC = 0.26 * ratio * (1 - 0.05 * Mu * Mu);
    // the stable part of a speed line ends at its pressure-ratio maximum (zero slope,
    // Greitzer): the surge point is the maximum of η·ψ, not left of 0.25·φ_c + …
    // at low tip speed the lines are flat and the system stable left of the maximum
    // (Greitzer's B ∝ U₂), the measured surge line moves to lower flow
    const phiS = phiC * R_PEAK * (0.55 + 0.45 * Math.min(Mu / 1.1, 1));
    const line: CompressorLine = { speed: Math.round(N), flow: [], pr: [], eta: [] };
    for (let k = 0; k < nPts; k++) {
      const phi = phiS + ((phiC - phiS) * k) / (nPts - 1);
      const r = phi / phiC;
      const psi = d.workCoeff * (1 - 0.45 * r * r);
      const dr = r - 0.68;
      let eta = d.etaMax * (dr > 0 ? 1 - 3.5 * dr * dr : 1 - 0.8 * dr * dr);
      eta *= 0.85 + 0.15 * Math.min(Mu / 0.8, 1);
      eta -= 0.04 * Math.max(0, Mu - 1.2) ** 2;
      const pr = Math.pow(1 + (eta * psi * U * U) / (CP_AIR * T_REF), 1 / K_EXP);
      line.flow.push(round(rho * U * d.exducer * d.exducer * phi, 4));
      line.pr.push(round(pr, 3));
      line.eta.push(round(eta, 3));
    }
    lines.push(line);
  }
  return { lines };
}

function round(v: number, d: number): number {
  const s = 10 ** d;
  return Math.round(v * s) / s;
}

export interface CompressorPoint {
  /** corrected mass flow [kg/s] */
  flow: number;
  eta: number;
  /** operating point left of the surge line (Π above the line maximum) */
  surge: boolean;
  /** on the choke line (Π below the choke end of the line) */
  choke: boolean;
  /** Π at the surge end of the speed line (for surge margin) */
  prSurge: number;
  /** corrected flow on the surge line at this speed */
  flowSurge: number;
  flowChoke: number;
}

const tmpF = new Float64Array(64);
const tmpP = new Float64Array(64);
const tmpE = new Float64Array(64);

/**
 * Speed line at corrected speed N: linear interpolation between the neighbouring
 * lines at equal position along the line; below the lowest line by the similarity
 * laws (ṁ ∝ N, Π − 1 ∝ N², Dixon ch. 1), above the highest line likewise (overspeed).
 * Returns the number of points written to the scratch arrays.
 */
function lineAt(map: CompressorMap, N: number): number {
  const L = map.lines;
  const n = L[0].flow.length;
  if (N <= L[0].speed) {
    const s = Math.max(N, 0) / L[0].speed;
    for (let k = 0; k < n; k++) {
      tmpF[k] = L[0].flow[k] * s;
      tmpP[k] = 1 + (L[0].pr[k] - 1) * s * s;
      tmpE[k] = L[0].eta[k];
    }
    return n;
  }
  const top = L[L.length - 1];
  if (N >= top.speed) {
    const s = N / top.speed;
    for (let k = 0; k < n; k++) {
      tmpF[k] = top.flow[k] * s;
      tmpP[k] = 1 + (top.pr[k] - 1) * s * s;
      tmpE[k] = top.eta[k];
    }
    return n;
  }
  let i = 0;
  while (L[i + 1].speed < N) i++;
  const a = L[i];
  const b = L[i + 1];
  const f = (N - a.speed) / (b.speed - a.speed);
  for (let k = 0; k < n; k++) {
    tmpF[k] = a.flow[k] + f * (b.flow[k] - a.flow[k]);
    tmpP[k] = a.pr[k] + f * (b.pr[k] - a.pr[k]);
    tmpE[k] = a.eta[k] + f * (b.eta[k] - a.eta[k]);
  }
  return n;
}

/**
 * Operating point of the compressor for corrected speed N and total pressure ratio Π.
 * On a speed line Π falls monotonically from its maximum towards choke; the part of
 * the line left of the maximum is unstable (positive slope) and belongs to the surge
 * region.
 */
export function compressorPoint(map: CompressorMap, N: number, pr: number): CompressorPoint {
  const n = lineAt(map, N);
  let kMax = 0;
  for (let k = 1; k < n; k++) if (tmpP[k] > tmpP[kMax]) kMax = k;
  const res: CompressorPoint = { flow: 0, eta: tmpE[kMax], surge: false, choke: false, prSurge: tmpP[kMax], flowSurge: tmpF[kMax], flowChoke: tmpF[n - 1] };
  if (pr >= tmpP[kMax]) {
    res.flow = tmpF[kMax];
    res.surge = true;
    return res;
  }
  if (pr <= tmpP[n - 1]) {
    res.flow = tmpF[n - 1];
    res.eta = tmpE[n - 1];
    res.choke = true;
    return res;
  }
  let k = kMax;
  while (k < n - 2 && tmpP[k + 1] > pr) k++;
  const f = (tmpP[k] - pr) / (tmpP[k] - tmpP[k + 1]);
  res.flow = tmpF[k] + f * (tmpF[k + 1] - tmpF[k]);
  res.eta = tmpE[k] + f * (tmpE[k + 1] - tmpE[k]);
  return res;
}

/** isentropic temperature rise / η: specific work of the compressor [J/kg] */
export function compressorWork(T01: number, pr: number, eta: number, cp = CP_AIR, kExp = K_EXP): number {
  if (pr <= 1) return 0;
  return (cp * T01 * (Math.pow(pr, kExp) - 1)) / Math.max(eta, 0.2);
}

/** physical ↔ corrected conversions */
export const correctedFlow = (mdot: number, T01: number, p01: number) => (mdot * Math.sqrt(T01 / T_REF)) / (p01 / P_REF);
export const physicalFlow = (flowCorr: number, T01: number, p01: number) => (flowCorr * (p01 / P_REF)) / Math.sqrt(T01 / T_REF);
export const correctedSpeed = (N: number, T01: number) => N / Math.sqrt(T01 / T_REF);

/** compressor map presets (wheel geometries of typical passenger-car turbochargers) */
export const COMPRESSOR_PRESETS: Record<string, { name: string; design: CompressorDesign }> = {
  klein: { name: 'Klein (Verdichterrad 46 mm, ≈ 110–160 kW)', design: { exducer: 0.046, trim: 54, workCoeff: 0.7, etaMax: 0.74, maxTipSpeed: 520 } },
  mittel: { name: 'Mittel (Verdichterrad 54 mm, ≈ 160–230 kW)', design: { exducer: 0.054, trim: 54, workCoeff: 0.7, etaMax: 0.76, maxTipSpeed: 520 } },
  gross: { name: 'Groß (Verdichterrad 62 mm, ≈ 230–320 kW)', design: { exducer: 0.062, trim: 56, workCoeff: 0.7, etaMax: 0.78, maxTipSpeed: 520 } },
};

export interface CompressorCharacteristic {
  /** total pressure ratio delivered at this flow [-] */
  pr: number;
  /** ∂Π/∂ṁ_korr [s/kg] */
  slope: number;
  eta: number;
  /** left of the surge point of the speed line (incl. reverse flow) */
  surge: boolean;
  choke: boolean;
  flowSurge: number;
  flowChoke: number;
  prSurge: number;
}

/**
 * Pressure-rise characteristic Π(N, ṁ) over the full flow range, for the lumped
 * compression-system model of Greitzer (1976, "Surge and rotating stall in axial
 * flow compressors", J. Eng. Power 98) – the compressor duct is an inertial element,
 *   L/A · dṁ/dt = Π_c(N, ṁ)·p₀₁ − p₂,
 * so the mass flow is a state and surge appears as a limit cycle of the
 * compressor duct and the charge volume (B parameter), not as a rule:
 *  - surge point → choke: the measured speed line;
 *  - beyond choke: steep fall (the throat is sonic, extra flow only by loss),
 *    Π = Π_ch − 6·Π_ch·(ṁ − ṁ_ch)/ṁ_ch;
 *  - zero flow → surge point (unstable branch, positive slope): cubic from the
 *    shut-off ratio Π₀ = 1 + 0.95·(Π_s − 1) (ported shroud: flat characteristic near surge) with zero slope at the surge point
 *    (Moore & Greitzer 1986 cubic characteristic);
 *  - reverse flow: the impeller acts as a throttle with the shut-off head,
 *    Π = Π₀ + 2·(Π_s − 1)·(ṁ/ṁ_s)² (Greitzer: parabolic back-flow characteristic).
 */
export function compressorCharacteristic(map: CompressorMap, N: number, flow: number): CompressorCharacteristic {
  const n = lineAt(map, N);
  // the first point of a measured speed line is the surge point; between it and the
  // pressure-ratio maximum the line may rise slightly – that part is still stable
  // (Greitzer: stability depends on the slope and the B parameter)
  const kMax = 0;
  const fs = Math.max(tmpF[0], 1e-6);
  const ps = tmpP[0];
  const fc = tmpF[n - 1];
  const pc = tmpP[n - 1];
  const res: CompressorCharacteristic = { pr: ps, slope: 0, eta: tmpE[kMax], surge: false, choke: false, flowSurge: fs, flowChoke: fc, prSurge: ps };
  const p0 = 1 + 0.95 * (ps - 1);
  if (flow < fs) {
    res.surge = true;
    if (flow >= 0) {
      const x = flow / fs;
      res.pr = p0 + (ps - p0) * (3 * x * x - 2 * x * x * x);
      res.slope = ((ps - p0) * (6 * x - 6 * x * x)) / fs;
      // incidence losses on the unstable branch
      res.eta = tmpE[kMax] * (0.5 + 0.5 * x);
    } else {
      const x = flow / fs;
      res.pr = p0 + 2 * (ps - 1) * x * x;
      res.slope = (4 * (ps - 1) * x) / fs;
      res.eta = 0;
    }
    return res;
  }
  if (flow >= fc) {
    res.choke = true;
    res.pr = Math.max(pc - (6 * pc * (flow - fc)) / fc, 0.3);
    res.slope = res.pr > 0.3 ? (-6 * pc) / fc : 0;
    res.eta = Math.max(tmpE[n - 1] * (1 - (flow - fc) / fc), 0.2);
    return res;
  }
  let k = kMax;
  while (k < n - 2 && tmpF[k + 1] < flow) k++;
  const df = tmpF[k + 1] - tmpF[k];
  const f = df > 0 ? (flow - tmpF[k]) / df : 0;
  res.pr = tmpP[k] + f * (tmpP[k + 1] - tmpP[k]);
  res.slope = df > 0 ? (tmpP[k + 1] - tmpP[k]) / df : 0;
  res.eta = tmpE[k] + f * (tmpE[k + 1] - tmpE[k]);
  return res;
}
