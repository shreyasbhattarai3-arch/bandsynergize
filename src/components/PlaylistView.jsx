import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { BODY_FONT, DISPLAY_FONT, LABEL_FONT } from '../lib/fonts';
import { GLOSSY_BG, GLOSSY_RED_BG, PANEL } from '../lib/glossy';
import TrackRow, { HEADER_W } from './TrackRow';
import BpmControl from './BpmControl';
import TimeSigControl from './TimeSigControl';
import Waveform, { Ruler, useElementWidth } from './Waveform';
import { useRecorder } from '../hooks/useRecorder';
import { useMixer } from '../hooks/useMixer';
import TempoPopover, { POP_W } from './TempoPopover';
import AudioSettings from './AudioSettings';
import { useAudioDevices, describeError, measureInputLatency } from '../lib/audioDevices';
import { buildMap, barToSec, secToBar, segAtBar, segAtSec, nearestLine } from '../lib/timing';
import { getSegments, durationsOf } from '../lib/tracks';
import { renderMix, renderClickTrack, encodeWav, downloadBlob, safeFileName } from '../lib/exportAudio';
import { cutRange, moveClip, splitClip, clipAt, overlayClip } from '../lib/clips';

const PREFS_KEY = 'bandSynergizePrefs';
const DEFAULT_PREFS = {
  metronome: false,
  countIn: true,
  sampleRate: 0, // 0 = the device's own rate
  inputId: '',
  outputId: '',
};
const RULER_H = 30; // ruler height + gap: dragging here sets the loop region
const AUDIO_ACCEPT = 'audio/*,.wav,.mp3,.ogg,.flac,.m4a,.aif,.aiff';
const EPS = 1e-6;
// Songs can be at most this many bars long.
const MAX_BARS = 999;
const NO_CHANGES = [];

function loadPrefs() {
  try {
    return { ...DEFAULT_PREFS, ...JSON.parse(localStorage.getItem(PREFS_KEY) || '{}') };
  } catch {
    return DEFAULT_PREFS;
  }
}

const formatClock = (sec) => {
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  const tenths = Math.floor((sec * 10) % 10);
  return `${m}:${String(s).padStart(2, '0')}.${tenths}`;
};
const formatTimer = (sec) =>
  `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`;

function MetronomeIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M15.4 8.2 13.5 3.9A1.6 1.6 0 0 0 12 3h-1.6a1.6 1.6 0 0 0-1.5 1.1L5.4 18.9A1.7 1.7 0 0 0 7 21h9.6a1.7 1.7 0 0 0 1.6-2.1l-.5-2.2" />
      <path d="M9.8 17.2 18.6 5.6" />
      <circle cx="18.9" cy="5.2" r="1.6" fill="currentColor" stroke="none" />
    </svg>
  );
}

function LoopIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M4 12V9a2 2 0 0 1 2-2h13.5" />
      <path d="m16.5 4 3 3-3 3" />
      <path d="M20 12v3a2 2 0 0 1-2 2H4.5" />
      <path d="m7.5 14-3 3 3 3" />
    </svg>
  );
}

// Glossy pill button with a short hover / press animation (inline styles can't do :hover).
// `glow` is the color of the glow around a colored ("on") chip while hovered.
function Chip({ on, style, glow = 'rgba(79,173,250,0.55)', children, ...props }) {
  const [hover, setHover] = useState(false);
  const [down, setDown] = useState(false);
  return (
    <button
      type="button"
      {...props}
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => {
        setHover(false);
        setDown(false);
      }}
      onMouseDown={() => setDown(true)}
      onMouseUp={() => setDown(false)}
      style={{
        ...styles.chip,
        ...styles.chipFont,
        ...(on ? styles.chipOn : {}),
        ...(hover && !props.disabled ? (on ? styles.chipOnHover : styles.chipHover) : {}),
        ...(down ? styles.chipDown : {}),
        ...style,
        // Colored chips glow on hover (after `style`, so it wins over a chip's own shadow).
        ...(hover && on && !props.disabled ? { boxShadow: `0 0 14px ${glow}, 0 1px 3px rgba(0,0,0,0.6)` } : {}),
        ...(props.disabled ? styles.chipDisabled : {}), // last, so a disabled chip always looks dimmed
      }}
    >
      <span
        aria-hidden="true"
        style={{
          ...styles.chipShine,
          ...(on ? styles.chipShineOn : {}),
          ...(props.disabled ? styles.chipShineDisabled : {}),
        }}
      />
      <span style={styles.chipLabel}>{children}</span>
    </button>
  );
}

function MenuItem({ onClick, disabled, children }) {
  const [hover, setHover] = useState(false);
  return (
    <button
      type="button"
      onClick={disabled ? undefined : onClick}
      disabled={disabled}
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => setHover(false)}
      style={{
        ...styles.menuItem,
        ...(hover && !disabled ? styles.menuItemHover : {}),
        ...(disabled ? { opacity: 0.35, cursor: 'not-allowed' } : {}),
      }}
    >
      {children}
    </button>
  );
}

