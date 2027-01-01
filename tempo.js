export function validTempo(t) {
  return Number.isFinite(t?.bpm) && t.bpm >= 40 && t.bpm <= 240 &&
    Number.isFinite(t.anchor) && t.anchor >= 0 && t.anchor <= 86400;
}

export function titleTempo(title) {
  const match = /\b(\d{2,3}(?:\.\d+)?)\s*bpm\b|\bbpm\s*[:=-]?\s*(\d{2,3}(?:\.\d+)?)\b/i.exec(title);
  const tempo = { bpm: Number(match?.[1] || match?.[2]), anchor: 0 };
  return validTempo(tempo) ? tempo : null;
}

export function setTempo(room, track, data) {
  if (!track?.trackId || data?.id !== track.trackId || !validTempo(data.tempo)) return false;
  const { bpm, anchor, beats } = data.tempo;
  if (beats && (!Array.isArray(beats) || beats.length > 1800 ||
      beats.some((v,i) => !Number.isInteger(v) || v < 0 || v > 86400000 || (i && v <= beats[i-1])))) return false;
  // Only share the current recording's timing data, never an entire playlist.
  room.tempos = { [track.trackId]: { bpm, anchor, ...(beats ? { beats } : {}) } };
  return true;
}

const clean = s => s.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}\p{M}]+/gu," ").trim();
export function songDetails(title, author = "") {
  if (!title || /^YouTube ·|\b(remix|cover|slowed|sped up|live|reverb|mashup|nightcore|karaoke|acoustic|lofi|instrumental)\b/i.test(title)) return null;
  const name = title.replace(/\s*[(\[][^)\]]*(?:official|video|audio|lyrics?|visualizer|hd|4k)[^)\]]*[)\]]/ig,"")
    .replace(/\s+(?:official (?:audio|video)|lyrics?)$/i,"").trim();
  const [first, second] = name.split(/\s+[–—-]\s+|\s*\|\s*/);
  const artist = author.replace(/\s*(- Topic|VEVO)$/i,"").trim();
  if (second && clean(second) && clean(first)) {
    if (artist && clean(second) === clean(artist)) return [first, artist];
    if (artist && clean(first) === clean(artist)) return [second, artist];
    if (name.includes("|")) return [first, second];
    return [second, first];
  }
  return artist && clean(first) && clean(artist) ? [first, artist] : null;
}

let nextRequest = 0;
const cache = new Map();
async function json(url, signal) {
  const response = await fetch(url, { signal, credentials: "omit", referrerPolicy: "origin" });
  if (!response.ok) throw Error("Metadata unavailable");
  return response.json();
}
export async function musicBrainz(url, signal) {
  // Space searches even when a listener skips through the queue rapidly.
  while (nextRequest > Date.now()) {
    await new Promise(resolve => setTimeout(resolve, nextRequest - Date.now()));
    signal.throwIfAborted();
  }
  nextRequest = Date.now() + 1200;
  signal.throwIfAborted();
  return json(url, signal);
}
export async function findTempo(title, author, length, signal) {
  const details = songDetails(title, author);
  if (!details || !Number.isFinite(length) || length <= 0) return null;
  const [song, artist] = details.map(s => s.replace(/["\\]/g," ").trim());
  const key = JSON.stringify([song, artist, Math.round(length)]);
  if (cache.has(key)) return cache.get(key);
  const url = new URL("https://musicbrainz.org/ws/2/recording");
  url.search = new URLSearchParams({query: 'recording:"' + song + '" AND artist:"' + artist + '"', fmt: "json", limit: 5});
  const { recordings } = await musicBrainz(url, signal);
  const candidates = recordings.filter(r => !r.video && clean(r.title) === clean(song) &&
    r["artist-credit"]?.some(a => clean(a.name) === clean(artist)) &&
    (!r.length || Math.abs(r.length / 1000 - length) <= 3))
    .sort((a,b) => Math.abs(a.length/1000-length)-Math.abs(b.length/1000-length));
  for (const {id} of candidates.slice(0,2)) {
    const data = await json("https://acousticbrainz.org/api/v1/" + encodeURIComponent(id) + "/low-level", signal)
      .catch(e => { signal.throwIfAborted(); return null; });
    const seconds = data?.metadata?.audio_properties?.length;
    if (!Number.isFinite(seconds) || Math.abs(seconds-length) > 3) continue;
    const rhythm = data.rhythm;
    const tempo = { bpm: rhythm?.bpm, anchor: rhythm?.beats_position?.[0] ?? 0 };
    if (!validTempo(tempo)) continue;
    if (Math.abs(seconds-length) <= 1.5 && rhythm.beats_position?.length > 4 &&
        rhythm.beats_position.length <= 1800)
      tempo.beats = rhythm.beats_position.map(t => Math.round(t * 1000));
    if (cache.size >= 80) cache.delete(cache.keys().next().value);
    cache.set(key, tempo);
    return tempo;
  }
  return null;
}

// Fractional beat at the shared playhead. Binary search also handles backward seeks.
export function beatAt(tempo, seconds) {
  if (!tempo) return seconds * 1.15;
  const { beats, anchor, bpm } = tempo;
  if (!beats?.length || seconds < anchor) return (seconds - anchor) * bpm / 60;
  const ms = seconds * 1000;
  let lo = 0, hi = beats.length;
  while (lo + 1 < hi) {
    const mid = (lo + hi) >> 1;
    if (beats[mid] <= ms) lo = mid;
    else hi = mid;
  }
  return lo + (ms - beats[lo]) / ((beats[hi] - beats[lo]) || 60000 / bpm);
}
