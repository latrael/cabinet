import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Item } from './api.ts';
import { applyBoardChange, type BoardChange } from './project-board.ts';
import { toast } from './store.ts';
import type { useItem } from './useItem.ts';

/** Keep settled moves visible while a batch is pending, and write one patch against the latest file. */
export function useBoardEdits(item: Item, mutate: ReturnType<typeof useItem>['mutate']) {
  const [edits, setEdits] = useState<BoardChange[]>([]);
  const pending = useRef<BoardChange[]>([]);
  const saving = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const flush = useCallback(async function flush() {
    if (saving.current || !pending.current.length) return;
    const batch = pending.current;
    saving.current = true;
    try {
      await mutate((latest) => {
        const next = batch.reduce(applyBoardChange, latest);
        return next === latest ? null : {
          body: next.body === latest.body ? undefined : next.body,
          frontmatter: { board: next.frontmatter.board },
        };
      });
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Could not save the board', { tone: 'error' });
    } finally {
      pending.current = pending.current.slice(batch.length);
      setEdits(pending.current);
      saving.current = false;
      if (!timer.current && pending.current.length) void flush();
    }
  }, [mutate]);
  useEffect(() => () => {
    clearTimeout(timer.current);
    timer.current = undefined;
    void flush();
  }, [flush]);
  const edit = useCallback((change: BoardChange) => {
    pending.current = [...pending.current, change];
    setEdits(pending.current);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      timer.current = undefined;
      void flush();
    }, 180);
  }, [flush]);

  return { draft: useMemo(() => edits.reduce(applyBoardChange, item), [edits, item]), edit };
}
