import { useEffect, useState } from 'react';
import { TIME_SIGS } from '../lib/timing';
import BpmControl from './BpmControl';

export const POP_W = 260;

// Small panel that opens under the ruler when you click a bar.
export default function TempoPopover({ bar, seg, hasChange, left, onApply, onRemove, onClose }) {
  const [bpm, setBpm] = useState(seg.bpm);
  const [sig, setSig] = useState(seg.timeSig);

  useEffect(() => {
    const onKey = (e) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const submit = (e) => {
    e.preventDefault();
    onApply(bpm, sig);
  };

  return (
    <form style={{ ...styles.pop, left }} onSubmit={submit}>
      <div style={styles.head}>
        <strong>Bar {bar + 1}</strong>
        <button type="button" style={styles.close} onClick={onClose} aria-label="Close">
          ✕
        </button>
      </div>
      <div style={styles.row}>
        <BpmControl bpm={bpm} onChange={setBpm} framed={false} />
      </div>
      <label style={styles.row}>
        Time signature
        <select value={sig} onChange={(e) => setSig(e.target.value)} style={styles.input}>
          {TIME_SIGS.map((s) => (
            <option key={s} value={s}>
              {s}
            </option>
          ))}
        </select>
      </label>
      <div style={styles.actions}>
        {hasChange && (
          <button type="button" style={styles.remove} onClick={onRemove}>
            Remove change
          </button>
        )}
        <button type="submit" style={styles.apply}>
          Apply
        </button>
      </div>
    </form>
  );
}

const styles = {
  pop: {
    position: 'absolute',
    top: 38,
    zIndex: 10,
    width: POP_W,
    background: '#0a0a0a',
    border: '1px solid #00b0ff',
    borderRadius: 6,
    padding: '0.8rem 1rem',
    display: 'flex',
    flexDirection: 'column',
    gap: '0.6rem',
  },
  head: { display: 'flex', justifyContent: 'space-between', alignItems: 'center' },
  close: { background: 'transparent', border: 'none', color: '#bdbdbd', cursor: 'pointer' },
  row: {
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: '0.6rem',
    color: '#f0f0f0',
    fontSize: '0.9rem',
  },
  input: {
    width: 90,
    background: '#0d0d0d',
    border: '1px solid #5a5a5a',
    borderRadius: 4,
    color: '#fff',
    padding: '0.3rem 0.5rem',
    textAlign: 'center',
  },
  actions: { display: 'flex', justifyContent: 'flex-end', gap: '0.5rem', marginTop: '0.2rem' },
  remove: {
    background: '#1a1a1a',
    border: '1px solid #5a5a5a',
    color: '#ffb3b3',
    padding: '0.4rem 0.9rem',
    borderRadius: 6,
    cursor: 'pointer',
    fontSize: '0.85rem',
  },
  apply: {
    background: '#00b0ff',
    border: 'none',
    color: '#0d0d0d',
    padding: '0.4rem 1.2rem',
    borderRadius: 6,
    fontWeight: 600,
    cursor: 'pointer',
    fontSize: '0.85rem',
  },
};
