import { useEffect, useLayoutEffect, useRef } from 'react';
import { EditorState, Prec, Transaction, type Extension } from '@codemirror/state';
import {
  Decoration,
  EditorView,
  MatchDecorator,
  ViewPlugin,
  keymap,
  placeholder as cmPlaceholder,
  type DecorationSet,
  type ViewUpdate,
} from '@codemirror/view';
import { defaultKeymap, history, historyKeymap, indentWithTab, insertNewlineAndIndent } from '@codemirror/commands';
import { markdown, markdownLanguage } from '@codemirror/lang-markdown';
import { HighlightStyle, indentUnit, syntaxHighlighting } from '@codemirror/language';
import { languages } from '@codemirror/language-data';
import { acceptCompletion, autocompletion, closeBrackets, closeBracketsKeymap, completionKeymap, completionStatus } from '@codemirror/autocomplete';
import { search, searchKeymap } from '@codemirror/search';
import { tags as t } from '@lezer/highlight';
import { isDay } from '@cabinet/core/days';
import { useKinds, useToday } from '../lib/base.ts';
import { howOf, refOf, useGo } from '../lib/go.tsx';
import { linkTo } from '../lib/markdown.ts';
import { editsTo } from '../lib/merge.ts';
import { steady } from './blocks.ts';
import { formatKeys } from './format-keys.ts';
import { livePreview } from './live.ts';
import { linkResolver } from './resolver.ts';
import { enter, listKeys, liveListKeys } from './lists.ts';
import { newParagraph, paragraphKeys } from './paragraphs.ts';
import { blockMenu, slashMenu } from './slash.ts';
import { faces, linkSuggestions } from './suggest.ts';
import { cabinetMarkdown, plainTyping } from './syntax.ts';
import { fileDrops } from './upload.ts';

const highlight = HighlightStyle.define([
  { tag: t.heading1, class: 'cm-md-h1' },
  { tag: t.heading2, class: 'cm-md-h2' },
  { tag: t.heading3, class: 'cm-md-h3' },
  { tag: t.strong, class: 'cm-md-strong' },
  { tag: t.emphasis, class: 'cm-md-em' },
  { tag: t.quote, class: 'cm-md-quote' },
  { tag: t.strikethrough, class: 'cm-md-strike' },
  { tag: t.monospace, class: 'cm-md-code' },
  { tag: t.link, class: 'cm-md-link' },
  { tag: t.url, class: 'cm-md-link' },
  { tag: t.processingInstruction, class: 'cm-md-mark' },
  { tag: t.meta, class: 'cm-md-mark' },
  // Code inside fenced blocks.
  { tag: [t.keyword, t.operatorKeyword, t.modifier], class: 'cm-code-keyword' },
  { tag: [t.string, t.special(t.string), t.regexp], class: 'cm-code-string' },
  { tag: [t.number, t.bool, t.null, t.atom], class: 'cm-code-number' },
  { tag: [t.comment, t.lineComment, t.blockComment], class: 'cm-code-comment' },
  { tag: [t.function(t.variableName), t.definition(t.variableName), t.typeName, t.className], class: 'cm-code-name' },
]);

const wikiMatcher = new MatchDecorator({
  regexp: /!?\[\[([^\[\]\n]+?)\]\]/g,
  decoration: (m) => Decoration.mark({ class: 'cm-wikilink', attributes: { 'data-target': m[1].split('|')[0].split('#')[0].trim() } }),
});

const wikiLinks = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet;
    constructor(view: EditorView) {
      this.decorations = wikiMatcher.createDeco(view);
    }
    update(u: ViewUpdate) {
      this.decorations = wikiMatcher.updateDeco(u, this.decorations);
    }
  },
  { decorations: (v) => v.decorations },
);

/** An Enter that waits for the menu. The next one lets it go first, so neither ends up in the wrong place. */
const waiting = new WeakMap<EditorView, () => void>();

/**
 * Enter right after the last letter of `[[name` or `/thing`, when the menu is still on its way: wait for it,
 * instead of a new line in the middle of a link.
 */
