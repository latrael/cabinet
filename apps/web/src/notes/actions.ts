import { useMemo } from 'react';
import { useNavigate, useRouter } from '@tanstack/react-router';
import { useQueryClient } from '@tanstack/react-query';
import { isDay } from '@cabinet/core/days';
import { isAttachmentTarget } from '@cabinet/core/links';
import { folderFromTarget, folderName, isFolderTarget, parentFolder, TEMPLATES_FOLDER } from '@cabinet/core/notes';
import { api, fileUrl, type ItemDetail, type ItemSummary } from '../lib/api.ts';
import { activeHref, useGo } from '../lib/go.tsx';
import { toast } from '../lib/store.ts';
import { createFolder, createNote, deleteFolder, folderQuery, type FolderDetail, moveNote, notesKeys, renameFolder } from './api.ts';
import { forgetDrafts, readDrafts, sameText } from './drafts.ts';
import { closeTabs, getTabs, markNew, moveFolderTabs, noteKey, openInNewTab, replaceTab, setTabs, tabFolder } from '../shell/tabs.ts';
import { fillTemplate, STARTERS } from './templates.ts';
import { withFolders } from './with-folders.ts';

const problem = (e: unknown) => toast((e as Error).message, { tone: 'error', ms: 6000 });

/** What deleting a folder takes with it, in words. */
export function folderAndContents(name: string, contents: FolderDetail['contents']): string {
  const { notes = 0, archived = 0, files = 0 } = contents ?? {};
  const hidden = !archived ? '' : archived === notes ? (notes === 1 ? ' (archived)' : ' (all archived)') : ` (${archived} archived)`;
  const parts = [notes && (notes === 1 ? 'the note' : `the ${notes} notes`) + ` in it${hidden}`, files && (files === 1 ? 'one other file' : `${files} other files`)].filter(Boolean);
  if (!parts.length) return `the empty folder “${name}”`;
  return parts.length === 1 ? `“${name}” and ${parts[0]}` : `“${name}”, ${parts.join(' and ')}`;
}

