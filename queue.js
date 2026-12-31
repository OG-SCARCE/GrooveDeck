// IDs identify queue entries even when the same song appears multiple times.
export function removeEntry(room, tracks, id, isHost, owner) {
  if (!id || typeof id !== "string") return;
  const index = tracks.findIndex(t => t.trackId === id);
  if (index < 0 || (!isHost && (!owner || tracks[index].owner !== owner))) return;
  const [track] = tracks.splice(index, 1);
  const current = room.index === index;
  if (index < room.index) room.index--;
  if (current) {
    room.index = index < tracks.length ? index : 0;
    room.position = 0;
    room.at = Date.now();
    room.waiting = false;
    if (!tracks.length) room.playing = false;
  }
  return { index, track, current };
}
