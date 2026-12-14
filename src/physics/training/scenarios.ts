/**
 * Phase 7: training mode – fault-finding scenarios for master technicians.
 *
 * A scenario takes the calibrated standard engine with its base ECU calibration and
 * hides one fault in it: either on the plant side of the wiring harness (sensor,
 * injector, ignition, fuel pressure: ecu/faults.ts) or in the engine itself (cam
 * timing, exhaust, air filter, fuel). The trainee only gets the customer complaint and
 * works with the test bench, the logger and the ECU view like in the workshop. The
 * symptoms are not scripted: they follow from the physics and the ECU's reaction.
 */
import { defaultEngine, type EngineConfig } from '../engine/config';
import { noFaults, type FaultSet } from '../ecu/faults';

export type DiagnosisId =
  | 'clt-sensor'
  | 'map-sensor'
  | 'lambda-sensor'
  | 'injector-clogged'
  | 'fuel-pressure'
  | 'coil-dead'
  | 'timing-belt'
  | 'cat-blocked'
  | 'air-filter'
  | 'wrong-fuel'
  | 'iat-sensor';

/** all diagnoses the trainee can choose from (same list for every scenario) */
export const DIAGNOSES: { id: DiagnosisId; label: string }[] = [
  { id: 'clt-sensor', label: 'Kühlmitteltemperatursensor liefert falschen Wert' },
  { id: 'iat-sensor', label: 'Ansauglufttemperatursensor liefert falschen Wert' },
  { id: 'map-sensor', label: 'Saugrohrdrucksensor (MAP) misst falsch' },
  { id: 'lambda-sensor', label: 'Breitband-Lambdasonde zeigt verschoben an' },
  { id: 'injector-clogged', label: 'Einspritzventil eines Zylinders verstopft' },
  { id: 'fuel-pressure', label: 'Kraftstoffdruck zu niedrig (Pumpe/Druckregler)' },
  { id: 'coil-dead', label: 'Zündspule/Zündkerze eines Zylinders defekt' },
  { id: 'timing-belt', label: 'Steuerzeiten verstellt (Zahnriemen übergesprungen)' },
  { id: 'cat-blocked', label: 'Katalysator verstopft (Abgasgegendruck)' },
  { id: 'air-filter', label: 'Luftfilter zugesetzt' },
  { id: 'wrong-fuel', label: 'Falscher Kraftstoff (zu niedrige Oktanzahl)' },
];

export interface TrainingScenario {
  id: string;
  title: string;
  level: 1 | 2 | 3;
  /** customer complaint as written on the work order */
  complaint: string;
  /** suggested first test on the bench */
  firstStep: string;
  /** hints, revealed one by one (each costs points) */
  hints: string[];
  answer: DiagnosisId;
  /** explanation after solving: cause → physics → symptom */
  explanation: string;
  /** engine with the mechanical fault */
  engine: () => EngineConfig;
  /** hidden plant-side faults */
  faults: () => FaultSet;
}

/**
 * Cam timing error of one tooth on the belt: cam sprocket with 48 teeth →
 * 360°/48 = 7.5° camshaft = 15 °KW (the camshaft turns at half crank speed).
 */
export const ONE_TOOTH_DEG = 15;

const healthy = () => defaultEngine();

