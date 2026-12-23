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
      platformDirsEnv: processDirsEnv(),
    });
  } catch (exc) {
    if (exc instanceof rules.BrainMergeError) return fail(`brain merge: ${exc.message}`);
    return fail(`brain merge: failed to plan merge: ${(exc as Error).message ?? exc}`);
  }

  const planLines = [
    `merge plan:`,
    `  keep: ${plan.keep_id}`,
    `  drop: ${plan.drop_id} → ${plan.retired_path}`,
    `  topic: ${plan.topic}${plan.scope ? `, scope: ${plan.scope}` : ""}`,
    `  evidenced_by union: ${plan.merged_evidenced_by.length}`,
    `  applied_sum: ${plan.applied_sum}`,
    `  violated_sum: ${plan.violated_sum}`,
    `  last_evidence_at: ${plan.last_evidence_at ?? "—"}`,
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

  try {
    rules.mergePreferences(vault, keepId, dropId, {
      policy,
      configPath: defaultConfigPath(),
      now: new Date(),
      agentName: agent,
      bypassEntityGuard: force,
      platformDirsEnv: processDirsEnv(),
    });
  } catch (exc) {
    if (exc instanceof rules.BrainMergeError) return fail(`brain merge: ${exc.message}`);
    return fail(`brain merge: failed to commit merge: ${(exc as Error).message ?? exc}`);
  }

  if (wantJson) {
    okJson({ merged: true, plan });
  } else {
    ok(`merged: ${plan.drop_id} → ${plan.keep_id} (retired as merged-into)`);
  }
  return 0;
}
