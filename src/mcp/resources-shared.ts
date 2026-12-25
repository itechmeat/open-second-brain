import { OWNER_SCOPE_DELIVERY_POLICY } from "./owner-scope-refusal.ts";
import { defaultConfigPath } from "../core/config.ts";
/**
 * The request plumbing every `o2b://` resource reader shares (task
 * 3.19): the visibility view and the delivery binding built once per
 * read, the URI parser and the not-found error, the markdown reader and
 * the markdown MIME type. Split from `resources.ts`.
 */

import { isUlid } from "../core/store-engine/index.ts";
import { readFileSync } from "node:fs";
import { gatedOwnerScopeView } from "../core/sources/owner-scope-view.ts";
import { everyArtifactRefView, type ArtifactRefView } from "../core/brain/artifact-ref-view.ts";
import { reachView } from "../core/sources/reach-view.ts";
import { resolvedTransportReach, type TransportReach } from "../core/paths/index.ts";
import { deliveryView, type RecordDelivery, recordDelivery } from "./brain/reach-events.ts";
import type { ServerContext } from "./tool-contract.ts";
import { restrictToOwner } from "../core/runtime/index.ts";
import { MCPError } from "./protocol.ts";
import { INTERNAL_ERROR, INVALID_PARAMS } from "../core/serving/index.ts";
import { spellingsOf } from "../core/short-name.ts";
import { requirePolicyOperations } from "../core/paths/index.ts";
import type { BacklinkIndexPort } from "../core/brain/link-graph/index.ts";

/**
 * Every scheme a resource URI is read under, the current first: a URI a
 * host or another program kept from a released version (`short-name.ts`)
 * keeps reading the same resource.
 */
const RESOURCE_SCHEMES: ReadonlyArray<string> = spellingsOf("resourceScheme");

export interface ResourceContext {
  /** The policy operations the resource readers take from their caller. */
  readonly policy: import("../core/rules/index.ts").RuleCallerPort &
    Partial<
      BacklinkIndexPort &
        import("../core/upkeep/index.ts").MaintenanceCollectPolicy &
        import("../core/search/index.ts").RecordReads
    >;
  readonly vault: string;
  /**
   * The identity this server resolved for the caller, threaded from
   * `MCPServer.agentName` exactly as `ServerContext.agentName` is
   * threaded into every tool.
   *
   * `resources/read` carries no arguments beyond the URI, so - like
   * `brain_context` - this surface cannot be TOLD which owner is asking
   * and the server identity is the only scope available. Absent means
   * exactly what it means for a tool: `resolveOwnerScopeDelivery` reads
   * no requested scope, `enforcedScope` is `null`, and nothing is
   * filtered - the same behaviour, from the same resolver, so the two
   * surfaces cannot disagree about what an unidentified caller sees.
   */
  readonly agentName?: string | undefined;
  /**
   * How far the caller of this read reached, minted by the transport
   * (`src/core/paths/transport-reach.ts`) and threaded from
   * `MCPServer.reach` exactly as {@link ResourceContext.agentName} is
   * threaded from `MCPServer.agentName`.
   *
   * Optional on the TYPE and mandatory in EFFECT, on the same terms
   * `ServerContext.reach` is: absent means no transport established
   * anything, which resolves to the narrowest rather than the widest.
   */
  readonly reach?: TransportReach;
  /** The machine config the server runs under (the store, the device). */
  readonly configPath?: string | null;
  /**
   * The request came with a token that may only read: a digest is rendered
   * in memory for it, and its file is neither made nor brought up to date.
   */
  readonly readOnly?: boolean;
}

export interface ResourceDescriptor {
  readonly uri: string;
  readonly name: string;
  readonly description: string;
  readonly mimeType: string;
}

export interface ResourceTemplateDescriptor {
  readonly uriTemplate: string;
  readonly name: string;
  readonly description: string;
  readonly mimeType: string;
}

export interface ResourceContent {
  readonly uri: string;
  readonly mimeType: string;
  readonly text: string;
}

export const MIME_MARKDOWN = "text/markdown";

export function requestView(ctx: ResourceContext): RequestView {
  const owner = gatedOwnerScopeView(
    ctx.vault,
    ctx.agentName,
    defaultConfigPath(),
    OWNER_SCOPE_DELIVERY_POLICY,
  );
  const reach = reachView(ctx.vault, resolvedTransportReach(ctx.reach));
  return Object.freeze({
    ownerScope: owner.scope,
    reach: reach.reach,
    refs: everyArtifactRefView(owner, reach),
  });
}

/**
 * The two rules this request is answered under.
 *
 * `refs` is the ANDed decision every reference-shaped filter asks.
 * `ownerScope` is separate because two readers push ownership into their
 * SELECTION rather than filtering afterwards - `queryByRuleTopic` and
 * `buildBacklinkIndex` both take a scope - and that argument is the owner
 * rule's alone. The reserved-token rule has no selection-side form; it is
 * asked over the rows those selections return.
 */
