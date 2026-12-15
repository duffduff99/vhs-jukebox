import { useCallback, useEffect, useState } from 'react';
import { api } from '../api.js';
import { Icon } from './Icons.jsx';
import Modal from './Modal.jsx';

const TABS = [
  { id: 'library', label: 'Library' },
  { id: 'users', label: 'Users' },
  { id: 'general', label: 'General' },
];

export default function AdminPanel({ currentUser, onClose }) {
  const [tab, setTab] = useState('library');
  const [settings, setSettings] = useState(null);
  const [mediaRoot, setMediaRoot] = useState('');
  const [error, setError] = useState('');

  const loadSettings = useCallback(() => {
    api('/admin/settings')
      .then((d) => {
        setSettings(d.settings);
        setMediaRoot(d.mediaRoot);
      })
      .catch((e) => setError(e.message));
  }, []);
  useEffect(loadSettings, [loadSettings]);

  const save = async (patch) => {
    const d = await api('/admin/settings', { method: 'PUT', body: patch });
    setSettings(d.settings);
    return d.settings;
  };

  return (
    <div className="admin" role="dialog" aria-modal="true" aria-label="Admin settings">
      <div className="admin-head">
        <h2>Admin settings</h2>
        <button className="btn" onClick={onClose}><Icon name="close" size={18} /> Back to player</button>
      </div>
      <nav className="admin-tabs" role="tablist">
        {TABS.map((t) => (
          <button key={t.id} role="tab" aria-selected={tab === t.id} className={tab === t.id ? 'on' : ''} onClick={() => setTab(t.id)}>
            {t.label}
          </button>
        ))}
      </nav>
      <div className="admin-body">
        {error && <p className="auth-error">{error}</p>}
        {!settings && !error && <p>Loading…</p>}
        {settings && tab === 'library' && <LibraryTab settings={settings} mediaRoot={mediaRoot} save={save} />}
        {settings && tab === 'users' && <UsersTab currentUser={currentUser} />}
        {settings && tab === 'general' && <GeneralTab settings={settings} save={save} />}
      </div>
    </div>
  );
}

function useSaver(save) {
  const [state, setState] = useState(null);
  const run = async (patch, okMsg = 'Saved') => {
    setState({ busy: true });
    try {
      await save(patch);
      setState({ ok: okMsg });
      setTimeout(() => setState((s) => (s?.ok ? null : s)), 2500);
    } catch (e) {
      setState({ error: e.message });
    }
  };
  return [state, run];
}

function Status({ state }) {
  if (!state) return null;
  if (state.busy) return <span className="status-msg">Saving…</span>;
  if (state.error) return <span className="status-msg err" role="alert">{state.error}</span>;
  return <span className="status-msg ok">{state.ok}</span>;
}

// ------------------------------------------------------------------ library

function fmtBytes(b) {
  if (b < 1024 ** 2) return `${(b / 1024).toFixed(0)} KB`;
  if (b < 1024 ** 3) return `${(b / 1024 ** 2).toFixed(0)} MB`;
  return `${(b / 1024 ** 3).toFixed(1)} GB`;
}

