import { cleanName, cleanParty, cleanSong } from "./names.js?v=26";
// A temporary PeerJS directory runs in an open host tab. Keep it separate
// from the playback peers so losing the directory never ends a room.
const address = "groovedeck-open-parties-v2";
const heartbeat = 5000;

function summary(entry) {
  if (!entry || typeof entry.code !== "string" || !/^[A-F0-9]{8}$/.test(entry.code) ||
      !Number.isInteger(entry.count) || entry.count < 1 || entry.count >= 8) return null;
  return {
    code: entry.code, count: entry.count, playing: !!entry.playing,
    partyName: cleanParty(entry.partyName) || "Listening party",
    hostName: cleanName(entry.hostName) || "Listener",
    song: cleanSong(entry.song), hasTrack: !!entry.hasTrack,
    ...(entry.hasTrack && typeof entry.video === "string" && /^[-\w]{11}$/.test(entry.video)
      ? { video: entry.video } : {}),
  };
}

function serve(peer, ownParty) {
  const channels = new Map();
  function refresh(target) {
    const live = new Map();
    for (const { party } of channels.values()) if (party) live.set(party.code, party);
    live.set(ownParty.code, ownParty);
    const rooms = [...live.values()].slice(0, 200);
    for (const [c, item] of channels) if (c.open && item.viewer && (!target || target === c)) c.send({ rooms });
  }
  peer.on("connection", c => {
    if (channels.size >= 256) return c.close();
    const item = { last: Date.now(), viewer: c.metadata?.browse === true };
    channels.set(c, item);
    const drop = () => { if (channels.delete(c) && item.party) refresh(); };
    c.on("close", drop);
    c.on("error", drop);
    c.on("data", data => {
      if (!channels.has(c)) return;
      item.last = Date.now();
      if (item.viewer) return refresh(c);
      const next = summary(data?.party);
      if (JSON.stringify(next) !== JSON.stringify(item.party)) {
        item.party = next;
        refresh();
      }
      if (c.open) c.send({ ack: true });
    });
  });
  const timer = setInterval(() => {
    for (const [c, item] of channels) {
      if (Date.now() - item.last > heartbeat * 4) {
        channels.delete(c);
        c.close();
      }
    }
    refresh();
  }, heartbeat);
  return {
    update(party) { ownParty = party; refresh(); },
    stop() { clearInterval(timer); channels.clear(); }
  };
}

function connectDirectory(initialParty, render) {
  let party = initialParty, peer, connection, hub, retryTimer, timeout, pulse, stopped;
  function clear() {
    clearTimeout(retryTimer);
    clearTimeout(timeout);
    clearInterval(pulse);
    hub?.stop();
    const old = peer;
    peer = connection = hub = null;
    old?.destroy();
  }
  function retry(elect = false, empty = false) {
    if (stopped) return;
    clear();
    if (render) render([], empty ? "" : "Reconnecting… You can still join by code.");
    retryTimer = setTimeout(() => start(elect), elect ? 200 + Math.random()*450 : party ? 1500 : 4500);
  }
  function send() {
    if (connection?.open) connection.send(party ? { party } : { browse: true });
  }
  function start(elect) {
    if (stopped) return;
    const p = peer = new Peer(elect ? address : undefined, { secure: true });
    const lost = () => { if (peer === p) retry(); };
    timeout = setTimeout(lost, 14000);
    p.on("error", error => {
      if (peer !== p) return;
      if (elect && error.type === "unavailable-id") {
        clear();
        retryTimer = setTimeout(() => start(false), 150);
        return;
      }
      const absent = error.type === "peer-unavailable";
      retry(!!party && absent && !elect, absent);
    });
    p.on("disconnected", lost);
    p.on("close", lost);
    p.on("open", () => {
      if (peer !== p) return;
      if (elect) {
        clearTimeout(timeout);
        hub = serve(p, party);
        return;
      }
      const c = connection = p.connect(address, {
        reliable: true, serialization: "json", metadata: {browse: !party}
      });
      c.on("close", lost);
      c.on("error", lost);
      c.on("open", () => {
        if (peer !== p) return;
        send();
        pulse = setInterval(send, heartbeat);
      });
      c.on("data", message => {
        if (peer !== p) return;
        clearTimeout(timeout);
        timeout = setTimeout(lost, heartbeat * 4);
        if (render && Array.isArray(message?.rooms))
          render(message.rooms.slice(0,200).map(summary).filter(Boolean));
      });
    });
  }
  start(!!party);
  return {
    update(next) {
      if (JSON.stringify(next) === JSON.stringify(party)) return;
      party = next;
      if (hub) hub.update(next);
      else send();
    },
    stop() {
      stopped = true;
      if (party && connection?.open) connection.send({party:null});
      clear();
    }
  };
}

export function partyDirectory(socket) {
  let listing, lastCredit;
  return {
    publish(state, title) {
      const track = state.tracks?.[state.index];
      const song = track ? cleanSong(title || track.title) : "";
      if (!socket.peerRoom) {
        if (state.isHost && song && track.trackId && song !== track.title &&
            lastCredit !== track.trackId + song) {
          lastCredit = track.trackId + song;
          socket.emit("songTitle", { id: track.trackId, song });
        }
        return;
      }
      const party = state.isHost && !state.locked && summary({
        code: state.code, count: state.count, playing: state.playing && !state.held,
        partyName: state.partyName, hostName: state.names?.[0] || state.name,
        song, hasTrack: !!track, video: track?.video
      });
      if (!party) {
        listing?.stop();
        listing = null;
      } else if (listing) listing.update(party);
      else listing = connectDirectory(party);
    },
    browse(render) {
      if (socket.peerRoom) {
        const viewer = connectDirectory(null, render);
        return () => viewer.stop();
      }
      let closed = false;
      const poll = () => socket.timeout(4000).emit("parties", (error, rooms) => {
        if (!closed) render(rooms || [], error ? "Couldn’t load rooms. Try again." : "");
      });
      poll();
      const timer = setInterval(poll, 3000);
      return () => { closed = true; clearInterval(timer); };
    }
  };
}