export interface RequestView {
  readonly ownerScope: string | null;
  readonly reach: TransportReach;
  readonly refs: ArtifactRefView;
}

/**
 * The delivery binding for one resource read (delivery-trust, lane A):
 * the same binding every report-shaped tool shares, bound to the request
 * the resource view already resolved. At local reach `shape` is the
 * identity and no probe runs - the operator's own readers keep the
 * pre-wave bytes; at remote reach the markdown of the readers that
 * deliver stored-record text is fenced through the K1 shaper, the
 * fence's origin naming the governing page's derived provenance. One
 * binding per read: `readResource` dispatches to exactly one reader, so
 * one frontmatter cache serves the whole request.
 */
export function deliveryFor(
  ctx: ResourceContext,
  view: RequestView,
): ReturnType<typeof deliveryView> {
  return deliveryView(readerContext(ctx, view));
}

/** The same binding for a read that serves the fields of a rule or a signal. */
export function recordDeliveryFor(
  ctx: ResourceContext,
  view: RequestView,
): Promise<RecordDelivery> {
  return recordDelivery(readerContext(ctx, view), view.refs, ctx.vault);
}

/** A resource read as the request the delivery bindings of the tools take. */
function readerContext(ctx: ResourceContext, view: RequestView): ServerContext {
  return {
    vault: ctx.vault,
    configPath: ctx.configPath ?? null,
    repoRoot: null,
    reach: view.reach,
    protectToOwner: restrictToOwner,
    ...(ctx.agentName === undefined ? {} : { agentName: ctx.agentName }),
  };
}

// ----- URI parsing ---------------------------------------------------------

export type Parsed =
  | { readonly kind: "active" }
  | { readonly kind: "lessons" }
  | { readonly kind: "digestLatest" }
  | { readonly kind: "status" }
  | { readonly kind: "preference"; readonly id: string }
  | { readonly kind: "ruleTopic"; readonly slug: string; readonly alias: boolean }
  | { readonly kind: "topic"; readonly id: string }
  | { readonly kind: "log"; readonly date: string }
  | { readonly kind: "backlinks"; readonly id: string };

export function parseUri(uri: string): Parsed {
  const scheme =
    typeof uri === "string" ? RESOURCE_SCHEMES.find((s) => uri.startsWith(s)) : undefined;
  if (scheme === undefined) {
    throw new MCPError(INVALID_PARAMS, `unsupported resource uri: ${uri}`);
  }
  const remainder = uri.slice(scheme.length);
  // Resources have at most one slash for the templated variants
  // (`preference/foo`). We don't accept deeper paths.
  const parts = remainder.split("/");
  const head = parts[0] ?? "";
  if (head === "preferences" && parts[1] === "active" && parts.length === 2) {
    return { kind: "active" };
  }
  if (head === "lessons" && parts.length === 1) {
    return { kind: "lessons" };
  }
  if (head === "digest" && parts[1] === "latest" && parts.length === 2) {
    return { kind: "digestLatest" };
  }
  if (head === "status" && parts.length === 1) {
    return { kind: "status" };
  }
  if (head === "preference" && parts.length === 2) {
    return { kind: "preference", id: parts[1]! };
  }
  if (head === "rule-topic" && parts.length === 2) {
    return { kind: "ruleTopic", slug: parts[1]!, alias: false };
  }
  if (head === "topic" && parts.length === 2) {
    // A topic id is a ULID; anything else is a rule-topic slug through the
    // old name, kept as an alias for one minor version (design D8).
    return isUlid(parts[1]!)
      ? { kind: "topic", id: parts[1]! }
      : { kind: "ruleTopic", slug: parts[1]!, alias: true };
  }
  if (head === "log" && parts.length === 2) {
    return { kind: "log", date: parts[1]! };
  }
  if (head === "backlinks" && parts.length === 2) {
    return { kind: "backlinks", id: parts[1]! };
  }
  throw new MCPError(INVALID_PARAMS, `unsupported resource uri: ${uri}`);
}

/**
 * The backlink operations of the context, refused by name when the caller
 * of the read did not add them.
 */
export function requireBacklinkIndex(ctx: ResourceContext, consumer: string): BacklinkIndexPort {
  const { buildBacklinkIndex, storePagesIn } = ctx.policy;
  const port = { buildBacklinkIndex, storePagesIn };
  requirePolicyOperations(port, ["buildBacklinkIndex", "storePagesIn"], consumer);
  return port as BacklinkIndexPort;
}

// ----- Readers -------------------------------------------------------------

export function readMarkdown(uri: string, path: string): ResourceContent {
  const text = readFileSync(path, "utf8");
  return { uri, mimeType: MIME_MARKDOWN, text };
}
