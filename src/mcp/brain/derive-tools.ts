import { defaultConfigPath } from "../../core/config.ts";
/**
 * Derived-fact synthesis tool (Knowledge Provenance suite).
 *
 * The calling agent reasons a second-order conclusion from existing premise
 * preferences and submits it here. O2B runs no model: it validates that each
 * premise exists and commits the conclusion as an unconfirmed preference
 * carrying a `deduced`/`inferred` provenance level and premise wikilinks.
 *
 * Opt-in: gated by the `derived_fact_synthesis` guardrail. With the flag off
 * the tool refuses (the feature is not enabled), so no derived facts are
 * produced and the brain is unchanged.
 */

import { processDirsEnv } from "../../core/runtime/index.ts";
import { openRules } from "../../core/rules/index.ts";
import { openSettingReads } from "../tool-contract.ts";
import { ResponseShapeError } from "../../core/answers/response-shape.ts";
import { MCPError } from "../protocol.ts";
import { INVALID_PARAMS } from "../../core/serving/index.ts";
import { type ServerContext, type ToolDefinition, openRulePolicy } from "../tool-contract.ts";
import { readableAtContextReachOrUndefined } from "./reach-readable.ts";
import { wrapToolErrors } from "./shared.ts";

const TOOL = "brain_derive_fact";

/**
 * The unconfirmed window of a derived fact for `vault`: the configured
 * `dream.unconfirmed_window_days`, or the default when the settings cannot
 * be read, through the settings group of a policy handle opened here.
 */
async function unconfirmedWindowDays(vault: string, configPath: string): Promise<number> {
  const { openPolicy } = await import("../../core/brain/policy/index.ts");
  const policy = openPolicy({ vault, configPath });
  try {
    const settings = await policy.settings();
    try {
      return settings.loadBrainConfig(vault, configPath).dream.unconfirmed_window_days;
    } catch {
      return settings.DEFAULT_BRAIN_CONFIG.dream.unconfirmed_window_days;
    }
  } finally {
    policy.close();
  }
}

async function toolBrainDeriveFact(
  ctx: ServerContext,
  args: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  // The guard runs before the claims group loads. Its settings read raises on
  // a broken settings file, which answers as any other failure of this tool.
  const { loadGuardrailsConfigSafe } = await openSettingReads();
  await wrapToolErrors(TOOL, [], async () => {
    if (!loadGuardrailsConfigSafe(ctx.vault, defaultConfigPath()).derived_fact_synthesis) {
      throw new MCPError(
        INVALID_PARAMS,
        `${TOOL}: derived-fact synthesis is off; the operator enables it with ` +
          "`o2b brain settings set guardrails.derived_fact_synthesis true`",
      );
    }
  });
  const { deriveFact, DeriveFactError, parseDeriveFactInput } = await (
    await import("../../core/claims/index.ts")
  )
    .openClaims()
    .groups("derivedFacts");
  return wrapToolErrors(TOOL, [DeriveFactError, ResponseShapeError], async () => {
    const { writePreference } = await openRules().preferences();
    const { memoryPageExists } = await openRules().pages();
    // Shape first: the payload is validated before any field is read, so a
    // structurally wrong request never reaches the premise lookup or a write.
    const input = parseDeriveFactInput(args);
    // A premise the caller may not read is refused as a missing one.
    const readable = readableAtContextReachOrUndefined(ctx);
    const res = deriveFact(
      ctx.vault,
      input,
      {
        policy: await openRulePolicy(),
        now: new Date(),
        platformDirsEnv: processDirsEnv(),
        host: { memoryPageExists, writePreference },
        unconfirmedWindowDays: await unconfirmedWindowDays(
          ctx.vault,
          ctx.configPath ?? defaultConfigPath(),
        ),
        ...(readable !== undefined ? { readable } : {}),
      },
      // The ownership stamp resolves the writing identity from the
      // server's own config, not from anything the caller sent.
      ctx.configPath ?? defaultConfigPath(),
    );
    return { id: res.id, level: input.level, premises: input.premises };
  });
}

export const DERIVE_TOOLS: ReadonlyArray<ToolDefinition> = Object.freeze([
  {
    name: TOOL,
    kind: "write",
    description:
      "Commit a derived fact (a conclusion the agent reasoned from premises) as an unconfirmed preference with premise provenance. Supply `slug`, `topic`, `principle`, `premises` (ids), and `level` (deduced/inferred). O2B validates each premise exists. Opt-in: requires guardrails.derived_fact_synthesis.",
    inputSchema: {
      type: "object",
      properties: {
        slug: { type: "string", description: "Kebab slug for the derived preference." },
        topic: { type: "string", description: "Topic anchor for the derived fact." },
        principle: { type: "string", description: "The conclusion, in imperative voice." },
        premises: {
          type: "array",
          items: { type: "string" },
          description: "Premise preference ids (`pref-<slug>` or bare `<slug>`); at least one.",
        },
        level: {
          type: "string",
          enum: ["deduced", "inferred"],
          description: "'deduced' = logically entailed; 'inferred' = a generalized pattern.",
        },
        agent: {
          type: "string",
          description: "Optional agent identity override; defaults to the server-resolved name.",
        },
      },
      required: ["slug", "topic", "principle", "premises", "level"],
      additionalProperties: false,
    },
    handler: toolBrainDeriveFact,
  },
]);
