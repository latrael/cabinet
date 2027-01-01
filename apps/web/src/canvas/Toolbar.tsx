import { Fragment, type MouseEvent, type ReactNode } from 'react';
import { File, Hand, MousePointer2, Plus, SquareDashed, Type, Workflow, type LucideIcon } from 'lucide-react';

export type Tool = 'select' | 'pan' | 'text' | 'plain' | 'group';
export type ToolId = Tool | 'library';

export interface ToolDef {
  id: ToolId;
  label: string;
  /** Single-key shortcut, ignored while typing. */
  key: string;
  hint?: string;
  icon: LucideIcon;
  /** Left out when the canvas is narrow. */
  wide?: boolean;
}

/** The toolbar, in order. `null` draws a divider. Shortcuts are handled in useCanvasKeys. */
export const TOOLS: Array<ToolDef | null> = [
  { id: 'select', label: 'Select', key: 'v', icon: MousePointer2 },
  { id: 'pan', label: 'Pan', key: 'h', hint: 'H, or hold Space', icon: Hand },
  null,
  { id: 'text', label: 'Text card', key: 'n', icon: File },
  { id: 'plain', label: 'Free text', key: 't', icon: Type },
  { id: 'group', label: 'Group', key: 'g', icon: SquareDashed, wide: true },
  null,
  { id: 'library', label: 'Add from library', key: 'l', icon: Plus },
];

export const TOOL_BY_KEY = new Map(TOOLS.filter((t): t is ToolDef => !!t).map((t) => [t.key, t]));

interface Props {
  tool: Tool;
  /** True while Space is held (temporary pan). */
  spacePan: boolean;
  libraryOpen: boolean;
  /**
   * A tool was chosen. `viaKeyboard` is true when the button was pressed with Enter or Space,
   * so creation tools can place their card at the viewport centre instead of waiting for a click.
   */
  onChoose: (id: ToolId, viaKeyboard: boolean) => void;
  /** Tidy up: lay the cards out along their arrows. Hidden when not given. */
  onTidy?: () => void;
  /** True while a tidy layout is being worked out. */
  tidying?: boolean;
  /** Extra buttons after the built-in tools (extension point). */
  extra?: ReactNode;
}

/** The tools, at the bottom centre of the canvas. */
export function Toolbar({ tool, spacePan, libraryOpen, onChoose, onTidy, tidying, extra }: Props) {
  const active = spacePan ? 'pan' : tool;
  return (
    <div className="cv-float cv-toolbar" role="toolbar" aria-label="Canvas tools" data-canvas-control>
      {TOOLS.map((t, i) => {
        if (!t) return <span key={`d${i}`} className="cv-divider" aria-hidden data-wide={TOOLS[i + 1]?.wide || undefined} />;
        const Icon = t.icon;
        const pressed = t.id === 'library' ? libraryOpen : active === t.id;
        return (
          <Fragment key={t.id}>
            <button
              type="button"
              className="cv-tool"
              data-tool={t.id}
              data-testid={t.id === 'library' ? 'canvas-library-button' : undefined}
              data-wide={t.wide || undefined}
              aria-pressed={pressed}
              aria-label={t.label}
              aria-keyshortcuts={t.key.toUpperCase()}
              title={`${t.label} (${t.hint ?? t.key.toUpperCase()})`}
              onClick={(e: MouseEvent) => onChoose(t.id, e.detail === 0)}
            >
              <Icon strokeWidth={1.8} aria-hidden />
            </button>
          </Fragment>
        );
      })}
      {onTidy && (
        <>
          <span className="cv-divider" aria-hidden />
          <button
            type="button"
            className="cv-tool"
            data-tool="tidy"
            data-testid="canvas-tidy"
            aria-label="Tidy up"
            aria-keyshortcuts="Shift+T"
            aria-busy={tidying || undefined}
            disabled={tidying}
            title="Tidy up: lay cards out along their arrows (Shift+T)"
            onClick={onTidy}
          >
            <Workflow strokeWidth={1.8} aria-hidden />
          </button>
        </>
      )}
      {extra}
    </div>
  );
}
