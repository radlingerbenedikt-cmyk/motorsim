/**
 * Live tuning advisor: looks at the measured channels of the dyno (one sample or the
 * whole run) and tells what is running hot or out of line, why, and which adjustment
 * ("Stellschraube") fixes it – with the table or engine group to open.
 *
 * Rules only read the measurements; they never change anything. Thresholds are the
 * usual workshop limits (turbine inlet ≈ 950–1000 °C, injector duty < 85 %, …) and the
 * component limits of the engine (piston melt temperature, exhaust-valve limit).
 */
import type { DynoChannel } from '../dyno/dynoSim';
import type { EngineConfig } from '../engine/config';
import type { TableId } from '../ecu/config';
import type { TopicId } from './knowledge';

export type Level = 'info' | 'warn' | 'crit';

export type KnobTarget =
  | { kind: 'ecuTable'; table: TableId }
  | { kind: 'ecuSettings'; section: string }
  | { kind: 'engine'; place: string }
  | { kind: 'dyno'; place: string };

export interface Knob {
  /** what to do */
  label: string;
  /** how much / where in the table */
  detail: string;
  target: KnobTarget;
}

export interface Advice {
  id: string;
  level: Level;
  title: string;
  /** measured facts (with numbers) */
  observation: string;
  /** the physics in one or two sentences */
  why: string;
  knobs: Knob[];
  topic: TopicId;
}

export type Sample = Partial<Record<DynoChannel, number>>;

export interface AdvisorContext {
  cfg: EngineConfig;
  /** ECU drives the engine */
  ecu: boolean;
}

const C = (k: number) => k - 273.15;
const fin = (x: number | undefined): x is number => x !== undefined && Number.isFinite(x);
const f0 = (x: number) => x.toFixed(0);

