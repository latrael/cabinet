// Component tests for the canvas cards (#34): each kind and state renders as specified.
// Rendered to static markup, so no DOM is needed.

import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, test, vi } from 'vitest';
import type { CanvasDocument, CanvasFileRef, CanvasItemRef, CanvasNode } from '@cabinet/core/canvas';
import { DEFAULT_KINDS } from '@cabinet/core/kinds';
import { colorSelection, editText, groupSelection, placeItem, renameGroup } from '../src/canvas/commands.ts';
import { CANVAS_COLOR_PRESETS, canvasColorName, resolveCanvasColor } from '../src/canvas/colors.ts';
import { ColorPicker } from '../src/canvas/ColorPicker.tsx';
import { CanvasKindsContext, cardSource, newCardSize } from '../src/canvas/kinds.ts';
import { NodeView } from '../src/canvas/NodeView.tsx';
import { contextLine, plainLinks } from '../src/canvas/nodes/FileCard.tsx';
import { wikiTargets } from '../src/canvas/link-titles.ts';
import { isShortText, renderCanvasMarkdown } from '../src/canvas/nodes/TextCard.tsx';
import { CanvasStore } from '../src/canvas/store.ts';

// DOMPurify needs a browser DOM; the e2e tests cover sanitising in a real page.
vi.mock('dompurify', () => ({ default: { sanitize: (html: string) => html } }));

const item = (over: Partial<Extract<CanvasFileRef, { missing: false }>> = {}): CanvasFileRef => ({
  path: 'sources/rooms.md',
  missing: false,
  id: 'i1',
  slug: 'rooms',
  type: 'article',
  title: 'Japanese listening rooms',
  status: 'library',
  updated: '2026-01-01',
  site: 'The Quiet Journal',
  why: 'The low warm light is the feeling I want for the [[reading-corner]].',
  ...over,
});
const fileNode = (over: Partial<CanvasNode> = {}): CanvasNode => ({ id: 'n1', type: 'file', file: 'sources/rooms.md', x: 0, y: 0, width: 250, height: 150, ...over });
const render = (node: CanvasNode, ref?: CanvasFileRef, opts: { selected?: boolean; editing?: boolean; moving?: boolean } = {}) =>
  renderToStaticMarkup(<NodeView node={node} item={ref} selected={!!opts.selected} moving={!!opts.moving} editing={opts.editing} describedBy="help" />);

