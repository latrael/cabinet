import { execFile } from 'node:child_process';
import { accessSync, constants, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { formatTimestamp } from './web.ts';

/**
 * YouTube captions through yt-dlp (PRD §5.2). The binary comes from `CABINET_YTDLP` or `yt-dlp`
 * on PATH; when neither exists transcripts are skipped silently.
 */
export function findYtDlp(env: NodeJS.ProcessEnv = process.env): string | null {
  const executable = (p: string) => {
    try {
      accessSync(p, constants.X_OK);
      return true;
    } catch {
      return false;
    }
  };
  const explicit = env.CABINET_YTDLP?.trim();
  if (explicit) return executable(explicit) ? explicit : null;
  for (const dir of (env.PATH ?? '').split(delimiter).filter(Boolean)) {
    for (const name of process.platform === 'win32' ? ['yt-dlp.exe', 'yt-dlp'] : ['yt-dlp']) {
      const p = join(dir, name);
      if (executable(p)) return p;
    }
  }
  return null;
}

/** Download the English captions of a video as VTT and return them as plain text, or null. */
export async function fetchYouTubeTranscript(url: string, opts: { bin?: string | null; timeoutMs?: number } = {}): Promise<string | null> {
  const bin = opts.bin === undefined ? findYtDlp() : opts.bin;
  if (!bin) return null;
  const dir = mkdtempSync(join(tmpdir(), 'cabinet-yt-'));
  try {
    const args = [
      '--skip-download',
      '--write-auto-subs',
      '--write-subs',
      '--sub-langs',
      'en.*,en',
      '--sub-format',
      'vtt',
      '--no-playlist',
      '--quiet',
      '--no-warnings',
      '-o',
      join(dir, '%(id)s'),
      url,
    ];
    await new Promise<void>((resolve, reject) => {
      execFile(
        bin,
        args,
        {
          timeout: opts.timeoutMs ?? 90_000,
          maxBuffer: 4 * 1024 * 1024,
          cwd: dir,
        },
        (err) => (err ? reject(err) : resolve()),
      );
    }).catch((e) => {
      // yt-dlp exits non-zero for some warnings even after writing subtitles; use what it wrote.
      if (!readdirSync(dir).some((f) => f.endsWith('.vtt'))) throw e;
    });
    const file = pickSubtitle(readdirSync(dir).filter((f) => f.endsWith('.vtt')));
    if (!file) return null;
    const text = vttToText(readFileSync(join(dir, file), 'utf8'));
    return text.trim() ? text : null;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** Prefer plain `en`, then the original-language English track, then any English variant. */
function pickSubtitle(files: string[]): string | undefined {
  const lang = (f: string) => /\.([\w-]+)\.vtt$/.exec(f)?.[1] ?? '';
  const rank = (f: string) => {
    const l = lang(f);
    if (l === 'en') return 0;
    if (l === 'en-orig') return 1;
    if (/^en-(US|GB)$/i.test(l)) return 2;
    if (l.startsWith('en')) return 3;
    return 9;
  };
  return [...files].sort((a, b) => rank(a) - rank(b))[0];
}

const ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  '#39': "'",
};

function decodeEntities(s: string): string {
  return s.replace(/&(#\d+|#x[0-9a-f]+|[a-z]+);/gi, (m, e: string) => {
    if (ENTITIES[e.toLowerCase()]) return ENTITIES[e.toLowerCase()];
    if (e[0] === '#') {
      const code = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : m;
    }
    return m;
  });
}

function parseTime(t: string): number {
  const parts = t.trim().split(':').map(Number);
  return parts.reduce((acc, p) => acc * 60 + p, 0);
}

/**
 * Cues of a WebVTT file: start time and text lines. Cues are found by their timing lines rather
 * than by blank lines, so files whose whitespace-only lines were trimmed still parse. Cue
 * identifiers and NOTE / STYLE / REGION blocks are skipped.
 */
function parseCues(vtt: string): Array<{ at: number; text: string[] }> {
  const rows = vtt.replace(/\r\n?/g, '\n').split('\n');
  const cues: Array<{ at: number; text: string[] }> = [];
  let cur: { at: number; text: string[] } | null = null;
  let inBlock = false; // NOTE, STYLE, REGION or the header
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    const blankBefore = i === 0 || !rows[i - 1].trim();
    if (row.includes('-->')) {
      // A non-blank line right before the timing line, after a blank line, is a cue identifier.
      if (cur && i > 0 && rows[i - 1].trim() && (i < 2 || !rows[i - 2].trim()) && cur.text.at(-1) === rows[i - 1]) cur.text.pop();
      cur = { at: parseTime(row.split('-->')[0]), text: [] };
      cues.push(cur);
      inBlock = false;
      continue;
    }
    if (!row.trim()) {
      if (inBlock) inBlock = false;
      continue;
    }
    if (i === 0 && row.startsWith('WEBVTT')) {
      inBlock = true;
      continue;
    }
    if (blankBefore && /^(NOTE|STYLE|REGION)\b/.test(row)) {
      inBlock = true;
      continue;
    }
    if (inBlock || !cur) continue;
    cur.text.push(row);
  }
  return cues;
}

/**
 * WebVTT to readable text with a `[mm:ss]` stamp at the start of each paragraph. YouTube's
 * auto-captions roll: every cue repeats the previous line before adding a new one, and short
 * cues repeat the whole display. Lines already emitted recently are dropped.
 */
export function vttToText(vtt: string, opts: { paragraphSeconds?: number } = {}): string {
  const paragraphSeconds = opts.paragraphSeconds ?? 30;
  const cues = parseCues(vtt);
  const lines: Array<{ at: number; text: string }> = [];
  const recent: string[] = [];
  for (const cue of cues) {
    const at = cue.at;
    for (const raw of cue.text) {
      const text = decodeEntities(raw.replace(/<[^>]*>/g, ''))
        .replace(/\s+/g, ' ')
        .trim();
      if (!text) continue;
      if (recent.includes(text)) continue;
      // A rolling line sometimes arrives as a prefix of what follows; replace it instead of repeating.
      const last = lines.at(-1);
      if (last && text.startsWith(last.text) && at - last.at < 10) {
        last.text = text;
        recent[recent.length - 1] = text;
        continue;
      }
      lines.push({ at, text });
      recent.push(text);
      if (recent.length > 4) recent.shift();
    }
  }
  const paragraphs: Array<{ at: number; text: string }> = [];
  let prevAt = -Infinity;
  for (const l of lines) {
    const cur = paragraphs.at(-1);
    const sentenceEnd = !!cur && /[.!?…]["')\]]?$/.test(cur.text);
    const elapsed = cur ? l.at - cur.at : Infinity;
    const pause = l.at - prevAt >= 15;
    if (!cur || pause || (elapsed >= paragraphSeconds && sentenceEnd) || elapsed >= paragraphSeconds * 2) paragraphs.push({ at: l.at, text: l.text });
    else cur.text += ' ' + l.text;
    prevAt = l.at;
  }
  return paragraphs.map((p) => `[${formatTimestamp(p.at)}] ${p.text}`).join('\n\n');
}
