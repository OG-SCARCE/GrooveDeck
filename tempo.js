export function validTempo(t) {
  return Number.isFinite(t?.bpm) && t.bpm >= 40 && t.bpm <= 240 &&
    Number.isFinite(t.anchor) && t.anchor >= 0 && t.anchor <= 86400;
}

export function titleTempo(title) {
  const match = /\b(\d{2,3}(?:\.\d+)?)\s*bpm\b|\bbpm\s*[:=-]?\s*(\d{2,3}(?:\.\d+)?)\b/i.exec(title);
  const tempo = { bpm: Number(match?.[1] || match?.[2]), anchor: 0 };
  return validTempo(tempo) ? tempo : null;
}

// Estimate the interval over the whole tap sequence, not just the final pair.
export function tapTempo(taps, now) {
  const gap = now - taps.at(-1);
  if (gap > 1.55 || gap <= 0 || (taps.length >= 2 &&
      Math.abs(gap / ((taps.at(-1) - taps[0]) / (taps.length - 1)) - 1) > .35)) taps.length = 0;
  if (gap < .21 && taps.length) return null;
  taps.push(now);
  if (taps.length > 12) taps.shift();
  if (taps.length < 4) return null;
  const bpm = Math.round(600 * (taps.length - 1) / (now - taps[0])) / 10;
  return validTempo({ bpm, anchor: now }) ? { bpm, anchor: now } : null;
}

// Evaluate from the playhead on every frame, including after a seek or host change.
export function pulse(tempo, position) {
  const beat = (position - tempo.anchor) * tempo.bpm / 60;
  const phase = beat - Math.floor(beat);
  return Math.exp(-6 * phase) + Math.max(0, (phase - .91) / .09) ** 2;
}

export function setTempo(room, track, data) {
  if (!track?.trackId || data?.id !== track.trackId) return false;
  const id = track.trackId;
  if (data.tempo === null) {
    if (room.tempos) delete room.tempos[id];
  } else {
    if (!validTempo(data.tempo)) return false;
    const { bpm, anchor } = data.tempo;
    room.tempos ??= {};
    room.tempos[id] = { bpm, anchor };
  }
  return true;
}
