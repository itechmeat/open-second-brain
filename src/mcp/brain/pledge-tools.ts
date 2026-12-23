/**
 * Pledge tools (dated-commitments wave): direct CRUD over the one-off
 * pledge family (`brain_pledge`) and the agent-executed extraction
 * intake (`brain_intake_pledges`).
 *
 * `brain_pledge` mirrors `brain_obligation`'s operation shape - add,
 * fulfill, list, show, remove - and answers every operation at the
 * caller's reach: a pledge the caller may not read is shown as absent,
 * dropped from `list`, and refused for `fulfill`/`remove` with the same
 * `no pledge` error an absent slug gets, so neither its text nor its
 * existence crosses, and it is never written. Below local reach the
 * `remove` answer names no archive path at all, so a withheld page
 * already sitting in `archive/` stays unlisted.
 *
 * `brain_intake_pledges` wraps the intake primitive: the agent posts
 * typed pledge extractions read from a vault page, the kernel validates
 * the whole payload before any write, anchors counterparty NAMES against
 * the canonical entity registry server-side, and reports the names it
 * could not anchor. This server runs no model.
 */

import { defaultConfigSnapshotGate } from "../../core/snapshots/snapshot-gate.ts";
import { resolveAgentName } from "../../core/config.ts";
import {
  addPledge,
  fulfillPledge,
  listPledges,
  pledgeRel,
  readableWithPledgeSource,
  removePledge,
  showPledge,
  PledgeError,
  type PledgeListItem,
  type PledgePage,
} from "../../core/commitments/pledges.ts";
import {
  intakePledges,
  MAX_INTAKE_COUNTERPARTIES,
  MAX_INTAKE_COUNTERPARTY_NAME_LENGTH,
  PledgeIntakeError,
  type PledgeIntakeItem,
} from "../../core/commitments/pledge-intake.ts";
import { buildEntityIndex } from "../../core/claims/entities/index-builder.ts";
import {
  ENTITY_STATUS_SCOPE,
  entityStatusInScope,
} from "../../core/claims/entities/status-scope.ts";
import { MCPError } from "../protocol.ts";
import { INTERNAL_ERROR, INVALID_PARAMS } from "../../core/serving/index.ts";
import { contextReach, type ServerContext, type ToolDefinition } from "../tool-contract.ts";
import { MCP_PREVIEW_BUDGET } from "../preview-budget.ts";
import { coerceStr, coerceStrList, unknownOperationError } from "../coerce.ts";
import { entityIdsShown } from "./entity-tools.ts";
import {
  readableAtContextReach,
  readableAtContextReachOrUndefined,
  type ReadablePredicate,
  recordedRefShown,
} from "./reach-readable.ts";
import { readerRefView } from "../../core/brain/artifact-ref-view.ts";
import { TRANSPORT_REACH } from "../../core/graph/transport-reach.ts";
import { vaultRelativeSafe, wrapToolErrors } from "./shared.ts";
import { isRecord } from "./intake-args.ts";
import { laneVault, vaultForNoteAction } from "./lane-vault.ts";

const INTAKE_TOOL = "brain_intake_pledges";

/** The closed operation set; anything else answers before any coercion. */
const PLEDGE_OPERATIONS = ["add", "fulfill", "list", "show", "remove"] as const;

type PledgeOperation = (typeof PLEDGE_OPERATIONS)[number];

const PLEDGE_OPERATION_SET: ReadonlySet<string> = new Set(PLEDGE_OPERATIONS);

const UNKNOWN_OPERATION_MESSAGE = `brain_pledge operation must be one of: ${PLEDGE_OPERATIONS.join(", ")}`;

function isPledgeOperation(value: string): value is PledgeOperation {
  return PLEDGE_OPERATION_SET.has(value);
}

type IdShown = (id: string) => boolean;

