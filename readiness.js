// The coordinator freezes the shared clock once, even if multiple players
// are delayed. Use connection identity and track ID, never a submitted name.
export function readiness(refresh, timeout = 90000) {
  const delays = new Map();
  let frozenTrack, wasWaiting;
  function release(id) {
    clearTimeout(delays.get(id)?.timer);
    delays.delete(id);
  }
  function clear() {
    for (const id of delays.keys()) release(id);
    frozenTrack = null;
  }
  function report(id, data, room, track) {
    if (!room?.playing || !track?.video || !track.trackId ||
        data?.trackId !== track.trackId ||
        !["ready", "ad", "loading"].includes(data.reason)) return;
    const old = delays.get(id);
    if (old?.reason === data.reason || (!old && data.reason === "ready")) return;
    release(id);
    if (data.reason !== "ready") {
      const timer = setTimeout(() => {
        release(id);
        refresh();
      }, timeout);
      timer.unref?.();
      delays.set(id, { reason: data.reason, timer });
    }
    refresh();
  }
  function reconcile(room, track, ids) {
    if (!room.playing || !track?.video || ids.length < 2 ||
        (frozenTrack && frozenTrack !== track.trackId)) {
      for (const id of delays.keys()) release(id);
    }
    for (const id of delays.keys()) if (!ids.includes(id)) release(id);
    const now = Date.now();
    if (delays.size && !frozenTrack) {
      wasWaiting = room.waiting;
      frozenTrack = track.trackId;
      if (!wasWaiting) room.position += Math.max(0, now - room.at) / 1000;
      room.at = now;
      room.waiting = true;
    } else if (!delays.size && frozenTrack) {
      if (room.playing && frozenTrack === track?.trackId) {
        room.waiting = wasWaiting;
        room.at = now;
      }
      frozenTrack = null;
    }
    room.delays = ids.map(id => delays.get(id)?.reason || null);
    room.held = delays.size > 0;
  }
  return { report, reconcile, clear };
}
