/**
 * Road and track simulation on the engine dyno ("Straßenlastsimulation", speed-follow
 * method; Martyr & Plint, "Engine Testing", ch. 10 – dynamic road-load simulation):
 * a virtual vehicle with driver drives a route; the dyno brake makes the engine follow the
 * engine speed of that vehicle. The engine itself is the real (simulated) one, so load,
 * temperatures, wear and damage come from the cycle model – only the car is virtual.
 *
 * Longitudinal dynamics (Mitschke & Wallentowitz, "Dynamik der Kraftfahrzeuge", ch. 2–4):
 *   m_red · dv/dt = F_drive − F_air − F_roll − F_grade − F_brake
 *   F_drive = c · i · T_e / r_dyn            c = η (traction) or 1/η (overrun)
 *   F_air   = ½ ρ c_w A v²,   F_roll = f · m g cos α,   F_grade = m g sin α
 *   m_red   = m + (J_wheels + J_driveline)/r² + (J_engine + J_input) · c · i²/r²
 *   traction limit:  F_drive ≤ μ · m g · (driven axle share)
 * T_e is the effective engine torque of the cycle at constant speed; the engine inertia
 * is therefore part of m_red (rotating-mass factor of the gear).
 *
 * Tyre grip (Mitschke & Wallentowitz ch. 3, Milliken & Milliken "Race Car Vehicle
 * Dynamics" ch. 2): traction with dynamic axle-load shift, for rear-wheel drive
 *   F_x ≤ μ·m·g·ψ / (1 − μ·h/l)   (front-wheel drive: 1 + μ·h/l, all-wheel drive: μ·m·g),
 * braking on all wheels a ≤ min(a_driver, μ·g), corner speed from the radius
 *   v_corner = √(μ·g·R)   (no downforce; the lateral grip equals μ).
 *
 * Driver: full pedal (or the set maximum) unless a speed limit (corner, speed limit)
 * lies ahead: braking so the limit is met at the start of the segment
 * (v² − v_lim² = 2·a·s), lift-off/overrun while braking, holding the limit through the
 * corner with a PI speed controller (part load), progressive throttle at the corner
 * exit (pedal rate ≤ 2.5 /s), then flat out again.
 * Gear shifts: up at the shift speed, down while braking (or when the speed sinks too
 * far) as soon as the lower gear stays below 78 % of the shift speed. Manual gearbox:
 * the clutch is open during the shift (no drive force, off the pedal), rev-matching blip
 * on downshifts. Powershift (dual-clutch, automatic): the torque is handed over to the
 * new gear without interruption – the pedal stays, the engine torque drives through the
 * slipping clutch of the new gear while the engine is pulled to its new speed.
 * Standing start: the clutch slips at the launch speed and passes the engine torque on
 * until the vehicle has reached that speed.
 *
 * Time lapse k (as in the endurance program): temperatures and component loads age
 * k times faster than the mechanics, so the odometer counts k·distance as equivalent
 * mileage ("how many kilometres at full load does the engine survive").
 */
import { G, drivetrainEfficiency, dragTorque, type VehicleInput } from './vehicle';

export interface RoadSegment {
  /** length [m] */
  length: number;
  /** grade [%] (positive: uphill) */
  grade: number;
  /** speed limit at this segment (corner, limit) [km/h], 0 = none */
  vmax: number;
  /** corner radius [m] (0/none: straight); the corner speed follows from the tyre grip */
  radius?: number;
  /** name shown in the progress (optional) */
  name?: string;
}

export interface RoadInput {
  segments: RoadSegment[];
  /** name of the route (preset or own) */
  name: string;
  /** laps (passes through the route), 0 = until stopped or engine failure */
  laps: number;
  /** drag area c_w · A [m²] */
  cdA: number;
  /** maximum pedal of the driver [%] (100 = flat out) */
  pedalMax: number;
  /** braking deceleration of the driver [m/s²] */
  brakeDecel: number;
  /** upshift speed [1/min], 0 = automatic (just below the redline / ECU limiter) */
  shiftRpm: number;
  /** launch (clutch slip) speed [1/min], 0 = automatic */
  launchRpm: number;
  /** shift time, clutch open [s] */
  shiftTime: number;
  /** time lapse of temperatures and wear (≥ 1) */
  timeLapse: number;
  /** powershift gearbox (dual-clutch / automatic): shifts without traction interruption */
  powershift?: boolean;
  /**
   * top-speed run: the run ends when the speed no longer rises (mean acceleration over
   * 2 s below 0.05 m/s²) or at the end of the route
   */
  vmaxRun?: boolean;
  /**
   * computation speed: 0 = every engine cycle computed, 1 = fast, 2 = very fast. In
   * steady driving (no shift, no pedal or brake change) one computed cycle stands for
   * several cycles up to ≈ 50 / 120 ms (mechanics, turbo, heat and fuel scaled).
   */
  calcSpeed?: number;
  /**
   * ram air (default on): the vehicle's radiator, the charge-air cooler and the engine
   * bay see the driving speed – heat soak in slow sections, cooling on the straights.
   * Off: the dyno's conditioning unit and fan as on the bench.
   */
  ramAir?: boolean;
  /** tyre compound (grip window), default 'sport' */
  tyre?: TyreKind;
  /** tyres pre-heated to their working temperature (tyre warmers / out-lap), default on */
  tyreWarm?: boolean;
  /**
   * traction control / launch control (default on): the drive force is held at the
   * peak grip. Off: excess torque spins the wheels – sliding friction ≈ 80 % of the
   * peak, the engine flares and the tyres heat up.
   */
  tractionControl?: boolean;
}

