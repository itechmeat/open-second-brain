/**
 * `brain_rules`: whom the confirmed rules are about (`rule-subject.ts`).
 *
 *  - `unclassified` lists the confirmed rules no subject classifies yet, a
 *    page at a time, with how many there are in all;
 *  - `classify` sets `about` (and `facet` or `project`) on up to 100
 *    existing rules at once, as the caller's (an agent's) classification.
 *    Nothing is deleted or retired; the owner's own classification always
 *    wins, and an agent's `person` item is checked and may be refused.
 */

import { resolveAgentName } from "../../core/config.ts";
import { normalizeAgentArgument } from "../../core/agent-identity.ts";
import {
  acceptBatch,
  closeBatch,
  BATCH_ANSWERS,
  nextBatch,
  type BatchAnswer,
} from "../../core/repairs/batches.ts";
import { deviceStateDirFor } from "../../core/store/store-paths.ts";
import { ownerQuoteOfSession } from "./owner-quote.ts";
import type { ClassifyItem } from "../../core/rules/index.ts";
import { CLASSIFY_BATCH_MAX } from "../../core/rules/rule-classify.ts";
import { PERSON_FACETS, RULE_ABOUT } from "../../core/rules/rule-subject.ts";
import { coerceStr, unknownOperationError } from "../coerce.ts";
import { MCP_PREVIEW_BUDGET } from "../preview-budget.ts";
import { contextVault, type ServerContext, type ToolDefinition } from "../tool-contract.ts";
import { refuseAgentClaim } from "./agent-claim.ts";
import { wrapToolErrors } from "./shared.ts";

const TOOL = "brain_rules";

export async function toolBrainRules(
  ctx: ServerContext,
  args: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  const rules = await (await import("../../core/rules/index.ts")).openRules().groups("subjects");
  function itemsOf(value: unknown): ClassifyItem[] {
    if (!Array.isArray(value))
      throw new rules.ClassifyError("items must be an array of rules to classify");
    return value.map((raw) => {
      if (typeof raw !== "object" || raw === null) {
        throw new rules.ClassifyError("each item is an object with preference and about");
      }
      const item = raw as Record<string, unknown>;
      return {
        preference: typeof item["preference"] === "string" ? item["preference"].trim() : "",
        about: item["about"] as ClassifyItem["about"],
        ...(item["facet"] !== undefined ? { facet: item["facet"] as ClassifyItem["facet"] } : {}),
        ...(item["project"] !== undefined ? { project: String(item["project"]) } : {}),
      };
    });
  }

  function answersOf(value: unknown): BatchAnswer[] {
    if (!Array.isArray(value)) throw new rules.ClassifyError("items must be an array of answers");
    return value.map((raw) => {
      if (typeof raw !== "object" || raw === null) {
        throw new rules.ClassifyError("each item is an object with preference and about");
      }
      const item = raw as Record<string, unknown>;
      return {
        preference: typeof item["preference"] === "string" ? item["preference"].trim() : "",
        about: String(item["about"]) as BatchAnswer["about"],
        ...(typeof item["facet"] === "string" ? { facet: item["facet"] } : {}),
        ...(typeof item["project"] === "string" ? { project: item["project"] } : {}),
      };
    });
  }

  return wrapToolErrors(TOOL, [rules.ClassifyError], async () => {
    const action = coerceStr(args, "action", true)!;
    const configPath = ctx.configPath ?? undefined;
    switch (action) {
      case "unclassified": {
        const read = rules.readRuleSubjects(configPath);
        if (read === null) return { action, total: 0, rules: [], store: false };
        const limit = typeof args["limit"] === "number" ? args["limit"] : undefined;
        const after = coerceStr(args, "cursor", false) ?? undefined;
        const page = rules.listUnclassified(read, {
          ...(limit !== undefined ? { limit } : {}),
          ...(after !== undefined ? { after } : {}),
        });
        const last = page.rules.at(-1);
        return {
          action,
          total: page.total,
          rules: page.rules,
          ...(last !== undefined && page.rules.length === (limit ?? 50)
            ? { next_cursor: last.preference }
            : {}),
        };
      }
      case "batch": {
        const read = rules.readRuleSubjects(configPath);
        if (read === null) return { action, status: "none", store: false };
        const next = nextBatch(
          read,
          deviceStateDirFor(read.store.storeId),
          Date.now(),
          rules.unclassifiedIds(read),
        );
        if (next.status === "breaker") {
          return { action, status: "held", until: new Date(next.until).toISOString() };
        }
        if (next.status === "none") {
          return { action, status: "none", uncertain: next.uncertain, by_shape: next.byShape };
        }
        return {
          action,
          status: "batch",
          batch: next.batch.id,
          answers: [...BATCH_ANSWERS],
          projects: next.projects,
          rules: next.rules,
          how:
            "Answer every rule once with action classify, this batch id and items of preference and about " +
            "(person with a facet, project with its name, environment, or uncertain when unsure). " +
            "A project the store knows is one of projects; use that name. " +
            "The whole batch is checked first; nothing is written when it fails.",
        };
      }
      case "classify": {
        const identity = ctx.requestIdentity;
        const claimed = normalizeAgentArgument(coerceStr(args, "agent", false) ?? null);
        refuseAgentClaim(identity, claimed, TOOL);
        const agent = claimed ?? identity?.agent ?? resolveAgentName(configPath);
        const raw = coerceStr(args, "raw", false) ?? null;
        // Strikes count against the server's own identity, never a stated
        // name; the owner's sentence is looked for in the session's log.
        const strikeAgent = ctx.agentName ?? agent;
        const ownerQuote = raw !== null ? await ownerQuoteOfSession(ctx, raw) : undefined;
        const who = {
          strikeAgent,
          ...(ownerQuote !== undefined ? { ownerQuote } : {}),
        };
        const batchId = coerceStr(args, "batch", false) ?? null;
        if (batchId !== null) {
          const read = rules.readRuleSubjects(configPath);
          if (read === null)
            throw new rules.ClassifyError("no brain store on this machine to classify in");
          const verdict = acceptBatch(
            read,
            deviceStateDirFor(read.store.storeId),
            batchId,
            answersOf(args["items"]),
            Date.now(),
          );
          const outcomes =
            verdict.items.length === 0
              ? []
              : rules.classifyRules(verdict.items, {
                  agent,
                  ...who,
                  authority: "agent",
                  now: new Date(),
                  raw,
                  repair: verdict.repair,
                  vault: contextVault(ctx),
                  ...(configPath !== undefined ? { configPath } : {}),
                });
          // Closed only now: a classification that failed leaves the batch open.
          closeBatch(deviceStateDirFor(read.store.storeId), verdict, Date.now());
          rules.writeRuleSummary(new Date(), configPath);
          return {
            action,
            batch: batchId,
            classified: outcomes.filter((o) => o.status === "classified").length,
            uncertain: verdict.uncertain,
            outcomes,
          };
        }
        const outcomes = rules.classifyRules(itemsOf(args["items"]), {
          agent,
          ...who,
          authority: "agent",
          now: new Date(),
          raw,
          vault: contextVault(ctx),
          ...(configPath !== undefined ? { configPath } : {}),
        });
        rules.writeRuleSummary(new Date(), configPath);
        return {
          action,
          classified: outcomes.filter((o) => o.status === "classified").length,
          outcomes,
        };
      }
      case "check": {
        const held = rules.holdBackMisfiled({
          now: new Date(),
          dryRun: args["dry_run"] === true,
          ...(configPath !== undefined ? { configPath } : {}),
        });
        if (args["dry_run"] !== true) rules.writeRuleSummary(new Date(), configPath);
        return { action, held_back: held.length, rules: held };
      }
      default:
        throw unknownOperationError(
          `${TOOL}: 'action' must be one of unclassified, batch, classify, check`,
        );
    }
  });
}

