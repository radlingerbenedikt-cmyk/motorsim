/**
 * Wiring harness between the ECU and the simulated engine ("plant"):
 * sensors (sensors.ts) → ECU (standalone.ts) → actuators → EngineSim.
 *
 * Actuators:
 *  - electronic throttle (DC motor with position control): first-order lag
 *    τ_DK = 30 ms (Bosch "Ottomotor-Management", E-Gas; typical 60–100 ms for 0→90 %);
 *  - hydraulic vane cam phasers: rate-limited to 150 °KW/s at operating oil pressure
 *    (Merker et al. "Grundlagen Verbrennungsmotoren", variable Ventilsteuerung);
 *  - injectors: physical model (engine/injector.ts) with the TRUE hardware data of the
 *    engine — the ECU only knows its own (possibly wrong) injector settings.
 */
import type { EngineControl, EngineResult, EngineSim } from '../engine/engineSim';
import { injectedMass } from '../engine/injector';
import type { VvaState } from '../engine/valvetrain';
import type { EcuConfig } from './config';
import { fuelFactor, noFaults, type FaultSet } from './faults';
import { lag, mafVoltage, SENSOR_TAU } from './sensors';
import { StandaloneEcu, type EcuOutput, type EcuSensors } from './standalone';

export const THROTTLE_TAU = 0.03;
export const PHASER_RATE = 150;

export interface HarnessInputs {
  rpm: number;
  /** accelerator pedal 0…1 */
  pedal: number;
  /** true coolant temperature [K] */
  coolant: number;
  /** ambient [Pa, K] */
  pAmb: number;
  Tamb: number;
  vbat: number;
  speed: number;
  launch: boolean;
  clutch: boolean;
  /** time since the last update [s] */
  dt: number;
}

export class EcuHarness {
  readonly ecu: StandaloneEcu;
  /** lagged sensor states */
  private sMap = NaN;
  private sMaf = NaN;
  private sLam = NaN;
  private sIat = NaN;
  private sClt = NaN;
  private noiseSeed = 12345;
  /** actuator states */
  throttle = 0;
  vva: VvaState = { intakeAdvance: 0, exhaustRetard: 0, liftFraction: 1 };
  last: { out: EcuOutput; sensors: EcuSensors; control: EngineControl } | null = null;
  /**
   * "Spielwiese" trims on the ECU outputs (dyno, optional): fuel factor on the injected
   * mass, spark offset [°], boost target offset [kPa]
   */
  trim = { fuel: 1, spark: 0, boostKpa: 0 };

  /** plant-side faults (training mode) */
  readonly faults: FaultSet;

  constructor(cfg: EcuConfig, running: boolean, throttle0: number, faults?: FaultSet | null) {
    this.ecu = new StandaloneEcu(cfg, running);
    this.throttle = throttle0;
    this.faults = faults ?? noFaults();
  }

