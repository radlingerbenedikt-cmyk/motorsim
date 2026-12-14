# Physikalische Annahmen – Phase 1 bis 5

Quellen: **[H]** J. B. Heywood, *Internal Combustion Engine Fundamentals* (McGraw-Hill);
**[P]** R. Pischinger, M. Klell, T. Sams, *Thermodynamik der Verbrennungskraftmaschine* (Springer);
**[M]** G. Merker et al., *Grundlagen Verbrennungsmotoren* (Springer/Vieweg).
Kapitelangaben beziehen sich auf [H]. Jede Annahme ist zusätzlich im Quellcode an der Stelle dokumentiert,
an der sie verwendet wird.

| Bereich | Modell / Formel | Quelle | Code |
|---|---|---|---|
| Stoffwerte | NASA-7-Polynome, cp/R = a₁ + a₂T + … + a₅T⁴; h, s° analytisch; absolute Enthalpien inkl. Bildungsenthalpie | McBride et al., NASA TM-4513; GRI-Mech 3.0; [H] Kap. 3–4 | `thermo/species.ts` |
| Gemische | Koeffizienten massengewichtet: c_k = R·Σ(y_i/M_i)·a_ik; u = h − RT | [H] Kap. 3, [M] | `thermo/mixture.ts` |
| Luft | 1 mol O₂ + 3,773 mol atmosph. N₂ (M = 28,16 g/mol, Ar enthalten); Feuchte über Magnus (Alduchov & Eskridge 1996) | [H] Kap. 3 | `thermo/air.ts` |
| Kraftstoff | Ersatzmolekül CₓHᵧO_z aus Komponenten; AFR_st = (x + y/4 − z/2)(M_O₂ + 3,773 M_N₂)/M_f; h_f aus Heizwert: h_f = H_u·M + x·h_f,CO₂ + y/2·h_f,H₂O | [H] Kap. 3, App. D | `thermo/fuels.ts` |
| Laminare Flamme | S_L = S_L0 (T_u/298)^α (p/1 atm)^β (1 − 2,06 x_r^0,77), S_L0 = B_m + B_φ(φ − φ_m)² | Metghalchi & Keck 1982; [H] Kap. 9 | `thermo/fuels.ts` |
| Produkte | Atombilanz; mager: CO₂, H₂O, O₂; fett: Wassergas-Gleichgewicht K = 3,5; HC-Verlust (1 − η_c); ohne Dissoziation | [H] Kap. 4 | `combustion/products.ts` |
| Kurbeltrieb | x(φ) = a cos φ + √(l² − (a sin φ − e)²); V = V_c + A_p (x_OT − x) | [H] Kap. 2, [P] | `engine/geometry.ts` |
| Nocken | L = L_max (1 − u²)ⁿ, n aus „Schärfe“; Gesamtdauer aus Dauer @1 mm | Polynom-Nocken (Dudley 1948) | `engine/cam.ts` |
| Durchfluss | Kompressible Düse mit C_D·A_R (unterkritisch/kritisch), C_f(L/D) bezogen auf π D²/4 | [H] Kap. 6, App. C | `engine/flow.ts` |
| Drosselklappe | A = (π D²/4 − D·d_W)(1 − cos ψ / cos ψ₀) | Harrington & Bolt, SAE 700079; [H] Kap. 7 | `engine/flow.ts` |
| Zylinder-Energiebilanz | dU = Σh_ein dm − Σh_aus dm − p dV − δQ; implizite Trapezregel für p dV | [H] Kap. 14 | `engine/cylinder.ts` |
| Zweizonen | unverbrannt: ds = δq/T (Isentrope mit s°(T)); verbrannt: Energiebilanz mit h_u·dm_b; V = V_u + V_b; A_b = A·√x_b | [H] Kap. 9; Ferguson & Kirkpatrick | `engine/cylinder.ts` |
| Brennwinkel | u′ = c_t·c̄_m; L_I = h_c; λ_T = L_I √15 Re_t^−0,5; τ_b = λ_T/S_L; Δt_0–10 = C_d τ_b; Δt_10–90 = C_r R_f/(σ(u′ + S_L)) + τ_b; C_d = 2,6, C_r = 1,0 (global, einmal kalibriert) | Blizard & Keck 1974, Tabaczynski 1977; [H] Kap. 8–9 | `combustion/burnRate.ts` |
| Brennverlauf | Doppel-Wiebe, x = (1 − f₂)W₁ + f₂W₂, a = 6,908; m₁ und Δθ₁ werden an die 0–10- und 10–90-%-Winkel angepasst | Wiebe 1962; [H] Kap. 9; [M] | `combustion/wiebe.ts` |
| Wandwärme | Woschni: h = 3,26 B^−0,2 p^0,8 T^−0,55 w^0,8 mit C₁ = 6,18 / 2,28 und C₂ = 3,24·10⁻³ | Woschni 1967, SAE 670931; [H] Kap. 12 | `engine/heatTransfer.ts` |
| Reibung | FMEP = A + B·p_max + C·c̄_m + D·c̄_m² | Chen & Flynn 1965, SAE 650733; [H] Kap. 13 | `engine/friction.ts` |
| Liefergrad | λ_L = m_Luft,trocken / (ρ_Luft,trocken,Umgebung · V_h) | [H] Kap. 2 | `engine/engineSim.ts` |
| MBT | Maximum von p_me über den Zündwinkel (Goldener Schnitt) | [H] Kap. 9 | `engine/sweeps.ts` |