/** advice for one (averaged) sample */
export function advise(s: Sample, ctx: AdvisorContext): Advice[] {
  const out: Advice[] = [];
  const { cfg } = ctx;
  const ecu = ctx.ecu;
  const boosted = !!cfg.boost && cfg.boost.kind !== 'none';
  const rpm = s.rpm ?? NaN;
  const mapBar = s.map ?? NaN;
  const highLoad = fin(s.throttle) && s.throttle > 70;
  const kr = Math.max(...[s.kr1, s.kr2, s.kr3, s.kr4, s.kr5, s.kr6, s.kr7, s.kr8].filter(fin), 0);
  const knocking = kr > 0.5 || (fin(s.knockCyl) && s.knockCyl > 0);
  const lam = s.lambda ?? NaN;
  const lean = fin(lam) && highLoad && lam > (boosted ? 0.88 : 0.93);
  const sparkLate = fin(s.spark) && highLoad && s.spark < (boosted ? 8 : 15);

  const sparkKnob = (detail: string): Knob => (ecu ? { label: 'Zündwinkel anpassen', detail, target: { kind: 'ecuTable', table: 'ign' } } : { label: 'Zündkennlinie anpassen', detail, target: { kind: 'dyno', place: 'Prüfstand → Zündkennlinie (Volllast)' } });
  const lambdaKnob = (detail: string): Knob => (ecu ? { label: 'Lambda-Soll anfetten', detail, target: { kind: 'ecuTable', table: 'lambda' } } : { label: 'Lambda anfetten', detail, target: { kind: 'dyno', place: 'Prüfstand → Messablauf → Lambda' } });
  const boostKnob = (detail: string): Knob | null => (boosted && ecu ? { label: 'Ladedruck-Soll senken', detail, target: { kind: 'ecuTable', table: 'boostTarget' } } : null);
  const push = (a: Omit<Advice, 'knobs'> & { knobs: (Knob | null)[] }) => out.push({ ...a, knobs: a.knobs.filter((k): k is Knob => !!k) });

  /* ---- knock ---- */
  if (knocking) {
    push({
      id: 'knock',
      // 1–1.5 ° retard is normal knock-control work at the knock limit
      level: kr > 3 ? 'crit' : kr > 1.5 ? 'warn' : 'info',
      title: kr > 1.5 ? 'Motor klopft' : 'Klopfregelung aktiv (leicht)',
      observation: `Klopfrücknahme bis ${kr.toFixed(1)} °KW${fin(s.mapo) ? `, Klopfintensität ${s.mapo.toFixed(2)} bar` : ''} bei ${f0(rpm)} 1/min${fin(mapBar) ? ` und ${mapBar.toFixed(2)} bar Saugrohrdruck` : ''}.`,
      why: 'Das Endgas zündet selbst, bevor die Flamme es erreicht. Die Klopfregelung nimmt die Zündung zurück – das schützt, kostet aber Moment und treibt die Abgastemperatur hoch.',
      knobs: [
        sparkKnob(`In der Zelle ${f0(rpm)} 1/min / ${fin(mapBar) ? f0(mapBar * 100) : '–'} kPa um etwa ${Math.max(Math.ceil(kr + 1), 2)} ° zurücknehmen (Klopfreserve 1–2 ° lassen).`),
        boosted ? { label: 'Ladeluft kühler', detail: 'Größerer/effektiverer Ladeluftkühler senkt die Endgastemperatur.', target: { kind: 'engine', place: 'Motor-Builder → Aufladung → Ladeluftkühler' } } : null,
        lambdaKnob('Etwas fetter (−0,02 … −0,04) – die Verdampfung kühlt das Endgas.'),
        { label: 'Höhere Oktanzahl', detail: 'Kraftstoff mit höherer ROZ verträgt mehr Zündung/Ladedruck.', target: { kind: 'engine', place: 'Seitenmenü → Betriebspunkt → Kraftstoff' } },
        boostKnob('Im klopfenden Bereich 10–20 kPa weniger.'),
      ],
      topic: 'klopfen',
    });
  }

  /* ---- piston ---- */
  const melt = C(cfg.limits.pistonMeltTemp);
  if (fin(s.pistonTemp) && s.pistonTemp > melt - 160) {
    const crit = s.pistonTemp > melt - 70;
    push({
      id: 'piston',
      level: crit ? 'crit' : 'warn',
      title: 'Kolben wird heiß',
      observation: `Kolbentemperatur ${f0(s.pistonTemp)} °C (lokale Schmelzgrenze ${f0(melt)} °C)${knocking ? ', der Motor klopft' : ''}${lean ? `, Gemisch mager (λ ${lam.toFixed(2)})` : ''}.`,
      why: knocking
        ? 'Klopfen vervielfacht den Wärmeübergang an den Kolbenboden – das ist hier die Hauptursache.'
        : 'Der Kolbenboden nimmt die Wärme der Verbrennung auf. Hohe Last, mageres Gemisch und hohe Ladungstemperatur heizen ihn auf; er reagiert mit Sekunden bis Minuten Verzögerung.',
      knobs: [
        knocking ? sparkKnob('Klopfen beseitigen: Zündung im Volllastbereich zurück.') : null,
        lambdaKnob(`Volllast-Lambda auf ${boosted ? '0,78–0,82' : '0,85–0,88'} (Kraftstoff kühlt).`),
        boostKnob('Bei hoher Drehzahl/Last 10–20 kPa weniger Ladedruck.'),
        boosted ? { label: 'Ladeluft kühler', detail: 'Ladeluftkühler mit höherer Effektivität.', target: { kind: 'engine', place: 'Motor-Builder → Aufladung → Ladeluftkühler' } } : null,
      ],
      topic: 'kolben',
    });
  }

  /* ---- exhaust gas / turbine inlet / exhaust valve ---- */
  const tTurb = s.tTurbineIn;
  const egt = boosted && fin(tTurb) ? tTurb : s.egt;
  const vmax = C(cfg.limits.exhaustValveMaxTemp);
  const valveHot = fin(s.valveTemp) && s.valveTemp > vmax - 20;
  // turbine inlet: production limit ≈ 980–1050 °C; manifold of NA engines ≈ 930–990 °C
  const egtWarn = boosted && fin(tTurb) ? 1000 : 930;
  const egtCrit = boosted && fin(tTurb) ? 1080 : 990;
  if ((fin(egt) && egt > egtWarn) || valveHot) {
    const crit = (fin(egt) && egt > egtCrit) || (fin(s.valveTemp) && s.valveTemp > vmax);
    const cause = sparkLate ? 'späte Zündung' : lean ? 'mageres Gemisch' : knocking ? 'Klopfrücknahme (spätere Zündung)' : 'hohe Last bei hoher Drehzahl';
    push({
      id: 'egt',
      level: crit ? 'crit' : 'warn',
      title: !(fin(egt) && egt > egtWarn) ? 'Auslassventil heiß' : boosted ? 'Abgastemperatur vor Turbine zu hoch' : 'Abgastemperatur zu hoch',
      observation: `${boosted ? 'Vor Turbine' : 'Krümmer'} ${fin(egt) ? f0(egt) : '–'} °C, Auslassventil ${fin(s.valveTemp) ? f0(s.valveTemp) : '–'} °C (Grenze ${f0(vmax)} °C); λ ${fin(lam) ? lam.toFixed(2) : '–'}, Zündung ${fin(s.spark) ? s.spark.toFixed(1) : '–'} °v.OT. Wahrscheinliche Ursache: ${cause}.`,
      why: 'Was nicht in Arbeit umgesetzt wird, geht ins Abgas. Spät brennendes Gemisch (späte Zündung, Klopfrücknahme) und mageres Gemisch heben die Abgastemperatur; Kraftstoffüberschuss senkt sie.',
      knobs: [
        lambdaKnob(`Im Volllastbereich fetter: λ ${boosted ? '0,78–0,82' : '0,85–0,88'} (−0,03 je ≈ 25–40 K).`),
        !knocking ? sparkKnob('Wenn Klopfreserve da ist: 1–3 ° früher – frühere Verbrennung, kühleres Abgas.') : sparkKnob('Erst das Klopfen beseitigen, dann kann die Zündung wieder früher.'),
        boostKnob('Oben herum (ab ≈ 5000 1/min) 10–20 kPa weniger.'),
      ],
      topic: 'abgastemperatur',
    });
  }

  /* ---- lean at full load ---- */
  if (lean && !out.some((a) => a.id === 'egt')) {
    push({
      id: 'lean',
      level: fin(mapBar) && mapBar > 1.3 && lam > 0.95 ? 'crit' : 'warn',
      title: 'Gemisch unter Last zu mager',
      observation: `λ ${lam.toFixed(2)} bei ${f0(s.throttle ?? 0)} % Last${fin(s.lambdaTarget) ? ` (Soll ${s.lambdaTarget.toFixed(2)})` : ''}.`,
      why: 'Mageres Gemisch unter Volllast heißt höchste Verbrennungstemperaturen: Klopfen, heiße Kolben und Auslassventile.',
      knobs: [
        ecu && fin(s.lambdaTarget) && Math.abs(lam / s.lambdaTarget - 1) > 0.03
          ? { label: 'Füllung (VE) korrigieren', detail: 'Soll und Ist weichen ab: Die ECU schätzt die Luftmasse falsch – VE-Kennfeld in dieser Zelle anheben (λ_ist/λ_soll).', target: { kind: 'ecuTable', table: 've' } }
          : lambdaKnob(`Lambda-Soll bei Volllast auf ${boosted ? '0,80' : '0,87'}.`),
        fin(s.duty) && s.duty > 85 ? { label: 'Größere Einspritzventile', detail: 'Tastverhältnis am Limit – die Menge reicht nicht.', target: { kind: 'engine', place: 'Seitenmenü → Einspritzanlage (Hardware)' } } : null,
      ],
      topic: 'lambda',
    });
  }

  /* ---- λ deviates from target (calibration error) ---- */
  if (ecu && fin(lam) && fin(s.lambdaTarget) && s.lambdaTarget > 0 && !(fin(s.cut) && s.cut > 0)) {
    const e = lam / s.lambdaTarget - 1;
    if (Math.abs(e) > 0.04 && !out.some((a) => a.id === 'lean')) {
      push({
        id: 'lambda-dev',
        level: Math.abs(e) > 0.1 ? 'warn' : 'info',
        title: e > 0 ? 'Gemisch magerer als Soll' : 'Gemisch fetter als Soll',
        observation: `λ ist ${lam.toFixed(3)}, Soll ${s.lambdaTarget.toFixed(3)} (${e > 0 ? '+' : ''}${(e * 100).toFixed(0)} %) bei ${f0(rpm)} 1/min.`,
        why: 'Die ECU rechnet die Kraftstoffmenge aus ihrer Luftmassen-Schätzung (VE-Kennfeld) und den Einspritzventil-Daten. Weicht λ vom Soll ab, stimmt eins davon nicht – nicht das Lambda-Soll verstellen!',
        knobs: [
          { label: 'VE-Kennfeld korrigieren', detail: `Zelle ${f0(rpm)} 1/min / ${fin(mapBar) ? f0(mapBar * 100) : '–'} kPa mit ${(1 + e).toFixed(3)} multiplizieren (λ_ist/λ_soll) – oder „Kennfeld abfahren“ mit Autotune.`, target: { kind: 'ecuTable', table: 've' } },
          { label: 'Einspritzventil-Daten prüfen', detail: 'Stimmen Durchfluss/Druck in der ECU mit der Hardware überein? Nach Ventiltausch immer beides ändern.', target: { kind: 'ecuSettings', section: 'Einspritzventile' } },
        ],
        topic: 'fuellung',
      });
    }
  }

  /* ---- injector duty ---- */
  if (fin(s.duty) && s.duty > 82) {
    push({
      id: 'duty',
      level: s.duty > 92 ? 'crit' : 'warn',
      title: 'Einspritzventile am Limit',
      observation: `Tastverhältnis ${f0(s.duty)} % bei ${f0(rpm)} 1/min.`,
      why: 'Mehr als ≈ 85 % Einspritzzeit je Arbeitsspiel lässt keine Reserve: Wird mehr Kraftstoff verlangt, als das Ventil liefern kann, magert der Motor unter Volllast ab.',
      knobs: [
        { label: 'Größere Einspritzventile einbauen', detail: `Hardware: Durchfluss z. B. +30–50 % (aktuell ${f0(cfg.injection.injector.flowCcMin)} cm³/min).`, target: { kind: 'engine', place: 'Seitenmenü → Einspritzanlage (Hardware)' } },
        { label: 'ECU-Ventildaten mitziehen', detail: 'Denselben Durchfluss in der ECU eintragen (sonst stimmt λ sofort nicht mehr).', target: { kind: 'ecuSettings', section: 'Einspritzventile' } },
        boostKnob('Oder den Ladedruck begrenzen.'),
      ],
      topic: 'einspritzventile',
    });
  }

  /* ---- boost control ---- */
  if (boosted && ecu && fin(s.map) && fin(s.boostTarget) && highLoad && fin(rpm) && rpm > 2500) {
    const d = s.map - s.boostTarget;
    if (d < -0.15) {
      const wgOpen = fin(s.wgDuty) && s.wgDuty >= 95;
      push({
        id: 'boost-low',
        level: 'info',
        title: 'Ladedruck wird nicht erreicht',
        observation: `Ist ${s.map.toFixed(2)} bar, Soll ${s.boostTarget.toFixed(2)} bar${fin(s.wgDuty) ? `, Wastegate-Tastverhältnis ${f0(s.wgDuty)} %` : ''}${fin(s.turboRpm) ? `, Lader ${f0(s.turboRpm / 1000)}k 1/min` : ''}.`,
        why: wgOpen
          ? 'Das Wastegate ist schon zu: Die Abgasenergie reicht nicht (Lader zu groß für diese Drehzahl oder Lader am Ende). Sollwert an die Möglichkeiten anpassen.'
          : 'Die Vorsteuerung des Wastegates ist zu niedrig oder der Regler zu langsam.',
        knobs: [
          wgOpen ? { label: 'Ladedruck-Soll an den Lader anpassen', detail: 'In diesem Drehzahlbereich so weit senken, dass er erreicht wird.', target: { kind: 'ecuTable', table: 'boostTarget' } } : { label: 'Wastegate-Vorsteuerung erhöhen', detail: 'In der Zeile des Sollwerts +5–10 %.', target: { kind: 'ecuTable', table: 'wgDuty' } },
        ],
        topic: 'ladedruckregelung',
      });
    } else if (d > 0.15) {
      push({
        id: 'boost-high',
        level: d > 0.3 ? 'warn' : 'info',
        title: 'Ladedruck schießt über',
        observation: `Ist ${s.map.toFixed(2)} bar, Soll ${s.boostTarget.toFixed(2)} bar.`,
        why: 'Die Vorsteuerung hält das Wastegate zu lange zu (typisch nach Downpipe oder kleinerem Gegendruck) – der Regler muss abbauen, im Extremfall greift der Überladeschutz.',
        knobs: [
          { label: 'Wastegate-Vorsteuerung senken', detail: 'In der Zeile des Sollwerts −5–10 %.', target: { kind: 'ecuTable', table: 'wgDuty' } },
          { label: 'Regler anpassen', detail: 'kp/kd der Ladedruckregelung.', target: { kind: 'ecuSettings', section: 'Ladedruckregelung' } },
        ],
        topic: 'ladedruckregelung',
      });
    }
  }

  /* ---- turbocharger limits ---- */
  if (boosted && fin(s.turboRpm) && cfg.boost.turbo.maxSpeed > 0 && s.turboRpm > 0.9 * cfg.boost.turbo.maxSpeed) {
    push({
      id: 'turbo-speed',
      level: s.turboRpm > 0.97 * cfg.boost.turbo.maxSpeed ? 'crit' : 'warn',
      title: 'Lader an der Drehzahlgrenze',
      observation: `Laderdrehzahl ${f0(s.turboRpm / 1000)}k von max. ${f0(cfg.boost.turbo.maxSpeed / 1000)}k 1/min.`,
      why: 'Der Verdichter ist für diesen Luftbedarf zu klein: Er muss sehr schnell drehen (Berstgrenze), der Wirkungsgrad fällt, die Ladeluft wird heiß.',
      knobs: [boostKnob('Oben herum Ladedruck reduzieren.'), { label: 'Größerer Lader', detail: 'Größeres Verdichterrad für mehr Luftmasse.', target: { kind: 'engine', place: 'Motor-Builder → Aufladung → Turbolader' } }],
      topic: 'lader',
    });
  }
  if (boosted && fin(s.surgeMargin) && s.surgeMargin < 5 && highLoad) {
    push({
      id: 'surge',
      level: s.surgeMargin < 0 ? 'crit' : 'warn',
      title: 'Verdichter nahe der Pumpgrenze',
      observation: `Pumpgrenzabstand ${s.surgeMargin.toFixed(1)} % bei ${f0(rpm)} 1/min.`,
      why: 'Zu hohes Druckverhältnis bei zu wenig Luftmasse (niedrige Drehzahl, großer Verdichter): Die Strömung reißt ab, der Druck schwingt.',
      knobs: [boostKnob('Bei niedriger Drehzahl Ladedruck zurücknehmen.')],
      topic: 'lader',
    });
  }
  if (boosted && fin(s.iatPost) && s.iatPost > 60 && highLoad) {
    push({
      id: 'iat',
      level: s.iatPost > 75 ? 'warn' : 'info',
      title: 'Ladeluft heiß',
      observation: `Ladeluft nach Kühler ${f0(s.iatPost)} °C${fin(s.iatPre) ? ` (vor Kühler ${f0(s.iatPre)} °C)` : ''}.`,
      why: 'Heiße Ladeluft ist dünner (weniger Füllung) und klopft eher – jedes Grad weniger bringt Zündreserve.',
      knobs: [{ label: 'Größerer Ladeluftkühler', detail: 'Höhere Effektivität, mehr Masse gegen Hitzestau.', target: { kind: 'engine', place: 'Motor-Builder → Aufladung → Ladeluftkühler' } }, ecu ? { label: 'Zündkorrektur Ansaugluft', detail: 'Zündung mit steigender Ladelufttemperatur zurücknehmen.', target: { kind: 'ecuTable', table: 'ignIat' } } : null],
      topic: 'llk',
    });
  }

  /* ---- oil / coolant ---- */
  if (fin(s.oil) && s.oil > 130) {
    push({
      id: 'oil',
      level: s.oil > 145 ? 'crit' : 'warn',
      title: 'Öl zu heiß',
      observation: `Öltemperatur ${f0(s.oil)} °C${fin(s.oilPressure) ? `, Öldruck ${s.oilPressure.toFixed(1)} bar` : ''}.`,
      why: 'Heißes Öl ist dünn: Der Schmierfilm in den Lagern wird kleiner, der Öldruck sinkt – im Dauerlauf fressen die Lager.',
      knobs: [{ label: 'Kühlung verbessern', detail: 'Ölkühler/Kühlung am Prüfstand, oder Last im Dauerlauf reduzieren.', target: { kind: 'dyno', place: 'Prüfstand → Kühlung (Kühlmittel / Öl)' } }],
      topic: 'oel',
    });
  }
  if (fin(s.oilPressure) && fin(rpm) && rpm > 2000 && s.oilPressure < 1.0) {
    push({
      id: 'oil-pressure',
      level: 'crit',
      title: 'Öldruck zu niedrig',
      observation: `Öldruck ${s.oilPressure.toFixed(2)} bar bei ${f0(rpm)} 1/min.`,
      why: 'Unter etwa 1 bar bei Last reicht der Schmierfilm nicht mehr – Lagerschaden droht.',
      knobs: [{ label: 'Öl/Kühlung prüfen', detail: 'Öltemperatur senken, Viskosität, Pumpe und Lagerspiel prüfen.', target: { kind: 'engine', place: 'Motor-Builder → Aufladung → Bauteilgrenzen (Schadensmodell) & Ölkreislauf' } }],
      topic: 'oel',
    });
  }
  if (fin(s.coolant) && s.coolant > 108) {
    push({
      id: 'coolant',
      level: s.coolant > 115 ? 'crit' : 'warn',
      title: 'Kühlmittel zu heiß',
      observation: `Kühlmitteltemperatur ${f0(s.coolant)} °C.`,
      why: 'Die Kühlung führt die Wärme nicht mehr ab – Klopfneigung und Bauteiltemperaturen steigen.',
      knobs: [{ label: 'Kühlleistung erhöhen', detail: 'Prüfstand-Kühlung, oder Last reduzieren.', target: { kind: 'dyno', place: 'Prüfstand → Kühlung (Kühlmittel / Öl)' } }],
      topic: 'oel',
    });
  }

  const rank = { crit: 0, warn: 1, info: 2 } as const;
  return out.sort((a, b) => rank[a.level] - rank[b.level]);
}

