import { useEffect, useState } from 'react';
import { Link } from '@tanstack/react-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ChevronRight, Download, KeyRound, Loader2, RefreshCw, Upload } from 'lucide-react';
import { api } from '../lib/api.ts';
import { relTime } from '../lib/meta.ts';
import { setFonts, setTheme, useFonts, useTheme, type Fonts, type Theme } from '../lib/theme.ts';
import { toast } from '../lib/store.ts';
import { Button, Tile } from '../ui/ui.tsx';
import { Block, Field, SaveButton, SecretField, Snippet, Status, Toggle, type SettingsData } from './settings-ui.tsx';

const PROVIDERS: Record<string, string> = { ollama: 'Ollama (local)', anthropic: 'Claude (Anthropic API)', openai: 'OpenAI', none: 'Off' };
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

export function SettingsPage() {
  const qc = useQueryClient();
  const theme = useTheme();
  const fonts = useFonts();
  const s = useQuery({ queryKey: ['settings'], queryFn: () => api<SettingsData>('/api/settings') });
  const ai = useQuery({ queryKey: ['ai-status'], queryFn: () => api<any>('/api/ai/status'), refetchInterval: 15_000 });
  const commits = useQuery({ queryKey: ['git-log'], queryFn: () => api<{ commits: Array<{ hash: string; date: string; author: string; message: string }> }>('/api/settings/git/log') });
  const [cfg, setCfg] = useState<any>(null);
  const [newToken, setNewToken] = useState<{ name: string; token: string } | null>(null);
  const [tokenName, setTokenName] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [libPath, setLibPath] = useState('');
  const [pass, setPass] = useState('');
  useEffect(() => {
    if (s.data) {
      setCfg(structuredClone(s.data.config));
      setLibPath(s.data.libraryPath);
    }
  }, [s.data]);
  if (!s.data || !cfg) return <Loader2 className="animate-spin text-faded" />;
  const d = s.data;

  const saveConfig = async (patch: any) => {
    try {
      const r = await api<SettingsData>('/api/settings', { method: 'PUT', json: patch });
      qc.setQueryData(['settings'], r);
      qc.invalidateQueries({ queryKey: ['ai-status'] });
      toast('Settings saved', { tone: 'ok' });
    } catch (e) {
      toast((e as Error).message, { tone: 'error' });
    }
  };
  const saveSecret = (key: string) => async (v: string | null) => {
    const r = await api<SettingsData>('/api/settings/secrets', { method: 'PUT', json: { [key]: v } });
    qc.setQueryData(['settings'], r);
    qc.invalidateQueries({ queryKey: ['ai-status'] });
    toast(v ? 'Saved' : 'Cleared', { tone: 'ok' });
  };
  const host = location.origin;
  const mcpStdio = JSON.stringify({ mcpServers: { cabinet: { command: 'node', args: [`<path-to-cabinet>/apps/cli/src/main.ts`, 'mcp', '--library', d.libraryPath, '--agent', 'claude'] } } }, null, 2);
  const mcpHttp = JSON.stringify({ mcpServers: { cabinet: { type: 'http', url: `${host}/mcp`, headers: { Authorization: 'Bearer <token>' } } } }, null, 2);

  return (
    <div className="set">
      <h1 className="page-title">Settings</h1>
      <p className="page-lede">Cabinet {d.version}. Settings are in your library’s .cabinet/config.json, and secrets in .cabinet/secrets.json.</p>

      <Link to="/settings/capture" className="set-link" data-testid="capture-settings-link">
        <Tile icon="inbox" color="blue" size="lg" />
        <span>
          <b>Capture</b>
          <small>
            iPhone Shortcuts, device tokens, email, Telegram and the bookmarklet.{d.devices?.length ? ` ${d.devices.length} ${d.devices.length === 1 ? 'device' : 'devices'} can save.` : ''}
          </small>
        </span>
        <ChevronRight aria-hidden />
      </Link>

      <Block title="Appearance" desc="Applies to this browser or Mac app window.">
        <Field label="Theme">
          <select className="field" value={theme} onChange={(e) => setTheme(e.target.value as Theme)}>
            <option value="system">System</option>
            <option value="light">Light</option>
            <option value="dark">Dark</option>
            <option value="catalogue">Card catalogue</option>
          </select>
        </Field>
        <Field label="Font" hint="Small menus and buttons are always sans.">
          <select className="field" value={fonts} onChange={(e) => setFonts(e.target.value as Fonts)}>
            <option value="mixed">Serif titles, sans text</option>
            <option value="serif">All serif</option>
            <option value="sans">All sans</option>
          </select>
        </Field>
      </Block>

      <Block title="Library" desc="Your Markdown files are the source of truth. The index is disposable and can be rebuilt any time.">
        <Field label="Library folder" hint="Changing it takes effect the next time Cabinet starts.">
          <div className="set-line">
            <input className="field font-mono" value={libPath} onChange={(e) => setLibPath(e.target.value)} />
            <Button
              disabled={libPath === d.libraryPath}
              onClick={async () => {
                try {
                  await api('/api/settings/library-path', { method: 'PUT', json: { path: libPath } });
                  toast('Saved. Restart Cabinet to open the new library.', { tone: 'ok', ms: 7000 });
                } catch (e) {
                  toast((e as Error).message, { tone: 'error' });
                }
              }}
            >
              Use this folder
            </Button>
          </div>
        </Field>
        <div className="set-acts">
          <Button
            disabled={busy === 'rebuild'}
            data-testid="rebuild"
            onClick={async () => {
              setBusy('rebuild');
              try {
                const r = await api<{ items: number; ms: number; embedded: number }>('/api/rebuild?embeddings=1', { method: 'POST' });
                toast(`Rebuilt the index: ${r.items} items in ${r.ms} ms${r.embedded ? `, ${r.embedded} passages embedded` : ''}`, { tone: 'ok' });
                qc.invalidateQueries();
              } finally {
                setBusy(null);
              }
            }}
          >
            {busy === 'rebuild' ? <Loader2 className="animate-spin" /> : <RefreshCw strokeWidth={1.8} />} Rebuild index
          </Button>
          <a className="ui-button" href="/api/export" download data-testid="export">
            <Download strokeWidth={1.8} /> Export as zip
          </a>
          <a className="ui-button" href="/api/export?git=1" download>
            Export with git history
          </a>
          <label className="ui-button" data-testid="restore">
            <Upload strokeWidth={1.8} /> Restore from zip
            <input
              type="file"
              accept=".zip,application/zip"
              className="sr-only"
              onChange={async (e) => {
                const f = e.target.files?.[0];
                e.target.value = '';
                if (!f) return;
                const fd = new FormData();
                fd.append('file', f);
                try {
                  const dry = await api<{ files: number }>('/api/restore?dryRun=1', { method: 'POST', body: fd });
                  if (!confirm(`Restore ${dry.files} files from ${f.name}? Your current library will be moved aside as a backup first.`)) return;
                  const fd2 = new FormData();
                  fd2.append('file', f);
                  setBusy('restore');
                  const r = await api<{ items: number; backup: string }>('/api/restore', { method: 'POST', body: fd2 });
                  toast(`Restored ${r.items} items. Previous library kept at ${r.backup}`, { tone: 'ok', ms: 9000 });
                  qc.invalidateQueries();
                } catch (err: any) {
                  toast(err.data?.errors?.join('; ') ?? err.message, { tone: 'error', ms: 8000 });
                } finally {
                  setBusy(null);
                }
              }}
            />
          </label>
        </div>
        {d.jobs.failures.length > 0 && (
          <details className="set-more">
            <summary>Recent background errors ({d.jobs.failures.length})</summary>
            <ul>
              {d.jobs.failures.map((f, i) => (
                <li key={i}>
                  {relTime(f.at)}: {f.key}: {f.error}
                </li>
              ))}
            </ul>
          </details>
        )}
      </Block>

      <Block title="AI" desc="Runs locally with Ollama by default. Nothing leaves this computer unless you choose Claude or OpenAI.">
        <Status ok={!!ai.data?.chat} data-testid="ai-status">
          {ai.data ? (
            <>
              {PROVIDERS[ai.data.provider] ?? ai.data.provider}: chat {ai.data.chat ? `ready (${ai.data.chatModel})` : 'unavailable'}, meaning search{' '}
              {ai.data.embeddings ? `ready (${ai.data.embedModel}, ${ai.data.indexed ?? 0} passages)` : 'unavailable'}.{ai.data.reason && <p>{ai.data.reason}</p>}
            </>
          ) : (
            'Checking…'
          )}
        </Status>
        <Field label="Provider">
          <select className="field" value={cfg.ai.provider} onChange={(e) => setCfg({ ...cfg, ai: { ...cfg.ai, provider: e.target.value } })}>
            {Object.entries(PROVIDERS).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </Field>
        <div className="set-pair">
          <Field label="Ollama address">
            <input className="field" value={cfg.ai.ollamaUrl} onChange={(e) => setCfg({ ...cfg, ai: { ...cfg.ai, ollamaUrl: e.target.value } })} />
          </Field>
          <Field label="Embedding model (Ollama)" hint="Used for meaning search even when chat uses Claude or OpenAI.">
            <input className="field" value={cfg.ai.embedModel} onChange={(e) => setCfg({ ...cfg, ai: { ...cfg.ai, embedModel: e.target.value } })} />
          </Field>
          <Field label="Chat model (Ollama)">
            <input className="field" value={cfg.ai.chatModel} onChange={(e) => setCfg({ ...cfg, ai: { ...cfg.ai, chatModel: e.target.value } })} />
          </Field>
          <Field label="Claude model">
            <input className="field" value={cfg.ai.anthropicModel} onChange={(e) => setCfg({ ...cfg, ai: { ...cfg.ai, anthropicModel: e.target.value } })} />
          </Field>
          <Field label="OpenAI model">
            <input className="field" value={cfg.ai.openaiModel} onChange={(e) => setCfg({ ...cfg, ai: { ...cfg.ai, openaiModel: e.target.value } })} />
          </Field>
        </div>
        <Toggle checked={cfg.ai.enrichOnCapture} onChange={(v) => setCfg({ ...cfg, ai: { ...cfg.ai, enrichOnCapture: v } })} label="File new captures: title, summary and tags" />
        {cfg.ai.autoApply !== undefined && (
          <Toggle
            checked={cfg.ai.autoApply}
            onChange={(v) => setCfg({ ...cfg, ai: { ...cfg.ai, autoApply: v } })}
            label="Apply them right away (off: queue them as suggestions to review)"
          />
        )}
        {cfg.ai.connect && (
          <Toggle
            checked={cfg.ai.connect.enabled}
            onChange={(v) => setCfg({ ...cfg, ai: { ...cfg.ai, connect: { ...cfg.ai.connect, enabled: v } } })}
            label="Link each new capture to its most related items"
          />
        )}
        <div className="set-every">
          <Toggle checked={cfg.ai.inboxAgent.enabled} onChange={(v) => setCfg({ ...cfg, ai: { ...cfg.ai, inboxAgent: { ...cfg.ai.inboxAgent, enabled: v } } })} label="Run the inbox agent every" />
          <input
            type="number"
            min={15}
            className="field"
            value={cfg.ai.inboxAgent.intervalMinutes}
            onChange={(e) => setCfg({ ...cfg, ai: { ...cfg.ai, inboxAgent: { ...cfg.ai.inboxAgent, intervalMinutes: Number(e.target.value) } } })}
            aria-label="Inbox agent interval in minutes"
          />
          minutes
        </div>
        <SaveButton changed={!same(cfg.ai, d.config.ai)} onSave={() => void saveConfig({ ai: cfg.ai })}>
          Save AI settings
        </SaveButton>
        <SecretField label="Anthropic API key" isSet={d.secrets.anthropicKey} onSave={saveSecret('anthropicKey')} placeholder="sk-ant-…" />
        <SecretField label="OpenAI API key" isSet={d.secrets.openaiKey} onSave={saveSecret('openaiKey')} placeholder="sk-…" />
      </Block>

      <Block title="Agents" desc="Give each agent its own token. Its changes are committed under its name, so you can review or revert them.">
        <div>
          <span className="set-label">Access tokens</span>
          {d.tokens.length === 0 && <p className="set-hint">No tokens yet.</p>}
          <ul className="set-list">
            {d.tokens.map((t) => (
              <li key={t.id}>
                <KeyRound aria-hidden />
                <b>{t.name}</b>
                <small>
                  created {relTime(t.created)}
                  {t.lastUsed ? `, last used ${relTime(t.lastUsed)}` : ', never used'}
                </small>
                <button
                  type="button"
                  className="set-drop"
                  onClick={async () => {
                    if (!confirm(`Revoke the token for ${t.name}?`)) return;
                    qc.setQueryData(['settings'], await api(`/api/settings/tokens/${t.id}`, { method: 'DELETE' }));
                  }}
                >
                  Revoke
                </button>
              </li>
            ))}
          </ul>
          <form
            className="set-line mt-3"
            onSubmit={async (e) => {
              e.preventDefault();
              const t = await api<{ name: string; token: string }>('/api/settings/tokens', {
                method: 'POST',
                json: { name: tokenName || 'agent' },
              });
              setNewToken(t);
              setTokenName('');
              qc.invalidateQueries({ queryKey: ['settings'] });
            }}
          >
            <input className="field" placeholder="Agent name, e.g. claude-desktop" aria-label="Agent name" value={tokenName} onChange={(e) => setTokenName(e.target.value)} />
            <Button type="submit">Create token</Button>
          </form>
          {newToken && (
            <div className="set-note c-gold mt-3">
              Token for <strong>{newToken.name}</strong>. Copy it now; it won’t be shown again.
              <Snippet text={newToken.token} />
            </div>
          )}
        </div>
        <div>
          <span className="set-label">MCP for agents on this computer (Claude Code, Claude Desktop)</span>
          <p className="set-hint mb-1.5">
            Runs over stdio, no token needed. For Claude Code: <code>claude mcp add cabinet -- node &lt;path&gt;/apps/cli/src/main.ts mcp</code>
          </p>
          <Snippet text={mcpStdio} />
        </div>
        <div>
          <span className="set-label">MCP for agents elsewhere (HTTP)</span>
          <Snippet text={mcpHttp} />
        </div>
      </Block>

      <Block title="History" desc="Every change is committed to git in your library folder, labelled with who made it.">
        <Toggle checked={cfg.git.autoCommit} onChange={(v) => setCfg({ ...cfg, git: { ...cfg.git, autoCommit: v } })} label="Commit changes automatically" />
        <div className="set-pair">
          <Field label="Private remote (optional)" hint="For example git@github.com:you/cabinet-library.git">
            <input className="field" value={cfg.git.remote ?? ''} onChange={(e) => setCfg({ ...cfg, git: { ...cfg.git, remote: e.target.value || undefined } })} />
          </Field>
          <Field label="Wait before committing">
            <select className="field" value={cfg.git.debounceMs} onChange={(e) => setCfg({ ...cfg, git: { ...cfg.git, debounceMs: Number(e.target.value) } })}>
              <option value={10000}>10 seconds</option>
              <option value={30000}>30 seconds</option>
              <option value={120000}>2 minutes</option>
            </select>
          </Field>
        </div>
        <Toggle checked={cfg.git.push} onChange={(v) => setCfg({ ...cfg, git: { ...cfg.git, push: v } })} label="Push after each commit" />
        <SaveButton changed={!same(cfg.git, d.config.git)} onSave={() => void saveConfig({ git: cfg.git })}>
          Save history settings
        </SaveButton>
        {!!commits.data?.commits.length && (
          <ul className="set-log" aria-label="Recent changes" tabIndex={0}>
            {commits.data.commits.map((c) => (
              <li key={c.hash}>
                <b>{c.author}</b>
                <span>{c.message}</span>
                <time>{relTime(c.date)}</time>
              </li>
            ))}
          </ul>
        )}
      </Block>

      <Block title="Access" desc="Cabinet only listens on this computer unless you allow your network. Other devices then need the passphrase.">
        <Toggle checked={cfg.server.allowRemote} onChange={(v) => saveConfig({ server: { allowRemote: v } })} label="Allow devices on my network or Tailscale (takes effect on restart)" />
        <Field label={d.secrets.passphrase ? 'Change passphrase' : 'Set a passphrase'} hint="At least 8 characters. Changing it signs out other devices.">
          <div className="set-line">
            <input type="password" className="field" value={pass} onChange={(e) => setPass(e.target.value)} autoComplete="new-password" />
            <Button
              disabled={pass.length < 8}
              onClick={async () => {
                try {
                  qc.setQueryData(['settings'], await api('/api/settings/passphrase', { method: 'POST', json: { passphrase: pass } }));
                  setPass('');
                  toast('Passphrase saved', { tone: 'ok' });
                } catch (e) {
                  toast((e as Error).message, { tone: 'error' });
                }
              }}
            >
              Save
            </Button>
            {d.secrets.passphrase && (
              <button
                type="button"
                className="set-drop"
                onClick={async () => {
                  qc.setQueryData(['settings'], await api('/api/settings/passphrase', { method: 'POST', json: { passphrase: null } }));
                  toast('Passphrase removed');
                }}
              >
                Remove
              </button>
            )}
          </div>
        </Field>
      </Block>
    </div>
  );
}
