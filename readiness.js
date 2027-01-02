// These devices cannot supply a reliable playback clock.
export const catchingUp = value => ["ad","loading","rejoining"].includes(value);
export function playbackLeader(room) {
  if (!catchingUp(room?.syncStates?.[0])) return 0;
  return room.syncStates.findIndex((value, i) =>
    i > 0 && !catchingUp(value) && !room.bypassed[i] && !room.delays[i]);
}

// The coordinator owns the frozen song position and the common start time.
// Only a player paused at that position can acknowledge this hold.
export function readiness(refresh, leadMs = 180, prepareMs = 8000) {
  const states = new Map();
  const bypassed = new Set();
  const joining = new Set();
  let source, round, deadline, timer, checkpoint, prepareTimer, starting;
  function stopPreparing() {
    clearTimeout(prepareTimer);
    starting = false;
  }
  function prepareStart(room, now) {
    // Start a room clock only after the participants have cued the same track.
    starting = true;
    room.at = now;
    checkpoint = room.position;
    round = crypto.randomUUID();
    for (const id of states.keys()) states.set(id, "aligning");
    prepareTimer = setTimeout(() => {
      if (!starting) return;
      // Show slow listeners to the host. Never treat a timeout as consent to start.
      for (const [id, state] of states) {
        if (state === "aligning") states.set(id, "loading");
      }
      refresh();
    }, prepareMs);
    prepareTimer.unref?.();
  }
  function cancelResume() {
    clearTimeout(timer);
    deadline = 0;
  }
  function wake() {
    // Browser and Node timers can fire just before the clock reaches the deadline.
    if (!deadline) return;
    const remaining = deadline - Date.now();
    if (remaining <= 0) return refresh();
    timer = setTimeout(wake, remaining);
    timer.unref?.();
  }
  function clear() {
    stopPreparing();
    cancelResume();
    states.clear();
    bypassed.clear();
    joining.clear();
    source = round = checkpoint = null;
  }
  // Only the coordinator can invoke this. Never accept an old button press
  // for a different hold, or let a late player re-freeze the room on catch-up.
  function continueWithout(id, expectedRound) {
    if (!round || expectedRound !== round || deadline || !states.has(id) ||
        states.get(id) === "ready" || bypassed.has(id)) return;
    bypassed.add(id);
    refresh();
  }
  function report(id, data, room, track) {
    if (!room?.playing || !track?.video || !track.trackId ||
        data?.trackId !== track.trackId || !states.has(id)) return;
    const old = states.get(id);
    let reason = data.reason;
    if (reason === "catchup") {
      if (old !== "ad") return;
      reason = round ? "aligning" : "syncing";
    }
    if (old === reason) return;
    if (round && (data.round !== round || (deadline && Date.now() >= deadline))) return;
    if (reason === "ready") {
      if (!round || data.round !== round) return;
    } else if (reason === "synced" || reason === "syncing") {
      if (round) return;
      if (reason === "synced") {
        bypassed.delete(id);
        joining.delete(id);
      }
    } else if (!["ad","loading","blocked","error","aligning","rejoining"].includes(reason)) return;
    if (reason === "aligning" && !round) return;
    states.set(id, reason);
    refresh();
  }
  function reconcile(room, track, ids) {
    const now = Date.now();
    const active = room.playing && track?.video && ids.length > 1;
    if (!active || source !== track?.trackId) {
      if (round && source === track?.trackId && room.playing) {
        room.waiting = false;
        room.at = now;
      }
      clear();
      source = track?.trackId;
    }
    for (const id of states.keys()) if (!ids.includes(id)) {
      states.delete(id);
      joining.delete(id);
      bypassed.delete(id);
    }
    bypassed.delete(ids[0]);
    if (active) {
      for (const id of ids) if (!states.has(id)) {
        // Track identity at the coordinator so every screen sees the same
        // join reason, even when the new listener has no previous snapshot.
        if (id !== ids[0] && !room.waiting && !round) joining.add(id);
        states.set(id, round ? "aligning" : "syncing");
      }
      if (!round && room.waiting) prepareStart(room, now);
      const delayed = value => ["blocked","error","ad","loading"].includes(value);
      if (!round && ids.some(id => !bypassed.has(id) && delayed(states.get(id)))) {
        // A pre-roll is only visible after the shared start. Keep the
        // opening intact for everyone, including the listener who missed it.
        const elapsed = Math.max(0, now - room.at) / 1000;
        const preRoll = room.position === 0 && elapsed < 1.6 &&
          ids.some(id => !bypassed.has(id) && ["loading", "ad", "blocked"].includes(states.get(id)));
        if (!room.waiting && !preRoll) room.position += elapsed;
        room.at = now;
        room.waiting = true;
        round = crypto.randomUUID();
        checkpoint = room.position;
        for (const id of ids) if (!delayed(states.get(id))) states.set(id,"aligning");
      }
      // A voted seek during a hold invalidates acknowledgements of the old position.
      if (round && checkpoint !== room.position) {
        cancelResume();
        checkpoint = room.position;
        round = crypto.randomUUID();
        for (const id of ids) if (states.get(id) === "ready") states.set(id,"aligning");
      }
      if (round) {
        if (!ids.every(id => bypassed.has(id) || states.get(id) === "ready")) cancelResume();
        else if (!deadline) {
          // Give the resume packet time to reach peers before the shared start.
          const lead = starting ? Math.max(leadMs, 400) : leadMs;
          deadline = now + lead;
          timer = setTimeout(wake, lead);
          timer.unref?.();
        } else if (now >= deadline) {
          room.waiting = false;
          room.at = deadline;
          stopPreparing();
          cancelResume();
          round = null;
          for (const id of ids)
            if (!catchingUp(states.get(id)) && (!bypassed.has(id) || !delayed(states.get(id)))) states.set(id,"syncing");
        }
      }
    }
    room.joining = ids.map(id => joining.has(id));
    room.round = round || null;
    room.resumeAt = deadline || 0;
    room.held = !!round;
    room.bypassed = ids.map(id => bypassed.has(id));
    room.syncStates = ids.map(id => !track ? "idle" : !room.playing ? "paused" :
      states.get(id) || "solo");
    room.delays = room.syncStates.map(value =>
      ["loading","ad","blocked","error"].includes(value) ? value : null);
  }
  return { report, reconcile, continueWithout, clear };
}
