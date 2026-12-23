/**
 * Relocation of source files by the procedure of rules R1 to R5 of
 * `docs/module-conventions.md`, one step of rule R3 per command:
 *
 *   bun scripts/relocate.ts <move|rewrite|remove|check> --plan <file>
 *     [--other <file>]... [--root <dir>] [--dry-run] [--json]
 *   bun scripts/relocate.ts doors [--by-load-points] [--from <path>]...
 *     [--within <path>]... [--root <dir>] [--dry-run] [--json]
 *   bun scripts/relocate.ts verify-doors --base <ref> --scope <file>
 *     [--report <file>] [--root <dir>] [--json]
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
 *
 * A direct relocation (rule R3, design Decisions 3 to 6) runs as
 * `derive` (a plan from a rules file and the catalogue), `direct`
 * (the whole move with no shim, `--dry-run` previews it) and `verify`
 * (the equivalence proof against a base revision). A plan of one kind
 * given to a command of the other is `plan-invalid` with exit 2.
 *
 * `doors` retargets every statement whose door can serve it to that
 * door and keeps every other statement with a reason, after verifying
 * the combined result in memory. It needs no plan. With
 * `--by-load-points` it follows each name to its declaration, splits a
 * statement whose names have several homes, judges the whole rewrite by
 * what each load point loads and maintains the `allow` and `exceptions`
 * lists of the declarations.
 *
 * `verify-doors` compares a rewritten tree with its base and knows
 * nothing of the rules that made it.
 */

import { resolve } from "node:path";

import { runDerive } from "./relocation/derive.ts";
import { runDirect } from "./relocation/direct.ts";
import { runCommand, type RunResult } from "./relocation/run.ts";
import { runVerifyDoors } from "./relocation/verify-doors.ts";
import { runVerify } from "./relocation/verify.ts";
import { COMMANDS, EXIT_INPUT, type Command, type Report } from "./relocation/types.ts";

export { ENTRY_FILES } from "./relocation/classify.ts";
export type { Report } from "./relocation/types.ts";

