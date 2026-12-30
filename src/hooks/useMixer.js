import { useState, useRef, useEffect, useCallback, useMemo } from 'react';
import { getSegments, durationsOf } from '../lib/tracks';
import { segAtSec, beatAfter } from '../lib/timing';
import { audioConstraints, CAN_PICK_OUTPUT } from '../lib/audioDevices';

const PEAK_BUCKETS = 16000;
const DEFAULT_MIX = { volume: 1, muted: false, soloed: false };

// Downsample an AudioBuffer to a fixed number of peak values for drawing.
function computePeaks(buffer) {
  const n = Math.min(PEAK_BUCKETS, buffer.length);
  const peaks = new Float32Array(n);
  const size = buffer.length / n;
  for (let c = 0; c < buffer.numberOfChannels; c++) {
    const data = buffer.getChannelData(c);
    for (let i = 0; i < n; i++) {
      const end = Math.floor((i + 1) * size);
      let max = peaks[i];
      for (let j = Math.floor(i * size); j < end; j++) {
        const v = Math.abs(data[j]);
        if (v > max) max = v;
      }
      peaks[i] = max;
    }
  }
  return peaks;
}

// Linear transport time -> song position, wrapping inside the loop region.
function wrap(u, lp) {
  if (lp && u >= lp.end) return lp.start + ((u - lp.start) % (lp.end - lp.start));
  return u;
}

// Next metronome click at or after unwrapped transport time `u`, following the
// tempo map and the loop (loops start on a bar line, so the restart is a downbeat).
function nextClick(u, segs, lp) {
  if (!lp || u < lp.end) {
    const b = beatAfter(segs, u);
    if (lp && b.time >= lp.end - 1e-6) return { u: lp.end, accent: true };
    return { u: b.time, accent: b.accent };
  }
  const L = lp.end - lp.start;
  const passU = lp.start + Math.floor((u - lp.start) / L) * L;
  const b = beatAfter(segs, lp.start + (u - passU));
  if (b.time >= lp.end - 1e-6) return { u: passU + L, accent: true };
  return { u: passU + (b.time - lp.start), accent: b.accent };
}

