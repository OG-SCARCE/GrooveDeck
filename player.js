import { driftCorrection, tolerance } from "./sync.js?v=32";
const apis = new WeakMap();
function loadAPI(view = window) {
  if (view.YT?.Player) return Promise.resolve(view.YT);
  if (!apis.has(view)) {
    const doc = view.document;
    const api = new Promise((resolve, reject) => {
      const script = doc.createElement("script");
      const timer = setTimeout(() => reject(Error()), 18000);
      view.onYouTubeIframeAPIReady = () => {
        clearTimeout(timer);
        resolve(view.YT);
      };
      script.src = "https://www.youtube.com/iframe_api";
      script.onerror = () => {
        clearTimeout(timer);
        reject(Error());
      };
      doc.head.append(script);
    }).catch(e => {
      apis.delete(view);
      throw e;
    });
    apis.set(view, api);
  }
  return apis.get(view);
}
export function youtube({
  notice,
  shared,
  calibrating = () => false,
  hold,
  reportDelay,
  position,
  playing,
  waiting,
  started,
  change,
  ended,
  duration,
  metadata,
  layout = () => {},
}) {
  const screen = document.getElementById("screen");
  let external, pending, openingTimer, selected, localVolume;
  function setVolume(value) {
    localVolume = Math.max(0, Math.min(100, value));
    if (!ready || failed) return;
    if (localVolume && player.isMuted?.()) player.unMute?.();
    player.setVolume?.(localVolume);
  }
  function volume() {
    if (!ready || failed) return localVolume ?? 100;
    return player.isMuted?.() ? 0 : player.getVolume?.() ?? localVolume ?? 100;
  }
  function closeWindow() {
    clearTimeout(openingTimer);
    const target = external || pending;
    external = pending = null;
    target?.close();
  }
  function dock() {
    if (!external && !pending) return;
    closeWindow();
    select(selected);
    layout();
  }
  function popOut() {
    if (external || pending) return dock();
    const view = window.open("./watch.html", "_blank",
      "popup=yes,width=400,height=240,resizable=yes");
    if (!view) return notice("Allow pop-ups to move the YouTube player.");
    pending = view;
    openingTimer = setTimeout(() => {
      if (pending === view) {
        closeWindow();
        notice("Couldn’t open the player window.");
      }
    }, 8000);
  }
  function connectWindow(event) {
    if (!pending || event.source !== pending || event.origin !== location.origin ||
        event.data !== "groovedeck-player-ready") return;
    clearTimeout(openingTimer);
    external = pending;
    pending = null;
    external.addEventListener("pagehide", () => {
      if (external === event.source) dock();
    }, { once: true });
    select(selected);
    layout();
  }
  window.addEventListener?.("message", connectWindow);
  window.addEventListener?.("pagehide", closeWindow);
  let player,
    ready = false,
    version = 0,
    blocked = false,
    requested = false,
    failed = false;
  let lastTime, stalledAt, lastReport, lastSent, lastSeek = 0;
  const drift = driftCorrection();
  function resetCheck() {
    drift.reset();
    lastTime = stalledAt = lastReport = undefined;
    lastSeek = 0;
  }
  function report(reason) {
    if (!shared() || !playing()) return;
    const now = Date.now();
    if (lastReport === reason && now - lastSent < 2000) return;
    lastReport = reason;
    lastSent = now;
    reportDelay(reason);
  }
  // A paused player is ready only after seeking to the shared checkpoint.
  function prepare(status, delay) {
    if (delay === "ad") return;
    if (blocked) return report("blocked");
    if (status === 3) {
      if (delay === "ready") report("aligning");
      return;
    }
    if (status === 1) {
      requested = false;
      player.pauseVideo();
      return;
    }
    if (status !== 2) {
      if (delay === "ready") report("aligning");
      if (!requested) {
        requested = true;
        player.playVideo();
      }
      return;
    }
    const diff = Math.abs(player.getCurrentTime() - position());
    if (diff <= tolerance || (lastSeek && diff <= 0.35 && Date.now() - lastSeek >= 800)) {
      if (delay !== "ready") report("ready");
    } else {
      if (delay === "ready") report("aligning");
      if (Date.now() - lastSeek > 800) {
        lastSeek = Date.now();
        player.seekTo(position(), true);
      }
    }
  }
  function check() {
    if (!shared() || !playing() || calibrating()) return resetCheck();
    const delay = hold();
    if (delay === "ad") return;
    if (failed) return report("error");
    if (blocked) return report("blocked");
    const now = Date.now();
    const status = ready ? player.getPlayerState() : -1;
    if (delay && delay !== "loading" && delay !== "blocked") {
      lastTime = stalledAt = undefined;
      if (ready) prepare(status, delay);
      return;
    }
    const time = ready ? player.getCurrentTime() : 0;
    const moving = status === 1 && lastTime !== undefined && time > lastTime + 0.05;
    lastTime = time;
    if (moving) {
      stalledAt = now;
      if (delay) report("aligning");
      else report(Math.abs(time - position()) <= tolerance ? "synced" : "syncing");
    } else {
      stalledAt ??= now;
      if (!delay && now - stalledAt >= 2000) report("loading");
    }
  }
  function sync() {
    if (!ready || failed) return;
    const status = player.getPlayerState();
    const length = player.getDuration();
    if (length > 0) duration(length);
    const delay = hold();
    if (!playing()) {
      requested = false;
      if (status === 1 || status === 3) player.pauseVideo();
      blocked = false;
      resetCheck();
      return;
    }
    if (calibrating()) return;
    if (delay && delay !== "loading" && delay !== "blocked") {
      drift.reset();
      return prepare(status, delay);
    }
    if (blocked || status === 3) return;
    if (!delay && status === 1 && waiting()) {
      started();
      return;
    }
    const target = position();
    if (status !== 1 && !requested) {
      requested = true;
      player.playVideo();
    }
    if (!delay && status === 1) {
      const actual = player.getCurrentTime();
      const seek = shared() ? drift.target(performance.now(), actual, target, length)
        : Math.abs(actual - target) > 0.8 && target < length ? target : undefined;
      if (seek !== undefined) player.seekTo(seek, true);
    }
  }
  async function select(id) {
    resetCheck();
    const token = ++version;
    selected = id;
    try { player?.destroy(); } catch { /* The player window was closed. */ }
    if (!id) closeWindow();
    player = null;
    ready = blocked = requested = failed = false;
    screen.hidden = !id || !!external;
    screen.replaceChildren();
    if (!id) return;
    try {
      const view = external || window;
      const doc = external ? external.document : document;
      const container = external ? doc.getElementById("player") : screen;
      const YT = await loadAPI(view);
      if (token !== version) return;
      const frame = doc.createElement("div");
      frame.id = "frame";
      container.replaceChildren(frame);
      player = new YT.Player(frame, {
        videoId: id,
        playerVars: { playsinline: 1, origin: location.origin },
        events: {
          onReady: () => {
            if (token !== version) return;
            ready = true;
            if (localVolume !== undefined) setVolume(localVolume);
            sync();
          },
          onAutoplayBlocked: () => {
            if (token === version) {
              blocked = true;
              report("blocked");
              notice("Tap play in YouTube to join playback");
            }
          },
          onError: () => {
            if (token === version) {
              failed = true;
              report("error");
              notice("YouTube playback unavailable. Choose another track.");
            }
          },
          onStateChange: (e) => {
            if (token !== version) return;
            if (e.data === 3 && hold() === "ready") report("aligning");
            if (e.data === 1) {
              blocked = false;
              const info = player.getVideoData?.();
              if (info?.title) metadata(info.title, info.author);
              if (!playing()) change(true, player.getCurrentTime());
              else sync();
            }
            if (e.data === 2 && playing() && requested && !hold()) {
              requested = false;
              change(false, player.getCurrentTime());
            }
            if (e.data === 0 && playing() && !hold()) ended();
          },
        },
      });
    } catch {
      if (token === version) {
        if (external) return dock();
        failed = true;
        report("error");
        notice("YouTube player unavailable. Check your connection.");
      }
    }
  }
  function resync() {
    if (!ready || failed) return notice("Wait for the player to load.");
    blocked = requested = false;
    drift.reset();
    if (!waiting() && position() < player.getDuration()) player.seekTo(position(), true);
    sync();
  }
  function isPlaying() {
    return ready && !failed && player?.getPlayerState() === 1;
  }
  return { sync, select, resync, check, resetCheck, popOut, setVolume, volume, isPlaying, detached: () => !!external };
}