## Phase 2: Gaswechsel, Mehrzylinder, Ventiltrieb

| Bereich | Modell / Formel | Quelle | Code |
|---|---|---|---|
| Gasnetz | Versetztes Gitter: Volumina/Rohrzellen speichern m, U, Spezies; Verbindungen tragen den Massenstrom (wie GT-Power, „staggered grid“). Erhaltung von Masse und Energie pro Zelle, Upwind-Transport (Donor-Cell) | [M] Kap. Ladungswechsel; Winterbone & Pearson, *Theory of Engine Manifold Design* | `engine/network.ts` |
| Rohrimpuls | (L/A)·dṁ/dt = (p_a + ½ρ_a u_a²) − (p_b + ½ρ_b u_b²) − 4f (L/D)·½ρu\|u\| − ζ·½ρu\|u\| (Totaldruck-/Bernoulli-Form, Integration symplektisch) | [P] Kap. Gasdynamik; Winterbone & Pearson | `engine/network.ts` |
| Rohrreibung | f = 16/Re (laminar), f = 0,0791 Re^−0,25 (Blasius) | [H] Kap. 6 (Fanning) | `engine/network.ts` |
| Querschnittssprünge | Erweiterung Borda–Carnot ζ = (1 − A_k/A_g)², Verengung ζ = 0,5 (1 − A_k/A_g) | Idelchik, *Handbook of Hydraulic Resistance* | `engine/network.ts` |
| Rohrwand-Wärme | Nu = 0,023 Re^0,8 Pr^0,4 (Dittus–Boelter), Mindestwert h = 15 W/m²K für Ruhe | [H] Kap. 12 | `engine/network.ts` |
| Zeitschritt | Schallwellen-Stabilität (Gershgorin): ω² ≤ (c + \|u\|)²·A/L·(deg_a/V_a + deg_b/V_b), Δt = 1,8/ω; Begrenzung auf kritischen Massenstrom ρ c A (2/(γ+1))^((γ+1)/(2(γ−1))) | Courant-Friedrichs-Lewy; [H] App. C | `engine/network.ts` |
| Ventile/Drossel im Netz | Quasistationäre kompressible Düse mit C_D·A (vorwärts/rückwärts getrennt) | [H] Kap. 6, App. C | `engine/network.ts`, `engine/flow.ts` |
| Saugrohr | Umgebung → Ansaugschnorchel → Luftfilterkasten (ζ Filter) → Ansaugrohr → Drosselklappe → Sammler → Schwingrohre → Einlassventile | [H] Kap. 7 | `engine/engineSim.ts` |
| Abgasanlage | Auslassventile → Krümmerrohre → (4-2-1: Sekundärrohre, je zwei Zylinder mit 360° Abstand) → Sammelrohr je Bank → (Y) → Hosenrohr → Kat (ζ) → Mittelrohr → Schalldämpfer (ζ) → Endrohr | [H] Kap. 7; Blair, *Design and Simulation of Four-Stroke Engines* | `engine/engineSim.ts` |
| Saugrohreinspritzung | Kraftstoff in die Kanalzelle bei geschlossenem Ventil, Menge aus der Frischluft des letzten Arbeitsspiels (Vorsteuerung) | [M] Gemischbildung | `engine/engineSim.ts` |
| Abgastemperatur | Vorwärts-massengemittelte Temperatur am Sammelrohraustritt (Rückströmung nicht mitgezählt) | [H] Kap. 6.5 | `engine/engineSim.ts` |
| Zündabstände | Zünd-OT_i = Kröpfung_i − Bankwinkel_i (mod 720), Prüfung der Zündfolge auf gleichmäßige Abstände | [P], [M] „Massenausgleich und Zündfolge“; [H] Kap. 2 | `engine/layout.ts` |
| Freie Massenkräfte | F_osz = m_osz·r ω² (cos φ + λ_s cos 2φ + …) exakt aus der Kolbenbeschleunigung, Vektor-Summe über alle Zylinder in Zylinderrichtung; Momente über den Zylinderabstand; rotierende Massen mit Gegengewicht | [P], [M] „Massenausgleich“; [H] Kap. 2 | `engine/layout.ts` |
| Drehmoment am Kurbelzapfen | T = [−(p − p_amb) A_K − m_osz ω² x″] · x′ (x′ = dx/dφ) | [M] Kap. Kurbeltrieb; [H] Kap. 2 | `engine/engineSim.ts` |
| Ungleichförmigkeit | δ = ΔE_max/(J ω²) aus dem Integral des Momentenverlaufs | [P], [M] „Drehschwingungen / Schwungrad“ | `engine/layout.ts` |
| Ventilfeder-Dynamik | Einmassenschwinger m_red ẍ = −F_v − c x − d ẋ + Nockenkontakt; m_red = m_V + m_T + m_F/3 + m_Stößel; Abheben wenn Kontaktkraft < 0, Aufsetzen mit Stoßzahl e; Verlet-Integration | [P], [M] „Ventiltrieb“; Norton, *Cam Design and Manufacturing Handbook* | `engine/valvetrain.ts` |
| Flatter-Grenzdrehzahl | n_grenz aus min(F_Feder(x)/(m_red·\|a_Nocken(x)\|)) | [M] Kap. Ventiltrieb | `engine/valvetrain.ts` |
| Ventil–Kolben-Freigang | s(φ) = Abstand Kolbenboden–Ventilteller entlang der Ventilachse (Ventilwinkel), mit dynamischem Hub | Blair | `engine/valvetrain.ts` |
| Variable Steuerzeiten | Nockenversteller: Mittellinie ± Winkel; Valvetronic: Hub·f, Dauer·(0,35 + 0,65 f); VTEC: Umschaltung auf zweites Profil oberhalb n_um | Herstellerangaben (BMW, Honda), [M] | `engine/valvetrain.ts` |

