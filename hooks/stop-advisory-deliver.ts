#!/usr/bin/env -S bun
/**
 * Async Stop hook (Claude Code only): prints the end-of-turn advisories the
 * synchronous Stop hooks handed over (hooks/lib/stop-advisory-handover.ts).
 *
 * The producers - `stop-log-guardrail`, `answer-quote-check` and
 * `hygiene-digest` - run as synchronous hooks, do every read and every
 * durable write, print nothing, and leave their text in a device-local file.
 * This hook runs as an `async` entry in hooks/hooks.json, so Claude Code
 * hands its `additionalContext` to the model with the next user message, does
 * not print it in the chat, and starts no model turn for it. It only reads,
 * removes and prints: if a one-shot `claude -p` run kills it at teardown,
 * only the advisory text is lost.
 *
 * Gates (all silent):
 *   1. Unreadable payload, or `stop_hook_active === true`.
 *   2. Not Claude Code, `stop_advisory_delivery: "sync"`, or no session id:
 *      the producers printed their own synchronous form, nothing was handed
 *      over.
 *   3. No producer enabled: nothing will be handed over, so no wait.
 *
 * Output: one `hookSpecificOutput.additionalContext` with the advisories in
 * producer order, separated by a blank line. Crashes exit 0.
 */

import {
  promptMemoryDeferred,
  resolveHygieneDigestEnabled,
  resolveQuoteCheckEnabled,
} from "../src/core/config.ts";
import { childSession } from "./lib/child-session.ts";
import { asHookPayload, readHookInput } from "./lib/stdin.ts";
import {
  stopAdvisoryHandsOver,
  stopGuardrailEnabled,
  takeStopAdvisories,
  type StopAdvisoryProducer,
} from "./lib/stop-advisory-handover.ts";
import { armHookLockWait } from "./lib/lock-wait.ts";

/** A producer's switch, off when it cannot be read. */
function switchOn(resolve: () => boolean): boolean {
  try {
    return resolve();
  } catch {
    return false;
  }
}

async function main(): Promise<void> {
  armHookLockWait("end");
  let payload;
  try {
    payload = asHookPayload(await readHookInput());
  } catch {
    return;
  }
  if (payload.stop_hook_active === true) return;
  if (!(await stopAdvisoryHandsOver(payload))) return;

  // Wait only for the producers that will write: a switched-off producer
  // returns before its hand-over.
  const expected: StopAdvisoryProducer[] = [];
  // A switch that cannot be read reads as its producer reads it: the
  // reminder stays on; the quote check and the digest fail on the same read
  // and hand nothing over, so they are not waited for.
  // In a declared child session the reminder and the digest say nothing.
  const child = (await childSession()) !== null;
  if (!child && stopGuardrailEnabled()) expected.push("stop-log-guardrail");
  if (switchOn(resolveQuoteCheckEnabled)) expected.push("answer-quote-check");
  if (!child && switchOn(resolveHygieneDigestEnabled) && !promptMemoryDeferred())
    expected.push("hygiene-digest");
  if (expected.length === 0) return;

  // Loaded before the take, which removes what it returns: a load that fails
  // leaves the advisories where they are.
  const { fitHostContextFor } = await import("./lib/host-context-ceiling.ts");
  const advisories = takeStopAdvisories(payload, expected);
  if (advisories.length === 0) return;
  process.stdout.write(
    `${JSON.stringify({
      hookSpecificOutput: {
        hookEventName: "Stop",
        additionalContext: fitHostContextFor(payload, advisories.join("\n\n")),
      },
    })}\n`,
  );
}

main().catch(() => {
  // Never deadlock on a hook crash.
});
