import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import Waveform from './Waveform';
import Bubble from './Bubble';
import { DISPLAY_FONT } from '../lib/fonts';
import { getSegments, durationsOf } from '../lib/tracks';

export const HEADER_W = 230;
export const LANE_H = 84;
const TAKE_LANE_H = 112;
const TAB_H = 24; // height of the take tabs strip above a loop recording's waveform

const COLORS = ['#00b0ff', '#6dcc3f', '#fcc9e7', '#0079bf', '#d9e3ef'];
const AUDIO_ACCEPT = 'audio/*,.wav,.mp3,.ogg,.flac,.m4a,.aif,.aiff';

// Ear with sound waves: the monitor (hear your mic live) button.
function EarIcon() {
  return (
    <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M12.6 9.2c0-3 2.1-5.2 4.7-5.2S22 6.2 22 9c0 3.5-2.9 5-3.5 7.8-.4 1.9-1.5 3.2-3 3.2-1.3 0-2.2-.9-2.3-2" />
      <path d="M15.4 9.6c0-1.2.9-2.1 1.9-2.1s1.8.8 1.8 1.9c0 1.4-1.3 2-2 2.9.6.5.7 1.4.1 2-.4.4-.9.7-1.1 1.3" />
      <path d="M3.2 10a2.8 2.8 0 0 1 0 4" />
      <path d="M7.2 7.5a6 6 0 0 1 0 9" />
    </svg>
  );
}

const MENU_ITEM_H = 32;
const MENU_MAX_H = 280;

// "Take 2 of 5 ▾" tab. Clicking it opens a list of every take (it scrolls when
// there are many); pick one to use it. Escape, clicking elsewhere or scrolling closes it.
function TakePicker({ take, color, trackName, left, onSetTake }) {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState(null);
  const btnRef = useRef(null);
  const menuRef = useRef(null);

  useEffect(() => {
    if (!open) return;
    const close = (e) => {
      if (e.type === 'keydown' && e.key !== 'Escape') return;
      if (e.target?.closest?.('[data-take-menu]') || btnRef.current?.contains(e.target)) return;
      setOpen(false);
    };
    window.addEventListener('pointerdown', close);
    window.addEventListener('keydown', close);
    window.addEventListener('wheel', close, { passive: true });
    window.addEventListener('resize', close);
    // Start with the take in use selected, so the arrow keys work straight away.
    menuRef.current?.querySelector('[aria-checked="true"]')?.focus();
    return () => {
      window.removeEventListener('pointerdown', close);
      window.removeEventListener('keydown', close);
      window.removeEventListener('wheel', close);
      window.removeEventListener('resize', close);
    };
  }, [open]);

  const toggle = () => {
    if (open) {
      setOpen(false);
      return;
    }
    const r = btnRef.current.getBoundingClientRect();
    const h = Math.min(take.count * MENU_ITEM_H + 8, MENU_MAX_H);
    // Open below the tab, or above it if there isn't room at the bottom of the window.
    const top = r.bottom + 4 + h > window.innerHeight ? Math.max(8, r.top - 4 - h) : r.bottom + 4;
    setPos({ left: Math.min(r.left, window.innerWidth - 190), top });
    setOpen(true);
  };

  const choose = (i) => {
    onSetTake(i);
    setOpen(false);
    btnRef.current?.focus();
  };

  // Up / Down arrows move through the list.
  const onMenuKey = (e) => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    e.preventDefault();
    const items = [...menuRef.current.querySelectorAll('button')];
    const i = items.indexOf(document.activeElement);
    const next = e.key === 'ArrowDown' ? Math.min(items.length - 1, i + 1) : Math.max(0, i - 1);
    items[next]?.focus();
  };

  return (
    <>
      <button
        ref={btnRef}
        type="button"
        onClick={toggle}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={`Take ${take.active + 1} of ${take.count} for ${trackName}. Choose a take`}
        title="Choose a take"
        style={{ ...styles.takeBadge, left, ...(open ? { borderColor: color } : {}) }}
      >
        <span style={{ ...styles.takeNum, background: color }}>{take.active + 1}</span>
        <span style={styles.takeBadgeText}>of {take.count}</span>
        <span style={styles.takeCaret}>▾</span>
      </button>
      {open &&
        pos &&
        createPortal(
          <div
            ref={menuRef}
            data-take-menu
            role="menu"
            aria-label={`Takes for ${trackName}`}
            onKeyDown={onMenuKey}
            style={{ ...styles.takeMenu, left: pos.left, top: pos.top }}
          >
            {Array.from({ length: take.count }, (_, i) => {
              const on = i === take.active;
              return (
                <button
                  key={i}
                  type="button"
                  role="menuitemradio"
                  aria-checked={on}
                  onClick={() => choose(i)}
                  style={{ ...styles.takeItem, ...(on ? styles.takeItemOn : {}) }}
                >
                  <span style={{ ...styles.takeCheck, color }}>{on ? '✓' : ''}</span>
                  Take {i + 1}
                  {i === take.count - 1 && <span style={styles.takeLatest}>latest</span>}
                </button>
              );
            })}
          </div>,
          document.body
        )}
    </>
  );
}