describe('library cards', () => {
  test('a card: its kind, where it is from, title and the why line, no tags or date', () => {
    const html = render(fileNode(), item());
    expect(html).toContain('data-kind="file"');
    expect(html).toContain('data-chrome="card"');
    expect(html).toContain('<span class="ui-tile c-blue" data-size="xs"');
    expect(html).toContain('<span class="cv-kicker-type">Reading</span>');
    expect(html).toContain('<span class="cv-kicker-source">The Quiet Journal</span>');
    expect(html).toContain('<div class="cv-title">Japanese listening rooms</div>');
    expect(html).toContain('the feeling I want for the reading corner.');
    expect(html).not.toContain('cv-cover');
    expect(html).toContain('aria-label="Open Japanese listening rooms"');
  });

  test.each(['note', 'article', 'pdf', 'video', 'text', 'quote'] as const)('a %s card shows its cover only when it is tall enough', (type) => {
    const html = render(fileNode(), item({ type, cover: 'attachments/x.png' }));
    expect(html).toContain(`data-type="${type}"`);
    expect(html).not.toContain('cv-cover');
    expect(render(fileNode({ height: 232 }), item({ type, cover: 'attachments/x.png' }))).toContain('/thumbs?src=attachments%2Fx.png');
  });

  test('the kind is the one the item names, and a kind with covers has a picture of its own', () => {
    const over = { type: 'note', kind: 'project', title: 'Project: Reading corner', site: undefined } as const;
    const project = item(over);
    const html = render(fileNode({ height: 232 }), project);
    expect(html).toContain('<span class="cv-kicker-type">Project</span>');
    expect(html).toContain('ui-tile c-green');
    expect(html).toMatch(/src="\/prints\/[a-z]+-small\.webp"/);
    // The kind isn't said twice, but the card keeps its full name for screen readers.
    expect(html).toContain('<div class="cv-title">Reading corner</div>');
    expect(html).toContain('aria-label="Open Project: Reading corner"');
    expect(render(fileNode({ height: 232 }), item({ ...over, cover: 'none' }))).not.toContain('cv-cover');
  });

  test('your own kinds count too', () => {
    const html = renderToStaticMarkup(
      <CanvasKindsContext.Provider value={[{ id: 'recipe', name: 'Recipe', plural: 'Recipes', icon: 'sparkles', color: 'orange', fields: [] }, ...DEFAULT_KINDS]}>
        <NodeView node={fileNode()} item={item({ type: 'note', kind: 'recipe', site: undefined })} selected={false} moving={false} describedBy="help" />
      </CanvasKindsContext.Provider>,
    );
    expect(html).toContain('<span class="cv-kicker-type">Recipe</span>');
    expect(html).toContain('ui-tile c-orange');
  });

  test('a new card is taller when it has a picture to show', () => {
    const at = (over: Parameters<typeof item>[0]) => newCardSize(item(over) as CanvasItemRef, DEFAULT_KINDS);
    expect(at({ type: 'article' })).toEqual({ width: 250, height: 150 });
    expect(at({ type: 'article', cover: 'attachments/x.png' })).toEqual({ width: 250, height: 232 });
    expect(at({ type: 'note', kind: 'project' })).toEqual({ width: 250, height: 232 });
    expect(at({ type: 'note', kind: 'project', cover: 'none' })).toEqual({ width: 250, height: 150 });
    expect(at({ type: 'image', attachment: 'attachments/a.png' })).toEqual({ width: 240, height: 264 });
  });

  test('what a card says after its kind', () => {
    expect(cardSource({ type: 'article', site: 'The Quiet Journal', url: 'https://example.com/a' })).toBe('The Quiet Journal');
    expect(cardSource({ type: 'link', url: 'https://www.example.com/a' })).toBe('example.com');
    expect(cardSource({ type: 'pdf' })).toBe('PDF');
    expect(cardSource({ type: 'note' })).toBeUndefined();
  });

  test('an image card leads with its picture and has its name under it', () => {
    const html = render(fileNode({ width: 240, height: 264 }), item({ type: 'image', attachment: 'attachments/lamp.png', why: 'reference for the glow' }));
    expect(html.indexOf('cv-cover')).toBeLessThan(html.indexOf('cv-card-body'));
    expect(html).toContain('/thumbs?src=attachments%2Flamp.png');
  });

  test('a saved link shows its host and its cover only when the card is tall enough', () => {
    const link = item({ type: 'link', url: 'https://www.example.com/bulbs', site: undefined, cover: 'attachments/og.png' });
    expect(render(fileNode({ height: 130 }), link)).not.toContain('cv-cover');
    expect(render(fileNode({ height: 240 }), link)).toContain('cv-cover');
    expect(render(fileNode({ height: 130 }), link)).toContain('<span class="cv-kicker-source">example.com</span>');
  });

  test('the context line falls back to the first line of the excerpt', () => {
    expect(contextLine({ excerpt: '\n> “Have nothing in your houses”\nmore' })).toBe('Have nothing in your houses”');
    expect(contextLine({ why: '  ', excerpt: 'First line' })).toBe('First line');
    expect(contextLine({})).toBeUndefined();
    expect(plainLinks('see [[reading-corner]] and [[a|the alias]]')).toBe('see reading corner and the alias');
  });

  test('missing item: dashed state, the old path and the sentence; a plain file is not missing', () => {
    const html = render(fileNode({ file: 'notes/old-idea.md' }), { path: 'notes/old-idea.md', missing: true, exists: false });
    expect(html).toContain('data-missing="true"');
    expect(html).toContain('Missing item');
    expect(html).toContain('notes/old-idea.md');
    expect(html).toContain('This item is no longer in your library.');
    const plain = render(fileNode({ file: 'attachments/a.png' }), { path: 'attachments/a.png', missing: true, exists: true });
    expect(plain).not.toContain('data-missing');
    expect(plain).toContain('Image file');
  });

  test('loading: skeleton lines until the item summary arrives', () => {
    const html = render(fileNode(), undefined);
    expect(html).toContain('cv-skeleton');
    expect(html).toContain('aria-busy="true"');
  });

  test('selected and dragging states are marked on the shell', () => {
    const html = render(fileNode(), item(), { selected: true, moving: true });
    expect(html).toContain('data-selected="true"');
    expect(html).toContain('data-moving="true"');
    expect(html).toContain('aria-pressed="true"');
  });
});

