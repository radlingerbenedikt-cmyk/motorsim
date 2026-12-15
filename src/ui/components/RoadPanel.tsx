import { useState } from 'react';
import { useStore } from '../../state/store';
import { defaultRoad, elevationProfile, ROAD_PRESETS, ROAD_VEHICLES, routeLength, type RoadInput, type RoadSegment, type RoadSummary } from '../../physics/dyno/road';
import type { VehicleInput } from '../../physics/dyno/vehicle';
import { Tip } from './Tip';

const clone = (r: RoadInput): RoadInput => ({ ...r, segments: r.segments.map((s) => ({ ...s })) });

function Num({ label, value, min, max, step, onChange, tip, unit }: { label: string; value: number; min: number; max: number; step: number; onChange: (v: number) => void; tip?: string; unit?: string }) {
  return (
    <label className="flex items-center justify-between gap-2 py-0.5">
      <span>
        {label}
        {tip && <Tip text={tip} />}
      </span>
      <span className="flex items-center gap-1">
        <input
          type="number"
          className="w-20 rounded border border-slate-600 bg-slate-800 px-1 py-0.5 text-right font-mono"
          value={value}
          min={min}
          max={max}
          step={step}
          onChange={(e) => {
            const v = Number(e.target.value);
            if (Number.isFinite(v)) onChange(Math.min(max, Math.max(min, v)));
          }}
        />
        {unit && <span className="w-8 text-[10px] text-slate-400">{unit}</span>}
      </span>
    </label>
  );
}

/** elevation profile of the route with speed limits; marker at the vehicle position */
export function ElevationProfile({ road, pos, height = 70 }: { road: RoadInput; pos?: number; height?: number }) {
  const { x, h } = elevationProfile(road);
  const L = Math.max(x[x.length - 1], 1);
  const hMin = Math.min(...h);
  const hMax = Math.max(...h);
  const span = Math.max(hMax - hMin, 10);
  const W = 300;
  const H = height;
  const px = (d: number) => (d / L) * W;
  const py = (e: number) => H - 6 - ((e - hMin) / span) * (H - 14);
  const pts = x.map((d, k) => `${px(d).toFixed(1)},${py(h[k]).toFixed(1)}`).join(' ');
  const starts = road.segments.map((_, k) => road.segments.slice(0, k).reduce((acc, q) => acc + q.length, 0));
  return (
    <div data-testid="road-profile">
    <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" style={{ height }} className="block w-full rounded border border-slate-700 bg-slate-900">
      {road.segments.map((s, k) => {
        const a = starts[k];
        return s.vmax > 0 ? <rect key={k} x={px(a)} y={0} width={Math.max(px(s.length), 1)} height={H} fill="#f59e0b" opacity={0.3} /> : null;
      })}
      <polyline points={`0,${H} ${pts} ${W},${H}`} fill="#334155" stroke="#94a3b8" strokeWidth={1} />
      {pos !== undefined && Number.isFinite(pos) && <line x1={px(pos)} x2={px(pos)} y1={0} y2={H} stroke="#22c55e" strokeWidth={3} vectorEffect="non-scaling-stroke" />}
    </svg>
      <div className="text-[10px] text-slate-400">
        {(L / 1000).toFixed(1)} km · {Math.round(hMax - hMin)} m Höhenunterschied · gelb: Tempolimit/Kurve{pos !== undefined && Number.isFinite(pos) ? ' · grün: Fahrzeug' : ''}
      </div>
    </div>
  );
}

