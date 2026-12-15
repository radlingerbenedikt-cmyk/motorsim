import { useStore } from '../state/store';
import { presetById } from '../physics/presets/presets';
import { presetOperatingPoint } from '../physics/validation/presets';
import { defaultEngine, defaultOperatingPoint, type EngineConfig } from '../physics/engine/config';
import { defaultEcuConfig, ecuEngineData, type EcuConfig } from '../physics/ecu/config';
import { defaultDynoConfig } from '../physics/dyno/dynoSim';
import { scenarioById } from '../physics/training/scenarios';

/**
 * Loads a real-engine preset: engine, full-load operating point at rated power, dyno
 * spark table (knock-limited MBT of the preset) and a full-load ramp over the
 * preset's speed range. The ECU gets a base calibration generated for this engine.
 */
export function loadPreset(id: string) {
  const p = presetById(id);
  if (!p) return;
  const s = useStore.getState();
  const cfg = p.build();
  const op = presetOperatingPoint(p, p.reference.powerRpm);
  const rpms = p.curveRpms;
  const fl = p.fullLoad(p.reference.powerRpm);
  const boost = fl.boostTarget ? (fl.boostTarget + op.ambient.p) / 1000 : 0;
  s.set({
    cfg,
    op,
    presetId: id,
    result: null,
    reference: null,
    mbtAdvance: null,
    engineDamage: null,
    ecu: defaultEcuConfig(ecuEngineData(cfg)),
    dyno: {
      ...s.dyno,
      // eddy-current brake sized for the engine (30 % reserve on power and torque, above the redline)
      brake: {
        ...s.dyno.brake,
        Pmax: Math.max(s.dyno.brake.Pmax, Math.ceil((1.3 * p.reference.powerKW) / 10) * 10e3),
        Tsat: Math.max(s.dyno.brake.Tsat, Math.ceil((1.3 * p.reference.torqueNm) / 50) * 50),
        nMax: Math.max(s.dyno.brake.nMax, p.redline + 1000),
      },
      faults: null,
      spark: { rpm: p.sparkTable.map(([r]) => r), advance: p.sparkTable.map(([, a]) => a) },
      test: {
        ...s.dyno.test,
        lambda: fl.lambda,
        startRpm: rpms[0],
        endRpm: rpms[rpms.length - 1],
        steadyPoints: [...rpms],
        boostTarget: boost,
      },
    },
  });
}

/** Accepts a training work order: faulty engine + base ECU calibration on the dyno. */
export function startScenario(id: string) {
  const sc = scenarioById(id);
  if (!sc) return;
  const s = useStore.getState();
  const cfg = sc.engine();
  cfg.name = `Werkstattauftrag: ${sc.title}`;
  const dyno = defaultDynoConfig();
  dyno.ecu.enabled = true;
  dyno.faults = sc.faults();
  s.set({
    cfg,
    op: defaultOperatingPoint(),
    presetId: null,
    result: null,
    reference: null,
    engineDamage: null,
    dynoResult: null,
    dynoLive: null,
    // base calibration of the healthy standard engine: the ECU does not know the fault
    ecu: defaultEcuConfig(ecuEngineData(defaultEngine())),
    dyno,
    training: { scenarioId: id, hintsUsed: 0, wrong: [], solved: false, startedAt: Date.now() },
  });
}

export function endTraining() {
  const s = useStore.getState();
  s.set({ training: null, dyno: { ...s.dyno, faults: null } });
  swapEngine(defaultEngine());
}

/**
 * ECU for another engine: a base calibration generated for it when its engine data
 * (displacement, cylinders, charging) differ, otherwise the current calibration with the
 * rev limiter of the new engine.
 */
export function ecuForEngine(cfg: EngineConfig, ecu: EcuConfig): EcuConfig {
  const d = ecuEngineData(cfg);
  const e = ecu.engine;
  const same = Math.abs(e.cylDisplacement - d.cylDisplacement) < 0.5 && e.nCyl === d.nCyl && !!e.boosted === !!d.boosted;
  if (!same) return defaultEcuConfig(d);
  const red = d.redline ?? ecu.limiter.soft;
  return { ...ecu, limiter: { ...ecu.limiter, soft: red, hard: red + 300 } };
}

/** Puts another engine on the dyno; ECU and test speed range follow the engine. */
export function swapEngine(cfg: EngineConfig) {
  const s = useStore.getState();
  const ecu = ecuForEngine(cfg, s.ecu);
  const t = s.dyno.test;
  const endRpm = Math.min(t.endRpm, ecu.limiter.soft - 100);
  s.set({
    cfg,
    ecu,
    presetId: null,
    engineDamage: null,
    dyno: endRpm === t.endRpm ? s.dyno : { ...s.dyno, test: { ...t, endRpm, startRpm: Math.min(t.startRpm, endRpm - 500) } },
  });
}
