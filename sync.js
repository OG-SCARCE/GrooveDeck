// Estimate clock skew from recent low-latency round trips. A delayed tab
// or a congested data channel should not move the whole playback timeline.
export function roomClock() {
  let samples = [];
  return (sent, remote, received = Date.now()) => {
    const rtt = received - sent;
    if (rtt < 0 || rtt > 2500 || !Number.isFinite(remote)) return;
    samples = samples.filter(s => received - s.at < 20000).slice(-11);
    samples.push({ at: received, rtt, offset: remote - (sent + received) / 2 });
    const best = [...samples].sort((a,b) => a.rtt - b.rtt);
    const offsets = best.slice(0, 5).filter(s => s.rtt <= best[0].rtt + 40)
      .map(s => s.offset).sort((a,b) => a-b);
    const mid = Math.floor(offsets.length / 2);
    return (offsets[mid] + offsets[offsets.length - 1 - mid]) / 2;
  };
}

export const tolerance = 0.15;

export function driftCorrection() {
  let direction, since, lastSeek, lead, attempts, measuring;
  function reset() {
    direction = attempts = lead = 0;
    lastSeek = -Infinity;
    measuring = false;
  }
  reset();
  function target(now, actual, expected, duration) {
    const error = expected - actual;
    const gap = Math.abs(error);
    if (!Number.isFinite(gap) || expected >= duration) return;
    // Ignore stale iframe samples after a seek. Estimate the time lost
    // buffering from the residual error once playback has settled.
    if (now - lastSeek < 900) return;
    if (measuring) {
      if (gap < 0.65) lead = Math.min(0.45, Math.max(0, lead + error));
      measuring = false;
    }
    if (gap <= tolerance) {
      direction = attempts = 0;
      return;
    }
    if (Math.sign(error) !== direction) {
      direction = Math.sign(error);
      since = now;
    }
    // Confirm smaller offsets across samples. Back off if the embed keeps
    // landing on an imprecise keyframe instead of repeatedly interrupting it.
    if (gap < 0.55 && now - since < 350) return;
    const cooldown = Math.min(12000, 1200 * 2 ** (attempts - 1));
    if (attempts && now - lastSeek < cooldown) return;
    lastSeek = now;
    attempts++;
    measuring = true;
    direction = 0;
    return expected + (expected + lead < duration ? lead : 0);
  }
  return { reset, target };
}