/** setup of the road / track simulation: route, driver, vehicle */
export function RoadEditor() {
  const { dyno, set } = useStore();
  const R = dyno.test.road ?? defaultRoad();
  const V = dyno.vehicle;
  const upd = (r: RoadInput) => set({ dyno: { ...dyno, test: { ...dyno.test, road: r } } });
  const setR = <K extends keyof RoadInput>(k: K, v: RoadInput[K]) => upd({ ...clone(R), [k]: v });
  const setV = (v: Partial<VehicleInput>) => set({ dyno: { ...dyno, vehicle: { ...dyno.vehicle, ...v } } });
  const setSeg = (i: number, k: keyof RoadSegment, v: number | string) => {
    const q = clone(R);
    (q.segments[i] as unknown as Record<string, number | string>)[k] = v;
    upd(q);
  };
  const [gears, setGears] = useState<string | null>(null);
  const L = routeLength(R);
  return (
    <div className="space-y-2 text-xs text-slate-300" data-testid="road-editor">
      <div className="rounded border border-sky-800/60 bg-sky-950/20 px-2 py-1 text-[11px] text-sky-200">
        Ein virtuelles Fahrzeug mit Fahrer fährt die Strecke ab, die Wirbelstrombremse lässt den Motor der Fahrzeugdrehzahl folgen (Straßenlastsimulation). Steigung,
        Luftwiderstand, Anfahren, Schalten und Bremsen wirken als echte Last auf den simulierten Motor – Temperaturen, Verschleiß und Schäden laufen mit.
      </div>
      <label className="flex items-center justify-between gap-2">
        Strecke
        <select
          className="max-w-56 rounded border border-slate-600 bg-slate-800 px-1 py-0.5"
          value=""
          onChange={(e) => {
            const pr = ROAD_PRESETS.find((x) => x.id === e.target.value);
            if (pr) upd({ ...clone(R), ...pr.road, segments: pr.road.segments.map((s) => ({ ...s })) });
          }}
          data-testid="road-preset"
        >
          <option value="">{R.name} – andere laden …</option>
          {ROAD_PRESETS.map((x) => (
            <option key={x.id} value={x.id} title={x.text}>
              {x.name}
            </option>
          ))}
        </select>
      </label>
      <ElevationProfile road={R} />
      <Num label="Runden" value={R.laps} min={0} max={1000} step={1} onChange={(v) => setR('laps', Math.round(v))} tip="0 = fahren, bis gestoppt wird oder der Motor aufgibt." />
      <Num
        label="Zeitraffer"
        value={R.timeLapse}
        min={1}
        max={500}
        step={1}
        unit="×"
        onChange={(v) => setR('timeLapse', v)}
        tip="Temperaturen und Bauteilbelastung altern k-mal schneller als die Mechanik; der Kilometerzähler zählt k-fach (Belastungsäquivalent). 1 = Echtzeit-Rennfahrt, 30–200 = Dauerhaltbarkeit: wie viele km Volllast hält der Motor?"
      />
      <details className="rounded border border-slate-700">
        <summary className="cursor-pointer px-2 py-1 text-amber-300">Streckenabschnitte ({R.segments.length}, {(L / 1000).toFixed(2)} km)</summary>
        <div className="overflow-x-auto px-1 pb-1">
          <table className="w-full text-right font-mono">
            <thead className="text-[10px] text-slate-400">
              <tr>
                <th className="text-left font-normal">Name</th>
                <th className="font-normal">Länge m</th>
                <th className="font-normal">Steig. %</th>
                <th className="font-normal">V max km/h</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {R.segments.map((s, i) => (
                <tr key={i}>
                  <td className="text-left">
                    <input className="w-24 rounded border border-slate-600 bg-slate-800 px-1 py-0.5 font-sans" value={s.name ?? ''} onChange={(e) => setSeg(i, 'name', e.target.value)} />
                  </td>
                  {(
                    [
                      ['length', 10, 100000, 10],
                      ['grade', -25, 25, 0.5],
                      ['vmax', 0, 400, 5],
                    ] as const
                  ).map(([k, lo, hi, st]) => (
                    <td key={k} className="px-0.5">
                      <input
                        type="number"
                        className="w-16 rounded border border-slate-600 bg-slate-800 px-1 py-0.5 text-right"
                        value={s[k]}
                        min={lo}
                        max={hi}
                        step={st}
                        onChange={(e) => {
                          const v = Number(e.target.value);
                          if (Number.isFinite(v)) setSeg(i, k, Math.min(hi, Math.max(lo, v)));
                        }}
                      />
                    </td>
                  ))}
                  <td>
                    <button
                      className="px-1 text-rose-300"
                      title="Abschnitt löschen"
                      disabled={R.segments.length < 2}
                      onClick={() => {
                        const q = clone(R);
                        q.segments.splice(i, 1);
                        upd(q);
                      }}
                    >
                      ✕
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <button
            className="btn mt-1 w-full"
            onClick={() => {
              const q = clone(R);
              q.segments.push({ length: 500, grade: 0, vmax: 0, name: `Abschnitt ${q.segments.length + 1}` });
              upd(q);
            }}
          >
            + Abschnitt
          </button>
          <div className="mt-1 text-[10px] text-slate-400">V max 0 = kein Limit (Vollgas). Ein Limit steht für eine Kurve oder ein Tempolimit: der Fahrer bremst rechtzeitig davor.</div>
        </div>
      </details>
      <details className="rounded border border-slate-700" open>
        <summary className="cursor-pointer px-2 py-1 text-amber-300">Fahrer</summary>
        <div className="px-2 pb-1">
          <Num label="Gaspedal max." value={R.pedalMax} min={5} max={100} step={5} unit="%" onChange={(v) => setR('pedalMax', v)} tip="100 % = durchballern. Weniger = zurückhaltender Fahrer." />
          <Num label="Schaltdrehzahl" value={R.shiftRpm} min={0} max={20000} step={100} unit="1/min" onChange={(v) => setR('shiftRpm', v)} tip="0 = automatisch knapp unter der Nenndrehzahlgrenze (bzw. unter dem Begrenzer der ECU)." />
          <Num label="Anfahrdrehzahl" value={R.launchRpm} min={0} max={15000} step={100} unit="1/min" onChange={(v) => setR('launchRpm', v)} tip="Die Kupplung schleift bei dieser Drehzahl, bis das Fahrzeug im 1. Gang mitzieht. 0 = automatisch." />
          <Num label="Schaltzeit" value={R.shiftTime} min={0.05} max={2} step={0.05} unit="s" onChange={(v) => setR('shiftTime', v)} tip="Zugkraftunterbrechung: Kupplung offen, Gas weg (hochschalten) bzw. Zwischengas (runterschalten)." />
          <Num label="Bremsverzögerung" value={R.brakeDecel} min={1} max={30} step={0.5} unit="m/s²" onChange={(v) => setR('brakeDecel', v)} tip="Normalfahrer ≈ 3–5, sportlich ≈ 8–10, Rennwagen mit Abtrieb bis ≈ 30." />
        </div>
      </details>
      <details className="rounded border border-slate-700" open>
        <summary className="cursor-pointer px-2 py-1 text-amber-300">Fahrzeug</summary>
        <div className="px-2 pb-1">
          <label className="flex items-center justify-between gap-2 py-0.5">
            Vorlage
            <select
              className="max-w-56 rounded border border-slate-600 bg-slate-800 px-1 py-0.5"
              value=""
              onChange={(e) => {
                const pr = ROAD_VEHICLES.find((x) => x.id === e.target.value);
                if (!pr) return;
                set({
                  dyno: {
                    ...dyno,
                    vehicle: { ...dyno.vehicle, ...pr.vehicle, gears: [...(pr.vehicle.gears ?? dyno.vehicle.gears)], name: pr.name, gear: 1 },
                    test: { ...dyno.test, road: { ...clone(R), cdA: pr.cdA } },
                  },
                });
              }}
              data-testid="road-vehicle"
            >
              <option value="">{V.name} – andere laden …</option>
              {ROAD_VEHICLES.map((x) => (
                <option key={x.id} value={x.id}>
                  {x.name}
                </option>
              ))}
            </select>
          </label>
          <label className="flex items-center justify-between gap-2 py-0.5">
            Gänge
            <input
              className="w-44 rounded border border-slate-600 bg-slate-800 px-1 py-0.5 text-right font-mono"
              value={gears ?? V.gears.join(' ')}
              onChange={(e) => setGears(e.target.value)}
              onBlur={() => {
                if (gears === null) return;
                const v = gears.split(/[^0-9.]+/).filter(Boolean).map(Number).filter((x) => x > 0.2 && x < 10);
                setGears(null);
                if (v.length) setV({ gears: v, gear: Math.min(V.gear, v.length) });
              }}
            />
          </label>
          <Num label="Achsübersetzung" value={V.finalDrive} min={1} max={8} step={0.01} onChange={(v) => setV({ finalDrive: v })} />
          <Num label="dyn. Reifenradius" value={V.wheelRadius} min={0.2} max={0.5} step={0.001} unit="m" onChange={(v) => setV({ wheelRadius: v })} />
          <Num label="Masse" value={V.mass} min={300} max={5000} step={10} unit="kg" onChange={(v) => setV({ mass: v })} />
          <Num label="c_w · A" value={R.cdA} min={0.2} max={3} step={0.01} unit="m²" onChange={(v) => setR('cdA', v)} tip="Luftwiderstandsfläche: Pkw ≈ 0,6–0,75 m², Formelwagen ≈ 1–1,4 m²." />
          <Num label="Reibwert Reifen μ" value={V.mu} min={0.3} max={2.5} step={0.05} onChange={(v) => setV({ mu: v })} tip="Begrenzt die Zugkraft: F ≤ μ·m·g·Achslastanteil (Wheelspin beim Anfahren)." />
          <Num label="Achslast Antriebsachse" value={Math.round(V.drivenAxleShare * 100)} min={30} max={100} step={1} unit="%" onChange={(v) => setV({ drivenAxleShare: v / 100 })} />
          <Num label="Rollwiderstand" value={V.rollingResistance} min={0.005} max={0.03} step={0.001} onChange={(v) => setV({ rollingResistance: v })} />
          <div className="text-[10px] text-slate-400">
            Höchster Gang: {((1000 / (V.gears[V.gears.length - 1] * V.finalDrive)) * ((2 * Math.PI) / 60) * V.wheelRadius * 3.6).toFixed(1)} km/h je 1000 1/min
          </div>
        </div>
      </details>
    </div>
  );
}

/** live display of the road simulation */
export function RoadLive() {
  const s = useStore((st) => st.dynoLast);
  const road = useStore((st) => st.dyno.test.road ?? defaultRoad());
  const v = (k: 'roadSpeed' | 'gear' | 'roadKm' | 'roadPos' | 'roadGrade' | 'roadBrake' | 'roadLap' | 'pedal') => (s ? s[k] : NaN);
  const f = (x: number, d = 0) => (Number.isFinite(x) ? x.toFixed(d) : '–');
  return (
    <div className="space-y-1 rounded border border-sky-700/60 p-2" data-testid="road-live">
      <div className="grid grid-cols-3 gap-1 text-center sm:grid-cols-6">
        <div className="col-span-2 rounded bg-slate-800/80 py-1">
          <div className="text-[10px] uppercase text-slate-400">Geschwindigkeit</div>
          <div className="font-mono text-2xl text-slate-100">
            {f(v('roadSpeed'))} <span className="text-xs text-slate-400">km/h</span>
          </div>
        </div>
        <div className="rounded bg-slate-800/80 py-1">
          <div className="text-[10px] uppercase text-slate-400">Gang</div>
          <div className="font-mono text-2xl text-amber-300">{f(v('gear'))}</div>
        </div>
        <div className="rounded bg-slate-800/80 py-1">
          <div className="text-[10px] uppercase text-slate-400">Runde</div>
          <div className="font-mono text-lg text-slate-100">
            {f(v('roadLap'))}
            {road.laps > 0 ? `/${road.laps}` : ''}
          </div>
        </div>
        <div className="rounded bg-slate-800/80 py-1">
          <div className="text-[10px] uppercase text-slate-400">Laufleistung</div>
          <div className="font-mono text-lg text-slate-100">
            {f(v('roadKm'), v('roadKm') < 10 ? 2 : 0)} <span className="text-[10px] text-slate-400">km</span>
          </div>
        </div>
        <div className="rounded bg-slate-800/80 py-1">
          <div className="text-[10px] uppercase text-slate-400">Steigung · Gas · Bremse</div>
          <div className="font-mono text-sm text-slate-100">
            {f(v('roadGrade'), 1)} % · {f(v('pedal'))} % · <span className={v('roadBrake') > 0 ? 'text-rose-400' : ''}>{f(v('roadBrake'))} %</span>
          </div>
        </div>
      </div>
      <ElevationProfile road={road} pos={v('roadPos') * 1000} height={56} />
    </div>
  );
}

const mmss = (s: number) => (Number.isFinite(s) ? `${Math.floor(s / 60)}:${(s % 60).toFixed(2).padStart(5, '0')}` : '–');

/** result of a road / track run: lap times, mileage, consumption, acceleration */
export function RoadResult({ r }: { r: RoadSummary }) {
  const f = (x: number, d = 1) => (Number.isFinite(x) ? x.toFixed(d) : '–');
  const best = r.lapTimes.length ? Math.min(...r.lapTimes) : NaN;
  const rows: [string, React.ReactNode][] = [
    ['Strecke', `${r.route} · ${r.laps} Runde(n) · ${f(r.distanceKm, 2)} km gefahren`],
    [
      'Laufleistung (Belastung)',
      <span key="km">
        <b className="text-amber-300">{f(r.equivKm, r.equivKm < 100 ? 1 : 0)} km</b> in {f(r.equivTime / 3600, 2)} h{r.timeLapse > 1 ? ` (Zeitraffer ${r.timeLapse}×)` : ''}
      </span>,
    ],
    ['Geschwindigkeit', `max. ${f(r.vmax, 1)} km/h · Schnitt ${f(r.vavg, 1)} km/h`],
    ['Beschleunigung', `0–100 km/h ${f(r.t100, 2)} s · 0–200 km/h ${f(r.t200, 2)} s · Viertelmeile ${f(r.quarterMile, 2)} s bei ${f(r.quarterMileSpeed, 0)} km/h`],
    ['Verbrauch', `${f(r.fuelL100, 1)} l/100 km · Volllastanteil ${f(r.fullLoadShare * 100, 0)} % · ${r.shifts} Schaltvorgänge`],
  ];
  return (
    <div className="space-y-1 text-xs" data-testid="road-result">
      <table className="w-full">
        <tbody className="font-mono">
          {rows.map(([k, v]) => (
            <tr key={k}>
              <td className="pr-2 text-slate-400">{k}</td>
              <td>{v}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {r.lapTimes.length > 0 && (
        <div className="flex flex-wrap gap-1 font-mono">
          {r.lapTimes.map((t, k) => (
            <span key={k} className={`rounded px-1.5 py-0.5 ${t === best ? 'bg-fuchsia-800 text-white' : 'bg-slate-800 text-slate-200'}`}>
              R{k + 1} {mmss(t)}
            </span>
          ))}
        </div>
      )}
    </div>
  );
}
