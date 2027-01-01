// The small kind tile (see `Tile` in ui/ui.tsx) as HTML text, for Markdown and the editor, which React doesn't draw.
import type { ReactElement } from 'react';
import type { LucideIcon } from 'lucide-react';
import type { Color } from '@cabinet/core/kinds';
import { iconOf } from './icons.ts';

type Shape = [tag: string, attrs: Record<string, string>];

const drawn = new Map<LucideIcon, string>();
/** A Lucide icon as SVG text: one of ours by name (see icons.ts), or the icon itself. */
export function iconSvg(icon: string | LucideIcon): string {
  const Icon = typeof icon === 'string' ? iconOf(icon) : icon;
  let svg = drawn.get(Icon);
  if (svg === undefined) {
    // The component is a thin wrapper: what it returns holds the shapes.
    const { props } = (Icon as unknown as { render(props: object, ref: null): ReactElement<{ icon: { node: Shape[] } }> }).render({}, null);
    const shapes = props.icon.node.map(([tag, attrs]) => `<${tag} ${Object.entries(attrs).filter(([k]) => k !== 'key').map(([k, v]) => `${k}="${v}"`).join(' ')}/>`);
    svg = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${shapes.join('')}</svg>`;
    drawn.set(Icon, svg);
  }
  return svg;
}

export const tileHtml = (icon: string | LucideIcon, color: Color = 'gray') => `<span class="ui-tile c-${color}" aria-hidden="true">${iconSvg(icon)}</span>`;
