// Markdown the base parser does not know: [[wikilinks]], $maths$ and ==highlights==. Teaching the
// parser (instead of matching text later) keeps `_` and `*` inside them from turning into italics.

import type { BlockContext, LeafBlock, Line, MarkdownConfig } from '@lezer/markdown';
import { INLINE_MATH } from '../lib/markdown.ts';

const BANG = 33;
const DOLLAR = 36;
const EQUALS = 61;
const OPEN = 91;

/** How many quotes and lists the line is inside; the parser has it but leaves it out of its types. */
const depthOf = (line: Line) => (line as unknown as { depth: number }).depth;
/** End a paragraph before the current line, the way the parser does at a blank one; also left out of its types. */
const finishLeaf = (cx: BlockContext, leaf: LeafBlock) => (cx as unknown as { finishLeaf(leaf: LeafBlock): void }).finishLeaf(leaf);
const opensMath = (line: Line) => line.text.startsWith('$$', line.pos);

function parseMathBlock(cx: BlockContext, line: Line): boolean {
  if (!opensMath(line)) return false;
  const from = cx.lineStart + line.pos;
  const rest = line.text.slice(line.pos + 2);
  const close = rest.indexOf('$$');
  if (close === 0 || (close > 0 && rest.slice(close + 2).trim())) return false; // `$$x$$ and more text` is inline
  let to = cx.lineStart + line.text.trimEnd().length;
  if (close < 0) {
    while (cx.nextLine() && depthOf(line) >= cx.depth) {
      const end = line.text.trimEnd();
      to = cx.lineStart + end.length;
      if (end.endsWith('$$')) {
        cx.nextLine();
        break;
      }
    }
  } else cx.nextLine();
  cx.addElement(cx.elt('BlockMath', from, to));
  return true;
}

/**
 * Markdown for something being written, line by line. Standard Markdown lets a line change the one
 * above it: `-` or `=` under a sentence makes it a heading, text right under a list joins the last
 * bullet, and four spaces turn text into code. While you type that looks like the text moving on
 * its own, so here a line only ever says what it is itself. `renderMarkdown` reads notes the same way.
 */
export const plainTyping: MarkdownConfig = {
  remove: ['SetextHeading', 'IndentedCode'],
  parseBlock: [
    {
      // `#` is a heading once a space follows. Until then it may become a #tag.
      name: 'BareHash',
      before: 'ATXHeading',
      parse(cx, line) {
        if (!/^#+$/.test(line.text.slice(line.pos))) return false;
        const from = cx.lineStart + line.pos;
        const to = cx.lineStart + line.text.length;
        cx.nextLine();
        cx.addElement(cx.elt('Paragraph', from, to));
        return true;
      },
    },
    {
      name: 'OwnLine',
      leaf: () => ({
        nextLine(cx, line, leaf) {
          if (depthOf(line) >= cx.depth) return false;
          finishLeaf(cx, leaf);
          return true;
        },
        finish: () => false,
      }),
    },
    // A bullet or number starts a list as soon as it is typed, also right under a paragraph.
    { name: 'ItemUnderText', endLeaf: (_cx, line) => /^(?:[-*+]|\d{1,9}[.)])[ \t]/.test(line.text.slice(line.pos)) },
  ],
};

const HIGHLIGHT = { resolve: 'Highlight', mark: 'HighlightMark' };

export const cabinetMarkdown: MarkdownConfig = {
  defineNodes: ['WikiLink', 'WikiEmbed', 'InlineMath', { name: 'BlockMath', block: true }, 'Highlight', 'HighlightMark'],
  parseBlock: [{ name: 'BlockMath', before: 'FencedCode', parse: parseMathBlock, endLeaf: (_cx, line) => opensMath(line) }],
  parseInline: [
    {
      name: 'WikiLink',
      before: 'Link',
      parse(cx, next, pos) {
        const start = next === BANG ? pos + 1 : pos;
        if ((next !== BANG && next !== OPEN) || cx.char(start) !== OPEN || cx.char(start + 1) !== OPEN) return -1;
        const m = /^\[\[[^[\]\n]+\]\]/.exec(cx.slice(start, cx.end));
        return m ? cx.addElement(cx.elt(next === BANG ? 'WikiEmbed' : 'WikiLink', pos, start + m[0].length)) : -1;
      },
    },
    {
      name: 'InlineMath',
      before: 'Emphasis',
      parse(cx, next, pos) {
        if (next !== DOLLAR) return -1;
        const rest = cx.slice(pos, cx.end);
        const m = /^\$\$[^\n]+?\$\$/.exec(rest) ?? INLINE_MATH.exec(rest);
        return m ? cx.addElement(cx.elt('InlineMath', pos, pos + m[0].length)) : -1;
      },
    },
    {
      name: 'Highlight',
      after: 'Emphasis',
      parse(cx, next, pos) {
        if (next !== EQUALS || cx.char(pos + 1) !== EQUALS || cx.char(pos + 2) === EQUALS || cx.char(pos - 1) === EQUALS) return -1;
        const before = cx.slice(pos - 1, pos);
        const after = cx.slice(pos + 2, pos + 3);
        return cx.addDelimiter(HIGHLIGHT, pos, pos + 2, !/^\s?$/.test(after), !/^\s?$/.test(before));
      },
    },
  ],
};
