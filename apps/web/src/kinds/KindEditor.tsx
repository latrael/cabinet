import { useUi } from '../lib/store.ts';

/** Change a kind, or make a new one. Opened with `openKindEditor`. */
export function KindEditor() {
  const kind = useUi((s) => s.kindEditor);
  return kind ? null : null;
}
