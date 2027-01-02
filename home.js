export function setupHome(pauseDemo) {
  const get = id => document.getElementById(id);
  const tester = document.querySelector(".tester");
  const keys = tester.querySelectorAll("[data-pan]");
  const level = get("testGain");
  const status = get("testStatus");
  const stop = get("stopTone");
  let ctx, current;
  const volume = () => Number(level.value) * .0008;

  function finish(message = "Choose a channel") {
    if (current) {
      const { tone, gain } = current;
      current = null;
      gain.gain.cancelScheduledValues(ctx.currentTime);
      gain.gain.setTargetAtTime(0, ctx.currentTime, .006);
      tone.stop(ctx.currentTime + .04);
    }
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
      const now = ctx.currentTime, end = now + (sweep ? 4 : 2);
      const tone = ctx.createOscillator();
      const gain = ctx.createGain();
      const pan = ctx.createStereoPanner();
      const envelope = ctx.createGain();
      tone.frequency.value = 440;
      gain.gain.value = volume();
      envelope.gain.setValueAtTime(0, now).linearRampToValueAtTime(1, now + .04)
        .setValueAtTime(1, end - .08).linearRampToValueAtTime(0, end);
      pan.pan.setValueAtTime(sweep ? -1 : Number(mode), now);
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
      status.textContent = sweep ? "Sweeping left to right" : key.textContent + " channel";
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
