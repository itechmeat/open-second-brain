/**
 * Shared pieces of the change command tests: the machine config that
 * names the command, the command line of `trigger-command.ts`, and the
 * calls it recorded.
 */
import { existsSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { join } from "node:path";

/** The fixture command (`trigger-command.ts`), resolved here: a test that uses it depends on that file. */
export const TRIGGER_COMMAND = realpathSync(join(import.meta.dir, "trigger-command.ts"));

/**
 * The command line that runs the fixture under this runtime, recording to
 * `out`, exiting with `status` after sleeping `sleepMs` (until `release`
 * exists, when given: see the fixture).
 */
export function commandLine(out: string, status = 0, sleepMs = 0, release?: string): string {
  const line = `"${process.execPath}" "${TRIGGER_COMMAND}" "${out}" ${status} ${sleepMs}`;
  return release === undefined ? line : `${line} "${release}"`;
}

/**
 * Write the machine config at `path`: an agent name and the given keys.
 * Every value is single-quoted, as the config reader strips one pair of
 * quotes and a command line may start and end with a double quote.
 */
export function writeMachineConfig(path: string, keys: Readonly<Record<string, string>>): void {
  const lines = ["agent_name: owner-agent"];
  for (const [key, value] of Object.entries(keys)) lines.push(`${key}: '${value}'`);
  writeFileSync(path, `${lines.join("\n")}\n`);
}

/** One line the fixture command wrote. */
export type CommandMark =
  | { readonly mark: "start" | "end"; readonly pid: number }
  | { readonly mark: "payload"; readonly pid: number; readonly payload: TriggerPayload };

/** The parts of a payload the tests read. */
export interface TriggerPayload {
  readonly schema: number;
  readonly event: string;
  readonly store_id: string | null;
  readonly device: string | null;
  readonly language: string;
  readonly changes: ReadonlyArray<Record<string, unknown>>;
  readonly line_changes: ReadonlyArray<Record<string, unknown>>;
  readonly previous_change_at: string | null;
  readonly seconds_since_previous: number | null;
  readonly snapshot: string | null;
  readonly counts: Record<string, number> | null;
}

/** Every line the fixture command wrote to `out`, in order. */
export function commandMarks(out: string): CommandMark[] {
  if (!existsSync(out)) return [];
  return readFileSync(out, "utf8")
    .split("\n")
    .filter((line) => line.trim() !== "")
    .map((line) => JSON.parse(line) as CommandMark);
}

/** The documents the command received, one per call. */
export function commandCalls(out: string): TriggerPayload[] {
  return commandMarks(out).flatMap((m) => (m.mark === "payload" ? [m.payload] : []));
}
