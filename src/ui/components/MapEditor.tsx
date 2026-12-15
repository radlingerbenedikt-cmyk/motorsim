import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  addValue,
  AXIS_INFO,
  copySel,
  interpolateSel,
  lookup,
  lookupCells,
  lookupWeights,
  pasteAt,
  scalePercent,
  selCells,
  setValue,
  smoothSel,
  type AxisInputs,
  type EcuTable,
  type Selection,
} from '../../physics/ecu/tables';

/** heat colour blue → green → yellow → red for a 0…1 value */
function heat(f: number, alpha = 1): string {
  const t = Math.min(Math.max(f, 0), 1);
  const hue = 240 - 240 * t;
  return `hsla(${hue.toFixed(0)}, 70%, ${(38 + 8 * Math.sin(Math.PI * t)).toFixed(0)}%, ${alpha})`;
}

function range(t: EcuTable): [number, number] {
  let lo = Infinity;
  let hi = -Infinity;
  for (const v of t.z) {
    lo = Math.min(lo, v);
    hi = Math.max(hi, v);
  }
  if (hi - lo < 1e-9) hi = lo + 1;
  return [lo, hi];
}

const fmtAxis = (v: number) => (Math.abs(v) >= 100 ? v.toFixed(0) : String(Math.round(v * 100) / 100));

interface Props {
  table: EcuTable;
  /** comparison table (B) of the same id, or null */
  compare: EcuTable | null;
  /** live operating point (cursor), or null */
  live: AxisInputs | null;
  onChange: (t: EcuTable) => void;
}

/**
 * Map editor: table grid with heat colours, selection (drag / shift+click / arrows),
 * keyboard entry, operations on the selection, and a 3D surface (2D tables) or a curve
 * plot (1D tables). The live cursor shows the interpolation cell weights.
 */
