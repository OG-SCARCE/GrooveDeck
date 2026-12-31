export function videoId(input) {
  try {
    const url = new URL(input.trim());
    if (!["http:", "https:"].includes(url.protocol)) return null;
    const domain = url.hostname.replace(/^www\./, "");
    const [, route, slug] = url.pathname.split("/");
    const id =
      domain === "youtu.be"
        ? route
        : ["youtube.com", "music.youtube.com", "m.youtube.com"].includes(domain)
          ? route === "watch"
            ? url.searchParams.get("v")
            : ["embed", "shorts", "live"].includes(route)
              ? slug
              : null
          : null;
    return typeof id === "string" && /^[\w-]{11}$/.test(id) ? id : null;
  } catch {
    return null;
  }
}
export function videoTrack(item, index) {
  if (
    typeof item?.video !== "string" ||
    !/^[-\w]{11}$/.test(item.video) ||
    index >= 100
  )
    return null;
  return {
    video: item.video,
    src: "yt:" + item.video + ":" + index,
    art: index % 9,
    title:
      typeof item.title === "string" && item.title.trim()
        ? item.title.slice(0, 120)
        : "YouTube · " + item.video,
    artist: "YouTube",
    duration: 86400,
  };
}