function pageJson(page: PledgePage, idShown: IdShown): Record<string, unknown> {
  return {
    slug: page.slug,
    title: page.title,
    text: page.text,
    due: page.due,
    created_at: page.createdAt,
    source: page.source,
    evidence: [...page.evidence],
    promised_to: page.counterparties.filter(idShown),
    fulfilled: page.fulfilled,
    agent: page.agent,
    notes: page.notes,
    // Vault-relative, never the host path the core object carries: these
    // answers land in model context, and pledgeRel is the same identity the
    // reach predicate keys on.
    path: pledgeRel(page.slug),
  };
}

function listItemJson(item: PledgeListItem, idShown: IdShown): Record<string, unknown> {
  return {
    slug: item.slug,
    title: item.title,
    due: item.due,
    overdue: item.overdue,
    days_until_due: item.daysUntilDue,
    promised_to: item.counterparties.filter(idShown),
    fulfilled: item.fulfilled,
    source: item.source,
  };
}

/**
 * Validate the `promised_to` ids an add call supplies, at this seam:
 * `addPledge` only trims, so a dangling, unreadable or oversized edge must
 * be refused before it reaches the page. Each id must name a
 * canonical-scope entity whose page the caller's reach admits - the same
 * pair of gates the intake's name anchoring asks - and the list obeys the
 * intake caps, so both write paths refuse the same edges.
 */
function assertCanonicalCounterparties(
  ctx: ServerContext,
  counterparties: ReadonlyArray<string>,
): void {
  if (counterparties.length === 0) return;
  if (counterparties.length > MAX_INTAKE_COUNTERPARTIES) {
    throw new MCPError(
      INVALID_PARAMS,
      `brain_pledge: at most ${MAX_INTAKE_COUNTERPARTIES} counterparties may be promised to, got ${counterparties.length}`,
    );
  }
  const readable = readableAtContextReachOrUndefined(ctx);
  const canonical = new Map(
    buildEntityIndex(laneVault(ctx))
      .entities.filter((entity) =>
        entityStatusInScope(entity.status, ENTITY_STATUS_SCOPE.canonical),
      )
      .map((entity) => [entity.id, entity] as const),
  );
  for (const id of counterparties) {
    if (id.length > MAX_INTAKE_COUNTERPARTY_NAME_LENGTH) {
      throw new MCPError(
        INVALID_PARAMS,
        `brain_pledge: counterparty id is longer than ${MAX_INTAKE_COUNTERPARTY_NAME_LENGTH} characters (${id.length}): ${id}`,
      );
    }
    const entity = canonical.get(id);
    if (
      entity === undefined ||
      (readable !== undefined && !readable(vaultRelativeSafe(laneVault(ctx), entity.path)))
    ) {
      throw new MCPError(
        INVALID_PARAMS,
        `brain_pledge: counterparty is not a canonical entity at the caller's reach: ${id}`,
      );
    }
  }
}

/**
 * The reach predicate for the pledge lane: a pledge quotes its source, so
 * one whose source page was reserved after it was written is withheld with
 * that page. A source that is gone reserves nothing.
 */
export function pledgesReadable(ctx: ServerContext): ReadablePredicate | undefined {
  const readable = readableAtContextReachOrUndefined(ctx);
  if (readable === undefined) return undefined;
  const vault = laneVault(ctx);
  const belowLocal = contextReach(ctx) !== TRANSPORT_REACH.local;
  return readableWithPledgeSource(
    vault,
    readable,
    recordedRefShown(vault, readable, readerRefView(vault, readable, belowLocal)),
  );
}

/** The agent identity a page is stamped with: the trimmed override or the server's. */
function agentFor(ctx: ServerContext, override: string | null): string {
  const trimmed = override?.trim() ?? "";
  return trimmed.length > 0 ? trimmed : resolveAgentName(ctx.configPath ?? undefined);
}

