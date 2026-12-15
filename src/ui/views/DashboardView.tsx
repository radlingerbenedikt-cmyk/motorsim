import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { useStore } from '../../state/store';
import { DYNO_CHANNELS, MODE_NAMES, PROGRAM_PRESETS, type DynoChannel, type DynoMode, type ProgramInput } from '../../physics/dyno/dynoSim';
import { TABLE_GROUPS, type TableId } from '../../physics/ecu/config';
import { Gauge } from '../components/Gauge';
import { Chart } from '../components/Chart';
import { OperatorPanel } from '../components/OperatorPanel';
import { ProgramEditor } from '../components/ProgramEditor';
import { MapEditor } from '../components/MapEditor';
import { EcuLivePanel } from '../components/EcuLivePanel';
import { LiveBadge } from '../components/LiveBadge';
import { AdvisorPanel } from '../components/AdvisorPanel';
import { WarningLamps } from '../components/WarningLamps';
import { EnduranceCountdown, OilWearPanel } from '../components/EndurancePanel';
import { isScreen, openSecondScreen } from '../screenSync';
import { commitTable } from '../ecuActions';
import { startDyno, stopDyno } from '../dynoActions';
import { liveAxisInputs } from '../ecuLive';
import { setPath } from '../params';
import { DASH_PRESETS, loadDashboard, makeWidget, saveDashboard, SCREEN_KEY, WIDGET_NAMES, type Dashboard, type Widget, type WidgetKind } from '../dashboard/layout';

const CH = Object.fromEntries(DYNO_CHANNELS.map((c) => [c.key, c])) as Record<DynoChannel, { key: DynoChannel; label: string; unit: string }>;
const SERIES_COLORS = ['#f59e0b', '#38bdf8', '#ef4444', '#22c55e', '#a855f7', '#eab308', '#f472b6'];

function digitsFor(ch: DynoChannel): number {
  const u = CH[ch]?.unit;
  if (ch === 'lambda' || ch === 'lambdaTarget' || ch === 'volEff') return 3;
  if (u === 'bar' || u === 'ms') return 2;
  if (u === '°C' || u === '1/min' || u === 'Nm' || u === 'g/kWh' || u === 'N' || u === 'kg/h') return 0;
  return 1;
}

/** sensible instrument scale per channel (from the engine and the test set-up) */
function useRange(w: Widget) {
  const { cfg, dyno } = useStore();
  const ch = w.ch ?? 'rpm';
  const nMax = Math.max(Math.ceil((Math.max(dyno.test.endRpm, 6000) + 1000) / 1000) * 1000, 7000);
  const nCyl = cfg.layout.cylinders.length;
  const tMax = Math.ceil((nCyl * 50) / 50) * 50 + 50;
  const pMax = Math.ceil((nCyl * 30) / 50) * 50 + 50;
  const melt = cfg.limits.pistonMeltTemp - 273.15;
  const valve = cfg.limits.exhaustValveMaxTemp - 273.15;
  type R = { min: number; max: number; step: number; red?: number; cold?: number; scaleDiv?: number };
  const def: Partial<Record<DynoChannel, R>> = {
    rpm: { min: 0, max: nMax, step: 1000, red: dyno.test.endRpm, scaleDiv: 1000 },
    rpmTrue: { min: 0, max: nMax, step: 1000, scaleDiv: 1000 },
    torqueMeas: { min: 0, max: tMax, step: tMax > 400 ? 100 : 50 },
    torqueTrue: { min: 0, max: tMax, step: tMax > 400 ? 100 : 50 },
    powerMeas: { min: 0, max: pMax, step: pMax > 300 ? 100 : 25 },
    powerTrue: { min: 0, max: pMax, step: pMax > 300 ? 100 : 25 },
    wheelPower: { min: 0, max: pMax, step: pMax > 300 ? 100 : 25 },
    pistonTemp: { min: 0, max: Math.ceil(melt / 100) * 100, step: 100, red: melt - 100 },
    valveTemp: { min: 0, max: Math.ceil((valve + 100) / 100) * 100, step: 200, red: valve },
    oil: { min: 0, max: 160, step: 20, red: 140, cold: 70 },
    coolant: { min: 0, max: 130, step: 20, red: 110, cold: 60 },
    egt: { min: 0, max: 1100, step: 200, red: 950 },
    egtValve: { min: 0, max: 1100, step: 200, red: 950 },
    lambda: { min: 0.6, max: 1.4, step: 0.2 },
    map: { min: 0, max: cfg.boost && cfg.boost.kind !== 'none' ? 3 : 1.2, step: cfg.boost && cfg.boost.kind !== 'none' ? 0.5 : 0.2 },
    boost: { min: -1, max: 2.5, step: 0.5 },
    oilPressure: { min: 0, max: 8, step: 1, cold: 1 },
    pedal: { min: 0, max: 100, step: 20 },
    throttle: { min: 0, max: 100, step: 20 },
    duty: { min: 0, max: 100, step: 20, red: 85 },
    brake: { min: 0, max: 100, step: 20, red: 95 },
    spark: { min: -10, max: 50, step: 10 },
    turboRpm: { min: 0, max: Math.ceil(cfg.boost.turbo.maxSpeed / 50000) * 50000 || 200000, step: 50000, scaleDiv: 1000 },
    speed: { min: 0, max: 260, step: 20 },
  };
  const r: R = def[ch] ?? { min: 0, max: 100, step: 20 };
  const min = w.min ?? r.min;
  const max = w.max ?? r.max;
  const step = w.min !== undefined || w.max !== undefined ? niceStep((max - min) / 6) : r.step;
  return { ...r, min, max, step, red: w.red ?? r.red };
}