function LibraryTab({ settings, mediaRoot, save }) {
  const [info, setInfo] = useState(null);
  const [scanMsg, setScanMsg] = useState(null);
  const [picker, setPicker] = useState(false);
  const [kw, setKw] = useState(settings.explicitKeywords.join(', '));
  const [interval, setInterval_] = useState(String(settings.scanIntervalMinutes));
  const [cacheMax, setCacheMax] = useState(String(settings.cacheMaxGb));
  const [state, run] = useSaver(save);

  const load = useCallback(() => api('/admin/library').then(setInfo).catch(() => {}), []);
  useEffect(() => {
    load();
    const t = setInterval(load, 3000);
    return () => clearInterval(t);
  }, [load]);

  const rescan = async () => {
    setScanMsg({ busy: true });
    try {
      const r = await api('/admin/library/rescan', { method: 'POST' });
      setScanMsg({ ok: `Found ${r.result.count} videos (+${r.result.added} new, −${r.result.removed} removed)` });
    } catch (e) {
      setScanMsg({ error: e.message });
    }
    load();
  };

  const st = info?.status;
  const h = info?.health;
  const folder = settings.libraryPath ? `${mediaRoot}/${settings.libraryPath}` : mediaRoot;

  return (
    <div className="admin-sections">
      <section className="card">
        <h3>Library folder</h3>
        <p className="hint">
          The share is mounted in the container at <code>{mediaRoot}</code> (set by <code>MEDIA_PATH</code> in your
          compose file). Pick the folder that holds your <code>Artist/Song.mp4</code> folders.
        </p>
        <div className="row">
          <code className="path">{folder}</code>
          <button className="btn" onClick={() => setPicker(true)}>Choose folder…</button>
        </div>
        <div className="row">
          <button className="btn btn-primary" onClick={rescan} disabled={st?.scanning || scanMsg?.busy}>
            {st?.scanning || scanMsg?.busy ? 'Scanning…' : 'Rescan now'}
          </button>
          {scanMsg?.ok && <span className="status-msg ok">{scanMsg.ok}</span>}
          {scanMsg?.error && <span className="status-msg err">{scanMsg.error}</span>}
        </div>
        {st && (
          <dl className="stats">
            <div><dt>Videos</dt><dd>{st.songCount}</dd></div>
            <div><dt>Last scan</dt><dd>{st.lastScanAt ? new Date(st.lastScanAt).toLocaleString() : 'never'}</dd></div>
            {st.probing.running && <div><dt>Reading formats</dt><dd>{st.probing.done} / {st.probing.total}</dd></div>}
          </dl>
        )}
        {st?.lastError && <p className="auth-error">Last scan failed: {st.lastError}</p>}
        {!st?.lastError && st?.lastWarning && <p className="auth-error">{st.lastWarning}</p>}
        <label className="field inline">
          <span>Rescan automatically every</span>
          <input type="number" min="0" max="10080" value={interval} onChange={(e) => setInterval_(e.target.value)} style={{ width: '6em' }} />
          <span>minutes (0 = off)</span>
          <button className="btn" onClick={() => run({ scanIntervalMinutes: Number(interval) })}>Save</button>
        </label>
      </section>

      <section className="card">
        <h3>Explicit filter</h3>
        <p className="hint">
          A video counts as explicit when its file name contains one of these words (upper/lower case is ignored).
          Turn on “Hide explicit” for a user on the Users tab. Their library and video links won't include these files.
        </p>
        <label className="field">
          <span>Keywords, separated by commas</span>
          <input value={kw} onChange={(e) => setKw(e.target.value)} placeholder="explicit" />
        </label>
        <div className="row">
          <button className="btn btn-primary" onClick={() => run({ explicitKeywords: kw.split(',') })}>Save keywords</button>
          <Status state={state} />
        </div>
      </section>

      <section className="card">
        <h3>MKV & format conversion</h3>
        <p className="hint">
          Browsers can't play MKV files directly. They're repackaged as MP4 (fast, no quality loss) and stored in a cache
          under <code>/data/cache</code>. Videos in formats browsers can't decode at all (e.g. MPEG-4/Xvid) are
          re-encoded to H.264, which is slower and uses more CPU.
        </p>
        {h && (
          <dl className="stats">
            <div><dt>Play directly</dt><dd>{h.counts.direct}</dd></div>
            <div><dt>Repackage</dt><dd>{h.counts.remux}</dd></div>
            <div><dt>Re-encode</dt><dd>{h.counts.transcode}</dd></div>
            <div><dt>Converted</dt><dd>{h.counts.cached} / {h.counts.remux + h.counts.transcode}</dd></div>
            {info.cache && <div><dt>Cache size</dt><dd>{fmtBytes(info.cache.bytes)}</dd></div>}
            {info.cache?.converting > 0 && <div><dt>In progress</dt><dd>{info.cache.converting} (+{info.cache.queued} queued)</dd></div>}
          </dl>
        )}
        <label className="check">
          <input type="checkbox" checked={settings.prewarmMkv} onChange={(e) => run({ prewarmMkv: e.target.checked })} />
          Convert in the background after each scan (otherwise only when a video is first played)
        </label>
        <label className="field inline">
          <span>Max cache size</span>
          <input type="number" min="0" step="1" value={cacheMax} onChange={(e) => setCacheMax(e.target.value)} style={{ width: '6em' }} />
          <span>GB (0 = unlimited)</span>
          <button className="btn" onClick={() => run({ cacheMaxGb: Number(cacheMax) })}>Save</button>
        </label>
        <div className="row">
          <button className="btn" onClick={async () => { await api('/admin/cache/clear', { method: 'POST' }); load(); }}>Clear cache</button>
        </div>
        {h?.issues?.length > 0 && (
          <details className="issues">
            <summary>{h.issues.length} video{h.issues.length > 1 ? 's' : ''} with format notes</summary>
            <ul>
              {h.issues.map((i) => (
                <li key={i.path}>
                  <code>{i.path}</code> <span className="muted">({i.video || '?'} / {i.audio || 'no audio'})</span>
                  <div className="muted small">{i.warnings.join('; ')}</div>
                </li>
              ))}
            </ul>
          </details>
        )}
      </section>

      {picker && (
        <FolderPicker
          mediaRoot={mediaRoot}
          initial={settings.libraryPath}
          onClose={() => setPicker(false)}
          onPick={async (p) => {
            setPicker(false);
            await run({ libraryPath: p }, 'Library folder saved, scanning…');
            setTimeout(load, 500);
          }}
        />
      )}
    </div>
  );
}

