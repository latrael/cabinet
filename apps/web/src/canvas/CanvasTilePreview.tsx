import { memo } from 'react';
import type { CanvasPreview } from '@cabinet/core/canvas';
import { edgeGeometry } from './edges.ts';

/** Schematic preview for a list tile: small rounded boxes and curved lines, nothing rendered. */
export const CanvasTilePreview = memo(function CanvasTilePreview({ preview }: { preview: CanvasPreview }) {
  const b = preview.bounds;
  if (!b) return <div className="cv-tile-preview" aria-hidden />;
  const pad = Math.max(b.width, b.height) * 0.08 + 24;
  // Keep the tile's 16:9-ish shape so boxes are not stretched.
  const aspect = 1.85;
  let w = b.width + pad * 2;
  let h = b.height + pad * 2;
  if (w / h > aspect) h = w / aspect;
  else w = h * aspect;
  const x = b.x + b.width / 2 - w / 2;
  const y = b.y + b.height / 2 - h / 2;
  const byId = new Map(preview.nodes.map((n) => [n.id, n]));
  const unit = w / 300; // stroke and bar sizes relative to the drawing
  return (
    <div className="cv-tile-preview" aria-hidden>
      <svg viewBox={`${x} ${y} ${w} ${h}`} preserveAspectRatio="xMidYMid meet">
        <defs>
          <marker id="cv-tile-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="5" markerHeight="5" orient="auto-start-reverse">
            <path d="M0,1 L9,5 L0,9 z" fill="var(--color-ink-soft)" />
          </marker>
        </defs>
        {preview.nodes
          .filter((n) => n.type === 'group')
          .map((n) => (
            <rect key={n.id} x={n.x} y={n.y} width={n.width} height={n.height} rx={10 * unit} className="cv-tile-group" strokeWidth={unit} strokeDasharray={`${4 * unit} ${3 * unit}`} />
          ))}
        {preview.edges.map((e, i) => {
          const from = byId.get(e.fromNode);
          const to = byId.get(e.toNode);
          if (!from || !to) return null;
          return <path key={i} d={edgeGeometry(from, to).d} className="cv-tile-edge" strokeWidth={1.4 * unit} markerEnd="url(#cv-tile-arrow)" />;
        })}
        {preview.nodes
          .filter((n) => n.type !== 'group')
          .map((n) => {
            const inset = Math.min(10 * unit, n.width * 0.08);
            const bar = Math.min(4 * unit, n.height * 0.08);
            return (
              <g key={n.id}>
                <rect x={n.x} y={n.y} width={n.width} height={n.height} rx={8 * unit} className="cv-tile-card" strokeWidth={unit} />
                <rect x={n.x + inset} y={n.y + inset} width={n.width * 0.55} height={bar} rx={bar / 2} className="cv-tile-bar" />
                <rect x={n.x + inset} y={n.y + inset + bar * 2.2} width={n.width * 0.72} height={bar * 0.7} rx={bar / 2} className="cv-tile-bar cv-tile-bar-soft" />
              </g>
            );
          })}
      </svg>
    </div>
  );
});
