// Things to do from the search: make something, go somewhere, change how Cabinet looks.
import { useMemo } from 'react';
import { useRouter } from '@tanstack/react-router';
import { LayoutDashboard, Link2, Moon, PanelRight, Quote, Shapes, Sun } from 'lucide-react';
import { DAY_KIND, NOTE_KIND } from '@cabinet/core/kinds';
import { PLACES } from '@cabinet/core/layout';
import { isUrl } from '../components/CaptureSheet.tsx';
import { addTask, useKinds } from '../lib/base.ts';
import { useGo, useMake, useRefs } from '../lib/go.tsx';
import { getUi, openCanvasDialog, openCapture, openKindEditor, toast } from '../lib/store.ts';
import { setTheme, useTheme } from '../lib/theme.ts';
import { canMake, GRAY, makeMeant, type Row } from './rows.ts';

/** Asking is something to do, so it isn't among the places. */
const GO = PLACES.filter((p) => p !== 'chat');
const shorten = (t: string) => (t.length > 60 ? `${t.slice(0, 58).trimEnd()}…` : t);

/** Show or hide the tools on the right. The shell listens. */
export const TOOLS_EVENT = 'cabinet:tools';
const toolsOn = () => !!document.querySelector('.sh[data-rail]');

export function useDeeds(): { places: Row[]; deeds: Row[]; make: (text: string, kind?: string) => { first: Row[]; last: Row[] } } {
  const kinds = useKinds();
  const router = useRouter();
  const go = useGo();
  const make = useMake();
  const info = useRefs(GO);
  // For the one that says what it would change to.
  useTheme();
  const dark = document.documentElement.dataset.theme !== 'light';

  const makeDeeds = useMemo(() => {
    const folder = (kind: string) => (kind === NOTE_KIND && getUi().folder ? { folder: getUi().folder } : {});
    const task = (text: string, score = 0): Row => ({
      key: 'make:task',
      title: `New task “${shorten(text)}”`,
      face: { icon: 'circle-check', color: 'red' },
      about: 'Goes in today’s note, with the other tasks.',
      makes: true,
      score,
      run: () =>
        void addTask({ text }).then(
          () => toast('Added to today’s tasks', { tone: 'ok', action: { label: 'Open', run: () => go('today') } }),
          (e: Error) => toast(`Couldn’t add that task: ${e.message}`, { tone: 'error', ms: 6000 }),
        ),
    });
    return (text: string, only?: string) => {
      const named = (id: string, title: string): Row[] => {
        if (id === 'task') return [task(title)];
        const kind = kinds.find((k) => k.id === id);
        if (!kind || !canMake(kind)) return [];
        return [{ key: `make:${id}`, title: `New ${kind.name.toLowerCase()} “${shorten(title)}”`, face: kind, about: `Makes it${kind.folder ? ` in ${kind.folder}` : ''} and opens it.`, makes: true, score: 0, run: (how) => void make(id, { title, ...folder(id) }, how) }];
      };
      if (!text) return { first: [], last: only ? deedsFor(only) : [] };
      if (isUrl(text)) return { first: [{ key: 'save:link', title: 'Save this link', face: GRAY, sign: Link2, line: text, about: 'Keeps the page, its text and its picture.', makes: true, score: 0, run: () => openCapture({ url: text }) } satisfies Row], last: [] };
      const meant = only ? null : makeMeant(text, kinds);
      const last = only
        ? only === 'canvas'
          ? deedsFor('canvas')
          : named(only, text)
        : [
            ...named(NOTE_KIND, text),
            ...kinds.filter((k) => k.id !== NOTE_KIND).flatMap((k) => named(k.id, text)),
            task(text),
            ...(text.split(/\s+/).length > 4 ? [{ key: 'save:quote', title: 'Save this as a quote', face: GRAY, sign: Quote, line: text, makes: true, score: 0, run: () => openCapture({ text, kind: 'quote' }) } satisfies Row] : []),
          ];
      return { first: meant ? named(meant.kind, meant.title) : [], last: meant ? last.filter((r) => r.key !== `make:${meant.kind}`) : last };

      /** With nothing typed under a kind: a new one without a name. */
      function deedsFor(id: string): Row[] {
        if (id === 'canvas') return [newCanvas(0)];
        if (id === 'task' || id === DAY_KIND) return [];
        const kind = kinds.find((k) => k.id === id);
        return kind && canMake(kind) ? [{ key: `new:${id}`, title: `New ${kind.name.toLowerCase()}`, face: kind, makes: true, score: 0, run: (how) => void make(id, folder(id), how) }] : [];
      }
    };
  }, [go, kinds, make]);

  const places = GO.map((p): Row => ({ key: p, title: info(p).title, face: info(p), names: [`Go to ${info(p).title}`, `Open ${info(p).title}`], ref: p, what: 'Page', score: 0 }));

  const deeds = useMemo((): Row[] => {
    const quick = [NOTE_KIND, 'project', 'idea'];
    return [
      ...kinds
        .filter(canMake)
        // With nothing typed only a few are shown: the ones with a score.
        .sort((a, b) => (quick.indexOf(a.id) + 1 || 9) - (quick.indexOf(b.id) + 1 || 9))
        .map((k): Row => ({ key: `new:${k.id}`, title: `New ${k.name.toLowerCase()}`, names: [`Make ${k.name}`, `Add ${k.name}`], face: k, about: `Makes one${k.folder ? ` in ${k.folder}` : ''} and opens it.`, makes: true, score: quick.includes(k.id) ? 1 : 0, run: (how) => void make(k.id, k.id === NOTE_KIND && getUi().folder ? { folder: getUi().folder } : {}, how) })),
      newCanvas(1),
      { key: 'new:task', title: 'New task', names: ['Add task', 'Make task', 'To do'], face: { icon: 'circle-check', color: 'red' }, makes: true, score: 0, run: () => void make('task') },
      { key: 'save', title: 'Save a link or a file', names: ['Add a link', 'Upload a file', 'Capture', 'Import'], face: GRAY, sign: Link2, about: 'Paste an address, or choose a file. ⌘V anywhere in Cabinet does the same.', makes: true, score: 1, run: () => openCapture() },
      { key: 'go:today', title: 'Go to today', face: { icon: 'calendar-days', color: 'pink' }, ref: 'today', score: 1 },
      { key: 'ask', title: 'Ask your cabinet', names: ['Chat', 'Question'], face: { icon: 'message-circle', color: 'gray' }, ref: 'chat', about: 'Ask a question, and get an answer from what you saved.', score: 1 },
      { key: 'arrange', title: 'Arrange Home', names: ['Edit Home', 'Customize Home', 'Change Home'], face: GRAY, sign: LayoutDashboard, about: 'Move the blocks on Home, add some, or take some away.', score: 1, run: () => void router.navigate({ href: '/?arrange=1' }) },
      { key: 'look', title: dark ? 'Switch to light' : 'Switch to dark', names: ['Dark mode', 'Light mode', 'Theme', 'Look', 'Appearance'], face: GRAY, sign: dark ? Sun : Moon, score: 1, run: () => setTheme(dark ? 'light' : 'dark') },
      { key: 'tools', title: toolsOn() ? 'Hide the tools' : 'Show the tools', names: ['Tools on the right'], face: GRAY, sign: PanelRight, about: 'The buttons down the right side: a page beside, connections, the calendar.', score: 0, run: () => void window.dispatchEvent(new CustomEvent(TOOLS_EVENT)) },
      { key: 'kind', title: 'Add a kind', names: ['New kind', 'Kinds'], face: GRAY, sign: Shapes, about: 'A kind of your own, such as recipes or trips, with its own fields.', score: 0, run: () => openKindEditor('new') },
    ];
  }, [dark, kinds, make, router]);

  return { places, deeds, make: makeDeeds };
}

const newCanvas = (score: number): Row => ({ key: 'new:canvas', title: 'New canvas', names: ['Make canvas', 'Add canvas'], face: { icon: 'frame', color: 'teal' }, makes: true, score, run: () => openCanvasDialog({ kind: 'new' }) });
