/**
 * The cards of the task board that follow the work of sessions: what a
 * worker does with the event of a session after its capture (change board-observed-work).
 * The board looks at the sessions of this device and is handed all it may
 * read of a transcript, of git and of the capture boundary.
 *
 * Only a worker calls this, because a look can take as long as git needs. It
 * never makes a captured event wait: what goes wrong is one audit line, written
 * here or by the worker, and the next event looks again.
 */

import { existsSync } from "node:fs";
import { homedir } from "node:os";

import type { ObservedContext, ObservedEvent } from "../../src/core/board/index.ts";
import { openPolicy } from "../../src/core/brain/policy/index.ts";
import { defaultConfigPath, resolveAgentName } from "../../src/core/config.ts";
import { processDirsEnv } from "../../src/core/runtime/index.ts";
import { auditCapture } from "./capture-audit.ts";
import type { HookTarget } from "./hook-vault.ts";

type SessionsDoor = typeof import("../../src/core/brain/sessions/index.ts");

/** Whether `transcript` is of a host that marks what a person typed. One that is not there yet may be. */
function mayShowRequests(
  transcript: string,
  { detectAdapterFromHead, readSessionDetectHead }: SessionsDoor,
): boolean {
  if (!existsSync(transcript)) return true;
  const adapter = detectAdapterFromHead(readSessionDetectHead(transcript));
  return adapter === null || adapter.readOn !== undefined;
}

/** What the worker can spare for a look. */
type LookLimits = Pick<ObservedContext, "gitBudgetMs">;

/** Bring the cards of this device in line after `event` was captured in `target`. */
export async function observeAfter(
  event: ObservedEvent,
  target: HookTarget,
  limits: LookLimits = {},
): Promise<void> {
  const failed = await observe(event, target, limits);
  if (failed.length > 0) auditCapture("observed_work_failed", { errors: failed });
}

/** Returns why sessions were not looked at, each as a code or the name of an error. */
async function observe(
  event: ObservedEvent,
  target: HookTarget,
  limits: LookLimits,
): Promise<string[]> {
  const configPath = defaultConfigPath();
  const [board, install, maintenance, history, rules, sessions] = await Promise.all([
    import("../../src/core/board/index.ts"),
    import("../../src/core/install/index.ts"),
    import("../../src/core/maintenance/index.ts"),
    import("../../src/core/project-history/index.ts"),
    import("../../src/core/rules/index.ts"),
    import("../../src/core/brain/sessions/index.ts"),
  ]);
  const { readOn, readTurnAt } = sessions.getAdapter("claude");
  if (readOn === undefined || readTurnAt === undefined) return [];
  const { observeWork } = await board.openBoard().observed();
  const { BOARD_HOST } = await install.openInstall().boardHost();
  const { boardStoreSource } = await maintenance.openMaintenance().boardStore();
  const { readWorkCheckout, commitsSince, uncommittedPaths } = await history
    .openProjectHistory()
    .repository();
  const { buildCaptureBoundary } = await rules.openRules().groups("capture");
  const policy = openPolicy({ vault: target.vault, configPath });
  try {
    const boundary = buildCaptureBoundary(
      target.vault,
      { platformDirsEnv: processDirsEnv(), policy: await policy.rulePolicy() },
      configPath,
    );
    const context: ObservedContext = {
      ...limits,
      agent: resolveAgentName(),
      now: new Date(),
      homeDir: homedir(),
      source: await boardStoreSource(configPath),
      boardHost: BOARD_HOST,
      host: {
        readTranscript: readOn,
        readTurnAt,
        shownLines: (turn) =>
          sessions.shownLines(turn, (text) => boundary.closed || boundary.suppressMessage(text)),
        hideSecrets: sessions.shownText,
        git: { readWorkCheckout, commitsSince, uncommittedPaths },
      },
    };
    const { failed } = await observeWork(
      target.hasVault ? target.vault : null,
      mayShowRequests(event.transcript, sessions) ? event : null,
      context,
    );
    return failed.map(({ reason }) => reason);
  } finally {
    policy.close();
  }
}
