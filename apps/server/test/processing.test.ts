import { afterEach, describe, expect, test, vi } from 'vitest';
import { getSection, Library } from '@cabinet/core';
import { JobRunner, MAX_ATTEMPTS } from '../src/jobs.ts';
import { CapturePipeline } from '../src/capture/pipeline.ts';
import { Thumbs } from '../src/capture/media.ts';
import { vttToText } from '../src/capture/youtube.ts';
import { tempSample } from '../../../packages/core/test/helpers.ts';

let cleanups: Array<() => unknown> = [];
afterEach(async () => {
  vi.unstubAllGlobals();
  for (const c of cleanups.reverse()) await c();
  cleanups = [];
});

async function openLib(dir?: string) {
  let d = dir;
  if (!d) {
    const t = tempSample();
    cleanups.push(t.cleanup);
    d = t.dir;
  }
  const lib = await Library.open(d, { git: false, watch: false });
  return { lib, dir: d };
}

describe('durable job queue', () => {
  test('a job persisted before a crash resumes on the next start', async () => {
    const { lib, dir } = await openLib();
    const first = new JobRunner(lib);
    first.handle('extract', () => new Promise(() => {})); // never finishes: the process "dies" mid-job
    first.add({
      kind: 'extract',
      itemId: 'item-1',
      author: 'you',
      label: 'Fetching',
    });
    expect(lib.state.storedJobs()).toMatchObject([
      {
        key: 'extract:item-1',
        kind: 'extract',
        itemId: 'item-1',
        author: 'you',
        attempts: 1,
      },
    ]);
    lib.close();

    const { lib: again } = await openLib(dir);
    cleanups.push(() => again.close());
    const runner = new JobRunner(again);
    const ran: Array<[string, string]> = [];
    runner.handle('extract', async (id, author) => void ran.push([id, author]));
    expect(runner.resume()).toBe(1);
    await runner.idle();
    expect(ran).toEqual([['item-1', 'you']]);
    expect(again.state.storedJobs()).toEqual([]);
  });

  test('a failing job is retried, then dropped into failures', async () => {
    const { lib } = await openLib();
    cleanups.push(() => lib.close());
    const runner = new JobRunner(lib, 2, { retryDelayMs: 1 });
    let flaky = 0;
    runner.handle('flaky', async () => {
      if (++flaky < 3) throw new Error('not yet');
    });
    let broken = 0;
    runner.handle('broken', async () => {
      broken++;
      throw new Error('always');
    });
    runner.add({ kind: 'flaky', itemId: 'a', author: 'you', label: 'flaky' });
    runner.add({ kind: 'broken', itemId: 'b', author: 'you', label: 'broken' });
    await runner.idle();
    expect(flaky).toBe(3);
    expect(broken).toBe(MAX_ATTEMPTS);
    expect(runner.failures.map((f) => f.key)).toEqual(['broken:b']);
    expect(lib.state.storedJobs()).toEqual([]);
  });

  test('resume drops jobs that already used their attempts or have no handler; closures still work', async () => {
    const { lib } = await openLib();
    cleanups.push(() => lib.close());
    lib.state.addJob({
      key: 'extract:x',
      kind: 'extract',
      itemId: 'x',
      author: 'you',
      label: 'x',
    });
    for (let i = 0; i < MAX_ATTEMPTS; i++) lib.state.bumpJobAttempt('extract:x');
    lib.state.addJob({
      key: 'gone:y',
      kind: 'gone',
      itemId: 'y',
      author: 'you',
      label: 'y',
    });
    const runner = new JobRunner(lib, 1);
    runner.handle('extract', async () => {
      throw new Error('should not run');
    });
    expect(runner.resume()).toBe(0);
    expect(lib.state.storedJobs()).toEqual([]);
    let ran = false;
    runner.add({
      key: 'closure',
      label: 'closure',
      run: async () => void (ran = true),
    });
    runner.add({
      key: 'closure',
      label: 'closure',
      run: async () => void (ran = true),
    });
    await runner.idle();
    expect(ran).toBe(true);
    expect(lib.state.storedJobs()).toEqual([]);
  });
});

const ROLLING_VTT = `WEBVTT
Kind: captions
Language: en

00:00:00.400 --> 00:00:02.869 align:start position:0%

hello<00:00:00.800><c> and</c><00:00:01.120><c> welcome</c><00:00:01.600><c> to</c><00:00:01.760><c> the</c><00:00:01.920><c> show</c>

00:00:02.869 --> 00:00:02.879 align:start position:0%
hello and welcome to the show


00:00:02.879 --> 00:00:05.990 align:start position:0%
hello and welcome to the show
today<00:00:03.200><c> we</c><00:00:03.440><c> talk</c><00:00:03.700><c> about</c><00:00:04.000><c> lamps.</c>

00:00:05.990 --> 00:00:06.000 align:start position:0%
today we talk about lamps.


00:00:36.000 --> 00:00:38.000 align:start position:0%
today we talk about lamps.
paper<00:00:36.400><c> ones</c> &amp; warm light

00:00:38.000 --> 00:00:40.000 align:start position:0%
paper ones &amp; warm light
that's it

NOTE this is a comment

00:01:15.000 --> 00:01:17.000
That&#39;s all.
`;

