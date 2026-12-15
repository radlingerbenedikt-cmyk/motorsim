/**
 * Lumped thermal model of coolant and oil (two heat capacities).
 *
 *   C_c · dT_c/dt = (1 − f_o)·Q̇_wall + (1 − f_fo)·P_fric + UA_oc·(T_o − T_c) − Q̇_hx
 *   C_o · dT_o/dt =      f_o ·Q̇_wall +      f_fo ·P_fric − UA_oc·(T_o − T_c)
 *
 * Q̇_wall: gas-to-wall heat flow of all cylinders (Woschni, from the cycle simulation).
 * f_o:    share of the wall heat that leaves through the piston into the oil
 *         (piston cooling jets / splash). Heywood ch. 12.1: the piston carries roughly
 *         a quarter to a third of the combustion-chamber heat; part of it returns to
 *         the liner through the rings.
 * P_fric: friction power (Chen–Flynn); f_fo = share dissipated in the oil film
 *         (bearings, rings), the remainder (pumps, accessories) ends up in the coolant.
 * UA_oc:  oil–coolant heat exchanger.
 * Capacities include the participating metal mass (block, head, sump).
 *
 * Heat rejection:
 *   engine dyno: conditioning unit, a coolant/water heat exchanger whose valve is
 *     PI-controlled to the coolant set point (Martyr & Plint ch. 5, "Cooling water
 *     and exhaust systems"):  Q̇_hx = v · UA_hx · (T_c − T_water)
 *   chassis dyno: vehicle radiator behind a speed-following fan. Wax thermostat opens
 *     linearly between T_open and T_full; radiator conductance scales with air speed
 *     like a turbulent convective coefficient (Dittus–Boelter: h ∝ u^0.8, Heywood ch. 12):
 *     Q̇_hx = θ · UA_ref · (u_air/u_ref)^0.8 · (T_c − T_amb)
 *
 * Coupling to the cycle model: the gas-side wall temperatures shift with the fluid
 * temperatures (head and liner with the coolant, piston with the oil), i.e. constant
 * wall-to-fluid temperature drop. Oil viscosity acts on the friction: the hydrodynamic
 * Chen–Flynn term scales with (μ(T_oil)/μ(100 °C))^0.5 (damage.ts, hydroFrictionFactor),
 * so a cold engine has more friction (and heats its oil faster), hot oil less.
 */

export interface ThermalInput {
  /** heat capacity coolant circuit incl. metal [J/K] */
  coolantCapacity: number;
  /** heat capacity oil circuit incl. sump metal [J/K] */
  oilCapacity: number;
  /** share of wall heat into the oil [-] */
  wallToOil: number;
  /** share of friction power into the oil [-] */
  frictionToOil: number;
  /** oil–coolant heat exchanger [W/K] */
  oilCoolerUA: number;
  /** coolant set point of the conditioning unit [K] */
  coolantSetpoint: number;
  /** conditioning heat exchanger UA at full valve opening [W/K] */
  hxUA: number;
  /** process water temperature [K] */
  waterTemp: number;
  /** vehicle radiator UA at the reference air speed [W/K] */
  radiatorUA: number;
  /** reference air speed for radiatorUA [m/s] */
  radiatorRefSpeed: number;
  /** thermostat start-to-open / fully open [K] */
  thermostatOpen: number;
  thermostatFull: number;
  /** reference temperatures at which the wall temperatures of the config apply [K] */
  refCoolant: number;
  refOil: number;
  /** initial temperatures [K] */
  initCoolant: number;
  initOil: number;
}

/** 2-litre passenger-car engine (estimated values) */
export const DEFAULT_THERMAL: ThermalInput = {
  coolantCapacity: 6.5 * 3600 + 25 * 480,
  oilCapacity: 4.5 * 2100 + 8 * 900,
  wallToOil: 0.2,
  frictionToOil: 0.6,
  // oil–water plate cooler of a 2-l engine plus convection of sump and crankcase to the
  // coolant jacket: ≈ 450 W/K puts the oil ≈ 30 K above the coolant at ≈ 14 kW into the oil
  // (rated power), i.e. 120–130 °C – the usual full-load sump temperature (Bosch,
  // Kraftfahrtechnisches Taschenbuch: Motoröl im Dauerbetrieb bis ≈ 130–140 °C). With
  // 120 W/K the oil ran away to > 200 °C in an endurance run.
  oilCoolerUA: 450,
  coolantSetpoint: 363.15,
  hxUA: 2500,
  waterTemp: 293.15,
  radiatorUA: 900,
  radiatorRefSpeed: 25,
  thermostatOpen: 360.15,
  thermostatFull: 375.15,
  refCoolant: 363.15,
  refOil: 373.15,
  initCoolant: 363.15,
  initOil: 373.15,
};

