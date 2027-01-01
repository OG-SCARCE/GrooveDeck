export function cleanText(value, limit) {
  if (typeof value !== "string") return "";
  return Array.from(value.replace(/[\p{Cc}\p{Bidi_Control}\u200B]/gu, "")
    .replace(/\s+/g, " ").trim()).slice(0, limit).join("").trim();
}
export const cleanName = value => cleanText(value, 24);
export const cleanParty = value => cleanText(value, 48);
export function cleanSong(value) {
  const title = cleanText(value, 160);
  return title.startsWith("YouTube ·") ? "" : title;
}
