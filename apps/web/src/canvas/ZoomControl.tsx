import { useState } from 'react';
import { DropdownMenu } from 'radix-ui';
import { Check, Maximize, Minus, Plus } from 'lucide-react';
import { Minimap, minimapRemembered, rememberMinimap, type MinimapInput } from './Minimap.tsx';

const PRESETS = [0.5, 1, 2];

interface Props {
  scale: number;
  onZoom: (action: 'in' | 'out') => void;
  onZoomTo: (scale: number) => void;
  onFit: () => void;
  /** The cards and camera for the minimap (#49), which is switched on from the zoom menu. */
  minimap?: MinimapInput;
}

/**
 * Zoom out, 85%, zoom in and fit, bottom right. Steps of 25%; the percentage opens a menu with 50,
 * 100 and 200%, Zoom to fit and the minimap switch (not on phones, where the minimap is hidden).
 */
export function ZoomControl({ scale, onZoom, onZoomTo, onFit, minimap }: Props) {
  const pct = Math.round(scale * 100);
  const [showMap, setShowMap] = useState(minimapRemembered);
  const toggleMap = (on: boolean) => {
    setShowMap(on);
    rememberMinimap(on);
  };
  return (
    <>
      {minimap && showMap && <Minimap {...minimap} />}
      <div className="cv-float cv-zoom" role="group" aria-label="Zoom" data-canvas-control>
        <button type="button" className="cv-zoom-btn" aria-label="Zoom out" title="Zoom out (⌘ −)" onClick={() => onZoom('out')} disabled={scale <= 0.121}>
          <Minus strokeWidth={1.8} aria-hidden />
        </button>
        <DropdownMenu.Root modal={false}>
          <DropdownMenu.Trigger className="cv-zoom-level" aria-label={`Zoom level ${pct}%`} data-testid="zoom-level">
            {pct}%
          </DropdownMenu.Trigger>
          <DropdownMenu.Portal>
            <DropdownMenu.Content className="cv-menu" side="top" align="end" sideOffset={8}>
              {PRESETS.map((p) => (
                <DropdownMenu.Item key={p} className="cv-menu-item" onSelect={() => onZoomTo(p)}>
                  {p * 100}%
                </DropdownMenu.Item>
              ))}
              <DropdownMenu.Separator className="cv-menu-sep" />
              <DropdownMenu.Item className="cv-menu-item" onSelect={onFit}>
                Zoom to fit
              </DropdownMenu.Item>
              {minimap && (
                <DropdownMenu.CheckboxItem className="cv-menu-item cv-menu-check cv-menu-minimap" checked={showMap} onCheckedChange={toggleMap} data-testid="minimap-toggle">
                  <span className="cv-menu-check-box" aria-hidden>
                    <DropdownMenu.ItemIndicator>
                      <Check size={14} strokeWidth={2} />
                    </DropdownMenu.ItemIndicator>
                  </span>
                  Minimap
                </DropdownMenu.CheckboxItem>
              )}
            </DropdownMenu.Content>
          </DropdownMenu.Portal>
        </DropdownMenu.Root>
        <button type="button" className="cv-zoom-btn" aria-label="Zoom in" title="Zoom in (⌘ +)" onClick={() => onZoom('in')} disabled={scale >= 2.999}>
          <Plus strokeWidth={1.8} aria-hidden />
        </button>
        <button type="button" className="cv-zoom-btn cv-zoom-fit" aria-label="Zoom to fit" title="Fit every card on screen" onClick={onFit}>
          <Maximize strokeWidth={1.8} aria-hidden />
        </button>
      </div>
    </>
  );
}
