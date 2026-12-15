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
 * Driver: full pedal (or the set maximum) unless a speed limit (corner, speed limit)
 * lies ahead: braking with the set deceleration so the limit is met at the start of
 * the segment (v² − v_lim² = 2·a·s), then holding the limit with a PI speed controller.
 * Gear shifts: up at the shift speed, down while braking (or when the speed sinks too
 * far) as soon as the lower gear stays below 85 % of the shift speed; during the shift
 * the clutch is open (no drive force) and the engine is brought to the speed of the new
 * gear (rev-matching blip on downshifts). Standing start: the clutch slips at the launch
 * speed and passes the engine torque on until the vehicle has reached that speed.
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
}

const seg = (length: number, grade: number, vmax: number, name?: string): RoadSegment => ({ length, grade, vmax, name });

export const ROAD_PRESETS: { id: string; name: string; text: string; road: Omit<RoadInput, 'cdA' | 'shiftRpm' | 'launchRpm' | 'shiftTime' | 'brakeDecel' | 'pedalMax'> }[] = [
  {
    id: 'track',
    name: 'Rundkurs (Rennstrecke, 4,9 km)',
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
    id: 'drag',
    name: 'Beschleunigung 0–200 km/h / Viertelmeile',
    text: 'Stehender Start, Vollgas, eine Gerade von 1 km: Beschleunigungszeiten und Schaltpunkte.',
    road: { name: 'Beschleunigung', laps: 1, timeLapse: 1, segments: [seg(1000, 0, 0, 'Gerade')] },
  },
];

export function defaultRoad(): RoadInput {
  const p = ROAD_PRESETS[0].road;
  return { ...p, segments: p.segments.map((s) => ({ ...s })), cdA: 0.65, pedalMax: 100, brakeDecel: 8, shiftRpm: 0, launchRpm: 0, shiftTime: 0.3 };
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
}

export interface RoadCommand {
  /** engine speed set point [1/min] and its rate [1/min/s] */
  rpm: number;
  rpmRate: number;
  /** driver's pedal 0…1 */
  pedal: number;
  /** last lap completed */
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
  t100 = NaN;
  t200 = NaN;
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
  /**
   * @param Je engine inertia (crank + flywheel) [kg m²]
   * @param redline highest permissible engine speed (redline or ECU limiter) [1/min]
   * @param rho air density [kg/m³]
   */
  constructor(road: RoadInput, veh: VehicleInput, Je: number, redline: number, rho: number) {
    this.road = road;
    this.veh = veh;
    this.Je = Je;
    this.rho = rho;
    this.L = Math.max(routeLength(road), 1);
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

  /** speed limit the driver aims for now [m/s] (Infinity: none), brake if needed */
  private driverTarget(): { vLim: number; brakeNow: boolean } {
    const a = Math.max(this.road.brakeDecel, 0.5);
    const segs = this.road.segments;
    const cur = this.segmentAt(this.x);
    let vLim = cur.seg.vmax > 0 ? cur.seg.vmax / 3.6 : Infinity;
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
      const s = segs[k];
      if (s.vmax > 0) {
        const vl = s.vmax / 3.6;
        // brake so the limit is reached at the segment start (5 m margin)
        if (this.v > vl && this.v * this.v - vl * vl >= 2 * a * Math.max(d - 5, 0)) brakeNow = true;
      }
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
    // ---- gear selection ----
    const nG = veh.gears.length;
    if (this.state === 'drive' && this.sinceShift > 0.4) {
      const rpmNow = this.rpmAt(this.v);
      if (rpmNow >= this.shiftRpm && this.gear < nG && pedal > 0.05) this.startShift(this.gear + 1, rpmEngine);
      else if (this.gear > 1 && this.rpmAt(this.v, this.gear - 1) < this.shiftRpm * 0.85 && (brake > 0 || (pedal > 0.6 && rpmNow < this.shiftRpm * 0.45)))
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
    const Fbrake = brake * m * Math.max(this.road.brakeDecel, 0.5);
    const Ftrac = veh.mu * m * G * veh.drivenAxleShare;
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
      Fdrive = Math.min((this.eta * this.ratio(1) * Math.max(Te, 0)) / r, Ftrac);
      this.gear = 1;
      rpmSet = Math.max(this.launchRpm, this.rpmAt(this.v, 1));
      rpmRate = 0;
    } else if (this.state === 'shift') {
      this.shiftT += h;
      const f = Math.min(this.shiftT / Math.max(this.road.shiftTime, 0.05), 1);
      const target = this.rpmAt(this.v);
      rpmSet = this.shiftFrom + (target - this.shiftFrom) * f;
      rpmRate = (target - this.shiftFrom) / Math.max(this.road.shiftTime, 0.05);
      // upshift: off the pedal; downshift: blip for rev-matching
      pedal = this.shiftDown ? 0.35 : 0;
    } else {
      Fdrive = (c * i * Te) / r;
      if (Fdrive > Ftrac) Fdrive = Ftrac;
      mRed += ((this.Je + veh.inputJ) * c * i * i) / (r * r);
      rpmSet = this.rpmAt(this.v);
      rpmRate = 0;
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
    let finished = false;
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
    };
  }
}

/**
 * Example vehicles for the road simulation (estimated values, no specific model): gear
 * ratios, final drive, tyre radius, mass, axle load, tyre grip and drag area.
 */
export const ROAD_VEHICLES: { id: string; name: string; cdA: number; vehicle: Partial<VehicleInput> }[] = [
  {
    id: 'compact',
    name: 'Kompaktwagen, Frontantrieb, 6-Gang',
    cdA: 0.65,
    vehicle: { gears: [3.36, 2.1, 1.48, 1.16, 0.94, 0.78], finalDrive: 4.39, wheelRadius: 0.305, mass: 1250, drivenAxleShare: 0.6, mu: 1.0 },
  },
  {
    id: 'sport',
    name: 'Sportcoupé, Heckantrieb, 7-Gang-DKG',
    cdA: 0.72,
    vehicle: { gears: [4.81, 2.59, 1.7, 1.28, 1.0, 0.84, 0.67], finalDrive: 3.46, wheelRadius: 0.335, mass: 1600, drivenAxleShare: 0.52, mu: 1.15 },
  },
  {
    id: 'saloon',
    name: 'Reiselimousine, Allrad, 8-Gang-Automatik',
    cdA: 0.68,
    vehicle: { gears: [5.0, 3.2, 2.14, 1.72, 1.31, 1.0, 0.82, 0.64], finalDrive: 3.15, wheelRadius: 0.34, mass: 1850, drivenAxleShare: 1.0, mu: 1.0 },
  },
  {
    id: 'formula',
    name: 'Formelwagen (ohne Abtrieb), 7-Gang',
    cdA: 1.1,
    vehicle: { gears: [5.9, 4.3, 3.4, 2.75, 2.3, 2.0, 1.79], finalDrive: 4.0, wheelRadius: 0.33, mass: 620, drivenAxleShare: 0.55, mu: 1.7 },
  },
];
