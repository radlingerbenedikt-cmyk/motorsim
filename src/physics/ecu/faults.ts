/**
 * Phase 7: faults on the plant side of the wiring harness (training mode).
 *
 * The ECU keeps calculating with its own calibration; a fault changes what its sensors
 * report or what its actuators really deliver. The symptoms (mixture deviation, trims,
 * misfire, knock retard, power loss) therefore emerge from the same physics as in the
 * fault-free engine – nothing is pasted on.
 *
 * Mechanical faults (cam timing, blocked catalyst, clogged air filter, low compression,
 * wrong fuel) are changes of the EngineConfig and are applied by the training scenario
 * (training/scenarios.ts).
 */
export interface FaultSet {
  /** coolant sensor reads this much off [K] (e.g. −40: cold reading on a warm engine) */
  cltOffset: number;
  /** intake air sensor reads this much off [K] */
  iatOffset: number;
  /** MAP sensor gain error (1 = correct) */
  mapGain: number;
  /** air-mass meter: real air flow seen by the sensor element ×gain (dirty hot film < 1) */
  mafGain: number;
  /** wide-band λ sensor reading offset [-] */
  lambdaOffset: number;
  /** real fuel delivery per injector relative to nominal (clogged < 1, leaking > 1) */
  injectorGain: number[];
  /** fuel pressure relative to nominal (weak pump / regulator): flow ∝ √p */
  fuelPressureGain: number;
  /** ignition coil / plug defective: cylinder indices (0-based) that never ignite */
  deadCoils: number[];
}

export function noFaults(): FaultSet {
  return { cltOffset: 0, iatOffset: 0, mapGain: 1, mafGain: 1, lambdaOffset: 0, injectorGain: [], fuelPressureGain: 1, deadCoils: [] };
}

export function hasFaults(f: FaultSet | null | undefined): boolean {
  if (!f) return false;
  const n = noFaults();
  return (
    f.cltOffset !== n.cltOffset ||
    f.iatOffset !== n.iatOffset ||
    f.mapGain !== n.mapGain ||
    f.mafGain !== n.mafGain ||
    f.lambdaOffset !== n.lambdaOffset ||
    f.fuelPressureGain !== n.fuelPressureGain ||
    f.deadCoils.length > 0 ||
    f.injectorGain.some((g) => g !== 1)
  );
}

/** real fuel mass factor of cylinder i */
export function fuelFactor(f: FaultSet, i: number): number {
  return (f.injectorGain[i] ?? 1) * Math.sqrt(Math.max(f.fuelPressureGain, 0));
}