/** Everything the folders, the menus and the links in a note can do. `folders`: notes open with the folders next to them. */
export function useNoteActions({ folders = false }: { folders?: boolean } = {}) {
  const navigate = useNavigate();
  const router = useRouter();
  const qc = useQueryClient();
  const go = useGo();
  return useMemo(() => {
    const refresh = () => qc.invalidateQueries({ queryKey: notesKeys.tree });

    const openNote = (id: string, opts: { newTab?: boolean; heading?: string } = {}) => {
      if (opts.newTab) openInNewTab();
      if (folders) withFolders(id, true);
      // Kept with the visit as well, so going back to it shows it the same way.
      void navigate({ to: '/notes/$id', params: { id }, hash: opts.heading ? encodeURIComponent(opts.heading) : undefined, state: { cabinetFolders: folders || undefined } as never });
    };
    const openFolder = (folder: string, opts: { newTab?: boolean } = {}) => {
      if (opts.newTab) openInNewTab();
      void navigate({ to: '/notes', search: folder ? { folder } : {} });
    };
    /** Go to whatever tab is current now, after tabs were closed or renamed. */
    const goToActive = () => {
      void router.navigate({ href: activeHref(), replace: true });
    };
    const openItem = (item: Pick<ItemSummary, 'id' | 'type'>, opts: { newTab?: boolean; heading?: string } = {}) => {
      if (item.type === 'note') openNote(item.id, opts);
      else void navigate({ to: '/item/$id', params: { id: item.id } });
    };

    const newNote = async (opts: { folder?: string; title?: string; body?: string; newTab?: boolean } = {}) => {
      try {
        const d = await createNote({ title: opts.title, folder: opts.folder, body: opts.body });
        markNew(d.item.id);
        void refresh();
        openNote(d.item.id, { newTab: opts.newTab ?? true });
      } catch (e) {
        problem(e);
      }
    };

    return {
      openNote,
      openFolder,
      openItem,
      goToActive,
      newNote,

      newFromTemplate: async (templateId: string, folder: string) => {
        try {
          const t = await api<ItemDetail>(`/api/items/${templateId}`);
          await newNote({ folder, title: 'Untitled', body: fillTemplate(t.item.body, t.item.title) });
        } catch (e) {
          problem(e);
        }
      },
      addStarterTemplates: async () => {
        try {
          for (const t of STARTERS) await createNote({ ...t, folder: TEMPLATES_FOLDER });
          await refresh();
          toast('Added three templates to the Templates folder. Edit them however you like.', { tone: 'ok' });
        } catch (e) {
          problem(e);
        }
      },
      saveAsTemplate: async (title: string, body: string) => {
        try {
          const d = await createNote({ title, body, folder: TEMPLATES_FOLDER });
          await refresh();
          toast('Saved to Templates', { tone: 'ok', action: { label: 'Open', run: () => openNote(d.item.id, { newTab: true }) } });
        } catch (e) {
          problem(e);
        }
      },

      newFolder: async (path: string): Promise<string | null> => {
        try {
          const r = await createFolder(path);
          await refresh();
          return r.path;
        } catch (e) {
          problem(e);
          return null;
        }
      },
      /** Rename or move a folder. Open tabs follow it. */
      changeFolder: async (from: string, to: string): Promise<boolean> => {
        if (from === to) return true;
        try {
          const r = await renameFolder(from, to);
          const wasActive = getTabs().active;
          setTabs(moveFolderTabs(getTabs(), from, r.path));
          await refresh();
          if (getTabs().active !== wasActive) goToActive();
          return true;
        } catch (e) {
          problem(e);
          return false;
        }
      },
      removeFolder: async (path: string) => {
        try {
          const { contents } = await qc.fetchQuery({ ...folderQuery(path), staleTime: 0 });
          if (!confirm(`Delete ${folderAndContents(folderName(path), contents)}? The library’s history keeps a copy.`)) return;
          await deleteFolder(path);
          const wasActive = getTabs().active;
          setTabs(closeTabs(getTabs(), (k) => tabFolder(k) === path || !!tabFolder(k)?.startsWith(path + '/')));
          await refresh();
          toast(`Deleted “${folderName(path)}”`);
          if (getTabs().active !== wasActive) goToActive();
        } catch (e) {
          problem(e);
        }
      },
      move: async (id: string, folder: string) => {
        try {
          await moveNote(id, folder);
          await refresh();
          void qc.invalidateQueries({ queryKey: ['item-edit', id] });
        } catch (e) {
          problem(e);
        }
      },
      renameNote: async (id: string, title: string) => {
        try {
          await api(`/api/items/${id}`, { method: 'PUT', json: { frontmatter: { title }, renameFile: true } });
          await refresh();
          void qc.invalidateQueries({ queryKey: ['item-edit', id] });
        } catch (e) {
          problem(e);
        }
      },
      /** True when it is gone, and false when you changed your mind or it couldn't be deleted. */
      removeNote: async (id: string, title: string): Promise<boolean> => {
        if (!confirm(`Delete “${title}”? The library’s history keeps a copy.`)) return false;
        try {
          await api(`/api/items/${id}`, { method: 'DELETE' });
          forgetDrafts(id);
          const wasActive = getTabs().active;
          setTabs(closeTabs(getTabs(), (k) => k === noteKey(id)));
          await refresh();
          toast(`Deleted “${title}”`);
          if (getTabs().active !== wasActive) goToActive();
          return true;
        } catch (e) {
          problem(e);
          return false;
        }
      },

      /** Text whose note was deleted somewhere else becomes a note again. */
      rescue: async (id: string, note: { title: string; body: string; folder?: string; tags?: string[] }) => {
        try {
          const d = await createNote(note);
          // Another browser tab may have left something else.
          for (const x of readDrafts(id)) if (!sameText(x.text, note.body)) await createNote({ ...note, title: `${x.title} (another copy)`, body: x.text });
          forgetDrafts(id);
          setTabs(replaceTab(getTabs(), noteKey(id), noteKey(d.item.id)));
          void refresh();
          void navigate({ to: '/notes/$id', params: { id: d.item.id }, replace: true });
        } catch (e) {
          problem(e);
        }
      },
      /** Close a note that is gone, along with what was typed in it. */
      discard: (id: string, text = '') => {
        forgetDrafts(id, text);
        setTabs(closeTabs(getTabs(), (k) => k === noteKey(id)));
        goToActive();
      },

      /** Open what a `[[link]]` points at. A note that does not exist yet is created in `folder`. */
      follow: async (target: string, opts: { newTab?: boolean; heading?: string; folder?: string } = {}) => {
        if (isAttachmentTarget(target)) return void window.open(fileUrl(target), '_blank', 'noopener');
        if (isFolderTarget(target)) return openFolder(folderFromTarget(target), opts);
        // A day can be linked before it has a note.
        if (isDay(target)) return go(`day:${target}`, opts.newTab ? 'tab' : undefined, { heading: opts.heading });
        try {
          const { item } = await api<{ item: ItemSummary | null }>(`/api/resolve?ref=${encodeURIComponent(target)}`);
          if (item) openItem(item, opts);
          // `[[Econ/Week 1/Elasticity]]` names the folder as well.
          else await newNote({ title: folderName(target), folder: parentFolder(target) || opts.folder, newTab: opts.newTab ?? false });
        } catch (e) {
          problem(e);
        }
      },
    };
  }, [folders, go, navigate, qc, router]);
}

export type NoteActions = ReturnType<typeof useNoteActions>;