export default function TrackRow({
  track,
  index,
  info,
  loaded = {},
  mix,
  audible,
  total,
  segs,
  laneWidth,
  viewX = 0,
  viewW,
  armed,
  selection,
  recordingHere,
  onArm,
  monitored,
  onMonitor,
  onMix,
  onRename,
  onAddAudio,
  onSetTake,
  onDelete,
}) {
  const color = COLORS[index % COLORS.length];
  const take = track.take;
  const laneH = take ? TAKE_LANE_H : LANE_H;
  // Decoded info for the takes recorded over this track, keyed by layer id.
  const layerIds = (track.layers || []).map((l) => l.id);
  const layerKey = layerIds.map((id) => `${id}:${loaded[id]?.duration ?? ''}`).join('|');
  const layers = useMemo(
    () => Object.fromEntries(layerIds.filter((id) => loaded[id]).map((id) => [id, loaded[id]])),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [layerKey]
  );
  const clips = useMemo(
    () =>
      info?.duration || layerIds.length
        ? getSegments(track, durationsOf(track, { ...layers, [track.id]: info }))
        : null,
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [track.clips, track.take, track.offset, info?.duration, layers]
  );
  const isEmpty = !track.hasAudio && !track.audioUrl;

  // Inline rename
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(track.name);
  const cancelRef = useRef(false);
  const startEdit = () => {
    setDraft(track.name);
    setEditing(true);
  };
  const commit = () => {
    if (cancelRef.current) {
      cancelRef.current = false;
      return;
    }
    const name = draft.trim();
    if (name && name !== track.name) onRename(name);
    setEditing(false);
  };

  let status = null;
  if (recordingHere) status = 'Recording…';
  else if (info?.failed) status = 'Could not read this audio file';
  else if (isEmpty) status = 'Empty stem';
  else if (!track.audioUrl) status = 'Loading…';
  else if (!info) status = 'Decoding…';

  return (
    <div data-track-id={track.id} style={{ ...styles.row, ...(armed ? styles.rowArmed : {}) }}>
      <div style={styles.header}>
        <div style={styles.topLine}>
          <Bubble color={color} size={30} style={styles.dot} />
          {editing ? (
            <input
              autoFocus
              value={draft}
              maxLength={60}
              onChange={(e) => setDraft(e.target.value)}
              onFocus={(e) => e.target.select()}
              onBlur={commit}
              onKeyDown={(e) => {
                if (e.key === 'Enter') commit();
                if (e.key === 'Escape') {
                  cancelRef.current = true;
                  setEditing(false);
                }
              }}
              style={styles.nameInput}
              aria-label="Stem name"
            />
          ) : (
            <span
              style={styles.name}
              title="Double-click to rename"
              onDoubleClick={startEdit}
            >
              {track.name}
            </span>
          )}
          {!editing && (
            <button
              onClick={startEdit}
              style={styles.iconBtn}
              title="Rename stem"
              aria-label={`Rename ${track.name}`}
            >
              ✎
            </button>
          )}
          <button
            onClick={onDelete}
            style={styles.iconBtn}
            title="Delete stem"
            aria-label={`Delete ${track.name}`}
          >
            ✕
          </button>
        </div>

        <div style={styles.controls}>
          <button
            onClick={onArm}
            style={{ ...styles.toggle, ...styles.arm, ...(armed ? styles.armOn : {}) }}
            title={armed ? 'Disarm' : 'Arm: record into this stem'}
            aria-pressed={armed}
            aria-label={`Arm ${track.name} for recording`}
          >
            ●
          </button>
          <button
            onClick={() => onMix({ muted: !mix.muted })}
            style={{ ...styles.toggle, ...(mix.muted ? styles.muteOn : {}) }}
            title="Mute"
            aria-pressed={mix.muted}
          >
            M
          </button>
          <button
            onClick={() => onMix({ soloed: !mix.soloed })}
            style={{ ...styles.toggle, ...(mix.soloed ? styles.soloOn : {}) }}
            title="Solo: hear only this track"
            aria-pressed={mix.soloed}
          >
            S
          </button>
          <button
            onClick={onMonitor}
            style={{ ...styles.toggle, ...styles.iconToggle, ...(monitored ? styles.monitorOn : {}) }}
            title={monitored ? 'Stop monitoring' : 'Monitor: hear your mic live while you play'}
            aria-pressed={!!monitored}
            aria-label={`Monitor ${track.name}`}
          >
            <EarIcon />
          </button>
          {isEmpty ? (
            <label style={styles.addAudio} title="Add an audio file to this stem">
              ＋ Add audio
              <input
                type="file"
                accept={AUDIO_ACCEPT}
                hidden
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) onAddAudio(file);
                  e.target.value = '';
                }}
              />
            </label>
          ) : (
            <input
              type="range"
              min={0}
              max={1}
              step={0.01}
              value={mix.volume}
              onChange={(e) => onMix({ volume: Number(e.target.value) })}
              style={{ ...styles.slider, accentColor: color }}
              aria-label={`Volume for ${track.name}`}
            />
          )}
        </div>
      </div>

      <div style={styles.lane}>
        {/* Loop recording: a take badge above the take, like GarageBand. Click it to
            pick any take from the list. */}
        {take && total > 0 && (
          <TakePicker
            take={take}
            color={color}
            trackName={track.name}
            left={`${(take.loopStart / total) * 100}%`}
            onSetTake={onSetTake}
          />
        )}
        <div style={take ? { marginTop: TAB_H } : undefined}>
        <Waveform
          peaks={info?.peaks}
          bufDuration={info?.duration || 0}
          clips={clips}
          layers={layers}
          total={total}
          segs={segs}
          color={color}
          dim={!audible}
          width={laneWidth}
          viewX={viewX}
          viewW={viewW}
          height={take ? laneH - TAB_H : laneH}
        />
        </div>
        {status && (
          <div style={{ ...styles.status, left: viewX, right: 'auto', width: viewW || '100%' }}>
            {status}
          </div>
        )}
        {selection && total > 0 && (
          <div
            style={{
              ...styles.selection,
              top: take ? TAB_H + 2 : 2,
              left: `${(selection.start / total) * 100}%`,
              width: `${((selection.end - selection.start) / total) * 100}%`,
            }}
          />
        )}
      </div>
    </div>
  );
}

