/**
 * The claim reads the `brain_truth` tool and `o2b brain truth` share
 * (`statedClaimEntities`, `claimEventsReport`), with the provenance join
 * and the visibility test the events report answers through. One
 * implementation, so the two surfaces anchor, window, gate and page
 * identically.
 */

import { everyArtifactRefView, type ArtifactRefView } from "../../brain/artifact-ref-view.ts";
import {
  isOperatorRuleItem,
  isRuleOnlyInjection,
} from "../../audit/continuity/operator-rule-receipts.ts";
import { normalizeEntityName } from "../entities/canonical.ts";
import { listEntities } from "../entities/registry.ts";
import { ENTITY_STATUS_SCOPE, entityStatusInScope } from "../entities/status-scope.ts";
import { gatedOwnerScopeView } from "../../brain/owner-scope-view.ts";
import { reachView } from "../../brain/reach-view.ts";
import { TRANSPORT_REACH, type TransportReach } from "../../graph/transport-reach.ts";
import {
  loadClaimProvenanceIndex,
  resolveClaimProvenanceFromIndex,
  requireContextPackLedgerReads,
  type ClaimProvenance,
  type ClaimProvenanceOptions,
  type ContextPackLedgerReads,
} from "./claim-provenance.ts";
import { matchClaimEvents } from "./events-window.ts";
import { readClaimEvents } from "./store.ts";
import type { ClaimEvent } from "./types.ts";

/**
 * The registry slice the stated-claims anchoring consumes: canonical-
 * scope entities only (the anchoring kernel's status discipline,
 * applied where the registry is read), narrowed to AtomicEntityLike.
 * Shared by the MCP `state` operation and the CLI `brain truth state`
 * subcommand so the two surfaces anchor identically.
 */
export function statedClaimEntities(vault: string): ReadonlyArray<{
  readonly id: string;
  readonly name: string;
  readonly aliases: ReadonlyArray<string>;
  readonly status: string;
}> {
  return listEntities(vault)
    .filter((entity) => entityStatusInScope(entity.status, ENTITY_STATUS_SCOPE.canonical))
    .map(({ id, name, aliases, status }) => ({ id, name, aliases, status }));
}

/**
 * One windowed events query, shared by the MCP `events` operation and
 * the CLI `brain truth events` subcommand so the two surfaces cannot
 * drift on shape, ordering, gating or paging. Bounds arrive already
 * resolved (unix-ms); the page size must already be validated.
 *
 * Windowed recall (truth-correctable-time-aware, Tasks 8-9):
 * `sinceMs`/`untilMs` filter ASSERTION `ts` only; the per-claim
 * validity windows ride on the rows verbatim and are never consulted
 * here (contract item 1 keeps the two temporal vocabularies separate).
 * Every matched row passes the same per-row owner/reach gate
 * `brain_claims` asks, and the account covers ONLY the rows that pass
 * it: a withheld row is dropped and nothing counts it (the views'
 * identical-to-absent convention - a dropped-but-counted row would tell
 * the caller that a claim it may not see exists, and per entity or
 * window would let it measure the hidden population). A filtered answer
 * is therefore byte-identical to the answer over a vault that never
 * held the withheld rows. The same reach governs the provenance join
 * (see {@link claimProvenanceForPage}).
 */
