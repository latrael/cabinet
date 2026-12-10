// Canvas colours. JSON Canvas defines six presets by hue ("1" red … "6" purple) and allows any
// hex colour. Cabinet keeps each preset's hue, so a canvas opened in Obsidian shows the same
// colours, and only softens the tone to sit with its palette. Shared by cards, groups and arrows.
//
// Each preset is drawn through a CSS token (`--color-canvas-1` … `-6` in styles.css), so the
// dark themes can use lighter tones of the same hue that still read against dark paper.

export interface CanvasColorPreset {
  /** The value written to the file: `"1"` to `"6"`. */
  id: '1' | '2' | '3' | '4' | '5' | '6';
  name: string;
  /** Cabinet's tone for this hue on light paper (the token's light value). */
  hex: string;
  /** The CSS colour to draw with: the theme token, falling back to `hex`. */
  css: string;
}

export const CANVAS_COLOR_PRESETS: readonly CanvasColorPreset[] = [
  { id: '1', name: 'Red', hex: '#a3271b', css: 'var(--color-canvas-1, #a3271b)' },
  { id: '2', name: 'Orange', hex: '#a8561a', css: 'var(--color-canvas-2, #a8561a)' },
  { id: '3', name: 'Yellow', hex: '#836800', css: 'var(--color-canvas-3, #836800)' },
  { id: '4', name: 'Green', hex: '#2f6b4a', css: 'var(--color-canvas-4, #2f6b4a)' },
  { id: '5', name: 'Cyan', hex: '#1f6f78', css: 'var(--color-canvas-5, #1f6f78)' },
  { id: '6', name: 'Purple', hex: '#5b3f7a', css: 'var(--color-canvas-6, #5b3f7a)' },
];

const BY_ID = new Map(CANVAS_COLOR_PRESETS.map((p) => [p.id as string, p]));
const HEX = /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i;

/**
 * The CSS colour for a node's or edge's `color`: a preset id becomes Cabinet's tone for the
 * current theme, a `#rgb` or
 * `#rrggbb` hex (written by another tool) is shown as given, anything else means no colour.
 */
export function resolveCanvasColor(color?: string): string | undefined {
  if (typeof color !== 'string') return undefined;
  const value = color.trim();
  const preset = BY_ID.get(value);
  if (preset) return preset.css;
  return HEX.test(value) ? value : undefined;
}

/** A readable name for a colour value, for labels and announcements ("Red", "#ff8800", "No colour"). */
export function canvasColorName(color?: string): string {
  if (!resolveCanvasColor(color)) return 'No colour';
  return BY_ID.get(color!.trim())?.name ?? color!.trim();
}
