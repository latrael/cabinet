// Canvas export (#50): draws the real cards, arrows and labels into a PNG or a PDF.
//
// How: the node renderers and the arrow view render once into a detached element, exactly as on
// the page but unselected. Pictures are fetched and inlined as data URLs (remote images only
// when the server has them cached), and each card and arrow is serialised to XHTML. Each tile
// of the output is then an SVG image holding a `<foreignObject>` with the cards and arrows that
// reach it, the app's stylesheets and the canvas fonts (inlined, subset to the characters
// used), which the browser rasterises onto a `<canvas>`. Tiles keep every image small enough
// for Safari and let a 5,000-card canvas render piece by piece.

import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import type { CanvasDocument, CanvasEdge, CanvasFileRef, CanvasNode } from '@cabinet/core/canvas';
import { isKnownCanvasNode } from '@cabinet/core/canvas';
import type { Kind } from '@cabinet/core/kinds';
import type { Box } from '../lib/camera.ts';
import type { Resolver } from '../lib/markdown.ts';
import { EdgeView, labelWidth } from './EdgeLayer.tsx';
import { exportFileName, exportPlan, parseUnicodeRange, pdfPages, PDF_PAGE_LIMITS, rasterSize, SHADOW_SLACK, tiles, type ExportPlan, type PdfPaper } from './export-layout.ts';
import { intersects } from './geometry.ts';
import { CanvasKindsContext } from './kinds.ts';
import { LinkTitlesContext } from './link-titles.ts';
import { NodeView } from './NodeView.tsx';
import { isBackLayer } from './nodes/index.tsx';
import { buildPdf, deflate, rgbaToRgb, type PdfPageSpec } from './pdf.ts';

export interface ExportSource {
  name: string;
  doc: CanvasDocument;
  selection: ReadonlySet<string>;
  items: Record<string, CanvasFileRef>;
  linkTitles: Resolver;
  kinds: Kind[];
}

export type ExportTheme = 'light' | 'dark' | 'catalogue';

export interface ExportOptions {
  scope: 'all' | 'selection';
  format: 'png' | 'pdf';
  /** Output pixels per world pixel (PNG size; PDF sharpness). */
  scale: number;
  theme: ExportTheme;
  paper: PdfPaper;
}

export interface ExportResult {
  blob: Blob;
  filename: string;
  /** Pictures from the web the server had not cached, left out. */
  skippedRemote: number;
  /** Library pictures that could not be loaded, left out. */
  failed: number;
  /** Set when the image would have been too big and was drawn at a smaller scale. */
  scaledTo?: number;
  pages?: number;
  width?: number;
  height?: number;
}

export type ExportProgress = (done: number, total: number) => void;

const XHTML = 'http://www.w3.org/1999/xhtml';
const SVG = 'http://www.w3.org/2000/svg';
/** Font families the canvas draws with; only these are inlined. */
const FONT_FAMILIES = ['Libre Franklin Variable', 'Newsreader Variable'];

/** Plan an export without rendering: the size of the result, to show in the dialog. */
export function planExport(source: ExportSource, scope: ExportOptions['scope']): ExportPlan | null {
  return exportPlan(source.doc, scope === 'selection' ? source.selection : null, labelWidth);
}

