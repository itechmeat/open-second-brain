import { OWNER_SCOPE_DELIVERY_POLICY } from "../owner-scope-refusal.ts";
import type {
  ClaimGraph,
  ClaimGraphStorePages,
  ClaimNode,
  ClaimsClaimGraphGroup,
} from "../../core/claims/index.ts";
import { defaultConfigPath } from "../../core/config.ts";
/**
 * The claim-ledger surface of the knowledge family (task 3.19):
 * `brain_claims` over the entity claim ledger, with the graph
 * resolution, node rendering, provenance and visibility helpers it
 * answers through. The reads the CLI truth subcommand shares
 * (`statedClaimEntities`, `claimEventsReport`) are in
 * `../../core/brain/truth/claim-events-report.ts`. Split from
 * `knowledge-tools.ts`; registration happens through that module's
 * registry, which preserves the public KNOWLEDGE_TOOLS surface.
 */

import { reachView } from "../../core/sources/reach-view.ts";
import { privateWithheld, withPrivateShown } from "../../core/store/caller-reach.ts";
import { gatedOwnerScopeView } from "../../core/sources/owner-scope-view.ts";
import { recordRefs } from "../../core/brain/log-events-at-reach.ts";
import { deliveryView } from "./reach-events.ts";
import { openRules } from "../../core/rules/index.ts";
import { MCPError } from "../protocol.ts";
import { INVALID_PARAMS } from "../../core/serving/index.ts";
import { contextReach } from "../tool-contract.ts";
import type { ServerContext } from "../tool-contract.ts";
import { coerceStr, unknownOperationError } from "../coerce.ts";

// ----- brain_claims (Belief lifecycle suite, A3) -----------------------------

export function renderClaimNode(
  delivery: ReturnType<typeof deliveryView>,
  n: ClaimNode,
): Record<string, unknown> {
  return {
    id: n.id,
    path: n.path,
    topic: n.topic,
    // The principle is the record's own stored text (delivery-trust,
    // lane A): shaped through the request's delivery binding at the
    // claim's own page - the same text brain_query fences inside the
    // preference payloads - so the graph view is not the unfenced copy.
    principle: delivery.shape(n.principle, n.path),
    valid_from: n.valid_from,
    valid_until: n.valid_until,
    superseded_by: n.superseded_by,
    contradicts: n.contradicts,
    provenance: n.provenance,
    tombstoned: n.tombstoned,
  };
}

export const CLAIMS_DATE_ONLY_RE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * The read of the store's memory pages the claim graph builds from, every
 * signal state included (`ClaimGraphStorePages`).
 */
export async function openClaimGraphStorePages(): Promise<ClaimGraphStorePages> {
  const { storeRecordPages } = await openRules().pages();
  return (vault) => storeRecordPages(vault, { signalStates: "all" });
}

/** Load the persisted claim graph, or build a fresh in-memory one. */
function resolveGraphWith(
  reads: Pick<ClaimsClaimGraphGroup, "buildClaimGraph" | "loadClaimGraph">,
  vault: string,
  storePages: ClaimGraphStorePages,
): ClaimGraph {
  return reads.loadClaimGraph(vault) ?? reads.buildClaimGraph(vault, { storePages });
}

/**
 * Claim-graph query surface: current truth (default), truth at an
 * instant, history, what replaced X, what contests X, or rebuild.
 */
