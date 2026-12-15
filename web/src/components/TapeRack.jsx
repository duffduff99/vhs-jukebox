import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { artistColor, indexLetter, useStored } from '../util.js';
import { Icon } from './Icons.jsx';

const LETTERS = ['#', ...'ABCDEFGHIJKLMNOPQRSTUVWXYZ'];

export default function TapeRack({
  songs, total, loading, error, onRetry, query, onQuery, onlyFavs, onOnlyFavs,
  currentId, onPlay, onToggleFavorite, isMobile, isAdmin, onOpenAdmin,
}) {
  const [mode, setMode] = useStored('vhs.rackMode', 'wheel');
  const useWheel = !isMobile && mode === 'wheel';
  const searchRef = useRef(null);
  const jumpRef = useRef(null);

  // First index of each A–Z letter in the visible list.
  const letterIndex = useMemo(() => {
    const m = new Map();
    songs.forEach((s, i) => {
      const l = indexLetter(s.artist);
      if (!m.has(l)) m.set(l, i);
    });
    return m;
  }, [songs]);

  useEffect(() => {
    const onKey = (e) => {
      if (e.key === '/' && !e.target.closest('input, textarea, select')) {
        e.preventDefault();
        searchRef.current?.focus();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  return (
    <div className={`rack ${useWheel ? 'rack-wheel' : 'rack-shelf'}`}>
      <div className="rack-header">
        <div className="search">
          <Icon name="search" size={18} />
          <input
            ref={searchRef}
            type="search"
            placeholder="SEARCH TAPES"
            value={query}
            onChange={(e) => onQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') onQuery('');
              if (e.key === 'Enter' && songs[0]) onPlay(songs[0].id);
            }}
            aria-label="Search by artist or song"
            enterKeyHint="search"
            autoComplete="off"
            spellCheck="false"
          />
          {query && (
            <button className="search-clear" onClick={() => onQuery('')} aria-label="Clear search">
              <Icon name="close" size={16} />
            </button>
          )}
        </div>
        <div className="rack-filters">
          <div className="chips" role="group" aria-label="Filter">
            <button className={`chip ${!onlyFavs ? 'on' : ''}`} onClick={() => onOnlyFavs(false)} aria-pressed={!onlyFavs}>ALL</button>
            <button className={`chip ${onlyFavs ? 'on' : ''}`} onClick={() => onOnlyFavs(true)} aria-pressed={onlyFavs}>★ FAVES</button>
          </div>
          <span className="tape-count">{songs.length === total ? `${total} TAPES` : `${songs.length} / ${total}`}</span>
          {!isMobile && (
            <button
              className="chip icon-chip"
              onClick={() => setMode(mode === 'wheel' ? 'shelf' : 'wheel')}
              title={mode === 'wheel' ? 'Switch to list' : 'Switch to rolodex'}
              aria-label={mode === 'wheel' ? 'Switch to list view' : 'Switch to rolodex view'}
            >
              <Icon name={mode === 'wheel' ? 'list' : 'wheel'} size={16} />
            </button>
          )}
        </div>
      </div>

      <div className="rack-body">
        {loading && <div className="rack-empty">LOADING TAPES…</div>}
        {error && (
          <div className="rack-empty">
            <p>Couldn't load the library.</p>
            <p className="small">{error}</p>
            <button className="btn" onClick={onRetry}>Retry</button>
          </div>
        )}
        {!loading && !error && songs.length === 0 && (
          <div className="rack-empty">
            {total === 0 ? (
              <>
                <p>No tapes on the shelf yet.</p>
                {isAdmin ? <button className="btn" onClick={onOpenAdmin}>Set up library</button> : <p className="small">Ask an admin to set up the library.</p>}
              </>
            ) : onlyFavs && !query ? (
              <p>No favorites yet. Tap ★ on a tape to add one.</p>
            ) : (
              <p>No tapes match “{query}”.</p>
            )}
          </div>
        )}
        {songs.length > 0 &&
          (useWheel ? (
            <Wheel songs={songs} currentId={currentId} onPlay={onPlay} onToggleFavorite={onToggleFavorite} jumpRef={jumpRef} />
          ) : (
            <Shelf songs={songs} currentId={currentId} onPlay={onPlay} onToggleFavorite={onToggleFavorite} jumpRef={jumpRef} />
          ))}

        {songs.length > 0 && (
          <nav className="az" aria-label="Jump to letter">
            {LETTERS.filter((l) => !isMobile || letterIndex.has(l)).map((l) => (
              <button key={l} disabled={!letterIndex.has(l)} onClick={() => jumpRef.current?.(letterIndex.get(l))} aria-label={`Jump to ${l}`}>
                {l}
              </button>
            ))}
          </nav>
        )}
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ spine

const Spine = memo(function Spine({ song, active, onPlay, onToggleFavorite, style, tabIndex = 0 }) {
  return (
    <div
      className={`spine ${active ? 'active' : ''}`}
      style={{ '--label': artistColor(song.artist), ...style }}
      role="button"
      tabIndex={tabIndex}
      aria-current={active ? 'true' : undefined}
      aria-label={`${song.title} by ${song.artist}${song.explicit ? ', explicit' : ''}`}
      onClick={() => onPlay(song.id)}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          onPlay(song.id);
        }
      }}
    >
      <span className="spine-logo">VHS</span>
      <span className="spine-label">
        <span className="spine-title">{song.title}</span>
        <span className="spine-artist">{song.artist}</span>
      </span>
      {song.explicit && <span className="badge-e" title="Explicit">E</span>}
      <button
        className={`spine-fav ${song.favorite ? 'on' : ''}`}
        onClick={(e) => {
          e.stopPropagation();
          onToggleFavorite(song.id);
        }}
        aria-label={song.favorite ? 'Remove from favorites' : 'Add to favorites'}
        aria-pressed={song.favorite}
        tabIndex={tabIndex}
      >
        <Icon name={song.favorite ? 'starFull' : 'star'} size={18} />
      </button>
      <span className="spine-tag">{active ? '▶' : 'T-120'}</span>
    </div>
  );
});

// ------------------------------------------------------------------ shelf (list)

function Shelf({ songs, currentId, onPlay, onToggleFavorite, jumpRef }) {
  const ref = useRef(null);

  jumpRef.current = (i) => {
    const el = ref.current?.querySelector(`[data-i="${i}"]`);
    el?.scrollIntoView({ block: 'start', behavior: 'smooth' });
  };

  useEffect(() => {
    const el = ref.current?.querySelector('.spine.active');
    if (el) el.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }, [currentId]);

  let lastArtist = null;
  return (
    <div className="shelf" ref={ref}>
      {songs.map((s, i) => {
        const header = s.artist !== lastArtist;
        lastArtist = s.artist;
        return (
          <div key={s.id} data-i={i}>
            {header && <div className="shelf-artist" style={{ '--label': artistColor(s.artist) }}>{s.artist}</div>}
            <Spine song={s} active={s.id === currentId} onPlay={onPlay} onToggleFavorite={onToggleFavorite} />
          </div>
        );
      })}
    </div>
  );
}

// ------------------------------------------------------------------ wheel (rolodex)

const ITEM_H = 58; // px, spine height incl. gap
const STEP_DEG = 9; // rotation between neighbouring tapes
const RADIUS = ITEM_H / (2 * Math.tan(((STEP_DEG / 2) * Math.PI) / 180));
const WINDOW = 10; // tapes rendered on each side of the centre

function Wheel({ songs, currentId, onPlay, onToggleFavorite, jumpRef }) {
  const [pos, setPos] = useState(() => Math.max(0, songs.findIndex((s) => s.id === currentId)));
  const target = useRef(pos);
  const posRef = useRef(pos);
  const raf = useRef(0);
  const snapTimer = useRef(0);
  const drag = useRef(null);
  const ref = useRef(null);
  const max = songs.length - 1;

  const clamp = (v) => Math.max(0, Math.min(max, v));

  const animate = useCallback(() => {
    cancelAnimationFrame(raf.current);
    const step = () => {
      const p = posRef.current;
      const t = target.current;
      const d = t - p;
      const nextP = Math.abs(d) < 0.002 ? t : p + d * 0.22;
      posRef.current = nextP;
      setPos(nextP);
      if (nextP !== t) raf.current = requestAnimationFrame(step);
    };
    raf.current = requestAnimationFrame(step);
  }, []);

  const goTo = useCallback((i) => {
    target.current = clamp(Math.round(i));
    animate();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [animate, max]);

  jumpRef.current = goTo;

  useEffect(() => () => cancelAnimationFrame(raf.current), []);

  // Keep the target inside the list when filtering shrinks it.
  useEffect(() => {
    if (target.current > max) goTo(max);
  }, [max, goTo]);

  // Rotate the now-playing tape to the front.
  useEffect(() => {
    const i = songs.findIndex((s) => s.id === currentId);
    if (i >= 0) goTo(i);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentId]);

  // Mouse wheel / trackpad
  useEffect(() => {
    const el = ref.current;
    const onWheel = (e) => {
      e.preventDefault();
      const delta = e.deltaMode === 1 ? e.deltaY * 0.33 : e.deltaY / ITEM_H;
      target.current = clamp(target.current + delta);
      animate();
      clearTimeout(snapTimer.current);
      snapTimer.current = setTimeout(() => goTo(target.current), 140);
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  });

  const onPointerDown = (e) => {
    if (e.button !== 0) return;
    drag.current = { y: e.clientY, start: target.current, lastY: e.clientY, lastT: performance.now(), v: 0, moved: false, id: e.pointerId };
  };
  const onPointerMove = (e) => {
    const d = drag.current;
    if (!d || d.id !== e.pointerId) return;
    const dy = e.clientY - d.y;
    if (!d.moved && Math.abs(dy) > 6) {
      d.moved = true;
      e.currentTarget.setPointerCapture(e.pointerId);
    }
    if (!d.moved) return;
    const now = performance.now();
    d.v = (e.clientY - d.lastY) / Math.max(1, now - d.lastT);
    d.lastY = e.clientY;
    d.lastT = now;
    target.current = clamp(d.start - dy / ITEM_H);
    posRef.current = target.current;
    setPos(target.current);
  };
  const suppressClick = useRef(false);
  const onPointerUp = (e) => {
    const d = drag.current;
    drag.current = null;
    if (!d || !d.moved) return;
    // The click that ends a drag must not start a song.
    suppressClick.current = true;
    setTimeout(() => (suppressClick.current = false), 80);
    goTo(target.current - d.v * 6); // a little momentum
  };
  const onClickCapture = (e) => {
    if (suppressClick.current) {
      e.stopPropagation();
      e.preventDefault();
    }
  };

  const onKeyDown = (e) => {
    const k = e.key;
    let d = 0;
    if (k === 'ArrowDown') d = 1;
    else if (k === 'ArrowUp') d = -1;
    else if (k === 'PageDown') d = 7;
    else if (k === 'PageUp') d = -7;
    else if (k === 'Home') d = -Infinity;
    else if (k === 'End') d = Infinity;
    else if (k === 'Enter') {
      const s = songs[Math.round(target.current)];
      if (s) onPlay(s.id);
      e.preventDefault();
      return;
    } else return;
    e.preventDefault();
    goTo(Number.isFinite(d) ? target.current + d : d > 0 ? max : 0);
  };

  const center = Math.round(pos);
  const items = [];
  for (let i = Math.max(0, center - WINDOW); i <= Math.min(max, center + WINDOW); i++) {
    const off = i - pos;
    const angle = off * STEP_DEG;
    if (Math.abs(angle) > 88) continue;
    const s = songs[i];
    const front = Math.abs(off) < 0.5;
    items.push(
      <Spine
        key={s.id}
        song={s}
        active={s.id === currentId}
        onPlay={(id) => (front ? onPlay(id) : (goTo(i), onPlay(id)))}
        onToggleFavorite={onToggleFavorite}
        tabIndex={-1}
        style={{
          transform: `translateY(-50%) rotateX(${-angle}deg) translateZ(${RADIUS}px)`,
          filter: `brightness(${1 - Math.min(0.75, Math.abs(off) * 0.08)})`,
          zIndex: 100 - Math.round(Math.abs(off) * 2),
          '--front': front ? 1 : 0,
        }}
      />
    );
  }

  const centered = songs[center];
  return (
    <div
      className="wheel"
      ref={ref}
      tabIndex={0}
      role="listbox"
      aria-label="Tape rolodex. Use arrow keys to browse, Enter to play."
      aria-activedescendant={undefined}
      onKeyDown={onKeyDown}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
      onClickCapture={onClickCapture}
    >
      <div className="wheel-drum" style={{ transform: `translateZ(${-RADIUS}px)` }}>
        {items}
      </div>
      <div className="wheel-window" aria-hidden="true" />
      <div className="sr-only" aria-live="polite">{centered ? `${centered.title} by ${centered.artist}` : ''}</div>
    </div>
  );
}
