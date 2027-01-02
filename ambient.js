// Sample only the current cover. The two small canvases crossfade behind the deck.
const layers = [0, 1].map(() => {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 32;
  canvas.className = "ambient";
  canvas.setAttribute("aria-hidden", "true");
  document.body.prepend(canvas);
  return canvas;
});
let current = 0, pending;

function dominantHue(pixels) {
  const bins = Array(24).fill(0);
  for (let i = 0; i < pixels.length; i += 4) {
    const r = pixels[i], g = pixels[i + 1], b = pixels[i + 2];
    const range = Math.max(r, g, b) - Math.min(r, g, b);
    if (range < 24) continue;
    const angle = Math.atan2(Math.sqrt(3) * (g - b), 2 * r - g - b);
    const bin = (Math.round(angle * 12 / Math.PI) + 24) % 24;
    bins[bin] += range * range;
  }
  const peak = Math.max(...bins);
  return peak ? bins.indexOf(peak) * 15 : 14;
}

export function ambient(track) {
  const image = new Image();
  pending = image;
  function clear() {
    if (pending !== image) return;
    document.body.classList.remove("themed");
    layers.forEach(layer => layer.classList.remove("active"));
  }
  if (!track.src) return clear();
  image.crossOrigin = "anonymous";
  image.onerror = clear;
  image.onload = () => {
    if (pending !== image) return;
    const next = layers[1 - current];
    const ctx = next.getContext("2d", { willReadFrequently: true });
    if (!ctx) return clear();
    const w = image.naturalWidth, h = image.naturalHeight;
    if (track.video) {
      ctx.drawImage(image, 0, h / 8, w, h * 0.75, 0, 0, 32, 32);
    } else {
      ctx.drawImage(image, track.art % 3 * w / 3, Math.floor(track.art / 3) * h / 3,
        w / 3, h / 3, 0, 0, 32, 32);
    }
    const hue = dominantHue(ctx.getImageData(0, 0, 32, 32).data);
    // Blur the 32px sample once, before scaling it to fill the viewport.
    ctx.save();
    ctx.filter = "blur(2px) saturate(1.65)";
    ctx.globalCompositeOperation = "copy";
    ctx.drawImage(next, 0, 0);
    ctx.filter = "none";
    const falloff = ctx.createRadialGradient(16,16,0,16,16,22.63);
    falloff.addColorStop(.15, "#000");
    falloff.addColorStop(.68, "#0003");
    falloff.addColorStop(.85, "transparent");
    ctx.globalCompositeOperation = "destination-in";
    ctx.fillStyle = falloff;
    ctx.fillRect(0, 0, 32, 32);
    ctx.restore();
    document.body.style.setProperty("--hue", hue);
    document.body.classList.add("themed");
    layers[current].classList.remove("active");
    next.classList.add("active");
    current = 1 - current;
  };
  image.src = track.video ? thumbnail(track.video) : "./art.jpg";
}

export const thumbnail = id => "https://i.ytimg.com/vi/" + id + "/hqdefault.jpg";
