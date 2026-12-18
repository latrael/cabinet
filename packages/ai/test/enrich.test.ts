import { MockEmbeddingModelV4, MockLanguageModelV4 } from 'ai/test';
import { afterEach, describe, expect, test } from 'vitest';
import { getSection, Library, loadConfig, saveConfig, type Item } from '@cabinet/core';
import { AiService, isPlaceholderTitle, type AiHost } from '../src/bridge.ts';
import { tempSample } from '../../core/test/helpers.ts';

let cleanups: Array<() => unknown> = [];
afterEach(async () => {
  for (const c of cleanups.reverse()) await c();
  cleanups = [];
});

/** A toy embedding: counts of a few topic words, so lamp things sit near lamp things. */
const TOPICS = [/lamp|lantern|akari/g, /light|bulb|warm/g, /paper|washi/g, /listen|record|sound|acoustic/g, /bread|sourdough|crumb|loaf/g, /agent|memory/g];
function embed(text: string): number[] {
  const t = text.toLowerCase();
  const v = TOPICS.map((re) => (t.match(re) ?? []).length);
  v.push(0.05);
  const n = Math.hypot(...v) || 1;
  return v.map((x) => x / n);
}

const usage = {
  inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 },
  outputTokens: { total: 1, text: 1, reasoning: 0 },
};

async function setup(opts: { autoApply?: boolean; minScore?: number } = {}) {
  const t = tempSample();
  const cfg = loadConfig(t.dir);
  cfg.ai.ollamaUrl = 'http://127.0.0.1:9';
  cfg.ai.autoApply = opts.autoApply ?? true;
  cfg.ai.connect = { enabled: true, max: 3, minScore: opts.minScore ?? 0.6 };
  saveConfig(t.dir, cfg);
  const lib = await Library.open(t.dir, { git: false });
  const added: any[] = [];
  const h: AiHost = {
    lib,
    auth: { secrets: {} },
    jobs: { add: (j) => void added.push(j) },
    extras: {},
  };
  const svc = new AiService(h);
  cleanups.push(
    t.cleanup,
    () => lib.close(),
    () => svc.close(),
  );
  const em = new MockEmbeddingModelV4({
    doEmbed: async ({ values }) => ({
      embeddings: values.map(embed),
      warnings: [],
    }),
  });
  svc.providers.embeddingModel = async () => ({
    model: em as any,
    id: 'toy',
    prefix: false,
  });
  svc.providers.status = async () => ({
    provider: 'test',
    chat: false,
    embeddings: true,
  });
  svc.providers.chatModel = () => null;
  await svc.embedAll();
  return { svc, lib, added };
}

function withChat(svc: AiService, output: unknown) {
  const model = new MockLanguageModelV4({
    doGenerate: async () => ({
      content: [{ type: 'text', text: JSON.stringify(output) }],
      finishReason: { unified: 'stop', raw: undefined },
      usage,
      warnings: [],
    }),
  });
  svc.providers.status = async () => ({
    provider: 'test',
    chat: true,
    embeddings: true,
    chatModel: 'test',
  });
  svc.providers.chatModel = () => model as any;
  return model;
}

function related(item: Item): string[] {
  return (getSection(item.body, 'Related') ?? '').split('\n').filter(Boolean);
}

