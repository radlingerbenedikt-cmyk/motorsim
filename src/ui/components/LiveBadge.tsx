import { useStore } from '../../state/store';

/** shows during a running test what an edit does to the running engine */
export function LiveBadge({ what }: { what: 'ecu' | 'engine' }) {
  const running = useStore((s) => s.dynoRunning);
  const ecuOn = useStore((s) => s.dyno.ecu.enabled);
  const note = useStore((s) => s.liveNote);
  if (!running) return null;
  if (what === 'ecu')
    return ecuOn ? (
      <span className="rounded bg-rose-600 px-1.5 py-0.5 text-[11px] font-semibold text-white" title="Jede Kennfeld- und Einstellungsänderung geht nach 150 ms an die ECU des laufenden Motors (die gelernte Adaption bleibt erhalten)." data-testid="live-badge">
        ● LIVE – Änderungen wirken sofort
      </span>
    ) : (
      <span className="rounded bg-slate-700 px-1.5 py-0.5 text-[11px] text-slate-300">Prüfstand läuft ohne ECU</span>
    );
  return (
    <div className="space-y-1 rounded border border-rose-700/60 bg-rose-950/30 p-1.5 text-[11px] text-rose-200" data-testid="live-badge">
      <div>
        <b className="text-rose-400">● LIVE:</b> Alle Motordaten wirken auf den laufenden Motor. Einspritzung, Verbrennung, Wärmeübergang, Reibung und Grenzwerte sofort; Geometrie (Bohrung, Hub, Pleuel, Verdichtung), Ventile, Rohre, Aufladung, Massen und Kraftstoff bauen den Motor zwischen zwei Arbeitsspielen um (Drehzahl, Temperaturen, ECU und Schäden bleiben). Zylinderzahl und Bauart: nächste Messung.
      </div>
      {note && <div className="text-amber-300">{note}</div>}
    </div>
  );
}