async function toolBrainPledge(
  ctx: ServerContext,
  args: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  const operation = coerceStr(args, "operation", true)!;
  // The closed set answers first: an unknown operation is not a missing
  // slug, so no operation-specific argument is coerced before this check.
  if (!isPledgeOperation(operation)) {
    throw unknownOperationError(UNKNOWN_OPERATION_MESSAGE);
  }
  // Every operation answers at the caller's reach, exactly as
  // `brain_obligation` does; `undefined` at local reach with the owner
  // gate off, so an unfiltered read skips the per-page check entirely.
  // A record-lane tool works with no vault: its pages are store records then.
  const vault = laneVault(ctx);
  // Every lookup below resolves a title or slug at this reach: a withheld
  // page is skipped before it is parsed, so the answer and the slug a
  // refusal names are byte-identical to an absent page's.
  const readable = pledgesReadable(ctx);
  const reach = readable !== undefined ? { readable } : {};
  try {
    // An entity the caller may not read is not named as a counterparty.
    const idShown = await entityIdsShown(ctx);
    switch (operation) {
      case "list": {
        const items = listPledges(vault, {
          now: new Date(),
          ...(readable !== undefined ? { readable } : {}),
        });
        const kept = args["overdue"] === true ? items.filter((item) => item.overdue) : items;
        return { operation, pledges: kept.map((item) => listItemJson(item, idShown)) };
      }
      case "add": {
        const title = coerceStr(args, "title", true)!;
        const due = coerceStr(args, "due", true)!;
        const source = coerceStr(args, "source", true)!;
        const evidence = coerceStrList(args, "evidence");
        const counterparties = coerceStrList(args, "counterparties")
          .map((id) => id.trim())
          .filter((id) => id.length > 0);
        assertCanonicalCounterparties(ctx, counterparties);
        const text = coerceStr(args, "text", false);
        const notes = coerceStr(args, "notes", false);
        // `addPledge` never overwrites a page: a title slug held by a
        // different identity takes an identity suffix, and a true duplicate
        // refuses with the family's taken-slug error.
        // The source is a page of the user's own vault.
        const page = addPledge(vaultForNoteAction(ctx, "brain_pledge operation=add"), {
          title,
          due,
          source,
          evidence,
          agent: agentFor(ctx, coerceStr(args, "agent", false)),
          readable: readableAtContextReach(ctx),
          ...(text !== null ? { text } : {}),
          ...(notes !== null ? { notes } : {}),
          ...(counterparties.length > 0 ? { counterparties } : {}),
        });
        return { operation, pledge: pageJson(page, idShown) };
      }
      case "show":
      case "fulfill":
      case "remove": {
        const slug = coerceStr(args, "slug", true)!;
        if (operation === "show") {
          const page = showPledge(vault, { slug, ...reach });
          if (page === null) return { operation, slug, present: false };
          return { operation, present: true, pledge: pageJson(page, idShown) };
        }
        if (operation === "fulfill") {
          const date = coerceStr(args, "date", false);
          const page = fulfillPledge(vault, {
            slug,
            ...reach,
            ...(date !== null ? { date } : {}),
          });
          return { operation, pledge: pageJson(page, idShown) };
        }
        const removed = removePledge(vault, { slug, ...reach }, defaultConfigSnapshotGate());
        // The archive name steps past every name already taken in archive/,
        // readable or not, so below local reach it is left out of the answer.
        if (readable !== undefined) return { operation, slug: removed.slug };
        return {
          operation,
          slug: removed.slug,
          // Vault-relative like every other path this surface returns, the
          // no-vault root's too (its pages are store records, no file).
          archive_path: vaultRelativeSafe(vault, removed.archivePath),
        };
      }
    }
  } catch (err) {
    // Preserve an already-typed MCPError (e.g. from coerceStr) instead of
    // re-wrapping it with a doubled "brain_pledge: " prefix and flattening
    // its code. A PledgeError is a client-resolvable input refusal; any
    // other failure is the server's fault and is reported as such - the
    // same classification wrapToolErrors applies across the domain tools,
    // so a filesystem fault is never blamed on the caller.
    if (err instanceof MCPError) throw err;
    if (err instanceof PledgeError) {
      throw new MCPError(INVALID_PARAMS, `brain_pledge: ${(err as Error).message}`);
    }
    const reason = err instanceof Error ? err.message : String(err);
    throw new MCPError(INTERNAL_ERROR, `brain_pledge: ${reason}`);
  }
}

