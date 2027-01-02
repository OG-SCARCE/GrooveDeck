const button = document.getElementById("installApp");
const guide = document.getElementById("installGuide");
const install = document.getElementById("nativeInstall");
const standalone = matchMedia("(display-mode: standalone)");
const ios = /iPhone|iPad|iPod/.test(navigator.userAgent) ||
  (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
const android = /Android/.test(navigator.userAgent);
let promptEvent;
const webView = android && /\bwv\b/i.test(navigator.userAgent);
const mode = document.getElementById("appMode");
const launchUrl = new URL(location.href);
// The APK uses this entry point only when opening the Brave Custom Tab.
// Keep it on this history entry, never in copied room links or other tabs.
if (android && !webView && launchUrl.searchParams.get("app") === "android") {
  launchUrl.searchParams.delete("app");
  history.replaceState({ ...history.state, braveTab: true }, "", launchUrl);
}
let installed = !!history.state?.braveTab && android && !webView;
function showMode(brave) {
  mode.dataset.browser = brave ? "brave" : "webview";
  mode.textContent = brave ? "Brave · Custom Tab" : "WebView";
  mode.title = brave ? "Opened in Brave Custom Tabs" : "Android System WebView";
  mode.hidden = false;
}
if (installed) showMode(true);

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

// Version 1.0 hides the install button on page load. Newer APKs mark
// themselves first because they own the native update dialog.
if (webView) {
  const legacy = new MutationObserver(() => {
    if (button.style.display !== "none" || button.style.getPropertyPriority("display") !== "important") return;
    legacy.disconnect();
    installed = true;
    refresh();
    showMode(false);
    if (window.grooveNativeUpdates) return;
    document.getElementById("installTitle").textContent = "Update GrooveDeck";
    guide.querySelector("p").textContent =
      "Install this update once from your browser. Future versions download inside GrooveDeck.";
    document.getElementById("androidGuide").hidden = true;
    const link = document.getElementById("getApk");
    // The old WebView delegates external HTTPS links to the system browser.
    link.href = "https://raw.githubusercontent.com/OG-SCARCE/GrooveDeck/5e82370e9931b59569d8d4d7a4258d0cd6a65c61/GrooveDeck.apk";
    link.removeAttribute("download");
    document.querySelector("#apkGuide small").textContent = "Android 8.0+ · 3.6 MB · Version 1.1";
    link.lastChild.textContent = " Download update";
    document.querySelector("#apkGuide small").nextSibling.textContent =
      "Open the file and choose Update. Keep your existing app installed.";
    const later = document.createElement("button");
    later.textContent = "Later";
    later.style.marginTop = "16px";
    later.onclick = () => guide.close();
    guide.append(later);
    if (!guide.open) guide.showModal();
  });
  legacy.observe(button, { attributes: true, attributeFilter: ["style"] });
}