function niceStep(x: number) {
  const p = Math.pow(10, Math.floor(Math.log10(Math.max(x, 1e-9))));
  const f = x / p;
  return (f < 1.5 ? 1 : f < 3 ? 2 : f < 7 ? 5 : 10) * p;
}

/** size of an element (ResizeObserver) */
function useSize<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    setSize({ w: el.clientWidth, h: el.clientHeight });
    return () => ro.disconnect();
  }, []);
  return [ref, size] as const;
}

/* ------------------------------------------------------------------ */
/* widgets                                                             */

function GaugeW({ w }: { w: Widget }) {
  const v = useStore((s) => (s.dynoLast ? s.dynoLast[w.ch ?? 'rpm'] : NaN));
  const r = useRange(w);
  const [ref, { w: cw, h: chh }] = useSize<HTMLDivElement>();
  const c = CH[w.ch ?? 'rpm'];
  const size = Math.max(90, Math.min(cw, (chh - 18) / 0.9));
  return (
    <div ref={ref} className="flex h-full items-center justify-center overflow-hidden">
      {cw > 0 && <Gauge label={c?.label ?? ''} unit={c?.unit ?? ''} value={v} min={r.min} max={r.max} step={r.step} red={r.red} cold={r.cold} scaleDiv={r.scaleDiv} digits={digitsFor(w.ch ?? 'rpm')} size={size} />}
    </div>
  );
}

function ValueW({ w }: { w: Widget }) {
  const ch = w.ch ?? 'rpm';
  const v = useStore((s) => (s.dynoLast ? s.dynoLast[ch] : NaN));
  const r = useRange(w);
  const [ref, { w: cw, h }] = useSize<HTMLDivElement>();
  const stack = cw > 0 && cw < 240;
  const over = r.red !== undefined && Number.isFinite(v) && v >= r.red;
  const c = CH[ch];
  return (
    <div ref={ref} className={`flex h-full min-w-0 overflow-hidden px-1 ${stack ? 'flex-col justify-center' : 'items-center justify-between gap-2'}`}>
      <div className="min-w-0 truncate text-xs text-slate-400" title={c?.label}>
        {c?.label}
      </div>
      <div className={`whitespace-nowrap font-mono ${over ? 'text-rose-400' : 'text-slate-50'}`} style={{ fontSize: Math.max(14, Math.min(h * (stack ? 0.4 : 0.55), cw / 5, 64)) }}>
        {Number.isFinite(v) ? v.toFixed(digitsFor(ch)) : '–'} <span className="text-[0.45em] text-slate-400">{c?.unit}</span>
      </div>
    </div>
  );
}

