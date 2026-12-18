import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';
import { applyProfileChange, injectableProfile, Library, Profile, PROFILE_CAP_BYTES, PROFILE_TEMPLATE, profileView } from '../src/index.ts';

const PROFILE = `# How Nabil works

## Who I am
Engineer building payments and agent tools.

## How I think and build
Give me one strong recommendation first, then the reasoning.

## How I like documents and writing

## How I like code and engineering
- TypeScript first.
- Never add AI attribution to commits.

## How I want AI to work with me
Act when you have enough to act.

## What I'm into right now
Home servers and Apple Shortcuts.
`;

describe('injectable profile', () => {
  test('drops the rotating section and empty sections', () => {
    const { text, truncated } = injectableProfile(PROFILE);
    expect(text).toContain('# How Nabil works');
    expect(text).toContain('## How I want AI to work with me');
    expect(text).not.toContain("What I'm into right now");
    expect(text).not.toContain('Home servers');
    expect(text).not.toContain('## How I like documents and writing');
    expect(truncated).toBe(false);
  });

  test('never exceeds the cap and cuts at a section boundary', () => {
    const long = PROFILE.replace('Act when you have enough to act.', 'Act. '.repeat(400));
    const { text, truncated } = injectableProfile(long);
    expect(Buffer.byteLength(text)).toBeLessThanOrEqual(PROFILE_CAP_BYTES);
    expect(truncated).toBe(true);
    expect(text).toContain('## How I like code and engineering');
    expect(text).not.toContain('## How I want AI to work with me');
  });

  test('a single section over the cap is cut at a character boundary', () => {
    const { text } = injectableProfile(`# Me\n\n## Who I am\n${'é'.repeat(2000)}\n`);
    expect(Buffer.byteLength(text)).toBeLessThanOrEqual(PROFILE_CAP_BYTES);
    expect(text).not.toContain('\uFFFD');
  });

  test('the empty template injects nothing', () => {
    expect(injectableProfile(PROFILE_TEMPLATE).text).toBe('');
    expect(profileView(null)).toMatchObject({ exists: false, injected: '', injectedBytes: 0, cap: 1500 });
  });
});

describe('applying a change', () => {
  test('appends a paragraph to a prose section', () => {
    const out = applyProfileChange(PROFILE, 'How I think and build', 'Push back when I add scope.');
    expect(out).toContain('then the reasoning.\n\nPush back when I add scope.\n');
  });

  test('appends a bullet to a list section, matching loosely', () => {
    const out = applyProfileChange(PROFILE, 'Code and engineering', 'Show screenshots for UI changes.');
    expect(out).toContain('- Never add AI attribution to commits.\n- Show screenshots for UI changes.\n');
  });

  test('fills an empty section', () => {
    const out = applyProfileChange(PROFILE, 'How I like documents and writing', 'Plain words, short paragraphs.');
    expect(out).toContain('## How I like documents and writing\nPlain words, short paragraphs.\n\n## How I like code');
  });

  test('adds a missing section before the rotating one', () => {
    const out = applyProfileChange(PROFILE, 'Health', 'No calls before 10am.');
    expect(out.indexOf('## Health')).toBeLessThan(out.indexOf("## What I'm into right now"));
  });
});

describe('Profile store', () => {
  let lib: Library | undefined;
  afterEach(async () => {
    await lib?.close();
    lib = undefined;
  });

  test('suggest, accept with an edit, dismiss, and conflict on a stale hash', async () => {
    const root = mkdtempSync(join(tmpdir(), 'cabinet-profile-'));
    lib = await Library.open(root, { watch: false, git: false });
    const profile = new Profile(lib);
    expect(profile.view().exists).toBe(false);
    const saved = profile.save(PROFILE, 'you');
    expect(saved.exists).toBe(true);
    expect(readFileSync(join(root, 'profile.md'), 'utf8')).toBe(PROFILE);

    const a = profile.suggest({ section: 'How I like code and engineering', change: 'Show before/after screenshots.', reason: 'You asked twice', agent: 'claude' });
    const b = profile.suggest({ section: 'Documents', change: 'Use tables when comparing.', reason: 'Seen in a thread', agent: 'codex', threadTitle: 'Resume refresh' });
    expect(profile.suggest({ section: 'How I like code and engineering', change: 'Show before/after screenshots.', reason: 'again', agent: 'claude' }).id).toBe(a.id);
    expect(profile.suggestions().map((s) => s.id)).toEqual(expect.arrayContaining([a.id, b.id]));

    const after = profile.accept(a.id, 'you', 'Show before/after screenshots for any UI change.');
    expect(after.text).toContain('- Show before/after screenshots for any UI change.');
    profile.dismiss(b.id);
    expect(profile.suggestions()).toHaveLength(0);
    expect(() => profile.dismiss(b.id)).toThrow();

    expect(() => profile.save('# x\n', 'you', { baseHash: saved.hash })).toThrow(/changed/);
    expect(profile.save('# x\n', 'you', { baseHash: after.hash }).text).toBe('# x\n');
  });
});
