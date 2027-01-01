// What the two halves of the live editor share: text and lines (live.ts), and blocks (blocks.ts).

import { Facet, StateEffect, StateField, type EditorState } from '@codemirror/state';
import { ViewPlugin, WidgetType, type EditorView } from '@codemirror/view';
import { mediaUrl, type Resolver } from '../lib/markdown.ts';
import { linkResolver } from './resolver.ts';

/** Open what a link to something in Cabinet points at (see `linkHtml` for its data attributes). */
export type FollowLink = (link: HTMLElement, e: MouseEvent) => void;
export const follow = Facet.define<FollowLink, FollowLink>({ combine: (v) => v[0] ?? (() => {}) });

/** What links point at, what things are called, or the day changed. */
export const linksChanged = StateEffect.define<null>();

export const setFocused = StateEffect.define<boolean>();
export const focused = StateField.define<boolean>({
  create: () => false,
  update: (value, tr) => tr.effects.reduce((v, e) => (e.is(setFocused) ? e.value : v), value),
});

let pressed = false;
if (typeof window !== 'undefined') {
  const set = (on: boolean) => () => {
    pressed = on;
  };
  window.addEventListener('pointerdown', set(true), true);
  window.addEventListener('pointerup', set(false), true);
  window.addEventListener('pointercancel', set(false), true);
}

/**
 * Keeps `focused`. The search box counts as the text. When you leave by clicking somewhere, the Markdown
 * under the cursor goes away after the click: if lines moved before, the click would land on something else.
 */
export const watchFocus = ViewPlugin.fromClass(
  class {
    private view: EditorView;
    private timer: ReturnType<typeof setTimeout> | null = null;
    constructor(view: EditorView) {
      this.view = view;
      view.dom.addEventListener('focusin', this.now);
      view.dom.addEventListener('focusout', this.soon);
    }
    /** Before the next key does something. */
    private now = () => queueMicrotask(this.check);
    private soon = () => {
      if (this.timer) clearTimeout(this.timer);
      this.timer = setTimeout(this.check, 10);
    };
    private check = () => {
      const { view } = this;
      if (!view.dom.isConnected) return;
      const at = view.dom.ownerDocument.activeElement;
      const on = at === view.contentDOM || (!!at?.closest('.cm-panels') && view.dom.contains(at));
      if (on === view.state.field(focused)) return;
      if (!on && pressed) this.soon();
      else view.dispatch({ effects: setFocused.of(on) });
    };
    destroy() {
      if (this.timer) clearTimeout(this.timer);
      this.view.dom.removeEventListener('focusin', this.now);
      this.view.dom.removeEventListener('focusout', this.soon);
    }
  },
);

/** The cursor or selection is in or right next to this range, so its Markdown is shown. */
export function touched(state: EditorState, from: number, to: number): boolean {
  return state.field(focused) && state.selection.ranges.some((r) => r.from <= to && r.to >= from);
}

export const resolve: Resolver = (target) => {
  const r = linkResolver.get(target);
  return r?.kind === 'item' ? { id: r.item.id, title: r.item.title, item: r.item } : null;
};

export function openOutside(href: string) {
  const url = mediaUrl(/^www\./i.test(href) ? `https://${href}` : /^[^\s/:]+@[^\s/]+$/.test(href) ? `mailto:${href}` : href);
  if (/^(https?:|mailto:|\/files\/)/i.test(url)) window.open(url, '_blank', 'noopener');
}

/** Clicks on links in rendered pieces (tables, embedded notes, cards). True when it was one. */
export function followLink(view: EditorView, e: MouseEvent): boolean {
  const a = (e.target as HTMLElement).closest?.('a');
  if (!a) return false;
  e.preventDefault();
  const { id, target, folder, day } = a.dataset;
  if (id || target || folder || day) view.state.facet(follow)(a, e);
  else openOutside(a.getAttribute('href') ?? '');
  return true;
}

/** Tick or untick the task on a line. False when the line is not a task. */
export function toggleTask(view: EditorView, lineNumber: number): boolean {
  const line = view.state.doc.line(lineNumber);
  const m = /^([\s>]*(?:[-*+]|\d+[.)])\s+\[)([ xX])\]/.exec(line.text);
  if (!m) return false;
  const at = line.from + m[1].length;
  view.dispatch({ changes: { from: at, to: at + 1, insert: m[2] === ' ' ? 'x' : ' ' }, userEvent: 'input.toggle' });
  return true;
}

/** A piece of HTML. `key` says what it shows: widgets with the same one are the same. */
export class Html extends WidgetType {
  readonly key: string;
  readonly html: string;
  readonly className: string;
  readonly block: boolean;
  constructor(key: string, html: string, className: string, block = false) {
    super();
    this.key = key;
    this.html = html;
    this.className = className;
    this.block = block;
  }
  eq(other: Html) {
    return other.key === this.key && other.className === this.className;
  }
  toDOM(_view: EditorView): HTMLElement {
    const el = document.createElement(this.block ? 'div' : 'span');
    el.className = this.className;
    el.innerHTML = this.html;
    return el;
  }
  /** A click on it puts the cursor there, which shows its Markdown. */
  ignoreEvent() {
    return false;
  }
}
