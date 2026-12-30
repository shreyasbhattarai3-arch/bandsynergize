import { useState } from 'react';
import SongCard from './SongCard';
import BpmControl from './BpmControl';
import { TIME_SIGS } from '../lib/timing';
import { DISPLAY_FONT } from '../lib/fonts';

export default function HomePage({ songs, onSelectSong, onCreateSong }) {
  const [query, setQuery] = useState('');
  // Songs whose title contains what you typed (capitals don't matter).
  const q = query.trim().toLowerCase();
  const shown = q ? songs.filter((s) => (s.title || '').toLowerCase().includes(q)) : songs;

  return (
    <div>
      <div style={styles.grid}>
        <SearchBar value={query} onChange={setQuery} />
        <NewSongCard onCreate={onCreateSong} />
        {shown.map((song) => (
          <SongCard
            key={song.id}
            song={song}
            onClick={() => onSelectSong(song.id)}
          />
        ))}
        {q && shown.length === 0 && (
          <p style={styles.noMatch}>No songs match “{query.trim()}”.</p>
        )}
      </div>
    </div>
  );
}

function SearchIcon() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth="2.4" strokeLinecap="round" aria-hidden="true">
      <circle cx="11" cy="11" r="7" />
      <path d="m20 20-3.6-3.6" />
    </svg>
  );
}

// Rounded search field. Escape or the ✕ clears it.
function SearchBar({ value, onChange }) {
  const [focused, setFocused] = useState(false);
  return (
    <div style={styles.searchWrap}>
      <span style={{ ...styles.searchIcon, ...(focused ? { color: '#00b0ff' } : {}) }}>
        <SearchIcon />
      </span>
      <input
        type="text"
        role="searchbox"
        aria-label="Search songs"
        placeholder="Search songs"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => e.key === 'Escape' && onChange('')}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        style={{ ...styles.searchInput, ...(focused ? styles.searchInputFocus : {}) }}
      />
      {value && (
        <button
          type="button"
          onClick={() => onChange('')}
          style={styles.searchClear}
          aria-label="Clear search"
          title="Clear search"
        >
          ✕
        </button>
      )}
    </div>
  );
}

function NewSongCard({ onCreate }) {
  const [open, setOpen] = useState(false);
  const [hover, setHover] = useState(false);
  const [title, setTitle] = useState('');
  const [bpm, setBpm] = useState(120);
  const [timeSig, setTimeSig] = useState('4/4');

  const reset = () => {
    setOpen(false);
    setHover(false);
    setTitle('');
    setBpm(120);
    setTimeSig('4/4');
  };

  const submit = (e) => {
    e.preventDefault();
    onCreate(title, bpm, timeSig);
    reset();
  };

  if (!open) {
    return (
      <button 
        style={{ ...styles.newCard, ...(hover ? styles.newCardHover : {}) }}
        onClick={() => {
          setHover(false);
          setOpen(true);
        }}
        onMouseEnter={() => setHover(true)}
        onMouseLeave={() => setHover(false)}
      >
        <span style={styles.plus}>+</span>
        New song
      </button>
    );
  }

  return (
    <form style={styles.formCard} onSubmit={submit}>
      <input
        autoFocus
        value={title}
        onChange={(e) => setTitle(e.target.value)}
        placeholder="Song title"
        maxLength={80}
        style={styles.titleInput}
        aria-label="Song title"
      />
      <div style={styles.bpmRow}>
        <BpmControl bpm={bpm} onChange={setBpm} framed={false} />
      </div>
      <label style={styles.bpmRow}>
        Time signature
        <select
          value={timeSig}
          onChange={(e) => setTimeSig(e.target.value)}
          style={styles.select}
        >
          {TIME_SIGS.map((sig) => (
            <option key={sig} value={sig}>
              {sig}
            </option>
          ))}
        </select>
      </label>
      <div style={styles.formActions}>
        <button type="button" style={styles.cancelBtn} onClick={reset}>
          Cancel
        </button>
        <button type="submit" style={styles.createBtn}>
          Create song
        </button>
      </div>
    </form>
  );
}

