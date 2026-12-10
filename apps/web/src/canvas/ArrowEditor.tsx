import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';
import { ArrowLeftRight, ArrowRight, Minus, Trash2, type LucideIcon } from 'lucide-react';
import type { CanvasEdge, CanvasNode } from '@cabinet/core/canvas';
import type { Camera } from '../lib/camera.ts';
import { ColorPicker } from './ColorPicker.tsx';
import { directionPatch, edgeDirection, labelSuggestions, type EdgeDirection } from './connect.ts';
import { nodeBox } from './doc-ops.ts';
import { edgeGeometry } from './edges.ts';
import type { Point } from './geometry.ts';
import type { CanvasStore } from './store.ts';
import type { ArrowController } from './useArrows.ts';
import { useSignal } from './useCanvas.ts';
import './arrows.css';

const GAP = 18;
const EDGE = 12;

const DIRECTIONS: Array<{ id: EdgeDirection; label: string; icon: LucideIcon }> = [
  { id: 'forward', label: 'One way', icon: ArrowRight },
  { id: 'both', label: 'Both ways', icon: ArrowLeftRight },
  { id: 'none', label: 'No arrowheads', icon: Minus },
];

interface Props {
  store: CanvasStore;
  edge: CanvasEdge;
  /** Every arrow on the canvas, for the label suggestions. */
  edges: readonly CanvasEdge[];
  /** The arrow's midpoint in viewport pixels. */
  anchor: Point;
  viewport: { width: number; height: number };
  /** Put the cursor in the label field on open. */
  autoFocus: boolean;
  onClose: () => void;
  announce: (message: string) => void;
}

/**
 * The arrow editor (mockup 05, step 3): label with suggestions, direction, colour and delete.
 * Opens under the arrow's midpoint. Enter, Esc or a click elsewhere keeps what was typed.
 * Each change is one undoable step.
 */
