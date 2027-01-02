import { setupHome } from "./home.js?v=67";
import { roomClock } from "./sync.js?v=40";
import { partyDirectory } from "./parties.js?v=27";
import { artistName, lookupCredit, scrollingText } from "./nowPlaying.js?v=22";
import { validTempo, titleTempo, findTempo, beatAt } from "./tempo.js?v=22";
import { ambient, thumbnail } from "./ambient.js?v=50";
import { remember, readSession, forget, hydrate, prune } from "./resume.js?v=38";
import { videoId, videoTrack, playlistId } from "./videos.js?v=13";
import { youtube, readPlaylist } from "./player.js?v=60";
import { cleanName, cleanParty, cleanSong } from "./names.js?v=26";
import { catalog } from "./catalog.js";
const $ = (id) => document.getElementById(id),
  socket = window.io
    ? io()
    : (await import("./rooms.js?v=62")).createRooms(notice),
  audio = $("audio"),
  modal = $("modal");
const directory = partyDirectory(socket);
const paths = {
  alert: "M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0M12 7v6m0 4h.01",
  plus: "M12 4v16M4 12h16",
  note: "M9 17V5l12-2v12M9 9l12-2M9 17a3.5 3 0 1 1-7 0 3.5 3 0 1 1 7 0M21 15a3.5 3 0 1 1-7 0 3.5 3 0 1 1 7 0",
  sun: "M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1 1m12 12 1 1M5 19l1-1M18 6l1-1M17 12a5 5 0 1 1-10 0 5 5 0 1 1 10 0",
  list: "M3 5h17M3 11h10M3 17h6M17 17V10l4-1M17 17a3 2.6 0 1 1-6 0 3 2.6 0 1 1 6 0",
  close: "M6 6l12 12M6 18 18 6",
  moon: "M20.7 14A9 9 0 0 1 10 3.3 9 9 0 1 0 20.7 14Z",
  check: "M4 12l5 5L20 6",
  forward: "M5 5l11 7-11 7zM18 5v14",
  back: "M19 5L8 12l11 7zM6 5v14",
  play: "M6 4l13 8-13 8z",
  pause: "M6 5h4v14H6zM14 5h4v14h-4z",
  lock: "M6 10V7a6 6 0 0 1 12 0v3M5 10h14a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-8a2 2 0 0 1 2-2zm7 5v2",
  copy: "M11 9h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2h-8a2 2 0 0 1-2-2v-8a2 2 0 0 1 2-2zM5 15a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2",
  exit: "M10 4H5a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h5M10 12h11m-4-4 4 4-4 4",
  listeners: "M3 14v-2a9 9 0 0 1 18 0v2M3 14a2 2 0 0 1 2-2h2v8H5a2 2 0 0 1-2-2zM21 14a2 2 0 0 0-2-2h-2v8h2a2 2 0 0 0 2-2z",
};
const icon = (k) =>
  `<svg aria-hidden="true" viewBox="0 0 24 24" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round" fill="${["back", "forward", "play", "pause"].includes(k) ? "currentColor" : "none"}"><path d="${paths[k]}"/></svg>`;
document
  .querySelectorAll("[data-icon]")
  .forEach((i) => (i.innerHTML = icon(i.dataset.icon)));
const solo = () => ({
  index: 4,
  playing: false,
  tracks: catalog,
  position: 0,
  at: Date.now(),
});
let videoLength = 0;
let state = solo(),
  offset = 0,
  seeking = false,
  toastTimer,
  loaded = "",
  lastIndex = -1,
  lastTracks = "";
const track = () =>
  state.tracks[state.index] || {
    title: "No songs yet",
    artist: "Waiting for music",
    duration: 0,
    src: "",
  };
const roomNow = () => Date.now() + (state.code ? socket.clockOffset ?? offset : 0);
const localStart = () => state.resumeAt && roomNow() >= state.resumeAt;
const position = () =>
  Math.min(
    track().duration,
    Math.max(
      0,
      state.position +
        (state.playing && (!state.waiting || localStart())
          ? (roomNow() - (state.resumeAt || state.at)) / 1000
          : 0),
    ),
  );
const pad = (n) => String(n).padStart(2, "0");
const time = (s) => Math.floor(s / 60) + ":" + pad(Math.floor(s % 60));
function notice(msg) {
  clearTimeout(toastTimer);
  const toast = $("toast");
  const warning = /unavailable|could not|cannot|interrupted|locked|removed|ended|timed out|missing|skipped/i.test(msg);
  const symbol = warning ? "alert" : /queue|import/i.test(msg) ? "list" :
    /playback|track/i.test(msg) ? "note" : /copied|reconnected|created/i.test(msg) ? "check" : "listeners";
  $("noticeIcon").innerHTML = icon(symbol);
  $("noticeMessage").textContent = msg;
  toast.classList.toggle("warning", warning);
  toast.hidden = false;
  const duration = 3200;
  const ring = toast.querySelector("circle");
  for (const el of [toast, ring]) el.getAnimations().forEach(animation => animation.cancel());
  if (!matchMedia("(prefers-reduced-motion: reduce)").matches) {
    toast.animate([
      {opacity:0, translate:"0 -8px", scale:.96},
      {opacity:1, translate:"0 0", scale:1, offset:.08},
      {opacity:1, translate:"0 0", scale:1, offset:.92},
      {opacity:0, translate:"0 -6px", scale:.98},
    ], {duration, fill:"forwards"});
    ring.animate([{strokeDashoffset:0},{strokeDashoffset:100}], {duration, fill:"forwards"});
  }
  toastTimer = setTimeout(() => { toast.hidden = true; }, duration);
}
function control(index = state.index, playing = state.playing, pos = 0) {
  if (!state.tracks[index]) return;
  const data = { index, playing, position: pos };
  if (state.code) {
    if (!socket.connected) return notice("Reconnecting…");
    socket.emit("control", { ...data, target: state.tracks[index].trackId });
  } else
    apply({
      ...state,
      ...data,
      waiting: !!(
        state.tracks[index].video &&
        playing &&
        (state.index !== index || !state.playing)
      ),
      at: Date.now(),
    });
}
function step(delta) {
  control((state.index + delta + state.tracks.length) % state.tracks.length);
}
// The room clock is a sync target. Only the local decoder advances the UI.
let displayedTime = 0;
function localTime() {
  if (!track().video) return position();
  if (!state.playing || (state.waiting && !localStart())) return state.position;
  const actual = yt.playhead();
  if (Number.isFinite(actual)) displayedTime = actual;
  return displayedTime;
}
function playControl() {
  if (track().video && state.playing && yt.isBlocked()) return { action: "unlock", label: "Play on this device" };
  if (state.playing && state.held && !localStart())
    return { action: "wait", label: "Waiting for playback to resume" };
  return state.playing ? { action: "pause", label: "Pause" } : { action: "play", label: "Play" };
}
function renderPlay() {
  const {action, label} = playControl();
  const button = $("play");
  if (button.dataset.action !== action) {
    button.dataset.action = action;
    button.innerHTML = icon(action === "pause" ? "pause" : "play");
  }
  button.disabled = !state.tracks.length || action === "wait";
  toolLabel("play", label);
  renderSyncOverlay();
}
function toggle() {
  const {action} = playControl();
  if (action === "unlock") return yt.unlock();
  if (action === "wait") return;
  control(state.index, !state.playing, state.count === 1 ? localTime() : position());
}
const myDelay = () => state.delays?.[state.selfIndex];
const locallyDelayed = () => ["ad","loading"].includes(myDelay());
function reportDelay(reason) {
  if (state.code && state.playing && track().video && state.count > 1) {
    const report = { trackId: track().trackId, round: state.round, reason };
    // A host report can immediately broadcast a new snapshot. Finish applying
    // this one first so an older timer cannot replace the new start time.
    queueMicrotask(() => {
      if (state.playing && track().trackId === report.trackId && state.round === report.round)
        socket.emit("readiness", report);
    });
  }
}
function toolLabel(id, label) {
  const button = $(id);
  button.title = label;
  button.setAttribute("aria-label", label);
}
// Change control placement without reparenting the live YouTube iframe.
function layoutRoom(enabled) {
  if (document.body.classList.contains("recordRoom") === enabled) return;
  document.body.classList.toggle("recordRoom", enabled);
  const footer = document.querySelector("footer");
  const meta = document.querySelector(".meta");
  const controls = document.querySelector(".miniControls");
  const time = document.querySelector(".time");
  if (enabled) {
    $("deck").before(meta);
    footer.prepend(controls);
    $("ruler").append(time);
  } else {
    footer.prepend(meta);
    document.querySelector(".turntable").append(controls);
    document.querySelector(".player").append(time);
  }
}
function videoLayout() {
  const dock = $("videoDock");
  const hidden = !track().video;
  layoutRoom(Boolean(state.code && !hidden));
  const changed = dock.hidden !== hidden;
  dock.hidden = hidden;
  if (changed) requestAnimationFrame(() => render());
}
const yt = youtube({
  playbackChanged: renderPlay,
  authority: () => socket.peerRoom && state.isHost,
  reference: () => Math.max(0, position() + (socket.hostBias ?? 0)),
  calibrating: () => socket.calibrating,
  shared: () => !!state.code && state.count > 1,
  hold: () => state.held && !localStart() && !state.bypassed?.[state.selfIndex] ? state.syncStates[state.selfIndex] : null,
  reportDelay,
  notice,
  position,
  playing: () => state.playing,
  waiting: () => state.waiting && !localStart(),
  started: () =>
    state.code
      ? socket.emit("started", state.index)
      : apply({ ...state, waiting: false, at: Date.now() }),
  change: (play, pos) => {
    control(state.index, play, pos);
    if (state.code) queueMicrotask(sync);
  },
  ended: () => (state.code ? socket.emit("ended", state.index) : step(1)),
  duration: (n) => {
    if (videoLength !== n) { videoLength = n; refreshTempo(); }
    $("duration").textContent = time(n);
    $("seek").max = n;
    $("seek").disabled = false;
  },
  metadata: (title, artist) => {
    titles.set(track().video, title);
    if (artist) authors.set(track().video, artist);
    showTrack();
    refreshTempo();
  },
});
if (socket.peerRoom) socket.on("playhead", () => yt.playhead());
function sync() {
  if (track().video) return yt.sync();
  if (audio.readyState && Math.abs(audio.currentTime - position()) > 0.27)
    audio.currentTime = position();
  if (state.playing && audio.paused && !audio.ended) {
    audio
      .play()
      .then(() => ($("unlock").hidden = true))
      .catch((e) => {
        if (e.name === "NotAllowedError") $("unlock").hidden = false;
      });
  } else if (!state.playing) {
    audio.pause();
    $("unlock").hidden = true;
  }
}
$("unlock").onclick = sync;
audio.onloadedmetadata = sync;
audio.onended = () => {
  if (!state.code && state.playing) step(1);
};
audio.onerror = () => notice("Cannot play this audio file");
setInterval(() => {
  if (track().video && (!state.code || socket.connected)) yt.check();
  if (state.code && state.playing && socket.connected) sync();
}, 250);
let sampleClock = roomClock();
function clock() {
  if (socket.peerRoom) return;
  const sample = sampleClock;
  const start = Date.now();
  socket.timeout(2500).emit("clock", (err, now) => {
    if (!err && sample === sampleClock) offset = sample(start, now) ?? offset;
  });
}
setInterval(() => {
  if (socket.connected) clock();
}, 3000);
document.addEventListener("visibilitychange", () => {
  if (!document.hidden && state.code && socket.connected) {
    clock();
    if (track().video) yt.foreground();
    sync();
  }
});
let reconnecting = false,
  attempt = 0,
  retryTimer,
  attemptId = 0,
  storageWarning = false;
