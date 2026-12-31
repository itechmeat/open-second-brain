/** What a session start says to the person about a project link that is not followed. */
import { defaultConfigPath, unlinkedPointerNotice } from "../../src/core/config.ts";
import { detectHookRuntime } from "./host-context-ceiling.ts";

/**
 * What the host shows its user at a session start when the project's own
 * link to a brain is not followed (`unlinkedPointerNotice`): Claude Code and
 * Codex show `systemMessage` to the person and keep it from the model, so
 * only they are handed it. Said once per link; empty on any failure.
 */
export function unlinkedPointerMessage(payload: unknown): { systemMessage?: string } {
  try {
    const runtime = detectHookRuntime(payload);
    if (runtime !== "claudecode" && runtime !== "codex") return {};
    const line = unlinkedPointerNotice(defaultConfigPath(), process.cwd());
    return line === null ? {} : { systemMessage: `Open Second Brain: ${line}` };
  } catch {
    return {};
  }
}
