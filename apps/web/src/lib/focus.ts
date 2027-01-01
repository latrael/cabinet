// Where the keyboard goes when something that had it closes.

const POPUP = '[role="menu"], [role="dialog"]';
/** What had the keyboard last, outside of menus and windows. */
let last: HTMLElement | null = null;
/** The last thing pressed was a key. */
let byKey = false;
if (typeof document !== 'undefined') {
  const keys = (on: boolean) => () => void (byKey = on);
  document.addEventListener('keydown', keys(true), true);
  document.addEventListener('pointerdown', keys(false), true);
  document.addEventListener(
    'focusin',
    (e) => {
      const el = e.target as HTMLElement;
      if (!el.closest?.(POPUP)) last = el;
    },
    true,
  );
}

const nobody = () => !document.activeElement || document.activeElement === document.body;

/**
 * For a menu's `onCloseAutoFocus`. From the keyboard it goes back to where the menu was opened. Not with the mouse, and
 * not when what was chosen put the cursor somewhere itself (renaming, a window).
 */
export function afterMenu(e: Event, opener?: HTMLElement | null) {
  const at = document.activeElement;
  // In a window, the window has it once the menu is gone.
  const free = nobody() || (!!opener && at?.getAttribute('role') === 'dialog' && at.contains(opener));
  if (!byKey || !free) e.preventDefault();
}

/** For a window's `onCloseAutoFocus`, when it isn't opened by one button of its own: what had the keyboard gets it back. */
export function afterDialog(e: Event) {
  e.preventDefault();
  if (nobody() && last?.isConnected) last.focus({ preventScroll: true });
}
