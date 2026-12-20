# MotorSim – ECU- und Motorprüfstand-Simulator

Realistischer Verbrennungsmotor-Simulator für Kfz-Meister und Tuner. Leistung, Füllung, Restgas,
Brennverlauf, Wandwärme und Abgastemperatur werden **kurbelwinkelaufgelöst aus der Physik berechnet**,
nicht aus Kennlinien nachgeschlagen.

## Starten

```bash
npm install
npm run dev        # Web-App unter http://localhost:5173
npm test           # Unit-Tests (Vitest) inkl. Validierung
npm run validate   # erzeugt docs/validation-report.md
npm run bench      # Rechenzeit pro Arbeitsspiel
npx tsx scripts/calibratePresets.ts [id]   # Zündwinkel der Serienmotoren neu bestimmen
npm run build      # Produktions-Build nach dist/
```

## Projektstand

| Phase | Inhalt | Status |
|---|---|---|
| 1 | Physik-Kern Einzylinder-Saugmotor, Validierung gegen Theorie, Basis-UI | **fertig** |
| 2 | Mehrzylinder, 1D-Rohrdynamik/Resonanz, Nockenmodell-Ausbau, Ventiltrieb-Dynamik, Builder-UI | **fertig** |
| 3 | Prüfstand (Wirbelstrombremse, Rolle), DIN/EWG/SAE-Korrektur, Logger, Instrumente | **fertig** |
| 4 | ECU Standalone (Speed-Density, Alpha-N, MAF), Kennfeld-Editor | **fertig** |
| 5 | Aufladung, Klopfmodell (Douaud-Eyzat), Schadensmodell | **fertig** |
| 6 | OEM-Momentenstruktur, Diesel, Wankel, 2-Takt | **fertig** |
| 7 | Presets mit ±8 %-Validierung, Trainingsmodus | **fertig** |
| – | Gaspedal, Dauerlauf-Prüfprogramme, Live-Änderungen, Dashboard, Skins | **fertig** |

### Phase 1 enthält

- **Thermodynamik**: NASA-7-Polynome (GRI-Mech 3.0) für N₂, O₂, CO₂, H₂O, CO, H₂ plus Kraftstoffdampf;
  absolute Enthalpien, d. h. die Wärmefreisetzung folgt aus dem 1. Hauptsatz.
- **Kraftstoffe**: Super 95 E10, Super Plus 98 E5, Racing 102, E85, E100, Methanol, LPG (Diesel vorbereitet).
  AFR_st wird aus C/H/O berechnet, die Bildungsenthalpie wird aus dem Heizwert abgeleitet.
- **Kurbeltrieb** mit Desachsierung; der Hubraum wird berechnet.
- **Nockenprofil** aus Öffnungsdauer @1 mm, Hub, Spreizung und Schärfe. Steuerzeiten @1 mm und @0,05",
  Überschneidung und LSA werden berechnet.
- **Ladungswechsel** nach der Füllen-Entleeren-Methode: Drosselklappe → Sammler → Einlassventile → Zylinder
  → Auslassventile → Krümmer → Abgasanlage. Kompressible Drosselgleichung mit Flowbench-C_f(L/D).
- **Zylinder**: Einzonenmodell im Ladungswechsel, **Zweizonenmodell** (unverbrannt/verbrannt) während der
  Verbrennung.
- **Verbrennung**: Doppel-Wiebe. Die Brennwinkel kommen aus einem Flammenmodell (Turbulenz ∝ Kolbengeschwindigkeit,
  Taylor-Mikroskala, laminare Flammengeschwindigkeit nach Metghalchi-Keck mit λ, Restgas, p, T).
- **Produkte**: Atombilanz, im Fetten Wassergas-Gleichgewicht, Umsetzungsgrad η_c.
- **Wandwärme** nach Woschni, **Reibung** nach Chen-Flynn, Ladeluftfeuchte (Magnus).
- **MBT-Suche** (Goldener Schnitt auf p_me) sowie Sweeps über Drehzahl, Zündwinkel und λ.
- **UI**: Parameter-Editor mit Tooltips, Kennwerte mit A/B-Vergleich, p-φ, p-V (log), Brennverlauf,
  Zonentemperaturen, Ladungswechsel, Energiebilanz. CSV/JSON-Export, Motoren in IndexedDB.
- **Validierung**: 35 Prüfungen, darunter Erhaltungssätze, ein unabhängig gerechneter Kraftstoff-Luft-Kreisprozess
  und Lehrbuchbereiche.

### Phase 2 enthält

- **1D-Gasnetz** (versetztes Gitter): Rohre werden in Zellen zerlegt, die Strömung zwischen den Zellen folgt der
  Impulsgleichung mit Rohrreibung (Blasius) und Verlustbeiwerten. Druckwellen, Schwingrohr- und
  Krümmerresonanz entstehen daraus, sie sind nicht vorgegeben.
- **Ansaugsystem**: Schnorchel, Luftfilterkasten, Ansaugrohr, Drosselklappe, Sammler, Schwingrohre.
- **Abgasanlage**: Krümmer 4-1, 4-2-1 oder Log, Sammelrohr je Bank, Y oder doppelflutig, Hosenrohr, Kat,
  Mittelrohr, Schalldämpfer, Endrohr.
- **Mehrzylinder**: 15 Bauformen (R1–R6, V6, V8 Cross- und Flat-plane, V10, V12, Boxer 4/6, W12), Zündfolge und
  Kröpfung frei. Zündabstände werden geprüft, freie Massenkräfte und -momente 1./2. Ordnung, momentanes
  Kurbelwellen-Drehmoment und Drehungleichförmigkeit werden berechnet.
- **Ventiltrieb-Dynamik**: Ventil als Feder-Masse-Schwinger: Abheben vom Nocken, Springen beim Aufsetzen,
  Flatter-Grenzdrehzahl, Freigang Ventil–Kolben. Tassenstößel oder Rollenschlepphebel.
- **Variable Ventilsteuerung**: Einlass-/Auslass-Nockenversteller (VANOS), Valvetronic, VTEC.
- **UI**: neuer Tab **Motor-Builder** (Bauform, Zündfolge, Kröpfung, Krümmer, Ventiltrieb, Polardiagramm der
  Massenkräfte, Nocken- und Ventilhub), zylinderindividuelle Werte, Drehmomentverlauf, Druck aller Zylinder,
  Kanal- und Sammlerdrücke.
- **Validierung**: Rohrresonanz λ/4 gegen Analytik, stationäre Rohrströmung gegen Bernoulli + Blasius, Massenausgleich gegen
  Lehrbuchwerte (R4: freie 2. Ordnung, V8 flat-plane: √2-Faktor), Flatterbeginn gegen Formel, Erhaltungssätze im
  Mehrzylinder, Drehzahlsweep, BSFC bei MBT und Schwingrohr-Abstimmung (langes Rohr → Drehmomentmaximum bei
  niedrigerer Drehzahl).

### Phase 3 enthält

- **Kopplung**: Der Motor wird Arbeitsspiel für Arbeitsspiel mit dem vollen Modell aus Phase 1/2 gerechnet.
  Das mittlere Moment treibt die Wellendynamik (J·dω/dt = T_Motor − T_Bremse − Lagerreibung), die Drehzahl
  wirkt auf das nächste Arbeitsspiel zurück. Leistung und Moment werden gemessen, nicht nachgeschlagen.
- **Motorprüfstand** mit Wirbelstrombremse: Kennlinie T_max(n) (Sättigung, Leistungsgrenze), Feldverzögerung,
  Pendelmaschine mit Kraftmessdose, Lagerreibung, Trägheitskompensation (Bremse, optional Motor).
- **Drehzahlregler**: PI nach dem symmetrischen Optimum mit Vorsteuerung und Anti-Windup.
- **Prüfarten**: Stufentest (stationär mit Einschwing- und Messfenster), Beschleunigungsrampe
  (n-geregelt), Trägheitslauf (Bremse offen), Handbetrieb mit Gas und Drehzahlvorgabe.
- **Rollenprüfstand**: Fahrzeug mit Getriebe, Achsantrieb, Verzahnungswirkungsgraden, Schleppmoment,
  Reifenschlupf (F_x = C_x·F_z·s), Rollwiderstand auf der Rolle (ISO 28580), Rollenmasse und Rollenbremse.
  Danach folgt der Auslauf: Die Schleppleistung wird gemessen und die Motorleistung = Radleistung + Schleppleistung
  wird ausgewiesen (mit ihrer bekannten Abweichung nach unten).
