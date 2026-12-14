# Validierungsbericht Phase 1–7 – Physik-Kern, Gasdynamik, Kurbel- und Ventiltrieb, Mehrzylinder, Prüfstand, ECU, Aufladung, Klopfen, Schäden, Diesel, Serienmotoren

Erstellt: 2026-12-14T17:39:20.404Z  
Motor: Referenz-Einzylinder 0,5 l (Phase-1-Modell, 0D); Modell-R4 2,0 l Sauger (4V DOHC)  
Ergebnis: **154 bestanden, 0 nicht bestanden** (Laufzeit 506.6 s)


## Erhaltung

| Prüfung | Wert | Einheit | Soll | Quelle | Ergebnis |
|---|---|---|---|---|---|
| Schlepp-Zyklus adiabat: Temperatur nach 720°KW (rel. Abweichung) | 1.21e-7 | - | 0.0 … 1.00e-4 | Energieerhaltung, 1. Hauptsatz | ✅ |
| Schlepp-Zyklus adiabat: Nettoarbeit | -4.96e-5 | J | -0.050 … 0.050 | reversibler Kreisprozess → W = 0 | ✅ |
| Kompressionsend-Temperatur vs. exakte Isentrope | 2.07e-5 | - | -1.00e-3 … 1.00e-3 | Isentrope mit s°(T) aus NASA-Polynomen | ✅ |

## Idealprozess

| Prüfung | Wert | Einheit | Soll | Quelle | Ergebnis |
|---|---|---|---|---|---|
| η Simulation / η Kraftstoff-Luft-Kreisprozess, ε = 8 (η_ref = 43.9 %, η_sim = 43.9 %) | 1.000 | - | 0.985 … 1.005 | Heywood ch. 5 | ✅ |
| η Kraftstoff-Luft < η Luft-Standard (1−ε^−0.4), ε = 8 | 0.777 | - | 0.700 … 0.950 | Heywood ch. 5: reale Stoffwerte senken η ggü. γ = 1,4 | ✅ |
| η Simulation / η Kraftstoff-Luft-Kreisprozess, ε = 10 (η_ref = 47.3 %, η_sim = 47.3 %) | 1.000 | - | 0.985 … 1.005 | Heywood ch. 5 | ✅ |
| η Kraftstoff-Luft < η Luft-Standard (1−ε^−0.4), ε = 10 | 0.786 | - | 0.700 … 0.950 | Heywood ch. 5: reale Stoffwerte senken η ggü. γ = 1,4 | ✅ |
| η Simulation / η Kraftstoff-Luft-Kreisprozess, ε = 12 (η_ref = 50.0 %, η_sim = 50.0 %) | 1.000 | - | 0.985 … 1.005 | Heywood ch. 5 | ✅ |
| η Kraftstoff-Luft < η Luft-Standard (1−ε^−0.4), ε = 12 | 0.794 | - | 0.700 … 0.950 | Heywood ch. 5: reale Stoffwerte senken η ggü. γ = 1,4 | ✅ |
| η steigt bei Abmagerung (λ = 1,3 vs. 1,0), ε = 10 | 1.038 | - | 1.020 … 1.150 | Heywood ch. 5 | ✅ |

## Volllast 3000 1/min (MBT)

| Prüfung | Wert | Einheit | Soll | Quelle | Ergebnis |
|---|---|---|---|---|---|
| Energiebilanz geschlossen | 3.02e-5 | - | 0.0 … 1.00e-3 | 1. Hauptsatz, periodischer Zustand | ✅ |
| Massenbilanz geschlossen | 1.10e-8 | - | 0.0 … 2.00e-3 | Massenerhaltung, periodischer Zustand | ✅ |
| Liefergrad λ_L (ohne Schwingrohr-Effekte, Phase 1) | 0.823 | - | 0.750 … 1.000 | Heywood ch. 6 | ✅ |
| Innerer Wirkungsgrad (Hochdruck) | 0.404 | - | 0.360 … 0.440 | Heywood ch. 5 | ✅ |
| Spez. Verbrauch b_e | 237.2 | g/kWh | 225.0 … 275.0 | Heywood ch. 15; Pischinger: Otto-Bestpunkt 230–260 | ✅ |
| Wandwärmeverlust / Kraftstoffenergie | 0.162 | - | 0.120 … 0.300 | Heywood ch. 12 | ✅ |
| Restgasanteil | 0.046 | - | 0.020 … 0.100 | Heywood ch. 6 | ✅ |
| Lage Spitzendruck bei MBT | 13.000 | °KW n. ZOT | 10.000 … 20.000 | Heywood ch. 9: p_max ≈ 16° n. OT bei MBT | ✅ |
| Schwerpunktlage MFB50 bei MBT | 6.946 | °KW n. ZOT | 4.000 … 12.000 | Heywood ch. 9: 50 % umgesetzt ≈ 10° n. OT | ✅ |
| Brennverzug 0–10 % | 11.968 | °KW | 8.000 … 30.000 | Heywood ch. 9 | ✅ |
| Hauptverbrennung 10–90 % | 29.332 | °KW | 15.000 … 40.000 | Heywood ch. 9 | ✅ |
| Spitzendruck | 58.916 | bar | 45.000 … 90.000 | typ. Sauger ε = 11 | ✅ |
| Abgastemperatur am Auslassventil (massengemittelt) | 962.1 | °C | 800.0 … 1050.0 | Heywood ch. 14; Pischinger | ✅ |
| Abgastemperatur am Krümmeraustritt (massengemittelt, 0D-Krümmer mit Wandwärme) (Phase 1 dividierte die Vorwärts-Enthalpie durch die Netto-Masse (Rückströmung am Austritt) und überschätzte so die EGT; in Phase 2 korrigiert) | 768.2 | °C | 650.0 … 950.0 | Heywood ch. 14 | ✅ |
| Reibmitteldruck | 1.054 | bar | 0.700 … 1.600 | Heywood ch. 13 | ✅ |