export function MapEditor({ table, compare, live, onChange }: Props) {
  const nx = table.x.values.length;
  const ny = table.y ? table.y.values.length : 1;
  const [sel, setSel] = useState<Selection>({ x0: 0, y0: 0, x1: 0, y1: 0 });
  const [drag, setDrag] = useState(false);
  const [typed, setTyped] = useState<string | null>(null);
  const [operand, setOperand] = useState('1');
  const [showDiff, setShowDiff] = useState(false);
  const gridRef = useRef<HTMLDivElement>(null);

  // (the parent remounts the editor per table: selection state starts fresh)

  const [lo, hi] = useMemo(() => range(table), [table]);
  const selected = useMemo(() => new Set(selCells(table, sel)), [table, sel]);
  const weights = useMemo(() => (live ? lookupWeights(table, live) : null), [table, live]);
  const liveCells = useMemo(() => {
    const m = new Map<number, number>();
    if (!live) return m;
    for (const c of lookupCells(table, live)) if (c.weight > 0.01) m.set(c.index, c.weight);
    return m;
  }, [table, live]);
  const liveValue = useMemo(() => (live ? lookup(table, live) : null), [table, live]);
  const comparable = !!compare && compare.z.length === table.z.length;
  const step = Math.pow(10, -table.decimals);

  const apply = useCallback(
    (f: (t: EcuTable, s: Selection) => EcuTable) => {
      onChange(f(table, sel));
    },
    [table, sel, onChange],
  );

  const num = () => Number(operand.replace(',', '.'));

  const onKey = (e: React.KeyboardEvent) => {
    const mod = e.ctrlKey || e.metaKey;
    const moveSel = (dx: number, dy: number) => {
      e.preventDefault();
      setTyped(null);
      setSel((s) => {
        const x1 = Math.min(Math.max(s.x1 + dx, 0), nx - 1);
        const y1 = Math.min(Math.max(s.y1 + dy, 0), ny - 1);
        return e.shiftKey ? { ...s, x1, y1 } : { x0: x1, y0: y1, x1, y1 };
      });
    };
    if (mod && e.key.toLowerCase() === 'c') {
      e.preventDefault();
      void navigator.clipboard?.writeText(copySel(table, sel));
      return;
    }
    if (e.key === 'ArrowLeft') return moveSel(-1, 0);
    if (e.key === 'ArrowRight') return moveSel(1, 0);
    // rows are drawn with the highest y on top
    if (e.key === 'ArrowUp') return moveSel(0, 1);
    if (e.key === 'ArrowDown') return moveSel(0, -1);
    if (mod) return;
    if (e.key === '+' || e.key === '=') {
      e.preventDefault();
      apply((t, s) => addValue(t, s, step));
      return;
    }
    if ((e.key === '-' && typed === null) || e.key === '_') {
      e.preventDefault();
      apply((t, s) => addValue(t, s, -step));
      return;
    }
    if (e.key === 'Enter') {
      e.preventDefault();
      if (typed !== null) {
        const v = Number(typed.replace(',', '.'));
        if (Number.isFinite(v)) apply((t, s) => setValue(t, s, v));
        setTyped(null);
      }
      return;
    }
    if (e.key === 'Escape') {
      setTyped(null);
      return;
    }
    if (e.key === 'Backspace') {
      setTyped((t) => (t ? t.slice(0, -1) : t));
      return;
    }
    if (/^[0-9.,-]$/.test(e.key)) {
      e.preventDefault();
      setTyped((t) => (t ?? '') + e.key);
    }
  };

  const onPaste = (e: React.ClipboardEvent) => {
    const text = e.clipboardData.getData('text');
    if (text) {
      e.preventDefault();
      apply((t, s) => pasteAt(t, s, text));
    }
  };

  const rowsTopDown = Array.from({ length: ny }, (_, k) => ny - 1 - k);
  const xi = AXIS_INFO[table.x.source];
  const yi = table.y ? AXIS_INFO[table.y.source] : null;

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-1 text-xs">
        <input
          className="w-16 rounded border border-slate-600 bg-slate-800 px-1 py-0.5 text-right font-mono"
          value={operand}
          onChange={(e) => setOperand(e.target.value)}
          title="Wert für die Operationen"
        />
        <Btn onClick={() => Number.isFinite(num()) && apply((t, s) => setValue(t, s, num()))} title="Auswahl auf den Wert setzen">
          = setzen
        </Btn>
        <Btn onClick={() => Number.isFinite(num()) && apply((t, s) => addValue(t, s, num()))} title="Wert zur Auswahl addieren">
          + addieren
        </Btn>
        <Btn onClick={() => Number.isFinite(num()) && apply((t, s) => addValue(t, s, -num()))} title="Wert von der Auswahl abziehen">
          − abziehen
        </Btn>
        <Btn onClick={() => Number.isFinite(num()) && apply((t, s) => scalePercent(t, s, num()))} title="Auswahl um Prozent ändern">
          % ändern
        </Btn>
        <span className="mx-1 h-4 w-px bg-slate-700" />
        <Btn onClick={() => apply((t, s) => interpolateSel(t, s, 'x'))} title={`zwischen linker und rechter Spalte der Auswahl linear interpolieren (${xi.label})`}>
          Interp. →
        </Btn>
        {table.y && (
          <>
            <Btn onClick={() => apply((t, s) => interpolateSel(t, s, 'y'))} title="zwischen unterer und oberer Zeile der Auswahl interpolieren">
              Interp. ↑
            </Btn>
            <Btn onClick={() => apply((t, s) => interpolateSel(t, s, 'xy'))} title="bilinear aus den vier Eckwerten der Auswahl">
              Interp. ⊞
            </Btn>
          </>
        )}
        <Btn onClick={() => apply((t, s) => smoothSel(t, s))} title="3×3-Binomialglättung der Auswahl">
          Glätten
        </Btn>
        <span className="mx-1 h-4 w-px bg-slate-700" />
        <Btn onClick={() => void navigator.clipboard?.writeText(copySel(table, sel))} title="Auswahl als Tabulator-Text kopieren (Strg+C)">
          Kopieren
        </Btn>
        <Btn
          onClick={() =>
            void navigator.clipboard
              ?.readText()
              .then((t) => apply((tb, s) => pasteAt(tb, s, t)))
              .catch(() => undefined)
          }
          title="Text aus der Zwischenablage ab der linken oberen Ecke der Auswahl einfügen (Strg+V)"
        >
          Einfügen
        </Btn>
        <Btn onClick={() => setSel({ x0: 0, y0: 0, x1: nx - 1, y1: ny - 1 })} title="ganze Tabelle auswählen">
          Alles
        </Btn>
        {comparable && (
          <label className="ml-2 flex items-center gap-1 text-slate-300">
            <input type="checkbox" checked={showDiff} onChange={(e) => setShowDiff(e.target.checked)} />
            Differenz A − B
          </label>
        )}
      </div>

      <div
        ref={gridRef}
        tabIndex={0}
        onKeyDown={onKey}
        onPaste={onPaste}
        onMouseUp={() => setDrag(false)}
        onMouseLeave={() => setDrag(false)}
        className="overflow-auto rounded border border-slate-800 focus:border-amber-500 focus:outline-none"
        data-testid="map-grid"
      >
        <table className="select-none border-collapse font-mono text-[11px]">
          <tbody>
            {rowsTopDown.map((iy) => (
              <tr key={iy}>
                <th className="sticky left-0 bg-slate-900 px-1.5 text-right font-normal text-slate-400">{table.y ? fmtAxis(table.y.values[iy]) : ''}</th>
                {Array.from({ length: nx }, (_, ix) => {
                  const k = iy * nx + ix;
                  const v = table.z[k];
                  const d = comparable ? v - compare!.z[k] : 0;
                  const shown = showDiff && comparable ? d : v;
                  const isSel = selected.has(k);
                  const w = liveCells.get(k);
                  const isCursor = sel.x1 === ix && sel.y1 === iy;
                  return (
                    <td
                      key={ix}
                      onMouseDown={(e) => {
                        gridRef.current?.focus();
                        setTyped(null);
                        setDrag(true);
                        setSel((s) => (e.shiftKey ? { ...s, x1: ix, y1: iy } : { x0: ix, y0: iy, x1: ix, y1: iy }));
                      }}
                      onMouseEnter={() => drag && setSel((s) => ({ ...s, x1: ix, y1: iy }))}
                      className="relative min-w-[3.2rem] cursor-cell px-1.5 py-0.5 text-right"
                      style={{
                        background: showDiff && comparable ? (Math.abs(d) < 1e-9 ? 'var(--color-slate-800)' : d > 0 ? 'rgba(220,38,38,0.55)' : 'rgba(37,99,235,0.55)') : heat((v - lo) / (hi - lo), 0.75),
                        outline: isSel ? '1px solid var(--color-amber-400)' : undefined,
                        outlineOffset: -1,
                        boxShadow: w ? `inset 0 0 0 ${1 + Math.round(w * 3)}px rgba(255,255,255,${0.35 + 0.6 * w})` : undefined,
                      }}
                      title={`${xi.label} ${table.x.values[ix]} ${xi.unit}${table.y ? ` · ${yi!.label} ${table.y.values[iy]} ${yi!.unit}` : ''}: ${v}${comparable ? ` (B: ${compare!.z[k]})` : ''}`}
                    >
                      {isCursor && typed !== null ? <span className="text-amber-200">{typed}▌</span> : shown.toFixed(table.decimals)}
                      {comparable && !showDiff && Math.abs(d) > 1e-9 && <span className="absolute right-0 top-0 h-1.5 w-1.5 rounded-full bg-amber-300" />}
                    </td>
                  );
                })}
              </tr>
            ))}
            <tr>
              <th className="sticky left-0 bg-slate-900 px-1 text-[10px] font-normal text-slate-500">{yi ? `${yi.unit} ↑ / ${xi.unit} →` : xi.unit}</th>
              {table.x.values.map((x, ix) => (
                <th key={ix} className="bg-slate-900 px-1 text-right font-normal text-slate-400">
                  {fmtAxis(x)}
                </th>
              ))}
            </tr>
          </tbody>
        </table>
      </div>
      <div className="flex flex-wrap gap-4 text-xs text-slate-400">
        <span>
          Achsen: {xi.label} [{xi.unit}]{yi ? ` × ${yi.label} [${yi.unit}]` : ''} · Einheit {table.unit} · Grenzen {table.min} … {table.max}
        </span>
        {live && liveValue !== null && (
          <span className="text-emerald-300">
            Betriebspunkt: {xi.label} {(live[table.x.source] ?? NaN).toFixed(0)}
            {table.y ? ` · ${yi!.label} ${(live[table.y.source] ?? NaN).toFixed(0)}` : ''} → {liveValue.toFixed(table.decimals + 1)} {table.unit}
          </span>
        )}
        <span className="text-slate-500">Tastatur: Pfeile (+Umschalt: Bereich), Zahl + Enter, +/− Schritt, Strg+C/V, Strg+Z/Y</span>
      </div>
      {table.y ? <Surface3D table={table} compare={showDiff ? null : comparable ? compare : null} selected={selected} live={weights ? { fx: weights.cx, fy: weights.cy ?? 0, v: liveValue! } : null} /> : <Curve table={table} compare={comparable ? compare : null} live={weights ? { fx: weights.cx, v: liveValue! } : null} />}
    </div>
  );
}