- **Thermik**: Kühlmittel und Öl als konzentrierte Wärmespeicher, Wandwärme und Reibleistung als Quellen.
  Auf dem Motorprüfstand regelt ein Konditionier-Wärmetauscher, im Fahrzeug arbeiten Thermostat und Kühler mit
  Fahrtwind. Die Temperaturen wirken über die Wandtemperaturen auf die Verbrennung zurück.
- **Leistungskorrektur** nach DIN 70020, 80/1269/EWG (ISO 1585, Otto und Diesel) und SAE J1349, mit
  Gültigkeitsprüfung. Einheiten kW/PS/hp und Nm/lbf·ft.
- **UI**: neuer Tab **Prüfstand** mit 8 Rundinstrumenten, Digitalanzeigen, Live-Diagramm, Ergebnistabelle,
  Overlay gespeicherter Läufe (IndexedDB) und Logger mit 33 Kanälen und CSV-Export.
- **Validierung**: Korrekturfaktoren gegen Handrechnung; das Motormodell wird bei heißer, kalter und dünner Luft
  gerechnet, korrigiert und mit der direkt bei Bezugsbedingungen gerechneten Leistung verglichen (EWG/SAE ±1 %,
  DIN bis −6 %); Momentengleichheit Kraftmessdose/Motor, Energiebilanz der Welle, Trägheitsdefizit = J·α,
  Energiebilanz und Auslauf des Rollenprüfstands.

### Phase 4 enthält

- **Getrennte Welten**: Die ECU sieht nur ihre Sensoren (MAP, LMM-Spannung, Drosselklappe, Pedal, Ansaugluft,
  Kühlmittel, Breitband-λ, Batterie) mit realistischer Verzögerung und rechnet mit ihren eigenen Kennfeldern.
  Was im Zylinder ankommt, bestimmt die Hardware: Einspritzventile (Durchfluss ∝ √Δp, Totzeit über Batteriespannung,
  Druckregler saugrohrreferenziert oder rücklauffrei, statisch bei 100 %), Wandfilm im Saugkanal (x-τ-Modell,
  kalt mehr Film und Flüssigverlust), Zündgrenzen (Aussetzer außerhalb λ 0,33…2). Stimmt ein Kennfeld nicht,
  stimmt das Gemisch nicht – die Breitbandsonde (λ aus der Atombilanz des Abgases) zeigt es.
- **Lasterfassung umschaltbar**: Speed-Density (VE über n × MAP), Alpha-N (VE über n × Drosselklappe,
  Höhenkorrektur), Luftmassenmesser (Spannungskennlinie, 81 Stützstellen). Ladungstemperatur-Modell
  (Mischung Ansaugluft/Kühlmittel über Luftmasse).
- **Funktionen**: Lambda-Sollkennfeld, Zündkennfeld + Korrekturen (Ansaugluft, Kühlmittel, Leerlauf, Begrenzer),
  Einspritzende, Totzeit, Warmlauf, Nachstart, Startmenge, Beschleunigungsanreicherung (DK-Gradient,
  Temperaturfaktor) oder modellbasierte Wandfilmkompensation, Lambdaregelung (PI, STFT) mit Adaption
  (LTFT je Stützstelle), Leerlaufregelung (Drosselklappe PI + Zündwinkel), Schubabschaltung,
  Drehzahlbegrenzer weich/hart (Zündung, Kraftstoff oder beides, Abschaltmuster über die Zylinder),
  Launch Control, Flat Shift, Kühlerlüfter, E-Gas (Pedal → Drosselklappe), Einlass-/Auslass-Nockenverstellung.
- **Kennfeld-Editor** (Reiter *ECU & Kennfelder*): Tabelle mit Farbskala und 3D-Fläche (drehbar), Bereichsauswahl
  mit Maus oder Pfeiltasten, Werte setzen/addieren/Prozent, Interpolieren (Zeile, Spalte, bilinear), Glätten,
  Kopieren/Einfügen (Tabulator-Text, kompatibel zu Tabellenkalkulationen), Rückgängig/Wiederholen,
  A/B-Vergleich (Markierung, Differenzansicht, Geisterfläche in 3D), Live-Cursor am Betriebspunkt mit den
  Interpolationsgewichten. Abstimmungen speichern (IndexedDB), JSON-Export/-Import.
- **„Warum?“-Anzeige**: Während eines Laufs zeigt die ECU alle Sensorwerte, jede Korrektur (Warmlauf, Nachstart,
  Beschleunigung, STFT/LTFT, Zündkorrekturen, Begrenzer, Leerlaufregler, Schubabschaltung) und die Ausgänge je
  Zylinder. 28 neue Logger-Kanäle.
- **Prüfstand mit ECU**: neue Prüfarten *Lastsprung* (Gemischabweichung durch den Wandfilm),
  *Kennfeld abfahren* (Raster n × MAP mit Lastregler oder n × Drosselklappe, mit Autotune der aktiven
  Füllungstabelle) und *Leerlauf/Motorstart* (Bremse offen, Start mit Anlasser aus dem Stand).
  Launch- und Kupplungstaste im Handbetrieb. Gelernte Adaption und Autotune-Ergebnis lassen sich in die
  Abstimmung übernehmen.
- **Basiskalibrierung** des Standardmotors aus dem Motormodell (`scripts/calibrate.ts`: MBT-Raster,
  Drosselklappen-Sweep je Drehzahl).
- **Validierung**: Einspritzmenge gegen Handrechnung, ECU-Kraftstoffsystem gegen ideale Gemischbildung,
  Wandfilm-Bilanz, Breitband-λ gegen Zylinder-λ, Zündunterbrechung je Zylinder, Gemischgüte der
  Basiskalibrierung ohne Regelung, Lambdaregelung gegen falsch eingetragene Einspritzventile, Autotune.

### Phase 5 enthält

- **Aufladung als Strömungsmaschinen im Gasnetz**: Abgasturbolader einzeln, Bi-Turbo parallel, Twin-Scroll,
  Registeraufladung (sequenziell), VTG; Kompressor Roots, Schraube, Radial; Compound (Roots + Turbo).
  Verdichter aus einem editierbaren Kennfeld (Presets oder aus Radgeometrie über die Euler-Gleichung erzeugt),
  Turbine über Schluckkennlinie und U/c₀, Läuferträgheit (Turboloch), Lagerreibung, Pump- und Stopfgrenze
  (Greitzer-Modell: Pumpen entsteht als Schwingung), Überdrehzahl, Wastegate mit Feder und Steuerdruck
  (Taktventil), Schubumluftventil (Umluft oder Abblasen), Ladeluftkühler mit Wirkungsgrad, Druckverlust und
  Wärmekapazität (Heat Soak). Builder-Bereich *Aufladung* mit Kennfeld-Plot und Betriebspunkt.
- **Klopfen**: Douaud-Eyzat-Zündverzug mit Kalghatgi-Oktanindex, Livengood-Wu-Integral im Endgas – abhängig von
  Oktanzahl, Ansaug-/Ladelufttemperatur, Verdichtung, Zündwinkel und λ. Klopfintensität (MAPO) je Zylinder.
- **Zyklenschwankungen** (abschaltbar, reproduzierbar mit Startwert): Streuung von Brennverzug und Brenndauer,
  wächst mit Restgas und Magerkeit; schnelle Zyklen klopfen zuerst.
- **ECU**: Ladedruck-Sollkennfeld (n × Pedal), Vorsteuerung Wastegate-Tastverhältnis bzw. VTG-Stellung, PID mit
  einstellbarem P/I/D und Anti-Windup, Überladedruck-Abschaltung, Registerumschaltung, Kompressor-Bypass/-Kupplung;
  zylinderselektive Klopfregelung (Erkennungsschwelle, Rücknahme je Ereignis, max. Rücknahme, Rückregelrate) über
  ein Klopfsensor-Modell mit drehzahlabhängigem Grundgeräusch; Anti-Lag. Turbo-Basiskalibrierung des Turbo-R4
  (`scripts/calibrateTurbo.ts`, klopfbegrenzt).
- **Instrumente**: Ladedruck, Ladelufttemperatur vor/nach LLK, Turbodrehzahl, Klopfrücknahme je Zylinder,
  Öldruck, Kolben- und Auslassventiltemperatur, MAPO; 29 neue Logger-Kanäle.
