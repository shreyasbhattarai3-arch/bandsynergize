import { useState, useEffect, useCallback, useRef } from 'react';
import { seedSongs } from '../data/songs';
import { saveAudio, loadAudio, deleteAudio } from '../lib/audioDb';
import {
  CLOUD,
  fetchSongs,
  saveSong,
  saveTrack,
  removeTrack,
  uploadAudio,
  audioUrl as cloudAudioUrl,
  deleteCloudAudio,
  watchSong,
  songFromRow,
  trackFromRow,
} from '../lib/cloud';

const STORAGE_KEY = 'bandSynergizeSongs';

// crypto.randomUUID only exists on https / localhost, so fall back elsewhere.
export function makeId() {
  try {
    if (crypto?.randomUUID) return crypto.randomUUID();
  } catch {
    // fall through
  }
  return `id-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

// The demo songs, each with fresh ids, so two people's demo songs never clash online.
function freshSeeds() {
  return seedSongs.map((s) => ({
    ...s,
    id: makeId(),
    tracks: s.tracks.map((t, i) => ({ ...t, id: makeId(), position: i })),
  }));
}

function loadInitial() {
  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    // With collaboration on, start with an empty list instead of demo songs.
    if (!stored) return CLOUD ? [] : freshSeeds();
    return JSON.parse(stored).map((s) => ({
      ...s,
      tracks: s.tracks.map((t, i) => ({
        ...t,
        position: t.position ?? i,
        audioUrl: null,
        ...(t.layers ? { layers: t.layers.map((l) => ({ ...l, audioUrl: null })) } : {}),
      })),
    }));
  } catch {
    return CLOUD ? [] : freshSeeds();
  }
}

// A short reason for a failed request, to show in the header.
function reason(err) {
  const msg = err?.message || err?.error_description || String(err || 'unknown error');
  return msg.length > 140 ? `${msg.slice(0, 140)}…` : msg;
}

const byPosition = (a, b) => (a.position ?? 0) - (b.position ?? 0);
const nextPosition = (tracks) => tracks.reduce((m, t) => Math.max(m, (t.position ?? 0) + 1), 0);

// A stem that came from the cloud, merged into ours. Playable audio (blob URLs)
// only exists in this browser, so keep ours, unless the audio itself was replaced.
function mergeTrack(local, remote) {
  if (!local) return remote;
  const keepUrl = !remote.audioPath || remote.audioPath === local.audioPath;
  const old = new Map((local.layers || []).map((l) => [l.id, l]));
  return {
    ...local,
    ...remote,
    audioUrl: keepUrl ? local.audioUrl : null,
    layers: (remote.layers || []).map((l) => {
      const o = old.get(l.id);
      return { ...l, audioUrl: o && (!l.audioPath || l.audioPath === o.audioPath) ? o.audioUrl : null };
    }),
  };
}

// A whole song from the cloud ({ ...fields, tracks }) merged into ours.
function mergeSong(local, remote) {
  const mine = new Map((local?.tracks || []).map((t) => [t.id, t]));
  const { tracks, ...fields } = remote;
  return {
    ...(local || {}),
    ...fields,
    placeholder: false,
    tracks: tracks.map((t) => mergeTrack(mine.get(t.id), t)).sort(byPosition),
  };
}

function upsertTrackList(list, remote) {
  const i = list.findIndex((t) => t.id === remote.id);
  const next = i >= 0 ? list.map((t, j) => (j === i ? mergeTrack(t, remote) : t)) : [...list, remote];
  return next.sort(byPosition);
}

// `activeSongId`: the song that's open. Its bandmates' changes arrive live.
export function useSongs(activeSongId = null) {
  // Metadata lives in localStorage (and online, with collaboration on).
  // Audio lives in IndexedDB (and online). `audioUrl` is a temporary blob URL.
  const [songs, setSongs] = useState(loadInitial);
  const [cloudError, setCloudError] = useState(null);

  const urlsRef = useRef(new Map()); // track / layer id -> blob URL
  const songsRef = useRef(songs);
  songsRef.current = songs;

  // Save metadata (never the URL) whenever songs change.
  useEffect(() => {
    const serializable = songs.map((s) => ({
      ...s,
      tracks: s.tracks.map(({ audioUrl, ...rest }) =>
        rest.layers ? { ...rest, layers: rest.layers.map(({ audioUrl: _, ...l }) => l) } : rest
      ),
    }));
    localStorage.setItem(STORAGE_KEY, JSON.stringify(serializable));
  }, [songs]);

  // ---- playable audio ------------------------------------------------------
  // Give a track or layer a blob URL so it can be played.
  const attachUrl = useCallback((id, blob) => {
    const url = URL.createObjectURL(blob);
    const old = urlsRef.current.get(id);
    if (old) URL.revokeObjectURL(old);
    urlsRef.current.set(id, url);
    setSongs((prev) =>
      prev.map((s) => ({
        ...s,
        tracks: s.tracks.map((t) => {
          if (t.id === id) return { ...t, audioUrl: url };
          if (!t.layers?.some((l) => l.id === id)) return t;
          return { ...t, layers: t.layers.map((l) => (l.id === id ? { ...l, audioUrl: url } : l)) };
        }),
      }))
    );
  }, []);

  // Find audio for any track / layer that should have some but isn't playable yet:
  // first this browser's saved copy, then (online) download it and save a copy.
  // State per "id@path": loading | done | missing (no copy here yet) | failed.
  const audioState = useRef(new Map());
  useEffect(() => {
    const wanted = [];
    songs.forEach((s) =>
      s.tracks.forEach((t) => {
        if (t.hasAudio && !t.audioUrl) wanted.push([t.id, t.audioPath]);
        (t.layers || []).forEach((l) => {
          if (l.hasAudio && !l.audioUrl) wanted.push([l.id, l.audioPath]);
        });
      })
    );
    wanted.forEach(([id, path]) => {
      const key = `${id}@${path || ''}`;
      if (audioState.current.has(key)) return;
      audioState.current.set(key, 'loading');
      (async () => {
        let blob = null;
        if (path) {
          // Online audio is saved here under its file name, so a replaced
          // recording is never mixed up with the old one.
          blob = await loadAudio(path).catch(() => null);
          if (!blob && CLOUD) {
            try {
              const res = await fetch(cloudAudioUrl(path));
              if (res.ok) {
                blob = await res.blob();
                saveAudio(path, blob).catch(() => {});
              }
            } catch (err) {
              console.error('Could not download audio', path, err);
            }
          }
          if (!blob) blob = await loadAudio(id).catch(() => null); // made in this browser
        } else {
          blob = await loadAudio(id).catch(() => null);
        }
        if (!blob) {
          audioState.current.set(key, path ? 'failed' : 'missing');
          return;
        }
        audioState.current.set(key, 'done');
        attachUrl(id, blob);
      })();
    });
  }, [songs, attachUrl]);

  // ---- sending changes online ----------------------------------------------
  // Changes are marked here and sent shortly after (quick repeats like dragging
  // the BPM go as one), one after another, so they arrive in order.
  const dirty = useRef({ songs: new Set(), tracks: new Set() }); // tracks: "songId|trackId"
  const inCloud = useRef(new Set()); // song ids known to be online
  const chain = useRef(Promise.resolve());
  const markSong = useCallback((id) => {
    if (CLOUD) dirty.current.songs.add(id);
  }, []);
  const markTrack = useCallback((songId, trackId) => {
    if (CLOUD) dirty.current.tracks.add(`${songId}|${trackId}`);
  }, []);
  // Run a cloud job after the ones before it.
  const enqueue = useCallback((job) => {
    chain.current = chain.current.then(job).catch((err) => {
      console.error('Cloud sync failed', err);
      setCloudError(`Couldn’t reach the server (${reason(err)}). Your changes are kept here and will be sent when it’s back.`);
    });
    return chain.current;
  }, []);

  const flush = useCallback(
    () =>
      enqueue(async () => {
        const { songs: songIds, tracks: trackKeys } = dirty.current;
        if (!songIds.size && !trackKeys.size) return;
        dirty.current = { songs: new Set(), tracks: new Set() };
        const current = songsRef.current;
        const find = (id) => current.find((s) => s.id === id);
        // A stem needs its song online first.
        trackKeys.forEach((k) => {
          const songId = k.split('|')[0];
          if (!inCloud.current.has(songId)) songIds.add(songId);
        });
        const waiting = new Set(); // shared songs we're still loading: don't overwrite them
        try {
          for (const id of songIds) {
            const s = find(id);
            if (!s) continue;
            if (s.placeholder) {
              waiting.add(id);
              dirty.current.songs.add(id);
              continue;
            }
            await saveSong(s);
            inCloud.current.add(id);
          }
          for (const k of trackKeys) {
            const [songId, trackId] = k.split('|');
            if (waiting.has(songId) || !inCloud.current.has(songId)) {
              dirty.current.tracks.add(k);
              continue;
            }
            const t = find(songId)?.tracks.find((x) => x.id === trackId);
            if (t) await saveTrack(songId, t);
          }
          setCloudError(null);
        } catch (err) {
          // Keep everything for the next try.
          songIds.forEach((id) => dirty.current.songs.add(id));
          trackKeys.forEach((k) => dirty.current.tracks.add(k));
          throw err;
        }
      }),
    [enqueue]
  );

  // Send shortly after the last change, and retry every few seconds if anything's left.
  useEffect(() => {
    if (!CLOUD) return;
    const t = setTimeout(flush, 250);
    return () => clearTimeout(t);
  }, [songs, flush]);
  useEffect(() => {
    if (!CLOUD) return;
    const id = setInterval(() => {
      if (dirty.current.songs.size || dirty.current.tracks.size) flush();
    }, 4000);
    return () => clearInterval(id);
  }, [flush]);

  // Upload audio that isn't online yet (new recordings and files, and audio made
  // before collaboration was set up). Only a browser that has the audio can.
  const uploading = useRef(new Set());
  useEffect(() => {
    if (!CLOUD) return;
    songs.forEach((s) => {
      if (s.placeholder) return;
      s.tracks.forEach((t) => {
        const items = [];
        if (t.hasAudio && !t.audioPath) items.push({ id: t.id, url: t.audioUrl, layer: false });
        (t.layers || []).forEach((l) => {
          if (l.hasAudio && !l.audioPath) items.push({ id: l.id, url: l.audioUrl, layer: true });
        });
        items.forEach(({ id, url, layer }) => {
          if (uploading.current.has(id)) return;
          uploading.current.add(id);
          (async () => {
            try {
              let blob = await loadAudio(id).catch(() => null);
              if (!blob && url) blob = await (await fetch(url)).blob();
              if (!blob) return; // someone else's: they'll upload it
              const path = await uploadAudio(s.id, id, blob);
              saveAudio(path, blob).catch(() => {});
              audioState.current.set(`${id}@${path}`, 'done');
              setSongs((prev) =>
                prev.map((ss) =>
                  ss.id !== s.id
                    ? ss
                    : {
                        ...ss,
                        tracks: ss.tracks.map((tt) => {
                          if (!layer && tt.id === id) return { ...tt, audioPath: path };
                          if (layer && tt.id === t.id) {
                            return {
                              ...tt,
                              layers: (tt.layers || []).map((l) => (l.id === id ? { ...l, audioPath: path } : l)),
                            };
                          }
                          return tt;
                        }),
                      }
                )
              );
              markTrack(s.id, t.id);
            } catch (err) {
              console.error('Could not upload audio', err);
              setCloudError('Couldn’t upload a recording. It’s kept here and will be retried.');
              setTimeout(() => uploading.current.delete(id), 5000);
            }
          })();
        });
      });
    });
  }, [songs, markTrack]);

  // ---- getting changes from bandmates --------------------------------------
  // On load: refresh every song we know from the cloud. Songs that aren't online
  // yet (made before collaboration was set up) get sent up.
  useEffect(() => {
    if (!CLOUD) return;
    let alive = true;
    const ids = songsRef.current.map((s) => s.id);
    if (!ids.length) return;
    fetchSongs(ids)
      .then((remote) => {
        if (!alive) return;
        const found = new Map(remote.map((r) => [r.id, r]));
        remote.forEach((r) => inCloud.current.add(r.id));
        songsRef.current.forEach((s) => {
          if (found.has(s.id) || s.placeholder) return;
          markSong(s.id);
          s.tracks.forEach((t) => markTrack(s.id, t.id));
        });
        setSongs((prev) => prev.map((s) => (found.has(s.id) ? mergeSong(s, found.get(s.id)) : s)));
      })
      .catch((err) => {
        console.error('Could not load songs', err);
        setCloudError(`Couldn’t reach the server (${reason(err)}). Showing the copy saved in this browser.`);
      });
    return () => {
      alive = false;
    };
    // Once, on load.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // The open song: load its latest version, then get bandmates' changes live.
  useEffect(() => {
    if (!CLOUD || !activeSongId) return;
    let alive = true;
    fetchSongs([activeSongId])
      .then(([remote]) => {
        if (!alive) return;
        if (remote) {
          inCloud.current.add(remote.id);
          setSongs((prev) => prev.map((s) => (s.id === remote.id ? mergeSong(s, remote) : s)));
        } else {
          // Not online (yet): it's a new song of ours, not someone else's.
          setSongs((prev) => prev.map((s) => (s.id === activeSongId && s.placeholder ? { ...s, placeholder: false } : s)));
        }
      })
      .catch((err) => console.error('Could not load song', err));
    const stop = watchSong(activeSongId, {
      onSong: (row) => {
        inCloud.current.add(row.id);
        setSongs((prev) => prev.map((s) => (s.id === row.id ? { ...s, ...songFromRow(row), placeholder: false } : s)));
      },
      onTrack: (row) =>
        setSongs((prev) =>
          prev.map((s) => (s.id !== row.song_id ? s : { ...s, tracks: upsertTrackList(s.tracks, trackFromRow(row)) }))
        ),
      onTrackDeleted: (id) =>
        setSongs((prev) =>
          prev.map((s) => (s.tracks.some((t) => t.id === id) ? { ...s, tracks: s.tracks.filter((t) => t.id !== id) } : s))
        ),
    });
    return () => {
      alive = false;
      stop();
    };
  }, [activeSongId]);

  // ---- changes you make ----------------------------------------------------
  const updateBpm = useCallback((songId, bpm) => {
    const clamped = Math.min(240, Math.max(40, bpm));
    setSongs((prev) => prev.map((s) => (s.id === songId ? { ...s, bpm: clamped } : s)));
    markSong(songId);
  }, [markSong]);

  // `blob` can be a File (dropped) or a Blob (recorded).
  const addTrack = useCallback(async (songId, name, type, blob = null, offset = 0, take = null) => {
    const id = makeId();
    let audioUrl = null;
    const hasAudio = blob instanceof Blob;

    if (hasAudio) {
      audioUrl = URL.createObjectURL(blob);
      urlsRef.current.set(id, audioUrl);
      audioState.current.set(`${id}@`, 'done');
      try {
        await saveAudio(id, blob);
      } catch (err) {
        // Still playable (and uploadable) this session.
        console.error('Could not save audio to IndexedDB', err);
      }
    }

    setSongs((prev) =>
      prev.map((s) =>
        s.id === songId
          ? {
              ...s,
              tracks: [...s.tracks, { id, name, type, offset, take, hasAudio, audioUrl, position: nextPosition(s.tracks) }],
            }
          : s
      )
    );
    markTrack(songId, id);
  }, [markTrack]);

  const dropAudio = (id, path) => {
    const url = urlsRef.current.get(id);
    if (url) {
      URL.revokeObjectURL(url);
      urlsRef.current.delete(id);
    }
    deleteAudio(id).catch((err) => console.error('Could not delete audio', id, err));
    if (path) deleteAudio(path).catch(() => {});
  };

  const deleteTrack = useCallback((songId, trackId) => {
    const track = songsRef.current.find((s) => s.id === songId)?.tracks.find((t) => t.id === trackId);
    const paths = [track?.audioPath, ...(track?.layers || []).map((l) => l.audioPath)].filter(Boolean);
    dropAudio(trackId, track?.audioPath);
    (track?.layers || []).forEach((l) => dropAudio(l.id, l.audioPath));
    setSongs((prev) =>
      prev.map((s) => (s.id === songId ? { ...s, tracks: s.tracks.filter((t) => t.id !== trackId) } : s))
    );
    if (CLOUD) {
      dirty.current.tracks.delete(`${songId}|${trackId}`);
      enqueue(async () => {
        await removeTrack(trackId);
        if (paths.length) await deleteCloudAudio(paths);
      });
    }
  }, [enqueue]);

  const addSong = useCallback((title, bpm = 120, timeSig = '4/4') => {
    const id = makeId();
    const clamped = Math.min(240, Math.max(40, Math.round(Number(bpm)) || 120));
    setSongs((prev) => [
      ...prev,
      { id, title: title.trim() || 'Untitled song', bpm: clamped, timeSig, tracks: [] },
    ]);
    markSong(id);
    return id;
  }, [markSong]);

  // Opened a share link for a song this browser doesn't have: add it to the list.
  // With collaboration on, it's filled in from the cloud as soon as that loads
  // (until then it's a placeholder that is never sent up over the real one).
  const joinSong = useCallback((id, meta) => {
    setSongs((prev) =>
      prev.some((s) => s.id === id)
        ? prev
        : [
            ...prev,
            {
              id,
              title: meta?.title || (CLOUD ? 'Loading…' : 'Shared song'),
              bpm: Math.min(240, Math.max(40, Math.round(Number(meta?.bpm)) || 120)),
              timeSig: meta?.timeSig || '4/4',
              tracks: [],
              placeholder: CLOUD,
            },
          ]
    );
  }, []);

  // Choose which take of a loop recording is used.
  const setTake = useCallback((songId, trackId, active) => {
    setSongs((prev) =>
      prev.map((s) =>
        s.id === songId
          ? {
              ...s,
              tracks: s.tracks.map((t) =>
                t.id === trackId && t.take
                  ? { ...t, take: { ...t.take, active: Math.max(0, Math.min(t.take.count - 1, active)) } }
                  : t
              ),
            }
          : s
      )
    );
    markTrack(songId, trackId);
  }, [markTrack]);

  const updateTimeSig = useCallback((songId, timeSig) => {
    setSongs((prev) => prev.map((s) => (s.id === songId ? { ...s, timeSig } : s)));
    markSong(songId);
  }, [markSong]);

  const renameTrack = useCallback((songId, trackId, name) => {
    setSongs((prev) =>
      prev.map((s) =>
        s.id === songId ? { ...s, tracks: s.tracks.map((t) => (t.id === trackId ? { ...t, name } : t)) } : s
      )
    );
    markTrack(songId, trackId);
  }, [markTrack]);

  // Put an audio file into an existing (usually empty) stem.
  const setTrackAudio = useCallback(async (songId, trackId, blob, meta = {}) => {
    const oldTrack = songsRef.current.find((s) => s.id === songId)?.tracks.find((t) => t.id === trackId);
    const old = urlsRef.current.get(trackId);
    if (old) URL.revokeObjectURL(old);
    const audioUrl = URL.createObjectURL(blob);
    urlsRef.current.set(trackId, audioUrl);
    audioState.current.set(`${trackId}@`, 'done');
    try {
      await saveAudio(trackId, blob);
    } catch (err) {
      console.error('Could not save audio to IndexedDB', err);
    }
    setSongs((prev) =>
      prev.map((s) =>
        s.id === songId
          ? {
              ...s,
              tracks: s.tracks.map((t) =>
                t.id === trackId
                  ? {
                      ...t,
                      audioUrl,
                      hasAudio: true,
                      audioPath: null, // new audio: it gets uploaded again
                      offset: meta.offset ?? 0,
                      take: meta.take ?? null,
                    }
                  : t
              ),
            }
          : s
      )
    );
    markTrack(songId, trackId);
    // The old file online isn't needed any more.
    if (CLOUD && oldTrack?.audioPath) enqueue(() => deleteCloudAudio([oldTrack.audioPath]));
  }, [markTrack, enqueue]);

  // Save edits to a track, e.g. { clips } after cutting / moving its blocks.
  const updateTrack = useCallback((songId, trackId, patch) => {
    setSongs((prev) =>
      prev.map((s) =>
        s.id === songId ? { ...s, tracks: s.tracks.map((t) => (t.id === trackId ? { ...t, ...patch } : t)) } : s
      )
    );
    markTrack(songId, trackId);
  }, [markTrack]);

  // Recording over a track that already has audio keeps the old audio and adds
  // the new take as a "layer": its own audio file, which the track's clips can
  // point at (clip.src = layer id). Resolves with the layer id.
  const addTrackLayer = useCallback(async (songId, trackId, blob) => {
    const id = makeId();
    const audioUrl = URL.createObjectURL(blob);
    urlsRef.current.set(id, audioUrl);
    audioState.current.set(`${id}@`, 'done');
    try {
      await saveAudio(id, blob);
    } catch (err) {
      console.error('Could not save audio to IndexedDB', err);
    }
    setSongs((prev) =>
      prev.map((s) =>
        s.id === songId
          ? {
              ...s,
              tracks: s.tracks.map((t) =>
                t.id === trackId ? { ...t, layers: [...(t.layers || []), { id, hasAudio: true, audioUrl }] } : t
              ),
            }
          : s
      )
    );
    markTrack(songId, trackId);
    return id;
  }, [markTrack]);

  const removeTrackLayer = useCallback((songId, trackId, layerId) => {
    const layer = songsRef.current
      .find((s) => s.id === songId)
      ?.tracks.find((t) => t.id === trackId)
      ?.layers?.find((l) => l.id === layerId);
    dropAudio(layerId, layer?.audioPath);
    setSongs((prev) =>
      prev.map((s) =>
        s.id === songId
          ? {
              ...s,
              tracks: s.tracks.map((t) =>
                t.id === trackId && t.layers ? { ...t, layers: t.layers.filter((l) => l.id !== layerId) } : t
              ),
            }
          : s
      )
    );
    markTrack(songId, trackId);
    if (CLOUD && layer?.audioPath) enqueue(() => deleteCloudAudio([layer.audioPath]));
  }, [markTrack, enqueue]);

  // Switch tempo / time signature from `bar` (0-based) onward. Bar 0 edits the
  // song's starting values.
  const setTempoChange = useCallback((songId, bar, bpm, timeSig) => {
    const clamped = Math.min(240, Math.max(40, Math.round(Number(bpm)) || 120));
    setSongs((prev) =>
      prev.map((s) => {
        if (s.id !== songId) return s;
        if (bar <= 0) return { ...s, bpm: clamped, timeSig };
        const changes = (s.changes || [])
          .filter((c) => c.bar !== bar)
          .concat({ bar, bpm: clamped, timeSig })
          .sort((a, b) => a.bar - b.bar);
        return { ...s, changes };
      })
    );
    markSong(songId);
  }, [markSong]);

  const removeTempoChange = useCallback((songId, bar) => {
    setSongs((prev) =>
      prev.map((s) => (s.id === songId ? { ...s, changes: (s.changes || []).filter((c) => c.bar !== bar) } : s))
    );
    markSong(songId);
  }, [markSong]);

  const getSong = useCallback((songId) => songs.find((s) => s.id === songId), [songs]);

  return {
    songs, addSong, updateBpm, updateTimeSig, addTrack, deleteTrack,
    renameTrack, setTrackAudio, setTake, setTempoChange, removeTempoChange, getSong,
    updateTrack, addTrackLayer, removeTrackLayer, joinSong,
    cloud: CLOUD, cloudError,
  };
}
