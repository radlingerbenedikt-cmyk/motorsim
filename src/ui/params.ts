/**
 * Parameter schema of the editor: path in the config, display unit conversion and
 * a tooltip that explains the physical meaning (for mechanics and tuners).
 */
export type Target = 'cfg' | 'op';

export interface Unit {
  label: string;
  /** SI → display */
  to: (v: number) => number;
  /** display → SI */
  from: (v: number) => number;
}

const lin = (label: string, f: number): Unit => ({ label, to: (v) => v * f, from: (v) => v / f });
export const U = {
  mm: lin('mm', 1000),
  cm3: lin('cm³', 1e6),
  l: lin('l', 1000),
  bar: lin('bar', 1e-5),
  pct: lin('%', 100),
  deg: lin('°KW', 1),
  none: lin('', 1),
  rpm: lin('1/min', 1),
  mm2: lin('mm²', 1e6),
  m2: lin('m²', 1),
  wm2k: lin('W/m²K', 1),
  barPerMs: lin('bar/(m/s)', 1e-5),
  barPerMs2: lin('bar/(m/s)²', 1e-5),
  g: lin('g', 1000),
  nmm: lin('N/mm', 1e-3),
  newton: lin('N', 1),
  kgm2: lin('kg·m²', 1),
  degC: { label: '°C', to: (v: number) => v - 273.15, from: (v: number) => v + 273.15 } as Unit,
};

export interface ParamDef {
  target: Target;
  path: string;
  label: string;
  unit: Unit;
  min: number;
  max: number;
  step: number;
  tip: string;
}

export type EngineKind = 'crank4' | 'crank2' | 'rotary';

export interface ParamGroup {
  title: string;
  params: ParamDef[];
  /** shown only for these engine types (default: all) */
  kinds?: EngineKind[];
}

/** engine type of a configuration (geometry.kinematics, default four-stroke) */
export function engineKind(cfg: { geometry: { kinematics?: EngineKind } }): EngineKind {
  return cfg.geometry.kinematics ?? 'crank4';
}

export const ENGINE_KIND_NAMES: Record<EngineKind, string> = {
  crank4: 'Viertakt-Hubkolbenmotor',
  crank2: 'Zweitakt-Hubkolbenmotor (Schlitze, Kurbelkammerspülung)',
  rotary: 'Wankel-Kreiskolbenmotor',
};

const c = (path: string, label: string, unit: Unit, min: number, max: number, step: number, tip: string): ParamDef => ({
  target: 'cfg',
  path,
  label,
  unit,
  min,
  max,
  step,
  tip,
});
const o = (path: string, label: string, unit: Unit, min: number, max: number, step: number, tip: string): ParamDef => ({
  target: 'op',
  path,
  label,
  unit,
  min,
  max,
  step,
  tip,
});