- **Schadensmodell**: Dauerklopfen → Ringsteg/Kolben; mager + heiß → Kolbenboden schmilzt, Auslassventil verbrennt;
  Überdrehzahl → Ventil-Kolben-Kontakt (Freigang aus der Geometrie), Ventilflattern, Pleuelbruch durch Massenkräfte;
  Zylinderdruck über der Grenze → Kopfdichtung; Turbo-Überdrehzahl → Rad geborsten; Öldruckverlust → Lagerschaden.
  Schäden wirken auf die Simulation zurück (Undichtigkeit, blockierter Lader, Motor steht). **Obduktion**: was ist
  wann mit welchen Werten passiert, Ermüdungszustand aller Bauteile; **Reset** („Motor erneuern“).
- **Validierung**: Läufer-Leistungsbilanz, Verdichteraustrittstemperatur gegen Isentropen-Wirkungsgrad, Energie-
  und Massenbilanz mit Lader, Moment ∝ Ladungsdichte, LLK-Wirkungsgrad, Grundladedruck über die Feder, Turboloch
  und Einfluss der Trägheit, Roots-Ladedruck, Douaud-Eyzat gegen Handrechnung, Oktan-/Temperatur-/Zündeinfluss
  auf das Klopfen, COV(p_mi), ECU-Ladedruck- und Klopfregelung, Schadensgrenzen gegen Handrechnung.

### Phase 6 enthält

- **Diesel mit Direkteinspritzung**: Kraftstoff wird zum Spritzbeginn in den geschlossenen Zylinder gegeben
  (Verdampfungswärme aus der Ladung), Zündverzug nach Hardenburg & Hase (Cetanzahl, Druck, Temperatur,
  Kolbengeschwindigkeit), Brennverlauf nach Watson mit vorgemischtem und diffusionsgesteuertem Anteil – ein
  langer Zündverzug (kalt, niedrige Cetanzahl) gibt mehr vorgemischte Verbrennung und steileren Druckanstieg.
  Last über die Menge (λ), „Zündzeitpunkt“ ist beim Diesel der Spritzbeginn. Serienmotor VW 1.9 SDI.
- **Validierung**: Energie-/Massenbilanz mit Einspritzung in den Zylinder, Zündverzug gegen Handrechnung,
  Verbrauch, Spitzendruck und Abgastemperatur gegen Lehrbuchbereiche, Trends für Menge und Spritzbeginn.
- **Grenzen**: Einspritzverlauf, Strahlausbreitung und Ruß/NOx werden nicht gerechnet; die Watson-Brenndauer ist
  in °KW drehzahlunabhängig (Bezugsdauer 125 °KW). Die Rauchgrenze steckt deshalb in der Volllastmenge (λ über
  Drehzahl) des Presets. Die Standalone-ECU steuert nur Ottomotoren.
- **OEM-Momentenstruktur** (ECU → Einstellungen → „Momentenstruktur (OEM)“, nach Bosch ME7): Das Fahrpedal
  wird zum Wunschmoment in % des Volllastmoments (Kennfeld „Fahrerwunsch-Moment“), begrenzt durch die
  Momentenbegrenzung. Mit dem Verlustmoment (Reibung, Ladungswechsel; Kennlinie „Verlustmoment“) wird daraus die
  Soll-Füllung. Der **Luftpfad** stellt die Drosselklappe mit einer Vorsteuerung DK = g · Füllung · Drehzahl
  (gedrosselte Strömung: Querschnitt ∝ Luftmassenstrom), adaptiert g und schaltet nahe Volllast voll auf.
  Bei Turbomotoren folgt der Ladedruck-Sollwert der Soll-Füllung. Der **Zündpfad** nimmt einen
  Füllungsüberschuss sofort über den Zündwirkungsgrad η = 1 − 4,5·10⁻⁴·Δ² weg, z. B. beim Gaswegnehmen
  (Saugrohr leert sich verzögert), oder hält eine **Momentenreserve** (mehr Luft, spätere Zündung) unter Last
  und im Leerlauf. Getestet: Moment an der Kupplung ±5 Prozentpunkte um den Wunsch, volles Pedal = Volllastmoment,
  Reserve 10 % → Füllung ×1,1 bei Zündwirkungsgrad 1/1,1, Gaswegnehmen: Moment im ersten Arbeitsspiel deutlich
  stärker reduziert als bei der klassischen E-Gas-Kennlinie.
  Grenze: Der Zündwirkungsgrad bezieht sich auf den Basis-Zündwinkel (kein eigenes Optimal-Zündkennfeld); liegt
  die Basis nicht genau bei MBT, gibt die Reserve im Modell etwas mehr Moment als vorgesehen.
- **Bauarten** (Kinematik-Abstraktion im Kern): Jeder Zylinder bzw. jede Kammer rechnet im Arbeitsspielwinkel
  θ ∈ [−360°, 360°) mit 0 = Zünd-OT. Die Welle dreht je Grad Arbeitsspiel um k Grad: Viertakt k = 1,
  Zweitakt k = ½ (ein Arbeitsspiel je Umdrehung), Wankel k = 1,5 (ein Kammer-Arbeitsspiel je drei
  Exzenterwellen-Umdrehungen). Zeitschritt, Drehmoment (dx/dφ nach dem Wellenwinkel), Reibmitteldruck, Luft- und
  Kraftstoffdurchsatz, Prüfstand, ECU und Schadensmodell rechnen mit k bzw. den Umdrehungen je Arbeitsspiel.
  Der Zündwinkel wird immer in Grad Welle angegeben (°KW bzw. °EW).
- **Zweitakt** (Bauart „Zweitakt“, `twoStroke.*`): Auslass- und Überströmschlitze werden vom Kolben gesteuert,
  wirksame Fläche = C_d · Breite · freigegebene Höhe aus der exakten Kurbeltrieb-Kinematik. Die Kurbelkammer ist
  ein eigener Gasknoten mit veränderlichem Volumen (Kurbelkammer-Verdichtung); die Pumparbeit p·dV geht in die
  Arbeitsbilanz ein, das Drehmoment rechnet mit p_Zyl − p_KK. Einlass über eine Membran als Rückschlagventil
  (Öffnung ∝ Δp). Spülung nach dem Exponentialmodell: Anteil verbrannter Gase im Auslassstrom
  x_aus = 1 − (1 − x_b)^n (n = 1 vollständige Vermischung, n → ∞ Verdrängung). Ausgewiesen werden
  Fanggrad (trapping efficiency), Spülgrad (scavenging efficiency), Liefergrad, mittlerer Kurbelkammerdruck und
  Pumparbeit. Resonanzauspuff je Zylinder als 1D-Rohrkette: Krümmer, Diffusor, Bauch, Gegenkonus, Endrohr,
  Schalldämpfer; die Konusse sind in je fünf Stufen aufgelöst. Die Sidebar zeigt Steuerwinkel, Vorauslass,
  Schlitzhöhen und die effektive Verdichtung ab Auslass-Schließt.
- **Wankel** (Bauart „Kreiskolben“, `geometry.rotary`, `rotaryPorts.*`): drei Kammern je Läufer, Kammervolumen
  V(θ) = V_min + V_h/2·(1 − cos θ) mit V_h = 3√3·R·e·b. Seiteneinlass und Umfangsauslass sind Schlitze mit
  Steuerzeiten in °EW. Wandflächen: Trochoidenbogen, Läuferflanke mit Mulde, Seitenteile. Der Brennraum ist lang
  und flach, deshalb verlängert ein Flammenweg-Faktor die Brenndauer. Hubraumangabe wie bei Mazda:
  Kammervolumen × Läuferzahl.
- **Serienmotoren**: Yamaha RD 350 LC (Zweitakt-Twin mit Resonanzauspuff) und Mazda 13B (Zweischeiben-Wankel),
  siehe Tabelle in Phase 7.
- **Grenzen Zweitakt/Wankel**: Einzonen-Spülmodell (kein Kurzschluss-Strömungsfeld, keine Spülverluste über
  die Zeit aufgelöst); Konusse als Stufen; die Steuerzeit des RD-Auslasses ist im Modell früher als die
  Schlitzoberkante (Nebenauslässe und allmählich öffnender Stegschlitz fehlen); keine Auslasssteuerung (YPVS),
  keine Gemischschmierung (Öl im Kraftstoff), keine Dichtleisten-Leckage und kein Übertritt zwischen den
  Wankelkammern, keine Doppelzündung (Leading/Trailing) beim Wankel. Die Standalone-ECU und der Prüfstand
  arbeiten mit beiden Bauarten; die Ventiltrieb-Gruppen werden für Schlitzmotoren ausgeblendet.

