// Export: render the song (or a click track) to a WAV file and download it.
// Rendering uses an OfflineAudioContext, which works like the live mixer but
// runs as fast as it can and hands back the finished audio instead of playing it.
import { getSegments } from './tracks';
import { beatAfter } from './timing';

// The whole song as you hear it: each stem at its volume, muted stems left out,
// and only the soloed stems if any are soloed (gainOf gives 0 for anything you
// can't hear). Runs from the start to the end of the last audible clip.
// bufferOf(id) gives the decoded audio for a track or layer id.
// Resolves with an AudioBuffer, or null if there's nothing audible to export.
export async function renderMix({ tracks, bufferOf, gainOf, sampleRate }) {
  const parts = [];
  let end = 0;
  tracks.forEach((track) => {
    const gain = gainOf(track.id);
    if (!(gain > 0)) return;
    getSegments(track, (src) => bufferOf(src || track.id)?.duration).forEach((seg) => {
      const buffer = bufferOf(seg.src || track.id);
      if (!buffer) return;
      parts.push({ buffer, seg, gain });
      end = Math.max(end, seg.placeAt + seg.srcLen);
    });
  });
  if (!parts.length || end <= 0) return null;

  const ctx = new OfflineAudioContext(2, Math.ceil(end * sampleRate), sampleRate);
  const master = ctx.createGain();
  master.gain.value = 0.9; // same headroom as the live mixer
  master.connect(ctx.destination);
  parts.forEach(({ buffer, seg, gain }) => {
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    const g = ctx.createGain();
    g.gain.value = gain;
    source.connect(g).connect(master);
    source.start(seg.placeAt, seg.srcStart, seg.srcLen);
  });
  return ctx.startRendering();
}

// A click on every beat for `length` seconds, following the tempo map (tempo and
// time-signature changes), with the same accented downbeat as the metronome.
export async function renderClickTrack({ map, length, sampleRate }) {
  const ctx = new OfflineAudioContext(1, Math.ceil(length * sampleRate), sampleRate);
  let t = 0;
  for (let guard = 0; guard < 200000; guard++) {
    const beat = beatAfter(map, t);
    if (beat.time >= length - 1e-6) break;
    const when = beat.time;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = 'square';
    osc.frequency.value = beat.accent ? 1600 : 1100;
    g.gain.setValueAtTime(0.0001, when);
    g.gain.exponentialRampToValueAtTime(beat.accent ? 0.35 : 0.22, when + 0.002);
    g.gain.exponentialRampToValueAtTime(0.0001, when + 0.05);
    osc.connect(g).connect(ctx.destination);
    osc.start(when);
    osc.stop(when + 0.06);
    t = when + 1e-4;
  }
  return ctx.startRendering();
}

// AudioBuffer -> 16-bit WAV file (a Blob).
export function encodeWav(buffer) {
  const channels = buffer.numberOfChannels;
  const rate = buffer.sampleRate;
  const frames = buffer.length;
  const bytes = 44 + frames * channels * 2;
  const view = new DataView(new ArrayBuffer(bytes));
  const text = (offset, s) => {
    for (let i = 0; i < s.length; i++) view.setUint8(offset + i, s.charCodeAt(i));
  };
  text(0, 'RIFF');
  view.setUint32(4, bytes - 8, true);
  text(8, 'WAVE');
  text(12, 'fmt ');
  view.setUint32(16, 16, true); // size of the format block
  view.setUint16(20, 1, true); // plain PCM
  view.setUint16(22, channels, true);
  view.setUint32(24, rate, true);
  view.setUint32(28, rate * channels * 2, true); // bytes per second
  view.setUint16(32, channels * 2, true); // bytes per frame
  view.setUint16(34, 16, true); // bits per sample
  text(36, 'data');
  view.setUint32(40, frames * channels * 2, true);
  const data = Array.from({ length: channels }, (_, c) => buffer.getChannelData(c));
  let offset = 44;
  for (let i = 0; i < frames; i++) {
    for (let c = 0; c < channels; c++) {
      const v = Math.max(-1, Math.min(1, data[c][i]));
      view.setInt16(offset, v < 0 ? v * 0x8000 : v * 0x7fff, true);
      offset += 2;
    }
  }
  return new Blob([view], { type: 'audio/wav' });
}

// Save a Blob as a file through the browser's normal download.
export function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// A song title made safe to use as a file name.
export function safeFileName(title) {
  return (title || 'song').replace(/[\\/:*?"<>|]+/g, '').trim() || 'song';
}
