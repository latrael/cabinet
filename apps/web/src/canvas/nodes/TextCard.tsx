import { memo, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type MouseEvent, type PointerEvent } from 'react';
import type { CanvasNode, CanvasTextNode } from '@cabinet/core/canvas';
import { renderMarkdown, type Resolver } from '../../lib/markdown.ts';
import { useLinkTitles } from '../link-titles.ts';
import { useNodeEvents } from '../NodeView.tsx';
import { linkWords } from './FileCard.tsx';
import type { NodeRenderProps } from './index.tsx';

function firstLine(text: string) {
  return text.trim().split('\n')[0].replace(/^#+\s*/, '').slice(0, 80);
}

/** A card with only a few words on it is set like a title; anything longer reads as text. */
export function isShortText(text: string): boolean {
  const t = text.trim();
  return t.length <= 70 && !t.includes('\n') && !/^([#>*+-]|\d+[.)])\s/.test(t);
}

export function textCardLabel(node: CanvasNode) {
  const t = node as CanvasTextNode;
  const kind = t.cabinetStyle === 'plain' ? 'Free text' : 'Text card';
  const line = firstLine(t.text ?? '');
  return line ? `${kind}: ${line}` : `Empty ${kind.toLowerCase()}`;
}

/**
 * Text Markdown for a card: headings, emphasis, lists and `[[links]]`. A link the canvas has
 * resolved (see ../link-titles.ts) shows the item's title and opens it by id. One it has not
 * resolved yet, or that is not in the library, reads as words and is resolved when clicked.
 */
export function renderCanvasMarkdown(text: string, resolve: Resolver = () => null): string {
  // `[[reading-corner]]` reads as "reading corner" until it is resolved; the link still targets the slug.
  const words = text.replace(/(?<!!)\[\[([^\]|\n]+)\]\]/g, (whole, target: string) => (resolve(target.split('#')[0].trim()) ? whole : `[[${target}|${linkWords(target)}]]`));
  return renderMarkdown(words, resolve);
}

/** A pointer that moved more than this between down and click was a drag, not a click on a link. */
const CLICK_SLOP = 4;

/**
 * A text card, or free text (`cabinetStyle: "plain"`, no box), drawn as Markdown. Double-click
 * or Enter edits it in place with a plain textarea; Esc or clicking away saves.
 */
export const TextCard = memo(function TextCard({ node, editing }: NodeRenderProps) {
  const t = node as CanvasTextNode;
  const plain = t.cabinetStyle === 'plain';
  const text = typeof t.text === 'string' ? t.text : '';
  const justEdited = useRef(false);
  if (editing) {
    justEdited.current = true;
    return <TextEditor id={node.id} initial={text} plain={plain} />;
  }
  return <TextView id={node.id} text={text} plain={plain} height={node.height} justEdited={justEdited} />;
});

function TextView({ id, text, plain, height, justEdited }: { id: string; text: string; plain: boolean; height: number; justEdited: { current: boolean } }) {
  const events = useNodeEvents();
  const titles = useLinkTitles();
  const html = useMemo(() => (text.trim() ? renderCanvasMarkdown(text, titles) : ''), [text, titles]);
  const ref = useRef<HTMLDivElement>(null);
  const down = useRef<[number, number] | null>(null);

  // Right after an edit, grow the card if the rendered Markdown (headings are taller than the
  // raw text) needs more room. Folded into the edit's undo step; never shrinks the card.
  useLayoutEffect(() => {
    if (!justEdited.current) return;
    justEdited.current = false;
    const el = ref.current;
    if (el && el.scrollHeight > el.clientHeight + 1) events.fitText(id, height + (el.scrollHeight - el.clientHeight));
  }, [events, height, id, justEdited, text]);

  const onPointerDown = (e: PointerEvent) => {
    down.current = [e.clientX, e.clientY];
  };
  const onClick = (e: MouseEvent) => {
    const a = (e.target as Element).closest<HTMLAnchorElement>('a');
    if (!a) return;
    e.preventDefault();
    const start = down.current;
    if (start && Math.hypot(e.clientX - start[0], e.clientY - start[1]) > CLICK_SLOP) return;
    if (a.dataset.id) events.followLink({ id: a.dataset.id });
    else if (a.dataset.target) events.followLink({ ref: a.dataset.target });
    else if (/^https?:\/\//i.test(a.href)) events.followLink({ url: a.href });
  };

  return (
    <div ref={ref} className={plain ? 'cv-plain' : 'cv-card-body cv-text'} data-short={isShortText(text) || undefined} data-wheel-scroll onPointerDown={onPointerDown} onClick={onClick}>
      {html ? <div className="cv-md" dangerouslySetInnerHTML={{ __html: html }} /> : <span className="cv-placeholder">{plain ? 'Free text' : 'Text card'}</span>}
    </div>
  );
}

function TextEditor({ id, initial, plain }: { id: string; initial: string; plain: boolean }) {
  const events = useNodeEvents();
  const [value, setValue] = useState(initial);
  const ref = useRef<HTMLTextAreaElement>(null);
  const done = useRef(false);

  const autosize = () => {
    const el = ref.current;
    if (!el) return;
    el.style.height = '0px';
    el.style.height = `${el.scrollHeight}px`;
  };
  useLayoutEffect(() => {
    autosize();
    const el = ref.current;
    if (!el) return;
    el.focus({ preventScroll: true });
    el.setSelectionRange(el.value.length, el.value.length);
  }, []);

  const finish = () => {
    if (done.current) return;
    done.current = true;
    const shell = ref.current?.closest<HTMLElement>('.cv-node');
    events.finishEditing(id, ref.current?.value ?? value, shell?.offsetHeight);
  };
  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    e.stopPropagation();
    if (e.key === 'Escape' || (e.key === 'Enter' && (e.metaKey || e.ctrlKey))) {
      e.preventDefault();
      finish();
    }
  };

  return (
    <div className={plain ? 'cv-plain cv-editing' : 'cv-card-body cv-text cv-editing'} data-short={isShortText(value) || undefined}>
      <textarea
        ref={ref}
        className="cv-textarea"
        value={value}
        aria-label={plain ? 'Free text' : 'Text card'}
        placeholder={plain ? 'Free text' : 'Write in Markdown'}
        spellCheck
        data-wheel-scroll
        onChange={(e) => {
          setValue(e.target.value);
          autosize();
        }}
        onKeyDown={onKeyDown}
        onBlur={finish}
      />
    </div>
  );
}
