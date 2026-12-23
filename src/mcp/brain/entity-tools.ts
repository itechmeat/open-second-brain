/**
 * Canonical entity registry lookups and vault profile switching.
 *
 * Extracted from the former brain-tools.ts monolith; registration
 * happens through the aggregator, which preserves the public
 * BRAIN_TOOLS surface.
 */

import { BRAIN_ENTITY_STATUS_VALUES } from "../../core/claims/entities/types.ts";
import type { BrainEntity } from "../../core/claims/index.ts";
import { defaultConfigPath } from "../../core/config.ts";
import { readerRefView } from "../../core/brain/artifact-ref-view.ts";
import { TRANSPORT_REACH } from "../../core/graph/transport-reach.ts";
import { MCPError } from "../protocol.ts";
import { INTERNAL_ERROR, INVALID_PARAMS } from "../../core/serving/index.ts";
import { contextReach, type ServerContext, type ToolDefinition } from "../tool-contract.ts";
import { MCP_PREVIEW_BUDGET } from "../preview-budget.ts";
import { coerceStr } from "../coerce.ts";
import { laneVault } from "./lane-vault.ts";
import { pageKeepAtContextReach, readableAtContextReachOrUndefined } from "./reach-readable.ts";

/** Serialize one entity for the MCP payload (no absolute paths). */
function entityToPayload(
  entity: BrainEntity,
  targetShown: (target: string) => boolean,
): Record<string, unknown> {
  return {
    id: entity.id,
    category: entity.category,
    name: entity.name,
    aliases: [...entity.aliases],
    status: entity.status,
    ...(entity.source_agent !== undefined ? { source_agent: entity.source_agent } : {}),
    ...(entity.confidence !== undefined ? { confidence: entity.confidence } : {}),
    created_at: entity.created_at,
    updated_at: entity.updated_at,
    ...(entity.archived_at !== undefined ? { archived_at: entity.archived_at } : {}),
    relations: entity.relations
      .filter((r) => targetShown(r.target))
      .map((r) => ({ relation: r.relation, target: r.target })),
    body: entity.body,
  };
}

/**
 * An edge to an entity or a record the caller may not read is left out
 * with it. An id a page it may read carries as well is no secret and stays.
 */
export async function entityIdsShown(ctx: ServerContext): Promise<(target: string) => boolean> {
  // A record-lane tool works with no vault: its pages are store records then.
  const vault = laneVault(ctx);
  const keep = pageKeepAtContextReach(ctx, vault);
  if (keep === undefined) return () => true;
  const { listEntities } = await (
    await import("../../core/claims/index.ts")
  )
    .openClaims()
    .groups("entities");
  // Read when the first edge asks, so an answer with no edge reads no entity.
  let ids: { readonly shown: Set<string>; readonly withheld: Set<string> } | undefined;
  const entityIds = () => {
    // Every status: a listing without one leaves the quarantined records out.
    const every = BRAIN_ENTITY_STATUS_VALUES.flatMap((status) => listEntities(vault, { status }));
    const shown = new Set(every.filter(keep).map((entity) => entity.id));
    const withheld = new Set(every.map((entity) => entity.id).filter((id) => !shown.has(id)));
    return { shown, withheld };
  };
  // `requestRefView` over the lane root, which stands in with no vault.
  const refs = readerRefView(
    vault,
    readableAtContextReachOrUndefined(ctx),
    contextReach(ctx) !== TRANSPORT_REACH.local,
  );
  return (target) => {
    ids ??= entityIds();
    return ids.shown.has(target) || (!ids.withheld.has(target) && refs.row(target));
  };
}