// Decodes every track, plays them in sync through Web Audio (optionally
// looping a region), runs the metronome and count-in on the same clock,
// and keeps volume / mute / solo.
// `minDuration` keeps the transport running for at least that many seconds, so an
// empty song can still play (playhead + metronome) across its grid.
export function useMixer(
  tracks,
  { map, metronome = false, loop = null, outputId = '', minDuration = 0, sampleRate = 0 } = {}
) {
  const ctxRef = useRef(null);
  const masterRef = useRef(null);
  const audioRef = useRef(new Map()); // track / layer id -> { url, ctx, buffer? }
  const nodesRef = useRef(new Set()); // { id, source, gain } for scheduled audio
  const tracksRef = useRef([]);
  const rafRef = useRef(0);
  const playingRef = useRef(false);
  const freeRunRef = useRef(false); // true while recording: don't stop at the end
  const startedAtRef = useRef(0); // ctx time at which (unwrapped) position was 0
  const offsetRef = useRef(0); // position while stopped/paused
  const durationRef = useRef(0);
  const gainOfRef = useRef(() => 1);
  const mapRef = useRef(map); // tempo map (see lib/timing.js)
  const outputIdRef = useRef('');
  const sampleRateRef = useRef(0); // 0 = the device's own rate
  const monitorRef = useRef(null); // { stream, source, gain } while monitoring
  const monitorTokenRef = useRef(0);
  const skipIdRef = useRef(null); // track that is being recorded over: don't play it
  const loopOptRef = useRef(loop);
  const activeLoopRef = useRef(null); // loop snapshot used by current playback
  const nextPassRef = useRef(1);
  const lastClickRef = useRef(-Infinity); // unwrapped time of the last queued click
  const countRef = useRef(null);

  const [loaded, setLoaded] = useState({}); // track / layer id -> { peaks, duration } | { failed }
  const [mix, setMix] = useState({}); // trackId -> { volume, muted, soloed }
  const [playing, setPlaying] = useState(false);
  const [counting, setCounting] = useState(false);
  const [outputError, setOutputError] = useState(null);
  const [time, setTime] = useState(0);
  const [ctxGen, setCtxGen] = useState(0); // bumped when the audio context is rebuilt

  mapRef.current = map;
  outputIdRef.current = outputId || '';
  sampleRateRef.current = sampleRate || 0;
  loopOptRef.current = loop;
  tracksRef.current = tracks;

  // Song length = where the last track (or chosen take) ends, but never less
  // than minDuration.
  const duration = useMemo(
    () =>
      Math.max(
        minDuration,
        ...tracks.map((t) =>
          Math.max(
            0,
            ...getSegments(t, durationsOf(t, loaded)).map((seg) => seg.placeAt + seg.srcLen)
          )
        )
      ),
    [tracks, loaded, minDuration]
  );
  durationRef.current = duration;

  // ---- mix state -------------------------------------------------------
  const anySolo = tracks.some((t) => mix[t.id]?.soloed);
  const mixOf = (id) => ({ ...DEFAULT_MIX, ...mix[id] });
  const audibleOf = (id) => (anySolo ? mixOf(id).soloed : !mixOf(id).muted);
  gainOfRef.current = (id) => (audibleOf(id) ? mixOf(id).volume : 0);

  const setTrackMix = useCallback((id, patch) => {
    setMix((prev) => ({ ...prev, [id]: { ...DEFAULT_MIX, ...prev[id], ...patch } }));
  }, []);

  // Apply mute/solo/volume changes to live gain nodes (short ramp avoids clicks).
  useEffect(() => {
    const ctx = ctxRef.current;
    if (!ctx) return;
    nodesRef.current.forEach(({ id, gain }) =>
      gain.gain.setTargetAtTime(gainOfRef.current(id), ctx.currentTime, 0.015)
    );
  }, [mix, tracks]);

  // ---- audio context ---------------------------------------------------
  const getCtx = useCallback(() => {
    if (!ctxRef.current) {
      const AC = window.AudioContext || window.webkitAudioContext;
      // 'interactive' asks for the smallest buffer the device can manage (least delay).
      const opts = { latencyHint: 'interactive' };
      if (sampleRateRef.current) opts.sampleRate = sampleRateRef.current;
      let ctx;
      try {
        ctx = new AC(opts);
      } catch {
        ctx = new AC(); // this browser / device doesn't support that rate
      }
      const master = ctx.createGain();
      master.gain.value = 0.9; // headroom when several tracks sum together
      master.connect(ctx.destination);
      ctxRef.current = ctx;
      masterRef.current = master;
      if (outputIdRef.current && typeof ctx.setSinkId === 'function') {
        ctx.setSinkId(outputIdRef.current).catch(() => setOutputError('Could not use that output device.'));
      }
    }
    return ctxRef.current;
  }, []);

  // Call from a click handler so browsers allow audio to start.
  const prime = useCallback(async () => {
    const ctx = getCtx();
    if (ctx.state === 'suspended') await ctx.resume();
  }, [getCtx]);

  const now = useCallback(() => getCtx().currentTime, [getCtx]);

  // The audio context's sample rate and how much delay the output adds (seconds):
  // baseLatency is the browser's own buffer, outputLatency the trip to the speakers.
  // Decoded audio for a track or layer id (used by Export).
  const bufferOf = useCallback((id) => audioRef.current.get(id)?.buffer, []);

  const getAudioInfo = useCallback(() => {
    const ctx = getCtx();
    return { sampleRate: ctx.sampleRate, output: (ctx.baseLatency || 0) + (ctx.outputLatency || 0) };
  }, [getCtx]);

  // Switch the output device (Chrome / Edge).
  useEffect(() => {
    setOutputError(null);
    const ctx = ctxRef.current;
    if (!ctx || typeof ctx.setSinkId !== 'function') return;
    ctx.setSinkId(outputId || '').catch(() => setOutputError('Could not switch to that output device.'));
  }, [outputId]);

  // ---- input monitoring: hear the mic live through the output ------------
  const stopMonitor = useCallback(() => {
    monitorTokenRef.current += 1;
    const m = monitorRef.current;
    if (!m) return;
    m.source.disconnect();
    m.gain.disconnect();
    m.stream.getTracks().forEach((t) => t.stop());
    monitorRef.current = null;
  }, []);

  const startMonitor = useCallback(
    async (deviceId, rate = 0) => {
      stopMonitor();
      const token = monitorTokenRef.current;
      const ctx = getCtx();
      if (ctx.state === 'suspended') await ctx.resume();
      const stream = await navigator.mediaDevices.getUserMedia(audioConstraints(deviceId, rate));
      if (token !== monitorTokenRef.current) {
        // Monitoring was switched off while we waited for the mic.
        stream.getTracks().forEach((t) => t.stop());
        return;
      }
      const source = ctx.createMediaStreamSource(stream);
      const gain = ctx.createGain();
      source.connect(gain).connect(masterRef.current);
      monitorRef.current = { stream, source, gain };
    },
    [getCtx, stopMonitor]
  );

  const setSkipTrack = useCallback((id) => {
    skipIdRef.current = id;
  }, []);

  // ---- decoding --------------------------------------------------------
  // Every audio file to decode: each track's own audio plus its layers.
  useEffect(() => {
    const sources = tracks.flatMap((t) => [
      { id: t.id, url: t.audioUrl, name: t.name },
      ...(t.layers || []).map((l) => ({ id: l.id, url: l.audioUrl, name: t.name })),
    ]);
    const ids = new Set(sources.map((src) => src.id));
    for (const id of audioRef.current.keys()) {
      if (ids.has(id)) continue;
      audioRef.current.delete(id);
      nodesRef.current.forEach((n) => {
        if (n.src !== id) return;
        try {
          n.source.stop();
        } catch {
          /* already stopped */
        }
        nodesRef.current.delete(n);
      });
    }

    sources.forEach((t) => {
      if (!t.url) return;
      const current = audioRef.current.get(t.id);
      if (current && current.url === t.url) return;

      const ctx = getCtx();
      audioRef.current.set(t.id, { url: t.url, ctx });
      const stillWanted = () => {
        const e = audioRef.current.get(t.id);
        return e && e.url === t.url && e.ctx === ctx;
      };

      fetch(t.url)
        .then((r) => r.arrayBuffer())
        .then((ab) => ctx.decodeAudioData(ab))
        .then((buffer) => {
          if (!stillWanted()) return;
          audioRef.current.set(t.id, { url: t.url, ctx, buffer });
          setLoaded((prev) => ({
            ...prev,
            [t.id]: { peaks: computePeaks(buffer), duration: buffer.duration },
          }));
        })
        .catch((err) => {
          if (!stillWanted()) return;
          console.error('Could not decode', t.name, err);
          setLoaded((prev) => ({ ...prev, [t.id]: { failed: true } }));
        });
    });
  }, [tracks, getCtx, ctxGen]);

  // ---- metronome -------------------------------------------------------
  const click = useCallback((when, accent) => {
    const ctx = ctxRef.current;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = 'square';
    osc.frequency.value = accent ? 1600 : 1100;
    g.gain.setValueAtTime(0.0001, when);
    g.gain.exponentialRampToValueAtTime(accent ? 0.35 : 0.22, when + 0.002);
    g.gain.exponentialRampToValueAtTime(0.0001, when + 0.05);
    osc.connect(g).connect(masterRef.current);
    osc.start(when);
    osc.stop(when + 0.06);
    return osc;
  }, []);

  // Look-ahead scheduler: every 25ms, queue the clicks due in the next 120ms.
  useEffect(() => {
    const ctx = ctxRef.current;
    if (!playing || !metronome || !ctx) return;
    lastClickRef.current = Math.max(
      lastClickRef.current,
      ctx.currentTime - startedAtRef.current
    );
    const id = setInterval(() => {
      const t = ctx.currentTime - startedAtRef.current;
      let from = Math.max(lastClickRef.current + 1e-4, t - 0.01);
      for (let guard = 0; guard < 64; guard++) {
        const c = nextClick(from, mapRef.current, activeLoopRef.current);
        if (c.u > t + 0.12) break;
        click(startedAtRef.current + c.u, c.accent);
        lastClickRef.current = c.u;
        from = c.u + 1e-4;
      }
    }, 25);
    return () => clearInterval(id);
  }, [playing, metronome, click]);

  // One bar of clicks before recording. Resolves ~150ms BEFORE the downbeat
  // with the exact audio-clock time of the downbeat, or null if cancelled.
  const countIn = useCallback(
    async (pos = 0) => {
      // One bar at the tempo / meter that applies at the song position being recorded.
      const { beats, beatSec: beat } = segAtSec(mapRef.current, pos);
      const ctx = getCtx();
      if (ctx.state === 'suspended') await ctx.resume();
      const t0 = ctx.currentTime + 0.1;
      const oscs = [];
      for (let i = 0; i < beats; i++) oscs.push(click(t0 + i * beat, i === 0));
      const at = t0 + beats * beat;
      setCounting(true);
      return new Promise((resolve) => {
        const timer = setTimeout(() => {
          countRef.current = null;
          setCounting(false);
          resolve(at);
        }, Math.max(0, (at - 0.15 - ctx.currentTime) * 1000));
        countRef.current = { timer, oscs, resolve };
      });
    },
    [click, getCtx]
  );

  const cancelCountIn = useCallback(() => {
    const c = countRef.current;
    if (!c) return;
    clearTimeout(c.timer);
    c.oscs.forEach((o) => {
      try {
        o.stop();
      } catch {
        /* already stopped */
      }
    });
    countRef.current = null;
    setCounting(false);
    c.resolve(null);
  }, []);

  // ---- transport -------------------------------------------------------
  const stopNodes = useCallback(() => {
    nodesRef.current.forEach(({ source }) => {
      source.onended = null;
      try {
        source.stop();
      } catch {
        /* already stopped */
      }
      source.disconnect();
    });
    nodesRef.current.clear();
  }, []);

  // Schedule every track's audio for song range [fromPos, toPos), where
  // position `fromPos` plays at audio-clock time `when`.
  const scheduleRange = useCallback((ctx, fromPos, toPos, when) => {
    tracksRef.current.forEach((track) => {
      if (track.id === skipIdRef.current) return;
      const bufOf = (src) => audioRef.current.get(src || track.id)?.buffer;
      getSegments(track, (src) => bufOf(src)?.duration).forEach((seg) => {
        const buffer = bufOf(seg.src);
        if (!buffer) return;
        const from = Math.max(fromPos, seg.placeAt);
        const to = Math.min(toPos, seg.placeAt + seg.srcLen);
        if (to <= from) return;

        const source = ctx.createBufferSource();
        source.buffer = buffer;
        const gain = ctx.createGain();
        gain.gain.value = gainOfRef.current(track.id);
        source.connect(gain).connect(masterRef.current);
        source.start(when + (from - fromPos), seg.srcStart + (from - seg.placeAt), to - from);
        const node = { id: track.id, src: seg.src || track.id, source, gain };
        nodesRef.current.add(node);
        source.onended = () => nodesRef.current.delete(node);
      });
    });
  }, []);

  const halt = useCallback(
    (position) => {
      cancelAnimationFrame(rafRef.current);
      stopNodes();
      playingRef.current = false;
      freeRunRef.current = false;
      activeLoopRef.current = null;
      setPlaying(false);
      offsetRef.current = position;
      setTime(position);
    },
    [stopNodes]
  );

  const tick = useCallback(() => {
    const loopFrame = () => {
      const ctx = ctxRef.current;
      if (!ctx || !playingRef.current) return;
      const t = ctx.currentTime - startedAtRef.current;
      const lp = activeLoopRef.current;
      if (!freeRunRef.current && !lp && t >= durationRef.current) {
        halt(0);
        return;
      }
      setTime(Math.max(0, wrap(t, lp)));
      rafRef.current = requestAnimationFrame(loopFrame);
    };
    cancelAnimationFrame(rafRef.current);
    rafRef.current = requestAnimationFrame(loopFrame);
  }, [halt]);

  // Queue each upcoming loop pass slightly ahead of time, on the audio clock,
  // so the repeat is seamless.
  useEffect(() => {
    const ctx = ctxRef.current;
    if (!playing || !ctx) return;
    const id = setInterval(() => {
      const lp = activeLoopRef.current;
      if (!lp) return;
      const L = lp.end - lp.start;
      for (;;) {
        const n = nextPassRef.current;
        const passAt = startedAtRef.current + lp.start + n * L;
        if (passAt > ctx.currentTime + 0.25) break;
        scheduleRange(ctx, lp.start, lp.end, passAt);
        nextPassRef.current = n + 1;
      }
    }, 25);
    return () => clearInterval(id);
  }, [playing, scheduleRange]);

  // Starts playback at song position `offset`.
  //   at:      exact audio-clock time to start (default: 50ms from now)
  //   freeRun: keep running past the end of the last track (used for recording)
  // Uses the current loop region, if any. Returns the audio-clock time at
  // which `offset` plays.
  const start = useCallback(
    async (offset, { at, freeRun = false } = {}) => {
      const ctx = getCtx();
      if (ctx.state === 'suspended') await ctx.resume();
      stopNodes();

      const l = loopOptRef.current;
      const lp = l && l.end > l.start ? { start: l.start, end: l.end } : null;
      activeLoopRef.current = lp;
      const pos = lp && offset >= lp.end ? lp.start : offset;

      const when = at ?? ctx.currentTime + 0.05;
      scheduleRange(ctx, pos, lp ? lp.end : Infinity, when);

      startedAtRef.current = when - pos;
      nextPassRef.current = 1;
      lastClickRef.current = pos - 1e-4;
      freeRunRef.current = freeRun;
      playingRef.current = true;
      setPlaying(true);
      tick();
      return when;
    },
    [getCtx, stopNodes, scheduleRange, tick]
  );

  const pause = useCallback(() => {
    const ctx = ctxRef.current;
    if (!ctx || !playingRef.current) return;
    const lp = activeLoopRef.current;
    const t = wrap(ctx.currentTime - startedAtRef.current, lp);
    const max = freeRunRef.current || lp ? Infinity : durationRef.current;
    halt(Math.max(0, Math.min(max, t)));
  }, [halt]);

  const stop = useCallback(() => halt(0), [halt]);

  const toggle = useCallback(() => {
    if (playingRef.current) {
      pause();
    } else if (durationRef.current > 0) {
      const from = offsetRef.current >= durationRef.current ? 0 : offsetRef.current;
      start(from);
    }
  }, [pause, start]);

  const seek = useCallback(
    (t) => {
      const max = Math.max(durationRef.current, loopOptRef.current?.end ?? 0);
      const pos = Math.max(0, Math.min(max, t));
      offsetRef.current = pos;
      setTime(pos);
      if (playingRef.current) start(pos);
    },
    [start]
  );

  // Switching the chosen take during playback: restart from the same spot.
  const takeSig = tracks
    .map((t) => `${t.take ? `${t.id}:${t.take.active}` : ''}${t.clips ? JSON.stringify(t.clips) : ''}`)
    .join('|');
  useEffect(() => {
    const ctx = ctxRef.current;
    if (!ctx || !playingRef.current || freeRunRef.current) return;
    start(wrap(ctx.currentTime - startedAtRef.current, activeLoopRef.current));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [takeSig]);

  // Sample rate changed: an audio context's rate can't change, so pause, throw the
  // old one away and decode every file again into a new one at the new rate.
  const firstRateRef = useRef(true);
  useEffect(() => {
    if (firstRateRef.current) {
      firstRateRef.current = false;
      return;
    }
    const ctx = ctxRef.current;
    if (!ctx) return; // nothing made yet: the first context will use the new rate
    pause();
    stopNodes();
    stopMonitor();
    ctx.close().catch(() => {});
    ctxRef.current = null;
    masterRef.current = null;
    audioRef.current.clear();
    setCtxGen((g) => g + 1);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sampleRate]);

  // Release audio resources when the view closes.
  useEffect(
    () => () => {
      cancelAnimationFrame(rafRef.current);
      playingRef.current = false;
      stopNodes();
      stopMonitor();
      if (countRef.current) clearTimeout(countRef.current.timer);
      countRef.current = null;
      ctxRef.current?.close().catch(() => {});
      ctxRef.current = null;
      audioRef.current.clear();
    },
    [stopNodes, stopMonitor]
  );

  return {
    loaded, duration, time, playing, counting,
    toggle, pause, stop, seek, start, prime, now, countIn, cancelCountIn, getAudioInfo, ctxGen, bufferOf,
    mixOf, audibleOf, setTrackMix,
    startMonitor, stopMonitor, setSkipTrack, outputError, canPickOutput: CAN_PICK_OUTPUT,
  };
}
