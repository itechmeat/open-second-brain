/**
 * Shared MCP tool contract types. Extracted from `./tools.ts` so that
 * leaf tool modules (and `./capabilities.ts`) depend only on this pure
 * leaf for the handler / definition shape, instead of importing back
 * from the `tools.ts` aggregator that assembles them — which formed one
 * large import cycle spanning the whole `src/mcp` tool surface.
 *
 * `ToolScope` and the capability-report shapes live here rather than in
 * `./capabilities.ts` because `ServerContext.capabilityReport` references
 * `ToolCapabilityReport`, and `./capabilities.ts` in turn needs
 * `ToolDefinition`; keeping the report types below both preserves a
 * single downward dependency direction.
 */

import type { PolicySettingReadsGroup } from "../core/brain/policy/index.ts";
import { resolvedTransportReach, type TransportReach } from "../core/paths/index.ts";
import type { RequestIdentity, ToolScope } from "../core/serving/index.ts";
import type { OutputSchema } from "./output-contract.ts";
import type { ArtifactStore } from "./artifact-store.ts";
import type { ProgressSink } from "../core/answers/progress.ts";
import type { ToolCeilingKind } from "../core/runtime/index.ts";
import type { HarnessId } from "../core/paths/index.ts";
import type { OwnerProtection } from "../core/paths/index.ts";
import type { ReindexStartInput } from "../core/search/index.ts";
import type { RuleCallerPort } from "../core/rules/index.ts";

export interface ToolCapabilityEntry {
  readonly name: string;
  readonly reason: string;
}

/**
 * What the running server can say about the per-workspace tool limit of
 * the host that launched it.
 *
 * Present on every report, including - especially - when the answer is
 * "nobody has established one". A host that caps a workspace at forty
 * tools and is handed a hundred and ten drops the excess in silence, so
 * a report that omitted the ceiling when it did not know one would be
 * indistinguishable from a host with no limit at all. `kind` never
 * collapses `unknown` into `unbounded`, and `reason` carries the written
 * explanation the `RUNTIME_FACTS` row owes for saying nothing.
 */
export interface HostCeilingReport {
  /** The install target that launched this server; `null` when unnamed. */
  readonly target: string | null;
  readonly kind: ToolCeilingKind;
  /** The published limit; `null` unless `kind` is `declared`. */
  readonly max_tools: number | null;
  /** Where the limit (or its absence) is published; `null` when unknown. */
  readonly source: string | null;
  /** Why there is no answer; `null` unless `kind` is `unknown`. */
  readonly reason: string | null;
  /** Advertised tools against `max_tools`; `null` when there is no number. */
  readonly within_ceiling: boolean | null;
}

export interface ToolCapabilityReport {
  readonly scope: ToolScope;
  readonly server_name: string;
  readonly static_tool_count: number;
  readonly available_tool_count: number;
  /**
   * The tools a host actually LISTS: `available_tool_count` minus the
   * ones marked `hidden`, which `tools/list` filters out. Under the
   * `catalog` surface it is eight whatever the tool table's size - the
   * capability diagnostic, the six always-loaded Brain tools and
   * `tool_hydrate` - and it is this number the host's ceiling applies
   * to. Stated as the relation rather than as the gap, which was a
   * figure that went stale on the next tool added and twice had.
   *
   * Eight is the NO-WINDOW count. `evaluateToolCapabilities` applies
   * the runtime capability window before counting, so a window that
   * withholds one of those eight lowers this number with it - the only
   * exception being the capability diagnostic, which no window
   * withholds.
   */
  readonly advertised_tool_count: number;
  readonly host_ceiling: HostCeilingReport;
  readonly available: ToolCapabilityEntry[];
  readonly withheld: ToolCapabilityEntry[];
  /** How to reach a withheld tool, where the window says it and withholds one. */
  readonly withheld_remedy?: string;
}

/**
 * The launch-time facts the scoped standing rules resolve their scope
 * from (`src/core/brain/scope-identity.ts`), fixed per server process.
 *
 * Both are owned by whoever STARTED the process - the working directory
 * it was started in and the `--harness` (or `--host-target`) its packaged
 * registration names - and neither can be named by a caller: no tool
 * takes a harness or a workspace argument, and
 * `tests/core/architecture/harness-identity-census.test.ts` keeps it so.
 */