export function ArrowEditor({ store, edge, edges, anchor, viewport, autoFocus, onClose, announce }: Props) {
  const ref = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const [text, setText] = useState(typeof edge.label === 'string' ? edge.label : '');
  const [size, setSize] = useState({ width: 340, height: 200 });
  const listId = useId();
  const textRef = useRef(text);
  textRef.current = text;

  const saveLabel = (value = textRef.current) => {
    const next = value.trim();
    const current = typeof edge.label === 'string' ? edge.label.trim() : '';
    if (next === current) return;
    store.updateEdges(next ? 'Label arrow' : 'Clear arrow label', { [edge.id]: { label: next || undefined } });
    announce(next ? `Labelled the arrow ${next}` : 'Cleared the arrow label');
  };
  const saveRef = useRef(saveLabel);
  saveRef.current = saveLabel;
  const close = () => {
    saveRef.current();
    onClose();
  };
  const closeRef = useRef(close);
  closeRef.current = close;

  useLayoutEffect(() => {
    const el = ref.current;
    if (el) setSize({ width: el.offsetWidth, height: el.offsetHeight });
  }, [text]);

  useEffect(() => {
    if (autoFocus) input.current?.focus({ preventScroll: true });
  }, [autoFocus, edge.id]);

  // A press anywhere outside the editor keeps the label and closes it.
  useEffect(() => {
    const down = (e: PointerEvent) => {
      if (ref.current && e.target instanceof Node && !ref.current.contains(e.target)) closeRef.current();
    };
    document.addEventListener('pointerdown', down, true);
    return () => document.removeEventListener('pointerdown', down, true);
  }, []);

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'Escape' || (e.key === 'Enter' && e.target === input.current)) {
      e.preventDefault();
      e.stopPropagation();
      close();
    }
  };

  const suggestions = labelSuggestions(edges, text);
  const direction = edgeDirection(edge);

  const below = anchor[1] + GAP;
  const top = below + size.height <= viewport.height - EDGE ? below : Math.max(EDGE, anchor[1] - GAP - size.height);
  const left = Math.min(Math.max(EDGE, anchor[0] - size.width / 2), Math.max(EDGE, viewport.width - EDGE - size.width));

  return (
    <div
      ref={ref}
      className="cv-float cv-arrow-editor"
      role="dialog"
      aria-label="Arrow"
      data-canvas-control
      data-testid="arrow-editor"
      style={{ left, top }}
      onKeyDown={onKeyDown}
      onPointerDown={(e) => e.stopPropagation()}
    >
      <input
        ref={input}
        className="cv-arrow-label-input"
        value={text}
        onChange={(e) => setText(e.target.value)}
        placeholder="Label (optional)"
        aria-label="Arrow label"
        aria-describedby={listId}
        maxLength={120}
        spellCheck={false}
        autoComplete="off"
        data-testid="arrow-label-input"
      />
      {suggestions.length > 0 && (
        <div className="cv-arrow-suggestions" id={listId} role="group" aria-label="Suggested labels">
          {suggestions.map((s) => (
            <button
              key={s}
              type="button"
              className="cv-chip"
              aria-pressed={s.toLowerCase() === text.trim().toLowerCase()}
              onClick={() => {
                setText(s);
                saveLabel(s);
                input.current?.focus({ preventScroll: true });
              }}
            >
              {s}
            </button>
          ))}
        </div>
      )}
      <div className="cv-arrow-editor-row">
        <div className="cv-arrow-directions" role="radiogroup" aria-label="Direction">
          {DIRECTIONS.map((d) => {
            const Icon = d.icon;
            return (
              <button
                key={d.id}
                type="button"
                role="radio"
                className="cv-arrow-dir"
                aria-checked={direction === d.id}
                aria-label={d.label}
                title={d.label}
                data-direction={d.id}
                onClick={() => {
                  if (direction === d.id) return;
                  store.updateEdges('Change arrow direction', { [edge.id]: directionPatch(d.id) });
                  announce(`Arrow direction: ${d.label.toLowerCase()}`);
                }}
              >
                <Icon size={17} strokeWidth={1.8} aria-hidden />
              </button>
            );
          })}
        </div>
        <ColorPicker
          label="Arrow colour"
          defaultName="Ink"
          value={edge.color}
          onChange={(color) => {
            if (store.updateEdges('Colour arrow', { [edge.id]: { color } })) announce(color ? 'Changed the arrow colour' : 'Arrow colour reset to ink');
          }}
        />
        <button
          type="button"
          className="cv-arrow-delete"
          aria-label="Delete arrow"
          title="Delete arrow (Delete)"
          data-testid="arrow-delete"
          onClick={() => {
            store.removeEdges('Remove arrow', [edge.id]);
            announce('Removed the arrow');
            onClose();
          }}
        >
          <Trash2 size={16} strokeWidth={1.8} aria-hidden />
        </button>
      </div>
    </div>
  );
}

interface HostProps {
  controller: ArrowController;
  store: CanvasStore;
  edges: readonly CanvasEdge[];
  nodes: ReadonlyMap<string, CanvasNode>;
  camera: Camera;
  viewport: { width: number; height: number };
  onClose: () => void;
  announce: (message: string) => void;
}

/** Shows the editor for the arrow being edited, under its midpoint, following the camera. */
export function ArrowEditorHost({ controller, store, edges, nodes, camera, viewport, onClose, announce }: HostProps) {
  const editing = useSignal(controller.editing);
  const edge = editing ? edges.find((e) => e.id === editing.edge) : undefined;
  const from = edge ? nodes.get(edge.fromNode) : undefined;
  const to = edge ? nodes.get(edge.toNode) : undefined;
  if (!editing || !edge || !from || !to) return null;
  const g = edgeGeometry(nodeBox(from), nodeBox(to), edge.fromSide, edge.toSide);
  const anchor: Point = [g.mid[0] * camera.scale + camera.x, g.mid[1] * camera.scale + camera.y];
  return <ArrowEditor key={edge.id} store={store} edge={edge} edges={edges} anchor={anchor} viewport={viewport} autoFocus={editing.focus} onClose={onClose} announce={announce} />;
}
