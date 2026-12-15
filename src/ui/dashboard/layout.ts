import type { DynoChannel } from '../../physics/dyno/dynoSim';
import type { TableId } from '../../physics/ecu/config';

/** widget kinds of the user dashboard */
export type WidgetKind = 'gauge' | 'value' | 'trend' | 'operator' | 'control' | 'program' | 'map' | 'ecuLive' | 'temps' | 'advisor';

export interface Widget {
  id: string;
  kind: WidgetKind;
  /** width in grid columns (of 12) */
  w: number;
  /** height in grid rows */
  h: number;
  /** gauge / value: channel */
  ch?: DynoChannel;
  /** trend: channels */
  chs?: DynoChannel[];
  /** trend: visible window [s] (0 = whole run) */
  win?: number;
  /** map: ECU table */
  table?: TableId;
  /** gauge: manual scale */
  min?: number;
  max?: number;
  red?: number;
}

export interface Dashboard {
  /** grid row height [px] */
  rowH: number;
  widgets: Widget[];
}

export const WIDGET_NAMES: Record<WidgetKind, string> = {
  gauge: 'Rundinstrument',
  value: 'Digitalanzeige',
  trend: 'Zeitverlauf',
  operator: 'Gaspedal & Bedienpult',
  control: 'Prüfstand Start/Stopp',
  program: 'Dauerlauf-Programm',
  map: 'ECU-Kennfeld (live)',
  ecuLive: 'ECU live: was & warum',
  temps: 'Bauteiltemperaturen',
  advisor: 'Berater: Stellschrauben',
};

const DEFAULT_SIZE: Record<WidgetKind, [number, number]> = {
  gauge: [2, 3],
  value: [2, 1],
  trend: [6, 4],
  operator: [3, 4],
  control: [3, 3],
  program: [3, 5],
  map: [6, 6],
  ecuLive: [3, 8],
  temps: [3, 3],
  advisor: [3, 6],
};

let seq = 0;
export const newId = () => `w${Date.now().toString(36)}${(seq++).toString(36)}`;

export function makeWidget(kind: WidgetKind, extra: Partial<Widget> = {}): Widget {
  const [w, h] = DEFAULT_SIZE[kind];
  const base: Widget = { id: newId(), kind, w, h };
  if (kind === 'gauge' || kind === 'value') base.ch = 'rpm';
  if (kind === 'trend') {
    base.chs = ['rpm', 'torqueMeas'];
    base.win = 60;
  }
  if (kind === 'map') base.table = 've';
  return { ...base, ...extra };
}

const W = (kind: WidgetKind, w: number, h: number, extra: Partial<Widget> = {}) => makeWidget(kind, { w, h, ...extra });

export const DASH_PRESETS: { id: string; name: string; make: () => Dashboard }[] = [
  {
    id: 'endurance',
    name: 'Dauerlauf (Temperaturen)',
    make: () => ({
      rowH: 80,
      widgets: [
        W('control', 3, 3),
        W('gauge', 2, 3, { ch: 'rpm' }),
        W('gauge', 2, 3, { ch: 'powerMeas' }),
        W('gauge', 2, 3, { ch: 'pistonTemp' }),
        W('gauge', 3, 3, { ch: 'oil' }),
        W('program', 3, 5),
        W('trend', 6, 5, { chs: ['pistonTemp', 'valveTemp', 'oil', 'coolant'], win: 0 }),
        W('advisor', 3, 5),
        W('operator', 3, 4),
        W('trend', 6, 4, { chs: ['rpm', 'pedal', 'torqueMeas'], win: 120 }),
        W('value', 3, 1, { ch: 'progTime' }),
        W('value', 3, 1, { ch: 'oilPressure' }),
        W('value', 3, 1, { ch: 'egt' }),
        W('value', 3, 1, { ch: 'bsfc' }),
        W('temps', 3, 4),
      ],
    }),
  },
  {
    id: 'tuning',
    name: 'Abstimmung (ECU live)',
    make: () => ({
      rowH: 80,
      widgets: [
        W('operator', 3, 4),
        W('map', 6, 7, { table: 've' }),
        W('advisor', 3, 5),
        W('ecuLive', 3, 5),
        W('control', 3, 3),
        W('gauge', 2, 3, { ch: 'rpm' }),
        W('gauge', 2, 3, { ch: 'lambda', min: 0.7, max: 1.3 }),
        W('gauge', 2, 3, { ch: 'map' }),
        W('trend', 6, 3, { chs: ['lambda', 'lambdaTarget', 'stft'], win: 30 }),
        W('value', 3, 1, { ch: 'spark' }),
        W('value', 3, 1, { ch: 'duty' }),
      ],
    }),
  },
  {
    id: 'power',
    name: 'Leistung (Instrumente)',
    make: () => ({
      rowH: 80,
      widgets: [
        W('gauge', 3, 4, { ch: 'rpm' }),
        W('gauge', 3, 4, { ch: 'torqueMeas' }),
        W('gauge', 3, 4, { ch: 'powerMeas' }),
        W('control', 3, 4),
        W('trend', 9, 4, { chs: ['rpm', 'torqueMeas', 'powerMeas'], win: 60 }),
        W('operator', 3, 4),
        W('value', 2, 1, { ch: 'lambda' }),
        W('value', 2, 1, { ch: 'egt' }),
        W('value', 2, 1, { ch: 'coolant' }),
        W('value', 2, 1, { ch: 'oil' }),
        W('value', 2, 1, { ch: 'bsfc' }),
        W('value', 2, 1, { ch: 'boost' }),
      ],
    }),
  },
];

const KEY = 'motorsim.dashboard.v1';

export function loadDashboard(): Dashboard {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) {
      const d = JSON.parse(raw) as Dashboard;
      if (Array.isArray(d.widgets) && typeof d.rowH === 'number') return d;
    }
  } catch {
    /* ignore */
  }
  return DASH_PRESETS[0].make();
}

export function saveDashboard(d: Dashboard) {
  try {
    localStorage.setItem(KEY, JSON.stringify(d));
  } catch {
    /* ignore */
  }
}