export default function PlaylistView({
  song,
  onBack,
  onBpmChange,
  onTimeSigChange,
  onSetTempoChange,
  onRemoveTempoChange,
  onAddTrack,
  onRenameTrack,
  onSetTrackAudio,
  onSetTake,
  onDeleteTrack,
  onUpdateTrack, // optional: (trackId, { clips }) so cuts / moves can be saved with the song
  onAddLayer, // (trackId, blob) => Promise<layerId>: a take recorded over existing audio
  onRemoveLayer, // (trackId, layerId)
}) {
  const [dragOver, setDragOver] = useState(false);
  const [saved, setSaved] = useState(false);
  const [prefs, setPrefs] = useState(loadPrefs);
  const [loop, setLoop] = useState({ enabled: false, startBar: 0, endBar: 0 });
  const [recFrom, setRecFrom] = useState(null); // playhead position where a (non-loop) take began
  const [selectedBar, setSelectedBar] = useState(null); // bar whose tempo panel is open
  const [armedId, setArmedId] = useState(null); // stem that Record writes into
  const [monitorId, setMonitorId] = useState(null); // stem whose ear button is on (hear the mic live)
  // Record mode: after you use the Record button, Space starts / stops recording
  // instead of playing, until you click Play.
  const [spaceRecords, setSpaceRecords] = useState(false);
  const [audioOpen, setAudioOpen] = useState(false);
  const [deviceError, setDeviceError] = useState(null);
  const [latency, setLatency] = useState(null); // { input, output } seconds, shown in the Audio panel
  const [exportMenu, setExportMenu] = useState(null); // { x, y } while the Export menu is open
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState(null);
  // The spot in the top bar (next to Share) where the Export button goes; see App.jsx.
  const [exportSlot, setExportSlot] = useState(null);
  useEffect(() => setExportSlot(document.getElementById('header-export-slot')), []);
  const recMetaRef = useRef(null);
  const startingRef = useRef(false);
  const dragRef = useRef(null);
  const fileInputRef = useRef(null);

  const timeSig = song.timeSig || '4/4';
  const changes = song.changes || NO_CHANGES;
  const map = useMemo(
    () => buildMap(song.bpm, timeSig, changes),
    [song.bpm, timeSig, changes]
  );
  const loopReady = loop.endBar > loop.startBar;
  const loopOn = loop.enabled && loopReady;
  const loopSec = loopOn
    ? { start: barToSec(map, loop.startBar), end: barToSec(map, loop.endBar) }
    : null;

  // Hand edits to a track's audio: clips = [{ srcStart, srcLen, placeAt }].
  const [clipsById, setClipsById] = useState({});
  const [selection, setSelection] = useState(null); // { trackId, start, end } in seconds
  const [cursor, setCursor] = useState('default');
  const [snapSec, setSnapSec] = useState(null); // bar line a dragged block is snapped to
  const [menu, setMenu] = useState(null); // right-click menu: { x, y, trackId, index, at }
  // A track's entry here is only needed while an edit is in progress or being
  // saved. Once the song has it, drop it, so later changes (a bandmate's) show.
  useEffect(() => {
    setClipsById((m) => {
      let changed = false;
      const next = { ...m };
      Object.keys(m).forEach((id) => {
        const t = song.tracks.find((x) => String(x.id) === id);
        if (!t || m[id] === t.clips || JSON.stringify(m[id]) === JSON.stringify(t.clips ?? null)) {
          delete next[id];
          changed = true;
        }
      });
      return changed ? next : m;
    });
  }, [song.tracks]);
  const tracks = useMemo(
    () =>
      song.tracks.map((t) =>
        Object.prototype.hasOwnProperty.call(clipsById, t.id) ? { ...t, clips: clipsById[t.id] } : t
      ),
    [song.tracks, clipsById]
  );

  const recorder = useRecorder({ deviceId: prefs.inputId, sampleRate: prefs.sampleRate });
  const { recording, elapsed, error } = recorder;
  const mixer = useMixer(tracks, {
    map,
    metronome: prefs.metronome,
    loop: loopSec,
    outputId: prefs.outputId,
    sampleRate: prefs.sampleRate,
    minDuration: barToSec(map, 8),
  });
  const devices = useAudioDevices();
  // Tempo / meter at the playhead. The BPM and Time pills show and edit this, so
  // they switch as the playhead passes a tempo or time-signature change.
  const nowSeg = segAtSec(map, mixer.time);
  // Zoom: the lanes are `zoom` times wider than the visible area and scroll sideways.
  const [setScrollEl, scrollW] = useElementWidth();
  const [zoom, setZoom] = useState(1);
  const [rawViewX, setViewX] = useState(0); // horizontal scroll offset in pixels
  const scrollRef = useRef(null);
  const setScroller = useCallback(
    (el) => {
      scrollRef.current = el;
      setScrollEl(el);
    },
    [setScrollEl]
  );
  const laneViewW = scrollW > 0 ? Math.max(1, scrollW - HEADER_W - 2) : 0;

  // ---- timeline ------------------------------------------------------------
  // The lanes always run to bar MAX_BARS, so you can scroll out to it.
  // At zoom 1 the visible area shows the song (min. 8 bars), and the rest of
  // the bars are off to the right. `songEnd` is where the audio actually ends.
  const capSec = barToSec(map, MAX_BARS);
  const total = capSec;
  const songEnd = Math.min(capSec, Math.max(mixer.duration, loopSec ? loopSec.end : 0));
  const fitSec = Math.min(capSec, Math.max(songEnd, barToSec(map, 8)));
  // Hold the view span still mid-drag / mid-recording so the lanes don't rescale under you.
  const viewSecRef = useRef(fitSec);
  if (!dragRef.current && !recording) viewSecRef.current = fitSec;
  const viewSec = viewSecRef.current;
  const laneWidth = Math.round(laneViewW * zoom * (total / viewSec));
  // Never past the end of the lane (a stale offset after zooming out would keep the
  // canvases off to the right and stop the scroll area from shrinking).
  const viewX = Math.min(rawViewX, Math.max(0, laneWidth - laneViewW));
  const pendingZoom = useRef(null);

  useEffect(() => {
    localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
  }, [prefs]);
  const setPref = (key, value) => setPrefs((p) => ({ ...p, [key]: value }));

  // While the Audio panel is open, measure the delay: output from the audio context
  // (re-read every couple of seconds, it settles once sound has played), input by
  // opening the mic for a moment (only once you've allowed the mic, so it never asks).
  useEffect(() => {
    if (!audioOpen) return;
    let alive = true;
    setLatency(null);
    const readOutput = () => mixer.getAudioInfo().output;
    (async () => {
      const input = devices.hasLabels ? await measureInputLatency(prefs.inputId, prefs.sampleRate) : null;
      if (alive) setLatency({ input, output: readOutput() });
    })();
    const id = setInterval(() => {
      setLatency((l) => (l ? { ...l, output: readOutput() } : l));
    }, 2000);
    return () => {
      alive = false;
      clearInterval(id);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [audioOpen, prefs.inputId, prefs.outputId, prefs.sampleRate, mixer.ctxGen, devices.hasLabels]);

  // ---- export ---------------------------------------------------------------
  // "Export": the song as you hear it (volumes, mutes and solos count) as a WAV.
  // "Export click track": metronome clicks for the length of the song, as a WAV.
  const toggleExportMenu = (e) => {
    if (exportMenu) {
      setExportMenu(null);
      return;
    }
    const r = e.currentTarget.getBoundingClientRect();
    setExportMenu({ x: Math.max(8, r.right - 200), y: r.bottom + 6 });
  };
  useEffect(() => {
    if (!exportMenu) return;
    const close = (e) => {
      if (e.type === 'keydown') {
        if (e.key === 'Escape') setExportMenu(null); // Escape always closes it
        return;
      }
      // A click outside the menu closes it (a click on Export itself toggles it instead).
      if (e.target?.closest?.('[data-export-menu], [data-export-btn]')) return;
      setExportMenu(null);
    };
    window.addEventListener('pointerdown', close);
    window.addEventListener('keydown', close);
    return () => {
      window.removeEventListener('pointerdown', close);
      window.removeEventListener('keydown', close);
    };
  }, [exportMenu]);

  const doExport = async (kind) => {
    setExportMenu(null);
    setExportError(null);
    setExporting(true);
    try {
      const sampleRate = mixer.getAudioInfo().sampleRate;
      const name = safeFileName(song.title);
      if (kind === 'mix') {
        const buffer = await renderMix({
          tracks,
          bufferOf: mixer.bufferOf,
          gainOf: (id) => (mixer.audibleOf(id) ? mixer.mixOf(id).volume : 0),
          sampleRate,
        });
        if (!buffer) {
          setExportError('Nothing to export: every stem is empty, muted or turned down.');
          return;
        }
        downloadBlob(encodeWav(buffer), `${name}.wav`);
      } else {
        // As long as the song's audio (or the empty grid if there's none yet),
        // rounded up to a whole bar.
        const audioEnd = Math.max(
          0,
          ...tracks.flatMap((t) =>
            getSegments(t, durationsOf(t, mixer.loaded)).map((seg) => seg.placeAt + seg.srcLen)
          )
        );
        const end = audioEnd > 0 ? audioEnd : songEnd;
        const length = barToSec(map, Math.max(1, Math.ceil(secToBar(map, end) - EPS)));
        const buffer = await renderClickTrack({ map, length, sampleRate });
        downloadBlob(encodeWav(buffer), `${name} - click track.wav`);
      }
    } catch (err) {
      console.error('Export failed', err);
      setExportError('Export failed.');
    } finally {
      setExporting(false);
    }
  };

  // ---- undo -----------------------------------------------------------------
  // Each edit pushes a function that puts things back. Quick repeats of the
  // same edit (dragging the BPM) collapse into one step.
  const undoStack = useRef([]);
  const [undoCount, setUndoCount] = useState(0);
  const pendingAdd = useRef(null);
  const pushUndo = (undoFn, key) => {
    const stack = undoStack.current;
    const top = stack[stack.length - 1];
    const now = Date.now();
    if (key && top && top.key === key && now - top.at < 1000) {
      top.at = now;
      return;
    }
    stack.push({ undoFn, key, at: now });
    if (stack.length > 50) stack.shift();
    setUndoCount(stack.length);
  };
  const undo = () => {
    const entry = undoStack.current.pop();
    setUndoCount(undoStack.current.length);
    if (entry) entry.undoFn();
  };
  const undoRef = useRef(undo);
  undoRef.current = undo;

  useEffect(() => {
    const onKey = (e) => {
      if (!(e.metaKey || e.ctrlKey) || e.shiftKey || e.key.toLowerCase() !== 'z') return;
      if (['INPUT', 'TEXTAREA', 'SELECT'].includes(e.target.tagName)) return;
      e.preventDefault();
      undoRef.current();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // New stems get their ids from the parent, so spot them once they appear.
  useEffect(() => {
    const before = pendingAdd.current;
    if (!before) return;
    const added = song.tracks.filter((t) => !before.has(t.id)).map((t) => t.id);
    if (!added.length) return;
    pendingAdd.current = null;
    pushUndo(() => added.forEach((id) => onDeleteTrack(id)));
  }, [song.tracks]);

  const addTrack = (...args) => {
    if (!pendingAdd.current) pendingAdd.current = new Set(song.tracks.map((t) => t.id));
    onAddTrack(...args);
  };
  // The header pills edit the section the playhead is in: the song's starting
  // tempo / meter before the first change, otherwise the change it's inside.
  const changeBpm = (v) => {
    if (v === nowSeg.bpm) return;
    applyTempoChange(nowSeg.startBar, v, nowSeg.timeSig, `bpm-${nowSeg.startBar}`);
  };
  const changeTimeSig = (v) => {
    if (v === nowSeg.timeSig) return;
    applyTempoChange(nowSeg.startBar, nowSeg.bpm, v, `sig-${nowSeg.startBar}`);
  };
  // `key` lets quick repeats (dragging the BPM) collapse into one undo step.
  const applyTempoChange = (bar, bpm, sig, key) => {
    const prev = bar === 0 ? { bpm: song.bpm, timeSig } : changes.find((c) => c.bar === bar);
    pushUndo(
      () => (prev ? onSetTempoChange(bar, prev.bpm, prev.timeSig) : onRemoveTempoChange(bar)),
      key
    );
    onSetTempoChange(bar, bpm, sig);
  };
  const removeTempoChange = (bar) => {
    const prev = changes.find((c) => c.bar === bar);
    if (prev) pushUndo(() => onSetTempoChange(bar, prev.bpm, prev.timeSig));
    onRemoveTempoChange(bar);
  };

  // ---- cutting and moving pieces of a waveform --------------------------------
  const applyClips = (id, clips) => {
    setClipsById((m) => {
      const next = { ...m };
      if (clips == null) delete next[id];
      else next[id] = clips;
      return next;
    });
    if (onUpdateTrack) onUpdateTrack(id, { clips: clips ?? null });
  };
  const clipsOf = (track) =>
    mixer.loaded[track.id]?.duration ? getSegments(track, durationsOf(track, mixer.loaded)) : null;
  const deleteSelection = () => {
    const sel = selection;
    const track = sel && tracks.find((t) => t.id === sel.trackId);
    const base = track && clipsOf(track);
    if (!base || busy) return;
    const prev = track.clips ?? null;
    pushUndo(() => applyClips(track.id, prev));
    applyClips(track.id, cutRange(base, sel.start, sel.end));
    setSelection(null);
  };
  const deleteRef = useRef(deleteSelection);
  deleteRef.current = deleteSelection;
  const splitRef = useRef(() => {});

  useEffect(() => {
    if (!selection) return;
    const onKey = (e) => {
      if (['INPUT', 'TEXTAREA', 'SELECT'].includes(e.target.tagName)) return;
      if (e.key === 'Escape') setSelection(null);
      else if (e.key === 'Delete' || e.key === 'Backspace') {
        e.preventDefault();
        deleteRef.current();
      } else if ((e.key === 's' || e.key === 'S') && !e.metaKey && !e.ctrlKey) {
        e.preventDefault();
        splitRef.current();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [selection]);

  useEffect(() => {
    if (!menu) return;
    const close = (e) => {
      if (e.type === 'keydown' && e.key !== 'Escape') return;
      if (e.target?.closest?.('[data-ctx-menu]')) return;
      if (Date.now() - menu.t < 250) return; // the click that opened it
      setMenu(null);
    };
    window.addEventListener('pointerdown', close);
    window.addEventListener('keydown', close);
    window.addEventListener('wheel', close, { passive: true });
    window.addEventListener('blur', close);
    return () => {
      window.removeEventListener('pointerdown', close);
      window.removeEventListener('keydown', close);
      window.removeEventListener('wheel', close);
      window.removeEventListener('blur', close);
    };
  }, [menu]);

  // Disarm (and stop monitoring) if that stem is deleted.
  useEffect(() => {
    if (armedId && !song.tracks.some((t) => t.id === armedId)) setArmedId(null);
    if (monitorId && !song.tracks.some((t) => t.id === monitorId)) setMonitorId(null);
  }, [song.tracks, armedId, monitorId]);

  // Monitoring: while a stem's ear button is on, play the mic live so you can hear yourself.
  const monitoring = !!monitorId;
  useEffect(() => {
    if (!monitoring) return;
    let alive = true;
    setDeviceError(null);
    mixer
      .startMonitor(prefs.inputId, prefs.sampleRate)
      .catch((err) => alive && setDeviceError(describeError(err)));
    return () => {
      alive = false;
      mixer.stopMonitor();
    };
  }, [monitoring, prefs.inputId, prefs.sampleRate, mixer.ctxGen, mixer.startMonitor, mixer.stopMonitor]);

  const busy = recording || mixer.counting;
  const handleRecordRef = useRef(() => {});

  // Space = play / pause, wherever the focus is (even right after clicking a
  // button, which would normally "press" that button again). While counting in or
  // recording, Space stops (or cancels) the recording instead. The one exception
  // is typing in a text box (renaming a stem, the search bar…), where Space types.
  useEffect(() => {
    const isTyping = (el) => {
      if (!el) return false;
      if (el.isContentEditable || el.tagName === 'TEXTAREA') return true;
      if (el.tagName !== 'INPUT') return false;
      const type = (el.type || 'text').toLowerCase();
      const textBox = ['text', 'search', 'email', 'url', 'tel', 'password'].includes(type);
      return textBox && el.inputMode !== 'numeric'; // the BPM box only takes numbers
    };
    let ours = false; // whether we took the current Space press
    const onKeyDown = (e) => {
      if (e.code !== 'Space' || e.metaKey || e.ctrlKey || e.altKey) return;
      if (isTyping(e.target)) return;
      // Stop the focused button / dropdown from reacting to Space as well.
      e.preventDefault();
      e.stopPropagation();
      ours = true;
      if (e.repeat) return; // holding Space down shouldn't toggle over and over
      if (busy || spaceRecords) handleRecordRef.current(); // stop, or (record mode) start recording
      else mixer.toggle();
    };
    // Buttons "click" when Space is let go, so swallow that too.
    const onKeyUp = (e) => {
      if (e.code !== 'Space' || !ours) return;
      ours = false;
      e.preventDefault();
      e.stopPropagation();
    };
    // `true` = capture: see the key before the focused element does.
    window.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('keyup', onKeyUp, true);
    return () => {
      window.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('keyup', onKeyUp, true);
    };
  }, [mixer.toggle, busy, spaceRecords]);

  // ---- adding stems ----------------------------------------------------
  const importFiles = (files) => {
    files.forEach((file) => {
      if (
        !file.type.startsWith('audio/') &&
        !file.name.match(/\.(wav|mp3|ogg|flac|m4a|aiff?)$/i)
      ) {
        console.warn('Non-audio file added:', file.name);
      }
      addTrack(file.name, 'file', file, 0, null);
    });
  };

  const addEmptyStem = () =>
    addTrack(`Stem ${song.tracks.length + 1}`, 'file', null, 0, null);

  const handleDrop = (e) => {
    e.preventDefault();
    setDragOver(false);
    importFiles(Array.from(e.dataTransfer.files));
  };

  // ---- recording ---------------------------------------------------------
  // Records from the playhead (or loops the chosen region). Other stems play,
  // the playhead moves, and the take is placed exactly where it was performed.
  const handleRecord = async () => {
    // 1) Stop an active recording
    if (recording) {
      const stoppedAt = mixer.now();
      mixer.pause();
      mixer.setSkipTrack(null);
      const blob = await recorder.stop();
      const meta = recMetaRef.current;
      recMetaRef.current = null;
      setRecFrom(null);

      if (blob && meta) {
        let take = null;
        let name = `Recorded take ${song.tracks.filter((t) => t.type === 'record' && !t.take).length + 1}`;
        if (meta.loop) {
          // Every pass of the loop is its own take, cut from one long recording.
          const L = meta.loop.end - meta.loop.start;
          const passes = (stoppedAt - meta.startedAt - meta.r0) / L;
          const whole = Math.floor(passes);
          const count = Math.max(1, whole + (passes - whole >= 0.5 ? 1 : 0));
          take = {
            loopStart: meta.loop.start,
            length: L,
            r0: meta.r0,
            count,
            active: Math.max(0, Math.min(count - 1, whole - 1)), // last complete pass
          };
          name = `Loop recording ${song.tracks.filter((t) => t.take).length + 1}`;
        }
        const target = meta.targetId && tracks.find((t) => t.id === meta.targetId);
        const base = target && clipsOf(target);
        // Loop-recording again into a loop recording (same loop): add these passes
        // to its takes, like a GarageBand take folder, so every take from every
        // recording can be picked from its take menu.
        const sameLoop =
          take &&
          target?.take &&
          Math.abs(target.take.length - take.length) < 1e-3 &&
          Math.abs(target.take.loopStart - take.loopStart) < 1e-3;
        if (sameLoop && onAddLayer && onUpdateTrack) {
          const old = target.take;
          const oldList =
            old.list ?? Array.from({ length: old.count }, (_, k) => ({ srcStart: old.r0 + k * old.length }));
          const layerId = await onAddLayer(target.id, blob);
          const added = Array.from({ length: take.count }, (_, k) => ({
            src: layerId,
            srcStart: take.r0 + k * take.length,
          }));
          const next = {
            ...old,
            list: [...oldList, ...added],
            count: oldList.length + added.length,
            active: oldList.length + take.active, // the last complete pass you just played
          };
          const prevClips = target.clips ?? null;
          applyClips(target.id, null);
          onUpdateTrack(target.id, { take: next });
          pushUndo(() => {
            applyClips(target.id, prevClips);
            onUpdateTrack(target.id, { take: old });
            if (onRemoveLayer) onRemoveLayer(target.id, layerId);
          });
        } else if (base && onAddLayer) {
          // Recording over audio: the new take covers what it was played over, but
          // the old audio is only trimmed, so dragging its edge back (or undo)
          // brings it back.
          const recLen = stoppedAt - meta.startedAt; // seconds of audio captured
          const clip = take
            ? {
                srcStart: take.r0 + take.active * take.length,
                srcLen: take.length,
                placeAt: take.loopStart,
              }
            : { srcStart: meta.r0, srcLen: recLen - meta.r0, placeAt: meta.from };
          if (clip.srcLen > 0.01) {
            const prev = target.clips ?? null;
            const layerId = await onAddLayer(target.id, blob);
            applyClips(target.id, overlayClip(base, { ...clip, src: layerId }));
            pushUndo(() => {
              applyClips(target.id, prev);
              if (onRemoveLayer) onRemoveLayer(target.id, layerId);
            });
          }
        } else if (meta.targetId) {
          applyClips(meta.targetId, null);
          onSetTrackAudio(meta.targetId, blob, { offset: meta.offset, take });
        }
        else addTrack(name, 'record', blob, meta.offset, take);
      }
      mixer.seek(meta ? meta.from : 0);
      return;
    }

    // 2) Cancel a count-in
    if (mixer.counting) {
      mixer.cancelCountIn();
      recorder.cancel();
      return;
    }

    // 3) Start
    if (startingRef.current) return;
    startingRef.current = true;
    try {
      const armedTrack = song.tracks.find((t) => t.id === armedId);
      const from = loopSec ? loopSec.start : mixer.time;
      mixer.pause();
      const primed = mixer.prime(); // must be called inside the click
      if (!(await recorder.arm())) return;
      await primed;

      let at; // audio-clock time of the downbeat after the count-in
      if (prefs.countIn) {
        at = await mixer.countIn(from);
        if (at == null) {
          recorder.cancel();
          return;
        }
      }

      if (!(await recorder.begin())) {
        recorder.cancel();
        return;
      }
      const startedAt = mixer.now();
      mixer.setSkipTrack(armedTrack ? armedTrack.id : null); // don't play the stem being replaced
      const when = await mixer.start(from, { at, freeRun: true });

      // Mic started at `startedAt`; song position `from` plays at `when`.
      // Subtract the round-trip delay (sound out to your speakers + your playing back
      // in through the mic) so the take lines up with what you heard.
      const lag = mixer.getAudioInfo().output + recorder.inputLatency();
      recMetaRef.current = {
        from,
        targetId: armedTrack ? armedTrack.id : null,
        loop: loopSec,
        startedAt,
        r0: when - startedAt + lag, // recording time at which pass 0 begins
        offset: from - (when - startedAt) - lag,
      };
      if (!loopSec) setRecFrom(from);
    } finally {
      startingRef.current = false;
    }
  };

  handleRecordRef.current = handleRecord;

  const handleSave = () => {
    setSaved(true);
    setTimeout(() => setSaved(false), 2000);
  };

  // ---- zoom ----------------------------------------------------------------
  const MAX_ZOOM = 32;
  // Zoomed all the way out, every bar up to MAX_BARS fits on screen.
  const minZoom = Math.min(1, viewSec / total);
  // Zoom by `factor`, keeping the point under `clientX` (or the middle) in place.
  const zoomBy = (factor, clientX) => {
    const el = scrollRef.current;
    if (!el || !laneWidth) return;
    const rect = el.getBoundingClientRect();
    const x =
      clientX != null
        ? Math.min(Math.max(clientX - rect.left - HEADER_W - 2, 0), laneViewW)
        : laneViewW / 2;
    let next = zoom * factor;
    // Crossing 1× stops exactly on 1× (the wheel then needs a firmer push to leave it).
    if ((zoom < 1 && next > 1) || (zoom > 1 && next < 1)) next = 1;
    next = Math.min(MAX_ZOOM, Math.max(minZoom, next));
    if (next === zoom) return;
    if (next === 1) {
      // Hold here for the rest of this gesture; a new push (after a pause) can leave.
      detentRef.current.sum = 0;
      detentRef.current.heldAt = performance.now();
    }
    pendingZoom.current = { frac: (el.scrollLeft + x) / laneWidth, x };
    setZoom(next);
  };
  const zoomRef = useRef(zoomBy);
  zoomRef.current = zoomBy;
  const zoomValRef = useRef(zoom);
  zoomValRef.current = zoom;
  // Light resistance at 1×: a scroll / pinch that arrives at 1× pauses there for
  // HOLD_MS, then movement is saved up and only leaves 1× once it passes DETENT
  // (it resets if you pause or change direction).
  const DETENT = 40;
  const HOLD_MS = 120;
  const PAUSE_MS = 300;
  const detentRef = useRef({ sum: 0, at: 0, heldAt: 0 });

  useLayoutEffect(() => {
    const p = pendingZoom.current;
    const el = scrollRef.current;
    if (!p || !el) return;
    pendingZoom.current = null;
    el.scrollLeft = p.frac * laneWidth - p.x;
    setViewX(el.scrollLeft);
  }, [zoom, laneWidth]);

  // Ctrl / Cmd + scroll (or a trackpad pinch) zooms; plain scrolling is untouched.
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const onWheel = (e) => {
      if (!(e.ctrlKey || e.metaKey)) return;
      e.preventDefault();
      const d = detentRef.current;
      const now = performance.now();
      const paused = now - d.at > PAUSE_MS;
      d.at = now; // every wheel event counts, so a gesture that lands on 1× is still "the same push"
      if (zoomValRef.current === 1) {
        if (now - d.heldAt < HOLD_MS) return;
        if (paused || Math.sign(d.sum) !== Math.sign(e.deltaY)) d.sum = 0;
        d.sum += e.deltaY;
        if (Math.abs(d.sum) < DETENT) return;
        d.sum = 0;
      }
      const factor = Math.min(1.25, Math.max(0.8, Math.exp(-e.deltaY * 0.01)));
      zoomRef.current(factor, e.clientX);
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [scrollW > 0]);


  // Reaching the last bar ends recording / playback.
  useEffect(() => {
    if (mixer.time < capSec - 1e-3) return;
    if (recording) handleRecordRef.current();
    else if (mixer.playing) mixer.pause();
  }, [mixer.time >= capSec - 1e-3, recording, mixer.playing]);
  const pct = (sec) => (total > 0 ? (sec / total) * 100 : 0);

  // While playing, scroll along with the playhead.
  useEffect(() => {
    const el = scrollRef.current;
    if (!el || laneWidth <= laneViewW || !(mixer.playing || recording) || dragRef.current || !total) return;
    const x = (mixer.time / total) * laneWidth;
    if (x > el.scrollLeft + laneViewW - 30 || x < el.scrollLeft) {
      el.scrollLeft = Math.max(0, x - 40);
    }
  }, [mixer.time]);

  const toggleLoop = () => {
    if (busy) return;
    setLoop((l) => {
      if (l.enabled) return { ...l, enabled: false };
      if (l.endBar > l.startBar) return { ...l, enabled: true };
      const bars = Math.max(1, Math.floor(secToBar(map, total) + EPS));
      return { enabled: true, startBar: 0, endBar: Math.min(4, bars) };
    });
  };

  // Is the pointer over the bar ruler? The ruler stays pinned to the top of the
  // stems list while it scrolls, so measure from the top of the scrolling area.
  const inRuler = (e) => {
    const el = scrollRef.current;
    return !!el && e.clientY - el.getBoundingClientRect().top <= RULER_H;
  };

  const timeAt = (e) => {
    const r = e.currentTarget.getBoundingClientRect();
    const t = Math.max(0, Math.min(total, ((e.clientX - r.left) / r.width) * total));
    return { r, t };
  };

  // Lanes show each stem as blocks. Drag a block to move it (it snaps to nearby bar
  // lines but can sit anywhere), drag a block's left / right edge to trim it, click to
  // select it, Delete removes it, right-click (or S at the playhead) splits it,
  // Ctrl/Cmd+C / X / V copy, cut and paste it. Ruler: drag = choose loop bars, click = tempo panel.
  const SNAP_PX = 10;
  const trackAt = (e) => {
    for (const row of document.querySelectorAll('[data-track-id]')) {
      const rect = row.getBoundingClientRect();
      if (e.clientY >= rect.top && e.clientY <= rect.bottom) {
        return tracks.find((t) => String(t.id) === row.dataset.trackId) || null;
      }
    }
    return null;
  };
  // Is the pointer on the playhead line (within a few pixels)?
  const onPlayhead = (e, r) =>
    total > 0 && Math.abs(e.clientX - (r.left + (mixer.time / total) * r.width)) <= 6;
  // Which part of a block is under time t: its left edge, right edge, or the middle.
  const zoneOf = (clip, t, width) => {
    const edge = Math.min((8 / width) * total, clip.srcLen / 3);
    if (t - clip.placeAt <= edge) return 'left';
    if (clip.placeAt + clip.srcLen - t <= edge) return 'right';
    return 'move';
  };
  // Pull a time to the nearest bar line when it is within a few pixels of one.
  const snapTime = (sec, width) => {
    const barSec = barToSec(map, Math.max(0, Math.round(secToBar(map, sec))));
    return total > 0 && (Math.abs(barSec - sec) / total) * width <= SNAP_PX ? barSec : null;
  };

  // Pull a time onto the grid line (beat or bar) under the pointer, when one is
  // within a few pixels. Used when clicking or dragging the playhead.
  const snapToLine = (sec, width) => {
    const line = nearestLine(map, total, width, sec);
    return line != null && (Math.abs(line - sec) / total) * width <= SNAP_PX ? line : null;
  };

  const onPointerDown = (e) => {
    if (busy || e.button !== 0 || e.ctrlKey) return;
    const { r, t } = timeAt(e);
    setSelectedBar(null);
    setMenu(null);
    e.currentTarget.setPointerCapture(e.pointerId);
    if (inRuler(e)) {
      dragRef.current = { kind: 'ruler', x: e.clientX, anchor: t, moved: false };
      return;
    }
    if (onPlayhead(e, r)) {
      dragRef.current = { kind: 'playhead', x: e.clientX, anchor: t, moved: true, width: r.width };
      setCursor('col-resize');
      return;
    }
    const track = trackAt(e);
    const base = track && clipsOf(track);
    const clip = base && clipAt(base, t);
    if (clip) {
      const zone = zoneOf(clip, t, r.width);
      dragRef.current = {
        kind: zone === 'move' ? 'move' : 'trim',
        side: zone,
        x: e.clientX, anchor: t, moved: false,
        track, base, index: base.indexOf(clip), clip, total, width: r.width, latest: null,
        dur: mixer.loaded[clip.src || track.id]?.duration || 0,
      };
      setCursor(zone === 'move' ? 'grabbing' : 'ew-resize');
      return;
    }
    dragRef.current = { kind: 'click', x: e.clientX, anchor: t, moved: false, width: r.width };
  };
  const onPointerMove = (e) => {
    const d = dragRef.current;
    if (!d) {
      if (busy) return;
      const track = trackAt(e);
      const base = track && clipsOf(track);
      const { r, t } = timeAt(e);
      const inLane = !inRuler(e);
      const clip = base && inLane ? clipAt(base, t) : null;
      const next = inLane && onPlayhead(e, r)
        ? 'col-resize'
        : !clip ? 'default' : zoneOf(clip, t, r.width) === 'move' ? 'grab' : 'ew-resize';
      if (next !== cursor) setCursor(next);
      return;
    }
    if (Math.abs(e.clientX - d.x) > 4) d.moved = true;
    if (!d.moved) return;
    const { t } = timeAt(e);
    if (d.kind === 'playhead') {
      mixer.seek(snapToLine(t, d.width) ?? t);
      return;
    }
    if (d.kind === 'ruler') {
      const a = Math.min(d.anchor, t);
      const b = Math.max(d.anchor, t);
      const maxBar = Math.max(1, Math.floor(secToBar(map, total) + EPS));
      const startBar = Math.min(Math.floor(secToBar(map, a) + EPS), maxBar - 1);
      const endBar = Math.max(
        startBar + 1,
        Math.min(Math.ceil(secToBar(map, b) - EPS), maxBar)
      );
      setLoop({ enabled: true, startBar, endBar });
    } else if (d.kind === 'trim') {
      // An edge can be pulled out as far as its audio goes, even over the block
      // next to it (that block is trimmed back while it's covered). This is how
      // audio that was recorded over comes back.
      const { clip, base, index } = d;
      const MIN = 0.05;
      let edge = (d.side === 'left' ? clip.placeAt : clip.placeAt + clip.srcLen) + (t - d.anchor);
      const bar = snapTime(edge, d.width);
      if (bar != null) edge = bar;
      let next;
      if (d.side === 'left') {
        const lo = Math.max(0, clip.placeAt - clip.srcStart);
        const hi = clip.placeAt + clip.srcLen - MIN;
        edge = Math.min(Math.max(edge, lo), hi);
        const cut = edge - clip.placeAt;
        next = { ...clip, srcStart: clip.srcStart + cut, srcLen: clip.srcLen - cut, placeAt: edge };
      } else {
        const lo = clip.placeAt + MIN;
        const hi = Math.min(d.total, clip.placeAt + (d.dur - clip.srcStart));
        edge = Math.min(Math.max(edge, lo), Math.max(lo, hi));
        next = { ...clip, srcLen: edge - clip.placeAt };
      }
      setSnapSec(bar != null && Math.abs(bar - edge) < 1e-6 ? bar : null);
      d.latest = overlayClip(base.filter((_, i) => i !== index), next);
      setClipsById((m) => ({ ...m, [d.track.id]: d.latest }));
      setSelection({ trackId: d.track.id, start: next.placeAt, end: next.placeAt + next.srcLen });
    } else if (d.kind === 'move') {
      const { clip } = d;
      const len = clip.srcLen;
      let delta = t - d.anchor;
      // Magnet: if either edge of the block is near a bar line, lock onto it.
      let line = null;
      let bestDist = Infinity;
      [clip.placeAt + delta, clip.placeAt + len + delta].forEach((edge) => {
        const bar = snapTime(edge, d.width);
        if (bar != null && Math.abs(bar - edge) < bestDist) {
          bestDist = Math.abs(bar - edge);
          line = bar;
          d.shift = bar - edge;
        }
      });
      if (line != null) delta += d.shift;
      const clamped = Math.min(Math.max(delta, -clip.placeAt), Math.max(0, d.total - clip.placeAt - len));
      if (clamped !== delta) line = null;
      delta = clamped;
      setSnapSec(line);
      d.latest = moveClip(d.base, d.index, delta);
      setClipsById((m) => ({ ...m, [d.track.id]: d.latest }));
      setSelection({ trackId: d.track.id, start: clip.placeAt + delta, end: clip.placeAt + len + delta });
    }
  };
  const onPointerUp = () => {
    const d = dragRef.current;
    dragRef.current = null;
    setCursor('default');
    setSnapSec(null);
    if (!d) return;
    if (d.kind === 'playhead') return;
    if (d.kind === 'ruler') {
      if (!d.moved) {
        // Click on the ruler: jump to that bar and offer to change tempo / meter there.
        const bar = Math.floor(secToBar(map, d.anchor) + EPS);
        setSelectedBar(bar);
        mixer.seek(barToSec(map, bar));
      }
      return;
    }
    if (!d.moved) {
      // A click: select the block under the pointer (if any) and move the playhead.
      if (d.kind === 'move' || d.kind === 'trim') {
        setSelection({
          trackId: d.track.id,
          start: d.clip.placeAt,
          end: d.clip.placeAt + d.clip.srcLen,
        });
      } else {
        setSelection(null);
      }
      // Clicking on (or right next to) a grid line puts the playhead exactly on it.
      mixer.seek(snapToLine(d.anchor, d.width) ?? d.anchor);
      return;
    }
    if ((d.kind === 'move' || d.kind === 'trim') && d.latest) {
      const prev = d.track.clips ?? null;
      pushUndo(() => applyClips(d.track.id, prev));
      if (onUpdateTrack) onUpdateTrack(d.track.id, { clips: d.latest });
    }
  };

  // Right-click a block: Split (at the clicked spot, pulled onto a nearby bar line)
  // or Delete.
  const onContextMenu = (e) => {
    e.preventDefault();
    if (busy) return;
    const { r, t } = timeAt(e);
    if (inRuler(e)) return;
    const track = trackAt(e);
    const base = track && clipsOf(track);
    const clip = base && clipAt(base, t);
    if (!clip) {
      setMenu(null);
      return;
    }
    const index = base.indexOf(clip);
    const end = clip.placeAt + clip.srcLen;
    // The bar line nearest the click that falls inside this block (null if none does).
    const barPos = secToBar(map, t);
    const at =
      [Math.floor(barPos), Math.ceil(barPos)]
        .map((b) => barToSec(map, b))
        .filter((sec) => sec > clip.placeAt + 0.01 && sec < end - 0.01)
        .sort((a, b) => Math.abs(a - t) - Math.abs(b - t))[0] ?? null;
    setSelection({ trackId: track.id, start: clip.placeAt, end });
    setMenu({ x: e.clientX, y: e.clientY, trackId: track.id, index, at, t: Date.now() });
  };
  const doSplit = (track, base, index, at) => {
    const next = splitClip(base, index, at);
    if (next === base) return;
    const prev = track.clips ?? null;
    pushUndo(() => applyClips(track.id, prev));
    applyClips(track.id, next);
    const c = next[index];
    setSelection({ trackId: track.id, start: c.placeAt, end: c.placeAt + c.srcLen });
  };
  const splitFromMenu = () => {
    const m = menu;
    setMenu(null);
    const track = m && tracks.find((t) => t.id === m.trackId);
    const base = track && clipsOf(track);
    if (base && base[m.index] && m.at != null) doSplit(track, base, m.index, m.at);
  };
  // S key: split the selected block where the playhead is.
  const splitAtPlayhead = () => {
    const track = selection && tracks.find((t) => t.id === selection.trackId);
    const base = track && clipsOf(track);
    if (!base || busy) return;
    const index = base.findIndex((c) => Math.abs(c.placeAt - selection.start) < 1e-3);
    if (index >= 0) doSplit(track, base, index, mixer.time);
  };
  splitRef.current = splitAtPlayhead;
  const deleteFromMenu = () => {
    setMenu(null);
    deleteSelection();
  };

  // ---- copy / paste blocks ------------------------------------------------------
  // Ctrl/Cmd+C copies the selected block, Ctrl/Cmd+X cuts it, Ctrl/Cmd+V pastes it
  // on the same stem (a block's audio belongs to its stem). Ctrl/Cmd+Z undoes a paste.
  const clipboardRef = useRef(null); // { trackId, len, pieces: [{ ...clip, placeAt: offset }] }
  const [hasClipboard, setHasClipboard] = useState(false);

  const copySelection = () => {
    const sel = selection;
    const track = sel && tracks.find((t) => t.id === sel.trackId);
    const base = track && clipsOf(track);
    if (!base) return false;
    const pieces = base
      .filter((c) => c.placeAt < sel.end - EPS && c.placeAt + c.srcLen > sel.start + EPS)
      .map((c) => {
        const s = Math.max(c.placeAt, sel.start);
        const e = Math.min(c.placeAt + c.srcLen, sel.end);
        return { ...c, srcStart: c.srcStart + (s - c.placeAt), srcLen: e - s, placeAt: s - sel.start };
      });
    if (!pieces.length) return false;
    clipboardRef.current = { trackId: track.id, len: sel.end - sel.start, pieces };
    setHasClipboard(true);
    return true;
  };

  const pasteClipboard = () => {
    const cb = clipboardRef.current;
    const track = cb && tracks.find((t) => t.id === cb.trackId);
    const base = track && clipsOf(track);
    if (!base || busy) return;
    // Playhead inside the selected block: paste right after it, so pressing paste
    // again lays copies end to end. Otherwise paste at the playhead.
    const sel = selection?.trackId === track.id ? selection : null;
    const inSel = sel && mixer.time >= sel.start - EPS && mixer.time <= sel.end + EPS;
    const at = inSel ? sel.end : mixer.time;
    const cap = barToSec(map, MAX_BARS);
    if (at >= cap - EPS) return;
    // Anything that would land past the last bar is cut off.
    const next = cutRange(
      cb.pieces.reduce(
        (acc, piece) => overlayClip(acc, { ...piece, placeAt: at + piece.placeAt }),
        base
      ),
      cap,
      Infinity
    );
    const prev = track.clips ?? null;
    pushUndo(() => applyClips(track.id, prev));
    applyClips(track.id, next);
    setSelection({ trackId: track.id, start: at, end: Math.min(cap, at + cb.len) });
    mixer.seek(at);
  };

  const clipKeysRef = useRef({});
  clipKeysRef.current = { copySelection, pasteClipboard, deleteSelection };
  useEffect(() => {
    const onKey = (e) => {
      if (!(e.metaKey || e.ctrlKey) || e.shiftKey || e.altKey) return;
      if (['INPUT', 'TEXTAREA', 'SELECT'].includes(e.target.tagName) || e.target.isContentEditable) return;
      // Leave normal text copying alone when the user has highlighted text on the page.
      if (window.getSelection?.().toString()) return;
      const key = e.key.toLowerCase();
      const k = clipKeysRef.current;
      if (key === 'c') {
        if (k.copySelection()) e.preventDefault();
      } else if (key === 'x') {
        if (k.copySelection()) {
          e.preventDefault();
          k.deleteSelection();
        }
      } else if (key === 'v') {
        if (!clipboardRef.current) return;
        e.preventDefault();
        k.pasteClipboard();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const copyFromMenu = () => {
    setMenu(null);
    copySelection();
  };
  const pasteFromMenu = () => {
    setMenu(null);
    pasteClipboard();
  };

  const hasTracks = song.tracks.length > 0;
  const shownError = error || deviceError || mixer.outputError || exportError;
  const popLeft =
    selectedBar != null && total > 0 && laneWidth > 0
      ? HEADER_W + 2 +
        Math.max(
          0,
          Math.min((barToSec(map, selectedBar) / total) * laneWidth - viewX, laneViewW - POP_W)
        )
      : 0;
  const canPlay = !busy;

  // Record button: ● ready, ■ while counting in / recording (click to cancel / stop).
  let recordTitle = (loopOn ? 'Loop record' : 'Record') + (spaceRecords ? ' (Space)' : '');
  if (mixer.counting) recordTitle = 'Counting in… click to cancel';
  else if (recording) recordTitle = `Stop recording (${formatTimer(elapsed)})`;

  return (
    <div style={styles.page}>
      {/* Header in three parts: back, title and clock on the left; stop, play and
          record in the middle; tempo, time, undo and save on the right. */}
      <div style={styles.header}>
        <div style={styles.headerLeft}>
          <Chip
            onClick={onBack}
            aria-label="Back to all songs"
            title="All songs"
            style={styles.backBtn}
          >
            ←
          </Chip>
          <h2 style={styles.title} title={song.title}>{song.title}</h2>
          <span style={styles.clock}>
            {formatClock(mixer.time)}{' '}
            <span style={styles.clockTotal}>/ {formatClock(songEnd)}</span>
          </span>
        </div>
        <div style={styles.transportGroup}>
          <Chip
            style={styles.transportBtn}
            onClick={mixer.stop}
            disabled={!canPlay}
            title="Stop and return to start"
            aria-label="Stop"
          >
            ■
          </Chip>
          <Chip
            on
            style={{ ...styles.transportBtn, ...styles.playBtn }}
            onClick={() => {
              setSpaceRecords(false); // clicking Play ends record mode
              if (busy) handleRecord();
              else mixer.toggle();
            }}
            title="Play / pause (Space)"
            aria-label={mixer.playing ? 'Pause' : 'Play'}
          >
            {mixer.playing ? '❚❚' : '▶'}
          </Chip>
          <Chip
            on
            glow="rgba(255,70,70,0.65)"
            style={{
              ...styles.transportBtn,
              ...styles.recordBtn,
              ...(spaceRecords && !busy ? styles.recordMode : {}),
              ...(busy ? styles.btnRecording : {}),
            }}
            onClick={() => {
              setSpaceRecords(true); // from now on Space records, until you click Play
              handleRecord();
            }}
            title={recordTitle}
            aria-label={recordTitle}
          >
            {busy ? '■' : '●'}
          </Chip>
        </div>
        <div style={styles.headerRight}>
          <BpmControl bpm={nowSeg.bpm} onChange={changeBpm} />
          <TimeSigControl value={nowSeg.timeSig} onChange={changeTimeSig} />
          <Chip
            onClick={undo}
            disabled={undoCount === 0}
            style={styles.undoBtn}
          >
            Undo
          </Chip>
          <Chip on onClick={handleSave} style={styles.saveBtn}>
            {saved ? 'Saved ✓' : 'Save'}
          </Chip>
        </div>
      </div>

      <div style={styles.options}>
        <Chip
          on={prefs.metronome}
          onClick={() => setPref('metronome', !prefs.metronome)}
          aria-pressed={prefs.metronome}
          title="Metronome: click on every beat while playing"
          aria-label="Metronome"
        >
          <MetronomeIcon />
        </Chip>
        <Chip
          on={prefs.countIn}
          onClick={() => setPref('countIn', !prefs.countIn)}
          aria-pressed={prefs.countIn}
          title="One bar of clicks before recording starts"
        >
          Count-in
        </Chip>
        <Chip
          on={loopOn}
          onClick={toggleLoop}
          aria-pressed={loopOn}
          aria-label={loopReady ? `Loop bars ${loop.startBar + 1} to ${loop.endBar}` : 'Loop'}
          title="Loop"
        >
          <LoopIcon />
          {loopReady && (
            <span>
              {loop.endBar - loop.startBar === 1
                ? `bar ${loop.startBar + 1}`
                : `bars ${loop.startBar + 1}–${loop.endBar}`}
            </span>
          )}
        </Chip>
        <Chip
          on={audioOpen}
          onClick={() => setAudioOpen((o) => !o)}
          aria-expanded={audioOpen}
          title="Choose input and output devices"
        >
          Audio ▾
        </Chip>
        {shownError && <span style={styles.errorText}>{shownError}</span>}
      </div>

      {audioOpen && (
        <AudioSettings
          inputs={devices.inputs}
          outputs={devices.outputs}
          hasLabels={devices.hasLabels}
          inputId={prefs.inputId}
          outputId={prefs.outputId}
          canPickOutput={mixer.canPickOutput}
          onInput={(id) => setPref('inputId', id)}
          onOutput={(id) => setPref('outputId', id)}
          onDetect={devices.requestAccess}
          sampleRate={prefs.sampleRate}
          actualRate={audioOpen ? mixer.getAudioInfo().sampleRate : 0}
          onSampleRate={(r) => setPref('sampleRate', r)}
          latency={latency}
        />
      )}

      <div
        onDragOver={(e) => {
          e.preventDefault();
          setDragOver(true);
        }}
        onDragLeave={() => setDragOver(false)}
        onDrop={handleDrop}
        style={{ ...styles.dropZone, ...(dragOver ? styles.dropZoneActive : {}) }}
      >
        <div style={styles.toolbar}>
          <Chip onClick={addEmptyStem}>
            ＋ Add stem
          </Chip>
          <Chip onClick={() => fileInputRef.current?.click()}>
            ⤓ Import audio
          </Chip>
          <Chip onClick={() => zoomBy(1 / 1.5)} disabled={zoom <= minZoom + 1e-9} aria-label="Zoom out">
            −
          </Chip>
          <span style={styles.zoomText}>{zoom < 1 ? Math.max(0.01, Math.round(zoom * 100) / 100) : Math.round(zoom * 10) / 10}×</span>
          <Chip onClick={() => zoomBy(1.5)} disabled={zoom >= MAX_ZOOM} aria-label="Zoom in">
            +
          </Chip>
          <input
            ref={fileInputRef}
            type="file"
            accept={AUDIO_ACCEPT}
            multiple
            hidden
            onChange={(e) => {
              importFiles(Array.from(e.target.files || []));
              e.target.value = '';
            }}
          />
        </div>

        <div style={styles.timeline}>
         <div
          ref={setScroller}
          onScroll={(e) => setViewX(e.currentTarget.scrollLeft)}
          style={styles.scroller}
         >
          <div style={{ position: 'relative', width: HEADER_W + 2 + laneWidth }}>
          <div style={styles.rulerRow}>
            <div style={{ width: HEADER_W + 1, flexShrink: 0 }} />
            <Ruler segs={map} total={total} width={laneWidth} viewX={viewX} viewW={laneViewW} />
            {/* The ruler is pinned above the stems, so the playhead, loop and chosen
                bar are drawn on it too. Clicks pass through to the layer underneath. */}
            <div style={{ ...styles.rulerMarks, left: HEADER_W + 2, width: laneWidth }}>
              {selectedBar != null && (
                <div
                  style={{
                    ...styles.barSel,
                    left: `${pct(barToSec(map, selectedBar))}%`,
                    width: `${pct(barToSec(map, selectedBar + 1) - barToSec(map, selectedBar))}%`,
                  }}
                />
              )}
              {loopReady && (
                <div
                  style={{
                    ...styles.rulerLoop,
                    ...(loopOn ? {} : styles.loopBandOff),
                    ...(recording && loopOn ? styles.rulerLoopRec : {}),
                    left: `${pct(barToSec(map, loop.startBar))}%`,
                    width: `${pct(barToSec(map, loop.endBar) - barToSec(map, loop.startBar))}%`,
                  }}
                />
              )}
              <div style={{ ...styles.playhead, left: `${pct(mixer.time)}%` }} />
            </div>
          </div>

          <div style={styles.trackList}>
            {tracks.map((track, i) => (
              <TrackRow
                key={track.id}
                track={track}
                index={i}
                info={mixer.loaded[track.id]}
                loaded={mixer.loaded}
                mix={mixer.mixOf(track.id)}
                audible={mixer.audibleOf(track.id)}
                total={total}
                segs={map}
                laneWidth={laneWidth}
                viewX={viewX}
                viewW={laneViewW}
                armed={armedId === track.id}
                monitored={monitorId === track.id}
                onMonitor={() => setMonitorId((id) => (id === track.id ? null : track.id))}
                selection={selection && selection.trackId === track.id ? selection : null}
                recordingHere={recording && recMetaRef.current?.targetId === track.id}
                onArm={() => !busy && setArmedId((id) => (id === track.id ? null : track.id))}
                onMix={(patch) => mixer.setTrackMix(track.id, patch)}
                onRename={(name) => {
                  const old = track.name;
                  pushUndo(() => onRenameTrack(track.id, old));
                  onRenameTrack(track.id, name);
                }}
                onAddAudio={(file) => {
                  applyClips(track.id, null);
                  onSetTrackAudio(track.id, file);
                }}
                onSetTake={(active) => {
                  const old = track.take?.active;
                  if (old != null) pushUndo(() => onSetTake(track.id, old), `take-${track.id}`);
                  if (track.clips) applyClips(track.id, null);
                  onSetTake(track.id, active);
                }}
                onDelete={() => onDeleteTrack(track.id)}
              />
            ))}

            {/* Empty project: show the grid anyway so you can see where things will go. */}
            {!hasTracks && (
              <div style={styles.ghostRow}>
                <div style={styles.ghostHeader}>Stems appear here</div>
                <div style={styles.ghostLane}>
                  <Waveform
                    total={total}
                    segs={map}
                    color="#00b0ff"
                    width={laneWidth}
                    viewX={viewX}
                    viewW={laneViewW}
                    height={150}
                  />
                  <div style={styles.ghostText}>
                    {busy ? 'Recording your first stem…' : ''}
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* Covers ruler + lanes: click to move the playhead, drag the ruler to loop. */}
          <div
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
            onPointerCancel={onPointerUp}
            onContextMenu={onContextMenu}
            style={{
              ...styles.overlay,
              left: HEADER_W + 2,
              right: 'auto',
              width: laneWidth,
              cursor: busy ? 'default' : cursor,
            }}
          >
            {selectedBar != null && (
              <div
                style={{
                  ...styles.barSel,
                  left: `${pct(barToSec(map, selectedBar))}%`,
                  width: `${pct(barToSec(map, selectedBar + 1) - barToSec(map, selectedBar))}%`,
                }}
              />
            )}
            {loopReady && (
              <div
                style={{
                  ...styles.loopBand,
                  ...(loopOn ? {} : styles.loopBandOff),
                  ...(recording && loopOn ? styles.loopBandRec : {}),
                  left: `${pct(barToSec(map, loop.startBar))}%`,
                  width: `${pct(barToSec(map, loop.endBar) - barToSec(map, loop.startBar))}%`,
                }}
              >
                <div style={styles.loopBandTop} />
              </div>
            )}
            {recording && recFrom != null && (
              <div
                style={{
                  ...styles.recRegion,
                  left: `${pct(recFrom)}%`,
                  width: `${pct(Math.max(0, mixer.time - recFrom))}%`,
                }}
              />
            )}
            {(snapSec ?? menu?.at) != null && (
              <div style={{ ...styles.snapLine, left: `${pct(snapSec ?? menu.at)}%` }} />
            )}
            <div style={{ ...styles.playhead, left: `${pct(mixer.time)}%` }} />
          </div>
          </div>
         </div>

          {menu &&
            createPortal(
              <div
                data-ctx-menu
                style={{
                  ...styles.menu,
                  left: Math.min(menu.x, window.innerWidth - 160),
                  top: Math.min(menu.y, window.innerHeight - 180),
                }}
                onContextMenu={(e) => e.preventDefault()}
              >
                <MenuItem onClick={splitFromMenu} disabled={menu.at == null}>
                  Split on line
                </MenuItem>
                <MenuItem onClick={copyFromMenu}>Copy</MenuItem>
                <MenuItem
                  onClick={pasteFromMenu}
                  disabled={!hasClipboard || clipboardRef.current?.trackId !== menu.trackId}
                >
                  Paste
                </MenuItem>
                <MenuItem onClick={deleteFromMenu}>Delete</MenuItem>
              </div>,
              document.body
            )}

          {/* Export button: drawn up in the top bar, to the right of Share. */}
          {exportSlot &&
            createPortal(
              <Chip
                data-export-btn
                onClick={toggleExportMenu}
                disabled={exporting}
                aria-haspopup="menu"
                aria-expanded={!!exportMenu}
                style={styles.exportBtn}
              >
                {exporting ? 'Exporting…' : 'Export ▾'}
              </Chip>,
              exportSlot
            )}

          {exportMenu &&
            createPortal(
              <div
                data-export-menu
                role="menu"
                style={{ ...styles.menu, left: exportMenu.x, top: exportMenu.y, minWidth: 200 }}
              >
                <MenuItem onClick={() => doExport('mix')}>Export</MenuItem>
                <MenuItem onClick={() => doExport('click')}>Export click track</MenuItem>
              </div>,
              document.body
            )}

          {selectedBar != null && !busy && (
            <TempoPopover
              key={selectedBar}
              bar={selectedBar}
              seg={segAtBar(map, selectedBar)}
              hasChange={changes.some((c) => c.bar === selectedBar)}
              left={popLeft}
              onApply={(bpm, sig) => {
                applyTempoChange(selectedBar, bpm, sig);
                setSelectedBar(null);
              }}
              onRemove={() => {
                removeTempoChange(selectedBar);
                setSelectedBar(null);
              }}
              onClose={() => setSelectedBar(null)}
            />
          )}
        </div>
      </div>
    </div>
  );
}

const styles = {
  // Fills the window below the top bar, so the page never scrolls.
  page: { flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column' },
  // Three columns: the two side columns share the leftover space equally, so the
  // middle one (stop / play / record) stays exactly centered.
  header: {
    display: 'grid',
    gridTemplateColumns: '1fr auto 1fr',
    alignItems: 'center',
    gap: '1rem',
    marginBottom: '1rem',
    ...PANEL, // soft dark panel on the grey page
    padding: '1rem 1.5rem',
    borderRadius: 10,
  },
  title: {
    fontFamily: DISPLAY_FONT,
    fontSize: '2.2rem',
    fontWeight: 700,
    letterSpacing: '0.01em',
    lineHeight: 1.1,
    minWidth: 0,
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap',
  },
  headerLeft: { display: 'flex', alignItems: 'center', gap: '1rem', minWidth: 0 },
  transportGroup: { display: 'flex', alignItems: 'center', gap: '0.7rem' },
  headerRight: { display: 'flex', alignItems: 'center', justifyContent: 'flex-end', gap: '1rem' },
  backBtn: {
    width: 42,
    height: 42,
    flexShrink: 0, // keep it round when a long title needs the room
    padding: 0,
    fontSize: '1.3rem',
    color: '#f0f0f0',
    borderColor: '#000000',
  },
  exportBtn: { height: 42, padding: '0 1.4rem', fontSize: '0.85rem', color: '#f0f0f0' },
  undoBtn: {
    height: 41,
    padding: '0 1.3rem',
    fontSize: '0.85rem',
    color: '#f0f0f0',
  },
  saveBtn: {
    height: 42,
    padding: '0 1.4rem',
    fontSize: '0.85rem',
    fontWeight: 400,
    fontFamily: LABEL_FONT,
    textTransform: 'uppercase',
    letterSpacing: 0,
  },
  transportBtn: {
    width: 40,
    height: 40,
    padding: 0,
    fontSize: '0.95rem',
    color: '#f0f0f0',
  },
  playBtn: { width: 48, height: 48, color: '#0d0d0d' },
  clock: {
    fontFamily: DISPLAY_FONT,
    fontVariantNumeric: 'tabular-nums',
    fontSize: '1.4rem',
    fontWeight: 600,
    flexShrink: 0, // the title shortens with "…" first; the clock always shows in full
    whiteSpace: 'nowrap',
  },
  // fontFamily: 'inherit' so "/ 0:41.4" uses the clock's font (index.css's `*` rule would win otherwise).
  clockTotal: { color: '#c9c9c9', fontWeight: 400, fontFamily: 'inherit' },
  spacer: { flex: 1 },
  // Record: a round glossy red button, the same size as Play.
  recordBtn: { width: 48, height: 48, background: GLOSSY_RED_BG, color: '#000000', fontSize: '1.1rem' },
  // Record mode (Space records): a red ring around the button.
  recordMode: { boxShadow: '0 0 0 2px #1a1a1a, 0 0 0 4px rgba(255, 80, 80, 0.9)' },
  // While counting in / recording: a red glow around it.
  btnRecording: { boxShadow: '0 0 16px rgba(255,60,60,0.75), 0 1px 3px rgba(0,0,0,0.6)' },
  options: {
    display: 'flex',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: '0.6rem',
    marginBottom: '1rem',
  },
  chip: {
    position: 'relative',
    overflow: 'hidden',
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: 32,
    background: 'linear-gradient(180deg, #3a3a3a 0%, #1c1c1c 55%, #111111 100%)',
    border: '1px solid #5a5a5a',
    color: '#d0d0d0',
    padding: '0.35rem 1.1rem',
    borderRadius: 999,
    fontSize: '0.85rem',
    fontWeight: 500,
    cursor: 'pointer',
    boxShadow: 'inset 0 -2px 4px rgba(255,255,255,0.06), 0 1px 3px rgba(0,0,0,0.6)',
    transition: 'background 0.15s ease, border-color 0.15s ease, color 0.15s ease, transform 0.15s ease, box-shadow 0.15s ease, filter 0.15s ease',
  },
  // The glassy highlight across the top half of the pill.
  chipShine: {
    position: 'absolute',
    top: 2,
    left: 6,
    right: 6,
    height: '48%',
    borderRadius: 999,
    background: 'linear-gradient(180deg, rgba(255,255,255,0.28) 0%, rgba(255,255,255,0.04) 100%)',
    pointerEvents: 'none',
  },
  chipShineOn: {
    background: 'linear-gradient(180deg, rgba(255,255,255,0.75) 0%, rgba(255,255,255,0.12) 100%)',
  },
  // fontFamily: 'inherit' so the label uses the button's font (index.css sets a
  // font on every element with `*`, which would otherwise win).
  chipLabel: { position: 'relative', display: 'inline-flex', alignItems: 'center', gap: '0.4rem', fontFamily: 'inherit', whiteSpace: 'nowrap' },
  // Every glossy button uses Zen Dots. It only comes in one weight, so
  // fontSynthesis stops the browser from faking a blurry bold version.
  chipFont: { fontFamily: LABEL_FONT, fontWeight: 400, fontSynthesis: 'none', letterSpacing: 0 },
  chipHover: {
    background: 'linear-gradient(180deg, #474747 0%, #262626 55%, #161616 100%)',
    borderColor: '#00b0ff',
    color: '#ffffff',
    transform: 'translateY(-2px)',
  },
  // Same colors, a little brighter, lifted, with a blue glow.
  chipOnHover: {
    filter: 'brightness(1.1)',
    boxShadow: '0 0 14px rgba(79,173,250,0.55), 0 1px 3px rgba(0,0,0,0.6)',
    transform: 'translateY(-2px)',
  },
  snapLine: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    width: 1,
    background: '#00b0ff',
    pointerEvents: 'none',
  },
  menu: {
    position: 'fixed',
    zIndex: 10000,
    minWidth: 140,
    background: '#0a0a0a',
    border: '1px solid #5a5a5a',
    borderRadius: 6,
    padding: 4,
    display: 'flex',
    flexDirection: 'column',
  },
  menuItem: {
    fontFamily: BODY_FONT,
    letterSpacing: 'normal',
    background: 'transparent',
    border: 'none',
    color: '#f0f0f0',
    textAlign: 'left',
    padding: '0.45rem 0.7rem',
    borderRadius: 4,
    fontSize: '0.9rem',
    cursor: 'pointer',
    transition: 'background 0.12s ease',
  },
  menuItemHover: { background: '#232323' },
  // Disabled: a darker pill with grey text (like Undo in the mockup).
  chipDisabled: {
    background: 'linear-gradient(180deg, #1a1a1a 0%, #101010 50%, #0d0d0d 100%)',
    borderColor: '#262626',
    color: '#5b5b5b',
    boxShadow: 'none',
    transform: 'none',
    cursor: 'not-allowed',
  },
  chipShineDisabled: {
    background: 'linear-gradient(180deg, rgba(255,255,255,0.09) 0%, rgba(255,255,255,0.02) 100%)',
  },
  chipDown: { transform: 'translateY(0)' },
  // Glossy "on" pill: deep blue at the top fading to cyan, with a soft cyan glow
  // near the bottom, a black outline and black text.
  chipOn: {
    background: GLOSSY_BG,
    borderColor: '#000000',
    color: '#000000',
    boxShadow: '0 1px 3px rgba(0,0,0,0.6)',
  },
  errorText: { color: '#ff8a8a', fontSize: '0.85rem' },
  dropZone: {
    ...PANEL, // soft dark panel on the grey page
    border: '2px dashed rgba(255,255,255,0.28)', // still dashed (you can drop files here), but softer
    borderRadius: 10,
    padding: '1rem',
    transition: '0.15s',
    flex: 1, // takes whatever height is left in the window
    minHeight: 0,
    display: 'flex',
    flexDirection: 'column',
    gap: '0.8rem',
  },
  dropZoneActive: { borderColor: '#00b0ff', background: 'linear-gradient(180deg, #303030 0%, #222222 100%)' }, // a little lighter while dragging a file over
  toolbar: { display: 'flex', gap: '0.6rem' },
  timeline: { position: 'relative', flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column' },
  // Scrolls sideways (zoom) and up / down (many stems); the page itself stays still.
  scroller: { overflowX: 'auto', overflowY: 'auto', flex: 1, minHeight: 0 },
  zoomText: { fontFamily: BODY_FONT, letterSpacing: 'normal', color: '#a8a8a8', fontSize: '0.85rem', minWidth: '2.6em', textAlign: 'center' },
  // Pinned to the top while the stems scroll underneath it.
  rulerRow: {
    display: 'flex',
    paddingBottom: '0.3rem',
    position: 'sticky',
    top: 0,
    zIndex: 4,
    background: '#1f1f1f',
    pointerEvents: 'none', // clicks go through to the click layer below
  },
  trackList: { display: 'flex', flexDirection: 'column', gap: '0.5rem' },
  ghostRow: {
    display: 'flex',
    background: '#383838',
    border: '1px solid rgba(255,255,255,0.08)',
    borderRadius: 6,
    overflow: 'clip',
  },
  ghostHeader: {
    width: HEADER_W,
    flexShrink: 0,
    padding: '0.8rem',
    borderRight: '1px solid rgba(0,0,0,0.35)',
    color: '#d0d0d0',
    fontSize: '0.85rem',
    position: 'sticky',
    left: 0,
    zIndex: 3,
    background: '#383838',
  },
  ghostLane: { flex: 1, minWidth: 0, position: 'relative', background: '#313131' },
  ghostText: {
    position: 'absolute',
    inset: 0,
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    textAlign: 'center',
    padding: '0 1rem',
    color: '#d0d0d0',
    fontSize: '0.9rem',
    pointerEvents: 'none',
  },
  // Layers, bottom to top: lanes, this click layer (1), take tabs (2), stem name
  // panels (3), pinned ruler (4, which lets clicks through to this layer).
  overlay: { position: 'absolute', top: 0, right: 0, bottom: 0, zIndex: 1, touchAction: 'none' },
  rulerMarks: { position: 'absolute', top: 0, bottom: 0, pointerEvents: 'none' },
  rulerLoop: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    background: 'rgba(0, 176, 255, 0.35)',
    borderLeft: '1px solid rgba(0, 176, 255, 0.8)',
    borderRight: '1px solid rgba(0, 176, 255, 0.8)',
  },
  rulerLoopRec: {
    background: 'rgba(214, 69, 69, 0.35)',
    borderLeftColor: 'rgba(214, 69, 69, 0.8)',
    borderRightColor: 'rgba(214, 69, 69, 0.8)',
  },
  loopBand: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    background: 'rgba(0, 176, 255, 0.12)',
    borderLeft: '1px solid rgba(0, 176, 255, 0.8)',
    borderRight: '1px solid rgba(0, 176, 255, 0.8)',
    pointerEvents: 'none',
  },
  loopBandTop: { height: RULER_H - 4, background: 'rgba(0, 176, 255, 0.35)' },
  loopBandOff: { opacity: 0.4 },
  barSel: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    background: 'rgba(255, 255, 255, 0.06)',
    pointerEvents: 'none',
  },
  loopBandRec: {
    background: 'rgba(214, 69, 69, 0.12)',
    borderLeftColor: 'rgba(214, 69, 69, 0.8)',
    borderRightColor: 'rgba(214, 69, 69, 0.8)',
  },
  recRegion: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    background: 'rgba(214, 69, 69, 0.16)',
    borderLeft: '1px solid rgba(214, 69, 69, 0.7)',
    pointerEvents: 'none',
  },
  playhead: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    width: 2,
    marginLeft: -1,
    background: '#fff',
    pointerEvents: 'none',
  },
};
