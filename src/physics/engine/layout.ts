/**
 * Engine layout: cylinder arrangement, crank throws, firing order → firing angles,
 * free mass forces/moments and crank-torque non-uniformity.
 *
 * Conventions (all angles in degrees):
 *  - crank angle φ: rotation of the crankshaft,
 *  - throw γ_i: angular position of cylinder i's crank pin relative to pin 1 at φ = 0,
 *  - bank angle β_i: direction of cylinder i's axis (0 = vertical; V-engines ±V/2,
 *    boxer ±90°).
 * Cylinder i is at TDC when its crank pin points along its axis:
 *   φ_TDC,i = β_i − γ_i  (mod 360°)
 * In a four-stroke every second TDC is a firing TDC; which one is set by the firing
 * order. Firing angles therefore EMERGE from throws, bank angles and firing order
 * (Pischinger/Merker, "Massenausgleich und Zündfolge"; Heywood ch. 2).
 */
import { DEG } from '../constants';

export type LayoutType =
  | 'R1'
  | 'R2'
  | 'R3'
  | 'R4'
  | 'R5'
  | 'R6'
  | 'V6-60'
  | 'V6-90'
  | 'V8-cross'
  | 'V8-flat'
  | 'V10-90'
  | 'V12-60'
  | 'B4'
  | 'B6'
  | 'W12';

export interface CylinderPlacement {
  /** bank index */
  bank: number;
  /** axial position along the crankshaft in units of the cylinder spacing */
  z: number;
  /** crank throw γ [°] */
  throw: number;
}

export interface LayoutInput {
  type: LayoutType;
  /** axis direction of each bank [°] */
  bankAngles: number[];
  cylinders: CylinderPlacement[];
  /** firing order, 1-based cylinder numbers */
  firingOrder: number[];
  /** cylinder spacing along the crank [m] */
  spacing: number;
}

export const LAYOUT_NAMES: Record<LayoutType, string> = {
  R1: 'Einzylinder',
  R2: 'Reihen-2 (360°)',
  R3: 'Reihen-3',
  R4: 'Reihen-4',
  R5: 'Reihen-5',
  R6: 'Reihen-6',
  'V6-60': 'V6 60°',
  'V6-90': 'V6 90° (Hubzapfenversatz)',
  'V8-cross': 'V8 90° Cross-plane',
  'V8-flat': 'V8 90° Flat-plane',
  'V10-90': 'V10 90° (Hubzapfenversatz)',
  'V12-60': 'V12 60°',
  B4: 'Boxer 4',
  B6: 'Boxer 6',
  W12: 'W12 (2 × VR6, 72°)',
};

function wrap360(a: number): number {
  const x = a % 360;
  return x < 0 ? x + 360 : x;
}

/**
 * Crank throws for EVEN firing with the given firing order and bank angles:
 * cylinder k-th in the order fires at k·720/N, so γ_i = β_i − φ_fire,i (mod 360).
 * For inline engines this gives the classic cranks (R4 flat, R6 120° …), for V8 with
 * GM numbering the cross-plane 0-90-270-180 crank, for the flat-plane firing order the
 * flat crank – i.e. the crank shape follows from the firing order.
 */
export function evenFiringThrows(bankAngles: number[], banks: number[], firingOrder: number[]): number[] {
  const n = banks.length;
  const throws = new Array<number>(n).fill(0);
  firingOrder.forEach((cyl, k) => {
    const i = cyl - 1;
    throws[i] = wrap360(bankAngles[banks[i]] - (k * 720) / n);
  });
  const ref = throws[0];
  return throws.map((t) => wrap360(t - ref));
}

function make(type: LayoutType, bankAngles: number[], cyl: { bank: number; z: number }[], fo: number[], spacing: number): LayoutInput {
  const throws = evenFiringThrows(
    bankAngles,
    cyl.map((c) => c.bank),
    fo,
  );
  return { type, bankAngles, firingOrder: fo, spacing, cylinders: cyl.map((c, i) => ({ ...c, throw: throws[i] })) };
}

const inline = (n: number) => Array.from({ length: n }, (_, i) => ({ bank: 0, z: i }));