## Phase 3: Prüfstand, Korrektur, Thermik

Weitere Quellen: [MP] Martyr & Plint, *Engine Testing*, 4. Aufl. (2012); [F] Föllinger, *Regelungstechnik*;
[N] Naunheimer et al., *Fahrzeuggetriebe*; [W] Wallentowitz, *Längsdynamik von Kraftfahrzeugen*.

| Bereich | Modell / Formel | Quelle | Code |
|---|---|---|---|
| Kopplung | Ein Arbeitsspiel bei konstanter Drehzahl; dessen mittleres effektives Moment T_e treibt J·dω/dt über Δt = 4π/ω (Teilschritte 1 ms) | [H] Kap. 2; [MP] Kap. 10 | `dyno/dynoSim.ts` |
| Wirbelstrombremse | T_max(ω) = min(T_sat (1 − e^(−ω/ω_k)), P_max/ω); Feldaufbau 1. Ordnung τ (Stromregelung mit Spannungsüberhöhung), exakte Exponentiallösung | [MP] Kap. 9 | `dyno/brake.ts` |
| Messung | Pendelmaschine: Kraftmessdose misst T_em + Lagerreibung T_0 + k ω²; Trägheitskompensation + J_Bremse·α (optional + J_Motor·α) | [MP] Kap. 10 | `dyno/dynoSim.ts` |
| Drehzahlregler | Strecke 1/(J s (1 + τ s)); PI nach symmetrischem Optimum K_p = J/(a τ), K_i = K_p/(a² τ), a = 2,5; Vorsteuerung −J α_soll; Anti-Windup durch bedingte Integration. Typ-2-Kreis: Rampe ohne bleibende Abweichung, steigendes Lastmoment → e = −Ṫ/K_i | Kessler (1958); [F] | `dyno/controller.ts` |
| DIN 70020 | CF = (1013 hPa / p) · √(T / 293 K), Gesamtdruck, keine Feuchte | DIN 70020 | `dyno/correction.ts` |
| 80/1269/EWG Otto | CF = (99 kPa / p_d)^1,2 · (T / 298 K)^0,6; gültig für 0,93 ≤ CF ≤ 1,07, 288–308 K, 80–110 kPa | 80/1269/EWG Anh. I; ISO 1585 | `dyno/correction.ts` |
| 80/1269/EWG Diesel | CF = f_a^f_m, f_a = (99/p_d)·(T/298)^0,7 (Saugmotor) bzw. (99/p_d)^0,7·(T/298)^1,5 (Turbo); f_m = 0,036 q/r − 1,14 auf [0,2; 1,2] begrenzt | 80/1269/EWG; ISO 1585 | `dyno/correction.ts` |
| SAE J1349 | CF = 1,18 · (99/p_d) · √(T/298) − 0,18 (Reibanteil 15 % angenommen) | SAE J1349 (2004) | `dyno/correction.ts` |
| Trockendruck | p_d = p − φ·p_sat(T), p_sat nach Magnus | Alduchov & Eskridge (1996) | `dyno/correction.ts` |
| Fahrzeug am Rad | α_R [J_Rad k + c i² k J_ein + J_Strang k + r_R J_R/R] = c i T_e − T_Schlepp − F_RR r_R − (r_R/R)(T_B + T_Lager), k = r_R/R gemäß Abrollbedingung; c = η^n bzw. 1/η^n je nach Kraftflussrichtung | [N]; [W] | `dyno/dynoSim.ts`, `dyno/vehicle.ts` |
| Schleppmoment | T_Schlepp = c_0 + c_1 ω_Rad (Planschen, Lager, Dichtungen) | [N] Kap. Wirkungsgrad | `dyno/vehicle.ts` |
| Rollwiderstand auf der Rolle | f_Rolle = f · √(1 + r_R / R) | ISO 28580 Anh. (Trommelkorrektur) | `dyno/vehicle.ts` |
| Reifenschlupf | F_x = C_x F_z s, quasistatisch, Sättigung bei s = 0,3 bzw. μ F_z | Pacejka, *Tire and Vehicle Dynamics* (lineare Steifigkeit) | `dyno/vehicle.ts` |
| Auslauf | Kupplung offen; Umfangskraft an der Rolle F_x = (J_R α_R + T_Lager)/R, P_Schlepp(v) = −F_x v (enthält Reifen-Rollwiderstand und Triebstrang-Schleppverluste, abzüglich des Anteils der radseitigen Trägheit); Motorleistung ≈ P_Rad + P_Schlepp | [MP] Kap. 17 (Rollenprüfstände) | `dyno/dynoSim.ts` |
| Thermik | Kühlmittel und Öl als Wärmespeicher C dT/dt = Σ Q; Quellen: Wandwärme (Zylinderkopf/Laufbuchse → Kühlmittel, Kolben → Öl), Reibleistung (60 % ins Öl); Ölkühler UA; Prüfstand: PI-geregelter Wärmetauscher; Fahrzeug: Wachsthermostat (linear öffnend) + Kühler UA ∝ (u/u_ref)^0,8 | [H] Kap. 12; [P] Kühlung | `dyno/thermal.ts` |
| Rückwirkung | Wandtemperaturen Kopf/Laufbuchse verschieben sich mit T_Kühlmittel − T_ref, Kolben mit T_Öl − T_ref | [H] Kap. 12 | `engine/cylinder.ts` |

