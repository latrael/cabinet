import { linkKey } from '@cabinet/core/links';
import { linkResolver } from '../editor/resolver.ts';
import { detailResolver, escapeHtml, renderMarkdown, sectionUnder } from './markdown.ts';

/** A note inside a note inside a note is enough; deeper ones stay links. */
const MAX_DEPTH = 2;

/** Load the notes that `![[note]]` shows in place. `onSize` runs when something changed height. */
export function fillEmbeds(root: HTMLElement, onSize?: () => void, depth = 0) {
  for (const el of root.querySelectorAll<HTMLElement>('[data-embed-note]:not([data-filled])')) {
    el.dataset.filled = '';
    const { embedNote: id, heading } = el.dataset;
    void linkResolver.note(id!).then((d) => {
      if (!d) return;
      const body = heading ? sectionUnder(d.item.body, heading) : d.item.body;
      const title = `<a class="wikilink embed-note-title" data-id="${escapeHtml(d.item.id)}" data-type="note"${heading ? ` data-heading="${escapeHtml(heading)}"` : ''} href="/notes/${escapeHtml(d.item.id)}">${escapeHtml(d.item.title)}</a>`;
      if (depth >= MAX_DEPTH) el.innerHTML = title;
      else {
        const html = body === null ? `<p class="embed-missing">There is no heading called “${escapeHtml(heading!)}” in this note.</p>` : renderMarkdown(body, detailResolver(d, linkKey), { note: true, kinds: linkResolver.kinds });
        el.innerHTML = `${title}<div class="prose-cabinet md-note embed-note-body">${html}</div>`;
        fillEmbeds(el, onSize, depth + 1);
      }
      onSize?.();
    });
  }
}
