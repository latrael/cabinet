// A made-up library with every kind in it: projects, ideas, classes, people, daily notes, tasks. It is the sample
// library plus the notes below, dated around today so Home and the calendar have something to show.
//
//   node e2e/home-base.ts ~/Cabinet-demo                                     makes one to look around in
//   node apps/cli/src/main.ts start --library ~/Cabinet-demo --port 4800     and opens it
import { cpSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { addDays, dayOf, dayTitle } from '../packages/core/src/days.ts';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const NOW = dayOf(new Date());
/** `n` days ago. */
const ago = (n: number) => addDays(NOW, -n);

interface Page {
  /** Under `notes/`, without `.md`. */
  path: string;
  title: string;
  kind: string;
  /** Days ago it was made and last changed. */
  made: number;
  changed?: number;
  tags?: string[];
  fields?: Record<string, string | string[]>;
  body: string;
}

const PAGES: Page[] = [
  // ------------------------------------------------------------ projects
  {
    path: 'Projects/paper-lantern',
    title: 'Paper lantern',
    kind: 'project',
    made: 40,
    changed: 0,
    tags: ['lighting', 'making'],
    fields: { stage: 'Active', next: 'Glue the last three ribs', people: ['[[mina-okafor]]'], cover: 'print:moon' },
    body: `A floor lantern for the reading corner, made from washi paper and split bamboo.

> [!green|half] Build order
> - [x] Draw it at full size
> - [x] Split and sand the bamboo
> - [ ] Glue the last three ribs due:${addDays(NOW, 1)}
> - [ ] Cut the paper into eight panels
> - [ ] Hang it for a week before sealing

> [!gold|half] The rule
> It has to come apart. If a panel tears, I should be able to replace that one and leave the rest.

> [!blue|half] How the light works
> A 2700 K bulb sits low, so the bottom glows and the top fades. [[bulb-colour-temperature]] explains why it can't go any higher.

> [!purple|half] Who it is for
> [[mina-okafor]] gets the second one, if the first one stands up.

## What I know so far

The shape comes from [[akari-style-floor-lamp]], about a third shorter. Paper from the shop on Fifth is too stiff; the roll Mina brought folds without cracking.

## Open questions

- Is rice paste strong enough at the bottom ring?
- Does it need a weight in the base?
`,
  },
  {
    path: 'Projects/bread-club',
    title: 'Neighborhood bread club',
    kind: 'project',
    made: 63,
    changed: 1,
    tags: ['baking', 'community'],
    fields: { stage: 'Active', next: 'Ask six people to the first bake', people: ['[[theo-lindqvist]]'], cover: 'print:town' },
    body: `Six people, one oven, the first Sunday of the month. Everyone brings dough and goes home with a loaf.

## First bake

- [x] Ask Theo about the oven at the hall
- [ ] Ask six people to the first bake due:${addDays(NOW, 3)}
- [ ] Write down the timing for a shared oven
- [ ] Borrow three more proofing baskets

> [!green] What a good Sunday looks like
> Nobody is in a hurry, the loaves come out in two rounds, and someone who never baked before takes home something they are proud of.

The timing comes from [[sourdough-log]]. Grew out of [[idea-shared-oven]].
`,
  },
  {
    path: 'Projects/turntable',
    title: 'Turntable restoration',
    kind: 'project',
    made: 190,
    changed: 52,
    tags: ['vinyl', 'making'],
    fields: { stage: 'Parked', next: 'Find a belt that fits', cover: 'print:peak' },
    body: `The 1974 turntable from the flea market. The motor runs, the arm needs a new bearing and the belt is gone.

> [!gold] Why it is parked
> The belt is an odd size. Waiting for the record fair, where someone always has a box of them.

See [[vinyl-care]] and [[how-a-record-is-cut]].
`,
  },
  {
    path: 'Projects/garden-bench',
    title: 'Garden bench',
    kind: 'project',
    made: 260,
    changed: 120,
    tags: ['making', 'garden'],
    fields: { stage: 'Done', cover: 'print:blossom' },
    body: `Two oak planks, four legs, no screws. Finished in September and still level.\n`,
  },
  // ------------------------------------------------------------ ideas
  {
    path: 'Ideas/idea-listening-hour',
    title: 'A listening hour at the library',
    kind: 'idea',
    made: 2,
    tags: ['audio', 'community'],
    fields: { stage: 'Up next', next: 'Ask the library about Tuesday evenings', from: ['[[japanese-listening-rooms]]'] },
    body: `One album, start to finish, lights low, phones in a basket by the door. People bring the record and say one thing about it before it plays.

- [ ] Ask the library about Tuesday evenings

It would borrow everything from [[japanese-listening-rooms]] except the whisky.
`,
  },
  {
    path: 'Ideas/idea-shared-oven',
    title: 'One oven for the whole street',
    kind: 'idea',
    made: 90,
    changed: 64,
    tags: ['baking', 'community'],
    fields: { stage: 'Growing', next: 'See how the bread club goes' },
    body: `Every street used to have one. What would it take to have one again? [[bread-club]] is the small version.\n`,
  },
  {
    path: 'Ideas/idea-lamp-that-dims',
    title: 'A lamp that dims as you read',
    kind: 'idea',
    made: 21,
    changed: 9,
    tags: ['lighting'],
    fields: { stage: 'Growing', next: 'Try it with a timer plug', from: ['[[paper-lantern]]'] },
    body: `It gets a little warmer and a little darker every ten minutes, so you notice you are tired.\n`,
  },
  {
    path: 'Ideas/idea-crumb-atlas',
    title: 'An atlas of bread crumb',
    kind: 'idea',
    made: 34,
    tags: ['baking', 'photography'],
    fields: { stage: 'Pocketed' },
    body: `The same loaf, cut in half, photographed every week for a year. One page each, with hydration and weather. Starts from [[open-crumb-photo]].\n`,
  },
  {
    path: 'Ideas/idea-record-sleeves',
    title: 'Sleeve notes for records that have none',
    kind: 'idea',
    made: 77,
    tags: ['vinyl', 'writing'],
    fields: { stage: 'Filed' },
    body: `Write the essay that should have come with it. Print it small, slip it in.\n`,
  },
  // ------------------------------------------------------------ classes
  {
    path: 'Classes/how-rooms-sound',
    title: 'How rooms sound',
    kind: 'class',
    made: 30,
    changed: 1,
    tags: ['audio', 'acoustics'],
    fields: { stage: 'In progress', progress: '4/12', next: 'Lecture 5: flutter echo', cover: 'print:wave' },
    body: `An evening course on room acoustics, twelve lectures.

## Lectures

1. [[lecture-1-what-a-wall-does|What a wall does]]
2. [[lecture-2-bass-and-corners|Bass and corners]]

- [ ] Do the clap test in the reading corner due:${addDays(NOW, 2)}
`,
  },
  { path: 'Classes/lecture-1-what-a-wall-does', title: 'Lecture 1: What a wall does', kind: 'class', made: 28, tags: ['acoustics'], fields: { stage: 'Finished', course: ['[[how-rooms-sound]]'] }, body: `Hard walls give sound back, soft ones keep it. Most rooms need both.\n\n> [!blue] The one thing to remember\n> A bookshelf is a better diffuser than anything sold as one.\n` },
  { path: 'Classes/lecture-2-bass-and-corners', title: 'Lecture 2: Bass and corners', kind: 'class', made: 21, tags: ['acoustics'], fields: { stage: 'Finished', course: ['[[how-rooms-sound]]'] }, body: `Bass collects in corners. Move the chair before you buy anything. Goes with [[room-acoustics-primer]].\n` },
  // ------------------------------------------------------------ people
  { path: 'People/mina-okafor', title: 'Mina Okafor', kind: 'person', made: 120, changed: 5, tags: ['making'], fields: { how: 'The paper workshop', last_talked: ago(5) }, body: `Bookbinder. Brought the washi roll for [[paper-lantern]] and would take a lamp in return.\n` },
  { path: 'People/theo-lindqvist', title: 'Theo Lindqvist', kind: 'person', made: 80, changed: 12, tags: ['baking'], fields: { how: 'Runs the community hall', last_talked: ago(12) }, body: `Has the keys to the big oven. Likes rye, distrusts timers.\n` },
  // ------------------------------------------------------------ plain notes
  { path: 'Workshop/glue-tests', title: 'Glue tests', kind: 'note', made: 6, changed: 4, tags: ['making'], body: `Rice paste holds after a day, but not in the damp. Two coats is better than one thick one.\n` },
];

/** Daily notes, by how many days ago. */
const DAYS: Record<number, string> = {
  0: `The ribs are sanded. Glue tonight, paper tomorrow if it holds.

- [ ] Call Theo about the hall key
- [x] Buy rice flour

[[mina-okafor]] says the second lantern can wait until spring.
`,
  1: `Lecture four was the good one: a room can be too quiet. [[how-rooms-sound]]

- [x] Write up lecture four
`,
  2: `An idea on the walk home, about [[idea-listening-hour]].\n`,
  5: `Coffee with [[mina-okafor]]. She folded the paper in her hands and it did not crack.\n`,
};

const quote = (s: string) => JSON.stringify(s);
const list = (l: string[]) => `[${l.map((x) => (/^[\w -]+$/.test(x) ? x : quote(x))).join(', ')}]`;

/** Write the pages into a library folder that is there already. */
export function addHomeBase(dir: string) {
  let n = 0;
  const write = (path: string, head: Record<string, string>, body: string) => {
    const file = join(dir, 'notes', `${path}.md`);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, `---\n${Object.entries(head).map(([k, v]) => `${k}: ${v}`).join('\n')}\n---\n\n${body}`);
  };
  const id = () => `01KZZZ0000000000000000${String(++n).padStart(4, '0')}`;
  for (const p of PAGES) {
    const { cover, ...fields } = p.fields ?? {};
    write(
      p.path,
      {
        id: id(),
        type: 'note',
        title: quote(p.title),
        status: 'library',
        created: `${ago(p.made)}T09:00:00Z`,
        updated: `${ago(p.changed ?? p.made)}T12:00:00Z`,
        tags: list(p.tags ?? []),
        ...(cover && { cover: String(cover) }),
        ...(p.kind !== 'note' && { kind: p.kind }),
        ...Object.fromEntries(Object.entries(fields).map(([k, v]) => [k, Array.isArray(v) ? list(v) : quote(v)])),
      },
      p.body,
    );
  }
  for (const [n, body] of Object.entries(DAYS)) {
    const day = ago(Number(n));
    write(`Daily/${day}`, { id: id(), type: 'note', title: quote(dayTitle(day)), status: 'library', created: `${day}T08:00:00Z`, updated: `${day}T20:00:00Z`, tags: '[]', kind: 'day' }, body);
  }
  mkdirSync(join(dir, '.cabinet'), { recursive: true });
  writeFileSync(join(dir, '.cabinet', 'layout.json'), JSON.stringify({ version: 1, pins: ['canvas:main', ...['paper-lantern', 'how-rooms-sound'].map((s) => `item:${idOf(s)}`)] }, null, 2));
}

/** The id a page of this library has, by its file name. */
export const idOf = (slug: string) => `01KZZZ0000000000000000${String(PAGES.findIndex((p) => p.path.endsWith(`/${slug}`)) + 1).padStart(4, '0')}`;

/** A temporary copy for a test. */
export function homeBaseLibrary(): { dir: string; cleanup: () => void } {
  const base = mkdtempSync(join(tmpdir(), 'cabinet-e2e-'));
  const dir = join(base, 'Cabinet');
  cpSync(join(ROOT, 'sample-library'), dir, { recursive: true });
  addHomeBase(dir);
  return { dir, cleanup: () => rmSync(base, { recursive: true, force: true }) };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const dir = process.argv[2] && resolve(process.argv[2]);
  if (!dir) throw new Error('Where should it go? node e2e/home-base.ts <folder>');
  if (existsSync(dir)) throw new Error(`${dir} is already there. Pick a new folder.`);
  cpSync(join(ROOT, 'sample-library'), dir, { recursive: true });
  addHomeBase(dir);
  console.log(`Made ${dir}`);
}