export function claimEventsReport(
  vault: string,
  agentName: string | undefined,
  reach: TransportReach,
  query: {
    readonly entity?: string;
    readonly sinceMs: number | null;
    readonly untilMs: number | null;
    readonly limit: number;
  },
  ledgers: ContextPackLedgerReads,
  configPath: string,
): Record<string, unknown> {
  requireContextPackLedgerReads(ledgers);
  const entityFilter =
    query.entity !== undefined && query.entity.trim() !== "" ? query.entity : undefined;
  const view = everyArtifactRefView(
    gatedOwnerScopeView(vault, agentName, configPath),
    reachView(vault, reach),
  );
  const matched = matchClaimEvents(readClaimEvents(vault).events, {
    ...(entityFilter !== undefined ? { entity: entityFilter } : {}),
    sinceMs: query.sinceMs,
    untilMs: query.untilMs,
  });
  const gated = view.filtersNothing ? matched : matched.filter((event) => view.row(event.source));
  const page = gated.slice(0, query.limit);
  const provenance = claimProvenanceForPage(vault, reach, view, page, ledgers);
  return {
    ok: true,
    operation: "events",
    entity: entityFilter === undefined ? null : normalizeEntityName(entityFilter),
    events: page.map((event, position) =>
      event.sample_id === undefined || provenance === null
        ? // A claim without a sample id renders exactly as today: no
          // provenance key, byte-identical row.
          event
        : {
            ...event,
            // Answer-trust (task B4): the claim's sample id resolves to
            // its receipt and outcome halves at read time. A missing
            // outcome half is null - "receipt known, outcome unknown" -
            // never a fabricated verdict.
            provenance: provenance[position]!,
          },
    ),
    total: gated.length,
    truncated: gated.length > query.limit,
  };
}

/**
 * The provenance half of one events page, resolved at the CALLER's
 * reach over ONE read per ledger.
 *
 * The resolutions come back aligned with the page by POSITION, one per
 * row: the inversion flag compares each claim's OWN assertion ts
 * against the claimed receipt, so two claims sharing one `sample_id`
 * (one stated before the receipt it names, one after) must resolve
 * independently - a per-id cache would hand both rows the last
 * claim's flag. Resolution from the prebuilt index is map lookups, so
 * resolving per event keeps the one-read-per-ledger bound the scans
 * suite pins.
 *
 * The receipts surface withholds the operator's rule injections below
 * local reach (list excludes them, show refuses them, receipts are
 * stripped of their items); this join answers for the same records, so
 * it binds the same rules here instead of leaking through a claim's
 * `sample_id` what `brain_context_receipts` refuses to say directly. A
 * rule-only receipt renders as the unknown-id answer; a mixed receipt
 * keeps its non-rule items; and a receipt item whose recorded path
 * names a page the caller may not read at its reach leaves the items
 * under the same visibility rule the event rows of this report are
 * gated by.
 *
 * Null when no row on the page carries a sample id: the ledgers are
 * never read and every row renders byte-identically to the
 * pre-attribution answer. Otherwise the array holds one entry per page
 * row, null at the unsampled positions.
 */
export function claimProvenanceForPage(
  vault: string,
  reach: TransportReach,
  view: ArtifactRefView,
  page: ReadonlyArray<ClaimEvent>,
  ledgers: ContextPackLedgerReads,
): ReadonlyArray<ClaimProvenance | null> | null {
  requireContextPackLedgerReads(ledgers);
  if (!page.some((event) => event.sample_id !== undefined)) return null;
  const local = reach === TRANSPORT_REACH.local;
  const options: ClaimProvenanceOptions = {
    ...(local ? {} : { exclude: isRuleOnlyInjection }),
    ...(view.filtersNothing
      ? {}
      : {
          excludeItem: (item: unknown): boolean =>
            (!local && isOperatorRuleItem(item)) || itemPathHidden(item, view),
        }),
  };
  const index = loadClaimProvenanceIndex(vault, ledgers);
  return page.map((event) =>
    event.sample_id === undefined
      ? null
      : resolveClaimProvenanceFromIndex(index, event.sample_id, event.ts, options),
  );
}

/**
 * A receipt item whose recorded path names a page the caller may not
 * read at its reach. An item with no path names no page and stays; an
 * extensionless or wikilink spelling resolves through the same
 * reference grammar the event-row gate uses.
 */
export function itemPathHidden(item: unknown, view: ArtifactRefView): boolean {
  const path = (item as { path?: unknown } | null)?.path;
  return typeof path === "string" && path !== "" && !view.visible(path);
}