function stopRetry() {
  clearTimeout(retryTimer);
  reconnecting = false;
  attempt = 0;
  attemptId++;
}
function recover(code, saved) {
  if (!code) return;
  reconnecting = true;
  $("abortResume").hidden = false;
  $("boot").hidden = false;
  $("boot").classList.remove("done");
  $("bootStatus").textContent = "Reconnecting · " + code;
  const id = ++attemptId;
  const retry = () => {
    if (id !== attemptId) return;
    if (++attempt >= 9) {
      if (socket.peerRoom) socket.emit("unload");
      apply(solo());
      stopRetry();
      dismissBoot();
      $("code").value = code;
      open(true);
      $("error").textContent =
        "Unable to reconnect. Check the host tab and try again.";
      return;
    }
    retryTimer = setTimeout(
      () => recover(code, saved),
      Math.min(3500, 500 * attempt),
    );
  };
  if (!socket.connected) return retry();
  const restore = socket.peerRoom && saved?.host ? saved : null;
  socket
    .timeout(6500)
    .emit(
      "enter",
      { code, name: saved?.name || state.name, memberKey: saved?.memberKey || state.memberKey, create: !!restore, restore, resumeKey: saved?.resumeKey },
      (err, msg) => {
        if (id !== attemptId) return;
        if (msg === "Host already active" && saved?.host && attempt >= 1) {
          saved = { ...saved, host: false };
        }
        if (msg?.startsWith("Room is locked")) {
          forget(code);
          leave();
          dismissBoot();
          notice(msg);
          return;
        }
        if (err || msg) return retry();
        // Wait for the complete queue before revealing the player.
        retryTimer = setTimeout(retry, 60000);
      },
    );
}
socket.on("retry", () => {
  if (!state.code || reconnecting) return;
  const code = state.code;
  apply({ ...state, playing: false, position: position() });
  recover(code, null);
});
socket.on("lockedOut", () => {
  leave();
  dismissBoot();
  notice("Room is locked. Ask the host to unlock it.");
});
socket.on("switching", () => {
  closePoll();
  $("members").textContent = "Switching host…";
});
socket.on("kicked", () => {
  for (const dialog of document.querySelectorAll("dialog[open]")) dialog.close();
  forget(state.code || code);
  leave();
  dismissBoot();
  notice("The host removed you from the room.");
});
socket.on("closed", () => {
  leave();
  notice("The host ended the room.");
});
socket.on("connect", () => {
  sampleClock = roomClock();
  clock();
  if (!socket.peerRoom && state.code && !reconnecting)
    recover(state.code, readSession(state.code));
});
socket.on("disconnect", () => {
  closePoll();
  if (state.code) {
    audio.pause();
    $("members").textContent = "Offline";
    notice("Reconnecting…");
  }
});
socket.on("state", (s) => {
  if (s.code) {
    if (reconnecting) {
      stopRetry();
      dismissBoot();
    }
    try {
      remember(s);
    } catch {
      if (!storageWarning) {
        storageWarning = true;
        notice("Browser storage is unavailable. Refresh recovery is off.");
      }
    }
  }
  apply(s);
});
function enter(code, create, name, partyName) {
  if (!socket.connected) {
    return notice("Waiting for connection");
  }
  yt.warmUp();
  socket
    .timeout(5000)
    .emit("enter", { code, create, name, partyName, index: state.index }, (err, msg) => {
      if (err || msg) {
        if (modal.open) $("error").textContent = msg || "Connection timed out";
        else notice(msg || "Connection timed out");
        if (state.code === code && msg) leave();
        return;
      }
      modal.close();
      if (create)
        notice(
          socket.peerRoom
            ? "Room created. Tap the code to invite friends."
            : "Room created. Tap the code to copy the invite link.",
        );
    });
}
function leave() {
  stopRetry();
  forget(state.code);
  socket.emit("leave");
  history.replaceState(null, "", location.pathname);
  apply(solo());
}
let startTimer;
function scheduleResume() {
  clearTimeout(startTimer);
  if (!state.resumeAt) return;
  const left = state.resumeAt - roomNow();
  if (left <= 0) { renderPlay(); return sync(); }
  startTimer = setTimeout(scheduleResume, Math.ceil(left));
}
function apply(s) {
  if (!s.code) closePoll();
  const empty = !s.tracks.length;
  $("empty").hidden = !empty;
  $("stage").hidden = empty;
  $("emptyHint").textContent = s.isHost
    ? "Import your playlist or add the first song."
    : "Add the first song or wait for the host.";
  $("firstList").hidden = $("importList").hidden = !s.isHost;
  for (const id of ["play", "prev", "next", "playlist"])
    $(id).disabled = empty;
  $("ruler").style.visibility = empty ? "hidden" : "";

  const added =
    s.code && s.code === state.code && s.tracks.length > state.tracks.length;
  if (s.at !== state.at || s.position !== state.position) yt.resetCheck();
  if (s.at !== state.at || s.position !== state.position || !s.playing || s.waiting)
    displayedTime = s.position;
  state = s;
  updateHome(s);
  if (added)
    notice(
      s.tracks.length === 1
        ? "Starting playback…"
        : "Queue updated",
    );
  $("room").hidden = !s.code;
  $("lobby").hidden = !!s.code;
  if (s.code) {
    history.replaceState(
      { room: s.code },
      "",
      location.pathname + "?room=" + s.code,
    );
    $("invite").textContent = s.code;
    $("invite").insertAdjacentHTML("beforeend", icon("copy"));
    $("members").textContent = s.count + " listening";
    $("members").insertAdjacentHTML("afterbegin", icon(s.locked ? "lock" : "listeners"));
    $("members").ariaLabel = s.count + " listening" + (s.locked ? ", room locked" : "");
    $("hostBadge").hidden = !s.isHost;
    if ($("listeners").open) renderListeners();
  } else {
    $("kickConfirm").close();
    $("listeners").close();
  }
  const t = track();
  const sourceKey = t.trackId || t.src;

  $("syncTools").hidden = !s.code || !t.video;
  $("resync").disabled = !!s.held && !myDelay();
  toolLabel("resync", myDelay() === "error" ? "Retry player" : "Sync with room");
  if (loaded !== sourceKey) {
    controller?.abort();
    lookupKey = activeTempo = null;
    lastBeat = 0;
    lastColor = "";
    loaded = sourceKey;
    displayedTime = s.position;
    ambient(t);
    $("videoDock").style.setProperty("--cover", t.video ? "url(" + thumbnail(t.video) + ")" : "none");
    audio.pause();
    $("unlock").hidden = true;
    videoLength = 0;
    yt.select(t.video);
    if (!t.video && t.src) audio.src = t.src;
    else audio.removeAttribute("src");
  }
  showTrack();
  refreshTempo();
  $("num").textContent =
    pad(empty ? 0 : s.index + 1) + " / " + pad(s.tracks.length);
  const length = t.video ? videoLength : t.duration;
  $("duration").textContent = length ? time(length) : "–:––";
  $("seek").disabled = !length;
  $("seek").max = length || 1;
  videoLayout();
  const key = [!!s.code, s.isHost, s.myOwner, ...s.tracks.map(t => t.trackId || t.src)].join();
  if (empty && modal.open && !$("queue").hidden) modal.close();
  if (key !== lastTracks || lastIndex !== s.index) {
    render(key !== lastTracks);
    lastTracks = key;
    lastIndex = s.index;
  }
  scheduleResume();
  sync();
  renderPlay();
}
const authors = new Map(), titles = new Map(),
  requests = new Map(),
  tasks = [];
