// Check before loading any room code, including saved and invited rooms.
export async function desktopBrave(browser) {
  const { userAgent, userAgentData, platform, maxTouchPoints } = browser;
  if (userAgentData?.mobile || /Android|Mobile|iPhone|iPad|iPod/i.test(userAgent) ||
      /Android|iOS/i.test(userAgentData?.platform) ||
      (platform === "MacIntel" && maxTouchPoints > 1)) return false;
  // Desktop-mode mobile browsers may omit the Mobile token.
  const os = userAgentData?.platform || platform || "";
  if (!/^(Windows|Win32|Win64|macOS|MacIntel|MacArm|Linux|Chrome OS|ChromeOS|CrOS)/i.test(os) ||
      /Linux (armv|aarch64)/i.test(platform) && maxTouchPoints > 1 && !userAgentData?.platform)
    return false;
  if (/^Linux/i.test(os) && maxTouchPoints > 1 &&
      globalThis.matchMedia?.("(pointer: coarse) and (hover: none)").matches) return false;
  try {
    return await browser.brave?.isBrave?.() === true;
  } catch {
    return false;
  }
}
