// Online meeting links (Google Meet, Zoom, Microsoft Teams) shown as a Join button on calendar events.

/** "Meet", "Zoom" or "Teams" for a meeting link, or "meeting" when it is none of those. */
export function provider(url: string): string {
  try {
    const h = new URL(url).hostname.toLowerCase();
    if (h === "meet.google.com") return "Meet";
    if (h === "zoom.us" || h.endsWith(".zoom.us")) return "Zoom";
    if (h === "teams.microsoft.com" || h === "teams.live.com") return "Teams";
  } catch { /* not a link */ }
  return "meeting";
}

export const joinLabel = (url: string) => `Join ${provider(url)}`;