describe('auto-applied enrichment and auto-connect', () => {
  test('without a chat model it links the closest items by meaning, skipping archived and unrelated ones', async () => {
    const { svc, lib } = await setup();
    const photo = lib.find('paper-lamp-photo')!;
    lib.update(photo.id, { frontmatter: { status: 'archived' } });
    const item = lib.create({
      type: 'link',
      title: 'Washi paper lamps',
      body: 'A guide to paper lamps and lanterns that give a warm light.',
      status: 'inbox',
    });
    await svc.enrich(item.id);
    const lines = related(lib.read(item.id));
    expect(lines.length).toBeGreaterThan(0);
    expect(lines.length).toBeLessThanOrEqual(3);
    expect(lines.every((l) => l.endsWith(': similar topic'))).toBe(true);
    expect(lines.join('\n')).toContain('akari-style-floor-lamp');
    expect(lines.join('\n')).not.toContain(photo.slug);
    expect(lines.join('\n')).not.toContain('sourdough');
    // Running again adds nothing new.
    await svc.enrich(item.id);
    expect(related(lib.read(item.id))).toEqual(lines);
  });

  test('never falls back to keywords for links', async () => {
    const { svc, lib } = await setup();
    svc.providers.embeddingModel = async () => null;
    const item = lib.create({
      type: 'link',
      title: 'Paper lamps',
      body: 'paper lamp warm light akari',
      status: 'inbox',
    });
    await svc.enrich(item.id);
    expect(related(lib.read(item.id))).toEqual([]);
  });

  test('with a chat model it applies title, summary, tags, category and reasoned links as cabinet', async () => {
    const { svc, lib } = await setup();
    const akari = lib.find('akari-style-floor-lamp')!;
    const sourdough = lib.find('sourdough-hydration')!;
    const item = lib.create({
      type: 'link',
      title: 'lamps — example.com',
      body: '## Content\nHow to build paper lamps and lanterns for warm light in a small room.\n',
      status: 'inbox',
      frontmatter: { source: { url: 'https://example.com/lamps' } },
    });
    const events: any[] = [];
    lib.on('event', (e) => events.push(e));
    const model = withChat(svc, {
      title: 'Building paper lamps for warm light',
      summary: 'A how-to on making paper lamps. It covers lanterns and light colour. Good for the reading corner. Extra sentence.',
      tags: ['Lighting', 'paper', 'diy', 'lamps'],
      category: 'reference',
      links: [
        { slug: akari.slug, reason: 'both about paper floor lamps.' },
        { slug: sourdough.slug, reason: 'not a candidate' },
        { slug: 'no-such-item', reason: 'made up' },
      ],
    });
    await svc.enrich(item.id);
    const cur = lib.read(item.id);
    expect(cur.title).toBe('Building paper lamps for warm light');
    expect(cur.frontmatter.summary).toBe('A how-to on making paper lamps. It covers lanterns and light colour. Good for the reading corner.');
    expect(cur.tags).toEqual(expect.arrayContaining(['lighting', 'paper', 'diy', 'lamps']));
    expect(cur.frontmatter.category).toBe('reference');
    expect(related(cur)).toEqual([`- [[${akari.slug}]]: both about paper floor lamps`]);
    expect(cur.status).toBe('inbox');
    // The candidates went to the model; the unrelated one was never offered.
    const prompt = JSON.stringify(model.doGenerateCalls[0].prompt);
    expect(prompt).toContain(akari.slug);
    expect(prompt).not.toContain(sourdough.slug);
    expect(lib.state.suggestions({ itemId: item.id, status: 'pending' })).toEqual([]);
    expect(events.some((e) => e.kind === 'updated' && e.id === item.id && e.author === 'cabinet')).toBe(true);
  });

  test('keeps a good title, an existing summary and category', async () => {
    const { svc, lib } = await setup();
    const item = lib.create({
      type: 'text',
      title: 'My lamp plan',
      body: 'paper lamp in the corner\n',
      status: 'inbox',
      frontmatter: { summary: 'Mine.', category: 'thought' },
    });
    withChat(svc, {
      title: 'Something else',
      summary: 'A different summary that is long enough.',
      tags: [],
      category: 'idea',
      links: [],
    });
    await svc.enrich(item.id);
    const cur = lib.read(item.id);
    expect(cur.title).toBe('My lamp plan');
    expect(cur.frontmatter.summary).toBe('Mine.');
    expect(cur.frontmatter.category).toBe('thought');
  });

  test('with autoApply off it queues suggestions instead (no collection suggestion)', async () => {
    const { svc, lib } = await setup({ autoApply: false });
    const item = lib.create({
      type: 'link',
      title: 'Paper lamps',
      body: 'paper lamps warm light',
      status: 'inbox',
    });
    withChat(svc, {
      tags: ['lamps'],
      summary: 'A page about paper lamps and the light they give.',
      links: [],
      collection: 'Lighting',
    });
    await svc.enrich(item.id);
    const kinds = lib.state
      .suggestions({ itemId: item.id, status: 'pending' })
      .map((s) => s.kind)
      .sort();
    expect(kinds).toEqual(['summary', 'tags']);
    expect(lib.read(item.id).tags).toEqual([]);
  });

  test('onItemChanged queues one durable enrich job for new captures, none for notes or old library items', async () => {
    const { svc, lib, added } = await setup();
    svc.enrichDelayMs = 0;
    const handlers = new Set(['enrich']);
    (svc.host.jobs as any).hasHandler = (k: string) => handlers.has(k);
    const fresh = lib.create({
      type: 'text',
      title: 'A thought',
      body: 'a thought\n',
      status: 'inbox',
    });
    const note = lib.create({
      type: 'note',
      title: 'My note',
      body: 'mine\n',
      status: 'inbox',
    });
    const old = lib.find('sourdough-hydration')!;
    svc.onItemChanged(fresh.id, 'you');
    svc.onItemChanged(note.id, 'you');
    svc.onItemChanged(old.id, 'you');
    await new Promise((r) => setTimeout(r, 20));
    svc.onItemChanged(fresh.id, 'you');
    await new Promise((r) => setTimeout(r, 20));
    expect(added).toEqual([
      {
        kind: 'enrich',
        itemId: fresh.id,
        author: 'cabinet',
        label: 'Filing and connecting',
      },
    ]);
  });
});

describe('isPlaceholderTitle', () => {
  const item = (title: string, body = '', url?: string) => ({ title, body, frontmatter: url ? { source: { url } } : {} }) as any;
  test('spots stand-in titles', () => {
    expect(isPlaceholderTitle(item('https://example.com/a', '', 'https://example.com/a'))).toBe(true);
    expect(isPlaceholderTitle(item('example.com', '', 'https://www.example.com/'))).toBe(true);
    expect(isPlaceholderTitle(item('my post — example.com', '', 'https://example.com/my-post'))).toBe(true);
    expect(isPlaceholderTitle(item('Voice note 2026-12-01 10:00'))).toBe(true);
    expect(isPlaceholderTitle(item('IMG_2041'))).toBe(true);
    expect(isPlaceholderTitle(item('I keep thinking that the best…', 'I keep thinking that the best tools disappear.\n'))).toBe(true);
    expect(isPlaceholderTitle(item(''))).toBe(true);
  });
  test('leaves real titles alone', () => {
    expect(isPlaceholderTitle(item('Japanese listening rooms', '', 'https://example.com/rooms'))).toBe(false);
    expect(isPlaceholderTitle(item('Short thought', 'Short thought\n'))).toBe(false);
    expect(isPlaceholderTitle(item('Notes…', 'Something else entirely\n'))).toBe(false);
  });
});