### Phase 7 enthält

- **Serienmotoren** (Auswahl oben in der linken Leiste): Motor, Volllast-Betriebspunkt bei Nennleistung und die
  klopfbegrenzten MBT-Zündwinkel für den Prüfstand werden geladen.

  | Motor | Fahrzeug | Hersteller | Simulation | Abweichung P / M |
  |---|---|---|---|---|
  | Honda K20A2, 2,0 l R4 i-VTEC | Civic Type R (EP3) | 147 kW / 196 Nm (EWG) | 147,0 kW / 194 Nm | 0,0 % / −0,8 % |
  | Mazda B6ZE, 1,6 l R4 16V | MX-5 (NA) 1.6 | 85 kW / 136 Nm (DIN) | 88,2 kW / 143 Nm | +3,8 % / +5,1 % |
  | BMW S54B32, 3,2 l R6 Doppel-VANOS | M3 (E46) | 252 kW / 365 Nm (EWG) | 233,0 kW / 340 Nm | −7,5 % / −6,9 % |
  | GM LS3, 6,2 l V8 OHV | Corvette (C6) | 321 kW / 575 Nm (SAE) | 305,9 kW / 566 Nm | −4,7 % / −1,5 % |
  | VW EA113 2.0 TFSI (BWA) | Golf V GTI | 147 kW / 280 Nm (EWG) | 153,0 kW / 273 Nm | +4,1 % / −2,3 % |
  | VW 1.9 SDI (AQM), Saugdiesel | Golf IV SDI | 50 kW / 133 Nm (EWG) | 51,2 kW / 132 Nm | +2,5 % / −0,4 % |
  | Yamaha RD 350 LC (4L0), Zweitakt-Twin | RD 350 LC | 34,6 kW / 40 Nm (DIN) | 33,6 kW / 41 Nm | −3,0 % / +3,6 % |
  | Mazda 13B, Zweischeiben-Wankel 2 × 654 cm³ | RX-7 (FC) | 109 kW / 187 Nm (SAE) | 107,7 kW / 193 Nm | −1,2 % / +3,2 % |
  | BMW M52B28, 2,8 l R6 Einlass-VANOS | 328i (E36) | 142 kW / 280 Nm (EWG) | 148,5 kW / 266 Nm | +4,6 % / −4,9 % |
  | BMW N55B30T0, 3,0 l R6 Twin-Scroll-Turbo | M2 (F87) | 272 kW / 465 Nm (EWG) | 273,5 kW / 474 Nm | +0,6 % / +2,0 % |
  | BMW B58B30M1, 3,0 l R6 Twin-Scroll-Turbo | M340i (G20) | 275 kW / 500 Nm (EWG) | 284,4 kW / 486 Nm | +3,4 % / −2,9 % |
  | BMW S58B30T0, 3,0 l R6 Biturbo | M3 Competition (G80) | 375 kW / 650 Nm (EWG) | 388,4 kW / 647 Nm | +3,6 % / −0,5 % |
  | Formel-1-V10 3,0 l (typische Werte 2004/05) | – | ≈ 690 kW / ≈ 370 Nm (Fachpresse) | 570 kW / 297 Nm | −17,4 % / −19,7 % (Band ±25 %) |

  Veröffentlicht sind Bohrung, Hub, Verdichtung, Bauform, Ventiltrieb und – teilweise – Ventilgrößen. Was die
  Hersteller nicht veröffentlichen (Kanaldurchfluss, Nockendaten, Rohrlängen, VANOS-/Ladedruck-Sollwerte), ist
  geschätzt und je Motor in der Oberfläche und in `src/physics/presets/presets.ts` aufgeführt. Die Validierung
  rechnet die Volllastkurve bei den Bezugsbedingungen der jeweiligen Norm (EWG/SAE: 99 kPa trocken, 25 °C;
  DIN 70020: 101,3 kPa, 20 °C) und vergleicht Maximum von Leistung und Moment mit der Herstellerangabe.
- **Trainingsmodus** (Reiter *Training*): 10 Werkstattaufträge mit Kundenbeanstandung. Im Standardmotor steckt
  jeweils ein versteckter Fehler: Kühlmittel-, MAP- oder Lambdasensor falsch, Einspritzventil verstopft,
  Kraftstoffdruck zu niedrig, Zündspule defekt, Zahnriemen übergesprungen, Katalysator oder Luftfilter zugesetzt,
  falscher Kraftstoff. Sensor- und Aktorfehler sitzen im Kabelbaum zwischen ECU und Motor
  (`src/physics/ecu/faults.ts`): Die ECU rechnet weiter mit ihrer Abstimmung, die Symptome (Gemischabweichung,
  Adaption, Klopfrücknahme, Aussetzer, Leistungsverlust) entstehen aus der Physik. Diagnose aus einer Liste,
  Hinweise auf Abruf, Punktewertung und Erklärung Ursache → Physik → Symptom → Werkstattprüfung.
- **Validierung**: Volllastkurven der dreizehn Serienmotoren gegen Herstellerangaben (±8 %; Formel-1-V10 ±25 %, siehe unten), Hubraum aus
  Bohrung/Hub, klopffreie Werks-Zündwinkel; Fehlerbilder: Sensorfehler wirken nur auf die ECU-Sicht, tote
  Zündspule kostet am Prüfstand etwa einen Zylinder, verstopfter Kat/Luftfilter und versetzte Steuerzeiten
  zeigen das Lehrbuch-Symptom.

Validierungsbericht (Phase 1 bis 5 und 7, automatisch erzeugt mit `npm run validate`):
[`docs/validation-report.md`](docs/validation-report.md).

Alle physikalischen Annahmen mit Formeln und Quellen: [`docs/physik-annahmen.md`](docs/physik-annahmen.md).

### Prüfstandsbetrieb: Gaspedal, Dauerlauf, Live-Abstimmung, Dashboard

- **Gaspedal**: Pedal mit Maus/Touch ziehen, Mausrad, Pfeiltasten oder 0/50/100-Tasten. Optional mit
  Federrückstellung. Es wirkt im Prüfmodus *Manuell* und *Dauerlauf*. Mit ECU ist es das Fahrpedal (über die
  Pedalkennlinie/Momentenstruktur), ohne ECU direkt die Drosselklappe.
- **Dauerlauf / Prüfprogramm** (Prüfmodus): Schritte aus Drehzahl, Pedal, Rampenzeit und Haltezeit, mit n
  Durchläufen oder endlos. Vorlagen: Warmlauf + Volllast-Dauerlauf, Wechsellast, Nennleistung.
  - **Zeitraffer k**: Temperaturen (Kühlmittel, Öl, Kolben, Ventile, Turbine) und Bauteilbelastung
    altern k-mal schneller, die Programmuhr läuft k-mal schneller. Die Motormechanik (Drehzahl, Füllung)
    bleibt echtzeitnah, weil sie in Sekunden einschwingt, die Wärmekapazitäten aber Minuten brauchen.
    Ein 30-min-Dauerlauf ist so mit 60× in etwa einer halben Minute Simulationszeit sichtbar.
  - Der Bediener kann das Pedal jederzeit übernehmen („Pedal ans Programm zurückgeben“).
  - Der Verlauf von Kolben-, Ventil-, Abgas-, Öl- und Kühlmitteltemperatur wird über der Dauerlauf-Zeit
    aufgezeichnet.
- **Live-Änderungen**: Während einer Messung gehen Änderungen nach 150 ms an den laufenden Motor.
  - ECU: alle Kennfelder und Einstellungen (die gelernte Adaption bleibt erhalten).
  - Motor: Einspritzventile (z. B. Durchfluss), Verbrennung, Wärmeübergang, Reibung und Grenzwerte.
  - Alle übrigen Motordaten – Bohrung, Hub, Pleuel, Verdichtung, Ventile und Nocken, Saug- und Abgasrohre,
    Aufladung, Massen, Kraftstoff – wirken ebenfalls im Lauf (nach 400 ms): Der Gasnetz-Kern wird zwischen
    zwei Arbeitsspielen neu aufgebaut und läuft vier Arbeitsspiele am aktuellen Betriebspunkt ein. Drehzahl,
    Bremse, Kühlmittel- und Öltemperatur, ECU-Zustand, Schäden und Prüfprogramm laufen weiter. Die ECU wird
    dabei nicht angepasst – wie am echten Motor nach einem Umbau ohne Neuabstimmung (z. B. mehr Hubraum →
    magerer, bis die Adaption oder der Abstimmer nachzieht). Die Schwungmasse geht in die Energiebilanz und
    den Drehzahlregler ein. Nur Zylinderzahl und Bauart (Viertakt/Zweitakt/Wankel) brauchen eine neue
    Messung; ein Hinweis sagt das.
