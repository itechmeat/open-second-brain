/**
 * A brain with contested facts and a resolver command that leaves a mark, for
 * the tests of who may name a command Open Second Brain runs.
 */
import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { openClaims } from "../../src/core/claims/index.ts";

const { appendClaimEvent } = await openClaims().ledger();

/** Two claims of one slot that contradict each other, about `entity`. */
export function contest(vault: string, entity = "acme"): void {
  for (const [day, value] of [
    ["01", "Berlin"],
    ["05", "Lisbon"],
  ] as const) {
    appendClaimEvent(
      vault,
      {
        ts: `2026-06-${day}T10:00:00Z`,
        agent: "agent-a",
        entity,
        aspect: "hq",
        value,
        source: `[[note-${day}]]`,
      },
      { resolveDeviceId: () => "dev-a" },
    );
  }
}

export interface MarkingCommand {
  /** The command line, as a user would type it. */
  readonly line: string;
  /** Whether the command was started. */
  ran(): boolean;
}

/** A command that writes a file named after `name` in `folder` and gives no verdict. */
export function markingCommand(folder: string, name: string): MarkingCommand {
  const mark = join(folder, `${name}.ran`);
  const script = join(folder, `${name}.mjs`);
  writeFileSync(
    script,
    `import { writeFileSync } from "node:fs";\n` +
      `writeFileSync(${JSON.stringify(mark)}, "");\n` +
      `console.log('{"verdicts":{}}');\n`,
  );
  return { line: `"${process.execPath}" "${script}"`, ran: () => existsSync(mark) };
}

/** The machine-config line that names `command` as the resolver. */
export const resolverLine = (command: string): string =>
  `brain_hygiene_resolver_cmd: ${JSON.stringify(command)}\n`;

/** The block of `_brain.yaml` that names `command` as the resolver. */
export const resolverBlock = (command: string): string =>
  `hygiene:\n  dedup_threshold: 0.9\n  resolver_cmd: '${command}'\n`;
