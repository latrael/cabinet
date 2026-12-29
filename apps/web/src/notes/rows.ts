import { compareNames, folderName, isInFolder, parentFolder, type NoteEntry, type NotesTree } from '@cabinet/core/notes';

export type TreeRow = { kind: 'folder'; path: string; name: string; depth: number; open: boolean; notes: number } | { kind: 'note'; note: NoteEntry; depth: number };

/** The tree as it is drawn, top to bottom: folders before notes, closed folders without their contents. */
export function treeRows(tree: NotesTree, open: (folder: string) => boolean): TreeRow[] {
  const folders = new Map<string, string[]>();
  for (const f of tree.folders) folders.set(parentFolder(f), [...(folders.get(parentFolder(f)) ?? []), f]);
  const notes = new Map<string, NoteEntry[]>();
  for (const n of tree.notes) notes.set(n.folder, [...(notes.get(n.folder) ?? []), n]);
  const out: TreeRow[] = [];
  const walk = (parent: string, depth: number) => {
    for (const path of (folders.get(parent) ?? []).sort(compareNames)) {
      const isOpen = open(path);
      out.push({ kind: 'folder', path, name: folderName(path), depth, open: isOpen, notes: notesIn(tree, path) });
      if (isOpen) walk(path, depth + 1);
    }
    for (const note of (notes.get(parent) ?? []).sort((a, b) => compareNames(a.title, b.title))) out.push({ kind: 'note', note, depth });
  };
  walk('', 0);
  return out;
}

/** How many notes a folder holds, with its subfolders. */
export function notesIn(tree: NotesTree, folder: string): number {
  return tree.notes.filter((n) => n.folder && isInFolder(n.folder, folder)).length;
}

/** `Econ/Week 1` is inside `Econ` and `Econ/Week 1`. */
export function ancestors(folder: string): string[] {
  const parts = folder.split('/').filter(Boolean);
  return parts.map((_, i) => parts.slice(0, i + 1).join('/'));
}
