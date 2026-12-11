import { useMemo, useState, type ReactNode } from 'react';
import { Dialog } from 'radix-ui';
import { X } from 'lucide-react';
import { toast } from '../lib/store.ts';
import { defaultPaper, PAPER, pdfPages, rasterSize, type PdfPaper } from './export-layout.ts';
import { downloadBlob, exportCanvas, planExport, type ExportOptions, type ExportSource, type ExportTheme } from './export-render.tsx';
import './canvas-dialogs.css';
import './minimap-export.css';

const plural = (n: number, w: string) => `${n.toLocaleString()} ${w}${n === 1 ? '' : 's'}`;

interface Props {
  /** The canvas as it was when the dialog opened; null while closed. */
  source: ExportSource | null;
  onClose: () => void;
}

/**
 * Export the canvas or the selection as a PNG or a PDF (#50), from the canvas name menu.
 * Light colours by default; a scale for the image's size (PNG) or sharpness (PDF); a PDF is one
 * page fitted to the content or tiled A4 / Letter pages.
 */
export function ExportDialog({ source, onClose }: Props) {
  return (
    <Dialog.Root open={!!source} onOpenChange={(open) => !open && onClose()}>
      <Dialog.Portal>
        <Dialog.Overlay className="cv-dialog-overlay" />
        <Dialog.Content className="card cv-dialog cv-export-dialog" aria-describedby={undefined} data-testid="canvas-export-dialog">
          {source && <Body source={source} close={onClose} />}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

function appTheme(): ExportTheme {
  const t = document.documentElement.dataset.theme;
  return t === 'dark' || t === 'catalogue' ? t : 'light';
}

function Body({ source, close }: { source: ExportSource; close: () => void }) {
  const hasSelection = source.selection.size > 0;
  const [scope, setScope] = useState<ExportOptions['scope']>(hasSelection ? 'selection' : 'all');
  const [format, setFormat] = useState<ExportOptions['format']>('png');
  const [scale, setScale] = useState(2);
  const current = appTheme();
  const [theme, setTheme] = useState<ExportTheme>('light');
  const plan = useMemo(() => planExport(source, scope), [scope, source]);
  const [paper, setPaper] = useState<PdfPaper>(() => (plan ? defaultPaper(plan.bounds) : 'fit'));
  const [progress, setProgress] = useState<number | null>(null);
  const busy = progress !== null;

  const summary = useMemo(() => {
    if (!plan) return 'Nothing to export.';
    const what = `${plural(plan.nodes.length, 'card')}${plan.edges.length ? `, ${plural(plan.edges.length, 'arrow')}` : ''}`;
    if (format === 'png') {
      const size = rasterSize(plan.bounds, scale);
      const dims = `${size.width.toLocaleString()} × ${size.height.toLocaleString()} px`;
      return `${what}. ${dims}${size.clamped ? `, drawn at ${Math.round(size.scale * 100)}% to stay within the browser’s image size limit` : ''}.`;
    }
    const pages = pdfPages(plan.bounds, paper);
    if (paper === 'fit') return `${what}. One page, fitted to the content.`;
    const landscape = pages[0].width > pages[0].height;
    return `${what}. ${plural(pages.length, `${PAPER[paper].name} page`)}, ${landscape ? 'landscape' : 'portrait'}.`;
  }, [format, paper, plan, scale]);

  const run = async () => {
    if (!plan || busy) return;
    setProgress(0);
    try {
      const result = await exportCanvas(source, { scope, format, scale, theme, paper }, (done, total) => setProgress(done / total));
      downloadBlob(result.blob, result.filename);
      const notes: string[] = [];
      if (result.skippedRemote) notes.push(`${plural(result.skippedRemote, 'picture')} from the web ${result.skippedRemote === 1 ? 'wasn’t' : 'weren’t'} saved offline, so ${result.skippedRemote === 1 ? 'it was' : 'they were'} left out.`);
      if (result.failed) notes.push(`${plural(result.failed, 'library picture')} couldn’t be loaded.`);
      if (result.scaledTo && format === 'pdf') notes.push(`Drawn at ${Math.round(result.scaledTo * 100)}% to stay within the size limit.`);
      toast([`Exported “${result.filename}”.`, ...notes].join(' '), { tone: notes.length ? undefined : 'ok', ms: notes.length ? 9000 : 4200 });
      close();
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Could not export the canvas', { tone: 'error' });
      setProgress(null);
    }
  };

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        void run();
      }}
    >
      <div className="flex items-center justify-between">
        <Dialog.Title className="font-serif text-[20px]">Export “{source.name}”</Dialog.Title>
        <Dialog.Close className="btn btn-sm btn-quiet" aria-label="Close" type="button">
          <X size={16} />
        </Dialog.Close>
      </div>
      <fieldset className="cv-export-fields" disabled={busy}>
        <Choice legend="Export" name="scope" value={scope} onChange={setScope} options={[{ value: 'all', label: 'Whole canvas' }, { value: 'selection', label: hasSelection ? `Selection (${source.selection.size})` : 'Selection', disabled: !hasSelection }]} />
        <Choice legend="Format" name="format" value={format} onChange={setFormat} options={[{ value: 'png', label: 'PNG image' }, { value: 'pdf', label: 'PDF' }]} />
        <Choice legend={format === 'png' ? 'Size' : 'Sharpness'} name="scale" value={String(scale)} onChange={(v) => setScale(Number(v))} options={[1, 2, 3].map((s) => ({ value: String(s), label: `${s}×` }))} />
        {format === 'pdf' && (
          <Choice
            legend="Pages"
            name="paper"
            value={paper}
            onChange={setPaper}
            options={[
              { value: 'fit', label: 'One page' },
              { value: 'a4', label: 'A4 pages' },
              { value: 'letter', label: 'Letter pages' },
            ]}
          />
        )}
        <Choice
          legend="Colours"
          name="theme"
          value={theme}
          onChange={setTheme}
          options={[
            { value: 'light', label: 'Light' },
            { value: current === 'catalogue' ? 'catalogue' : 'dark', label: current === 'catalogue' ? 'Catalogue' : 'Dark' },
          ]}
        />
      </fieldset>
      <p className="cv-export-summary" data-testid="canvas-export-summary">
        {summary}
      </p>
      <div className="cv-dialog-actions">
        <Dialog.Close className="btn" type="button">
          Cancel
        </Dialog.Close>
        <button className="btn btn-primary cv-export-go" disabled={!plan || busy} data-testid="canvas-export-go">
          {busy ? `Exporting… ${Math.round((progress ?? 0) * 100)}%` : `Export ${format === 'png' ? 'PNG' : 'PDF'}`}
        </button>
      </div>
      <div className="sr-only" aria-live="polite">
        {busy ? 'Exporting' : ''}
      </div>
    </form>
  );
}

interface ChoiceProps<T extends string> {
  legend: ReactNode;
  name: string;
  value: T;
  onChange: (value: T) => void;
  options: Array<{ value: T; label: string; disabled?: boolean }>;
}

/** A row of radio buttons drawn as a segmented control (native radios: arrow keys move the choice). */
function Choice<T extends string>({ legend, name, value, onChange, options }: ChoiceProps<T>) {
  const id = `cv-export-${name}`;
  return (
    <div className="cv-choice" role="radiogroup" aria-labelledby={id}>
      <span id={id} className="cv-choice-legend">
        {legend}
      </span>
      <div className="cv-choice-options">
        {options.map((o) => (
          <label key={o.value} className="cv-choice-option" data-disabled={o.disabled || undefined}>
            <input type="radio" name={name} value={o.value} checked={value === o.value} disabled={o.disabled} onChange={() => onChange(o.value)} />
            <span>{o.label}</span>
          </label>
        ))}
      </div>
    </div>
  );
}