describe('YouTube captions to text', () => {
  test('drops rolling duplicates, strips timing tags and stamps paragraphs', () => {
    expect(vttToText(ROLLING_VTT)).toBe(
      ['[00:00] hello and welcome to the show today we talk about lamps.', "[00:36] paper ones & warm light that's it", "[01:15] That's all."].join('\n\n'),
    );
  });

  test('a long caption run without sentence ends still breaks into paragraphs', () => {
    const t = (sec: number) => `00:${String(Math.floor(sec / 60)).padStart(2, '0')}:${String(sec % 60).padStart(2, '0')}.000`;
    const cues = Array.from({ length: 40 }, (_, i) => `${t(i * 2)} --> ${t(i * 2 + 1)}\nline ${i}`);
    const paragraphs = vttToText(`WEBVTT\n\n${cues.join('\n\n')}`).split('\n\n');
    expect(paragraphs).toHaveLength(2);
    expect(paragraphs[1].startsWith('[01:00] line 30')).toBe(true);
  });
});

describe('capture processing', () => {
  async function pipeline(hooks: ConstructorParameters<typeof CapturePipeline>[3] = {}) {
    const { lib } = await openLib();
    const jobs = new JobRunner(lib, 2, { retryDelayMs: 1 });
    const capture = new CapturePipeline(lib, jobs, new Thumbs(lib.root), hooks);
    cleanups.push(async () => {
      await jobs.idle();
      lib.close();
    });
    return { lib, jobs, capture };
  }

  function stubOEmbed() {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: any) => {
        const url = String(input?.url ?? input);
        if (url.includes('youtube.com/oembed'))
          return Response.json({
            title: 'How paper lamps are made',
            author_name: 'Lamp Channel',
            provider_name: 'YouTube',
          });
        throw new TypeError('network blocked');
      }),
    );
  }

  test('a YouTube link gets its transcript as content, then is enriched once', async () => {
    stubOEmbed();
    const after: string[] = [];
    const { lib, jobs, capture } = await pipeline({
      youtubeTranscript: async () => '[00:00] Today we fold washi paper.\n\n[00:31] Then we light it.',
      afterExtract: (id) => after.push(id),
    });
    const { item } = capture.captureUrl({
      url: 'https://www.youtube.com/watch?v=abcdefghijk',
    });
    await jobs.idle();
    const cur = lib.read(item.id);
    expect(cur.type).toBe('video');
    expect(cur.title).toBe('How paper lamps are made');
    expect(cur.frontmatter.extraction).toBe('ok');
    expect(getSection(cur.body, 'Content')).toBe('[00:00] Today we fold washi paper.\n\n[00:31] Then we light it.');
    expect(after).toEqual([item.id]);
    expect(lib.state.storedJobs()).toEqual([]);
  });

  test('no captions leaves the video as it was and still enriches it', async () => {
    stubOEmbed();
    const after: string[] = [];
    const { lib, jobs, capture } = await pipeline({
      youtubeTranscript: async () => null,
      afterExtract: (id) => after.push(id),
    });
    const { item } = capture.captureUrl({
      url: 'https://youtu.be/abcdefghijk',
    });
    await jobs.idle();
    const cur = lib.read(item.id);
    expect(getSection(cur.body, 'Content')).toBeUndefined();
    expect(cur.title).toBe('How paper lamps are made');
    expect(after).toEqual([item.id]);
  });

  test('without yt-dlp YouTube links are only fetched (no transcript job)', async () => {
    stubOEmbed();
    const { lib, jobs, capture } = await pipeline({
      youtubeAvailable: () => false,
    });
    const seen: string[] = [];
    lib.on('event', (e) => e.kind === 'job' && seen.push((e.data as any).key));
    capture.captureUrl({ url: 'https://youtu.be/abcdefghijk' });
    await jobs.idle();
    expect(seen.some((k) => k.startsWith('youtube:'))).toBe(false);
    expect(seen.some((k) => k.startsWith('extract:'))).toBe(true);
  });

  test('a dictated thought is a text item with category thought; projectId is ignored', async () => {
    const after: string[] = [];
    const { capture } = await pipeline({
      afterExtract: (id) => after.push(id),
    });
    const { item } = capture.captureText({
      text: 'What if the inbox sorted itself while I sleep and only showed me the good bits',
      kind: 'thought',
      projectId: 'no-such-project',
      via: 'device',
    });
    expect(item.type).toBe('text');
    expect(item.frontmatter.category).toBe('thought');
    expect(item.status).toBe('inbox');
    expect(item.title).toBe('What if the inbox sorted itself while I…');
    expect(item.frontmatter.captured_via).toBe('device');
    expect(after).toEqual([item.id]);
  });

  test('the list excerpt prefers the summary', async () => {
    const { lib } = await openLib();
    cleanups.push(() => lib.close());
    const item = lib.create({
      type: 'text',
      title: 'x',
      body: 'The body text opens here.\n',
      status: 'inbox',
    });
    expect(lib.index.getSummary(item.id)!.excerpt).toContain('The body text');
    lib.update(item.id, {
      frontmatter: { summary: 'Cabinet wrote this summary.' },
    });
    expect(lib.index.getSummary(item.id)!.excerpt).toBe('Cabinet wrote this summary.');
  });
});
