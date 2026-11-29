/**
 * Test helper for capture health (task-board WP10; shared by
 * `capture-health.test.ts` and `tests/core/brain/doctor/board-check.test.ts`):
 * sessions seeded the way the product records them, a session lifecycle
 * audit row (written by a hook) and a session summary digest (written by
 * the checkpoint), and the marker string the board's cards carry, which no
 * contract text and no health line may hold.
 */
import { join } from "node:path";

import { SESSION_LIFECYCLE_AUDIT_DIR } from "../../../../src/core/brain/audit-dirs.ts";
import { brainDirs } from "../../../../src/core/brain/paths.ts";
import { appendSessionSummary } from "../../../../src/core/brain/session-summary.ts";
import { appendAuditRecord } from "../../../../src/core/reliability/audit.ts";
import { laneVaultRoot } from "../../../../src/core/store/lane-pages.ts";
import type { StoreEnv } from "../../store/fixtures/store-env.ts";

/** The string every card title of these tests carries: board content. */
export const MARKER = "zqmarkerzq";

export interface SeededSession {
  readonly id: string;
  /** A hook recorded it: a session lifecycle audit row. */
  readonly hooks: boolean;
  /** How long before now it was seen, in ms. */
  readonly ago: number;
  /** The host its summary names. */
  readonly host?: string;
  /** Whether it has a summary digest (default true). */
  readonly summary?: boolean;
}

/** Record `sessions` in the brain of `e` (its vault, or the store on a machine with none). */
export function seedSessions(
  e: Pick<StoreEnv, "vault">,
  sessions: ReadonlyArray<SeededSession>,
  vault: string | null = e.vault,
): void {
  const root = laneVaultRoot(vault);
  for (const session of sessions) {
    const at = new Date(Date.now() - session.ago).toISOString();
    if (session.hooks) {
      appendAuditRecord(
        join(brainDirs(root).log, SESSION_LIFECYCLE_AUDIT_DIR),
        {
          timestamp: at,
          actor: "agent-a",
          action: "session_lifecycle_capture",
          target: "Brain/session-lifecycle",
          ok: true,
          details: { event: "SessionStart", session_id: session.id, dry_run: false },
        },
        vault ?? undefined,
      );
    }
    if (session.summary !== false) {
      appendSessionSummary(root, {
        sessionId: session.id,
        request: "a session of the test",
        createdAt: at,
        ...(session.host !== undefined ? { host: session.host } : {}),
      });
    }
  }
}
