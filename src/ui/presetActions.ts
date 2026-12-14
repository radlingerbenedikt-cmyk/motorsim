import { useStore } from '../state/store';
import { presetById } from '../physics/presets/presets';
import { presetOperatingPoint } from '../physics/validation/presets';
import { defaultEngine, defaultOperatingPoint } from '../physics/engine/config';
import { defaultEcuConfig, ecuEngineData } from '../physics/ecu/config';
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
  s.set({ training: null, cfg: defaultEngine(), dyno: { ...s.dyno, faults: null }, engineDamage: null });
}
