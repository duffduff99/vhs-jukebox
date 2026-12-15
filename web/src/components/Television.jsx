import { useCallback, useEffect, useRef, useState } from 'react';
import { api, streamUrl } from '../api.js';
import { fmtTime, useStored } from '../util.js';
import { Icon } from './Icons.jsx';

// Phones default to a 16:9 screen so the tape shelf below gets more room.
const DEFAULT_FX = {
  enabled: true, scanlines: true, curve: true, glow: true, noise: true, osd: true,
  wide: typeof window !== 'undefined' && window.matchMedia('(max-width: 820px)').matches,
};

export default function Television({
  song, playRequest, onEnded, onNext, onPrev, onPlayWhenEmpty,
  shuffle, onToggleShuffle, onToggleFavorite, hasSongs,
}) {
  const videoRef = useRef(null);
  const screenRef = useRef(null);
  const [fx, setFx] = useStored('vhs.fx', DEFAULT_FX);
  const [audio, setAudio] = useStored('vhs.audio', { volume: 0.8, muted: false });
  const [phase, setPhase] = useState('idle'); // idle | preparing | loading | playing | paused | error
  const [src, setSrc] = useState(null);
  const [progress, setProgress] = useState(0);
  const [errorMsg, setErrorMsg] = useState('');
  const [time, setTime] = useState({ cur: 0, dur: 0 });
  const [staticOn, setStaticOn] = useState(false);
  const [osd, setOsd] = useState(null); // {text, kind}
  const [showCredits, setShowCredits] = useState(false);
  const [fxMenu, setFxMenu] = useState(false);
  const [isFull, setIsFull] = useState(false);
  const [seeking, setSeeking] = useState(null);
  const osdTimer = useRef();
  const skipTimer = useRef();

  const fxOn = (k) => fx.enabled && fx[k];

  const flashOsd = useCallback((text, kind = 'status', ms = 2200) => {
    clearTimeout(osdTimer.current);
    setOsd({ text, kind });
    if (ms) osdTimer.current = setTimeout(() => setOsd(null), ms);
  }, []);

  // ---------------------------------------------------------------- load a song
  useEffect(() => {
    if (!song || !playRequest) return;
    let cancelled = false;
    clearTimeout(skipTimer.current);
    setStaticOn(true);
    setShowCredits(false);
    setErrorMsg('');
    setSrc(null);
    setTime({ cur: 0, dur: song.duration || 0 });

    (async () => {
      setPhase('preparing');
      setProgress(0);
      for (;;) {
        let r;
        try {
          r = await api(`/songs/${song.id}/prepare`);
        } catch (e) {
          r = { ready: false, error: e.message };
        }
        if (cancelled) return;
        if (r.error) {
          setPhase('error');
          setErrorMsg(r.error);
          skipTimer.current = setTimeout(() => onNext(), 4000);
          return;
        }
        if (r.ready) break;
        setProgress(r.progress || 0);
        await new Promise((res) => setTimeout(res, 1000));
        if (cancelled) return;
      }
      setPhase('loading');
      setSrc(streamUrl(song.id));
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [song?.id, playRequest]);

  // Start playback once the source is set.
  useEffect(() => {
    const v = videoRef.current;
    if (!v || !src) return;
    v.load();
    const p = v.play();
    if (p) p.catch(() => setPhase('paused')); // autoplay blocked: wait for a tap
  }, [src]);

  // Volume / mute
  useEffect(() => {
    const v = videoRef.current;
    if (!v) return;
    v.volume = audio.volume;
    v.muted = audio.muted;
  }, [audio]);

  // Static burst on channel change
  useEffect(() => {
    if (!staticOn) return;
    const t = setTimeout(() => setStaticOn(false), fxOn('noise') ? 650 : 0);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [staticOn]);

  // ---------------------------------------------------------------- controls
  const togglePlay = useCallback(() => {
    const v = videoRef.current;
    if (!song) {
      onPlayWhenEmpty();
      return;
    }
    if (!v || !src) return;
    if (v.paused) v.play().catch(() => {});
    else v.pause();
  }, [song, src, onPlayWhenEmpty]);

  const toggleMute = useCallback(() => {
    setAudio((a) => ({ ...a, muted: !a.muted }));
  }, [setAudio]);

  const setVolume = (vol) => {
    setAudio({ volume: vol, muted: vol === 0 });
    flashOsd(`VOL ${'▮'.repeat(Math.round(vol * 16)).padEnd(16, '▯')}`, 'volume', 1500);
  };

  const toggleFullscreen = useCallback(() => {
    const el = screenRef.current;
    const v = videoRef.current;
    if (document.fullscreenElement || document.webkitFullscreenElement) {
      (document.exitFullscreen || document.webkitExitFullscreen)?.call(document);
      return;
    }
    const req = el?.requestFullscreen || el?.webkitRequestFullscreen;
    if (req) {
      req.call(el).catch?.(() => v?.webkitEnterFullscreen?.());
    } else if (v?.webkitEnterFullscreen) {
      // iPhone: only the <video> element itself can go full screen.
      v.webkitEnterFullscreen();
    }
  }, []);

  useEffect(() => {
    const fn = () => setIsFull(!!(document.fullscreenElement || document.webkitFullscreenElement));
    document.addEventListener('fullscreenchange', fn);
    document.addEventListener('webkitfullscreenchange', fn);
    return () => {
      document.removeEventListener('fullscreenchange', fn);
      document.removeEventListener('webkitfullscreenchange', fn);
    };
  }, []);

  const seekBy = (d) => {
    const v = videoRef.current;
    if (v && Number.isFinite(v.duration)) v.currentTime = Math.max(0, Math.min(v.duration - 0.5, v.currentTime + d));
  };

  const handlePrev = () => {
    const v = videoRef.current;
    if (v && v.currentTime > 4) v.currentTime = 0;
    else onPrev();
  };

  // Keyboard shortcuts
  useEffect(() => {
    const onKey = (e) => {
      if (e.target.closest('input, textarea, select, [contenteditable], dialog, .admin')) return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const k = e.key.toLowerCase();
      const actions = {
        ' ': togglePlay, k: togglePlay, m: toggleMute, f: toggleFullscreen, n: onNext, p: handlePrev,
        s: () => { onToggleShuffle(); flashOsd(shuffle ? 'SHUFFLE OFF' : 'SHUFFLE ON'); },
        arrowright: () => seekBy(10), arrowleft: () => seekBy(-10),
      };
      if (k === ' ' && e.target.closest('button')) return;
      if (actions[k]) {
        e.preventDefault();
        actions[k]();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  // Lock screen / media keys
  useEffect(() => {
    if (!('mediaSession' in navigator)) return;
    const ms = navigator.mediaSession;
    ms.metadata = song
      ? new window.MediaMetadata({
          title: song.title,
          artist: song.artist,
          artwork: [{ src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png' }],
        })
      : null;
    const set = (a, fn) => {
      try {
        ms.setActionHandler(a, fn);
      } catch {
        /* unsupported action */
      }
    };
    set('play', () => videoRef.current?.play());
    set('pause', () => videoRef.current?.pause());
    set('nexttrack', onNext);
    set('previoustrack', handlePrev);
    set('seekto', (d) => {
      if (videoRef.current && d.seekTime != null) videoRef.current.currentTime = d.seekTime;
    });
  });

  // ---------------------------------------------------------------- video events
  const ev = {
    onPlay: () => {
      setPhase('playing');
      flashOsd('PLAY ▶');
    },
    onPlaying: () => {
      setPhase('playing');
      if (videoRef.current && videoRef.current.currentTime < 1) {
        setShowCredits(true);
        setTimeout(() => setShowCredits(false), 6500);
      }
    },
    onPause: () => {
      if (videoRef.current?.ended) return;
      setPhase('paused');
      flashOsd('PAUSE ❚❚', 'status', 0);
    },
    onWaiting: () => setPhase((p) => (p === 'playing' ? 'loading' : p)),
    onTimeUpdate: (e) => setTime({ cur: e.currentTarget.currentTime, dur: e.currentTarget.duration || song?.duration || 0 }),
    onLoadedMetadata: (e) => {
      const dur = e.currentTarget.duration;
      setTime((t) => ({ ...t, dur }));
    },
    onEnded: () => {
      setStaticOn(true);
      onEnded();
    },
    onError: () => {
      if (!src) return;
      setPhase('error');
      setErrorMsg("This browser can't play this video's format.");
      skipTimer.current = setTimeout(() => onNext(), 4000);
    },
  };

  const pct = time.dur ? ((seeking ?? time.cur) / time.dur) * 100 : 0;
  const playing = phase === 'playing' || phase === 'loading';
  const screenClasses = [
    'screen',
    fxOn('scanlines') && 'fx-scanlines',
    fxOn('curve') && 'fx-curve',
    fxOn('glow') && 'fx-glow',
    fx.wide ? 'wide' : 'square',
    isFull && 'is-full',
  ].filter(Boolean).join(' ');

  return (
    <div className="tv">
      <div className="tv-cabinet">
        <div className="tv-bezel">
          <div className={screenClasses} ref={screenRef} onDoubleClick={toggleFullscreen}>
            <video
              ref={videoRef}
              src={src || undefined}
              playsInline
              preload="auto"
              onClick={togglePlay}
              {...ev}
            />
            {!song && (
              <div className="bluescreen" onClick={togglePlay}>
                <div className="osd osd-big">{hasSongs ? 'NO SIGNAL' : 'NO TAPES'}</div>
                <div className="osd">{hasSongs ? 'PRESS ▶ TO START' : 'ASK AN ADMIN TO SET UP THE LIBRARY'}</div>
              </div>
            )}
            {song && phase === 'preparing' && !staticOn && (
              <div className="bluescreen">
                <div className="osd osd-big">TRACKING…</div>
                <div className="osd">PREPARING TAPE {progress > 0 ? `${Math.round(progress * 100)}%` : ''}</div>
                <div className="tracking-bar"><div style={{ width: `${Math.round(progress * 100)}%` }} /></div>
              </div>
            )}
            {phase === 'error' && (
              <div className="bluescreen error">
                <div className="osd osd-big">TAPE ERROR</div>
                <div className="osd small">{errorMsg}</div>
                <div className="osd small">SKIPPING…</div>
              </div>
            )}
            {staticOn && fxOn("noise") ? <Static /> : null}
            {fx.osd && osd && <div className={`osd osd-top osd-${osd.kind}`}>{osd.text}</div>}
            {fx.osd && song && showCredits && phase !== 'error' && (
              <div className="credits">
                <div className="credits-artist">{song.artist}</div>
                <div className="credits-title">“{song.title}”</div>
              </div>
            )}
            <div className="screen-glass" />
          </div>
        </div>

        <div className="tv-panel">
          <div className="counter">
            <span className="counter-time">{fmtTime(seeking ?? time.cur)}</span>
            <input
              className="seek"
              type="range"
              min="0"
              max={time.dur || 0}
              step="0.1"
              value={seeking ?? time.cur}
              disabled={!src}
              style={{ '--pct': `${pct}%` }}
              onChange={(e) => setSeeking(Number(e.target.value))}
              onPointerUp={(e) => {
                if (videoRef.current) videoRef.current.currentTime = Number(e.currentTarget.value);
                setSeeking(null);
              }}
              onKeyUp={(e) => {
                if (videoRef.current) videoRef.current.currentTime = Number(e.currentTarget.value);
                setSeeking(null);
              }}
              aria-label="Seek"
            />
            <span className="counter-time">{fmtTime(time.dur)}</span>
          </div>

          <div className="buttons">
            <div className="btn-group">
              <TvButton label="PREV" icon="prev" onClick={handlePrev} disabled={!song} />
              <TvButton label={playing ? 'PAUSE' : 'PLAY'} icon={playing ? 'pause' : 'play'} onClick={togglePlay} big />
              <TvButton label="NEXT" icon="next" onClick={onNext} disabled={!hasSongs} />
            </div>
            <div className="btn-group">
              <TvButton label="SHUF" icon="shuffle" onClick={onToggleShuffle} led={shuffle} pressed={shuffle} />
              <TvButton label="FAV" icon={song?.favorite ? 'starFull' : 'star'} onClick={() => song && onToggleFavorite(song.id)} disabled={!song} led={!!song?.favorite} pressed={!!song?.favorite} />
            </div>
            <div className="btn-group volume-group">
              <TvButton label={audio.muted ? 'UNMUTE' : 'MUTE'} icon={audio.muted || audio.volume === 0 ? 'muted' : 'volume'} onClick={toggleMute} pressed={audio.muted} />
              <input
                className="volume"
                type="range"
                min="0"
                max="1"
                step="0.02"
                value={audio.muted ? 0 : audio.volume}
                style={{ '--pct': `${(audio.muted ? 0 : audio.volume) * 100}%` }}
                onChange={(e) => setVolume(Number(e.target.value))}
                aria-label="Volume"
              />
            </div>
            <div className="btn-group">
              <div className="fx-wrap">
                <TvButton label="FX" icon="fx" onClick={() => setFxMenu((o) => !o)} led={fx.enabled} pressed={fxMenu} />
                {fxMenu && (
                  <>
                    <div className="menu-backdrop" onClick={() => setFxMenu(false)} />
                    <div className="fx-menu" role="menu">
                      <div className="fx-title">PICTURE</div>
                      <FxToggle label="CRT effects" checked={fx.enabled} onChange={(v) => setFx({ ...fx, enabled: v })} strong />
                      <FxToggle label="Scanlines" checked={fx.scanlines} disabled={!fx.enabled} onChange={(v) => setFx({ ...fx, scanlines: v })} />
                      <FxToggle label="Curved glass" checked={fx.curve} disabled={!fx.enabled} onChange={(v) => setFx({ ...fx, curve: v })} />
                      <FxToggle label="Glow & flicker" checked={fx.glow} disabled={!fx.enabled} onChange={(v) => setFx({ ...fx, glow: v })} />
                      <FxToggle label="Static between tapes" checked={fx.noise} disabled={!fx.enabled} onChange={(v) => setFx({ ...fx, noise: v })} />
                      <div className="fx-sep" />
                      <FxToggle label="On-screen display" checked={fx.osd} onChange={(v) => setFx({ ...fx, osd: v })} />
                      <FxToggle label="Widescreen 16:9" checked={fx.wide} onChange={(v) => setFx({ ...fx, wide: v })} />
                    </div>
                  </>
                )}
              </div>
              <TvButton label="FULL" icon="full" onClick={toggleFullscreen} />
            </div>
          </div>
        </div>
        <div className="tv-badge">
          <span className={`power-led ${playing ? 'on' : ''}`} />
          <span className="tv-brand">JUKEVISION</span>
          <span className="tv-model">COLOR TV · STEREO</span>
        </div>
      </div>
      <div className="now-playing" aria-live="polite">
        {song ? (
          <>
            <span className="np-title">{song.title}</span>
            <span className="np-artist">{song.artist}</span>
            {song.explicit && <span className="badge-e" title="Explicit">E</span>}
          </>
        ) : (
          <span className="np-artist">Pick a tape or press play to shuffle</span>
        )}
      </div>
    </div>
  );
}

function TvButton({ label, icon, onClick, disabled, led, pressed, big }) {
  return (
    <button
      type="button"
      className={`tv-btn ${big ? 'big' : ''} ${pressed ? 'pressed' : ''}`}
      onClick={onClick}
      disabled={disabled}
      aria-label={label}
      aria-pressed={pressed === undefined ? undefined : !!pressed}
      title={label}
    >
      {led !== undefined && <span className={`led ${led ? 'on' : ''}`} />}
      <Icon name={icon} />
      <span className="tv-btn-label">{label}</span>
    </button>
  );
}

function FxToggle({ label, checked, onChange, disabled, strong }) {
  return (
    <label className={`fx-toggle ${disabled ? 'disabled' : ''} ${strong ? 'strong' : ''}`}>
      <span>{label}</span>
      <input type="checkbox" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
      <span className="switch" aria-hidden="true" />
    </label>
  );
}

/** Animated TV snow. */
function Static() {
  const ref = useRef(null);
  useEffect(() => {
    const c = ref.current;
    const ctx = c.getContext('2d');
    const w = (c.width = 160);
    const h = (c.height = 120);
    const img = ctx.createImageData(w, h);
    let raf;
    const draw = () => {
      const d = img.data;
      for (let i = 0; i < d.length; i += 4) {
        const v = (Math.random() * 255) | 0;
        d[i] = d[i + 1] = d[i + 2] = v;
        d[i + 3] = 255;
      }
      ctx.putImageData(img, 0, 0);
      raf = requestAnimationFrame(draw);
    };
    draw();
    return () => cancelAnimationFrame(raf);
  }, []);
  return <canvas className="static" ref={ref} aria-hidden="true" />;
}