function FolderPicker({ mediaRoot, initial, onClose, onPick }) {
  const [path, setPath] = useState(initial || '');
  const [data, setData] = useState(null);
  const [error, setError] = useState('');

  useEffect(() => {
    setError('');
    api(`/admin/browse?path=${encodeURIComponent(path)}`)
      .then(setData)
      .catch((e) => {
        setError(e.message);
        setData({ path, dirs: [], videos: 0 });
      });
  }, [path]);

  const parts = path ? path.split('/') : [];
  return (
    <Modal title="Choose library folder" onClose={onClose} wide>
      <div className="crumbs">
        <button className="link" onClick={() => setPath('')}>{mediaRoot}</button>
        {parts.map((p, i) => (
          <span key={i}>
            {' / '}
            <button className="link" onClick={() => setPath(parts.slice(0, i + 1).join('/'))}>{p}</button>
          </span>
        ))}
      </div>
      {error && <p className="auth-error">{error}</p>}
      <ul className="folder-list">
        {data?.dirs.map((d) => (
          <li key={d}>
            <button onClick={() => setPath(path ? `${path}/${d}` : d)}>📁 {d}</button>
          </li>
        ))}
        {data && data.dirs.length === 0 && <li className="muted">No sub-folders</li>}
      </ul>
      <p className="hint">
        {data ? `${data.dirs.length} folders${data.videos ? ` and ${data.videos} videos` : ''} here.` : 'Loading…'} The
        library should be the folder whose sub-folders are artist names.
      </p>
      <div className="form-actions">
        <button className="btn" onClick={onClose}>Cancel</button>
        <button className="btn btn-primary" onClick={() => onPick(path)}>Use this folder</button>
      </div>
    </Modal>
  );
}

// ------------------------------------------------------------------ users