  /** sensor readings from the last engine cycle */
  sensors(r: EngineResult | null, inp: HarnessInputs): EcuSensors {
    const dt = inp.dt;
    const F = this.faults;
    const pMan = r ? r.pPlenumMean : inp.pAmb;
    const airKgH = r ? r.mAir * (inp.rpm / (60 * (r.revsPerCycle ?? 2))) * 3600 : 0;
    let lam = NaN;
    if (r && r.lambdaExhaust.length) {
      let s = 0;
      for (const l of r.lambdaExhaust) s += Math.min(l, 10);
      lam = s / r.lambdaExhaust.length;
    }
    this.sMap = lag(this.sMap, (F.mapGain * pMan) / 1000, dt, SENSOR_TAU.map);
    this.sMaf = lag(this.sMaf, mafVoltage(F.mafGain * airKgH), dt, SENSOR_TAU.maf);
    this.sLam = lag(this.sLam, lam + F.lambdaOffset, dt, SENSOR_TAU.lambda);
    // IAT sensor sits in the plenum: on charged engines it reads the charge air after
    // the intercooler, otherwise the ambient air
    const Tin = r?.boost && r.boost.kind !== 'none' ? r.boost.TIC : inp.Tamb;
    this.sIat = lag(this.sIat, Tin + F.iatOffset - 273.15, dt, SENSOR_TAU.iat);
    // Knock sensor: band-pass (≈ 6–15 kHz) amplitude ≈ MAPO of the cylinder, attenuated with the
    // distance to the sensor (one sensor between cylinders 2 and 3: ±10 % per cylinder pitch),
    // plus the mechanical background noise (valve seating, piston slap) rising with speed
    // (Bosch "Ottomotor-Management", Klopfsensor; Heywood ch. 9.6.2).
    const zc = r ? r.cylinders.length : 0;
    const knock: number[] = [];
    for (let i = 0; i < zc; i++) {
      const dist = Math.abs(i - (zc - 1) / 2);
      const noise = 0.05 + 0.04 * (inp.rpm / 1000);
      this.noiseSeed = (this.noiseSeed * 1664525 + 1013904223) >>> 0;
      const u = this.noiseSeed / 2 ** 32;
      knock.push((r!.cylinders[i].mapo / 1e5) * (1 - 0.1 * dist) + noise * (0.5 + u));
    }
    this.sClt = lag(this.sClt, inp.coolant + F.cltOffset - 273.15, dt, SENSOR_TAU.clt);
    return {
      rpm: inp.rpm,
      map: this.sMap,
      baro: inp.pAmb / 1000,
      iat: this.sIat,
      clt: this.sClt,
      tps: this.throttle * 100,
      pedal: inp.pedal * 100,
      mafVolt: this.sMaf,
      lambda: this.sLam,
      vbat: inp.vbat,
      speed: inp.speed,
      launchSwitch: inp.launch,
      clutchSwitch: inp.clutch,
      knock,
    };
  }

  /**
   * Runs the ECU for the coming cycle and applies its outputs to the engine.
   * Returns the throttle (0…1) and VVA state the engine must use.
   */
  apply(sim: EngineSim, r: EngineResult | null, inp: HarnessInputs, initFilm = false): { throttle: number; vva: VvaState } {
    const s = this.sensors(r, inp);
    this.ecu.boostTrim = this.trim.boostKpa;
    const out = this.ecu.update(s, inp.dt);
    if (this.trim.spark) out.spark = out.spark.map((x) => x + this.trim.spark);
    // electronic throttle
    this.throttle += (out.throttle - this.throttle) * (1 - Math.exp(-inp.dt / THROTTLE_TAU));
    this.throttle = Math.min(Math.max(this.throttle, 0), 1);
    // cam phasers
    const vt = sim.cfg.valvetrain.vva;
    const step = PHASER_RATE * inp.dt;
    const toward = (x: number, t: number) => x + Math.min(Math.max(t - x, -step), step);
    if (vt.intakePhaser) this.vva.intakeAdvance = toward(this.vva.intakeAdvance, out.vvtIntake);
    if (vt.exhaustPhaser) this.vva.exhaustRetard = toward(this.vva.exhaustRetard, out.vvtExhaust);
    // injectors (true hardware)
    const period = (60 * sim.geo.revsPerCycle) / Math.max(inp.rpm, 50);
    const hw = sim.cfg.injection.injector;
    const pMan = r ? r.pPlenumMean : inp.pAmb;
    const fuel: number[] = [];
    const injAngle: number[] = [];
    out.pw.forEach((pw, i) => {
      const m = injectedMass(hw, pw, period, inp.vbat, pMan, inp.pAmb, sim.fuel.density);
      fuel.push(pw > 0 ? m.mass * fuelFactor(this.faults, i) * this.trim.fuel : 0);
      // pulse length in working-cycle degrees (shaft degrees / k, geometry.ts)
      injAngle.push(Math.max((m.pulse * 6 * inp.rpm) / sim.geo.k, 1));
    });
    const ignite = this.faults.deadCoils.length ? out.ignite.map((on, i) => on && !this.faults.deadCoils.includes(i)) : out.ignite;
    const control: EngineControl = { fuel, injAngle, eoi: out.eoi, spark: out.spark, ignite };
    sim.setControl(control, initFilm);
    if (sim.boost) sim.setBoostCommand(out.boost);
    sim.setPortWallTemp(inp.coolant);
    this.last = { out, sensors: s, control };
    return { throttle: this.throttle, vva: { ...this.vva } };
  }
}
