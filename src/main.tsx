import React, { useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import QRCode from 'qrcode';
import './styles.css';
import {
  configured,
  login,
  createRoom,
  joinRoom,
  submitSecret,
  watchRoom,
  watchReveal,
  watchSubmissions,
  beginReveal,
  hideReveal,
  savePlayers,
  saveTheme,
  saveTimerOff,
  saveRevealSeconds,
  saveShareList,
  startTurn,
  saveSpin,
  resetRound,
  leaveRoom,
  removePlayer,
  type Room,
  type Reveal,
} from './firebase';
import { capture, captureEntry, parseRoom, remainingMs, roomCode, spinAngle, spinWheel, TURN_SECONDS, undoCapture, winner, type Capture, type Player, type Spin } from './game';

const demoAdjectives = ['Amber', 'Velvet', 'Silver', 'Golden', 'Neon', 'Quiet'];
const demoNouns = ['Atlas', 'Comet', 'Falcon', 'Lotus', 'Orbit', 'Cedar'];
const demoNames = ['Maya', 'Sam', 'Jordan', 'Priya'];
const PRESET_CATEGORIES = [
  'Cities',
  'Countries',
  'Sports',
  'Jobs',
  'Animals',
  'Foods',
  'Movies',
  'TV Shows',
  'Celebrities',
  'Fictional Characters',
  'Superheroes',
  'Video Games',
  'Musicians',
  'Brands',
  'Historical Figures',
  'Car Brands',
  'Colors',
  'Fruits',
  'Ice Cream Flavors',
  'Musical Instruments',
  'School Subjects',
  'Hobbies',
  'Book Titles',
  'Board Games',
  'Holiday Destinations',
  'Fast Food Chains',
];
const mk = (id: string, name: string): Player => ({
  id,
  name,
  submitted: false,
  leaderId: id,
  members: [],
  eliminated: false,
});

function App() {
  const fromUrl = parseRoom(location.pathname, location.search);
  const saved =
    (/^[A-Z2-9]{6}$/.test(localStorage.empireRoom || '') &&
      (localStorage.empireRoom || '') !== 'EMPIRE' &&
      localStorage.empireRoom) ||
    '';
  const restored = saved && (!fromUrl || saved === fromUrl) ? saved : '';
  const [screen, setScreen] = useState<'home' | 'setup' | 'join' | 'game'>(
    restored ? 'game' : fromUrl ? 'join' : 'home'
  );
  const [code, setCode] = useState(restored || fromUrl);
  const [name, setName] = useState(localStorage.empireName || '');
  const [category, setCategory] = useState('');
  const [duration, setDuration] = useState(30);
  const [timerOn, setTimerOn] = useState(true);
  const [secret, setSecret] = useState('');
  const [uid, setUid] = useState('');
  const [room, setRoom] = useState<Room | null>(null);
  const [error, setError] = useState('');
  const [helpOpen, setHelpOpen] = useState(false);
  const [themeDraft, setThemeDraft] = useState(category);
  const [themeSaved, setThemeSaved] = useState(false);
  const [copied, setCopied] = useState(false);
  const [submissions, setSubmissions] = useState<Record<string, { word: string }>>({});
  const [qr, setQr] = useState('');
  const [now, setNow] = useState(Date.now());
  const [demo] = useState(!configured);
  const [reveal, setReveal] = useState<Reveal | null>(null);
  const [revealSettled, setRevealSettled] = useState(false);
  const hidingRevealRef = useRef(false);
  const isHost = Boolean(uid && room?.hostId === uid);
  const fail = (e: unknown) => setError(e instanceof Error ? e.message : String(e));

  useEffect(() => {
    if (configured) {
      login()
        .then(u => setUid(u.uid))
        .catch(e => setError(e instanceof Error ? e.message : String(e) || 'Sign in failed'));
    } else {
      const id = localStorage.empireDemoUid || crypto.randomUUID();
      localStorage.empireDemoUid = id;
      setUid(id);
    }
  }, []);

  useEffect(() => {
    if (screen !== 'game' || !code || demo || !uid) return;
    return watchRoom(
      code,
      r => {
        setRoom(r);
        if (!r) {
          setError('Room not found');
        } else if (!r.players?.[uid]) {
          localStorage.removeItem('empireRoom');
          setRoom(null);
          setError('You are no longer in this room');
          setScreen('join');
        } else {
          setError('');
        }
      },
      message => {
        setError(message);
        localStorage.removeItem('empireRoom');
        setScreen('join');
      }
    );
  }, [screen, code, demo, uid]);

  const playerIdsKey = Object.keys(room?.players || {})
    .sort()
    .join(',');

  useEffect(() => {
    if (!isHost || !code || demo || !(room?.phase === 'playing' || room?.phase === 'finished')) return;
    const ids = playerIdsKey ? playerIdsKey.split(',') : [];
    return watchSubmissions(code, ids, s => setSubmissions(s || {}));
  }, [isHost, code, demo, room?.phase, playerIdsKey]);

  useEffect(() => {
    if (room?.settings?.category !== undefined) setThemeDraft(room.settings.category);
  }, [room?.settings?.category]);

  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(id);
  }, []);

  // Attach to the reveal list only while the room is revealing. Rules let the
  // host read it; everyone else is cancelled by the database the moment words
  // exist, so non-hosts never receive the list.
  useEffect(() => {
    if (demo || room?.phase !== 'reveal' || !code) {
      if (room?.phase !== 'reveal') {
        setReveal(null);
        setRevealSettled(false);
        hidingRevealRef.current = false;
      }
      return;
    }
    setRevealSettled(false);
    hidingRevealRef.current = false;
    return watchReveal(
      code,
      v => {
        setReveal(v);
        setRevealSettled(true);
      },
      () => {
        setReveal(null);
        setRevealSettled(true);
      }
    );
  }, [room?.phase, code, demo]);

  // Host auto-hides the list when the timer runs out (or if the list is gone).
  // A reveal with endsAt=0 has no timer: it stays up until the host hides it.
  useEffect(() => {
    if (demo || !isHost || room?.phase !== 'reveal' || hidingRevealRef.current) return;
    if (!reveal && revealSettled) {
      hidingRevealRef.current = true;
      hideReveal(code, uid).catch(() => {
        hidingRevealRef.current = false;
      });
      return;
    }
    if (reveal && reveal.endsAt > 0 && remainingMs(reveal.endsAt, now) === 0) {
      hidingRevealRef.current = true;
      hideReveal(code, uid).catch(() => {
        hidingRevealRef.current = false;
      });
    }
  }, [now, room?.phase, reveal, revealSettled, isHost, code, uid, demo]);

  useEffect(() => {
    if (demo && room?.phase === 'reveal' && reveal && reveal.endsAt > 0 && remainingMs(reveal.endsAt, now) === 0) {
      setRoom(r => (r ? { ...r, phase: 'playing' } : r));
      setReveal(null);
    }
  }, [now, room?.phase, reveal, demo]);

  useEffect(() => {
    if (!code || !/^[A-Z2-9]{6}$/.test(code)) {
      setQr('');
      return;
    }
    let cancelled = false;
    const url = `${location.origin}/empire/${code}`;
    QRCode.toDataURL(url, { margin: 1, width: 220, color: { dark: '#18120d', light: '#fffaf3' } })
      .then(dataUrl => {
        if (!cancelled) setQr(dataUrl);
      })
      .catch(() => {
        if (!cancelled) setQr('');
      });
    return () => {
      cancelled = true;
    };
  }, [code]);

  function remember(trimmedName: string) {
    localStorage.empireName = trimmedName;
  }
  function saveRoom(c: string) {
    localStorage.empireRoom = c;
  }

  async function host(e?: React.FormEvent) {
    e?.preventDefault();
    const cleanName = name.trim();
    const cleanCategory = category.trim();
    if (!cleanName) return setError('Add your name');
    if (!cleanCategory) return setError('Add a theme');
    setError('');
    setName(cleanName);
    setCategory(cleanCategory);
    remember(cleanName);
    const c = roomCode();
    setCode(c);
    history.replaceState({}, '', `/empire/${c}`);
    if (demo) {
      const me = mk(uid, cleanName);
      const extra = Object.fromEntries(
        demoNames.map((n, i) => [`demo${i}`, { ...mk(`demo${i}`, n), submitted: true }])
      );
      setRoom({
        hostId: uid,
        phase: 'lobby',
        createdAt: Date.now(),
        settings: { category: cleanCategory, revealSeconds: duration, timerOff: !timerOn },
        players: { [uid]: me, ...extra },
      });
      saveRoom(c);
      setScreen('game');
    } else {
      try {
        await createRoom(c, uid, cleanName, cleanCategory, duration, !timerOn);
        saveRoom(c);
        setScreen('game');
      } catch (err) {
        fail(err);
      }
    }
  }

  async function join(e?: React.FormEvent) {
    e?.preventDefault();
    const cleanName = name.trim();
    const c = code.trim().toUpperCase();
    if (!cleanName || !c) return setError('Add your name and room code');
    setError('');
    setName(cleanName);
    remember(cleanName);
    setCode(c);
    history.replaceState({}, '', `/empire/${c}`);
    if (demo) {
      setError('Live rooms connect after Firebase setup. Use Host game to preview the full flow.');
      return;
    }
    try {
      await joinRoom(c, mk(uid, cleanName));
      saveRoom(c);
      setScreen('game');
    } catch (err) {
      fail(err);
    }
  }

  async function submit(e?: React.FormEvent) {
    e?.preventDefault();
    const cleanSecret = secret.trim();
    if (!cleanSecret) return;
    if (!uid || !room?.players?.[uid]) {
      setError('Join this room before submitting a word');
      localStorage.removeItem('empireRoom');
      setScreen('join');
      return;
    }
    setError('');
    try {
      if (demo) {
        setRoom(r =>
          r ? { ...r, players: { ...r.players, [uid]: { ...r.players[uid], submitted: true } } } : r
        );
      } else {
        await submitSecret(code, uid, cleanSecret);
      }
      setSecret('');
    } catch (err) {
      fail(err);
    }
  }

  async function changeTheme(next: string) {
    if (!room || !isHost || !next) return;
    setError('');
    try {
      if (demo) {
        setRoom({ ...room, settings: { ...room.settings, category: next } });
      } else {
        await saveTheme(code, uid, next);
      }
      setThemeSaved(true);
      setTimeout(() => setThemeSaved(false), 1800);
    } catch (err) {
      fail(err);
    }
  }

  async function toggleTimer() {
    if (!room || !isHost) return;
    const next = !room.settings?.timerOff;
    setError('');
    try {
      if (demo) {
        setRoom({ ...room, settings: { ...room.settings, timerOff: next } });
      } else {
        await saveTimerOff(code, uid, next);
      }
    } catch (err) {
      fail(err);
    }
  }

  async function toggleShareList() {
    if (!room || !isHost) return;
    const next = !room.settings?.shareList;
    setError('');
    try {
      if (demo) {
        setRoom({ ...room, settings: { ...room.settings, shareList: next } });
      } else {
        await saveShareList(code, uid, next, room.phase === 'reveal' ? reveal : null);
      }
    } catch (err) {
      fail(err);
    }
  }

  async function changeRevealSeconds(nextSeconds: number) {
    if (!room || !isHost) return;
    setError('');
    try {
      if (demo) {
        setRoom({ ...room, settings: { ...room.settings, revealSeconds: nextSeconds } });
      } else {
        await saveRevealSeconds(code, uid, nextSeconds);
      }
    } catch (err) {
      fail(err);
    }
  }

  async function startTurnTimer() {
    if (!room || !isHost) return;
    setError('');
    try {
      if (demo) {
        setRoom({ ...room, state: { ...room.state, turnEndsAt: Date.now() + TURN_SECONDS * 1000 } });
      } else {
        await startTurn(code, uid);
      }
    } catch (err) {
      fail(err);
    }
  }

  async function spin() {
    if (!room || !isHost) return;
    setError('');
    try {
      const next = spinWheel(wheelNames(room.players || {}));
      if (demo) {
        setRoom({ ...room, state: { ...room.state, spin: next } });
      } else {
        await saveSpin(code, uid, next);
      }
    } catch (err) {
      fail(err);
    }
  }

  async function playAgain() {
    if (!room || !isHost) return;
    setError('');
    try {
      if (demo) {
        const players = Object.fromEntries(
          Object.values(room.players || {}).map(p => [p.id, mk(p.id, p.name)])
        );
        setRoom({ ...room, phase: 'lobby', players, state: {} });
      } else {
        await resetRound(code, uid);
      }
      setSubmissions({});
    } catch (err) {
      fail(err);
    }
  }

  function leave() {
    const r = room;
    const currentCode = code;
    localStorage.removeItem('empireRoom');
    setRoom(null);
    setCode('');
    setQr('');
    setError('');
    history.replaceState({}, '', '/empire/');
    setScreen('home');
    if (!demo && r?.players?.[uid]) leaveRoom(currentCode, uid).catch(() => {});
  }

  async function kick(id: string) {
    if (!room || !isHost || demo) return;
    setError('');
    try {
      await removePlayer(code, uid, id);
    } catch (err) {
      fail(err);
    }
  }

  async function start() {
    if (!room) return;
    setError('');
    try {
      if (demo) {
        const revealSecs = room.settings?.revealSeconds || duration;
        const words = [
          secret || `${demoAdjectives[0]} ${demoNouns[0]}`,
          ...Object.keys(room.players)
            .filter(x => x !== uid)
            .map((_, i) => `${demoAdjectives[(i + 1) % demoAdjectives.length]} ${demoNouns[(i + 1) % demoNouns.length]}`),
        ];
        setRoom({ ...room, phase: 'reveal' });
        setReveal({ words, endsAt: room.settings?.timerOff ? 0 : Date.now() + revealSecs * 1000 });
      } else {
        await beginReveal(code, uid);
      }
    } catch (err) {
      fail(err);
    }
  }

  function endReveal() {
    if (!room) return;
    if (demo) {
      setRoom({ ...room, phase: 'playing' });
      setReveal(null);
    } else {
      hideReveal(code, uid).catch(err => fail(err));
    }
  }

  async function doCapture(a: string, b: string) {
    if (!room) return;
    setError('');
    try {
      const players = capture(room.players || {}, a, b);
      const captures = [...(room.state?.captures || []), captureEntry(room.players || {}, a, b)];
      const win = winner(players);
      if (demo) {
        setRoom({ ...room, players, state: { ...room.state, captures, turnEndsAt: null }, phase: win ? 'finished' : 'playing' });
      } else {
        await savePlayers(code, uid, players, captures, win ? 'finished' : undefined);
      }
    } catch (err) {
      fail(err);
    }
  }

  async function undoLast() {
    const log = room?.state?.captures || [];
    const last = log.at(-1);
    if (!room || !isHost || !last) return;
    setError('');
    try {
      const players = undoCapture(room.players || {}, last);
      const captures = log.slice(0, -1);
      if (demo) {
        setRoom({ ...room, players, state: { ...room.state, captures, turnEndsAt: null }, phase: 'playing' });
      } else {
        await savePlayers(code, uid, players, captures, 'playing');
      }
    } catch (err) {
      fail(err);
    }
  }

  function copyLink() {
    navigator.clipboard
      .writeText(share)
      .then(() => {
        setCopied(true);
        setTimeout(() => setCopied(false), 1800);
      })
      .catch(() => {});
  }

  const share = `${location.origin}/empire/${code}`;
  const pageProps = { help: () => setHelpOpen(true), helpOpen, closeHelp: () => setHelpOpen(false) };

  if (screen === 'home') {
    return (
      <Page {...pageProps}>
        <section className="hero">
          <div className="crown">♜</div>
          <p className="eyebrow">The social memory game</p>
          <h1>
            Build your
            <br />
            <em>Empire.</em>
          </h1>
          <p className="lead">
            Choose a secret identity. Remember the list. Guess your friends. Rule the room.
          </p>
          <div className="actions">
            <button onClick={() => { setError(''); setScreen('setup'); }}>Host a game</button>
            <button className="ghost" onClick={() => { setError(''); setScreen('join'); }}>
              Join with code
            </button>
          </div>
          {demo && <p className="demo">Preview mode · realtime setup in progress</p>}
        </section>
      </Page>
    );
  }

  if (screen === 'setup') {
    return (
      <Page {...pageProps}>
        <Card title="Host a game" back={() => { setError(''); setScreen('home'); }}>
          <form onSubmit={host}>
            <Field label="Your name" value={name} set={setName} placeholder="Param" />
            <Field
              label="Secret category"
              value={category}
              set={setCategory}
              placeholder="Pick a preset or type your own"
            />
            <CategoryPresets value={category} onSelect={setCategory} />
            <label className="timer-row">
              Reveal timer
              <button
                type="button"
                className={timerOn ? 'toggle on' : 'toggle'}
                aria-pressed={timerOn}
                onClick={() => setTimerOn(v => !v)}
              >
                {timerOn ? 'On' : 'Off'}
              </button>
            </label>
            {timerOn && (
              <label>
                Reveal time <b>{duration} seconds</b>
                <input
                  type="range"
                  min="15"
                  max="60"
                  step="5"
                  value={duration}
                  onChange={e => setDuration(+e.target.value)}
                />
              </label>
            )}
            <button type="submit" disabled={!uid}>
              Create room
            </button>
            <ErrorText text={error} />
          </form>
        </Card>
      </Page>
    );
  }

  if (screen === 'join') {
    return (
      <Page {...pageProps}>
        <Card title="Join a room" back={() => { setError(''); setScreen('home'); }}>
          <form onSubmit={join}>
            <Field
              label="Room code"
              value={code}
              set={v => setCode(v.toUpperCase())}
              placeholder="ABC234"
            />
            <Field label="Your name" value={name} set={setName} placeholder="Your name" />
            <button type="submit" disabled={!uid}>
              Join game
            </button>
            <ErrorText text={error} />
          </form>
        </Card>
      </Page>
    );
  }

  if (!room) {
    return (
      <Page {...pageProps}>
        <div className="loader">
          {error ? 'Could not join room' : `Joining ${code}…`}
          <ErrorText text={error} />
          {error && (
            <div className="actions">
              <button onClick={leave}>Back to home</button>
            </div>
          )}
        </div>
      </Page>
    );
  }

  if (room.phase === 'reveal') {
    if (isHost && reveal) {
      const timerLive = reveal.endsAt > 0;
      const left = Math.ceil(remainingMs(reveal.endsAt, now) / 1000);
      return (
        <Page {...pageProps}>
          <section className="reveal">
            {timerLive ? (
              <div className="timer">{left}</div>
            ) : (
              <p className="timer-off">Timer off. Hide the list when you're done.</p>
            )}
            <div className="reveal-share">
              <b>Everyone sees the list</b>
              <Toggle on={Boolean(room.settings?.shareList)} label="Everyone sees the list" onClick={toggleShareList} />
            </div>
            <div className="word-grid">
              {reveal.words.map((w, idx) => (
                <span key={`${w}-${idx}`}>{w}</span>
              ))}
            </div>
            <button className="ghost" onClick={endReveal}>
              Hide now
            </button>
          </section>
        </Page>
      );
    }
    if (isHost) {
      return (
        <Page {...pageProps}>
          <div className="loader">Preparing the list…</div>
          <ErrorText text={error} />
        </Page>
      );
    }
    const shared = room.state?.reveal;
    if (shared?.words?.length && (!shared.endsAt || remainingMs(shared.endsAt, now) > 0)) {
      return (
        <Page {...pageProps}>
          <section className="reveal">
            {shared.endsAt > 0 && (
              <div className="timer">{Math.ceil(remainingMs(shared.endsAt, now) / 1000)}</div>
            )}
            <ScreenshotShield>
              <div className="word-grid">
                {shared.words.map((w, idx) => (
                  <span key={`${w}-${idx}`}>{w}</span>
                ))}
              </div>
            </ScreenshotShield>
          </section>
        </Page>
      );
    }
    return (
      <Page {...pageProps}>
        <section className="reveal">
          <p className="eyebrow">Room {code}</p>
          <h2>The host has the list.</h2>
          <p className="reveal-note">Only the host can see it. Sit tight.</p>
        </section>
      </Page>
    );
  }

  if (room.phase === 'playing' || room.phase === 'finished') {
    return (
      <Page {...pageProps}>
        <button className="leave-room game-leave" onClick={leave}>
          Leave room
        </button>
        <Board
          room={room}
          host={isHost}
          capture={doCapture}
          code={code}
          submissions={submissions}
          onRevealAgain={start}
          timerOff={Boolean(room.settings?.timerOff)}
          revealSeconds={room.settings?.revealSeconds || 30}
          onToggleTimer={toggleTimer}
          onChangeRevealSeconds={changeRevealSeconds}
          onPlayAgain={playAgain}
          onToggleShareList={toggleShareList}
          onUndo={undoLast}
          now={now}
          onStartTurn={startTurnTimer}
          onSpin={spin}
        />
        <ErrorText text={error} />
      </Page>
    );
  }

  const players = Object.values(room.players || {}).filter(p => p && p.id && p.name);
  const readyCount = players.filter(p => p.submitted).length;
  const everyoneReady = players.length > 0 && readyCount === players.length;
  const roomTimerOff = Boolean(room.settings?.timerOff);
  const roomRevealSeconds = room.settings?.revealSeconds || 30;

  return (
    <Page {...pageProps}>
      <section className="lobby">
        <button className="leave-room" onClick={leave}>
          Leave room
        </button>
        <div className="room-head">
          <div>
            <p className="eyebrow">Room {code}</p>
            <h2>EMPIRE</h2>
          </div>
        </div>
        {!isHost && room.settings?.category && (
          <div className="category-banner">
            <b>Category</b>
            <strong>{room.settings.category}</strong>
          </div>
        )}
        <div className="share">
          {qr && <img src={qr} alt={`QR code to join room ${code}`} />}
          <span>{share}</span>
          <button className="mini" onClick={copyLink}>
            {copied ? 'Copied!' : 'Copy link'}
          </button>
        </div>
        <div className="lobby-grid">
          <div>
            <h3>
              Players <b>{players.length}</b>
            </h3>
            {players.map(p => (
              <div className="player" key={p.id}>
                <i>{p.name[0]}</i>
                <span>
                  {p.name}
                  {p.id === room.hostId && <small> Host</small>}
                </span>
                <em className={p.submitted ? 'ready' : ''}>
                  {p.submitted ? 'Ready' : 'Choosing…'}
                </em>
                {isHost && p.id !== room.hostId && (
                  <button className="remove" onClick={() => kick(p.id)}>
                    Remove
                  </button>
                )}
              </div>
            ))}
            <div className="lobby-settings">
              <div className="setting-row share-row">
                <b>Everyone sees the list</b>
                {isHost ? (
                  <Toggle on={Boolean(room.settings?.shareList)} label="Everyone sees the list" onClick={toggleShareList} />
                ) : (
                  <span>{room.settings?.shareList ? 'On' : 'Off'}</span>
                )}
              </div>
              <div className="setting-row">
                <b>Reveal timer</b>
                {isHost ? (
                  <button
                    type="button"
                    className={roomTimerOff ? 'toggle' : 'toggle on'}
                    aria-pressed={!roomTimerOff}
                    onClick={toggleTimer}
                  >
                    {roomTimerOff ? 'Off' : 'On'}
                  </button>
                ) : (
                  <span>{roomTimerOff ? 'Off' : `${roomRevealSeconds}s`}</span>
                )}
              </div>
              {isHost && !roomTimerOff && (
                <label className="setting-range">
                  <span>
                    Reveal time <b>{roomRevealSeconds} seconds</b>
                  </span>
                  <input
                    type="range"
                    min="15"
                    max="60"
                    step="5"
                    value={roomRevealSeconds}
                    onChange={e => changeRevealSeconds(+e.target.value)}
                  />
                </label>
              )}
            </div>
          </div>
          <div className="secret">
            {isHost && (
              <div className="theme secret-theme">
                <b>Theme</b>
                <form
                  className="theme-edit"
                  onSubmit={e => {
                    e.preventDefault();
                    const trimmed = themeDraft.trim();
                    if (trimmed && trimmed !== (room.settings?.category || '')) {
                      changeTheme(trimmed);
                    }
                  }}
                >
                  <input
                    aria-label="Room theme"
                    placeholder="Type a custom theme"
                    value={themeDraft}
                    onChange={e => setThemeDraft(e.target.value)}
                  />
                  <button
                    type="submit"
                    className="mini"
                    disabled={!themeDraft.trim() || themeDraft.trim() === (room.settings?.category || '')}
                  >
                    {themeSaved ? 'Saved' : 'Save'}
                  </button>
                </form>
                <CategoryPresets
                  value={themeDraft}
                  onSelect={next => {
                    setThemeDraft(next);
                    if (next !== (room.settings?.category || '')) changeTheme(next);
                  }}
                />
              </div>
            )}
            <p>Choose your secret word</p>
            <small>Pick a word that fits the theme. Only the host will see who submitted it.</small>
            {room.players?.[uid]?.submitted ? (
              <>
                <div className="sealed">✓ Word submitted</div>
                <small>Your word is private until the reveal.</small>
              </>
            ) : (
              <form onSubmit={submit}>
                <input value={secret} onChange={e => setSecret(e.target.value)} placeholder="" />
                <button type="submit" disabled={!secret.trim()}>
                  Submit my word
                </button>
              </form>
            )}
          </div>
        </div>
        {players.length > 1 && (everyoneReady || room.state?.spin) && (
          <Wheel names={wheelNames(room.players)} spin={room.state?.spin} onSpin={isHost ? spin : undefined} />
        )}
        {isHost && (
          <div className="hostbar">
            <span>
              {readyCount}/{players.length} ready
            </span>
            <button disabled={!everyoneReady} onClick={start}>
              Reveal the list
            </button>
          </div>
        )}
        {isHost && readyCount < players.length && (
          <p className="hint">Everyone needs a word in before the reveal.</p>
        )}
        <ErrorText text={error} />
      </section>
    </Page>
  );
}

