import { cpSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export const SAMPLE = new URL('../../../sample-library', import.meta.url).pathname;

/**
 * Copy the sample library into a fresh temp dir. `canvases: false` leaves out the sample's
 * `canvases/` folder, for tests that start from a library with no canvases.
 */
export function tempSample(opts: { canvases?: boolean } = {}): { dir: string; cleanup: () => void } {
  const base = mkdtempSync(join(tmpdir(), 'cabinet-test-'));
  const dir = join(base, 'lib');
  cpSync(SAMPLE, dir, { recursive: true });
  if (opts.canvases === false) rmSync(join(dir, 'canvases'), { recursive: true, force: true });
  return { dir, cleanup: () => rmSync(base, { recursive: true, force: true }) };
}

export function tempDir(): { dir: string; cleanup: () => void } {
  const dir = mkdtempSync(join(tmpdir(), 'cabinet-test-'));
  return { dir, cleanup: () => rmSync(dir, { recursive: true, force: true }) };
}

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function waitFor<T>(fn: () => T | undefined | null | false, timeout = 5000): Promise<T> {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    const v = fn();
    if (v) return v;
    await sleep(50);
  }
  throw new Error('waitFor timed out');
}

/** A canvas as another tool might write it: tabs, odd key order, properties Cabinet does not know. */
export const FOREIGN_CANVAS = `{
\t"edges":[
\t\t{"label":"Supports","toEnd":"arrow","id":"e1","fromNode":"n1","fromSide":"left","toNode":"n2","toSide":"right","obsidianCurve":{"bend":0.4}}
\t],
\t"nodes":[
\t\t{"x":700,"y":150,"width":262,"height":140,"type":"file","id":"n1","file":"sources/japanese-listening-rooms.md","subpath":"#Content","knovumPinned":true},
\t\t{"type":"text","text":"Quiet, or just calm?","id":"n2","x":84,"y":62,"width":420,"height":60,"cabinetStyle":"plain","color":"4"},
\t\t{"id":"n3","type":"group","label":"Lighting","x":60,"y":156,"width":530,"height":306,"background":"attachments/x.png","backgroundStyle":"cover","meta":{"tags":["a","b"],"n":null}},
\t\t{"id":"n4","type":"link","url":"https://example.org/lamps","x":0,"y":0,"width":200,"height":100},
\t\t{"payload":{"html":"<b>embed</b>","sizes":[1,2.5,null]},"id":"n5","type":"knovum-embed","x":10,"y":20,"width":300,"height":200,"color":{"r":255}}
\t],
\t"metadata":{"version":"1.0-1.0","frontmatter":{}},
\t"obsidianViewport":[1,2,3]
}`;
