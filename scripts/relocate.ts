/**
 * Relocation of source files by the procedure of rules R1 to R5 of
 * `docs/module-conventions.md`, one step of rule R3 per command:
 *
 *   bun scripts/relocate.ts <move|rewrite|remove|check> --plan <file>
 *     [--other <file>]... [--root <dir>] [--dry-run] [--json]
 *
 * `move` writes the file at its new path, leaves the exact shim at the
 * old one, retargets earlier shims and updates references that are not
 * imports; `rewrite` points every importer of a moved shim at the new
 * path, except where the new path lies in a declared module: there an
 * importer outside that module, under `src/` or not, takes the door in
 * every statement naming a moved file of the module when the door
 * forwards each requested name unchanged (values as values), and
 * otherwise changes none of them and is reported as kept on the shim,
 * never pointed at the inner path; `remove` deletes shims nothing
 * imports; `check` previews `move` and lists the importers `rewrite`
 * will meet. Exit 0 is success, 1 a refusal or a failed check after
 * writing (an importer of a shim that `rewrite` did not keep on it),
 * 2 bad arguments or an invalid plan. The regeneration commands the
 * report lists are run afterwards by hand.
 */

import { resolve } from "node:path";

import { runCommand, type RunResult } from "./relocation/run.ts";
import { COMMANDS, EXIT_INPUT, type Command, type Report } from "./relocation/types.ts";

export { ENTRY_FILES } from "./relocation/classify.ts";
export type { Report } from "./relocation/types.ts";

/** Parse the arguments and run the command, with paths relative to `cwd`. */
export function relocate(argv: ReadonlyArray<string>, cwd: string = process.cwd()): RunResult {
  const [first, ...rest] = argv;
  const command = COMMANDS.includes(first as Command) ? (first as Command) : null;
  let planFile: string | null = null;
  let root = cwd;
  let dryRun = false;
  const others: string[] = [];
  let error: string | null = command === null ? `unknown command ${first ?? "(none)"}` : null;
  for (let index = 0; error === null && index < rest.length; index += 1) {
    const argument = rest[index]!;
    const value = (): string | null => {
      const next = rest[index + 1];
      if (next === undefined || next.startsWith("--")) {
        error = `${argument} needs a value`;
        return null;
      }
      index += 1;
      return next;
    };
    if (argument === "--plan") {
      if (planFile !== null) error = "--plan is given twice";
      else planFile = value();
    } else if (argument === "--other") {
      const other = value();
      if (other !== null) others.push(other);
    } else if (argument === "--root") {
      const dir = value();
      if (dir !== null) root = resolve(cwd, dir);
    } else if (argument === "--dry-run") dryRun = true;
    else if (argument === "--json") continue;
    else error = `unknown argument ${argument}`;
  }
  if (error === null && planFile === null) error = "--plan is required";
  if (error !== null) {
    const name = command ?? "check";
    return {
      exitCode: EXIT_INPUT,
      report: {
        command: name,
        dryRun: dryRun || name === "check",
        moves: [],
        created: [],
        removed: [],
        edited: [],
        refusals: [{ from: "", code: "usage", detail: error }],
        importers: [],
        notes: [],
        followUp: [],
      },
    };
  }
  return runCommand({
    command: command!,
    root,
    planFile: resolve(cwd, planFile!),
    otherFiles: others.map((file) => resolve(cwd, file)),
    dryRun,
  });
}

/** The report as plain text. */
export function formatReport(report: Report): string {
  const lines = [`${report.command}${report.dryRun ? " (dry run)" : ""}`];
  for (const move of report.moves) {
    lines.push(`move ${move.from} -> ${move.to}: ${move.state ?? "refused"}`);
  }
  for (const refusal of report.refusals) {
    lines.push(`refused ${refusal.from || "(input)"}: ${refusal.code}: ${refusal.detail}`);
  }
  for (const path of report.created) lines.push(`created ${path}`);
  for (const path of report.removed) lines.push(`removed ${path}`);
  for (const entry of report.edited) lines.push(`edited ${entry.path} (${entry.replacements})`);
  for (const pair of report.importers) lines.push(`importer ${pair.importer} of ${pair.from}`);
  for (const note of report.notes) lines.push(`note ${note}`);
  for (const command of report.followUp) lines.push(`run ${command}`);
  return `${lines.join("\n")}\n`;
}

if (import.meta.main) {
  const argv = process.argv.slice(2);
  const { exitCode, report } = relocate(argv);
  const output = argv.includes("--json")
    ? `${JSON.stringify(report, null, 2)}\n`
    : formatReport(report);
  process.stdout.write(output);
  process.exit(exitCode);
}