/**
 * Structural validation of one posted pledge item. Validation is
 * shape-only here - the kernel owns the content rules (quote
 * containment, source readability, calendar dates) and refuses with its
 * own named errors, which surface as INVALID_PARAMS unchanged.
 */
function coercePledgeItem(value: unknown, index: number): PledgeIntakeItem {
  if (!isRecord(value)) {
    throw new MCPError(INVALID_PARAMS, `${INTAKE_TOOL}: pledges[${index}] must be an object`);
  }
  const title = value["title"];
  if (typeof title !== "string" || title.trim().length === 0) {
    throw new MCPError(
      INVALID_PARAMS,
      `${INTAKE_TOOL}: pledges[${index}].title must be a non-empty string`,
    );
  }
  const due = value["due"];
  if (typeof due !== "string" || due.trim().length === 0) {
    throw new MCPError(
      INVALID_PARAMS,
      `${INTAKE_TOOL}: pledges[${index}].due must be a non-empty string`,
    );
  }
  const evidence = value["evidence"];
  if (
    !Array.isArray(evidence) ||
    evidence.length === 0 ||
    !evidence.every((quote) => typeof quote === "string")
  ) {
    throw new MCPError(
      INVALID_PARAMS,
      `${INTAKE_TOOL}: pledges[${index}].evidence must be a non-empty array of strings`,
    );
  }
  const text = value["text"];
  if (text !== undefined && typeof text !== "string") {
    throw new MCPError(INVALID_PARAMS, `${INTAKE_TOOL}: pledges[${index}].text must be a string`);
  }
  const counterparties = value["counterparties"];
  if (
    counterparties !== undefined &&
    (!Array.isArray(counterparties) || !counterparties.every((name) => typeof name === "string"))
  ) {
    throw new MCPError(
      INVALID_PARAMS,
      `${INTAKE_TOOL}: pledges[${index}].counterparties must be an array of strings`,
    );
  }
  return {
    title,
    due,
    evidence: evidence as string[],
    ...(typeof text === "string" ? { text } : {}),
    ...(counterparties !== undefined ? { counterparties: counterparties as string[] } : {}),
  };
}

function parseIntakeArgs(args: Record<string, unknown>): {
  source: string;
  pledges: PledgeIntakeItem[];
  agent: string | null;
} {
  const source = coerceStr(args, "source", true)!;
  const rawPledges = args["pledges"];
  if (!Array.isArray(rawPledges) || rawPledges.length === 0) {
    throw new MCPError(INVALID_PARAMS, `${INTAKE_TOOL}: 'pledges' must be a non-empty array`);
  }
  return {
    source,
    pledges: rawPledges.map((item, index) => coercePledgeItem(item, index)),
    agent: coerceStr(args, "agent", false),
  };
}

async function toolBrainIntakePledges(
  ctx: ServerContext,
  args: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  const parsed = parseIntakeArgs(args);
  // A malformed payload is a client-resolvable input problem, not a
  // server fault - surface every kernel refusal as INVALID_PARAMS with
  // the typed error's message preserved under exactly one prefix.
  return wrapToolErrors(INTAKE_TOOL, [PledgeError, PledgeIntakeError], async () => {
    const result = intakePledges(
      vaultForNoteAction(ctx, "brain_intake_pledges"),
      { source: parsed.source, pledges: parsed.pledges },
      defaultConfigSnapshotGate(),
      {
        agent: agentFor(ctx, parsed.agent),
        now: new Date(),
        // A source page the caller may not read at its reach refuses the
        // whole intake: identical-to-absent.
        readable: readableAtContextReach(ctx),
      },
    );
    return {
      created: [...result.created],
      duplicates: [...result.duplicates],
      reanchored: [...result.reanchored],
      stale_edges: [...result.staleEdges],
      unanchored_counterparties: [...result.unanchoredCounterparties],
    };
  });
}

