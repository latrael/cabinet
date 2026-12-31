// The reader (#43, Knovum's left panel): a library card's item, read-only, beside the canvas.
// Links inside it open the linked item in place; Back steps through what was read.

import { useEffect, useRef, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Loader2, Maximize2, X } from 'lucide-react';
import { api, type ItemDetail } from '../../lib/api.ts';
import { onLibraryEvent } from '../../lib/events.ts';
import { TYPE_ICON } from '../../lib/meta.ts';
import { ItemReader } from '../../components/ItemContent.tsx';
import type { PanelSize } from '../../lib/panel.ts';
import { SidePanel } from './SidePanel.tsx';

export const READER_SIZE: PanelSize = { key: 'cabinet.canvas.readerWidth', initial: 440, min: 300, max: 860 };

interface Props {
  /** Items read in this panel, the current one last. */
  trail: string[];
  width: number;
  setWidth: (w: number) => void;
  othersWidth: number;
  onOpenItem: (itemId: string) => void;
  onBack: () => void;
  onClose: () => void;
  onFullPage: (itemId: string) => void;
}

export function ReaderPanel({ trail, width, setWidth, othersWidth, onOpenItem, onBack, onClose, onFullPage }: Props) {
  const itemId = trail[trail.length - 1];
  const qc = useQueryClient();
  const body = useRef<HTMLDivElement>(null);
  const q = useQuery({ queryKey: ['canvas-reader', itemId], queryFn: () => api<ItemDetail>(`/api/items/${encodeURIComponent(itemId)}`), enabled: !!itemId });

  // Follow edits made elsewhere (the item page, another tab, the file on disk).
  useEffect(
    () =>
      onLibraryEvent((e) => {
        if (e.id === itemId || (q.data && e.path === q.data.item.path)) void qc.invalidateQueries({ queryKey: ['canvas-reader', itemId] });
      }),
    [itemId, q.data, qc],
  );

  // A new item starts at the top, and the keyboard lands in the text so it scrolls.
  useEffect(() => {
    const el = body.current;
    if (!el) return;
    el.scrollTop = 0;
    if (!el.contains(document.activeElement)) el.focus({ preventScroll: true });
  }, [itemId]);

  // Keys inside the panel never reach the canvas shortcuts; Esc closes it.
  const onKeyDown = (e: ReactKeyboardEvent<HTMLElement>) => {
    if (e.key === 'Escape' && !e.defaultPrevented) {
      if ((e.target as Element).closest('[role="dialog"], [role="menu"]')) return;
      e.preventDefault();
      e.stopPropagation();
      onClose();
    }
  };

  const item = q.data?.item;
  const Icon = item ? TYPE_ICON[item.type] : null;
  return (
    <SidePanel side="left" open label="Reader" size={READER_SIZE} width={width} setWidth={setWidth} othersWidth={othersWidth} onKeyDown={onKeyDown} testId="canvas-reader">
      <header className="cv-panel-head">
        {trail.length > 1 && (
          <button type="button" className="cv-panel-btn" aria-label="Back" title="Back" onClick={onBack}>
            <ArrowLeft size={17} strokeWidth={1.8} aria-hidden />
          </button>
        )}
        {Icon && <Icon className="cv-panel-icon" size={16} strokeWidth={1.8} aria-hidden />}
        <h2 className="cv-panel-title" title={item?.title}>
          {item?.title ?? 'Reader'}
        </h2>
        <button type="button" className="cv-panel-btn" aria-label="Open full page" title="Open full page" disabled={!item} onClick={() => item && onFullPage(item.id)} data-testid="canvas-reader-full">
          <Maximize2 size={16} strokeWidth={1.8} aria-hidden />
        </button>
        <button type="button" className="cv-panel-btn" aria-label="Close reader" title="Close (Esc)" onClick={onClose} data-testid="canvas-reader-close">
          <X size={18} strokeWidth={1.7} aria-hidden />
        </button>
      </header>
      <div ref={body} className="cv-panel-body cv-reader-body" tabIndex={0} aria-label={item ? `Reading ${item.title}` : 'Reader'} aria-busy={q.isPending}>
        {q.data ? (
          <ItemReader key={q.data.item.id} detail={q.data} onOpenItem={onOpenItem} />
        ) : q.isError ? (
          <p className="cv-panel-note" role="alert">
            This item isn’t in your cabinet any more. It may have been deleted or renamed.
          </p>
        ) : (
          <Loader2 className="animate-spin text-faded" size={18} aria-label="Loading" />
        )}
      </div>
    </SidePanel>
  );
}
