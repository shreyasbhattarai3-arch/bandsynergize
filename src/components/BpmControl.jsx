import { useCallback, useEffect, useRef, useState } from 'react';
import { DISPLAY_FONT, LABEL_FONT } from '../lib/fonts';
import { glossyPill, glossyShine, glossyHover } from '../lib/glossy';

export const BPM_MIN = 40;
export const BPM_MAX = 240;
const clamp = (n) => Math.min(BPM_MAX, Math.max(BPM_MIN, Math.round(n)));

// Ways to change the tempo:
//  - type a number (applies as soon as it is in range, tidied up on Enter / blur)
//  - press and drag up / down (up = faster, hold Shift for fine control): anywhere
//    on the glossy header pill, or on the "BPM" label in the plain version
//  - mouse wheel / trackpad scroll while the number is focused
//  - Up / Down arrows (Shift = 10)
//  - click or press and hold − / + (repeats, then speeds up; only in the plain
//    version, the glossy header pill shows just "BPM" and the number)
export default function BpmControl({ bpm, onChange, framed = true }) {
  const [draft, setDraft] = useState(null); // text while typing, else null
  const [hover, setHover] = useState(false);
  const [focused, setFocused] = useState(false);
  const inputRef = useRef(null);
  const valueRef = useRef(bpm);
  valueRef.current = bpm;

  const set = useCallback((n) => onChange(clamp(n)), [onChange]);
  const nudge = useCallback((d) => set(valueRef.current + d), [set]);

  // ---- typing ----
  const onType = (e) => {
    const text = e.target.value.replace(/\D/g, '').slice(0, 3);
    setDraft(text);
    const n = parseInt(text, 10);
    if (n >= BPM_MIN && n <= BPM_MAX) onChange(n);
  };
  const finishTyping = () => {
    if (draft !== null) {
      const n = parseInt(draft, 10);
      if (!isNaN(n)) set(n);
      setDraft(null);
    }
  };
  const onKeyDown = (e) => {
    if (e.key === 'Enter') {
      e.preventDefault(); // commit the number without submitting a parent form
      finishTyping();
      e.target.blur();
    } else if (e.key === 'Escape') {
      setDraft(null);
      e.target.blur();
    } else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      e.preventDefault();
      setDraft(null);
      nudge((e.key === 'ArrowUp' ? 1 : -1) * (e.shiftKey ? 10 : 1));
    }
  };

  // ---- wheel / trackpad (only while focused, so page scrolling is untouched) ----
  useEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    let acc = 0;
    const onWheel = (e) => {
      if (document.activeElement !== el) return;
      e.preventDefault();
      acc += e.deltaY;
      const unit = 30;
      while (Math.abs(acc) >= unit) {
        const dir = acc < 0 ? 1 : -1;
        setDraft(null);
        nudge(dir * (e.shiftKey ? 10 : 1));
        acc += dir * unit;
      }
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [nudge]);

  // ---- drag up / down to scrub ----
  const scrub = useRef(null);
  const onScrubDown = (e) => {
    if (e.target === inputRef.current) return; // pressing on the number itself = typing, not dragging
    e.currentTarget.setPointerCapture(e.pointerId);
    scrub.current = { y: e.clientY, start: valueRef.current, moved: false };
    setDraft(null);
  };
  const onScrubMove = (e) => {
    if (!scrub.current) return;
    if (Math.abs(e.clientY - scrub.current.y) > 2) scrub.current.moved = true;
    const pxPerBpm = e.shiftKey ? 12 : 3;
    // Screen y grows downward, so moving up (smaller y) raises the tempo.
    set(scrub.current.start + (scrub.current.y - e.clientY) / pxPerBpm);
  };
  const justScrubbed = useRef(false); // a drag on the label shouldn't also count as a click
  const onScrubUp = () => {
    justScrubbed.current = !!scrub.current?.moved;
    scrub.current = null;
  };
  const scrubProps = {
    onPointerDown: onScrubDown,
    onPointerMove: onScrubMove,
    onPointerUp: onScrubUp,
    onPointerCancel: onScrubUp,
  };

  // Header pill: a click anywhere on it selects the number, ready to type.
  const onPillClick = (e) => {
    if (justScrubbed.current) {
      justScrubbed.current = false;
      return;
    }
    if (e.target !== inputRef.current) inputRef.current?.focus();
  };

  // ---- press and hold − / + ----
  const hold = useRef({ timer: null });
  const stopHold = useCallback(() => {
    clearTimeout(hold.current.timer);
    clearInterval(hold.current.timer);
    hold.current.timer = null;
  }, []);
  useEffect(() => stopHold, [stopHold]);
  const startHold = (dir) => (e) => {
    e.preventDefault();
    setDraft(null);
    nudge(dir);
    let ticks = 0;
    hold.current.timer = setTimeout(() => {
      hold.current.timer = setInterval(() => {
        ticks += 1;
        nudge(dir * (ticks > 15 ? 5 : 1));
      }, 70);
    }, 350);
  };
  const holdProps = (dir) => ({
    onPointerDown: startHold(dir),
    onPointerUp: stopHold,
    onPointerLeave: stopHold,
    onPointerCancel: stopHold,
    onKeyDown: (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        nudge(dir);
      }
    },
  });

  return (
    <div
      style={{
        ...styles.wrap,
        ...(framed ? styles.framed : styles.bare),
        ...(framed && (hover || focused) ? glossyHover : {}),
      }}
      onClick={framed ? onPillClick : undefined}
      {...(framed ? scrubProps : {})}
      title={framed ? 'Click to type, or drag up or down to change' : undefined}
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => setHover(false)}
    >
      {framed && <span aria-hidden="true" style={glossyShine} />}
      <span
        style={{ ...styles.label, ...(framed ? styles.labelFramed : {}) }}
        title="Drag up or down to change"
        {...(framed ? {} : scrubProps)}
      >
        BPM
      </span>
      {!framed && (
        <button type="button" style={styles.btn} {...holdProps(-1)} aria-label="Decrease BPM">
          −
        </button>
      )}
      <input
        ref={inputRef}
        type="text"
        inputMode="numeric"
        value={draft ?? String(bpm)}
        onChange={onType}
        onFocus={(e) => {
          e.target.select();
          setFocused(true);
        }}
        onBlur={() => {
          finishTyping();
          setFocused(false);
        }}
        onKeyDown={onKeyDown}
        className={framed ? 'bpm-pill-input' : undefined} // dark text highlight, see index.css
        style={{ ...styles.input, ...(framed ? styles.inputFramed : {}) }}
        aria-label="Beats per minute"
      />
      {!framed && (
        <button type="button" style={styles.btn} {...holdProps(1)} aria-label="Increase BPM">
          +
        </button>
      )}
    </div>
  );
}

