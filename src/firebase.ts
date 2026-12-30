import { initializeApp } from 'firebase/app';
import { getAuth, signInAnonymously } from 'firebase/auth';
import { getDatabase, ref, set, onValue, update, get, remove, serverTimestamp } from 'firebase/database';
import { TURN_SECONDS, type Spin, type Capture, type Player, type Phase } from './game';

const config = {
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY || 'AIzaSyCIYSw-jdZAlp0WSoHeGTnAipcsgTI1dLI',
  authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN || 'housegames-parampatel.firebaseapp.com',
  databaseURL: import.meta.env.VITE_FIREBASE_DATABASE_URL || 'https://housegames-parampatel-default-rtdb.firebaseio.com',
  projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID || 'housegames-parampatel',
  appId: import.meta.env.VITE_FIREBASE_APP_ID || '1:211048513492:web:08a7c86ea02d70eeb2e041',
};

export const configured = Boolean(config.apiKey && config.databaseURL);
const app = configured ? initializeApp(config) : null;
export const auth = app ? getAuth(app) : null;
export const db = app ? getDatabase(app) : null;

export type Reveal = { words: string[]; endsAt: number };
export type Room = {
  hostId: string;
  phase: Phase;
  createdAt: number;
  settings: { revealSeconds: number; category: string; timerOff?: boolean; shareList?: boolean };
  // Readable by everyone in the room. `reveal` exists only while the host is sharing the list.
  state?: { reveal?: Reveal | null; captures?: Capture[]; turnEndsAt?: number | null; spin?: Spin | null };
  players: Record<string, Player>;
};

export async function login() {
  if (!auth) throw new Error('Firebase is not configured');
  return (await signInAnonymously(auth)).user;
}

export const roomRef = (code: string) => ref(db!, `empire/rooms/${code}`);
export const revealRef = (code: string) => ref(db!, `empire/hostReveals/${code}`);
export const secretRef = (code: string, uid: string) => ref(db!, `empire/secrets/${code}/${uid}`);

export function watchRoom(code: string, cb: (r: Room | null) => void, onError?: (message: string) => void) {
  return onValue(roomRef(code), s => cb(s.val() as Room | null), e => onError?.(e.message));
}

// The reveal list attaches only while the room is in the reveal phase. Rules let
// anyone watch the empty node, but only the host can read it once words exist,
// so non-host clients are cancelled the moment a list is written.
export function watchReveal(code: string, cb: (r: Reveal | null) => void, onCancel: () => void) {
  return onValue(revealRef(code), s => cb(s.val() as Reveal | null), () => onCancel());
}

export async function createRoom(
  code: string,
  hostId: string,
  hostName: string,
  category: string,
  revealSeconds: number,
  timerOff: boolean
) {
  const player: Player = { id: hostId, name: hostName, submitted: false, leaderId: hostId, members: [], eliminated: false };
  await update(ref(db!), {
    [`empire/rooms/${code}/hostId`]: hostId,
    [`empire/rooms/${code}/phase`]: 'lobby',
    [`empire/rooms/${code}/createdAt`]: Date.now(),
    [`empire/rooms/${code}/settings`]: { category, revealSeconds, timerOff },
    [`empire/rooms/${code}/players/${hostId}`]: player,
  });
}

export async function joinRoom(code: string, p: Player) {
  const snap = await get(roomRef(code));
  const room = snap.val() as Room | null;
  if (!room || !room.hostId) throw new Error('Room not found');
  const existing = room.players?.[p.id];
  if (existing) {
    await update(ref(db!, `empire/rooms/${code}/players/${p.id}`), { name: p.name });
    return;
  }
  if (room.phase !== 'lobby') throw new Error('Game already started');
  await set(ref(db!, `empire/rooms/${code}/players/${p.id}`), p);
}

export async function submitSecret(code: string, uid: string, word: string) {
  await set(secretRef(code, uid), { word, submittedAt: serverTimestamp() });
  await update(ref(db!, `empire/rooms/${code}/players/${uid}`), { submitted: true });
}

export function watchSubmissions(code: string, playerIds: string[], cb: (subs: Record<string, { word: string }>) => void) {
  const current: Record<string, { word: string }> = {};
  const offs = playerIds.map(id =>
    onValue(
      secretRef(code, id),
      s => {
        if (s.exists()) current[id] = s.val();
        else delete current[id];
        cb({ ...current });
      },
      () => {}
    )
  );
  return () => offs.forEach(off => off());
}

export async function beginReveal(code: string, hostId: string) {
  const room = (await get(roomRef(code))).val() as Room | null;
  if (!room) throw new Error('Room not found');
  if (room.hostId !== hostId) throw new Error('Only the host can start');
  const snaps = await Promise.all(Object.keys(room.players || {}).map(id => get(secretRef(code, id))));
  const words = snaps.filter(s => s.exists()).map(s => (s.val() as { word: string }).word);
  if (words.length < 1) throw new Error('No words submitted yet');
  // A reveal with endsAt=0 has no timer: it stays up until the host hides it.
  const endsAt = room.settings?.timerOff ? 0 : Date.now() + (room.settings?.revealSeconds || 30) * 1000;
  const list: Reveal = { words: words.sort(() => Math.random() - 0.5), endsAt };
  await set(revealRef(code), list);
  await update(ref(db!), {
    [`empire/rooms/${code}/phase`]: 'reveal',
    [`empire/rooms/${code}/state/reveal`]: room.settings?.shareList ? list : null,
  });
}

