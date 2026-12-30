// Editing helpers for a track's clips ("blocks"): [{ srcStart, srcLen, placeAt }]
// in seconds. placeAt / placeAt + srcLen is where the block sits on the timeline.
const EPS = 1e-6;

// Remove the timeline range [a, b), trimming or splitting blocks that overlap it.
export function cutRange(clips, a, b) {
  const out = [];
  clips.forEach((c) => {
    const s = c.placeAt;
    const e = s + c.srcLen;
    if (e <= a + EPS || s >= b - EPS) {
      out.push(c);
      return;
    }
    if (s < a - EPS) out.push({ ...c, srcStart: c.srcStart, srcLen: a - s, placeAt: s });
    if (e > b + EPS) out.push({ ...c, srcStart: c.srcStart + (b - s), srcLen: e - b, placeAt: b });
  });
  return out;
}

// Slide one block by `delta` seconds. Whatever it lands on is trimmed away.
export function moveClip(clips, index, delta) {
  const c = clips[index];
  const moved = { ...c, placeAt: Math.max(0, c.placeAt + delta) };
  const rest = clips.filter((_, i) => i !== index);
  return [...cutRange(rest, moved.placeAt, moved.placeAt + moved.srcLen), moved].sort(
    (x, y) => x.placeAt - y.placeAt
  );
}

// Cut one block in two at timeline position `at`. Blocks stay separate.
export function splitClip(clips, index, at) {
  const c = clips[index];
  const left = at - c.placeAt;
  const right = c.srcLen - left;
  if (left < 0.01 || right < 0.01) return clips;
  const out = [...clips];
  out.splice(
    index,
    1,
    { ...c, srcStart: c.srcStart, srcLen: left, placeAt: c.placeAt },
    { ...c, srcStart: c.srcStart + left, srcLen: right, placeAt: at }
  );
  return out;
}

// Put `clip` on the timeline over whatever is already there. The audio it covers
// is trimmed away (not deleted), so it can be dragged back out later.
export function overlayClip(clips, clip) {
  return [...cutRange(clips, clip.placeAt, clip.placeAt + clip.srcLen), clip].sort(
    (x, y) => x.placeAt - y.placeAt
  );
}

export function clipAt(clips, t) {
  return clips.find((c) => t >= c.placeAt && t <= c.placeAt + c.srcLen);
}