// Cue the public playlist in the visible YouTube player. No account or key.
export async function readPlaylist(list, container, signal) {
  const YT = await loadAPI();
  signal.throwIfAborted();
  return new Promise((resolve, reject) => {
    const frame = document.createElement("div");
    container.replaceChildren(frame);
    let player,
      poll,
      done = false;
    const fail = () => finish([]);
    const timeout = setTimeout(fail, 25000);
    function finish(ids) {
      if (done) return;
      done = true;
      clearInterval(poll);
      clearTimeout(timeout);
      signal.removeEventListener("abort", fail);
      player?.destroy();
      container.replaceChildren();
      if (ids.length) resolve(ids);
      else
        reject(
          Error(
            "YouTube couldn’t load this playlist. Try a public or unlisted playlist with embedding enabled.",
          ),
        );
    }
    signal.addEventListener("abort", fail, { once: true });
    player = new YT.Player(frame, {
      width: "100%",
      height: "220",
      playerVars: { origin: location.origin, playsinline: 1 },
      events: {
        onReady: () => {
          if (done) return;
          player.cuePlaylist({ listType: "playlist", list, index: 0 });
          poll = setInterval(() => {
            const ids = player
              .getPlaylist()
              ?.filter((id) => /^[\w-]{11}$/.test(id));
            if (ids?.length) finish(ids);
          }, 400);
        },
        onError: fail,
      },
    });
  });
}
