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
    document.getElementById("stage").hidden = !!id;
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
  return { sync, select };
}
