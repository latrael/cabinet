import {
  addEntry,
  addSection,
  boardPositions,
  findEntry,
  materialRefs,
  moveEntry,
  parseBoardNotes,
  parseProject,
  renameSection,
  setBoardNote,
  writeMaterial,
} from '@cabinet/core/project';
import type { BoardPoint, Item, ProjectBoardPositions } from '@cabinet/core/types';

export const CARD_WIDTH = 214;
export const CARD_HEIGHT = 144;
export const PILE_WIDTH = CARD_WIDTH + 32;
const FIRST_CARD = 50;
const CARD_STEP = CARD_HEIGHT + 12;
const PILE_GAP = 24;

export function getPosition(positions: Record<string, BoardPoint> | undefined, key: string): BoardPoint | undefined {
  return positions && Object.hasOwn(positions, key) ? positions[key] : undefined;
}

export function boardLayout(item: Item) {
  const positions = boardPositions(item.frontmatter.board);
  const initialized = !!(positions.cards || positions.piles);
  const material = parseProject(item.body).material;
  const seen = new Set<string>();
  const entries = materialRefs(material).filter((entry) => {
    const target = entry.target.toLowerCase();
    if (seen.has(target)) return false;
    seen.add(target);
    return true;
  });
  const sectionNames = [...new Set(material.map((s) => s.name))];
  if (!sectionNames.length) sectionNames.push('');
  const placed = entries.filter((entry) => !initialized || getPosition(positions.cards, entry.target));
  const unplaced = initialized ? entries.filter((entry) => !getPosition(positions.cards, entry.target)) : [];
  const bySection = new Map<string, typeof placed>();
  for (const entry of placed) {
    const group = bySection.get(entry.section) ?? [];
    group.push(entry);
    bySection.set(entry.section, group);
  }
  const piles: Array<{ name: string; point: BoardPoint; height: number }> = [];
  const cards: Array<(typeof entries)[number] & { point: BoardPoint }> = [];
  let rowTop = PILE_GAP;
  for (const [i, name] of sectionNames.entries()) {
    if (i > 0 && i % 3 === 0) rowTop += Math.max(...piles.slice(-3).map((p) => p.height)) + PILE_GAP;
    const point: BoardPoint = getPosition(positions.piles, name) ?? [PILE_GAP + (i % 3) * (PILE_WIDTH + PILE_GAP), rowTop];
    const contents = bySection.get(name) ?? [];
    const height = FIRST_CARD + Math.max(1, contents.length) * CARD_STEP + 4;
    piles.push({ name, point, height });
    for (const [j, entry] of contents.entries()) {
      cards.push({ ...entry, point: getPosition(positions.cards, entry.target) ?? [point[0] + 16, point[1] + FIRST_CARD + j * CARD_STEP] });
    }
  }
  const notes = parseBoardNotes(item.body).map((note, i) => {
    const point: BoardPoint = getPosition(positions.stickies, note.id) ?? [PILE_GAP + i * (CARD_WIDTH + 12), -CARD_HEIGHT - PILE_GAP];
    return { ...note, point };
  });
  return { positions, initialized, piles, cards, unplaced, notes };
}

export type BoardLayout = ReturnType<typeof boardLayout>;

export type BoardChange =
  | { kind: 'initialize' }
  | { kind: 'move-card'; target: string; point: BoardPoint; section?: string }
  | { kind: 'add-card'; target: string; point: BoardPoint; section?: string }
  | { kind: 'move-pile'; name: string; point: BoardPoint }
  | { kind: 'add-pile'; name: string; point: BoardPoint }
  | { kind: 'rename-pile'; name: string; next: string }
  | { kind: 'save-note'; id: string; text: string; point?: BoardPoint }
  | { kind: 'move-note'; id: string; point: BoardPoint }
  | { kind: 'delete-note'; id: string };

function withPoint(board: ProjectBoardPositions, group: 'cards' | 'piles' | 'stickies', key: string, point?: BoardPoint) {
  const positions = { ...board[group] };
  if (point) return { ...board, [group]: { ...positions, [key]: point } };
  delete positions[key];
  return { ...board, [group]: positions };
}

/** Reapply only the affected positions and material lines to the latest item. */
export function applyBoardChange(item: Item, change: BoardChange): Item {
  let body = item.body;
  const originalBoard = item.frontmatter.board;
  let board = boardPositions(originalBoard);
  switch (change.kind) {
    case 'initialize': {
      const layout = boardLayout(item);
      if (layout.initialized) return item;
      board = {
        ...board,
        cards: Object.fromEntries(layout.cards.map((card) => [card.target, card.point])),
        piles: Object.fromEntries(layout.piles.map((pile) => [pile.name, pile.point])),
      };
      break;
    }
    case 'move-card':
    case 'add-card': {
      const { material } = parseProject(body);
      const current = findEntry(material, change.target);
      const section = material.some((s) => s.name === change.section) ? change.section : undefined;
      if (change.kind === 'move-card' && !current) return item;
      if (!current) body = writeMaterial(body, addEntry(material, change.target, { section }));
      else if (section !== undefined && material[current.section].name !== section) {
        body = writeMaterial(body, moveEntry(material, change.target, section, Number.MAX_SAFE_INTEGER));
      }
      board = withPoint(board, 'cards', change.target, change.point);
      break;
    }
    case 'add-pile':
    case 'rename-pile': {
      const { material } = parseProject(body);
      const name = change.kind === 'add-pile' ? change.name : change.next;
      if (!name || material.some((s) => s.name.toLowerCase() === name.toLowerCase() && (change.kind === 'add-pile' || s.name !== change.name))) return item;
      if (change.kind === 'add-pile') {
        body = writeMaterial(body, addSection(material, name));
        board = withPoint(board, 'piles', name, change.point);
      } else {
        if (!material.some((s) => s.name === change.name) || change.name === name) return item;
        body = writeMaterial(body, renameSection(material, change.name, name));
        const point = getPosition(board.piles, change.name);
        if (point) board = withPoint(withPoint(board, 'piles', change.name), 'piles', name, point);
      }
      break;
    }
    case 'move-pile': {
      const layout = boardLayout(item);
      const pile = layout.piles.find((p) => p.name === change.name);
      if (!pile) return item;
      const dx = change.point[0] - pile.point[0];
      const dy = change.point[1] - pile.point[1];
      const moved = layout.cards.filter((card) => card.section === change.name);
      board = withPoint(board, 'piles', change.name, change.point);
      board.cards = { ...board.cards, ...Object.fromEntries(moved.map((card) => [card.target, [card.point[0] + dx, card.point[1] + dy]])) };
      break;
    }
    case 'save-note':
      body = setBoardNote(body, change.id, change.text);
      if (change.point) board = withPoint(board, 'stickies', change.id, change.point);
      break;
    case 'move-note':
      if (!parseBoardNotes(body).some((note) => note.id === change.id)) return item;
      board = withPoint(board, 'stickies', change.id, change.point);
      break;
    case 'delete-note':
      body = setBoardNote(body, change.id, null);
      if (body === item.body) return item;
      board = withPoint(board, 'stickies', change.id);
      break;
  }
  return { ...item, body, frontmatter: { ...item.frontmatter, board } };
}

export function pileAt(layout: BoardLayout, [x, y]: BoardPoint) {
  return layout.piles.findLast(({ point: [px, py], height }) => x >= px && x <= px + PILE_WIDTH && y >= py && y <= py + height)?.name;
}
