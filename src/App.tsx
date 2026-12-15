import { useEffect, useState } from 'react';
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
import { ThermoView } from './ui/views/ThermoView';
import { setTheme, THEMES, useTheme } from './ui/theme';
import { hostAlive, initScreenClient, initScreenHost, isScreen } from './ui/screenSync';
import { controlDyno, releasePedal, setPedal, startDyno, stopDyno } from './ui/dynoActions';

const TABS: { id: Tab; label: string }[] = [
  { id: 'builder', label: 'Motor-Builder' },
  { id: 'point', label: 'Betriebspunkt & Indizierung' },
  { id: 'thermo', label: 'Thermodynamik' },
  { id: 'sweep', label: 'Sweeps' },
  { id: 'ecu', label: 'ECU & Kennfelder' },
  { id: 'dyno', label: 'Prüfstand' },
  { id: 'dashboard', label: 'Dashboard' },
  { id: 'training', label: 'Training' },
  { id: 'course', label: 'Tuning-Kurs' },
  { id: 'validation', label: 'Validierung' },
];

/** second-screen window: dashboard only, live data from the main window */
function ScreenApp() {
  const status = useStore((s) => s.dynoStatus);
  const running = useStore((s) => s.dynoRunning);
  const [alive, setAlive] = useState(false);
  useEffect(() => initScreenClient(), []);
  useEffect(() => {
    const t = setInterval(() => setAlive(hostAlive()), 1000);
    return () => clearInterval(t);
  }, []);
  useEffect(() => {
    document.title = 'MotorSim – Zweiter Bildschirm';
  }, []);
  return (
    <div className="flex h-[100dvh] flex-col bg-slate-950 text-slate-100" data-testid="screen2">
      <header className="flex items-center gap-3 border-b border-slate-800 bg-slate-900 px-3 py-1.5 text-sm">
        <span className="font-semibold text-amber-400">MotorSim</span>
        <span className="text-slate-400">Zweiter Bildschirm</span>
        <span className={`flex items-center gap-1 text-xs ${alive ? 'text-emerald-400' : 'text-rose-400'}`} data-testid="screen2-link">
          <span className={`inline-block h-2 w-2 rounded-full ${alive ? 'bg-emerald-400' : 'bg-rose-500'}`} />
          {alive ? 'verbunden mit dem Hauptfenster' : 'kein Hauptfenster – MotorSim im anderen Fenster offen lassen'}
        </span>
        <span className="ml-auto truncate text-xs text-slate-400">{running ? `Messung läuft · ${status.message}` : status.message}</span>
      </header>
      <main className="min-h-0 flex-1 overflow-auto">
        <DashboardView />
      </main>
    </div>
  );
}

export default function App() {
  return isScreen() ? <ScreenApp /> : <MainApp />;
}

function MainApp() {
  const { tab, set, progress, error, busy } = useStore();
  // the main window owns the physics worker and feeds second-screen windows
  useEffect(() => initScreenHost({ start: () => void startDyno(), stop: stopDyno, control: controlDyno, pedal: setPedal, release: releasePedal }), []);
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
          {tab === 'thermo' && <ThermoView />}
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
