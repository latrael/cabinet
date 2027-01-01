// What a block shows, chosen while arranging: which kind, as what, which stage, how many, which canvas or page.
import type { ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Popover } from 'radix-ui';
import { LayoutGrid, List, Minus, Plus, SlidersHorizontal } from 'lucide-react';
import { groupField } from '@cabinet/core/kinds';
import type { HomeBlock } from '@cabinet/core/layout';
import { byRecent } from '../canvas/actions.ts';
import { canvasesQuery } from '../lib/api.ts';
import { useKinds } from '../lib/base.ts';
import { refOf, useRef1 } from '../lib/go.tsx';
import { openPalette } from '../lib/store.ts';
import { Face, IconButton, Pill, Segmented, Tile } from '../ui/ui.tsx';
import { useArrange } from './Frame.tsx';
import { patch } from './ops.ts';

/** The button among a block's tools that opens its options. */
function Options({ name, children }: { name: string; children: ReactNode }) {
  return (
    <Popover.Root>
      <Popover.Trigger asChild>
        <IconButton icon={SlidersHorizontal} label={`What ${name} shows`} title="What it shows" />
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content className="ui-pop hm-options" align="end" sideOffset={6} collisionPadding={8} aria-label={`What ${name} shows`}>
          {children}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

function Option({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="hm-option" role="group" aria-label={label}>
      <span aria-hidden>{label}</span>
      {children}
    </div>
  );
}

function HowMany({ block, limit }: { block: HomeBlock; limit: number }) {
  const { change } = useArrange();
  const set = (n: number) => change(patch(block.id, { limit: n }));
  return (
    <Option label="How many">
      <div className="ui-group hm-steps">
        <IconButton icon={Minus} label="One less" disabled={limit <= 1} onClick={() => set(limit - 1)} />
        <output>{limit}</output>
        <IconButton icon={Plus} label="One more" disabled={limit >= 20} onClick={() => set(limit + 1)} />
      </div>
    </Option>
  );
}

export function LimitOptions({ block, name, limit }: { block: HomeBlock; name: string; limit: number }) {
  return (
    <Options name={name}>
      <HowMany block={block} limit={limit} />
    </Options>
  );
}

export function KindOptions({ block, name, view, limit }: { block: HomeBlock; name: string; view: 'cards' | 'list'; limit: number }) {
  const { change } = useArrange();
  const kinds = useKinds();
  const kind = kinds.find((k) => k.id === block.kind);
  const group = groupField(kind);
  const stage = group && block.where?.[group.id];
  const only = (name?: string) => {
    const { [group!.id]: _, ...rest } = block.where ?? {};
    const where = name ? { ...rest, [group!.id]: name } : rest;
    change(patch(block.id, { where: Object.keys(where).length ? where : undefined }));
  };
  return (
    <Options name={name}>
      <Option label="Kind">
        <div className="hm-choices">
          {kinds.map((k) => (
            <button
              key={k.id}
              type="button"
              className="hm-choice"
              aria-pressed={k.id === block.kind}
              // Its title and stage were about the other kind.
              onClick={() => k.id !== block.kind && change(patch(block.id, { kind: k.id, title: undefined, where: undefined }))}
            >
              <Tile icon={k.icon} color={k.color} size="xs" />
              {k.plural}
            </button>
          ))}
        </div>
      </Option>
      {!!group?.options?.length && (
        <Option label={group.label}>
          <div className="hm-choices">
            <button type="button" className="hm-choice" aria-pressed={!stage} onClick={() => only()}>
              Any
            </button>
            {group.options.map((o) => (
              <button key={o.name} type="button" className="hm-choice" data-pill aria-pressed={stage?.toLowerCase() === o.name.toLowerCase()} onClick={() => only(o.name)}>
                <Pill {...o} size="sm" />
              </button>
            ))}
          </div>
        </Option>
      )}
      <Option label="As">
        <Segmented
          label="As"
          value={view}
          options={[
            { value: 'cards', label: 'Cards', icon: LayoutGrid },
            { value: 'list', label: 'List', icon: List },
          ]}
          onChange={(v) => change(patch(block.id, { view: v }))}
        />
      </Option>
      <HowMany block={block} limit={limit} />
    </Options>
  );
}

export function CanvasOptions({ block, name, shown }: { block: HomeBlock; name: string; shown?: string }) {
  const { change } = useArrange();
  const canvases = byRecent(useQuery(canvasesQuery).data ?? []);
  return (
    <Options name={name}>
      <Option label="Canvas">
        <div className="hm-choices" data-list>
          {canvases.map((c) => (
            <button key={c.slug} type="button" className="hm-choice" aria-pressed={c.slug === shown} onClick={() => change(patch(block.id, { canvas: c.slug, title: undefined }))}>
              <Tile icon="frame" color="teal" size="xs" />
              <span className="ui-name">{c.name}</span>
            </button>
          ))}
        </div>
      </Option>
    </Options>
  );
}

export function ProgressOptions({ block, name }: { block: HomeBlock; name: string }) {
  const { change } = useArrange();
  const info = useRef1(block.item ?? 'home');
  const pick = () => openPalette({ pick: { title: 'Show the progress of', onPick: (item) => change(patch(block.id, { item: refOf(item) })) } });
  return (
    <Options name={name}>
      <Option label="Of">
        <div className="hm-choices" data-list>
          <button type="button" className="hm-choice" aria-pressed={!block.item} onClick={() => change(patch(block.id, { item: undefined }))}>
            Whatever is under way
          </button>
          {block.item && (
            <button type="button" className="hm-choice" aria-pressed onClick={pick}>
              <Face info={info} size="xs" />
              <span className="ui-name">{info.title}</span>
            </button>
          )}
          <Popover.Close className="hm-choice" onClick={pick}>
            <Plus strokeWidth={1.8} aria-hidden />
            {block.item ? 'Another page' : 'One page'}
          </Popover.Close>
        </div>
      </Option>
    </Options>
  );
}