export interface RuleScopeSources {
  /** The process working directory captured at launch; `null` when none was given. */
  readonly workspaceDir: string | null;
  /** `--harness`, else `--host-target`, else `null`. */
  readonly harness: HarnessId | null;
}

/**
 * The per-request identity a transport resolved from a credential
 * (write-side-trust, Task 7). The HTTP transport mints it from the
 * presented bearer token or shared key; stdio and the CLI bridge pass
 * none and keep the config-derived identity. Declared with the transport
 * contract below both entry units (`core/serving/transport-contract.ts`);
 * the context carries it and every writer tool reads it off the context
 * under this name.
 */
export type { RequestIdentity };

/**
 * Why the vault a context serves cannot be reached, when it cannot: a
 * switched machine whose vault folder is gone or cannot be examined
 * (design D14). Absent when the vault is there to read, and absent on a
 * server with no vault at all - there the vault was never configured, so
 * there are no operator rules to have missed.
 */
export interface VaultUnreachable {
  /** The vault that could not be reached. */
  readonly vault: string;
  /** The reason, in words: what the look at the vault failed with. */
  readonly reason: string;
}

/**
 * The vault this context serves is configured, and its folder is not
 * there: an unmounted disk, a renamed folder. The brain is not a fresh
 * installation - the machine names a vault it cannot reach - and every
 * surface that would answer "there is nothing here yet" says so instead,
 * before any advice to initialise a new brain.
 */
export interface VaultMissing {
  /** The configured vault, whose folder is not there. */
  readonly vault: string;
  /** The notice, in words. */
  readonly notice: string;
}

export interface ServerContext {
  /**
   * The vault this server serves. On a server with no vault (design D14)
   * reading it throws the uniform "this tool needs a vault" refusal, so a
   * vault-adapter tool refuses at its first use of the vault and every
   * other tool never notices. Read {@link contextVault} where no vault is
   * an answer rather than a refusal.
   */
  readonly vault: string;
  /**
   * The vault, or `null` when the server runs with none. Set by the live
   * server; absent on a hand-built context, whose `vault` is then the
   * answer.
   */
  readonly vaultOrNull?: string | null;
  /**
   * Why the vault this context serves cannot be reached, when it cannot
   * (see {@link VaultUnreachable}). A surface that answers about the
   * operator's rules says so - naming the reason - instead of reporting
   * no rules, which reads as "the operator wrote none".
   */
  readonly vaultUnreachable?: VaultUnreachable;
  /**
   * The configured vault's folder is not there, on a machine that has not
   * switched (see {@link VaultMissing}). The surfaces that report what
   * they could not read lead with it, and every refusal names the missing
   * folder before any advice to initialise a new brain.
   */
  readonly vaultMissing?: VaultMissing;
  readonly configPath: string | null;
  readonly repoRoot: string | null;
  /**
   * Owner protection for the custody reads tool responses make (the
   * vault path reference, secret listing), supplied by the entry that
   * builds this context.
   */
  readonly protectToOwner: OwnerProtection;
  readonly capabilityReport?: ToolCapabilityReport;
  /**
   * Per-process preview-artifact store (v0.18.0). Present on the live MCP
   * server context; `brain_artifact_get` reads parked tool-result payloads
   * back through it. Optional so manually-built contexts stay valid.
   */
  readonly artifactStore?: ArtifactStore;
  /**
   * How far the caller of this process had to reach to get here, minted
   * by the transport that accepted the request (see
   * `src/core/paths/transport-reach.ts`).
   *
   * Optional on the TYPE and mandatory in EFFECT: read it through
   * {@link contextReach}, never directly. A context assembled by hand -
   * an embedded caller, a test - established nothing about who is asking,
   * and {@link contextReach} answers that with the narrowest reach rather
   * than the widest. The field is optional so those contexts stay valid;
   * the reader is what makes the omission fail closed instead of silently
   * granting local access.
   */
  readonly reach?: TransportReach;
  /**
   * Resolved agent identity for this server process
   * (context-integrity-gates, Unit A), from `resolveAgentName`.
   *
   * It exists because `brain_context` — the documented session-bootstrap
   * surface — takes NO arguments at all (`{properties:{},
   * additionalProperties:false}`), so it has no other way to learn who
   * is asking. It is the fallback scope for the GATED preference-backed
   * surfaces only: those cannot narrow anything unless the operator has
   * set `integrity.owner_scope_delivery` to `fail`. The ungated
   * search-backed surfaces deliberately do NOT fall back to it, because
   * defaulting a scope there would narrow every search in every vault.
   *
   * Optional so a manually-built context stays valid and unscoped.
   */
  readonly agentName?: string;
  /**
   * The credential-minted identity of the ONE request this context was
   * built for (write-side-trust, Task 7), when the transport resolved
   * one. `undefined` for stdio, the CLI bridge and every hand-built
   * context: there, `agentName`'s config resolution is the caller's
   * identity and nothing about the request contradicts it.
   *
   * A property of the per-request context, never of the server: one
   * MCPServer serves concurrent HTTP requests, and this is what makes a
   * token's write-side decisions - the permission subjects, the
   * owner-write gate, the agent a signal or preference is stamped under
   * - answer for the token's agent instead of the process config's.
   */
  readonly requestIdentity?: RequestIdentity;
  /**
   * Where the scoped standing rules look for their scope. Optional so a
   * manually-built context stays valid; absent resolves no project and
   * no harness, so a hand-built context matches no scoped file.
   */
  readonly ruleScope?: RuleScopeSources;
  /** The folder the caller works in; `null` or absent where the transport cannot tell. */
  readonly callerFolder?: string | null;
}

