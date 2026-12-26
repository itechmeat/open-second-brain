/**
 * `o2b brain rules`: whom the confirmed rules are about (`rule-subject.ts`),
 * and the return of rules the nightly pass retired in error.
 *
 *   o2b brain rules unclassified [--limit <n>] [--after <id>] [--json]
 *   o2b brain rules classify <pref-id>... --about <person|project|environment>
 *       [--facet <identity|tone|working-style|personal-project>] [--project <name>] [--json]
 *   o2b brain rules check [--dry-run] [--json]
 *   o2b brain rules restore [<pref-id>...] [--apply --expect-hash <hash>] [--json]
 *
 * `classify` is the owner's classification (human authority): it always
 * wins over an agent's and is never checked or counted. It is one of
 * `OWNER_VERBS`, refused where nothing shows the owner's call; an agent
 * classifies with the `brain_rules` tool. Nothing is deleted or
 * retired.
 *
 * `restore` lists what would come back (the restore plan of `core/dream`) and
 * writes nothing. With `--apply` it is one of `OWNER_VERBS` too, and takes the
 * hash of a preview. No other action loads its code.
 */

import { defaultConfigPath } from "../../../core/config.ts";
import { commandForGivenConfig } from "../../../core/paths/index.ts";
import type {
  RestorableRule,
  RestorePlan,
  RestoreRefusal,
  RestoreResult,
} from "../../../core/dream/index.ts";
import { fail, ok, okJson } from "../../output.ts";
import {
  parse,
  resolveBrainAgent,
  servedOptionalVault,
  usageError,
  type BrainVerbFlags,
} from "../helpers.ts";

const USAGE =
  "usage: o2b brain rules unclassified [--limit <n>] [--after <id>] [--json]\n" +
  "       o2b brain rules classify <pref-id>... --about <person|project|environment>\n" +
  "         [--facet <identity|tone|working-style|personal-project>] [--project <name>] [--json]\n" +
  "       o2b brain rules check [--dry-run] [--json]\n" +
  "       o2b brain rules restore [<pref-id>...] [--apply --expect-hash <hash>] [--json]";

