import { join } from "node:path";

import type {
  ClaimsSchemaAdminGroup,
  SchemaMutation,
  SchemaMutationHost,
  SchemaReportFinding,
  SchemaReportReads,
} from "../core/claims/index.ts";
import { searchConfigOperations } from "./rule-claims-operations.ts";
import { defaultConfigPath } from "../core/config.ts";
import { WriteRefusedError } from "../core/paths/index.ts";
import { logEntryAtReach } from "../core/brain/log-events-at-reach.ts";
import { listLogShardFiles, readLogDay } from "../core/brain/log-jsonl.ts";
import { brainDirs } from "../core/brain/paths.ts";
import { reachView } from "../core/sources/reach-view.ts";
import { TRANSPORT_REACH } from "../core/paths/index.ts";
import { MCPError } from "./protocol.ts";
import { INVALID_PARAMS } from "../core/serving/index.ts";
import { coerceBool, coerceStr } from "./coerce.ts";
import { MCP_PREVIEW_BUDGET } from "./preview-budget.ts";
import { contextReach, type ServerContext, type ToolDefinition } from "./tool-contract.ts";
import { loadPermissionWarnings, restrictToOwner } from "../core/runtime/index.ts";
import { processDirsEnv } from "../core/runtime/index.ts";
import { resolveAgentName } from "../core/config.ts";
import { openRules, type RulesDocumentDenyGroup } from "../core/rules/index.ts";

/** What the loader of the permission warnings answers. */
type PermissionWarnings = Awaited<ReturnType<typeof loadPermissionWarnings>>;

/**
 * The memory page reads and parsers the schema report counts types
 * through (`SchemaReportReads`).
 */
async function schemaReportReads(): Promise<Omit<SchemaReportReads, "loadBrainConfig">> {
  const {
    parsePreference,
    parsePreferenceMeta,
    parseRetired,
    parseRetiredMeta,
    parseSignal,
    parseStoreSignal,
    signalPageRaw,
    storePagesIn,
  } = await openRules().groups("pages", "preferences", "signals");
  return {
    parsePreference,
    parsePreferenceMeta,
    parseRetired,
    parseRetiredMeta,
    parseSignal,
    parseStoreSignal,
    signalPageRaw,
    storePagesIn,
  };
}

/**
 * The deny consult and the host reads a schema apply runs through
 * (`SchemaMutationHost`): the agent and the platform directories of the
 * default configuration and process, as the apply read them itself.
 */
function schemaMutationHost(
  policy: import("../core/brain/policy/index.ts").RulePolicyPort,
  permissionWarningSinkFor: PermissionWarnings["permissionWarningSinkFor"],
  refuseDocumentDeny: RulesDocumentDenyGroup["refuseDocumentDeny"],
): Omit<SchemaMutationHost, "writeSharedSettingEntries"> {
  return {
    refuseDocumentDeny: (vault, lane, platformDirsEnv, subject, opts) =>
      refuseDocumentDeny(vault, lane, platformDirsEnv, policy, subject, {
        ...opts,
        warn: permissionWarningSinkFor(vault, defaultConfigPath()),
      }),
    resolveAgentName: () => resolveAgentName(),
    platformDirsEnv: () => processDirsEnv(),
  };
}

/**
 * The pages a schema finding names, as references the reach view judges.
 * A declaration nobody uses names no page.
 */
function findingRefs(finding: SchemaReportFinding): ReadonlyArray<string> {
  switch (finding.kind) {
    case "unknown-token":
    case "unreadable-artifact":
      return [finding.path];
    case "link-constraint-violation":
      return [finding.source, finding.target];
    case "unused-declaration":
      return [];
  }
}

/**
 * The findings a caller may see at its reach. Every finding that names a
 * record names it by path, so below local reach a record the caller may
 * not read is reported by no view, and `stats` counts what `lint` lists:
 * a malformed private page answers as an absent one.
 */
function visibleFindings<T extends SchemaReportFinding>(
  ctx: ServerContext,
  findings: ReadonlyArray<T>,
): ReadonlyArray<T> {
  const view = reachView(ctx.vault, contextReach(ctx));
  return view.filtersNothing ? findings : view.keep(findings, findingRefs);
}

// Read-side handlers behind the consolidated `schema_inspect` views.
// The per-view alias tools were removed in 1.0.0 (tombstones in
// `REMOVED_TOOLS`, src/mcp/tools.ts).
/**
 * The caller as the reader of a schema report, below local reach: a count,
 * a verdict on an unused declaration and a finding are then taken over the
 * pages and the log entries it may read.
 */