function enterForMenu(view: EditorView): boolean {
  waiting.get(view)?.();
  const { doc, selection } = view.state;
  const line = doc.lineAt(selection.main.head);
  if (completionStatus(view.state) !== 'pending' || !/(?:\[\[[^[\]]+|(?:^|\s)\/[\p{L}\d]{2,30})$/u.test(line.text.slice(0, selection.main.head - line.from))) return false;
  const until = Date.now() + 1000;
  const at = selection.main.head;
  const newLine = () => enter(view) || newParagraph(view) || insertNewlineAndIndent(view);
  const check = () => {
    if (waiting.get(view) !== check || !view.dom.isConnected) return;
    const same = view.state.doc === doc && view.state.selection.eq(selection);
    if (same && !acceptCompletion(view) && completionStatus(view.state) && Date.now() < until) return void setTimeout(check, 25);
    waiting.delete(view);
    if (same) return void (view.state.doc === doc && newLine());
    // Typing went on, so it wasn't meant for the menu: the new line goes where Enter was pressed.
    const now = view.state;
    if (now.doc.length < doc.length || now.sliceDoc(0, at) !== doc.sliceString(0, at)) return;
    const { anchor, head } = now.selection.main;
    view.dispatch({ selection: { anchor: at } });
    newLine();
    const by = view.state.doc.length - now.doc.length;
    view.dispatch({ selection: { anchor: anchor < at ? anchor : anchor + by, head: head < at ? head : head + by } });
  };
  waiting.set(view, check);
  setTimeout(check, 25);
  return true;
}

/** Gets links to what isn't there yet, and every link in the editors that show their Markdown. */
export type OpenLink = (target: string, opts: { newTab: boolean; heading?: string }) => void;

export interface EditorProps {
  value: string;
  /** `was`: what it said before. */
  onChange?: (v: string, was: string) => void;
  placeholder?: string;
  onSave?: () => void;
  onSubmit?: () => void; // Mod-Enter
  onOpenLink?: OpenLink;
  excludeId?: string;
  minHeight?: string;
  autoFocus?: boolean;
  /** Plain Enter (Shift+Enter still inserts a newline). */
  onEnter?: () => void;
  className?: string;
  extensions?: Extension[];
  ariaLabel?: string;
  /** Format Markdown as it is typed, with the `/` menu, files by paste or drop, and folders and new notes in `[[`. */
  live?: boolean;
  /** The note's title, for templates inserted with `/`. */
  title?: string;
  /** The CodeMirror view once it exists, and null when it is gone. */
  onView?: (view: EditorView | null) => void;
}

/** Markdown editor. `value` changes from outside replace the doc only when they differ. */
export function Editor(props: EditorProps) {
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);
  const latest = useRef(props);
  latest.current = props;
  const go = useGo();
  const kinds = useKinds();
  const now = useToday();
  useEffect(() => linkResolver.follow(kinds, now), [kinds, now]);

  useEffect(() => {
    const keys = keymap.of([
      { key: 'Mod-s', preventDefault: true, run: () => (latest.current.onSave?.(), true) },
      { key: 'Mod-Enter', preventDefault: true, run: () => (latest.current.onSubmit?.(), !!latest.current.onSubmit) },
      {
        key: 'Enter',
        run: (v) => {
          if (!latest.current.onEnter || completionStatus(v.state) === 'active') return false;
          latest.current.onEnter();
          return true;
        },
      },
    ]);
    const state = EditorState.create({
      doc: props.value,
      extensions: [
        keys,
        props.live ? Prec.high(formatKeys) : [],
        Prec.high(props.live ? [keymap.of([{ key: 'Enter', run: enterForMenu }]), listKeys, liveListKeys, paragraphKeys] : listKeys),
        history(),
        keymap.of([...completionKeymap, ...defaultKeymap, ...historyKeymap, indentWithTab]),
        props.live
          ? [
              markdown({ base: markdownLanguage, extensions: [plainTyping, cabinetMarkdown], codeLanguages: languages, addKeymap: false }),
              markdownLanguage.data.of({ closeBrackets: { brackets: ['(', '['] } }),
              closeBrackets(),
              keymap.of(closeBracketsKeymap),
              indentUnit.of('    '),
              livePreview((a, e) => {
                const how = howOf(e);
                const to = linkTo(a.dataset);
                if (to) go(to.ref, how, to);
                else if (a.dataset.target) latest.current.onOpenLink?.(a.dataset.target, { newTab: how === 'tab', heading: a.dataset.heading });
              }),
              fileDrops,
              search({ top: true }),
              keymap.of(searchKeymap),
            ]
          : [markdown({ base: markdownLanguage, extensions: plainTyping, addKeymap: false }), wikiLinks],
        syntaxHighlighting(highlight),
        EditorView.lineWrapping,
        autocompletion({
          override: [linkSuggestions({ exclude: props.excludeId, folders: props.live }), ...(props.live ? [slashMenu({ title: () => latest.current.title ?? '', templates: true }), blockMenu] : [])],
          addToOptions: [faces],
          icons: false,
          activateOnTyping: true,
          interactionDelay: 0,
        }),
        cmPlaceholder(props.placeholder ?? ''),
        EditorView.contentAttributes.of({ 'aria-label': props.ariaLabel ?? 'Editor' }),
        EditorView.theme({
          '&': { minHeight: props.minHeight ?? 'auto' },
          '.cm-scroller': { fontFamily: 'inherit', lineHeight: '1.62' },
          '.cm-content': { minHeight: props.minHeight ?? 'auto' },
        }),
        EditorView.updateListener.of((u) => {
          if (u.docChanged) latest.current.onChange?.(u.state.doc.toString(), u.startState.doc.toString());
        }),
        EditorView.domEventHandlers({
          mousedown: (e) => {
            const el = (e.target as HTMLElement).closest('.cm-wikilink') as HTMLElement | null;
            // A link whose Markdown is showing.
            if (el?.dataset.target && (e.metaKey || e.ctrlKey) && latest.current.onOpenLink) {
              e.preventDefault();
              const { target } = el.dataset;
              const known = linkResolver.get(target);
              if (known?.kind === 'item') go(refOf(known.item), 'tab', { item: known.item });
              else if (isDay(target)) go(`day:${target}`, 'tab');
              else latest.current.onOpenLink(target, { newTab: true });
              return true;
            }
            return false;
          },
        }),
        ...(props.extensions ?? []),
      ],
    });
    const v = new EditorView({ state, parent: host.current!, dispatchTransactions: props.live ? steady : undefined });
    view.current = v;
    latest.current.onView?.(v);
    if (props.autoFocus) v.focus();
    return () => {
      latest.current.onView?.(null);
      v.destroy();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // What was written somewhere else goes in before anything more can be typed. Undo leaves it alone: taking back
  // your own words must not take theirs out of the note.
  useLayoutEffect(() => {
    const v = view.current;
    const cur = v?.state.doc.toString();
    if (v && cur !== props.value) v.dispatch({ changes: editsTo(cur!, props.value), annotations: Transaction.addToHistory.of(false) });
  }, [props.value]);

  return <div ref={host} className={props.className} data-editor />;
}