export const OPERATING_GROUP: ParamGroup = {
  title: 'Betriebspunkt (Prüfstand)',
  params: [
    o('rpm', 'Drehzahl', U.rpm, 500, 20000, 100, 'Die Wirbelstrombremse hält diese Drehzahl konstant. Höhere Drehzahl: mehr Turbulenz (schnellere Verbrennung in ms), aber weniger Zeit für Ladungswechsel und Verbrennung pro °KW.'),
    o('throttle', 'Drosselklappe', U.pct, 0, 100, 1, 'Öffnung der Drosselklappe. Gedrosselt sinkt der Saugrohrdruck: weniger Füllung, mehr Restgas, höhere Ladungswechselverluste.'),
    o('lambda', 'Lambda λ', U.none, 0.6, 1.8, 0.01, 'Luftverhältnis. λ < 1 fett (mehr Leistung bis ca. 0,85–0,9, mehr CO/HC), λ > 1 mager (besserer Wirkungsgrad, langsamere Flamme, mehr NOx bis ca. 1,1).'),
    o('sparkAdvance', 'Zündzeitpunkt / Spritzbeginn', U.deg, -20, 60, 0.5, 'Ottomotor: Zündwinkel in °KW vor ZOT. Zu früh: hoher Spitzendruck, Kompressionsarbeit gegen die Flamme (später: Klopfen). Zu spät: Druck baut sich erst in der Expansion auf, heißes Abgas. Optimum = MBT. Zweitakt: °KW vor OT; Wankel: Grad Exzenterwelle (°EW) vor OT der Kammer. Diesel: Spritzbeginn in °KW vor ZOT; die Zündung folgt nach dem Zündverzug (Hardenburg-Hase). Lambda ist beim Diesel die Last (Einspritzmenge), unter λ ≈ 1,2 rußt der Motor.'),
    o('ambient.p', 'Umgebungsdruck', U.bar, 0.5, 1.1, 0.005, 'Luftdruck. Pro 1000 m Höhe ca. −11 % – die Füllung eines Saugers sinkt nahezu proportional.'),
    o('ambient.T', 'Ansauglufttemperatur', U.degC, -30, 60, 1, 'Kältere Luft ist dichter (mehr Füllung) und mindert die Klopfneigung.'),
    o('vva.intakeAdvance', 'Einlassnocken früh', U.deg, 0, 80, 1, 'Nockenwellenversteller Einlass (nur wirksam, wenn im Builder aktiviert). Früher: mehr Überschneidung (interne AGR), früheres Einlassschließen (Drehmoment unten).'),
    o('vva.exhaustRetard', 'Auslassnocken spät', U.deg, 0, 80, 1, 'Nockenwellenversteller Auslass (nur wirksam, wenn aktiviert). Später: mehr Überschneidung, spätere Auslassöffnung (mehr Expansionsarbeit).'),
    o('vva.liftFraction', 'Variabler Ventilhub', U.pct, 3, 100, 1, 'Valvetronic-Hub in % des Maximalhubs (nur wirksam, wenn aktiviert). Laststeuerung über den Hub statt über die Drosselklappe senkt die Ladungswechselverluste.'),
    o('ambient.rh', 'Rel. Luftfeuchte', U.pct, 0, 100, 1, 'Wasserdampf verdrängt Sauerstoff und senkt die Flammengeschwindigkeit leicht.'),
  ],
};