export const SCENARIOS: TrainingScenario[] = [
  {
    id: 'kalt-fett',
    title: 'Hoher Verbrauch, rußiges Endrohr',
    level: 1,
    complaint: 'Motor läuft warm, verbraucht aber deutlich mehr als früher, Endrohr schwarz. Leerlauf etwas unruhig, sonst keine Auffälligkeiten.',
    firstStep: 'Stufentest mit ECU, Teillast; im Logger λ, Kühlmitteltemperatur (Ist) und die Warmlauf-Korrektur der ECU („Warum?“) vergleichen.',
    hints: [
      'Vergleiche die Kühlmitteltemperatur, mit der die ECU rechnet, mit der tatsächlichen Temperatur im Thermik-Modell.',
      'Die Warmlaufanreicherung ist aktiv, obwohl der Motor betriebswarm ist.',
    ],
    answer: 'clt-sensor',
    explanation:
      'Der Kühlmittelsensor meldet 40 K zu wenig. Die ECU hält den Motor für kalt und gibt Warmlauf- und Wandfilm-Anreicherung. Im geschlossenen Regelkreis zieht die λ-Regelung (STFT/LTFT) dagegen, außerhalb davon (Volllast, Beschleunigung) läuft der Motor zu fett: Verbrauch steigt, Ruß. Prüfung in der Werkstatt: Sensorwert im Datenstrom mit einem Kontaktthermometer am Thermostatgehäuse vergleichen.',
    engine: healthy,
    faults: () => ({ ...noFaults(), cltOffset: -40 }),
  },
  {
    id: 'map-drift',
    title: 'Leistungsmangel und Klingeln unter Last',
    level: 2,
    complaint: 'Seit kurzem zieht der Motor oben heraus schlechter, bei Volllast hört man manchmal ein Klingeln. Fehlerspeicher leer.',
    firstStep: 'Volllast-Hochlauf mit ECU; λ-Ist mit λ-Soll vergleichen und den Saugrohrdruck der ECU mit dem Prüfstandswert (Sammlerdruck) vergleichen.',
    hints: ['Das Gemisch ist bei Volllast magerer als im λ-Sollkennfeld.', 'Vergleiche den MAP-Wert, den die ECU sieht, mit dem physikalischen Sammlerdruck.'],
    answer: 'map-sensor',
    explanation:
      'Der Saugrohrdrucksensor misst 12 % zu wenig. Bei Speed-Density rechnet die ECU die Luftmasse aus dem MAP-Wert – sie unterschätzt die Luft und spritzt zu wenig ein. Die λ-Regelung gleicht im Teillastbereich aus (STFT/LTFT positiv), bei Volllast-Anreicherung ist sie aus: Gemisch mager → heißere Verbrennung, Klopfen, Klopfregelung nimmt Zündung zurück → weniger Leistung.',
    engine: healthy,
    faults: () => ({ ...noFaults(), mapGain: 0.88 }),
  },
  {
    id: 'sonde',
    title: 'Verbrauch hoch, λ laut Datenstrom perfekt',
    level: 2,
    complaint: 'Kunde klagt über hohen Verbrauch. Im Datenstrom steht λ immer schön auf 1,00. Abgasuntersuchung: CO zu hoch.',
    firstStep: 'Stufentest Teillast mit Regelung; λ-Sonde (ECU) mit dem λ der Zylinder (Atombilanz, Motormodell) vergleichen; Kraftstoffverbrauch b_e ansehen.',
    hints: ['Die ECU sieht λ = 1, der Motor verbrennt aber etwas anderes.', 'STFT/LTFT sind negativ – die ECU nimmt Kraftstoff weg … oder legt sie dazu?'],
    answer: 'lambda-sensor',
    explanation:
      'Die Breitbandsonde zeigt um 0,08 zu mager an. Die λ-Regelung regelt die Anzeige auf 1,00 und fettet dafür das echte Gemisch auf λ ≈ 0,92 an: Verbrauch und CO steigen, obwohl der Datenstrom „perfekt“ aussieht. Prüfung: Abgastester (4-Gas, λ nach Brettschneider) gegen den Sondenwert.',
    engine: healthy,
    faults: () => ({ ...noFaults(), lambdaOffset: 0.08 }),
  },
  {
    id: 'einspritzventil',
    title: 'Ruckeln, ein Zylinder heiß',
    level: 2,
    complaint: 'Motor ruckelt leicht unter Last, Leistung etwas schwächer. Am Krümmer ist ein Rohr heller angelaufen.',
    firstStep: 'Stufentest Volllast; zylinderindividuelle Werte (Klopfrücknahme je Zylinder, Kolbentemperatur) und λ ansehen.',
    hints: ['Ein Zylinder klopft früher und läuft heißer als die anderen.', 'Das Gesamt-λ ist nur leicht mager – ein Zylinder deutlich, die anderen gar nicht.'],
    answer: 'injector-clogged',
    explanation:
      'Das Einspritzventil von Zylinder 3 liefert nur 75 % der Menge. Dieser Zylinder läuft mager (λ ≈ 1,2 bei Volllast-Soll 0,9): heißere Verbrennung, Klopfen, höhere Abgastemperatur im Primärrohr. Die Breitbandsonde im Sammler mittelt über alle Zylinder und sieht nur eine kleine Abweichung – die λ-Regelung fettet alle Zylinder an. Prüfung: Mengenvergleich der Einspritzventile (Ausliterprüfung) oder Abgastemperatur je Primärrohr.',
    engine: healthy,
    faults: () => ({ ...noFaults(), injectorGain: [1, 1, 0.75, 1] }),
  },
  {
    id: 'kraftstoffdruck',
    title: 'Leistungsverlust bei Volllast',
    level: 1,
    complaint: 'Im Teillastbereich alles normal. Bei Volllast fehlt Leistung, über 5000 1/min „wird er zäh“.',
    firstStep: 'Volllast-Hochlauf mit ECU; λ-Soll gegen λ-Ist über der Drehzahl und die Langzeitadaption (LTFT) ansehen.',
    hints: ['Alle Zylinder sind gleichmäßig mager.', 'Die Adaption hat im ganzen Kennfeld positiv gelernt.'],
    answer: 'fuel-pressure',
    explanation:
      'Der Kraftstoffdruck liegt bei 70 % des Sollwerts (Pumpe schwach, Filter zu, Druckregler defekt). Der Durchfluss der Einspritzventile geht mit √Δp – alle Zylinder bekommen ≈ 16 % zu wenig. Teillast regelt die λ-Regelung weg (LTFT ≈ +16 %), bei Volllast-Anreicherung fehlt die Menge: mager, heiß, Klopfrücknahme, Leistungsverlust. Prüfung: Kraftstoffdruck und Fördermenge mit Manometer/Messbecher.',
    engine: healthy,
    faults: () => ({ ...noFaults(), fuelPressureGain: 0.7 }),
  },
  {
    id: 'zuendspule',
    title: 'Motor läuft auf drei Töpfen',
    level: 1,
    complaint: 'Motor schüttelt stark, Motorkontrollleuchte blinkt, deutlicher Leistungsverlust.',
    firstStep: 'Stufentest bei mittlerer Drehzahl; Drehmoment, Drehungleichförmigkeit und Aussetzer ansehen.',
    hints: ['Das Drehmoment fehlt etwa zu einem Viertel.', 'Die ECU gibt den Zündbefehl für alle Zylinder – kommt er auch an?'],
    answer: 'coil-dead',
    explanation:
      'Die Zündspule von Zylinder 2 ist defekt: dieser Zylinder zündet nie. Er komprimiert und expandiert nur (Schleppverluste), der Kraftstoff geht unverbrannt in den Auspuff – der Katalysator würde dabei überhitzen. Moment ≈ −25 % plus Schleppverlust, starke Drehungleichförmigkeit. Prüfung: Zündbild/Zündspulen-Tausch auf einen anderen Zylinder, Aussetzerzähler.',
    engine: healthy,
    faults: () => ({ ...noFaults(), deadCoils: [1] }),
  },
  {
    id: 'zahnriemen',
    title: 'Nach Zahnriemenwechsel: kein Durchzug unten',
    level: 3,
    complaint: 'Nach dem Zahnriemenwechsel in einer anderen Werkstatt: Motor springt an, hat aber im unteren und mittleren Drehzahlbereich keinen Durchzug.',
    firstStep: 'Volllast-Hochlauf ohne ECU-Eingriffe vergleichen mit dem Standardmotor; im Motor-Builder die Steuerzeiten ansehen.',
    hints: ['Füllung (Liefergrad) ist unten deutlich schlechter als beim Standardmotor.', 'Vergleiche die Nockenspreizungen mit den Sollwerten.'],
    answer: 'timing-belt',
    explanation:
      'Beide Nockenwellen stehen einen Zahn zu spät (48-Zahn-Nockenrad: 7,5° Nocke = 15 °KW). Das Einlassventil schließt später: bei niedriger Drehzahl schiebt der Kolben Frischladung in das Saugrohr zurück, die Füllung sinkt; oben herum kann es sogar etwas besser werden. Auch Verdichtungsenddruck und Leerlaufqualität leiden. Prüfung: Steuerzeiten mit Arretierwerkzeug, Nockenwellen-Phasenlage im Datenstrom.',
    engine: () => {
      const e = defaultEngine();
      e.intakeValve.cam.centerline += ONE_TOOTH_DEG;
      e.exhaustValve.cam.centerline -= ONE_TOOTH_DEG;
      e.valvetrain.vva.intakeHigh.centerline += ONE_TOOTH_DEG;
      e.valvetrain.vva.exhaustHigh.centerline -= ONE_TOOTH_DEG;
      return e;
    },
    faults: noFaults,
  },
  {
    id: 'kat',
    title: 'Oben heraus keine Leistung, Krümmer glüht',
    level: 2,
    complaint: 'Bis 4000 1/min normal, darüber kommt nichts mehr. Nach einer Vollgasfahrt glüht der Krümmer.',
    firstStep: 'Volllast-Hochlauf; Abgasgegendruck (Krümmerdruck), Abgastemperatur und Ladungswechselverluste p_mL mit dem Standardmotor vergleichen.',
    hints: ['Der Abgasgegendruck steigt mit der Drehzahl stark an.', 'Das Restgas im Zylinder ist bei hoher Drehzahl erhöht.'],
    answer: 'cat-blocked',
    explanation:
      'Der Katalysator ist teilweise verstopft (Verlustbeiwert ×25, z. B. geschmolzener Monolith nach Aussetzern). Der Druckverlust steigt mit dem Quadrat des Volumenstroms: bei niedriger Drehzahl kaum spürbar, oben steigt der Abgasgegendruck stark. Ladungswechselarbeit und Restgas nehmen zu, die Füllung sinkt, die Abgastemperatur steigt. Prüfung: Abgasgegendruck vor Kat (Sondengewinde) messen.',
    engine: () => {
      const e = defaultEngine();
      e.exhaust.catZeta *= 25;
      return e;
    },
    faults: noFaults,
  },
  {
    id: 'luftfilter',
    title: 'Leistung fehlt, Verbrauch normal',
    level: 1,
    complaint: 'Fahrzeug aus dem Staubeinsatz (Baustelle). Leistung fehlt spürbar, sonst unauffällig.',
    firstStep: 'Volllast-Hochlauf; Saugrohrdruck bei Volllast mit dem Umgebungsdruck vergleichen.',
    hints: ['Der Sammlerdruck liegt bei Volllast deutlich unter dem Umgebungsdruck.', 'Der Druckverlust entsteht vor der Drosselklappe.'],
    answer: 'air-filter',
    explanation:
      'Der Luftfilter ist stark zugesetzt (Verlustbeiwert ×40). Der Druckverlust wächst mit dem Quadrat des Luftdurchsatzes: bei 3000 1/min fehlen ≈ 3 kPa, bei 6000 1/min ≈ 16 kPa vor der Drosselklappe. Bei Volllast arbeitet der Motor dadurch wie angedrosselt: weniger Luft, weniger Moment, die λ-Regelung hält das Gemisch richtig (Speed-Density misst den niedrigeren Saugrohrdruck). Prüfung: Unterdruck im Ansaugtrakt vor der Drosselklappe, Sichtprüfung.',
    engine: () => {
      const e = defaultEngine();
      e.intake.filterZeta *= 40;
      return e;
    },
    faults: noFaults,
  },
  {
    id: 'kraftstoff',
    title: 'Klingeln nach dem Tanken',
    level: 1,
    complaint: 'Seit dem letzten Tanken im Ausland klingelt der Motor beim Beschleunigen, Leistung etwas schwächer.',
    firstStep: 'Volllast-Hochlauf mit ECU; Klopfrücknahme je Zylinder und Zündwinkel ansehen.',
    hints: ['Die Klopfregelung nimmt in allen Zylindern Zündung zurück.', 'Die Abstimmung ist für eine höhere Oktanzahl gemacht.'],
    answer: 'wrong-fuel',
    explanation:
      'Getankt wurde Super 95 statt Super Plus 98. Die niedrigere Oktanzahl verkürzt den Zündverzug im Endgas (Douaud-Eyzat): der Motor klopft bei den Zündwinkeln der Abstimmung. Die Klopfregelung nimmt Zündung zurück – weniger Moment, höhere Abgastemperatur. Abhilfe: richtigen Kraftstoff tanken; Klopfsensor und Regelung funktionieren.',
    engine: () => {
      const e = defaultEngine();
      e.fuelId = 'super95';
      return e;
    },
    faults: noFaults,
  },
];

export function scenarioById(id: string): TrainingScenario | undefined {
  return SCENARIOS.find((s) => s.id === id);
}

/** scoring: 100 points, −25 per wrong diagnosis, −10 per hint; at least 0 */
export function score(wrongAttempts: number, hintsUsed: number): number {
  return Math.max(0, 100 - 25 * wrongAttempts - 10 * hintsUsed);
}