let running = 0;
const showTitle = scrollingText($("title"));
const showArtist = scrollingText($("artist"));
let currentVideo, creditRequest, matchedArtist;
function displayTitle(t, index) {
  const title = cleanSong(titles.get(t.video)) || cleanSong(t.title);
  return title && title !== t.video ? title : "Track " + pad(index + 1);
}
function showTrack() {
  const t = track();
  const title = displayTitle(t, state.index);
  directory.publish(state, title);
  showTitle(title);
  if (currentVideo !== t.video) {
    currentVideo = t.video;
    creditRequest?.abort();
    creditRequest = null;
    matchedArtist = "";
  }
  if (!t.video) return showArtist(state.code ? t.artist : "Demo · " + t.artist);
  const artist = matchedArtist || artistName(title, authors.get(t.video));
  showArtist(artist);
  if (artist || creditRequest) return;
  const request = creditRequest = new AbortController();
  const timeout = setTimeout(() => request.abort(), 14000);
  lookupCredit(t.video, request.signal).then(name => {
    if (!name || request.signal.aborted || currentVideo !== t.video) return;
    matchedArtist = name;
    showArtist(name);
  }).catch(() => {}).finally(() => clearTimeout(timeout));
}
function lookup(video, priority = false) {
  if (priority) {
    const queued = tasks.findIndex(item => item.video === video);
    if (queued > 0) tasks.unshift(...tasks.splice(queued, 1));
  }
  if (titles.has(video) && authors.has(video)) return Promise.resolve(titles.get(video));
  if (!requests.has(video)) {
    requests.set(
      video,
      new Promise(resolve => priority ? tasks.unshift({video, resolve}) : tasks.push({video, resolve})),
    );
    pump();
  }
  return requests.get(video);
}
async function pump() {
  if (running >= 3 || !tasks.length) return;
  const { video, resolve } = tasks.shift();
  running++;
  try {
    const url = new URL("https://www.youtube.com/oembed");
    url.searchParams.set("url", "https://www.youtube.com/watch?v=" + video);
    url.searchParams.set("format", "json");
    const res = await fetch(url, {
      signal: AbortSignal.timeout(8500),
      credentials: "omit",
    });
    if (res.ok) {
      const data = await res.json();
      titles.set(video, data.title);
      if (data.author_name) authors.set(video, data.author_name);
    }
  } catch {
  } finally {
    running--;
    requests.delete(video);
    resolve(titles.get(video));
    pump();
  }
}
function cover(el, t) {
  if (!t.video) return;
  el.style.backgroundImage =
    "url(" + thumbnail(t.video) + ")";
  // YouTube pads 16:9 artwork inside a 4:3 hqdefault image. Crop the
  // padding at both edges of the disc without stretching the artwork.
  el.style.backgroundSize = "auto 135%";
  el.style.backgroundPosition = "center";
}
// Keep the waveform mounted so its rhythm survives queue and layout updates.
const levels = document.querySelector(".meta .levels");
const waveBars = document.createElement("canvas");
waveBars.className = "waveBars";
waveBars.setAttribute("aria-hidden", "true");
const numbers = document.createElement("div");
numbers.className = "trackNumbers";
$("ruler").append(waveBars, numbers);
const reduced = matchMedia("(prefers-reduced-motion: reduce)");
let rulerIndex;
function tune(index, count, step, reset) {
  resizeWave();
  let delta = index - rulerIndex;
  if (Math.abs(delta) > count / 2) delta -= Math.sign(delta) * count;
  if (!reset && delta && !reduced.matches) {
    const shift = Math.sign(delta) * Math.min(2, Math.abs(delta)) * step;
    for (const row of [numbers]) {
      row.getAnimations().forEach(animation => animation.cancel());
      row.animate([{ transform: "translateX(" + shift + "px)" }, { transform: "translateX(0)" }],
        { duration: 620, easing: "cubic-bezier(.22,.72,.22,1)" });
    }
  }
  rulerIndex = index;
  numbers.replaceChildren();
}
// Keep the quick thumbnail visible until the sharper image has decoded.
// Missing resolutions sometimes return a tiny placeholder with HTTP 200.
async function sharpenCase(el, video) {
  if (!video || el.dataset.sharp) return;
  el.dataset.sharp = "pending";
  const surface = el.querySelector(".discCover");
  for (const variant of ["maxresdefault", "sddefault"]) {
    const img = new Image();
    img.decoding = "async";
    img.fetchPriority = el.dataset.offset === "0" ? "high" : "low";
    img.src = thumbnail(video).replace("hqdefault", variant);
    try { await img.decode(); } catch { continue; }
    if (!el.isConnected) return;
    if (img.naturalWidth < 600) continue;
    surface.style.backgroundSize = img.naturalWidth / img.naturalHeight > 1.6 ? "cover" : "auto 135%";
    surface.style.backgroundImage = "url(" + img.src + ")";
    el.dataset.sharp = variant;
    return;
  }
  el.dataset.sharp = "hqdefault";
}