/** Parse the arguments and run the command, with paths relative to `cwd`. */
export function relocate(argv: ReadonlyArray<string>, cwd: string = process.cwd()): RunResult {
  const [first, ...rest] = argv;
  const command = COMMANDS.includes(first as Command) ? (first as Command) : null;
  let planFile: string | null = null;
  let rulesFile: string | null = null;
  let outFile: string | null = null;
  let checkFile: string | null = null;
  let baseRef: string | null = null;
  let reportFile: string | null = null;
  let root = cwd;
  let scopeFile: string | null = null;
  let byLoadPoints = false;
  let dryRun = false;
  const others: string[] = [];
  const fromPaths: string[] = [];
  const withinPaths: string[] = [];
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
    } else if (argument === "--rules") {
      if (rulesFile !== null) error = "--rules is given twice";
      else rulesFile = value();
    } else if (argument === "--out") {
      if (outFile !== null) error = "--out is given twice";
      else outFile = value();
    } else if (argument === "--check") {
      if (checkFile !== null) error = "--check is given twice";
      else checkFile = value();
    } else if (argument === "--base") {
      if (baseRef !== null) error = "--base is given twice";
      else baseRef = value();
    } else if (argument === "--report") {
      if (reportFile !== null) error = "--report is given twice";
      else reportFile = value();
    } else if (argument === "--scope" && command === "verify-doors") {
      if (scopeFile !== null) error = "--scope is given twice";
      else scopeFile = value();
    } else if (argument === "--by-load-points" && command === "doors") {
      byLoadPoints = true;
    } else if (argument === "--from" && command === "doors") {
      const path = value();
      if (path !== null) fromPaths.push(path);
    } else if (argument === "--within" && command === "doors") {
      const path = value();
      if (path !== null) withinPaths.push(path);
    } else if (argument === "--dry-run") dryRun = true;
    else if (argument === "--json") continue;
    else error = `unknown argument ${argument}`;
  }
  if (error === null && command === "derive") {
    if (rulesFile === null) error = "--rules is required";
    else if (planFile !== null) error = "--plan is not a derive argument";
    else if ((outFile === null) === (checkFile === null))
      error = "exactly one of --out and --check is required";
    else if (others.length > 0 || dryRun || baseRef !== null || reportFile !== null) {
      error = "derive takes no --other, --dry-run, --base or --report";
    }
  } else if (error === null && command === "direct") {
    if (planFile === null) error = "--plan is required";
    else if (
      rulesFile !== null ||
      outFile !== null ||
      checkFile !== null ||
      baseRef !== null ||
      reportFile !== null
    ) {
      error = "direct takes no --rules, --out, --check, --base or --report";
    }
  } else if (error === null && command === "verify") {
    if (planFile === null) error = "--plan is required";
    else if (baseRef === null) error = "--base is required";
    else if (
      rulesFile !== null ||
      outFile !== null ||
      checkFile !== null ||
      others.length > 0 ||
      dryRun
    ) {
      error = "verify takes no --rules, --out, --check, --other or --dry-run";
    }
  } else if (error === null && command === "verify-doors") {
    if (baseRef === null) error = "--base is required";
    else if (scopeFile === null) error = "--scope is required";
    else if (
      planFile !== null ||
      rulesFile !== null ||
      outFile !== null ||
      checkFile !== null ||
      others.length > 0 ||
      dryRun
    ) {
      error = "verify-doors takes no --plan, --rules, --out, --check, --other or --dry-run";
    }
  } else if (error === null && command === "doors") {
    if (
      planFile !== null ||
      others.length > 0 ||
      rulesFile !== null ||
      outFile !== null ||
      checkFile !== null ||
      baseRef !== null ||
      reportFile !== null
    ) {
      error = "doors takes no --plan, --other, --rules, --out, --check, --base or --report";
    }
  } else if (error === null) {
    if (planFile === null) error = "--plan is required";
    else if (
      rulesFile !== null ||
      outFile !== null ||
      checkFile !== null ||
      baseRef !== null ||
      reportFile !== null
    ) {
      const foreign = rest.find((argument) =>
        ["--rules", "--out", "--check", "--base", "--report"].includes(argument),
      );
      error = `unknown argument ${foreign ?? "--rules"}`;
    }
  }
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
        ...(name === "doors"
          ? {
              candidates: [],
              retargeted: [],
              kept: [],
              mocks: [],
              createdForwarders: [],
              drained: [],
              followUps: [],
            }
          : {}),
      },
    };
  }
  if (command === "derive") {
    return runDerive({
      root,
      rulesFile: resolve(cwd, rulesFile!),
      outFile: outFile === null ? null : resolve(cwd, outFile),
      checkFile: checkFile === null ? null : resolve(cwd, checkFile),
    });
  }
  if (command === "direct") {
    return runDirect({
      root,
      planFile: resolve(cwd, planFile!),
      otherFiles: others.map((file) => resolve(cwd, file)),
      dryRun,
    });
  }
  if (command === "verify") {
    return runVerify({
      root,
      planFile: resolve(cwd, planFile!),
      base: baseRef!,
      reportFile: reportFile === null ? null : resolve(cwd, reportFile),
    });
  }
  if (command === "verify-doors") {
    return runVerifyDoors({
      root,
      base: baseRef!,
      scopeFile: resolve(cwd, scopeFile!),
      reportFile: reportFile === null ? null : resolve(cwd, reportFile),
    });
  }
  return runCommand({
    command: command!,
    root,
    planFile: planFile === null ? "" : resolve(cwd, planFile),
    otherFiles: others.map((file) => resolve(cwd, file)),
    dryRun,
    fromPaths,
    withinPaths,
    byLoadPoints,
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
  for (const path of report.removedDirectories ?? []) {
    lines.push(`removed directory ${path}`);
  }
  for (const entry of report.edited) lines.push(`edited ${entry.path} (${entry.replacements})`);
  for (const entry of report.candidates ?? []) {
    lines.push(
      `candidate ${entry.path} ${entry.kind} ${entry.door} importers ${entry.importerCount}${entry.drained ? " drained" : ""}`,
    );
  }
  for (const entry of report.retargeted ?? []) {
    lines.push(
      `retarget ${entry.importer}:${entry.line} ${entry.oldTarget} -> ${entry.door}${entry.names === undefined ? "" : ` ${entry.names.join(", ")}`}`,
    );
  }
  for (const entry of report.kept ?? []) {
    lines.push(
      `kept ${entry.importer}:${entry.line} ${entry.oldTarget} ${entry.reason}${entry.names.length > 0 ? ` ${entry.names.join(", ")}` : ""}${entry.detail === undefined ? "" : `: ${entry.detail}`}`,
    );
  }
  for (const entry of report.mocks ?? []) {
    lines.push(`mock ${entry.importer}:${entry.line} ${entry.oldTarget}`);
  }
  for (const path of report.createdForwarders ?? []) lines.push(`created forwarder ${path}`);
  for (const path of report.drained ?? []) lines.push(`drained ${path}`);
  for (const pair of report.importers) lines.push(`importer ${pair.importer} of ${pair.from}`);
  for (const note of report.notes) lines.push(`note ${note}`);
  for (const resource of report.resources ?? []) lines.push(`resource ${resource}`);
  for (const prefix of report.prefixes ?? []) lines.push(`prefix ${prefix}`);
  for (const entry of report.classes ?? []) lines.push(`class ${entry.name} ${entry.count}`);
  for (const diff of report.manualDiffs ?? []) lines.push(diff);
  for (const command of report.followUp) lines.push(`run ${command}`);
  return `${lines.join("\n")}\n`;
}

if (import.meta.main) {
  const argv = process.argv.slice(2);
  const { exitCode, report } = relocate(argv);
  const output = argv.includes("--json")
    ? `${JSON.stringify(report, null, 2)}\n`
    : formatReport(report);
  // The exit waits for the output: a report longer than a pipe holds would lose its end otherwise.
  process.exitCode = exitCode;
  process.stdout.write(output);
}
