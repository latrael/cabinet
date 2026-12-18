import { useMemo, useState } from 'react';
import { Link } from '@tanstack/react-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Bookmark, Loader2, Mail, MessageCircle, Mic, RefreshCw, Share, Smartphone, TriangleAlert } from 'lucide-react';
import qrcode from 'qrcode-generator';
import { api } from '../lib/api.ts';
import { relTime } from '../lib/meta.ts';
import { toast } from '../lib/store.ts';
import { Block, CopyValue, Field, SecretField, Snippet, Toggle, type SettingsData } from './settings-ui.tsx';

const BASE_KEY = 'cabinet:captureBase';
/** Format Date → Custom. Gives a UUID-shaped, digits-only key, unique to the millisecond. */
export const KEY_FORMAT = 'yyyyMMdd-HHmm-ssSS-SSS0-000000000000';

function storedBase(): string {
  try {
    return localStorage.getItem(BASE_KEY) ?? '';
  } catch {
    return '';
  }
}

/** "cabinet.tail.ts.net/" → "https://cabinet.tail.ts.net". */
export function normalizeBase(v: string): string {
  let s = v.trim().replace(/\/+$/, '');
  if (!s) return location.origin;
  if (!/^https?:\/\//i.test(s)) s = `https://${s}`;
  return s;
}

function isLoopback(base: string) {
  try {
    const h = new URL(base).hostname;
    return h === 'localhost' || h === '127.0.0.1' || h === '[::1]' || h.endsWith('.localhost');
  } catch {
    return false;
  }
}

/** A QR code as an SVG, drawn dark-on-white in every theme so phone cameras can read it. */
function QrCode({ text, size = 168 }: { text: string; size?: number }) {
  const { path, n } = useMemo(() => {
    const qr = qrcode(0, 'M');
    qr.addData(text);
    qr.make();
    const count = qr.getModuleCount();
    let d = '';
    for (let r = 0; r < count; r++) for (let c = 0; c < count; c++) if (qr.isDark(r, c)) d += `M${c + 4},${r + 4}h1v1h-1z`;
    return { path: d, n: count + 8 };
  }, [text]);
  return (
    <svg viewBox={`0 0 ${n} ${n}`} width={size} height={size} role="img" aria-label={`QR code for ${text}`} data-testid="capture-qr" shapeRendering="crispEdges" className="shrink-0 rounded-[var(--radius-sm)]">
      <rect width={n} height={n} fill="#ffffff" />
      <path d={path} fill="#161616" />
    </svg>
  );
}

/** A Shortcuts action name, as it appears in the action search. */
function Act({ children }: { children: React.ReactNode }) {
  return <strong className="font-semibold text-ink">{children}</strong>;
}

function Steps({ children }: { children: React.ReactNode }) {
  return <ol className="flex list-decimal flex-col gap-2.5 pl-5 text-[14px] leading-relaxed text-ink-soft marker:text-faded">{children}</ol>;
}

function Recipe({ icon: Icon, title, desc, children, testId }: { icon: typeof Share; title: string; desc: React.ReactNode; children: React.ReactNode; testId: string }) {
  return (
    <details className="group card p-4 open:pb-5" data-testid={testId} open>
      <summary className="flex cursor-pointer list-none items-start gap-3">
        <Icon size={18} className="mt-0.5 shrink-0 text-lamp" />
        <span className="min-w-0">
          <span className="block font-serif text-[17px] leading-snug">{title}</span>
          <span className="block text-[13px] text-faded">{desc}</span>
        </span>
      </summary>
      <div className="mt-4">{children}</div>
    </details>
  );
}

/** The parts of "Get Contents of URL" that are the same in every recipe. */
function PostSetup({ url, auth, withKey = true }: { url: string; auth: string; withKey?: boolean }) {
  return (
    <>
      URL: <CopyValue value={url} label="capture URL" />. Tap the arrow to show more. Method: <Act>POST</Act>. Under Headers tap <Act>Add new header</Act>: key <CopyValue value="Authorization" />, value{' '}
      <CopyValue value={auth} label="Authorization header value" secret />
      {withKey && (
        <>
          . Add a second header: key <CopyValue value="Idempotency-Key" />, value the <Act>Formatted Date</Act> variable
        </>
      )}
      .
    </>
  );
}

function NotifySteps({ result }: { result: string }) {
  return (
    <>
      <li>
        <Act>Get Dictionary Value</Act>: Get <Act>Value</Act> for <CopyValue value="item.title" /> in <Act>{result}</Act>.
      </li>
      <li>
        <Act>If</Act> <Act>Dictionary Value</Act> <Act>has any value</Act>: <Act>Show Notification</Act> with title <CopyValue value="Saved" /> and body <Act>Dictionary Value</Act>.{' '}
        <Act>Otherwise</Act>: <Act>Show Notification</Act> with title <CopyValue value="Not saved" /> and body <Act>{result}</Act> (Cabinet’s error message). <Act>End If</Act>.
      </li>
    </>
  );
}

function ShortcutsSection({ base, token }: { base: string; token: string | null }) {
  const url = `${base}/api/capture`;
  const auth = `Bearer ${token ?? '<device token>'}`;
  const curl = `curl -X POST ${url} \\
  -H 'Authorization: ${auth}' \\
  -H 'Content-Type: application/json' \\
  -H "Idempotency-Key: $(uuidgen)" \\
  -d '{"url": "https://example.com"}'

# A file (photo, PDF, audio):
curl -X POST ${url} \\
  -H 'Authorization: ${auth}' \\
  -F 'file=@photo.jpg'`;
  const keyStep = (
    <li>
      <Act>Format Date</Act>: Date <Act>Current Date</Act>, Date Format <Act>Custom</Act>, Format String <CopyValue value={KEY_FORMAT} label="date format" />. This makes the{' '}
      <code>Idempotency-Key</code>: a UUID-shaped number, unique to the millisecond, so a resend never saves twice. Shortcuts has no UUID action; this is the workaround. The key is optional.
    </li>
  );
  return (
    <Block
      id="shortcuts"
      title="iPhone Shortcuts"
      desc={
        <>
          Build each one in the Shortcuts app (tap <strong>+</strong>, then search for each action by the name in bold). Apple only lets signed .shortcut files be imported, so these are steps,
          with every value ready to copy. Open this page on your phone with the QR code to copy them there.
        </>
      }
    >
      {!token && (
        <p className="flex items-start gap-2 border border-brass/50 bg-highlight/30 px-3 py-2 text-[13.5px]" data-testid="shortcuts-need-token">
          <TriangleAlert size={15} className="mt-0.5 shrink-0 text-brass" />
          <span>
            Add a device above (for example “iPhone”) and its token fills in below. Until then the steps show <code>&lt;device token&gt;</code>.
          </span>
        </p>
      )}
      <div className="flex flex-col gap-3" data-testid="shortcut-steps">
        <Recipe icon={Share} title="Save to Cabinet" desc="From the Share Sheet: links, YouTube videos, text, screenshots, photos, PDFs and files. One item at a time." testId="recipe-share">
          <Steps>
            <li>
              Name it <CopyValue value="Save to Cabinet" />. Tap the <Act>ⓘ</Act> button and turn on <Act>Show in Share Sheet</Act>. The first action becomes <Act>Receive … input from Share Sheet</Act>: tap the input types and choose{' '}
              <Act>Images, Media, PDFs, Files, Text, URLs</Act> (leave <em>Safari web pages</em> off, so Safari passes the link). Set <Act>If there’s no input</Act> to <Act>Get Clipboard</Act>.
            </li>
            {keyStep}
            <li>
              <Act>Get Type</Act> of <Act>Shortcut Input</Act>.
            </li>
            <li>
              <Act>If</Act> <Act>Type</Act> <Act>is</Act> <CopyValue value="Text" />:
              <br />
              <Act>Get Contents of URL</Act>. <PostSetup url={url} auth={auth} /> Request Body: <Act>JSON</Act>. Add a <Act>Text</Act> field: key <CopyValue value="text" />, value <Act>Shortcut Input</Act>.
            </li>
            <li>
              <Act>Otherwise</Act>: add a second <Act>If</Act> <Act>Type</Act> <Act>is</Act> <CopyValue value="URL" />:
              <br />
              Duplicate the <Act>Get Contents of URL</Act> above (touch and hold, <Act>Duplicate</Act>), drag it here and change the JSON field key to <CopyValue value="url" />.
            </li>
            <li>
              Inner <Act>Otherwise</Act>: duplicate it again, and set Request Body to <Act>Form</Act>. Add a <Act>File</Act> field: key <CopyValue value="file" />, value <Act>Shortcut Input</Act>. Leave both{' '}
              <Act>End If</Act> actions where they are.
            </li>
            <NotifySteps result="If Result" />
          </Steps>
        </Recipe>

        <Recipe
          icon={MessageCircle}
          title="Cabinet thought"
          desc="Dictate a thought. Put it on the Action Button, ask Siri (“Cabinet thought”), or add it to the Home Screen."
          testId="recipe-thought"
        >
          <Steps>
            <li>
              Name it <CopyValue value="Cabinet thought" />.
            </li>
            <li>
              <Act>Dictate Text</Act>. Set <Act>Stop Listening</Act> to <Act>After Pause</Act> (or <Act>On Tap</Act> for longer thoughts).
            </li>
            {keyStep}
            <li>
              <Act>Get Contents of URL</Act>. <PostSetup url={url} auth={auth} /> Request Body: <Act>JSON</Act>. Add a <Act>Text</Act> field: key <CopyValue value="text" />, value <Act>Dictated Text</Act>. Add another{' '}
              <Act>Text</Act> field: key <CopyValue value="kind" />, value <CopyValue value="thought" />.
            </li>
            <NotifySteps result="Contents of URL" />
            <li>
              Action Button: <Act>Settings → Action Button</Act>, swipe to <Act>Shortcut</Act>, choose <Act>Cabinet thought</Act>. Home Screen: in Shortcuts, touch and hold it, <Act>Share</Act>, <Act>Add to Home Screen</Act>.
            </li>
          </Steps>
        </Recipe>

        <Recipe icon={Mic} title="Cabinet voice memo" desc="Record a longer ramble. Cabinet transcribes it on the box with whisper." testId="recipe-voice">
          <Steps>
            <li>
              Name it <CopyValue value="Cabinet voice memo" />.
            </li>
            <li>
              <Act>Record Audio</Act>: Audio Quality <Act>Normal</Act>, Start Recording <Act>Immediately</Act>, Finish Recording <Act>On Tap</Act>.
            </li>
            {keyStep}
            <li>
              <Act>Get Contents of URL</Act>. <PostSetup url={url} auth={auth} /> Request Body: <Act>Form</Act>. Add a <Act>File</Act> field: key <CopyValue value="file" />, value <Act>Recorded Audio</Act>.
            </li>
            <NotifySteps result="Contents of URL" />
          </Steps>
        </Recipe>
      </div>
      <div>
        <span className="label mb-1 block">Test it from a computer</span>
        <p className="mb-1.5 text-[13px] text-faded">If this saves, the address and token are right, and any problem is in the Shortcut.</p>
        <Snippet text={curl} />
      </div>
    </Block>
  );
}

function DevicesSection({ devices, created, onCreated }: { devices: NonNullable<SettingsData['devices']>; created: { name: string; token: string } | null; onCreated: (t: { name: string; token: string }) => void }) {
  const qc = useQueryClient();
  const [name, setName] = useState('');
  return (
    <Block id="devices" title="Devices" desc="One token per device (your iPhone, an iPad). A device token can only save to Cabinet. Revoke it if you lose the device.">
      <div data-testid="devices">
        <span className="label mb-1 block">Device tokens</span>
        {devices.length === 0 && <p className="text-[13.5px] text-faded">No devices yet.</p>}
        <ul className="flex flex-col">
          {devices.map((t) => (
            <li key={t.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-rule py-2 text-[14px]" data-testid="device-row">
              <Smartphone size={14} className="text-faded" />
              <span className="font-semibold">{t.name}</span>
              <span className="text-[12.5px] text-faded">
                created {relTime(t.created)}
                {t.lastUsed ? `, last used ${relTime(t.lastUsed)}` : ', never used'}
              </span>
              <button
                type="button"
                className="btn btn-sm btn-quiet btn-danger ml-auto"
                onClick={async () => {
                  if (!confirm(`Revoke the token for ${t.name}? The device will stop being able to save.`)) return;
                  try {
                    qc.setQueryData(['settings'], await api(`/api/settings/devices/${t.id}`, { method: 'DELETE' }));
                    toast('Device revoked');
                  } catch (e) {
                    toast((e as Error).message, { tone: 'error' });
                  }
                }}
              >
                Revoke
              </button>
            </li>
          ))}
        </ul>
        <form
          className="mt-3 flex flex-wrap items-center gap-3"
          onSubmit={async (e) => {
            e.preventDefault();
            try {
              const t = await api<{ name: string; token: string }>('/api/settings/devices', { method: 'POST', json: { name: name.trim() || 'iPhone' } });
              onCreated(t);
              setName('');
              qc.invalidateQueries({ queryKey: ['settings'] });
            } catch (err) {
              toast((err as Error).message, { tone: 'error' });
            }
          }}
        >
          <input className="field !w-60 max-w-full" placeholder="Device name, e.g. iPhone" aria-label="Device name" value={name} onChange={(e) => setName(e.target.value)} />
          <button className="btn">Add device</button>
        </form>
        {created && (
          <div className="mt-3 border border-brass/50 bg-highlight/30 p-3 text-[13.5px]" data-testid="new-device-token">
            Token for <strong>{created.name}</strong>. It’s filled into the Shortcut steps below until you leave this page, and won’t be shown again.
            <Snippet text={created.token} />
          </div>
        )}
      </div>
    </Block>
  );
}

function EmailSection({ d, saveConfig, saveSecret }: { d: SettingsData; saveConfig: (patch: any) => Promise<void>; saveSecret: (key: string) => (v: string | null) => Promise<void> }) {
  const qc = useQueryClient();
  const cfg = d.config.email ?? {};
  // Initialised once, so saving another setting (Telegram) doesn't wipe edits in progress.
  const [form, setForm] = useState(() => ({
    enabled: !!cfg.enabled,
    address: cfg.address ?? '',
    host: cfg.host ?? 'imap.gmail.com',
    port: cfg.port ?? 993,
    secure: cfg.secure ?? true,
    user: cfg.user ?? '',
    mailbox: cfg.mailbox ?? 'INBOX',
    intervalMinutes: cfg.intervalMinutes ?? 5,
  }));
  const [polling, setPolling] = useState(false);
  const st = d.email;
  const set = (patch: Partial<typeof form>) => setForm((f) => ({ ...f, ...patch }));
  const forwardTo = st?.address || form.address || form.user;
  return (
    <Block
      id="email"
      title="Email"
      desc="Forward anything to a dedicated address: newsletters, links you mailed yourself. Cabinet checks the mailbox over IMAP, files each email (subject as title, links pulled out, attachments as files), marks it read and leaves it in place."
    >
      {forwardTo && (
        <div className="text-[14px]">
          <span className="label mb-1 block">Forward to</span>
          <CopyValue value={forwardTo} label="email address" />
        </div>
      )}
      <div className="bg-card px-3 py-2 text-[13.5px] shadow-[var(--shadow-card)]" data-testid="email-status">
        {!st ? (
          <span className="text-faded">Email status unavailable.</span>
        ) : (
          <>
            {st.running ? <span className="text-lamp">Checking every {st.intervalMinutes} min.</span> : <span className="text-faded">{st.enabled ? 'Enabled, not running.' : 'Off.'}</span>}{' '}
            <span className="text-faded">
              {st.lastPoll ? `Last checked ${relTime(st.lastPoll)}` : 'Never checked'}, {st.imported} imported.
            </span>
            {st.lastError && <div className="mt-1 text-[12.5px] text-alert">Last error: {st.lastError}</div>}
          </>
        )}
      </div>
      <Toggle checked={form.enabled} onChange={(v) => set({ enabled: v })} label="Check this mailbox for new email" />
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Forwarding address" hint="Where you forward email to, shown above. Leave empty to use the email address.">
          <input className="field" type="email" value={form.address} onChange={(e) => set({ address: e.target.value })} placeholder="you+cabinet@gmail.com" />
        </Field>
        <Field label="Email address" hint="The mailbox Cabinet signs in to.">
          <input className="field" value={form.user} onChange={(e) => set({ user: e.target.value })} autoComplete="off" />
        </Field>
        <Field label="IMAP server">
          <input className="field" value={form.host} onChange={(e) => set({ host: e.target.value })} />
        </Field>
        <div className="grid grid-cols-[1fr_auto] items-end gap-3">
          <Field label="Port">
            <input className="field" type="number" value={form.port} onChange={(e) => set({ port: Number(e.target.value) })} />
          </Field>
          <div className="pb-2.5">
            <Toggle checked={form.secure} onChange={(v) => set({ secure: v })} label="TLS" />
          </div>
        </div>
        <Field label="Mailbox">
          <input className="field" value={form.mailbox} onChange={(e) => set({ mailbox: e.target.value })} />
        </Field>
        <Field label="Check every" hint="Minutes.">
          <input className="field" type="number" min={1} value={form.intervalMinutes} onChange={(e) => set({ intervalMinutes: Number(e.target.value) })} />
        </Field>
      </div>
      <SecretField label="App password" isSet={!!d.secrets.imapPassword} onSave={saveSecret('imapPassword')} placeholder="For Gmail, an app password" />
      <div className="flex flex-wrap gap-2">
        <button type="button" className="btn btn-primary" onClick={() => saveConfig({ email: { ...form, address: form.address.trim() || undefined } })}>
          Save email settings
        </button>
        <button
          type="button"
          className="btn"
          disabled={polling}
          onClick={async () => {
            setPolling(true);
            try {
              const r = await api<{ ok: boolean; imported: number; error?: string }>('/api/settings/email/poll', { method: 'POST' });
              if (r.ok) toast(`Checked: ${r.imported} new ${r.imported === 1 ? 'email' : 'emails'}`, { tone: 'ok' });
              else toast(r.error ?? 'Check failed', { tone: 'error' });
            } catch (e) {
              toast((e as Error).message, { tone: 'error' });
            } finally {
              setPolling(false);
              qc.invalidateQueries({ queryKey: ['settings'] });
            }
          }}
        >
          {polling ? <Loader2 size={14} className="animate-spin" /> : <RefreshCw size={14} />} Check now
        </button>
      </div>
      <p className="text-[12.5px] text-faded">
        Gmail: turn on 2-Step Verification, create an app password at myaccount.google.com/apppasswords, and use imap.gmail.com, port 993, TLS on. A plus address (you+cabinet@gmail.com) plus a Gmail filter keeps it to one label. Full
        setup is in docs/EMAIL.md.
      </p>
    </Block>
  );
}

function TelegramSection({ d, saveConfig, saveSecret }: { d: SettingsData; saveConfig: (patch: any) => Promise<void>; saveSecret: (key: string) => (v: string | null) => Promise<void> }) {
  const qc = useQueryClient();
  const telegram = useQuery({ queryKey: ['telegram-status'], queryFn: () => api<SettingsData['telegram'] & { allowedChats: number[] }>('/api/settings/telegram'), refetchInterval: 5000 });
  const [pairing, setPairing] = useState<string | null>(null);
  const tg = telegram.data ?? { ...d.telegram, allowedChats: d.config.telegram.allowedChats as number[] };
  return (
    <Block id="telegram" title="Telegram" desc="Send links, photos, PDFs, text and voice notes to your cabinet from a Telegram bot. Voice notes are transcribed on the box.">
      <div className="text-[13.5px]" data-testid="telegram-status">
        {tg.running ? <span className="text-lamp">Bot running{tg.username ? ` as @${tg.username}` : ''}.</span> : <span className="text-faded">Bot not running{tg.error ? `: ${tg.error}` : ''}.</span>}{' '}
        <span className="text-faded">Transcription: {d.transcription.ok ? 'ready (whisper.cpp)' : `unavailable${d.transcription.reason ? ` (${d.transcription.reason})` : ''}`}.</span>
      </div>
      <SecretField label="Bot token from @BotFather" isSet={d.secrets.telegramToken} onSave={saveSecret('telegramToken')} placeholder="123456:ABC…" />
      <Toggle checked={!!d.config.telegram.enabled} onChange={(v) => saveConfig({ telegram: { enabled: v } })} label="Enable the bot" />
      <div>
        <button
          type="button"
          className="btn"
          onClick={async () => {
            const r = await api<{ code: string }>('/api/settings/telegram/pair', { method: 'POST' });
            setPairing(r.code);
          }}
        >
          Pair a chat
        </button>
        {pairing && (
          <p className="mt-2 text-[14px]">
            Send <code className="rounded bg-paper-deep px-1.5 py-0.5 font-semibold">/pair {pairing}</code> to your bot in a private chat within 10 minutes.
          </p>
        )}
      </div>
      {tg.allowedChats.length > 0 && (
        <ul className="text-[14px]">
          {tg.allowedChats.map((c: number) => (
            <li key={c} className="flex items-center gap-2 border-b border-rule py-1.5">
              Chat {c}
              <button
                type="button"
                className="btn btn-sm btn-quiet btn-danger ml-auto"
                onClick={async () => {
                  qc.setQueryData(['settings'], await api(`/api/settings/telegram/chats/${c}`, { method: 'DELETE' }));
                  qc.invalidateQueries({ queryKey: ['telegram-status'] });
                }}
              >
                Remove
              </button>
            </li>
          ))}
        </ul>
      )}
    </Block>
  );
}

export function bookmarkletCode(base: string) {
  return `javascript:(()=>{window.open(${JSON.stringify(base + '/capture')}+'?url='+encodeURIComponent(location.href)+'&title='+encodeURIComponent(document.title),'cabinet-capture','width=440,height=320')})()`;
}

function BookmarkletSection({ base }: { base: string }) {
  const code = bookmarkletCode(base);
  return (
    <Block id="bookmarklet" title="Bookmarklet" desc="Save the page you’re reading on a computer, in one click. It opens a small Cabinet window that saves the page and closes itself.">
      <div className="flex flex-wrap items-center gap-3">
        {/* React blocks javascript: URLs in href, so the link gets its href directly. */}
        <a
          ref={(el) => el?.setAttribute('href', code)}
          className="btn btn-primary cursor-grab"
          data-testid="bookmarklet"
          onClick={(e) => {
            e.preventDefault();
            toast('Drag this to your bookmarks bar');
          }}
        >
          <Bookmark size={14} /> Save to Cabinet
        </a>
        <span className="text-[13px] text-faded">Drag the button to your bookmarks bar. Use it while signed in to Cabinet in that browser.</span>
      </div>
      <details className="text-[13px] text-faded">
        <summary className="cursor-pointer">Or add it by hand</summary>
        <p className="my-1.5">Make a new bookmark named “Save to Cabinet” and paste this as its address:</p>
        <Snippet text={code} />
      </details>
    </Block>
  );
}

export function SettingsCapturePage() {
  const qc = useQueryClient();
  const s = useQuery({ queryKey: ['settings'], queryFn: () => api<SettingsData>('/api/settings') });
  const [baseInput, setBaseInput] = useState(() => storedBase() || location.origin);
  const [created, setCreated] = useState<{ name: string; token: string } | null>(null);
  if (!s.data) return <Loader2 className="animate-spin text-faded" />;
  const d = s.data;
  const base = normalizeBase(baseInput);
  const pageUrl = `${base}/settings/capture`;

  const saveBase = (v: string) => {
    setBaseInput(v);
    try {
      const n = normalizeBase(v);
      if (!v.trim() || n === location.origin) localStorage.removeItem(BASE_KEY);
      else localStorage.setItem(BASE_KEY, n);
    } catch {
      /* private mode: keep it for this visit */
    }
  };
  const saveConfig = async (patch: any) => {
    try {
      qc.setQueryData(['settings'], await api<SettingsData>('/api/settings', { method: 'PUT', json: patch }));
      toast('Settings saved', { tone: 'ok' });
    } catch (e) {
      toast((e as Error).message, { tone: 'error' });
    }
  };
  const saveSecret = (key: string) => async (v: string | null) => {
    try {
      qc.setQueryData(['settings'], await api<SettingsData>('/api/settings/secrets', { method: 'PUT', json: { [key]: v } }));
      toast(v ? 'Saved' : 'Cleared', { tone: 'ok' });
    } catch (e) {
      toast((e as Error).message, { tone: 'error' });
    }
  };

  return (
    <div className="max-w-4xl" data-testid="settings-capture">
      <Link to="/settings" className="mb-3 inline-flex items-center gap-1.5 text-[13px] text-faded hover:text-ink">
        <ArrowLeft size={13} /> Settings
      </Link>
      <h1 className="font-serif text-[30px] leading-tight">Capture</h1>
      <p className="mb-3 text-[14px] text-faded">Every way into Cabinet: your iPhone’s Share Sheet, your voice, email, Telegram and a bookmarklet. Everything saves first and gets filed later.</p>
      <nav className="mb-4 flex flex-wrap gap-1.5 text-[13px]" aria-label="On this page">
        {[
          ['#devices', 'Devices'],
          ['#shortcuts', 'iPhone Shortcuts'],
          ['#email', 'Email'],
          ['#telegram', 'Telegram'],
          ['#bookmarklet', 'Bookmarklet'],
        ].map(([href, label]) => (
          <a key={href} href={href} className="chip">
            {label}
          </a>
        ))}
      </nav>

      <Block id="address" title="Server address" desc="The address your phone uses to reach Cabinet. Every step on this page uses it.">
        <div className="flex flex-col gap-5 sm:flex-row sm:items-start">
          <div className="min-w-0 flex-1">
            <Field label="Cabinet address" hint={<>Use your box’s Tailscale address, e.g. https://cabinet.&lt;tailnet&gt;.ts.net. Remembered in this browser.</>}>
              <input className="field font-mono text-[13px]" value={baseInput} onChange={(e) => saveBase(e.target.value)} spellCheck={false} autoCapitalize="off" aria-label="Cabinet address" />
            </Field>
            {isLoopback(base) && (
              <p className="mt-2 flex items-start gap-2 text-[13px] text-brass" data-testid="loopback-warning">
                <TriangleAlert size={14} className="mt-0.5 shrink-0" /> Your phone can’t reach {new URL(base).host}. Enter the address it can reach, such as the Tailscale name.
              </p>
            )}
            {base.startsWith('http://') && !isLoopback(base) && <p className="mt-2 text-[12.5px] text-faded">Shortcuts work best over HTTPS. <code>tailscale serve</code> gives the box an HTTPS address.</p>}
          </div>
          <div className="hidden flex-col items-center gap-1.5 sm:flex">
            <QrCode text={pageUrl} />
            <span className="max-w-[180px] text-center text-[12px] text-faded">Scan with your iPhone camera to open this page there.</span>
          </div>
        </div>
      </Block>

      <DevicesSection devices={d.devices ?? []} created={created} onCreated={setCreated} />
      <ShortcutsSection base={base} token={created?.token ?? null} />
      <EmailSection d={d} saveConfig={saveConfig} saveSecret={saveSecret} />
      <TelegramSection d={d} saveConfig={saveConfig} saveSecret={saveSecret} />
      <BookmarkletSection base={base} />
      <p className="flex items-center gap-2 border-t border-rule pt-5 text-[13px] text-faded">
        <Mail size={13} /> The same recipes, for reading away from Cabinet, are in docs/IPHONE.md and docs/EMAIL.md.
      </p>
    </div>
  );
}
