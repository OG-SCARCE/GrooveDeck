import { driftCorrection, tolerance } from "./sync.js?v=40";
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
  reference = position,
  authority = () => false,
  playing,
  waiting,
  started,
  change,
  ended,
  duration,
  metadata,
  playbackChanged = () => {},
}) {
  const screen = document.getElementById("screen");
  let selected, localVolume;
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
  let player,
    fresh = false,
    joiningLive = false,
    switching = false,
    heardCurrent = false,
    finished = false,
    ready = false,
    version = 0,
    blocked = false,
    requested = false,
    failed = false;
  let lastTime, stalledAt, lastReport, lastSent, interruption, lastSeek = 0;
  const drift = driftCorrection();
  function resetCheck() {
    drift.reset();
    lastTime = stalledAt = lastReport = interruption = undefined;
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
  // Cue a new track silently or align a paused player at the checkpoint.
  function prepare(status, delay) {
    if (delay === "ad") return;
    if (blocked) return report("rejoining");
    if (status === 3) {
      if (delay === "ready") report("aligning");
      return;
    }
    if (status === 1) {
      requested = false;
      player.pauseVideo();
      return;
    }
    if (status === 5) {
      // cueVideoById has prepared the requested track without audible playback.
      requested = false;
      if (delay !== "ready") report("ready");
      return;
    }
    if (status !== 2) {
      if (delay === "ready") report("aligning");
      if (!requested) {
        requested = true;
        player.cueVideoById(selected, position());
      }
      return;
    }
    requested = false;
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
  // YouTube may still expose the previous track immediately after loadVideoById.
  function currentVideo() {
    const id = player.getVideoData?.()?.video_id;
    return !id || id === selected;
  }
  function check() {
    if (!shared() || !playing()) return resetCheck();
    if (calibrating()) return;
    const delay = hold();
    if (failed) return report("error");
    if (blocked) return report("rejoining");
    if (finished) return;
    const now = Date.now();
    const available = ready && !switching && currentVideo();
    const status = available ? player.getPlayerState() : -1;
    if (status === 0 && heardCurrent) return; // sync handles the ended state.
    if (delay && delay !== "loading" && delay !== "blocked" && delay !== "ad") {
      lastTime = stalledAt = undefined;
      if (available) prepare(status, delay);
      return;
    }
    // The iframe has no ad-ended event. Only a progressing playhead on
    // the selected song is evidence that we can catch up.
    const time = available ? player.getCurrentTime() : undefined;
    const moving = status === 1 && Number.isFinite(time) && lastTime !== undefined && time > lastTime + 0.05;
    lastTime = time;
    if (!moving) {
      stalledAt ??= now;
      if (now - stalledAt >= 1000) {
        interruption ??= "loading";
        report(interruption);
      }
      return;
    }
    stalledAt = now;
    if (delay && !interruption) return report("aligning");
    const target = reference();
    if (interruption) {
      interruption = undefined;
      requested = true;
      if (!waiting() && !delay) {
        const seek = drift.target(performance.now(), time, target, player.getDuration(), false, true);
        if (seek !== undefined) player.seekTo(seek, true);
      }
      return report(delay ? "aligning" : "syncing");
    }
    report(Math.abs(time - target) <= (authority() ? 1.2 : tolerance) ? "synced" : "syncing");
  }
  // The iframe cannot distinguish a system pause from a tap. Only
  // GrooveDeck's explicit transport controls should request a room pause.
  function pauseHere() {
    switching = requested = false;
    blocked = true;
    playbackChanged();
    report("rejoining");
  }
  function foreground() {
    if (document.hidden || !ready || failed || !playing() ||
        finished || hold() || !currentVideo()) return;
    // Mobile browsers may suspend JS before delivering the pause event.
    if (!blocked && player.getPlayerState() === 2 && (requested || switching)) pauseHere();
    if (blocked) unlock();
  }
  function finishTrack() {
    if (finished || !playing() || hold() || blocked) return;
    finished = true;
    ended();
  }
  function sync() {
    if (!ready || failed) return;
    if (switching) {
      // Recover if a throttled tab missed the playing or cued event.
      if (![1, 5].includes(player.getPlayerState()) ||
          player.getVideoData?.()?.video_id !== selected) return;
      switching = false;
      requested = player.getPlayerState() === 1;
    }
    if (finished && playing()) return;
    if (!playing()) finished = false;
    const status = player.getPlayerState();
    const length = player.getDuration();
    if (length > 0) duration(length);
    const delay = hold();
    if (!playing()) {
      fresh = false;
      requested = false;
      if (status === 1 || status === 3) player.pauseVideo();
      blocked = false;
      resetCheck();
      return;
    }
    if (calibrating()) return;
    if (fresh) {
      fresh = false;
      // Resolve the live position after clock calibration, including reloads.
      const live = reference();
      if (!delay && live > 0.2 && player.loadVideoById && status !== 1) {
        joiningLive = switching = true;
        player.loadVideoById(selected, live);
        return;
      }
    }
    if (delay && delay !== "loading" && delay !== "blocked") {
      drift.reset();
      return prepare(status, delay);
    }
    if (blocked || status === 3) return;
    // A delayed or missing end event must not strand the queue. Confirm
    // playback first so a stale ENDED state cannot skip a new selection.
    if (status === 0 && heardCurrent && !waiting() &&
        player.getVideoData?.()?.video_id === selected) return finishTrack();
    if (interruption && (status === 1 || requested)) return;
    if (status === 1 && !currentVideo()) return;
    if (status === 1) heardCurrent = true;
    if (!delay && status === 1 && waiting()) {
      started();
      return;
    }
    const target = reference();
    if (status !== 1 && !requested) {
      requested = true;
      player.playVideo();
    }
    if (!delay && status === 1) {
      const actual = player.getCurrentTime();
      const seek = shared() ? drift.target(performance.now(), actual, target, length, authority())
        : Math.abs(actual - target) > 0.8 && target < length ? target : undefined;
      if (seek !== undefined) player.seekTo(seek, true);
    }
  }
  async function select(id, rebuild = false) {
    resetCheck();
    joiningLive = fresh = false;
    selected = id;
    heardCurrent = switching = finished = false;
    // Keep the same iframe and its playback session across queue transitions.
    if (id && ready && !failed && !rebuild) {
      const start = Math.max(0, position());
      const play = playing() && !hold() && !calibrating();
      blocked = requested = false;
      switching = true;
      try {
        if (play) player.loadVideoById(id, start);
        else player.cueVideoById(id, start);
        return;
      } catch {
        switching = false;
      }
    }
    const token = ++version;
    try { player?.destroy(); } catch { /* The iframe may already be gone. */ }
    player = null;
    ready = blocked = requested = failed = false;
    screen.hidden = !id;
    screen.replaceChildren();
    if (!id) return;
    try {
      const YT = await loadAPI();
      if (token !== version) return;
      const frame = document.createElement("div");
      frame.id = "frame";
      screen.replaceChildren(frame);
      player = new YT.Player(frame, {
        videoId: id,
        playerVars: { playsinline: 1, origin: location.origin },
        events: {
          onReady: () => {
            if (token !== version) return;
            ready = true;
            if (localVolume !== undefined) setVolume(localVolume);
            fresh = true;
            sync();
          },
          onAutoplayBlocked: () => {
            if (token === version && playing() && player.getPlayerState() !== 1) {
              pauseHere();
              notice("Autoplay blocked. Tap Play on this device to sync.");
            }
          },
          onError: () => {
            if (token === version) {
              switching = false;
              failed = true;
              blocked = false;
              playbackChanged();
              report("error");
              notice("YouTube playback unavailable. Choose another track.");
            }
          },
          onStateChange: (e) => {
            if (token !== version || !currentVideo()) return;
            if (switching) {
              if (e.data !== 1 && e.data !== 5) return;
              switching = false;
              if (e.data === 5) return sync();
              requested = true;
              if (!playing()) return sync();
            }
            if (e.data === 5) {
              requested = false;
              return sync();
            }
            if (e.data === 3 && hold() === "ready") report("aligning");
            if (e.data === 1) {
              const unlocked = blocked || joiningLive;
              joiningLive = false;
              blocked = false;
              if (unlocked) {
                requested = true;
                playbackChanged();
                resetCheck();
                const live = reference();
                if (!waiting() && Math.abs(player.getCurrentTime() - live) > tolerance)
                  player.seekTo(live, true);
                report(hold() ? "aligning" : "syncing");
              }
              const info = player.getVideoData?.();
              if (info?.title) metadata(info.title, info.author);
              if (!playing()) change(true, player.getCurrentTime());
              else sync();
            }
            if (e.data === 2 && playing() && requested && !blocked && !hold()) {
              if (player.getPlayerState() !== 2) return;
              if (shared() || document.hidden) return pauseHere();
              if (interruption) return;
              requested = false;
              change(false, player.getCurrentTime());
            }
            if (e.data === 0) finishTrack();
          },
        },
      });
    } catch {
      if (token === version) {
        failed = true;
        report("error");
        notice("YouTube player unavailable. Check your connection.");
      }
    }
  }
  // Retry inside the local click gesture, without sending a room control.
  function unlock() {
    if (blocked && ready && !failed && playing()) player.playVideo();
  }
  function resync() {
    if (!ready || failed) return notice("Wait for the player to load.");
    if (switching) return select(selected, true);
    blocked = requested = finished = false;
    drift.reset();
    if (interruption) {
      interruption = undefined;
      report("syncing");
    }
    if (!waiting() && reference() < player.getDuration()) player.seekTo(reference(), true);
    sync();
  }
  function isPlaying() {
    return ready && !failed && !switching && !finished && player?.getPlayerState() === 1;
  }
  const playhead = () => !interruption && isPlaying() && currentVideo() ? player.getCurrentTime() : undefined;
  return { foreground, unlock, isBlocked: () => blocked, playhead, sync, select, resync, check, resetCheck, setVolume, volume, isPlaying };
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
