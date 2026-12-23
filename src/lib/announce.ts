/**
 * Says something to VoiceOver that is not on screen where it happened: a live region of its own at the end of the page, so
 * it is still there when the card that had something to say has gone. It has to be in the page before its text changes.
 */
let region: HTMLElement | null = null;

export function announcer(): HTMLElement {
  if (!region?.isConnected) {
    region = document.createElement("div");
    region.className = "sr-only";
    // Not role="status": the page would then always have one, whatever is on screen.
    region.setAttribute("aria-live", "polite");
    region.dataset.announcer = "";
    document.body.appendChild(region);
  }
  return region;
}

export function announce(text: string): void {
  const to = announcer();
  // Emptied first, so the same words twice are said twice.
  to.textContent = "";
  window.setTimeout(() => (to.textContent = text), 50);
}
