import { useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, Loader2, Pencil, X } from 'lucide-react';
import {
  acceptProfileSuggestion,
  ApiError,
  dismissProfileSuggestion,
  profileKeys,
  profileQuery,
  profileSuggestionsQuery,
  saveProfile,
  type ProfileSuggestion,
  type ProfileView,
} from '../lib/api.ts';
import { renderMarkdown } from '../lib/markdown.ts';
import { relTime } from '../lib/meta.ts';
import { toast } from '../lib/store.ts';
import { Editor } from '../editor/Editor.tsx';
import './profile.css';

/** The section skeleton from the PRD (§7). Same as `PROFILE_TEMPLATE` in core. */
export const PROFILE_TEMPLATE = `# How I work

## Who I am

## How I think and build

## How I like documents and writing

## How I like code and engineering

## How I want AI to work with me

## What I'm into right now
`;

/** The H1 of the profile and the rest of the text, so the title can be the page's title. */
function splitTitle(text: string): { title: string | null; rest: string } {
  const m = /^\s*#\s+(.+?)\s*#*\s*$/m.exec(text);
  if (!m || text.slice(0, m.index).trim()) return { title: null, rest: text };
  return { title: m[1], rest: text.slice(m.index + m[0].length) };
}

const fmtBytes = (n: number) => n.toLocaleString('en-US');

function Meter({ view }: { view: ProfileView }) {
  const pct = Math.min(100, Math.round((view.injectedBytes / view.cap) * 100));
  return (
    <div className="profile-meter" data-testid="profile-meter" data-truncated={view.truncated || undefined}>
      Sent to new threads: {fmtBytes(view.injectedBytes)} of {fmtBytes(view.cap)} bytes
      <div className="profile-bar" role="meter" aria-label="Bytes sent to new threads" aria-valuemin={0} aria-valuemax={view.cap} aria-valuenow={view.injectedBytes}>
        <i style={{ width: `${pct}%` }} />
      </div>
      {view.truncated && <p className="profile-warn">Too long: some sections are left out. Cut it down so all of it reaches new threads.</p>}
      {view.words > 0 && <p className="profile-words">{view.words.toLocaleString('en-US')} words in the whole page.</p>}
    </div>
  );
}

function SuggestionCard({ s, onResolved }: { s: ProfileSuggestion; onResolved: (v?: ProfileView) => void }) {
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState(s.change);
  const [busy, setBusy] = useState(false);
  const run = async (fn: () => Promise<ProfileView | { ok: true }>, done: string) => {
    setBusy(true);
    try {
      const r = await fn();
      toast(done, { tone: 'ok' });
      onResolved('hash' in r ? r : undefined);
    } catch (e) {
      toast((e as Error).message, { tone: 'error' });
      setBusy(false);
    }
  };
  return (
    <article className="profile-sugg card" data-testid="profile-suggestion" data-id={s.id}>
      <div className="profile-from">
        From {s.agent}
        {s.threadTitle && <> · “{s.threadTitle}”</>}
        {s.created && <> · {relTime(s.created)}</>}
      </div>
      {editing ? (
        <>
          <span className="label mb-1 block">{s.section}</span>
          <textarea className="field mb-2 font-serif" rows={4} value={text} onChange={(e) => setText(e.target.value)} aria-label="Edit the suggested change" autoFocus />
        </>
      ) : (
        <div className="profile-change">
          <span className="profile-section">{s.section}:</span> <ins>{s.change}</ins>
        </div>
      )}
      {s.reason && <p className="profile-reason">{s.reason}</p>}
      {s.quote && <blockquote className="profile-quote">“{s.quote}”</blockquote>}
      <div className="profile-actions">
        {editing ? (
          <>
            <button type="button" className="btn btn-sm profile-accept" disabled={busy || !text.trim()} onClick={() => void run(() => acceptProfileSuggestion(s.id, text.trim()), 'Added to your profile')}>
              <Check size={13} aria-hidden /> Accept edited
            </button>
            <button type="button" className="btn btn-sm btn-quiet" onClick={() => (setEditing(false), setText(s.change))}>
              Cancel
            </button>
          </>
        ) : (
          <>
            <button type="button" className="btn btn-sm profile-accept" disabled={busy} onClick={() => void run(() => acceptProfileSuggestion(s.id), 'Added to your profile')}>
              <Check size={13} aria-hidden /> Accept
            </button>
            <button type="button" className="btn btn-sm" disabled={busy} onClick={() => setEditing(true)}>
              <Pencil size={13} aria-hidden /> Edit
            </button>
            <button type="button" className="btn btn-sm" disabled={busy} onClick={() => void run(() => dismissProfileSuggestion(s.id), 'Dismissed')}>
              <X size={13} aria-hidden /> Dismiss
            </button>
          </>
        )}
      </div>
    </article>
  );
}

function EmptyProfile({ onStart, busy }: { onStart: () => void; busy: boolean }) {
  return (
    <div className="profile-doc profile-empty" data-testid="profile-empty">
      <h2>No profile yet</h2>
      <p>
        This page tells every new AI thread how you work: who you are, how you think, how you like writing and code, and how AI should work with you. Keep it short and true; only the
        first {fmtBytes(1500)} bytes are sent.
      </p>
      <p>
        The easiest way to write version 1 is the interview in <code>profile-interview.md</code>: a Claude session asks the questions one section at a time, you answer however is easiest,
        and Claude drafts the page for you to edit here.
      </p>
      <p>Or start from the empty sections and fill them in yourself.</p>
      <button type="button" className="btn btn-primary" onClick={onStart} disabled={busy} data-testid="profile-template">
        Start from template
      </button>
    </div>
  );
}