function TrendW({ w }: { w: Widget }) {
  const { dynoLive: L, dynoTick, dyno } = useStore();
  const [ref, { h }] = useSize<HTMLDivElement>();
  const chs = (w.chs ?? ['rpm']).filter((c) => CH[c]);
  const prog = dyno.test.mode === 'program' && !w.win;
  const chsKey = chs.join();
  const data = useMemo(() => {
    if (!L || L.t.length < 2) return null;
    const n = L.t.length;
    let k0 = 0;
    if (w.win) {
      const tEnd = L.t[n - 1];
      while (k0 < n - 1 && L.t[k0] < tEnd - w.win) k0++;
    }
    const x = prog ? L.progTime : L.t;
    return [x.slice(k0), ...chs.map((c) => L[c].slice(k0))];
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [L, dynoTick, w.win, chsKey, prog]);
  const units = [...new Set(chs.map((c) => CH[c].unit))];
  return (
    <div ref={ref} className="h-full min-h-0 overflow-hidden">
      {!data ? (
        <div className="p-2 text-xs text-slate-500">Zeitverlauf erscheint mit der laufenden Messung.</div>
      ) : (
        h > 60 && (
          <Chart
            title=""
            xLabel={prog ? 'Dauerlauf min' : 's'}
            data={data}
            series={chs.map((c, i) => ({ label: `${CH[c].label} [${CH[c].unit}]`, color: SERIES_COLORS[i % SERIES_COLORS.length], scale: CH[c].unit }))}
            axes={units.map((u, i) => ({ scale: u, label: u, side: i === 0 ? 3 : 1 }))}
            height={Math.max(80, h - 34)}
          />
        )
      )}
    </div>
  );
}

function OperatorW() {
  const [ref, { h }] = useSize<HTMLDivElement>();
  return (
    <div ref={ref} className="h-full overflow-auto">
      <OperatorPanel compact pedalHeight={Math.max(110, Math.min(h - 70, 360))} />
    </div>
  );
}

function ControlW() {
  const { dyno, dynoRunning, dynoStatus, busy, set, engineDamage } = useStore();
  const upd = (path: string, v: unknown) => set({ dyno: setPath(dyno, path, v as number) });
  const failed = !!engineDamage && engineDamage.failures.length > 0;
  return (
    <div className="space-y-2 text-xs">
      <fieldset disabled={dynoRunning} className="space-y-1">
        <label className="flex items-center justify-between gap-2 text-slate-300">
          Prüfmodus
          <select className="min-w-0 max-w-56 rounded border border-slate-600 bg-slate-800 px-1 py-0.5" value={dyno.test.mode} onChange={(e) => upd('test.mode', e.target.value as DynoMode)}>
            {(Object.keys(MODE_NAMES) as DynoMode[]).map((m) => (
              <option key={m} value={m}>
                {MODE_NAMES[m]}
              </option>
            ))}
          </select>
        </label>
        <label className="flex items-center gap-2 text-slate-300">
          <input type="checkbox" checked={dyno.ecu.enabled} onChange={(e) => upd('ecu.enabled', e.target.checked)} />
          ECU steuert den Motor
        </label>
      </fieldset>
      {dynoRunning ? (
        <button className="w-full rounded bg-rose-700 px-3 py-2 text-sm font-semibold text-white hover:bg-rose-600" onClick={stopDyno}>
          ■ Messung beenden
        </button>
      ) : (
        <button className="btn-primary w-full py-2 text-sm" onClick={() => void startDyno()} disabled={busy} data-testid="dash-start">
          ▶ Messung starten
        </button>
      )}
      <div className="text-slate-300">{dynoStatus.message || 'bereit'}</div>
      <div className="h-1.5 overflow-hidden rounded bg-slate-800">
        <div className="h-full bg-amber-400" style={{ width: `${Math.max(dynoStatus.fraction, 0) * 100}%` }} />
      </div>
      {failed && <div className="text-rose-400">Motorschaden – im Reiter Prüfstand zurücksetzen.</div>}
      <LiveBadge what="ecu" />
    </div>
  );
}

function ProgramW() {
  const { dyno, dynoRunning, set } = useStore();
  const prog = dyno.test.program ?? (JSON.parse(JSON.stringify(PROGRAM_PRESETS[0].program)) as ProgramInput);
  return (
    <div className="space-y-1 text-xs">
      {dyno.test.mode !== 'program' && (
        <button className="btn w-full" disabled={dynoRunning} onClick={() => set({ dyno: setPath(dyno, 'test.mode', 'program' as unknown as number) })}>
          Prüfmodus „Dauerlauf“ wählen
        </button>
      )}
      <fieldset disabled={dynoRunning}>
        <ProgramEditor program={prog} ecu={dyno.ecu.enabled} onChange={(p) => set({ dyno: setPath(dyno, 'test.program', p as unknown as number) })} />
      </fieldset>
    </div>
  );
}

function MapW({ w, onChange }: { w: Widget; onChange: (p: Partial<Widget>) => void }) {
  const ecu = useStore((s) => s.ecu);
  const ecuLive = useStore((s) => s.ecuLive);
  const id: TableId = w.table && ecu.tables[w.table] ? w.table : 've';
  const live = useMemo(() => liveAxisInputs(ecuLive), [ecuLive]);
  return (
    <div className="space-y-1 text-xs">
      <div className="flex items-center gap-2">
        <select className="rounded border border-slate-600 bg-slate-800 px-1 py-0.5" value={id} onChange={(e) => onChange({ table: e.target.value as TableId })}>
          {TABLE_GROUPS.map((g) => (
            <optgroup key={g.title} label={g.title}>
              {g.ids.map((t) => (
                <option key={t} value={t}>
                  {ecu.tables[t].name}
                </option>
              ))}
            </optgroup>
          ))}
        </select>
        <span className="text-slate-500">[{ecu.tables[id].unit}]</span>
        <LiveBadge what="ecu" />
      </div>
      <MapEditor key={id} table={ecu.tables[id]} compare={null} live={live} onChange={(t) => commitTable(id, t)} />
    </div>
  );
}

function TempsW() {
  const { dynoLast: s, cfg } = useStore();
  const rows: [string, DynoChannel, number][] = [
    ['Kolben', 'pistonTemp', cfg.limits.pistonMeltTemp - 273.15],
    ['Auslassventil', 'valveTemp', cfg.limits.exhaustValveMaxTemp - 273.15],
    ['Abgas Krümmer', 'egt', 1000],
    ['Öl', 'oil', 150],
    ['Kühlmittel', 'coolant', 115],
  ];
  return (
    <div className="space-y-1.5 text-xs">
      {rows.map(([l, ch, lim]) => {
        const v = s ? s[ch] : NaN;
        const f = Number.isFinite(v) ? Math.min(Math.max(v / lim, 0), 1) : 0;
        const col = f > 0.9 ? 'bg-rose-500' : f > 0.75 ? 'bg-orange-400' : 'bg-emerald-500';
        return (
          <div key={ch}>
            <div className="flex justify-between text-slate-300">
              <span>{l}</span>
              <span className="font-mono">
                {Number.isFinite(v) ? v.toFixed(0) : '–'} / {lim.toFixed(0)} °C
              </span>
            </div>
            <div className="h-2 overflow-hidden rounded bg-slate-800">
              <div className={`h-full ${col}`} style={{ width: `${f * 100}%` }} />
            </div>
          </div>
        );
      })}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* widget configuration (edit mode)                                    */

function ChannelSelect({ value, onChange }: { value: DynoChannel | undefined; onChange: (c: DynoChannel | undefined) => void }) {
  return (
    <select className="w-full min-w-0 rounded border border-slate-600 bg-slate-800 px-1 py-0.5" value={value ?? ''} onChange={(e) => onChange((e.target.value || undefined) as DynoChannel | undefined)}>
      <option value="">–</option>
      {DYNO_CHANNELS.filter((c) => c.key !== 'phase' && c.key !== 't').map((c) => (
        <option key={c.key} value={c.key}>
          {c.label} [{c.unit}]
        </option>
      ))}
    </select>
  );
}

function Config({ w, onChange }: { w: Widget; onChange: (p: Partial<Widget>) => void }) {
  const num = (k: 'min' | 'max' | 'red', label: string) => (
    <label className="flex items-center gap-1">
      {label}
      <input
        type="number"
        className="w-16 rounded border border-slate-600 bg-slate-800 px-1 py-0.5 text-right"
        value={w[k] ?? ''}
        placeholder="auto"
        onChange={(e) => onChange({ [k]: e.target.value === '' ? undefined : Number(e.target.value) })}
      />
    </label>
  );
  if (w.kind === 'gauge' || w.kind === 'value')
    return (
      <div className="space-y-1">
        <ChannelSelect value={w.ch} onChange={(c) => onChange({ ch: c ?? 'rpm' })} />
        <div className="flex flex-wrap gap-2">
          {num('min', 'min')}
          {num('max', 'max')}
          {num('red', 'rot ab')}
        </div>
      </div>
    );
  if (w.kind === 'trend') {
    const chs = w.chs ?? [];
    return (
      <div className="space-y-1">
        {[0, 1, 2, 3, 4].map((i) => (
          <ChannelSelect
            key={i}
            value={chs[i]}
            onChange={(c) => {
              const next = [...chs];
              next[i] = c as DynoChannel;
              onChange({ chs: next.filter(Boolean) });
            }}
          />
        ))}
        <label className="flex items-center gap-1">
          Zeitfenster
          <select className="rounded border border-slate-600 bg-slate-800 px-1 py-0.5" value={w.win ?? 0} onChange={(e) => onChange({ win: Number(e.target.value) })}>
            {[10, 30, 60, 120, 300, 0].map((x) => (
              <option key={x} value={x}>
                {x ? `${x} s` : 'ganze Messung (Dauerlauf: über Programmzeit)'}
              </option>
            ))}
          </select>
        </label>
      </div>
    );
  }
  return <div className="text-slate-500">keine Einstellungen</div>;
}

/* ------------------------------------------------------------------ */
/* frame                                                               */

function Frame({
  w,
  edit,
  rowH,
  colW,
  onChange,
  onRemove,
  onMove,
  onDropOn,
  children,
}: {
  w: Widget;
  edit: boolean;
  rowH: number;
  colW: number;
  onChange: (p: Partial<Widget>) => void;
  onRemove: () => void;
  onMove: (d: -1 | 1) => void;
  onDropOn: (srcId: string) => void;
  children: ReactNode;
}) {
  const [cfgOpen, setCfgOpen] = useState(false);
  const [over, setOver] = useState(false);
  const title = w.kind === 'gauge' || w.kind === 'value' ? (CH[w.ch ?? 'rpm']?.label ?? '') : w.kind === 'trend' ? 'Zeitverlauf' : WIDGET_NAMES[w.kind];
  const style = { '--w': w.w, '--h': w.h } as CSSProperties;
  const resize = (e: React.PointerEvent) => {
    e.preventDefault();
    const x0 = e.clientX;
    const y0 = e.clientY;
    const w0 = w.w;
    const h0 = w.h;
    const move = (ev: PointerEvent) => {
      const nw = Math.min(12, Math.max(1, Math.round(w0 + (ev.clientX - x0) / Math.max(colW, 1))));
      const nh = Math.min(16, Math.max(1, Math.round(h0 + (ev.clientY - y0) / rowH)));
      if (nw !== w.w || nh !== w.h) onChange({ w: nw, h: nh });
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };
  const compact = w.kind === 'value';
  return (
    <div
      style={style}
      className={`dash-cell ${w.kind === 'gauge' || w.kind === 'value' ? 'dash-narrow' : ''} relative flex min-h-0 min-w-0 flex-col rounded-lg border bg-slate-900/70 ${edit ? 'border-dashed border-amber-500/60' : 'border-slate-800'} ${over ? 'ring-2 ring-amber-400' : ''}`}
      draggable={edit}
      onDragStart={(e) => e.dataTransfer.setData('text/x-widget', w.id)}
      onDragOver={(e) => {
        if (!edit) return;
        e.preventDefault();
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        setOver(false);
        const src = e.dataTransfer.getData('text/x-widget');
        if (src && src !== w.id) onDropOn(src);
      }}
      data-testid={`widget-${w.kind}`}
    >
      {(!compact || edit) && (
        <div className="flex items-center gap-1 border-b border-slate-800 px-2 py-0.5 text-[11px] text-slate-400">
          <span className={`min-w-0 flex-1 truncate ${edit ? 'cursor-move' : ''}`}>{title}</span>
          {edit && (
            <>
              <IconBtn t="nach vorn" onClick={() => onMove(-1)}>
                ◀
              </IconBtn>
              <IconBtn t="nach hinten" onClick={() => onMove(1)}>
                ▶
              </IconBtn>
              <IconBtn t="schmaler" onClick={() => onChange({ w: Math.max(1, w.w - 1) })}>
                −
              </IconBtn>
              <span className="font-mono">
                {w.w}×{w.h}
              </span>
              <IconBtn t="breiter" onClick={() => onChange({ w: Math.min(12, w.w + 1) })}>
                +
              </IconBtn>
              <IconBtn t="niedriger" onClick={() => onChange({ h: Math.max(1, w.h - 1) })}>
                ▴
              </IconBtn>
              <IconBtn t="höher" onClick={() => onChange({ h: Math.min(16, w.h + 1) })}>
                ▾
              </IconBtn>
              <IconBtn t="Einstellungen" onClick={() => setCfgOpen(!cfgOpen)}>
                ⚙
              </IconBtn>
              <IconBtn t="entfernen" onClick={onRemove}>
                ✕
              </IconBtn>
            </>
          )}
        </div>
      )}
      {edit && cfgOpen && (
        <div className="absolute inset-x-1 top-6 z-20 rounded border border-slate-600 bg-slate-900 p-2 text-xs shadow-xl">
          <Config w={w} onChange={onChange} />
          <button className="btn mt-1 w-full" onClick={() => setCfgOpen(false)}>
            fertig
          </button>
        </div>
      )}
      <div className={`min-h-0 flex-1 overflow-auto ${compact ? 'px-1' : 'p-2'}`}>{children}</div>
      {edit && <div className="absolute bottom-0 right-0 h-4 w-4 cursor-nwse-resize rounded-br-lg bg-amber-500/70" onPointerDown={resize} title="Größe ziehen" />}
    </div>
  );
}

function IconBtn({ children, onClick, t }: { children: ReactNode; onClick: () => void; t: string }) {
  return (
    <button className="rounded px-1 text-slate-300 hover:bg-slate-700 hover:text-amber-300" onClick={onClick} title={t} aria-label={t}>
      {children}
    </button>
  );
}

/* ------------------------------------------------------------------ */
/* view                                                                */

export function DashboardView() {
  const key = isScreen() ? SCREEN_KEY : undefined;
  const [dash, setDash] = useState<Dashboard>(() => loadDashboard(key));
  const [edit, setEdit] = useState(false);
  const [gridRef, { w: gw }] = useSize<HTMLDivElement>();
  useEffect(() => saveDashboard(dash, key), [dash, key]);
  const colW = gw / 12;

  const upd = (id: string, p: Partial<Widget>) => setDash((d) => ({ ...d, widgets: d.widgets.map((x) => (x.id === id ? { ...x, ...p } : x)) }));
  const remove = (id: string) => setDash((d) => ({ ...d, widgets: d.widgets.filter((x) => x.id !== id) }));
  const move = (id: string, dir: -1 | 1) =>
    setDash((d) => {
      const i = d.widgets.findIndex((x) => x.id === id);
      const j = i + dir;
      if (i < 0 || j < 0 || j >= d.widgets.length) return d;
      const ws = [...d.widgets];
      [ws[i], ws[j]] = [ws[j], ws[i]];
      return { ...d, widgets: ws };
    });
  const dropOn = (target: string, src: string) =>
    setDash((d) => {
      const ws = [...d.widgets];
      const i = ws.findIndex((x) => x.id === src);
      if (i < 0) return d;
      const [it] = ws.splice(i, 1);
      const j = ws.findIndex((x) => x.id === target);
      ws.splice(j < 0 ? ws.length : j, 0, it);
      return { ...d, widgets: ws };
    });
  const add = (k: WidgetKind) => setDash((d) => ({ ...d, widgets: [...d.widgets, makeWidget(k)] }));

  const render = (w: Widget) => {
    switch (w.kind) {
      case 'gauge':
        return <GaugeW w={w} />;
      case 'value':
        return <ValueW w={w} />;
      case 'trend':
        return <TrendW w={w} />;
      case 'operator':
        return <OperatorW />;
      case 'control':
        return <ControlW />;
      case 'program':
        return <ProgramW />;
      case 'map':
        return <MapW w={w} onChange={(p) => upd(w.id, p)} />;
      case 'ecuLive':
        return <EcuLivePanel />;
      case 'temps':
        return <TempsW />;
      case 'advisor':
        return <AdvisorPanel compact />;
      case 'lamps':
        return <WarningLamps compact={w.w < 8} />;
      case 'endurance':
        return <EnduranceCountdown />;
      case 'oil':
        return <OilWearPanel />;
    }
  };

  return (
    <div className="p-2 md:p-3" data-testid="dashboard">
      <div className="mb-2 flex flex-wrap items-center gap-2 text-xs">
        <button className={edit ? 'btn-primary' : 'btn'} onClick={() => setEdit(!edit)} data-testid="dash-edit">
          {edit ? '✓ Fertig' : '✎ Dashboard bearbeiten'}
        </button>
        {edit && (
          <>
            <select
              className="rounded border border-slate-600 bg-slate-800 px-1 py-1"
              value=""
              onChange={(e) => {
                if (e.target.value) add(e.target.value as WidgetKind);
              }}
              data-testid="dash-add"
            >
              <option value="">+ Widget hinzufügen …</option>
              {(Object.keys(WIDGET_NAMES) as WidgetKind[]).map((k) => (
                <option key={k} value={k}>
                  {WIDGET_NAMES[k]}
                </option>
              ))}
            </select>
            <label className="flex items-center gap-1 text-slate-300">
              Zeilenhöhe
              <select className="rounded border border-slate-600 bg-slate-800 px-1 py-1" value={dash.rowH} onChange={(e) => setDash({ ...dash, rowH: Number(e.target.value) })}>
                {[50, 60, 70, 80, 90, 100, 120, 140].map((x) => (
                  <option key={x} value={x}>
                    {x} px
                  </option>
                ))}
              </select>
            </label>
            <span className="text-slate-500">Widgets per Drag & Drop umsortieren, Ecke unten rechts zieht die Größe.</span>
          </>
        )}
        <select
          className="rounded border border-slate-600 bg-slate-800 px-1 py-1"
          value=""
          onChange={(e) => {
            const p = DASH_PRESETS.find((x) => x.id === e.target.value);
            if (p && (dash.widgets.length === 0 || confirm(`Layout „${p.name}“ laden? Das aktuelle Dashboard wird ersetzt.`))) setDash(p.make());
          }}
          data-testid="dash-preset"
        >
          <option value="">Layout-Vorlage …</option>
          {DASH_PRESETS.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
        {!isScreen() && (
          <button className="btn ml-auto" onClick={() => openSecondScreen()} title="Eigenes Dashboard-Fenster für den zweiten Monitor (läuft live mit)" data-testid="open-screen2">
            🖥 Zweiter Bildschirm
          </button>
        )}
        <button
          className={`btn ${isScreen() ? 'ml-auto' : ''}`}
          onClick={() => {
            if (document.fullscreenElement) void document.exitFullscreen();
            else void document.documentElement.requestFullscreen?.();
          }}
          title="Vollbild (z. B. auf dem Prüfstandsmonitor)"
        >
          ⛶ Vollbild
        </button>
      </div>
      {dash.widgets.length === 0 && <div className="rounded border border-dashed border-slate-700 p-6 text-center text-sm text-slate-400">Leeres Dashboard – „Dashboard bearbeiten“ und Widgets hinzufügen, oder eine Layout-Vorlage laden.</div>}
      <div ref={gridRef} className="dash-grid grid grid-cols-2 gap-2 lg:grid-cols-12" style={{ '--rowh': `${dash.rowH}px` } as CSSProperties}>
        {dash.widgets.map((w) => (
          <Frame
            key={w.id}
            w={w}
            edit={edit}
            rowH={dash.rowH + 8}
            colW={colW}
            onChange={(p) => upd(w.id, p)}
            onRemove={() => remove(w.id)}
            onMove={(d) => move(w.id, d)}
            onDropOn={(src) => dropOn(w.id, src)}
          >
            {render(w)}
          </Frame>
        ))}
      </div>
    </div>
  );
}
