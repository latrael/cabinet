// Pictures for covers and Home: attachments, web addresses and the prints that come with Cabinet.
import type { Kind } from '@cabinet/core/kinds';
import type { ItemSummary } from '@cabinet/core/types';
import { thumbUrl } from './api.ts';

export interface Print {
  /** Written `print:<id>` wherever a picture goes. */
  id: string;
  title: string;
  by: string;
  year: string;
  /** Which part shows when it is cropped to a strip, from the top in percent. */
  y: number;
}

/** Woodblock prints in the public domain (CC0), from the Art Institute of Chicago. The files are in `public/prints`. */
export const PRINTS: Print[] = [
  { id: 'wave', title: 'Under the Wave off Kanagawa', by: 'Katsushika Hokusai', year: '1830–33', y: 58 },
  { id: 'fuji', title: 'Shower Below the Summit', by: 'Katsushika Hokusai', year: 'c. 1830–33', y: 30 },
  { id: 'blossom', title: 'Mount Fuji with Cherry Trees in Bloom', by: 'Katsushika Hokusai', year: 'c. 1801–05', y: 50 },
  { id: 'snow', title: 'Kanbara: Evening Snow', by: 'Utagawa Hiroshige', year: 'c. 1833–34', y: 60 },
  { id: 'peak', title: 'Satta Peak in Suruga Province', by: 'Utagawa Hiroshige', year: '1852', y: 52 },
  { id: 'coast', title: 'Shirasuka: Shiomi Slope', by: 'Utagawa Hiroshige', year: '1847–52', y: 66 },
  { id: 'moon', title: 'Seba', by: 'Utagawa Hiroshige', year: 'c. 1835–38', y: 42 },
  { id: 'boats', title: 'Maisaka: The Ferry at Imagiri', by: 'Utagawa Hiroshige', year: 'c. 1837–42', y: 62 },
  { id: 'town', title: 'Hamamatsu', by: 'Utagawa Hiroshige', year: 'c. 1837–42', y: 62 },
];
export const printRef = (p: Print) => `print:${p.id}`;
export const printOf = (src: string | undefined): Print | undefined => (src?.startsWith('print:') ? PRINTS.find((p) => p.id === src.slice('print:'.length)) : undefined);

/** What `cover:` says when its owner wants none, on a kind that would otherwise get a print. */
export const NO_COVER = 'none';

/** The address of a picture `w` pixels wide. */
export function pictureUrl(src: string, w = 960): string {
  const print = printOf(src);
  if (print) return `/prints/${print.id}${w <= 480 ? '-small' : ''}.webp`;
  return thumbUrl(src, w);
}

/** The same item always gets the same print. */
function printFor(id: string): string {
  let h = 7;
  for (const c of id) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return printRef(PRINTS[h % PRINTS.length]);
}

/** An item's picture: its cover, itself when it is an image, or a print when its kind has covers. */
export function coverOf(item: Pick<ItemSummary, 'id' | 'type' | 'cover' | 'attachment'>, kind: Pick<Kind, 'covers'>): string | undefined {
  if (item.cover === NO_COVER) return undefined;
  if (item.cover) return item.cover;
  if (item.type === 'image') return item.attachment;
  return kind.covers ? printFor(item.id) : undefined;
}
