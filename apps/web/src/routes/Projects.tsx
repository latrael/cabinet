import { useState } from 'react';
import { Link } from '@tanstack/react-router';
import { useQuery } from '@tanstack/react-query';
import { ChevronRight, FolderPlus, Plus, Shapes } from 'lucide-react';
import { itemThumb } from '@cabinet/core/project';
import { api, projectPreviewsQuery, thumbUrl, type ItemSummary, type ProjectWithPreview } from '../lib/api.ts';
import { acceptLibraryItemDrag, readLibraryItemDrag } from '../lib/library-drag.ts';
import { TYPE_LABEL } from '../lib/meta.ts';
import { openNewProject } from '../lib/store.ts';
import './project-folders.css';

interface CollectionSummary {
  name: string;
  count: number;
  doc: ItemSummary | null;
  sample: ItemSummary[];
}

export function ProjectsPage() {
  const projects = useQuery(projectPreviewsQuery);
  const collections = useQuery({ queryKey: ['collections'], queryFn: () => api<{ collections: CollectionSummary[] }>('/api/collections') });
  const items = projects.data?.items ?? [];
  const active = items.filter((p) => (p.projectStatus ?? 'active') === 'active');
  const paused = items.filter((p) => p.projectStatus === 'paused');
  const done = items.filter((p) => p.projectStatus === 'done');

  return (
    <div>
      <header className="mb-6 flex flex-wrap items-end gap-3">
        <div className="mr-auto">
          <h1 className="font-serif text-[30px] leading-tight">Projects</h1>
          <p className="text-[14px] text-faded">Gather material into sections, keep notes, questions and a checklist.</p>
        </div>
        <button className="btn btn-primary" onClick={() => openNewProject()} data-testid="new-project">
          <Plus size={14} aria-hidden /> New project
        </button>
      </header>

      <section className="mb-9" aria-labelledby="active-projects">
        <h2 id="active-projects" className="section-title">Active</h2>
        {projects.isSuccess && active.length === 0 && <p className="mt-3 text-[14px] text-faded">No active projects.</p>}
        {projects.isError && <p role="status" className="mt-3 text-[14px] text-alert">Projects could not be loaded.</p>}
        <div className="project-folders">
          {active.map((p, i) => <ProjectFolder key={p.id} project={p} index={i} />)}
          <NewProjectFolder />
        </div>
      </section>

      {paused.length > 0 && (
        <section className="mb-9" aria-labelledby="paused-projects">
          <h2 id="paused-projects" className="section-title">Paused</h2>
          <div className="project-folders">
            {paused.map((p, i) => <ProjectFolder key={p.id} project={p} index={i} />)}
          </div>
        </section>
      )}

      {done.length > 0 && (
        <details className="project-archive mb-9">
          <summary className="section-title">
            <ChevronRight size={15} aria-hidden />
            Archive <span className="font-normal text-faded">({done.length})</span>
          </summary>
          <div className="project-folders">
            {done.map((p, i) => <ProjectFolder key={p.id} project={p} index={i} />)}
          </div>
        </details>
      )}

      {!!collections.data?.collections.length && (
        <section aria-labelledby="project-collections">
          <div className="section-title flex items-baseline justify-between gap-3">
            <h2 id="project-collections" className="[font:inherit] tracking-[inherit]">Collections</h2>
            <Link to="/collections" className="text-[12px] font-medium tracking-normal text-ink-soft normal-case hover:text-lamp">All collections</Link>
          </div>
          <div className="project-collection-chips">
            {collections.data.collections.map((c) => <CollectionChip key={c.name} collection={c} />)}
          </div>
        </section>
      )}
    </div>
  );
}

const statusLabel = { active: 'Active', paused: 'Paused', done: 'Done' };

function ProjectFolder({ project: p, index }: { project: ProjectWithPreview; index: number }) {
  const { entries, itemCount, checklist } = p.preview;
  const status = p.projectStatus ?? 'active';
  return (
    <Link
      to="/item/$id"
      params={{ id: p.id }}
      className="project-folder"
      data-item={p.slug}
      data-project-status={status}
      data-tab={index % 3}
    >
      <div className="project-folder-back" aria-hidden="true" />
      <div className="project-folder-sheets" aria-hidden="true">
        {entries.map((entry) => (
          <div className="project-folder-sheet" key={entry.id}>
            <div className="min-w-0 flex-1">
              <div className="project-folder-sheet-type">{TYPE_LABEL[entry.type]}</div>
              <p className="truncate font-serif text-[15px] leading-tight">{entry.title}</p>
              {(entry.why || entry.excerpt) && <p className="truncate font-serif text-[13px] text-ink-soft italic">{entry.why || entry.excerpt}</p>}
            </div>
            {entry.thumb && <img src={entry.thumb} alt="" loading="lazy" draggable={false} />}
          </div>
        ))}
      </div>
      <div className="project-folder-front">
        <div className="project-folder-plate">
          <h3 className="font-serif text-[20px] leading-tight">{p.title}</h3>
          <p className="project-folder-metadata">
            <span>{itemCount} {itemCount === 1 ? 'item' : 'items'}</span>
            {checklist.total > 0 && <span>{checklist.done} of {checklist.total} done</span>}
            <span className="project-folder-status">{statusLabel[status]}</span>
          </p>
        </div>
      </div>
    </Link>
  );
}

function NewProjectFolder() {
  const [over, setOver] = useState(false);
  return (
    <button
      type="button"
      className="project-folder-new"
      onClick={() => openNewProject()}
      onDragOver={(e) => {
        if (acceptLibraryItemDrag(e)) setOver(true);
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver(false);
      }}
      onDrop={(e) => {
        setOver(false);
        if (!acceptLibraryItemDrag(e)) return;
        const item = readLibraryItemDrag(e.dataTransfer);
        if (item) openNewProject(item);
      }}
      data-drag-over={over || undefined}
      data-testid="new-project-folder"
    >
      <FolderPlus size={24} strokeWidth={1.5} aria-hidden />
      <span className="font-semibold">New project</span>
      <span className="text-[12px] text-faded">Drop a library item to start</span>
    </button>
  );
}

function CollectionChip({ collection: c }: { collection: CollectionSummary }) {
  const cover = c.doc?.cover ?? c.sample.map(itemThumb).find(Boolean);
  return (
    <Link to="/collections/$name" params={{ name: c.name }} className="project-collection-chip">
      <span className="project-collection-cover" aria-hidden="true">
        {cover ? <img src={thumbUrl(cover, 120)} alt="" loading="lazy" /> : <Shapes size={14} />}
      </span>
      <span className="min-w-0">
        <span className="block truncate font-medium">{c.name}</span>
        <span className="block text-[11px] text-faded">{c.count} {c.count === 1 ? 'item' : 'items'}</span>
      </span>
    </Link>
  );
}