- **Streckenfahrt** (Prüfmodus, `src/physics/dyno/road.ts`): ein virtuelles Fahrzeug mit Fahrer fährt eine
  Strecke ab; der Prüfstand lässt den simulierten Motor der Fahrzeugdrehzahl folgen (Straßenlastsimulation
  nach dem Drehzahlfolge-Verfahren, nur Motorprüfstand).
  - Prüfstand: In diesem Modus arbeitet die Belastungsmaschine als **Vier-Quadranten-Asynchronmaschine** (wie
    reale dynamische Prüfstände): Sie bremst und schleppt den Motor auch an – im Schubbetrieb, beim Bremsen
    und beim Runterschalten mit Zwischengas folgt die Motordrehzahl dem Fahrzeug. Das Motormoment des
    laufenden Arbeitsspiels geht als Vorsteuerung in den Drehzahlregler ein (Lastsprünge ohne Nachlauf).
  - Fahrwiderstände: Luft ½ρ·c_w·A·v², Rollwiderstand f·m·g·cos α, Steigung m·g·sin α, Getriebeschlepp;
    Antrieb c·i·M/r mit Getriebewirkungsgrad und reduzierter Masse (Räder, Antriebsstrang, Motor im
    jeweiligen Gang).
  - Reifen: Zugkraft mit dynamischer Achslastverlagerung F ≤ μ·m·g·ψ / (1 ∓ μ·h/l) (Heckantrieb gewinnt,
    Frontantrieb verliert, Allrad μ·m·g), Bremsverzögerung höchstens μ·g, Kurvengeschwindigkeit aus dem
    Kurvenradius v = √(μ·g·R) – ein Fahrzeug mit mehr Haftung fährt schneller durch dieselbe Kurve.
  - Fahrer: Vollgas bis zum eingestellten Maximum, rechtzeitig hart Bremsen vor Kurven und Tempolimits
    (v² − v_lim² = 2·a·s), dabei Schub und Runterschalten Gang für Gang, mit Teilgas durch die Kurve
    (PI-Regler auf die Kurvengeschwindigkeit), am Kurvenausgang progressiv Gas (≤ 2,5 /s), dann wieder Gang
    für Gang hoch. Anfahren aus dem Stand mit schleifender Kupplung.
  - Getriebe: Handschaltung/sequenziell mit Zugkraftunterbrechung (Kupplung offen, Gas weg, Zwischengas)
    oder Doppelkupplung/Automatik als Lastschaltung (das Moment geht ohne Unterbrechung auf den neuen Gang
    über).
  - Strecken: **Grand-Prix-Kurs** (5,5 km, 12 Kurven von der 15-m-Spitzkehre bis zum 250-m-Bogen, Bergauf
    und Bergab – ständige Lastwechsel), Rundkurs einfach, Passstraße (10 km mit 8 %), Autobahn Vollgas,
    Landstraße, Beschleunigung. Abschnitte (Länge, Steigung, Tempolimit, Kurvenradius) sind frei
    editierbar; die Tabelle zeigt die Kurvengeschwindigkeit für das gewählte Fahrzeug.
  - Fahrzeuge mit Masse inkl. Fahrer, Antrieb, Schwerpunkt und Getriebe: Kompaktwagen (Front, 6-Gang Hand,
    1250 kg), Sportcoupé (Heck, 7-Gang-DKG, 1600 kg), Reiselimousine (Allrad, 8-Gang-Automatik, 1850 kg),
    Formelwagen (Heck, sequenziell, 620 kg, ohne Abtrieb). Geschätzte Werte.
  - Plausibilität: N55 aus dem M2 (Vorlage) im Sportcoupé: 0–100 km/h 4,7 s, 0–200 km/h 14,0 s,
    Viertelmeile 12,7 s bei 190 km/h (Werksangaben/Messungen M2 DKG: ≈ 4,3 s, ≈ 14,5 s, ≈ 12,6 s).
  - **Rechengeschwindigkeit**: Jedes Arbeitsspiel wird mit voller Gasdynamik gerechnet; bei großen Motoren
    ist das 10–20× langsamer als Echtzeit. Mit „Schnell“/„Sehr schnell“ steht bei gleichmäßiger Fahrt ein
    gerechnetes Arbeitsspiel für mehrere (bis ≈ 50/120 ms): Mechanik, Turbolader-Drehzahl,
    Ladeluftkühler, Wärme, Verbrauch und Verschleiß laufen für die ganze Zeit weiter. Beim Anfahren,
    Schalten, Bremsen und bei Pedalwechseln wird jedes Arbeitsspiel gerechnet. Beispiel M2 auf 1 km:
    Rechenzeit 422 s → 143 s, Zeiten auf 0,6 % gleich. Die Statuszeile zeigt Fahrzeit und Rechenfaktor.
  - Mit **Zeitraffer** altern Temperaturen und Bauteile k-mal schneller; der Kilometerzähler zählt die
    Belastungs-Kilometer. So zeigt „Autobahn Vollgas“ mit Schadensmodell, wie viele Kilometer Volllast der
    Motor hält – der Lauf endet beim Motorschaden.
  - Ergebnis: Rundenzeiten, Laufleistung, V_max und Schnitt, 0–100/0–200 km/h, Viertelmeile, Verbrauch in
    l/100 km, Volllastanteil, Schaltvorgänge.
  - **Fahrtwind** (Standard an): Wasserkühler (mit Lüfter), Ladeluftkühler und Motorraum sehen die
    Fahrgeschwindigkeit statt der Konditionieranlage des Prüfstands. Ladeluftkühler: Leitwert
    ∝ (u/20 m/s)^0,8 des Prüfstandsgebläses (mind. 12 % im Stand) – bei 200 km/h kühlt er besser als
    auf dem Prüfstand, in langsamen Passagen und im Stand staut sich die Wärme im Kern. Motorraum: belüftet
    mit der Kühlerluft (≈ ¼ der Fahrgeschwindigkeit, mind. 1,5 m/s), beheizt von Kühlerabwärme, Motorblock
    und Krümmer, Zeitkonstante 60 s; der Luftfilter saugt ≈ 35 % Motorraumluft (gleiche absolute Feuchte).
    Kanäle: Ansaugluft (Luftfilter), Motorraum, LLK-Netz. Ergebnis N55 im Sportcoupé auf dem
    Grand-Prix-Kurs, 2 Runden bei 25 °C: Motorraum steigt auf 45 °C, Ansaugluft auf 32 °C, Kühlmittel
    ≈ 99 °C statt 90 °C; die Rundenzeiten bleiben auf 0,1 s gleich (162,0/157,0 s) – der bessere
    Ladeluftkühler auf den Geraden gleicht die wärmere Ansaugluft weitgehend aus. Spürbar wird der Hitzestau bei
    langsamer Fahrt, im Stand, an heißen Tagen und bei langen Läufen mit Zeitraffer.
  - **Wetter / Höhe** (Vorlagen in der Streckenfahrt): Normal, Hitze 38 °C, Kalt 2 °C, 1000/2000/3000 m
    mit dem Luftdruck der Normatmosphäre. Wirkt auf Füllung, Klopfen, Turbolader, Luftwiderstand und
    Reifen.
  - **Reifen**: Straßen-, Sport-, Semi-Slick- und Slick-Reifen mit Arbeitsfenster (60/80/90/100 °C). Der
    Reibwert fällt außerhalb des Fensters (kalte Slicks bis −40 %). Laufflächentemperatur aus Schlupf in
    Antrieb, Bremse und Kurve gegen die Fahrtwindkühlung; Start vorgewärmt oder mit Umgebungstemperatur.
    Der Fahrer passt Kurven- und Bremspunkte dem aktuellen Grip an.
  - **Traktions- / Launch Control** (Standard an): Antriebskraft am Haftungsmaximum. Aus: Zu viel Moment
    lässt die Räder durchdrehen (Gleitreibung ≈ 80 % der Haftung, Motor dreht ≈ 15 % hoch, Reifen heizen).
    Kanäle: Reifentemperatur, Reibwert μ, durchdrehende Räder. M2, 1/4 Meile: mit Launch Control 60 ft
    2,39 s / 12,64 s; ohne 2,66 s / 13,22 s; mit kalten Reifen (28 °C) 2,63 s / 13,33 s.
  - **Zeitzettel A/B**: Im Ergebnis eines Drag-Laufs einen gespeicherten Lauf als B wählen – Zeiten,
    Geschwindigkeiten und Differenz je Marke (grün = A schneller).
  - **Drag Race** 1/8, 1/4 und 1/2 Meile: stehender Start mit Launch-Drehzahl, Vollgas. Der **Zeitzettel**
    zeigt 60 ft, 330 ft, 1/8 Meile, 1000 ft, 1/4 Meile und 1/2 Meile mit Zeit und Geschwindigkeit
    (innerhalb des Zeitschritts interpoliert). M2 im Sportcoupé: 60 ft 2,39 s, 1/8 Meile 8,44 s bei
    152 km/h, 1/4 Meile 12,65 s bei 190 km/h.
  - **Vmax-Messung** (20 km Gerade): Vollgas durch alle Gänge, bis die Beschleunigung über 2 s unter
    0,05 m/s² fällt. Ergebnis: Höchstgeschwindigkeit, Gang, Drehzahl, Begrenzung durch Luftwiderstand oder
    Drehzahl (im letzten Gang nimmt der Fahrer am Begrenzer das Gas zurück) und die hochgerechnete
    Gleichgewichtsgeschwindigkeit. K20A2 im Kompaktwagen: 222 km/h im 6. Gang bei 6530 1/min
    (luftwiderstandsbegrenzt).