/** Layout presets (firing orders of common production engines). */
export function layoutPreset(type: LayoutType, spacing = 0.091): LayoutInput {
  switch (type) {
    case 'R1':
      return make(type, [0], inline(1), [1], spacing);
    case 'R2':
      return make(type, [0], inline(2), [1, 2], spacing);
    case 'R3':
      return make(type, [0], inline(3), [1, 2, 3], spacing);
    case 'R4':
      return make(type, [0], inline(4), [1, 3, 4, 2], spacing);
    case 'R5':
      return make(type, [0], inline(5), [1, 2, 4, 5, 3], spacing);
    case 'R6':
      return make(type, [0], inline(6), [1, 5, 3, 6, 2, 4], spacing);
    case 'V6-60':
    case 'V6-90': {
      const v = type === 'V6-60' ? 60 : 90;
      // GM numbering: odd cylinders left bank, even right bank, pairs share a crank web
      const cyl = Array.from({ length: 6 }, (_, i) => ({ bank: i % 2, z: Math.floor(i / 2) + 0.4 * (i % 2) }));
      return make(type, [v / 2, -v / 2], cyl, [1, 2, 3, 4, 5, 6], spacing);
    }
    case 'V8-cross': {
      // GM LS numbering: odd = left bank, pins 1-2, 3-4, 5-6, 7-8 → crank 0-90-270-180
      const cyl = Array.from({ length: 8 }, (_, i) => ({ bank: i % 2, z: Math.floor(i / 2) + 0.3 * (i % 2) }));
      return make(type, [45, -45], cyl, [1, 8, 7, 2, 6, 5, 4, 3], spacing);
    }
    case 'V8-flat': {
      // Ferrari numbering: bank A 1-4, bank B 5-8 → crank 0-180-180-0
      const cyl = Array.from({ length: 8 }, (_, i) => ({ bank: i < 4 ? 0 : 1, z: (i % 4) + (i < 4 ? 0 : 0.3) }));
      return make(type, [-45, 45], cyl, [1, 5, 3, 7, 4, 8, 2, 6], spacing);
    }
    case 'V10-90': {
      const cyl = Array.from({ length: 10 }, (_, i) => ({ bank: i < 5 ? 0 : 1, z: (i % 5) + (i < 5 ? 0 : 0.3) }));
      return make(type, [-45, 45], cyl, [1, 6, 5, 10, 2, 7, 3, 8, 4, 9], spacing);
    }
    case 'V12-60': {
      const cyl = Array.from({ length: 12 }, (_, i) => ({ bank: i < 6 ? 0 : 1, z: (i % 6) + (i < 6 ? 0 : 0.3) }));
      return make(type, [-30, 30], cyl, [1, 7, 5, 11, 3, 9, 6, 12, 2, 8, 4, 10], spacing);
    }
    case 'B4': {
      // Subaru numbering: 1, 3 right bank; 2, 4 left bank
      const cyl = [
        { bank: 0, z: 0 },
        { bank: 1, z: 0.4 },
        { bank: 0, z: 1 },
        { bank: 1, z: 1.4 },
      ];
      return make(type, [90, -90], cyl, [1, 3, 2, 4], spacing);
    }
    case 'B6': {
      // Porsche numbering: 1–3 one bank, 4–6 the other
      const cyl = Array.from({ length: 6 }, (_, i) => ({ bank: i < 3 ? 0 : 1, z: (i % 3) + (i < 3 ? 0 : 0.4) }));
      return make(type, [90, -90], cyl, [1, 6, 2, 4, 3, 5], spacing);
    }
    case 'W12': {
      // two VR6 banks (15° each) at 72°: four cylinder rows
      const rows = [-36 - 7.5, -36 + 7.5, 36 - 7.5, 36 + 7.5];
      const cyl = Array.from({ length: 12 }, (_, i) => {
        const bankSide = i < 6 ? 0 : 1;
        const k = i % 6;
        return { bank: bankSide * 2 + (k % 2), z: k * 0.5 };
      });
      return make(type, rows, cyl, [1, 12, 5, 8, 3, 10, 6, 7, 2, 11, 4, 9], spacing);
    }
  }
}

export interface FiringResult {
  /** firing TDC of each cylinder in crank degrees after cylinder 1 [0, 720) */
  fireAngles: number[];
  /** firing intervals in firing order [°] */
  intervals: number[];
  /** true if the firing order is realisable with these throws */
  valid: boolean;
  message: string;
}

/** Firing angles from throws, bank angles and firing order. */
export function firingAngles(l: LayoutInput): FiringResult {
  const n = l.cylinders.length;
  const fire = new Array<number>(n).fill(NaN);
  const tdc = l.cylinders.map((c) => wrap360(l.bankAngles[c.bank] - c.throw));
  const fo = l.firingOrder;
  if (fo.length !== n || new Set(fo).size !== n || fo.some((c) => c < 1 || c > n)) {
    return { fireAngles: fire, intervals: [], valid: false, message: 'Zündfolge muss jeden Zylinder genau einmal enthalten' };
  }
  const first = fo[0] - 1;
  fire[first] = tdc[first];
  let prev = tdc[first];
  for (let k = 1; k < n; k++) {
    const i = fo[k] - 1;
    let best = Infinity;
    for (const cand of [tdc[i], tdc[i] + 360]) {
      let d = (cand - prev) % 720;
      if (d <= 1e-9) d += 720;
      if (d < best) best = d;
    }
    prev = prev + best;
    fire[i] = prev;
  }
  const base = fire[0];
  const rel = fire.map((f) => (((f - base) % 720) + 720) % 720);
  const intervals: number[] = [];
  for (let k = 0; k < n; k++) {
    const a = rel[fo[k] - 1];
    const b = rel[fo[(k + 1) % n] - 1];
    let d = (b - a) % 720;
    if (d <= 1e-9) d += 720;
    intervals.push(n === 1 ? 720 : d);
  }
  const sum = intervals.reduce((s, x) => s + x, 0);
  const valid = Math.abs(sum - 720) < 1e-6 || n === 1;
  return {
    fireAngles: rel,
    intervals,
    valid,
    message: valid ? '' : `Zündfolge mit dieser Kröpfung nicht realisierbar (Summe der Zündabstände ${sum.toFixed(0)}° ≠ 720°)`,
  };
}

