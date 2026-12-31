export function cleanName(value) {
  if (typeof value !== "string") return "";
  return Array.from(value.replace(/[\p{Cc}\p{Bidi_Control}\u200B]/gu, "")
    .replace(/\s+/g, " ").trim()).slice(0, 24).join("").trim();
}
