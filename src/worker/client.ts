import type { WorkerRequest, WorkerResponse } from './protocol';
import type { DynoSample, EcuLive } from '../physics/dyno/dynoSim';

type Pending = {
  resolve: (r: WorkerResponse) => void;
  reject: (e: Error) => void;
  onProgress?: (m: string, f: number) => void;
  onSamples?: (s: DynoSample[], m: string, f: number, ecu: EcuLive | null, live?: string | null) => void;
};

type DistributiveOmit<T, K extends keyof never> = T extends unknown ? Omit<T, K> : never;

/** Promise wrapper around the physics worker. */
export class SimClient {
  private worker: Worker;
  private nextId = 1;
  private pending = new Map<number, Pending>();

  constructor() {
    this.worker = new Worker(new URL('./sim.worker.ts', import.meta.url), { type: 'module' });
    this.worker.onmessage = (ev: MessageEvent<WorkerResponse>) => {
      const m = ev.data;
      const p = this.pending.get(m.id);
      if (!p) return;
      if (m.type === 'progress') {
        p.onProgress?.(m.message, m.fraction);
        return;
      }
      if (m.type === 'dynoSamples') {
        p.onSamples?.(m.samples, m.message, m.fraction, m.ecu, m.live);
        return;
      }
      this.pending.delete(m.id);
      if (m.type === 'error') p.reject(new Error(m.message));
      else p.resolve(m);
    };
  }

  request<T extends WorkerResponse['type']>(
    req: DistributiveOmit<WorkerRequest, 'id'>,
    onProgress?: (m: string, f: number) => void,
    onSamples?: (s: DynoSample[], m: string, f: number, ecu: EcuLive | null, live?: string | null) => void,
  ): Promise<Extract<WorkerResponse, { type: T }>> {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve: resolve as (r: WorkerResponse) => void, reject, onProgress, onSamples });
      this.worker.postMessage({ ...req, id } as WorkerRequest);
    });
  }

  /** fire-and-forget message to a running job (dyno control / stop) */
  send(req: DistributiveOmit<WorkerRequest, 'id'>) {
    this.worker.postMessage({ ...req, id: 0 } as WorkerRequest);
  }
}

export const simClient = new SimClient();