/**
 * The dispatch class of one tool: does any operation it can run mutate
 * durable vault state?
 *
 * Distinct from `ToolCeilingKind` (`src/core/runtime/host-facts.ts`),
 * which classifies a HOST's published tool ceiling - same member name,
 * unrelated fact.
 *
 * The rule is write-mode-dominant: a tool that CAN write is `write`,
 * decided per operation family at registration, never per arguments at
 * dispatch - no args parsing ever re-classifies a call. A dual-capability
 * tool (`brain_watchdog` remediate, `brain_lifecycle` apply,
 * `brain_dream`, `brain_receipts` fold) is `write` because of its write
 * half. Fail-soft observability appends (metrics ledger samples, opt-in
 * context receipts, route-latency records) do NOT make a tool `write`:
 * the stdio transport runs reads concurrently and accepts losing a
 * fail-open telemetry append under `ELOCKED` rather than serializing the
 * read path (see `src/core/serving/stdio.ts`).
 *
 * The field itself never reaches the wire: the `tools/list` projection
 * ({@link wireTool}) picks its advertised fields explicitly, and
 * `tests/mcp/mcp.test.ts` pins that exact key set. A host reads it as
 * `annotations.readOnlyHint`, which is `true` exactly for `read`.
 */
export const TOOL_KIND = Object.freeze({
  /** Every operation the tool runs is a read or fail-soft telemetry. */
  read: "read",
  /** At least one operation the tool can run mutates durable state. */
  write: "write",
} as const);

/** Closed union over {@link TOOL_KIND}. */
export type ToolKind = (typeof TOOL_KIND)[keyof typeof TOOL_KIND];