function Btn({ children, onClick, title }: { children: React.ReactNode; onClick: () => void; title?: string }) {
  return (
    <button className="rounded border border-slate-700 bg-slate-800 px-2 py-0.5 text-slate-200 hover:border-amber-500" onClick={onClick} title={title}>
      {children}
    </button>
  );
}

/* ------------------------------------------------------------------ */
/* 3D surface: orthographic projection, painter's algorithm, drag to rotate */

function Surface3D({
  table,
  compare,
  selected,
  live,
}: {
  table: EcuTable;
  compare: EcuTable | null;
  selected: Set<number>;
  live: { fx: number; fy: number; v: number } | null;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  const [rot, setRot] = useState({ az: -0.7, el: 0.55 });
  const dragRef = useRef<{ x: number; y: number; az: number; el: number } | null>(null);

  useEffect(() => {
    const c = ref.current;
    if (!c) return;
    const dpr = window.devicePixelRatio || 1;
    const W = c.clientWidth;
    const H = c.clientHeight;
    c.width = W * dpr;
    c.height = H * dpr;
    const g = c.getContext('2d')!;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, W, H);
    const nx = table.x.values.length;
    const ny = table.y!.values.length;
    let [lo, hi] = range(table);
    if (compare) {
      const [l2, h2] = range(compare);
      lo = Math.min(lo, l2);
      hi = Math.max(hi, h2);
    }
    // normalised coordinates: x, y by break-point index (as calibration tools draw it), z by value
    const R = (ix: number, iy: number, v: number) => {
      const X = ix / (nx - 1) - 0.5;
      const Y = iy / (ny - 1) - 0.5;
      const Z = ((v - lo) / (hi - lo) - 0.5) * 0.6;
      const ca = Math.cos(rot.az);
      const sa = Math.sin(rot.az);
      const xr = X * ca - Y * sa;
      const yr = X * sa + Y * ca;
      const ce = Math.cos(rot.el);
      const se = Math.sin(rot.el);
      const sy = yr * se - Z * ce;
      const depth = yr * ce + Z * se;
      return { x: xr, y: sy, d: depth };
    };
    // fit the projected box (all eight corners of the value range) into the canvas
    let x0 = Infinity;
    let x1 = -Infinity;
    let y0 = Infinity;
    let y1 = -Infinity;
    for (const ix of [0, nx - 1])
      for (const iy of [0, ny - 1])
        for (const v of [lo, hi]) {
          const q = R(ix, iy, v);
          x0 = Math.min(x0, q.x);
          x1 = Math.max(x1, q.x);
          y0 = Math.min(y0, q.y);
          y1 = Math.max(y1, q.y);
        }
    const pad = 36;
    const sc = Math.min((W - 2 * pad) / (x1 - x0), (H - 2 * pad) / (y1 - y0));
    const ox = (W - sc * (x0 + x1)) / 2;
    const oy = (H - sc * (y0 + y1)) / 2;
    const P = (ix: number, iy: number, v: number) => {
      const q = R(ix, iy, v);
      return { x: ox + q.x * sc, y: oy + q.y * sc, d: q.d };
    };
    const quads: { pts: { x: number; y: number }[]; d: number; fill: string; stroke: string }[] = [];
    const addSurface = (t: EcuTable, ghost: boolean) => {
      for (let iy = 0; iy < ny - 1; iy++)
        for (let ix = 0; ix < nx - 1; ix++) {
          const k = [iy * nx + ix, iy * nx + ix + 1, (iy + 1) * nx + ix + 1, (iy + 1) * nx + ix];
          const pts = [P(ix, iy, t.z[k[0]]), P(ix + 1, iy, t.z[k[1]]), P(ix + 1, iy + 1, t.z[k[2]]), P(ix, iy + 1, t.z[k[3]])];
          const avg = (t.z[k[0]] + t.z[k[1]] + t.z[k[2]] + t.z[k[3]]) / 4;
          const sel = !ghost && k.every((q) => selected.has(q));
          quads.push({
            pts,
            d: pts.reduce((a, p) => a + p.d, 0) / 4,
            fill: ghost ? 'rgba(148,163,184,0.12)' : heat((avg - lo) / (hi - lo), sel ? 1 : 0.85),
            stroke: ghost ? 'rgba(203,213,225,0.5)' : sel ? '#fbbf24' : 'rgba(15,23,42,0.7)',
          });
        }
    };
    addSurface(table, false);
    if (compare) addSurface(compare, true);
    quads.sort((a, b) => b.d - a.d);
    for (const q of quads) {
      g.beginPath();
      g.moveTo(q.pts[0].x, q.pts[0].y);
      for (const p of q.pts.slice(1)) g.lineTo(p.x, p.y);
      g.closePath();
      g.fillStyle = q.fill;
      g.fill();
      g.strokeStyle = q.stroke;
      g.lineWidth = 0.7;
      g.stroke();
    }
    // axis labels
    g.fillStyle = '#94a3b8';
    g.font = '11px sans-serif';
    const xa = P(nx - 1, 0, lo);
    const ya = P(0, ny - 1, lo);
    g.fillText(`${AXIS_INFO[table.x.source].label} →`, xa.x + 4, xa.y + 12);
    g.fillText(`${AXIS_INFO[table.y!.source].label} →`, ya.x - 40, ya.y - 6);
    g.fillText(`${lo.toFixed(table.decimals)} … ${hi.toFixed(table.decimals)} ${table.unit}`, 8, 14);
    if (live) {
      const p = P(live.fx, live.fy, live.v);
      g.beginPath();
      g.arc(p.x, p.y, 5, 0, Math.PI * 2);
      g.fillStyle = '#34d399';
      g.fill();
      g.strokeStyle = '#022c22';
      g.stroke();
    }
  }, [table, compare, selected, live, rot]);

  return (
    <canvas
      ref={ref}
      className="h-80 w-full cursor-grab rounded border border-slate-800 bg-slate-950"
      onMouseDown={(e) => (dragRef.current = { x: e.clientX, y: e.clientY, az: rot.az, el: rot.el })}
      onMouseMove={(e) => {
        const d = dragRef.current;
        if (!d) return;
        setRot({ az: d.az + (e.clientX - d.x) * 0.01, el: Math.min(Math.max(d.el + (e.clientY - d.y) * 0.01, 0.05), 1.5) });
      }}
      onMouseUp={() => (dragRef.current = null)}
      onMouseLeave={() => (dragRef.current = null)}
      title="3D-Ansicht – ziehen zum Drehen"
    />
  );
}

