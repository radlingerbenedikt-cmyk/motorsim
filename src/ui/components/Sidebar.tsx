import { useMemo, useRef, useState } from 'react';
import { LiveBadge } from './LiveBadge';
import { useStore } from '../../state/store';
import { ENGINE_GROUPS, ENGINE_KIND_NAMES, OPERATING_GROUP, engineKind, setPath, type ParamGroup } from '../params';
import { ParamField } from './ParamField';
import { FUELS, buildFuel } from '../../physics/thermo/fuels';
import { makeGeometry, meanPistonSpeed, nominalDisplacement } from '../../physics/engine/geometry';
import { trappedCompressionRatio, twoStrokePorts } from '../../physics/engine/ports';
import { makeCam, valveTiming } from '../../physics/engine/cam';
import { defaultEngine, normalizeConfig, referenceSingleCylinder, turboEngine, type EngineConfig } from '../../physics/engine/config';
import { Tip } from './Tip';
import { download } from '../exportUtils';
import { engineDb, type StoredEngine } from '../../storage/db';
import { ENGINE_PRESETS, presetById } from '../../physics/presets/presets';
import { loadPreset, swapEngine } from '../presetActions';

function Group({ g, open: initial, children }: { g: ParamGroup | { title: string }; open?: boolean; children: React.ReactNode }) {
  const [open, setOpen] = useState(initial ?? false);
  return (
    <div className="border-b border-slate-800">
      <button className="flex w-full items-center justify-between px-3 py-2 text-left text-xs font-semibold uppercase tracking-wide text-amber-300 hover:bg-slate-800" onClick={() => setOpen(!open)}>
        {g.title}
        <span className="text-slate-500">{open ? '−' : '+'}</span>
      </button>
      {open && <div className="px-3 pb-2">{children}</div>}
    </div>
  );
}