/**
 * Firing angles in WORKING-CYCLE degrees (geometry.ts) for any kinematics (Phase 6):
 *  - four-stroke: firingAngles() (cycle angle = crank angle);
 *  - two-stroke: every TDC is a firing TDC, cycle angle = 2 · crank angle after cylinder 1;
 *  - Wankel: the "cylinders" are the chambers, three per rotor (rotor = ⌊i/3⌋, its phase
 *    from the throw of its eccentric); chamber j of a rotor fires 360°·j shaft after the
 *    first, cycle angle = shaft angle / 1.5.
 */
export function cycleFiringAngles(l: LayoutInput, kin: 'crank4' | 'crank2' | 'rotary'): FiringResult {
  if (kin === 'crank4') return firingAngles(l);
  const n = l.cylinders.length;
  const tdc = l.cylinders.map((c) => wrap360(l.bankAngles[c.bank] - c.throw));
  let shaft: number[];
  let period: number;
  if (kin === 'crank2') {
    shaft = tdc.map((t) => wrap360(t - tdc[0]));
    period = 360;
  } else {
    if (n % 3 !== 0) return { fireAngles: new Array<number>(n).fill(NaN), intervals: [], valid: false, message: 'Kreiskolben: drei Kammern je Läufer' };
    shaft = tdc.map((_, i) => {
      const r0 = 3 * Math.floor(i / 3);
      return (((tdc[r0] - tdc[0] + 360 * (i % 3)) % 1080) + 1080) % 1080;
    });
    period = 1080;
  }
  const rel = shaft.map((a) => (a * 720) / period);
  const sorted = [...rel].sort((a, b) => a - b);
  const intervals = sorted.map((a, k) => (k + 1 < n ? sorted[k + 1] : sorted[0] + 720) - a);
  return { fireAngles: rel, intervals: n === 1 ? [720] : intervals, valid: true, message: '' };
}

/** Wankel layout: `rotors` rotors, eccentrics 360°/rotors apart, three chambers each. */
export function rotaryLayout(rotors: number, spacing = 0.1): LayoutInput {
  const cylinders: CylinderPlacement[] = [];
  for (let r = 0; r < rotors; r++) for (let j = 0; j < 3; j++) cylinders.push({ bank: 0, z: r, throw: wrap360(-(360 / rotors) * r) });
  return {
    type: rotors >= 2 ? 'R2' : 'R1',
    bankAngles: [0],
    cylinders,
    firingOrder: cylinders.map((_, i) => i + 1),
    spacing,
  };
}

/* ------------------------------------------------------------------ */
/* Free mass forces and moments                                        */
/* ------------------------------------------------------------------ */

export interface MassInput {
  /** crank radius [m] */
  r: number;
  /** connecting-rod length [m] */
  l: number;
  /** oscillating mass per cylinder (piston + pin + rings + ~1/3 rod) [kg] */
  mOsc: number;
  /** rotating mass per throw (big end ≈ 2/3 rod + pin) [kg] */
  mRot: number;
  /** fraction of the rotating mass compensated by counterweights [-] */
  rotBalance: number;
}

export interface BalanceResult {
  /** amplitude of the 1st/2nd-order free force [N] at the given speed */
  force1: number;
  force2: number;
  /** amplitude of the 1st/2nd-order free moment about the crank centre [Nm] */
  moment1: number;
  moment2: number;
  /** resulting force vector over one revolution (for plotting) */
  phi: Float64Array;
  Fx: Float64Array;
  Fy: Float64Array;
}

/**
 * Free inertia forces/moments of the crank train (rigid engine block), computed with
 * the EXACT slider-crank acceleration (all harmonics), then Fourier-decomposed into
 * 1st and 2nd order (Pischinger/Merker, Massenausgleich; Heywood ch. 2).
 *   oscillating force of cylinder i along its axis:  F_i = −m_osc · ẍ_i
 *   rotating force of throw i (radial):              F_r = m_rot · r · ω² · (1 − balance)
 * Moments are taken about the crank centre with the cylinder axial positions z_i.
 */