export type TyreKind = 'street' | 'sport' | 'semi' | 'slick';

/**
 * Tyre grip over the tread temperature: μ = μ_ref·(1 − k·min(((T − T_opt)/ΔT)², 1)).
 * Rubber friction peaks in a temperature window (viscoelastic loss maximum, Persson;
 * Pacejka "Tyre and Vehicle Dynamics" ch. 1); race compounds have a narrower, hotter
 * window and lose much more grip when cold.
 */
export const TYRES: Record<TyreKind, { name: string; Topt: number; width: number; k: number }> = {
  street: { name: 'Straßenreifen', Topt: 333.15, width: 50, k: 0.08 },
  sport: { name: 'Sportreifen (UHP)', Topt: 353.15, width: 45, k: 0.15 },
  semi: { name: 'Semi-Slick', Topt: 363.15, width: 40, k: 0.25 },
  slick: { name: 'Slick', Topt: 373.15, width: 35, k: 0.4 },
};

export function tyreGripFactor(kind: TyreKind, T: number): number {
  const t = TYRES[kind];
  const x = (T - t.Topt) / t.width;
  return 1 - t.k * Math.min(x * x, 1);
}

/**
 * Lumped tread temperature of the four tyres:
 *   C·dT/dt = s·(|F_x| + |F_y|)·v + F_x,spin·v_slip − hA(v)·(T − T_amb)
 * s ≈ 0.03 (share of the tyre force × speed dissipated by slip and hysteresis), C ≈ 25 kJ/K
 * (tread layers of four tyres), hA = 40·(1 + 0.12·v) W/K (forced convection) – warm-up in
 * about one lap, ≈ 70–90 °C on a track (pyrometer values of sport tyres).
 */
const TYRE_C = 25e3;
const TYRE_S = 0.03;
/** sliding friction / peak friction of a spinning tyre */
const MU_SLIDE = 0.8;

const seg = (length: number, grade: number, vmax: number, name?: string): RoadSegment => ({ length, grade, vmax, name });
/** corner of radius R [m] */
const crn = (length: number, grade: number, radius: number, name: string): RoadSegment => ({ length, grade, vmax: 0, radius, name });