let lastCaseSize;
const cases = new Map();
let glowTray;
function enableCaseTilt(el) {
  function reset() {
    el.classList.remove("tilting");
    el.style.removeProperty("--tilt");
  }
  el.onpointermove = e => {
    if (reduced.matches || e.pointerType !== "mouse" || e.buttons) return;
    const rect = el.getBoundingClientRect();
    const x = (e.clientX - rect.left) / rect.width - .5;
    const y = (e.clientY - rect.top) / rect.height - .5;
    el.classList.add("tilting");
    el.style.setProperty("--tilt", `rotateX(${(-y * 8).toFixed(2)}deg) rotateY(${(x * 10).toFixed(2)}deg)`);
  };
  el.onpointerleave = el.onpointercancel = el.onpointerdown = reset;
}
reduced.addEventListener("change", () => {
  for (const el of cases.values()) {
    el.onpointerleave();
    el.style.removeProperty("translate");
  }
});
function render(rebuild = false) {
  const shelf = Boolean(state.code);
  const stage = $("stage"),
    ruler = $("ruler"),
    w = stage.clientWidth || $("screen").clientWidth,
    h = stage.clientHeight || $("screen").clientHeight,
    n = state.tracks.length;
  const record = document.body.classList.contains("recordRoom");
  const size = record ? Math.min(w * .175, h * .66)
    : Math.min(w * (w < 720 ? 0.67 : 0.32), h * (shelf ? 0.96 : 0.77)),
    rw = ruler.clientWidth || 1,
    step = record ? size * .724 : shelf ? Math.max(44, size * .46) : Math.min(145, rw / (rw < 720 ? 5 : 10));
  // Leave a slot for the mounted player. Cases and ticks share its measured width.
  const dock = $("videoDock");
  const centered = shelf && !dock.hidden;
  const inset = record ? dock.offsetWidth / 2 + size * .48 - step : centered ? dock.offsetWidth / 2 + 20 - step / 2 : size * .32;
  const shelfX = d => Math.round(d * step + Math.sign(d) * inset);
  // Rasterize the jewel case at higher resolution before the perspective transform.
  // Limit layer memory on high-DPI phones. Keep one extra case offscreen
  // on each side so the next slide starts with a composited neighbour.
  const resolution = shelf ? Math.max(1, Math.min(1.25, 900 / Math.max(1, size * devicePixelRatio)))
    : devicePixelRatio >= 2 ? 1.5 : 2;
  const radius = shelf ? Math.ceil(w / (2 * step)) + 1 : 6;
  const resized = lastCaseSize !== size;
  lastCaseSize = size;
  if (resized) stage.classList.add("resizing");
  stage.classList.toggle("shelf", shelf);
  stage.style.setProperty("--size", Math.round(size * resolution) + "px");
  ruler.style.setProperty("--step", step + "px");
  const previousIndex = rulerIndex;
  tune(state.index, n, step, rebuild || shelf);
  const queue = $("queue");
  if (rebuild) queue.replaceChildren();
  glowTray = null;
  const keep = new Set();
  state.tracks.forEach((t, i) => {
    let d = i - state.index;
    if (d > n / 2) d -= n;
    if (d < -n / 2) d += n;
    const a = Math.abs(d),
      sign = Math.sign(d),
      art = (t.art % 3) * 50 + "% " + Math.floor(t.art / 3) * 50 + "%";
    const key = t.trackId || t.src;
    if (a <= radius) {
      keep.add(key);
      let el = cases.get(key);
      // Recreate only the wrapping case, never animate it across the centre.
      if (el && Math.abs(d - Number(el.dataset.offset)) > Math.max(2, n / 2)) {
        el.remove();
        el = null;
      }
      if (!el) {
        el = document.createElement("button");
        el.className = "case";
        enableCaseTilt(el);
        el.ariaLabel = displayTitle(t, i);
        el.innerHTML = '<div class="tray"><div class="disc"><span class="art discCover"></span></div></div>';
        el.style.setProperty("--art", art);
        cover(el.querySelector(".discCover"), t);
        el.onclick = () => {
          const index = Number(el.dataset.index);
          if (index === state.index) toggle(); else control(index);
        };
        cases.set(key, el);
        stage.append(el);
      }
      el.dataset.index = i;
      el.dataset.offset = d;
      const x = shelf ? shelfX(d) : Math.round(sign * size * (.755 + (a - 1) * .455));
      const y = shelf ? 0 : Math.sin(d * 0.7) * 0.19;
      el.classList.toggle("rightCase", d > 0);
      const scale = record ? Math.max(.82, 1 - .05 * Math.max(0, a - 1)) / resolution : (d ? (shelf ? 0.72 : Math.max(.52, .87 - a * .047)) : 1) / resolution;
      const angles = record ? "rotateY(" + (-sign * 40) + "deg)" : shelf
        ? "rotateY(" + sign * 54 + "deg)"
        : "rotateZ(" + (d ? -10 + 5 * Math.cos(d * 1.7) : -6) + "deg) rotateY(" +
          (d ? -52 - a * 3 : -12) + "deg) rotateX(" + (d ? -10 * Math.sin(d) : 5) + "deg)";
      el.style.transform = "translate3d(-50%,-50%,0) translate3d(" + x + "px," +
        Math.round(y * size) + "px,0) perspective(" + (record ? size * 4 : shelf ? 2200 : 1050) + "px) " +
        angles + " var(--tilt, rotateX(0deg) rotateY(0deg)) scale(" + scale + ")";
      el.style.zIndex = 100 - a;
      if (shelf) {
        const edge = (w / 2 - Math.abs(x)) / size;
        el.style.opacity = !a ? 1 : Math.min(1, Math.max(.12, .48 + edge * 2.6));
      }
      el.classList.toggle("selected", !a);
      if (!a) {
        glowTray = centered ? dock : el.firstElementChild;
        el.style.removeProperty("translate");
      }
      if (shelf && a < radius) sharpenCase(el, t.video);
    }
    if (a <= 1 + rw / (2 * step)) {
      const mark = document.createElement("button");
      mark.className = "mark" + (!a ? " current" : "");
      mark.textContent = pad(i + 1);
      mark.title = displayTitle(t, i);
      if (record && a) mark.style.setProperty("--lift", Math.min(4,a-1) * 1.4 + 5.8 + "vh");
      const centre = shelf ? shelfX(d) : d * step;
      mark.style.left = "calc(50% + " + (centre - step / 2) + "px)";
      mark.onclick = () => control(i);
      numbers.append(mark);
      if (shelf && !rebuild && !resized && previousIndex !== state.index && !reduced.matches) {
        let old = i - previousIndex;
        if (Math.abs(old) > n / 2) old -= Math.sign(old) * n;
        if (Math.abs(old - d) <= radius)
          mark.animate([{transform:"translateX(" + (shelfX(old) - centre) + "px)"}, {transform:"none"}],
            {duration:520, easing:"cubic-bezier(.24,.65,.25,1)"});
      }
    }
    const label = !a ? "Now" : i === state.index + 1 ? "Up next" : t.request ? "Request" : "Playlist";
    if (!rebuild) {
      if (a <= 1 || Math.abs(i - lastIndex) <= 1) {
        const existing = queue.children[i]?.firstElementChild;
        if (existing) {
          existing.classList.toggle("on", !a);
          if (state.code) existing.lastElementChild.textContent = label;
        }
      }
      return;
    }
    const song = document.createElement("button");
    song.className = "song" + (!a ? " on" : "");
    song.innerHTML =
      '<i class="partyDisc" aria-hidden="true"><span class="art discCover"></span></i><span><span></span></span><small>' +
      (t.video ? "YouTube" : time(t.duration)) +
      "</small>";
    song.style.setProperty("--art", art);
    cover(song.firstElementChild.firstElementChild, t);
    const details = song.children[1];
    const titleLine = details.firstElementChild;
    song.dataset.number = pad(i + 1);
    titleLine.textContent = displayTitle(t, i);
    if (state.code) {
      const credit = document.createElement("span");
      credit.className = "credit";
      const name = cleanName(t.addedBy);
      credit.textContent = name ? "Added by " + name : "Added by unknown";
      credit.title = credit.textContent;
      details.append(credit);
    }
    if (state.code) song.children[2].textContent = label;
    if (t.video && (t.title.startsWith("YouTube ·") || !authors.has(t.video)))
      lookup(t.video).then((title) => {
        if (title && song.isConnected) {
          titleLine.textContent = title;
          const visible = cases.get(key);
          if (visible) visible.ariaLabel = title;
          if (track().src === t.src) {
            showTrack();
            refreshTempo();
          }
        }
      });

    song.onclick = () => {
      modal.close();
      control(i, true);
    };
    const row = document.createElement("div");
    row.className = "queueRow";
    row.append(song);
    if (state.code && t.trackId && (state.isHost || (t.owner && t.owner === state.myOwner))) {
      const remove = document.createElement("button");
      remove.className = "removeSong";
      remove.title = "Remove from playlist";
      remove.ariaLabel = "Remove " + displayTitle(t, i);
      remove.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 6h18M9 6V3h6v3M6 6l1 15h10l1-15M10 10v7m4-7v7"/></svg>';
      remove.onclick = () => socket.emit("remove", t.trackId);
      row.append(remove);
    }
    $("queue").append(row);
  });
  for (const [key, el] of cases) {
    if (!keep.has(key)) {
      el.remove();
      cases.delete(key);
    }
  }
  if (resized) {
    // Commit the new widths and offsets together before animating again.
    void stage.offsetWidth;
    stage.classList.remove("resizing");
  }
}
$("theme").onclick = () => {
  const light = document.body.classList.toggle("light");
  $("theme").innerHTML = icon(light ? "moon" : "sun");
  toolLabel("theme", light ? "Switch to dark mode" : "Switch to light mode");
};
$("prev").onclick = () => step(-1);
$("next").onclick = () => step(1);
$("play").onclick = toggle;
$("seek").oninput = () => (seeking = true);
$("seek").onchange = (e) => {
  seeking = false;
  control(state.index, state.playing, +e.target.value);
};
// Estimated from onset peaks in the nine bundled demo clips (seconds from clip start).
const demoBeats = [[72.3,.319],[88,.23],[72.5,.14],[82,.45],[150,.04],
  [128,.19],[92,.15],[90,0],[160,0]];
