import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { CLOUD, fetchMembers, saveMember, joinPresence } from '../lib/cloud';

// Who's in a project. With collaboration set up (Supabase), it's real: everyone
// who has opened the song, with a green ring on those who are in it right now.
// Without it, there's no one to see, so it shows sample bandmates as before.

const USER_KEY = 'bandSynergizeUser';
// Avatar colors from the palette. Green is left out: it means "here now".
const COLORS = ['#00b0ff', '#fcc9e7', '#d9e3ef'];

const SAMPLE_BANDMATES = [
  { id: 'demo-1', name: 'Maya Chen', color: '#fcc9e7' },
  { id: 'demo-2', name: 'Leo Park', color: '#d9e3ef' },
  { id: 'demo-3', name: 'Sam Rivera', color: '#00b0ff' },
  { id: 'demo-4', name: 'Jo Okafor', color: '#fcc9e7' },
];

// crypto.randomUUID only exists on https/localhost, so fall back elsewhere.
function makeId() {
  try {
    if (crypto?.randomUUID) return crypto.randomUUID();
  } catch {
    // fall through
  }
  return `u-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

function loadUser() {
  try {
    const saved = JSON.parse(localStorage.getItem(USER_KEY));
    if (saved?.id && saved?.name) {
      // Older saved users may have a color from the previous palette.
      return COLORS.includes(saved.color) ? saved : { ...saved, color: COLORS[0] };
    }
  } catch {
    // fall through
  }
  const user = {
    id: makeId(),
    name: `Guest ${Math.floor(1000 + Math.random() * 9000)}`,
    color: COLORS[Math.floor(Math.random() * COLORS.length)],
  };
  try {
    localStorage.setItem(USER_KEY, JSON.stringify(user));
  } catch {
    // ignore
  }
  return user;
}

// Small stable hash so each project shows the same sample people every time.
function hash(str) {
  let h = 0;
  for (let i = 0; i < str.length; i++) h = (h * 31 + str.charCodeAt(i)) | 0;
  return Math.abs(h);
}

export function usePresence(songId) {
  const [me, setMe] = useState(loadUser);
  const meRef = useRef(me);
  meRef.current = me;
  const [known, setKnown] = useState([]); // everyone who has opened this song
  const [online, setOnline] = useState([]); // who's in it right now
  const presenceRef = useRef(null);

  // Join the song: remember you as a member, load the others, and say you're here.
  useEffect(() => {
    if (!CLOUD || !songId) return;
    let alive = true;
    setKnown([]);
    setOnline([]);
    saveMember(songId, meRef.current).catch((err) => console.error('Could not save member', err));
    fetchMembers(songId)
      .then((list) => alive && setKnown(list))
      .catch((err) => console.error('Could not load members', err));
    const presence = joinPresence(songId, meRef.current, {
      onOnline: (list) => alive && setOnline(list),
      onMember: (m) => alive && setKnown((k) => [...k.filter((x) => x.id !== m.id), m]),
    });
    presenceRef.current = presence;
    return () => {
      alive = false;
      presence.leave();
      presenceRef.current = null;
    };
  }, [songId]);

  const members = useMemo(() => {
    if (!songId) return [];
    if (!CLOUD) {
      const h = hash(songId);
      const count = 2 + (h % 3); // 2-4 sample bandmates
      const others = SAMPLE_BANDMATES.slice(0, count).map((m, i) => ({
        ...m,
        online: ((h >> i) & 1) === 1,
      }));
      return [{ ...me, online: true }, ...others].sort((a, b) => b.online - a.online);
    }
    const here = new Set(online.map((m) => m.id));
    const byId = new Map();
    [...known, ...online].forEach((m) => byId.set(m.id, { ...byId.get(m.id), ...m }));
    byId.set(me.id, { ...me });
    const list = [...byId.values()].map((m) => ({ ...m, online: m.id === me.id || here.has(m.id) }));
    // You first, then whoever's here now, then everyone else.
    return list.sort((a, b) => (b.id === me.id) - (a.id === me.id) || b.online - a.online);
  }, [songId, me, known, online]);

  const rename = useCallback(
    (name) => {
      const trimmed = name.trim().slice(0, 40);
      if (!trimmed) return;
      const next = { ...meRef.current, name: trimmed };
      setMe(next);
      try {
        localStorage.setItem(USER_KEY, JSON.stringify(next));
      } catch {
        // ignore
      }
      if (CLOUD && songId) {
        saveMember(songId, next).catch((err) => console.error('Could not save name', err));
        presenceRef.current?.update(next);
      }
    },
    [songId]
  );

  return { me, members, rename };
}
