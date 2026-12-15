import { useStore } from '../../state/store';
import { wearZone } from '../../physics/engine/damage';

const fin = (x: number | undefined): x is number => x !== undefined && Number.isFinite(x);

function fmtTime(t: number): string {
  if (t >= 3600) return 'dauerfest';
  if (t >= 120) return `${Math.floor(t / 60)} min ${Math.round(t % 60)
    .toString()
    .padStart(2, '0')} s`;
  return `${t.toFixed(t < 10 ? 1 : 0)} s`;
}

/**
 * Endurance forecast: how long the engine stands the current load until the oil reaches its
 * critical temperature, the piston crown melts or the exhaust valve exceeds its limit.
 */
export function EnduranceCountdown() {
  const s = useStore((st) => st.dynoLast);
  const cfg = useStore((st) => st.cfg);
  const L = cfg.limits;
  const rows: { label: string; t: number; now: number; lim: number }[] = [
    { label: 'Öl kritisch', t: s ? s.ttOil : NaN, now: s ? s.oil : NaN, lim: (L.oil.maxTemp ?? 423.15) - 273.15 },
    { label: 'Kolbenschaden', t: s ? s.ttPiston : NaN, now: s ? s.pistonTemp : NaN, lim: L.pistonMeltTemp - 273.15 },
    { label: 'Auslassventil', t: s ? s.ttValve : NaN, now: s ? s.valveTemp : NaN, lim: L.exhaustValveMaxTemp - 273.15 },
  ];
  const valid = rows.filter((r) => fin(r.t));
  const first = valid.length ? valid.reduce((a, b) => (b.t < a.t ? b : a)) : null;
  const P = s ? s.powerMeas : NaN;
  return (
    <div className="space-y-1.5" data-testid="endurance">
      <div className="flex items-baseline justify-between gap-2">
        <span className="text-xs font-semibold text-amber-300">Belastbarkeit bei dieser Last</span>
        <span className="text-[11px] text-slate-500">{fin(P) ? `${P.toFixed(0)} kW` : ''}</span>
      </div>
      <div className={`rounded border px-2 py-1.5 text-center ${!first ? 'border-slate-700' : first.t >= 3600 ? 'border-emerald-700 bg-emerald-950/30' : first.t < 60 ? 'lamp-crit border-rose-500 bg-rose-950/50' : first.t < 300 ? 'border-amber-500 bg-amber-950/30' : 'border-slate-600'}`}>
        <div className="font-mono text-2xl font-semibold text-slate-100" data-testid="endurance-main">
          {first ? fmtTime(first.t) : '–'}
        </div>
        <div className="text-[11px] text-slate-400">{first ? (first.t >= 3600 ? 'alle Bauteile bleiben unter ihrer Grenze' : `bis ${first.label}`) : 'Messung starten'}</div>
      </div>
      <div className="space-y-0.5 text-xs">
        {rows.map((r) => (
          <div key={r.label} className="flex items-center justify-between gap-2">
            <span className="text-slate-300">{r.label}</span>
            <span className="font-mono text-slate-400">
              {fin(r.now) ? r.now.toFixed(0) : '–'}/{r.lim.toFixed(0)} °C
            </span>
            <span className={`w-24 text-right font-mono ${!fin(r.t) ? 'text-slate-600' : r.t >= 3600 ? 'text-emerald-400' : r.t < 60 ? 'text-rose-400' : r.t < 300 ? 'text-amber-300' : 'text-slate-200'}`}>{fin(r.t) ? fmtTime(r.t) : '–'}</span>
          </div>
        ))}
      </div>
      <p className="text-[10px] leading-snug text-slate-500">Vorhersage mit der Wärmezufuhr des aktuellen Arbeitsspiels: Öl gegen Ölkühler, Kolben folgt dem steigenden Öl, Ventil mit 3 s Zeitkonstante. Kühlmittel wird konstant angenommen.</p>
    </div>
  );
}

/** oil circuit and wear: viscosity, pump delivery, bearing flow, film parameter, wear rate */
export function OilWearPanel() {
  const s = useStore((st) => st.dynoLast);
  const v = (x: number | undefined, d = 1) => (fin(x) ? x.toFixed(d) : '–');
  const wr = s ? s.wearRate : NaN;
  const zone = fin(wr) ? wearZone(wr) : null;
  const film = s ? s.oilFilm : NaN;
  const rows: [string, string, string][] = [
    ['Öltemperatur', v(s?.oil, 0), '°C'],
    ['Viskosität (dynamisch)', v(s?.oilVisc, 1), 'mPa·s'],
    ['Öldruck', v(s?.oilPressure, 2), 'bar'],
    ['Pumpe fördert', v(s?.oilFlow, 1), 'l/min'],
    ['davon durch die Lager', v(s?.oilFlowBearing, 1), 'l/min'],
    ['Schmierfilm-Kennzahl Λ', v(film, 2), fin(film) ? (film < 0.7 ? 'Mischreibung' : film < 1 ? 'dünn' : 'gut') : ''],
    ['Reibung durch Ölviskosität', v(s?.fricFactor, 2), '× (warm = 1)'],
    ['Reibmitteldruck', v(s?.fmep, 2), 'bar'],
  ];
  return (
    <div className="space-y-1.5 text-xs" data-testid="oilwear">
      <div className="text-xs font-semibold text-amber-300">Ölkreislauf & Verschleiß</div>
      <table className="w-full">
        <tbody>
          {rows.map(([l, val, u]) => (
            <tr key={l} className="border-t border-slate-800">
              <td className="py-0.5 text-slate-300">{l}</td>
              <td className="text-right font-mono text-slate-100">{val}</td>
              <td className="pl-1 text-slate-500">{u}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className={`rounded border px-2 py-1 ${zone === 'hoch' ? 'border-rose-600 bg-rose-950/40' : zone === 'erhöht' ? 'border-amber-500 bg-amber-950/30' : 'border-emerald-800 bg-emerald-950/20'}`}>
        <div className="flex justify-between">
          <span className="text-slate-200">Verschleißrate</span>
          <span className="font-mono text-slate-100">{v(wr, 2)} ×</span>
        </div>
        <div className="text-[11px] text-slate-400">
          {zone === null ? 'Messung starten (Schadensmodell an)' : zone === 'normal' ? 'Normalbereich' : zone === 'erhöht' ? 'Verschleißbereich: erhöht' : 'Verschleißbereich: hoch'}
          {s && fin(s.wearHours) ? ` · bisher ${(s.wearHours * 60).toFixed(1)} Äquivalent-Minuten` : ''}
        </div>
      </div>
      <p className="text-[10px] leading-snug text-slate-500">Verschleiß = (Kolbengeschw./15 m/s)² × Schmierfilm × Öldruckreserve × Öltemperatur. Λ &lt; 1: dünner Film (heißes Öl, niedrige Drehzahl unter hoher Last).</p>
    </div>
  );
}