## Teillast 3000 1/min, DK 10 %

| Prüfung | Wert | Einheit | Soll | Quelle | Ergebnis |
|---|---|---|---|---|---|
| Saugrohrdruck | 0.701 | bar | 0.200 … 0.750 | gedrosselter Ottomotor | ✅ |
| Ladungswechselverlust p_mL | 0.367 | bar | 0.250 … 0.900 | Heywood ch. 5 | ✅ |
| Restgasanteil höher als Volllast | 3.095 | × | 1.300 … 6.000 | Heywood ch. 6 (Restgas steigt mit Drosselung) | ✅ |
| b_e höher als Volllast | 1.191 | × | 1.100 … 2.500 | Muscheldiagramm, Heywood ch. 15 | ✅ |
| Brenndauer 10–90 % länger als Volllast | 1.233 | × | 1.000 … 2.000 | Restgas senkt S_L, Heywood ch. 9 | ✅ |

## λ-Variation

| Prüfung | Wert | Einheit | Soll | Quelle | Ergebnis |
|---|---|---|---|---|---|
| λ für maximale Leistung | 0.950 | - | 0.800 … 0.950 | Heywood ch. 15: max. Leistung bei λ ≈ 0,85–0,9 | ✅ |
| λ für besten Wirkungsgrad (Maximum innerhalb des Sweeps) (Zyklenschwankungen und Teilbrände an der Magergrenze folgen mit dem Klopf-/Verbrennungsausbau in Phase 5) | 1.400 | - | 1.050 … 1.500 | Heywood ch. 15: bester Wirkungsgrad mager; ohne Zyklenschwankungen (Phase 1) liegt das Optimum magerer als im realen Motor | ✅ |

## Trends

| Prüfung | Wert | Einheit | Soll | Quelle | Ergebnis |
|---|---|---|---|---|---|
| η_i(ε = 12) / η_i(ε = 9) | 1.072 | × | 1.030 … 1.120 | Heywood ch. 5 (real, mit Wandwärme) | ✅ |
| Brennverzug (°KW) 6000 / 2000 1/min | 1.722 | × | 1.100 … 2.200 | Heywood ch. 9: Brennwinkel steigt nur schwach mit n | ✅ |
| p_mi bei 0,8 bar / 1,013 bar Umgebungsdruck | 0.781 | × | 0.740 … 0.830 | Füllung ∝ Dichte (Höhenkorrektur) | ✅ |

## Numerik

| Prüfung | Wert | Einheit | Soll | Quelle | Ergebnis |
|---|---|---|---|---|---|
| p_mi(1,0°) / p_mi(0,5°) − 1 | 1.15e-3 | - | -5.00e-3 … 5.00e-3 | Schrittweiten-Konvergenz | ✅ |

## Gasdynamik (1D-Rohr)

| Prüfung | Wert | Einheit | Soll | Quelle | Ergebnis |
|---|---|---|---|---|---|
| λ/4-Resonanz offen/geschlossen, L = 0.5 m, T = 300 K: f_sim / (c/4L) (f = 173.3 Hz, c/4L = 173.6 Hz (ohne Mündungskorrektur)) | 0.999 | - | 0.950 … 1.030 | Winterbone & Pearson; Kinsler et al. | ✅ |
| λ/4-Resonanz offen/geschlossen, L = 1 m, T = 300 K: f_sim / (c/4L) (f = 86.7 Hz, c/4L = 86.8 Hz (ohne Mündungskorrektur)) | 0.999 | - | 0.950 … 1.030 | Winterbone & Pearson; Kinsler et al. | ✅ |
| λ/4-Resonanz offen/geschlossen, L = 1 m, T = 900 K: f_sim / (c/4L) (f = 147.2 Hz, c/4L = 147.2 Hz (ohne Mündungskorrektur)) | 1.000 | - | 0.950 … 1.030 | Winterbone & Pearson; Kinsler et al. | ✅ |
| λ/2-Resonanz beidseitig geschlossen, L = 0,8 m: f_sim / (c/2L) (f = 216.7 Hz) | 0.999 | - | 0.970 … 1.030 | Kinsler et al. | ✅ |
| Stationäre Rohrströmung (2 m × 30 mm, Δp = 30 mbar): ṁ_sim / ṁ_Bernoulli+Blasius (ṁ = 35.76 g/s) | 0.997 | - | 0.950 … 1.050 | White: Darcy–Weisbach mit Blasius, Borda–Carnot | ✅ |

## Kurbeltrieb

