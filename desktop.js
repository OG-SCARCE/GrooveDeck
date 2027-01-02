// Check before loading any room code, including saved and invited rooms.
export async function desktopBrave(browser) {
  const { userAgent, userAgentData, platform, maxTouchPoints } = browser;
  if (userAgentData?.mobile || /Android|Mobile|iPhone|iPad|iPod/i.test(userAgent) ||
      /Android|iOS/i.test(userAgentData?.platform) ||
      (platform === "MacIntel" && maxTouchPoints > 1)) return false;
  try {
    return await browser.brave?.isBrave?.() === true;
  } catch {
    return false;
  }
}
