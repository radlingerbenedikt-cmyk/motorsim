/**
 * IndexedDB storage for engine configurations and dyno runs (with their logs).
 * Plain IndexedDB API, no dependency.
 */
import type { EngineConfig } from '../physics/engine/config';
import type { DynoConfig, DynoRunResult } from '../physics/dyno/dynoSim';
import type { EcuConfig } from '../physics/ecu/config';

const DB_NAME = 'motorsim';
const VERSION = 3;
const STORE_ENGINES = 'engines';
const STORE_RUNS = 'runs';
const STORE_ECU = 'ecu';

/** a stored ECU calibration (all maps and settings) */
export interface StoredEcu {
  name: string;
  savedAt: string;
  ecu: EcuConfig;
}

export interface StoredEngine {
  name: string;
  savedAt: string;
  cfg: EngineConfig;
}

export interface StoredRun {
  id: string;
  name: string;
  savedAt: string;
  /** engine and dyno set-up used for the run (for repetition) */
  cfg: EngineConfig;
  dyno: DynoConfig;
  result: DynoRunResult;
  /** ECU calibration used for the run (if the ECU drove the engine) */
  ecu?: EcuConfig;
}

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_ENGINES)) db.createObjectStore(STORE_ENGINES, { keyPath: 'name' });
      if (!db.objectStoreNames.contains(STORE_RUNS)) db.createObjectStore(STORE_RUNS, { keyPath: 'id' });
      if (!db.objectStoreNames.contains(STORE_ECU)) db.createObjectStore(STORE_ECU, { keyPath: 'name' });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function tx<T>(store: string, mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return open().then(
    (db) =>
      new Promise<T>((resolve, reject) => {
        const t = db.transaction(store, mode);
        const r = fn(t.objectStore(store));
        r.onsuccess = () => resolve(r.result);
        r.onerror = () => reject(r.error);
      }),
  );
}

export const engineDb = {
  save: (e: StoredEngine) => tx(STORE_ENGINES, 'readwrite', (s) => s.put(e)),
  list: () => tx<StoredEngine[]>(STORE_ENGINES, 'readonly', (s) => s.getAll() as IDBRequest<StoredEngine[]>),
  remove: (name: string) => tx(STORE_ENGINES, 'readwrite', (s) => s.delete(name)),
};

export const runDb = {
  save: (r: StoredRun) => tx(STORE_RUNS, 'readwrite', (s) => s.put(r)),
  list: () => tx<StoredRun[]>(STORE_RUNS, 'readonly', (s) => s.getAll() as IDBRequest<StoredRun[]>),
  remove: (id: string) => tx(STORE_RUNS, 'readwrite', (s) => s.delete(id)),
};

export const ecuDb = {
  save: (e: StoredEcu) => tx(STORE_ECU, 'readwrite', (s) => s.put(e)),
  list: () => tx<StoredEcu[]>(STORE_ECU, 'readonly', (s) => s.getAll() as IDBRequest<StoredEcu[]>),
  remove: (name: string) => tx(STORE_ECU, 'readwrite', (s) => s.delete(name)),
};
