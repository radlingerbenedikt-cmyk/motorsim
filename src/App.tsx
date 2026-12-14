import { useStore, type Tab } from './state/store';
import { Sidebar } from './ui/components/Sidebar';
import { BuilderView } from './ui/views/BuilderView';
import { PointView } from './ui/views/PointView';
import { SweepView } from './ui/views/SweepView';
import { DynoView } from './ui/views/DynoView';
import { EcuView } from './ui/views/EcuView';
import { ValidationView } from './ui/views/ValidationView';
import { TrainingView } from './ui/views/TrainingView';

const TABS: { id: Tab; label: string }[] = [
  { id: 'builder', label: 'Motor-Builder' },
  { id: 'point', label: 'Betriebspunkt & Indizierung' },
  { id: 'sweep', label: 'Sweeps' },
  { id: 'ecu', label: 'ECU & Kennfelder' },
  { id: 'dyno', label: 'Prüfstand' },
  { id: 'training', label: 'Training' },
  { id: 'validation', label: 'Validierung' },
];

export default function App() {
  const { tab, set, progress, error, busy } = useStore();
  return (
    <div className="flex h-screen flex-col bg-slate-950 text-slate-100">
      <header className="flex items-center gap-4 border-b border-slate-800 bg-slate-900 px-4 py-2">
        <div className="font-semibold tracking-wide">
          <span className="text-amber-400">MotorSim</span> <span className="text-xs text-slate-400">Motorprüfstand-Simulator · Phase 7: Serienmotoren & Trainingsmodus</span>
        </div>
        <nav className="ml-6 flex gap-1">
          {TABS.map((t) => (
            <button
              key={t.id}
              className={`rounded px-3 py-1 text-sm ${tab === t.id ? 'bg-amber-500 text-slate-950' : 'text-slate-300 hover:bg-slate-800'}`}
              onClick={() => set({ tab: t.id })}
            >
              {t.label}
            </button>
          ))}
        </nav>
        <div className="ml-auto flex items-center gap-2 text-xs text-slate-400">
          {busy && progress && (
            <>
              <div className="h-1.5 w-40 overflow-hidden rounded bg-slate-800">
                <div className="h-full bg-amber-400 transition-all" style={{ width: `${Math.max(progress.fraction, 0.05) * 100}%` }} />
              </div>
              {progress.message}
            </>
          )}
        </div>
      </header>
      {error && (
        <div className="flex items-center justify-between bg-rose-900/60 px-4 py-1 text-sm text-rose-100">
          {error}
          <button onClick={() => set({ error: null })}>✕</button>
        </div>
      )}
      <div className="flex min-h-0 flex-1">
        {tab !== 'ecu' && tab !== 'training' && <Sidebar />}
        <main className="min-w-0 flex-1 overflow-y-auto">
          {tab === 'builder' && <BuilderView />}
          {tab === 'point' && <PointView />}
          {tab === 'sweep' && <SweepView />}
          {tab === 'ecu' && <EcuView />}
          {tab === 'dyno' && <DynoView />}
          {tab === 'training' && <TrainingView />}
          {tab === 'validation' && <ValidationView />}
        </main>
      </div>
    </div>
  );
}