### Geschätzte Werte (Phase 3)

- Wirbelstrombremse 750 Nm / 230 kW / J 0,2 kg m², Rollenbremse 2600 Nm / 260 kW: typische Datenblattwerte von
  Prüfstandsherstellern in dieser Klasse.
- Feldzeitkonstante 0,05 s: effektive Zeitkonstante bei Stromregelung, [MP] nennt 0,05–0,3 s.
- Fahrzeug: η = 0,985 je Zahneingriff ([N]), c_0 = 3 Nm, c_1 = 0,08 Nm s, C_x = 18 (Schlupfsteifigkeit
  pro Radlast), f = 0,01.
- Thermostat 87–102 °C, Kühler UA 900 W/K bei 25 m/s, Wärmekapazitäten aus Füllmengen und Bauteilmassen.
- Zündkennfeld des Prüfstands: MBT-Werte des Standardmotors bei λ 0,9, Volllast (mit MBT-Knopf neu berechenbar).

## Phase 4: Motorsteuerung (Standalone-ECU), Einspritzung, Gemischbildung

Weitere Quellen: **[B]** Robert Bosch GmbH, *Ottomotor-Management* und *Kraftfahrtechnisches Taschenbuch*;
**[G]** Guzzella & Onder, *Introduction to Modeling and Control of IC Engine Systems* (Springer);
Aquino, SAE 810494 (Wandfilm); Hendricks et al., SAE 960037 (Mittelwertmodelle).

Die ECU ist strikt vom Motor getrennt: Sie sieht nur ihre Sensoren (mit Verzögerung) und rechnet mit ihren
eigenen Kennfeldern. Wie gut das Gemisch passt, ergibt sich daraus, wie gut ihre Kennfelder den wahren Motor
treffen. Die Motorphysik aus Phase 1–3 bleibt unverändert.

### Hardware (Motorseite)

| Bereich | Modell / Formel | Quelle | Code |
|---|---|---|---|
| Einspritzventil | m = ρ_K · Q_ref √(Δp/Δp_ref) · (t_i − t_tot); t_tot(U_B) aus Tabelle + 0,1 ms je bar über Δp_ref; t_i ≥ Arbeitsspielzeit → statisch (100 %) | [B] Benzineinspritzung; [H] Kap. 7.3; Bosch EV14 | `engine/injector.ts` |
| Druckregler | saugrohrreferenziert: Δp = p_Soll; rücklauffrei: Δp = p_Soll + p_Umg − p_Saug | [B] | `engine/injector.ts` |
| Wandfilm | x-τ-Modell: Anteil X des eingespritzten Kraftstoffs schlägt sich nieder, der Film verdampft mit τ: dm_F/dt = X ṁ_E − m_F/τ; X = 0,15 + 0,15 p/p_ref + 0,15 k_kalt; τ = 0,12 s (p/p_ref)^0,6 √(3000/n) exp((363 K − T_W)/35 K); Flüssiganteil auf kalter Wand f = 0,15 exp(−(T_W − 293 K)/22 K) geht als unverbrannter Kraftstoff ins Abgas | Aquino SAE 810494; Hendricks SAE 960037; [H] Kap. 7.6 | `engine/fuelFilm.ts` |
| Zündgrenzen | Verbrennung nur für 0,5 ≤ φ ≤ 3 (λ 0,33 … 2); außerhalb Aussetzer (gezählt) | [H] Kap. 9.4 (Zündgrenzen) | `engine/cylinder.ts` |
| Breitbandsonde | λ aus der Atombilanz der Abgasprobe (O_vorhanden − O_Kraftstoff)/(O_Bedarf − O_Kraftstoff); Feuchte und CO₂ der Ansaugluft über das N₂-Verhältnis abgezogen; Mittel je Bank über das Arbeitsspiel, T_63 = 80 ms | Brettschneider 1979; [H] Kap. 4.9; Bosch LSU 4.9 | `combustion/products.ts`, `ecu/harness.ts` |
| Sensoren | Verzögerung 1. Ordnung: MAP 5 ms, LMM 15 ms, λ 80 ms, Ansaugluft 8 s, Kühlmittel 3 s | Datenblätter Bosch DS-S3, HFM 5, LSU 4.9, NTC-Fühler | `ecu/sensors.ts` |
| Luftmassenmesser | Heißfilm, King'sches Gesetz: U = √(U₀² + k √ṁ), U₀ = 1 V, k = 0,797, Sättigung bei 5 V | King 1914; [B] HFM | `ecu/sensors.ts` |
| Drosselklappensteller | Lageregelkreis als PT1, τ = 30 ms | [B] E-Gas | `ecu/harness.ts` |
| Nockenwellenversteller | Ratenbegrenzt 150 °KW/s (hydraulischer Flügelzellensteller) | [M] Ventiltrieb | `ecu/harness.ts` |
| Anlasser | Reihenschluss-Gleichstrommotor: T = 120 Nm (1 − n/450 min⁻¹) an der Kurbelwelle; Freilauf ab 650 min⁻¹ | [B] Starter | `dyno/dynoSim.ts` |
| Kühlerlüfter | Fahrtwind des Lüfters 4,5 m/s auf den Kühler | Herstellerangaben Kühlermodule | `dyno/thermal.ts` |