| Prüfung | Wert | Einheit | Soll | Quelle | Ergebnis |
|---|---|---|---|---|---|
| Gleichmäßige Zündabstände 720°/z für alle 15 Bauformen-Presets | 15.000 | Anzahl | 15.000 … 15.000 | Zündfolge × Kröpfung | ✅ |
| R4: freie Massenkraft 2. Ordnung / (4·m_osz·r·ω²·A₂) | 1.000 | - | 0.990 … 1.010 | Pischinger: Massenausgleich | ✅ |
| R4: freie Massenkraft 1. Ordnung / (m_osz·r·ω²) | 1.25e-16 | - | 0.0 … 1.00e-6 | Pischinger | ✅ |
| Reihen-6: freie Kräfte und Momente 1./2. Ordnung (bezogen) | 6.27e-16 | - | 0.0 … 1.00e-6 | Pischinger: vollständig ausgeglichen | ✅ |
| V12 60°: freie Kräfte und Momente 1./2. Ordnung (bezogen) | 8.45e-16 | - | 0.0 … 1.00e-6 | Pischinger: vollständig ausgeglichen | ✅ |
| Boxer 6: freie Kräfte und Momente 1./2. Ordnung (bezogen) | 3.41e-16 | - | 0.0 … 1.00e-6 | Pischinger: vollständig ausgeglichen | ✅ |
| V8 Cross-Plane: Massenkraft 2. Ordnung (bezogen) | 3.65e-17 | - | 0.0 … 1.00e-6 | Pischinger | ✅ |
| V8 Cross-Plane: umlaufendes Moment 1. Ordnung vorhanden (bezogen auf m·r·ω²·a) | 5.060 | - | 0.500 … 20.000 | Pischinger: Ausgleich mit Gegengewichten | ✅ |
| V8 Flat-Plane: F₂ / F₂(R4) | 1.414 | - | 1.413 … 1.415 | zwei R4-Bänke unter 90° → √2 | ✅ |

## Ventiltrieb

| Prüfung | Wert | Einheit | Soll | Quelle | Ergebnis |
|---|---|---|---|---|---|
| Ventilflattern: Beginn in der Dynamiksimulation / geschlossene Grenzdrehzahl (n_Grenz = 9164 1/min, Abheben ab 9315 1/min) | 1.016 | - | 0.970 … 1.100 | Einmassenschwinger (Pischinger/Merker; Norton) | ✅ |
| Einlass-Nockenversteller +20°KW früh: Zunahme der Überschneidung | 20.000 | °KW | 19.990 … 20.010 | Geometrie der Steuerzeiten | ✅ |

## Mehrzylinder: Modell-R4 2,0 l Sauger (4V DOHC)

| Prüfung | Wert | Einheit | Soll | Quelle | Ergebnis |
|---|---|---|---|---|---|
| Energiebilanz geschlossen (6000 1/min) | 2.90e-5 | - | 0.0 … 1.00e-3 | 1. Hauptsatz | ✅ |
| Massenbilanz geschlossen (6000 1/min) | 2.26e-4 | - | 0.0 … 3.00e-3 | Massenerhaltung | ✅ |
| Liefergrad-Streuung der Zylinder (symmetrische 4-2-1-Anlage) | 8.33e-5 | - | 0.0 … 0.030 | symmetrische Saug-/Abgasanlage | ✅ |
| Mittelwert des Kurbelwellen-Momentenverlaufs / effektives Moment aus p·dV | 1.000 | - | 0.990 … 1.010 | Heywood ch. 2: Kurbeltriebskinematik | ✅ |
| Max. Liefergrad Saugmotor (Volllast-Hochlauf) | 0.975 | - | 0.850 … 1.050 | Spezifikation; Heywood ch. 6 | ✅ |
| Abgastemperatur bei Nennleistung (7000 1/min, Volllast) (massengemittelt am Sammelrohr-Austritt) | 929.3 | °C | 850.0 … 1000.0 | Spezifikation; Pischinger | ✅ |
| Abgasgegendruck bei Nennleistung (Sammelrohr, Mittelwert) | 1.293 | bar(a) | 1.050 … 1.450 | typ. Serien-Abgasanlage | ✅ |
| Spez. Verbrauch b_e Bestpunkt (3500 1/min, Volllast, MBT, λ = 1) | 245.7 | g/kWh | 230.0 … 260.0 | Spezifikation; Heywood ch. 15 | ✅ |
| Schwingrohr: Drehzahl max. Liefergrad kurz (0,2 m) / lang (0,55 m) (lang: 5500 1/min (λ_L 0.984), kurz: 7500 1/min (λ_L 0.956)) | 1.364 | × | 1.150 … 3.000 | Heywood ch. 7: Resonanzdrehzahl ∝ 1/L | ✅ |

## Leistungskorrektur