function UsersTab({ currentUser }) {
  const [users, setUsers] = useState(null);
  const [error, setError] = useState('');
  const [adding, setAdding] = useState(false);
  const [resetFor, setResetFor] = useState(null);

  const load = useCallback(() => api('/admin/users').then((d) => setUsers(d.users)).catch((e) => setError(e.message)), []);
  useEffect(() => {
    load();
  }, [load]);

  const patch = async (u, body) => {
    setError('');
    try {
      await api(`/admin/users/${u.id}`, { method: 'PATCH', body });
      load();
    } catch (e) {
      setError(e.message);
    }
  };

  const remove = async (u) => {
    if (!confirm(`Delete user “${u.username}”? Their favorites will be deleted too.`)) return;
    setError('');
    try {
      await api(`/admin/users/${u.id}`, { method: 'DELETE' });
      load();
    } catch (e) {
      setError(e.message);
    }
  };

  return (
    <div className="admin-sections">
      <section className="card">
        <div className="row spread">
          <h3>Users</h3>
          <button className="btn btn-primary" onClick={() => setAdding(true)}>Add user</button>
        </div>
        {error && <p className="auth-error" role="alert">{error}</p>}
        <div className="table-wrap">
          <table className="users">
            <thead>
              <tr><th>Username</th><th>Role</th><th>Hide explicit</th><th /></tr>
            </thead>
            <tbody>
              {users?.map((u) => (
                <tr key={u.id}>
                  <td>{u.username}{u.id === currentUser.id && <span className="muted"> (you)</span>}</td>
                  <td>
                    <select value={u.role} onChange={(e) => patch(u, { role: e.target.value })} aria-label={`Role for ${u.username}`}>
                      <option value="user">User</option>
                      <option value="admin">Admin</option>
                    </select>
                  </td>
                  <td>
                    <label className="switch-label">
                      <input type="checkbox" checked={u.hideExplicit} onChange={(e) => patch(u, { hideExplicit: e.target.checked })} aria-label={`Hide explicit videos for ${u.username}`} />
                      <span className="switch" aria-hidden="true" />
                    </label>
                  </td>
                  <td className="actions">
                    <button className="btn small" onClick={() => setResetFor(u)}>Set password</button>
                    {u.id !== currentUser.id && <button className="btn small danger" onClick={() => remove(u)}>Delete</button>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="hint">Users only see the player. Admins can also change these settings. Only admins can create accounts.</p>
      </section>
      {adding && <AddUser onClose={() => setAdding(false)} onDone={() => { setAdding(false); load(); }} />}
      {resetFor && <SetPassword user={resetFor} onClose={() => setResetFor(null)} onSave={(pw) => patch(resetFor, { password: pw }).then(() => setResetFor(null))} />}
    </div>
  );
}

function AddUser({ onClose, onDone }) {
  const [f, setF] = useState({ username: '', password: '', role: 'user', hideExplicit: true });
  const [error, setError] = useState('');
  const submit = async (e) => {
    e.preventDefault();
    try {
      await api('/admin/users', { method: 'POST', body: f });
      onDone();
    } catch (err) {
      setError(err.message);
    }
  };
  return (
    <Modal title="Add user" onClose={onClose}>
      <form className="form" onSubmit={submit}>
        <label className="field"><span>Username</span><input value={f.username} onChange={(e) => setF({ ...f, username: e.target.value })} autoCapitalize="none" required /></label>
        <label className="field"><span>Password</span><input type="password" value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} autoComplete="new-password" required minLength={8} /></label>
        <label className="field">
          <span>Role</span>
          <select value={f.role} onChange={(e) => setF({ ...f, role: e.target.value })}>
            <option value="user">User</option>
            <option value="admin">Admin</option>
          </select>
        </label>
        <label className="check">
          <input type="checkbox" checked={f.hideExplicit} onChange={(e) => setF({ ...f, hideExplicit: e.target.checked })} />
          Hide explicit videos
        </label>
        {error && <p className="auth-error" role="alert">{error}</p>}
        <div className="form-actions">
          <button type="button" className="btn" onClick={onClose}>Cancel</button>
          <button className="btn btn-primary">Create user</button>
        </div>
      </form>
    </Modal>
  );
}

function SetPassword({ user, onClose, onSave }) {
  const [pw, setPw] = useState('');
  return (
    <Modal title={`Set password for ${user.username}`} onClose={onClose}>
      <form className="form" onSubmit={(e) => { e.preventDefault(); onSave(pw); }}>
        <label className="field"><span>New password</span><input type="password" value={pw} onChange={(e) => setPw(e.target.value)} autoComplete="new-password" required minLength={8} /></label>
        <p className="hint">They'll be signed out on their other devices.</p>
        <div className="form-actions">
          <button type="button" className="btn" onClick={onClose}>Cancel</button>
          <button className="btn btn-primary">Save password</button>
        </div>
      </form>
    </Modal>
  );
}

// ------------------------------------------------------------------ general

function GeneralTab({ settings, save }) {
  const [name, setName] = useState(settings.siteName);
  const [state, run] = useSaver(save);
  return (
    <div className="admin-sections">
      <section className="card">
        <h3>General</h3>
        <label className="field">
          <span>Site name</span>
          <input value={name} maxLength={60} onChange={(e) => setName(e.target.value)} />
        </label>
        <div className="row">
          <button className="btn btn-primary" onClick={() => run({ siteName: name })}>Save</button>
          <Status state={state} />
        </div>
        <p className="hint">
          Picture effects (scanlines, glow, static) and volume are set per device with the FX button on the TV.
        </p>
      </section>
    </div>
  );
}
