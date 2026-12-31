// Time signatures. BPM counts quarter notes; the beat in x/8 time is an eighth.
export const TIME_SIGS = ['2/4', '3/4', '4/4', '5/4', '6/8', '7/8', '12/8'];

export function timing(bpm, sig = '4/4') {
  const [beats, unit] = String(sig).split('/').map(Number);
  const b = beats || 4;
  const u = unit || 4;
  const beatSec = (60 / bpm) * (4 / u);
  return { beats: b, unit: u, beatSec, barSec: beatSec * b };
}

// ---- Tempo map -------------------------------------------------------------
// The song starts at (bpm, timeSig); `changes` = [{ bar, bpm, timeSig }] switch
// tempo / meter from that bar (0-based) onward. Audio always stays at fixed
// positions in seconds; only the grid, metronome and loop bars follow the map.
//
// A map is an array of segments:
//   { bpm, timeSig, beats, beatSec, barSec, startBar, endBar, startSec }

export function buildMap(bpm, timeSig = '4/4', changes = []) {
  const marks = [{ bar: 0, bpm, timeSig }];
  [...changes]
    .filter((c) => c.bar > 0)
    .sort((a, b) => a.bar - b.bar)
    .forEach((c) => {
      if (marks[marks.length - 1].bar === c.bar) marks[marks.length - 1] = c;
      else marks.push(c);
    });

  const segs = [];
  let startSec = 0;
  marks.forEach((m, i) => {
    const t = timing(m.bpm, m.timeSig);
    const endBar = i + 1 < marks.length ? marks[i + 1].bar : Infinity;
    segs.push({ ...t, bpm: m.bpm, timeSig: m.timeSig, startBar: m.bar, endBar, startSec });
    if (endBar !== Infinity) startSec += (endBar - m.bar) * t.barSec;
  });
  return segs;
}

export function segAtBar(segs, bar) {
  for (let i = segs.length - 1; i >= 0; i--) if (bar >= segs[i].startBar) return segs[i];
  return segs[0];
}

export function segAtSec(segs, sec) {
  for (let i = segs.length - 1; i >= 0; i--) if (sec >= segs[i].startSec - 1e-9) return segs[i];
  return segs[0];
}

export function barToSec(segs, bar) {
  const s = segAtBar(segs, bar);
  return s.startSec + (bar - s.startBar) * s.barSec;
}

export function secToBar(segs, sec) {
  const s = segAtSec(segs, sec);
  return s.startBar + (sec - s.startSec) / s.barSec;
}

// First beat at or after `sec`. Returns { time, accent } (accent = bar downbeat).
export function beatAfter(segs, sec) {
  const s = segAtSec(segs, Math.max(0, sec));
  const next =
    s.endBar === Infinity ? Infinity : s.startSec + (s.endBar - s.startBar) * s.barSec;
  const k = Math.max(0, Math.ceil((sec - s.startSec) / s.beatSec - 1e-6));
  const time = s.startSec + k * s.beatSec;
  if (time >= next - 1e-6) return { time: next, accent: true };
  return { time, accent: k % s.beats === 0 };
}

// Drawing helpers: skip bars so labels / lines stay >= 56px apart.
export function gridStep(segs, total, width) {
  const minBar = Math.min(...segs.map((s) => s.barSec));
  let step = 1;
  while (total > 0 && ((minBar * step) / total) * width < 56) step *= 2;
  return step;
}

// Calls cb(bar, sec, segment, isSegmentStart) for every bar line up to `total`.
export function forEachBar(segs, total, cb) {
  segs.forEach((s) => {
    for (let b = s.startBar; b < s.endBar; b++) {
      const sec = s.startSec + (b - s.startBar) * s.barSec;
      if (sec > total + 1e-6) return;
      cb(b, sec, s, b === s.startBar);
    }
  });
}

// The grid line drawn nearest to `sec`: beat lines when they're shown (zoomed in
// enough), otherwise the bar lines that are shown, plus tempo / meter changes.
export function nearestLine(segs, total, width, sec) {
  if (!(total > 0) || !width) return null;
  const step = gridStep(segs, total, width);
  const s = segAtSec(segs, Math.max(0, sec));
  const cands = [s.startSec];
  if (s.endBar !== Infinity) cands.push(s.startSec + (s.endBar - s.startBar) * s.barSec);
  if (step === 1 && (s.beatSec / total) * width >= 14) {
    const k = Math.floor((sec - s.startSec) / s.beatSec);
    cands.push(s.startSec + k * s.beatSec, s.startSec + (k + 1) * s.beatSec);
  } else {
    const b = Math.floor(secToBar(segs, sec) / step) * step;
    cands.push(barToSec(segs, b), barToSec(segs, b + step));
  }
  let best = null;
  cands.forEach((c) => {
    if (c < 0 || c > total + 1e-6) return;
    if (best == null || Math.abs(c - sec) < Math.abs(best - sec)) best = c;
  });
  return best;
}
