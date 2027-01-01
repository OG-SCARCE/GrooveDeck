const button = document.getElementById("installApp");
const guide = document.getElementById("installGuide");
const install = document.getElementById("nativeInstall");
const standalone = matchMedia("(display-mode: standalone)");
const ios = /iPhone|iPad|iPod/.test(navigator.userAgent) ||
  (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
const android = /Android/.test(navigator.userAgent);
let promptEvent;
let installed = false;

function refresh() {
  const inApp = installed || standalone.matches || navigator.standalone;
  button.hidden = !!inApp;
  install.hidden = !promptEvent;
  if (inApp && guide.open) guide.close();
}

document.getElementById("apkGuide").hidden = ios;
document.getElementById("iosGuide").hidden = android;
document.getElementById("androidGuide").hidden = ios;
button.onclick = () => guide.showModal();
window.addEventListener("beforeinstallprompt", event => {
  event.preventDefault();
  promptEvent = event;
  refresh();
});
install.onclick = async () => {
  const event = promptEvent;
  if (!event) return;
  promptEvent = null;
  refresh();
  try {
    await event.prompt();
    if ((await event.userChoice).outcome === "accepted") guide.close();
  } catch {
    // Keep the platform instructions available if the prompt expired.
  }
};
window.addEventListener("appinstalled", () => {
  installed = true;
  refresh();
});
standalone.addEventListener("change", refresh);
refresh();
if (new URLSearchParams(location.search).has("install") &&
    !standalone.matches && !navigator.standalone) guide.showModal();

if ("serviceWorker" in navigator && isSecureContext) {
  navigator.serviceWorker.register("./sw.js").catch(console.warn);
}