- **Spielwiese: Sprit · Dampf · Zündung** (zuschaltbar unter den Instrumenten): drei Regler für mehr/weniger
  Kraftstoff (±30 %), Ladedruck (−1 … +1,5 bar) und Zündung (±15°), live auch während der Messung. Ohne ECU
  wirken sie auf λ, die Zündkennlinie und den Ladedruckregler des Prüfstands (ohne Prüfstands-Soll vom
  Federdruck des Wastegates aus), mit ECU auf Einspritzmenge, Zündwinkel und das Ladedruck-Soll der ECU.
  Klopfregelung, Überladedruck-Abschaltung und Schadensmodell bleiben aktiv.
- **Spielwiese: Wasser · Wasser-Methanol · Lachgas** (gleiche Box, eigene Regler):
  - **Wasser** und **Wasser-Methanol 50/50** (0–60 % der Kraftstoffmasse) werden mit dem Kraftstoff in die
    Saugkanäle gesprüht. Die Verdampfungswärme (2,44 MJ/kg Wasser, 1,17 MJ/kg Methanol) wird zu ≈ 40 % im
    Kanal der Ladung entzogen (mehr Luft im Zylinder), der Rest während der Verdichtung (−150 … −30 °KW):
    kühleres Endgas, weniger Klopfneigung, kühleres Abgas. Ohne den Klopfabstand zu nutzen bringt Wasser
    nur wenige Prozent; die Leistung kommt über frühere Zündung oder mehr Ladedruck.
    Beispiel K20A2 6000 1/min, 30 % Wasser: +2 % Leistung, T_IVC −21 K, Endgas −90 K,
    Klopfintegral 0,55 → 0,32.
  - Methanol wird als Kraftstoff gleichen Heizwerts (19,9 MJ/kg) plus Wasser abgebildet (Energie,
    O₂-Bedarf, CO₂/H₂O auf wenige % genau): Es verbrennt mit (das Gemisch wird fetter) und hebt die
    Oktanzahl nach Massenanteil mit den Mischoktanzahlen ROZ 129 / MOZ 102.
  - **Lachgas** (Nenngröße der Düse 0–300 PS, 100 PS ≈ 2,2 kg/min N₂O): scharf erst bei ≥ 90 % Gas und ab
    einer einstellbaren Drehzahl. Das N₂O kommt flüssig aus der Flasche und verdampft (0,25 MJ/kg Kühlung).
    Es geht als N₂ + ½O₂ (Atome exakt) ins Saugrohr; seine Bildungsenthalpie (+1,86 MJ/kg) wird beim
    Zerfall in der Flamme frei, anteilig zur verbrannten Masse. „Nass“ spritzt Kraftstoff für den
    Lachgas-Sauerstoff beim eingestellten λ dazu, „trocken“ nicht (der Motor magert ab). Das N₂O-Gas
    verdrängt einen Teil der Luft. Beispiel K20A2 6000 1/min: 1 kg/min +45 PS, 2 kg/min +89 PS bei
    gleichem λ, Spitzendruck 64 → 90 bar.
  - **Lachgas-Flasche** (1,1 / 2,3 / 4,5 / 6,8 kg): flüssiges N₂O unter seinem Dampfdruck (ESDU 91022:
    50,5 bar bei 20 °C, 63 bar bei 29 °C). Die Düse ist für 900 psi (62 bar) bemessen, der Durchfluss geht mit
    √Δp. Beim Schuss verdampft in der Flasche Lachgas nach – sie kühlt ab, Druck und Schub fallen
    (4,5 kg, 100 PS, 10 s ohne Heizung: ≈ −7 bar). Die Flaschenheizung (400 W, 29 °C) holt das zwischen den
    Läufen wieder auf. Bei ≈ 4 % Rest ist die Flüssigkeit verbraucht: Flasche leer, Schub aus. „Flasche
    füllen“ setzt sie zurück; die Box zeigt Inhalt, Druck, Temperatur und die Vollgas-Sekunden je Füllung.
  - **Klopfabstand nutzen** (Schalter, ohne ECU mit Prüfstands-Klopfregelung; einstellbar auch in der
    Klopfregelung): Der Prüfstand stellt die Zündung ohne Klopfen über die Kennlinie hinaus vor (max. +10°),
    bis es klopft oder bis zum besten Drehmoment (MBT, CA50 ≈ 8° n.OT). Grüne Balken in der Klopfanzeige.
    N55 bei 4000 1/min Volllast: ohne Wasser +1° bis zur Klopfgrenze, mit 30 % Wasser +3,5° (450 → 455 Nm,
    Abgas −35 K). Der große Leistungsgewinn mit Wasser kommt in der Praxis über mehr Ladedruck.
  - Kanäle: Wasser-/Methanol-Einspritzung [kg/h], Lachgas [kg/min], Lachgas verbraucht [kg], Flascheninhalt,
    -druck und -temperatur.
- **Dashboard** (Reiter): frei zusammenstellbares 12-Spalten-Raster für große und breite Bildschirme
  (Vollbild-Taste). Auf dem Handy werden die Widgets zweispaltig gestapelt.
  - Widgets: Rundinstrument und Digitalanzeige je Messkanal, Zeitverlauf (bis 5 Kanäle, Zeitfenster
    wählbar), Gaspedal & Bedienpult, Start/Stopp, Dauerlauf-Programm, ECU-Kennfeld live mit
    Betriebspunkt, ECU-Live-Panel, Bauteiltemperaturen.
  - Bearbeiten: Widgets per Drag & Drop sortieren, Größe an der Ecke ziehen, Kanal und Skala einstellen.
  - Layout-Vorlagen (Dauerlauf, Abstimmung, Leistung). Das Layout wird im Browser gespeichert.
- **Skins**: Nacht (Standard), Carbon/Rot, Racing Green, OEM Blau, Violett/Lime, Hoher Kontrast, Hell
  (Werkstatt). Auswahl oben rechts; sie wird gespeichert.

### Auswertung: Klopfregelung des Prüfstands, Maximalwerte, Prüfbericht als PDF

- **Klopfregelung des Prüfstands** (ohne ECU, Gruppe „Aufladung, Klopfen & Schäden“, standardmäßig an):
  Der Prüfstand wertet die Klopfintensität (MAPO aus der Zylinderdruck-Indizierung) je Zylinder aus.
  Über der Schwelle (Standard 0,3 bar) nimmt er die Zündung um einen Schritt zurück (Standard 1,5°, maximal
  12°) und gibt sie danach langsam wieder frei (1°/s). Die Rücknahme wirkt auf die Zündkennlinie und die
  Spielwiese. Sie erscheint in den Kanälen kr1…kr8, im Klopfbalken „(Prüfstand)“ und im aufgezeichneten
  Zündwinkel. Mit ECU regelt die ECU.
