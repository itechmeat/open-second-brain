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
  CLASSIFY_BATCH_MAX,
  ClassifyError,
  classifyRules,
  holdBackMisfiled,
  listUnclassified,
  type ClassifyItem,
} from "../../core/brain/rule-classify.ts";
import { readRuleSubjects } from "../../core/brain/rule-subject-store.ts";
import { writeRuleSummary } from "../../core/brain/rule-subject-summary.ts";
import { PERSON_FACETS, RULE_ABOUT } from "../../core/brain/rule-subject.ts";
import { coerceStr, unknownOperationError } from "../coerce.ts";
import { MCP_PREVIEW_BUDGET } from "../preview-budget.ts";
import { contextVault, type ServerContext, type ToolDefinition } from "../tool-contract.ts";
import { refuseAgentClaim } from "./agent-claim.ts";
import { wrapToolErrors } from "./shared.ts";

const TOOL = "brain_rules";

function itemsOf(value: unknown): ClassifyItem[] {
  if (!Array.isArray(value)) throw new ClassifyError("items must be an array of rules to classify");
  return value.map((raw) => {
    if (typeof raw !== "object" || raw === null) {
      throw new ClassifyError("each item is an object with preference and about");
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

export async function toolBrainRules(
  ctx: ServerContext,
  args: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  return wrapToolErrors(TOOL, [ClassifyError], async () => {
    const action = coerceStr(args, "action", true)!;
    const configPath = ctx.configPath ?? undefined;
    switch (action) {
      case "unclassified": {
        const read = readRuleSubjects(configPath);
        if (read === null) return { action, total: 0, rules: [], store: false };
        const limit = typeof args["limit"] === "number" ? args["limit"] : undefined;
        const after = coerceStr(args, "cursor", false) ?? undefined;
        const page = listUnclassified(read, {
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
      case "classify": {
        const identity = ctx.requestIdentity;
        const claimed = normalizeAgentArgument(coerceStr(args, "agent", false) ?? null);
        refuseAgentClaim(identity, claimed, TOOL);
        const agent = claimed ?? identity?.agent ?? resolveAgentName(configPath);
        const raw = coerceStr(args, "raw", false) ?? null;
        const outcomes = classifyRules(itemsOf(args["items"]), {
          agent,
          authority: "agent",
          now: new Date(),
          raw,
          vault: contextVault(ctx),
          ...(configPath !== undefined ? { configPath } : {}),
        });
        writeRuleSummary(new Date(), configPath);
        return {
          action,
          classified: outcomes.filter((o) => o.status === "classified").length,
          outcomes,
        };
      }
      case "check": {
        const held = holdBackMisfiled({
          now: new Date(),
          dryRun: args["dry_run"] === true,
          ...(configPath !== undefined ? { configPath } : {}),
        });
        if (args["dry_run"] !== true) writeRuleSummary(new Date(), configPath);
        return { action, held_back: held.length, rules: held };
      }
      default:
        throw unknownOperationError(
          `${TOOL}: 'action' must be one of unclassified, classify, check`,
        );
    }
  });
}

export const RULES_TOOLS: ReadonlyArray<ToolDefinition> = Object.freeze([
  {
    name: TOOL,
    kind: "write",
    description:
      "Whom each confirmed rule is about. unclassified lists rules with none; classify sets about (person with a facet, project with its name, environment) in batches, nothing deleted; check holds back person rules naming a project. About me shows person rules only.",
    inputSchema: {
      type: "object",
      properties: {
        action: {
          type: "string",
          enum: ["unclassified", "classify", "check"],
          description:
            "unclassified: list rules with no subject; classify: set whom rules are about; check: hold back misfiled person rules.",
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
                enum: [...RULE_ABOUT],
                description: "Whom the rule is about.",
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
