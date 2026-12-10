// The node-renderer switch: which component draws each kind of canvas node, its accessible
// name, and what "Open" means for it. Add or replace renderers here (cards, #34).
//
// The shell around every node (position, selection outline, focus, pointer handling) lives
// in ../NodeView.tsx; renderers only draw the inside and never handle pointer events.

import type { ComponentType } from 'react';
import { isKnownCanvasNode, type CanvasFileRef, type CanvasNode } from '@cabinet/core/canvas';
import { fileUrl } from '../../lib/api.ts';
import { FileCard, fileCardLabel } from './FileCard.tsx';
import { GroupFrame, groupLabel } from './GroupFrame.tsx';
import { LinkCard, linkCardLabel } from './LinkCard.tsx';
import { TextCard, textCardLabel } from './TextCard.tsx';
import { UnknownCard, unknownCardLabel } from './UnknownCard.tsx';

export interface NodeRenderProps {
  node: CanvasNode;
  /** For `file` nodes: the library item (or a missing marker) from `CanvasDetail.items`. */
  item?: CanvasFileRef;
  selected: boolean;
  /** Being edited in place (text, free text, a group's name). Only text and group renderers use it. */
  editing?: boolean;
}

export interface NodeRenderer {
  Component: ComponentType<NodeRenderProps>;
  /** Accessible name of the node's focusable element, e.g. "Open Japanese listening rooms". */
  label: (node: CanvasNode, item?: CanvasFileRef) => string;
  /**
   * `card` nodes get the card surface (background, border, radius, shadow) from the shell;
   * `bare` nodes draw everything themselves (free text, group frames).
   */
  chrome: 'card' | 'bare';
}

const RENDERERS = {
  file: { Component: FileCard, label: fileCardLabel, chrome: 'card' },
  link: { Component: LinkCard, label: linkCardLabel, chrome: 'card' },
  text: { Component: TextCard, label: textCardLabel, chrome: 'card' },
  plain: { Component: TextCard, label: textCardLabel, chrome: 'bare' },
  group: { Component: GroupFrame, label: groupLabel, chrome: 'bare' },
  unknown: { Component: UnknownCard, label: unknownCardLabel, chrome: 'card' },
} satisfies Record<string, NodeRenderer>;

export type RendererKind = keyof typeof RENDERERS;

/** Which renderer a node uses. Unknown types (other tools, newer spec) get a plain card. */
export function rendererKind(node: CanvasNode): RendererKind {
  if (!isKnownCanvasNode(node)) return 'unknown';
  if (node.type === 'text' && node.cabinetStyle === 'plain') return 'plain';
  return node.type;
}

export function nodeRenderer(node: CanvasNode): NodeRenderer {
  return RENDERERS[rendererKind(node)];
}

/** Text cards, free text and group names are edited in place (double-click or Enter) instead of opened. */
export function isEditable(node: CanvasNode): boolean {
  return isKnownCanvasNode(node) && (node.type === 'text' || node.type === 'group');
}

/** Groups are drawn on the back layer, under the arrows; everything else on top. */
export function isBackLayer(node: CanvasNode): boolean {
  return isKnownCanvasNode(node) && node.type === 'group';
}

export type OpenTarget = { kind: 'item'; id: string; title: string } | { kind: 'url'; url: string } | null;

/** What Enter, double-click and the selection bar's Open do for a node. */
export function openTarget(node: CanvasNode, item?: CanvasFileRef): OpenTarget {
  if (!isKnownCanvasNode(node)) return null;
  if (node.type === 'file' && item && !item.missing) return { kind: 'item', id: item.id, title: item.title };
  // A plain file in the library folder (e.g. an image Obsidian placed): open the file itself.
  if (node.type === 'file' && item?.missing && item.exists) return { kind: 'url', url: fileUrl(item.path) };
  if (node.type === 'link' && /^https?:\/\//i.test(node.url)) return { kind: 'url', url: node.url };
  return null;
}
