import type { EngineConfig, OperatingPoint, SimSettings } from '../physics/engine/config';
import type { EngineResult } from '../physics/engine/engineSim';
import type { ValidationReport } from '../physics/validation/theory';
import type { DamageState } from '../physics/engine/damage';
import type { DynoConfig, DynoRunResult, DynoSample, EcuLive, LiveUpdate, ManualControl } from '../physics/dyno/dynoSim';
import type { EcuConfig } from '../physics/ecu/config';

export type SweepKind = 'spark' | 'rpm' | 'lambda';

export type WorkerRequest =
  | { id: number; type: 'point'; cfg: EngineConfig; op: OperatingPoint; settings: SimSettings; mbt: boolean }
  | {
      id: number;
      type: 'sweep';
      kind: SweepKind;
      cfg: EngineConfig;
      op: OperatingPoint;
      settings: SimSettings;
      values: number[];
      mbt: boolean;
    }
  | { id: number; type: 'validate' }
  | { id: number; type: 'dyno'; cfg: EngineConfig; op: OperatingPoint; settings: SimSettings; dyno: DynoConfig; ecu?: EcuConfig; damage?: DamageState | null }
  /** control messages for the running dyno test (no answer) */
  | { id: number; type: 'dynoControl'; control: ManualControl }
  /** live changes of the ECU calibration and the engine data while the test runs */
  | { id: number; type: 'dynoUpdate'; update: LiveUpdate }
  | { id: number; type: 'dynoStop' };

/** EngineResult without the large arrays (sweeps) */
export type CycleSummary = Omit<EngineResult, 'trace' | 'cylP' | 'balance'>;

export type WorkerResponse =
  | { id: number; type: 'point'; result: EngineResult; mbtAdvance: number | null; ms: number; cycles: number }
  | { id: number; type: 'sweep'; kind: SweepKind; points: { x: number; result: CycleSummary; spark: number }[]; ms: number }
  | { id: number; type: 'validate'; report: ValidationReport; markdown: string }
  | { id: number; type: 'progress'; message: string; fraction: number }
  | { id: number; type: 'dynoSamples'; samples: DynoSample[]; message: string; fraction: number; ecu: EcuLive | null; live?: string | null }
  | { id: number; type: 'dyno'; result: DynoRunResult }
  | { id: number; type: 'error'; message: string };