export const ROAD_PRESETS: { id: string; name: string; text: string; road: Omit<RoadInput, 'cdA' | 'shiftRpm' | 'launchRpm' | 'shiftTime' | 'brakeDecel' | 'pedalMax'> }[] = [
  {
    id: 'gp',
    name: 'Grand-Prix-Kurs (5,5 km, 12 Kurven)',
    text: 'Fiktive Rennstrecke: Haarnadeln, Schikanen, schnelle Bögen, Bergauf- und Bergab-Passagen. Vollgas, hart bremsen, runterschalten, Teillast durch die Kurve, wieder Gang für Gang hoch – ständige Lastwechsel. Kurvengeschwindigkeit aus Radius und Reifenhaftung.',
    road: {
      name: 'Grand-Prix-Kurs',
      laps: 3,
      timeLapse: 1,
      segments: [
        seg(950, 1, 0, 'Start-Ziel-Gerade'),
        crn(60, 0, 18, 'T1 Haarnadel'),
        seg(280, 1, 0, 'Gerade'),
        crn(90, 0, 45, 'T2 Links'),
        crn(110, 0, 60, 'T3 Rechts'),
        seg(420, 3, 0, 'Bergauf'),
        crn(150, 0, 120, 'T4 Kuppe'),
        seg(250, 2, 0, 'Gerade bergauf'),
        crn(50, 0, 15, 'T5 Spitzkehre'),
        seg(600, -4, 0, 'Gefälle'),
        crn(220, 0, 250, 'T6 schnelle Links'),
        seg(300, -2, 0, 'Gerade bergab'),
        crn(80, 0, 25, 'T7 Schikane'),
        seg(350, 0, 0, 'Gerade'),
        crn(120, 0, 70, 'T8 Links'),
        crn(90, 0, 40, 'T9 Rechts'),
        seg(700, -1, 0, 'Gegengerade'),
        crn(60, 0, 20, 'T10 Bremsschikane'),
        seg(250, 2, 0, 'Gerade'),
        crn(140, 0, 90, 'T11 Zielkurve'),
        seg(200, 1, 0, 'Auslauf Start-Ziel'),
      ],
    },
  },
  {
    id: 'track',
    name: 'Rundkurs einfach (4,9 km, 6 Kurven)',
    text: 'Fiktiver Rundkurs mit langen Geraden, Haarnadel, Bergauf-Passage und Gefälle – volle Rennfahrt mit Bremsen und Gangwechseln.',
    road: {
      name: 'Rundkurs',
      laps: 5,
      timeLapse: 1,
      segments: [
        seg(900, 0, 0, 'Start-Ziel-Gerade'),
        seg(120, 0, 75, 'Kurve 1'),
        seg(450, 2, 0, 'Gerade bergauf'),
        seg(180, 4, 110, 'Bergauf-Kurve'),
        seg(400, 6, 0, 'Steilstück'),
        seg(90, 0, 55, 'Haarnadel'),
        seg(600, -5, 0, 'Gefälle'),
        seg(200, -2, 140, 'schnelle Links'),
        seg(700, 0, 0, 'Gegengerade'),
        seg(150, 0, 90, 'Schikane'),
        seg(400, -1, 0, 'Zwischengerade'),
        seg(160, 0, 100, 'Zielkurve'),
        seg(450, -2, 0, 'Auslauf Start-Ziel'),
      ],
    },
  },
  {
    id: 'pass',
    name: 'Passstraße (10 km bergauf, 8 %)',
    text: 'Bergaufstrecke mit Kehren: lange Volllast bei niedriger Fahrgeschwindigkeit – Kühlung und Öl werden hart gefordert.',
    road: {
      name: 'Passstraße',
      laps: 1,
      timeLapse: 1,
      segments: Array.from({ length: 10 }, (_, k) => [seg(850, 8, 0, `Rampe ${k + 1}`), seg(150, 10, 45, `Kehre ${k + 1}`)]).flat(),
    },
  },
  {
    id: 'autobahn',
    name: 'Autobahn Vollgas (Gang für Gang bis V_max)',
    text: 'Stehender Start, alle Gänge bis zur Abregeldrehzahl durch, dann Dauervollgas in der Endgeschwindigkeit. Mit Zeitraffer: wie viele Kilometer Volllast hält der Motor?',
    road: {
      name: 'Autobahn',
      laps: 0,
      timeLapse: 30,
      segments: [seg(10000, 0, 0, 'Autobahn eben'), seg(3000, 1.5, 0, 'leichte Steigung'), seg(3000, -1.5, 0, 'Gefälle')],
    },
  },
  {
    id: 'country',
    name: 'Landstraße (100 km/h, Hügel, Ortsdurchfahrt)',
    text: 'Normales Fahren: Beschleunigen, Tempolimit halten, Hügel, 50 km/h im Ort.',
    road: {
      name: 'Landstraße',
      laps: 3,
      timeLapse: 1,
      segments: [seg(1500, 0, 100), seg(800, 4, 100, 'Hügel'), seg(800, -4, 100, 'Hügel ab'), seg(600, 0, 50, 'Ortsdurchfahrt'), seg(1200, 0, 100), seg(300, 0, 70, 'Kurve'), seg(800, 2, 100)],
    },
  },
  {
    id: 'drag8',
    name: 'Drag Race 1/8 Meile (201 m)',
    text: 'Stehender Start mit Launch-Drehzahl, Vollgas über 201,17 m. Zeitzettel: 60 ft, 330 ft, 1/8 Meile mit Endgeschwindigkeit.',
    road: { name: 'Drag 1/8 Meile', laps: 1, timeLapse: 1, segments: [seg(201.168, 0, 0, '1/8 Meile')] },
  },
  {
    id: 'drag4',
    name: 'Drag Race 1/4 Meile (402 m)',
    text: 'Stehender Start mit Launch-Drehzahl, Vollgas über 402,34 m. Zeitzettel: 60 ft, 330 ft, 1/8 Meile, 1000 ft, 1/4 Meile mit Endgeschwindigkeit.',
    road: { name: 'Drag 1/4 Meile', laps: 1, timeLapse: 1, segments: [seg(402.336, 0, 0, '1/4 Meile')] },
  },
  {
    id: 'drag2',
    name: 'Drag Race 1/2 Meile (805 m)',
    text: 'Halbe Meile aus dem Stand – zeigt neben der Traktion auch die Leistung bei hoher Geschwindigkeit.',
    road: { name: 'Drag 1/2 Meile', laps: 1, timeLapse: 1, segments: [seg(804.672, 0, 0, '1/2 Meile')] },
  },
  {
    id: 'vmax',
    name: 'Vmax-Messung (Höchstgeschwindigkeit, 20 km Gerade)',
    text: 'Stehender Start, Vollgas durch alle Gänge, bis die Geschwindigkeit nicht mehr steigt. Ergebnis: Vmax, Gang und Drehzahl, begrenzt durch Luftwiderstand oder Drehzahl.',
    road: { name: 'Vmax-Messung', laps: 1, timeLapse: 1, vmaxRun: true, segments: [seg(20000, 0, 0, 'Vmax-Gerade')] },
  },
  {
    id: 'drag',
    name: 'Beschleunigung 0–200 km/h / Viertelmeile',
    text: 'Stehender Start, Vollgas, eine Gerade von 1 km: Beschleunigungszeiten und Schaltpunkte.',
    road: { name: 'Beschleunigung', laps: 1, timeLapse: 1, segments: [seg(1000, 0, 0, 'Gerade')] },
  },
];