### ECU (Steuergeräteseite)

| Funktion | Gleichung | Quelle | Code |
|---|---|---|---|
| Kennfelder | bilineare Interpolation, am Rand konstant (keine Extrapolation) | ASAM MCD-2 MC | `ecu/tables.ts` |
| Speed-Density | m_L = VE(n, p_S) · p_S · V_Zyl / (R_L · T_Ladung) | [G] Kap. 2.3; [B] | `ecu/standalone.ts` |
| Alpha-N | m_L = VE(n, α_DK) · p_baro · V_Zyl / (R_L T_Ladung) · k_Höhe(p_baro) | MoTeC/Haltech-Praxis | `ecu/standalone.ts` |
| LMM | m_L = ṁ(U_LMM) · 120 / (n · z) aus der Spannungskennlinie (0,05-V-Stützstellen) | [B] | `ecu/standalone.ts` |
| Ladungstemperatur | T_Ladung = T_IAT + k(ṁ) (T_KM − T_IAT); k fällt mit dem Luftmassenstrom (Aufheizung im Saugrohr) | Haltech/MoTeC „Charge Temp Approximation“ | `ecu/standalone.ts` |
| Kraftstoffmasse | m_K = m_L / (AFR_st λ_Soll) · f_Warm · (1 + f_Nachstart) · (1 + f_Beschl) · (1 + (STFT + LTFT)/100) | [B] | `ecu/standalone.ts` |
| Wandfilmkompensation | Inversion des x-τ-Modells: m_E = (m_Soll − β m_F)/(1 − X), β = 1 − exp(−t_AS/τ) | Aquino SAE 810494 | `ecu/standalone.ts` |
| Einspritzzeit | t_i = m_K / (ρ_K Q_ECU √(Δp/Δp_ref)) + t_tot(U_B) | [B] | `ecu/standalone.ts` |
| Lambdaregelung | PI auf den relativen Fehler e = (λ_ist/λ_Soll − 1)·100 %: STFT = k_p e + ∫k_i e dt, begrenzt; aktiv nach Startverzögerung, warm, im Teillastfenster; eingefroren während Beschleunigungsanreicherung | [B] Lambda-Regelung; [G] Kap. 4 | `ecu/standalone.ts` |
| Adaption (LTFT) | Anteil r·dt des I-Anteils wandert in die Stützstellen am Betriebspunkt (gewichtet nach Interpolationsanteilen) | [B] Gemischadaption | `ecu/standalone.ts` |
| Zündung | α_Z = α_Basis(n, p_S) + Δα_IAT + Δα_KM + Δα_Leerlauf + Δα_Begrenzer | [B] | `ecu/standalone.ts` |
| Leerlaufregelung | DK-Anteil = Vorsteuerung(KM) + k_p e + ∫k_i e dt (begrenzt) + k_d·max(0, −ṅ)/100 (Dashpot, ṅ gefiltert τ = 0,1 s), mindestens Mindestöffnung·Vorsteuerung; Zündung P-Regler, e = (n_Soll − n)/100. Der D-Anteil öffnet die Klappe schon beim Abfallen der Drehzahl, weil sich das Saugrohr bei Leerlaufluftmenge erst nach ≈ 0,5–1 s füllt | [B] Leerlaufregelung | `ecu/standalone.ts` |
| Schubabschaltung | Pedal 0, n > n_ab für t > t_Verz → Einspritzung aus; Wiedereinsetzen unter n_ein | [B] | `ecu/standalone.ts` |
| Begrenzer, Launch, Flat-Shift | Abschaltanteil c (weich: linear zwischen n_weich und n_hart, hart: 1); Verteilung über Zylinder mit Akkumulator (Bresenham), rotierender Startzylinder; Zündung, Einspritzung oder beides | MoTeC/Haltech „Cut pattern“ | `ecu/standalone.ts` |
| Kühlerlüfter | Zweipunkt mit Hysterese | [B] | `ecu/standalone.ts` |
| Rechentakt | Die ECU rechnet einmal je Arbeitsspiel mit den gefilterten Sensorwerten des letzten Arbeitsspiels | – | `ecu/harness.ts` |

