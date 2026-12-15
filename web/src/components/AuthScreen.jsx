import { useState } from 'react';
import { api } from '../api.js';

export default function AuthScreen({ siteName, needsSetup, onDone }) {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async (e) => {
    e.preventDefault();
    setError('');
    if (needsSetup && password !== confirm) return setError("Passwords don't match");
    setBusy(true);
    try {
      await api(needsSetup ? '/setup' : '/auth/login', { method: 'POST', body: { username, password } });
      onDone();
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  };

  return (
    <div className="auth-screen">
      <form className="auth-card" onSubmit={submit}>
        <h1 className="logo">{siteName}</h1>
        <p className="auth-sub">{needsSetup ? 'FIRST-TIME SETUP · CREATE THE ADMIN ACCOUNT' : 'INSERT TAPE TO CONTINUE'}</p>
        <label className="field">
          <span>Username</span>
          <input value={username} onChange={(e) => setUsername(e.target.value)} autoComplete="username" autoCapitalize="none" autoFocus required />
        </label>
        <label className="field">
          <span>Password</span>
          <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete={needsSetup ? 'new-password' : 'current-password'} required />
        </label>
        {needsSetup && (
          <label className="field">
            <span>Confirm password</span>
            <input type="password" value={confirm} onChange={(e) => setConfirm(e.target.value)} autoComplete="new-password" required />
          </label>
        )}
        {needsSetup && <p className="hint">At least 8 characters.</p>}
        {error && <p className="auth-error" role="alert">{error}</p>}
        <button className="btn btn-primary" disabled={busy}>{needsSetup ? 'Create admin' : 'Sign in'}</button>
      </form>
    </div>
  );
}