| Prüfung | Wert | Einheit | Soll | Quelle | Ergebnis |
|---|---|---|---|---|---|
| DIN 70020 bei Bezugsbedingungen (1013 hPa, 20 °C) | 1.000 | - | 1.000 … 1.000 | DIN 70020 | ✅ |
| EWG 80/1269 bei Bezugsbedingungen (99 kPa trocken, 25 °C) | 1.000 | - | 1.000 … 1.000 | 80/1269/EWG, ISO 1585 | ✅ |
| SAE J1349 bei Bezugsbedingungen (99 kPa trocken, 25 °C) | 1.000 | - | 1.000 … 1.000 | SAE J1349 | ✅ |
| DIN 70020, 950 hPa / 30 °C: CF / Handrechnung 1,08436 | 1.000 | - | 1.000 … 1.000 | DIN 70020 | ✅ |
| EWG 80/1269 Otto, 90 kPa / 35 °C: CF / Handrechnung 1,14359 | 1.000 | - | 1.000 … 1.000 | 80/1269/EWG Anh. I | ✅ |
| SAE J1349 Otto, 90 kPa / 35 °C: CF / Handrechnung 1,13961 | 1.000 | - | 1.000 … 1.000 | SAE J1349 | ✅ |

## Umgebungseinfluss (Physik gegen Norm)

| Prüfung | Wert | Einheit | Soll | Quelle | Ergebnis |
|---|---|---|---|---|---|
| heiß/hoch/feucht (920 hPa, 35 °C, 40 % rF): P·CF(EWG80/1269) / P bei Bezugsbedingungen (P = 77.0 kW, CF = 1.1477, P_Bezug = 89.0 kW) | 0.993 | - | 0.970 … 1.030 | ISO 1585 / 80/1269/EWG | ✅ |
| heiß/hoch/feucht (920 hPa, 35 °C, 40 % rF): P·CF(SAEJ1349) / P bei Bezugsbedingungen (P = 77.0 kW, CF = 1.1436, P_Bezug = 89.0 kW) | 0.990 | - | 0.970 … 1.030 | SAE J1349 | ✅ |
| heiß/hoch/feucht (920 hPa, 35 °C, 40 % rF): P·CF(DIN70020) / P bei Bezugsbedingungen (P = 77.0 kW, CF = 1.1292, P_Bezug = 92.6 kW (DIN: Gesamtdruck, Feuchte unberücksichtigt)) | 0.939 | - | 0.920 … 1.080 | DIN 70020; Martyr & Plint ch. 13 | ✅ |
| kalt (1020 hPa, 15 °C, 60 % rF): P·CF(EWG80/1269) / P bei Bezugsbedingungen (P = 93.5 kW, CF = 0.9570, P_Bezug = 89.0 kW) | 1.005 | - | 0.970 … 1.030 | ISO 1585 / 80/1269/EWG | ✅ |
| kalt (1020 hPa, 15 °C, 60 % rF): P·CF(SAEJ1349) / P bei Bezugsbedingungen (P = 93.5 kW, CF = 0.9576, P_Bezug = 89.0 kW) | 1.005 | - | 0.970 … 1.030 | SAE J1349 | ✅ |
| kalt (1020 hPa, 15 °C, 60 % rF): P·CF(DIN70020) / P bei Bezugsbedingungen (P = 93.5 kW, CF = 0.9849, P_Bezug = 92.6 kW (DIN: Gesamtdruck, Feuchte unberücksichtigt)) | 0.994 | - | 0.920 … 1.080 | DIN 70020; Martyr & Plint ch. 13 | ✅ |
| Höhe (850 hPa, 20 °C, 30 % rF): P·CF(EWG80/1269) / P bei Bezugsbedingungen (P = 75.0 kW, CF = 1.2009, P_Bezug = 89.0 kW) | 1.011 | - | 0.970 … 1.030 | ISO 1585 / 80/1269/EWG | ✅ |
| Höhe (850 hPa, 20 °C, 30 % rF): P·CF(SAEJ1349) / P bei Bezugsbedingungen (P = 75.0 kW, CF = 1.1944, P_Bezug = 89.0 kW) | 1.006 | - | 0.970 … 1.030 | SAE J1349 | ✅ |
| Höhe (850 hPa, 20 °C, 30 % rF): P·CF(DIN70020) / P bei Bezugsbedingungen (P = 75.0 kW, CF = 1.1921, P_Bezug = 92.6 kW (DIN: Gesamtdruck, Feuchte unberücksichtigt)) | 0.965 | - | 0.920 … 1.080 | DIN 70020; Martyr & Plint ch. 13 | ✅ |

## Motorprüfstand (Wirbelstrombremse, Drehzahlregler)

| Prüfung | Wert | Einheit | Soll | Quelle | Ergebnis |
|---|---|---|---|---|---|
| Stufentest 3000 1/min: Moment Kraftmessdose / Motormoment (141.8 / 141.8 Nm) | 1.000 | - | 0.995 … 1.005 | Martyr & Plint ch. 10 (Pendelmaschine) | ✅ |
| Stufentest 5000 1/min: Moment Kraftmessdose / Motormoment (172.3 / 172.3 Nm) | 1.000 | - | 0.995 … 1.005 | Martyr & Plint ch. 10 (Pendelmaschine) | ✅ |
| Stufentest: max. Drehzahlabweichung im Messfenster | 0.052 | 1/min | 0.0 … 10.000 | Martyr & Plint ch. 9 (n-Regelung) | ✅ |
| Rampe 600 1/min/s: Energiebilanz Welle (Motorarbeit = Bremsarbeit + ΔE_kin) | 9.47e-6 | - | 0.0 … 1.00e-3 | 1. Hauptsatz (Mechanik) | ✅ |
| Rampe: Momentendefizit gegenüber Motor / J_Motor·α (mittleres Defizit 9.53 Nm, J·α 9.53 Nm) | 1.000 | - | 0.900 … 1.100 | Newton: J·α beschleunigt das Schwungrad | ✅ |
| Rampe: mittlere Regelabweichung Drehzahl (Typ-2-Kreis: Rest aus steigendem Motormoment e ≈ −dT/dt / K_i) | 23.140 | 1/min | 0.0 … 30.000 | Kessler, symmetrisches Optimum (Typ-2-Regelkreis) | ✅ |
| Rampe mit vollständiger Trägheitskompensation: Messmoment / Motormoment (Mittel) | 1.000 | - | 0.990 … 1.010 | Martyr & Plint ch. 10 | ✅ |