describe('text, free text, links, groups and unknown nodes', () => {
  test('a text card renders Markdown; free text has no card', () => {
    const card = render({ id: 't', type: 'text', text: '## Next\n\n- *warm* light\n- [[japanese-listening-rooms]]', x: 0, y: 0, width: 260, height: 140 });
    expect(card).toContain('data-chrome="card"');
    expect(card).toContain('<h2>Next</h2>');
    expect(card).toContain('<em>warm</em>');
    expect(card).toContain('data-target="japanese-listening-rooms"');
    expect(card).toContain('>japanese listening rooms</a>');
    const free = render({ id: 'p', type: 'text', text: 'Quiet, or just calm?', cabinetStyle: 'plain', x: 0, y: 0, width: 320, height: 48 });
    expect(free).toContain('data-kind="plain"');
    expect(free).toContain('data-chrome="bare"');
    expect(free).toContain('cv-plain');
  });

  test('a few words on a card are set like a title, and a card without a colour is a gold slip', () => {
    expect(isShortText('One lamp per corner is enough')).toBe(true);
    for (const text of ['Two\nlines', '- a list', '# A heading', '1. First', 'A sentence that goes on for long enough that it reads as text and not as a title']) expect(isShortText(text)).toBe(false);
    const card = { id: 't', type: 'text', text: 'One lamp', x: 0, y: 0, width: 260, height: 140 } as const;
    expect(render(card)).toMatch(/class="cv-node c-gold".*data-short="true"/);
    expect(render({ ...card, color: '1' })).not.toContain('c-gold');
  });

  test('editing shows a textarea with the Markdown source and lets the card grow', () => {
    const html = render({ id: 't', type: 'text', text: '# Hi', x: 0, y: 0, width: 260, height: 140 }, undefined, { editing: true, selected: true });
    expect(html).toContain('<textarea');
    expect(html).toContain('# Hi</textarea>');
    expect(html).toContain('height:auto');
    expect(html).toContain('min-height:140px');
  });

  test('wikilinks read as words but keep their target', () => {
    expect(renderCanvasMarkdown('see [[reading-corner]] and [[A Title]]')).toMatch(/data-target="reading-corner"[^>]*>reading corner<\/a>.*>A Title<\/a>/);
  });

  test('resolved wikilinks show the item title and open it by id; aliases win; unknown ones stay words', () => {
    const resolve = (t: string) => (t === 'reading-corner' ? { id: 'r1', title: 'Reading corner | v2' } : null);
    const html = renderCanvasMarkdown('see [[reading-corner]], [[reading-corner#Light|the corner]] and [[old-idea]]', resolve);
    expect(html).toContain('<a class="wikilink ui-mention" data-id="r1" href="/item/r1"><u>Reading corner | v2</u></a>');
    expect(html).toContain('data-id="r1" data-heading="Light" href="/item/r1"><u>the corner</u></a>');
    expect(html).toMatch(/data-target="old-idea"[^>]*>old idea<\/a>/);
    expect(wikiTargets('[[a]] ![[pic.png]] [[b#h|x]] [[ ]]')).toEqual(['a', 'b']);
  });

  test('a group: dashed frame with its name on a tab; editing shows the name field', () => {
    const group: CanvasNode = { id: 'g', type: 'group', label: 'Lighting', x: 0, y: 0, width: 400, height: 300 };
    expect(render(group)).toContain('<span class="cv-group-label">Lighting</span>');
    expect(render(group, undefined, { editing: true })).toContain('aria-label="Group name"');
  });

  test('a bare link node and an unknown node render as plain cards', () => {
    const link = render({ id: 'l', type: 'link', url: 'https://www.example.com/a/b/', x: 0, y: 0, width: 250, height: 130 });
    expect(link).toContain('<span class="cv-kicker-source">example.com</span>');
    expect(link).toContain('a/b');
    const unknown = render({ id: 'u', type: 'shape', text: 'From a newer tool', x: 0, y: 0, width: 200, height: 120 });
    expect(unknown).toContain('data-kind="unknown"');
    expect(unknown).toContain('From a newer tool');
    expect(unknown).toContain('Made in another app');
  });

  test('colours: presets and hex become the node colour; anything else is ignored', () => {
    expect(render(fileNode({ color: '3' }), item())).toContain('--node-color:var(--color-canvas-3, #836800)');
    expect(render(fileNode({ color: '#3366ff' }), item())).toContain('--node-color:#3366ff');
    expect(render(fileNode({ color: 'blue' }), item())).not.toContain('--node-color');
  });
});

