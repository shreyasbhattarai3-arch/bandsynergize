// Where a track's audio sits on the song timeline.
//  - Normal track: the whole recording, starting at `offset` seconds.
//  - Loop-recorded track: ONE take (pass) cut out of a longer continuous
//    recording, placed over the loop region. `take.r0` is the recording time
//    at which pass 0 began, `take.length` the loop length, `take.active` the
//    chosen take.
export function getSegment(track, bufDuration) {
  const take = track.take;
  if (take) {
    const srcStart = take.r0 + take.active * take.length;
    return {
      srcStart,
      srcLen: Math.max(0, Math.min(take.length, bufDuration - srcStart)),
      placeAt: take.loopStart,
    };
  }
  return { srcStart: 0, srcLen: bufDuration, placeAt: track.offset || 0 };
}

// Every piece of audio a track plays, as [{ srcStart, srcLen, placeAt, src? }].
// A track edited by hand has `clips` (cut / moved pieces); otherwise it is the
// single segment from getSegment. A clip's `src` names one of the track's extra
// recordings (`track.layers`, from recording over audio); no `src` = the track's
// own audio. `dur` is that audio's length in seconds, or a function
// (src) => seconds (undefined while it is still loading).
export function getSegments(track, dur) {
  const durOf = typeof dur === 'function' ? dur : () => dur;
  if (Array.isArray(track.clips)) {
    return track.clips
      .map((c) => {
        const d = durOf(c.src) || 0;
        const srcStart = Math.max(0, c.srcStart);
        const seg = {
          srcStart,
          srcLen: Math.max(0, Math.min(c.srcLen, d - srcStart)),
          placeAt: Math.max(0, c.placeAt),
        };
        if (c.src) seg.src = c.src;
        return seg;
      })
      .filter((c) => c.srcLen > 0);
  }
  // A take folder holding takes from more than one recording (you loop-recorded
  // into it again): take.list says, for each take, which recording it comes from
  // (src = a layer id, or none for the track's own audio) and where in it.
  const take = track.take;
  if (take?.list?.length) {
    const entry = take.list[Math.max(0, Math.min(take.list.length - 1, take.active))];
    const d = durOf(entry.src) || 0;
    const srcStart = Math.max(0, entry.srcStart);
    const seg = {
      srcStart,
      srcLen: Math.max(0, Math.min(take.length, d - srcStart)),
      placeAt: take.loopStart,
    };
    if (entry.src) seg.src = entry.src;
    return seg.srcLen > 0 ? [seg] : [];
  }
  const seg = getSegment(track, durOf(undefined) || 0);
  return seg.srcLen > 0 ? [seg] : [];
}

// Seconds of audio in a track's own recording or one of its layers, given the
// mixer's decoded info (keyed by track id / layer id).
export const durationsOf = (track, loaded) => (src) => loaded[src || track.id]?.duration;