### Basiskalibrierung des Standardmotors

Die Basiskennfelder (`ecu/defaultCalibration.ts`) werden mit `npx tsx scripts/calibrate.ts` am Motormodell
erzeugt, so wie eine Abstimmung auf dem Prüfstand entsteht: MBT-Zündwinkel auf einem Raster (n × p_S, Golden-Section-
Suche), dann je Drehzahl ein Drosselklappen-Sweep von Volllast bis geschlossen (Zündung aus dem MBT-Raster, λ und
Nockenlage aus den ECU-Kennfeldern beim erreichten Saugrohrdruck). Alpha-N-VE direkt an den DK-Stützstellen,
Speed-Density-VE über p_S zwischen den Sweep-Punkten interpoliert, jeweils aus der gemessenen Luftmasse mit derselben
Ladungstemperatur-Formel wie die ECU; außerhalb des erreichbaren Saugrohrdrucks gilt der Randwert. Im
Leerlaufbereich (≤ 1000 bzw. ≤ 1500 min⁻¹, ≤ 90 kPa) 10° bzw. 5° Spätzündung als Momentenreserve: Verstellt die
Leerlaufregelung nach früh, steigt das Moment innerhalb eines Arbeitsspiels. Ohne Reserve stünde die Zündung schon auf
MBT, eine Frühverstellung würde das Moment senken und den Motor abwürgen. Die Leerlauf-Grundöffnung ist die
Drosselklappenstellung, bei der der warme Motor bei 800 min⁻¹ mit der Leerlaufzündung das Bremsmoment 0 hält
(Bisektion am Motormodell: 1,4 % DK, 58 kPa); die kalten Werte sind mit dem relativen Luftbedarf skaliert. Die ECU
kennt danach den Motor so genau, wie ihre Stützstellen und ihr Ladungstemperatur-Modell es erlauben – Abweichungen
zeigt die Lambdaregelung.

Einlassnocken-Kennfeld: ab 2000 min⁻¹ Frühverstellung zwischen 40 und 70 kPa (innere AGR bei Teillast); bis
1000 min⁻¹ nur zur Volllast hin (85 → 100 kPa), dazwischen linear überblendet. Bei niedriger Drehzahl dauert die
Überschneidung in Millisekunden lange, und das Abgas (≈ 100 kPa) strömt in das gedrosselte Saugrohr zurück: Mit 20°
früh lag der Restgasanteil bei 800 min⁻¹/80 kPa bei ≈ 50 % und das Moment bei einem Drittel ([M] variable
Ventilsteuerung: Leerlauf mit minimaler Überschneidung).

### Geänderte Annahme am Standardmotor

- Einlassnockenwelle mit Versteller: Grundstellung Spreizung 130° n.OT (spät, wenig Überschneidung),
  Standard-Betriebspunkt 20° früh (= 110°, bisheriger Wert, Volllast unverändert). Ohne Versteller lag bei
  Teillast so viel Restgas im Zylinder (36 % bei 1500 min⁻¹/4 % DK), dass der Leerlauf nur mit 78 kPa
  Saugrohrdruck lief; mit Grundstellung 130° sinkt der Restgasanteil auf ≈ 23 %, wie bei Serienmotoren mit
  Einlassversteller ([M] Ventiltrieb, Kap. Nockenwellenverstellung).

### Geschätzte Werte (Phase 4)

- Wandfilm-Koeffizienten (X, τ, Flüssiganteil): Größenordnung nach Aquino und Hendricks, nicht an einen
  bestimmten Motor angepasst.
- Ventil 250 cm³/min @ 3 bar, Totzeit 0,83 ms @ 14 V (EV14-Datenblattwerte).
- Anlasser 120 Nm Haltemoment, Leerlaufdrehzahl 450 min⁻¹ an der Kurbelwelle (1,4-kW-Starter mit Übersetzung ≈ 13).

## Phase 5: Aufladung, Klopfen, Zyklenschwankungen, Schadensmodell

Quellen wie oben; zusätzlich [P2] Pischinger et al., „Verbrennungsmotoren“ Bd. II (Abgasturboaufladung),
[G] Greitzer 1976 (J. Eng. Power 98), [DE] Douaud & Eyzat 1978 (SAE 780080), [K] Kalghatgi 2001 (SAE 2001-01-3584),
[LW] Livengood & Wu 1955, [B] Bosch „Ottomotor-Management“.

### Strömungsmaschinen im Gasnetz

- Verdichter, Turbine, Kompressor und Wastegate sind **Maschinen-Kanten** im 1D-Gasnetz: Das Modell der Kante setzt
  Massenstrom ṁ und spezifische Arbeit w; transportiert wird h_ein + w. Die Wellenarbeit wird bilanziert, die
  Energiebilanz des Arbeitsspiels schließt damit über Motor und Lader (Validierung < 1 %).