function Derived({ cfg, rpm }: { cfg: EngineConfig; rpm: number }) {
  const d = useMemo(() => {
    try {
      const g = makeGeometry(cfg.geometry);
      const ci = makeCam('intake', cfg.intakeValve.cam);
      const ce = makeCam('exhaust', cfg.exhaustValve.cam);
      const t1 = valveTiming(ci, ce, 0.001);
      const t5 = valveTiming(ci, ce, 0.00127);
      const f = buildFuel(FUELS[cfg.fuelId]);
      const tp = g.kin === 'crank2' ? twoStrokePorts(g, cfg.twoStroke) : null;
      return { ok: true as const, g, t1, t5, f, sp: meanPistonSpeed(g, rpm), tp, epsT: tp ? trappedCompressionRatio(g, cfg.twoStroke.exhaustOpen) : NaN };
    } catch (e) {
      return { ok: false as const, err: (e as Error).message };
    }
  }, [cfg, rpm]);
  if (!d.ok) return <div className="text-xs text-red-400">{d.err}</div>;
  const row = (k: string, v: string, tip?: string) => (
    <div className="flex justify-between text-xs">
      <span className="flex items-center text-slate-400">{k}{tip && <Tip text={tip} />}</span>
      <span className="font-mono text-slate-100">{v}</span>
    </div>
  );
  const kin = d.g.kin;
  if (kin === 'rotary') {
    const n = cfg.layout.cylinders.length;
    return (
      <div className="space-y-0.5">
        {row('Bauart', 'Wankel-Kreiskolben')}
        {row('Läufer / Kammern', `${n / 3} / ${n}`)}
        {row('Kammervolumen V_h', `${(d.g.Vd * 1e6).toFixed(1)} cm³`, 'V_h = 3√3·R·e·b (Hubvolumen einer Kammer).')}
        {row('Hubraum (Mazda-Angabe)', `${(nominalDisplacement(d.g, n) * 1e6).toFixed(0)} cm³`, 'Kammervolumen × Läuferzahl. Jede Kammer arbeitet einmal je drei Wellenumdrehungen, ein Läufer zündet also einmal pro Umdrehung – thermodynamisch wie ein Zweitakter dieses Hubraums bzw. ein Viertakter mit doppeltem Hubraum.')}
        {row('R/e', (cfg.geometry.rotary!.R / cfg.geometry.rotary!.e).toFixed(2))}
        {row('Dichtleisten-Gleitgeschw.', `${d.sp.toFixed(1)} m/s`, 'Mittlere Gleitgeschwindigkeit der Läuferflanke am Gehäuse, 2π·R·n/3 (der Läufer dreht mit n/3).')}
        {row('Kraftstoff AFR_st', `${d.f.afrStoich.toFixed(2)} : 1`)}
      </div>
    );
  }
  if (kin === 'crank2' && d.tp) {
    const t = d.tp.timing;
    return (
      <div className="space-y-0.5">
        {row('Bauart', 'Zweitakt, Schlitzsteuerung')}
        {row('Hubraum gesamt (berechnet)', `${(d.g.Vd * cfg.layout.cylinders.length * 1e6).toFixed(0)} cm³`)}
        {row('Hubraum je Zylinder', `${(d.g.Vd * 1e6).toFixed(1)} cm³`)}
        {row('Verdichtung effektiv (ab AS)', `${d.epsT.toFixed(2)} : 1`, 'Volumen bei Auslass-Schließt / Kompressionsvolumen – so geben die Hersteller die Verdichtung beim Zweitakter an.')}
        {row('Auslass öffnet / schließt', `${t.eo.toFixed(0)}° / ${t.ec.toFixed(0)}° n.OT`)}
        {row('Überströmer öffnen / schließen', `${t.to.toFixed(0)}° / ${t.tc.toFixed(0)}° n.OT`)}
        {row('Auslass- / Überström-Steuerwinkel', `${(t.ec - t.eo).toFixed(0)}° / ${(t.tc - t.to).toFixed(0)}°`)}
        {row('Vorauslass', `${t.blowdown.toFixed(0)}°`, 'Zeit zwischen Auslass- und Überströmeröffnung, in der der Zylinderdruck abgebaut werden muss.')}
        {row('Schlitzhöhe Auslass / Überström', `${(d.tp.hExhaust * 1000).toFixed(1)} / ${(d.tp.hTransfer * 1000).toFixed(1)} mm`)}
        {row('mittl. Kolbengeschw.', `${d.sp.toFixed(2)} m/s`)}
        {row('Kraftstoff AFR_st', `${d.f.afrStoich.toFixed(2)} : 1`)}
      </div>
    );
  }
  return (
    <div className="space-y-0.5">
      {row('Hubraum gesamt (berechnet)', `${(d.g.Vd * cfg.layout.cylinders.length * 1e6).toFixed(0)} cm³`, 'Aus Bohrung, Hub, Pleuel, Desachsierung und Zylinderzahl berechnet – nicht eingegeben.')}
      {row('Hubraum je Zylinder', `${(d.g.Vd * 1e6).toFixed(1)} cm³`)}
      {row('Kompressionsvolumen', `${(d.g.Vc * 1e6).toFixed(2)} cm³`)}
      {row('Hub/Bohrung', (d.g.stroke / d.g.bore).toFixed(3))}
      {row('Pleuelstangenverhältnis r/l', (d.g.a / d.g.conRod).toFixed(3))}
      {row('mittl. Kolbengeschw.', `${d.sp.toFixed(2)} m/s`, 'c_m = 2·s·n. Über ca. 20–25 m/s wird es mechanisch kritisch (Massenkräfte, Schmierung).')}
      {row('ES öffnet / schließt @1mm', `${d.t1.ivo.toFixed(0)}° v.OT / ${d.t1.ivc.toFixed(0)}° n.UT`)}
      {row('AS öffnet / schließt @1mm', `${d.t1.evo.toFixed(0)}° v.UT / ${d.t1.evc.toFixed(0)}° n.OT`)}
      {row('Überschneidung @1mm / @0,05"', `${d.t1.overlap.toFixed(0)}° / ${d.t5.overlap.toFixed(0)}°`, 'Ventilüberschneidung: beide Ventile gleichzeitig offen. Berechnet aus Öffnungsdauern und Spreizungen.')}
      {row('Spreizungswinkel LSA', `${d.t1.lsa.toFixed(1)}° Nocken`)}
      {row('Kraftstoff AFR_st', `${d.f.afrStoich.toFixed(2)} : 1`, 'Stöchiometrisches Luft-Kraftstoff-Verhältnis, berechnet aus der Zusammensetzung C/H/O.')}
      {row('Heizwert H_u', `${(d.f.LHV / 1e6).toFixed(2)} MJ/kg`)}
    </div>
  );
}