// Pass the live list when toggling mid-reveal so players gain or lose it at once.
export async function saveShareList(code: string, hostId: string, share: boolean, live: Reveal | null) {
  const snap = await get(roomRef(code));
  if (snap.val()?.hostId !== hostId) throw new Error('Only the host can share the list');
  await update(ref(db!), {
    [`empire/rooms/${code}/settings/shareList`]: share,
    [`empire/rooms/${code}/state/reveal`]: share ? live : null,
  });
}

export async function hideReveal(code: string, hostId: string) {
  const snap = await get(roomRef(code));
  if (snap.val()?.hostId !== hostId) return;
  await update(ref(db!), {
    [`empire/rooms/${code}/phase`]: 'playing',
    [`empire/rooms/${code}/state/reveal`]: null,
  });
  await remove(revealRef(code));
}

export async function savePlayers(code: string, hostId: string, players: Record<string, Player>, captures: Capture[], phase?: Phase) {
  const snap = await get(roomRef(code));
  if (snap.val()?.hostId !== hostId) throw new Error('Only the host can update the board');
  // Write each player at its own path: the rules grant the host writes under
  // players/$uid, but not a blanket set on the whole players node.
  const paths: Record<string, Player | Capture[] | string | null> = {
    [`empire/rooms/${code}/state/captures`]: captures,
    [`empire/rooms/${code}/state/turnEndsAt`]: null,
  };
  for (const p of Object.values(players)) paths[`empire/rooms/${code}/players/${p.id}`] = p;
  if (phase) paths[`empire/rooms/${code}/phase`] = phase;
  await update(ref(db!), paths);
}

export async function saveTheme(code: string, hostId: string, category: string) {
  const snap = await get(roomRef(code));
  if (snap.val()?.hostId !== hostId) throw new Error('Only the host can change the theme');
  await set(ref(db!, `empire/rooms/${code}/settings/category`), category);
}

export async function saveTimerOff(code: string, hostId: string, off: boolean) {
  const snap = await get(roomRef(code));
  if (snap.val()?.hostId !== hostId) throw new Error('Only the host can change the timer');
  await set(ref(db!, `empire/rooms/${code}/settings/timerOff`), off);
}

export async function saveRevealSeconds(code: string, hostId: string, revealSeconds: number) {
  const snap = await get(roomRef(code));
  if (snap.val()?.hostId !== hostId) throw new Error('Only the host can change the reveal time');
  await set(ref(db!, `empire/rooms/${code}/settings/revealSeconds`), revealSeconds);
}

export async function startTurn(code: string, hostId: string) {
  const snap = await get(roomRef(code));
  if (snap.val()?.hostId !== hostId) throw new Error('Only the host can start the timer');
  await set(ref(db!, `empire/rooms/${code}/state/turnEndsAt`), Date.now() + TURN_SECONDS * 1000);
}

// Writes only the spin, so words, captures and the phase are left alone.
export async function saveSpin(code: string, hostId: string, spin: Spin) {
  const snap = await get(roomRef(code));
  if (snap.val()?.hostId !== hostId) throw new Error('Only the host can spin the wheel');
  await set(ref(db!, `empire/rooms/${code}/state/spin`), spin);
}

export async function resetRound(code: string, hostId: string) {
  const room = (await get(roomRef(code))).val() as Room | null;
  if (!room) throw new Error('Room not found');
  if (room.hostId !== hostId) throw new Error('Only the host can start a new round');
  const paths: Record<string, Player | string | null> = {
    [`empire/rooms/${code}/phase`]: 'lobby',
    [`empire/rooms/${code}/state`]: null,
    [`empire/hostReveals/${code}`]: null,
  };
  for (const p of Object.values(room.players || {})) {
    paths[`empire/rooms/${code}/players/${p.id}`] = {
      id: p.id,
      name: p.name,
      submitted: false,
      leaderId: p.id,
      members: [],
      eliminated: false,
    };
    paths[`empire/secrets/${code}/${p.id}`] = null;
  }
  await update(ref(db!), paths);
}

export async function leaveRoom(code: string, uid: string) {
  const room = (await get(roomRef(code))).val() as Room | null;
  if (!room?.players?.[uid]) return;
  if (room.hostId !== uid) {
    await update(ref(db!), {
      [`empire/rooms/${code}/players/${uid}`]: null,
      [`empire/secrets/${code}/${uid}`]: null,
    });
    return;
  }
  const nextHost = Object.keys(room.players).filter(id => id !== uid).sort()[0];
  if (!nextHost) {
    await update(ref(db!), {
      [`empire/rooms/${code}`]: null,
      [`empire/secrets/${code}/${uid}`]: null,
      [`empire/hostReveals/${code}`]: null,
    });
    return;
  }
  await update(ref(db!), {
    [`empire/rooms/${code}/hostId`]: nextHost,
    [`empire/rooms/${code}/players/${uid}`]: null,
    [`empire/secrets/${code}/${uid}`]: null,
  });
}

export async function removePlayer(code: string, hostId: string, targetUid: string) {
  const snap = await get(roomRef(code));
  if (snap.val()?.hostId !== hostId) throw new Error('Only the host can remove players');
  if (targetUid === hostId) throw new Error('The host cannot remove themselves');
  await remove(ref(db!, `empire/rooms/${code}/players/${targetUid}`));
  await remove(secretRef(code, targetUid));
}
