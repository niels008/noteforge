// Who has just been speaking, from the live transcript: the speaker of the newest line, while it is recent.
// Lines are labelled "Me" (your microphone) and "Them" (the computer's sound) when the other side is recorded.

export interface SpokenLine { start_ms: number | bigint; speaker: string }

/** "Me", "Them" or null when nobody spoke in the last `window` ms (or the other side is not recorded). */
export function speakingNow(lines: SpokenLine[], elapsedMs: number, window = 9000): "Me" | "Them" | null {
  const last = lines[lines.length - 1];
  if (!last || (last.speaker !== "Me" && last.speaker !== "Them")) return null;
  return elapsedMs - Number(last.start_ms) <= window ? last.speaker : null;
}

export const speakerLabel = (s: "Me" | "Them"): string => (s === "Me" ? "You are speaking" : "Others are speaking");
