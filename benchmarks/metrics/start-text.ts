/**
 * The characters a session is given at its start, by receiver: what the
 * hooks of the build deliver for the payload the host sends.
 */
import { runEvent, type HookPayload } from "../lib/hooks.ts";
import type { Figure, Metric } from "../lib/parts.ts";
import { settle } from "../lib/rest.ts";

const MAIN_SESSION = "11111111-1111-4111-8111-111111111111";
const CHILD_SESSION = "22222222-2222-4222-8222-222222222222";
const SUBAGENT = { agent_id: "a1b2c3d4", agent_type: "general-purpose" };

interface Receiver {
  readonly name: string;
  readonly payload: HookPayload;
  readonly env?: Readonly<Record<string, string>>;
}

/** In the order they come in a session, so that what is told once is told to the first. */
const RECEIVERS: readonly Receiver[] = [
  {
    name: "main/startup",
    payload: { hook_event_name: "SessionStart", session_id: MAIN_SESSION, source: "startup" },
  },
  {
    name: "main/compact",
    payload: { hook_event_name: "SessionStart", session_id: MAIN_SESSION, source: "compact" },
  },
  {
    name: "subagent/start",
    payload: { hook_event_name: "SubagentStart", session_id: MAIN_SESSION, ...SUBAGENT },
  },
  {
    // The host announces the compaction of a subagent as a session start that names the subagent.
    name: "subagent/compact",
    payload: {
      hook_event_name: "SessionStart",
      session_id: MAIN_SESSION,
      source: "compact",
      ...SUBAGENT,
    },
  },
  {
    name: "child/startup",
    payload: { hook_event_name: "SessionStart", session_id: CHILD_SESSION, source: "startup" },
    env: { OPEN_SECOND_BRAIN_SESSION_ROLE: "child" },
  },
];

export default {
  dimension: "cost",
  title: "Start text by receiver",
  unit: "characters",
  stores: ["small"],
  async measure({ brain }) {
    const place = await brain("small");
    const figures: Figure[] = [];
    for (const { name, payload, env } of RECEIVERS) {
      // A worker of the start before must not write while this receiver reads.
      if (figures.length > 0) await settle(place);
      const texts = Object.values(await runEvent(place, payload, env));
      figures.push({ name, value: texts.reduce((sum, text) => sum + text.length, 0) });
    }
    return figures;
  },
} satisfies Metric;