export function defaultRoad(): RoadInput {
  const p = ROAD_PRESETS[0].road;
  return { ...p, segments: p.segments.map((s) => ({ ...s })), cdA: 0.65, pedalMax: 100, brakeDecel: 10, shiftRpm: 0, launchRpm: 0, shiftTime: 0.45, powershift: false, calcSpeed: 1, ramAir: true, tyre: 'sport', tyreWarm: true, tractionControl: true };
}

/** speed limit of a segment for a tyre grip μ [m/s] (Infinity: none) */
export function segmentLimit(s: RoadSegment, mu: number): number {
  let v = s.vmax > 0 ? s.vmax / 3.6 : Infinity;
  if (s.radius && s.radius > 0) v = Math.min(v, Math.sqrt(Math.max(mu, 0.1) * G * s.radius));
  return v;
}

/** maximum traction force with dynamic axle-load shift [N] */
export function tractionLimit(veh: VehicleInput, mu = veh.mu): number {
  const m = veh.mass;
  const drive = veh.drive ?? (veh.drivenAxleShare >= 0.99 ? 'awd' : 'fwd');
  if (drive === 'awd') return mu * m * G;
  const hl = veh.cgRatio ?? 0.2;
  const base = mu * m * G * veh.drivenAxleShare;
  return drive === 'rwd' ? base / Math.max(1 - mu * hl, 0.3) : base / (1 + mu * hl);
}

export function routeLength(r: RoadInput): number {
  return r.segments.reduce((a, s) => a + Math.max(s.length, 0), 0);
}

/** elevation profile of the route: distance [m] and height [m] at the segment ends */
export function elevationProfile(r: RoadInput): { x: number[]; h: number[] } {
  const x = [0];
  const h = [0];
  for (const s of r.segments) {
    const L = Math.max(s.length, 0);
    x.push(x[x.length - 1] + L);
    h.push(h[h.length - 1] + L * Math.sin(Math.atan(s.grade / 100)));
  }
  return { x, h };
}

export interface RoadSummary {
  route: string;
  laps: number;
  lapTimes: number[];
  /** distance actually driven [km] */
  distanceKm: number;
  /** equivalent mileage with time lapse [km] */
  equivKm: number;
  /** driving time [s] and equivalent operating time [s] */
  time: number;
  equivTime: number;
  vmax: number;
  vavg: number;
  /** fuel consumption [l/100 km] */
  fuelL100: number;
  /** share of the driving time with pedal ≥ 95 % */
  fullLoadShare: number;
  shifts: number;
  /** acceleration times [s] (NaN: not reached) */
  t100: number;
  t200: number;
  /** quarter mile (402 m) time [s] and speed [km/h] */
  quarterMile: number;
  quarterMileSpeed: number;
  timeLapse: number;
  /** drag-race time slip: elapsed time [s] and speed [km/h] at the marks (NaN: not reached) */
  timeslip: { label: string; dist: number; t: number; v: number }[];
  /** top-speed run: speed reached, gear, engine speed, limit and equilibrium estimate */
  vmaxRun: { v: number; gear: number; rpm: number; limit: 'drag' | 'rpm'; vEq: number } | null;
  /** highest tyre tread temperature [°C] */
  tyreTmax?: number;
}

/** drag-race marks [m] (60 ft … 1/2 mile) */
export const TIMESLIP_MARKS: { label: string; dist: number }[] = [
  { label: '60 ft', dist: 18.288 },
  { label: '330 ft', dist: 100.584 },
  { label: '1/8 Meile', dist: 201.168 },
  { label: '1000 ft', dist: 304.8 },
  { label: '1/4 Meile', dist: 402.336 },
  { label: '1/2 Meile', dist: 804.672 },
];

export interface RoadCommand {
  /** engine speed set point [1/min] and its rate [1/min/s] */
  rpm: number;
  rpmRate: number;
  /** driver's pedal 0…1 */
  pedal: number;
  /** last lap completed (or top speed reached) */
  finished: boolean;
}

const W = Math.PI / 30;

