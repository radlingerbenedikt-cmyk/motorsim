import { useStore } from '../../state/store';
import { simClient } from '../../worker/client';
import { download } from '../exportUtils';

export function ValidationView() {
  const { report, reportMarkdown, busy, set } = useStore();
  const run = async () => {
    set({ busy: true, error: null, progress: { message: 'Validierung …', fraction: 0 } });
    try {
      const r = await simClient.request<'validate'>({ type: 'validate' }, (message, fraction) => useStore.getState().set({ progress: { message, fraction } }));
      set({ report: r.report, reportMarkdown: r.markdown });
    } catch (e) {
      set({ error: (e as Error).message });
    } finally {
      set({ busy: false, progress: null });
    }
  };
  const fmt = (v: number) => (Math.abs(v) >= 100 || v === 0 ? v.toFixed(1) : Math.abs(v) < 0.01 ? v.toExponential(2) : v.toFixed(3));
  return (
    <div className="space-y-3 p-3">
      <div className="flex items-center gap-2">
        <button className="btn-primary" disabled={busy} onClick={run}>
          ▶ Validierung ausführen
        </button>
        <button className="btn" disabled={!report} onClick={() => download('validierungsbericht.md', reportMarkdown, 'text/markdown')}>
          Bericht als Markdown
        </button>
        {report && (
          <span className={`text-sm font-semibold ${report.failed ? 'text-rose-400' : 'text-emerald-400'}`}>
            {report.passed} bestanden · {report.failed} nicht bestanden · {(report.runtimeMs / 1000).toFixed(1)} s
          </span>
        )}
      </div>
      <p className="text-xs text-slate-400">
        Prüft den Physik-Kern gegen Theorie (unabhängig gerechneter Kraftstoff-Luft-Gleichraumprozess, Isentrope, Erhaltungssätze) und gegen
        Lehrbuchbereiche (Heywood, Pischinger). Phase 7: Volllastkurven der Serienmotoren (Honda K20A2, Mazda B6ZE, BMW S54, GM LS3, VW EA113 TFSI) gegen die Herstellerangaben, Ziel ±8 % auf Nennleistung und maximales Drehmoment.
      </p>
      {report && (
        <table className="w-full border-collapse text-xs">
          <thead>
            <tr className="text-left text-slate-400">
              <th className="p-1">Prüfung</th>
              <th className="p-1 text-right">Wert</th>
              <th className="p-1">Einheit</th>
              <th className="p-1">Sollbereich</th>
              <th className="p-1">Quelle</th>
              <th className="p-1" />
            </tr>
          </thead>
          <tbody>
            {report.rows.flatMap((r, i) => {
              const out = [];
              if (i === 0 || r.group !== report.rows[i - 1].group) {
                out.push(
                  <tr key={`g${i}`}>
                    <td colSpan={6} className="pt-3 pb-1 font-semibold text-amber-300">
                      {r.group}
                    </td>
                  </tr>,
                );
              }
              out.push(
                <tr key={i} className="border-t border-slate-800">
                  <td className="p-1 text-slate-200">
                    {r.name}
                    {r.note && <div className="text-[10px] text-slate-500">{r.note}</div>}
                  </td>
                  <td className="p-1 text-right font-mono">{fmt(r.value)}</td>
                  <td className="p-1 text-slate-400">{r.unit}</td>
                  <td className="p-1 font-mono text-slate-400">
                    {fmt(r.min)} … {fmt(r.max)}
                  </td>
                  <td className="p-1 text-slate-400">{r.source}</td>
                  <td className="p-1">{r.pass ? '✅' : '❌'}</td>
                </tr>,
              );
              return out;
            })}
          </tbody>
        </table>
      )}
    </div>
  );
}