function PresetPicker() {
  const { presetId, training } = useStore();
  const p = presetId ? presetById(presetId) : undefined;
  return (
    <div className="border-b border-slate-800 px-3 py-2 text-xs">
      <label className="flex items-center justify-between gap-2">
        <span className="flex items-center font-semibold uppercase tracking-wide text-amber-300">
          Serienmotor
          <Tip text="Reale Motoren mit Herstellerdaten (Phase 7). Volllast-Leistung und -Drehmoment werden gegen die Herstellerangabe auf ±8 % validiert (Reiter Validierung). Lädt Motor, Volllast-Betriebspunkt bei Nennleistung und die Zündwinkel für den Prüfstand." />
        </span>
        <select
          className="min-w-0 flex-1 rounded border border-slate-600 bg-slate-800 px-1 py-0.5 text-slate-100"
          value={presetId ?? ''}
          disabled={!!training}
          onChange={(e) => e.target.value && loadPreset(e.target.value)}
        >
          <option value="">– eigener Motor –</option>
          {ENGINE_PRESETS.map((x) => (
            <option key={x.id} value={x.id}>
              {x.name}
            </option>
          ))}
        </select>
      </label>
      {p && (
        <div className="mt-1 space-y-0.5 text-slate-400">
          <div>{p.vehicle}</div>
          <div>
            Hersteller: {p.reference.powerKW} kW @ {p.reference.powerRpm} · {p.reference.torqueNm} Nm @{' '}
            {Array.isArray(p.reference.torqueRpm) ? p.reference.torqueRpm.join('–') : p.reference.torqueRpm} 1/min ({p.reference.standard})
          </div>
          <div className="text-slate-500">Geschätzt: {p.estimated.join(', ')}</div>
          {p.tolerance && <div className="text-amber-400/80">Validierung ±{Math.round(p.tolerance.value * 100)} %: {p.tolerance.reason}</div>}
        </div>
      )}
    </div>
  );
}

