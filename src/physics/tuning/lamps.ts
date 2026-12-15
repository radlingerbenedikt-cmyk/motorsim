/**
 * Warning lamps of the dyno control desk: one lamp per protected quantity, state from the
 * current sample and the component limits of the engine. Thresholds are the same as the
 * advisor's (advisor.ts) so lamp and advice agree.
 */
import type { DynoSample } from '../dyno/dynoSim';
import type { EngineConfig } from '../engine/config';
import { oilPressureNeed } from '../engine/damage';

export type LampState = 'off' | 'info' | 'warn' | 'crit';

export interface Lamp {
  id: string;
  /** short label on the lamp */
  label: string;
  state: LampState;
  /** current value / limit, for the tooltip */
  detail: string;
}

const fin = (x: number | undefined): x is number => x !== undefined && Number.isFinite(x);
const C = (k: number) => k - 273.15;
const f0 = (x: number) => x.toFixed(0);

export function lampStates(s: Partial<DynoSample> | null, cfg: EngineConfig): Lamp[] {
  const boosted = !!cfg.boost && cfg.boost.kind !== 'none';
  const L = cfg.limits;
  const v = (k: keyof DynoSample) => (s ? s[k] : undefined);
  const out: Lamp[] = [];
  const lamp = (id: string, label: string, state: LampState, detail: string) => out.push({ id, label, state: s ? state : 'off', detail: s ? detail : 'keine Messung' });

  // knock: retard of the knock control (worst cylinder) or knock intensity
  const krs = [v('kr1'), v('kr2'), v('kr3'), v('kr4'), v('kr5'), v('kr6'), v('kr7'), v('kr8')].filter(fin);
  const kr = krs.length ? Math.max(...krs, 0) : NaN;
  const mapo = v('mapo');
  const knockN = v('knockCyl');
  const kState: LampState = (fin(kr) && kr > 3) || (fin(mapo) && mapo > 3) ? 'crit' : (fin(kr) && kr > 1.5) || (fin(mapo) && mapo > 1) || (fin(knockN) && knockN > 0) ? 'warn' : fin(kr) && kr > 0.3 ? 'info' : 'off';
  lamp('knock', 'Klopfen', kState, `Klopfrücknahme ${fin(kr) ? kr.toFixed(1) : '–'} °, MAPO ${fin(mapo) ? mapo.toFixed(2) : '–'} bar`);

  // exhaust gas temperature (turbine inlet on charged engines) and exhaust valve
  const tT = v('tTurbineIn');
  const egt = boosted && fin(tT) ? tT : v('egt');
  const [eW, eC] = boosted && fin(tT) ? [1000, 1080] : [930, 990];
  const vmax = C(L.exhaustValveMaxTemp);
  const valve = v('valveTemp');
  const egtState: LampState = (fin(egt) && egt > eC) || (fin(valve) && valve > vmax) ? 'crit' : (fin(egt) && egt > eW) || (fin(valve) && valve > vmax - 20) ? 'warn' : 'off';
  lamp('egt', 'Abgastemp.', egtState, `${boosted && fin(tT) ? 'vor Turbine' : 'Krümmer'} ${fin(egt) ? f0(egt) : '–'} °C (Warnung ${eW}, kritisch ${eC}); Auslassventil ${fin(valve) ? f0(valve) : '–'} / ${f0(vmax)} °C`);

  // peak cylinder pressure against the head gasket
  const pMax = v('pMax');
  const pLim = L.headGasketPressure / 1e5;
  const pState: LampState = fin(pMax) && pMax > pLim ? 'crit' : fin(pMax) && pMax > 0.9 * pLim ? 'warn' : 'off';
  lamp('pmax', 'Zyl.-Druck', pState, `Spitzendruck ${fin(pMax) ? f0(pMax) : '–'} bar, Grenze Kopfdichtung ${f0(pLim)} bar`);

  // piston crown
  const pist = v('pistonTemp');
  const melt = C(L.pistonMeltTemp);
  const ttP = v('ttPiston');
  const kpState: LampState = fin(pist) && pist > melt - 70 ? 'crit' : (fin(pist) && pist > melt - 160) || (fin(ttP) && ttP < 300) ? 'warn' : 'off';
  lamp('piston', 'Kolben', kpState, `Kolbenboden ${fin(pist) ? f0(pist) : '–'} °C, Schmelzgrenze ${f0(melt)} °C${fin(ttP) && ttP < 3600 ? `, noch ≈ ${f0(ttP)} s bei dieser Last` : ''}`);

  // oil temperature
  const oil = v('oil');
  const oMax = C(L.oil.maxTemp ?? 423.15);
  const oState: LampState = fin(oil) && oil > oMax - 10 ? 'crit' : fin(oil) && oil > 130 ? 'warn' : fin(oil) && oil < 60 ? 'info' : 'off';
  lamp('oilT', 'Öltemp.', oState, `Öl ${fin(oil) ? f0(oil) : '–'} °C, kritisch ${f0(oMax)} °C${fin(oil) && oil < 60 ? ' (kalt: dickes Öl, mehr Reibung)' : ''}`);

  // oil pressure against the bearing requirement
  const pOil = v('oilPressure');
  const rpm = v('rpm');
  const need = fin(rpm) ? oilPressureNeed(rpm) / 1e5 : NaN;
  const opState: LampState = fin(pOil) && fin(need) && fin(rpm) && rpm > 500 ? (pOil < need ? 'crit' : pOil < 1.5 * need ? 'warn' : 'off') : 'off';
  lamp('oilP', 'Öldruck', opState, `Öldruck ${fin(pOil) ? pOil.toFixed(2) : '–'} bar, Lager brauchen ${fin(need) ? need.toFixed(2) : '–'} bar`);

  // coolant
  const cool = v('coolant');
  lamp('coolant', 'Kühlmittel', fin(cool) && cool > 115 ? 'crit' : fin(cool) && cool > 108 ? 'warn' : 'off', `Kühlmittel ${fin(cool) ? f0(cool) : '–'} °C`);

  // wear
  const wr = v('wearRate');
  lamp('wear', 'Verschleiß', fin(wr) && wr >= 3 ? 'crit' : fin(wr) && wr >= 1.5 ? 'warn' : 'off', `Verschleißrate ${fin(wr) ? wr.toFixed(2) : '–'} × Normalbetrieb`);

  // charger
  if (boosted) {
    const nT = v('turboRpm');
    const r = fin(nT) ? nT / cfg.boost.turbo.maxSpeed : NaN;
    lamp('turbo', 'Lader', fin(r) && r > 0.97 ? 'crit' : fin(r) && r > 0.9 ? 'warn' : 'off', `Laderdrehzahl ${fin(nT) ? f0(nT / 1000) : '–'}k von ${f0(cfg.boost.turbo.maxSpeed / 1000)}k 1/min`);
  }

  // rev limiter / cut (information)
  const lim = v('limiter');
  lamp('limiter', 'Begrenzer', fin(lim) && lim > 0 ? 'info' : 'off', fin(lim) && lim > 0 ? 'Drehzahlbegrenzer / Abschaltung aktiv' : 'Begrenzer aus');

  // misfires
  const mis = v('misfires');
  lamp('misfire', 'Aussetzer', fin(mis) && mis > 0 && !(fin(lim) && lim > 0) && !(fin(v('overrunCut')) && v('overrunCut')! > 0) ? 'warn' : 'off', `${fin(mis) ? f0(mis) : '–'} Zylinder ohne Verbrennung`);
  return out;
}
