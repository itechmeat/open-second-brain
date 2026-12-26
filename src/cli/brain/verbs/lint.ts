/**
 * `o2b brain lint --consolidate` - read-only structural drift scan
 * with optional `--apply` mode that rewrites the smallest possible
 * fix per finding.
 */

import { describeErrorChain } from "../../output.ts";
import { LINT_CONSOLIDATE_KIND } from "../../../core/paths/index.ts";
import type { UpkeepConsolidateGroup } from "../../../core/upkeep/index.ts";
import { brainVerbContext, mergedLinkOperations, parse } from "../helpers.ts";
import { fail, okJson } from "../../output.ts";

export async function cmdBrainLint(argv: string[]): Promise<number> {
  const { flags } = parse(argv, {
    vault: { type: "string" },
    consolidate: { type: "boolean" },
    apply: { type: "boolean" },
    yes: { type: "boolean" },
    json: { type: "boolean" },
  });
  const { vault } = brainVerbContext(flags);

  if (!flags["consolidate"]) {
    return fail("brain lint requires --consolidate (no other modes yet)");
  }

  const apply = Boolean(flags["apply"]);
  if (apply && !flags["yes"] && (flags["json"] || !process.stdin.isTTY)) {
    return fail("brain lint --apply requires --yes in non-interactive mode");
  }

  const policy = await mergedLinkOperations();
  let report: ReturnType<UpkeepConsolidateGroup["lintConsolidate"]>;
  try {
    const { lintConsolidate } = await (
      await import("../../../core/upkeep/index.ts")
    )
      .openUpkeep()
      .consolidate();
    report = lintConsolidate(vault, { apply, policy });
  } catch (err) {
    return fail(`brain lint failed: ${describeErrorChain(err)}`);
  }

  if (flags["json"]) {
    okJson({
      scanned: report.scanned,
      applied: report.applied,
      files_written: report.filesWritten,
      fixes: report.fixes,
      demotions: report.demotions,
      unresolved: report.unresolved,
    });
    return 0;
  }

  process.stdout.write(
    `scanned: ${report.scanned} file(s); ${report.applied ? "apply" : "dry-run"}\n`,
  );
  process.stdout.write(`fixes: ${report.fixes.length}\n`);
  for (const f of report.fixes) {
    process.stdout.write(`  ${f.path}: [[${f.from}]] -> [[${f.to}]]\n`);
  }
  process.stdout.write(`demotions: ${report.demotions.length}\n`);
  for (const d of report.demotions) {
    process.stdout.write(`  ${d.id} (age=${d.ageDays}d) -> draft\n`);
  }
  // A merge chain that terminates in nothing is the one finding this pass can
  // produce and never repair. Printing only the repairs would make a report
  // whose totals said the vault was clean while a link pointed at a page that
  // does not exist, so the unresolved list is rendered even when it is empty.
  process.stdout.write(`unresolved: ${report.unresolved.length}\n`);
  for (const u of report.unresolved) {
    const what =
      u.kind === LINT_CONSOLIDATE_KIND.staleStableDemotion
        ? `demotion of ${u.target}`
        : `[[${u.target}]]`;
    process.stdout.write(`  ${u.path}: ${what} (${u.reason})\n`);
  }
  if (report.applied) {
    process.stdout.write(`files written: ${report.filesWritten}\n`);
  } else if (report.fixes.length + report.demotions.length > 0) {
    process.stdout.write("\nre-run with --apply --yes to write changes.\n");
  }
  return 0;
}
