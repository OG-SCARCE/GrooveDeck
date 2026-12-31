let api;
function loadAPI() {
  if (window.YT?.Player) return Promise.resolve(window.YT);
  if (!api)
    api = new Promise((resolve, reject) => {
      const script = document.createElement("script");
      const timer = setTimeout(() => reject(Error()), 18000);
      window.onYouTubeIframeAPIReady = () => {
        clearTimeout(timer);
        resolve(window.YT);
      };
      script.src = "https://www.youtube.com/iframe_api";
      script.onerror = () => {
        clearTimeout(timer);
        reject(Error());
      };
      document.head.append(script);
    }).catch((e) => {
      api = null;
      throw e;
    });
  return api;
}
export function youtube({
  notice,
  position,
  playing,
  waiting,
  started,
  change,
  ended,
  duration,
  metadata,
}) {
  const screen = document.getElementById("screen");
  let player,
    ready = false,
    version = 0,
    blocked = false,
    requested = false,
    failed = false;
  function sync() {
    if (!ready || failed) return;
    const status = player.getPlayerState();
    const length = player.getDuration();
    if (length > 0) duration(length);
    if (!playing()) {
      if (status === 1 || status === 3) player.pauseVideo();
      requested = false;
      blocked = false;
      return;
    }
    if (blocked || status === 3) return;
    if (status === 1 && waiting()) {
      started();
      return;
    }
    const target = position();
    if (status !== 1 && !requested) {
      requested = true;
      player.playVideo();
    }
    if (
      status === 1 &&
      Math.abs(player.getCurrentTime() - target) > 1.4 &&
      target < length
    )
      player.seekTo(target, true);
  }
  async function select(id) {
    const token = ++version;
    player?.destroy();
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
      screen.append(frame);
      player = new YT.Player(frame, {
        videoId: id,
        playerVars: { playsinline: 1, origin: location.origin },
        events: {
          onReady: () => {
            if (token !== version) return;
            ready = true;
            sync();
          },
          onAutoplayBlocked: () => {
            if (token === version) {
              blocked = true;
              notice("Tap play in YouTube to join playback");
            }
          },
          onError: () => {
            if (token === version) {
              failed = true;
              notice("YouTube playback unavailable. Choose another track.");
            }
          },
          onStateChange: (e) => {
            if (token !== version) return;
            if (e.data === 1) {
              blocked = false;
              const info = player.getVideoData?.();
              if (info?.title) metadata(info.title, info.author);
              if (!playing()) change(true, player.getCurrentTime());
              else sync();
            }
            if (e.data === 2 && playing() && requested) {
              requested = false;
              change(false, player.getCurrentTime());
            }
            if (e.data === 0 && playing()) ended();
          },
        },
      });
    } catch {
      if (token === version)
        notice("YouTube player unavailable. Check your connection.");
    }
  }
  function resync() {
    if (!ready || failed) return notice("Wait for the player to load.");
    blocked = requested = false;
    if (!waiting() && position() < player.getDuration()) player.seekTo(position(), true);
    sync();
  }
  return { sync, select, resync };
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
