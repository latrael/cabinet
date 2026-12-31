import { useEffect, useRef } from 'react';
import { EditorState, Prec, type Extension } from '@codemirror/state';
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
import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands';
import { markdown, markdownLanguage } from '@codemirror/lang-markdown';
import { HighlightStyle, indentUnit, syntaxHighlighting } from '@codemirror/language';
import { languages } from '@codemirror/language-data';
import { autocompletion, closeBrackets, closeBracketsKeymap, completionKeymap, completionStatus, type CompletionContext, type CompletionResult } from '@codemirror/autocomplete';
import { search, searchKeymap } from '@codemirror/search';
import { tags as t } from '@lezer/highlight';
import { compareNames, folderOfPath, type NotesTree } from '@cabinet/core/notes';
import { api, type ItemSummary } from '../lib/api.ts';
import { headings } from '../lib/markdown.ts';
import { TYPE_LABEL } from '../lib/meta.ts';
import { formatKeys } from './format-keys.ts';
import { livePreview, type OpenLink } from './live.ts';
import { linkResolver } from './resolver.ts';
import { listKeys, liveListKeys } from './lists.ts';
import { slashCompletion } from './slash.ts';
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

/** The headings of the note named before the `#` in `[[note#`. */
async function headingCompletion(ctx: CompletionContext, target: string, query: string): Promise<CompletionResult | null> {
  const { id } = await api<{ id: string | null }>(`/api/resolve?ref=${encodeURIComponent(target)}`);
  const note = id ? await linkResolver.note(id) : null;
  if (!note) return null;
  const q = query.toLowerCase();
  const found = headings(note.item.body).filter((h) => h.text.toLowerCase().includes(q));
  return { from: ctx.pos - query.length, filter: false, options: found.map((h) => ({ label: h.text, detail: `heading ${h.level}`, apply: finishLink(h.text.replace(/[[\]|#]/g, ' ')) })) };
}

/** Insert a link target and close the brackets, unless they are closed already. */
function finishLink(target: string) {
  return (view: EditorView, _c: unknown, from: number, to: number) => {
    const closed = view.state.sliceDoc(to, to + 2) === ']]';
    const insert = closed ? target : `${target}]]`;
    view.dispatch({ changes: { from, to, insert }, selection: { anchor: from + insert.length + (closed ? 2 : 0) }, userEvent: 'input.complete' });
  };
}

/** `[[` autocomplete against the library. Inserts `slug]]`. With `folders`, also folders and "create". */
export function wikiCompletion(opts: { exclude?: string; folders?: boolean } = {}) {
  return async (ctx: CompletionContext): Promise<CompletionResult | null> => {
    const before = ctx.state.sliceDoc(Math.max(0, ctx.pos - 120), ctx.pos);
    const open = before.lastIndexOf('[[');
    if (open < 0) return null;
    const query = before.slice(open + 2);
    if (/[\]\n|]/.test(query)) return null;
    const from = ctx.pos - query.length;
    const hash = query.indexOf('#');
    if (hash > 0) return headingCompletion(ctx, query.slice(0, hash), query.slice(hash + 1));
    const [{ items }, tree] = await Promise.all([
      api<{ items: ItemSummary[] }>(`/api/suggest?q=${encodeURIComponent(query)}&limit=10`),
      opts.folders ? api<NotesTree>('/api/notes').catch(() => null) : null,
    ]);
    const q = query.trim().toLowerCase();
    const folders = q ? (tree?.folders ?? []).filter((f) => f.toLowerCase().includes(q.replace(/\/$/, ''))).sort(compareNames).slice(0, 4) : [];
    const found = items.filter((i) => i.id !== opts.exclude);
    const exact = found.some((i) => i.title.toLowerCase() === q || i.slug === q);
    return {
      from,
      filter: false,
      options: [
        ...found.map((i) => ({ label: i.title, detail: [TYPE_LABEL[i.type], i.type === 'note' && folderOfPath(i.path)].filter(Boolean).join(' in '), apply: finishLink(i.slug) })),
        ...folders.map((f) => ({ label: `${f}/`, detail: 'folder', apply: finishLink(`${f}/`) })),
        ...(opts.folders && q && !exact && !q.endsWith('/') ? [{ label: `New note “${query.trim()}”`, detail: 'created when you open it', apply: finishLink(query.trim()) }] : []),
      ],
    };
  };
}

export interface EditorProps {
  value: string;
  onChange?: (v: string) => void;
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
  /** Format Markdown as it is typed, with the `/` menu, files by paste or drop, and folders in `[[`. */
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
        Prec.high(props.live ? [listKeys, liveListKeys] : listKeys),
        history(),
        keymap.of([...completionKeymap, ...defaultKeymap, ...historyKeymap, indentWithTab]),
        props.live
          ? [
              markdown({ base: markdownLanguage, extensions: [plainTyping, cabinetMarkdown], codeLanguages: languages, addKeymap: false }),
              markdownLanguage.data.of({ closeBrackets: { brackets: ['(', '['] } }),
              closeBrackets(),
              keymap.of(closeBracketsKeymap),
              indentUnit.of('    '),
              livePreview((target, opts) => latest.current.onOpenLink?.(target, opts)),
              fileDrops,
              search({ top: true }),
              keymap.of(searchKeymap),
            ]
          : [markdown({ base: markdownLanguage, extensions: plainTyping, addKeymap: false }), wikiLinks],
        syntaxHighlighting(highlight),
        EditorView.lineWrapping,
        autocompletion({
          override: [wikiCompletion({ exclude: props.excludeId, folders: props.live }), ...(props.live ? [slashCompletion({ title: () => latest.current.title ?? '', templates: true })] : [])],
          icons: false,
          activateOnTyping: true,
        }),
        cmPlaceholder(props.placeholder ?? ''),
        EditorView.contentAttributes.of({ 'aria-label': props.ariaLabel ?? 'Editor' }),
        EditorView.theme({
          '&': { minHeight: props.minHeight ?? 'auto' },
          '.cm-scroller': { fontFamily: 'var(--font-serif)', lineHeight: '1.7' },
          '.cm-tooltip.cm-tooltip-autocomplete > ul': { fontFamily: 'var(--font-sans)', maxHeight: '16em' },
          '.cm-tooltip.cm-tooltip-autocomplete > ul > li': { padding: '4px 10px' },
          '.cm-content': { minHeight: props.minHeight ?? 'auto', fontFamily: 'var(--font-serif)' },
        }),
        EditorView.updateListener.of((u) => {
          if (u.docChanged) latest.current.onChange?.(u.state.doc.toString());
        }),
        EditorView.domEventHandlers({
          mousedown: (e) => {
            const el = (e.target as HTMLElement).closest('.cm-wikilink') as HTMLElement | null;
            if (el && (e.metaKey || e.ctrlKey) && latest.current.onOpenLink) {
              e.preventDefault();
              latest.current.onOpenLink(el.dataset.target!, { newTab: false });
              return true;
            }
            return false;
          },
        }),
        ...(props.extensions ?? []),
      ],
    });
    const v = new EditorView({ state, parent: host.current! });
    view.current = v;
    latest.current.onView?.(v);
    if (props.autoFocus) v.focus();
    return () => {
      latest.current.onView?.(null);
      v.destroy();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const v = view.current;
    if (!v) return;
    const cur = v.state.doc.toString();
    if (props.value === cur) return;
    // Only the part that differs, so the cursor and the scroll position stay put.
    const next = props.value;
    let start = 0;
    while (start < cur.length && start < next.length && cur[start] === next[start]) start++;
    let end = 0;
    while (end < cur.length - start && end < next.length - start && cur[cur.length - 1 - end] === next[next.length - 1 - end]) end++;
    v.dispatch({ changes: { from: start, to: cur.length - end, insert: next.slice(start, next.length - end) } });
  }, [props.value]);

  return <div ref={host} className={props.className} data-editor />;
}
