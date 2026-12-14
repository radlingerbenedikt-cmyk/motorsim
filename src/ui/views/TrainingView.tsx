import { useState } from 'react';
import { useStore } from '../../state/store';
import { DIAGNOSES, SCENARIOS, scenarioById, score, type DiagnosisId } from '../../physics/training/scenarios';
import { endTraining, startScenario } from '../presetActions';

const stars = (n: number) => '★'.repeat(n) + '☆'.repeat(3 - n);

function ScenarioList() {
  return (
    <div className="space-y-3 p-3">
      <h2 className="text-lg font-semibold text-amber-300">Trainingsmodus: Fehlersuche am Prüfstand</h2>
      <p className="max-w-3xl text-sm text-slate-300">
        Jeder Werkstattauftrag versteckt einen Fehler im Standardmotor – an einem Sensor, einem Aktor oder in der Mechanik. Du bekommst nur die
        Kundenbeanstandung. Arbeite wie in der Werkstatt: Prüfstand, Logger, „Warum?“-Anzeige der ECU, Motor-Builder. Die Symptome sind nicht
        vorgegeben, sie entstehen aus der Physik und der Reaktion der ECU. Für jede Diagnose gibt es 100 Punkte, −25 je Fehldiagnose und −10 je
        Hinweis.
      </p>
      <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
        {SCENARIOS.map((s) => (
          <div key={s.id} className="flex flex-col rounded border border-slate-700 bg-slate-900 p-3">
            <div className="flex items-center justify-between">
              <span className="font-semibold text-slate-100">{s.title}</span>
              <span className="text-amber-400" title="Schwierigkeit">
                {stars(s.level)}
              </span>
            </div>
            <p className="mt-1 flex-1 text-xs text-slate-400">„{s.complaint}“</p>
            <button className="btn-primary mt-2 self-start" onClick={() => startScenario(s.id)}>
              Auftrag annehmen
            </button>
          </div>
        ))}
      </div>
    </div>
  );
}

export function TrainingView() {
  const { training, set } = useStore();
  const [choice, setChoice] = useState<DiagnosisId | ''>('');
  const [feedback, setFeedback] = useState<string | null>(null);
  if (!training) return <ScenarioList />;
  const sc = scenarioById(training.scenarioId);
  if (!sc) return <ScenarioList />;
  const pts = score(training.wrong.length, training.hintsUsed);

  const submit = () => {
    if (!choice || training.solved) return;
    if (choice === sc.answer) {
      set({ training: { ...training, solved: true, solvedAt: Date.now() } });
      setFeedback(null);
    } else {
      set({ training: { ...training, wrong: [...training.wrong, choice] } });
      setFeedback(`„${DIAGNOSES.find((d) => d.id === choice)?.label}“ passt nicht zu den Messwerten. Prüfe weiter.`);
    }
    setChoice('');
  };

  return (
    <div className="max-w-4xl space-y-3 p-3">
      <div className="flex items-center gap-2">
        <h2 className="text-lg font-semibold text-amber-300">Werkstattauftrag: {sc.title}</h2>
        <span className="text-amber-400">{stars(sc.level)}</span>
        <button className="btn ml-auto" onClick={() => set({ tab: 'dyno' })}>
          Zum Prüfstand
        </button>
        <button className="btn" onClick={() => set({ tab: 'ecu' })}>
          ECU ansehen
        </button>
        <button
          className="btn"
          onClick={() => {
            endTraining();
            setFeedback(null);
          }}
        >
          Training beenden
        </button>
      </div>
      <div className="rounded border border-slate-700 bg-slate-900 p-3 text-sm">
        <div className="text-xs uppercase tracking-wide text-slate-500">Kundenbeanstandung</div>
        <p className="mt-1 text-slate-100">„{sc.complaint}“</p>
        <div className="mt-3 text-xs uppercase tracking-wide text-slate-500">Vorschlag für den ersten Prüfschritt</div>
        <p className="mt-1 text-slate-300">{sc.firstStep}</p>
        <p className="mt-2 text-xs text-slate-500">
          Der Motor ist geladen, die ECU läuft mit der Basisabstimmung des Standardmotors. Tipp: Speichere einen Lauf des fehlerfreien Standardmotors
          zum Vergleich (Overlay im Prüfstand).
        </p>
      </div>

      <div className="rounded border border-slate-700 bg-slate-900 p-3 text-sm">
        <div className="flex items-center justify-between">
          <span className="text-xs uppercase tracking-wide text-slate-500">Hinweise ({training.hintsUsed}/{sc.hints.length})</span>
          <button
            className="btn"
            disabled={training.hintsUsed >= sc.hints.length || training.solved}
            onClick={() => set({ training: { ...training, hintsUsed: training.hintsUsed + 1 } })}
          >
            Hinweis anzeigen (−10 Punkte)
          </button>
        </div>
        <ul className="mt-2 list-disc space-y-1 pl-5 text-slate-300">
          {sc.hints.slice(0, training.hintsUsed).map((h) => (
            <li key={h}>{h}</li>
          ))}
        </ul>
      </div>

      {!training.solved ? (
        <div className="rounded border border-slate-700 bg-slate-900 p-3 text-sm">
          <div className="text-xs uppercase tracking-wide text-slate-500">Diagnose</div>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <select className="min-w-[24rem] rounded border border-slate-600 bg-slate-800 px-2 py-1 text-slate-100" value={choice} onChange={(e) => setChoice(e.target.value as DiagnosisId)}>
              <option value="">– Ursache wählen –</option>
              {DIAGNOSES.map((d) => (
                <option key={d.id} value={d.id} disabled={training.wrong.includes(d.id)}>
                  {d.label}
                </option>
              ))}
            </select>
            <button className="btn-primary" disabled={!choice} onClick={submit}>
              Diagnose abgeben
            </button>
            <span className="text-xs text-slate-400">aktuell möglich: {pts} Punkte</span>
          </div>
          {feedback && <p className="mt-2 text-rose-300">{feedback}</p>}
        </div>
      ) : (
        <div className="rounded border border-emerald-700 bg-emerald-950/40 p-3 text-sm">
          <div className="font-semibold text-emerald-300">
            Richtig: {DIAGNOSES.find((d) => d.id === sc.answer)?.label} – {pts} Punkte
          </div>
          <p className="mt-2 text-slate-200">{sc.explanation}</p>
          <p className="mt-2 text-xs text-slate-400">
            Fehldiagnosen: {training.wrong.length} · Hinweise: {training.hintsUsed} · Zeit: {Math.round(((training.solvedAt ?? training.startedAt) - training.startedAt) / 60000)} min
          </p>
          <button
            className="btn mt-2"
            onClick={() => {
              endTraining();
              set({ tab: 'training' });
            }}
          >
            Nächster Auftrag
          </button>
        </div>
      )}
    </div>
  );
}
