#!/usr/bin/env -S bun
/**
 * UserPromptSubmit hook: the owner's replies to the pulse board.
 *
 * The owner answers an item by starting a prompt line with `=` and its
 * token (`=o2b4 use the second option`); `=o2b4 ?` or a bare `=o2b4`
 * asks to see it, and `=o2b4 ! text` insists on the answer from another
 * project's session (design D6). This hook names, for each such line,
 * what the token names on the board and what the line asks of the agent:
 * in the item's own project the reply is acted on; in another project's
 * session a reply records nothing (the line names the two forms), a show
 * shows the item, and an insistence is recorded by the item's immutable
 * id with no work and no close:
 *
 *   1. It refreshes the board's device-local snapshot (the cheap check of
 *      the snapshot module; a refresh lock budget of 250 ms), on every
 *      prompt, so a change that arrived by sync is noticed with no daemon.
 *   2. It reads the reply lines of the prompt (`src/core/pulse/reply.ts`:
 *      lines inside fenced code blocks and lines starting with `>` are no
 *      replies; at most five are handled). A prompt with none reads
 *      nothing more, so it costs what it cost before the index existed,
 *      and is given the turn reminder (change pulse-notices, design D11)
 *      as one fenced line, unless `pulse.turn_reminder` is off.
 *   3. Otherwise it resolves each reply's spelling over the whole board
 *      through the one resolver (`src/core/pulse/resolver.ts`), from the
 *      index of spellings beside the snapshot (`spellings.json`, archived
 *      items included, read only now, and only while it carries the
 *      snapshot's generation stamp; otherwise from the snapshot's own
 *      items), so it stays within its time bound and reads no stream; a
 *      spelling that names several items lists at most five candidates
 *      and selects none. Then it resolves the session's group from the
 *      payload `cwd` and injects one line per reply, fenced as untrusted
 *      content (the agents wrote the summaries), inside the host's output
 *      budget: the budget is divided among the reply lines, so each keeps
 *      its closing instruction.
 *
 * Before all of it, on every prompt of a machine with a vault or a store
 * (with neither there is no hook state to keep it in, and the session
 * start gives the line), it tells an outdated session once that only a
 * restart runs the installed version (design D4.2,
 * `lib/outdated-session.ts`): the line goes first, once per session and
 * installed version, recorded in the injection ledger with the install
 * record's file time and size, so the record is parsed again only when
 * it changed. A payload without a session id gets no line.
 *
 * Guarantees:
 *   - IT WRITES NO BOARD RECORD, whatever the board shows: answering and
 *     closing are the agent's calls of `brain_pulse`.
 *   - FAIL-OPEN: no store (or a machine not on it) prints nothing of the
 *     board; any other failure prints nothing of it and is one line in the
 *     device-local hook audit (the vault's hook audit when no store can be
 *     inspected). The outdated-session line never fails the hook: what
 *     cannot be read gives no line. The prompt always proceeds.
 *   - A board stream that cannot be read whole is answered from the
 *     snapshot on disk, never from a partial fold. A refresh lock busy
 *     past the budget with no usable snapshot on disk folds nothing: a
 *     prompt with a reply line gets one line saying the board could not
 *     be read just now and that the agent reads the item with brain_pulse
 *     before acting on the owner's line. While no index file of
 *     the snapshot's generation stands beside it (a build of the previous
 *     release, a reader between the two writes of a rebuild, a write that
 *     failed between them), the spellings are resolved from the
 *     snapshot's own items, as 2.2.0 did.
 */

