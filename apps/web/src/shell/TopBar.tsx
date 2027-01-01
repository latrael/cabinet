import { useEffect, useRef, useState, type DragEvent, type KeyboardEvent } from 'react';
import { useCanGoBack, useRouter } from '@tanstack/react-router';
import { ChevronLeft, ChevronRight, ListX, PanelLeft, PanelRight, Plus, Search, X } from 'lucide-react';
import type { Ref } from '@cabinet/core/layout';
import { REF_MIME, dragRef, useGo, useHere, useRefs, type RefInfo } from '../lib/go.tsx';
import { MOD } from '../lib/meta.ts';
import { openPalette } from '../lib/store.ts';
import { readDrafts } from '../notes/drafts.ts';
import { Menu, RightClick } from '../ui/menus.tsx';
import { useNewMenu, useRefMenu } from '../ui/refmenu.tsx';
import { Face, IconButton } from '../ui/ui.tsx';
import { getTabs, moveTab, setTabs, tabNote, useTabs } from './tabs.ts';

/** Forward only works after going back, and the browser doesn't say when that is. */
function useCanGoForward(): boolean {
  const { history } = useRouter();
  const [can, setCan] = useState(false);
  useEffect(() => {
    const index = () => history.location.state.__TSR_index ?? 0;
    let last = index();
    return history.subscribe(({ action }) => {
      const at = index();
      last = action.type === 'PUSH' ? at : Math.max(last, at);
      setCan(at < last);
    });
  }, [history]);
  return can;
}

function Tab({ info, active, stop, only, before, onShow, onClose, onOthers, onOver }: { info: RefInfo; active: boolean; /** The one the Tab key stops at. */ stop: boolean; only: boolean; before: boolean; onShow: () => void; onClose: () => void; onOthers: () => void; onOver: (e: DragEvent) => void }) {
  const menu = useRefMenu();
  const el = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (active) el.current?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [active]);
  return (
    <RightClick
      entries={[{ label: 'Close', icon: X, run: onClose }, !only && { label: 'Close the others', icon: ListX, run: onOthers }, ...menu(info, { tab: true })]}
    >
      <div
        ref={el}
        className="sh-tab"
        data-active={active || undefined}
        data-before={before || undefined}
        data-ref={info.ref}
        draggable
        onDragStart={(e) => dragRef(e, info.ref, info.item)}
        onDragOver={onOver}
        onAuxClick={(e) => e.button === 1 && onClose()}
        onMouseDown={(e) => e.button === 1 && e.preventDefault()}
      >
        <button type="button" role="tab" aria-selected={active} tabIndex={stop ? 0 : -1} onClick={onShow} title={info.title}>
          <Face info={info} size="xs" />
          <span>{info.title}</span>
        </button>
        {!(only && info.ref === 'home') && (
          <button type="button" className="sh-tab-close" tabIndex={-1} aria-label={`Close ${info.title}`} onClick={onClose}>
            <X aria-hidden />
          </button>
        )}
      </div>
    </RightClick>
  );
}

interface TopBarProps {
  side: boolean;
  onSide: () => void;
  rail: boolean;
  onRail: () => void;
  onShow: (key: Ref) => void;
  onClose: (gone: (key: Ref) => boolean) => void;
}

