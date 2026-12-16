/** Sections and ready-made templates of the PDF test report (no jsPDF import, for the dialog). */

export type SectionId = 'summary' | 'engine' | 'curve' | 'table' | 'maxima' | 'temps' | 'mixture' | 'knock' | 'road' | 'grid' | 'damage' | 'setup' | 'warnings' | 'notes' | 'signature';

export const SECTIONS: { id: SectionId; name: string; text: string }[] = [
  { id: 'summary', name: 'Kennwerte', text: 'Max. Leistung und Drehmoment (korrigiert und unkorrigiert) mit Drehzahl, Korrekturfaktor, Umgebung, Prüfmodus.' },
  { id: 'engine', name: 'Motordaten', text: 'Bauart, Zylinder, Bohrung × Hub, Hubraum, Verdichtung, Aufladung, Kraftstoff.' },
  { id: 'curve', name: 'Leistungsdiagramm', text: 'Leistung und Drehmoment über der Drehzahl, mit den Vergleichsläufen.' },
  { id: 'table', name: 'Messwerttabelle', text: 'Moment, Leistung, Lambda, Zündung, Ladedruck, Abgastemperatur, Verbrauch in Drehzahl- bzw. Zeitschritten.' },
  { id: 'maxima', name: 'Maximalwerte mit Drehzahl', text: 'Höchstwerte von Leistung, Temperaturen, Drücken und Klopfen und bei welcher Drehzahl sie auftraten.' },
  { id: 'temps', name: 'Temperaturen', text: 'Abgas, Kolben, Auslassventil, Kühlmittel, Öl, Ladeluft über Drehzahl bzw. Zeit.' },
  { id: 'mixture', name: 'Gemisch, Zündung, Ladedruck', text: 'Lambda und Zündwinkel, Ladedruck und Klopfrücknahme.' },
  { id: 'knock', name: 'Klopfen je Zylinder', text: 'Max. und mittlere Zündwinkelrücknahme je Zylinder, Klopfintensität.' },
  { id: 'road', name: 'Streckenfahrt', text: 'Rundenzeiten, Laufleistung, Beschleunigung, Verbrauch (nur Prüfmodus Streckenfahrt).' },
  { id: 'grid', name: 'Kennfeldraster', text: 'Messpunkte des Kennfeld-Rasters (nur Prüfmodus Kennfeld).' },
  { id: 'damage', name: 'Motorzustand', text: 'Ermüdung je Zylinder und Bauteil, Schäden mit Ursache.' },
  { id: 'setup', name: 'Prüfstand & Abstimmung', text: 'Prüfstand, Bremse, Steuerung, Zündkennlinie, Lambda, Ladedruck-Soll, Klopfregelung, Spielwiese.' },
  { id: 'warnings', name: 'Hinweise', text: 'Hinweise und Abbruchgrund des Laufs.' },
  { id: 'notes', name: 'Bemerkungen', text: 'Freier Text aus dem Feld „Bemerkungen“.' },
  { id: 'signature', name: 'Unterschriften', text: 'Felder für Ort/Datum, Prüfer und Kunde.' },
];

export const TEMPLATES: { id: string; name: string; text: string; sections: SectionId[] }[] = [
  { id: 'power', name: 'Leistungsdiagramm (kompakt)', text: 'Kennwerte und Leistungsdiagramm – das typische Blatt nach der Leistungsmessung.', sections: ['summary', 'curve', 'notes'] },
  { id: 'customer', name: 'Kundenbericht (Vorher/Nachher)', text: 'Für den Kunden: Kennwerte, Diagramm mit Vergleichsläufen, Messwerte, Bemerkungen, Unterschrift.', sections: ['summary', 'engine', 'curve', 'table', 'notes', 'signature'] },
  { id: 'thermal', name: 'Thermik & Bauteilschutz', text: 'Maximalwerte mit Drehzahl, Temperaturen, Gemisch, Klopfen, Motorzustand.', sections: ['summary', 'maxima', 'temps', 'mixture', 'knock', 'damage', 'warnings'] },
  { id: 'tuning', name: 'Abstimmprotokoll', text: 'Alles für den Abstimmer: Motor, Prüfstand/Abstimmung, Gemisch, Klopfen, Messwerte, Kennfeld.', sections: ['summary', 'engine', 'setup', 'curve', 'mixture', 'knock', 'table', 'grid', 'maxima', 'warnings', 'notes'] },
  { id: 'endurance', name: 'Dauerlauf / Streckenfahrt', text: 'Strecke, Maximalwerte, Temperaturverläufe, Motorzustand.', sections: ['summary', 'road', 'maxima', 'temps', 'knock', 'damage', 'warnings', 'notes'] },
  { id: 'full', name: 'Vollständiger Prüfbericht', text: 'Alle Abschnitte.', sections: SECTIONS.map((s) => s.id) },
];

export interface ReportMeta {
  title: string;
  /** test bench / workshop */
  company: string;
  operator: string;
  customer: string;
  vehicle: string;
  notes: string;
  /** date and time shown in the report */
  date: string;
}