let activeTempo, lookupKey, controller;
function refreshTempo() {
  const t = track();
  const demo = !t.video && demoBeats[t.art];
  const shared = state.tempos?.[t.trackId];
  if (demo) activeTempo = { bpm: demo[0], anchor: demo[1] };
  else if (validTempo(shared)) activeTempo = shared;
  else if (!activeTempo) activeTempo = titleTempo(t.title);
  if (!t.video || state.code && !state.isHost || shared || !videoLength) return;
  const title = titles.get(t.video) || t.title;
  const author = authors.get(t.video) || "";
  const key = JSON.stringify([loaded,title,author,Math.round(videoLength)]);
  if (key === lookupKey || !title || title.startsWith("YouTube ·")) return;
  lookupKey = key;
  controller?.abort();
  controller = new AbortController();
  const signal = AbortSignal.any?.([controller.signal, AbortSignal.timeout(20000)]) ?? controller.signal;
  const explicit = titleTempo(title);
  async function resolveTempo() {
    let tempo = explicit;
    if (!tempo) {
      try {
        tempo = await findTempo(title, author, videoLength, signal);
      } catch {
        if (signal.aborted) return;
        await new Promise(resolve => setTimeout(resolve, 3000));
        if (!signal.aborted) tempo = await findTempo(title, author, videoLength, signal);
      }
    }
    if (!tempo || signal.aborted || lookupKey !== key) return;
    if (state.code) {
      if (state.isHost) socket.emit("tempo", { id: t.trackId, tempo });
    } else activeTempo = tempo;
  }
  resolveTempo().catch(() => {}); // Metadata must never block playback.
}

const pen = waveBars.getContext("2d");
let width = 0, lastDraw = 0, lastBeat = 0, energy = 0, lastColor = "";
function resizeWave() {
  const ratio = Math.min(2, devicePixelRatio || 1);
  width = document.body.classList.contains("recordRoom") ? $("seek").clientWidth : $("ruler").clientWidth;
  waveBars.width = Math.round(width * ratio);
  waveBars.height = Math.round(32 * ratio);
  pen.setTransform(ratio,0,0,ratio,0,0);
  lastColor = "";
}

// Both the centre bar and CD edge follow the same playhead, including seeks.
function waveSwell(phase) {
  return activeTempo ? Math.exp(-32 * (phase - Math.round(phase)) ** 2)
    : .4 + .35 * Math.sin(phase * 3.4);
}
// Keep the shelf drifting at the same speed during playback and pause.
function swayCases(now) {
  if (reduced.matches) return;
  for (const el of cases.values()) {
    const offset = Number(el.dataset.offset);
    if (!offset) continue;
    const y = 3.5 * Math.sin(now * .00105 - offset * .56);
    el.style.translate = "0 " + y.toFixed(2) + "px";
  }
}
// A decorative, tempo-driven timeline. The native range handles keyboard and pointer seeking.
function drawTimeline(progress, color, beat) {
  const position = progress * width;
  pen.clearRect(0, 0, width, 32);
  pen.lineCap = "round";
  pen.lineWidth = 2.15;
  const muted = document.body.classList.contains("light") ? "#998f89" : "#4b4848";
  for (let i = 0, x = 2; x < width; i++, x += 5.6) {
    const detail = Math.abs(Math.cos(i * .19) * Math.sin(i * 1.78) * Math.sin(i * .078 + 1));
    const h = 1.3 + 7.9 * detail + 3 * Math.sin(i * .7) ** 2
      + energy * 2.1 * waveSwell(beat + i / 16);
    pen.strokeStyle = x < position ? color : muted;
    pen.globalAlpha = x < position ? .95 : .78;
    pen.beginPath();
    pen.moveTo(x, 16 - h);
    pen.lineTo(x, 16 + h);
    pen.stroke();
  }
  pen.globalAlpha = 1;
  pen.fillStyle = color;
  pen.shadowBlur = 10;
  pen.shadowColor = color;
  pen.fillRect(Math.max(0, Math.min(width-3, position - 1.5)), 1, 3, 30);
  pen.shadowBlur = 0;
}
function animateBeat() {
  const now = performance.now();

  const moving = !reduced.matches && !yt.isBlocked() && state.playing && ((!state.waiting && !state.held) || localStart()) &&
    !locallyDelayed() && (track().video ? yt.isPlaying() : !audio.paused && audio.readyState >= 3);
  if (moving) lastBeat = beatAt(activeTempo, track().video ? displayedTime : audio.currentTime);
  swayCases(now);
  if (now - lastDraw < 25 || !width) return;
  lastDraw = now;
  const spinning = !!moving;
  $("stage").classList.toggle("playing", spinning);
  $("queue").classList.toggle("rolling", spinning);
  levels.classList.toggle("active", spinning);
  if (!$("videoDock").hidden) {
    const motor = !!moving;
    const panel = $("videoDock");
    if (panel.classList.contains("rolling") !== motor) panel.classList.toggle("rolling", motor);
    const angle = (6 + (videoLength ? Math.min(1, displayedTime / videoLength) * 13 : 0)).toFixed(1) + "deg";
    if ($("tonearm").style.getPropertyValue("--angle") !== angle)
      $("tonearm").style.setProperty("--angle", angle);
  }
  const color = getComputedStyle(document.body).getPropertyValue("--accent").trim();
  const record = document.body.classList.contains("recordRoom");
  const progress = record ? +$("seek").value / (+$("seek").max || 1) : 0;
  const paintKey = color + ":" + progress + ":" + document.body.classList.contains("light");
  if (!moving && energy < .01 && paintKey === lastColor) return;
  lastColor = paintKey;
  energy += ((moving ? 1 : 0) - energy) * .24;

  const beat = lastBeat;
  if (moving && glowTray) {
    const intensity = .14 + (activeTempo ? .78 : .44) * waveSwell(beat);
    glowTray.style.setProperty("--beat-glow", intensity.toFixed(3));
  }
  if (record) {
    drawTimeline(progress, color, beat);
    return;
  }
  const middle = width / 2;
  pen.clearRect(0,0,width,32);
  pen.lineWidth = 2.3;
  pen.lineCap = "round";
  const grad = pen.createLinearGradient(middle-130,0,middle+130,0);
  const muted = getComputedStyle(document.body).getPropertyValue("--dim").trim();
  grad.addColorStop(0,muted);
  grad.addColorStop(.35,color);
  grad.addColorStop(.65,color);
  grad.addColorStop(1,muted);
  pen.strokeStyle = grad;
  // A moving envelope passes through the playhead. Each bar has its own phase.
  for (let i = -Math.ceil(width/10); i <= width/10; i++) {
    const x = middle + i * 5;
    const local = beat + i / 15;
    const detail = Math.abs(Math.sin(i*1.74 + beat*2.2) * Math.cos(i*.24 - beat*1.3));
    const focus = Math.exp(-Math.abs(i)/35);
    const swell = waveSwell(local);
    const h = 1 + (2 + focus*3) * detail + energy * (3 + 5*focus) * swell * (.4 + detail*.65);
    pen.globalAlpha = .35 + .55*focus + .1*detail;
    pen.beginPath();
    pen.moveTo(x,16-h);
    pen.lineTo(x,16+h);
    pen.stroke();
  }
}
let controlsVisible = true;
new IntersectionObserver(([entry]) => {
  controlsVisible = entry.isIntersecting;
}).observe(document.querySelector("footer"));
function tick() {
  if (!state.code && !controlsVisible) {
    requestAnimationFrame(tick);
    return;
  }
  const seek = $("seek");
  if (!seeking) {
    const next = seek.disabled ? 0 : localTime();
    if (Math.abs(+seek.value - next) >= .05) seek.value = next;
  }
  animateBeat();
  const elapsed = time(+seek.value);
  if ($("elapsed").textContent !== elapsed) $("elapsed").textContent = elapsed;
  const progress = ((100 * seek.value) / seek.max || 0).toFixed(2) + "%";
  if (seek.style.getPropertyValue("--p") !== progress) seek.style.setProperty("--p", progress);
  requestAnimationFrame(tick);
}
let startX,
  lastWheel = 0;