describe('colours', () => {
  test('six presets keep the JSON Canvas hues; hex passes through', () => {
    expect(CANVAS_COLOR_PRESETS.map((p) => [p.id, p.name, p.hex])).toEqual([
      ['1', 'Red', '#a3271b'],
      ['2', 'Orange', '#a8561a'],
      ['3', 'Yellow', '#836800'],
      ['4', 'Green', '#2f6b4a'],
      ['5', 'Cyan', '#1f6f78'],
      ['6', 'Purple', '#5b3f7a'],
    ]);
    expect(resolveCanvasColor('5')).toBe('var(--color-canvas-5, #1f6f78)');
    expect(resolveCanvasColor('#abc')).toBe('#abc');
    expect(resolveCanvasColor('#a1b2c3')).toBe('#a1b2c3');
    expect(resolveCanvasColor('7')).toBeUndefined();
    expect(resolveCanvasColor('red')).toBeUndefined();
    expect(resolveCanvasColor(undefined)).toBeUndefined();
    expect(canvasColorName('1')).toBe('Red');
    expect(canvasColorName(undefined)).toBe('No colour');
  });

  test('the picker marks the current colour and shows a foreign hex as an extra swatch', () => {
    expect(renderToStaticMarkup(<ColorPicker value="2" onChange={() => {}} />)).toMatch(/aria-pressed="true" data-color="2"/);
    expect(renderToStaticMarkup(<ColorPicker value="#ff8800" onChange={() => {}} />)).toContain('data-color="#ff8800"');
  });
});

describe('card commands', () => {
  const doc = (): CanvasDocument => ({
    nodes: [
      { id: 'a', type: 'text', text: 'a', x: 0, y: 0, width: 120, height: 60 },
      { id: 'b', type: 'text', text: 'b', x: 200, y: 40, width: 120, height: 60 },
    ],
    edges: [{ id: 'e', fromNode: 'a', toNode: 'b' }],
  });

  test('colour applies to selected nodes and arrows in one undoable step; none removes the property', () => {
    const store = new CanvasStore(doc());
    store.select(['a'], 'replace', ['e']);
    expect(colorSelection(store, '1')).toBe(2);
    expect(store.doc.nodes[0].color).toBe('1');
    expect(store.doc.edges[0].color).toBe('1');
    colorSelection(store, undefined);
    expect('color' in store.doc.nodes[0]).toBe(false);
    store.undo();
    expect(store.doc.nodes[0].color).toBe('1');
  });

  test('a group wraps the selection with 24px padding, behind the cards', () => {
    const store = new CanvasStore(doc());
    store.selectAll();
    const id = groupSelection(store)!;
    const g = store.doc.nodes[0];
    expect([g.id, g.type, g.x, g.y, g.width, g.height]).toEqual([id, 'group', -24, -24, 368, 152]);
  });

  test('editing text grows the card but never shrinks it; renaming a group', () => {
    const store = new CanvasStore(doc());
    expect(editText(store, 'a', 'a', 40)).toBe(false);
    expect(editText(store, 'a', 'longer', 90)).toBe(true);
    expect([store.doc.nodes[0].text, store.doc.nodes[0].height]).toEqual(['longer', 96]);
    store.addNodes('Add group', [{ id: 'g', type: 'group', label: 'Group', x: 0, y: 0, width: 400, height: 300 }]);
    expect(renameGroup(store, 'g', '  Lighting ')).toBe(true);
    expect(store.doc.nodes.find((n) => n.id === 'g')!.label).toBe('Lighting');
    renameGroup(store, 'g', '');
    expect('label' in store.doc.nodes.find((n) => n.id === 'g')!).toBe(false);
  });

  test('placed cards take their default size by type; an image fit folds into the placement step', () => {
    const store = new CanvasStore({ nodes: [], edges: [] });
    const note = placeItem(store, { path: 'a.md', type: 'note' }, [0, 0]);
    const link = placeItem(store, { path: 'b.md', type: 'link' }, [0, 0]);
    const image = placeItem(store, { path: 'c.md', type: 'image' }, [0, 0]);
    const size = (id: string) => store.doc.nodes.filter((n) => n.id === id).map((n) => [n.width, n.height])[0];
    expect([size(note), size(link), size(image)]).toEqual([
      [250, 150],
      [250, 130],
      [240, 264],
    ]);
    expect(store.amend('Add card', (d) => ({ ...d, nodes: d.nodes.map((n) => (n.id === image ? { ...n, height: 200 } : n)) }))).toBe(true);
    expect(size(image)).toEqual([240, 200]);
    store.undo(); // one step: the placement and its fit
    expect(store.doc.nodes.some((n) => n.id === image)).toBe(false);
    expect(store.amend('Something else', (d) => d)).toBe(false);
  });
});
