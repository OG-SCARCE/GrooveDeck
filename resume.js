// Only room metadata is saved for this tab.
const key = "groovedeck:resume";
export function remember(s) {
  if (!s.code) return;
  const queue = s.isHost
    ? s.tracks.map(
        ({ video, title, artist, duration, art, request, addedBy, trackId, owner }) => ({
          video,
          title,
          artist,
          duration,
          art,
          request,
          addedBy,
          owner,
          trackId,
        }),
      )
    : [];
  sessionStorage.setItem(
    key,
    JSON.stringify({
      code: s.code,
      partyName: s.partyName,
      name: s.name,
      memberKey: s.memberKey,
      revision: s.revision,
      locked: s.locked,
      allowed: s.allowed,
      host: s.isHost,
      resumeKey: s.resumeKey,
      queue,
      index: s.index,
      playing: s.playing,
      shared: s.count > 1,
      waiting: s.waiting,
      at: s.at,
      position: s.position,
    }),
  );
}
export function readSession(code) {
  try {
    const s = JSON.parse(sessionStorage.getItem(key));
    return s?.code === code ? s : null;
  } catch {
    return null;
  }
}
export async function hydrate(s) {
  const queue = [];
  let index = s.index;
  for (const [i, t] of s.queue.entries()) {
    if (t.video) {
      queue.push(t);
      continue;
    }
    if (i < s.index) index--;
    if (i === s.index) {
      s.position = 0;
      s.playing = false;
    }
  }
  return {
    ...s,
    queue,
    index: Math.max(0, Math.min(index, queue.length - 1)),
    missing: s.queue.length - queue.length,
  };
}
export function forget(code) {
  const s = readSession(code);
  if (!s) return;
  sessionStorage.removeItem(key);
}
// Keep the previous 24-hour cleanup policy for legacy caches only.
export function prune() {
  try {
    const request = indexedDB.open("GrooveDeck-reload");
    request.onupgradeneeded = () => request.transaction.abort();
    request.onsuccess = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains("audio")) return db.close();
      const store = db.transaction("audio", "readwrite").objectStore("audio");
      db.close();
      const req = store.openCursor();
      req.onsuccess = () => {
        const cursor = req.result;
        if (!cursor) return;
        if (cursor.value.time < Date.now() - 86400000) cursor.delete();
        cursor.continue();
      };
    };
  } catch { /* Storage may be disabled. */ }
}