$("stage").onpointerdown = (e) => (startX = e.clientX);
$("stage").onpointerup = (e) => {
  if (Math.abs(e.clientX - startX) > 42) {
    step(e.clientX < startX ? 1 : -1);
    $("stage").addEventListener("click", (e) => e.stopPropagation(), {
      once: true,
      capture: true,
      signal: AbortSignal.timeout(350),
    });
  }
};
$("stage").onwheel = (e) => {
  if (!state.code && Math.abs(e.deltaY) >= Math.abs(e.deltaX)) return;
  const delta = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
  if (Date.now() - lastWheel > 450 && Math.abs(delta) > 8) {
    step(Math.sign(delta));
    lastWheel = Date.now();
  }
};
window.onkeydown = (e) => {
  if (!state.code && (e.target.closest("#explore") || scrollY > innerHeight * .55)) return;
  if (
    $("holdBanner").open ||
    $("listeners").open ||
    $("kickConfirm").open || $("poll").open ||
    library.open ||
    $("importer").open ||
    modal.open ||
    e.target.tagName === "INPUT"
  )
    return;
  if (e.key === "ArrowLeft") step(-1);
  if (e.key === "ArrowRight") step(1);
  if (e.code === "Space" && e.target.tagName !== "BUTTON") {
    e.preventDefault();
    toggle();
  }
};
window.onresize = () => render();
const deckObserver = new ResizeObserver(() => render());
deckObserver.observe($("stage"));
deckObserver.observe($("videoDock"));
let kickTarget;
const kickConfirm = $("kickConfirm");
kickConfirm.onclose = () => { kickTarget = null; };
$("confirmKick").onclick = () => {
  if (state.isHost && state.kickIds?.includes(kickTarget))
    socket.emit("kick", kickTarget);
  kickConfirm.close();
};
$("lockRoom").onclick = () => {
  if (state.isHost) socket.emit("lock", !state.locked);
};
function delayLabel(reason) {
  return ({
    idle: "No track", paused: "Paused", solo: "Playing", synced: "Synced",
    syncing: "Syncing…", aligning: "Aligning…", ready: "Ready",
    ad: "Ad playing", loading: "Waiting for playback",
    rejoining: "Playback paused on device", blocked: "Waiting for sound", error: "Not ready · Player error",
  })[reason] || "Connecting…";
}
function canContinue(i) {
  return state.isHost && state.held && !state.resumeAt && i > 0 &&
    state.kickIds?.[i - 1] && !state.bypassed?.[i] && state.syncStates[i] !== "ready";
}
function continueButton(i, name) {
  const target = state.kickIds[i - 1], round = state.round;
  const button = document.createElement("button");
  button.className = "continueWithout";
  button.textContent = "Resume without " + name;
  button.onclick = () => socket.emit("continueWithout", {target, round});
  return button;
}
const overlay = $("holdBanner");
overlay.oncancel = event => event.preventDefault();
$("syncEnable").onclick = () => yt.unlock();
$("syncRetry").onclick = () => $("resync").click();
$("syncLeave").onclick = leave;
function renderSyncOverlay() {
  const s = state;
  if (!s.code || !s.playing || !s.held || localStart()) {
    if (overlay.open) overlay.close();
    return;
  }
  const pending = [], ready = [], participants = [];
  s.syncStates.forEach((value, i) => {
    if (s.bypassed[i]) return;
    participants.push(i);
    (value === "ready" ? ready : pending).push(i);
  });
  const local = pending.includes(s.selfIndex);
  const enable = local && yt.isBlocked();
  const retry = local && myDelay() === "error";
  const delayed = pending.filter(i => s.delays[i] || s.syncStates[i] === "rejoining");
  const causes = delayed.map(i => {
    const name = cleanName(s.names[i]) || "A listener";
    const who = i === s.selfIndex ? "Your player" : name + "’s player";
    const reason = s.syncStates[i];
    if (reason === "error") return who + " couldn’t load the track.";
    if (reason === "blocked" || reason === "rejoining")
      return i === s.selfIndex ? "Your player needs permission to start." : "Waiting for " + name + " to enable sound.";
    if (reason === "ad") return "Waiting for an ad to finish for " + name + ".";
    if (s.joining?.[i]) return name + " joined the room. Matching playback.";
    return who + " fell behind. Restoring sync.";
  });
  const reason = !pending.length ? "Everyone is ready." :
    causes.join(" ") || "Matching everyone to the same point in the track.";
  const hint = enable ? "Enable sound here to continue with the room." :
    retry ? "Retry to rejoin the room’s playback." :
    !pending.length ? "Resuming together…" : "Playback will resume automatically.";
  const update = (id, text) => {
    if ($(id).textContent !== text) $(id).textContent = text;
  };
  update("syncReason", reason);
  update("syncHint", hint);
  update("syncCount", ready.length + " / " + participants.length + " ready");
  update("syncTime", "Resume at " + time(s.position));
  const meter = $("syncProgress");
  if (meter.children.length !== participants.length)
    meter.replaceChildren(...participants.map(() => document.createElement("span")));
  participants.forEach((i, n) => meter.children[n].classList.toggle("ready", ready.includes(i)));
  $("syncEnable").hidden = !enable;
  $("syncRetry").hidden = !retry;
  const overrides = $("syncOverrides");
  const targets = delayed.filter(canContinue);
  const key = JSON.stringify([s.round, ...targets.map(i => s.kickIds[i-1])]);
  if (overrides.dataset.key !== key) {
    overrides.dataset.key = key;
    overrides.replaceChildren(...targets.map(i => continueButton(i, s.names[i])));
  }
  if (!overlay.open) {
    overlay.showModal();
    overlay.focus({preventScroll:true});
  }
}
function renderListeners() {
  $("listeningCount").textContent = state.count + " listening";
  $("listenerTitle").textContent = state.partyName || "Listening now";
  $("lockRoom").hidden = !state.isHost;
  $("lockRoom").textContent = state.locked ? "Unlock room" : "Lock room";
  $("lockStatus").textContent = state.locked ? "Room locked" : "Room open";
  $("lockHelp").textContent = state.locked ? "New listeners can’t join." : "Listed in Open parties. Anyone can join.";
  if (kickConfirm.open && (!state.isHost || !state.kickIds?.includes(kickTarget)))
    kickConfirm.close();
  const names = Array.isArray(state.names) ? state.names : [];
  const rows = Array.from({ length: state.count }, (_, i) => {
    const row = document.createElement("li");
    const name = document.createElement("bdi");
    name.textContent = cleanName(names[i]) || "Listener";
    const info = document.createElement("div");
    info.append(name);
    const value = state.syncStates?.[i];
    const status = document.createElement("div");
    status.className = "syncLabel";
    status.textContent = delayLabel(value) + (state.bypassed?.[i] ? " · Room continuing" : "");
    info.append(status);
    if (canContinue(i)) info.append(continueButton(i, name.textContent));
    row.classList.toggle("delayed", !!state.delays?.[i]);
    row.classList.toggle("synced", value === "ready" || value === "synced");
    row.append(info);
    if (i === state.selfIndex) {
      const you = document.createElement("small");
      you.textContent = "You";
      row.append(you);
    }
    if (i === 0) {
      const badge = document.createElement("span");
      badge.textContent = "Host";
      row.append(badge);
    } else if (state.isHost && state.kickIds?.[i - 1]) {
      const target = state.kickIds[i - 1];
      const kick = document.createElement("button");
      kick.className = "kick";
      kick.textContent = "Kick";
      kick.setAttribute("aria-label", "Kick " + name.textContent);
      kick.onclick = () => {
        kickTarget = target;
        $("kickTitle").textContent = "Kick " + name.textContent + " from the room?";
        kickConfirm.showModal();
      };
      row.append(kick);
    }
    return row;
  });
  $("people").replaceChildren(...rows);
}
$("members").onclick = () => {
  renderListeners();
  $("listeners").showModal();
};
$("closeListeners").onclick = () => $("listeners").close();
let stopBrowsing;
function browseParties() {
  stopBrowsing?.();
  $("partyList").replaceChildren();
  $("partyStatus").textContent = "Looking for open rooms…";
  const rows = new Map();
  let previous;
  stopBrowsing = directory.browse((rooms, message) => {
    if (!modal.open || $("parties").hidden) return;
    $("partyStatus").textContent = message || (rooms.length ? "" : "No open parties right now.");
    const signature = JSON.stringify(rooms);
    if (previous === signature) return;
    previous = signature;
    // Keep the existing discs mounted so unrelated party updates don't restart the spin.
    const available = new Set(rooms.map(room => room.code));
    for (const [code, row] of rows) {
      if (available.has(code)) continue;
      row.remove();
      rows.delete(code);
    }
    for (const {code, partyName, hostName, count, playing, song, hasTrack, video} of rooms) {
      let button = rows.get(code);
      if (!button) {
        button = document.createElement("button");
        button.className = "partyRow";
        button.innerHTML = '<span class="partyDisc" aria-hidden="true"></span><span class="partyInfo"><bdi></bdi><small></small><span class="partySong"></span></span><span class="joinParty">Join ↗</span>';
        rows.set(code, button);
        $("partyList").append(button);
      }
      const disc = button.firstElementChild;
      if (disc.dataset.video !== (video || "")) {
        disc.dataset.video = video || "";
        disc.replaceChildren();
        if (video) {
          const art = new Image();
          art.alt = "";
          art.loading = "lazy";
          art.onerror = () => art.remove();
          art.src = thumbnail(video);
          disc.append(art);
        }
      }
      disc.classList.toggle("spinning", !!(playing && hasTrack));
      const info = button.children[1];
      info.firstElementChild.textContent = partyName || "Listening party";
      info.children[1].textContent = "Hosted by " + (hostName || "Listener") + " · " + count + " listening";
      const songLine = info.lastElementChild;
      songLine.classList.toggle("live", !!playing);
      songLine.textContent = !hasTrack ? "Waiting for a song" :
        (playing ? "Playing · " : "Paused · ") + (song || "Loading title…");
      button.onclick = () => {
        const name = cleanName($("displayName").value);
        if (!name) {
          $("error").textContent = "Enter your name to join.";
          $("displayName").focus();
          return;
        }
        enter(code, false, name);
      };
    }
  });
}
$("refreshParties").onclick = browseParties;
modal.addEventListener("close", () => { stopBrowsing?.(); stopBrowsing = null; });
function open(join, create = false) {
  const title = create ? "Create room" : "Join & listen";
  modal.querySelector(".dialogSymbol").innerHTML = icon(create ? "plus" : join ? "listeners" : "list");
  $("heading").textContent = join ? title : "Playlist";
  $("enterRoom").textContent = title;
  $("codeField").hidden = $("code").disabled = create;
  $("partyField").hidden = $("partyName").disabled = !create;
  if (create) $("partyName").value = "";
  $("form").hidden = !join;
  $("queue").hidden = $("queueAdd").hidden = join;
  $("error").textContent = "";
  $("publicHint").hidden = !create;
  $("parties").hidden = !join || create;
  modal.showModal();
  if (join && !create) browseParties();
  if (join) $("displayName").focus();
}
$("close").onclick = () => modal.close();
$("join").onclick = () => open(true);
$("playlist").onclick = () => open(false);
$("form").onsubmit = (e) => {
  e.preventDefault();
  const name = cleanName($("displayName").value);
  if (!name) {
    $("error").textContent = "Enter your name.";
    $("displayName").focus();
    return;
  }
  const create = $("code").disabled;
  const code = create ? null : $("code").value.trim().split("room=").pop().toUpperCase();
  const partyName = create ? cleanParty($("partyName").value) : undefined;
  if (create && !partyName) {
    $("error").textContent = "Enter a party name.";
    $("partyName").focus();
    return;
  }
  enter(code, create, name, partyName);
};
$("create").onclick = () => open(true, true);
$("leave").onclick = leave;
$("invite").onclick = async () => {
  try {
    await navigator.clipboard.writeText(location.href);
    const copy = $("invite").querySelector("svg");
    if (copy) copy.outerHTML = icon("check");
    setTimeout(() => {
      const current = $("invite").querySelector("svg");
      if (current) current.outerHTML = icon("copy");
    }, 1400);
    notice("Invite link copied");
  } catch {
    prompt("Copy this link", location.href);
  }
};
const library = $("library"),
  query = $("query");
