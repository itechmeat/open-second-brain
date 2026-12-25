import { defaultConfigPath } from "../../../core/config.ts";
import { processDirsEnv } from "../../../core/runtime/platform-dirs.ts";
import { brainVerbContext, parse, openRulePolicy, resolveBrainAgent } from "../helpers.ts";
import { fail, ok, okJson } from "../../output.ts";
import { readSingleLine } from "../rollback-prompt.ts";

export async function cmdBrainMerge(argv: string[]): Promise<number> {
  const rules = await (
    await import("../../../core/rules/index.ts")
  )
    .openRules()
    .groups("lifecycle");
  const { flags, positional } = parse(argv, {
    vault: { type: "string" },
    "dry-run": { type: "boolean" },
    force: { type: "boolean" },
    "drop-details": { type: "boolean" },
    agent: { type: "string" },
    json: { type: "boolean" },
  });
  if (positional.length !== 2)
    return fail("brain merge requires exactly two positional ids: <keep-pref-id> <drop-pref-id>");
  const [keepId, dropId] = positional as [string, string];
  const { config, vault } = brainVerbContext(flags);
  const agent = resolveBrainAgent(flags, config);
  const dryRun = flags["dry-run"] === true;
  const force = flags["force"] === true;
  const dropDetails = flags["drop-details"] === true;
  const wantJson = flags["json"] === true;
  const policy = await openRulePolicy();

  let plan;
  try {
    plan = rules.mergePreferences(vault, keepId, dropId, {
      policy,
      configPath: defaultConfigPath(),
      now: new Date(),
      agentName: agent,
      dryRun: true,
      bypassEntityGuard: force,
      dropDetails,
      platformDirsEnv: processDirsEnv(),
    });
  } catch (exc) {
    if (exc instanceof rules.BrainMergeError) return fail(`brain merge: ${exc.message}`);
    return fail(`brain merge: failed to plan merge: ${(exc as Error).message ?? exc}`);
  }

  const droppedLines = ({ dropped_details }: typeof plan): string[] =>
    dropped_details.length > 0 ? [`  dropped details: ${dropped_details.join(", ")}`] : [];
  const planLines = [
    `merge plan:`,
    `  keep: ${plan.keep_id}`,
    `  drop: ${plan.drop_id} → ${plan.retired_path}`,
    `  topic: ${plan.topic}${plan.scope ? `, scope: ${plan.scope}` : ""}`,
    `  evidenced_by union: ${plan.merged_evidenced_by.length}`,
    `  applied_sum: ${plan.applied_sum}`,
    `  violated_sum: ${plan.violated_sum}`,
    `  last_evidence_at: ${plan.last_evidence_at ?? "—"}`,
    ...droppedLines(plan),
  ];

  if (dryRun) {
    if (wantJson) {
      okJson({ dry_run: true, plan });
    } else {
      for (const line of planLines) ok(line);
      ok("dry-run; no changes written");
    }
    return 0;
  }

  if (!force) {
    if (wantJson)
      return fail(
        "brain merge: --json without --force is not supported (interactive prompt cannot render)",
      );
    if (!process.stdin.isTTY)
      return fail(
        "brain merge: --force required when stdin is not a TTY (cannot prompt for confirmation)",
      );
    for (const line of planLines) process.stderr.write(line + "\n");
    process.stderr.write("Proceed? [y/N] ");
    const ans = (await readSingleLine()).toLowerCase();
    if (ans !== "y" && ans !== "yes") {
      ok("merge cancelled");
      return 1;
    }
  }

  // What was merged, not what was previewed: a rule may have changed while the
  // question stood.
  let merged: typeof plan;
  try {
    merged = rules.mergePreferences(vault, keepId, dropId, {
      policy,
      configPath: defaultConfigPath(),
      now: new Date(),
      agentName: agent,
      bypassEntityGuard: force,
      dropDetails,
      platformDirsEnv: processDirsEnv(),
    });
  } catch (exc) {
    if (exc instanceof rules.BrainMergeError) return fail(`brain merge: ${exc.message}`);
    return fail(`brain merge: failed to commit merge: ${(exc as Error).message ?? exc}`);
  }

  if (wantJson) {
    okJson({ merged: true, plan: merged });
  } else {
    ok(`merged: ${merged.drop_id} → ${merged.keep_id} (retired as merged-into)`);
    for (const line of droppedLines(merged)) ok(line);
  }
  return 0;
}
