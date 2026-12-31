/** Whether a session was made of the parts the run configured, and of no others. */
import type { SessionParts, SessionRecord } from "./parts.ts";

const KINDS = [
  ["servers", "server"],
  ["plugins", "plugin"],
  ["instructions", "instruction file"],
] as const satisfies ReadonlyArray<readonly [keyof SessionParts, string]>;

/** What makes the result of a session invalid, each by name. */
export function partFaults({ parts, expected }: Pick<SessionRecord, "parts" | "expected">) {
  return KINDS.flatMap(([kind, word]) => [
    ...parts[kind]
      .filter((name) => !expected[kind].includes(name))
      .map((name) => `foreign ${word} ${name}`),
    ...expected[kind]
      .filter((name) => !parts[kind].includes(name))
      .map((name) => `missing ${word} ${name}`),
  ]);
}
