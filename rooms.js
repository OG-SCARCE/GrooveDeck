import { cacheAudio } from "./resume.js";
import { videoTrack, insertion } from "./videos.js?v=5";
import { catalog } from "./catalog.js";

// The host owns the playback clock. Only send track numbers over the wire,
// never a remote URL or another browser's blob URL.
export function createRooms(notice) {
  const handlers = {},
    clients = new Set(),
    tracks = [],
    files = [];
  let peer,
    host,
    room,
    timer,
    timeout,
    joining,
    ping,
    bytes = 0,
    latest,
    serial = Promise.resolve();
  const max = 25 * 1024 * 1024;
  function clear() {
    clearTimeout(timer);
    clearTimeout(timeout);
    const old = peer;
    peer = host = room = joining = latest = ping = null;
    serial = Promise.resolve();
    clients.clear();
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
    if (s.total !== tracks.length || (tracks.length && !tracks[s.index]))
      return;
    handlers.state({
      ...s,
      isHost: !host,
      code: room.code,
      tracks: [...tracks],
    });
  }
  function send(c, m) {
    if (!m.file && !m.video) {
      if (c.open) c.send(m);
      return;
    }
    // Keep packets below the WebRTC message limit and serialize each peer's queue.
    const file = m.file;
    const work = (outbound.get(c) || Promise.resolve()).then(async () => {
      if (!c.open) return;
      if (m.video) {
        c.send({ video: m.video, slot: m.slot });
        return;
      }
      const data = new Uint8Array(file.data);
      c.send({
        start: true,
        slot: m.slot,
        request: file.request,
        size: data.length,
        name: file.name,
        type: file.type,
      });
      for (let i = 0; i < data.length; i += 8192) {
        while (c.open && c.dataChannel.bufferedAmount > 256 * 1024)
          await new Promise((r) => setTimeout(r, 20));
        if (!c.open) return;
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
    room.total = tracks.length;
    room.count = clients.size + 1;
    for (const c of clients) send(c, { state: { ...room } });
    deliver({ ...room });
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
  function place(t, entry, slot) {
    const pos =
      host && Number.isInteger(slot)
        ? slot
        : host
          ? tracks.length
          : insertion(tracks, room.index, t.request);
    tracks.splice(pos, 0, t);
    files.splice(pos, 0, entry);
    if (!host) {
      for (const c of clients)
        send(c, t.video ? { video: t, slot: pos } : { file: entry, slot: pos });
    } else if (latest) deliver(latest);
  }
  function addVideo(item, slot) {
    const session = peer;
    serial = serial.then(() => {
      if (peer !== session || !peer) return;
      for (const data of Array.isArray(item) ? item : [item]) {
        const t = videoTrack(data, tracks.length);
        if (!t) break;
        t.request = host ? !!data.request : !Array.isArray(item);
        place(t, t, slot);
      }
      if (!host) broadcast();
    });
  }
  function add(file) {
    const session = peer;
    const work = serial.then(async () => {
      if (!session || session !== peer) return;
      if (
        tracks.length >= 100 ||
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
      const request = host ? !!file.request : true;
      place(
        {
          request,
          cacheId,
          src,
          title: file.name.slice(0, 90),
          artist: "Room upload",
          art: tracks.length % 9,
          duration,
        },
        { ...file, request },
        file.slot,
      );
      if (!host) broadcast();
    });
    serial = work.catch(() => {});
    return work;
  }
  function accept(c) {
    if (host || clients.size >= 7) {
      c.close();
      return;
    }
    c.on("open", () => {
      clients.add(c);
      for (const file of files)
        send(c, file.video ? { video: file } : { file });
      broadcast();
    });
    c.on("data", (m) => {
      if (!clients.has(c) || !m) return;
      if (m.control) control(m.control);
      if (m.clock) send(c, { now: Date.now() });
      if (m.video && !Array.isArray(m.video)) addVideo(m.video);
      const file = receive(c, m);
      if (file) add(file).catch(() => send(c, { invalid: true }));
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
    };
    joining = cb;
    const id = "groovedeck-v5-" + code;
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
      if (joining)
        fail(
          e.type === "peer-unavailable"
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
              t.request = entry.request;
              tracks.push(t);
              files.push(t);
            } else if (entry.file) {
              const { file, ...t } = entry;
              t.src = URL.createObjectURL(
                new Blob([file.data], { type: file.type }),
              );
              bytes += file.data.byteLength;
              tracks.push(t);
              files.push({ ...file, request: t.request });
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
      const c = (host = p.connect(id, {
        reliable: true,
        serialization: "json",
      }));
      c.on("data", (m) => {
        if (peer !== p || !m) return;
        if (m.closed) {
          clear();
          handlers.closed?.();
          return;
        }
        if (m.state) {
          if (joining) ready();
          deliver(m.state);
        }
        if (Number.isFinite(m.now) && ping) {
          ping(null, m.now);
          ping = null;
        }
        if (m.video && !Array.isArray(m.video)) addVideo(m.video, m.slot);
        const file = receive(c, m);
        if (file)
          add(file).catch(() => {
            if (peer === p) fail("Cannot load a shared track on this device.");
          });
        if (m.invalid) notice("Host couldn't load that file. Try MP3.");
      });
      const end = () => {
        if (peer === p) fail("Room closed or host disconnected.");
      };
      c.on("close", end);
      c.on("error", end);
    });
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
      if (k === "leave") {
        if (!host) for (const c of clients) send(c, { closed: true });
        clear();
      }
      if (k === "unload") clear();
      if (k === "playlist" && room && !host && Array.isArray(d))
        addVideo(d.slice(0, 100));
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
        else if (room) control(d);
      }
      if (k === "clock") {
        if (host) {
          ping = d;
          send(host, { clock: true });
        } else d(null, Date.now());
      }
    },
    async share(file) {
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
