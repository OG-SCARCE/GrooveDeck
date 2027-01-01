import { musicBrainz } from "./tempo.js?v=22";

export function artistName(title, author = "") {
  const channel = author.trim();
  if (/\s+-\s+Topic$/i.test(channel)) return channel.replace(/\s+-\s+Topic$/i, "");
  const credit = title.match(/(?:^|[|,(\[])\s*(?:sung by|singers?|vocals?|artist)\s*[:\-]?\s+([^|()[\]]+)/i);
  if (credit) return credit[1].trim();
  const [first, second] = title.split(/\s+[–—-]\s+|\s*\|\s*/);
  const clean = s => s.toLowerCase().replace(/[^\p{L}\p{N}\p{M}]/gu,"");
  const name = channel.replace(/(?:VEVO|\s+Official)$/i,"").trim();
  if (name && second && clean(first) === clean(name)) return first.trim();
  if (name && second && clean(second) === clean(name)) return second.trim();
  if (/VEVO$/i.test(channel)) return name;
  // A label or a fan account isn't evidence of an artist credit.
  return "";
}

export function recordingCredit(data) {
  const names = new Set((data.relations || []).map(rel =>
    rel.recording?.["artist-credit"]?.map(a => a.name + (a.joinphrase || "")).join("").trim()
  ).filter(Boolean));
  return names.size === 1 ? [...names][0] : "";
}

const credits = new Map();
export async function lookupCredit(video, signal) {
  if (credits.has(video)) return credits.get(video);
  const url = new URL("https://musicbrainz.org/ws/2/url");
  url.search = new URLSearchParams({
    resource: "https://www.youtube.com/watch?v=" + video,
    inc: "recording-rels artist-credits", fmt: "json"
  });
  const name = recordingCredit(await musicBrainz(url, signal));
  credits.set(video, name);
  return name;
}

// Measure rendered text, not character count. Hold both ends before reversing.
export function scrollingText(box) {
  const text = box.firstElementChild;
  const reduced = matchMedia("(prefers-reduced-motion: reduce)");
  let animation, distance, frame;
  function measure() {
    const overflow = Math.ceil(text.getBoundingClientRect().width - box.clientWidth);
    if (distance === overflow) return;
    distance = overflow;
    animation?.cancel();
    if (overflow < 1 || !box.clientWidth || reduced.matches) return;
    const travel = Math.max(1800, overflow / 34 * 1000);
    const duration = travel + 2800;
    const stop = 1400 / duration;
    const end = "translateX(-" + overflow + "px)";
    animation = text.animate([
      { transform: "translateX(0)" }, { offset: stop, transform: "translateX(0)" },
      { offset: 1-stop, transform: end }, { transform: end }
    ], { duration, iterations: Infinity, direction: "alternate" });
  }
  function reset() {
    distance = undefined;
    animation?.cancel();
    box.scrollLeft = 0;
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(measure);
  }
  const observer = new ResizeObserver(measure);
  observer.observe(box);
  observer.observe(text);
  reduced.addEventListener("change", reset);
  return value => {
    if (text.textContent === value) return;
    text.textContent = value;
    box.title = value;
    box.hidden = !value;
    reset();
  };
}
