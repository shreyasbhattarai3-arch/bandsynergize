import { memo, useCallback, useEffect, useRef, useState } from 'react';
import { forEachBar, gridStep } from '../lib/timing';

// Measures an element's width. Use as: const [setEl, width] = useElementWidth();
export function useElementWidth() {
  const [el, setEl] = useState(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    if (!el) return;
    const ro = new ResizeObserver(([entry]) =>
      setWidth(Math.floor(entry.contentRect.width))
    );
    ro.observe(el);
    setWidth(Math.floor(el.getBoundingClientRect().width));
    return () => ro.disconnect();
  }, [el]);
  return [setEl, width];
}

function setupCanvas(canvas, width, height) {
  const dpr = window.devicePixelRatio || 1;
  canvas.width = width * dpr;
  canvas.height = height * dpr;
  const g = canvas.getContext('2d');
  g.scale(dpr, dpr);
  g.clearRect(0, 0, width, height);
  return g;
}

// Draws the tempo-map grid, plus the clips ("blocks") of a decoded audio file
// (bufDuration seconds long). `width` is the full timeline width in pixels; only
// the visible slice [viewX, viewX + viewW) is actually drawn, so zooming in
// never needs a huge canvas. A clip with `src` draws from `layers[src]`
// ({ peaks, duration }) instead: a take recorded over the track's own audio.
export const Waveform = memo(function Waveform({
  peaks,
  clips,
  layers,
  bufDuration = 0,
  srcStart = 0,
  srcLen = 0,
  offset = 0,
  total,
  segs,
  color,
  dim,
  width,
  height,
  viewX = 0,
  viewW,
}) {
  const ref = useRef(null);
  const vw = Math.max(1, Math.min(viewW ?? width, width));

  useEffect(() => {
    const canvas = ref.current;
    if (!canvas || !width) return;
    const g = setupCanvas(canvas, vw, height);
    const X = (sec) => (sec / total) * width - viewX;

    // Grid (follows tempo / time-signature changes)
    if (total > 0 && segs) {
      const step = gridStep(segs, total, width);
      forEachBar(segs, total, (b, sec, s, isStart) => {
        const x = X(sec);
        if (step === 1 && (s.beatSec / total) * width >= 14) {
          g.fillStyle = '#2a2a2a'; // beat lines: a little darker than the grey lane
          for (let k = 1; k < s.beats; k++) {
            g.fillRect(X(sec + k * s.beatSec), 0, 1, height);
          }
        }
        if (isStart && b > 0) {
          g.fillStyle = '#00b0ff'; // tempo / meter change
          g.fillRect(x, 0, 2, height);
        } else if (b % step === 0) {
          g.fillStyle = '#1c1c1c'; // bar lines: darker, so they stand out from the beats
          g.fillRect(x, 0, 1, height);
        }
      });
    }

    // Waveform: one or more clips of the decoded audio
    const list = clips ?? (srcLen > 0 ? [{ srcStart, srcLen, placeAt: offset }] : []);
    const audioOf = (clip) =>
      clip.src ? layers?.[clip.src] : { peaks, duration: bufDuration };
    if (total > 0 && list.some((clip) => audioOf(clip)?.peaks)) {
      const mid = height / 2;
      // Block background + outline, like clips in a DAW
      list.forEach((clip) => {
        const bx = Math.round(X(clip.placeAt));
        const bw = Math.max(2, Math.round((clip.srcLen / total) * width));
        if (bx > vw || bx + bw < 0) return;
        g.globalAlpha = dim ? 0.05 : 0.14;
        g.fillStyle = color;
        g.fillRect(bx, 2, bw, height - 4);
        g.globalAlpha = dim ? 0.25 : 0.8;
        g.strokeStyle = color;
        g.lineWidth = 1;
        g.strokeRect(bx + 0.5, 2.5, bw - 1, height - 5);
      });
      g.fillStyle = color;
      g.globalAlpha = dim ? 0.22 : 0.9;
      list.forEach((clip) => {
        const audio = audioOf(clip);
        if (!audio?.peaks || !(audio.duration > 0)) return;
        const { peaks: pk, duration: dur } = audio;
        const n = pk.length;
        const startX = X(clip.placeAt);
        const wPx = Math.max(1, (clip.srcLen / total) * width);
        const x0 = Math.max(0, Math.floor(startX));
        const x1 = Math.min(vw, Math.ceil(startX + wPx));
        for (let x = x0; x < x1; x++) {
          const u0 = Math.max(0, (x - startX) / wPx);
          const u1 = Math.min(1, (x + 1 - startX) / wPx);
          const a = (clip.srcStart + u0 * clip.srcLen) / dur;
          const b = (clip.srcStart + u1 * clip.srcLen) / dur;
          const i0 = Math.floor(a * n);
          const i1 = Math.max(i0 + 1, Math.floor(b * n));
          let m = 0;
          for (let i = i0; i < i1 && i < n; i++) if (pk[i] > m) m = pk[i];
          const h = Math.max(1, m * (height - 10));
          g.fillRect(x, mid - h / 2, 1, h);
        }
      });
      g.globalAlpha = 1;
    }
  }, [peaks, clips, layers, bufDuration, srcStart, srcLen, offset, total, segs, color, dim, width, height, viewX, vw]);

  return (
    <div style={{ position: 'relative', width, height }}>
      <canvas
        ref={ref}
        style={{ position: 'absolute', left: viewX, top: 0, width: vw, height, display: 'block' }}
      />
    </div>
  );
});

const FONT = 'system-ui, sans-serif';

export function Ruler({ segs, total, width, height = 26, viewX = 0, viewW }) {
  const ref = useRef(null);
  const vw = Math.max(1, Math.min(viewW ?? width, width));

  const draw = useCallback(() => {
    const canvas = ref.current;
    if (!canvas || !width) return;
    const g = setupCanvas(canvas, vw, height);
    if (total <= 0) return;
    const step = gridStep(segs, total, width);
    g.textBaseline = 'middle';
    forEachBar(segs, total, (b, sec, s, isStart) => {
      const marker = isStart && b > 0;
      if (!marker && b % step !== 0) return;
      const x = (sec / total) * width - viewX;
      if (x < -80 || x > vw + 2) return;
      if (marker) {
        g.fillStyle = '#00b0ff';
        g.fillRect(x, 0, 2, height);
      } else {
        g.fillStyle = '#9a9a9a'; // bar tick, light enough for the grey background
        g.fillRect(x, height - 8, 1, 8);
      }
      g.font = `11px ${FONT}`;
      g.fillStyle = marker ? '#00b0ff' : '#d0d0d0'; // bar numbers
      g.fillText(String(b + 1), x + 5, 9);
      if (marker) {
        g.font = `10px ${FONT}`;
        g.fillStyle = '#00b0ff';
        g.fillText(`${s.bpm} · ${s.timeSig}`, x + 5, 20);
      }
    });
  }, [segs, total, width, height, viewX, vw]);

  useEffect(draw, [draw]);
  return (
    <div style={{ position: 'relative', width, height }}>
      <canvas
        ref={ref}
        style={{ position: 'absolute', left: viewX, top: 0, width: vw, height, display: 'block' }}
      />
    </div>
  );
}

export default Waveform;