export const ENGINE_GROUPS: ParamGroup[] = [
  {
    title: 'Kurbeltrieb & Brennraum',
    kinds: ['crank4', 'crank2'],
    params: [
      c('geometry.bore', 'Bohrung', U.mm, 40, 140, 0.1, 'Zylinderdurchmesser. Größere Bohrung erlaubt größere Ventile, verlängert aber den Flammenweg.'),
      c('geometry.stroke', 'Hub', U.mm, 30, 140, 0.1, 'Hub = 2 × Kurbelradius. Bestimmt mit der Drehzahl die Kolbengeschwindigkeit (Belastung, Reibung, Turbulenz).'),
      c('geometry.conRod', 'Pleuellänge', U.mm, 80, 250, 0.1, 'Mitte–Mitte. Kurzes Pleuel: größere Kolbenbeschleunigung am OT, stärkere Seitenkräfte.'),
      c('geometry.pinOffset', 'Kolbenbolzen-Desachsierung', U.mm, -3, 3, 0.1, 'Versatz des Bolzens zur Zylinderachse. Verschiebt den OT leicht, verringert Kolbenkippen (Geräusch).'),
      c('geometry.compressionRatio', 'Verdichtung ε', U.none, 6, 20, 0.1, 'Geometrisches Verdichtungsverhältnis über den vollen Hub. Höher = besserer Wirkungsgrad, aber höhere Kompressionsendtemperatur (Klopfen ab Phase 5). Zweitakt: die Hersteller geben meist das kleinere „effektive“ Verhältnis ab Auslass-Schließt an (siehe Berechnete Kenngrößen).'),
      c('geometry.headAreaFactor', 'Brennraumdach-Fläche', U.none, 1, 1.6, 0.01, 'Oberfläche Zylinderkopf / Kolbenfläche. Dachbrennraum ≈ 1,15–1,3. Mehr Fläche = mehr Wandwärmeverlust.'),
      c('geometry.pistonAreaFactor', 'Kolbenboden-Fläche', U.none, 1, 1.6, 0.01, 'Oberfläche Kolbenboden / Kolbenfläche (Mulden, Taschen > 1).'),
    ],
  },
  {
    title: 'Kreiskolben (Wankel)',
    kinds: ['rotary'],
    params: [
      c('geometry.rotary.e', 'Exzentrizität e', U.mm, 8, 25, 0.1, 'Abstand Exzenterwellen-Mitte → Läufermitte. Kammervolumen V_h = 3√3·R·e·b; größeres e: mehr Hubraum, aber „spitzere“ Trochoide und höhere Dichtleistengeschwindigkeit.'),
      c('geometry.rotary.R', 'Erzeugender Radius R', U.mm, 60, 150, 0.5, 'Abstand Läufermitte → Läuferspitze (Dichtleiste). R/e ≈ 6–7,5 bei Serienmotoren (13B: 7).'),
      c('geometry.rotary.b', 'Läuferbreite b', U.mm, 40, 120, 0.5, 'Breite von Läufer und Gehäuse. Breit: mehr Hubraum ohne höhere Dichtleistengeschwindigkeit, aber längere Seitendichtung.'),
      c('geometry.compressionRatio', 'Verdichtung ε', U.none, 6, 12, 0.1, 'V_max/V_min einer Kammer. Begrenzt durch die Läufermulde (Brennraum im Läufer); 13B ≈ 9,4–10.'),
      c('geometry.headAreaFactor', 'Gehäusefläche-Faktor', U.none, 0.8, 1.6, 0.01, 'Trochoidenbogen über der Kammer relativ zur Läuferflanke. Mehr Fläche: mehr Wandwärme.'),
      c('geometry.pistonAreaFactor', 'Läuferflanken-Faktor (Mulde)', U.none, 1, 1.6, 0.01, 'Läuferflanke inkl. Brennraummulde relativ zur ebenen Flanke.'),
      c('rotaryPorts.intakeOpen', 'Einlass öffnet', lin('° EW n. OT', 1), 0, 80, 1, 'Seiteneinlass öffnet nach dem Ladungswechsel-OT, in Grad Exzenterwelle (ein Kammer-Arbeitsspiel = 1080° EW).'),
      c('rotaryPorts.intakeClose', 'Einlass schließt', lin('° EW n. UT', 1), 0, 120, 1, 'Spätes Schließen: mehr Füllung bei hoher Drehzahl (Nachladen), Rückschieben bei niedriger Drehzahl – wie die Einlassnocke beim Viertakter.'),
      c('rotaryPorts.exhaustOpen', 'Auslass öffnet', lin('° EW v. UT', 1), 30, 120, 1, 'Umfangsauslass öffnet vor dem Expansions-UT. Früher: weniger Ausschiebearbeit, aber Expansionsarbeit geht verloren.'),
      c('rotaryPorts.exhaustClose', 'Auslass schließt', lin('° EW n. OT', 1), 0, 90, 1, 'Mit „Einlass öffnet“ ergibt sich die Überschneidung (Restgas im Leerlauf, Spülung bei Volllast).'),
      c('rotaryPorts.intakeArea', 'Einlass-Querschnitt je Kammer', U.mm2, 100, 3000, 10, 'Voller Querschnitt der Seiteneinlässe (Primär + Sekundär).'),
      c('rotaryPorts.exhaustArea', 'Auslass-Querschnitt je Kammer', U.mm2, 100, 3000, 10, 'Querschnitt des Umfangsauslasses.'),
    ],
  },
  {
    title: 'Zweitakt: Schlitze & Kurbelkammer',
    kinds: ['crank2'],
    params: [
      c('twoStroke.exhaustOpen', 'Auslass öffnet', lin('°KW n. OT', 1), 70, 130, 0.5, 'Oberkante des Auslassschlitzes als Kurbelwinkel. Früher öffnen (kleinerer Wert): längerer Vorauslass, mehr Spitzenleistung bei hoher Drehzahl, weniger Expansionsarbeit und kleinere effektive Verdichtung.'),
      c('twoStroke.exhaustWidth', 'Auslass-Breite (wirksam)', U.mm, 10, 120, 0.5, 'Summe der Sehnenbreiten von Haupt- und Nebenauslässen.'),
      c('twoStroke.transferOpen', 'Überströmer öffnen', lin('°KW n. OT', 1), 90, 150, 0.5, 'Die Differenz zu „Auslass öffnet“ ist der Vorauslass (blowdown): so lange muss der Zylinderdruck unter den Kurbelkammerdruck fallen, sonst strömt Abgas in die Kurbelkammer zurück.'),
      c('twoStroke.transferWidth', 'Überströmer-Breite (wirksam)', U.mm, 10, 150, 0.5, 'Summe der Breiten aller Überströmkanäle.'),
      c('twoStroke.crankcaseRatio', 'Kurbelkammer-Verdichtung', U.none, 1.1, 2, 0.01, 'V_max / V_min der Kurbelkammer (Primärverdichtung). Höher: kräftigeres Spülen bei niedriger Drehzahl, aber Strömungsverluste bei hoher.'),
      c('twoStroke.reedArea', 'Membran-Querschnitt', U.mm2, 100, 5000, 10, 'Durchflussquerschnitt der voll geöffneten Membranzungen.'),
      c('twoStroke.reedFullDp', 'Membran: Δp voll offen', U.bar, 0.01, 0.5, 0.005, 'Druckdifferenz, bei der die Zungen voll öffnen (weiche Zungen: klein).'),
      c('twoStroke.scavengeExponent', 'Spülgüte (Exponent n)', U.none, 1, 5, 0.1, 'Modell der Spülung: Anteil verbrannter Gase im Auslassstrom x_aus = 1 − (1 − x_b)^n. n = 1: vollständige Vermischung (schlechte Querspülung), n ≈ 2–3: gute Umkehrspülung, groß: Verdrängungsspülung.'),
      c('twoStroke.crankcaseWallTemp', 'Wandtemp. Kurbelkammer', U.degC, 0, 150, 1, 'Heizt die Frischladung vor dem Überströmen auf.'),
    ],
  },
  {
    title: 'Resonanzauspuff (Zweitakt)',
    kinds: ['crank2'],
    params: [
      c('twoStroke.pipe.headerLength', 'Krümmer Länge', U.mm, 0, 800, 5, 'Vom Auslassschlitz bis zum Diffusor. Bestimmt mit dem Diffusor, wann die Saugwelle zurückkommt. 0 = normale Abgasanlage statt Resonanzauspuff.'),
      c('twoStroke.pipe.headerDiameter', 'Krümmer Ø', U.mm, 20, 80, 0.5, 'Innendurchmesser am Auslass.'),
      c('twoStroke.pipe.diffuserLength', 'Diffusor Länge', U.mm, 50, 800, 5, 'Erweiterungskonus: wirft die Auslass-Druckwelle als Unterdruckwelle zurück, die Frischgas durch die Überströmer zieht. Länger: breiteres, schwächeres Band.'),
      c('twoStroke.pipe.bellyDiameter', 'Bauch Ø', U.mm, 40, 200, 1, 'Größter Durchmesser. Großes Flächenverhältnis zum Krümmer: starke Reflexion.'),
      c('twoStroke.pipe.bellyLength', 'Bauch Länge', U.mm, 0, 800, 5, 'Zylindrischer Mittelteil; verschiebt den Gegenkonus und damit die Abstimmdrehzahl.'),
      c('twoStroke.pipe.baffleLength', 'Gegenkonus Länge', U.mm, 30, 600, 5, 'Rückwärtskonus: wirft eine Überdruckwelle zurück, die die ausgespülte Frischladung kurz vor Auslass-Schließt in den Zylinder zurückdrückt (Nachladen).'),
      c('twoStroke.pipe.stingerLength', 'Endrohr Länge', U.mm, 0, 600, 5, 'Drosselstück am Ende: hält den mittleren Druck im Auspuff.'),
      c('twoStroke.pipe.stingerDiameter', 'Endrohr Ø', U.mm, 10, 50, 0.5, 'Zu eng: hoher Gegendruck, heißer Kolben. Zu weit: schwache Rückwelle.'),
      c('twoStroke.pipe.silencerVolume', 'Schalldämpfer-Volumen', U.l, 0, 10, 0.1, 'Endschalldämpfer nach dem Endrohr.'),
      c('twoStroke.pipe.wallTemp', 'Wandtemperatur Birne', U.degC, 100, 900, 5, 'Heißere Birne: höhere Schallgeschwindigkeit, die Abstimmung wandert zu höherer Drehzahl.'),
    ],
  },
  {
    title: 'Einlassventile & Nocken',
    kinds: ['crank4'],
    params: [
      c('intakeValve.count', 'Anzahl', U.none, 1, 3, 1, 'Einlassventile pro Zylinder.'),
      c('intakeValve.diameter', 'Ventilteller-Ø', U.mm, 15, 60, 0.1, 'Innerer Sitz-Ø. Bezugsfläche für die Flowbench-Durchflusszahl.'),
      c('intakeValve.cam.duration1mm', 'Öffnungsdauer @1 mm', U.deg, 160, 340, 1, 'Öffnungsdauer bei 1 mm Ventilhub in °KW. Länger: mehr Füllung bei hoher Drehzahl, aber Rückströmung bei niedriger Drehzahl.'),
      c('intakeValve.cam.maxLift', 'Max. Hub', U.mm, 3, 16, 0.1, 'Maximaler Ventilhub. Ab ca. L/D = 0,3 begrenzt der Kanal, nicht mehr das Ventil.'),
      c('intakeValve.cam.centerline', 'Spreizung (Mittellinie)', U.deg, 70, 150, 0.5, 'Einlass-Mittellinie in °KW nach Ladungswechsel-OT. Kleiner = früher: mehr Überschneidung, früheres Schließen (Drehmoment unten).'),
      c('intakeValve.cam.sharpness', 'Schärfe', U.pct, 0, 100, 1, 'Nockenprofil-Völligkeit: scharf öffnet schneller (mehr Fläche unter der Hubkurve), aber höhere Ventilbeschleunigung (Ventiltrieb-Dynamik ab Phase 2).'),
    ],
  },
  {
    title: 'Auslassventile & Nocken',
    kinds: ['crank4'],
    params: [
      c('exhaustValve.count', 'Anzahl', U.none, 1, 3, 1, 'Auslassventile pro Zylinder.'),
      c('exhaustValve.diameter', 'Ventilteller-Ø', U.mm, 15, 55, 0.1, 'Innerer Sitz-Ø des Auslassventils.'),
      c('exhaustValve.cam.duration1mm', 'Öffnungsdauer @1 mm', U.deg, 160, 340, 1, 'Längere Auslassdauer bzw. früheres Öffnen: weniger Ausschiebearbeit bei hoher Drehzahl, aber Expansionsarbeit geht verloren.'),
      c('exhaustValve.cam.maxLift', 'Max. Hub', U.mm, 3, 16, 0.1, 'Maximaler Auslass-Ventilhub.'),
      c('exhaustValve.cam.centerline', 'Spreizung (Mittellinie)', U.deg, 70, 150, 0.5, 'Auslass-Mittellinie in °KW vor Ladungswechsel-OT.'),
      c('exhaustValve.cam.sharpness', 'Schärfe', U.pct, 0, 100, 1, 'Profil-Völligkeit des Auslassnockens.'),
    ],
  },
  {
    title: 'Ansaugsystem (1D-Rohre)',
    params: [
      c('intake.airboxVolume', 'Luftfilterkasten-Volumen', U.l, 0, 30, 0.1, 'Volumen des Luftfilterkastens. 0 = Drosselklappe saugt direkt aus der Umgebung (offenes Ansaugrohr).'),
      c('intake.filterZeta', 'Luftfilter-Verlustbeiwert ζ', U.none, 0, 10, 0.1, 'Druckverlust des Filters, bezogen auf den dynamischen Druck im Ansaugrohr. Verschmutzter Filter: ζ steigt.'),
      c('intake.inlet.length', 'Ansaugschnorchel Länge', U.mm, 0, 1500, 5, 'Rohr Umgebung → Luftfilterkasten. Mit dem Kastenvolumen ein Helmholtz-Resonator.'),
      c('intake.inlet.diameter', 'Ansaugschnorchel Ø', U.mm, 20, 150, 1, 'Innendurchmesser des Schnorchels.'),
      c('intake.duct.length', 'Ansaugrohr Länge', U.mm, 0, 1500, 5, 'Rohr Luftfilterkasten → Drosselklappe.'),
      c('intake.duct.diameter', 'Ansaugrohr Ø', U.mm, 20, 150, 1, 'Innendurchmesser des Ansaugrohrs.'),
      c('intake.throttleDiameter', 'Drosselklappen-Ø', U.mm, 20, 120, 0.5, 'Durchmesser der Drosselklappe. Zu klein begrenzt die Volllast.'),
      c('intake.throttleCd', 'DK-Durchflusszahl', U.none, 0.5, 1, 0.01, 'Durchflusskoeffizient der offenen Drosselklappe.'),
      c('intake.plenumVolume', 'Sammler-Volumen', U.l, 0.1, 15, 0.05, 'Volumen des Saugrohr-Sammlers. Großer Sammler entkoppelt die Zylinder (Resonanz der Einzelrohre wirkt), kleiner Sammler verstärkt Wechselwirkungen.'),
      c('intake.runner.length', 'Schwingrohr-Länge', U.mm, 0, 1200, 5, 'Einzelsaugrohr inkl. Kanal bis zum Ventil. Lang: Resonanzaufladung bei niedriger Drehzahl, kurz: bei hoher Drehzahl. 0 = Ventile direkt am Sammler.'),
      c('intake.runner.diameter', 'Schwingrohr-Ø', U.mm, 15, 100, 0.5, 'Innendurchmesser des Einzelsaugrohrs. Klein: hohe Geschwindigkeit, starke Wellen, aber Strömungsverluste bei hoher Drehzahl.'),
      c('intake.bellmouthZeta', 'Trompeten-Einlaufverlust ζ', U.none, 0, 1, 0.01, 'Einlaufverlust aus dem Sammler ins Saugrohr: Trompete ≈ 0,03–0,05, scharfkantig ≈ 0,5.'),
      c('intake.wallTemp', 'Wandtemperatur Ansaug', U.degC, -20, 120, 1, 'Wand von Sammler und Saugrohren: heizt die Frischluft auf (Füllungsverlust).'),
    ],
  },
  {
    title: 'Abgasanlage (1D-Rohre)',
    params: [
      c('exhaust.primary.length', 'Krümmerrohr Länge', U.mm, 0, 1500, 5, 'Primärrohr pro Zylinder. Die Unterdruckwelle der Auspuffwelle unterstützt bei passender Drehzahl das Ausspülen (Abstimmung). 0 = Auslass direkt in den Sammler.'),
      c('exhaust.primary.diameter', 'Krümmerrohr Ø', U.mm, 15, 80, 0.5, 'Innendurchmesser der Primärrohre.'),
      c('exhaust.secondary.length', 'Sekundärrohr Länge (4-2-1)', U.mm, 0, 1500, 5, 'Zusammenführung von zwei im Zündabstand 360° liegenden Zylindern.'),
      c('exhaust.secondary.diameter', 'Sekundärrohr Ø (4-2-1)', U.mm, 15, 100, 0.5, 'Innendurchmesser der Sekundärrohre.'),
      c('exhaust.collectorVolume', 'Sammelrohr-Volumen', U.l, 0.02, 10, 0.01, 'Volumen des Sammelrohrs je Bank (Log-Krümmer: groß).'),
      c('exhaust.downpipe.length', 'Hosenrohr Länge', U.mm, 0, 2000, 5, 'Rohr Sammler → Katalysator. 0 = vereinfachte Anlage (Sammler → C_D·A → Umgebung, Phase-1-Modell).'),
      c('exhaust.downpipe.diameter', 'Hosenrohr Ø', U.mm, 25, 120, 0.5, 'Innendurchmesser des Hosenrohrs.'),
      c('exhaust.catVolume', 'Katalysator-Volumen', U.l, 0, 5, 0.05, 'Gasvolumen des Katalysators. 0 = ohne Kat.'),
      c('exhaust.catZeta', 'Kat-Verlustbeiwert ζ', U.none, 0, 20, 0.1, 'Druckverlust des Monolithen. Verstopfter Kat: ζ steigt stark → Gegendruck, Restgas, Leistungsverlust.'),
      c('exhaust.midpipe.length', 'Mittelrohr Länge', U.mm, 0, 4000, 10, 'Rohr Katalysator → Schalldämpfer.'),
      c('exhaust.midpipe.diameter', 'Mittelrohr Ø', U.mm, 25, 120, 0.5, 'Innendurchmesser.'),
      c('exhaust.mufflerVolume', 'Schalldämpfer-Volumen', U.l, 0, 40, 0.5, 'Volumen des Endschalldämpfers.'),
      c('exhaust.mufflerZeta', 'Schalldämpfer-Verlustbeiwert ζ', U.none, 0, 20, 0.1, 'Druckverlust des Schalldämpfers (Absorption/Reflexion).'),
      c('exhaust.tailpipe.length', 'Endrohr Länge', U.mm, 0, 2000, 10, 'Endrohr bis zur Mündung.'),
      c('exhaust.tailpipe.diameter', 'Endrohr Ø', U.mm, 25, 120, 0.5, 'Innendurchmesser.'),
      c('exhaust.systemCdA', 'C_D·A (nur vereinfachte Anlage)', U.mm2, 50, 5000, 10, 'Effektiver Austrittsquerschnitt, wenn kein Hosenrohr modelliert ist.'),
      c('exhaust.wallTemp', 'Wandtemp. Krümmer', U.degC, 100, 1000, 5, 'Wandtemperatur von Krümmer, Sammler und Hosenrohr.'),
      c('exhaust.wallTempRear', 'Wandtemp. hintere Anlage', U.degC, 50, 800, 5, 'Wandtemperatur ab Katalysator.'),
    ],
  },
  {
    title: 'Massen & Schwungrad',
    params: [
      c('masses.piston', 'Kolben inkl. Bolzen/Ringe', U.g, 50, 2000, 1, 'Oszillierende Masse: bestimmt die freien Massenkräfte und die Massenmomente am Kurbeltrieb.'),
      c('masses.conRod', 'Pleuelmasse', U.g, 100, 2000, 1, 'Wird nach dem Zweimassenmodell auf rotierend (großes Auge) und oszillierend (kleines Auge) aufgeteilt.'),
      c('masses.conRodRotFraction', 'Pleuel: rotierender Anteil', U.pct, 50, 85, 1, 'Typisch ≈ 2/3 der Pleuelmasse rotiert mit dem Hubzapfen.'),
      c('masses.rotBalance', 'Ausgleichsgrad Gegengewichte', U.pct, 0, 150, 1, 'Anteil der rotierenden Masse, der durch Gegengewichte ausgeglichen ist.'),
      c('masses.crankJ', 'Trägheit Kurbeltrieb', U.kgm2, 0.005, 1, 0.005, 'Massenträgheitsmoment von Kurbelwelle, Dämpfer, Nockentrieb (reduziert).'),
      c('masses.flywheelJ', 'Trägheit Schwungrad', U.kgm2, 0, 2, 0.005, 'Schwungrad bzw. ZMS-Primärseite. Größer: kleinerer Ungleichförmigkeitsgrad, träger beim Hochdrehen.'),
    ],
  },
  {
    title: 'Ventiltrieb-Dynamik',
    kinds: ['crank4'],
    params: [
      c('valvetrain.springI.rate', 'Federrate Einlass', U.nmm, 5, 200, 0.5, 'Steifigkeit der Ventilfeder. Höher: spätes Ventilflattern, aber mehr Reibung und Nockenbelastung.'),
      c('valvetrain.springI.preload', 'Vorspannkraft Einlass', U.newton, 50, 1000, 5, 'Federkraft bei geschlossenem Ventil (Einbaumaß).'),
      c('valvetrain.springI.valveMass', 'Ventilmasse Einlass', U.g, 10, 150, 0.5, 'Masse des Einlassventils (Titan ≈ −40 %).'),
      c('valvetrain.springI.followerMass', 'Stößel/Hebel reduziert (Einlass)', U.g, 0, 150, 0.5, 'Tassenstößel: volle Masse. Rollenschlepphebel: J/i² (meist deutlich kleiner).'),
      c('valvetrain.springI.clearanceTDC', 'Freigang Ventil–Kolben Einlass', U.mm, 0, 15, 0.1, 'Abstand des geschlossenen Ventils zum Kolben im OT entlang der Ventilachse (inkl. Ventiltasche). Mit Hub und Kolbenweg ergibt sich der Freigang über den Zyklus.'),
      c('valvetrain.springE.rate', 'Federrate Auslass', U.nmm, 5, 200, 0.5, 'Steifigkeit der Auslass-Ventilfeder.'),
      c('valvetrain.springE.preload', 'Vorspannkraft Auslass', U.newton, 50, 1000, 5, 'Federkraft bei geschlossenem Ventil.'),
      c('valvetrain.springE.valveMass', 'Ventilmasse Auslass', U.g, 10, 150, 0.5, 'Masse des Auslassventils.'),
      c('valvetrain.springE.clearanceTDC', 'Freigang Ventil–Kolben Auslass', U.mm, 0, 15, 0.1, 'Wie Einlass, für das Auslassventil.'),
      c('valvetrain.vva.phaserRange', 'Verstellbereich Nockenversteller', U.deg, 0, 80, 1, 'Maximaler Verstellwinkel der Nockenwellenversteller (VANOS/VVT).'),
      c('valvetrain.vva.vtecSwitchRpm', 'Umschaltdrehzahl VTEC', U.rpm, 2000, 10000, 50, 'Oberhalb dieser Drehzahl wird auf das Hochleistungs-Nockenprofil umgeschaltet.'),
    ],
  },
  {
    title: 'Verbrennung & Wärme',
    params: [
      c('combustion.turbulence', 'Ladungsbewegung u′/c̄m', U.none, 0.2, 2, 0.01, 'Turbulenzintensität bezogen auf die mittlere Kolbengeschwindigkeit. Tumble-Kanäle/Quetschflächen erhöhen sie → schnellere Verbrennung.'),
      c('combustion.etaC', 'Umsetzungsgrad η_c', U.pct, 80, 100, 0.1, 'Anteil des Kraftstoffs, der verbrennt (Rest: HC aus Feuerstegspalten, Wandquenching).'),
      c('heat.scale', 'Woschni-Faktor', U.none, 0, 2, 0.01, 'Multiplikator auf den Wärmeübergang nach Woschni. 0 = adiabater Motor.'),
      c('heat.Thead', 'Wandtemp. Kopf', U.degC, 50, 400, 1, 'Mittlere Brennraumwand-Temperatur des Zylinderkopfs.'),
      c('heat.Tpiston', 'Wandtemp. Kolben', U.degC, 50, 450, 1, 'Mittlere Kolbenbodentemperatur.'),
      c('heat.Tliner', 'Wandtemp. Laufbuchse', U.degC, 50, 300, 1, 'Mittlere Laufbuchsentemperatur (≈ Kühlmittel + 50–60 K).'),
      c('injection.evapFromCharge', 'Verdampfung aus Ladung', U.pct, 0, 100, 1, 'Anteil der Verdampfungswärme, der der Ladung entzogen wird (Saugrohreinspritzung ca. 30–50 %, Direkteinspritzung ≈ 100 %).'),
    ],
  },
  {
    title: 'Einspritzanlage (Hardware)',
    params: [
      c('injection.injector.flowCcMin', 'Einspritzventil Durchfluss', lin('cm³/min', 1), 50, 2500, 1, 'Wirklicher Nenndurchfluss der eingebauten Ventile beim Bezugsdruck. Die ECU kennt nur ihren eigenen Eintrag – Abweichung = Gemischfehler.'),
      c('injection.injector.refPressure', 'Bezugsdruck Durchfluss', U.bar, 1, 10, 0.1, 'Prüfdruck, bei dem der Nenndurchfluss gilt (meist 3 bar).'),
      c('injection.injector.fuelPressure', 'Kraftstoffdruck (Regler)', U.bar, 1, 10, 0.1, 'Sollwert des Druckreglers: Differenzdruck (saugrohrreferenziert) bzw. Raildruck über Umgebung (rücklauffrei). Durchfluss ∝ √Δp.'),
    ],
  },
  {
    title: 'Reibung (Chen-Flynn)',
    params: [
      c('friction.A', 'Konstantanteil A', U.bar, 0, 2, 0.01, 'Grundreibung und Nebenaggregate.'),
      c('friction.B', 'Lastanteil B', U.none, 0, 0.02, 0.0005, 'Reibmitteldruck pro bar Spitzendruck (Lager, Kolbenringe).'),
      c('friction.C', 'Geschwindigkeitsanteil C', U.barPerMs, 0, 0.2, 0.001, 'Hydrodynamische Reibung, proportional zur Kolbengeschwindigkeit.'),
      c('friction.D', 'Quadratischer Anteil D', U.barPerMs2, 0, 0.01, 0.0001, 'Ventilation/Planschverluste, quadratisch mit der Kolbengeschwindigkeit.'),
    ],
  },
];

export function getPath(obj: unknown, path: string): number {
  return path.split('.').reduce<unknown>((a, k) => (a as Record<string, unknown>)[k], obj) as number;
}

export function setPath<T>(obj: T, path: string, value: unknown): T {
  const keys = path.split('.');
  const clone = structuredClone(obj) as Record<string, unknown>;
  let cur = clone;
  for (let i = 0; i < keys.length - 1; i++) cur = cur[keys[i]] as Record<string, unknown>;
  cur[keys[keys.length - 1]] = value;
  return clone as T;
}