## Rollenprüfstand (Fahrzeug, Reifen, Auslauf)

| Prüfung | Wert | Einheit | Soll | Quelle | Ergebnis |
|---|---|---|---|---|---|
| Energiebilanz (Motorarbeit = Verluste + Bremse + ΔE_kin) (Rest: quasistatische Schlupfnachführung) | 1.78e-4 | - | 0.0 … 5.00e-3 | 1. Hauptsatz (Mechanik) | ✅ |
| Auslauf: Schleppleistung bei 80 km/h / Verlustmodell × J_R/(J_R + J_Rad) (gemessen 3.01 kW, Modell 3.08 kW, Trägheitsanteil Rolle 0.979) | 0.997 | - | 0.970 … 1.030 | ISO 28580 (Rollwiderstand auf der Rolle); Naunheimer (Getriebeverluste) | ✅ |
| Motorleistung aus Rad + Schlepp / wahre Motorleistung (Mittel der Rampe) (systematisch zu niedrig: lastabhängige Verzahnungsverluste, Schlupf, Trägheit) | 0.928 | - | 0.880 … 1.000 | Verfahren Radleistung + Schleppleistung | ✅ |

## Einspritzventil & Gemischbildung

| Prüfung | Wert | Einheit | Soll | Quelle | Ergebnis |
|---|---|---|---|---|---|
| Einspritzmenge / ρ·Q·(t_i − t_tot), 6 ms @ 14 V | 1.000 | - | 1.000 … 1.000 | Bosch Ottomotor-Management | ✅ |
| 4000 1/min Volllast: Moment ECU-Kraftstoffsystem / ideal (gleiche Menge) (178.8 / 178.5 Nm) | 1.002 | - | 0.990 … 1.010 | Energieerhaltung | ✅ |
| Wandfilm stationär: Verbrauch / (Gasphase + Flüssigverlust) (Film 41.8 mg je Kanal) | 1.000 | - | 0.990 … 1.010 | x-τ-Modell, Aquino SAE 810494 | ✅ |
| Breitband-λ (Abgas-Atombilanz) / zugeführtes Luft-Kraftstoff-Verhältnis (λ zugeführt 0.907) | 1.001 | - | 0.980 … 1.020 | Brettschneider 1979; Heywood Kap. 4.9 | ✅ |

## Begrenzer (Zündunterbrechung)

| Prüfung | Wert | Einheit | Soll | Quelle | Ergebnis |
|---|---|---|---|---|---|
| 50 % ohne Zündung: Moment zwischen geschleppt und gefeuert (Anteil) (56.7 Nm; gefeuert 172.0, geschleppt -33.6 Nm; Luft der gefeuerten Zylinder -12 %) | 0.439 | - | 0.300 … 0.600 | Arbeit je Zylinder, Gasdynamik | ✅ |
| gefeuerte Zylinder: p_mi je Luftmasse / voll gefeuert (λ der gefeuerten Zylinder 0.79) | 0.976 | - | 0.930 … 1.050 | Heywood Kap. 5.5 (Wirkungsgrad über λ) | ✅ |
| Aussetzerzähler bei 2 von 4 Zylindern ohne Zündung | 2.000 | - | 2.000 … 2.000 | Zählung je Arbeitsspiel | ✅ |

## ECU Speed-Density (Basiskalibrierung)

| Prüfung | Wert | Einheit | Soll | Quelle | Ergebnis |
|---|---|---|---|---|---|
| 2000 1/min, Pedal 25 % (MAP 79 kPa): λ_ist / λ_soll ohne Regelung (Luft ECU 268 / real 262 mg) | 0.984 | - | 0.940 … 1.060 | Kennfeld aus dem Motormodell erzeugt | ✅ |
| 3500 1/min, Pedal 40 % (MAP 81 kPa): λ_ist / λ_soll ohne Regelung (Luft ECU 373 / real 374 mg) | 1.002 | - | 0.940 … 1.060 | Kennfeld aus dem Motormodell erzeugt | ✅ |
| 5000 1/min, Pedal 100 % (MAP 99 kPa): λ_ist / λ_soll ohne Regelung (Luft ECU 512 / real 519 mg) | 0.954 | - | 0.940 … 1.060 | Kennfeld aus dem Motormodell erzeugt | ✅ |

## ECU Lambdaregelung

| Prüfung | Wert | Einheit | Soll | Quelle | Ergebnis |
|---|---|---|---|---|---|
| Injektor 10 % zu groß eingetragen: λ_ist / λ_soll nach 6 s (STFT 5.9 %, LTFT 5.0 %) | 1.006 | - | 0.985 … 1.015 | Bosch Lambda-Regelung | ✅ |
| Gesamtkorrektur STFT + LTFT (erwartet ≈ +10 %) | 10.824 | % | 7.000 … 13.000 | Q_ECU/Q_real = 1,1 | ✅ |

