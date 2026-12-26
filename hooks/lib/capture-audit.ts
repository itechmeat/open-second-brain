/**
 * The audit lines of the session capture hook and its worker. A file of its
 * own: the hook writes one only when something went wrong, and loads it then.
 */

import { migrationGateRefuses } from "../../src/core/migration-gate.ts";
import { appendAuditRecord } from "../../src/core/reliability/audit.ts";
import { hookAuditDir } from "../../src/core/state/machine-state-paths.ts";
import { deviceHookAuditDir } from "./device-audit-dir.ts";
import { resolveHookTarget } from "./hook-vault.ts";

const HOOK = "session-capture";

/** An error as an audit line names it: its code or its class, never its message. */
export function errorName(error: unknown): string {
  const code = (error as NodeJS.ErrnoException | null)?.code;
  if (typeof code === "string") return code;
  return error instanceof Error ? error.name : typeof error;
}

/**
 * Where a line may go: the hook audit of this device while a store is in
 * use, else the vault's, or `null` while a migration of that vault holds it.
 */
function auditDir(): string | null {
  const device = deviceHookAuditDir();
  if (device !== null) return device;
  const target = resolveHookTarget();
  return target === null || migrationGateRefuses(target.vault) ? null : hookAuditDir(target.vault);
}

/** One best-effort line about a fault, where this machine keeps its hook audit. Never throws. */
export function auditCapture(action: string, details: Readonly<Record<string, unknown>>): void {
  try {
    const dir = auditDir();
    if (dir === null) return;
    appendAuditRecord(dir, {
      timestamp: new Date().toISOString(),
      actor: HOOK,
      action,
      target: HOOK,
      ok: false,
      details: { hook: HOOK, ...details },
    });
  } catch {
    // Auditing never disturbs a capture.
  }
}
