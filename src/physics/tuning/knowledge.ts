/**
 * Tuning knowledge base: what each adjustment does, physically, and where it is set
 * in MotorSim. Used by the live advisor ("Mehr dazu") and by the tuning course.
 */

export type TopicId =
  | 'zuendung'
  | 'klopfen'
  | 'lambda'
  | 'fuellung'
  | 'einspritzventile'
  | 'ladedruck'
  | 'ladedruckregelung'
  | 'lader'
  | 'downpipe'
  | 'llk'
  | 'spuelung'
  | 'abgastemperatur'
  | 'kolben'
  | 'oel';

export interface Topic {
  id: TopicId;
  title: string;
  /** one sentence */
  short: string;
  /** paragraphs */
  body: string[];
  /** where to adjust it in MotorSim */
  where: string[];
  /** typical values / rules of thumb */
  rules?: string[];
}

export const TOPICS: Topic[] = [
  {
    id: 'zuendung',
    title: 'Zündwinkel',
    short: 'Wann die Verbrennung startet – bestimmt Moment, Klopfneigung, Abgas- und Bauteiltemperatur.',
    body: [
      'Das Gemisch braucht nach dem Zündfunken rund 40–60 °KW, bis es verbrannt ist. Der Zündwinkel wird so gelegt, dass der Schwerpunkt der Verbrennung (50 % umgesetzt, „MFB50“) bei etwa 8–10 °KW nach OT liegt. Dann ist das Moment am größten: Das ist der MBT-Zündwinkel (Minimum advance for Best Torque).',
      'Früher als MBT: Der Druck steigt schon während der Verdichtung, die Spitzendrücke und Temperaturen im Endgas steigen – der Motor klopft eher, Kolben und Kopfdichtung werden stärker belastet, das Moment sinkt wieder.',
      'Später als MBT: Die Verbrennung läuft in die Expansion hinein. Das Moment sinkt, die Wärme geht nicht in Arbeit, sondern ins Abgas: Die Abgastemperatur und die Temperatur vor der Turbine steigen deutlich, das Auslassventil wird heißer. Später Zündwinkel kühlt also nicht den Motor, er verschiebt die Wärme in den Abgastrakt.',
      'Bei Aufladung und hoher Last begrenzt fast immer das Klopfen den Zündwinkel, nicht MBT. Ziel ist dann: so früh wie möglich, aber mit Klopfreserve (typisch 1–3 ° Abstand zur Klopfgrenze).',
    ],
    where: ['ECU & Kennfelder → Zündung → „Zündwinkel Basis“ (Drehzahl × Last)', 'Korrekturen: „Zündkorrektur Ansaugluft“, „Zündkorrektur Kühlmittel“', 'Ohne ECU: Prüfstand → Zündkennlinie (Volllast)'],
    rules: ['Volllast-Saugmotor 98 ROZ: 25–35 °v.OT im Drehmomentbereich', 'Turbo bei 1 bar Ladedruck: 10–20 °v.OT', 'Je 1 ° später: Abgastemperatur grob +10–15 K, Moment −1 … −2 % (nahe MBT weniger)'],
  },
  {
    id: 'klopfen',
    title: 'Klopfen',
    short: 'Selbstzündung des Endgases vor der Flammenfront – Druckwellen zerstören Kolben, Ringstege und Kopfdichtung.',
    body: [
      'Vor der Flammenfront wird das noch unverbrannte Gemisch (Endgas) verdichtet und erhitzt. Erreicht es seine Zündverzugszeit, bevor die Flamme es erreicht, zündet es selbst: Klopfen. Der Druck schwingt dann mit mehreren Kilohertz, die Wärmeübertragung an den Kolben steigt stark.',
      'Mehr Klopfen durch: früheren Zündwinkel, höheren Ladedruck, heißere Ladeluft (Ladeluftkühler!), mehr heißes Restgas (Abgasgegendruck, Überschneidung), mageres Gemisch, niedrigere Oktanzahl, heißen Motor.',
      'Weniger Klopfen durch: Zündung später, kühlere Ladeluft, fetteres Gemisch (Verdampfungskühlung), weniger Gegendruck (Downpipe), höhere Oktanzahl, niedrigeren Ladedruck.',
      'Die Klopfregelung der ECU nimmt die Zündung des klopfenden Zylinders schrittweise zurück. Das schützt, kostet aber Leistung und erhöht die Abgastemperatur. Eine gute Abstimmung braucht die Klopfregelung im Normalbetrieb nicht.',
    ],
    where: ['ECU & Kennfelder → Zündwinkel Basis (an der Klopfgrenze zurücknehmen)', 'ECU & Kennfelder → Einstellungen → Klopfregelung (Schwelle, Schritt, max. Rücknahme)', 'Seitenmenü → Kraftstoff (Oktanzahl)', 'Prüfstand-Instrumente: Klopfrücknahme je Zylinder, MAPO'],
  },
  {
    id: 'lambda',
    title: 'Lambda (Gemisch)',
    short: 'Luftverhältnis – λ 1 für den Katalysator, fetter bei Volllast für Leistung und Bauteilschutz.',
    body: [
      'λ = 1 ist stöchiometrisch: genau so viel Luft, wie der Kraftstoff zum Verbrennen braucht. Im Teillastbereich fährt man λ = 1 (Dreiwegekatalysator).',
      'Die größte Leistung liegt bei λ ≈ 0,85–0,90: etwas Kraftstoffüberschuss nutzt die ganze Luft aus und die Flamme brennt schneller.',
      'Noch fetter (λ 0,75–0,82) kostet etwas Leistung, kühlt aber: Der überschüssige Kraftstoff verdampft und senkt die Ladungstemperatur, die Verbrennungstemperatur und damit Klopfneigung, Kolben- und Abgastemperatur. Das ist der klassische Bauteilschutz bei Turbomotoren (Anfettung bei hoher Last).',
      'Mager unter Volllast (λ > 0,95 bei Ladedruck) ist gefährlich: höchste Verbrennungstemperaturen, Klopfen, Kolben und Auslassventile verbrennen.',
    ],
    where: ['ECU & Kennfelder → Kraftstoff → „Lambda-Soll“ (Drehzahl × Last)', 'Stimmt das gemessene λ nicht mit dem Soll überein: Füllung (VE) oder Einspritzventil-Daten korrigieren, nicht das Lambda-Soll!'],
    rules: ['Saugmotor Volllast: λ 0,86–0,90', 'Turbo 1 bar: λ 0,80–0,85, 1,5 bar und mehr: λ 0,76–0,80', 'Teillast: λ 1,00'],
  },
  {
    id: 'fuellung',
    title: 'Füllung / VE-Kennfeld',
    short: 'Wie viel Luft die ECU im Zylinder vermutet – daraus rechnet sie die Kraftstoffmenge.',
    body: [
      'Bei Speed-Density schätzt die ECU die Luftmasse aus Saugrohrdruck, Temperatur und dem volumetrischen Wirkungsgrad (VE) aus dem Kennfeld. Stimmt das VE nicht, stimmt das Gemisch nicht – egal was im Lambda-Soll steht.',
      'Hardware-Änderungen (Nockenwelle, Krümmer, Downpipe, Ladeluftkühler, Lader) ändern die echte Füllung. Danach muss das VE-Kennfeld nachgezogen werden: im Prüfstand „Kennfeld abfahren“ mit Autotune oder mit der Langzeitadaption (LTFT) im Teillastbereich.',
      'Die Lambdaregelung (STFT/LTFT) gleicht nur im Teillastbereich aus. Unter Volllast fährt die ECU gesteuert – dort muss das Kennfeld stimmen.',
    ],
    where: ['ECU & Kennfelder → Füllung VE', 'Prüfstand → Prüfmodus „Kennfeld abfahren“ → Autotune', 'ECU-Ansicht → „LTFT übernehmen“'],
  },
  {
    id: 'einspritzventile',
    title: 'Einspritzventile',
    short: 'Durchfluss, Kraftstoffdruck und Totzeit – das Limit für mehr Leistung.',
    body: [
      'Mehr Leistung braucht mehr Kraftstoff. Das Einspritzventil kann je Arbeitsspiel nur in der verfügbaren Zeit einspritzen: Bei 6000 1/min dauern zwei Umdrehungen 20 ms. Das Tastverhältnis (Einspritzzeit / Zeit je Arbeitsspiel) sollte unter 80–85 % bleiben, sonst reicht die Menge nicht und das Gemisch wird mager.',
      'Abhilfe: größere Ventile oder höherer Kraftstoffdruck (Durchfluss ∝ √Druck). Wichtig: Die ECU muss die neuen Ventildaten kennen (Durchfluss, Druck, Totzeit), sonst stimmt das Gemisch sofort nicht mehr.',
      'In MotorSim sind Hardware und ECU-Daten getrennt: Seitenmenü → Einspritzanlage (Hardware) ist das echte Ventil, ECU & Kennfelder → Einstellungen → Einspritzventile ist das, was die ECU glaubt.',
    ],
    where: ['Seitenmenü → Einspritzanlage (Hardware): das echte Ventil', 'ECU & Kennfelder → Einstellungen → Einspritzventile: was die ECU glaubt (Durchfluss, Druck)', 'ECU & Kennfelder → Totzeit-Kennlinie'],
    rules: ['Tastverhältnis < 85 %', 'Bedarf grob: Leistung [kW] × 4,5–5 cm³/min ÷ Zylinderzahl (Turbo, λ 0,8, 85 % Tastverhältnis)'],
  },
  {
    id: 'ladedruck',
    title: 'Ladedruck',
    short: 'Mehr Druck = mehr Luft = mehr Moment – begrenzt durch Klopfen, Lader, Temperatur und Bauteile.',
    body: [
      'Das Moment steigt etwa proportional zur Luftmasse im Zylinder. Mehr Ladedruck bringt mehr Luft, aber: Die Ladeluft wird heißer (Verdichterwirkungsgrad), der Motor klopft eher, Spitzendruck und Kolbentemperatur steigen, der Abgasgegendruck vor der Turbine steigt mit.',
      'Für eine Ladedruckerhöhung müssen deshalb immer mitgezogen werden: Zündwinkel (zurücknehmen, wo es klopft), Lambda-Soll (anfetten), Einspritzmenge (Tastverhältnis prüfen) und die Vorsteuerung des Wastegates.',
      'Bei hohen Drehzahlen begrenzt der Lader (Drehzahl, Wirkungsgrad, Stopfgrenze) und der Abgasgegendruck: Dort den Ladedruck eher etwas absenken (das kostet wenig und spart viel Temperatur).',
    ],
    where: ['ECU & Kennfelder → Aufladung → „Ladedruck-Soll“ (Drehzahl × Pedal)', 'ECU & Kennfelder → Einstellungen → Ladedruckregelung (PID, Überladeschutz)'],
  },
  {
    id: 'ladedruckregelung',
    title: 'Ladedruckregelung (Wastegate)',
    short: 'Vorsteuerung + PID: Das Taktventil hält das Wastegate zu, bis der Sollwert erreicht ist.',
    body: [
      'Das Wastegate leitet Abgas an der Turbine vorbei. Die Dose öffnet es bei ihrem Federdruck; das Taktventil der ECU entlüftet die Dose, damit sie später öffnet. 100 % Tastverhältnis = Wastegate bleibt zu, 0 % = es öffnet schon beim Federdruck.',
      'Die Vorsteuerung („Wastegate-Tastverhältnis“) liefert den Grundwert für jeden Sollwert, der PID-Regler korrigiert den Rest. Ist die Vorsteuerung zu niedrig, kommt der Ladedruck spät; ist sie zu hoch, schießt der Druck über (Überladeschutz schneidet dann den Kraftstoff ab).',
      'Weniger Abgasgegendruck nach der Turbine (Downpipe) oder ein größerer Lader ändern die nötige Vorsteuerung: Mit Downpipe treibt dieselbe Abgasmenge die Turbine stärker an – der Lader spricht früher an und braucht weniger Tastverhältnis.',
    ],
    where: ['ECU & Kennfelder → Aufladung → „Wastegate-Tastverhältnis (Vorsteuerung)“', 'ECU & Kennfelder → Einstellungen → Ladedruckregelung (kp, ki, kd, Überladeschutz)', 'Motor-Builder → Aufladung → Wastegate (Federdruck, Durchmesser)'],
  },
  {
    id: 'lader',
    title: 'Größerer Lader',
    short: 'Mehr Luft oben heraus – dafür späteres Ansprechen und neue Grenzen (Pumpen, Drehzahl).',
    body: [
      'Ein größeres Verdichterrad fördert bei gleichem Druckverhältnis mehr Luftmasse mit besserem Wirkungsgrad – die Ladeluft bleibt kühler, oben herum ist viel mehr Leistung möglich.',
      'Dafür braucht der größere Rotor mehr Abgasenergie und ist träger: Der Ladedruck kommt bei höherer Drehzahl (Turboloch). Eine größere Turbine senkt den Abgasgegendruck (gut für Klopfen und Restgas), spricht aber noch später an.',
      'Bei niedriger Drehzahl und hohem Druck kann der große Verdichter in die Pumpgrenze laufen (Strömungsabriss, Druckschwingung): Ladedruck unten zurücknehmen.',
      'Nach dem Laderwechsel: Ladedruck-Soll neu, Wastegate-Vorsteuerung neu, VE-Kennfeld nachziehen, Einspritzventile prüfen (meist größer nötig), Zündung an der Klopfgrenze neu abstimmen.',
    ],
    where: ['Motor-Builder → Aufladung → Turbolader (Verdichterrad, Turbine) und Verdichterkennfeld', 'Prüfstand-Instrumente: Turbodrehzahl, Pumpgrenzabstand, Druck vor Turbine'],
  },
  {
    id: 'downpipe',
    title: 'Downpipe / Abgasanlage',
    short: 'Weniger Gegendruck nach der Turbine – Lader spricht früher an, weniger Restgas, mehr Zündung möglich.',
    body: [
      'Die Turbine arbeitet mit dem Druckverhältnis zwischen Turbineneintritt und -austritt. Ein größerer Downpipe-Querschnitt und ein Sport- oder Rennkat senken den Druck nach der Turbine. Mit demselben Abgasstrom erzeugt die Turbine mehr Leistung: Der Ladedruck kommt früher, das Wastegate muss mehr öffnen.',
      'Gleichzeitig sinkt der Druck vor der Turbine (Abgaskrümmer) bei gleichem Ladedruck. Weniger Abgasgegendruck heißt weniger Ausschiebearbeit und weniger heißes Restgas im Zylinder: Das Gemisch ist kühler, der Motor klopft weniger. Dadurch verträgt er etwas mehr Zündwinkel (häufig 1–3 °).',
      'Was anzupassen ist: Wastegate-Vorsteuerung (sonst Überschwingen des Ladedrucks), Zündwinkel an der Klopfgrenze nachschieben, VE-Kennfeld (die Füllung steigt leicht).',
    ],
    where: ['Seitenmenü → Abgasanlage (1D-Rohre) → Hosenrohr Ø (Downpipe), Kat-Verlustbeiwert ζ', 'Prüfstand: Abgasgegendruck, Druck vor Turbine, Klopfrücknahme vergleichen'],
  },
  {
    id: 'llk',
    title: 'Ladeluftkühler',
    short: 'Kühlere Ladeluft = dichter (mehr Luft) und weniger Klopfen – ein größerer Kühler hat aber mehr Volumen.',
    body: [
      'Der Verdichter erwärmt die Luft (bei 1 bar Ladedruck auf etwa 100–130 °C). Der Ladeluftkühler senkt sie auf 10–30 K über Umgebung. Jedes Grad kühler: etwa 0,3 % mehr Luftmasse und spürbar mehr Klopfreserve – also mehr Zündwinkel möglich.',
      'Ein größerer Kühler hat eine höhere Effektivität und meist weniger Druckverlust, hält die Temperatur bei Dauerlast länger (mehr Masse, weniger Hitzestau). Sein größeres Luftvolumen muss aber erst gefüllt werden: Der Ladedruck baut sich etwas langsamer auf.',
      'Was anzupassen ist: VE-Kennfeld (mehr Füllung), Zündwinkel (kann früher), Ladedruckregelung (mehr Volumen ändert die Regelstrecke).',
    ],
    where: ['Motor-Builder → Aufladung → Ladeluftkühler & Schubumluft (Effektivität, Druckverlust, Volumen, Masse)', 'Prüfstand: Ladelufttemperatur vor/nach LLK, LLK-Netz-Temperatur'],
  },
  {
    id: 'spuelung',
    title: 'Spülung (Scavenging)',
    short: 'Bei Ventilüberschneidung drückt der Ladedruck das Restgas in den Auspuff – mehr Füllung unten herum.',
    body: [
      'Während Ein- und Auslassventil gleichzeitig offen sind (Überschneidung um den Ladungswechsel-OT), entscheidet das Druckgefälle Saugrohr → Krümmer, wohin das Gas strömt.',
      'Ist der Ladedruck höher als der Abgasdruck (typisch beim Turbo unterhalb von 3000 1/min, besonders mit Twin-Scroll), strömt Frischluft durch den Brennraum und spült das heiße Restgas aus: mehr Füllung, kühlere Ladung, weniger Klopfen, und der zusätzliche Massenstrom treibt die Turbine – der Lader spricht früher an.',
      'Ist der Abgasdruck höher (hohe Drehzahl, kleine Turbine, viel Gegendruck), drückt Abgas zurück ins Saugrohr: viel Restgas, Klopfen, Leistung weg. Dann wenig Überschneidung.',
      'Die Stellschraube ist die Nockenwellenverstellung: Einlass früh = mehr Überschneidung. Gespülte Luft taucht in λ auf (die Sonde sieht Sauerstoff) – mit Direkteinspritzung wird erst nach dem Spülen eingespritzt.',
    ],
    where: ['ECU & Kennfelder → Nockenwellen → „Einlassnocken-Verstellung“ (unten herum bei Volllast früh)', 'Seitenmenü → Einlass-/Auslassventile & Nocken (Steuerzeiten), Motor-Builder → Ventiltrieb (Versteller)', 'Prüfstand: Saugrohrdruck vs. Abgasgegendruck vergleichen'],
  },
  {
    id: 'abgastemperatur',
    title: 'Abgastemperatur',
    short: 'Zu heiß vor der Turbine: Zündung zu spät, Gemisch zu mager oder zu viel Ladedruck oben.',
    body: [
      'Turbinen sind meist bis etwa 950–1050 °C Eintrittstemperatur zugelassen, Auslassventile bis ca. 850–900 °C Tellertemperatur.',
      'Ursachen hoher Abgastemperatur: späte Zündung (Klopfrücknahme oder zu spät abgestimmt), mageres Gemisch (λ nahe 1 bei Volllast), hohe Last bei hoher Drehzahl, hoher Gegendruck.',
      'Stellschrauben: Gemisch anfetten (λ 0,78–0,82 – der Kraftstoff kühlt), Zündung früher (nur mit Klopfreserve!), Ladedruck oben herum etwas zurück, Klopfursache beseitigen (Ladeluft kühler).',
    ],
    where: ['ECU → Lambda-Soll (hohe Last anfetten)', 'ECU → Zündwinkel Basis (früher, wenn Klopfreserve)', 'ECU → Ladedruck-Soll (oben zurück)'],
  },
  {
    id: 'kolben',
    title: 'Kolbentemperatur',
    short: 'Der Kolbenboden ist das empfindlichste Bauteil – Klopfen und mageres Gemisch sind die Hauptursachen.',
    body: [
      'Aluminiumkolben verlieren über etwa 300–350 °C deutlich an Festigkeit, ab etwa 500 °C beginnt der Boden lokal zu schmelzen. Die Temperatur folgt dem Wärmestrom aus dem Brennraum mit einer Zeitkonstante von Sekunden bis Minuten – deshalb ist sie ein typischer Dauerlauf-Wert.',
      'Klopfen vervielfacht den Wärmeübergang an der Kolbenoberfläche (die Druckwellen zerstören die Grenzschicht). Mageres Gemisch und hohe Last erhöhen die Gastemperatur.',
      'Stellschrauben: Klopfen beseitigen (Zündung zurück, Ladeluft kühler, Oktanzahl), Gemisch anfetten, Ladedruck reduzieren, Öl- und Kühlmitteltemperatur im Griff halten (Kolbenkühlung über Öl).',
    ],
    where: ['ECU → Zündwinkel Basis', 'ECU → Lambda-Soll', 'Motor-Builder → Aufladung → Bauteilgrenzen (Schadensmodell) & Ölkreislauf'],
  },
  {
    id: 'oel',
    title: 'Öl und Kühlung',
    short: 'Dauerlast heizt Öl und Kühlmittel – zu heißes Öl verliert Druck, die Lager fressen.',
    body: [
      'Die Ölviskosität fällt mit der Temperatur stark. Über etwa 140–150 °C wird der Schmierfilm in den Lagern zu dünn, der Öldruck sinkt; im Modell fressen dann die Pleuellager.',
      'Stellschrauben: Ölkühler, Kühlleistung, im Dauerlauf weniger Last oder Drehzahl. Kurzzeitige Volllastmessungen zeigen das nicht – dafür ist der Dauerlauf mit Zeitraffer da.',
    ],
    where: ['Prüfstand → Kühlung (Kühlmittel/Öl)', 'Prüfmodus Dauerlauf, Dashboard-Vorlage „Dauerlauf“'],
  },
];

export const topicById = (id: TopicId) => TOPICS.find((t) => t.id === id);