export function freeMassForces(l: LayoutInput, m: MassInput, rpm: number, nPts = 360): BalanceResult {
  const omega = (rpm * 2 * Math.PI) / 60;
  const phi = new Float64Array(nPts);
  const Fx = new Float64Array(nPts);
  const Fy = new Float64Array(nPts);
  const Mx = new Float64Array(nPts);
  const My = new Float64Array(nPts);
  const lam = m.r / m.l;
  for (let k = 0; k < nPts; k++) {
    const p = (k * 360) / nPts;
    phi[k] = p;
    for (const c of l.cylinders) {
      const beta = l.bankAngles[c.bank] * DEG;
      // angle of crank pin relative to the cylinder axis
      const a = (p + c.throw) * DEG - beta;
      // exact piston acceleration along the axis (centric crank)
      const s = Math.sin(a);
      const root = Math.sqrt(1 - lam * lam * s * s);
      const d2 =
        -m.r * Math.cos(a) -
        (m.r * lam * (Math.cos(a) * Math.cos(a) - Math.sin(a) * Math.sin(a))) / root -
        (m.r * lam * lam * lam * s * s * Math.cos(a) * Math.cos(a)) / (root * root * root);
      const Fosc = -m.mOsc * d2 * omega * omega; // along axis, positive away from crank
      // axis unit vector (x horizontal, y vertical)
      const ex = Math.sin(beta);
      const ey = Math.cos(beta);
      // rotating unbalance along the throw direction
      const g = (p + c.throw) * DEG;
      const Fr = m.mRot * m.r * omega * omega * (1 - m.rotBalance);
      const fx = Fosc * ex + Fr * Math.sin(g);
      const fy = Fosc * ey + Fr * Math.cos(g);
      Fx[k] += fx;
      Fy[k] += fy;
      const z = c.z * l.spacing;
      Mx[k] += fy * z; // moment from vertical force about horizontal transverse axis
      My[k] += fx * z;
    }
  }
  // remove the moment of the mean axial position (moments about the engine centre)
  const zMean = (l.cylinders.reduce((s, c) => s + c.z, 0) / l.cylinders.length) * l.spacing;
  for (let k = 0; k < nPts; k++) {
    Mx[k] -= Fy[k] * zMean;
    My[k] -= Fx[k] * zMean;
  }
  const harm = (ax: Float64Array, ay: Float64Array, order: number) => {
    // amplitude of the (possibly elliptic) order: max |vector| of the harmonic component
    let cx = 0, sx = 0, cy = 0, sy = 0;
    for (let k = 0; k < nPts; k++) {
      const w = order * phi[k] * DEG;
      cx += ax[k] * Math.cos(w);
      sx += ax[k] * Math.sin(w);
      cy += ay[k] * Math.cos(w);
      sy += ay[k] * Math.sin(w);
    }
    const f = 2 / nPts;
    cx *= f; sx *= f; cy *= f; sy *= f;
    let max = 0;
    for (let k = 0; k < 72; k++) {
      const w = (k * 5) * DEG;
      const x = cx * Math.cos(w) + sx * Math.sin(w);
      const y = cy * Math.cos(w) + sy * Math.sin(w);
      max = Math.max(max, Math.hypot(x, y));
    }
    return max;
  };
  return {
    force1: harm(Fx, Fy, 1),
    force2: harm(Fx, Fy, 2),
    moment1: harm(My, Mx, 1),
    moment2: harm(My, Mx, 2),
    phi,
    Fx,
    Fy,
  };
}

/**
 * Cyclic speed variation (Drehungleichförmigkeit) from a crank-torque trace:
 *   ΔE = max_φ ∫(T − T̄)dφ − min_φ ∫(T − T̄)dφ,   δ = ΔE / (J · ω²)
 * (Pischinger/Merker, Drehschwingungen / Schwungrad; Heywood ch. 2).
 */
export function cyclicIrregularity(torque: ArrayLike<number>, dThetaDeg: number, J: number, rpm: number): { deltaE: number; delta: number; mean: number } {
  const n = torque.length;
  let mean = 0;
  for (let i = 0; i < n; i++) mean += torque[i];
  mean /= n;
  let e = 0;
  let emin = 0;
  let emax = 0;
  const d = dThetaDeg * DEG;
  for (let i = 0; i < n; i++) {
    e += (torque[i] - mean) * d;
    emin = Math.min(emin, e);
    emax = Math.max(emax, e);
  }
  const omega = (rpm * 2 * Math.PI) / 60;
  const deltaE = emax - emin;
  return { deltaE, delta: deltaE / (J * omega * omega), mean };
}
