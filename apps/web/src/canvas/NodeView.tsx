import { createContext, memo, useContext, type CSSProperties, type FocusEvent } from 'react';
import type { CanvasFileRef, CanvasNode } from '@cabinet/core/canvas';
import { resolveCanvasColor } from './colors.ts';
import { nodeRenderer, rendererKind } from './nodes/index.tsx';

/** Stable callbacks for every node, so nodes can stay memoised. */
export interface NodeEvents {
  /** Keyboard focus reached a node: select it and bring it into view. */
  focus: (id: string) => void;
  /**
   * Editing in place ended (Esc, Enter in a name, or focus left). `value` is the new text or
   * group name; `fitHeight` is the height the content needs, in world pixels.
   */
  finishEditing: (id: string, value: string, fitHeight?: number) => void;
  /** After an edit, the rendered Markdown needs `height` world pixels: grow the card in the same undo step. */
  fitText: (id: string, height: number) => void;
  /** An image card's picture loaded: its natural size and the height of the text under it. */
  imageLoaded: (id: string, natural: { width: number; height: number }, bodyHeight: number) => void;
  /** A `[[link]]` or URL in a text card was clicked. */
  followLink: (link: { id?: string; ref?: string; url?: string }) => void;
}

export const NodeEventsContext = createContext<NodeEvents>({
  focus: () => {},
  finishEditing: () => {},
  fitText: () => {},
  imageLoaded: () => {},
  followLink: () => {},
});

export function useNodeEvents() {
  return useContext(NodeEventsContext);
}

interface Props {
  node: CanvasNode;
  item?: CanvasFileRef;
  selected: boolean;
  /** Part of the selection being dragged: follows the plane's `--drag-dx/--drag-dy`. */
  moving: boolean;
  /** Being edited in place: the shell grows with its content. */
  editing?: boolean;
  /** Id of the element holding the keyboard instructions. */
  describedBy: string;
  /** This card's arrows in words, for screen readers (see `arrowDescriptions`). */
  arrows?: string;
}

/**
 * The shell of one node: position and size in world units, the selection outline, focus,
 * colour and accessible name. The pointer gestures are handled once, on the viewport, via
 * `data-node-id`. What is drawn inside comes from the renderer switch in ./nodes.
 */
export const NodeView = memo(function NodeView({ node, item, selected, moving, editing, describedBy, arrows }: Props) {
  const events = useContext(NodeEventsContext);
  const renderer = nodeRenderer(node);
  const { Component } = renderer;
  const kind = rendererKind(node);
  const onFocus = (e: FocusEvent<HTMLDivElement>) => {
    if (e.target === e.currentTarget && e.currentTarget.matches(':focus-visible')) events.focus(node.id);
  };
  const color = resolveCanvasColor(node.color as string | undefined);
  const style: CSSProperties & Record<string, string | number | undefined> = { left: node.x, top: node.y, width: node.width, height: node.height };
  // While a text card is edited it grows with what is typed; the new height is saved when editing ends.
  if (editing && kind !== 'group') {
    style.height = 'auto';
    style.minHeight = node.height;
  }
  if (color) style['--node-color'] = color;
  const missing = !!item?.missing && !item.exists;
  const arrowsId = arrows ? `cv-arrows-${node.id.replace(/[^\w-]/g, '_')}` : undefined;
  return (
    <div
      // A text card is a yellow slip until it is given a colour.
      className={kind === 'text' && !color ? 'cv-node c-gold' : 'cv-node'}
      data-node-id={node.id}
      data-kind={kind}
      data-chrome={renderer.chrome}
      data-selected={selected || undefined}
      data-moving={moving || undefined}
      data-missing={missing || undefined}
      data-editing={editing || undefined}
      data-color={color ? (node.color as string) : undefined}
      role={editing ? 'group' : 'button'}
      tabIndex={editing ? -1 : 0}
      aria-roledescription="card"
      aria-label={renderer.label(node, item)}
      aria-pressed={editing ? undefined : selected}
      aria-describedby={arrowsId ? `${arrowsId} ${describedBy}` : describedBy}
      style={style}
      onFocus={onFocus}
    >
      <Component node={node} item={item} selected={selected} editing={editing} />
      {arrowsId && (
        <span id={arrowsId} hidden>
          {arrows}
        </span>
      )}
    </div>
  );
});
