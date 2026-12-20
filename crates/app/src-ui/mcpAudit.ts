import type { AuditLine } from "./bindings/AuditLine";

/** What the assistant did, as one short line. */
export function auditText(a: AuditLine): string {
  const what = a.write ? "changed" : "read";
  return `${a.tool} (${what}${a.ok ? "" : ", refused"})${a.detail ? ": " + a.detail : ""}`;
}
