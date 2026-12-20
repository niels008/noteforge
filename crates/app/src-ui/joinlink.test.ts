import { describe, expect, it } from "vitest";
import { joinLabel, provider } from "./joinlink";

describe("meeting link provider", () => {
  it("names the service from the host", () => {
    expect(provider("https://meet.google.com/abc-defg-hij")).toBe("Meet");
    expect(provider("https://acme.zoom.us/j/123?pwd=x")).toBe("Zoom");
    expect(provider("https://teams.microsoft.com/l/meetup-join/x")).toBe("Teams");
    expect(joinLabel("https://zoom.us/j/1")).toBe("Join Zoom");
  });
  it("does not trust look-alike hosts or text that is no link", () => {
    expect(provider("https://zoom.us.evil.example/j/1")).toBe("meeting");
    expect(provider("not a link")).toBe("meeting");
  });
});
