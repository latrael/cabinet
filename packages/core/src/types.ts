// Shared types. This module is pure (no Node imports) so the web app can use it.
import type { FieldValue } from './kinds.ts';

export const SOURCE_KINDS = ['article', 'link', 'quote', 'text', 'video', 'image', 'pdf', 'audio'] as const;
export type SourceKind = (typeof SOURCE_KINDS)[number];

export const ITEM_TYPES = ['note', ...SOURCE_KINDS, 'project', 'collection'] as const;
export type ItemType = (typeof ITEM_TYPES)[number];

export const STATUSES = ['inbox', 'library', 'archived'] as const;
export type Status = (typeof STATUSES)[number];

export const PROJECT_STATUSES = ['active', 'paused', 'done'] as const;
export type ProjectStatus = (typeof PROJECT_STATUSES)[number];

export const PROJECT_KINDS = ['hobby', 'learning', 'writing', 'build'] as const;
export type ProjectKind = (typeof PROJECT_KINDS)[number];

export type Extraction = 'ok' | 'failed' | 'manual' | 'pending';

export interface SourceInfo {
  url?: string;
  author?: string;
  site?: string;
  published?: string;
}

export type BoardPoint = [x: number, y: number];

export interface ProjectBoardPositions {
  cards?: Record<string, BoardPoint>;
  piles?: Record<string, BoardPoint>;
  stickies?: Record<string, BoardPoint>;
  [key: string]: unknown;
}

/** Frontmatter as stored on disk. Unknown keys are preserved untouched. */
export interface Frontmatter {
  id: string;
  type: ItemType;
  title: string;
  created: string;
  updated: string;
  status?: Status;
  why?: string;
  tags?: string[];
  collections?: string[];
  aliases?: string[];
  source?: SourceInfo;
  captured_via?: string;
  attachment?: string;
  cover?: string;
  extraction?: Extraction;
  page_count?: number;
  /** Two or three sentences Cabinet wrote (or you edited) about the item. */
  summary?: string;
  /** Cabinet's guess at what this is: idea, link, video, reference, quote or thought. */
  category?: string;
  duration_seconds?: number;
  // projects
  project_status?: ProjectStatus;
  /** A kind's id (see kinds.ts). Projects from older libraries have a `ProjectKind` here. */
  kind?: string;
  intent?: string;
  view?: 'cards' | 'list' | 'board' | 'graph';
  board?: ProjectBoardPositions;
  [key: string]: unknown;
}

/** Folder each type lives in. */
export function folderForType(type: ItemType): string {
  switch (type) {
    case 'note':
      return 'notes';
    case 'project':
      return 'projects';
    case 'collection':
      return 'collections';
    default:
      return 'sources';
  }
}

export function isSourceType(type: string): type is SourceKind {
  return (SOURCE_KINDS as readonly string[]).includes(type);
}

/** A parsed item as served by the API. */
export interface Item {
  id: string;
  path: string; // relative to library root, posix separators
  slug: string;
  type: ItemType;
  title: string;
  status: Status;
  created: string;
  updated: string;
  why?: string;
  tags: string[];
  collections: string[];
  frontmatter: Frontmatter;
  body: string; // full markdown body (everything after frontmatter)
  hash: string; // sha1 of the file bytes, used as the base hash for saves
}

export interface ItemSummary {
  id: string;
  path: string;
  slug: string;
  type: ItemType;
  title: string;
  status: Status;
  created: string;
  updated: string;
  why?: string;
  tags: string[];
  collections: string[];
  url?: string;
  site?: string;
  cover?: string;
  attachment?: string;
  excerpt?: string;
  extraction?: Extraction;
  projectStatus?: ProjectStatus;
  pageCount?: number;
  durationSeconds?: number;
  /** Where it came from: web, device, email, telegram, nabilcode, mcp:<agent>… */
  capturedVia?: string;
  /** Cabinet's guess: idea, link, video, reference, quote or thought. */
  category?: string;
  /** What `kind:` says: project, idea, person… Missing when the item doesn't say; see `kindOf` in kinds.ts. */
  kind?: string;
  /** The rest of the frontmatter that is plain data: stage, next, people… */
  fields?: Record<string, FieldValue>;
  /** Checkboxes in the owner's notes. */
  tasks?: { open: number; done: number };
}

/** A checkbox in a note, as the task list shows it. */
export interface Task {
  itemId: string;
  line: number;
  text: string;
  done: boolean;
  /** `2026-12-31`, or `2026-12`. */
  due?: string;
}

export type LinkKind = 'link' | 'embed' | 'material';

export interface LinkRef {
  sourceId: string;
  target: string; // raw target text inside [[ ]]
  targetId: string | null; // resolved id, null if unresolved
  kind: LinkKind;
  alias?: string;
  context?: string; // per-project context for material links
  section?: string; // project section for material links
}

export type MatchField = 'title' | 'note' | 'content' | 'tag' | 'pdf' | 'semantic';

export const MATCH_LABELS: Record<MatchField, string> = {
  title: 'title',
  note: 'note',
  content: 'content',
  tag: 'tag',
  pdf: 'PDF text',
  semantic: 'similar meaning',
};

export interface SearchHit {
  item: ItemSummary;
  score: number;
  field: MatchField;
  snippet: string; // contains «» around matched terms
}

export type Author = string; // 'you' | `agent:${string}` | 'telegram' | 'inbox-agent' | 'cli'

export interface LibraryEvent {
  /**
   * `canvas`: a canvas file changed; `data` is a `CanvasEventData` and `path` the canvas file.
   * `folders`: a note folder was added, renamed or removed.
   * `kinds`: the kinds or their fields changed. `layout`: Home or the pins changed. `finds`: something was found, kept or dismissed.
   */
  kind: 'created' | 'updated' | 'deleted' | 'renamed' | 'rebuilt' | 'suggestions' | 'digest' | 'job' | 'canvas' | 'profile' | 'folders' | 'kinds' | 'layout' | 'finds';
  id?: string;
  path?: string;
  oldPath?: string;
  origin: 'app' | 'disk';
  author?: Author;
  data?: unknown;
}
