import { useState } from 'react';
import { useStore, type Tab } from './state/store';
import { Sidebar } from './ui/components/Sidebar';
import { BuilderView } from './ui/views/BuilderView';
import { PointView } from './ui/views/PointView';
import { SweepView } from './ui/views/SweepView';
import { DynoView } from './ui/views/DynoView';
import { DashboardView } from './ui/views/DashboardView';
import { EcuView } from './ui/views/EcuView';
import { ValidationView } from './ui/views/ValidationView';
import { TrainingView } from './ui/views/TrainingView';
import { CourseView } from './ui/views/CourseView';
import { setTheme, THEMES, useTheme } from './ui/theme';

const TABS: { id: Tab; label: string }[] = [
  { id: 'builder', label: 'Motor-Builder' },
  { id: 'point', label: 'Betriebspunkt & Indizierung' },
  { id: 'sweep', label: 'Sweeps' },
  { id: 'ecu', label: 'ECU & Kennfelder' },
  { id: 'dyno', label: 'Prüfstand' },
  { id: 'dashboard', label: 'Dashboard' },
  { id: 'training', label: 'Training' },
  { id: 'course', label: 'Tuning-Kurs' },
  { id: 'validation', label: 'Validierung' },
];

export default function App() {
  const { tab, set, progress, error, busy } = useStore();
  // phone/tablet: the parameter sidebar is a drawer over the content (desktop: column on the left)
  const [drawer, setDrawer] = useState(false);
  const hasSidebar = tab !== 'ecu' && tab !== 'training' && tab !== 'dashboard' && tab !== 'course';
  return (
    <div className="flex h-[100dvh] flex-col bg-slate-950 text-slate-100">
      <header className="flex flex-wrap items-center gap-x-4 gap-y-1 border-b border-slate-800 bg-slate-900 px-2 py-1.5 md:flex-nowrap md:px-4 md:py-2">
        <div className="flex items-center gap-2 font-semibold tracking-wide">
          {hasSidebar && (
            <button
              className="whitespace-nowrap rounded border border-slate-600 px-2 py-0.5 text-sm text-slate-200 lg:hidden"
              onClick={() => setDrawer(!drawer)}
              aria-label="Motor-Einstellungen ein-/ausblenden"
              data-testid="drawer-toggle"
            >
              {drawer ? '✕' : '☰'} Motor
            </button>
          )}
          <span className="text-amber-400">MotorSim</span>{' '}
          <span className="hidden text-xs text-slate-400 lg:inline">Motorprüfstand-Simulator · Phase 7: Serienmotoren & Trainingsmodus</span>
        </div>
        <nav className="order-last -mx-2 flex w-[calc(100%+1rem)] gap-1 overflow-x-auto px-2 md:order-none md:mx-0 md:ml-6 md:w-auto md:px-0">
          {TABS.map((t) => (
            <button
              key={t.id}
              className={`shrink-0 whitespace-nowrap rounded px-3 py-1 text-sm ${tab === t.id ? 'bg-amber-500 text-slate-950' : 'text-slate-300 hover:bg-slate-800'}`}
              onClick={(e) => {
                e.currentTarget.scrollIntoView({ block: 'nearest', inline: 'nearest' });
                set({ tab: t.id });
                setDrawer(false);
              }}
            >
              {t.label}
            </button>
          ))}
        </nav>
        <div className="ml-auto flex items-center gap-2 text-xs text-slate-400">
          <ThemePicker />
          {busy && progress && (
            <>
              <div className="h-1.5 w-20 overflow-hidden rounded bg-slate-800 md:w-40">
                <div className="h-full bg-amber-400 transition-all" style={{ width: `${Math.max(progress.fraction, 0.05) * 100}%` }} />
              </div>
              <span className="hidden sm:inline">{progress.message}</span>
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
      <div className="relative flex min-h-0 flex-1">
        {hasSidebar && (
          <>
            {drawer && <div className="absolute inset-0 z-30 bg-black/50 lg:hidden" onClick={() => setDrawer(false)} />}
            <div
              className={`${drawer ? 'absolute inset-y-0 left-0 z-40 flex' : 'hidden'} max-w-[90vw] bg-slate-900 shadow-2xl lg:static lg:z-auto lg:flex lg:bg-transparent lg:shadow-none`}
            >
              <Sidebar />
            </div>
          </>
        )}
        <main className="min-w-0 flex-1 overflow-y-auto">
          {tab === 'builder' && <BuilderView />}
          {tab === 'point' && <PointView />}
          {tab === 'sweep' && <SweepView />}
          {tab === 'ecu' && <EcuView />}
          {tab === 'dyno' && <DynoView />}
          {tab === 'dashboard' && <DashboardView />}
          {tab === 'training' && <TrainingView />}
          {tab === 'course' && <CourseView />}
          {tab === 'validation' && <ValidationView />}
        </main>
      </div>
    </div>
  );
}

function ThemePicker() {
  const theme = useTheme();
  return (
    <label className="flex items-center gap-1" title="Farbschema (Skin)">
      <span className="hidden xl:inline">Skin</span>
      <select
        className="rounded border border-slate-700 bg-slate-800 px-1 py-0.5 text-slate-200"
        value={theme}
        onChange={(e) => setTheme(e.target.value)}
        data-testid="theme-picker"
        aria-label="Farbschema"
      >
        {THEMES.map((t) => (
          <option key={t.id} value={t.id}>
            {t.name}
          </option>
        ))}
      </select>
    </label>
  );
}
