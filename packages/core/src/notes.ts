// Note folders: real directories under `notes/`. Pure module (no Node imports), shared with the web app.

export const NOTES_ROOT = 'notes';
/** Notes in this folder are offered as templates. */
export const TEMPLATES_FOLDER = 'Templates';

/** Directory names the library never indexes: a folder with one of these names would hide its notes. */
const RESERVED = new Set(['attachments', 'node_modules']);

/** One folder name, made safe for every file system and for `[[links]]`. Throws when nothing usable is left. */
export function cleanFolderName(name: string): string {
  const clean = name
    .normalize('NFC')
    .replace(/[\u0000-\u001f\\/:*?"<>|#^[\]]+/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/^[.\s]+|[.\s]+$/g, '')
    .slice(0, 80)
    .trim();
  if (!clean) throw new Error('Give the folder a name');
  if (RESERVED.has(clean.toLowerCase())) throw new Error(`“${clean}” is a reserved name. Pick another one.`);
  return clean;
}

/** A folder path relative to `notes/`, `''` for the top level. `..` and hidden folders cannot get through. */
export function cleanFolderPath(path: string | undefined | null): string {
  return (path ?? '')
    .split('/')
    .filter((s) => s.trim())
    .map(cleanFolderName)
    .join('/');
}

/** The folder of an item file: `notes/Econ/Week 1/x.md` is in `Econ/Week 1`. */
export function folderOfPath(itemPath: string): string {
  const parts = itemPath.split('/');
  return parts[0] === NOTES_ROOT ? parts.slice(1, -1).join('/') : '';
}

export function folderName(path: string): string {
  return path.slice(path.lastIndexOf('/') + 1);
}

export function parentFolder(path: string): string {
  return path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '';
}

/** Whether `path` is `folder` or inside it. */
export function isInFolder(path: string, folder: string): boolean {
  return folder === '' || path === folder || path.startsWith(folder + '/');
}

// ------------------------------------------------------------ folder links: [[Econ/Week 1/]]

/** A wikilink to a folder ends with a slash. */
export function isFolderTarget(target: string): boolean {
  return target.trim().endsWith('/');
}

export function folderFromTarget(target: string): string {
  return target.trim().replace(/^\/+|\/+$/g, '');
}

/** Index key of a folder link. The prefix keeps it apart from item keys. */
export function folderKey(path: string): string {
  return 'folder:' + folderFromTarget(path).normalize('NFKC').toLowerCase().replace(/\s+/g, ' ');
}

export interface NoteEntry {
  id: string;
  slug: string;
  title: string;
  /** Relative to `notes/`, `''` at the top level. */
  folder: string;
  updated: string;
  created: string;
  /** Its own kind, when it has one. */
  kind?: string;
}

export interface NotesTree {
  folders: string[];
  notes: NoteEntry[];
}

/** Case-insensitive, and `Week 2` before `Week 10`. */
export function compareNames(a: string, b: string): number {
  return a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' }) || a.localeCompare(b);
}
