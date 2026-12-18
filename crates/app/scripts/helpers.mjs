// Builds the two helper programs (speech to text, summaries) and copies them to crates/app/helpers/, from where
// the bundle picks them up. Run before bundling (`beforeBuildCommand`). With TAURI_ENV_TARGET_TRIPLE set
// (cross builds) it builds for that target.
import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync, chmodSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const app = join(here, "..");
const root = join(app, "..", "..");
const triple = process.env.TAURI_ENV_TARGET_TRIPLE || "";
const exe = process.platform === "win32" ? ".exe" : "";

const args = ["build", "--release", "--locked", "-p", "noteforge-asr", "-p", "noteforge-llm", ...(triple ? ["--target", triple] : [])];
execFileSync("cargo", args, { cwd: root, stdio: "inherit" });

const from = join(root, "target", ...(triple ? [triple] : []), "release");
const to = join(app, "helpers");
mkdirSync(to, { recursive: true });
for (const name of ["noteforge-asr", "noteforge-llm"]) {
  copyFileSync(join(from, name + exe), join(to, name + exe));
  if (!exe) chmodSync(join(to, name), 0o755);
}
console.log("helpers ready in", to);