export interface ThermalState {
  Tc: number;
  To: number;
  /** heat flows of the last step [W] */
  qCool: number;
  qOil: number;
  qOilCooler: number;
  qReject: number;
  /** valve / thermostat opening 0…1 */
  opening: number;
}

/** air speed through the radiator produced by the electric fan [m/s] (estimate, see step) */
export const FAN_AIR_SPEED = 4.5;

export class ThermalModel {
  s: ThermalState;
  private integ = 0;
  /** energy bookkeeping for validation [J] */
  energyIn = 0;
  energyOut = 0;
  readonly p: ThermalInput;
  constructor(p: ThermalInput) {
    this.p = p;
    this.s = { Tc: p.initCoolant, To: p.initOil, qCool: 0, qOil: 0, qOilCooler: 0, qReject: 0, opening: 0 };
  }

  storedEnergy(): number {
    return this.p.coolantCapacity * this.s.Tc + this.p.oilCapacity * this.s.To;
  }

  /**
   * @param qWall wall heat flow [W]
   * @param pFric friction power [W]
   * @param rejection 'dyno' (conditioning unit) or 'vehicle' (radiator) with air speed and ambient T
   */
  step(dt: number, qWall: number, pFric: number, rejection: { kind: 'dyno' } | { kind: 'vehicle'; airSpeed: number; Tamb: number; fan?: boolean }) {
    const p = this.p;
    const s = this.s;
    const qOil = p.wallToOil * qWall + p.frictionToOil * pFric;
    const qCool = (1 - p.wallToOil) * qWall + (1 - p.frictionToOil) * pFric;
    const qOc = p.oilCoolerUA * (s.To - s.Tc);
    let qRej: number;
    if (rejection.kind === 'dyno') {
      // PI on the valve, gains from the coolant time constant (τ = C/UA_hx)
      const e = s.Tc - p.coolantSetpoint;
      const kp = 0.15;
      const ki = 0.15 / Math.max((p.coolantCapacity / p.hxUA) * 0.5, 1);
      const raw = kp * e + ki * (this.integ + e * dt);
      if (!((raw >= 1 && e > 0) || (raw <= 0 && e < 0))) this.integ += e * dt;
      s.opening = Math.min(Math.max(kp * e + ki * this.integ, 0), 1);
      qRej = s.opening * p.hxUA * Math.max(s.Tc - p.waterTemp, 0);
    } else {
      s.opening = Math.min(Math.max((s.Tc - p.thermostatOpen) / (p.thermostatFull - p.thermostatOpen), 0), 1);
      // electric radiator fan (switched by the ECU): face velocity equivalent to
      // FAN_AIR_SPEED of ram air (typical 300–400 W fan, ≈ 1.5 m³/s through 0.35 m²)
      const u = rejection.fan ? Math.max(rejection.airSpeed, FAN_AIR_SPEED) : rejection.airSpeed;
      const ua = p.radiatorUA * Math.pow(Math.max(u, 2) / p.radiatorRefSpeed, 0.8);
      qRej = s.opening * ua * Math.max(s.Tc - rejection.Tamb, 0);
    }
    s.Tc += (dt * (qCool + qOc - qRej)) / p.coolantCapacity;
    s.To += (dt * (qOil - qOc)) / p.oilCapacity;
    s.qCool = qCool;
    s.qOil = qOil;
    s.qOilCooler = qOc;
    s.qReject = qRej;
    this.energyIn += (qOil + qCool) * dt;
    this.energyOut += qRej * dt;
  }

  /** wall-temperature offsets for the cycle model [K] */
  wallOffsets(): { coolant: number; oil: number } {
    return { coolant: this.s.Tc - this.p.refCoolant, oil: this.s.To - this.p.refOil };
  }
}