$("first").onclick =
  $("add").onclick =
  $("queueAdd").onclick =
    () => {
      modal.close();
      updateQuery();
      library.showModal();
      query.focus();
    };
$("dismiss").onclick = () => library.close();
function updateQuery() {
  const input = query.value.trim();
  if (!videoId(input) && playlistId(input)) {
    $("find").textContent = "Import";
    $("hint").textContent = state.isHost
      ? "Import this playlist into your room."
      : "Only the room host can import a playlist.";
    return;
  }
  $("find").textContent = videoId(input) ? "Add to playlist" : "Search ↗";
  $("hint").textContent = videoId(input)
    ? state.code
      ? "Added songs play after earlier requests, before the host playlist resumes."
      : "Test this track here. New rooms start empty."
    : "Search opens YouTube Music in a new tab. Choose Share → Copy link, then paste it here.";
}
query.oninput = updateQuery;
updateQuery();
$("search").onsubmit = async (e) => {
  e.preventDefault();
  const input = query.value.trim();
  if (!input) return;
  const video = videoId(input);
  if (!video) {
    if (playlistId(input)) {
      if (state.isHost) openImport(input);
      return;
    }
    if (/^https?:/i.test(input)) {
      $("hint").textContent =
        "Paste a single YouTube Music or YouTube song link.";
      return;
    }
    window.open(
      "https://music.youtube.com/search?q=" + encodeURIComponent(input),
      "_blank",
      "noopener,noreferrer",
    );
    query.select();
    return;
  }
  const code = state.code;
  if (state.tracks.length >= 250) {
    $("hint").textContent = "Playlist full";
    return;
  }
  // Queue immediately, so slow metadata responses cannot reorder requests.
  const item = { video, title: titles.get(video) };
  library.close();
  query.value = "";
  updateQuery();
  if (!code) {
    const t = videoTrack(item, state.tracks.length);
    if (t)
      apply({
        ...state,
        tracks: [...state.tracks, t],
        index: state.tracks.length,
        playing: false,
        waiting: false,
        position: 0,
      });
  } else socket.emit("video", item);
};