const styles = {
  // Folder-style tab above a loop recording: rounded top, open bottom.
  takeBadge: {
    position: 'absolute',
    top: TAB_H - 22,
    height: 22,
    display: 'flex',
    alignItems: 'center',
    gap: 6,
    padding: '0 8px 0 3px',
    border: '1px solid rgba(255,255,255,0.22)',
    borderBottom: 'none',
    borderRadius: '7px 7px 0 0',
    background: '#262626',
    color: '#d0d0d0',
    fontFamily: DISPLAY_FONT,
    fontSize: '0.85rem',
    fontWeight: 600,
    cursor: 'pointer',
    zIndex: 2, // above the timeline's click layer, so it can be clicked
  },
  // The take number in a little chip of the stem's color.
  takeNum: {
    minWidth: 20,
    height: 16,
    padding: '0 4px',
    borderRadius: 4,
    color: '#000000',
    fontWeight: 700,
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
  },
  takeBadgeText: { color: '#bdbdbd' },
  takeCaret: { fontSize: '0.7rem', color: '#bdbdbd' },
  takeMenu: {
    position: 'fixed',
    zIndex: 10000,
    minWidth: 170,
    maxHeight: MENU_MAX_H,
    overflowY: 'auto',
    padding: 4,
    background: 'linear-gradient(180deg, #262626 0%, #1a1a1a 100%)',
    border: '1px solid rgba(255,255,255,0.15)',
    borderRadius: 8,
    boxShadow: '0 8px 24px rgba(0,0,0,0.5)',
    display: 'flex',
    flexDirection: 'column',
  },
  takeItem: {
    height: MENU_ITEM_H,
    flexShrink: 0,
    display: 'flex',
    alignItems: 'center',
    gap: 8,
    padding: '0 10px 0 6px',
    border: 'none',
    borderRadius: 5,
    background: 'transparent',
    color: '#f0f0f0',
    fontFamily: DISPLAY_FONT,
    fontSize: '0.95rem',
    fontWeight: 500,
    textAlign: 'left',
    cursor: 'pointer',
  },
  takeItemOn: { background: 'rgba(255,255,255,0.1)', fontWeight: 700 },
  takeCheck: { width: 14, fontWeight: 700 },
  takeLatest: { marginLeft: 'auto', color: '#8c8c8c', fontSize: '0.75rem' },
  // Grey rows inside the black stems panel.
  row: {
    display: 'flex',
    background: '#383838',
    border: '1px solid rgba(255,255,255,0.08)',
    borderRadius: 6,
    overflow: 'clip',
  },
  header: {
    width: HEADER_W,
    flexShrink: 0,
    padding: '0.6rem 0.8rem',
    display: 'flex',
    flexDirection: 'column',
    justifyContent: 'space-between',
    gap: '0.4rem',
    borderRight: '1px solid rgba(0,0,0,0.35)',
    position: 'sticky',
    left: 0,
    zIndex: 3,
    background: '#383838',
  },
  topLine: { display: 'flex', alignItems: 'center', gap: '0.3rem' },
  dot: { marginRight: 6 }, // the glossy color bubble before the name (see Bubble.jsx)
  name: {
    flex: 1,
    fontFamily: DISPLAY_FONT,
    fontWeight: 600,
    fontSize: '1.1rem',
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap',
    cursor: 'text',
  },
  nameInput: {
    flex: 1,
    minWidth: 0,
    background: '#0d0d0d',
    border: '1px solid #00b0ff',
    borderRadius: 6,
    color: '#fff',
    fontSize: '0.9rem',
    fontWeight: 500,
    padding: '0.15rem 0.4rem',
    outline: 'none',
  },
  iconBtn: {
    background: 'transparent',
    border: 'none',
    color: '#bdbdbd',
    fontSize: '0.95rem',
    cursor: 'pointer',
    padding: '0.1rem 0.35rem',
  },
  controls: { display: 'flex', alignItems: 'center', gap: '0.4rem' },
  toggle: {
    width: 28,
    height: 28,
    borderRadius: 4,
    border: '1px solid #5a5a5a',
    background: '#161616',
    color: '#f0f0f0',
    fontWeight: 700,
    fontSize: '0.8rem',
    cursor: 'pointer',
  },
  muteOn: { background: '#d4d4d4', borderColor: '#d4d4d4', color: '#0d0d0d' },
  soloOn: { background: '#00b0ff', borderColor: '#00b0ff', color: '#0d0d0d' },
  iconToggle: { display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 0 },
  monitorOn: { background: '#ffb347', borderColor: '#ffb347', color: '#0d0d0d' }, // orange: you're hearing the mic
  rowArmed: { borderColor: '#d64545' },
  arm: { color: '#d64545' },
  armOn: { background: '#d64545', borderColor: '#d64545', color: '#fff' },
  slider: { flex: 1, minWidth: 0, marginLeft: '0.3rem' },
  addAudio: {
    flex: 1,
    textAlign: 'center',
    background: '#161616',
    border: '1px dashed #00b0ff',
    color: '#f0f0f0',
    borderRadius: 4,
    padding: '0.3rem 0.4rem',
    fontSize: '0.78rem',
    whiteSpace: 'nowrap', // keep "+ Add audio" on one line next to the four buttons
    cursor: 'pointer',
  },
  lane: { flex: 1, minWidth: 0, position: 'relative', background: '#313131' }, // a shade darker than the header part
  selection: {
    position: 'absolute',
    top: 2,
    bottom: 2,
    // Amber, so the selected block stands out on every stem color (blue, green, pink…).
    background: 'rgba(255, 200, 87, 0.2)',
    border: '2px solid #ffc857',
    boxSizing: 'border-box',
    pointerEvents: 'none',
  },
  status: {
    position: 'absolute',
    inset: 0,
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    color: '#d0d0d0',
    fontSize: '0.85rem',
    pointerEvents: 'none',
  },
};
