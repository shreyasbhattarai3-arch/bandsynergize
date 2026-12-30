// Everything that talks to Supabase lives here: saving and loading songs and
// stems, uploading audio, live updates from bandmates, and who's here now.
// The rest of the app only uses these functions.
import { supabase } from './supabase';

// Is collaboration set up? (false = this browser only, like before)
export const CLOUD = !!supabase;

// A random tag for this browser tab. Our own changes come back to us over the live
// connection too; rows tagged with this are ours, so we skip them.
export const CLIENT_ID = `c-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;

const BUCKET = 'audio';
const now = () => new Date().toISOString();
const check = ({ data, error }) => {
  if (error) throw error;
  return data;
};

// ---- app shape <-> database rows -------------------------------------------
const songRow = (s) => ({
  id: s.id,
  title: s.title,
  bpm: s.bpm,
  time_sig: s.timeSig || '4/4',
  changes: s.changes || [],
  updated_by: CLIENT_ID,
  updated_at: now(),
});

const trackRow = (songId, t) => ({
  id: t.id,
  song_id: songId,
  position: t.position ?? 0,
  name: t.name,
  type: t.type || 'file',
  start_offset: t.offset || 0,
  take: t.take ?? null,
  clips: t.clips ?? null,
  layers: (t.layers || []).map((l) => ({
    id: l.id,
    hasAudio: !!l.hasAudio,
    audioPath: l.audioPath || null,
  })),
  has_audio: !!t.hasAudio,
  audio_path: t.audioPath || null,
  updated_by: CLIENT_ID,
  updated_at: now(),
});

export const songFromRow = (r) => ({
  id: r.id,
  title: r.title,
  bpm: r.bpm,
  timeSig: r.time_sig || '4/4',
  changes: r.changes || [],
});

export const trackFromRow = (r) => ({
  id: r.id,
  position: r.position ?? 0,
  name: r.name,
  type: r.type,
  offset: r.start_offset || 0,
  take: r.take ?? null,
  clips: r.clips ?? null,
  layers: r.layers || [],
  hasAudio: !!r.has_audio,
  audioPath: r.audio_path || null,
});

const byPosition = (a, b) => (a.position ?? 0) - (b.position ?? 0);

// ---- songs and stems -------------------------------------------------------
// Songs with these ids that are online, each with its stems: [{ ...song, tracks }].
export async function fetchSongs(ids) {
  if (!ids.length) return [];
  const songs = check(await supabase.from('songs').select('*').in('id', ids));
  const tracks = check(await supabase.from('tracks').select('*').in('song_id', ids));
  return songs.map((r) => ({
    ...songFromRow(r),
    tracks: tracks.filter((t) => t.song_id === r.id).map(trackFromRow).sort(byPosition),
  }));
}

export async function saveSong(song) {
  check(await supabase.from('songs').upsert(songRow(song)));
}

export async function saveTrack(songId, track) {
  check(await supabase.from('tracks').upsert(trackRow(songId, track)));
}

export async function removeTrack(id) {
  check(await supabase.from('tracks').delete().eq('id', id));
}

// ---- audio files -----------------------------------------------------------
// Every upload gets a new file name, so bandmates can tell when audio is replaced.
export async function uploadAudio(songId, id, blob) {
  const path = `${songId}/${id}-${Date.now()}`;
  check(
    await supabase.storage
      .from(BUCKET)
      .upload(path, blob, { contentType: blob.type || 'application/octet-stream', upsert: true })
  );
  return path;
}

export const audioUrl = (path) => supabase.storage.from(BUCKET).getPublicUrl(path).data.publicUrl;

export async function deleteCloudAudio(paths) {
  if (paths.length) check(await supabase.storage.from(BUCKET).remove(paths));
}

// ---- live updates ----------------------------------------------------------
// Calls onSong / onTrack with rows bandmates change in this song, and
// onTrackDeleted(id) when a stem is deleted. Returns a function that stops it.
export function watchSong(songId, { onSong, onTrack, onTrackDeleted }) {
  const mine = (row) => row?.updated_by === CLIENT_ID;
  const channel = supabase
    .channel(`song-${songId}`)
    .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'songs', filter: `id=eq.${songId}` }, (p) => {
      if (!mine(p.new)) onSong(p.new);
    })
    .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'tracks', filter: `song_id=eq.${songId}` }, (p) => {
      if (!mine(p.new)) onTrack(p.new);
    })
    .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'tracks', filter: `song_id=eq.${songId}` }, (p) => {
      if (!mine(p.new)) onTrack(p.new);
    })
    // Deletes can't be filtered by song and only say which row went, so we get
    // all of them and drop the stem if it's one of this song's.
    .on('postgres_changes', { event: 'DELETE', schema: 'public', table: 'tracks' }, (p) => {
      if (p.old?.id) onTrackDeleted(p.old.id);
    })
    .subscribe();
  return () => {
    supabase.removeChannel(channel);
  };
}

// ---- who's in the song -----------------------------------------------------
// Everyone who has ever opened this song.
export async function fetchMembers(songId) {
  const rows = check(await supabase.from('members').select('*').eq('song_id', songId));
  return rows.map((m) => ({ id: m.user_id, name: m.name, color: m.color }));
}

export async function saveMember(songId, me) {
  check(
    await supabase
      .from('members')
      .upsert({ song_id: songId, user_id: me.id, name: me.name, color: me.color, last_seen: now() })
  );
}

// Announces you in the song and reports who's in it right now (onOnline) and
// anyone who joins or renames themselves (onMember). Returns { update, leave }.
export function joinPresence(songId, me, { onOnline, onMember }) {
  const channel = supabase.channel(`presence-${songId}`, { config: { presence: { key: me.id } } });
  const announce = (m) => channel.track({ id: m.id, name: m.name, color: m.color });
  channel
    .on('presence', { event: 'sync' }, () => {
      const state = channel.presenceState();
      onOnline(Object.values(state).map((list) => list[0]).filter(Boolean));
    })
    .on('postgres_changes', { event: '*', schema: 'public', table: 'members', filter: `song_id=eq.${songId}` }, (p) => {
      if (p.new?.user_id) onMember({ id: p.new.user_id, name: p.new.name, color: p.new.color });
    })
    .subscribe((status) => {
      if (status === 'SUBSCRIBED') announce(me);
    });
  return {
    update: announce,
    leave: () => supabase.removeChannel(channel),
  };
}
