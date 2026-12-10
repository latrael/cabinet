import { memo } from 'react';
import type { CanvasNode, CanvasTextNode } from '@cabinet/core/canvas';
import type { NodeRenderProps } from './index.tsx';

function firstLine(text: string) {
  return text.trim().split('\n')[0].replace(/^#+\s*/, '').slice(0, 80);
}

export function textCardLabel(node: CanvasNode) {
  const t = node as CanvasTextNode;
  const kind = t.cabinetStyle === 'plain' ? 'Free text' : 'Text card';
  const line = firstLine(t.text ?? '');
  return line ? `${kind}: ${line}` : `Empty ${kind.toLowerCase()}`;
}

/**
 * A text card, or free text (`cabinetStyle: "plain"`, no box). Shows the Markdown source as
 * plain text for now; rendering and editing come with the card work (#34).
 */
export const TextCard = memo(function TextCard({ node }: NodeRenderProps) {
  const t = node as CanvasTextNode;
  const text = t.text ?? '';
  return (
    <div className={t.cabinetStyle === 'plain' ? 'cv-plain' : 'cv-card-body cv-text'} data-wheel-scroll>
      {text.trim() ? text : <span className="cv-placeholder">{t.cabinetStyle === 'plain' ? 'Free text' : 'Text card'}</span>}
    </div>
  );
});