/** Virtual vehicle with driver on a route. */
export class RoadVehicle {
  v = 0;
  /** position within the lap [m] */
  x = 0;
  lap = 0;
  gear = 1;
  state: 'launch' | 'drive' | 'shift' = 'launch';
  brake = 0;
  pedal = 1;
  distance = 0;
  time = 0;
  fuelKg = 0;
  shifts = 0;
  vmax = 0;
  lapTimes: number[] = [];
  private lapStart = 0;
  private fullTime = 0;
  private shiftT = 0;
  private shiftFrom = 0;
  private shiftDown = false;
  private sinceShift = 10;
  private piI = 0;
  /** time since the last pedal/brake/state change [s] (steady driving → cycle multiple) */
  private sinceChange = 0;
  private lastPedalCmd = 1;
  private pedalRef = 1;
  t100 = NaN;
  t200 = NaN;
  private slip: { t: number; v: number }[] = TIMESLIP_MARKS.map(() => ({ t: NaN, v: NaN }));
  /** speed history every 0.5 s (top-speed run) */
  private vHist: { t: number; v: number }[] = [];
  private vmaxDone: RoadSummary['vmaxRun'] = null;
  private readonly redline: number;
  quarterMile = NaN;
  quarterMileSpeed = NaN;
  private readonly L: number;
  private readonly eta: number;
  readonly shiftRpm: number;
  readonly launchRpm: number;
  readonly road: RoadInput;
  readonly veh: VehicleInput;
  private Je: number;
  private readonly rho: number;
  /** tread temperature [K] */
  tyreT: number;
  private readonly Tamb: number;
  /** wheels spinning (no traction control) and the flare of the engine speed [-] */
  wheelspin = false;
  private spinSlip = 0;
  tyreTmax = 0;
  /**
   * @param Je engine inertia (crank + flywheel) [kg m²]
   * @param redline highest permissible engine speed (redline or ECU limiter) [1/min]
   * @param rho air density [kg/m³]
   * @param Tamb ambient temperature [K] (tyres)
   */
  constructor(road: RoadInput, veh: VehicleInput, Je: number, redline: number, rho: number, Tamb = 298.15) {
    this.road = road;
    this.Tamb = Tamb;
    this.tyreT = road.tyreWarm === false ? Tamb : TYRES[road.tyre ?? 'sport'].Topt;
    this.tyreTmax = this.tyreT;
    this.veh = veh;
    this.Je = Je;
    this.rho = rho;
    this.L = Math.max(routeLength(road), 1);
    this.redline = redline;
    this.eta = drivetrainEfficiency(veh);
    this.shiftRpm = road.shiftRpm > 0 ? road.shiftRpm : Math.round(redline * 0.97);
    this.launchRpm = road.launchRpm > 0 ? road.launchRpm : Math.max(2500, Math.round(this.shiftRpm * 0.4));
  }

  setEngineInertia(Je: number) {
    this.Je = Je;
  }

  ratio(gear = this.gear): number {
    const g = this.veh.gears;
    return g[Math.min(Math.max(gear, 1), g.length) - 1] * this.veh.finalDrive;
  }

  /** engine speed of the vehicle speed in a gear [1/min] */
  rpmAt(v: number, gear = this.gear): number {
    return ((v / this.veh.wheelRadius) * this.ratio(gear)) / W;
  }

  segmentAt(x: number): { seg: RoadSegment; start: number; index: number } {
    let s = 0;
    const segs = this.road.segments;
    for (let k = 0; k < segs.length; k++) {
      if (x < s + segs[k].length || k === segs.length - 1) return { seg: segs[k], start: s, index: k };
      s += segs[k].length;
    }
    return { seg: segs[0], start: 0, index: 0 };
  }

  get grade(): number {
    return this.segmentAt(this.x).seg.grade;
  }

  get lapsDone(): boolean {
    return this.road.laps > 0 && this.lap >= this.road.laps;
  }

  /** tyre–road friction coefficient at the current tread temperature [-] */
  get mu(): number {
    return this.veh.mu * tyreGripFactor(this.road.tyre ?? 'sport', this.tyreT);
  }

  /** braking deceleration: the driver's, limited by the tyre grip [m/s²] */
  get brakeDecel(): number {
    return Math.max(Math.min(this.road.brakeDecel, this.mu * G), 0.5);
  }

  /** steady driving: no shift, launch, pedal or brake change in the last 0.3 s */
  get steady(): boolean {
    return this.state === 'drive' && this.sinceShift > 0.3 && this.sinceChange > 0.3;
  }

  /** speed limit the driver aims for now [m/s] (Infinity: none), brake if needed */
  private driverTarget(): { vLim: number; brakeNow: boolean } {
    const a = this.brakeDecel;
    const mu = this.mu;
    const segs = this.road.segments;
    const cur = this.segmentAt(this.x);
    let vLim = segmentLimit(cur.seg, mu);
    let brakeNow = this.v > vLim + 0.5;
    // look ahead over the braking distance from the current speed (wrapping into the next lap)
    const horizon = (this.v * this.v) / (2 * a) + 30;
    let d = cur.start + cur.seg.length - this.x;
    let k = cur.index;
    let n = 0;
    const lastLap = this.road.laps > 0 && this.lap >= this.road.laps - 1;
    while (d < horizon && n++ < segs.length) {
      k++;
      if (k >= segs.length) {
        if (lastLap) break;
        k = 0;
      }
      const vl = segmentLimit(segs[k], mu);
      // brake so the limit is reached at the segment start (5 m margin)
      if (Number.isFinite(vl) && this.v > vl && this.v * this.v - vl * vl >= 2 * a * Math.max(d - 5, 0)) brakeNow = true;
      const s = segs[k];
      d += s.length;
    }
    if (!Number.isFinite(vLim) && brakeNow) vLim = this.v;
    return { vLim, brakeNow };
  }

