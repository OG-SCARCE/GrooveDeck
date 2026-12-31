import { playbackPoll } from "./polls.js";
import { cacheAudio, discardAudio } from "./resume.js?v=13";
import { removeEntry } from "./queue.js";

// Only the host receives a listener's private key. Tracks carry its digest,
// so the next host can verify ownership after a handoff or tab refresh.
async function ownerId(key) {
  if (typeof key !== "string" || key.length !== 36) return null;
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(key));
  return btoa(String.fromCharCode(...new Uint8Array(digest)));
}
import { cleanName } from "./names.js";
import { videoTrack, insertion } from "./videos.js?v=13";
import { catalog } from "./catalog.js";

// The host owns the playback clock. Only send track numbers over the wire,
// never a remote URL or another browser's blob URL.
export function createRooms(notice) {
  const handlers = {},
    clients = new Set(),
    kicked = new Set(),
    tracks = [],
    files = [];
  let myName,
    memberKey,
    peer,
    host,
    room,
    timer,
    timeout,
    joining,
    ping,
    bytes = 0,
    latest,
    serial = Promise.resolve();
  let endedIndex = -1,
    handoff,
    alias,
    clockOffset = 0,
    roster = [],
    activeState,
    watchdog,
    probeTimer;
  const max = 25 * 1024 * 1024;
  const polls = playbackPoll(
    () => new Map([[null, myName], ...[...clients].map(c => [c, c.displayName])]),
    (c, poll) => {
      if (!c) handlers.poll?.(poll);
      else if (clients.has(c)) send(c, { poll });
    },
    control,
  );
  function clear() {
    polls.cancel();
    clearTimeout(timer);
    clearTimeout(timeout);
    clearInterval(watchdog);
    stopHandoff();
    activeState = null;
    roster = [];
    clockOffset = 0;
    const old = peer;
    peer = host = room = joining = latest = ping = null;
    serial = Promise.resolve();
    clients.clear();
    kicked.clear();
    old?.destroy();
    tracks.splice(0).forEach((t) => URL.revokeObjectURL(t.src));
    files.length = bytes = 0;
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
    if (!m.file && !m.video && !m.removed) {
      if (c.open) c.send(m);
      return;
    }
    // Keep packets below the WebRTC message limit and serialize each peer's queue.
    const file = m.file;
    const work = (outbound.get(c) || Promise.resolve()).then(async () => {
      if (!c.open || c.kicked) return;
      if (m.removed) return c.send(m);
      if (m.video) {
        c.send({ video: m.video, slot: m.slot });
        return;
      }
      const data = new Uint8Array(file.data);
      c.send({
        start: true,
        slot: m.slot,
        request: file.request,
        addedBy: file.addedBy,
        trackId: file.trackId,
        owner: file.owner,
        size: data.length,
        name: file.name,
        type: file.type,
      });
      for (let i = 0; i < data.length; i += 8192) {
        while (c.open && !c.kicked && c.dataChannel.bufferedAmount > 256 * 1024)
          await new Promise((r) => setTimeout(r, 20));
        if (!c.open || c.kicked) return;
        c.send({
          part: btoa(String.fromCharCode(...data.subarray(i, i + 8192))),
        });
      }
    });
    outbound.set(
      c,
      work.catch(() => notice("File transfer interrupted")),
    );
    return work;
  }
  const outbound = new WeakMap(),
    inbound = new WeakMap();
  function receive(c, m) {
    if (m.start) {
      if (Number.isInteger(m.size) && m.size > 0 && m.size <= max)
        inbound.set(c, {
          name: m.name,
          slot: m.slot,
          request: m.request,
          addedBy: m.addedBy,
          trackId: m.trackId,
          owner: m.owner,
          type: m.type,
          offset: 0,
          data: new Uint8Array(m.size),
        });
    }
    const f = inbound.get(c);
    if (!f || typeof m.part !== "string" || m.part.length > 12000) return;
    try {
      const text = atob(m.part);
      if (text.length > f.data.length - f.offset) throw Error();
      for (let j = 0; j < text.length; j++)
        f.data[f.offset++] = text.charCodeAt(j);
      if (f.offset === f.data.length) {
        inbound.delete(c);
        return {
          slot: f.slot,
          request: f.request,
          addedBy: f.addedBy,
          trackId: f.trackId,
          owner: f.owner,
          name: f.name,
          type: f.type,
          data: f.data.buffer,
        };
      }
    } catch {
      inbound.delete(c);
    }
  }
  function broadcast() {
    polls.check(room, tracks);
    room.total = tracks.length;
    room.ids = tracks.map(t => t.trackId);
    room.count = clients.size + 1;
    const members = [...clients].sort((a, b) => a.joined - b.joined);
    room.names = [myName, ...members.map((c) => c.displayName)];
    room.order = members.map((c) => c.peer);
    for (const [rank, c] of members.entries())
      send(c, { state: { ...room, rank, myOwner: c.owner } });
    deliver({ ...room, kickIds: members.map(c => c.kickId) });
  }
  function control(d) {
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
        tracks[d.index].video &&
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
  function releaseFile(index, t) {
    const [file] = files.splice(index, 1);
    if (!file.video) {
      bytes -= file.data.byteLength;
      URL.revokeObjectURL(t.src);
      discardAudio(t.cacheId);
    }
  }
  function remove(id, client) {
    if (!room || host || handoff) return;
    const result = removeEntry(room, tracks, id, !client, client?.owner);
    if (!result) return;
    const { index, current, track } = result;
    releaseFile(index, track);
    room.revision = crypto.randomUUID();
    for (const c of clients) send(c, { removed: id });
    if (!current) return broadcast();
    clearTimeout(timer);
    if (!tracks.length) return broadcast();
    room.waiting = true;
    control({ index: room.index, position: 0, playing: room.playing });
  }
  function place(t, entry, slot) {
    const pos =
      host && Number.isInteger(slot)
        ? slot
        : host
          ? tracks.length
          : insertion(tracks, room.index, t.request);
    if (!host) room.revision = crypto.randomUUID();
    tracks.splice(pos, 0, t);
    files.splice(pos, 0, entry);
    if (!host) {
      for (const c of clients)
        send(c, t.video ? { video: t, slot: pos } : { file: entry, slot: pos });
    } else if (latest) deliver(latest);
  }
  function addVideo(item, slot, sender = myName, owner = null) {
    const session = peer;
    serial = serial.then(() => {
      if (peer !== session || !peer) return;
      for (const data of Array.isArray(item) ? item : [item]) {
        const t = videoTrack(data, tracks.length);
        if (!t) break;
        t.trackId = host ? data.trackId : crypto.randomUUID();
        t.owner = host ? data.owner : owner;
        t.addedBy = host ? cleanName(data.addedBy) : sender;
        t.request = host ? !!data.request : !Array.isArray(item);
        place(t, t, slot);
      }
      if (!host) broadcast();
    });
  }
  function add(file, sender = myName, owner = null) {
    const session = peer;
    const work = serial.then(async () => {
      if (!session || session !== peer) return;
      if (
        tracks.length >= 250 ||
        !(file?.data instanceof ArrayBuffer) ||
        file.data.byteLength > max ||
        bytes + file.data.byteLength > 100 * 1024 * 1024 ||
        typeof file.name !== "string" ||
        !/^audio\/[a-z0-9.+-]+$/i.test(file.type)
      )
        throw Error();
      const src = URL.createObjectURL(
        new Blob([file.data], { type: file.type }),
      );
      const audio = new Audio();
      const duration = await new Promise((resolve) => {
        const stop = setTimeout(() => resolve(0), 15000);
        audio.onloadedmetadata = () => {
          clearTimeout(stop);
          resolve(audio.duration);
        };
        audio.onerror = () => {
          clearTimeout(stop);
          resolve(0);
        };
        audio.preload = "metadata";
        audio.src = src;
      });
      if (
        session !== peer ||
        !Number.isFinite(duration) ||
        duration < 1 ||
        duration > 7200
      ) {
        URL.revokeObjectURL(src);
        throw Error();
      }
      let cacheId;
      if (!host && typeof window !== "undefined") {
        cacheId = crypto.randomUUID();
        try {
          await cacheAudio(cacheId, {
            data: file.data,
            name: file.name,
            type: file.type,
          });
        } catch {
          notice(
            "Browser storage unavailable. This upload won't survive a refresh.",
          );
        }
        if (session !== peer) {
          URL.revokeObjectURL(src);
          return;
        }
      }
      bytes += file.data.byteLength;
      const trackId = host ? file.trackId : crypto.randomUUID();
      if (host) owner = file.owner;
      const addedBy = host ? cleanName(file.addedBy) : sender;
      const request = host ? !!file.request : true;
      place(
        {
          request,
          addedBy,
          trackId,
          owner,
          cacheId,
          src,
          title: file.name.slice(0, 90),
          artist: "Room upload",
          art: tracks.length % 9,
          duration,
        },
        { ...file, request, addedBy, trackId, owner },
        file.slot,
      );
      if (!host) broadcast();
    });
    serial = work.catch(() => {});
    return work;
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
        for (const file of files)
          send(c, file.video ? { video: file } : { file });
      broadcast();
    });
    c.on("data", async (m) => {
      if (!m) return;
      if (!c.owner) c.owner = await identity;
      if (!clients.has(c)) return;
      if (m.remove) remove(m.remove, c);
      if (m.control) polls.ask(c, m.control, room, tracks);
      if (m.vote) polls.vote(c, m.vote, room, tracks);
      if (m.clock) send(c, { now: Date.now() });
      if (m.video && !Array.isArray(m.video)) addVideo(m.video, undefined, c.displayName, c.owner);
      const file = receive(c, m);
      if (file) add(file, c.displayName, c.owner).catch(() => send(c, { invalid: true }));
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
      index: 0,
      position: 0,
      at: Date.now(),
      playing: false,
      count: 1,
      locked: !!data.restore?.locked,
      allowed: data.restore?.allowed || [],
      revision: data.restore?.revision || crypto.randomUUID(),
    };
    joining = cb;
    const id = "groovedeck-v13-" + code;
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
              files.push(t);
            } else if (entry.file) {
              const { file, ...t } = entry;
              t.trackId ||= crypto.randomUUID();
              t.src = URL.createObjectURL(
                new Blob([file.data], { type: file.type }),
              );
              bytes += file.data.byteLength;
              tracks.push(t);
              files.push({ ...file, request: t.request, addedBy: t.addedBy, trackId: t.trackId, owner: t.owner });
            }
          }
        }
        ready();
        if (saved && tracks[saved.index]) {
          const elapsed =
            saved.playing && !saved.waiting
              ? (Date.now() - saved.at) / 1000
              : 0;
          control({
            index: saved.index,
            playing: saved.playing,
            position: saved.position + elapsed,
          });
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
    if (!activeState?.playing || !tracks.length) return;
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
      ping = null;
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
      // Upload bytes already reside on every listener. Persist only the
      // promoted host's copy for same-tab refresh recovery.
      for (const [i, file] of files.entries()) {
        if (file.video || typeof window === "undefined") continue;
        const track = tracks[i],
          cacheId = crypto.randomUUID();
        cacheAudio(cacheId, {
          data: file.data,
          name: file.name,
          type: file.type,
        })
          .then(() => {
            if (peer !== candidate) return;
            track.cacheId = cacheId;
            deliver({ ...activeState });
          })
          .catch(() => notice("Uploads may not survive a refresh"));
      }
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
    let missed = 0, watching = false;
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
          clearInterval(watchdog);
          watchdog = setInterval(() => {
            if (host !== c || handoff) return;
            if (!c.open || missed >= 3) return migrate(id, false);
            missed++;
            send(c, { clock: true });
          }, 1500);
          watchdog.unref?.();
        }
        deliver(m.state);
      }
      if (Number.isFinite(m.now) && ping) {
        clockOffset = m.now - (Date.now() + ping.start) / 2;
        ping.callback(null, m.now);
        ping = null;
      }
      if (m.removed) {
        serial = serial.then(() => {
          if (peer !== p || host !== c) return;
          const i = tracks.findIndex(t => t.trackId === m.removed);
          if (i >= 0) releaseFile(i, tracks.splice(i, 1)[0]);
          if (latest) deliver(latest);
        });
      }
      if (m.video && !Array.isArray(m.video)) addVideo(m.video, m.slot);
      const file = receive(c, m);
      if (file)
        add(file).catch(() => {
          if (peer === p && host === c)
            fail("Cannot load a shared track on this device.");
        });
      if (m.invalid) notice("Host couldn't load that file. Try MP3.");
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
      if (host && k === "started" && handoff && activeState?.waiting)
        deliver({
          ...activeState,
          waiting: false,
          at: Date.now() + clockOffset,
        });
      if (
        host &&
        (k === "ended" || k === "audioEnd") &&
        activeState?.index === d
      ) {
        endedIndex = d;
        if (handoff) advanceLocally();
      }
      if (handoff && ["control", "playlist", "video", "remove"].includes(k))
        return notice("Switching host. Try again shortly.");
      if (k === "lock" && room && !host && !handoff && typeof d === "boolean") {
        room.locked = d;
        room.allowed = d ? [...clients].map(c => c.owner).filter(Boolean) : [];
        broadcast();
      }
      if (k === "vote" && room && !handoff) {
        if (host) send(host, { vote: d });
        else polls.vote(null, d, room, tracks);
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
      if (k === "started" && !host && room?.waiting && room.index === d) {
        room.waiting = false;
        room.at = Date.now();
        broadcast();
      }
      if (k === "ended" && !host && room?.playing && room.index === d)
        control({
          index: (d + 1) % tracks.length,
          playing: tracks.length > 1,
          position: 0,
        });
      if (k === "control") {
        if (host) send(host, { control: d });
        else if (room) polls.ask(null, d, room, tracks);
      }
      if (k === "clock") {
        if (host) {
          ping = { callback: d, start: Date.now() };
          send(host, { clock: true });
        } else d(null, Date.now());
      }
    },
    async share(file) {
      if (handoff) throw Error("Host switching");
      const session = peer;
      const item = {
        name: file.name.replace(/\.[^.]+$/, ""),
        type: file.type,
        data: await file.arrayBuffer(),
      };
      if (!session || peer !== session) throw Error();
      if (host) await send(host, { file: item });
      else await add(item);
    },
  };
}
