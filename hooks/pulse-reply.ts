#!/usr/bin/env -S bun
/**
 * UserPromptSubmit hook: the owner's replies to the pulse board.
 *
 * The owner answers an item by starting a prompt line with `=` and its
 * token (`=osb4 use the second option`); `=osb4 ?` or a bare `=osb4`
 * asks to see it, and `=osb4 ! text` insists on the answer from another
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
 *      nothing more, so it costs what it cost before the index existed.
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
 *      its closing instruction, and the notice of a cut is in the board
 *      language.
 *
 * Guarantees:
 *   - IT WRITES NO BOARD RECORD, whatever the board shows: answering and
 *     closing are the agent's calls of `brain_pulse`.
 *   - FAIL-OPEN: no store (or a machine not on it) prints nothing; any
 *     other failure prints nothing and is one line in the device-local
 *     hook audit (the vault's hook audit when no store can be inspected).
 *     The prompt always proceeds.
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

import { PULSE_HOOK_LOCK_BUDGET_MS } from "../src/core/pulse/constants.ts";
import { openPulseStore } from "../src/core/pulse/handler.ts";
import { pulseLanguage } from "../src/core/pulse/i18n.ts";
import { pulseFolderKeyOf, pulseGroupOf } from "../src/core/pulse/identity.ts";
import { renderReplyBusy, renderReplyContext, replyLines } from "../src/core/pulse/reply.ts";
import {
  PulseBoardBusyError,
  pulseBoardLanguage,
  pulseReplyIndex,
  readPulseSnapshot,
  refreshPulse,
} from "../src/core/pulse/snapshot.ts";
import { hookAuditDir } from "../src/core/brain/paths.ts";
import { appendAuditRecord } from "../src/core/reliability/audit.ts";
import { deviceHookAuditDir } from "../src/core/view/auto-render.ts";
import { isContextEventName } from "./lib/context-events.ts";
import { resolveHookTarget } from "./lib/hook-vault.ts";
import {
  fitHostContextFor,
  HOST_CONTEXT_CEILING_CHARS,
  hostMeasureOf,
} from "./lib/host-context-ceiling.ts";
import { armProcessCeiling, resolveHookCeilingMs } from "./lib/process-ceiling.ts";
import { asHookPayload, readHookInput } from "./lib/stdin.ts";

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

async function main(): Promise<void> {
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
    const prompt = typeof payload.prompt === "string" ? payload.prompt : "";

    const target = resolveHookTarget();
    if (target === null) return;
    const vault = target.hasVault ? target.vault : null;
    auditVault = vault;
    try {
      const opened = openPulseStore();
      if (opened.store === null) return; // not on the store: the board is not here
      const replies = replyLines(prompt);
      let refreshed;
      try {
        refreshed = refreshPulse(opened.store, {
          now: Date.now,
          budgetMs: PULSE_HOOK_LOCK_BUDGET_MS,
        });
      } catch (err) {
        if (!(err instanceof PulseBoardBusyError)) throw err;
        // The refresh lock stayed busy past the budget and no snapshot is
        // on disk: no fold here, one line telling the agent to read the
        // item itself before it acts on the owner's line.
        if (replies.length > 0)
          emit(hookEventName, renderReplyBusy(pulseBoardLanguage(opened.store)));
        return;
      }
      // No reply line: the index of spellings is not read, so the prompt costs what it did.
      if (replies.length === 0) return;
      // A stream that cannot be read whole: the snapshot on disk answers, not a partial fold.
      const snapshot =
        refreshed.incomplete.length > 0 ? readPulseSnapshot(opened.store) : refreshed.snapshot;
      if (snapshot === null) return;
      // The index file of the snapshot's generation; with none (a snapshot
      // of the previous build, a write that failed between the two files),
      // the spellings are resolved from the snapshot's own items.
      const index = pulseReplyIndex(opened.store, snapshot);
      const cwd =
        typeof payload.cwd === "string" && payload.cwd.length > 0 ? payload.cwd : process.cwd();
      // The session's group, and the key 2.2.0 gave its folder: a 2.2.0
      // group of that key no write adopted yet is the session's own.
      const text = renderReplyContext(
        snapshot,
        index,
        pulseGroupOf(cwd, vault),
        replies,
        { measure: hostMeasureOf(payload), ceiling: HOST_CONTEXT_CEILING_CHARS },
        pulseFolderKeyOf(cwd, vault),
      );
      // The last guard, as every hook applies it; its notice in the board language.
      // The context is built within the same ceiling, so the guard cuts nothing.
      const { strings } = pulseLanguage(snapshot.language);
      emit(
        hookEventName,
        fitHostContextFor(payload, text, "", (kept, total) => strings.contextCut(kept, total)),
      );
    } catch (err) {
      audit(vault, "pulse_reply", {
        error: err instanceof Error ? err.message : String(err),
      });
    }
  } finally {
    disarm();
  }
}

main().catch(() => {
  // Never crash the runtime; the prompt proceeds whatever this hook does.
});