export interface ToolDefinition {
  readonly name: string;
  readonly description: string;
  readonly inputSchema: Record<string, unknown>;
  readonly outputSchema?: OutputSchema;
  /**
   * The dispatch class of this tool ({@link TOOL_KIND}): `read` when
   * every operation it can run is a read or fail-soft telemetry,
   * `write` when any operation can mutate durable vault state -
   * write-mode-dominant, decided here at registration and never from
   * arguments at dispatch. Required so the partition is stated where the
   * tool is defined; the stdio transport treats an absent value as
   * `write` (fail-closed) so a hand-built definition that casts the
   * field away can only ever lose serialization, never safety. The
   * `tools/list` payload carries it only as the read-only mark
   * ({@link ToolAnnotations}).
   */
  readonly kind: ToolKind;
  /**
   * Whether a form of this writing tool can delete or replace content that
   * the product does not keep readable. Stated in the tool's registration
   * and carried here by the composition; absent on a reading tool.
   */
  readonly replaces?: boolean;
  /**
   * Set by the registration of a tool that can start a program outside the
   * product: an agent, a resolver or a command the owner declared, the
   * commands of a host, `codegraph`, `git`. A process of the product itself
   * does not count, nor does an endpoint the owner configured, nor a tool
   * of the system that packs, protects or watches the product's own files.
   */
  readonly startsPrograms?: true;
  /**
   * Optional MCP preview budget in characters (v0.18.0). When set and
   * the serialized result exceeds it, the JSON-RPC `tools/call` path
   * parks the full payload in the artifact store and returns a bounded
   * preview envelope in `content[0].text` instead, leaving
   * `structuredContent` intact. A tool with no budget is never truncated
   * - opt-in only. The CLI bridge ignores the budget entirely.
   */
  readonly previewBudget?: number;
  /**
   * When true the tool stays callable via `tools/call` but is omitted
   * from `tools/list` (token-diet): the `catalog` profile marks every
   * tool outside its first pass this way, so a host lists a handful and
   * hydrates the rest through `tool_hydrate`.
   */
  readonly hidden?: boolean;
  /**
   * The tool's implementation.
   *
   * The third parameter is per-REQUEST, which is exactly why it is a
   * parameter and not a `ServerContext` field: the context is built once
   * per server (`MCPServer.context`), while a progress token belongs to
   * the single `tools/call` that carried it.
   *
   * It is optional in the type, and TypeScript lets a function of fewer
   * parameters satisfy a type declaring more, so none of the registered
   * tools needed editing to gain it - a handler that cannot report
   * progress simply keeps its two-parameter signature. `undefined` means
   * the client asked for no progress, or the transport could not carry
   * it; in both cases the handler behaves exactly as it did before,
   * because `onProgress` is the same optional-observer idiom the core
   * options interfaces already use.
   */
  readonly handler: (
    ctx: ServerContext,
    args: Record<string, unknown>,
    onProgress?: ProgressSink,
  ) => Promise<unknown> | unknown;
}

/**
 * What `tools/list` tells a host about a tool before it is called. The
 * marks are hints and the same for every caller: no check of rights reads
 * them. `idempotentHint` is not sent, so the protocol's default holds.
 */
export interface ToolAnnotations {
  /** The tool changes no content of the brain; its own record of a call does not count. */
  readonly readOnlyHint: boolean;
  /** Writing tools only: a form of the tool can delete or replace content. */
  readonly destructiveHint?: boolean;
  /** The tool can start a program outside the product. */
  readonly openWorldHint: boolean;
}

/** The marks of a tool. A writing tool that states nothing counts as replacing. */
function toolAnnotations(tool: ToolDefinition): ToolAnnotations {
  const reads = tool.kind === TOOL_KIND.read;
  return {
    readOnlyHint: reads,
    ...(reads ? {} : { destructiveHint: tool.replaces !== false }),
    openWorldHint: tool.startsPrograms === true,
  };
}

/** One tool as `tools/list` sends it. */
export interface WireTool {
  readonly name: string;
  readonly description: string;
  readonly inputSchema: Record<string, unknown>;
  readonly outputSchema?: OutputSchema;
  readonly annotations: ToolAnnotations;
}

/**
 * The one projection of a tool to the wire: the server's list and the
 * scripts that record and measure it all send these fields, in this order.
 * The registry metadata (`kind`, `replaces`, `startsPrograms`,
 * `previewBudget`, `hidden`, `handler`) stays behind.
 */
export function wireTool(tool: ToolDefinition): WireTool {
  return {
    name: tool.name,
    description: tool.description,
    inputSchema: tool.inputSchema,
    ...(tool.outputSchema === undefined ? {} : { outputSchema: tool.outputSchema }),
    annotations: toolAnnotations(tool),
  };
}

/**
 * The reach a handler must answer at, resolved fail-closed.
 *
 * A context carrying no minted reach is not a context that proved local
 * access; it is one where nobody established anything, and an
 * unestablished trust level is not the absence of a boundary. Same
 * convention `entityStatusInScope` follows for a status outside its
 * vocabulary, and `owner-scope-view.ts` for an unresolved owner.
 */