export function Sidebar() {
  const { cfg, op, set } = useStore();
  const fileRef = useRef<HTMLInputElement>(null);
  const [saved, setSaved] = useState<StoredEngine[]>([]);
  const refreshSaved = () => engineDb.list().then(setSaved).catch(() => setSaved([]));

  const updateCfg = (path: string, v: number) => {
    let n = v;
    if (path.endsWith('.count')) n = Math.round(v);
    set({ cfg: setPath(cfg, path, n), presetId: null });
  };
  const updateOp = (path: string, v: number) => set({ op: setPath(op, path, v) });

  return (
    <aside className="h-full w-[340px] max-w-full shrink-0 overflow-y-auto border-r border-slate-800 bg-slate-900/60">
      <div className="px-2 pt-2 empty:hidden">
        <LiveBadge what="engine" />
      </div>
      <PresetPicker />
      <Group g={OPERATING_GROUP} open>
        {OPERATING_GROUP.params.map((p) => (
          <ParamField key={p.path} def={p} source={op} onChange={(v) => updateOp(p.path, v)} />
        ))}
        <label className="flex items-center justify-between py-0.5 text-xs">
          <span className="flex items-center text-slate-300">
            Kraftstoff
            <Tip text={FUELS[cfg.fuelId]?.note ?? ''} />
          </span>
          <select className="rounded border border-slate-600 bg-slate-800 px-1 py-0.5 text-slate-100" value={cfg.fuelId} onChange={(e) => set({ cfg: { ...cfg, fuelId: e.target.value } })}>
            {Object.values(FUELS)
              .map((f) => (
                <option key={f.id} value={f.id}>
                  {f.name}
                </option>
              ))}
          </select>
        </label>
      </Group>
      <Group g={{ title: 'Berechnete Kenngrößen' }} open>
        <Derived cfg={cfg} rpm={op.rpm} />
      </Group>
      <div className="border-b border-slate-800 px-3 py-1.5 text-[11px] text-slate-400" data-testid="engine-kind">
        Bauart: <span className="text-slate-200">{ENGINE_KIND_NAMES[engineKind(cfg)]}</span>
      </div>
      {ENGINE_GROUPS.filter((g) => !g.kinds || g.kinds.includes(engineKind(cfg))).map((g) => (
        <Group key={g.title} g={g}>
          {g.params.map((p) => (
            <ParamField key={p.path} def={p} source={cfg} onChange={(v) => updateCfg(p.path, v)} />
          ))}
        </Group>
      ))}
      <Group g={{ title: 'Motor speichern / laden' }}>
        <div className="space-y-2 text-xs">
          <input className="w-full rounded border border-slate-600 bg-slate-800 px-1 py-0.5 text-slate-100" value={cfg.name} onChange={(e) => set({ cfg: { ...cfg, name: e.target.value } })} />
          <div className="flex flex-wrap gap-1">
            <button className="btn" onClick={() => engineDb.save({ name: cfg.name, savedAt: new Date().toISOString(), cfg }).then(refreshSaved)}>In Browser speichern</button>
            <button className="btn" onClick={refreshSaved}>Liste laden</button>
            <button className="btn" onClick={() => download(`${cfg.name}.json`, JSON.stringify({ format: 'motorsim-engine', version: 2, cfg }, null, 2), 'application/json')}>JSON-Export</button>
            <button className="btn" onClick={() => fileRef.current?.click()}>JSON-Import</button>
            <button className="btn" onClick={() => swapEngine(defaultEngine())}>Standard R4</button>
            <button className="btn" onClick={() => swapEngine(referenceSingleCylinder())}>Referenz-Einzylinder</button>
            <button
              className="btn"
              title="Turbo-Vierzylinder (ε = 9,6, Log-Krümmer, Abgasturbolader mit Wastegate, Ladeluftkühler) mit passender Turbo-Basiskalibrierung der ECU"
              onClick={() => {
                swapEngine(turboEngine());
              }}
            >
              Turbo R4
            </button>
          </div>
          <input
            ref={fileRef}
            type="file"
            accept="application/json"
            className="hidden"
            onChange={async (e) => {
              const f = e.target.files?.[0];
              if (!f) return;
              try {
                const j = JSON.parse(await f.text());
                if (j.format !== 'motorsim-engine' || !j.cfg?.geometry) throw new Error('Keine Motor-Datei');
                swapEngine(normalizeConfig(j.cfg));
              } catch (err) {
                set({ error: `Import fehlgeschlagen: ${(err as Error).message}` });
              }
            }}
          />
          {saved.map((s) => (
            <div key={s.name} className="flex items-center justify-between">
              <button className="text-left text-amber-200 hover:underline" onClick={() => swapEngine(normalizeConfig(s.cfg))}>
                {s.name}
              </button>
              <button className="text-slate-500 hover:text-red-400" onClick={() => engineDb.remove(s.name).then(refreshSaved)}>
                löschen
              </button>
            </div>
          ))}
        </div>
      </Group>
    </aside>
  );
}