## ECU Autotune

| Prüfung | Wert | Einheit | Soll | Quelle | Ergebnis |
|---|---|---|---|---|---|
| VE −15 %: (λ_ist/λ_soll) / Wert ohne Fehler, erwartet 1/0,85 = 1,176 (Schritt 1: 1.225, Schritt 2: 0.963) | 1.214 | - | 1.120 … 1.240 | λ ∝ 1/VE_ECU, MAP-Rückwirkung | ✅ |
| nach zwei Korrekturschritten z·(λ_ist/λ_soll) (VE am Punkt 64.3 %) | 1.005 | - | 0.980 … 1.020 | Kennfeld-Abfahren mit Breitbandsonde | ✅ |

## Aufladung

| Prüfung | Wert | Einheit | Soll | Quelle | Ergebnis |
|---|---|---|---|---|---|
| Läufer-Leistungsbilanz (P_T − P_V − P_Lager)/P_T | 1.87e-3 | - | -0.030 … 0.030 | J·ω·dω/dt = P_T − P_V − P_L = 0 im Beharrungszustand | ✅ |
| Verdichteraustrittstemperatur T₂ / T₂(Isentrope, η_s) (T₂ 103 °C, Π 1.83, η 0.738) | 0.997 | - | 0.970 … 1.030 | Heywood Gl. 6.33: T₂ = T₁(1 + (Π^((κ−1)/κ) − 1)/η_s) | ✅ |
| Energiebilanz Motor + Turbolader | -3.93e-5 | - | -0.010 … 0.010 | 1. Hauptsatz über das Arbeitsspiel inkl. Wellenarbeit der Strömungsmaschinen | ✅ |
| Massenbilanz Motor + Turbolader | 6.46e-4 | - | -5.00e-3 … 5.00e-3 | Massenerhaltung im Gasnetz | ✅ |
| Saugrohrdruck − Soll (Prüfstands-Ladedruckregler) | -0.728 | kPa | -4.000 … 4.000 | Integralregler auf das Wastegate | ✅ |
| Moment-/Dichteverhältnis (M_T/M_S)/(p_T/p_S) (147 → 275 Nm) | 1.038 | - | 0.750 … 1.050 | Heywood Kap. 6.8: Moment ∝ Ladungsdichte; Abzüge durch Ladelufttemperatur und Abgasgegendruck | ✅ |
| Ladeluftkühler-Wirkungsgrad ε im Betrieb | 0.899 | - | 0.500 … 0.950 | ε = (T₂ − T_LLK)/(T₂ − T_U), NTU-Methode (VDI-Wärmeatlas) | ✅ |
| Grundladedruck nur mit Wastegate-Feder (rel.) | 0.808 | bar | 0.450 … 1.300 | Kräftegleichgewicht an der Dose: (p₂ − p_U)·A_Dose = F_Feder + c·Hub | ✅ |
| Turboloch t₉₀ Saugrohrdruck nach Vollgas-Sprung (2500 1/min) (0.36 → 1.79 bar) | 1.545 | s | 0.200 … 3.000 | Läuferträgheit + Füllung der Ladeluftstrecke | ✅ |
| Turboloch: t₉₀(3·J)/t₉₀(J) | 1.880 | - | 1.300 … 4.000 | J·ω·dω/dt = ΔP: größere Trägheit → langsamerer Hochlauf | ✅ |
| Roots-Kompressor: Saugrohrdruck bei 2000 1/min (Antriebsmoment 9.5 Nm) | 1.317 | bar | 1.150 … 2.000 | Verdränger: Fördermenge ∝ Drehzahl, Ladedruck ab niedriger Drehzahl | ✅ |

## Klopfen

| Prüfung | Wert | Einheit | Soll | Quelle | Ergebnis |
|---|---|---|---|---|---|
| Zündverzug Douaud-Eyzat (OZ 95, 40 atm, 900 K, φ = 1) (τ = 1.914 ms) | 1.000 | - | 0.999 … 1.001 | Douaud & Eyzat 1978, SAE 780080 | ✅ |
| Klopfintensität bei 34° v.OT, Super 95 | 6.124 | bar | 0.100 … 20.000 | Heywood Kap. 9.6: Volllast, früher Zündwinkel klopft | ✅ |
| MAPO Racing 102 / Super 95 | 0.762 | - | 0.0 … 0.800 | höhere Oktanzahl → längerer Zündverzug | ✅ |
| Klopfbeginn ohne LLK − mit LLK (heißere Ladeluft) (Ladeluft 33 / 102 °C, MAPO 1.3 / 5.3 bar) | -12.500 | °KW | -40.000 … -3.000 | heißere Endgasladung → kürzerer Zündverzug (Heywood Kap. 9.6.3) | ✅ |
| MAPO bei 16° v.OT | 0.0 | bar | 0.0 … 0.050 | Spätzündung: niedrigerer Druck/Temperatur im Endgas | ✅ |

## Zyklenschwankungen

