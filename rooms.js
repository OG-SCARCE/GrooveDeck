import { roomClock, hostReference } from "./sync.js?v=40";
import { setTempo } from "./tempo.js?v=21";
import { readiness, catchingUp, playbackLeader } from "./readiness.js?v=61";
import { playbackPoll } from "./polls.js?v=62";
import { removeEntry } from "./queue.js";

// Only the host receives a listener's private key. Tracks carry its digest,
// so the next host can verify ownership after a handoff or tab refresh.
async function ownerId(key) {
  if (typeof key !== "string" || key.length !== 36) return null;
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(key));
  return btoa(String.fromCharCode(...new Uint8Array(digest)));
}
import { cleanName, cleanParty } from "./names.js?v=26";
import { videoTrack, insertion } from "./videos.js?v=13";
import { catalog } from "./catalog.js";

// The host owns the playback clock. Only send track numbers over the wire,
// never a remote URL or another browser's blob URL.
export function createRooms(notice) {
  const handlers = {},
    clients = new Set(),
    kicked = new Set(),
    tracks = [];
  let reference = hostReference();
  let myName,
    memberKey,
    peer,
    host,
    room,
    timer,
    timeout,
    joining,
    latest,
    serial = Promise.resolve();
  let endedIndex = -1,
    handoff,
    alias,
    clockOffset = 0,
    calibratingUntil = 0,
    roster = [],
    activeState,
    watchdog,
    probeTimer;
  const readinessState = readiness(broadcast);
  const polls = playbackPoll(
    () => new Map([[null, myName], ...[...clients].map(c => [c, c.displayName])]),
    (c, poll) => {
      if (!c) handlers.poll?.(poll);
      else if (clients.has(c)) send(c, { poll });
    },
    control,
  );
  function clear() {
    readinessState.clear();
    polls.cancel();
    clearTimeout(timer);
    clearTimeout(timeout);
    clearInterval(watchdog);
    stopHandoff();
    activeState = null;
    roster = [];
    clockOffset = 0;
    const old = peer;
    peer = host = room = joining = latest = null;
    serial = Promise.resolve();
    clients.clear();
    kicked.clear();
    old?.destroy();
    tracks.length = 0;
  }
  function fail(reason) {
    const cb = joining;
    const lostGuest = !!host && !joining;
    clear();
    if (lostGuest && handlers.retry) handlers.retry(reason);
    else if (cb) cb(null, reason);
    else {
      handlers.state({
        tracks: catalog,
        index: 4,
        position: 0,
        playing: false,
        at: Date.now(),
      });
      history.replaceState(null, "", location.pathname);
      notice(reason);
    }
  }
  function deliver(s) {
    if (
      !s ||
      !Number.isInteger(s.index) ||
      s.index < 0 ||
      !Number.isFinite(s.at) ||
      !Number.isFinite(s.position) ||
      typeof s.playing !== "boolean" ||
      !Number.isInteger(s.count)
    )
      return;
    latest = s;
    if (host && s.ids && tracks.some((t, i) => t.trackId !== s.ids[i])) return;
    if (s.total !== tracks.length || (tracks.length && !tracks[s.index]))
      return;
    if (
      s.index !== activeState?.index ||
      !s.playing ||
      s.at !== activeState?.at
    )
      endedIndex = -1;
    if (activeState?.at !== s.at || !s.playing || s.waiting ||
        activeState?.index !== s.index || activeState?.position !== s.position)
      reference = hostReference();
    activeState = s;
    handlers.state({
      ...s,
      isHost: !host,
      name: myName,
      memberKey,
      selfIndex: host ? s.rank + 1 : 0,
      code: room.code,
      tracks: [...tracks],
    });
  }
  function send(c, m) {
    if (c.open && !c.kicked) c.send(m);
  }
  function broadcast() {
    polls.check(room, tracks);
    room.total = tracks.length;
    if (room.tempos) {
      const ids = new Set(tracks.map(t => t.trackId));
      for (const id of Object.keys(room.tempos)) if (!ids.has(id)) delete room.tempos[id];
    }
    room.ids = tracks.map(t => t.trackId);
    room.count = clients.size + 1;
    const members = [...clients].sort((a, b) => a.joined - b.joined);
    readinessState.reconcile(room, tracks[room.index], [null, ...members]);
    room.names = [myName, ...members.map((c) => c.displayName)];
    room.order = members.map((c) => c.peer);
    for (const [rank, c] of members.entries())
      send(c, { state: { ...room, rank, myOwner: c.owner } });
    deliver({ ...room, kickIds: members.map(c => c.kickId) });
  }
  function control(d, live = false) {
    if (
      !Number.isInteger(d.index) ||
      !tracks[d.index] ||
      typeof d.playing !== "boolean" ||
      !Number.isFinite(d.position)
    )
      return;
    const duration = tracks[d.index].duration;
    clearTimeout(timer);
    Object.assign(room, {
      waiting: Boolean(
        !live && tracks[d.index].video &&
        d.playing &&
        (room.index !== d.index || !room.playing || room.waiting),
      ),
      index: d.index,
      playing: d.playing,
      position: Math.max(0, Math.min(duration, d.position)),
      at: Date.now(),
    });
    if (room.playing && !tracks[d.index].video)
      timer = setTimeout(
        () =>
          control({
            index: (room.index + 1) % tracks.length,
            playing: true,
            position: 0,
          }),
        (duration - room.position) * 1000,
      );
    broadcast();
  }
  function remove(id, client) {
    if (!room || host || handoff) return;
    const result = removeEntry(room, tracks, id, !client, client?.owner);
    if (!result) return;
    const { current } = result;
    room.revision = crypto.randomUUID();
    for (const c of clients) send(c, { removed: id });
    if (!current) return broadcast();
    clearTimeout(timer);
    if (!tracks.length) return broadcast();
    room.waiting = true;
    control({ index: room.index, position: 0, playing: room.playing });
  }
  function place(t, slot) {
    const pos =
      host && Number.isInteger(slot)
        ? slot
        : host
          ? tracks.length
          : insertion(tracks, room.index, t.request);
    if (!host) room.revision = crypto.randomUUID();
    tracks.splice(pos, 0, t);
    if (!host) {
      for (const c of clients)
        send(c, { video: t, slot: pos });
    } else if (latest) deliver(latest);
  }
  function addVideo(item, slot, sender = myName, owner = null) {
    const session = peer;
    serial = serial.then(() => {
      if (peer !== session || !peer) return;
      const empty = !tracks.length;
      for (const data of Array.isArray(item) ? item : [item]) {
        const t = videoTrack(data, tracks.length);
        if (!t) break;
        t.trackId = host ? data.trackId : crypto.randomUUID();
        t.owner = host ? data.owner : owner;
        t.addedBy = host ? cleanName(data.addedBy) : sender;
        t.request = host ? !!data.request : !Array.isArray(item);
        place(t, slot);
      }
      if (!host && empty && tracks.length) control({ index: 0, playing: true, position: 0 });
      else if (!host) broadcast();
    });
  }
  function eject(c) {
    c.kicked = true;
    clients.delete(c);
    if (c.metadata?.memberKey) kicked.add(c.metadata.memberKey);
    // Let the removal notice reach the guest before closing the data channel.
    // A bare disconnect would trigger automatic host migration.
    if (c.open) c.send({ kicked: true });
    setTimeout(() => { if (c.open) c.close(); }, 1500).unref?.();
  }
  function accept(c) {
    if (host || clients.size >= 7) {
      c.close();
      return;
    }
    const identity = ownerId(c.metadata?.memberKey);
    const session = peer;
    c.on("open", async () => {
      const owner = await identity;
      if (peer !== session || !c.open) return;
      if (kicked.has(c.metadata?.memberKey)) return eject(c);
      c.kickId = crypto.randomUUID();
      if (room.locked && !room.allowed.includes(owner)) {
        send(c, { lockedOut: true });
        setTimeout(() => c.close(), 1200).unref?.();
        return;
      }
      c.owner = owner;
      const rank = roster.indexOf(c.peer);
      if (rank === -1) roster.push(c.peer);
      c.joined = roster.indexOf(c.peer);
      c.displayName = cleanName(c.metadata?.name) || "Listener";
      clients.add(c);
      if (c.metadata?.revision && c.metadata.revision !== room.revision) {
        send(c, { refresh: true });
        return;
      }
      if (!c.metadata?.revision)
        for (const video of tracks) send(c, { video });
      broadcast();
    });
    c.on("data", async (m) => {
      if (!m) return;
      if (!c.owner) c.owner = await identity;
      if (!clients.has(c)) return;
      if (m.remove) remove(m.remove, c);
      if (m.readiness) readinessState.report(c, m.readiness, room, tracks[room.index]);
      if (m.control) polls.ask(c, m.control, room, tracks);
      if (m.vote) polls.vote(c, m.vote, room, tracks);
      // Use the first active listener while the host is catching up.
      const leader = room.order[playbackLeader(room) - 1] === c.peer;
      if (m.started && room.waiting && !room.held && room.playing &&
          m.started === tracks[room.index]?.trackId && m.at === room.at) {
        room.waiting = false;
        room.at = Date.now();
        broadcast();
      }
      if (leader && m.finished && room.playing && !room.held &&
          m.finished === tracks[room.index]?.trackId && m.at === room.at)
        control({index:(room.index + 1) % tracks.length, playing:tracks.length > 1, position:0}, true);
      if (m.clock) {
        if (leader && m.at === room.at && m.trackId === tracks[room.index]?.trackId &&
            Number.isFinite(m.bias)) reference(Date.now(), m.bias);
        const now = Date.now();
        const time = room.playing && !room.waiting && !catchingUp(room.syncStates[0]) ? handlers.playhead?.() : undefined;
        send(c, { now, clockId: m.clockId, time, at: room.at, trackId: tracks[room.index]?.trackId });
      }
      if (m.video && !Array.isArray(m.video)) addVideo(m.video, undefined, c.displayName, c.owner);
    });
    const drop = () => {
      if (clients.delete(c)) broadcast();
    };
    c.on("close", drop);
    c.on("error", drop);
  }
  function enter(data, cb) {
    if (joining) return cb(null, "Already connecting…");
    clear();
    memberKey = data.memberKey || crypto.randomUUID();
    myName = cleanName(data.name) || "Listener";
    const code =
      data.create && !data.restore
        ? crypto.randomUUID().slice(0, 8).toUpperCase()
        : data.code;
    if (!/^[A-F0-9]{8}$/.test(code))
      return cb(null, "Check the 8-character room code.");
    room = {
      code,
      partyName: cleanParty(data.restore?.partyName || data.partyName) || "Listening party",
      index: 0,
      position: 0,
      at: Date.now(),
      playing: false,
      count: 1,
      tempos: {},
      locked: !!data.restore?.locked,
      allowed: data.restore?.allowed || [],
      revision: data.restore?.revision || crypto.randomUUID(),
    };
    joining = cb;
    const id = "groovedeck-v16-" + code;
    const p = (peer = new Peer(data.create ? id : undefined, { secure: true }));
    timeout = setTimeout(
      () => fail("Could not connect. Check the room code and network."),
      20000,
    );
    function ready() {
      clearTimeout(timeout);
      joining = null;
      cb(null);
      handlers.connect();
    }
    p.on("error", (e) => {
      if (p !== peer) return;
      if (handoff && e.type === "peer-unavailable") {
        scheduleProbe();
        return;
      }
      if (joining)
        fail(
          e.type === "unavailable-id" && data.restore
            ? "Host already active"
            : e.type === "peer-unavailable"
              ? "Room unavailable. Is the host online?"
              : "Connection failed. Please try again.",
        );
      else notice("Peer connection interrupted");
    });
    p.on("disconnected", () => {
      if (peer === p && !p.destroyed) p.reconnect();
    });
    p.on("connection", (c) => {
      if (peer === p && data.create) accept(c);
      else c.close();
    });
    p.on("open", () => {
      if (peer !== p || !joining) return;
      if (data.create) {
        const saved = data.restore;
        if (saved) {
          for (const entry of saved.queue) {
            if (entry.video) {
              const t = videoTrack(entry, tracks.length);
              if (!t) continue;
              t.trackId = entry.trackId || crypto.randomUUID();
              t.owner = entry.owner;
              t.request = entry.request;
              t.addedBy = cleanName(entry.addedBy);
              tracks.push(t);
            }
          }
        }
        ready();
        if (saved && tracks[saved.index]) {
          // A solo listener has no other running player to catch up with.
          // Keep the saved checkpoint until the iframe confirms PLAYING.
          const live = saved.shared !== false && saved.playing && !saved.waiting;
          const elapsed = live ? (Date.now() - saved.at) / 1000 : 0;
          control({
            index: saved.index,
            playing: saved.playing,
            position: saved.position + elapsed,
          }, live);
        } else broadcast();
        return;
      }
      follow(p, id, ready);
    });
  }

  // Keep audio URLs and the active player intact while the room address moves.
  function stopHandoff() {
    clearTimeout(probeTimer);
    if (!handoff) return;
    clearTimeout(handoff.election);
    clearTimeout(handoff.expire);
    handoff = null;
    alias?.destroy();
    alias = null;
  }
  function scheduleProbe(delay = 1400) {
    if (!handoff) return;
    clearTimeout(probeTimer);
    probeTimer = setTimeout(() => {
      if (!handoff || host?.open) return;
      follow(peer, handoff.id);
    }, delay);
  }
  function migrate(id, explicit) {
    if (handoff) return;
    if (!activeState || activeState.total !== tracks.length)
      return fail("Room connection interrupted");
    const rank = Math.max(0, activeState.rank || 0);
    clearInterval(watchdog);
    handoff = { id };
    host.close();
    handlers.switching?.();
    if (endedIndex === activeState.index) advanceLocally();
    // A normal reload gets a short window to reclaim the address. On Leave,
    // the oldest live listener can claim it immediately. Later listeners
    // try in order only if the previous candidate is unavailable.
    handoff.election = setTimeout(claim, (explicit ? 150 : 4500) + rank * 4000);
    handoff.expire = setTimeout(() => fail("Unable to reach room"), 60000);
    scheduleProbe(explicit ? 1600 : 1100);
  }
  function advanceLocally() {
    if (!activeState?.playing || activeState.held || !tracks.length) return;
    const index = (activeState.index + 1) % tracks.length;
    deliver({
      ...activeState,
      index,
      at: Date.now() + clockOffset,
      position: 0,
      waiting: !!tracks[index].video,
      playing: tracks.length > 1,
    });
  }
  function claim() {
    if (!handoff || alias || host?.open) return;
    const candidate = (alias = new Peer(handoff.id, { secure: true }));
    candidate.on("error", () => {
      if (candidate !== alias) return;
      alias = null;
      candidate.destroy();
      if (handoff) {
        handoff.election = setTimeout(claim, 3200);
        scheduleProbe(100);
      }
    });
    candidate.on("open", () => {
      if (candidate !== alias || !handoff) return;
      const old = peer;
      peer = candidate;
      alias = null;
      stopHandoff();
      host = null;
      old.destroy();
      const s = activeState;
      roster = (s.order || []).filter((id) => id !== old.id);
      const elapsed =
        s.playing && !s.waiting ? (Date.now() + clockOffset - s.at) / 1000 : 0;
      room = { ...s, code: room.code, at: Date.now() };
      delete room.rank;
      delete room.myOwner;
      clockOffset = 0;
      handlers.connect();
      if (tracks[s.index]) {
        control({
          index: s.index,
          playing: s.playing,
          position: s.position + elapsed,
        });
      } else broadcast();
      notice("You're now the host");
    });
    candidate.on("connection", (c) => {
      if (peer === candidate) accept(c);
      else c.close();
    });
    candidate.on("disconnected", () => {
      if (peer === candidate && !candidate.destroyed) candidate.reconnect();
    });
  }
  function follow(p, id, ready) {
    const previous = host;
    const c = (host = p.connect(id, {
      reliable: true,
      serialization: "json",
      metadata: { name: myName, memberKey, revision: handoff ? activeState.revision : undefined },
    }));
    if (previous && previous !== c) previous.close();
    if (handoff) scheduleProbe(8500);
    // A closed tab can leave a WebRTC channel apparently open for seconds.
    // Count consecutive unanswered probes so a suspended guest can wake safely.
    let missed = 0, watching = false, sequence = 0, sent;
    const sample = roomClock();
    function probe() {
      sent = Date.now();
      const s = activeState;
      const live = catchingUp(s?.syncStates?.[0]) && s.playing && !s.waiting
        ? handlers.playhead?.() : undefined;
      const bias = Number.isFinite(live) && !calibratingUntil
        ? live - s.position - (sent + clockOffset - s.at) / 1000 : undefined;
      send(c, { clock: true, clockId: ++sequence, bias, at:s?.at, trackId:tracks[s?.index]?.trackId });
    }
    c.on("data", (m) => {
      if (peer !== p || host !== c || !m) return;
      missed = 0;
      if (m.lockedOut) {
        if (joining) return fail("Room is locked. Ask the host to unlock it.");
        clear();
        handlers.lockedOut?.();
        return;
      }
      if (m.poll) handlers.poll?.(m.poll);
      if (m.kicked) {
        clear();
        handlers.kicked?.();
        return;
      }
      if (m.departing || m.closed || m.unloading) {
        migrate(id, !m.unloading);
        return;
      }
      if (m.refresh) {
        fail("Refreshing queue");
        return;
      }
      if (m.state) {
        if (joining) ready();
        if (handoff) {
          stopHandoff();
          handlers.connect();
          notice("Room reconnected");
        }
        if (!watching) {
          watching = true;
          calibratingUntil = Date.now() + 1200;
          probe();
          clearInterval(watchdog);
          watchdog = setInterval(() => {
            if (host !== c || handoff) return;
            if (!c.open || missed >= 3) return migrate(id, false);
            missed++;
            probe();
          }, 1500);
          watchdog.unref?.();
        }
        deliver(m.state);
      }
      // Older hosts omit clockId. There is only one probe stream per peer.
      if (Number.isFinite(m.now) && sent !== undefined &&
          (m.clockId === sequence || m.clockId === undefined)) {
        clockOffset = sample(sent, m.now) ?? clockOffset;
        const s = activeState;
        if (s?.playing && !s.waiting && s.at === m.at && m.trackId === tracks[s.index]?.trackId &&
            Number.isFinite(m.time) && Date.now() - sent < 1000)
          reference(Date.now(), m.time - s.position - (m.now - s.at) / 1000);
        sent = undefined;
        // Gather a few quick samples before relying on a busy join-time reply.
        if (sequence < 3) probe();
        else calibratingUntil = 0;
      }
      if (m.removed) {
        serial = serial.then(() => {
          if (peer !== p || host !== c) return;
          const i = tracks.findIndex(t => t.trackId === m.removed);
          if (i >= 0) tracks.splice(i, 1);
          if (latest) deliver(latest);
        });
      }
      if (m.video && !Array.isArray(m.video)) addVideo(m.video, m.slot);
    });
    const end = () => {
      if (peer !== p || host !== c) return;
      if (joining) return fail("Room unavailable. Is the host online?");
      if (handoff) scheduleProbe();
      else migrate(id, false);
    };
    c.on("close", end);
    c.on("error", end);
  }
  return {
    connected: true,
    on(k, f) {
      handlers[k] = f;
    },
    timeout() {
      return this;
    },
    emit(k, d, cb) {
      if (k === "enter") enter(d, cb);
      if (host && k === "started" && !handoff && activeState?.waiting && activeState.index === d)
        send(host, {started:tracks[d]?.trackId, at:activeState.at});
      if (host && k === "started" && handoff && activeState?.waiting)
        deliver({
          ...activeState,
          waiting: false,
          at: Date.now() + clockOffset,
        });
      if (
        host &&
        k === "ended" &&
        activeState?.index === d
      ) {
        endedIndex = d;
        if (handoff) advanceLocally();
        else if (catchingUp(activeState.syncStates?.[0]))
          send(host, {finished:tracks[d]?.trackId, at:activeState.at});
      }
      if (handoff && ["control", "playlist", "video", "remove"].includes(k))
        return notice("Switching host. Try again shortly.");
      if (k === "tempo" && room && !host && !handoff && setTempo(room, tracks[room.index], d))
        broadcast();
      if (k === "lock" && room && !host && !handoff && typeof d === "boolean") {
        room.locked = d;
        room.allowed = d ? [...clients].map(c => c.owner).filter(Boolean) : [];
        broadcast();
      }
      if (k === "readiness" && room && !handoff) {
        if (host) send(host, { readiness: d });
        else readinessState.report(null, d, room, tracks[room.index]);
      }
      if (k === "vote" && room && !handoff) {
        if (host) send(host, { vote: d });
        else polls.vote(null, d, room, tracks);
      }
      if (k === "continueWithout" && room && !host && !handoff) {
        const target = [...clients].find(c => c.kickId === d?.target);
        if (target) readinessState.continueWithout(target, d.round);
      }
      if (k === "kick" && room && !host && !handoff) {
        const target = [...clients].find(c => c.kickId === d);
        if (target) {
          room.allowed = room.allowed.filter(owner => owner !== target.owner);
          eject(target);
          broadcast();
        }
      }
      if (k === "remove") {
        if (host) send(host, { remove: d });
        else remove(d);
      }
      if (k === "leave") {
        if (!host) for (const c of clients) send(c, { departing: true });
        clear();
      }
      if (k === "unload") {
        if (!host) for (const c of clients) send(c, { unloading: true });
        clear();
      }
      if (k === "playlist" && room && !host && Array.isArray(d))
        addVideo(d.slice(0, 250));
      if (k === "video" && room && !Array.isArray(d)) {
        if (host) send(host, { video: d });
        else addVideo(d);
      }
      if (k === "started" && !host && room?.waiting && !room.held && room.index === d) {
        room.waiting = false;
        room.at = Date.now();
        broadcast();
      }
      if (k === "ended" && !host && room?.playing && !room.held && room.index === d)
        control({
          index: (d + 1) % tracks.length,
          playing: tracks.length > 1,
          position: 0,
        });
      if (k === "control") {
        if (host) send(host, { control: d });
        else if (room) polls.ask(null, d, room, tracks);
      }
    },
    get calibrating() { return !!host && !handoff && Date.now() < calibratingUntil; },
    get hostBias() {
      return !handoff && (host || catchingUp(activeState?.syncStates?.[0])) ? reference(Date.now()) : 0;
    },
    get clockOffset() { return clockOffset; },
    peerRoom: true,
  };
}