export async function cmdBrainRules(argv: string[]): Promise<number> {
  const { flags, positional } = parse(argv, {
    about: { type: "string" },
    facet: { type: "string" },
    project: { type: "string" },
    limit: { type: "string" },
    after: { type: "string" },
    agent: { type: "string" },
    config: { type: "string" },
    "dry-run": { type: "boolean" },
    apply: { type: "boolean" },
    "expect-hash": { type: "string" },
    json: { type: "boolean" },
  });
  const action = positional[0];
  const config = (flags["config"] as string | undefined) ?? defaultConfigPath();
  const json = flags["json"] === true;
  if (action === "restore") return restoreRules(positional.slice(1), flags, config);
  if (flags["apply"] === true || flags["expect-hash"] !== undefined) {
    return usageError("--apply and --expect-hash belong to brain rules restore");
  }
  const rules = await (await import("../../../core/rules/index.ts")).openRules().groups("subjects");
  switch (action) {
    case "unclassified": {
      const read = rules.readRuleSubjects(config);
      if (read === null) return fail("no brain store on this machine");
      const limit = flags["limit"] === undefined ? undefined : Number(flags["limit"]);
      if (limit !== undefined && (!Number.isInteger(limit) || limit < 1)) {
        return usageError("brain rules unclassified --limit must be a positive integer");
      }
      const page = rules.listUnclassified(read, {
        ...(limit !== undefined ? { limit } : {}),
        ...(flags["after"] !== undefined ? { after: String(flags["after"]) } : {}),
      });
      if (json) {
        okJson({ total: page.total, rules: page.rules });
        return 0;
      }
      ok(`${page.total} confirmed rule(s) not yet classified`);
      for (const rule of page.rules) ok(`${rule.preference}: ${rule.principle}`);
      return 0;
    }
    case "classify": {
      // Parsed for `check`; here it would be a promise nothing keeps.
      if (flags["dry-run"] === true) return usageError("brain rules classify has no --dry-run");
      const ids = positional.slice(1);
      if (ids.length === 0 || flags["about"] === undefined) {
        return usageError(`brain rules classify needs rule ids and --about\n${USAGE}`);
      }
      if (ids.length > rules.CLASSIFY_BATCH_MAX) {
        return usageError(
          `brain rules classify takes at most ${rules.CLASSIFY_BATCH_MAX} rules at once`,
        );
      }
      try {
        const outcomes = rules.classifyRules(
          ids.map((preference) => ({
            preference,
            about: flags["about"] as "person" | "project" | "environment",
            ...(flags["facet"] !== undefined
              ? {
                  facet: flags["facet"] as
                    | "identity"
                    | "tone"
                    | "working-style"
                    | "personal-project",
                }
              : {}),
            ...(flags["project"] !== undefined ? { project: String(flags["project"]) } : {}),
          })),
          {
            agent: resolveBrainAgent(flags, config),
            authority: "human",
            now: new Date(),
            configPath: config,
          },
        );
        rules.writeRuleSummary(new Date(), config);
        if (json) {
          okJson({ outcomes });
        } else {
          for (const o of outcomes) {
            ok(`${o.preference}: ${o.status}${o.reason !== undefined ? ` (${o.reason})` : ""}`);
          }
        }
        return outcomes.some((o) => o.status === "unknown") ? 1 : 0;
      } catch (err) {
        if (err instanceof rules.ClassifyError) return fail(`brain rules classify: ${err.message}`);
        throw err;
      }
    }
    case "check": {
      const held = rules.holdBackMisfiled({
        now: new Date(),
        dryRun: flags["dry-run"] === true,
        configPath: config,
      });
      if (flags["dry-run"] !== true) rules.writeRuleSummary(new Date(), config);
      if (json) {
        okJson({ held_back: held.length, rules: held });
        return 0;
      }
      ok(`${held.length} rule(s) about the person held back`);
      for (const h of held) ok(`${h.preference} (${h.agent}): ${h.reason}`);
      return 0;
    }
    default:
      return usageError(USAGE);
  }
}

/** How the pass retired a rule, by the reason its retirement holds. */
const RETIRED_AS: Readonly<Record<string, string>> = {
  "stale-no-evidence": "retired as unused",
  "expired-unconfirmed": "its trial ended",
};

/** Why a rule stays retired. */
const STAYS: Readonly<Record<RestoreRefusal, string>> = {
  "retired-for-violations": "retired for violations",
  "retired-as-outdated": "retired as outdated",
  "called-outdated": "a use says it is outdated",
  "used-after-deadline": "used only after its trial had ended",
  "no-life-before": "no record says what it was before",
  unknown: "no such rule",
  "not-retired": "it is not retired",
  "ended-by-the-owner": "the owner ended it",
  "ended-by-another-rule": "another rule took its place",
  "no-later-use": "no use the pass had not seen",
  "retired-again": "the pass would retire it with the uses known now as well",
};

const APPLY_REFUSED = {
  unreadable: "a part of the brain store cannot be read",
  "refused-rules": "a rule that is named does not come back",
  "other-plan":
    "the plan is not the one this hash names; look at a new preview and take the hash it gives",
} as const;

const dayOf = (at: string): string => at.slice(0, 10);

function lineOf(rule: RestorableRule): string {
  const { because } = rule;
  const fact =
    because.kind === "use"
      ? `but ${because.result} on ${dayOf(because.at)}`
      : `but its deadline is ${dayOf(because.at)}`;
  const retired = `${RETIRED_AS[rule.reason] ?? rule.reason} on ${dayOf(rule.retired_at)}`;
  const status = rule.status === "unconfirmed" ? "on trial" : rule.status;
  return `${rule.preference}: ${retired}, ${fact}; comes back ${status}`;
}

