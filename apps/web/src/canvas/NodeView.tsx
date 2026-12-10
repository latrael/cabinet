import { createContext, memo, useContext, type FocusEvent } from 'react';
import type { CanvasFileRef, CanvasNode } from '@cabinet/core/canvas';
import { nodeRenderer, rendererKind } from './nodes/index.tsx';

/** Stable callbacks for every node, so nodes can stay memoised. */
export interface NodeEvents {
  /** Keyboard focus reached a node: select it and bring it into view. */
  focus: (id: string) => void;
}

export const NodeEventsContext = createContext<NodeEvents>({ focus: () => {} });

interface Props {
  node: CanvasNode;
  item?: CanvasFileRef;
  selected: boolean;
  /** Part of the selection being dragged: follows the plane's `--drag-dx/--drag-dy`. */
  moving: boolean;
  /** Id of the element holding the keyboard instructions. */
  describedBy: string;
}

/**
 * The shell of one node: position and size in world units, the selection outline, focus and
 * accessible name. The pointer gestures are handled once, on the viewport, via `data-node-id`.
 * What is drawn inside comes from the renderer switch in ./nodes.
 */
export const NodeView = memo(function NodeView({ node, item, selected, moving, describedBy }: Props) {
  const events = useContext(NodeEventsContext);
  const renderer = nodeRenderer(node);
  const { Component } = renderer;
  const onFocus = (e: FocusEvent<HTMLDivElement>) => {
    if (e.target === e.currentTarget && e.currentTarget.matches(':focus-visible')) events.focus(node.id);
  };
  return (
    <div
      className="cv-node"
      data-node-id={node.id}
      data-kind={rendererKind(node)}
      data-chrome={renderer.chrome}
      data-selected={selected || undefined}
      data-moving={moving || undefined}
      data-missing={item?.missing || undefined}
      role="button"
      tabIndex={0}
      aria-roledescription="card"
      aria-label={renderer.label(node, item)}
      aria-pressed={selected}
      aria-describedby={describedBy}
      style={{ left: node.x, top: node.y, width: node.width, height: node.height }}
      onFocus={onFocus}
    >
      <Component node={node} item={item} selected={selected} />
    </div>
  );
});
