import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { agentsMd, COLORS, DEFAULT_KINDS, Library, PAST_AGENTS_MD, sha1, type LibraryEvent } from '../src/index.ts';
import { tempDir, waitFor } from './helpers.ts';

let cleanups: Array<() => unknown> = [];
afterEach(async () => {
  for (const c of cleanups.reverse()) await c();
  cleanups = [];
});

function folder() {
  const t = tempDir();
  cleanups.push(t.cleanup);
  return { dir: t.dir, file: join(t.dir, 'AGENTS.md'), read: () => readFileSync(join(t.dir, 'AGENTS.md'), 'utf8') };
}
async function open(dir: string, opts: Parameters<typeof Library.open>[1] = { debounceMs: 20 }) {
  const lib = await Library.open(dir, opts);
  cleanups.push(() => lib.close());
  return lib;
}

describe('AGENTS.md', () => {
  it('explains kinds, days, tasks, blocks and Home, with the names in use', () => {
    const md = agentsMd();
    for (const k of DEFAULT_KINDS.filter((k) => k.groupBy)) for (const o of k.fields.find((f) => f.id === k.groupBy)!.options!) expect(md).toContain(o.name);
    for (const c of COLORS) expect(md).toContain(c);
    for (const s of ['.cabinet/kinds.json', '.cabinet/layout.json', 'notes/Daily/', 'due:2026-12-31', '[!green|half]', 'item:<id>']) expect(md).toContain(s);
    expect(PAST_AGENTS_MD.has(sha1(md))).toBe(false);
  });

  it('is replaced when it is as an older Cabinet wrote it, in a commit of Cabinet’s own', async () => {
    const f = folder();
    const first = await open(f.dir);
    // What this library was given last, had that been an older text.
    first.state.set('agentsMd', sha1('# As it was\n'));
    await first.close();
    writeFileSync(f.file, '# As it was\n');
    const lib = await open(f.dir);
    expect(f.read()).toBe(agentsMd());
    await lib.git!.flush();
    expect((await lib.git!.log(5, 'AGENTS.md'))[0]).toMatchObject({ author: 'cabinet', message: 'cabinet: update AGENTS.md' });
  });

  it('is left alone when its owner changed it', async () => {
    const f = folder();
    await (await open(f.dir)).close();
    const mine = agentsMd() + '\n8. Write to me in French.\n';
    writeFileSync(f.file, mine);
    await (await open(f.dir)).close();
    await open(f.dir);
    expect(f.read()).toBe(mine);
  });
});

describe('kinds.json and layout.json changed by another program', () => {
  it('are noticed, and what Cabinet writes itself is announced once', async () => {
    const f = folder();
    const lib = await open(f.dir, { git: false, watch: true });
    const seen: LibraryEvent[] = [];
    lib.on('event', (e: LibraryEvent) => seen.push(e));
    lib.saveLayout({ pins: ['today'] }, 'agent:tester');
    writeFileSync(join(f.dir, '.cabinet', 'kinds.json'), JSON.stringify({ kinds: [{ name: 'Recipe' }] }));
    const e = await waitFor(() => seen.find((x) => x.kind === 'kinds'));
    expect(e.origin).toBe('disk');
    expect(lib.kinds()[0].id).toBe('recipe');
    expect(seen.filter((x) => x.kind === 'layout').map((x) => x.origin)).toEqual(['app']);
  });
});