/** average the last `n` samples of a logger (smooths cycle-to-cycle noise for the live display) */
export function tailAverage(L: Record<DynoChannel, number[]>, n: number): Sample {
  const len = L.t.length;
  const k0 = Math.max(0, len - n);
  const out: Sample = {};
  for (const key of Object.keys(L) as DynoChannel[]) {
    const a = L[key];
    let sum = 0;
    let c = 0;
    for (let k = k0; k < len; k++) {
      const v = a[k];
      if (Number.isFinite(v)) {
        sum += v;
        c++;
      }
    }
    out[key] = c ? sum / c : NaN;
  }
  // knock retard: worst cylinder value of the window, not the average
  for (const key of ['kr1', 'kr2', 'kr3', 'kr4', 'kr5', 'kr6', 'kr7', 'kr8', 'mapo'] as DynoChannel[]) {
    const a = L[key];
    if (!a) continue;
    let m = -Infinity;
    for (let k = k0; k < len; k++) if (Number.isFinite(a[k])) m = Math.max(m, a[k]);
    out[key] = Number.isFinite(m) ? m : NaN;
  }
  return out;
}

/**
 * Evaluation of a whole run: the advice of every analysed window, merged per rule;
 * the worst occurrence (highest level, first seen) is kept.
 */
export function adviseRun(S: Record<DynoChannel, number[]>, ctx: AdvisorContext, window = 10): Advice[] {
  const len = S.t.length;
  const best = new Map<string, Advice>();
  const rank = { crit: 0, warn: 1, info: 2 } as const;
  for (let k = window; k <= len; k += window) {
    if (S.phase[k - 1] < 1 || S.phase[k - 1] > 2) continue;
    const sub = {} as Record<DynoChannel, number[]>;
    for (const key of Object.keys(S) as DynoChannel[]) sub[key] = S[key].slice(k - window, k);
    for (const a of advise(tailAverage(sub, window), ctx)) {
      const b = best.get(a.id);
      if (!b || rank[a.level] < rank[b.level]) best.set(a.id, a);
    }
  }
  return [...best.values()].sort((a, b) => rank[a.level] - rank[b.level]);
}