  /**
   * One time step with the effective engine torque Te [Nm] of the running cycle and the
   * actual engine speed [1/min]. Returns the engine speed set point and the pedal.
   */
  step(h: number, Te: number, rpmEngine: number): RoadCommand {
    const veh = this.veh;
    const r = veh.wheelRadius;
    const m = veh.mass;
    const alpha = Math.atan(this.grade / 100);
    const { vLim, brakeNow } = this.driverTarget();
    this.sinceShift += h;
    // ---- driver: pedal and brake ----
    let pedal = this.road.pedalMax / 100;
    let brake = 0;
    if (brakeNow) {
      pedal = 0;
      brake = 1;
      this.piI = 0;
    } else if (Number.isFinite(vLim) && this.v > vLim - 3 / 3.6) {
      // hold the limit: PI on the speed error (pedal per km/h)
      const e = (vLim - this.v) * 3.6;
      this.piI = Math.min(Math.max(this.piI + 0.04 * e * h, 0), 1);
      pedal = Math.min(Math.max(0.08 * e + this.piI, 0), this.road.pedalMax / 100);
    } else {
      this.piI = Math.min(this.piI + 0.2 * h, 0.4);
    }
    // rev limit in the top gear (no upshift left): the pedal is cut back above the redline
    if (this.gear >= veh.gears.length && this.state === 'drive') {
      const over = this.rpmAt(this.v) - this.redline;
      if (over > -100) pedal *= Math.min(Math.max(-over / 200 + 0.5, 0), 1);
    }
    // progressive throttle (corner exit): pedal rises at most 2.5 /s, lifting is immediate
    if (this.state === 'drive' && pedal > this.lastPedalCmd) pedal = Math.min(pedal, this.lastPedalCmd + 2.5 * h);
    // steady driving: pedal within ±2 % of the reference since the last change, brake unchanged
    if (Math.abs(pedal - this.pedalRef) > 0.02 || (brake > 0) !== this.brake > 0) {
      this.sinceChange = 0;
      this.pedalRef = pedal;
    } else this.sinceChange += h;
    this.lastPedalCmd = pedal;
    // ---- gear selection ----
    const nG = veh.gears.length;
    if (this.state === 'drive' && this.sinceShift > 0.4) {
      // engine speed incl. the flare of spinning wheels
      const rpmNow = this.rpmAt(this.v) * (1 + this.spinSlip);
      if (rpmNow >= this.shiftRpm && this.gear < nG && pedal > 0.05) this.startShift(this.gear + 1, rpmEngine);
      // downshift while braking only as far as the lower gear stays below ≈ 78 % of the shift
      // speed (driver picks the corner gear, no 1st-gear hairpins at the limiter)
      else if (this.gear > 1 && this.rpmAt(this.v, this.gear - 1) < this.shiftRpm * 0.78 && (brake > 0 || (pedal > 0.6 && rpmNow < this.shiftRpm * 0.45)))
        this.startShift(this.gear - 1, rpmEngine);
      else if (this.gear === 1 && rpmNow < this.launchRpm * 0.7) this.state = 'launch';
      else if (this.gear > 1 && rpmNow < Math.min(this.launchRpm, 0.3 * this.shiftRpm)) this.startShift(this.gear - 1, rpmEngine);
    }
    // ---- forces ----
    const i = this.ratio();
    const ww = this.v / r;
    const Fair = 0.5 * this.rho * this.road.cdA * this.v * this.v;
    const Froll = this.v > 0.05 ? veh.rollingResistance * m * G * Math.cos(alpha) : 0;
    const Fgrade = m * G * Math.sin(alpha);
    const Fdl = dragTorque(veh, ww) / r;
    const Fbrake = brake * m * this.brakeDecel;
    const Ftrac = tractionLimit(veh, this.mu);
    const tc = this.road.tractionControl !== false;
    let spin = false;
    // drive force through the tyres: traction control holds the peak, else the wheels spin
    const tyreForce = (demand: number) => {
      if (demand <= Ftrac) return demand;
      if (tc) return Ftrac;
      spin = true;
      return MU_SLIDE * Ftrac;
    };
    let rpmSet: number;
    let rpmRate: number;
    let Fdrive = 0;
    const c = Te >= 0 ? this.eta : 1 / this.eta;
    const mWheels = m + (veh.wheelJ + veh.drivelineJ) / (r * r);
    let mRed = mWheels;
    if (this.state === 'launch') {
      // clutch slips at the launch speed and passes the engine torque on
      pedal = this.road.pedalMax / 100;
      if (brake > 0) pedal = 0;
      Fdrive = tyreForce((this.eta * this.ratio(1) * Math.max(Te, 0)) / r);
      this.gear = 1;
      rpmSet = Math.max(this.launchRpm, this.rpmAt(this.v, 1));
      rpmRate = 0;
    } else if (this.state === 'shift') {
      this.shiftT += h;
      const f = Math.min(this.shiftT / Math.max(this.road.shiftTime, 0.05), 1);
      const target = this.rpmAt(this.v);
      rpmSet = this.shiftFrom + (target - this.shiftFrom) * f;
      rpmRate = (target - this.shiftFrom) / Math.max(this.road.shiftTime, 0.05);
      if (this.road.powershift) {
        // torque handover: the slipping clutch of the new gear carries the engine torque
        if (brake > 0) pedal = this.shiftDown ? 0.2 : 0;
        Fdrive = tyreForce((c * i * Te) / r);
      } else {
        // manual: clutch open; upshift off the pedal, downshift with a blip for rev-matching
        pedal = this.shiftDown ? 0.35 : 0;
      }
    } else {
      Fdrive = tyreForce((c * i * Te) / r);
      mRed += ((this.Je + veh.inputJ) * c * i * i) / (r * r);
      rpmSet = this.rpmAt(this.v);
      rpmRate = 0;
    }
    // wheelspin: the engine flares above the road speed (≈ 15 % slip), the tyres heat up
    this.wheelspin = spin;
    this.spinSlip += ((spin ? 0.15 : 0) - this.spinSlip) * Math.min(8 * h, 1);
    // (the engine limiter caps the flare)
    if (this.state === 'drive' && this.spinSlip > 1e-3) rpmSet = Math.min(rpmSet * (1 + this.spinSlip), Math.max(this.redline, rpmSet));
    {
      const seg = this.segmentAt(this.x).seg;
      const Flat = seg.radius && seg.radius > 0 ? (m * this.v * this.v) / seg.radius : 0;
      const vSlip = this.spinSlip * Math.max(this.v, 10);
      const Pin = TYRE_S * (Math.abs(Fdrive) + Fbrake + Flat) * this.v + Math.max(Fdrive, 0) * vSlip;
      const hA = 40 * (1 + 0.12 * this.v);
      this.tyreT += ((Pin - hA * (this.tyreT - this.Tamb)) / TYRE_C) * h;
      if (this.tyreT > this.tyreTmax) this.tyreTmax = this.tyreT;
    }
    const F = Fdrive - Fair - Froll - Fgrade - Fdl - Fbrake;
    let a = F / mRed;
    if (this.v <= 0 && a < 0) a = 0;
    this.v = Math.max(this.v + a * h, 0);
    if (this.state === 'drive') rpmRate = (a / r) * i / W;
    if (this.state === 'shift' && this.shiftT >= this.road.shiftTime) {
      this.state = 'drive';
      this.sinceShift = 0;
    }
    if (this.state === 'launch' && this.rpmAt(this.v, 1) >= this.launchRpm) {
      this.state = 'drive';
      this.sinceShift = 0;
    }
    // ---- bookkeeping ----
    const dx = this.v * h;
    this.x += dx;
    this.distance += dx;
    this.time += h;
    if (pedal >= 0.95 && this.state !== 'shift') this.fullTime += h;
    this.vmax = Math.max(this.vmax, this.v);
    const kmh = this.v * 3.6;
    if (!Number.isFinite(this.t100) && kmh >= 100) this.t100 = this.time;
    if (!Number.isFinite(this.t200) && kmh >= 200) this.t200 = this.time;
    if (!Number.isFinite(this.quarterMile) && this.distance >= 402.336) {
      this.quarterMile = this.time;
      this.quarterMileSpeed = kmh;
    }
    TIMESLIP_MARKS.forEach((mk, k) => {
      const sl = this.slip[k];
      if (Number.isFinite(sl.t) || this.distance < mk.dist) return;
      // interpolate within the step
      const f = dx > 0 ? Math.min(Math.max((mk.dist - (this.distance - dx)) / dx, 0), 1) : 1;
      sl.t = this.time - h * (1 - f);
      sl.v = kmh;
    });
    let finished = false;
    // top-speed run: speed no longer rising
    if (this.road.vmaxRun && this.state === 'drive') {
      const last = this.vHist[this.vHist.length - 1];
      if (!last || this.time - last.t >= 0.5) this.vHist.push({ t: this.time, v: this.v });
      if (this.vHist.length > 8) this.vHist.shift();
      const H = this.vHist;
      if (H.length >= 5 && this.time > 8 && this.gear > 1) {
        const a2 = (H[H.length - 1].v - H[H.length - 5].v) / (H[H.length - 1].t - H[H.length - 5].t);
        if (a2 < 0.05) {
          // equilibrium estimate: a falls linearly with v near the top speed
          const a1 = (H[H.length - 3].v - H[H.length - 5].v) / (H[H.length - 3].t - H[H.length - 5].t);
          const a0 = (H[H.length - 1].v - H[H.length - 3].v) / (H[H.length - 1].t - H[H.length - 3].t);
          const dv = (H[H.length - 1].v - H[H.length - 3].v) / 2 + 1e-6;
          const slope = (a0 - a1) / Math.max(dv, 1e-3);
          const vEq = slope < -1e-4 && a0 > 0 ? this.v - a0 / slope : this.v;
          const rpm = this.rpmAt(this.v);
          this.vmaxDone = { v: this.vmax * 3.6, gear: this.gear, rpm, limit: rpm > this.redline - 150 ? 'rpm' : 'drag', vEq: Math.max(vEq, this.v) * 3.6 };
          finished = true;
        }
      }
    }
    if (this.x >= this.L) {
      this.x -= this.L;
      this.lap++;
      this.lapTimes.push(this.time - this.lapStart);
      this.lapStart = this.time;
      if (this.lapsDone) finished = true;
    }
    this.pedal = pedal;
    this.brake = brake;
    return { rpm: rpmSet, rpmRate, pedal, finished };
  }

