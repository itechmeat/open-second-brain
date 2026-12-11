/**
 * `o2b brain rules`: whom the confirmed rules are about (`rule-subject.ts`).
 *
 *   o2b brain rules unclassified [--limit <n>] [--after <id>] [--json]
 *   o2b brain rules classify <pref-id>... --about <person|project|environment>
 *       [--facet <identity|tone|working-style|personal-project>] [--project <name>] [--json]
 *   o2b brain rules check [--dry-run] [--json]
 *
 * `classify` is the owner's classification (human authority): it always
 * wins over an agent's and is never checked or counted. The pulse gate
 * denies it to an agent's shell, as it denies the board's owner verbs; an
 * agent classifies with the `brain_rules` tool. Nothing is deleted or
 * retired.
 */

import {
  CLASSIFY_BATCH_MAX,
  ClassifyError,
  classifyRules,
  holdBackMisfiled,
  listUnclassified,
} from "../../../core/brain/rule-classify.ts";
import { readRuleSubjects } from "../../../core/brain/rule-subject-store.ts";
import { writeRuleSummary } from "../../../core/brain/rule-subject-summary.ts";
import { defaultConfigPath } from "../../../core/config.ts";
import { fail, ok, okJson, parse, resolveBrainAgent, usageError } from "../helpers.ts";

const USAGE =
  "usage: o2b brain rules unclassified [--limit <n>] [--after <id>] [--json]\n" +
  "       o2b brain rules classify <pref-id>... --about <person|project|environment>\n" +
  "         [--facet <identity|tone|working-style|personal-project>] [--project <name>] [--json]\n" +
  "       o2b brain rules check [--dry-run] [--json]";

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
    json: { type: "boolean" },
  });
  const action = positional[0];
  const config = (flags["config"] as string | undefined) ?? defaultConfigPath();
  const json = flags["json"] === true;
  switch (action) {
    case "unclassified": {
      const read = readRuleSubjects(config);
      if (read === null) return fail("no brain store on this machine");
      const limit = flags["limit"] === undefined ? undefined : Number(flags["limit"]);
      if (limit !== undefined && (!Number.isInteger(limit) || limit < 1)) {
        return usageError("brain rules unclassified --limit must be a positive integer");
      }
      const page = listUnclassified(read, {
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
      const ids = positional.slice(1);
      if (ids.length === 0 || flags["about"] === undefined) {
        return usageError(`brain rules classify needs rule ids and --about\n${USAGE}`);
      }
      if (ids.length > CLASSIFY_BATCH_MAX) {
        return usageError(`brain rules classify takes at most ${CLASSIFY_BATCH_MAX} rules at once`);
      }
      try {
        const outcomes = classifyRules(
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
        writeRuleSummary(new Date(), config);
        if (json) {
          okJson({ outcomes });
        } else {
          for (const o of outcomes) {
            ok(`${o.preference}: ${o.status}${o.reason !== undefined ? ` (${o.reason})` : ""}`);
          }
        }
        return outcomes.some((o) => o.status === "unknown") ? 1 : 0;
      } catch (err) {
        if (err instanceof ClassifyError) return fail(`brain rules classify: ${err.message}`);
        throw err;
      }
    }
    case "check": {
      const held = holdBackMisfiled({
        now: new Date(),
        dryRun: flags["dry-run"] === true,
        configPath: config,
      });
      if (flags["dry-run"] !== true) writeRuleSummary(new Date(), config);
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
