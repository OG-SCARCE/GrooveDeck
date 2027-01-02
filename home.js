export function setupHome(pauseDemo) {
  const get = id => document.getElementById(id);
  const tester = document.querySelector(".tester");
  const keys = tester.querySelectorAll("[data-pan]");
  const level = get("testGain");
  const status = get("testStatus");
  const stop = get("stopTone");
  const hz = get("testHz");
  const ramps = {
    bass: {from: 120, to: 40, seconds: 5, label: "Bass test"},
    frequency: {from: 40, to: 12000, seconds: 10, label: "Frequency sweep"}
  };
  let ctx, current, meter;
  const volume = () => Number(level.value) * .0008;

  function finish(message = "Choose a test") {
    if (current) {
      const { tone, gain } = current;
      current = null;
      gain.gain.cancelScheduledValues(ctx.currentTime);
      gain.gain.setTargetAtTime(0, ctx.currentTime, .006);
      tone.stop(ctx.currentTime + .04);
    }
    clearInterval(meter);
    hz.textContent = "Standby";
    delete tester.dataset.mode;
    keys.forEach(key => key.setAttribute("aria-pressed", "false"));
    status.textContent = message;
    stop.disabled = true;
  }

  function start(key) {
    finish();
    pauseDemo();
    try {
      ctx ??= new AudioContext();
      const mode = key.dataset.pan;
      const sweep = mode === "sweep";
      const ramp = ramps[mode];
      const now = ctx.currentTime, end = now + (ramp?.seconds ?? (sweep ? 4 : 2));
      const tone = ctx.createOscillator();
      const gain = ctx.createGain();
      const pan = ctx.createStereoPanner();
      const envelope = ctx.createGain();
      tone.frequency.setValueAtTime(ramp?.from ?? 440, now);
      if (ramp) {
        tone.frequency.exponentialRampToValueAtTime(ramp.to, end);
        // Follow the audio timeline even when browser timers run late.
        const readHz = () => {
          const fraction = Math.min(1, (ctx.currentTime - now) / ramp.seconds);
          hz.textContent = Math.round(ramp.from * (ramp.to / ramp.from) ** fraction) + " Hz";
        };
        readHz();
        meter = setInterval(readHz, 70);
      } else hz.textContent = "440 Hz";
      gain.gain.value = volume();
      envelope.gain.setValueAtTime(0, now).linearRampToValueAtTime(1, now + .04)
        .setValueAtTime(1, end - .08).linearRampToValueAtTime(0, end);
      pan.pan.setValueAtTime(ramp ? 0 : sweep ? -1 : Number(mode), now);
      if (sweep) pan.pan.linearRampToValueAtTime(1, end);
      tone.connect(envelope).connect(gain).connect(pan).connect(ctx.destination);
      tone.onended = () => {
        if (current?.tone === tone) {
          current = null;
          finish("Test complete");
        }
      };
      current = {tone, gain};
      ctx.resume().catch(() => {
        if (current?.tone === tone) finish("Audio blocked. Check site permissions.");
      });
      tone.start(now);
      tone.stop(end);
      status.textContent = ramp?.label ?? (sweep ? "Sweeping left to right" : key.textContent + " channel");
      tester.dataset.mode = mode;
      key.setAttribute("aria-pressed", "true");
      stop.disabled = false;
    } catch {
      finish("Audio unavailable. Check your sound settings.");
    }
  }
  finish();
  keys.forEach(key => key.onclick = () => start(key));
  level.oninput = () => {
    get("gainReadout").value = level.value + "%";
    current?.gain.gain.setTargetAtTime(volume(), ctx.currentTime, .015);
  };
  stop.onclick = () => finish();
  const stopTest = () => { if (current) finish(); };
  window.addEventListener("pagehide", stopTest);
  document.addEventListener("visibilitychange", () => { if (document.hidden) stopTest(); });
  document.addEventListener("click", e => {
    if (!tester.contains(e.target)) stopTest();
  }, true);
  document.querySelectorAll("[data-launch]").forEach(button => {
    button.onclick = () => get(button.dataset.launch).click();
  });
  const observer = new IntersectionObserver(entries => {
    for (const item of entries) {
      if (item.target === tester) {
        if (!item.isIntersecting) stopTest();
      } else if (item.isIntersecting) {
        item.target.classList.add("revealed");
        observer.unobserve(item.target);
      }
    }
  });
  observer.observe(tester);
  document.querySelectorAll("#explore section").forEach(section => observer.observe(section));
  return function updateHome(state) {
    if (state.code || state.playing) stopTest();
    if (document.body.classList.contains("home") === !state.code) return;
    document.body.classList.toggle("home", !state.code);
    window.scrollTo({top: 0, behavior: "instant"});
  };
}