  private startShift(to: number, rpmEngine: number) {
    this.shiftDown = to < this.gear;
    this.gear = to;
    this.state = 'shift';
    this.shiftT = 0;
    this.shiftFrom = rpmEngine;
    this.shifts++;
  }

  /** @param fuelDensity liquid fuel density [kg/m³] */
  summary(timeLapse: number, fuelDensity: number): RoadSummary {
    const km = this.distance / 1000;
    const fuelL = (this.fuelKg / fuelDensity) * 1000;
    return {
      route: this.road.name,
      laps: this.lap,
      lapTimes: [...this.lapTimes],
      distanceKm: km,
      equivKm: km * timeLapse,
      time: this.time,
      equivTime: this.time * timeLapse,
      vmax: this.vmax * 3.6,
      vavg: this.time > 0 ? (this.distance / this.time) * 3.6 : 0,
      fuelL100: km > 0.05 ? (fuelL / km) * 100 : NaN,
      fullLoadShare: this.time > 0 ? this.fullTime / this.time : 0,
      shifts: this.shifts,
      t100: this.t100,
      t200: this.t200,
      quarterMile: this.quarterMile,
      quarterMileSpeed: this.quarterMileSpeed,
      timeLapse,
      timeslip: TIMESLIP_MARKS.map((m, k) => ({ ...m, t: this.slip[k].t, v: this.slip[k].v })),
      vmaxRun: this.vmaxDone,
      tyreTmax: this.tyreTmax - 273.15,
    };
  }
}

