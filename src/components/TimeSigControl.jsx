import { useState } from 'react';
import { TIME_SIGS } from '../lib/timing';
import { DISPLAY_FONT, LABEL_FONT } from '../lib/fonts';
import { glossyPill, glossyShine, glossyHover } from '../lib/glossy';

// Glossy "TIME 4/4" pill. The real dropdown is stretched invisibly over the
// whole pill, so a click anywhere on it opens the list; what you see is just
// the label and the current value drawn underneath.
export default function TimeSigControl({ value, onChange }) {
  const [hover, setHover] = useState(false);
  const [focused, setFocused] = useState(false);
  return (
    <div
      style={{ ...styles.wrap, ...(hover || focused ? glossyHover : {}) }}
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => setHover(false)}
    >
      <span aria-hidden="true" style={glossyShine} />
      <span aria-hidden="true" style={styles.label}>
        Time
      </span>
      <span aria-hidden="true" style={styles.value}>
        {value}
      </span>
      <select
        aria-label="Time signature"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        style={styles.select}
      >
        {TIME_SIGS.map((s) => (
          <option key={s} value={s}>
            {s}
          </option>
        ))}
      </select>
    </div>
  );
}

const styles = {
  // A glossy blue pill, like the BPM control next to it.
  wrap: {
    ...glossyPill,
    display: 'flex',
    alignItems: 'center',
    gap: '0.5rem',
    height: 44,
    padding: '0 1rem',
    cursor: 'pointer',
  },
  label: {
    position: 'relative', // sit above the shine
    color: '#000000',
    fontFamily: LABEL_FONT,
    fontSize: '0.85rem',
    fontWeight: 400,
    textTransform: 'uppercase',
  },
  value: {
    position: 'relative', // sit above the shine
    color: '#000000',
    fontFamily: DISPLAY_FONT,
    fontSize: '1rem',
    fontWeight: 700,
  },
  // The real dropdown: covers the whole pill but is invisible.
  select: {
    position: 'absolute',
    inset: 0,
    width: '100%',
    height: '100%',
    opacity: 0,
    cursor: 'pointer',
    appearance: 'none',
    WebkitAppearance: 'none',
    border: 'none',
    fontSize: 16,
  },
};
