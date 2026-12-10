// Canvas fixtures for the card tests (#34): one card of every kind and state from the sample
// library, laid out like mockup 06, plus a canvas written by "another tool".

import type { CanvasDocument } from '../../packages/core/src/canvas.ts';

/** Mockup 06: library cards of each type, free text, a group, a missing item, colours. */
export function cardsCanvasDoc(): CanvasDocument {
  return {
    nodes: [
      { id: 'g-lighting', type: 'group', label: 'Lighting', x: 0, y: 360, width: 256, height: 200 },
      { id: 'c-article', type: 'file', file: 'sources/japanese-listening-rooms.md', x: 0, y: 0, width: 250, height: 150 },
      { id: 'c-image', type: 'file', file: 'sources/paper-lamp-photo.md', x: 296, y: 0, width: 240, height: 232 },
      { id: 'c-link', type: 'file', file: 'sources/bulb-colour-temperature.md', x: 584, y: 0, width: 250, height: 130 },
      { id: 't-free', type: 'text', text: 'Quiet, or just calm?', cabinetStyle: 'plain', x: 880, y: 8, width: 320, height: 48 },
      { id: 't-card', type: 'text', text: '## Next\n\n- *warm* light\n- see [[japanese-listening-rooms]]', x: 880, y: 104, width: 260, height: 152 },
      { id: 'c-selected', type: 'file', file: 'sources/bulb-colour-temperature.md', x: 296, y: 376, width: 250, height: 130 },
      { id: 'c-missing', type: 'file', file: 'notes/old-idea.md', x: 584, y: 376, width: 250, height: 136 },
      { id: 'c-note', type: 'file', file: 'notes/what-makes-a-room-calm.md', x: 880, y: 376, width: 250, height: 136, color: '4' },
      { id: 'c-pdf', type: 'file', file: 'sources/room-acoustics-primer.md', x: 0, y: 640, width: 250, height: 150, color: '1' },
      { id: 'c-video', type: 'file', file: 'sources/how-a-record-is-cut.md', x: 296, y: 640, width: 250, height: 150, color: '#ff8800' },
      { id: 'c-quote', type: 'file', file: 'sources/morris-useful-beautiful.md', x: 584, y: 640, width: 250, height: 150 },
      { id: 'c-text', type: 'file', file: 'sources/record-fair-notes.md', x: 880, y: 640, width: 250, height: 150 },
    ],
    edges: [{ id: 'e-1', fromNode: 'c-article', toNode: 'c-missing', label: 'Leads to' }],
  };
}

/**
 * A canvas as another tool (Obsidian, Knovum) writes it: only standard JSON Canvas, plus one
 * node type from a newer spec and extra properties that must survive a save.
 */
export function foreignCanvasDoc(): CanvasDocument {
  return {
    nodes: [
      { id: 'f-group', type: 'group', label: 'From Obsidian', x: -40, y: -60, width: 760, height: 360, color: '5' },
      { id: 'f-text', type: 'text', text: '# Heading\n\nSome **bold** and _italic_ text.', x: 0, y: 0, width: 260, height: 180, color: '2' },
      { id: 'f-link', type: 'link', url: 'https://example.com/articles/quiet-rooms', x: 300, y: 0, width: 250, height: 130 },
      { id: 'f-file', type: 'file', file: 'attachments/2026/06/01hy-paper-lamp.png', x: 300, y: 160, width: 240, height: 100 },
      { id: 'f-shape', type: 'shape', shape: 'ellipse', text: 'A shape from a newer tool', x: 580, y: 0, width: 200, height: 120, extra: { kept: [1, 2, 3] } },
    ],
    edges: [{ id: 'f-e', fromNode: 'f-text', toNode: 'f-link', color: '#3366ff' }],
  };
}