- **Abgastemperatur wie gemessen**: Der Kanal „Abgastemperatur (Thermoelement)“ und die KPI „EGT
  (Messfühler)“ zeigen jetzt, was ein 3-mm-Mantelthermoelement im Krümmer anzeigt – nicht mehr die
  massengemittelte Gastemperatur. Der Fühler sieht die konvektionsgewichtete Temperatur (Wärmeübergang
  nach Churchill–Bernstein im pulsierenden Strom: die heiße Vorauslassphase bringt viel Masse, aber wenig
  Messzeit) und verliert Wärme durch Strahlung an die kältere Rohrwand (ε = 0,8); dazu eine Zeitkonstante
  von 1 s. Er liest dadurch 50–70 K unter dem Massenmittel, wie in der Literatur (Heywood Kap. 6.5/14.4).
  N55 bei 6500 1/min: Gas 1018 °C, Fühler 959 °C; K20A2 bei 7400 1/min: Gas 938 °C, Fühler 875 °C.
  Die Gastemperatur (massengemittelt), die Gastemperatur am Auslassventil und die vor der Turbine
  bleiben als eigene Kanäle; die Bauteilbelastung rechnet weiter mit dem Gas.
- **Maximalwerte mit Drehzahl** (Ergebnis): Die Tabelle zeigt die Höchstwerte von Leistung, Drehmoment,
  Abgas-, Kolben-, Ventil-, Kühlmittel-, Öl- und Ladelufttemperatur, Ladedruck, Laderdrehzahl,
  Spitzendruck, Klopfintensität und Klopfrücknahme sowie fettestes/magerstes λ und den niedrigsten
  Öldruck. Zu jedem Wert stehen die Drehzahl und die Zeit, bei der er auftrat.
- **Prüfbericht als PDF** (Knopf „📄 Prüfbericht (PDF)“ im Ergebnis):
  - Vorlagen: Leistungsdiagramm (kompakt), Kundenbericht Vorher/Nachher, Thermik & Bauteilschutz,
    Abstimmprotokoll, Dauerlauf/Streckenfahrt, vollständiger Prüfbericht.
  - Abschnitte einzeln an- und abwählbar: Kennwerte, Motordaten, Leistungsdiagramm (mit den im
    Vergleich gewählten Läufen), Messwerttabelle, Maximalwerte mit Drehzahl, Temperaturen, Gemisch/Zündung/
    Ladedruck, Klopfen je Zylinder, Streckenfahrt, Kennfeldraster, Motorzustand, Prüfstand & Abstimmung,
    Hinweise, Bemerkungen, Unterschriften.
  - Kopfdaten: Titel, Datum, Prüfstand/Firma und Prüfer (werden gemerkt), Kunde, Fahrzeug, Bemerkungen.
  - Diagramme werden als Vektorgrafik gezeichnet (A4, druckfertig), Tabellen brechen über Seiten um.
    Die Vorschau erscheint im Dialog; „PDF herunterladen“ speichert die Datei. Korrekturnorm und Einheiten
    folgen der Auswahl im Prüfstand. jsPDF wird erst beim ersten Bericht geladen.

### Lernen: Berater, Wissen und Tuning-Kurs

- **Berater „Stellschrauben“** (`src/physics/tuning/advisor.ts`): wertet live (Prüfstand, ECU-Ansicht, Dashboard-Kachel) bzw. nach dem Lauf die Messkanäle aus. Regeln für Klopfen, Kolben, Abgas vor Turbine/Auslassventil, mageres Gemisch, Lambda-Abweichung, Tastverhältnis, Ladedruck zu niedrig/hoch, Laderdrehzahl, Pumpgrenze, Ladeluft, Öl, Öldruck und Kühlmittel. Jede Meldung sagt, was gemessen wurde, warum es passiert, und nennt die Stellschrauben mit Richtung und Betrag („In der Zelle 4000 1/min / 180 kPa 2 ° zurücknehmen“). Die Knöpfe springen direkt ins passende Kennfeld bzw. in den Motor-Builder.
- **Wissen** (`src/physics/tuning/knowledge.ts`): Erklärungen zu Zündwinkel, Klopfen, Lambda, Füllung/VE, Einspritzventilen, Ladedruck und Wastegate-Regelung, Lader, Downpipe, Ladeluftkühler (Wirkungsgrad, Druckverlust, Volumen), Spülung, Abgas- und Kolbentemperatur, Öl. Jeweils mit Faustregeln und dem Ort der Einstellung in der App.
- **Tuning-Kurs** (Reiter „Tuning-Kurs“, `src/physics/tuning/course.ts`): sechs geführte Lektionen am Kursmotor (2,0 l Turbo, 440er Ventile, 0,8 bar Serie): Grundlagen (Zündung früher/später, mager unter Ladedruck), Stage 1 (nur Software), Stage 2 (Downpipe + großer Ladeluftkühler), größerer Lader + Einspritzventile (inkl. dem typischen Fehler „Ventile getauscht, ECU-Daten nicht“), Spülung/Nockenwelle, Thermik im Dauerlauf. Jeder Schritt erklärt, gibt eine Aufgabe und prüft nach der Messung automatisch: Der Kurs merkt sich, mit welchem Stand gemessen wurde, vergleicht mit dem Referenzlauf der Lektion und nennt Ziele wie Klopfrücknahme, Temperatur vor Turbine, Tastverhältnis und Laderdrehzahl. Der Fortschritt bleibt im Browser gespeichert.

### Überwachung: Warnlampen, Countdown, Ölkreislauf, zweiter Bildschirm, Thermodynamik

- **Warnlampen** am Prüfstand und im Dashboard: Klopfen, Abgastemperatur / Auslassventil, Spitzendruck gegen Kopfdichtungsgrenze, Kolben, Öltemperatur, Öldruck, Kühlmittel, Verschleiß, Turbolader, Begrenzer, Zündaussetzer. Die Zustände sind aus / Hinweis / Warnung / kritisch; „kritisch“ blinkt, außer bei reduzierter Bewegung.
- **Belastungs-Countdown**: Er zeigt, wie viele Sekunden der Motor die momentane Last noch aushält, bis das Öl seine Grenztemperatur erreicht (Standard 150 °C), der Kolben schmilzt oder das Auslassventil überhitzt. Öl und Ventil werden geschlossen gelöst. Beim Kolben läuft das steigende Öl mit. Ab einer Stunde zeigt er „dauerfest“.
- **Ölkreislauf und Verschleiß**
  - Die Ölviskosität (Vogel-Gleichung) bestimmt den Pumpendruck und das Überdruckventil.
  - Sie bestimmt die Fördermenge gesamt und durch die Lager.
  - Sie bestimmt den hydrodynamischen Reibanteil: Reibfaktor (μ/μ_ref)^0,5, begrenzt 0,5…3.
  - Die Verschleißrate ist das Produkt aus vier Faktoren:
    - Kolbengeschwindigkeit: (c_m / 15 m/s)².
    - Schmierfilm-Kennzahl Λ.
    - Öldruckreserve gegen den Bedarf (0,5 bar je 1000 1/min).
    - Öltemperatur über 130 °C (Verdopplung je 10 K).
  - Die Verschleißzonen sind „normal“, „erhöht“ und „hoch“; aufsummiert werden äquivalente Betriebsstunden.
  - Neue Messkanäle: oilFlow, oilVisc, oilFilm, fricFactor, fmep, wearRate, wearHours, ttOil, ttPiston, ttValve.
- **Zweiter Bildschirm**
  - Der Knopf „🖥 Zweiter Bildschirm“ (Prüfstand oder Dashboard) öffnet ein eigenes Fenster `?screen=dash`. Über die Window-Management-API wird es, wenn erlaubt, direkt auf dem zweiten Monitor platziert.
  - Das Fenster hat ein eigenes Layout mit Lampen, Instrumenten, Countdown, Ölpanel, Start/Stopp und Gaspedal.
  - Das Hauptfenster rechnet und muss offen bleiben. Beide Fenster sind über BroadcastChannel live synchron, in beide Richtungen.
- **Reiter „Thermodynamik“**
  - p-V-Diagramm (linear und doppelt-logarithmisch) mit idealem Gleichraumprozess.
  - T-s-Diagramm der geschlossenen Ladung.
  - Energiebilanz: Nutzarbeit, Reibung, Ladungswechsel, Wand, Abgas.
  - Wirkungsgrade.
  - Polytropenexponent über dem Kurbelwinkel.
  - Ölviskosität, Öldruck und Reibfaktor über der Temperatur.