function schemaReader(ctx: ServerContext): Pick<SchemaReportReads, "reader"> {
  const view = reachView(ctx.vault, contextReach(ctx));
  if (view.filtersNothing) return {};
  return {
    reader: {
      visible: view.visible,
      entryAtReach: (entry) => logEntryAtReach(view, entry),
      dayFileEntries: function* (vault) {
        // Listed once: each day would list the folder again.
        const shards = listLogShardFiles(vault);
        for (const date of [...new Set(shards.map((shard) => shard.date))].toSorted()) {
          const path = join(brainDirs(vault).log, `${date}.md`);
          for (const entry of readLogDay(vault, date, shards).entries) yield { path, entry };
        }
      },
    },
  };
}

/** The schema operations the views read from the handler that loads them. */
type SchemaInspectReads = Pick<
  ClaimsSchemaAdminGroup,
  | "buildSchemaGraph"
  | "buildSchemaLint"
  | "buildSchemaReport"
  | "buildSchemaStats"
  | "explainSchemaToken"
  | "getActiveSchemaPack"
  | "listSchemaPacks"
  | "reviewSchemaOrphans"
>;

const SCHEMA_INSPECT_VIEWS: Readonly<
  Record<
    string,
    (
      ctx: ServerContext,
      args: Record<string, unknown>,
      schema: SchemaInspectReads,
      reads: SchemaReportReads,
    ) => Promise<unknown> | unknown
  >
> = {
  graph: (ctx, _args, schema) => schema.buildSchemaGraph(ctx.vault),
  lint: async (ctx, _args, schema, reads) => {
    const { readBlockedRelationRows, resolveSearchConfig } = await (
      await import("../core/search/index.ts")
    )
      .openSearch()
      .groups("config", "blockedRelations");
    const lint = schema.buildSchemaLint(
      ctx.vault,
      {
        readBlockedRelationRows,
        reportReads: reads,
        dbPath: resolveSearchConfig({
          protectToOwner: restrictToOwner,
          platformDirsEnv: processDirsEnv(),
          vault: ctx.vault,
          configPath: ctx.configPath ?? defaultConfigPath(),
          searchOperations: await searchConfigOperations(ctx.configPath ?? defaultConfigPath()),
        }).dbPath,
      },
      defaultConfigPath(),
    );
    return { ...lint, findings: visibleFindings(ctx, lint.findings) };
  },
  stats: (ctx, _args, schema, reads) => {
    const stats = schema.buildSchemaStats(ctx.vault, reads, defaultConfigPath());
    if (contextReach(ctx) === TRANSPORT_REACH.local) return stats;
    return {
      ...stats,
      findings: visibleFindings(
        ctx,
        schema.buildSchemaReport(ctx.vault, reads, defaultConfigPath()).findings,
      ).length,
    };
  },
  orphans: (ctx, _args, schema, reads) => {
    const orphans = schema.reviewSchemaOrphans(ctx.vault, reads, defaultConfigPath());
    return { ...orphans, orphans: visibleFindings(ctx, orphans.orphans) };
  },
  explain_type: (ctx, args, schema, reads) =>
    schema.explainSchemaToken(ctx.vault, coerceStr(args, "token")!, reads, defaultConfigPath()),
  active_pack: (ctx, _args, schema) => schema.getActiveSchemaPack(ctx.vault),
  packs: (ctx, _args, schema) => schema.listSchemaPacks(ctx.vault),
};

function toolSchemaInspect(
  ctx: ServerContext,
  args: Record<string, unknown>,
): Promise<unknown> | unknown {
  const view = typeof args["view"] === "string" ? args["view"] : "";
  // Own names only: an inherited name is no view.
  const handler = Object.hasOwn(SCHEMA_INSPECT_VIEWS, view)
    ? SCHEMA_INSPECT_VIEWS[view]
    : undefined;
  if (handler === undefined) {
    throw new MCPError(
      INVALID_PARAMS,
      `view must be one of ${Object.keys(SCHEMA_INSPECT_VIEWS).join(", ")}; got ${JSON.stringify(
        args["view"],
      )}`,
    );
  }
  return (async (): Promise<unknown> => {
    const {
      buildSchemaGraph,
      buildSchemaLint,
      buildSchemaReport,
      buildSchemaStats,
      explainSchemaToken,
      getActiveSchemaPack,
      listSchemaPacks,
      reviewSchemaOrphans,
    } = await (await import("../core/claims/index.ts")).openClaims().groups("schemaAdmin");
    // The settings read the schema report hands to claims comes from the
    // settings group of a policy handle opened here, closed with the view.
    const { openPolicy } = await import("../core/brain/policy/index.ts");
    const policy = openPolicy({ vault: ctx.vault, configPath: defaultConfigPath() });
    try {
      const settings = await policy.settings();
      const schemaReads: SchemaInspectReads = {
        buildSchemaGraph,
        buildSchemaLint,
        buildSchemaReport,
        buildSchemaStats,
        explainSchemaToken,
        getActiveSchemaPack,
        listSchemaPacks,
        reviewSchemaOrphans,
      };
      return await handler(ctx, args, schemaReads, {
        ...(await schemaReportReads()),
        loadBrainConfig: settings.loadBrainConfig,
        ...schemaReader(ctx),
      });
    } finally {
      policy.close();
    }
  })();
}