async function toolBrainEntity(
  ctx: ServerContext,
  args: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  // Argument validation happens at the boundary so INVALID_PARAMS is
  // reserved for genuine client-input errors; unexpected registry
  // failures (malformed entity file, I/O) surface as INTERNAL_ERROR.
  const view = coerceStr(args, "view", true)!;
  // A record-lane tool works with no vault: its pages are store records then.
  const vault = laneVault(ctx);
  if (view !== "get" && view !== "list") {
    throw new MCPError(INVALID_PARAMS, `brain_entity: unknown view '${view}' (get | list)`);
  }
  const category = coerceStr(args, "category", false);
  if (category !== null) {
    const { validateEntityCategory } = await (
      await import("../../core/claims/index.ts")
    )
      .openClaims()
      .groups("entityNames");
    try {
      validateEntityCategory(category);
    } catch (err) {
      throw new MCPError(INVALID_PARAMS, `brain_entity: ${(err as Error).message}`);
    }
  }
  const statusArg = coerceStr(args, "status", false);
  // Validated against the vocabulary itself, so the enum below and this
  // check cannot drift and a new status is reachable the day it exists.
  let status: BrainEntity["status"] | null = null;
  if (statusArg !== null) {
    const { isBrainEntityStatus } = await (
      await import("../../core/claims/index.ts")
    )
      .openClaims()
      .groups("entityScope");
    if (!isBrainEntityStatus(statusArg)) {
      throw new MCPError(
        INVALID_PARAMS,
        `brain_entity: status must be one of: ${BRAIN_ENTITY_STATUS_VALUES.join(", ")}`,
      );
    }
    status = statusArg;
  }
  const query = view === "get" ? coerceStr(args, "query", true)! : null;
  const { EntityAmbiguityError, getEntity, listEntities } = await (
    await import("../../core/claims/index.ts")
  )
    .openClaims()
    .groups("entities");
  // Before a name is resolved or the list is counted: a page the caller
  // may not read answers as an absent one.
  const keep = pageKeepAtContextReach(ctx, vault);

  try {
    if (view === "get") {
      const entity = getEntity(
        vault,
        { query: query!, ...(category !== null ? { category } : {}) },
        keep,
      );
      if (entity === null) return { found: false, query: query! };
      return { found: true, ...entityToPayload(entity, await entityIdsShown(ctx)) };
    }
    const entities = listEntities(vault, {
      ...(category !== null ? { category } : {}),
      ...(status !== null ? { status } : {}),
      ...(keep !== undefined ? { keep } : {}),
    });
    const targetShown = await entityIdsShown(ctx);
    return {
      entities: entities.map((entity) => entityToPayload(entity, targetShown)),
      total: entities.length,
    };
  } catch (err) {
    if (err instanceof MCPError) throw err;
    if (err instanceof EntityAmbiguityError) {
      // A category-less query hitting several categories is a
      // client-resolvable input problem, not a server fault.
      throw new MCPError(INVALID_PARAMS, `brain_entity: ${err.message}`);
    }
    throw new MCPError(INTERNAL_ERROR, `brain_entity: ${(err as Error).message}`);
  }
}

async function toolBrainSwitchVault(
  ctx: ServerContext,
  args: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  const name = coerceStr(args, "name", true)!;
  const configPath = ctx.configPath ?? defaultConfigPath();
  const { listProfiles, switchProfile } = await (
    await import("../../core/brain/portability/index.ts")
  )
    .openPortability()
    .groups("profiles");
  try {
    switchProfile(configPath, name);
  } catch (err) {
    throw new Error(`brain_switch_vault: ${(err as Error).message ?? String(err)}`, {
      cause: err,
    });
  }
  // The running server keeps its already-resolved vault; the switch
  // takes effect for the next server launch / CLI invocation.
  return {
    active: name,
    profiles: listProfiles(configPath).profiles,
    note: "active profile updated; takes effect on next server launch",
  };
}

// ----- brain_doctor --------------------------------------------------------

export const ENTITY_TOOLS: ReadonlyArray<ToolDefinition> = Object.freeze([
  {
    name: "brain_entity",
    kind: "read",
    previewBudget: MCP_PREVIEW_BUDGET,
    description:
      "Look up (view: get) or list (view: list) canonical entities from the entity registry. Aliases resolve to the canonical record. Read-only; writes go through the o2b CLI.",
    inputSchema: {
      type: "object",
      properties: {
        view: {
          type: "string",
          enum: ["get", "list"],
          description: "get: resolve one entity by name or alias. list: enumerate the registry.",
        },
        query: {
          type: "string",
          description: "Name or alias to resolve (required for view: get).",
        },
        category: {
          type: "string",
          description: "Optional category filter (slug, e.g. `people`).",
        },
        status: {
          type: "string",
          enum: [...BRAIN_ENTITY_STATUS_VALUES],
          description:
            "Optional status filter for view: list. Omits quarantined entities " +
            "(they entered under untrusted provenance) unless you pass `quarantine`.",
        },
      },
      required: ["view"],
      additionalProperties: false,
    },
    handler: toolBrainEntity,
  },
  {
    name: "brain_switch_vault",
    kind: "write",
    description:
      "Activate a named vault profile (from the profiles registry). Updates the active pointer; the change takes effect on the next server launch - the running server keeps its already-resolved vault.",
    inputSchema: {
      type: "object",
      properties: {
        name: { type: "string", description: "Profile name to activate." },
      },
      required: ["name"],
      additionalProperties: false,
    },
    handler: toolBrainSwitchVault,
  },
]);