export const PLEDGE_TOOLS: ReadonlyArray<ToolDefinition> = Object.freeze([
  {
    name: "brain_pledge",
    kind: "write",
    description:
      "One-off pledges - a promise made in prose, with a due date, a cited source page and evidence quotes verified against that source at write time: add, fulfill (stamps the date), list (optionally overdue-only), show, remove (archives the page).",
    inputSchema: {
      type: "object",
      properties: {
        operation: {
          type: "string",
          enum: ["add", "fulfill", "list", "show", "remove"],
          description: "Operation to perform.",
        },
        title: {
          type: "string",
          minLength: 1,
          maxLength: 200,
          description: "Pledge title (slugified into the page id) for add.",
        },
        due: {
          type: "string",
          description: "Due date (YYYY-MM-DD) for add.",
        },
        source: {
          type: "string",
          description:
            "Vault-relative path (or [[wikilink]]) of the source page the promise was read from, for add. Every evidence quote must occur in it.",
        },
        evidence: {
          type: "array",
          items: { type: "string" },
          description:
            "Quotes from the source page that evidence the pledge (at least one, for add); verified against the source at write time.",
        },
        slug: {
          type: "string",
          minLength: 1,
          maxLength: 200,
          description:
            "Pledge id for fulfill/show/remove (a title is also accepted and finds the pledge that stores exactly that title).",
        },
        date: {
          type: "string",
          description: "Fulfillment date (YYYY-MM-DD) for fulfill; defaults to today (UTC).",
        },
        text: {
          type: "string",
          maxLength: 4000,
          description: "Optional promise text for add (the page body).",
        },
        notes: {
          type: "string",
          maxLength: 4000,
          description: "Optional notes section for add.",
        },
        agent: {
          type: "string",
          description:
            "Agent identity stamped on the page; defaults to the server-resolved agent name.",
        },
        counterparties: {
          type: "array",
          items: { type: "string" },
          description:
            "Anchored counterparty entity ids for add (the promised_to relation targets); names are anchored by brain_intake_pledges instead.",
        },
        overdue: {
          type: "boolean",
          description: "list only: restrict to overdue pledges.",
        },
      },
      required: ["operation"],
      additionalProperties: false,
    },
    previewBudget: MCP_PREVIEW_BUDGET,
    handler: toolBrainPledge,
  },
  {
    name: INTAKE_TOOL,
    kind: "write",
    description:
      "Intake pledges extracted from a vault page; this server runs no model. Supply `source` plus typed `pledges` (title, due, evidence quotes from it, counterparty NAMES). Validated whole before any write; counterparty names anchor server-side, unanchored names reported not stored, repeats are no-ops.",
    inputSchema: {
      type: "object",
      properties: {
        source: {
          type: "string",
          description:
            "Vault-relative path (or [[wikilink]]) of the page the pledges were extracted from; every evidence quote must occur in it.",
        },
        pledges: {
          type: "array",
          description: "Extracted pledges (non-empty).",
          items: {
            type: "object",
            properties: {
              title: {
                type: "string",
                minLength: 1,
                maxLength: 200,
                description: "Pledge title (slugified into the page id).",
              },
              due: {
                type: "string",
                description: "Due date (YYYY-MM-DD).",
              },
              evidence: {
                type: "array",
                items: { type: "string" },
                description: "Quotes from the source page (at least one).",
              },
              text: {
                type: "string",
                maxLength: 4000,
                description: "Optional promise text.",
              },
              counterparties: {
                type: "array",
                items: { type: "string" },
                description: "Counterparty NAMES to anchor against the entity registry.",
              },
            },
            required: ["title", "due", "evidence"],
            additionalProperties: false,
          },
        },
        agent: {
          type: "string",
          description:
            "Agent identity stamped on the pages; defaults to the server-resolved agent name.",
        },
      },
      required: ["source", "pledges"],
      additionalProperties: false,
    },
    previewBudget: MCP_PREVIEW_BUDGET,
    handler: toolBrainIntakePledges,
  },
]);