/** Back and forward, the tabs, and the page's own buttons at the end. On phones only those and the name. */
export function TopBar({ side, onSide, rail, onRail, onShow, onClose }: TopBarProps) {
  const router = useRouter();
  const go = useGo();
  const back = useCanGoBack();
  const forward = useCanGoForward();
  const { tabs, active: last } = useTabs();
  // On a page that isn't a place of its own, such as an address that leads nowhere, no tab is the current one.
  const active = useHere() && last;
  const known = useRefs(tabs);
  /** A note that was deleted with text in it that is only here keeps its name. */
  const info = (key: Ref): RefInfo => {
    const is = known(key);
    const left = is.missing && tabNote(key) ? readDrafts(tabNote(key)!)[0] : undefined;
    return left ? { ...is, title: left.title } : is;
  };
  const news = useNewMenu();
  const row = useRef<HTMLDivElement>(null);
  /** The Tab key stops here once: the arrows go along the tabs, Delete closes one. */
  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const all = [...e.currentTarget.querySelectorAll<HTMLElement>('[role="tab"]')];
    const i = all.indexOf(e.target as HTMLElement);
    if (i < 0) return;
    const to = { ArrowRight: (i + 1) % all.length, ArrowLeft: (i - 1 + all.length) % all.length, Home: 0, End: all.length - 1 }[e.key];
    if (to !== undefined) all[to].focus();
    else if (e.key === 'Delete' || e.key === 'Backspace') {
      onClose((k) => k === tabs[i]);
      requestAnimationFrame(() => row.current?.querySelector<HTMLElement>('[aria-selected="true"]')?.focus());
    } else return;
    e.preventDefault();
  };
  const [at, setAt] = useState<Ref | 'end' | null>(null);
  const over = (e: DragEvent, ref: Ref | 'end') => {
    if (!e.dataTransfer.types.includes(REF_MIME)) return;
    e.preventDefault();
    e.stopPropagation();
    if (ref === 'end') return setAt('end');
    const box = e.currentTarget.getBoundingClientRect();
    setAt(e.clientX < box.left + box.width / 2 ? ref : (tabs[tabs.indexOf(ref) + 1] ?? 'end'));
  };
  return (
    <header className="sh-top" data-drag-window>
      {!side && (
        <div className="sh-top-side">
          <IconButton icon={PanelLeft} label="Show sidebar" title={`Show sidebar (${MOD} \\)`} onMouseDown={(e) => e.preventDefault()} onClick={onSide} />
          <Menu entries={news}>
            <IconButton icon={Plus} label="New" />
          </Menu>
          <IconButton icon={Search} label="Search" title={`Search (${MOD} K)`} onClick={() => openPalette()} />
        </div>
      )}
      <IconButton className="sh-history" icon={ChevronLeft} label="Back" disabled={!back} onClick={() => router.history.back()} />
      <IconButton className="sh-history" icon={ChevronRight} label="Forward" disabled={!forward} onClick={() => router.history.forward()} />
      <div
        ref={row}
        className="sh-tabs"
        role="tablist"
        aria-label="Open tabs"
        onKeyDown={onKey}
        // A mouse wheel only turns one way.
        onWheel={(e) => !e.deltaX && (e.currentTarget.scrollLeft += e.deltaY)}
        data-testid="tabs"
        data-over={at === 'end' || undefined}
        onDragOver={(e) => over(e, 'end')}
        onDragLeave={(e) => !e.currentTarget.contains(e.relatedTarget as Node) && setAt(null)}
        onDrop={(e) => {
          const ref = e.dataTransfer.getData(REF_MIME);
          setAt(null);
          if (!ref) return;
          e.preventDefault();
          e.stopPropagation();
          if (getTabs().tabs.includes(ref)) setTabs(moveTab(getTabs(), ref, at === 'end' ? null : at));
          else go(ref, 'tab');
        }}
      >
        {tabs.map((key) => (
          <Tab
            key={key}
            info={info(key)}
            active={key === active}
            stop={key === (last ?? tabs[0])}
            only={tabs.length === 1}
            before={at === key}
            onShow={() => onShow(key)}
            onClose={() => onClose((k) => k === key)}
            onOthers={() => onClose((k) => k !== key)}
            onOver={(e) => over(e, key)}
          />
        ))}
      </div>
      <IconButton
        className="sh-plus"
        icon={Plus}
        label="New tab"
        onClick={() => openPalette({ how: 'tab' })}
      />
      <strong className="sh-phone-name">{active ? info(active).title : 'Cabinet'}</strong>
      <div className="sh-top-end">
        <div id="top-actions" />
        <IconButton className="sh-phone-only" icon={Search} label="Search" onClick={() => openPalette()} />
        {!rail && <IconButton className="sh-rail-show" icon={PanelRight} label="Show tools" onClick={onRail} />}
      </div>
    </header>
  );
}