let importing;
function openImport(value = "") {
  if (!state.isHost) return;
  library.close();
  $("listUrl").value = value;
  $("listHint").textContent =
    "Public or unlisted playlists only. Space for " +
    (250 - state.tracks.length) +
    " more tracks.";
  $("importer").showModal();
}
$("firstList").onclick = $("importList").onclick = () => openImport();
$("cancelList").onclick = () => $("importer").close();
$("importer").onclose = () => importing?.abort();
$("listForm").onsubmit = async (e) => {
  e.preventDefault();
  const list = playlistId($("listUrl").value),
    code = state.code;
  if (!list || !state.isHost) {
    $("listHint").textContent =
      "Paste a YouTube playlist link containing list=.";
    return;
  }
  importing = new AbortController();
  const signal = importing.signal;
  $("listHint").textContent = "Reading playlist from YouTube…";
  $("loadList").disabled = true;
  try {
    const ids = await readPlaylist(list, $("preview"), signal);
    if (code !== state.code || !state.isHost || signal.aborted) return;
    const roomLeft = 250 - state.tracks.length;
    if (ids.length > roomLeft) {
      if (!roomLeft) {
        $("listHint").textContent = "Playlist full. Remove some tracks to import more.";
        return;
      }
      if (!confirm("YouTube returned " + ids.length + " songs. Import the first " + roomLeft + " that fit?")) return;
    }
    socket.emit(
      "playlist",
      ids.slice(0, roomLeft).map((video) => ({ video })),
    );
    $("importer").close();
    notice("Importing " + Math.min(roomLeft, ids.length) + " tracks returned by YouTube");
    query.value = "";
    updateQuery();
  } catch {
    if (!signal.aborted)
      $("listHint").textContent =
        "YouTube could not load this playlist. Check its privacy and embedding settings.";
  } finally {
    $("loadList").disabled = false;
  }
};
$("abortResume").onclick = () => {
  forget(state.code || code);
  leave();
  dismissBoot();
};
function dismissBoot(after) {
  $("abortResume").hidden = true;
  const boot = $("boot");
  const delay = matchMedia("(prefers-reduced-motion: reduce)").matches
    ? 0
    : Math.max(
        0,
        1450 -
          (performance.now() -
            (performance.getEntriesByName("first-contentful-paint")[0]
              ?.startTime ?? performance.now())),
      );
  setTimeout(() => {
    if (reconnecting) return;
    boot.classList.add("done");
    setTimeout(() => {
      if (!reconnecting) {
        boot.hidden = true;
        after?.();
      }
    }, reduced.matches ? 0 : 680);
  }, delay);
}
const pollBox = $("poll");
let currentPoll, pollTimer, countdown;
function closePoll() {
  clearTimeout(pollTimer);
  clearInterval(countdown);
  currentPoll = null;
  pollBox.close();
}
function showVoteSong(p) {
  const i = state.tracks.findIndex(t => t.trackId === p.targetId);
  const target = state.tracks[i];
  const song = $("pollSong");
  song.hidden = !target;
  if (!target) return;
  song.textContent = displayTitle(target, i);
  if (target.video && !titles.has(target.video)) {
    lookup(target.video, true).then(() => {
      if (currentPoll === p.id) song.textContent = displayTitle(target, i);
    });
  }
}
function renderVotes(p) {
  const rows = (p.voters || []).map(({name, choice}, i) => {
    const row = document.createElement("li");
    const person = document.createElement("bdi");
    person.textContent = cleanName(name) || "Listener";
    row.append(person);
    if (i === p.self) {
      const me = document.createElement("small");
      me.textContent = "You";
      row.append(me);
    }
    const label = document.createElement("span");
    const accepted = choice === "accepted", rejected = choice === "rejected";
    row.className = accepted ? "accepted" : rejected ? "rejected" : "waiting";
    if (accepted || rejected) label.innerHTML = icon(accepted ? "check" : "close");
    label.append(accepted ? "Accepted" : rejected ? "Rejected" : p.result ? "No vote" : "Waiting");
    row.append(label);
    return row;
  });
  $("voters").replaceChildren(...rows);
}
pollBox.oncancel = e => e.preventDefault();
socket.on("poll", p => {
  if (p.result && currentPoll !== p.id) return;
  if (p.result && !p.voters) {
    closePoll();
    notice(p.result);
    return;
  }
  const first = currentPoll !== p.id;
  currentPoll = p.id;
  const finished = !!p.result;
  const count = p.yes + " of " + p.needed + " approvals";
  const question = {play:"Play this track", pause:"Pause playback", skip:"Skip to next track", switch:"Switch track"};
  const action = question[p.kind] || (/YouTube ·/.test(p.action) ? "Switch track" : p.action);
  $("pollBy").textContent = p.mine ? "Your request" : cleanName(p.name) + " asks";
  $("pollTitle").textContent = finished ? p.result : action + "?";
  $("voteIcon").innerHTML = icon(finished ? (p.result === "Vote passed" ? "check" : "close") :
    p.kind === "pause" ? "pause" : p.kind === "play" ? "play" : "forward");
  $("pollStatus").textContent = count;
  $("ballot").hidden = finished || p.voted;
  $("accept").disabled = $("reject").disabled = finished || p.voted;
  showVoteSong(p);
  renderVotes(p);
  if (!pollBox.open) pollBox.showModal();
  if (first) $("voters").scrollTop = 0;
  clearTimeout(pollTimer);
  clearInterval(countdown);
  const bar = $("voteTime");
  bar.getAnimations().forEach(a => a.cancel());
  if (finished) {
    $("voteSeconds").textContent = "Closed";
    pollTimer = setTimeout(closePoll, 2200);
    return;
  }
  const remaining = Math.max(0, Math.min(20000, p.ms));
  const end = performance.now() + remaining;
  const updateClock = () => {
    $("voteSeconds").textContent = Math.max(0,Math.ceil((end-performance.now())/1000)) + "s";
  };
  updateClock();
  countdown = setInterval(updateClock, 250);
  if (!reduced.matches)
    bar.animate([{transform:"scaleX(" + remaining/20000 + ")"}, {transform:"scaleX(0)"}],
      {duration:remaining, fill:"forwards"});
  pollTimer = setTimeout(closePoll, remaining + 1500);
});
for (const choice of ["accept", "reject"])
  $(choice).onclick = () => {
    if (!currentPoll) return;
    $("accept").disabled = $("reject").disabled = true;
    socket.emit("vote", { id: currentPoll, accept: choice === "accept" });
  };

function displayVolume(value) {
  $("tapeVolume").value = value;
  $("volumeDial").style.setProperty("--volume", value + "%");
  $("volumeDial").title = "My volume · " + value + "%";
  $("volumeDial").style.setProperty("--rotation", (value * 2.7 - 135) + "deg");
}
$("tapeVolume").oninput = e => {
  const value = e.target.valueAsNumber;
  yt.setVolume(value);
  displayVolume(value);
};
setInterval(() => {
  if (!$("videoDock").hidden && !$("tapeVolume").matches(":active"))
    displayVolume(yt.volume());
}, 500);
$("resync").onclick = () => {
  if (!reduced.matches) $("resync").querySelector("svg").animate(
    [{transform:"rotate(0deg)"},{transform:"rotate(360deg)"}],{duration:650,easing:"ease-out"});
  if (myDelay() === "error") {
    reportDelay("aligning");
    yt.select(track().video, true);
  } else yt.resync();
};
const updateHome = setupHome(() => {
  if (!state.code && state.playing) control(state.index, false, localTime());
});
apply(solo());
tick();
const code = new URLSearchParams(location.search).get("room");
const saved = code && history.state?.room === code && readSession(code);
if (saved) {
  reconnecting = true;
  $("bootStatus").textContent = "Restoring · " + code;
  const restored = socket.peerRoom && saved.host ? await hydrate(saved) : saved;
  if (restored.missing) notice("Old audio uploads were skipped. Add YouTube links instead.");
  recover(code, restored);
} else {
  dismissBoot(() => {
    if (code && !state.code && !modal.open) {
      $("code").value = code;
      open(true);
    }
  });
}
if (socket.peerRoom) prune();
window.addEventListener("pagehide", () => {
  stopBrowsing?.();
  directory.publish({});
  if (state.code && state.isHost && !reconnecting) {
    try {
      remember({
        ...state,
        position: state.count === 1 ? localTime() : yt.playhead() ?? position(),
        at: Date.now(),
        waiting: state.waiting && !localStart(),
      });
    } catch {}
  }
  if (socket.peerRoom) socket.emit("unload");
});
window.addEventListener("pageshow", (e) => {
  if (e.persisted && state.code) location.reload();
});
