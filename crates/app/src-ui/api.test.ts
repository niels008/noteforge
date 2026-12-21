// Keeps api.ts and the Rust commands in sync: same names, same argument names (camelCase), all registered.
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";

// Commands live in main.rs and in feature modules (meetapp.rs), all registered in main.rs.
const main = readFileSync(new URL("../src/main.rs", import.meta.url), "utf8");
const rust = main + ["meetapp", "perms", "gcal", "jira", "confluence", "products", "discovery", "customers", "customer_import", "ask", "brief", "po", "recap", "claude", "widget", "snapshot", "backup", "meetings", "repos", "hosting", "updates"].map((m) => readFileSync(new URL(`../src/${m}.rs`, import.meta.url), "utf8")).join("\n");
const api = readFileSync(new URL("./api.ts", import.meta.url), "utf8");

const camel = (s: string) => s.replace(/_([a-z])/g, (_, c: string) => c.toUpperCase());

// Rust: #[tauri::command] fn name(state: Shared, id: String, ...) -> ...  (State parameters are injected, not sent)
const commands = new Map<string, string[]>();
for (const m of rust.matchAll(/#\[tauri::command\]\s*(?:pub\s+)?(?:async\s+)?fn (\w+)\(([^)]*)\)/g)) {
  const args = m[2].split(/,(?![^<]*>)/).map((a) => a.trim()).filter(Boolean)
    .filter((a) => !/:\s*(Shared|State<[^>]*>|(?:gcal::)?GcalState(?:<[^>]*>)?|Shared(?:<[^>]*>)?|(?:crate::)?Shared(?:<[^>]*>)?|(?:crate::)?(?:jira::)?JiraState(?:<[^>]*>)?|ConfluenceShared(?:<[^>]*>)?|ProductsShared(?:<[^>]*>)?|CustomersShared(?:<[^>]*>)?|NotesShared(?:<[^>]*>)?|AskShared(?:<[^>]*>)?|BriefShared(?:<[^>]*>)?|PoShared(?:<[^>]*>)?|ClaudeShared(?:<[^>]*>)?|AppHandle|tauri::AppHandle)$/.test(a))
    .map((a) => camel(a.split(":")[0].trim()));
  commands.set(m[1], args);
}

// TypeScript: the interface Commands lines `  name: Cmd<{ a: T; b?: U }, Ret>;`
const body = api.slice(api.indexOf("export interface Commands"), api.indexOf("export type CommandName"));
const typed = new Map<string, string[]>();
for (const m of body.matchAll(/^\s+(\w+): Cmd<\{([^}]*)\},/gm)) {
  typed.set(m[1], [...m[2].matchAll(/(\w+)\??:/g)].map((a) => a[1]));
}

describe("api.ts matches the Rust commands", () => {
  it("found the commands", () => {
    expect(commands.size).toBeGreaterThan(40);
    expect(typed.size).toBeGreaterThan(40);
  });
  it("has exactly the same command names", () => {
    expect([...typed.keys()].sort()).toEqual([...commands.keys()].sort());
  });
  it("has the same argument names for every command", () => {
    for (const [name, args] of commands) expect(typed.get(name)?.slice().sort(), name).toEqual(args.slice().sort());
  });
  it("registers every command with the app", () => {
    const handler = main.slice(main.indexOf("generate_handler!"));
    for (const name of commands.keys()) expect(handler, name).toMatch(new RegExp(`\\b${name}\\b`));
  });
});
