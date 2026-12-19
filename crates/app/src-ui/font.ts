// The font the app is drawn in. The default is the system font; the others are stacks of fonts that ship with
// the operating system (nothing is downloaded), and "Your own" takes the name of any font installed on this computer.

export interface FontChoice { id: string; label: string; stack: string }
const SYSTEM = 'system-ui, -apple-system, "SF Pro Text", "Segoe UI", Roboto, sans-serif';
export const FONTS: FontChoice[] = [
  { id: "system", label: "System (default)", stack: SYSTEM },
  { id: "inter", label: "Inter, if installed", stack: `Inter, ${SYSTEM}` },
  { id: "humanist", label: "Humanist (friendly, open)", stack: `Seravek, "Gill Sans", "Gill Sans MT", Calibri, Candara, "Trebuchet MS", ${SYSTEM}` },
  { id: "serif", label: "Serif (like a book)", stack: 'Charter, "Iowan Old Style", "Palatino Linotype", Georgia, Cambria, serif' },
  { id: "mono", label: "Monospace (like code)", stack: 'ui-monospace, "SF Mono", Menlo, Consolas, "DejaVu Sans Mono", monospace' },
  { id: "custom", label: "Your own…", stack: SYSTEM },
];

const KEY = "nf.font", CUSTOM = "nf.font.custom";
const read = (k: string): string => { try { return localStorage.getItem(k) ?? ""; } catch { return ""; } };
const write = (k: string, v: string): void => { try { localStorage.setItem(k, v); } catch { /* storage unavailable: just not remembered */ } };

/** A font name from the settings box, made safe to put in CSS: letters, digits, spaces, dots and hyphens only. */
export const cleanFontName = (s: string): string => s.replace(/[^\p{L}\p{N} .\-]/gu, "").replace(/\s+/g, " ").trim().slice(0, 60);

export const fontId = (): string => { const id = read(KEY); return FONTS.some((f) => f.id === id) ? id : "system"; };
export const customFont = (): string => cleanFontName(read(CUSTOM));

export function fontStack(id = fontId(), custom = customFont()): string {
  if (id === "custom" && custom) return `"${custom}", ${SYSTEM}`;
  return (FONTS.find((f) => f.id === id) ?? FONTS[0]!).stack;
}

export function setFont(id: string, custom?: string): void {
  write(KEY, id);
  if (custom !== undefined) write(CUSTOM, cleanFontName(custom));
  applyFont();
}

export function applyFont(): void {
  const id = fontId();
  if (id === "system") document.documentElement.style.removeProperty("--font");
  else document.documentElement.style.setProperty("--font", fontStack());
}
