import type { ReactElement, ReactNode } from 'react';
import { ContextMenu, DropdownMenu } from 'radix-ui';
import type { LucideIcon } from 'lucide-react';
import './ui.css';

export type MenuEntry =
  | {
      label: string;
      icon?: LucideIcon;
      /** Instead of an icon: a tile, a pill. */
      face?: ReactNode;
      /** At the end of the line: a shortcut, a count. */
      hint?: string;
      run: () => void;
      danger?: boolean;
    }
  | { head: string }
  | 'line'
  | false
  | null
  | undefined;

/** The same entries work from a button and from a right click. */
function Entries({ entries, kind }: { entries: MenuEntry[]; kind: 'dropdown' | 'context' }) {
  const M = kind === 'dropdown' ? DropdownMenu : ContextMenu;
  return entries.map((e, i) => {
    if (!e) return null;
    if (e === 'line') return <M.Separator key={i} className="ui-menu-line" />;
    if ('head' in e) {
      return (
        <M.Label key={i} className="ui-menu-head">
          {e.head}
        </M.Label>
      );
    }
    const { icon: Icon, face, label, hint, run, danger } = e;
    return (
      <M.Item key={label} className="ui-menu-item" data-danger={danger || undefined} onSelect={run}>
        {face ?? (Icon && <Icon strokeWidth={1.8} aria-hidden />)}
        {label}
        {hint && <small>{hint}</small>}
      </M.Item>
    );
  });
}

/** A menu that opens from any button: `<Menu entries={…}><IconButton … /></Menu>`. */
export function Menu({ entries, children, align = 'start', onOpen }: { entries: MenuEntry[]; children: ReactElement; align?: 'start' | 'center' | 'end'; onOpen?: (open: boolean) => void }) {
  return (
    <DropdownMenu.Root onOpenChange={onOpen}>
      <DropdownMenu.Trigger asChild>{children}</DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        {/* Renaming puts the cursor in a field; giving focus back to the button would take it away again. */}
        <DropdownMenu.Content align={align} sideOffset={5} collisionPadding={8} className="ui-menu" onClick={(e) => e.stopPropagation()} onCloseAutoFocus={(e) => e.preventDefault()}>
          <Entries entries={entries} kind="dropdown" />
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}

export function MenuButton({ label, entries, children, className = 'ui-icon', align = 'end' }: { label: string; entries: MenuEntry[]; children: ReactNode; className?: string; align?: 'start' | 'end' }) {
  return (
    <Menu entries={entries} align={align}>
      <button type="button" className={className} aria-label={label} title={label} onClick={(e) => e.stopPropagation()}>
        {children}
      </button>
    </Menu>
  );
}

export function RightClick({ entries, children }: { entries: MenuEntry[]; children: ReactNode }) {
  return (
    <ContextMenu.Root>
      <ContextMenu.Trigger asChild>{children}</ContextMenu.Trigger>
      <ContextMenu.Portal>
        <ContextMenu.Content className="ui-menu" collisionPadding={8} onClick={(e) => e.stopPropagation()} onCloseAutoFocus={(e) => e.preventDefault()}>
          <Entries entries={entries} kind="context" />
        </ContextMenu.Content>
      </ContextMenu.Portal>
    </ContextMenu.Root>
  );
}