const styles = {
  wrap: { display: 'flex', alignItems: 'center', gap: '0.5rem' },
  // Header version: a glossy blue pill.
  framed: {
    ...glossyPill,
    height: 44,
    padding: '0 1rem',
    gap: '0.6rem',
    cursor: 'ns-resize', // drag up / down anywhere on the pill; click to type
    touchAction: 'none',
  },
  bare: { gap: '0.6rem' },
  label: {
    fontSize: '0.85rem',
    color: '#a8a8a8',
    fontWeight: 500,
    cursor: 'ns-resize',
    userSelect: 'none',
    touchAction: 'none',
  },
  labelFramed: {
    position: 'relative', // sit above the shine
    color: '#000000',
    fontFamily: LABEL_FONT,
    fontSize: '0.85rem',
    fontWeight: 400,
    textTransform: 'uppercase',
    letterSpacing: 0,
  },
  btn: {
    background: '#1a1a1a',
    border: 'none',
    color: '#f0f0f0',
    width: 28,
    height: 28,
    borderRadius: 4,
    fontSize: '1.1rem',
    cursor: 'pointer',
    userSelect: 'none',
    touchAction: 'none',
  },
  input: {
    width: 52,
    background: 'transparent',
    border: 'none',
    color: '#fff',
    fontFamily: DISPLAY_FONT,
    fontSize: '1.25rem',
    fontWeight: 600,
    textAlign: 'center',
    outline: 'none',
  },
  inputFramed: {
    position: 'relative', // sit above the shine
    width: 32,
    color: '#000000',
    fontSize: '1rem',
    fontWeight: 700,
    textAlign: 'left',
  },
};