export async function exportCanvas(source: ExportSource, options: ExportOptions, progress: ExportProgress = () => {}): Promise<ExportResult> {
  const plan = planExport(source, options.scope);
  if (!plan) throw new Error('There is nothing on the canvas to export');
  await document.fonts?.ready;
  const prepared = await prepare(plan, source, options);
  const filename = exportFileName(source.name, options.format, options.scope === 'selection');
  const notes = { skippedRemote: prepared.skippedRemote, failed: prepared.failed };

  if (options.format === 'png') {
    const size = rasterSize(plan.bounds, options.scale);
    const out = await renderArea(prepared, plan.bounds, size.scale, size.width, size.height, progress);
    const blob = await canvasBlob(out, 'image/png');
    release(out);
    return { blob, filename, ...notes, scaledTo: size.clamped ? size.scale : undefined, width: size.width, height: size.height };
  }

  const layouts = pdfPages(plan.bounds, options.paper);
  const pages: PdfPageSpec[] = [];
  let scaledTo: number | undefined;
  for (let i = 0; i < layouts.length; i++) {
    const page = layouts[i];
    const size = rasterSize(page.region, options.scale, PDF_PAGE_LIMITS);
    if (size.clamped) scaledTo = Math.min(scaledTo ?? Infinity, size.scale);
    const canvas = await renderArea(prepared, page.region, size.scale, size.width, size.height, (d, t) => progress(i + d / t, layouts.length));
    const rgba = canvas.getContext('2d')!.getImageData(0, 0, size.width, size.height).data;
    release(canvas);
    pages.push({ width: page.width, height: page.height, place: page.place, image: { width: size.width, height: size.height, filter: 'FlateDecode', data: await deflate(rgbaToRgb(rgba)) } });
    progress(i + 1, layouts.length);
  }
  const bytes = buildPdf(pages, { title: source.name });
  return { blob: new Blob([bytes as BlobPart], { type: 'application/pdf' }), filename, ...notes, scaledTo, pages: pages.length };
}

/** Save a blob as a download (the Mac app turns this into a file in Downloads). */
export function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.rel = 'noopener';
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

// ------------------------------------------------------------ preparing the cards

interface Piece {
  box: Box;
  markup: string;
}

interface Prepared {
  back: Piece[];
  front: Piece[];
  edges: Piece[];
  css: string;
  theme: ExportTheme;
  skippedRemote: number;
  failed: number;
  /** The inlined pictures, decoded and kept alive: WebKit only paints a picture inside an SVG image once it has decoded it. */
  pictures: HTMLImageElement[];
}

async function prepare(plan: ExportPlan, source: ExportSource, options: ExportOptions): Promise<Prepared> {
  const host = document.createElement('div');
  const root = createRoot(host);
  const byId = new Map(plan.nodes.map((n) => [n.id, n]));
  const itemFor = (n: CanvasNode) => (isKnownCanvasNode(n) && n.type === 'file' ? source.items[n.file] : undefined);
  const back = plan.nodes.filter(isBackLayer);
  const front = plan.nodes.filter((n) => !isBackLayer(n));
  flushSync(() =>
    root.render(
      <CanvasKindsContext.Provider value={source.kinds}>
        <LinkTitlesContext.Provider value={source.linkTitles}>
          <div data-layer="back">
            {back.map((n) => (
              <NodeView key={n.id} node={n} selected={false} moving={false} describedBy="" />
            ))}
          </div>
          <svg data-layer="edges">
            {plan.edges.map((e: CanvasEdge) => (
              <EdgeView key={e.id} edge={e} from={byId.get(e.fromNode)!} to={byId.get(e.toNode)!} selected={false} />
            ))}
          </svg>
          <div data-layer="front">
            {front.map((n) => (
              <NodeView key={n.id} node={n} item={itemFor(n)} selected={false} moving={false} describedBy="" />
            ))}
          </div>
        </LinkTitlesContext.Provider>
      </CanvasKindsContext.Provider>,
    ),
  );

  const { skippedRemote, failed } = await inlineImages(host, options.scale);
  const pictures = await Promise.all(
    [...new Set([...host.querySelectorAll('img')].map((img) => img.getAttribute('src') ?? ''))].filter(Boolean).map(async (src) => {
      const img = new Image();
      img.src = src;
      await img.decode().catch(() => {});
      return img;
    }),
  );
  // Nothing in the picture is interactive; drop what only matters on the page.
  for (const el of host.querySelectorAll('[tabindex], [role], [aria-describedby], [aria-pressed], [aria-label], [aria-roledescription]'))
    for (const a of ['tabindex', 'role', 'aria-describedby', 'aria-pressed', 'aria-label', 'aria-roledescription']) el.removeAttribute(a);
  for (const el of host.querySelectorAll('[hidden]')) el.remove();

  const xml = new XMLSerializer();
  const pieces = (layer: string, boxOf: (el: Element) => Box | undefined) =>
    [...host.querySelector(`[data-layer="${layer}"]`)!.children].flatMap((el) => {
      const box = boxOf(el);
      return box ? [{ box, markup: xml.serializeToString(el) }] : [];
    });
  const nodeBox = (el: Element) => {
    const n = byId.get(el.getAttribute('data-node-id') ?? '');
    return n ? { x: n.x, y: n.y - 24, width: n.width, height: n.height + 24 } : undefined;
  };
  const prepared: Prepared = {
    back: pieces('back', nodeBox),
    front: pieces('front', nodeBox),
    edges: pieces('edges', (el) => plan.edgeBoxes.get(el.getAttribute('data-edge-id') ?? '')),
    css: await exportCss(host.textContent ?? ''),
    theme: options.theme,
    skippedRemote,
    failed,
    pictures,
  };
  root.unmount();
  return prepared;
}

