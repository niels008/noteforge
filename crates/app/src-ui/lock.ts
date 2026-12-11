// Locking: save what is open, then restart the app so it comes back on the lock page with nothing loaded.
import { flush } from "./notes";
import { call } from "./ui";

export async function lockApp() {
  await flush();
  await new Promise((r) => setTimeout(r, 500)); // let a pending autosave in the side panel finish
  try { await call("lock_app"); } catch { /* shown by call() */ }
}
