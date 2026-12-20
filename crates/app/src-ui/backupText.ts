// Text helpers of the Backup settings card (kept apart from the component so they can be tested).
import type { RestoreReport } from "./bindings/RestoreReport";

export const when = (ms: number) => new Date(ms).toLocaleString("en-GB", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
export const size = (n: number) => (n >= 1 << 20 ? `${(n / (1 << 20)).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);

/** What a restore did, in one sentence per thing that happened. */
export function restoreSummary(r: RestoreReport): string {
  const parts: string[] = [];
  if (r.notes_added) parts.push(`${r.notes_added} note${r.notes_added === 1 ? "" : "s"} added`);
  if (r.notes_as_copy) parts.push(`${r.notes_as_copy} note${r.notes_as_copy === 1 ? "" : "s"} saved as "(from backup)" next to the one you have`);
  if (r.planner_merged) parts.push("tasks and events merged");
  if (r.data_added) parts.push(`${r.data_added} data file${r.data_added === 1 ? "" : "s"} restored`);
  if (r.data_kept) parts.push(`${r.data_kept} data file${r.data_kept === 1 ? "" : "s"} kept as they are`);
  if (r.settings_restored) parts.push(`${r.settings_restored} settings file${r.settings_restored === 1 ? "" : "s"} restored (restart Noteforge to use them)`);
  return parts.length ? parts.join(", ") + "." : "Nothing to restore: everything was already here.";
}