- **Verdichterkennfeld** aus der Euler-Gleichung: Δh₀ = ψ(φ)·U², ψ = ψ₀(1 − 0,45 r²) mit r = φ/φ_c,
  η = η_max(1 − 0,8 Δr²) links bzw. (1 − 3,5 Δr²) rechts vom Optimum (steiler Abfall zur Stopfgrenze),
  φ_c ∝ Trim·(1 − 0,05 Mu²) ([D] Dixon „Fluid Mechanics and Thermodynamics of Turbomachinery“, [P2]).
  Das Kennfeld ist als Tabelle editierbar (Drehzahllinien: ṁ_korr, Π, η); Presets 46/54/62 mm.
- **Pumpen (Surge)**: Greitzer-Modell der Ladeluftstrecke, L/A·dṁ/dt = Π(N, ṁ)·p₀₁ − p₂ (L = 0,4 m, A = Inducer-
  Fläche). Links der Pumpgrenze kubische Kennlinie bis zur Rückströmung ([G]); daraus entstehen die
  Pumpschwingungen selbst, kein Schalter. Rechts der Stopfgrenze steiler Abfall von Π.
- **Turbine**: Durchflussgleichung (Stodola-Ellipse / Düse mit wirksamem Querschnitt, VTG über die Fläche),
  η_T = η_max·(1 − ((U/c₀ − ν_opt)/ν_opt)²) ([W] Watson & Janota, „Turbocharging the IC Engine“).
- **Läufer**: J·ω·dω/dt = P_T − P_V − P_Lager, P_Lager ∝ ω² → **Turboloch** aus der Trägheit.
  Stationäre Rechnung: Hochlauf beschleunigt mit adaptivem Faktor; das letzte Arbeitsspiel läuft immer mit
  Faktor 1 (unverfälschter Zustand). Auf dem Prüfstand immer Faktor 1.
- **Wastegate**: Kräftegleichgewicht an der Dose (p_Dose·A = F_Feder + c·Hub), Steuerdruck
  p_Dose = (1 − Tastverhältnis)·(p₂ − p_U) über das Taktventil, Abgasdruck auf den Teller mit Hebelfaktor 0,4,
  Stellzeit 50 ms. **VTG** 100 ms, **Registerventile** 100 ms, **Schubumluftventil** öffnet über der
  Druckdifferenz Ladeluftstrecke − Saugrohr.
- **Ladeluftkühler**: 3 Zellen; hA ∝ ṁ^0,8 aus dem Wirkungsgrad beim Nenndurchsatz (NTU-Methode, VDI-Wärmeatlas);
  Netzmasse als Wärmekapazität (Heat Soak); Δp ∝ ṁ²/ρ.
- **Roots/Schraube**: Verdränger, ṁ = ρ₁·V·n_Rotor − Spaltleckage C_D·A·√(2ρΔp); Arbeit Roots isochor
  (w = V/m·(p₂ − p₁)), Schraube mit innerer Verdichtung (Volumenverhältnis) + isochorer Rest ([P2]).
  **Radialkompressor** über das Kennfeld bei Riemendrehzahl. Antriebsmoment / η_mech wird vom Motormoment abgezogen.
- **Twin-Scroll**: getrennte Fluten für Zylinder mit 360° Zündabstand; **Bi-Turbo** parallel (je Bank/Hälfte);
  **Register**: zweiter Lader über Turbinen- und Verdichterschaltventil.

### Klopfen

- Oktanindex nach Kalghatgi: OI = ROZ − K·(ROZ − MOZ), K = 0,00497·T₁₅ − 3,67 (T₁₅: Temperatur bei 15 bar in
  der Verdichtung) ([K]).
- Zündverzug Douaud-Eyzat: τ = 17,68 ms·(OI/100)^3,402·p[atm]^−1,7·exp(3800/T)·φ^−0,7 ([DE]; φ-Term nach
  Heywood Kap. 9.6).
- Livengood-Wu-Integral ∫dt/(k·τ) = 1 im Endgas (ab Einlass schließt einzonig, ab Zündung unverbrannte Zone)
  ([LW]). **Kalibrierfaktor k = 2,3** (offen ausgewiesen, `combustion.knockFactor`): Die Originalkorrelation
  wurde an einer CFR-Maschine bestimmt und überschätzt die Klopfneigung moderner Brennräume; mit k = 2,3 klopft
  der Standardmotor bei 2000 min⁻¹ Volllast ab ≈ MBT, der Turbomotor mit 1,8 bar bei 3000 min⁻¹ ab ≈ 14°.
- Nach Klopfbeginn verbrennt das restliche Endgas in max(6·n/10000, 0,5) °KW; Klopfintensität
  MAPO = 0,5·(1 − x_b,k)·p_k (Druckwellenamplitude ∝ Endgasanteil und Druck; Heywood Kap. 9.6.2).

### Zyklenschwankungen

- Brennverzug und Hauptbrenndauer werden je Arbeitsspiel mit normalverteilten Faktoren gestreut,
  σ = σ₀ + 0,8·max(x_r − 0,08, 0) + 0,6·max(λ − 1,05, 0) + 0,2·max(0,9 − λ, 0), σ₀ = 0,12 / 0,07
  (gemessene Streuung der Brennwinkel 8–15 % bzw. 5–10 %; ergibt COV(p_mi) ≈ 1 % bei λ = 1)
  (Heywood Kap. 9.4; Ozdor, Dulger & Sher SAE 940987). Restgas und mageres Gemisch vergrößern die Streuung.
  Zufallsgenerator mit Startwert (reproduzierbar).