const dataUrls = new Map<string, Promise<string | null>>();

function fetchDataUrl(url: string): Promise<string | null> {
  let p = dataUrls.get(url);
  if (!p) {
    p = fetch(url, { credentials: 'same-origin' })
      .then((r) => (r.ok ? r.blob() : null))
      .then((blob) => (blob ? blobToDataUrl(blob) : null))
      .catch(() => null);
    dataUrls.set(url, p);
    // Failures are not remembered: the next export tries again.
    void p.then((v) => v === null && dataUrls.delete(url));
  }
  return p;
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

/**
 * Replace every picture's address with its data (an SVG image cannot load anything). Library
 * pictures come from the app; a remote picture only if the server has it cached (`cached=1`).
 * Thumbnails are asked for at a width that suits the scale.
 */
async function inlineImages(host: HTMLElement, scale: number): Promise<{ skippedRemote: number; failed: number }> {
  let skippedRemote = 0;
  let failed = 0;
  const width = Math.min(1600, Math.ceil((480 * Math.max(1, scale)) / 80) * 80);
  await Promise.all(
    [...host.querySelectorAll('img')].map(async (img) => {
      const src = img.getAttribute('src') ?? '';
      img.removeAttribute('loading');
      let url = src;
      let remote = false;
      if (src.startsWith('/thumbs?')) {
        const q = new URLSearchParams(src.slice('/thumbs?'.length));
        remote = /^https?:\/\//i.test(q.get('src') ?? '');
        q.set('w', String(width));
        if (remote) q.set('cached', '1');
        url = `/thumbs?${q}`;
      } else if (/^https?:\/\//i.test(src) && new URL(src).origin !== location.origin) {
        remote = true;
        url = '';
      }
      const data = url ? await fetchDataUrl(url) : null;
      if (data) {
        img.setAttribute('src', data);
        return;
      }
      if (remote) skippedRemote++;
      else failed++;
      img.removeAttribute('src');
      const cover = img.closest<HTMLElement>('.cv-cover');
      if (cover) cover.dataset.failed = 'true';
      else img.remove();
    }),
  );
  return { skippedRemote, failed };
}

// ------------------------------------------------------------ styles and fonts

function walkRules(rules: CSSRuleList, out: { css: string[]; fonts: CSSFontFaceRule[] }) {
  for (const rule of rules) {
    if (rule instanceof CSSFontFaceRule) out.fonts.push(rule);
    else out.css.push(rule.cssText);
  }
}

const unquote = (s: string) => s.trim().replace(/^['"]|['"]$/g, '');

/**
 * The app's stylesheets as one string, with the canvas fonts inlined as data URLs. Only font
 * files whose `unicode-range` covers a character in `text` are inlined.
 */
async function exportCss(text: string): Promise<string> {
  const found = { css: [] as string[], fonts: [] as CSSFontFaceRule[] };
  for (const sheet of document.styleSheets) {
    try {
      walkRules(sheet.cssRules, found);
    } catch {
      /* a cross-origin sheet: not ours */
    }
  }
  const codes = new Set<number>();
  for (const ch of text + ' 0123456789') codes.add(ch.codePointAt(0)!);
  const used = (rule: CSSFontFaceRule) => {
    const range = rule.style.getPropertyValue('unicode-range');
    if (!range) return true;
    const ranges = parseUnicodeRange(range);
    for (const c of codes) if (ranges.some(([a, b]) => c >= a && c <= b)) return true;
    return false;
  };
  const faces = await Promise.all(
    found.fonts
      .filter((r) => FONT_FAMILIES.includes(unquote(r.style.getPropertyValue('font-family'))) && used(r))
      .map(async (rule) => {
        const base = rule.parentStyleSheet?.href ?? location.href;
        let css = rule.cssText;
        for (const m of css.matchAll(/url\((['"]?)([^'")]+)\1\)/g)) {
          const data = await fetchDataUrl(new URL(m[2], base).href);
          if (!data) return '';
          css = css.replace(m[0], `url("${data}")`);
        }
        return css;
      }),
  );
  return [...faces, ...found.css].join('\n');
}

// ------------------------------------------------------------ rasterising

function sliceFor(pieces: Piece[], area: Box): string {
  let out = '';
  for (const p of pieces) if (intersects(area, p.box)) out += p.markup;
  return out;
}

function tileSvg(prepared: Prepared, world: Box, scale: number, width: number, height: number): string {
  const area = { x: world.x - SHADOW_SLACK, y: world.y - SHADOW_SLACK, width: world.width + SHADOW_SLACK * 2, height: world.height + SHADOW_SLACK * 2 };
  const tx = -world.x * scale;
  const ty = -world.y * scale;
  const css = prepared.css.replace(/]]>/g, ']] >');
  return (
    `<svg xmlns="${SVG}" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" data-theme="${prepared.theme}" data-fonts="${document.documentElement.dataset.fonts ?? 'mixed'}">` +
    `<style><![CDATA[${css}\n.cv-export{position:relative;width:${width}px;height:${height}px;overflow:hidden}]]></style>` +
    `<foreignObject x="0" y="0" width="${width}" height="${height}">` +
    `<div xmlns="${XHTML}" class="cv-root cv-export">` +
    // `zoom` rather than a scale transform: WebKit misplaces box shadows under a transform here.
    `<div class="cv-plane" style="left:${tx}px;top:${ty}px"><div style="position:absolute;left:0;top:0;zoom:${scale}">` +
    `<div class="cv-layer cv-layer-back">${sliceFor(prepared.back, area)}</div>` +
    `<svg xmlns="${SVG}" class="cv-edges" width="1" height="1">${sliceFor(prepared.edges, area)}</svg>` +
    `<div class="cv-layer cv-layer-front">${sliceFor(prepared.front, area)}</div>` +
    `</div></div></div></foreignObject></svg>`
  );
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('The browser could not draw the canvas'));
    img.src = src;
  });
}

const nextFrame = () => new Promise<void>((r) => requestAnimationFrame(() => r()));

/** Render a world area at `scale` onto a new `width` × `height` canvas, tile by tile. */
async function renderArea(prepared: Prepared, area: Box, scale: number, width: number, height: number, progress: ExportProgress): Promise<HTMLCanvasElement> {
  const out = document.createElement('canvas');
  out.width = width;
  out.height = height;
  const ctx = out.getContext('2d');
  if (!ctx) throw new Error('This browser cannot make an image that large');
  const parts = tiles(area, scale).filter((t) => t.px.x < width && t.px.y < height);
  for (let i = 0; i < parts.length; i++) {
    const { px, world } = parts[i];
    const w = Math.min(px.width, width - px.x);
    const h = Math.min(px.height, height - px.y);
    const svg = tileSvg(prepared, world, scale, w, h);
    const img = await loadImage(`data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`);
    ctx.drawImage(img, px.x, px.y, w, h);
    // WebKit paints the pictures inside an SVG image a moment after it loads: give it that
    // moment, then draw again (the second draw covers the first; the paper is opaque).
    if (svg.includes('<img')) {
      await nextFrame();
      await new Promise((r) => setTimeout(r, 250));
      ctx.drawImage(img, px.x, px.y, w, h);
    }
    progress(i + 1, parts.length);
  }
  return out;
}

function canvasBlob(canvas: HTMLCanvasElement, type: string): Promise<Blob> {
  return new Promise((resolve, reject) => {
    try {
      canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('This browser could not make the image'))), type);
    } catch (e) {
      reject(e instanceof Error ? e : new Error(String(e)));
    }
  });
}

/** Free a canvas's memory now rather than at the next garbage collection (Safari counts it). */
function release(canvas: HTMLCanvasElement) {
  canvas.width = 0;
  canvas.height = 0;
}
