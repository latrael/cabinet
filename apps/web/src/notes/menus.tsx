import type { ReactNode } from 'react';
import { ContextMenu, DropdownMenu } from 'radix-ui';
import type { LucideIcon } from 'lucide-react';

export type MenuEntry = { label: string; icon?: LucideIcon; run: () => void; danger?: boolean } | 'line' | false | null | undefined;

const item = 'nt-menu-item';

/** The same entries work from a button and from a right click. */
function Entries({ entries, kind }: { entries: MenuEntry[]; kind: 'dropdown' | 'context' }) {
  const M = kind === 'dropdown' ? DropdownMenu : ContextMenu;
  return entries.map((e, i) => {
    if (!e) return null;
    if (e === 'line') return <M.Separator key={i} className="nt-menu-line" />;
    const { icon: Icon, label, run, danger } = e;
    return (
      <M.Item key={label} className={item} data-danger={danger || undefined} onSelect={run}>
        {Icon && <Icon size={14} strokeWidth={1.8} aria-hidden />} {label}
      </M.Item>
    );
  });
}

export function MenuButton({ label, entries, children, className = 'nt-iconbtn', align = 'end' }: { label: string; entries: MenuEntry[]; children: ReactNode; className?: string; align?: 'start' | 'end' }) {
  return (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger className={className} aria-label={label} title={label} onClick={(e) => e.stopPropagation()}>
        {children}
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        {/* Renaming puts the cursor in a field; giving focus back to the button would take it away again. */}
        <DropdownMenu.Content align={align} sideOffset={4} className="nt-menu" onClick={(e) => e.stopPropagation()} onCloseAutoFocus={(e) => e.preventDefault()}>
          <Entries entries={entries} kind="dropdown" />
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}

export function RightClick({ entries, children }: { entries: MenuEntry[]; children: ReactNode }) {
  return (
    <ContextMenu.Root>
      <ContextMenu.Trigger asChild>{children}</ContextMenu.Trigger>
      <ContextMenu.Portal>
        <ContextMenu.Content className="nt-menu" onClick={(e) => e.stopPropagation()} onCloseAutoFocus={(e) => e.preventDefault()}>
          <Entries entries={entries} kind="context" />
        </ContextMenu.Content>
      </ContextMenu.Portal>
    </ContextMenu.Root>
  );
}
