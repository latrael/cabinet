import { useState } from 'react';
import { api } from '../lib/api.ts';
import { Button } from '../ui/ui.tsx';
import './login.css';

export function Login({ onDone }: { onDone: () => void }) {
  const [pass, setPass] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  return (
    <div className="login">
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          setError(null);
          try {
            await api('/api/auth/login', { method: 'POST', json: { passphrase: pass } });
            onDone();
          } catch (err) {
            setError((err as Error).message);
          } finally {
            setBusy(false);
          }
        }}
      >
        <h1>Cabinet</h1>
        <p>This cabinet is locked. Enter the passphrase set on the computer that runs it.</p>
        <label htmlFor="pass">Passphrase</label>
        <input id="pass" type="password" className="field" autoFocus value={pass} onChange={(e) => setPass(e.target.value)} autoComplete="current-password" aria-describedby={error ? 'login-error' : undefined} />
        {error && (
          <p id="login-error" className="login-error" role="alert">
            {error}
          </p>
        )}
        <Button type="submit" tone="dark" disabled={busy || !pass}>
          Unlock
        </Button>
      </form>
    </div>
  );
}