export const RULES_TOOLS: ReadonlyArray<ToolDefinition> = Object.freeze([
  {
    name: TOOL,
    kind: "write",
    description:
      "Whom each confirmed rule is about. unclassified lists rules with none; batch hands out one checked batch; classify sets about (person with a facet, project with its name, environment), nothing deleted; check holds back misfiled person rules.",
    inputSchema: {
      type: "object",
      properties: {
        action: {
          type: "string",
          enum: ["unclassified", "batch", "classify", "check"],
          description:
            "unclassified: list rules with no subject; batch: take one batch to answer; classify: set whom rules are about; check: hold back misfiled person rules.",
        },
        batch: {
          type: "string",
          description:
            "classify: the batch id action batch gave; then every rule of the batch is answered once, uncertain allowed.",
        },
        dry_run: {
          type: "boolean",
          description: "check: name the person rules it would hold back, writing nothing.",
        },
        limit: {
          type: "integer",
          minimum: 1,
          maximum: CLASSIFY_BATCH_MAX,
          description: "unclassified: rules per page (default 50).",
        },
        cursor: {
          type: "string",
          description: "unclassified: the next_cursor of the previous page.",
        },
        items: {
          type: "array",
          maxItems: CLASSIFY_BATCH_MAX,
          description: "classify: the rules and whom each is about.",
          items: {
            type: "object",
            properties: {
              preference: { type: "string", description: "The rule's id, `pref-<slug>`." },
              about: {
                type: "string",
                enum: [...RULE_ABOUT, "uncertain"],
                description: "Whom the rule is about; uncertain only in a batch.",
              },
              facet: {
                type: "string",
                enum: [...PERSON_FACETS],
                description: "With about person: the section of About me.",
              },
              project: { type: "string", description: "With about project: its name." },
            },
            required: ["preference", "about"],
            additionalProperties: false,
          },
        },
        raw: {
          type: "string",
          description:
            "classify: the owner's own sentence, needed for person items once your strikes reach the limit.",
        },
        agent: {
          type: "string",
          description: "Optional agent identity override; defaults to the server-resolved name.",
        },
      },
      required: ["action"],
      additionalProperties: false,
    },
    previewBudget: MCP_PREVIEW_BUDGET,
    handler: toolBrainRules,
  },
]);
