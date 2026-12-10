import { useSyncExternalStore } from 'react';
import type { CanvasSnapshot, CanvasStore } from './store.ts';

/**
 * Subscribe to part of the canvas store. The selector must return a value that only changes
 * when it should re-render (the document, a selection set, a boolean), not a new object.
 */
export function useCanvas<T>(store: CanvasStore, select: (s: CanvasSnapshot) => T): T {
  return useSyncExternalStore(store.subscribe, () => select(store.getSnapshot()));
}

/** A tiny observable value, for state that changes every frame (the drag offset) without re-rendering the page. */
export class Signal<T> {
  private value: T;
  private readonly listeners = new Set<() => void>();
  constructor(value: T) {
    this.value = value;
  }
  get = () => this.value;
  set(value: T) {
    if (Object.is(value, this.value)) return;
    this.value = value;
    for (const fn of this.listeners) fn();
  }
  subscribe = (fn: () => void): (() => void) => {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  };
}

export function useSignal<T>(signal: Signal<T>): T {
  return useSyncExternalStore(signal.subscribe, signal.get);
}
