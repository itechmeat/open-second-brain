#!/usr/bin/env -S bun
/**
 * SubagentStart / PostToolUse hook: delivers the operator's context
 * payload into a delegated sub-agent (context-injection-pipeline).
 *
 * This entry reads the payload and nothing more. The delivery itself is
 * `hooks/lib/subagent-delivery.ts`, which reads the store and the rules:
 * it loads only for a payload marked with a non-empty `agent_id`. The
 * host starts this hook on every edit, and an edit of the main session,
 * which `active-inject` serves, ends here.
 *
 * Quiet on failures: we never block the agent here. If we crash, we
 * exit 0 so the turn proceeds.
 */

import { asHookPayload, readHookInput } from "./lib/stdin.ts";

async function main(): Promise<void> {
  let payload;
  try {
    payload = asHookPayload(await readHookInput());
  } catch {
    return;
  }
  // The host assigns `agent_id` inside a delegated sub-agent and only
  // there; `agent_type` alone is not a sub-agent marker (the host also
  // sends it on the main thread of a session started with `--agent`).
  const agentId = payload.agent_id;
  if (typeof agentId !== "string" || agentId.length === 0) return;
  const { deliverToSubagent } = await import("./lib/subagent-delivery.ts");
  await deliverToSubagent(payload, agentId);
}

main().catch(() => {
  // Never block on hook crash.
});
