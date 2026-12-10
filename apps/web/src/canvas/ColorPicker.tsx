import { Check } from 'lucide-react';
import { CANVAS_COLOR_PRESETS, canvasColorName, resolveCanvasColor } from './colors.ts';

interface Props {
  /** The colour shared by everything selected; `undefined` for none, `null` when they differ. */
  value: string | undefined | null;
  onChange: (color: string | undefined) => void;
}

/**
 * No colour plus the six JSON Canvas presets, in Cabinet's tones. A hex colour written by
 * another tool is shown as an extra swatch so it is clear what the card has now.
 */
export function ColorPicker({ value, onChange }: Props) {
  const custom = value && !CANVAS_COLOR_PRESETS.some((p) => p.id === value) ? resolveCanvasColor(value) : undefined;
  return (
    <div className="cv-colors" role="group" aria-label="Colour" data-testid="canvas-color-picker">
      <button type="button" className="cv-swatch cv-swatch-none" aria-label="No colour" aria-pressed={value === undefined} data-color="none" title="No colour" onClick={() => onChange(undefined)}>
        {value === undefined && <Check size={13} strokeWidth={2.4} aria-hidden />}
      </button>
      {CANVAS_COLOR_PRESETS.map((p) => (
        <button
          key={p.id}
          type="button"
          className="cv-swatch"
          style={{ ['--swatch' as string]: p.css }}
          aria-label={p.name}
          aria-pressed={value === p.id}
          data-color={p.id}
          title={p.name}
          onClick={() => onChange(p.id)}
        >
          {value === p.id && <Check size={13} strokeWidth={2.4} aria-hidden />}
        </button>
      ))}
      {custom && (
        <button type="button" className="cv-swatch" style={{ ['--swatch' as string]: custom }} aria-label={canvasColorName(value!)} aria-pressed data-color={value!} title={`${value} (set in another app)`} onClick={() => onChange(value!)}>
          <Check size={13} strokeWidth={2.4} aria-hidden />
        </button>
      )}
    </div>
  );
}
