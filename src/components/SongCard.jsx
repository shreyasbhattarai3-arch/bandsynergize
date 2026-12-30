import { useState } from 'react';
import { DISPLAY_FONT } from '../lib/fonts';

const TEXT_SIZE = '1.25rem'; // title and pills share one size on every row

export default function SongCard({ song, onClick }) {
  const [hover, setHover] = useState(false);
  const n = song.tracks.length;

  return (
    <div
      role="button"
      tabIndex={0}
      onClick={onClick}
      onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && onClick()}
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => setHover(false)}
      style={{ ...styles.row, ...(hover ? styles.rowHover : {}) }}
    >
      <h3 style={styles.title}>{song.title}</h3>
      <div style={styles.meta}>
        <span style={styles.pill}>{song.bpm} BPM</span>
        <span style={styles.pill}>{song.timeSig || '4/4'}</span>
        <span style={styles.pill}>
          {n} {n === 1 ? 'stem' : 'stems'}
        </span>
      </div>
    </div>
  );
}

const styles = {
  row: {
    background: '#000000',
    border: '2px solid #c9c9c9',
    borderRadius: 4,
    padding: '1rem',
    cursor: 'pointer',
    display: 'flex',
    flexDirection: 'column',
    gap: '1rem',
  },
  rowHover: { background: '#0f0f0f', borderColor: '#00b0ff' },
  title: {
    fontFamily: DISPLAY_FONT,
    fontSize: '2rem',
    fontWeight: 700,
    letterSpacing: '0.01em',
    lineHeight: 1.1,
    color: '#ffffff',
  },
  meta: { display: 'flex', flexWrap: 'wrap', gap: '0.8rem' },
  pill: {
    fontSize: TEXT_SIZE,
    fontWeight: 500,
    color: '#ffffff',
    padding: '0.2rem 1rem',
    borderRadius: 6,
    border: '1px solid #c9c9c9',
  },
};