export async function toolBrainClaims(
  ctx: ServerContext,
  args: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  const {
    allClaims,
    buildClaimGraph,
    currentTruth,
    loadClaimGraph,
    rebuildClaimGraph,
    truthAt,
    whatContests,
    whatReplaced,
  } = await (await import("../../core/claims/index.ts")).openClaims().groups("claimGraph");
  const claimGraphStorePages = await openClaimGraphStorePages();
  const operation = coerceStr(args, "operation", false) ?? "current";
  // A claim row carries the artifact's id, its vault-relative path, its
  // topic AND its full principle text - the sharpest counter-example in
  // recon C6 to the "this bucket is metadata" label. Every row-returning
  // operation is filtered, and so is the rebuild count: a count the
  // caller cannot decompose still says how many claims exist.
  // At the caller's reach a row is asked over every record it names: its
  // page, its id under the pref- and ret- spellings, and the records that
  // superseded or contest it.
  const owner = gatedOwnerScopeView(
    ctx.vault,
    ctx.agentName,
    defaultConfigPath(),
    OWNER_SCOPE_DELIVERY_POLICY,
  );
  const reach = reachView(ctx.vault, contextReach(ctx));
  // The delivery binding (delivery-trust, lane A): one reach resolution
  // and one frontmatter cache for every principle this tool returns.
  const delivery = deliveryView(ctx);
  const shown = (n: ClaimNode): boolean =>
    owner.row(n.path, n.id) &&
    reach.row(
      n.path,
      ...recordRefs(n.id),
      ...recordRefs(n.superseded_by ?? undefined),
      ...n.contradicts.flatMap((id) => recordRefs(id)),
    );
  const visible = (rows: ReadonlyArray<ClaimNode>): ReadonlyArray<ClaimNode> => rows.filter(shown);
  // Below local reach the caller's own projection, filtered before its
  // node cap (change `lane-reach-residuals`, design R13): the stored one
  // caps every partition's claims first, so a reader of few of them could
  // be answered none and `truncated: true`.
  const graph = (): ClaimGraph =>
    privateWithheld()
      ? buildClaimGraph(ctx.vault, { keep: shown, storePages: claimGraphStorePages })
      : resolveGraphWith({ buildClaimGraph, loadClaimGraph }, ctx.vault, claimGraphStorePages);
  switch (operation) {
    case "rebuild": {
      // The stored projection serves every later caller, a local one
      // included: it is built from every partition whatever the scope.
      // The answer is the caller's own build, so its count and its
      // `truncated` describe only what this caller may see.
      const rebuilt = withPrivateShown(() =>
        rebuildClaimGraph(ctx.vault, { storePages: claimGraphStorePages }),
      );
      const answered = privateWithheld() ? graph() : rebuilt;
      return {
        operation,
        rebuilt: true,
        node_count: visible(allClaims(answered)).length,
        truncated: answered.truncated,
      };
    }
    case "replaced": {
      const id = coerceStr(args, "id", true)!;
      const tip = whatReplaced(graph(), id);
      return {
        operation,
        id,
        tip: tip !== null && shown(tip) ? renderClaimNode(delivery, tip) : null,
      };
    }
    case "contests": {
      const id = coerceStr(args, "id", true)!;
      const rows = visible(whatContests(graph(), id));
      return { operation, id, claims: rows.map((n) => renderClaimNode(delivery, n)) };
    }
    case "at": {
      const at = coerceStr(args, "at", true)!;
      const iso = CLAIMS_DATE_ONLY_RE.test(at) ? `${at}T00:00:00Z` : at;
      const probe = Date.parse(iso);
      if (Number.isNaN(probe)) {
        throw new MCPError(
          INVALID_PARAMS,
          `brain_claims: 'at' must be an ISO instant or YYYY-MM-DD date; got ${at}`,
        );
      }
      const rows = visible(truthAt(graph(), probe));
      return {
        operation,
        at,
        count: rows.length,
        claims: rows.map((n) => renderClaimNode(delivery, n)),
      };
    }
    case "history": {
      const rows = visible(allClaims(graph()));
      return {
        operation,
        count: rows.length,
        claims: rows.map((n) => renderClaimNode(delivery, n)),
      };
    }
    case "current": {
      const rows = visible(currentTruth(graph()));
      return {
        operation,
        count: rows.length,
        claims: rows.map((n) => renderClaimNode(delivery, n)),
      };
    }
    default:
      throw unknownOperationError(
        "brain_claims: 'operation' must be one of current, at, history, replaced, contests, rebuild",
      );
  }
}

// ----- brain_truth (Entity Truth & Self-Improving Dream Suite) ---------------