import { promptMemoryDeferred } from "../src/core/config.ts";
import { fenceUntrustedContent } from "../src/core/text/index.ts";
import { openPulse, type PulseGroupsOf } from "../src/core/pulse/index.ts";
import type { StoreHandle } from "../src/core/store/store-handle.ts";
import { hookAuditDir } from "../src/core/state/machine-state-paths.ts";
import { appendAuditRecord } from "../src/core/reliability/audit.ts";
import {
  PULSE_HOST_FACTS,
  pulseViewOperations,
  noteMissingPulseOperation,
} from "../src/core/maintenance/pulse-operations.ts";
import { childSession } from "./lib/child-session.ts";
import { deviceHookAuditDir } from "./lib/device-audit-dir.ts";
import { isContextEventName } from "./lib/context-events.ts";
import { resolveHookTarget } from "./lib/hook-vault.ts";
import {
  fitHostContext,
  HOST_CONTEXT_CEILING_CHARS,
  hostMeasureOf,
  type HostMeasure,
} from "./lib/host-context-ceiling.ts";
import { recordOutdatedSessionNoticed } from "./lib/injection-ledger.ts";
import {
  hookSessionInput,
  outdatedLineReserve,
  promptOutdatedNotice,
  withOutdatedLine,
} from "./lib/outdated-session.ts";
import { armProcessCeiling, resolveHookCeilingMs } from "./lib/process-ceiling.ts";
import { asHookPayload, readHookInput, type HookPayloadBase } from "./lib/stdin.ts";
import { armHookLockWait } from "./lib/lock-wait.ts";

const HOOK = "pulse-reply";

/** One best-effort line in the device-local hook audit, else the vault's. Never throws. */
function audit(vault: string | null, action: string, details: Record<string, unknown>): void {
  try {
    const dir = deviceHookAuditDir() ?? (vault !== null ? hookAuditDir(vault) : null);
    if (dir === null) return;
    appendAuditRecord(dir, {
      timestamp: new Date().toISOString(),
      actor: HOOK,
      action,
      target: "UserPromptSubmit",
      ok: false,
      details: { hook: HOOK, ...details },
    });
  } catch {
    // best-effort: auditing never disturbs the prompt
  }
}

/** The hook's one answer: `context` for the agent. */
function emit(hookEventName: string, context: string): void {
  process.stdout.write(
    JSON.stringify({ hookSpecificOutput: { hookEventName, additionalContext: context } }) + "\n",
  );
}

/** The members of the board this hook uses. */
type ReplyBoard = PulseGroupsOf<"call" | "reply" | "board" | "listing">;

/** The room the board's lines have: the host's ceiling, less what the line ahead of them takes. */
interface ReplyRoom {
  readonly measure: HostMeasure;
  readonly ceiling: number;
}

/**
 * The turn reminder (change pulse-notices, design D11), one fenced line,
 * English like every fixed word, ending with the one instruction on the
 * language of the board's texts (change pulse-writing-language); wrapped
 * as the hook's other output is: the
 * server instructions are read once at the start, so a later turn is
 * given the duty to raise a notice again. Printed on every prompt that
 * holds no item token, never beside one (the reply lines then carry the
 * context), and only while the setting `pulse.turn_reminder` is on, the
 * prompt memory is not deferred and the session is no declared child.
 */
function turnReminderLine(board: ReplyBoard, store: StoreHandle): string | null {
  const { PULSE_ASK_RULE, PULSE_BLOCK_ORIGIN, PULSE_LANGUAGE_RULE, PULSE_STRINGS } = board;
  if (promptMemoryDeferred() || !board.pulseTurnReminderOn(store)) return null;
  // The ask rule's sentence is a fixed English text like every fixed word
  // (the pulse ask rule); the one instruction on the language of the
  // board's texts ends the reminder, naming no language.
  return fenceUntrustedContent(
    `${PULSE_STRINGS.turnReminder} ${PULSE_ASK_RULE.turnReminder} ${PULSE_LANGUAGE_RULE}`,
    PULSE_BLOCK_ORIGIN,
  );
}

/**
 * The board's answer to the reply lines of `payload`, or `null` when it
 * has nothing to say: no store, no reply line, no snapshot. A failure is
 * one line in the hook audit and no answer.
 */
