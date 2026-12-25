/**
 * The cards of the task board that follow the work of sessions: what a
 * worker does with an event after its capture (change board-observed-work).
 * The board looks at the sessions of this device and is handed all it may
 * read of a transcript, of git and of the capture boundary.
 *
 * Only a worker calls this, because a look can take as long as git needs. It
 * never makes a captured event wait: what goes wrong is one audit line, and
 * the next event looks again.
 */

import { existsSync } from "node:fs";
import { homedir } from "node:os";

import type { ObservedContext, ObservedEvent } from "../../src/core/board/index.ts";
import { openPolicy } from "../../src/core/brain/policy/index.ts";
import { defaultConfigPath, resolveAgentName } from "../../src/core/config.ts";
import type { CapturableEntry } from "../../src/core/delivery/anticipatory-queue.ts";
import { processDirsEnv } from "../../src/core/runtime/index.ts";
import { auditCapture, errorName } from "./capture-audit.ts";
import type { HookTarget } from "./hook-vault.ts";

type SessionsDoor = typeof import("../../src/core/brain/sessions/index.ts");

/**
 * The event as the board takes it, or `null` for one of a session that makes
 * no card: a child session, a delegated agent, and a host whose transcripts
 * cannot be read on. A transcript that is not there yet is no such host.
 */
function observedEventOf(
  { payload, at, cwd }: Pick<CapturableEntry, "payload" | "at" | "cwd">,
  { detectAdapterFromHead, readSessionDetectHead }: SessionsDoor,
): ObservedEvent | null {
  const text = (name: string): string | null => {
    const value = payload[name];
    return typeof value === "string" && value.trim() !== "" ? value.trim() : null;
  };
  const session = text("session_id");
  const transcript = text("transcript_path");
  const event = text("hook_event_name") ?? text("event");
  if (session === null || transcript === null || event === "SubagentStop") return null;
  if (text("agent_id") !== null || process.env["OPEN_SECOND_BRAIN_SESSION_ROLE"] === "child") {
    return null;
  }
  if (existsSync(transcript)) {
    const adapter = detectAdapterFromHead(readSessionDetectHead(transcript));
    if (adapter !== null && adapter.readOn === undefined) return null;
  }
  return {
    session,
    transcript,
    cwd: text("cwd") ?? cwd,
    at: Date.parse(at),
    turnOver: event === "Stop",
    sessionEnded: event === "SessionEnd",
  };
}

/** Bring the cards of this device in line after `entry` was captured in `target`. */
export async function observeAfter(
  entry: Pick<CapturableEntry, "payload" | "at" | "cwd">,
  target: HookTarget,
): Promise<void> {
  try {
    const failed = await observe(entry, target);
    if (failed.length > 0) auditCapture("observed_work_failed", { errors: failed });
  } catch (error) {
    auditCapture("observed_work_failed", { errors: [errorName(error)] });
  }
}

/** Returns why sessions were not looked at, each as a code or the name of an error. */
async function observe(
  entry: Pick<CapturableEntry, "payload" | "at" | "cwd">,
  target: HookTarget,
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
      observedEventOf(entry, sessions),
      context,
    );
    return failed.map(({ reason }) => reason);
  } finally {
    policy.close();
  }
}