export function ProfilePage() {
  const qc = useQueryClient();
  const profile = useQuery(profileQuery);
  const suggestions = useQuery(profileSuggestionsQuery);
  const [draft, setDraft] = useState<string | null>(null);
  const [base, setBase] = useState<string | undefined>(undefined);
  const [conflict, setConflict] = useState<ProfileView | null>(null);
  const [busy, setBusy] = useState(false);
  const view = profile.data;
  const editing = draft !== null;
  const empty = !!view && (!view.exists || !view.text.trim());

  const { title, rest } = splitTitle(editing ? draft : (view?.text ?? ''));
  const html = useMemo(() => renderMarkdown(rest, () => null), [rest]);

  const set = (v: ProfileView) => qc.setQueryData(profileKeys.profile, v);
  const startEdit = (text = view?.text ?? '', hash = view?.hash) => {
    setDraft(text);
    setBase(hash);
    setConflict(null);
  };
  const save = async (text: string, baseHash: string | undefined, quiet = false): Promise<ProfileView | null> => {
    setBusy(true);
    try {
      const v = await saveProfile(text, baseHash);
      set(v);
      setDraft(null);
      setConflict(null);
      if (!quiet) toast('Profile saved', { tone: 'ok' });
      return v;
    } catch (e) {
      if (e instanceof ApiError && e.status === 409 && e.data?.current) setConflict(e.data.current as ProfileView);
      else toast((e as Error).message, { tone: 'error' });
      return null;
    } finally {
      setBusy(false);
    }
  };
  const fromTemplate = async () => {
    const v = await save(PROFILE_TEMPLATE, view?.exists ? view.hash : undefined, true);
    if (v) startEdit(v.text, v.hash);
  };
  const resolved = (v?: ProfileView) => {
    if (v) set(v);
    void qc.invalidateQueries({ queryKey: profileKeys.profile });
  };

  const pending = (suggestions.data ?? []).filter((s) => s.status === 'pending');

  return (
    <div className="profile-page">
      <h1 className="page-title" data-testid="profile-title">
        {title ?? 'How you work'}
      </h1>
      <p className="page-lede">Every new thread in nabilcode reads this page. Keep it short and true.</p>
      <div className="profile-grid">
        <section className="min-w-0" aria-label="Profile">
          {profile.isPending && <Loader2 className="animate-spin text-faded" aria-label="Loading" />}
          {profile.isError && <p role="alert">The profile could not be loaded.</p>}
          {view && empty && !editing && <EmptyProfile busy={busy} onStart={() => void fromTemplate()} />}
          {view && editing && (
            <div className="profile-editing">
              {conflict && (
                <div className="profile-conflict" role="alert" data-testid="profile-conflict">
                  <p>The profile changed while you were editing (an accepted suggestion or another editor). Your text is still here.</p>
                  <div className="profile-actions">
                    <button type="button" className="btn btn-sm" onClick={() => startEdit(conflict.text, conflict.hash)}>
                      Load the new version
                    </button>
                    <button type="button" className="btn btn-sm" onClick={() => void save(draft, conflict.hash)}>
                      Save mine over it
                    </button>
                  </div>
                </div>
              )}
              <div className="profile-doc profile-editor" data-testid="profile-editor">
                <Editor value={draft} onChange={setDraft} onSave={() => void save(draft, base)} ariaLabel="Profile" minHeight="420px" autoFocus />
              </div>
              <div className="profile-actions mt-3">
                <button type="button" className="btn btn-primary" disabled={busy} onClick={() => void save(draft, base)} data-testid="profile-save">
                  Save
                </button>
                <button type="button" className="btn btn-quiet" onClick={() => (setDraft(null), setConflict(null))}>
                  Cancel
                </button>
                <span className="ml-auto self-center text-[12.5px] text-faded">{new TextEncoder().encode(draft).length.toLocaleString('en-US')} bytes in the file</span>
              </div>
            </div>
          )}
          {view && !empty && !editing && (
            <>
              <div className="profile-doc" data-testid="profile-doc" dangerouslySetInnerHTML={{ __html: html }} />
              <div className="profile-actions mt-3">
                <button type="button" className="btn" onClick={() => startEdit()} data-testid="profile-edit">
                  <Pencil size={13} aria-hidden /> Edit
                </button>
              </div>
            </>
          )}
        </section>
        <aside className="min-w-0">
          {view && view.exists && <Meter view={view} />}
          <h2 className="profile-h2">Suggested edits</h2>
          {suggestions.isError && <p className="text-[13.5px] text-faded">Suggestions could not be loaded.</p>}
          {suggestions.isSuccess && pending.length === 0 && (
            <p className="text-[13.5px] leading-relaxed text-faded" data-testid="no-suggestions">
              None right now. Agents can suggest edits from their threads; nothing changes until you accept.
            </p>
          )}
          {pending.map((s) => (
            <SuggestionCard key={s.id} s={s} onResolved={resolved} />
          ))}
        </aside>
      </div>
    </div>
  );
}