function Board({
  room,
  host,
  capture,
  code,
  submissions,
  onRevealAgain,
  timerOff,
  revealSeconds,
  onToggleTimer,
  onChangeRevealSeconds,
  onPlayAgain,
  onToggleShareList,
  onUndo,
  now,
  onStartTurn,
  onSpin,
}: {
  room: Room;
  host: boolean;
  capture: (a: string, b: string) => void;
  code: string;
  submissions: Record<string, { word: string }>;
  onRevealAgain: () => void;
  timerOff: boolean;
  revealSeconds: number;
  onToggleTimer: () => void;
  onChangeRevealSeconds: (seconds: number) => void;
  onPlayAgain: () => void;
  onToggleShareList: () => void;
  onUndo: () => void;
  now: number;
  onStartTurn: () => void;
  onSpin: () => void;
}) {
  const players = room.players || {};
  const alive = Object.values(players).filter(p => p && p.id && p.name && !p.eliminated);
  const win = winner(players);
  const turnEndsAt = room.state?.turnEndsAt || 0;
  // Capped so a phone whose clock runs behind never shows more than a full turn.
  const turnLeft = Math.min(TURN_SECONDS, Math.ceil(remainingMs(turnEndsAt, now) / 1000));
  const last: Capture | undefined = room.state?.captures?.at(-1);
  const [a, setA] = useState(alive[0]?.id || '');
  const [b, setB] = useState(alive[1]?.id || '');

  useEffect(() => {
    if (alive.length === 0) return;
    const nextA = alive.some(p => p.id === a) ? a : alive[0].id;
    const nextB = alive.some(p => p.id === b && p.id !== nextA)
      ? b
      : alive.find(p => p.id !== nextA)?.id || '';
    if (nextA !== a) setA(nextA);
    if (nextB !== b) setB(nextB);
  }, [alive, a, b]);

  return (
    <section className="board">
      <p className="eyebrow">Room {code} · Game on</p>
      <h2>{win ? `${win.name} rules the empire.` : 'Who remembers who?'}</h2>
      <p className="muted">
        Guess aloud. The host records a correct capture; the losing empire moves as one.
      </p>
      {!win && !last && (host || room.state?.spin) && (
        <Wheel names={wheelNames(players)} spin={room.state?.spin} onSpin={host ? onSpin : undefined} />
      )}
      {!win && (host || turnEndsAt > 0) && (
        <div className="turn-timer">
          {turnEndsAt > 0 && (
            <b className={turnLeft <= 5 ? 'low' : ''} role="timer">
              {turnLeft > 0 ? turnLeft : "Time's up"}
            </b>
          )}
          {host && (
            <button onClick={onStartTurn}>{turnEndsAt > 0 ? 'Restart timer' : `Start ${TURN_SECONDS}s timer`}</button>
          )}
        </div>
      )}
      {host && (
        <details className="identity-key">
          <summary>Host identity key</summary>
          {Object.entries(submissions).map(([id, s]) => (
            <div key={id}>
              <span>{s.word}</span>
              <b>{players[id]?.name || 'Player left'}</b>
            </div>
          ))}
        </details>
      )}
      <EmpireMap players={players} />
      {host && !win && alive.length >= 2 && (
        <div className="capture">
          <select value={a} onChange={e => setA(e.target.value)}>
            {alive.map(p => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
          <span>captured</span>
          <select value={b} onChange={e => setB(e.target.value)}>
            {alive.map(p => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
          <button disabled={!a || !b || a === b} onClick={() => capture(a, b)}>
            Record
          </button>
        </div>
      )}
      {host && last && (
        <button className="ghost undo" onClick={onUndo}>
          ↶ Undo: {players[last.by]?.name || 'Player left'} captured {players[last.target]?.name || 'Player left'}
        </button>
      )}
      {host && !win && (
        <div className="board-controls">
          <button className="ghost reveal-again" onClick={onRevealAgain}>
            Reveal the list again
          </button>
          <button className="board-timer" aria-pressed={Boolean(room.settings?.shareList)} onClick={onToggleShareList}>
            Everyone sees the list: {room.settings?.shareList ? 'on' : 'off'}
          </button>
          <button className="board-timer" onClick={onToggleTimer}>
            Reveal timer: {timerOff ? 'off' : `on (${revealSeconds}s)`}
          </button>
          {!timerOff && (
            <label className="board-duration">
              Reveal time <b>{revealSeconds}s</b>
              <input
                type="range"
                min="15"
                max="60"
                step="5"
                value={revealSeconds}
                onChange={e => onChangeRevealSeconds(+e.target.value)}
              />
            </label>
          )}
        </div>
      )}
      {host && win && (
        <button className="play-again" onClick={onPlayAgain}>
          Play again
        </button>
      )}
    </section>
  );
}

const wheelNames = (players: Record<string, Player>) =>
  Object.values(players)
    .filter(p => p && p.id && p.name)
    .map(p => p.name);

const SPIN_MS = 4500;
const wheelPoint = (turn: number, r: number) =>
  `${(r * Math.sin(turn * 2 * Math.PI)).toFixed(2)} ${(-r * Math.cos(turn * 2 * Math.PI)).toFixed(2)}`;

// Everyone in the room gets the same spin, so every phone stops on the same name.
function Wheel({ names, spin, onSpin }: { names: string[]; spin?: Spin | null; onSpin?: () => void }) {
  const [angle, setAngle] = useState(() => (spin ? spinAngle(spin) : 0));
  const [spinning, setSpinning] = useState(false);
  const seen = useRef(spin?.at);
  useEffect(() => {
    if (!spin || spin.at === seen.current) return;
    seen.current = spin.at;
    setAngle(from => spinAngle(spin, from, 5));
    setSpinning(true);
    const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
    const id = setTimeout(() => setSpinning(false), still ? 0 : SPIN_MS);
    return () => clearTimeout(id);
  }, [spin?.at]);

  const slices = spin?.names || names;
  const n = slices.length;
  const size = Math.max(5, Math.min(11, 130 / n));
  return (
    <section className="wheel" aria-label="Who goes first">
      <div className="wheel-frame">
        <svg viewBox="-100 -100 200 200" aria-hidden="true"
          style={{ transform: `rotate(${angle}deg)`, transitionDuration: spinning ? `${SPIN_MS}ms` : '0ms' }}>
          {slices.map((name, i) => (
            <g key={i}>
              {n === 1 ? (
                <circle r="98" fill="var(--tree-0)" />
              ) : (
                <path d={`M0 0L${wheelPoint(i / n, 98)}A98 98 0 0 1 ${wheelPoint((i + 1) / n, 98)}Z`} fill={`var(--tree-${i % 5})`} />
              )}
              <text x="91" fontSize={size} transform={`rotate(${((i + 0.5) / n) * 360 - 90})`}>
                {name.length > 12 ? `${name.slice(0, 11)}…` : name}
              </text>
            </g>
          ))}
          <circle r="9" className="wheel-hub" />
        </svg>
      </div>
      <div className="wheel-side">
        <h3 aria-live="polite">{spin && !spinning ? `${spin.names[spin.pick]} goes first` : 'Who goes first?'}</h3>
        {onSpin && (
          <button disabled={spinning} onClick={onSpin}>
            {spin ? 'Spin again' : 'Spin the wheel'}
          </button>
        )}
      </div>
    </section>
  );
}

function EmpireMap({ players }: { players: Record<string, Player> }) {
  const everyone = Object.values(players).filter(p => p && p.id && p.name);
  const leaders = everyone.filter(p => !p.eliminated);
  const membersOf = (p: Player) => (p.members || []).map(id => players[id]).filter(Boolean);
  const empires = leaders.filter(p => membersOf(p).length > 0);
  const solo = leaders.filter(p => membersOf(p).length === 0);
  // Color follows the player, not their position, so it stays put as others are captured.
  const accent = (p: Player) =>
    ({ '--tree-accent': `var(--tree-${everyone.indexOf(p) % 5})` }) as React.CSSProperties;
  return (
    <section className="empire-map" aria-label="Live empire map">
      <div className="map-heading">
        <div>
          <p className="map-kicker">Live board</p>
          <h3>Empire map</h3>
        </div>
        <span>
          <i /> Updates for everyone
        </span>
      </div>
      <p className="map-help">
        Each leader starts alone. Captured players appear inside the empire they joined.
      </p>
      {empires.length > 0 && (
        <div className="empire-cards">
          {empires.map(leader => {
            const members = membersOf(leader);
            return (
              <article className="empire-card" key={leader.id} style={accent(leader)}>
                <div className="leader-node">
                  <i>{leader.name[0]}</i>
                  <strong>{leader.name}</strong>
                  <b>{members.length + 1}</b>
                </div>
                <ul>
                  {members.map(m => (
                    <li className="member-node" key={m.id}>
                      {m.name}
                    </li>
                  ))}
                </ul>
              </article>
            );
          })}
        </div>
      )}
      {solo.length > 0 && (
        <div className="solo-grid">
          {solo.map(p => (
            <div className="solo-node" key={p.id} style={accent(p)}>
              <i>{p.name[0]}</i>
              <strong>{p.name}</strong>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}

function Toggle({ on, label, onClick }: { on: boolean; label: string; onClick: () => void }) {
  return (
    <button type="button" className={on ? 'toggle on' : 'toggle'} aria-label={label} aria-pressed={on} onClick={onClick}>
      {on ? 'On' : 'Off'}
    </button>
  );
}

// Browsers have no API to block screenshots. This removes the list from the page
// whenever a capture shortcut starts or the page loses focus. Phone hardware-button
// screenshots send no event to a web page, so those cannot be stopped here.
function ScreenshotShield({ children }: { children: React.ReactNode }) {
  const [covered, setCovered] = useState(() => document.hidden || !document.hasFocus());
  useEffect(() => {
    const cover = () => setCovered(true);
    const onVisibility = () => {
      if (document.hidden) cover();
    };
    const onKey = (e: KeyboardEvent) => {
      const command = e.metaKey || e.ctrlKey;
      const shortcut = (e.metaKey && e.shiftKey) || (command && ['p', 's'].includes(e.key.toLowerCase()));
      if (e.key === 'PrintScreen' || shortcut) cover();
    };
    window.addEventListener('blur', cover);
    window.addEventListener('pagehide', cover);
    window.addEventListener('beforeprint', cover);
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('keyup', onKey, true);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.removeEventListener('blur', cover);
      window.removeEventListener('pagehide', cover);
      window.removeEventListener('beforeprint', cover);
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('keyup', onKey, true);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, []);
  if (covered) {
    return (
      <button type="button" className="shield-cover" onClick={() => setCovered(false)}>
        Tap to show
      </button>
    );
  }
  return (
    <div className="shield" onContextMenu={e => e.preventDefault()}>
      {children}
    </div>
  );
}

function Page({
  children,
  help,
  helpOpen,
  closeHelp,
}: {
  children: React.ReactNode;
  help: () => void;
  helpOpen: boolean;
  closeHelp: () => void;
}) {
  return (
    <main>
      <header>
        <a href="/empire/">EMPIRE</a>
        <button className="help-button" onClick={help}>
          Help
        </button>
      </header>
      {children}
      {helpOpen && (
        <div className="help-backdrop" role="dialog" aria-modal="true" aria-label="How to play">
          <section className="help-panel">
            <button className="help-close" onClick={closeHelp} aria-label="Close help">
              ×
            </button>
            <p className="eyebrow">How to play</p>
            <h2>Build your empire.</h2>
            <ol>
              <li>
                <b>Join and choose.</b> Enter a private word that fits the room theme.
              </li>
              <li>
                <b>Reveal.</b> The host sees the full list and can choose to show it to everyone. It runs on
                a timer unless the room turns it off, and the host can bring it back later.
              </li>
              <li>
                <b>Guess aloud.</b> On your turn, name a player and the word you think they chose.
              </li>
              <li>
                <b>Capture.</b> A correct guess brings that player and their whole empire into yours.
              </li>
              <li>
                <b>Win.</b> The last uncaptured leader rules the empire.
              </li>
            </ol>
            <p>
              The host keeps the game moving, checks the private identity key, and records correct
              captures in the app.
            </p>
            <button onClick={closeHelp}>Got it</button>
          </section>
        </div>
      )}
    </main>
  );
}

function Card({
  title,
  children,
  back,
}: {
  title: string;
  children: React.ReactNode;
  back: () => void;
}) {
  return (
    <section className="card">
      <button type="button" className="back" onClick={back}>
        ← Back
      </button>
      <h2>{title}</h2>
      {children}
    </section>
  );
}

function Field({
  label,
  value,
  set,
  placeholder,
}: {
  label: string;
  value: string;
  set: (v: string) => void;
  placeholder?: string;
}) {
  return (
    <label>
      {label}
      <input value={value} onChange={e => set(e.target.value)} placeholder={placeholder} />
    </label>
  );
}

function CategoryPresets({
  value,
  onSelect,
}: {
  value: string;
  onSelect: (category: string) => void;
}) {
  const normalized = value.trim().toLowerCase();
  function pickRandom() {
    const pool = PRESET_CATEGORIES.filter(c => c.toLowerCase() !== normalized);
    const choice = pool[Math.floor(Math.random() * pool.length)] || PRESET_CATEGORIES[0];
    onSelect(choice);
  }
  return (
    <div className="preset-block">
      <div className="preset-head">
        <span>Presets (or type your own above)</span>
        <button type="button" className="preset-chip random" onClick={pickRandom}>
          Random
        </button>
      </div>
      <div className="preset-list" role="group" aria-label="Preset categories">
        {PRESET_CATEGORIES.map(preset => {
          const active = preset.toLowerCase() === normalized;
          return (
            <button
              key={preset}
              type="button"
              className={active ? 'preset-chip active' : 'preset-chip'}
              aria-pressed={active}
              onClick={() => onSelect(preset)}
            >
              {preset}
            </button>
          );
        })}
      </div>
    </div>
  );
}

function ErrorText({ text }: { text: string }) {
  return text ? <p className="error">{text}</p> : null;
}

class ErrorBoundary extends React.Component<{ children: React.ReactNode }, { crashed: boolean }> {
  constructor(p: { children: React.ReactNode }) {
    super(p);
    this.state = { crashed: false };
  }
  static getDerivedStateFromError() {
    return { crashed: true };
  }
  render() {
    if (this.state.crashed) {
      return (
        <main>
          <section className="hero">
            <h1>Something glitched.</h1>
            <div className="actions">
              <button
                onClick={() => {
                  localStorage.removeItem('empireRoom');
                  location.href = '/empire/';
                }}
              >
                Back to start
              </button>
            </div>
          </section>
        </main>
      );
    }
    return this.props.children;
  }
}

createRoot(document.getElementById('root')!).render(
  <ErrorBoundary>
    <App />
  </ErrorBoundary>
);
