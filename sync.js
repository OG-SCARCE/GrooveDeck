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

export const tolerance = 0.18;

// Keep a short history of the host's actual offset from the room timeline.
// Ignore stale samples, seeks, and isolated iframe timing spikes.
export function hostReference() {
  let samples = [];
  return (now, bias) => {
    samples = samples.filter(s => now - s.at < 4200);
    if (Number.isFinite(bias) && Math.abs(bias) <= 1.2)
      samples.push({at:now, bias});
    samples = samples.slice(-3);
    const values = samples.map(s => s.bias).sort((a,b) => a-b);
    if (values.length === 2) return (values[0] + values[1]) / 2;
    return values[Math.floor(values.length / 2)] ?? 0;
  };
}

export function driftCorrection() {
  let samples, lastSeek, lead, attempts, measuring, stableSince;
  function reset() {
    samples = [];
    attempts = lead = 0;
    lastSeek = -Infinity;
    measuring = false;
    stableSince = undefined;
  }
  reset();
  function target(now, actual, expected, duration, authority = false, recover = false) {
    const error = expected - actual;
    const gap = Math.abs(error);
    if (!Number.isFinite(gap) || expected >= duration || now - lastSeek < 1400) return;
    // Multiple room events can refer to the same cached iframe reading.
    if (samples.length && now - samples.at(-1).at < 150) return;
    if (measuring) {
      if (gap < 0.65) lead = Math.min(0.45, Math.max(0, lead + error));
      measuring = false;
    }
    if (recover && gap > tolerance && !attempts) {
      // One correction on recovery. Retain the cooldown if the seek buffers.
      lastSeek = now;
      attempts++;
      measuring = true;
      samples = [];
      return expected;
    }
    if (gap <= tolerance) {
      samples = [];
      stableSince ??= now;
      if (now - stableSince >= 2500) attempts = 0;
      return;
    }
    stableSince = undefined;
    // The host is the reference for guests. Don't seek both ends to
    // correct a small common offset from the wall clock.
    const threshold = authority ? 1.2 : tolerance;
    if (gap < threshold) { samples = []; return; }
    const last = samples.at(-1);
    if (last && (now - last.at > 1600 || error * last.error < 0)) samples = [];
    samples.push({at: now, error});
    samples = samples.slice(-7);
    const large = gap >= 0.9;
    if (gap < 3 && (samples.length < (large ? 2 : 3) ||
        now - samples[0].at < (large ? 180 : 800))) return;
    // No endless seek loop when YouTube repeatedly lands off target.
    if (attempts >= 2 && (!large || now - lastSeek < 30000)) return;
    if (attempts && now - lastSeek < 3000 && gap < 3) return;
    lastSeek = now;
    attempts++;
    measuring = true;
    samples = [];
    return expected + (expected + lead < duration ? lead : 0);
  }
  return { reset, target };
}