/**
 * Example vehicles for the road simulation (estimated values, no specific model): gear
 * ratios, final drive, tyre radius, mass with driver, axle load, tyre grip, centre of
 * gravity, drag area and gearbox type.
 */
export const ROAD_VEHICLES: { id: string; name: string; cdA: number; vehicle: Partial<VehicleInput>; road: Pick<RoadInput, 'powershift' | 'shiftTime' | 'brakeDecel' | 'tyre'> }[] = [
  {
    id: 'compact',
    name: 'Kompaktwagen, Frontantrieb, 6-Gang Hand (1250 kg)',
    cdA: 0.65,
    vehicle: { gears: [3.36, 2.1, 1.48, 1.16, 0.94, 0.78], finalDrive: 4.39, wheelRadius: 0.305, mass: 1250, drivenAxleShare: 0.6, mu: 1.0, drive: 'fwd', cgRatio: 0.21 },
    road: { powershift: false, shiftTime: 0.45, brakeDecel: 9, tyre: 'street' },
  },
  {
    id: 'sport',
    name: 'Sportcoupé, Heckantrieb, 7-Gang-DKG (1600 kg)',
    cdA: 0.72,
    vehicle: { gears: [4.81, 2.59, 1.7, 1.28, 1.0, 0.84, 0.67], finalDrive: 3.46, wheelRadius: 0.335, mass: 1600, drivenAxleShare: 0.52, mu: 1.15, drive: 'rwd', cgRatio: 0.18 },
    road: { powershift: true, shiftTime: 0.12, brakeDecel: 11, tyre: 'sport' },
  },
  {
    id: 'saloon',
    name: 'Reiselimousine, Allrad, 8-Gang-Automatik (1850 kg)',
    cdA: 0.68,
    vehicle: { gears: [5.0, 3.2, 2.14, 1.72, 1.31, 1.0, 0.82, 0.64], finalDrive: 3.15, wheelRadius: 0.34, mass: 1850, drivenAxleShare: 1.0, mu: 1.0, drive: 'awd', cgRatio: 0.2 },
    road: { powershift: true, shiftTime: 0.25, brakeDecel: 9.5, tyre: 'sport' },
  },
  {
    id: 'formula',
    name: 'Formelwagen (ohne Abtrieb), 7-Gang sequenziell (620 kg)',
    cdA: 1.1,
    vehicle: { gears: [5.9, 4.3, 3.4, 2.75, 2.3, 2.0, 1.79], finalDrive: 4.0, wheelRadius: 0.33, mass: 620, drivenAxleShare: 0.55, mu: 1.7, drive: 'rwd', cgRatio: 0.11 },
    road: { powershift: false, shiftTime: 0.05, brakeDecel: 16, tyre: 'slick' },
  },
];