export function contextReach(ctx: ServerContext): TransportReach {
  return resolvedTransportReach(ctx.reach);
}

/**
 * The vault a context serves, or `null` when it serves none: for the tools
 * that answer without a vault (`second_brain_status`), which must not trip
 * the refusal reading `ctx.vault` raises there.
 */
export function contextVault(ctx: ServerContext): string | null {
  return ctx.vaultOrNull !== undefined ? ctx.vaultOrNull : ctx.vault;
}

/**
 * Stable error code of the refusal a vault-adapter tool gives on a server
 * with no vault: the vault adapter's own code, one definition for both.
 */
export { VAULT_ADAPTER_REQUIRED_CODE as VAULT_REQUIRED_CODE } from "../core/paths/index.ts";

/** The refusal message of `tool` on a server with no vault. */
export function vaultRequiredToolMessage(tool: string | undefined): string {
  const subject = tool === undefined ? "this request" : `\`${tool}\``;
  return (
    `${subject} needs a vault, and this Open Second Brain server runs without one; ` +
    "configure a vault (`o2b init --vault <path>`, or `vault:` in the machine config) " +
    "and restart the server. The brain store tools work without a vault."
  );
}

/**
 * The reindex-start input of a search a tool of this server runs
 * (`ReindexStartInput`): the background build a search that finds no
 * index starts. Each member loads the module that implements it when
 * it is first called, so a search that never reaches the background
 * build loads none of them.
 */
export function reindexStartInput(): ReindexStartInput {
  return {
    startReindex: async (vault, configPath, dbPath, errors) => {
      const { openMaintenance } = await import("../core/maintenance/index.ts");
      const { startSelfHealReindex } = await openMaintenance().current();
      const { isWriterLockHeld } = await (
        await import("../core/search/index.ts")
      )
        .openSearch()
        .maintenance();
      startSelfHealReindex(vault, configPath, dbPath, errors, { isWriterLockHeld });
    },
    defaultConfigPath: async () => {
      const { defaultConfigPath } = await import("../core/config.ts");
      return defaultConfigPath();
    },
    resolveChildConfig: async (request) => {
      const { resolveSearchConfig } = await (
        await import("../core/search/index.ts")
      )
        .openSearch()
        .config();
      return resolveSearchConfig({
        vault: request.vault,
        configPath: request.configPath,
        protectToOwner: request.protectToOwner,
        platformDirsEnv: request.platformDirsEnv,
        searchOperations: request.searchOperations,
      });
    },
    spawnFreshen: async (args) => {
      const { openMaintenance } = await import("../core/maintenance/index.ts");
      const { spawnFreshenChild } = await openMaintenance().programs();
      spawnFreshenChild(args);
    },
  };
}

/**
 * The policy operations and the claims operations a tool of this server hands to the
 * rule writers: the policy door with its handle groups and, through
 * `./rule-claims-operations.ts`, the claims door both load at the demand
 * point, never at the load of this contract module.
 *
 * The handle is not closed, on purpose: the members of the port are
 * guarded by it and would refuse every call after a close, and they take
 * their vault and configuration path as arguments, so they never fill
 * the handle's run memo, the one thing a close releases.
 */
export async function openRulePolicy(): Promise<RuleCallerPort> {
  const { openPolicy } = await import("../core/brain/policy/index.ts");
  const { ruleClaimsOperations } = await import("./rule-claims-operations.ts");
  const handle = openPolicy({ vault: null, configPath: "unused" });
  return { ...(await handle.rulePolicy()), ...(await ruleClaimsOperations()) };
}

/**
 * The setting reads of `core/brain/policy` for a tool that answers from the
 * vault and configuration path of its own call; the group loads no settings
 * writer. Each call opens its own handle, so no answer is kept for the next.
 */
export async function openSettingReads(): Promise<PolicySettingReadsGroup> {
  const { openPolicy } = await import("../core/brain/policy/index.ts");
  return openPolicy({ vault: null, configPath: "unused" }).settingReads();
}
