import { useState } from 'react';
import { useStore } from '../../state/store';
import { controlDyno, releasePedal, setPedal, startDyno, stopDyno } from '../dynoActions';
import { Pedal } from './Pedal';

/**
 * Operator desk of the running test: accelerator pedal, speed set point of the brake,
 * speed control on/off, launch/clutch switches; in the test program the pedal overrides
 * the programmed pedal until handed back.
 */
export function OperatorPanel({ compact = false, pedalHeight = 220 }: { compact?: boolean; pedalHeight?: number }) {
  const { dyno, dynoRunning, pedal, pedalSpring, set, dynoStatus, busy, pedalOverride: override } = useStore();
  const livePedal = useStore((s) => (s.dynoLast ? s.dynoLast.pedal : NaN));
  const mode = dyno.test.mode;
  const live = dynoRunning && (mode === 'manual' || mode === 'program');
  const nMax = Math.max(Math.ceil((Math.max(dyno.test.endRpm, 6000) + 1000) / 1000) * 1000, 7000);
  const [rpmSet, setRpmSet] = useState(dyno.test.startRpm);
  const [sc, setSc] = useState(true);
  // in the test program the pedal shows the programmed position until the operator takes over
  const shown = mode === 'program' && dynoRunning && !override && Number.isFinite(livePedal) ? Math.round(livePedal) : pedal;
  return (
    <div className="flex h-full flex-wrap items-start gap-3 text-xs" data-testid="operator-panel">
      <div className="flex flex-col items-center gap-1">
        <div className="font-semibold text-amber-300">{dyno.ecu.enabled ? 'Gaspedal' : 'Fahrhebel (Drosselklappe)'}</div>
        <Pedal value={shown} onChange={setPedal} disabled={!live} height={pedalHeight} springReturn={pedalSpring} />
        <label className="flex items-center gap-1 text-[11px] text-slate-400">
          <input type="checkbox" checked={pedalSpring} onChange={(e) => set({ pedalSpring: e.target.checked })} />
          Federrückstellung
        </label>
      </div>
      <div className={`min-w-44 flex-1 space-y-2 ${compact ? '' : 'pt-5'}`}>
        {!dynoRunning && (
          <div className="space-y-1 text-slate-400">
            <div>
              Pedal wirkt im Prüfmodus <b>Manuell</b> und <b>Dauerlauf / Prüfprogramm</b>, solange die Messung läuft.
            </div>
            <button className="btn-primary" onClick={() => void startDyno()} disabled={busy}>
              ▶ Messung starten
            </button>
          </div>
        )}
        {dynoRunning && mode === 'manual' && (
          <>
            <label className="block">
              <span className="text-slate-300">Drehzahl-Soll (Bremse)</span>
              <div className="flex items-center gap-2">
                <input
                  type="range"
                  min={800}
                  max={nMax}
                  step={50}
                  value={rpmSet}
                  className="flex-1"
                  onChange={(e) => {
                    setRpmSet(Number(e.target.value));
                    controlDyno({ rpmSet: Number(e.target.value) });
                  }}
                />
                <span className="w-14 text-right font-mono">{rpmSet}</span>
              </div>
            </label>
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={sc}
                onChange={(e) => {
                  setSc(e.target.checked);
                  controlDyno({ speedControl: e.target.checked });
                }}
              />
              Drehzahlregelung aktiv (aus: Bremse offen – Vorsicht!)
            </label>
            {dyno.ecu.enabled && (
              <div className="flex gap-2">
                <HoldButton label="Launch (halten)" on={(x) => controlDyno({ launch: x })} />
                <HoldButton label="Kupplung (halten)" on={(x) => controlDyno({ clutch: x })} />
              </div>
            )}
          </>
        )}
        {dynoRunning && mode === 'program' && (
          <div className="space-y-1">
            <div className="text-slate-300">{dynoStatus.message}</div>
            <div className="h-1.5 overflow-hidden rounded bg-slate-800">
              <div className="h-full bg-amber-400" style={{ width: `${Math.max(dynoStatus.fraction, 0.01) * 100}%` }} />
            </div>
            {override ? (
              <button className="btn w-full" onClick={releasePedal}>
                Pedal ans Programm zurückgeben
              </button>
            ) : (
              <div className="text-slate-500">Pedal bewegen = Programm-Pedal übersteuern</div>
            )}
          </div>
        )}
        {dynoRunning && (
          <button className="w-full rounded bg-rose-800 px-3 py-1 font-semibold text-rose-50 hover:bg-rose-700" onClick={stopDyno}>
            ■ {mode === 'manual' || mode === 'program' ? 'Beenden' : 'Not-Aus'}
          </button>
        )}
      </div>
    </div>
  );
}

function HoldButton({ label, on }: { label: string; on: (pressed: boolean) => void }) {
  const [down, setDown] = useState(false);
  const set = (x: boolean) => {
    if (x === down) return;
    setDown(x);
    on(x);
  };
  return (
    <button
      className={`btn flex-1 ${down ? 'border-amber-400 text-amber-300' : ''}`}
      onPointerDown={() => set(true)}
      onPointerUp={() => set(false)}
      onPointerLeave={() => set(false)}
    >
      {label}
    </button>
  );
}