export const SCHEMA_TOOLS: ReadonlyArray<ToolDefinition> = [
  {
    name: "schema_inspect",
    kind: "read",
    previewBudget: MCP_PREVIEW_BUDGET,
    description:
      "Read-only Brain schema inspection, one tool for every view: graph, lint, stats, orphans, explain_type (needs token), active_pack, or packs. Replaces the per-view schema read tools.",
    inputSchema: {
      type: "object",
      properties: {
        view: {
          type: "string",
          enum: ["graph", "lint", "stats", "orphans", "explain_type", "active_pack", "packs"],
          description: "Which schema view to produce.",
        },
        token: { type: "string", description: "view=explain_type: schema token to explain." },
      },
      required: ["view"],
      additionalProperties: false,
    },
    handler: toolSchemaInspect,
  },
  {
    name: "schema_apply_mutations",
    kind: "write",
    description:
      "Apply an atomic batch of schema mutations to the active schema pack and write an audit record. With dry_run, returns the pack that would result and its diff instead, writing nothing.",
    inputSchema: {
      type: "object",
      properties: {
        mutations: {
          type: "array",
          description: "Array of schema mutation objects.",
          items: { type: "object" },
        },
        actor: {
          type: "string",
          description: "Audit actor label. Defaults to mcp.",
        },
        reason: {
          type: "string",
          description: "Optional audit reason.",
        },
        dry_run: {
          type: "boolean",
          description:
            "Preview WITHOUT writing: the pack that would result plus its diff, same validator rejections, no config write, no audit record. Absent by default.",
        },
      },
      required: ["mutations"],
      additionalProperties: false,
    },
    handler: async (ctx, args) => {
      const { applySchemaAdminMutations, coerceSchemaMutations, previewSchemaMutations } = await (
        await import("../core/claims/index.ts")
      )
        .openClaims()
        .groups("schemaAdmin");
      let mutations: SchemaMutation[];
      let actor: string;
      let reason: string | undefined;
      let dryRun: boolean;
      try {
        mutations = coerceSchemaMutations(args["mutations"]);
        actor = coerceStr(args, "actor", false, "mcp")!;
        reason = coerceStr(args, "reason", false) ?? undefined;
        dryRun = coerceBool(args, "dry_run");
      } catch (err) {
        throw new MCPError(INVALID_PARAMS, (err as Error).message);
      }
      // The preview shape carries no `audit_path` and no `applied` count, so
      // a dry run can never be read back as a mutation that landed.
      if (dryRun) return previewSchemaMutations(ctx.vault, mutations);
      const { openPolicy } = await import("../core/brain/policy/index.ts");
      const { permissionWarningSinkFor } = await loadPermissionWarnings();
      const { refuseDocumentDeny } = await openRules().documentDeny();
      const policy = openPolicy({ vault: ctx.vault, configPath: defaultConfigPath() });
      try {
        const settings = await policy.settings();
        const rulePolicy = await policy.rulePolicy();
        return await applySchemaAdminMutations(ctx.vault, mutations, {
          configPath: ctx.configPath ?? defaultConfigPath(),
          host: {
            ...schemaMutationHost(rulePolicy, permissionWarningSinkFor, refuseDocumentDeny),
            writeSharedSettingEntries: settings.writeSharedSettingEntries,
          },
          actor,
          ...(reason !== undefined ? { reason } : {}),
          // An agent's change: on a store-only machine it never outvotes a
          // field the operator set.
          authority: "agent",
          // The deny consult answers for the credential-minted subject,
          // never for the caller-named actor label (write-side-trust,
          // Task 7) - the same discipline as the delete tool.
          ...(ctx.requestIdentity !== undefined ? { subject: ctx.requestIdentity } : {}),
        });
      } catch (err) {
        // Write-side trust (Task 12): a permissions document rule denied
        // the schema batch. Named code, the rule that decided, and the
        // operator exit - never an internal error a caller would retry
        // into the same wall.
        if (err instanceof WriteRefusedError) {
          throw new MCPError(INVALID_PARAMS, `schema_apply_mutations: ${err.message}`, {
            code: err.code,
            rule: err.rule,
            agent: err.agent,
            next_command: err.nextCommand,
          });
        }
        throw err;
      } finally {
        policy.close();
      }
    },
  },
];