| Prüfung | Wert | Einheit | Soll | Quelle | Ergebnis |
|---|---|---|---|---|---|
| COV(p_mi) Teillast λ = 1 | 0.987 | % | 0.700 … 5.000 | Heywood Kap. 9.4: typ. 1–3 %, Fahrbarkeitsgrenze 10 % | ✅ |
| COV(p_mi) λ = 1,3 / λ = 1 | 1.593 | - | 1.200 … 20.000 | mageres Gemisch: langsamere Flammenkernbildung, größere Streuung | ✅ |

## ECU Ladedruck & Klopfregelung

| Prüfung | Wert | Einheit | Soll | Quelle | Ergebnis |
|---|---|---|---|---|---|
| Saugrohrdruck − Ladedruck-Soll (PID, 3500 1/min) | -9.68e-3 | kPa | -3.000 … 3.000 | PID mit Vorsteuerung auf das Wastegate-Taktventil | ✅ |
| Klopfrücknahme bei Zündkennfeld +10° | 6.858 | °KW | 2.000 … 12.000 | zylinderselektive Klopfregelung (Bosch, Ottomotor-Management) | ✅ |

## Schadensmodell

| Prüfung | Wert | Einheit | Soll | Quelle | Ergebnis |
|---|---|---|---|---|---|
| Pleuel: Bruch bei 6300 1/min (Grenze aus m·r·ω²(1+λ) bei 6000) | 1.000 | - | 1.000 … 1.000 | Massenkraft im Ladungswechsel-OT | ✅ |
| Pleuel: kein Bruch bei 5000 1/min | 0.0 | - | 0.0 … 0.0 | Massenkraft unter der Festigkeit | ✅ |
| Dauerklopfen (Zündung 24° bei 1,8 bar): Zeit bis Kolben-/Dichtungsschaden (MAPO 7.6 bar, p_max 105 bar) | 2.640 | s | 0.0 … 60.000 | Fitton & Nates SAE 962084: Schwerklopfen zerstört Ringstege in Sekunden | ✅ |
| Öldruck 3000 1/min, 100 °C (Abgleichpunkt) | 3.500 | bar | 3.300 … 3.700 | Pumpe ∝ n, Lagerleckage ∝ p/μ | ✅ |
| Öldruck 150 °C / 100 °C | 0.367 | - | 0.300 … 0.800 | Vogel-Viskosität: dünneres Heißöl → weniger Druck | ✅ |
| Öldruck kalt (20 °C, 6000 1/min) = Überdruckventil | 1.000 | - | 0.999 … 1.001 | Überdruckventil begrenzt | ✅ |
| Turbo-Überdrehzahl 112 %: Verdichterrad geborsten | 1.000 | - | 1.000 … 1.000 | Berstdrehzahl ≈ 110 % der zulässigen Drehzahl | ✅ |

## Diesel (VW 1.9 SDI, 2400 1/min)

| Prüfung | Wert | Einheit | Soll | Quelle | Ergebnis |
|---|---|---|---|---|---|
| Energiebilanz geschlossen | 1.30e-4 | - | 0.0 … 1.00e-3 | 1. Hauptsatz, Kraftstoff in den geschlossenen Zylinder eingespritzt | ✅ |
| Massenbilanz geschlossen | 3.21e-4 | - | 0.0 … 2.00e-3 | Massenerhaltung | ✅ |
| λ im Zylinder = λ-Vorgabe (Einspritzmenge aus der Luftmasse) | 1.000 | - | 0.980 … 1.020 | Mengenregelung: m_K = m_L/(λ·L_st) | ✅ |
| Spez. Verbrauch b_e an der Rauchgrenze | 220.8 | g/kWh | 200.0 … 250.0 | Heywood ch. 15; Mollenhauer: kleiner DI-Saugdiesel 205–240 g/kWh | ✅ |
| Spitzendruck | 78.438 | bar | 60.000 … 110.0 | Saugdiesel ε ≈ 19 (Mollenhauer, Handbuch Dieselmotoren) | ✅ |
| Abgastemperatur an der Rauchgrenze | 674.3 | °C | 550.0 … 800.0 | Heywood ch. 14 | ✅ |
| Zündverzug Simulation / Handrechnung Hardenburg-Hase (2.76 °KW = 0.19 ms) | 1.002 | - | 0.900 … 1.100 | Hardenburg & Hase, SAE 790493 (Heywood Gl. 10.37) | ✅ |
| Zündverzug im Bereich direkteinspritzender Diesel | 2.764 | °KW | 1.000 … 15.000 | Heywood ch. 10.6 | ✅ |
| Kältere Ladung (−100 K) verlängert den Zündverzug (bei 55 bar schwache Temperaturabhängigkeit; stärker bei niedrigem Druck (Kaltstart)) | 1.090 | × | 1.020 … 3.000 | Arrhenius-Ansatz, Heywood ch. 10.6 | ✅ |
| Cetanzahl 40 statt 52 verlängert den Zündverzug | 1.075 | × | 1.020 … 2.000 | E_A = 618 840/(CZ + 25) | ✅ |
| Längerer Zündverzug → größerer vorgemischter Anteil β (Watson) | 0.300 | - | 0.050 … 1.000 | Watson, Pilley & Marzouk, SAE 800029 | ✅ |
| Mehr Kraftstoff (λ 2,0 → 1,25): Drehmoment steigt | 1.580 | × | 1.300 … 1.800 | Qualitätsregelung des Diesels | ✅ |
| Mehr Kraftstoff: Abgastemperatur steigt | 188.2 | K | 80.000 … 500.0 | Heywood ch. 14 | ✅ |
| Früherer Spritzbeginn (14° statt 2° v. OT): Spitzendruck steigt | 33.099 | bar | 5.000 … 60.000 | Heywood ch. 10 | ✅ |
| Früherer Spritzbeginn: Verbrennungsschwerpunkt früher | 12.036 | °KW | 6.000 … 14.000 | Verschiebung ≈ Spritzbeginn-Differenz | ✅ |