### Bekannte Grenzen (bewusst, werden in späteren Phasen geschlossen)

- Keine Dissoziation im verbrannten Gas: Die Spitzentemperatur der verbrannten Zone liegt um ≈ 100–150 K zu hoch,
  der Einfluss auf die Arbeit beträgt ≈ 1–2 %. Ein Gleichgewichtsmodell kommt mit dem NOx-Modell (Phase 6).
- Zyklenschwankungen sind enthalten (Phase 5); Teilbrände und Zündaussetzer an der Mager-/Restgasgrenze entstehen
  daraus noch nicht, das stationäre Wirkungsgradoptimum liegt deshalb weiterhin etwas magerer (λ ≈ 1,3–1,4) als real.
- Rechenzeit: Der Vierzylinder mit vollständiger 1D-Abgasanlage (≈ 150 Gasknoten) braucht im Browser etwa das
  3-Fache der Echtzeit, ein V8 etwa das 7-Fache (Sim-Faktor wird angezeigt). Ein Prüfstandslauf von 10 s
  Simulationszeit dauert also etwa 30 s. Eine Portierung des Gasnetz-Kerns nach Rust/WASM ist für die
  Desktop-Version (Tauri) vorgesehen.
- Streckenfahrt: Längsdynamik ohne Abtrieb; Kurven über die Kurvengeschwindigkeit √(μ·g·R), ohne Querdynamik
  (kein kombinierter Schlupf beim Bremsen in die Kurve; Reifentemperatur als eine Laufflächentemperatur), kein Kupplungsverschleiß. Die
  Mechanik läuft mit dem Sim-Faktor des Motors – eine Runde Grand-Prix-Kurs dauert auch mit „Sehr schnell“
  einige Minuten Rechenzeit; der Zeitraffer beschleunigt nur Temperaturen und Verschleiß.
- Prüfstand: Innerhalb eines Arbeitsspiels ist die Drehzahl konstant (Drehschwingungen und Zwei-Massen-Schwungrad
  werden nicht in die Wellendynamik zurückgeführt). Die Bremse ist ein Modell erster Ordnung; Wirbelstrom-Wärme
  und Kühlwasser der Bremse werden nicht gerechnet.
- Rollenprüfstand: Schlupf ist quasistatisch (keine Reifen-Relaxationslänge), Verzahnungsverluste sind lastabhängig
  über einen konstanten Wirkungsgrad je Eingriff, Achsdynamik und Zurrgurte werden nicht berücksichtigt.
- Rohrwandtemperaturen werden vorgegeben, nicht aus einem Wandwärmemodell berechnet.
- Ventilfeder als Einmassenschwinger: Eigenschwingungen der Feder (Federschwingen, „surge“) sind nicht enthalten.
- ECU: rechnet einmal je Arbeitsspiel (reale Steuergeräte segmentsynchron je Zylinder); innerhalb eines
  Arbeitsspiels gelten für alle Zylinder dieselben Sollwerte, die Abschaltmuster wechseln je Arbeitsspiel.
- Das Zündkennfeld der Saugmotor-Basiskalibrierung ist MBT; der Standardmotor klopft mit Super Plus 98 erst knapp
  über MBT. Die Turbo-Kalibrierung ist klopfbegrenzt.
- Aufladung: Die Strömungsmaschinen sind quasistationär (Kennfeld je Zeitschritt), nur Läufer und Greitzer-Leitung
  sind dynamisch. Turbinen-Wirkungsgrad bei Stoßaufladung ohne Teilbeaufschlagungsverluste; das Pumpen bei
  sehr niedriger Drehzahl (≤ 1500 min⁻¹ Volllast) kann stationär leicht schwingen statt einzurasten – wie am realen
  Motor mit zu großem Verdichter.
- Schadensmodell: konzentrierte Bauteiltemperaturen und Miner-Summen mit geschätzten Konstanten (offen in
  `docs/physik-annahmen.md`); kein Rissfortschritt, keine Verschleißgeschichte über Stunden.
- Formel-1-V10: Abmessungen und Leistung sind keine Herstellerangaben, sondern typische Werte der Fachpresse.
  Das Modell erreicht ≈ 570 kW statt ≈ 690 kW: Der Liefergrad bleibt bei ≈ 0,95–1,0, weil Staudruck der Airbox,
  variable Trichterlängen und die abgestimmten Einzeltrichter (hier ein Ersatzsaugrohr) fehlen. Real liegen
  diese Motoren bei ≈ 1,1–1,2. Bis 19 000 1/min rechnet der Kern stabil; Ventiltrieb starr (pneumatische Federn).
- Turbomotoren (TFSI, N55, B58, S58): Der Ladedruck-Sollwert ist Kalibriergröße. Das Klopfmodell lässt bei Super
  Plus etwas frühere Zündung zu als die Serie, deshalb reichen im Modell ≈ 0,5–0,75 bar (N55/B58) bzw. ≈ 1,0–1,3 bar
  (S58) statt der realen ≈ 0,8–1,7 bar für das Serienmoment. N55/B58/S58 spritzen wie die Serie direkt in den
  Ansaughub ein (Einspritzende > 360 °KW v. LOT), damit beim Spülen kein Kraftstoff in den Auspuff geht.
- Serienmotoren: Die Abweichungen sind nicht gleich verteilt. Motoren mit sehr hohem Saugmotor-Mitteldruck
  (BMW S54: 14,1 bar) liegen am unteren Rand des ±8-%-Bandes; die Resonanzaufladung realer Hochleistungs-Saugmotoren
  bildet das Modell mit geschätzten Rohrlängen nicht vollständig nach. Beim Turbomotor wird der Ladedruck-Sollwert
  als Kalibriergröße verwendet: Die Simulation erreicht 280 Nm mit ≈ 0,5 bar statt der realen ≈ 0,8–0,9 bar, weil
  der Werks-Zündwinkel real stärker klopfbegrenzt ist als im Modell.
- Leerlauf des Standardmotors bei ≈ 58 kPa: Mit der langen Seriennocke (240° @ 1 mm) und dem hohen Restgasanteil
  bei kleiner Last (≈ 30–35 %) brennt das Gemisch im Modell sehr langsam (Verdünnungsterm der Flammengeschwindigkeit
  nach Metghalchi & Keck, gültig bis ≈ 20 % Restgas). Reale Motoren leerlaufen bei 30–40 kPa. Nach dem Start schwingt
  die Drehzahl über (volles Saugrohr bei der ersten Zündung) und findet in ≈ 5 s auf die Solldrehzahl. Die
  Zyklenschwankung (Phase 5) streut jetzt mit dem Restgas; ein über Metghalchi & Keck hinaus gültiges
  Restgas-Brennmodell (Teilbrand, Flammenlöschung) folgt in Phase 6.

## Architektur

```
src/physics/        reines TypeScript, ohne UI-Abhängigkeit
  thermo/           Spezies, Gemische, Luft, Kraftstoffe
  combustion/       Produkte, Wiebe, Brenndauer-Modell, Klopfen, Zyklenschwankung
  engine/           Geometrie, Nocken, Durchfluss, Woschni, Reibung, Gasnetz (1D), Zylinder,
                    Motor-Simulation, Bauformen/Massenausgleich, Ventiltrieb, Sweeps
  boost/            Verdichter, Turbine, Kompressor, Wastegate, Ladeluftkühler, Gesamtsystem
  ecu/              Standalone-ECU: Kennfelder, Sensoren, Steuergerät, Kabelbaum (Aktoren)
  dyno/             Prüfstand, Bremse, Regler, Fahrzeug, Thermik, Korrektur
  presets/          Serienmotoren (Phase 7)
  training/         Werkstattaufträge des Trainingsmodus (Phase 7)
  validation/       Validierung gegen Theorie, Serienmotoren und Bericht
  __tests__/        Vitest
src/worker/         Web Worker (Physik läuft nicht im UI-Thread)
src/state/          Zustand-Store
src/ui/             React-Komponenten, uPlot-Diagramme
src/storage/        IndexedDB
```

Einheiten intern: SI (Pa, K, m, kg, s, J). Winkel: 0° = Zünd-OT, ein Arbeitsspiel läuft von −360° bis +360°.
