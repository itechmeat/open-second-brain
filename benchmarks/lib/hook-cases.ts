/** One payload for each occasion on which a host starts hooks, and the time it waits. */
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

import { eventsOf, hooksFor, runHook, transcriptOf, type HookPayload } from "./hooks.ts";
import type { Figure } from "./parts.ts";
import type { Place } from "./place.ts";
import { takeSamples, timed, timeFigures, type SampleCounts } from "./times.ts";

const SESSION = "33333333-3333-4333-8333-333333333333";
const SUBAGENT = { agent_id: "a1b2c3d4", agent_type: "general-purpose" };
const ANSWER = "The totals are checked and written into the report.";

export interface HookCase {
  readonly name: string;
  readonly payload: HookPayload;
}

const of = (name: string, event: string, fields: Record<string, unknown> = {}): HookCase => ({
  name,
  payload: { hook_event_name: event, session_id: SESSION, ...fields },
});

const CALL = { tool_use_id: "toolu_01" };
const WRITE = {
  ...CALL,
  tool_name: "Write",
  tool_input: { file_path: "docs/totals.md", content: "# Totals\n" },
};
const CASES: readonly HookCase[] = [
  of("session-start", "SessionStart", { source: "startup" }),
  of("session-start-compact", "SessionStart", { source: "compact" }),
  of("prompt", "UserPromptSubmit", { prompt: "Check the totals of the report." }),
  of("before-write", "PreToolUse", WRITE),
  of("before-shell", "PreToolUse", { ...CALL, tool_name: "Bash", tool_input: { command: "ls" } }),
  of("after-write", "PostToolUse", { ...WRITE, tool_response: { success: true } }),
  of("after-feedback", "PostToolUse", {
    ...CALL,
    tool_name: "mcp__plugin_open-second-brain_open-second-brain-writer__brain_feedback",
    tool_input: { topic: "totals", signal: "positive", principle: "Check the totals twice." },
    tool_response: { ok: true },
  }),
  of("subagent-start", "SubagentStart", SUBAGENT),
  of("subagent-stop", "SubagentStop", { ...SUBAGENT, stop_hook_active: false }),
  of("stop", "Stop", { stop_hook_active: false, last_assistant_message: ANSWER }),
  of("post-compact", "PostCompact", { trigger: "manual" }),
  of("session-end", "SessionEnd", { reason: "other" }),
];

/** The cases for the events of `build`; an event none of them covers is an error. */
export function hookCases(build: string, events: readonly string[] = eventsOf(build)): HookCase[] {
  const covered = new Set(CASES.map(({ payload }) => payload.hook_event_name));
  const missing = events.filter((event) => !covered.has(event));
  if (missing.length > 0) throw new Error(`no payload stands for ${missing.join(", ")}`);
  return CASES.filter(({ payload }) => events.includes(payload.hook_event_name));
}

const line = (type: string, content: unknown): string =>
  JSON.stringify({ type, sessionId: SESSION, message: { role: type, content } });

/** A conversation of one turn, for the hooks that read what was said. */
export function prepareTranscript(place: Place): void {
  const lines = [
    line("user", "Check the totals of the report."),
    line("assistant", [{ type: "text", text: ANSWER }]),
  ];
  const file = transcriptOf(place.outside, SESSION);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, `${lines.join("\n")}\n`);
}

/** The figure of an occasion as a whole: the host goes on after the slowest hook it waits for. */
const ALL = "all";

/**
 * The time of each hook of an occasion, all started together as a host
 * starts them. Alone, a hook that delivers for its siblings would wait
 * for them in vain.
 */
export async function timeHooks(
  place: Place,
  name: string,
  payload: HookPayload,
  counts: SampleCounts,
): Promise<Figure[]> {
  const hooks = hooksFor(place.build, payload);
  let turn = 0;
  const taken = await takeSamples(place, counts, async () => {
    // A turn of its own: an event that was handled once is left at once.
    const own = { ...payload, prompt_id: `${name}-${++turn}` };
    const each = await Promise.all(hooks.map((hook) => timed(() => runHook(place, hook, own))));
    const waited = each.filter((_, index) => !hooks[index]!.async);
    return [Math.max(0, ...waited), ...each];
  });
  return [ALL, ...hooks.map((hook) => hook.name)].flatMap((label, index) =>
    timeFigures(`${name}/${label}`, {
      first: taken.first.map((sample) => sample[index]!),
      repeated: taken.repeated.map((sample) => sample[index]!),
    }),
  );
}
