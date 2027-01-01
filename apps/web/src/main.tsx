import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createRootRoute, createRoute, createRouter, redirect, RouterProvider } from '@tanstack/react-router';
import './styles.css';
import { AppShell } from './components/AppShell.tsx';
import { HomePage } from './home/HomePage.tsx';
import { DayPage } from './days/DayPage.tsx';
import { TasksPage } from './tasks/TasksPage.tsx';
import { KindPage } from './kinds/KindPage.tsx';
import { FindPage } from './find/FindPage.tsx';
import { InboxPage } from './routes/Inbox.tsx';
import { LibraryPage } from './routes/LibraryPage.tsx';
import { ItemPage } from './routes/ItemPage.tsx';
import { ProfilePage } from './routes/Profile.tsx';
import { GraphPage } from './routes/GraphPage.tsx';
import { ChatPage } from './routes/Chat.tsx';
import { SettingsPage } from './routes/Settings.tsx';
import { SettingsCapturePage } from './routes/SettingsCapture.tsx';
import { QuickCapturePage } from './routes/QuickCapture.tsx';
import { NotesPage } from './notes/NotesPage.tsx';
import { CanvasesPage } from './routes/CanvasesPage.tsx';
import { CanvasPage } from './routes/CanvasPage.tsx';
import { installTheme } from './lib/theme.ts';
import { installPlatform } from './lib/platform.ts';

const rootRoute = createRootRoute({ component: AppShell, notFoundComponent: () => <p className="font-serif text-[18px]">Nothing in this drawer.</p> });
const str = (v: unknown) => (typeof v === 'string' && v ? v : undefined);
/** Search values that look like numbers or JSON arrive parsed; the search box wants what was typed. */
const text = (v: unknown) => (typeof v === 'string' ? v : v === undefined || v === null ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v));
const parent = () => rootRoute;
type KindSearch = { view?: string; sort?: string; where?: string; q?: string; tag?: string };
/** `view`: the day, its week or its month. */
const daySearch = (s: Record<string, unknown>): { view?: 'week' | 'month' } => (s.view === 'week' || s.view === 'month' ? { view: s.view } : {});
type LibrarySearch = { type?: string; tag?: string; view?: string; sort?: string; q?: string; inbox?: string };
/** Old addresses (bookmarks, the Mac app menu) land on the page that replaced them. */
const moved = (path: string, to: '/' | '/library' | '/find', search?: (s: Record<string, unknown>) => Record<string, string | undefined>) =>
  createRoute({
    getParentRoute: parent,
    path,
    beforeLoad: ({ search: s }) => {
      throw redirect({ to, search: (search ? search(s as Record<string, unknown>) : {}) as never, replace: true });
    },
  });

/**
 * The notes workspace: the folder tree, tabs and the open note (`/notes/<id>`), or a folder's page
 * (`?folder=`). One page for all of them, so open notes stay as they are when you switch.
 * `new` starts a note (the Mac app's New Note, from another page).
 */
const notesRoute = createRoute({
  getParentRoute: parent,
  path: '/notes',
  component: NotesPage,
  staticData: { fullBleed: true },
  validateSearch: (s: Record<string, unknown>): { folder?: string; new?: 1 } => ({ ...(str(s.folder) && { folder: str(s.folder) }), ...(s.new ? { new: 1 as const } : {}) }),
});

