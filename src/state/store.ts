import { create } from 'zustand';
import type { RunSig, RunSummary } from '../physics/tuning/course';
import {
  defaultEngine,
  defaultOperatingPoint,
  DEFAULT_SETTINGS,
  type EngineConfig,
  type OperatingPoint,
  type SimSettings,
} from '../physics/engine/config';
import type { EngineResult } from '../physics/engine/engineSim';
import type { ValidationReport } from '../physics/validation/theory';
import type { CycleSummary, SweepKind } from '../worker/protocol';
import { defaultDynoConfig, type DynoChannel, type DynoConfig, type DynoRunResult, type DynoSample, type EcuLive } from '../physics/dyno/dynoSim';
import type { DamageState } from '../physics/engine/damage';
import type { CorrectionStandard } from '../physics/dyno/correction';
import type { StoredEcu, StoredRun } from '../storage/db';
import { defaultEcuConfig, ecuEngineData, type EcuConfig, type TableId } from '../physics/ecu/config';
import type { EcuTable } from '../physics/ecu/tables';

export interface CourseProgress {
  lesson: string | null;
  /** current step index per lesson */
  step: Record<string, number>;
  /** passed steps: "lesson/step" */
  done: string[];
  /** reference run per lesson */
  base: Record<string, RunSummary>;
}

const COURSE_KEY = 'motorsim.course.v1';
function loadCourseProgress(): CourseProgress {
  const empty: CourseProgress = { lesson: null, step: {}, done: [], base: {} };
  try {
    const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(COURSE_KEY) : null;
    return raw ? { ...empty, ...(JSON.parse(raw) as CourseProgress) } : empty;
  } catch {
    return empty;
  }
}
export function saveCourseProgress(c: CourseProgress) {
  try {
    localStorage.setItem(COURSE_KEY, JSON.stringify(c));
  } catch {
    /* ignore */
  }
}

export type Tab = 'builder' | 'point' | 'thermo' | 'sweep' | 'ecu' | 'dyno' | 'dashboard' | 'training' | 'course' | 'validation';

/** running training scenario (Phase 7) */
export interface TrainingState {
  scenarioId: string;
  hintsUsed: number;
  wrong: string[];
  solved: boolean;
  startedAt: number;
  /** time of the correct diagnosis [ms] */
  solvedAt?: number;
}
export type PowerUnit = 'kW' | 'PS' | 'hp';
export type TorqueUnit = 'Nm' | 'lbft';

export interface SweepData {
  kind: SweepKind;
  mbt: boolean;
  points: { x: number; result: CycleSummary; spark: number }[];
  label: string;
}

export interface State {
  tab: Tab;
  cfg: EngineConfig;
  op: OperatingPoint;
  settings: SimSettings;
  result: EngineResult | null;
  /** previous result for comparison (A/B) */
  reference: EngineResult | null;
  mbtAdvance: number | null;
  runInfo: string;
  busy: boolean;
  progress: { message: string; fraction: number } | null;
  error: string | null;
  sweeps: SweepData[];
  report: ValidationReport | null;
  reportMarkdown: string;
  /* ---- dyno ---- */
  dyno: DynoConfig;
  dynoRunning: boolean;
  /** logger of the running / last test (columnar, appended while running) */
  dynoLive: Record<DynoChannel, number[]> | null;
  /** increments with every batch of samples (re-render trigger) */
  dynoTick: number;
  dynoLast: DynoSample | null;
  dynoStatus: { message: string; fraction: number };
  dynoResult: DynoRunResult | null;
  /** damage of the engine on the dyno (kept between runs until reset) */
  engineDamage: DamageState | null;
  runs: StoredRun[];
  /** ids of saved runs shown in the overlay */
  overlay: string[];
  standard: CorrectionStandard;
  powerUnit: PowerUnit;
  torqueUnit: TorqueUnit;
  /* ---- ECU ---- */
  ecu: EcuConfig;
  /** table shown in the map editor */
  ecuTable: TableId;
  /** undo / redo stacks of the map editor (table snapshots) */
  ecuUndo: { id: TableId; table: EcuTable }[];
  ecuRedo: { id: TableId; table: EcuTable }[];
  /** comparison calibration B (A/B) */
  ecuB: EcuConfig | null;
  ecuSaved: StoredEcu[];
  /** last ECU snapshot of the running dyno test */
  ecuLive: EcuLive | null;
  /* ---- training (Phase 7) ---- */
  training: TrainingState | null;
  /** id of the real-engine preset loaded (null: user engine) */
  presetId: string | null;
  /** hint while a test runs: an engine edit that only takes effect with the next run */
  liveNote: string | null;
  /** operator's accelerator pedal / throttle lever [%] (manual mode and test program) */
  pedal: number;
  /** pedal springs back to 0 when released */
  pedalSpring: boolean;
  /** test program: the operator's pedal overrides the programmed pedal */
  pedalOverride: boolean;
  /** set-up fingerprint of the running / last run (tuning course) */
  dynoRunSig: RunSig | null;
  /** tuning course: current lesson, step and progress (persisted) */
  course: CourseProgress;
  set: (p: Partial<State>) => void;
}

export const useStore = create<State>((set) => ({
  tab: 'point',
  cfg: defaultEngine(),
  op: defaultOperatingPoint(),
  settings: { ...DEFAULT_SETTINGS },
  result: null,
  reference: null,
  mbtAdvance: null,
  runInfo: '',
  busy: false,
  progress: null,
  error: null,
  sweeps: [],
  report: null,
  reportMarkdown: '',
  dyno: defaultDynoConfig(),
  dynoRunning: false,
  dynoLive: null,
  dynoTick: 0,
  dynoLast: null,
  dynoStatus: { message: '', fraction: 0 },
  dynoResult: null,
  engineDamage: null,
  runs: [],
  overlay: [],
  standard: 'EWG80/1269',
  powerUnit: 'kW',
  torqueUnit: 'Nm',
  ecu: defaultEcuConfig(ecuEngineData(defaultEngine())),
  ecuTable: 've',
  ecuUndo: [],
  ecuRedo: [],
  ecuB: null,
  ecuSaved: [],
  ecuLive: null,
  training: null,
  presetId: null,
  liveNote: null,
  pedal: 100,
  pedalSpring: false,
  pedalOverride: false,
  dynoRunSig: null,
  course: loadCourseProgress(),
  set: (p) => set(p),
}));