async function boardReply(
  payload: HookPayloadBase,
  vault: string | null,
  room: ReplyRoom,
): Promise<string | null> {
  const prompt = typeof payload.prompt === "string" ? payload.prompt : "";
  try {
    const board = await openPulse().groups("call", "reply", "board", "listing");
    const replies = board.replyLines(prompt);
    // A declared child session has no turn reminder, so a prompt with no
    // reply line asks nothing of the board there; a line that names an item
    // is answered, and the answer goes into the child's report.
    const child = (await childSession()) !== null;
    if (replies.length === 0 && child) return null;
    const opened = board.openPulseStore(undefined, PULSE_HOST_FACTS);
    if (opened.store === null) return null; // not on the store: the board is not here
    let refreshed;
    try {
      refreshed = board.refreshPulse(opened.store, {
        now: Date.now,
        view: await pulseViewOperations(),
        budgetMs: board.PULSE_HOOK_LOCK_BUDGET_MS,
      });
    } catch (err) {
      if (!(err instanceof board.PulseBoardBusyError)) throw err;
      // The refresh lock stayed busy past the budget and no snapshot is
      // on disk: no fold here, one line telling the agent to read the
      // item itself before it acts on the owner's line.
      return replies.length > 0
        ? board.renderReplyBusy(child)
        : turnReminderLine(board, opened.store);
    }
    // No reply line: the index of spellings is not read, so the prompt
    // costs what it did, and the turn reminder is the one line injected
    // (change pulse-notices, design D11).
    if (replies.length === 0) return turnReminderLine(board, opened.store);
    // A stream that cannot be read whole: the snapshot on disk answers, not a partial fold.
    const snapshot =
      refreshed.incomplete.length > 0 ? board.readPulseSnapshot(opened.store) : refreshed.snapshot;
    if (snapshot === null) return null;
    // The index file of the snapshot's generation; with none (a snapshot
    // of the previous build, a write that failed between the two files),
    // the spellings are resolved from the snapshot's own items.
    const index = board.pulseReplyIndex(opened.store, snapshot);
    const cwd =
      typeof payload.cwd === "string" && payload.cwd.length > 0 ? payload.cwd : process.cwd();
    // The session's group, and the key 2.2.0 gave its folder: a 2.2.0
    // group of that key no write adopted yet is the session's own.
    const text = board.renderReplyContext(
      snapshot,
      index,
      board.pulseGroupOf(cwd, vault, PULSE_HOST_FACTS, board.pulseKnownIn(snapshot)),
      replies,
      { measure: room.measure, ceiling: room.ceiling },
      board.pulseFolderKeyOf(cwd, vault, PULSE_HOST_FACTS),
      child,
    );
    // The last guard, as every hook applies it.
    // The context is built within the same ceiling, so the guard cuts nothing.
    return fitHostContext(text, "", room.ceiling, room.measure, (kept, total) =>
      board.PULSE_STRINGS.contextCut(kept, total),
    );
  } catch (err) {
    noteMissingPulseOperation(HOOK, err);
    audit(vault, "pulse_reply", {
      error: err instanceof Error ? err.message : String(err),
    });
    return null;
  }
}

async function main(): Promise<void> {
  armHookLockWait();
  let auditVault: string | null = null;
  const disarm = armProcessCeiling({
    ceilingMs: resolveHookCeilingMs(),
    onExpire: () => audit(auditVault, "hook_ceiling_exceeded", {}),
  });
  try {
    let payload;
    try {
      payload = asHookPayload(await readHookInput());
    } catch {
      return; // unreadable payload: nothing to answer
    }
    const hookEventName =
      typeof payload.hook_event_name === "string" && payload.hook_event_name.length > 0
        ? payload.hook_event_name
        : "UserPromptSubmit";
    if (!isContextEventName(hookEventName)) return;

    // Neither a vault nor a store: no board and no hook state to keep the
    // notice's ledger in, so nothing (the session start gives the line).
    const target = resolveHookTarget();
    if (target === null) return;
    const vault = target.hasVault ? target.vault : null;
    auditVault = vault;
    // The line to an outdated session, once per session and installed
    // version, kept in the session's hook state beside the other ledger keys.
    const notice = promptOutdatedNotice({
      ...hookSessionInput(payload),
      sessionId: payload.session_id,
      ledgerVault: target.vault,
    });
    const measure = hostMeasureOf(payload);
    const reply = await boardReply(payload, vault, {
      measure,
      ceiling: HOST_CONTEXT_CEILING_CHARS - outdatedLineReserve(notice.line, measure),
    });
    const context = withOutdatedLine(notice.line, reply ?? "", measure);
    if (context.length > 0) emit(hookEventName, context);
    if (notice.stamp !== null && typeof payload.session_id === "string") {
      recordOutdatedSessionNoticed(target.vault, payload.session_id, notice.stamp);
    }
  } finally {
    disarm();
  }
}

main().catch(() => {
  // Never crash the runtime; the prompt proceeds whatever this hook does.
});