const styles = {
  searchWrap: { position: 'relative', display: 'flex', alignItems: 'center' },
  searchIcon: {
    position: 'absolute',
    left: '1.1rem',
    display: 'flex',
    color: '#a8a8a8',
    pointerEvents: 'none',
    transition: 'color 0.15s ease',
  },
  // A dark, slightly sunken pill that matches the panels.
  searchInput: {
    width: '100%',
    height: 50,
    padding: '0 3rem 0 3.1rem',
    borderRadius: 999,
    background: 'linear-gradient(180deg, #161616 0%, #232323 100%)',
    border: '1px solid rgba(255,255,255,0.15)',
    boxShadow: 'inset 0 2px 5px rgba(0,0,0,0.55)',
    color: '#ffffff',
    fontFamily: DISPLAY_FONT,
    fontSize: '1.15rem',
    fontWeight: 500,
    letterSpacing: '0.01em',
    outline: 'none',
    transition: 'border-color 0.15s ease, box-shadow 0.15s ease',
  },
  // While typing: blue edge and a soft blue glow, like the glossy buttons.
  searchInputFocus: {
    borderColor: '#00b0ff',
    boxShadow: 'inset 0 2px 5px rgba(0,0,0,0.55), 0 0 14px rgba(79,173,250,0.45)',
  },
  searchClear: {
    position: 'absolute',
    right: '0.8rem',
    width: 30,
    height: 30,
    borderRadius: '50%',
    border: 'none',
    background: 'rgba(255,255,255,0.08)',
    color: '#d0d0d0',
    cursor: 'pointer',
    fontSize: '0.85rem',
  },
  noMatch: { color: '#d0d0d0', textAlign: 'center', padding: '1rem 0', fontSize: '1rem' },
  title: {
    fontSize: '1.6rem',
    fontWeight: 600,
    marginBottom: '1.5rem',
    display: 'flex',
    alignItems: 'center',
    gap: '0.7rem',
  },
  small: {
    fontSize: '0.9rem',
    fontWeight: 400,
    color: '#8c8c8c',
    marginLeft: '0.5rem',
  },
  grid: {
    display: 'flex',
    flexDirection: 'column',
    gap: '1.25rem',
  },
    newCard: {
    background: 'transparent',
    borderWidth: '2px',
    borderStyle: 'dashed',
    borderColor: '#e8e8e8',
    borderRadius: 6,
    padding: '1.8rem 1.5rem',
    minHeight: 108,
    color: '#ffffff',
    fontSize: '1rem',
    fontWeight: 500,
    cursor: 'pointer',
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    justifyContent: 'center',
    gap: '0.4rem',
  },
  newCardHover: {
    background: '#0f0f0f',
    borderColor: '#00b0ff',
  },
  plus: { fontSize: '1.8rem', lineHeight: 1, color: '#00b0ff' },
  formCard: {
    background: '#0a0a0a',
    border: '1px solid #00b0ff',
    borderRadius: 6,
    padding: '1.2rem 1.5rem',
    display: 'flex',
    flexDirection: 'column',
    gap: '0.8rem',
  },
  titleInput: {
    background: '#0d0d0d',
    border: '1px solid #5a5a5a',
    borderRadius: 6,
    color: '#fff',
    fontFamily: DISPLAY_FONT,
    fontSize: '1.5rem',
    fontWeight: 700,
    padding: '0.5rem 0.8rem',
    outline: 'none',
  },
  bpmRow: {
    display: 'flex',
    alignItems: 'center',
    gap: '0.6rem',
    color: '#a8a8a8',
    fontSize: '0.9rem',
  },
  bpmInput: {
    width: 70,
    background: '#0d0d0d',
    border: '1px solid #5a5a5a',
    borderRadius: 4,
    color: '#fff',
    padding: '0.35rem 0.5rem',
    textAlign: 'center',
  },
  select: {
    background: '#0d0d0d',
    border: '1px solid #5a5a5a',
    borderRadius: 4,
    color: '#fff',
    padding: '0.35rem 0.5rem',
  },
  formActions: { display: 'flex', gap: '0.6rem', justifyContent: 'flex-end' },
  cancelBtn: {
    background: '#1a1a1a',
    border: '1px solid #5a5a5a',
    color: '#f0f0f0',
    padding: '0.5rem 1rem',
    borderRadius: 6,
    cursor: 'pointer',
  },
  createBtn: {
    background: '#00b0ff',
    border: 'none',
    color: '#0d0d0d',
    padding: '0.5rem 1.2rem',
    borderRadius: 6,
    fontWeight: 600,
    cursor: 'pointer',
  },
};