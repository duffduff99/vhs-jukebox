import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api } from './api.js';
import { normalize, shuffled, useMediaQuery, useStored } from './util.js';
import AuthScreen from './components/AuthScreen.jsx';
import TapeRack from './components/TapeRack.jsx';
import Television from './components/Television.jsx';
import AdminPanel from './components/AdminPanel.jsx';
import AccountDialog from './components/AccountDialog.jsx';

export default function App() {
  const [boot, setBoot] = useState(null); // {needsSetup, siteName, user}
  const [bootError, setBootError] = useState(null);

  const loadStatus = useCallback(() => {
    api('/status')
      .then((s) => {
        setBoot(s);
        setBootError(null);
        document.title = s.siteName;
      })
      .catch((e) => setBootError(e.message));
  }, []);

  useEffect(() => {
    loadStatus();
    const onOut = () => setBoot((b) => (b ? { ...b, user: null } : b));
    window.addEventListener('vhs:signed-out', onOut);
    return () => window.removeEventListener('vhs:signed-out', onOut);
  }, [loadStatus]);

  if (bootError) {
    return (
      <div className="auth-screen">
        <div className="auth-card">
          <h1 className="logo">NO SIGNAL</h1>
          <p className="auth-error">Can't reach the server: {bootError}</p>
          <button className="btn" onClick={loadStatus}>Retry</button>
        </div>
      </div>
    );
  }
  if (!boot) return <div className="auth-screen"><div className="loading-text">LOADING…</div></div>;
  if (!boot.user) return <AuthScreen siteName={boot.siteName} needsSetup={boot.needsSetup} onDone={loadStatus} />;
  return <Jukebox key={boot.user.id} user={boot.user} siteName={boot.siteName} onSignOut={loadStatus} onSiteChange={loadStatus} />;
}