### ECU (Phase 5)

- Ladedruckregelung: u = u_VS(n, p_soll) + k_p·e + k_i∫e dt + k_d·de/dt, Anti-Windup (I begrenzt, steht bei
  Stellersättigung, klingt unterhalb Umgebungsdruck ab), Überladedruck-Abschaltung mit 10 kPa Hysterese ([B]).
- Klopfsensor: Bandpass-Amplitude ≈ MAPO·(1 − 0,1·Abstand zum Sensor) + Grundgeräusch 0,05 + 0,04·n/1000 bar.
  Zylinderselektive Rücknahme je Erkennung, Rückregelung mit konstanter Rate ([B]).
- Anti-Lag: Zündung weit nach OT, Drosselklappe offen, fettes Gemisch, Wastegate zu.
- Turbo-Basiskalibrierung (`scripts/calibrateTurbo.ts`): Ladeluft-Prüfstand (Umgebungsdruck = MAP + 3 kPa,
  40 °C Ladeluft), je Punkt MBT; klopft der Motor dort, Klopfgrenze per Bisektion und 1,5° Sicherheitsabstand.

### Schadensmodell

- Kolbenboden: konzentrierte Wärmekapazität, C·dT/dt = Q̇_K·f_k − (T − T_Öl)/R; Q̇_K = Kolbenanteil der
  Woschni-Wandwärme, f_k = min(1 + MAPO/2 bar, 4) (Lee & Schaefer SAE 830508); R aus 0,6 MW/m² bei
  T_Kolben + 40 K ([H] Kap. 12.6). Schmelzgrenze → Loch im Kolben (Undichtigkeit, Kompressionsverlust).
- Ringsteg: Miner-Summe ((MAPO − 1 bar)/4 bar)³/300 je Arbeitsspiel (Schätzung nach Fitton & Nates SAE 962084).
- Auslassventil: T_V = T_Sitz + 0,85·(T_Abgas,Ventil − T_Sitz), τ = 3 s; > Grenze für 2 s → verbrannt.
- Ventil-Kolben-Kontakt: Freigang aus der dynamischen Ventilbewegung und der Kolbengeometrie < 0.
- Ventilflattern: Miner-Summe (Prellen/0,3 mm)²/2000 → Feder gebrochen.
- Pleuel: F = m_osz·r·ω²·(1 + λ_Pl) − (p_Abgas − p_U)·A_K im Ladungswechsel-OT; > Grenze: Bruch,
  > 80 %: Dauerfestigkeit (Basquin, Exponent 10).
- Kopfdichtung: p_max > Grenze → Schädigung (p_max − p_lim)/15 bar je Arbeitsspiel, sofort bei 1,15·p_lim.
- Turbolader: n > n_max Ermüdung, > 110 % Bersten.
- Öldruck: Pumpe ∝ n, Lagerleckage ∝ p/μ, μ(T) nach Vogel (C = 95 K) aus ν40/ν100, Überdruckventil;
  Lager brauchen 0,5 bar je 1000 min⁻¹ (Affenzeller & Gläser) – Defizit → Lagerschaden.
- Schäden wirken zurück: Undichtigkeit je Zylinder als Leck-Querschnitt ins Freie, festgefressener Läufer.

### Geschätzte Werte (Phase 5)

- Klopf-Kalibrierfaktor k = 2,3; Miner-Konstanten der Klopf- und Flatterermüdung; Kolben-Wärmekapazität 180 J/K;
  Hebelfaktor des Abgasdrucks am Wastegate-Teller 0,4; Greitzer-Länge 0,4 m; Klopfsensor-Grundgeräusch.
- Die Turbo-Basiskalibrierung gilt für den Turbo-R4 mit Super Plus 98 und 25 °C Umgebung.

## Kalibrierte bzw. geschätzte Größen (offen ausgewiesen)

- C_d = 2,6 und C_r = 1,0 im Brenndauer-Modell: einmal global so gewählt, dass typische Brennwinkel moderner
  4V-Motoren getroffen werden ([H] Kap. 9). Sie werden nicht pro Motor angepasst.
- Flowbench-Tabellen C_f(L/D): typische 4V-Kanäle ([H] Kap. 6, Blair). Sie sind pro Motor editierbar.
- Ethanol-Flammengeschwindigkeit: Methanol-Koeffizienten × 0,95 (Näherung, Gülder 1982).
- Kraftstoffdampf-cp(T): Fit an Isooktan, für Alkohole skaliert.
- Valvetronic-Dauerfaktor 0,35 + 0,65 f: lineare Näherung an veröffentlichte Hub-/Dauerkurven der BMW-Valvetronic.
- Ventilfeder-Dämpfung und Stoßzahl beim Aufsetzen: typische Werte aus [M] (Ventiltrieb), editierbar.
- Rohrwandtemperaturen (Saug- und Abgasseite) werden vorgegeben, nicht berechnet.
- Kinetische Energie der Gasströmung wird in den Zellen nicht gespeichert (sie ist in der Impulsgleichung enthalten);
  der Fehler der Energiebilanz dadurch liegt unter 0,1 % (siehe Validierungsbericht).