## Preset Honda K20A2

| Prüfung | Wert | Einheit | Soll | Quelle | Ergebnis |
|---|---|---|---|---|---|
| Nennleistung: Abweichung Simulation/Hersteller (Sim 147.0 kW @ 8000 · Hersteller 147 kW @ 7400 1/min) | -0.026 | % | -8.000 … 8.000 | Honda Pressemappe Civic Type R (EP3), EU-Ausführung (EWG80/1269) | ✅ |
| Max. Drehmoment: Abweichung Simulation/Hersteller (Sim 194 Nm @ 4000 · Hersteller 196 Nm @ 5900 1/min) | -0.768 | % | -8.000 … 8.000 | Honda Pressemappe Civic Type R (EP3), EU-Ausführung (EWG80/1269) | ✅ |

## Preset Mazda B6ZE

| Prüfung | Wert | Einheit | Soll | Quelle | Ergebnis |
|---|---|---|---|---|---|
| Nennleistung: Abweichung Simulation/Hersteller (Sim 88.2 kW @ 7000 · Hersteller 85 kW @ 6500 1/min) | 3.783 | % | -8.000 … 8.000 | Mazda Pressedaten MX-5 (NA) 1.6, 115 PS (DIN 70020) | ✅ |
| Max. Drehmoment: Abweichung Simulation/Hersteller (Sim 143 Nm @ 4500 · Hersteller 136 Nm @ 5500 1/min) | 5.070 | % | -8.000 … 8.000 | Mazda Pressedaten MX-5 (NA) 1.6, 115 PS (DIN 70020) | ✅ |

## Preset BMW S54B32

| Prüfung | Wert | Einheit | Soll | Quelle | Ergebnis |
|---|---|---|---|---|---|
| Nennleistung: Abweichung Simulation/Hersteller (Sim 233.0 kW @ 7900 · Hersteller 252 kW @ 7900 1/min) | -7.538 | % | -8.000 … 8.000 | BMW Pressemappe M3 (E46), 343 PS (EWG80/1269) | ✅ |
| Max. Drehmoment: Abweichung Simulation/Hersteller (Sim 340 Nm @ 6000 · Hersteller 365 Nm @ 4900 1/min) | -6.865 | % | -8.000 … 8.000 | BMW Pressemappe M3 (E46), 343 PS (EWG80/1269) | ✅ |

## Preset GM LS3

| Prüfung | Wert | Einheit | Soll | Quelle | Ergebnis |
|---|---|---|---|---|---|
| Nennleistung: Abweichung Simulation/Hersteller (Sim 305.9 kW @ 6500 · Hersteller 321 kW @ 5900 1/min) | -4.710 | % | -8.000 … 8.000 | GM Powertrain Datenblatt LS3 (436 hp SAE certified) (SAE J1349) | ✅ |
| Max. Drehmoment: Abweichung Simulation/Hersteller (Sim 566 Nm @ 4600 · Hersteller 575 Nm @ 4600 1/min) | -1.548 | % | -8.000 … 8.000 | GM Powertrain Datenblatt LS3 (436 hp SAE certified) (SAE J1349) | ✅ |

## Preset VW EA113 2.0 TFSI

| Prüfung | Wert | Einheit | Soll | Quelle | Ergebnis |
|---|---|---|---|---|---|
| Nennleistung: Abweichung Simulation/Hersteller (Sim 153.0 kW @ 6000 · Hersteller 147 kW @ 5100 1/min) | 4.055 | % | -8.000 … 8.000 | VW Pressemappe Golf V GTI, 200 PS (EWG80/1269) | ✅ |
| Max. Drehmoment: Abweichung Simulation/Hersteller (Sim 273 Nm @ 4000 · Hersteller 280 Nm @ 1800–5000 1/min) | -2.328 | % | -8.000 … 8.000 | VW Pressemappe Golf V GTI, 200 PS (EWG80/1269) | ✅ |

## Preset VW 1.9 SDI (Diesel)

| Prüfung | Wert | Einheit | Soll | Quelle | Ergebnis |
|---|---|---|---|---|---|
| Nennleistung: Abweichung Simulation/Hersteller (Sim 51.2 kW @ 4800 · Hersteller 50 kW @ 4200 1/min) | 2.326 | % | -8.000 … 8.000 | VW Pressedaten Golf IV SDI, 68 PS (EWG80/1269) | ✅ |
| Max. Drehmoment: Abweichung Simulation/Hersteller (Sim 132 Nm @ 3200 · Hersteller 133 Nm @ 2200–2600 1/min) | -0.508 | % | -8.000 … 8.000 | VW Pressedaten Golf IV SDI, 68 PS (EWG80/1269) | ✅ |
