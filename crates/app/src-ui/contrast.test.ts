// Guards against unreadable colour pairs (like white text on a near-white accent): reads the theme colours
// from style.css and checks WCAG contrast for the pairs the interface really uses.
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";

const css = readFileSync(new URL("./style.css", import.meta.url), "utf8");

function block(selector: string): Record<string, string> {
  const start = css.search(new RegExp("^" + selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "\\s*\\{", "m"));
  const body = css.slice(css.indexOf("{", start) + 1, css.indexOf("\n}", start));
  return Object.fromEntries([...body.matchAll(/(--[\w-]+):\s*([^;]+);/g)].map((m) => [m[1], m[2].trim()]));
}

function toLinear(v: string): { rgb: number[]; alpha: number } {
  const m = /^oklch\(\s*([\d.]+)\s+([\d.]+)\s+([\d.]+)(?:\s*\/\s*([\d.]+)%)?\s*\)$/.exec(v);
  if (m) {
    const [L, C, H] = [Number(m[1]), Number(m[2]), (Number(m[3]) * Math.PI) / 180];
    const a = C * Math.cos(H), b = C * Math.sin(H);
    const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3, mm = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3, s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
    const rgb = [4.0767416621 * l - 3.3077115913 * mm + 0.2309699292 * s, -1.2684380046 * l + 2.6097574011 * mm - 0.3413193965 * s, -0.0041960863 * l - 0.7034186147 * mm + 1.707614701 * s].map((x) => Math.min(1, Math.max(0, x)));
    return { rgb, alpha: m[4] === undefined ? 1 : Number(m[4]) / 100 };
  }
  const h = /^#([0-9a-f]{6})$/i.exec(v);
  if (!h) throw new Error("unsupported colour " + v);
  const rgb = [0, 2, 4].map((i) => { const c = parseInt(h[1].slice(i, i + 2), 16) / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; });
  return { rgb, alpha: 1 };
}
const lum = ([r = 0, g = 0, b = 0]: number[]): number => 0.2126 * r + 0.7152 * g + 0.0722 * b;
const ratio = (a: number[], b: number[]): number => { const [x, y] = [lum(a), lum(b)]; return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };

const themes = { light: block(':root, :root[data-theme="ui"]'), dark: block(':root[data-theme="ui-dark"]') };
const TEXT = 4.5, GRAPHIC = 3;
const pairs: [string, string, number, string][] = [
  ["--text", "--card", TEXT, "text on cards"], ["--muted", "--card", TEXT, "muted text on cards"], ["--muted", "--row", TEXT, "muted text on rows"], ["--muted", "--chip", TEXT, "muted text in chips"],
  ["--frame-text", "--frame", TEXT, "sidebar text"], ["--frame-muted", "--frame", TEXT, "sidebar muted text"], ["--frame-text", "--frame-active", TEXT, "active sidebar item"], ["--frame-muted", "--frame-hover", TEXT, "muted text on hover"],
  ["--danger", "--card", TEXT, "danger text"], ["--event-text", "--event-bg", TEXT, "calendar event text"], ["--card", "--text", TEXT, "primary button"],
  ["--on-accent-fill", "--accent-fill", TEXT, "selected day / today marker"], ["--on-danger", "--danger", TEXT, "delete confirmation / error"],
  ["--accent", "--card", TEXT, "links and blue text on cards"], ["--accent", "--frame", TEXT, "blue text on the frame"], ["--accent", "--row", TEXT, "blue text on rows"],
  ["--frame-muted", "--frame-active", TEXT, "muted text on the selected row"], ["--muted", "--frame", TEXT, "muted text on the frame"], ["--text", "--row", TEXT, "text on rows"], ["--text", "--chip", TEXT, "text in chips"],
  ["--danger", "--row", TEXT, "danger text on rows"], ["--danger", "--frame", TEXT, "danger text on the frame"], ["--text", "--event-bg", TEXT, "text on events"],
  ["--ok", "--card", TEXT, "success text"], ["--pr-1", "--row", TEXT, "priority text on rows"], ["--pr-2", "--row", TEXT, "priority text on rows"], ["--pr-3", "--row", TEXT, "priority text on rows"],
  ["--accent", "--card", GRAPHIC, "accent graphics"], ["--border-input", "--card", GRAPHIC, "text field border"],
  ["--pr-0", "--card", GRAPHIC, "task circle, no priority"], ["--pr-1", "--card", GRAPHIC, "task circle, low"], ["--pr-2", "--card", GRAPHIC, "task circle, medium"], ["--pr-3", "--card", GRAPHIC, "task circle, high"],
];

describe("theme colours are readable", () => {
  for (const [name, t] of Object.entries(themes)) {
    for (const [fg, bg, need, label] of pairs) {
      it(`${name}: ${label} (${fg} on ${bg}) is at least ${need}:1`, () => {
        const frame = toLinear(t["--frame"]).rgb;
        const solid = (k: string, under: number[]): number[] => { const { rgb, alpha } = toLinear(t[k]); return alpha < 1 ? rgb.map((x, i) => x * alpha + under[i] * (1 - alpha)) : rgb; };
        const back = solid(bg, frame);
        expect(ratio(solid(fg, back), back)).toBeGreaterThanOrEqual(need);
      });
    }
  }
});

// The coloured chips ("Strong proof", "New", "Some proof"): fixed colours per theme, checked against their own background.
describe("status chips", () => {
  const chips: [string, string, string, string][] = [
    ["light", "green", "#d6f0df", "#0f5c2e"], ["light", "amber", "#fdecc8", "#8a5300"], ["light", "red", "#fde1da", "#b42318"],
    ["dark", "green", "oklch(0.3 0.06 150)", "oklch(0.85 0.12 150)"], ["dark", "amber", "oklch(0.32 0.06 80)", "oklch(0.85 0.11 85)"], ["dark", "red", "oklch(0.3 0.08 27)", "oklch(0.8 0.12 25)"],
  ];
  for (const [theme, name, bg, fg] of chips) it(`${theme}: ${name} chip text is at least 4.5:1`, () => expect(ratio(toLinear(fg).rgb, toLinear(bg).rgb)).toBeGreaterThanOrEqual(TEXT));
});

// Tag labels: text stays in the normal text colour on a tint of the tag colour. Whatever colour is picked,
// the text must stay readable, so check every colour a tag can get by default.
describe("tag labels", () => {
  const palette = [...readFileSync(new URL("./ui.ts", import.meta.url), "utf8").matchAll(/"(#[0-9a-f]{6})"/gi)].map((m) => m[1] as string).slice(0, 7);
  const enc = (x: number) => (x <= 0.0031308 ? 12.92 * x : 1.055 * x ** (1 / 2.4) - 0.055);
  const dec = (x: number) => (x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4);
  // color-mix(in srgb, c 14%, card): the mix happens on the gamma-encoded values.
  const mix = (c: number[], card: number[], pct: number) => c.map((v, i) => dec(pct * enc(v) + (1 - pct) * enc(card[i] ?? 0)));
  for (const [name, t] of Object.entries(themes)) {
    for (const hex of ["#2e8b57", "#3b64c9", "#8a4fd0", "#d9822b", "#c2415c", "#0f8b8d", "#7a6a2f", "#ffff00", "#ffffff", "#000000", ...palette]) {
      it(`${name}: text is readable on a ${hex} tag`, () => {
        const card = toLinear(t["--card"] ?? "").rgb, text = toLinear(t["--text"] ?? "").rgb;
        expect(ratio(text, mix(toLinear(hex).rgb, card, 0.14))).toBeGreaterThanOrEqual(TEXT);
      });
    }
  }
});