function Jukebox({ user, siteName, onSignOut, onSiteChange }) {
  const isMobile = useMediaQuery('(max-width: 820px)');
  const [songs, setSongs] = useState(null);
  const [loadError, setLoadError] = useState(null);
  const [query, setQuery] = useState('');
  const [onlyFavs, setOnlyFavs] = useStored('vhs.onlyFavs', false);
  const [shuffle, setShuffle] = useStored('vhs.shuffle', true);
  const [currentId, setCurrentId] = useState(null);
  const [playRequest, setPlayRequest] = useState(0); // bumps to tell the TV to start playing
  const [view, setView] = useState(() => (location.hash === '#/admin' && user.role === 'admin' ? 'admin' : 'player'));
  const [accountOpen, setAccountOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);

  const currentRef = useRef(null);
  const playHistory = useRef([]); // ids played, for "previous"
  const bag = useRef([]); // shuffle bag: ids not yet played this round

  const loadLibrary = useCallback(() => {
    api('/library')
      .then((d) => {
        setSongs(d.songs);
        setLoadError(null);
      })
      .catch((e) => setLoadError(e.message));
  }, []);
  useEffect(loadLibrary, [loadLibrary]);

  useEffect(() => {
    const onHash = () => setView(location.hash === '#/admin' && user.role === 'admin' ? 'admin' : 'player');
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, [user.role]);

  const byId = useMemo(() => new Map((songs || []).map((s) => [s.id, s])), [songs]);

  const visible = useMemo(() => {
    if (!songs) return [];
    const q = normalize(query.trim());
    const terms = q ? q.split(/\s+/) : [];
    return songs.filter((s) => {
      if (onlyFavs && !s.favorite) return false;
      if (!terms.length) return true;
      const hay = normalize(`${s.artist} ${s.title}`);
      return terms.every((t) => hay.includes(t));
    });
  }, [songs, query, onlyFavs]);

  const current = currentId ? byId.get(currentId) : null;

  const play = useCallback((id, { fromHistory = false } = {}) => {
    const prev = currentRef.current;
    if (prev && prev !== id && !fromHistory) playHistory.current = [...playHistory.current.slice(-199), prev];
    currentRef.current = id;
    setCurrentId(id);
    bag.current = bag.current.filter((x) => x !== id);
    setPlayRequest((n) => n + 1);
  }, []);

  /** Pick the next song: shuffle bag over the visible list, or the next one in order. */
  const pickNext = useCallback(() => {
    const pool = visible.length ? visible : songs || [];
    if (!pool.length) return null;
    if (shuffle) {
      const ids = new Set(pool.map((s) => s.id));
      bag.current = bag.current.filter((id) => ids.has(id) && id !== currentId);
      if (!bag.current.length) {
        bag.current = shuffled([...ids].filter((id) => id !== currentId));
        if (!bag.current.length) return currentId; // only one song
      }
      return bag.current.shift();
    }
    const i = pool.findIndex((s) => s.id === currentId);
    return pool[(i + 1) % pool.length].id;
  }, [visible, songs, shuffle, currentId]);

  const next = useCallback(() => {
    const id = pickNext();
    if (id) play(id);
  }, [pickNext, play]);

  const prev = useCallback(() => {
    if (!shuffle && currentId) {
      const pool = visible.length ? visible : songs || [];
      const i = pool.findIndex((s) => s.id === currentId);
      if (i >= 0) return play(pool[(i - 1 + pool.length) % pool.length].id);
    }
    const h = playHistory.current;
    while (h.length) {
      const id = h.pop();
      if (byId.has(id)) return play(id, { fromHistory: true });
    }
  }, [shuffle, currentId, visible, songs, byId, play]);

  const toggleFavorite = useCallback(async (id) => {
    const s = byId.get(id);
    if (!s) return;
    const fav = !s.favorite;
    setSongs((list) => list.map((x) => (x.id === id ? { ...x, favorite: fav } : x)));
    try {
      await api(`/favorites/${id}`, { method: fav ? 'PUT' : 'DELETE' });
    } catch {
      setSongs((list) => list.map((x) => (x.id === id ? { ...x, favorite: !fav } : x)));
    }
  }, [byId]);

  const signOut = async () => {
    await api('/auth/logout', { method: 'POST' }).catch(() => {});
    onSignOut();
  };

  const openAdmin = () => {
    location.hash = '#/admin';
    setMenuOpen(false);
  };
  const closeAdmin = () => {
    history.replaceState(null, '', location.pathname);
    setView('player');
    loadLibrary();
    onSiteChange();
  };

  return (
    <div className={`app ${isMobile ? 'is-mobile' : 'is-desktop'}`}>
      <header className="topbar">
        <div className="brand">
          <span className="logo">{siteName}</span>
        </div>
        <div className="topbar-right">
          <button className="user-btn" onClick={() => setMenuOpen((o) => !o)} aria-haspopup="menu" aria-expanded={menuOpen}>
            <span className="user-dot" /> {user.username}
            {user.role === 'admin' && <span className="role-tag">ADMIN</span>}
          </button>
          {menuOpen && (
            <>
              <div className="menu-backdrop" onClick={() => setMenuOpen(false)} />
              <div className="menu" role="menu">
                {user.role === 'admin' && <button role="menuitem" onClick={openAdmin}>Admin settings</button>}
                <button role="menuitem" onClick={() => { setAccountOpen(true); setMenuOpen(false); }}>Change password</button>
                <button role="menuitem" onClick={signOut}>Sign out</button>
              </div>
            </>
          )}
        </div>
      </header>

      <main className="stage">
        <section className="tv-area">
          <Television
            song={current}
            playRequest={playRequest}
            onEnded={next}
            onNext={next}
            onPrev={prev}
            onPlayWhenEmpty={next}
            shuffle={shuffle}
            onToggleShuffle={() => setShuffle((s) => !s)}
            onToggleFavorite={toggleFavorite}
            hasSongs={!!songs?.length}
          />
        </section>
        <section className="rack-area">
          <TapeRack
            songs={visible}
            total={songs?.length ?? 0}
            loading={!songs && !loadError}
            error={loadError}
            onRetry={loadLibrary}
            query={query}
            onQuery={setQuery}
            onlyFavs={onlyFavs}
            onOnlyFavs={setOnlyFavs}
            currentId={currentId}
            onPlay={play}
            onToggleFavorite={toggleFavorite}
            isMobile={isMobile}
            isAdmin={user.role === 'admin'}
            onOpenAdmin={openAdmin}
          />
        </section>
      </main>

      {view === 'admin' && <AdminPanel currentUser={user} onClose={closeAdmin} />}
      {accountOpen && <AccountDialog onClose={() => setAccountOpen(false)} />}
    </div>
  );
}
