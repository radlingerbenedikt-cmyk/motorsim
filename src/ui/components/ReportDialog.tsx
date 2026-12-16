import { useEffect, useMemo, useState } from 'react';
import { useStore } from '../../state/store';
import { SECTIONS, TEMPLATES, type ReportMeta, type SectionId } from '../report/templates';

const META_KEY = 'motorsim.report.meta';

function loadMeta(): Partial<ReportMeta> {
  try {
    return JSON.parse(localStorage.getItem(META_KEY) ?? '{}') as Partial<ReportMeta>;
  } catch {
    return {};
  }
}

const nowText = () => new Date().toLocaleString('de-DE', { dateStyle: 'medium', timeStyle: 'short' });

/** dialog for the PDF test report: template, sections, header data, preview, download */
export function ReportDialog({ onClose }: { onClose: () => void }) {
  const { dynoResult, cfg, dyno, ecu, standard, powerUnit, torqueUnit, runs, overlay } = useStore();
  const [tpl, setTpl] = useState('customer');
  const [sections, setSections] = useState<SectionId[]>(TEMPLATES.find((t) => t.id === 'customer')!.sections);
  const [withCompare, setWithCompare] = useState(true);
  const [meta, setMeta] = useState<ReportMeta>(() => {
    const m = loadMeta();
    return { title: 'Prüfbericht Leistungsmessung', company: m.company ?? '', operator: m.operator ?? '', customer: '', vehicle: '', notes: '', date: nowText() };
  });
  const [url, setUrl] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  const compare = useMemo(() => runs.filter((r) => overlay.includes(r.id)).map((r) => ({ name: r.name, result: r.result })), [runs, overlay]);

  useEffect(() => () => {
    if (url) URL.revokeObjectURL(url);
  }, [url]);

  if (!dynoResult) return null;

  const pickTemplate = (id: string) => {
    setTpl(id);
    const t = TEMPLATES.find((x) => x.id === id);
    if (t) setSections(t.sections);
  };

  const build = async () => {
    setBusy(true);
    setErr('');
    try {
      localStorage.setItem(META_KEY, JSON.stringify({ company: meta.company, operator: meta.operator }));
      const { buildReport, reportFileName } = await import('../report/pdfReport');
      const inp = { result: dynoResult, cfg, dyno, ecu, standard, powerUnit, torqueUnit, compare: withCompare ? compare : [], meta, sections };
      return { doc: buildReport(inp), name: reportFileName(inp) };
    } catch (e) {
      setErr(String(e));
      return null;
    } finally {
      setBusy(false);
    }
  };

  const preview = async () => {
    const r = await build();
    if (!r) return;
    if (url) URL.revokeObjectURL(url);
    setUrl(URL.createObjectURL(r.doc.output('blob')));
  };

  const save = async () => {
    const r = await build();
    r?.doc.save(r.name);
  };

  const field = (k: keyof ReportMeta, label: string, ph = '') => (
    <label className="flex flex-col gap-0.5 text-xs text-slate-400">
      {label}
      <input className="rounded border border-slate-600 bg-slate-800 px-1 py-0.5 text-sm text-slate-100" placeholder={ph} value={meta[k]} onChange={(e) => setMeta({ ...meta, [k]: e.target.value })} />
    </label>
  );

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center overflow-auto bg-black/60 p-4" data-testid="report-dialog">
      <div className="panel w-full max-w-6xl space-y-3">
        <div className="flex items-center gap-2">
          <span className="text-base font-semibold text-amber-300">Prüfbericht als PDF</span>
          <span className="text-xs text-slate-400">Vorlage wählen, Abschnitte an- oder abwählen, Kopfdaten eintragen.</span>
          <button className="btn ml-auto" onClick={onClose}>
            Schließen
          </button>
        </div>
        <div className="grid gap-3 lg:grid-cols-[22rem_1fr]">
          <div className="space-y-3">
            <div className="space-y-1">
              <div className="text-xs font-semibold text-slate-300">Vorlage</div>
              {TEMPLATES.map((t) => (
                <label key={t.id} className="flex cursor-pointer items-start gap-2 text-sm" title={t.text}>
                  <input type="radio" name="report-template" checked={tpl === t.id} onChange={() => pickTemplate(t.id)} data-testid={`report-tpl-${t.id}`} />
                  <span>
                    {t.name}
                    <span className="block text-xs text-slate-500">{t.text}</span>
                  </span>
                </label>
              ))}
            </div>
            <div className="space-y-1">
              <div className="text-xs font-semibold text-slate-300">Abschnitte</div>
              <div className="grid grid-cols-2 gap-x-2">
                {SECTIONS.map((s) => (
                  <label key={s.id} className="flex items-center gap-1 text-xs" title={s.text}>
                    <input
                      type="checkbox"
                      checked={sections.includes(s.id)}
                      onChange={(e) => {
                        setTpl('');
                        setSections(e.target.checked ? [...sections, s.id] : sections.filter((x) => x !== s.id));
                      }}
                    />
                    {s.name}
                  </label>
                ))}
              </div>
              <label className="flex items-center gap-1 text-xs text-slate-300">
                <input type="checkbox" checked={withCompare} onChange={(e) => setWithCompare(e.target.checked)} />
                Vergleichsläufe ins Diagramm ({compare.length} im Vergleich gewählt)
              </label>
            </div>
            <div className="grid grid-cols-2 gap-2">
              {field('title', 'Titel')}
              {field('date', 'Datum')}
              {field('company', 'Prüfstand / Firma', 'wird gemerkt')}
              {field('operator', 'Prüfer', 'wird gemerkt')}
              {field('customer', 'Kunde')}
              {field('vehicle', 'Fahrzeug / Kennzeichen')}
            </div>
            <label className="flex flex-col gap-0.5 text-xs text-slate-400">
              Bemerkungen
              <textarea className="h-20 rounded border border-slate-600 bg-slate-800 px-1 py-0.5 text-sm text-slate-100" value={meta.notes} onChange={(e) => setMeta({ ...meta, notes: e.target.value })} />
            </label>
            <div className="flex gap-2">
              <button className="btn" disabled={busy || !sections.length} onClick={preview} data-testid="report-preview">
                Vorschau
              </button>
              <button className="rounded bg-amber-500 px-3 py-1 text-sm font-semibold text-slate-900 hover:bg-amber-400 disabled:opacity-40" disabled={busy || !sections.length} onClick={save} data-testid="report-download">
                PDF herunterladen
              </button>
            </div>
            {err && <div className="text-xs text-red-400">{err}</div>}
          </div>
          <div className="min-h-[60vh] rounded border border-slate-700 bg-slate-900">
            {url ? (
              <iframe title="Vorschau Prüfbericht" src={url} className="h-[75vh] w-full rounded" />
            ) : (
              <div className="flex h-full items-center justify-center p-6 text-sm text-slate-500">„Vorschau“ zeigt den Bericht hier an.</div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
