import { desktopBrave } from "./desktop.js?v=62";

const boot = document.getElementById("boot");
const status = document.getElementById("bootStatus");
if (await desktopBrave(navigator)) {
  try {
    await new Promise((resolve, reject) => {
      const script = document.createElement("script");
      script.src = "./peerjs.min.js";
      script.onload = resolve;
      script.onerror = reject;
      document.head.append(script);
    });
    await import("./main.js?v=70");
  } catch (error) {
    boot.classList.add("loadError");
    status.textContent = "Couldn’t load GrooveDeck. Refresh to try again.";
    console.error(error);
  }
} else {
  for (const element of document.body.children) if (element !== boot) element.inert = true;
  boot.classList.add("desktopOnly");
  status.textContent = "Open this link in Brave on a laptop or desktop to listen together.";
  document.getElementById("getBrave").hidden = false;
}
