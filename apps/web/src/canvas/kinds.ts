import { createContext } from 'react';
import type { CanvasItemRef } from '@cabinet/core/canvas';
import { cardSize } from '@cabinet/core/canvas-place';
import { DEFAULT_KINDS, kindOf, type Kind } from '@cabinet/core/kinds';
import { host, typeName } from '../lib/meta.ts';
import { coverOf } from '../lib/pictures.ts';
import { COVER_CARD_HEIGHT, type Size } from './geometry.ts';

/** The kinds of the library, for the cards. A context, because an export draws the cards outside the page. */
export const CanvasKindsContext = createContext<Kind[]>(DEFAULT_KINDS);

/** Size of a new card for an item: taller when it has a picture to show. */
export function newCardSize(item: Pick<CanvasItemRef, 'id' | 'type' | 'kind' | 'cover' | 'attachment'>, kinds: Kind[]): Size {
  const size = cardSize(item.type);
  return item.type !== 'image' && coverOf(item, kindOf(item, kinds)) ? { ...size, height: COVER_CARD_HEIGHT } : size;
}

/** What a card says after its kind: where the item is from, or what it is when its kind doesn't say. */
export function cardSource(item: Pick<CanvasItemRef, 'type' | 'site' | 'url'>): string | undefined {
  return item.site ?? host(item.url) ?? (item.type === 'note' ? undefined : typeName(item.type));
}