const routeTree = rootRoute.addChildren([
  createRoute({ getParentRoute: parent, path: '/', component: HomePage, staticData: { bare: true } }),
  createRoute({ getParentRoute: parent, path: '/today', component: DayPage, staticData: { fullBleed: true }, validateSearch: daySearch }),
  createRoute({ getParentRoute: parent, path: '/day/$date', component: DayPage, staticData: { fullBleed: true }, validateSearch: daySearch }),
  createRoute({
    getParentRoute: parent,
    path: '/tasks',
    component: TasksPage,
    staticData: { fullBleed: true },
    // `new`: the cursor starts in the field for a new task.
    validateSearch: (s: Record<string, unknown>): { new?: 1; view?: string; q?: string } => ({ ...(s.new ? { new: 1 as const } : {}), ...(str(s.view) && { view: str(s.view) }), ...(str(s.q) && { q: str(s.q) }) }),
  }),
  // A kind's own list. What it is filtered and sorted by is in the address, so a tab remembers it and a link can say it.
  createRoute({
    getParentRoute: parent,
    path: '/k/$kind',
    component: KindPage,
    staticData: { fullBleed: true },
    validateSearch: (s: Record<string, unknown>): KindSearch => Object.fromEntries((['view', 'sort', 'where', 'q', 'tag'] as const).flatMap((k) => (str(s[k]) ? [[k, str(s[k])]] : []))),
  }),
  createRoute({ getParentRoute: parent, path: '/find', component: FindPage, staticData: { fullBleed: true }, validateSearch: (s: Record<string, unknown>): { q: string } => ({ q: text(s.q) }) }),
  createRoute({ getParentRoute: parent, path: '/inbox', component: InboxPage }),
  createRoute({
    getParentRoute: parent,
    path: '/library',
    component: LibraryPage,
    validateSearch: (s: Record<string, unknown>): LibrarySearch => ({ type: str(s.type), tag: str(s.tag), view: str(s.view), sort: str(s.sort), q: str(s.q), inbox: str(s.inbox) }),
  }),
  createRoute({ getParentRoute: parent, path: '/item/$id', component: ItemPage, staticData: { fullBleed: true }, validateSearch: (s: Record<string, unknown>) => ({ edit: s.edit ? 1 : undefined }) }),
  notesRoute.addChildren([createRoute({ getParentRoute: () => notesRoute, path: '$id' })]),
  createRoute({ getParentRoute: parent, path: '/canvases', component: CanvasesPage }),
  createRoute({
    getParentRoute: parent,
    path: '/canvases/$slug',
    component: CanvasPage,
    staticData: { fullBleed: true },
    // `item`: select that item's cards and bring them into view on open (from an item page's "On canvases").
    validateSearch: (s: Record<string, unknown>): { item?: string } => (str(s.item) ? { item: str(s.item) } : {}),
  }),
  createRoute({ getParentRoute: parent, path: '/profile', component: ProfilePage }),
  createRoute({
    getParentRoute: parent,
    path: '/graph',
    component: GraphPage,
    staticData: { fullBleed: true },
    validateSearch: (s: Record<string, unknown>) => ({ focus: str(s.focus), depth: s.depth ? Number(s.depth) : undefined }),
  }),
  createRoute({ getParentRoute: parent, path: '/chat', component: ChatPage, validateSearch: (s: Record<string, unknown>) => ({ id: str(s.id) }) }),
  createRoute({ getParentRoute: parent, path: '/settings', component: SettingsPage }),
  createRoute({ getParentRoute: parent, path: '/settings/capture', component: SettingsCapturePage }),
  // The bookmarklet's popup (Settings → Capture).
  createRoute({ getParentRoute: parent, path: '/capture', component: QuickCapturePage, staticData: { fullBleed: true } }),
  moved('/search', '/find', (s) => ({ q: text(s.q) })),
  moved('/projects', '/library'),
  moved('/collections', '/library'),
  moved('/collections/$name', '/library'),
]);

const router = createRouter({ routeTree, defaultPreload: 'intent', scrollRestoration: true, scrollToTopSelectors: ['.sh-scroll'] });

declare module '@tanstack/react-router' {
  interface Register {
    router: typeof router;
  }
}

installTheme();
installPlatform({ navigate: (to) => void router.navigate({ to }) });

const queryClient = new QueryClient({
  defaultOptions: { queries: { staleTime: 5_000, refetchOnWindowFocus: false, retry: 1 } },
});

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  </StrictMode>,
);
