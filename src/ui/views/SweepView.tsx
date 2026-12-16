import { useMemo, useState } from 'react';
import { useStore, type SweepData } from '../../state/store';
import { simClient } from '../../worker/client';
import { Chart } from '../components/Chart';
import type { SweepKind } from '../../worker/protocol';
import { download } from '../exportUtils';

const KINDS: Record<SweepKind, { label: string; unit: string; def: [number, number, number] }> = {
  rpm: { label: 'Drehzahl', unit: '1/min', def: [1000, 7000, 500] },
  spark: { label: 'Zündwinkel', unit: '°KW v.OT', def: [0, 45, 2.5] },
  lambda: { label: 'Lambda', unit: '-', def: [0.75, 1.5, 0.05] },
};
const COLORS = ['#f59e0b', '#38bdf8', '#22c55e', '#ef4444', '#a855f7', '#e2e8f0'];

export function SweepView() {
  const { sweeps, busy, set, cfg, op, settings } = useStore();
  const [kind, setKind] = useState<SweepKind>('rpm');
  const [range, setRange] = useState<[number, number, number]>(KINDS.rpm.def);
  const [mbt, setMbt] = useState(true);

  const run = async () => {
    const vals: number[] = [];
    for (let x = range[0]; x <= range[1] + 1e-9; x += range[2]) vals.push(+x.toFixed(6));
    set({ busy: true, error: null, progress: { message: 'Sweep …', fraction: 0 } });
    try {
      const r = await simClient.request<'sweep'>({ type: 'sweep', kind, cfg, op, settings, values: vals, mbt: mbt && kind !== 'spark' }, (message, fraction) =>
        useStore.getState().set({ progress: { message, fraction } }),
      );
      const label = `${KINDS[kind].label}${mbt && kind !== 'spark' ? ' (MBT)' : ''} · ${cfg.name} · DK ${(op.throttle * 100).toFixed(0)} % · ${(r.ms / 1000).toFixed(1)} s`;
      const sd: SweepData = { kind, mbt, points: r.points, label };
      set({ sweeps: [...useStore.getState().sweeps.filter((s) => s.kind === kind), sd].slice(-6) });
    } catch (e) {
      set({ error: (e as Error).message });
    } finally {
      set({ busy: false, progress: null });
    }
  };

  const data = useMemo(() => {
    const list = sweeps.filter((s) => s.kind === kind);
    if (!list.length) return null;
    // common x grid = union of x values
    const xs = Array.from(new Set(list.flatMap((s) => s.points.map((p) => p.x)))).sort((a, b) => a - b);
    const col = (s: SweepData, f: (p: SweepData['points'][number]) => number) =>
      xs.map((x) => {
        const p = s.points.find((q) => Math.abs(q.x - x) < 1e-9);
        return p ? f(p) : null;
      });
    const mk = (f: (p: SweepData['points'][number]) => number) => [Float64Array.from(xs), ...list.map((s) => col(s, f) as unknown as number[])];
    return {
      list,
      torque: mk((p) => p.result.torque),
      power: mk((p) => p.result.power / 1000),
      bsfc: mk((p) => p.result.bsfc),
      ve: mk((p) => p.result.volEff),
      egt: mk((p) => p.result.TexhProbe - 273.15),
      spark: mk((p) => p.spark),
      pmax: mk((p) => p.result.pMax / 1e5),
      burn: mk((p) => p.result.burn?.rapidAngle ?? NaN),
    };
  }, [sweeps, kind]);

  const series = (unit: string) => (data?.list ?? []).map((_s, i) => ({ label: `#${i + 1} ${unit}`, color: COLORS[i % COLORS.length], scale: 'y' }));
  const chart = (title: string, d: (number[] | Float64Array | null)[] | undefined, unit: string) =>
    d && (
      <div className="panel">
        <Chart title={title} xLabel={KINDS[kind].unit} data={d} series={series(unit)} axes={[{ scale: 'y', label: unit }]} height={220} />
      </div>
    );

  const csv = () => {
    if (!data) return;
    const rows = ['sweep;x;spark;torque_Nm;power_kW;bmep_bar;bsfc_g_kWh;volEff;EGT_C;pmax_bar;burn10_90_deg'];
    data.list.forEach((s, i) =>
      s.points.forEach((p) =>
        rows.push([i + 1, p.x, p.spark, p.result.torque, p.result.power / 1000, p.result.bmep / 1e5, p.result.bsfc, p.result.volEff, p.result.TexhProbe - 273.15, p.result.pMax / 1e5, p.result.burn?.rapidAngle ?? ''].join(';')),
      ),
    );
    download(`sweep-${kind}.csv`, rows.join('\n'), 'text/csv');
  };

  return (
    <div className="space-y-3 p-3">
      <div className="flex flex-wrap items-end gap-3 text-xs">
        <label className="flex flex-col gap-1">
          <span className="text-slate-400">Variation</span>
          <select
            className="rounded border border-slate-600 bg-slate-800 px-2 py-1"
            value={kind}
            onChange={(e) => {
              const k = e.target.value as SweepKind;
              setKind(k);
              setRange(KINDS[k].def);
            }}
          >
            {Object.entries(KINDS).map(([k, v]) => (
              <option key={k} value={k}>
                {v.label}
              </option>
            ))}
          </select>
        </label>
        {(['von', 'bis', 'Schritt'] as const).map((l, i) => (
          <label key={l} className="flex flex-col gap-1">
            <span className="text-slate-400">
              {l} [{KINDS[kind].unit}]
            </span>
            <input
              className="w-24 rounded border border-slate-600 bg-slate-800 px-2 py-1 font-mono"
              value={range[i]}
              onChange={(e) => {
                const r = [...range] as [number, number, number];
                r[i] = Number(e.target.value.replace(',', '.'));
                setRange(r);
              }}
            />
          </label>
        ))}
        {kind !== 'spark' && (
          <label className="flex items-center gap-1">
            <input type="checkbox" checked={mbt} onChange={(e) => setMbt(e.target.checked)} /> je Punkt MBT-Zündwinkel suchen
          </label>
        )}
        <button className="btn-primary" disabled={busy || !(range[2] > 0) || range[1] < range[0]} onClick={run}>
          ▶ Sweep starten
        </button>
        <button className="btn" disabled={!data} onClick={csv}>
          CSV-Export
        </button>
        <button className="btn" disabled={!data} onClick={() => set({ sweeps: sweeps.filter((s) => s.kind !== kind) })}>
          Kurven löschen
        </button>
      </div>
      <p className="text-xs text-slate-400">
        Übrige Parameter wie im Betriebspunkt links. Für die Kurven-Überlagerung einfach Parameter ändern und erneut starten (bis 6 Kurven).
        Rollenprüfstand und DIN/SAE-Korrektur folgen in Phase 3.
      </p>
      {data && (
        <>
          <div className="space-y-1 text-xs">
            {data.list.map((s, i) => (
              <div key={i} style={{ color: COLORS[i % COLORS.length] }}>
                #{i + 1}: {s.label}
              </div>
            ))}
          </div>
          <div className="grid grid-cols-1 gap-3 xl:grid-cols-2">
            {chart('Drehmoment (1 Zylinder)', data.torque, 'Nm')}
            {chart('Leistung (1 Zylinder)', data.power, 'kW')}
            {chart('Spez. Verbrauch b_e', data.bsfc, 'g/kWh')}
            {chart('Liefergrad', data.ve, '-')}
            {chart('Abgastemperatur', data.egt, '°C')}
            {chart('Zündwinkel', data.spark, '°KW v.OT')}
            {chart('Spitzendruck', data.pmax, 'bar')}
            {chart('Brenndauer 10–90 %', data.burn, '°KW')}
          </div>
        </>
      )}
    </div>
  );
}
