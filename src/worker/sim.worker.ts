/// <reference lib="webworker" />
/**
 * Physics runs here, off the UI thread. The physics package has no UI dependency.
 */
import { EngineSim } from '../physics/engine/engineSim';
import { findMBT } from '../physics/engine/sweeps';
import { reportToMarkdown } from '../physics/validation/theory';
import { runFullValidation } from '../physics/validation/report';
import type { CycleSummary, WorkerRequest, WorkerResponse } from './protocol';
import { DynoSim, type DynoSample } from '../physics/dyno/dynoSim';

const post = (m: WorkerResponse, transfer: Transferable[] = []) =>
  (self as unknown as DedicatedWorkerGlobalScope).postMessage(m, transfer);

/** the running dyno test (the loop yields to the event loop after every engine cycle) */
let dyno: DynoSim | null = null;

const yieldToEvents = () => new Promise<void>((r) => setTimeout(r, 0));

async function runDyno(req: Extract<WorkerRequest, { type: 'dyno' }>) {
  const ds = new DynoSim(req.cfg, req.dyno, req.op, req.settings, req.ecu, req.damage);
  dyno = ds;
  let buf: DynoSample[] = [ds.prepare()];
  let lastPost = 0;
  const flush = () => {
    const p = ds.progress();
    post({ id: req.id, type: 'dynoSamples', samples: buf, message: p.text, fraction: p.fraction, ecu: ds.ecuLive, live: ds.takeLiveMessage() });
    buf = [];
    lastPost = performance.now();
  };
  flush();
  try {
    while (!ds.done) {
      const s = ds.step();
      if (s) buf.push(s);
      // instruments: ~10 updates per second; control/stop messages are handled in between
      if (performance.now() - lastPost > 100) flush();
      await yieldToEvents();
    }
    flush();
    post({ id: req.id, type: 'dyno', result: ds.result() });
  } finally {
    dyno = null;
  }
}

self.onmessage = (ev: MessageEvent<WorkerRequest>) => {
  const req = ev.data;
  if (req.type === 'dynoControl') {
    dyno?.control(req.control);
    return;
  }
  if (req.type === 'dynoUpdate') {
    dyno?.liveUpdate(req.update);
    return;
  }
  if (req.type === 'dynoStop') {
    dyno?.abort('vom Bediener gestoppt');
    return;
  }
  if (req.type === 'dyno') {
    runDyno(req).catch((e) => post({ id: req.id, type: 'error', message: e instanceof Error ? e.message : String(e) }));
    return;
  }
  try {
    if (req.type === 'point') {
      const t0 = performance.now();
      const sim = new EngineSim(req.cfg, req.op, req.settings);
      let mbtAdvance: number | null = null;
      let result;
      if (req.mbt) {
        post({ id: req.id, type: 'progress', message: 'MBT-Suche …', fraction: 0.3 });
        const m = findMBT(sim, req.op);
        mbtAdvance = m.sparkAdvance;
        result = m.result;
      } else {
        result = sim.runToSteadyState(true);
      }
      const transfer: ArrayBuffer[] = [];
      if (result.trace) for (const a of Object.values(result.trace) as Float64Array[]) transfer.push(a.buffer as ArrayBuffer);
      if (result.cylP) for (const a of result.cylP) transfer.push(a.buffer as ArrayBuffer);
      post({ id: req.id, type: 'point', result, mbtAdvance, ms: performance.now() - t0, cycles: sim.cycles }, transfer);
    } else if (req.type === 'sweep') {
      const t0 = performance.now();
      const sim = new EngineSim(req.cfg, req.op, req.settings);
      const points: { x: number; result: CycleSummary; spark: number }[] = [];
      req.values.forEach((x, i) => {
        post({ id: req.id, type: 'progress', message: `Punkt ${i + 1}/${req.values.length}`, fraction: i / req.values.length });
        const op = { ...req.op };
        if (req.kind === 'spark') op.sparkAdvance = x;
        if (req.kind === 'rpm') op.rpm = x;
        if (req.kind === 'lambda') op.lambda = x;
        let r;
        let spark = op.sparkAdvance;
        if (req.mbt && req.kind !== 'spark') {
          const m = findMBT(sim, op);
          r = m.result;
          spark = m.sparkAdvance;
        } else {
          sim.setOperatingPoint(op);
          r = sim.runToSteadyState(false);
        }
        const { trace: _t, cylP: _c, balance: _b, ...summary } = r;
        void _t;
        void _c;
        void _b;
        points.push({ x, result: summary, spark });
      });
      post({ id: req.id, type: 'sweep', kind: req.kind, points, ms: performance.now() - t0 });
    } else if (req.type === 'validate') {
      const report = runFullValidation((message, fraction) => post({ id: req.id, type: 'progress', message, fraction }));
      post({ id: req.id, type: 'validate', report, markdown: reportToMarkdown(report) });
    }
  } catch (e) {
    post({ id: req.id, type: 'error', message: e instanceof Error ? e.message : String(e) });
  }
};