/** The rules of a plan that stay retired, and what of the store it could not read. */
function printRest(plan: RestorePlan): void {
  if (plan.undecided.length > 0) {
    ok(`${plan.undecided.length} rule(s) need your decision and stay retired`);
    for (const { preference, reason } of plan.undecided) ok(`${preference}: ${STAYS[reason]}`);
  }
  for (const { preference, reason } of plan.refused) {
    ok(`${preference}: refused, ${STAYS[reason]}`);
  }
  for (const part of plan.unreadable) ok(`cannot be read: ${part}`);
}

function printPlan(plan: RestorePlan, names: ReadonlyArray<string>): void {
  const { length } = plan.restorable;
  ok(length === 0 ? "no rule can come back" : `${length} rule(s) can come back`);
  for (const rule of plan.restorable) ok(lineOf(rule));
  printRest(plan);
  if (plan.hash === null) return;
  ok(`hash: ${plan.hash}`);
  const call = ["o2b brain rules restore", ...names, "--apply --expect-hash", plan.hash];
  ok(`next: ${commandForGivenConfig(call.join(" "))}`);
}

function printResult(result: RestoreResult): void {
  ok(`${result.restored.length} rule(s) brought back`);
  for (const preference of result.restored) ok(`${preference}: brought back`);
  for (const { preference, reason } of result.left) {
    const why = reason === "locked" ? "another writer has it" : "its retirement changed";
    ok(`${preference}: left as it is, ${why}`);
  }
}

/** The flags of the other actions, which would seem to choose rules here. */
const OF_OTHER_ACTIONS = ["about", "facet", "project", "limit", "after"] as const;

/** `restore`: the preview, and with `--apply` the write of the plan the hash names. */
async function restoreRules(
  names: ReadonlyArray<string>,
  flags: BrainVerbFlags,
  config: string,
): Promise<number> {
  const expectHash = flags["expect-hash"] as string | undefined;
  if (flags["dry-run"] === true) {
    return usageError("brain rules restore has no --dry-run: it writes nothing without --apply");
  }
  const other = OF_OTHER_ACTIONS.find((name) => flags[name] !== undefined);
  if (other !== undefined) return usageError(`brain rules restore has no --${other}`);
  if ((flags["apply"] === true) !== (expectHash !== undefined)) {
    return usageError("brain rules restore takes --apply and --expect-hash together");
  }
  const json = flags["json"] === true;
  const { openDream } = await import("../../../core/dream/index.ts");
  const {
    RestoreNeedsStoreError,
    acceptRestore,
    applyRestore,
    loadRestoreOperations,
    planRestore,
  } = await openDream().groups("operations", "restore");
  const operations = await loadRestoreOperations();
  const vault = servedOptionalVault(undefined, config);
  const options = { configPath: config, ...(names.length > 0 ? { rules: names } : {}) };
  try {
    if (expectHash === undefined) {
      const plan = planRestore(operations, vault, options);
      if (json) okJson({ ...plan });
      else printPlan(plan, names);
      return plan.refused.length > 0 || plan.unreadable.length > 0 ? 1 : 0;
    }
    const answer = acceptRestore(operations, vault, { ...options, expectHash });
    if (!answer.accepted) {
      if (json) okJson({ restored: [], left: [], apply_refused: answer.reason, plan: answer.plan });
      else printRest(answer.plan);
      return fail(`brain rules restore: nothing written, ${APPLY_REFUSED[answer.reason]}`);
    }
    const { processDirsEnv } = await import("../../../core/runtime/index.ts");
    const result = applyRestore(operations, vault, answer.plan, {
      configPath: config,
      platformDirsEnv: processDirsEnv(),
      now: new Date(),
      agent: resolveBrainAgent(flags, config),
    });
    if (result.restored.length > 0) {
      // The session start says from this summary how many rules wait to be classified.
      const { openRules } = await import("../../../core/rules/index.ts");
      const { writeRuleSummary } = await openRules().groups("subjects");
      writeRuleSummary(new Date(), config);
    }
    if (json) okJson({ ...result });
    else printResult(result);
    return result.left.length > 0 ? 1 : 0;
  } catch (err) {
    if (err instanceof RestoreNeedsStoreError) return fail(`brain rules restore: ${err.message}`);
    throw err;
  }
}