/* ------------------------------------------------------------------ */
/* 1D curve plot */

function Curve({ table, compare, live }: { table: EcuTable; compare: EcuTable | null; live: { fx: number; v: number } | null }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const c = ref.current;
    if (!c) return;
    const dpr = window.devicePixelRatio || 1;
    const W = c.clientWidth;
    const H = c.clientHeight;
    c.width = W * dpr;
    c.height = H * dpr;
    const g = c.getContext('2d')!;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, W, H);
    const xs = table.x.values;
    let [lo, hi] = range(table);
    if (compare) {
      const [l2, h2] = range(compare);
      lo = Math.min(lo, l2);
      hi = Math.max(hi, h2);
    }
    const pad = { l: 50, r: 12, t: 12, b: 26 };
    const X = (x: number) => pad.l + ((x - xs[0]) / Math.max(xs[xs.length - 1] - xs[0], 1e-9)) * (W - pad.l - pad.r);
    const Y = (v: number) => H - pad.b - ((v - lo) / (hi - lo)) * (H - pad.t - pad.b);
    g.strokeStyle = '#334155';
    g.fillStyle = '#94a3b8';
    g.font = '10px sans-serif';
    for (let k = 0; k <= 4; k++) {
      const v = lo + ((hi - lo) * k) / 4;
      g.beginPath();
      g.moveTo(pad.l, Y(v));
      g.lineTo(W - pad.r, Y(v));
      g.stroke();
      g.fillText(v.toFixed(table.decimals), 4, Y(v) + 3);
    }
    xs.forEach((x) => g.fillText(fmtAxis(x), X(x) - 8, H - 8));
    const line = (t: EcuTable, color: string, dash: number[]) => {
      g.strokeStyle = color;
      g.setLineDash(dash);
      g.lineWidth = 2;
      g.beginPath();
      xs.forEach((x, i) => (i ? g.lineTo(X(x), Y(t.z[i])) : g.moveTo(X(x), Y(t.z[i]))));
      g.stroke();
      g.setLineDash([]);
      xs.forEach((x, i) => {
        g.fillStyle = color;
        g.fillRect(X(x) - 2.5, Y(t.z[i]) - 2.5, 5, 5);
      });
    };
    if (compare) line(compare, '#94a3b8', [4, 4]);
    line(table, '#fbbf24', []);
    if (live) {
      const i = Math.floor(live.fx);
      const f = live.fx - i;
      const x = i + 1 < xs.length ? xs[i] + f * (xs[i + 1] - xs[i]) : xs[i];
      g.beginPath();
      g.arc(X(x), Y(live.v), 5, 0, Math.PI * 2);
      g.fillStyle = '#34d399';
      g.fill();
    }
  }, [table, compare, live]);
  return <canvas ref={ref} className="h-56 w-full rounded border border-slate-800 bg-slate-950" />;
}
