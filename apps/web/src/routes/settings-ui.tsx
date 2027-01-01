import { useState } from 'react';
import { Check, Copy, Trash2 } from 'lucide-react';
import { toast } from '../lib/store.ts';
import { Button, IconButton } from '../ui/ui.tsx';
import './settings.css';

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

/** One part of the settings: what it is on the left, the settings on the right. */
export function Block({ title, children, desc, id }: { title: string; desc?: React.ReactNode; children: React.ReactNode; id?: string }) {
  return (
    <section className="set-block" id={id}>
      <div className="set-about">
        <h2>{title}</h2>
        {desc && <p>{desc}</p>}
      </div>
      <div className="set-body">{children}</div>
    </section>
  );
}

export function Field({ label, children, hint }: { label: string; children: React.ReactNode; hint?: React.ReactNode }) {
  return (
    <div className="set-field">
      <label>
        <span className="set-label">{label}</span>
        {children}
      </label>
      {hint && <p className="set-hint">{hint}</p>}
    </div>
  );
}

export function Toggle({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <label className="set-toggle">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      {label}
    </label>
  );
}

/** Saves what was changed in a form; nothing to press while nothing was. */
export function SaveButton({ changed, onSave, children }: { changed: boolean; onSave: () => void; children: React.ReactNode }) {
  return (
    <div>
      <Button tone={changed ? 'dark' : undefined} disabled={!changed} onClick={onSave}>
        {children}
      </Button>
    </div>
  );
}

export function SecretField({ label, isSet, onSave, placeholder }: { label: string; isSet: boolean; onSave: (v: string | null) => Promise<void>; placeholder?: string }) {
  const [v, setV] = useState('');
  return (
    <Field label={label} hint={isSet ? 'Saved in .cabinet/secrets.json, which is never committed.' : undefined}>
      <div className="set-line">
        <input type="password" className="field" placeholder={isSet ? '••••••••  (saved)' : placeholder} value={v} onChange={(e) => setV(e.target.value)} autoComplete="off" />
        <Button disabled={!v} onClick={() => void onSave(v).then(() => setV(''))}>
          Save
        </Button>
        {isSet && <IconButton icon={Trash2} label={`Clear ${label}`} onClick={() => void onSave(null)} />}
      </div>
    </Field>
  );
}

/** What something is doing now, with a dot: green when it works. */
export function Status({ ok, children, ...rest }: { ok?: boolean; children: React.ReactNode; 'data-testid'?: string }) {
  return (
    <div {...rest} className={`set-status c-${ok ? 'green' : 'gray'}`}>
      <i aria-hidden />
      <div>{children}</div>
    </div>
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
    <div className="set-snippet">
      <pre>{text}</pre>
      <IconButton icon={Copy} label="Copy" onClick={() => void copy(text)} />
    </div>
  );
}

/** A single value to type into another app, with a copy button. */
export function CopyValue({ value, label, secret }: { value: string; label?: string; secret?: boolean }) {
  const [done, setDone] = useState(false);
  return (
    <span className="set-value" data-secret={secret || undefined}>
      <code title={value}>{value}</code>
      <button
        type="button"
        aria-label={`Copy ${label ?? value}`}
        onClick={() =>
          void copy(value).then(() => {
            setDone(true);
            setTimeout(() => setDone(false), 1200);
          })
        }
      >
        {done ? <Check aria-hidden /> : <Copy aria-hidden />}
      </button>
    </span>
  );
}
