import { useState } from 'react';
import { Check, Copy, Trash2 } from 'lucide-react';
import { toast } from '../lib/store.ts';

/** The `/api/settings` view. Fields the server may not send yet are optional. */
export interface SettingsData {
  config: any;
  libraryPath: string;
  defaultLibraryPath: string;
  secrets: { passphrase: boolean; anthropicKey: boolean; openaiKey: boolean; telegramToken: boolean; imapPassword?: boolean };
  tokens: Array<{ id: string; name: string; created: string; lastUsed?: string; scopes?: string[] }>;
  devices?: Array<{ id: string; name: string; created: string; lastUsed?: string }>;
  telegram: { running: boolean; username?: string; error?: string };
  transcription: { ok: boolean; reason?: string };
  jobs: { pending: number; failures: Array<{ key: string; error: string; at: string }> };
  email?: {
    enabled: boolean;
    running: boolean;
    address?: string;
    user: string;
    host: string;
    port: number;
    secure: boolean;
    mailbox: string;
    intervalMinutes: number;
    lastPoll: string | null;
    lastError: string | null;
    imported: number;
  };
  version: string;
}

export function Block({ title, children, desc, id }: { title: string; desc?: React.ReactNode; children: React.ReactNode; id?: string }) {
  return (
    <section className="grid gap-4 border-t border-rule py-7 md:grid-cols-[220px_1fr]" id={id}>
      <div>
        <h2 className="font-serif text-[19px]">{title}</h2>
        {desc && <p className="mt-1 text-[13px] text-faded">{desc}</p>}
      </div>
      <div className="flex min-w-0 flex-col gap-4">{children}</div>
    </section>
  );
}

export function Field({ label, children, hint }: { label: string; children: React.ReactNode; hint?: React.ReactNode }) {
  return (
    <div className="min-w-0">
      <label className="block">
        <span className="label mb-1 block">{label}</span>
        {children}
      </label>
      {hint && <span className="mt-1 block text-[12px] text-faded">{hint}</span>}
    </div>
  );
}

export function Toggle({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <label className="flex cursor-pointer items-center gap-2.5 text-[14px]">
      <input type="checkbox" className="h-4 w-4 accent-lamp" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      {label}
    </label>
  );
}

export function SecretField({ label, isSet, onSave, placeholder }: { label: string; isSet: boolean; onSave: (v: string | null) => Promise<void>; placeholder?: string }) {
  const [v, setV] = useState('');
  return (
    <Field label={label} hint={isSet ? 'Saved in .cabinet/secrets.json (never committed).' : undefined}>
      <div className="flex gap-2">
        <input type="password" className="field" placeholder={isSet ? '••••••••  (saved)' : placeholder} value={v} onChange={(e) => setV(e.target.value)} autoComplete="off" />
        <button type="button" className="btn" disabled={!v} onClick={() => onSave(v).then(() => setV(''))}>
          Save
        </button>
        {isSet && (
          <button type="button" className="btn btn-quiet btn-danger" onClick={() => onSave(null)} aria-label={`Clear ${label}`}>
            <Trash2 size={14} />
          </button>
        )}
      </div>
    </Field>
  );
}

export function copy(text: string) {
  return navigator.clipboard.writeText(text).then(
    () => toast('Copied'),
    () => toast('Copy failed. Select the text and copy it by hand.', { tone: 'error' }),
  );
}

export function Snippet({ text }: { text: string }) {
  return (
    <div className="relative">
      <pre className="overflow-x-auto bg-paper-deep px-3 py-2.5 pr-11 text-[12px] leading-relaxed text-ink-soft">{text}</pre>
      <button type="button" className="btn btn-sm absolute top-1.5 right-1.5" onClick={() => copy(text)} aria-label="Copy">
        <Copy size={12} />
      </button>
    </div>
  );
}

/** A single value to type into another app, with a copy button. */
export function CopyValue({ value, label, secret }: { value: string; label?: string; secret?: boolean }) {
  const [done, setDone] = useState(false);
  return (
    <span className="inline-flex max-w-full items-stretch align-middle">
      <code className={`min-w-0 truncate rounded-l-[var(--radius-sm)] bg-paper-deep px-1.5 py-0.5 text-[12.5px] ${secret ? 'text-lamp' : 'text-ink'}`} title={value}>
        {value}
      </code>
      <button
        type="button"
        className="shrink-0 rounded-r-[var(--radius-sm)] border-l border-rule bg-paper-deep px-1.5 text-faded hover:text-ink"
        aria-label={`Copy ${label ?? value}`}
        onClick={() =>
          copy(value).then(() => {
            setDone(true);
            setTimeout(() => setDone(false), 1200);
          })
        }
      >
        {done ? <Check size={12} /> : <Copy size={12} />}
      </button>
    </span>
  );
}
