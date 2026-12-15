import { useState } from 'react';
import { api } from '../api.js';
import Modal from './Modal.jsx';

export default function AccountDialog({ onClose }) {
  const [cur, setCur] = useState('');
  const [pw, setPw] = useState('');
  const [pw2, setPw2] = useState('');
  const [msg, setMsg] = useState(null);
  const [busy, setBusy] = useState(false);

  const submit = async (e) => {
    e.preventDefault();
    if (pw !== pw2) return setMsg({ error: "New passwords don't match" });
    setBusy(true);
    try {
      await api('/auth/password', { method: 'POST', body: { currentPassword: cur, newPassword: pw } });
      setMsg({ ok: 'Password changed. Other devices have been signed out.' });
      setCur('');
      setPw('');
      setPw2('');
    } catch (err) {
      setMsg({ error: err.message });
    }
    setBusy(false);
  };

  return (
    <Modal title="Change password" onClose={onClose}>
      <form onSubmit={submit} className="form">
        <label className="field"><span>Current password</span><input type="password" value={cur} onChange={(e) => setCur(e.target.value)} autoComplete="current-password" required /></label>
        <label className="field"><span>New password</span><input type="password" value={pw} onChange={(e) => setPw(e.target.value)} autoComplete="new-password" required minLength={8} /></label>
        <label className="field"><span>Confirm new password</span><input type="password" value={pw2} onChange={(e) => setPw2(e.target.value)} autoComplete="new-password" required minLength={8} /></label>
        {msg?.error && <p className="auth-error" role="alert">{msg.error}</p>}
        {msg?.ok && <p className="ok-msg">{msg.ok}</p>}
        <div className="form-actions">
          <button type="button" className="btn" onClick={onClose}>Close</button>
          <button className="btn btn-primary" disabled={busy}>Change password</button>
        </div>
      </form>
    </Modal>
  );
}
