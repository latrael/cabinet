// What Cabinet knows about a page by itself, under its fields: who points here, its tasks, dates, folder, source, canvases.
import { Link } from '@tanstack/react-router';
import { useQuery } from '@tanstack/react-query';
import { CalendarDays, CircleCheck, Clock, ExternalLink, Folder, Frame, Globe, Library, NotebookPen, Waypoints } from 'lucide-react';
import { folderName, folderOfPath } from '@cabinet/core/notes';
import { itemCanvasesQuery } from '../lib/api.ts';
import { RefLink } from '../lib/go.tsx';
import { iconOf } from '../lib/icons.ts';
import { host, longDate, relTime } from '../lib/meta.ts';
import { openTool } from '../shell/beside.ts';
import { ItemChip, Tile } from '../ui/ui.tsx';
import { Row } from './Fields.tsx';
import { usePointingHere } from './links.ts';
import type { PageModel } from './model.ts';

/** As many as fit without pushing the rest out of sight. */
const MANY = 8;

/** Items that name this one in a field of theirs, by kind: a person's projects, a class's lectures. */
function PointingHere({ page }: { page: PageModel }) {
  const groups = usePointingHere(page.item.id, page.item.slug);
  return groups.map(({ kind, items }) => (
    <Row key={kind.id} icon={iconOf(kind.icon)} label={items.length === 1 ? kind.name : kind.plural} count={items.length > 1 ? items.length : undefined}>
      {items.slice(0, MANY).map((i) => (
        <ItemChip key={i.id} item={i} />
      ))}
      {items.length > MANY && (
        <button type="button" className="pg-more" onClick={() => openTool('links')}>
          {items.length - MANY} more
        </button>
      )}
    </Row>
  ));
}

/** The canvases it is on. Each opens with its card selected and in view. Nothing when there are none. */
export function OnCanvases({ id }: { id: string }) {
  const list = useQuery(itemCanvasesQuery(id)).data ?? [];
  if (!list.length) return null;
  return (
    <Row icon={Frame} label="On canvases" count={list.length} testid="on-canvases">
      {list.map((c) => (
        <Link key={c.slug} to="/canvases/$slug" params={{ slug: c.slug }} search={{ item: id }} className="ui-chip" data-canvas={c.slug}>
          <Tile icon="frame" color="teal" size="xs" />
          <span>{c.name}</span>
          {c.nodeIds.length > 1 && <small className="ui-muted">{c.nodeIds.length} cards</small>}
        </Link>
      ))}
    </Row>
  );
}

export function Facts({ page, tasks, onTasks }: { page: PageModel; tasks: { done: number; all: number }; onTasks: () => void }) {
  const { item, summary } = page;
  const folder = item.type === 'note' ? folderOfPath(item.path) : '';
  const source = ((item.frontmatter as Record<string, unknown>).source ?? {}) as { published?: string };
  return (
    <>
      <PointingHere page={page} />
      {tasks.all > 0 && (
        <Row icon={CircleCheck} label="Tasks">
          <button type="button" className="pg-val" onClick={onTasks}>
            {tasks.done} of {tasks.all} done
          </button>
        </Row>
      )}
      {summary.url && (
        <Row icon={Globe} label="Source">
          <a className="pg-val" href={summary.url} target="_blank" rel="noreferrer" title={summary.url}>
            {summary.site ?? host(summary.url)} <ExternalLink aria-hidden />
          </a>
        </Row>
      )}
      {source.published && (
        <Row icon={NotebookPen} label="Published">
          <span className="pg-val">{longDate(source.published)}</span>
        </Row>
      )}
      {item.collections.length > 0 && (
        <Row icon={Library} label="Collections">
          {item.collections.map((c) => (
            <span key={c} className="pg-val">
              {c}
            </span>
          ))}
        </Row>
      )}
      <Row icon={Clock} label="Changed">
        <span className="pg-val" title={longDate(item.updated)}>
          {Date.now() - Date.parse(item.updated) < 7 * 86_400_000 ? relTime(item.updated) : longDate(item.updated)}
        </span>
      </Row>
      <Row icon={CalendarDays} label={summary.url || summary.attachment ? 'Saved' : 'Made'}>
        <span className="pg-val">{longDate(item.created)}</span>
      </Row>
      {folder && (
        <Row icon={Folder} label="Folder">
          <RefLink to={`folder:${folder}`} className="ui-chip" title={folder}>
            <Tile icon="folder" color="gray" size="xs" />
            <span>{folderName(folder)}</span>
          </RefLink>
        </Row>
      )}
      <OnCanvases id={item.id} />
      <button type="button" className="pg-more" onClick={() => openTool('graph')}>
        <Waypoints strokeWidth={1.8} aria-hidden /> See what it is connected to
      </button>
    </>
  );
}
