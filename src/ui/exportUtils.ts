import type { EngineResult, Trace } from '../physics/engine/engineSim';
import { TRACE_CHANNELS } from '../physics/engine/engineSim';

export function download(name: string, text: string, type = 'text/plain') {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  URL.revokeObjectURL(url);
}

const UNITS: Record<string, string> = {
  theta: '°KW', p: 'Pa', V: 'm3', T: 'K', Tu: 'K', Tb: 'K', xb: '-', liftI: 'm', liftE: 'm',
  camLiftI: 'm', camLiftE: 'm', mdotI: 'kg/s', mdotE: 'kg/s', pPlenum: 'Pa', pPort: 'Pa', pExh: 'Pa',
  pCollector: 'Pa', hrr: 'J/°KW', qWall: 'J/°KW', torque: 'Nm',
};

export function traceToCsv(t: Trace): string {
  const head = TRACE_CHANNELS.map((c) => `${c} [${UNITS[c]}]`).join(';');
  const n = t.theta.length;
  const rows: string[] = [head];
  for (let i = 0; i < n; i++) rows.push(TRACE_CHANNELS.map((c) => (Number.isFinite(t[c][i]) ? t[c][i].toPrecision(7) : '')).join(';'));
  return rows.join('\n');
}

export function resultToJson(r: EngineResult): string {
  const { trace: _t, cylP: _c, balance: _b, ...rest } = r;
  void _t;
  void _c;
  void _b;
  return JSON.stringify(rest, null, 2);
}
