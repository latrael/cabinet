import { useMemo } from 'react';
import { useNavigate } from '@tanstack/react-router';
import { useQueryClient } from '@tanstack/react-query';
import { isAttachmentTarget } from '@cabinet/core/links';
import { folderFromTarget, folderName, isFolderTarget, parentFolder, TEMPLATES_FOLDER } from '@cabinet/core/notes';
import { api, fileUrl, type ItemDetail, type ItemSummary } from '../lib/api.ts';
import { toast } from '../lib/store.ts';
import { createFolder, createNote, deleteFolder, moveNote, notesKeys, renameFolder } from './api.ts';
import { closeTabs, getTabs, markNew, moveFolderTabs, noteKey, openInNewTab, setTabs, tabFolder, tabNote } from './tabs.ts';
import { fillTemplate, STARTERS } from './templates.ts';

const problem = (e: unknown) => toast((e as Error).message, { tone: 'error', ms: 6000 });

/** Everything the tree, the tabs, the menus and the links in a note can do. */
export function useNoteActions() {
  const navigate = useNavigate();
  const qc = useQueryClient();
  return useMemo(() => {
    const refresh = () => qc.invalidateQueries({ queryKey: notesKeys.tree });

    const openNote = (id: string, opts: { newTab?: boolean; heading?: string } = {}) => {
      if (opts.newTab) openInNewTab();
      void navigate({ to: '/notes/$id', params: { id }, hash: opts.heading ? encodeURIComponent(opts.heading) : undefined });
    };
    const openFolder = (folder: string, opts: { newTab?: boolean } = {}) => {
      if (opts.newTab) openInNewTab();
      void navigate({ to: '/notes', search: folder ? { folder } : {} });
    };
    /** Go to whatever tab is current now, after tabs were closed or renamed. */
    const goToActive = () => {
      const { active } = getTabs();
      const id = active && tabNote(active);
      const folder = active && tabFolder(active);
      if (id) void navigate({ to: '/notes/$id', params: { id }, replace: true });
      else void navigate({ to: '/notes', search: folder ? { folder } : {}, replace: true });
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
      removeFolder: async (path: string, notes: number) => {
        const what = notes ? `“${folderName(path)}” and the ${notes === 1 ? 'note' : `${notes} notes`} in it` : `the empty folder “${folderName(path)}”`;
        if (!confirm(`Delete ${what}? Git history keeps a copy.`)) return;
        try {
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
      removeNote: async (id: string, title: string) => {
        if (!confirm(`Delete “${title}”? Git history keeps a copy.`)) return;
        try {
          await api(`/api/items/${id}`, { method: 'DELETE' });
          const wasActive = getTabs().active;
          setTabs(closeTabs(getTabs(), (k) => k === noteKey(id)));
          await refresh();
          toast(`Deleted “${title}”`);
          if (getTabs().active !== wasActive) goToActive();
        } catch (e) {
          problem(e);
        }
      },

      /** Open what a `[[link]]` points at. A note that does not exist yet is created in `folder`. */
      follow: async (target: string, opts: { newTab?: boolean; heading?: string; folder?: string } = {}) => {
        if (isAttachmentTarget(target)) return void window.open(fileUrl(target), '_blank', 'noopener');
        if (isFolderTarget(target)) return openFolder(folderFromTarget(target), opts);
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
  }, [navigate, qc]);
}

export type NoteActions = ReturnType<typeof useNoteActions>;
