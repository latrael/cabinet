import { useEffect } from 'react';
import { Link, useNavigate, useParams, useSearch } from '@tanstack/react-router';
import { useQuery } from '@tanstack/react-query';
import { ApiError, canvasQuery } from '../lib/api.ts';
import { CanvasEditor, type CanvasEditorSlots } from '../canvas/CanvasEditor.tsx';
import { libraryDrawer } from '../canvas/LibraryDrawer.tsx';
import { AskToolButton, canvasPanels } from '../canvas/panels/CanvasPanels.tsx';

const slots: CanvasEditorSlots = { drawer: libraryDrawer, panels: canvasPanels, toolbarExtra: <AskToolButton /> };

/** `/canvases/$slug`: one canvas, full bleed. */
export function CanvasPage() {
  const { slug } = useParams({ from: '/canvases/$slug' });
  const { item: revealItem } = useSearch({ from: '/canvases/$slug' });
  const navigate = useNavigate();
  // Always load fresh on open (gcTime 0): the editor owns the document after that and
  // follows changes through canvas events, so a cached copy would only be stale.
  const q = useQuery({ ...canvasQuery(slug), gcTime: 0, staleTime: 0, refetchOnWindowFocus: false, refetchOnReconnect: false, retry: (n, e) => !(e instanceof ApiError && e.status < 500) && n < 1 });

  // `?item=` is read by the editor when it mounts; drop it then, so Back and reload keep the remembered view.
  useEffect(() => {
    if (q.isSuccess && revealItem) void navigate({ to: '/canvases/$slug', params: { slug }, search: {}, replace: true });
  }, [navigate, q.isSuccess, revealItem, slug]);

  if (q.isPending) return <div className="cv-root" data-testid="canvas-loading" aria-busy="true" />;
  if (q.isError) {
    const notFound = q.error instanceof ApiError && q.error.status === 404;
    return (
      <div className="cv-root cv-message" role="alert" data-testid={notFound ? 'canvas-not-found' : 'canvas-error'}>
        <div>
          <h1 className="font-serif text-[26px]">{notFound ? 'Canvas not found' : 'This canvas could not be opened'}</h1>
          <p className="mt-1 text-[14px] text-faded">{notFound ? 'It may have been renamed or deleted.' : q.error.message}</p>
          <Link to="/canvases" className="btn mt-4">
            All canvases
          </Link>
        </div>
      </div>
    );
  }
  return <CanvasEditor key={q.data.slug} detail={q.data} slots={slots} revealItem={revealItem} />;
}
