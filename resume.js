// Room metadata stays in the current tab. Audio is too large for sessionStorage,
// so store each upload only once and recreate its blob URL after reload.
const key = "groovedeck:resume";
let db;
function database() {
  return (db ??= new Promise((resolve, reject) => {
    const request = indexedDB.open("GrooveDeck-reload", 1);
    request.onupgradeneeded = () => request.result.createObjectStore("audio");
    request.onerror = () => reject(request.error);
    request.onsuccess = () => resolve(request.result);
  }));
}
async function transaction(mode, action) {
  const conn = await database();
  return new Promise((resolve, reject) => {
    const tx = conn.transaction("audio", mode);
    const req = action(tx.objectStore("audio"));
    tx.oncomplete = () => resolve(req?.result);
    tx.onabort = () => reject(tx.error);
  });
}
export async function cacheAudio(id, data) {
  return transaction("readwrite", (s) => s.put({ data, time: Date.now() }, id));
}
export function remember(s) {
  if (!s.code) return;
  const queue = s.isHost
    ? s.tracks.map(
        ({ video, title, artist, duration, art, request, addedBy, trackId, owner, cacheId }) => ({
          video,
          title,
          artist,
          duration,
          art,
          request,
          addedBy,
          owner,
          trackId,
          cacheId,
        }),
      )
    : [];
  sessionStorage.setItem(
    key,
    JSON.stringify({
      code: s.code,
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
    const file =
      t.cacheId &&
      (await transaction("readonly", (store) => store.get(t.cacheId)).catch(
        () => null,
      ));
    if (file) {
      queue.push({ ...t, file: file.data });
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
export function discardAudio(id) {
  if (id) transaction("readwrite", store => store.delete(id)).catch(() => {});
}
export function forget(code) {
  const s = readSession(code);
  if (!s) return;
  sessionStorage.removeItem(key);
  const ids = s.queue.map((t) => t.cacheId).filter(Boolean);
  if (ids.length)
    transaction("readwrite", (store) => {
      for (const id of ids) store.delete(id);
    }).catch(() => {});
}
export function prune() {
  transaction("readwrite", (store) => {
    const req = store.openCursor();
    req.onsuccess = () => {
      const cursor = req.result;
      if (!cursor) return;
      if (cursor.value.time < Date.now() - 86400000) cursor.delete();
      cursor.continue();
    };
  }).catch(() => {});
}
