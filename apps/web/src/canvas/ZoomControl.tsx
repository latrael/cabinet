import { DropdownMenu } from 'radix-ui';
import { ChevronDown, Focus, Minus, Plus } from 'lucide-react';

const PRESETS = [0.5, 1, 2];

interface Props {
  scale: number;
  onZoom: (action: 'in' | 'out') => void;
  onZoomTo: (scale: number) => void;
  onFit: () => void;
}

/** − 85% ▾ + and Fit, bottom left. Steps of 25%; the menu offers 50, 100 and 200%. */
export function ZoomControl({ scale, onZoom, onZoomTo, onFit }: Props) {
  const pct = Math.round(scale * 100);
  return (
    <div className="cv-float cv-zoom" role="group" aria-label="Zoom" data-canvas-control>
      <button type="button" className="cv-zoom-btn" aria-label="Zoom out" title="Zoom out (⌘ −)" onClick={() => onZoom('out')} disabled={scale <= 0.121}>
        <Minus size={16} strokeWidth={1.8} aria-hidden />
      </button>
      <DropdownMenu.Root modal={false}>
        <DropdownMenu.Trigger className="cv-zoom-level" aria-label={`Zoom level ${pct}%`} data-testid="zoom-level">
          <span>{pct}%</span>
          <ChevronDown className="cv-zoom-chevron" size={14} strokeWidth={1.8} aria-hidden />
        </DropdownMenu.Trigger>
        <DropdownMenu.Portal>
          <DropdownMenu.Content className="cv-menu" side="top" align="start" sideOffset={8}>
            {PRESETS.map((p) => (
              <DropdownMenu.Item key={p} className="cv-menu-item" onSelect={() => onZoomTo(p)}>
                {p * 100}%
              </DropdownMenu.Item>
            ))}
            <DropdownMenu.Separator className="cv-menu-sep" />
            <DropdownMenu.Item className="cv-menu-item" onSelect={onFit}>
              Zoom to fit
            </DropdownMenu.Item>
          </DropdownMenu.Content>
        </DropdownMenu.Portal>
      </DropdownMenu.Root>
      <button type="button" className="cv-zoom-btn" aria-label="Zoom in" title="Zoom in (⌘ +)" onClick={() => onZoom('in')} disabled={scale >= 2.999}>
        <Plus size={16} strokeWidth={1.8} aria-hidden />
      </button>
      <span className="cv-divider cv-zoom-fit-divider" aria-hidden />
      <button type="button" className="cv-zoom-btn cv-zoom-fit" aria-label="Zoom to fit" title="Fit every card on screen" onClick={onFit}>
        <Focus size={16} strokeWidth={1.8} aria-hidden />
      </button>
    </div>
  );
}
