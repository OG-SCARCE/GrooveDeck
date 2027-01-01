// Only handle navigation to the app. Never cache rooms, media or player requests.
self.addEventListener("fetch", event => {
  if (event.request.mode !== "navigate") return;
  const url = new URL(event.request.url);
  url.search = url.hash = "";
  if (![self.registration.scope, self.registration.scope + "index.html"].includes(url.href)) return;
  event.respondWith(fetch(event.request).catch(() => new Response(`<!doctype html>
    <html lang="en"><meta name="viewport" content="width=device-width,initial-scale=1">
    <title>GrooveDeck · Offline</title>
    <style>body{background:#070707;color:white;font:16px system-ui;text-align:center;padding:20vh 16px}p{color:#bbb}button{padding:12px 24px;background:#ffb570;border:0;border-radius:24px;font:inherit}</style>
    <h1>GrooveDeck</h1><p>Reconnect to the internet to open your room.</p>
    <button onclick="location.reload()">Try again</button></html>`,
    {headers:{"Content-Type":"text/html; charset=utf-8","Cache-Control":"no-store"}})));
});
