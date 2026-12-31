/**
 * MCP server: JSON-RPC 2.0 dispatcher exposing the five Open Second Brain
 * tools over the `2025-06-18` MCP protocol. Mirrors the Python `MCPServer`
 * class, including handshake instructions and error semantics.
 */

import { RUNNING_PROCESS } from "../core/runtime/index.ts";
import type {
  JsonRpcErrorData,
  JsonRpcRequest,
  JsonRpcResponse,
  McpAssembly,
  RuntimeCapabilityWindow,
  ToolScope,
  TransportRuntime,
} from "../core/serving/index.ts";
import { ConfigReadError } from "../core/paths/index.ts";
import {
  deviceConfigSecretData,
  discoverConfig,
  installNamedSecretResolver,
  resolveAgentName,
  resolveMcpRouteMetricsEnabled,
  machinePlace,
  promptMemoryDeferred,
} from "../core/config.ts";
import { restrictToOwner } from "../core/runtime/index.ts";
import {
  openDream,
  type DreamDayCheckResult,
  type DreamDayLook,
  type DreamDayLookGroup,
} from "../core/dream/index.ts";
import type { ConfigDiscovery } from "../core/types.ts";
import { emitMcpRouteLatency, type McpRouteStatus } from "../core/audit/mcp-route-metrics.ts";
import { createRouteScope } from "../core/answers/route-scope.ts";
import { assertKnownArguments, withCallGuidance } from "./argument-guard.ts";
import { VaultFrozenError } from "../core/store/freeze-gate.ts";
import {
  MigrationInProgressError,
  type MigrationRefusalRecorder,
  recordMigrationRefusals,
  StoppedAfterWriteError,
} from "../core/migration-gate.ts";
import {
  migrationInProgressRefusal,
  UNRESOLVED_AGENT,
  vaultFrozenRefusal,
} from "./frozen-refusal.ts";
import { rememberPackagePaths, StaleServerGuard } from "./stale-server.ts";
import { assertNoCallerSuppliedReach } from "./reach-refusal.ts";
import { withPrivateWithheld } from "../core/store/caller-reach.ts";
import { configuredVaultMissing, servedVault, type ServedVault } from "../core/store/store-only.ts";
import { buildInstructions, childInstructions } from "./instructions.ts";
import { MCPError, PROTOCOL_VERSION, SERVER_NAME, SERVER_VERSION } from "./protocol.ts";
import {
  INTERNAL_ERROR,
  INVALID_PARAMS,
  INVALID_REQUEST,
  JSONRPC_VERSION,
  METHOD_NOT_FOUND,
} from "../core/serving/index.ts";
import type { MCPErrorData } from "./protocol.ts";
import type { JsonRpcErrorCode, JsonRpcNotification } from "../core/serving/index.ts";
import {
  codeForError,
  errorDetailFor,
  isToolErrorCode,
  defaultCodeForRpc,
  TOOL_ERROR_META_KEY,
  TOOL_ERROR_CODE,
  toolErrorMeta,
  type ToolErrorCode,
  type ToolErrorDetail,
} from "./tool-error-codes.ts";
import {
  META_MEMBER,
  PROGRESS_META_KEY,
  progressRefusal,
  progressSink,
  readProgressToken,
  withProgressRefusal,
  type ProgressRefusal,
} from "./progress.ts";
import { PROGRESS_REASON, type ProgressSink } from "../core/answers/progress.ts";
import {
  listResources,
  listResourceTemplates,
  readResource,
  resourceReadsMergedLinks,
  resourceReadsBacklinks,
  resourceReadsRecords,
} from "./resources.ts";
import { evaluateToolSurface, findTool } from "./tools.ts";
import { buildHydrateTool, TOOL_HYDRATE_NAME } from "./hydrate-tool.ts";
import type { ServedSurface } from "./token-access.ts";
import {
  VAULT_REQUIRED_CODE,
  vaultRequiredToolMessage,
  type RuleScopeSources,
  type ServerContext,
  type ToolCapabilityReport,
  type ToolDefinition,
  type VaultMissing,
  openRulePolicy,
  wireTool,
} from "./tool-contract.ts";
import type { RequestIdentity } from "../core/serving/index.ts";
import { runAsReader, withConfigFile } from "../core/paths/index.ts";
import { noVaultRoot, startedForCheck } from "../core/runtime/index.ts";
import { assertOutputContract } from "./output-contract.ts";
import { ArtifactStore } from "./artifact-store.ts";
import { applyPreviewBudget } from "./preview-budget.ts";
import { pathsForCaller } from "./brain/device-path.ts";
import { vaultPurposeFor } from "./brain/context-active-tools.ts";
import { redactErrorForCaller } from "./error-redaction.ts";
import {
  resolveNamedSecret,
  resolvedSecretLiterals,
} from "../core/brain/secrets/secret-resolver.ts";
import type { InstallTargetId } from "../core/paths/index.ts";
import type { HarnessId } from "../core/paths/index.ts";
import { resolveHarnessScope } from "../core/brain/scope-identity.ts";
import {
  resolvedTransportReach,
  TRANSPORT_REACH,
  type TransportReach,
} from "../core/paths/index.ts";
import { openMaintenance } from "../core/maintenance/index.ts";

// Entry code wires the named-secret resolver into the configuration's
// port before any configuration use or launch resolution on this route.
installNamedSecretResolver({ resolveNamedSecret });

/** TTL after which a prior process's artifact run directory is pruned. */
const ARTIFACT_TTL_MS = 24 * 60 * 60 * 1000;

export interface MCPServerOptions {
  /** The vault served, or `null` for a server with no vault (design D14). */
  readonly vault: string | null;
  readonly configPath?: string | null;
  readonly repoRoot?: string | null;
}

export interface MCPServerRuntimeOptions {
  readonly serverName?: string;
  readonly scope?: ToolScope;
  readonly capabilityWindow?: RuntimeCapabilityWindow;
  /**
   * The runtime that launched this process, from `o2b mcp
   * --host-target` in a generated registration. Only the capability
   * report reads it, and only to name the host's published tool
   * ceiling; absent means the ceiling is reported as unchecked.
   */
  readonly hostTarget?: InstallTargetId;
  /**
   * The harness that launched this process, from `o2b mcp --harness` in a
   * packaged registration. Only the scoped standing rules read it, to pick
   * `Brain/standing-rules/harness/<id>.md`; absent falls back to
   * {@link hostTarget}, since every install target is a harness.
   */
  readonly harness?: HarnessId;
  /**
   * The working directory this process was launched in, captured once by
   * the CLI. The scoped standing rules resolve the project from the
   * nearest vault pointer above it; absent means no project.
   */
  readonly workspaceDir?: string;
  /**
   * The working folder the outdated-server guard judges the installed
   * version for (`stale-server.ts`); {@link workspaceDir} when absent. The
   * shell bridge `o2b tool-call` sets it to its shell's folder for every
   * tool, while only the tools it names as needing one also get that folder
   * as {@link workspaceDir} (change stale-session-after-update, design D7.3).
   */
  readonly guardWorkspaceDir?: string;
  /** See `TransportRuntime.callerFolderUnknown` (`src/core/serving/transport-contract.ts`). */
  readonly callerFolderUnknown?: true;
  /**
   * Run id grouping this process's preview artifacts under
   * `Brain/.artifacts/<run-id>/`. Defaults to a per-process id;
   * injectable so tests get a deterministic directory.
   */
  readonly artifactRunId?: string;
  /**
   * The check that refuses writes once the install or the machine's
   * layout changed under this server (`stale-server.ts`); injectable so
   * tests drive its clock and its look.
   */
  readonly staleGuard?: StaleServerGuard;
  /**
   * Whether the stale guard of this server keeps its mark of the pulse
   * board's count while it refuses (change stale-session-after-update,
   * design D7.5): set by `o2b mcp` for the servers it serves, never by the
   * short-lived server of `o2b tool-call`.
   */
  readonly keepsOutdatedMark?: boolean;
  /**
   * Started to read only (`o2b mcp --read-only`): every request and every
   * call of the shell bridge is served as one of a token that may only
   * read, whoever asks, and the server writes nothing by itself.
   */
  readonly readOnly?: boolean;
  /**
   * How this transport writes a frame nobody asked for.
   *
   * Supplied by stdio, which owns a duplex newline-delimited stream and
   * can interleave notifications with responses. NOT supplied by the
   * HTTP transport, which answers one request with one response and
   * closes it - and its absence is what makes a `tools/call` carrying a
   * progress token refuse by name there instead of accepting the token
   * and dropping the events.
   *
   * Synchronous, because the progress sink it feeds is: the long
   * operations that emit are synchronous functions and cannot await a
   * write inside their own loops.
   */
  readonly sendNotification?: (notification: JsonRpcNotification) => void;
  /**
   * The reach this transport establishes for every caller it accepts
   * (`src/core/paths/transport-reach.ts`).
   *
   * Absent means no transport minted one - an embedded caller, a probe,
   * a test - and that resolves to {@link TRANSPORT_REACH.remote}, the
   * narrowest. A transport that owns the fact sets it AFTER spreading a
   * caller's options, exactly as `sendNotification` is set, so a runtime
   * option cannot override what the transport established.
   */
  readonly reach?: TransportReach;
}

/** The refusal a vault-adapter tool gives on a server with no vault. */
function vaultRequired(tool: string | undefined): MCPError {
  return new MCPError(INVALID_PARAMS, vaultRequiredToolMessage(tool), {
    code: VAULT_REQUIRED_CODE,
  });
}

/**
 * The refusal a tool that needs the vault gives on a switched machine whose
 * vault cannot be read or is gone: the `vault_required` shape, with the
 * `vault_unreadable` code and the reason.
 */
function vaultUnreachable(tool: string | undefined, reason: Error): MCPError {
  const subject = tool === undefined ? "this request" : `\`${tool}\``;
  return new MCPError(INVALID_PARAMS, `${subject} needs the vault: ${reason.message}`, {
    code: TOOL_ERROR_CODE.vaultUnreadable,
  });
}

export class MCPServer {
  readonly vault: string | null;
  readonly configPath: string | null;
  private readonly staleGuard: StaleServerGuard;
  readonly repoRoot: string | null;
  readonly tools: ReadonlyArray<ToolDefinition>;
  private readonly serverName: string;
  private readonly scope: ToolScope;
  private readonly artifactStore: ArtifactStore;
  private noVaultArtifactStore: ArtifactStore | null = null;
  private readonly capabilityReport: ToolCapabilityReport;
  /** See {@link MCPServerRuntimeOptions.readOnly}. */
  private readonly readOnly: boolean;
  /** What a server that only reads offers, worked out on the first request that asks. */
  private reading: ServedSurface | null = null;
  /**
   * Route-level latency metrics gate (config `mcp_route_metrics_enabled`),
   * resolved once at construction by {@link routeMetricsGate}. Off by
   * default; when on, every tool call is timed and a payload-safe
   * `mcp_route_latency` continuity record is emitted (fail-open).
   */
  private readonly routeMetricsEnabled: boolean;
  /** See {@link MCPServerRuntimeOptions.sendNotification}. */
  private readonly sendNotification: ((notification: JsonRpcNotification) => void) | undefined;
  /** See {@link MCPServerRuntimeOptions.reach}; fail-closed when unminted. */
  readonly reach: TransportReach;
  /** Launch-time scope sources for the scoped standing rules. */
  private readonly ruleScope: RuleScopeSources;
  /** The launch folder where it is the caller's (`TransportRuntime.callerFolderUnknown`). */
  private readonly callerFolder: string | null;
  /**
   * The machine config read at construction (`null`: unreadable), kept for
   * the dream day check so the closed-day path reads only its record.
   */
  private machineConfig: ConfigDiscovery | null;
  /**
   * This server's last dream day check: its UTC day and the version of the
   * day record it left (`null`: none yet).
   */
  private dayChecked: { readonly day: string; readonly stamp: number | null } | null = null;
  /** Started only to see whether it answers: no housekeeping, no day check, no look at the brain. */
  private readonly onlyAnswers: boolean = startedForCheck();
  /** The `initialize` being answered: a request that came after it is answered after it. */
  private initializing: Promise<unknown> | null = null;

  constructor(opts: MCPServerOptions, runtimeOpts: MCPServerRuntimeOptions = {}) {
    this.vault = opts.vault;
    this.configPath = opts.configPath ?? null;
    this.repoRoot = opts.repoRoot ?? null;
    this.serverName = runtimeOpts.serverName ?? SERVER_NAME;
    this.scope = runtimeOpts.scope ?? "full";
    const evaluated = evaluateToolSurface({
      scope: this.scope,
      serverName: this.serverName,
      window: runtimeOpts.capabilityWindow,
      hostTarget: runtimeOpts.hostTarget,
    });
    this.readOnly = runtimeOpts.readOnly === true;
    // Every tool stays callable by name, so a call that writes gets the
    // refusal that says why and not "unknown tool".
    this.tools = this.readOnly
      ? evaluated.tools.map((tool) => this.hydratingOnlyReads(tool))
      : evaluated.tools;
    this.capabilityReport = evaluated.report;
    this.routeMetricsEnabled = routeMetricsGate(this.configPath ?? undefined);
    this.machineConfig = loadMachineConfig(this.configPath ?? undefined);
    this.staleGuard =
      runtimeOpts.staleGuard ??
      new StaleServerGuard({
        vault: this.vault,
        ...(this.configPath !== null ? { configPath: this.configPath } : {}),
        workspaceDir: runtimeOpts.guardWorkspaceDir ?? runtimeOpts.workspaceDir ?? null,
        keepsMark: runtimeOpts.keepsOutdatedMark === true,
      });
    this.sendNotification = runtimeOpts.sendNotification;
    this.reach = resolvedTransportReach(runtimeOpts.reach);
    this.ruleScope = Object.freeze({
      workspaceDir: runtimeOpts.workspaceDir ?? null,
      harness: resolveHarnessScope(runtimeOpts.harness, runtimeOpts.hostTarget),
    });
    this.callerFolder =
      this.reach === TRANSPORT_REACH.local && runtimeOpts.callerFolderUnknown !== true
        ? this.ruleScope.workspaceDir
        : null;
    const runId = runtimeOpts.artifactRunId ?? `run-${process.pid}-${Date.now().toString(36)}`;
    this.artifactStore = new ArtifactStore({
      // A server with no vault keeps its payloads in this machine's
      // device-local state, as a switched machine does: the no-vault
      // stand-in is what `state/machine-state.ts` maps there (a resolved
      // state folder would read as a fresh vault of its own).
      vault: this.vault ?? noVaultRoot(),
      runId,
    });
    // Best-effort housekeeping: clear prior processes' stale artifacts.
    // Never fatal - a missing/unwritable vault just yields zero pruned.
    // A server that only reads leaves it to the next one that writes.
    try {
      if (!this.onlyAnswers && !this.readOnly) {
        withConfigFile(this.configPath, () => this.artifactStore.prune(ARTIFACT_TTL_MS));
      }
    } catch {
      // ignore
    }
  }

  /** Whether the request of `identity` may only read: by its token, or by this server for everyone. */
  private onlyReads(identity: RequestIdentity | undefined): boolean {
    return this.readOnly || identity?.readOnly === true;
  }

  /** The tools and the report this server shows: all of them, or those with a reading form. */
  private async shownSurface(): Promise<ServedSurface> {
    const whole = { tools: this.tools, report: this.capabilityReport };
    if (!this.readOnly) return whole;
    this.reading ??= (await import("./token-access.ts")).readingSurface(whole);
    return this.reading;
  }

  /** `tool`, unless it is the one that shows others: that one then knows the shown tools alone. */
  private hydratingOnlyReads(tool: ToolDefinition): ToolDefinition {
    if (tool.name !== TOOL_HYDRATE_NAME) return tool;
    return {
      ...tool,
      handler: async (ctx, args) => {
        const { tools } = await this.shownSurface();
        return buildHydrateTool(() => tools).handler(ctx, args);
      },
    };
  }

  /** This server's vault after the reachability decision, looked at now (`servedVault`). */
  private servedVault(): ServedVault {
    return servedVault(this.vault, this.configPath !== null ? { configPath: this.configPath } : {});
  }

  /**
   * The notice for a configured vault whose folder is not there, on a
   * machine that has not switched (`configuredVaultMissing`), or `null`.
   * Looked at per request, like the reachability decision: the same
   * server answers normally once the folder is back.
   */
  private missingVault(): VaultMissing | null {
    const missing = configuredVaultMissing(
      this.vault,
      this.configPath !== null ? { configPath: this.configPath } : {},
    );
    return missing === null ? null : { vault: missing.vault, notice: missing.notice };
  }

  /**
   * Where a request parks a payload past its preview budget: the vault's
   * store, or with the vault served as none (a switched machine whose
   * vault cannot be reached) the device-local one a server with no vault
   * uses, so a large result never reads the vault to park itself.
   *
   * Only a switched machine's vault is ever served as none, and its
   * machine state is device-local whether or not the vault can be reached
   * (`state/machine-state.ts`): both stores name the same folder there, so
   * a handle issued on either side of a change in the vault's reach
   * resolves for the whole run.
   */
  private artifactStoreFor(served: string | null): ArtifactStore {
    if (served !== null || this.vault === null) return this.artifactStore;
    this.noVaultArtifactStore ??= new ArtifactStore({
      vault: noVaultRoot(),
      runId: this.artifactStore.runId,
    });
    return this.noVaultArtifactStore;
  }

  get context(): ServerContext {
    return this.contextFor();
  }

  /**
   * The server context for ONE request. `identity` is what the transport
   * resolved from the request's credential; when it is absent (stdio,
   * the CLI bridge, a probe) the context falls back to the process
   * config identity exactly as the plain getter always did - including
   * deferring `resolveAgentName`'s refusal to the point of use. The
   * identity rides the context as `requestIdentity`, so a writer tool
   * can answer for the credential's agent rather than the config's.
   */
  private contextFor(
    identity?: RequestIdentity,
    toolName?: string,
    capabilityReport: ToolCapabilityReport = this.capabilityReport,
  ): ServerContext {
    const configPath = this.configPath ?? undefined;
    // A switched machine whose vault folder cannot be read or is gone holds
    // its brain in the store: the request is served as on a server with no
    // vault, and a tool that needs the vault refuses with the reason
    // (`vault_unreadable`). Looked at per request, so the same server
    // answers normally once the vault is back.
    const { vault: served, unreachable } = this.servedVault();
    // A configured vault whose folder is not there, on a machine that has
    // not switched: the brain is not a fresh installation, and every
    // surface that would say "there is nothing here yet" says this
    // instead.
    const missing = this.missingVault();
    return {
      // With no vault, reading `vault` is the uniform refusal (design D14):
      // a vault-adapter tool refuses at its first use, every other tool
      // reads `vaultOrNull` or never asks.
      get vault(): string {
        if (unreachable !== null) throw vaultUnreachable(toolName, unreachable.error);
        if (served === null) throw vaultRequired(toolName);
        return served;
      },
      vaultOrNull: served,
      protectToOwner: restrictToOwner,
      // The reason the vault is out of reach, for the surfaces that report
      // what they could not read instead of refusing (the operator's rules
      // in `brain_context`).
      ...(unreachable !== null
        ? { vaultUnreachable: { vault: unreachable.vault, reason: unreachable.reason } }
        : {}),
      ...(missing !== null ? { vaultMissing: missing } : {}),
      configPath: this.configPath,
      repoRoot: this.repoRoot,
      capabilityReport,
      artifactStore: this.artifactStoreFor(served),
      reach: this.reach,
      ruleScope: this.ruleScope,
      callerFolder: this.callerFolder,
      // Present only when a transport minted one: the two nulls (no
      // credential, no identity) stay spelled as absence, and a
      // hand-built context keeps its validity.
      ...(identity !== undefined ? { requestIdentity: identity } : {}),
      // Owner-scope isolation (context-integrity-gates, Unit A): the
      // only source of identity for `brain_context`, which takes no
      // arguments. A transport-minted credential wins; otherwise the
      // config is resolved per access, like `resolveAgentName`'s other
      // callers, so a config edit takes effect without a restart.
      //
      // A GETTER, not a value, and that is the whole separation this
      // context makes. `resolveAgentName` raises on a config that is
      // present but unreadable, and it is right to: the alternative is a
      // guessed identity, and every write path that takes one records
      // under it. Resolved eagerly here, that refusal ran before EVERY
      // handler, including the two read-only diagnostics whose entire job
      // is to name the file that is broken - so the payload naming it was
      // computed and then discarded by the condition it described.
      // Deferred to the point of use, the refusal reaches exactly the
      // handlers that need an identity (as a tool-level error carrying the
      // file name), and the handlers that never ask answer normally.
      get agentName(): string {
        return identity?.agent ?? resolveAgentName(configPath);
      },
    };
  }

  /** Public method for CLI tool-call bridge — the legacy code reached into `_tools`. */
  async callTool(name: string, args: Record<string, unknown>): Promise<Record<string, unknown>> {
    const tool = findTool(this.tools, name);
    // The same scopes `tools/call` runs in: this server's config, the mark
    // of a caller that may only read, and below local reach the readers
    // answer without what only the `private` partition knows.
    return withConfigFile(this.configPath, () =>
      runAsReader(this.onlyReads(undefined), () =>
        withPrivateWithheld(this.reach !== TRANSPORT_REACH.local, async () =>
          toolResult(
            tool,
            this.forCaller(await this.invokeToolHandler(tool, args, undefined, undefined)),
          ),
        ),
      ),
    );
  }

  /**
   * Whether this request must run behind the stdio transport's write
   * gate rather than on the concurrent read path.
   *
   * Everything that is not a `tools/call` is a read. A `tools/call` is a
   * write when its tool's `kind` is `write` - and every failure to KNOW
   * is a write too, because the gate only ever costs serialization while
   * guessing "read" could run a mutator beside another dispatch: a
   * malformed `params`, an unknown tool name (refused shortly, but never
   * parallelized), and a definition that carries no `kind` (a hand-built
   * one that cast the field away) all take the gate. No argument is ever
   * inspected: classification is per tool, never per call. This consults
   * the registry only - it performs none of the work `handleRequest`
   * will redo, and transport code may call it before dispatching.
   */
  classifiesWrite(request: JsonRpcRequest): boolean {
    if (request.method !== "tools/call") return false;
    const name = (request.params as { readonly name?: unknown } | null | undefined)?.["name"];
    if (typeof name !== "string") return true;
    try {
      return findTool(this.tools, name).kind !== "read";
    } catch {
      return true;
    }
  }

  /**
   * A tool result, resource body or refusal as this server's caller may
   * see it: below local reach no string names a host path
   * (`brain/device-path.ts` `pathsForCaller`).
   */
  private forCaller(result: unknown): unknown {
    return pathsForCaller(result, this.vault, this.reach, this.configPath ?? undefined);
  }

  /**
   * Single seam through which every tool handler runs, for both the CLI
   * bridge (`callTool`) and the JSON-RPC `tools/call` path. With route
   * metrics off it is a transparent pass-through; with them on it times
   * the handler and emits one payload-safe `mcp_route_latency` record
   * (status `error` on throw), then re-raises so error handling upstream
   * is unchanged. One route scope per call carries the decision time and
   * the write stages the handler notes; neither ever reaches the response.
   * The emit is gated and fail-open, so it can never fail or slow-fail the
   * call beyond one synchronous continuity append.
   *
   * The unknown-argument gate runs FIRST, before the timer and before the
   * handler, because a refused call is not a route to measure. Placing it
   * here rather than in `handleToolsCall` is what makes it cover the CLI
   * bridge too, while leaving the many tests that call `tool.handler`
   * directly exactly as they were. A handler's own refusal of an argument
   * passes `withCallGuidance` on the way out, which adds the call to send.
   *
   * `onProgress` is the per-request half of the same idea: one seam, so
   * the request-scoped sink reaches every handler without editing any of
   * the registrations. The CLI bridge passes none - a `callTool` has no
   * client and therefore no token.
   */
  private async invokeToolHandler(
    tool: ToolDefinition,
    args: Record<string, unknown>,
    onProgress?: ProgressSink,
    identity?: RequestIdentity,
  ): Promise<unknown> {
    // A request that may only read is judged before anything else: this is
    // the one place every tool call passes, so a call the table does not
    // declare a read is refused before any gate, note or handler sees it.
    // The table loads here, on the first such request.
    const readOnly = this.onlyReads(identity);
    if (readOnly) {
      const { SERVER_READS_ONLY, TOKEN_READS_ONLY, tokenRefusal } =
        await import("./token-access.ts");
      const cause = this.readOnly
        ? { code: TOOL_ERROR_CODE.serverReadOnly, reason: SERVER_READS_ONLY }
        : { code: TOOL_ERROR_CODE.tokenReadOnly, reason: TOKEN_READS_ONLY };
      const refusal = tokenRefusal(tool, args, cause);
      if (refusal !== null) throw new MCPError(INVALID_PARAMS, refusal.message, refusal.data);
    }
    const { report } = await this.shownSurface();
    // The first call of a new UTC day checks whether a dream pass is due
    // (change `dream-session-trigger`): a long-lived server, and one whose
    // host never sent `initialize`, still starts the day's pass, and a
    // call after a verb on this machine took the dream owner role looks
    // again. A date comparison and one `stat` of the day record on every
    // other call; a tool call shows no note. A request that may only read
    // starts no pass: the next one of another caller does.
    if (!readOnly) await this.checkDreamDay(false, tool.kind !== "read");
    // Before the unknown-argument gate: a caller naming the visibility
    // boundary is told about the boundary, not offered a typo suggestion
    // for it - and the rule holds for an open schema, which that gate
    // cannot see.
    assertNoCallerSuppliedReach(tool, args);
    assertKnownArguments(tool, args);
    // A server older than the install, or than the machine's layout,
    // writes nothing (`stale-server.ts`): it would write what its old code
    // knows, the legacy tree on a switched machine included. A declared
    // read of a caller that may only read writes nothing.
    if (tool.kind !== "read" && !readOnly) this.staleGuard.assertMayWrite(tool.name);
    // A refusal of the migration gate is recorded wherever it is met, so a
    // handler that wraps it in an error of its own still answers with the
    // structured refusal (`mapFrozen`).
    const gate: MigrationRefusalRecorder = { refused: null };
    // The route metric is a record of the brain, so such a request leaves none.
    if (!this.routeMetricsEnabled || readOnly) {
      try {
        return await recordMigrationRefusals(gate, async () =>
          tool.handler(this.contextFor(identity, tool.name, report), args, onProgress),
        );
      } catch (exc) {
        throw withCallGuidance(tool, args, this.mapFrozen(tool, exc, identity, gate.refused));
      }
    }
    const start = performance.now();
    let status: McpRouteStatus = "ok";
    const routeScope = createRouteScope();
    try {
      return await recordMigrationRefusals(gate, async () =>
        routeScope.run(async () =>
          tool.handler(this.contextFor(identity, tool.name), args, onProgress),
        ),
      );
    } catch (exc) {
      status = "error";
      throw withCallGuidance(tool, args, this.mapFrozen(tool, exc, identity, gate.refused));
    } finally {
      // The route metric is a vault continuity record: none without a vault.
      if (this.vault !== null) {
        emitMcpRouteLatency(
          this.vault,
          {
            tool: tool.name,
            scope: this.scope,
            status,
            durationMs: performance.now() - start,
            argKeys: Object.keys(args),
            ...(routeScope.decisionMs() !== undefined
              ? { decisionMs: routeScope.decisionMs() }
              : {}),
            ...(routeScope.stages() !== undefined ? { stages: routeScope.stages() } : {}),
          },
          this.routeMetricsEnabled,
        );
      }
    }
  }

  /**
   * Map a frozen-vault refusal onto the structured error a caller can
   * act on, recording one `write-refused` event on the way through.
   *
   * Here rather than in each write tool because the freeze is enforced
   * at the vault guard, so ANY handler can raise it - including the
   * internal writers a tool composes - and a per-tool `catch` would
   * cover the ones somebody remembered. Every other exception passes
   * through untouched.
   */
  private mapFrozen(
    tool: ToolDefinition,
    exc: unknown,
    identity?: RequestIdentity,
    gateRefusal: MigrationInProgressError | null = null,
  ): unknown {
    // A store migration running on this machine refuses like a freeze,
    // also when the handler reported the refusal as an error of its own;
    // a bundle that was applied and only not archived says so itself.
    if (exc instanceof MigrationInProgressError) return migrationInProgressRefusal(tool.name, exc);
    if (
      gateRefusal !== null &&
      !(exc instanceof VaultFrozenError || exc instanceof StoppedAfterWriteError)
    ) {
      return migrationInProgressRefusal(tool.name, gateRefusal);
    }
    if (!(exc instanceof VaultFrozenError) || this.vault === null) return exc;
    // The refusal below records an event; a request that may only read leaves none.
    if (this.onlyReads(identity)) return exc;
    // `agentName` is optional on the context - a transport may supply
    // none - so an absent identity is recorded as the named absence
    // rather than as a plausible-looking name nobody claimed.
    return vaultFrozenRefusal(
      this.vault,
      tool.name,
      exc,
      () => this.contextFor(identity).agentName ?? UNRESOLVED_AGENT,
    );
  }

  /** Process one JSON-RPC request or notification. Returns null for notifications. */
  async handleRequest(
    request: JsonRpcRequest,
    identity?: RequestIdentity,
  ): Promise<JsonRpcResponse | null> {
    // The config this server was given holds for the whole request - the
    // handler or resource, the parking of a large result and the wording of
    // an error: never the file the process environment names.
    // A request that may only read is known as one to everything under it,
    // so nothing a first use would keep is written for it.
    return withConfigFile(this.configPath, () =>
      runAsReader(this.onlyReads(identity), () => this.answerRequest(request, identity)),
    );
  }

  private async answerRequest(
    request: JsonRpcRequest,
    identity: RequestIdentity | undefined,
  ): Promise<JsonRpcResponse | null> {
    if (typeof request !== "object" || request === null) {
      return errorResponse(null, INVALID_REQUEST, "request must be an object");
    }
    if (request.jsonrpc !== JSONRPC_VERSION) {
      return errorResponse(request.id ?? null, INVALID_REQUEST, "unsupported jsonrpc version");
    }
    const method = request.method;
    if (typeof method !== "string") {
      return errorResponse(request.id ?? null, INVALID_REQUEST, "method must be a string");
    }
    const paramsRaw = request.params ?? {};
    if (typeof paramsRaw !== "object" || paramsRaw === null || Array.isArray(paramsRaw)) {
      return errorResponse(request.id ?? null, INVALID_PARAMS, "params must be an object");
    }
    const params = paramsRaw as Record<string, unknown>;
    // JSON-RPC 2.0 §4.1: `id` MUST be a string, number, or null. Anything
    // else (objects, symbols, arrays) is a protocol violation — respond
    // with INVALID_REQUEST and id: null so a non-compliant client sees a
    // well-formed error frame instead of getting our object back as `id`.
    const isNotification = !("id" in request);
    if (!isNotification) {
      const idType = typeof request.id;
      if (idType !== "string" && idType !== "number" && request.id !== null) {
        return errorResponse(null, INVALID_REQUEST, "id must be string, number, or null");
      }
    }
    const requestId = request.id;

    try {
      let result: unknown;
      if (this.initializing !== null) await this.initializing;
      if (method === "initialize") {
        const opening = this.handleInitialize(params, identity);
        const settled = opening.then(
          () => {},
          () => {},
        );
        this.initializing = settled;
        try {
          result = await opening;
        } finally {
          if (this.initializing === settled) this.initializing = null;
        }
      } else if (method === "notifications/initialized") {
        // No internal state to flip — protocol parity only.
        return null;
      } else if (method === "ping") {
        result = {};
      } else if (method === "tools/list") {
        result = await this.handleToolsList();
      } else if (method === "tools/call") {
        // Below local reach every reader answers without what only the
        // `private` partition knows, down to the folds' derived counters.
        result = await withPrivateWithheld(this.reach !== TRANSPORT_REACH.local, () =>
          this.handleToolsCall(params, identity),
        );
      } else if (method === "resources/list") {
        result = this.handleResourcesList();
      } else if (method === "resources/templates/list") {
        result = this.handleResourcesTemplatesList();
      } else if (method === "resources/read") {
        // A resource body is prose the brain rendered; it may name a host path.
        result = this.forCaller(
          await withPrivateWithheld(this.reach !== TRANSPORT_REACH.local, () =>
            this.handleResourcesRead(params, identity),
          ),
        );
      } else if (method.startsWith("notifications/")) {
        return null;
      } else {
        throw new MCPError(METHOD_NOT_FOUND, `unknown method: ${method}`);
      }

      if (isNotification) return null;
      return { jsonrpc: JSONRPC_VERSION, id: requestId, result };
    } catch (exc) {
      if (isNotification) return null;
      if (exc instanceof MCPError) {
        // A refusal's prose and data may name a host path too.
        const { message, data } = this.forCaller({ message: exc.message, data: exc.data }) as {
          message: string;
          data: typeof exc.data;
        };
        return errorResponse(requestId, exc.code, message, data);
      }
      // A channel that forwards raw exception prose to the caller. Node's
      // fs errors embed the absolute path of whatever the caller's last
      // bad argument named, so before this leaves the process it goes
      // through the redactor - at remote reach with the vault, home and
      // temp roots replaced too: a caller probing with traversal paths
      // learns that a file is missing, not the host layout behind it.
      return internalErrorResponse(requestId, exc, this.vault, this.reach);
    }
  }

  private async handleInitialize(
    params: Record<string, unknown>,
    requestIdentity?: RequestIdentity,
  ): Promise<Record<string, unknown>> {
    const clientInfo = params["clientInfo"];
    if (typeof clientInfo === "object" && clientInfo !== null && !Array.isArray(clientInfo)) {
      // Kept for the outdated-server mark only: the pulse page names the host to restart.
      this.staleGuard.noteClient((clientInfo as Record<string, unknown>)["name"]);
    }
    const clientVersion = params["protocolVersion"];
    const answer = {
      protocolVersion: typeof clientVersion === "string" ? clientVersion : PROTOCOL_VERSION,
      capabilities: {
        tools: { listChanged: false },
        resources: { listChanged: false, subscribe: false },
      },
      serverInfo: { name: this.serverName, version: SERVER_VERSION },
    };
    // Nobody reads the instructions of a check, and they are read out of the brain.
    if (this.onlyAnswers) return answer;
    // The handshake is the third site that read the config before any
    // handler could run, and the one that mattered most: a client whose
    // `initialize` fails never issues a `tools/call` at all, so a refusal
    // here withholds the diagnostics along with everything else. It does
    // not become a guess either - `buildInstructions` renders the reason
    // in place of the identity line, so the agent is told there is no
    // identity to log under rather than handed one.
    //
    // A per-agent token names the agent its tool calls are attributed to
    // (issue 403), so the handshake names that agent too: telling a token
    // client to log under the config identity sent it one name while its
    // writes landed under another. The shared key and an anonymous or
    // stdio request keep the config identity, as the writers do
    // (`requestIdentity.via === "token"` is the rule they share). The
    // token's agent is named as minted, also a placeholder such as
    // `codex` on a token minted before the mint refused such names,
    // because that is what the request context and the writers that take
    // it from there record (`brain_feedback`, `brain_apply_evidence`,
    // `brain_expire`, `brain_note`).
    const identity =
      requestIdentity?.via === "token"
        ? requestIdentity.agent
        : resolveIdentityOrReason(this.configPath ?? undefined);
    // The dream day check at the session's start (change
    // `dream-session-trigger`): hosts with no session start hook reach the
    // product here. Its note names device and agent names, so it is shown
    // at local reach only. A caller that may only read starts no pass and
    // gets the sentence that says what it may do instead.
    // With the prompt memory deferred, and in a declared child session, it still runs; the note stays.
    const { report } = await this.shownSurface();
    const child = promptMemoryDeferred() ? null : await childInstructions(identity, report);
    const deferred = child !== null || promptMemoryDeferred();
    const readOnly = this.onlyReads(requestIdentity);
    const dayNote = readOnly
      ? null
      : await this.checkDreamDay(!deferred && this.reach === TRANSPORT_REACH.local, false);
    if (deferred) return child === null ? answer : { ...answer, instructions: child };
    const note = readOnly ? await this.readOnlyNote() : dayNote;
    const { boardStoreSource } = await openMaintenance().boardStore();
    const instructions = buildInstructions({
      agent: identity,
      vault: this.vault,
      configPath: this.configPath,
      ...(this.vault !== null
        ? { boardSource: await boardStoreSource(this.configPath ?? undefined) }
        : {}),
      scope: this.scope,
      // Computed once and held on the instance: what this runtime left
      // callable, without evaluating the window a second time.
      capabilities: report,
      reach: this.reach,
      purpose: this.purposeFor(requestIdentity),
      harness: this.ruleScope.harness,
    });
    // A host may cut the text at its end, so for a caller that only reads this
    // sentence stands first, before the identity, the purpose of the vault and
    // the digest. The note of the day check stands last for every other caller.
    const said = readOnly ? [note, instructions] : [instructions, note];
    return { ...answer, instructions: said.filter((text) => text !== null).join("\n\n") };
  }

  /** The sentence of the handshake for a caller that may only read, by its token or by this server. */
  private async readOnlyNote(): Promise<string> {
    const { readServerNote, readTokenNote } = await import("./token-access.ts");
    return this.readOnly
      ? readServerNote(TOOL_ERROR_CODE.serverReadOnly)
      : readTokenNote(TOOL_ERROR_CODE.tokenReadOnly);
  }

  /**
   * The vault's purpose as the caller of this handshake may see it. A file
   * that cannot be read is none: `brain_context` reports the reason.
   */
  private purposeFor(identity: RequestIdentity | undefined): string | null {
    try {
      return withPrivateWithheld(this.reach !== TRANSPORT_REACH.local, () =>
        vaultPurposeFor(this.contextFor(identity)),
      );
    } catch {
      return null;
    }
  }

  /** This machine under the config the day check reads. */
  private dreamPlace(): ReturnType<typeof machinePlace> {
    return machinePlace(this.machineConfig?.path ?? this.configPath ?? undefined);
  }

  /**
   * Run the dream day check once per UTC day of this server: at
   * `initialize` and at the first tool call of a new day. Returns the
   * note to show when `notes` and one is due; `forWrite` when the call
   * is a tool whose kind is not `read`. Never fails the request: code that
   * cannot be loaded and an operation this server left out are named on
   * standard error, and the next call looks again. A server started only
   * to see whether it answers looks at no day.
   */
  private async checkDreamDay(notes: boolean, forWrite: boolean): Promise<string | null> {
    if (this.onlyAnswers) return null;
    const { hostDetachedLauncher } = await openMaintenance().programs();
    const look = await loadDayLook();
    if (look === null) return null;
    // From here to the mark nothing waits, so of two calls in parallel one
    // looks and the other finds the day marked.
    const today = new Date().toISOString().slice(0, 10);
    const before = this.dayChecked;
    const place = this.dreamPlace();
    if (before?.day === today) {
      // Checked today. Only a record written since (one `stat`) whose
      // owner check a verb on this machine cleared (taking the role,
      // setting `dream.auto`) is looked at again today.
      const stamp = look.dreamDayRecordStamp(this.machineConfig, place);
      if (stamp === before.stamp) return null;
      if (!look.dreamOwnerCheckForgotten(this.machineConfig, today, place)) {
        this.dayChecked = { day: today, stamp };
        return null;
      }
    }
    // A config that could not be read at the start is read again at the
    // next check, so a repaired one is found without a restart.
    if (this.machineConfig === null) {
      this.machineConfig = loadMachineConfig(this.configPath ?? undefined);
    }
    // A server the stale guard refuses must not start a dream pass: the
    // check starts a detached worker that writes the brain, and a server
    // older than the install writes it with the code it started with. The
    // guard is asked first, so the refusal is seen before any worker is
    // started - for a read call as much as for a write. A write call asks
    // with the look before a write, which also reads the shipped-path list
    // of a checkout; a read call never reads it.
    const refusal = forWrite ? this.staleGuard.reason() : this.staleGuard.reasonForRead();
    if (refusal !== null) return null;
    // The vault this server serves, which may not be the configured one.
    const vault = this.servedVault().vault;
    const stamp = (): number | null =>
      look.dreamDayRecordStamp(this.machineConfig, this.dreamPlace());
    this.dayChecked = { day: today, stamp: stamp() };
    try {
      const seen = look.dreamDayLook(this.machineConfig, {
        place: this.dreamPlace(),
        process: RUNNING_PROCESS,
        launcher: hostDetachedLauncher(),
        notes,
        vault,
      });
      // The look itself may write the record (a line shown).
      this.dayChecked = { day: today, stamp: stamp() };
      const { note } = "due" in seen ? await this.runDueDay(seen.due) : seen.result;
      this.dayChecked = { day: today, stamp: stamp() };
      return notes && note !== undefined ? note : null;
    } catch (err) {
      this.dayChecked = before;
      reportDayCheckFailure(err);
      return null;
    }
  }

  /** The due step of the day check, with the log of the worker it may start. */
  private async runDueDay(
    due: Extract<DreamDayLook, { readonly due: unknown }>["due"],
  ): Promise<DreamDayCheckResult> {
    const { openStoreMigration } = await import("../core/store-migration/index.ts");
    const { runDueDreamDay } = await openDream().dayDue();
    const workerLog = await openStoreMigration().workerLog();
    const { beginWorkerLogAttempt, workerLogAttemptHeader } = workerLog;
    return runDueDreamDay(due, { beginWorkerLogAttempt, workerLogAttemptHeader });
  }

  private async handleToolsList(): Promise<Record<string, unknown>> {
    const { tools } = await this.shownSurface();
    // Hidden tools (the second pass of the `catalog` profile) stay
    // callable but are not advertised - the list is what every client
    // pays tokens for.
    return {
      tools: tools.filter((t) => t.hidden !== true).map(wireTool),
    };
  }

  private handleResourcesList(): Record<string, unknown> {
    return { resources: listResources() };
  }

  private handleResourcesTemplatesList(): Record<string, unknown> {
    return { resourceTemplates: listResourceTemplates() };
  }

  private async handleResourcesRead(
    params: Record<string, unknown>,
    identity?: RequestIdentity,
  ): Promise<Record<string, unknown>> {
    const uri = params["uri"];
    if (typeof uri !== "string") {
      throw new MCPError(INVALID_PARAMS, "resources/read requires a string `uri`");
    }
    // TODO(task 2.10 WP2a): resources served from the folds need no vault.
    if (this.vault === null) throw vaultRequired(undefined);
    const policy = {
      ...(await openRulePolicy()),
      ...(resourceReadsBacklinks(uri)
        ? await (await import("./rule-claims-operations.ts")).resourceBacklinkOperations()
        : {}),
      ...(resourceReadsMergedLinks(uri)
        ? await (await import("./rule-claims-operations.ts")).mergedLinkOperations()
        : {}),
      ...(resourceReadsRecords(uri)
        ? await (await import("./rule-claims-operations.ts")).recordReadOperations()
        : {}),
    };
    const content = await readResource(
      {
        policy,
        vault: this.vault,
        agentName: this.contextFor(identity).agentName,
        reach: this.reach,
        configPath: this.configPath,
        ...(this.onlyReads(identity) ? { readOnly: true } : {}),
      },
      uri,
    );
    return { contents: [content] };
  }

  private async handleToolsCall(
    params: Record<string, unknown>,
    identity?: RequestIdentity,
  ): Promise<Record<string, unknown>> {
    const name = params["name"];
    if (typeof name !== "string") {
      throw new MCPError(INVALID_PARAMS, "tools/call requires a string name");
    }
    const tool = findTool(this.tools, name);
    const argsRaw = params["arguments"] ?? {};
    if (typeof argsRaw !== "object" || argsRaw === null || Array.isArray(argsRaw)) {
      throw new MCPError(INVALID_PARAMS, "tools/call arguments must be an object");
    }
    const args = argsRaw as Record<string, unknown>;
    // Read before the handler runs: a malformed token is a request
    // defect, and refusing it after the work has been done would leave
    // the caller unable to tell which half failed.
    const token = readProgressToken(params);
    const onProgress = progressSink(token, this.sendNotification);
    // A token this transport cannot honour is refused by name on the way
    // out - on an isError result and on a JSON-RPC error too, because a
    // call that asked for progress and then failed still never got any.
    const refusal: ProgressRefusal | undefined =
      token !== undefined && onProgress === undefined
        ? progressRefusal(token, PROGRESS_REASON.transportSingleResponse)
        : undefined;
    try {
      const structured = this.forCaller(
        await this.invokeToolHandler(tool, args, onProgress, identity),
      );
      return withProgressRefusal(
        buildMcpToolResult(
          tool,
          structured,
          this.artifactStoreFor(this.servedVault().vault),
          (text) => this.forCaller(text) as string,
        ),
        refusal,
      );
    } catch (exc) {
      // A machine whose configured vault folder is not there is not a
      // fresh installation: every refusal it answers names the missing
      // folder FIRST, so the advice to initialise a new brain (which the
      // refusal keeps) is never the first thing the caller reads.
      const missing = this.missingVault();
      const prefix = missing === null ? "" : `${missing.notice} `;
      if (exc instanceof MCPError) {
        const message = prefix.length === 0 ? exc.message : `${prefix}${exc.message}`;
        if (refusal === undefined) throw new MCPError(exc.code, message, exc.data);
        throw new MCPError(exc.code, message, { ...exc.data, [PROGRESS_META_KEY]: refusal });
      }
      // The tool-level twin of the INTERNAL_ERROR channel: the same raw
      // exception prose, so the same host-path redaction at remote reach.
      // A local caller already holds the filesystem, and these messages
      // carry operator remediation (a config path to chmod) verbatim.
      // The missing-vault notice names the configured vault, so it is
      // redacted with the exception prose, never prefixed after it.
      const raw = `${prefix}${(exc as Error).message ?? String(exc)}`;
      const message =
        this.reach === TRANSPORT_REACH.local
          ? raw
          : redactedErrorMessage(raw, this.vault, this.reach);
      // ValueError/TypeError semantics in Python → tool-level error envelope.
      // OSError in Python → "filesystem error" prefix. We collapse both to a
      // single tool-level error since JS doesn't distinguish.
      return withProgressRefusal(
        toolError(message, codeForError(exc), errorDetailFor(exc)),
        refusal,
      );
    }
  }
}

/**
 * The route-metrics gate for this process, with a config that is present
 * but UNREADABLE folded to the gate's own default rather than raised.
 *
 * This is the only config read on the construction path, so raising here
 * cost the entire process - no `tools/list`, no `tools/call`, and in
 * particular no `vault_health`, the surface whose whole job is to name
 * the file that is broken. It is the same trade `appendLogEvent` makes
 * with `resolveDeviceId` (see `AppendLogEventOptions.deviceId`): a read
 * that sits in front of everything turns one bad file mode into a dead
 * runtime, and the fallback is not a neutral value invented to make a
 * broken install look healthy - it is this gate's documented default-OFF
 * state, it loses only telemetry, and nothing else absorbs the condition.
 * `second_brain_status` and `vault_health` still report the file by name,
 * and every identity-bearing write still refuses on it.
 *
 * Deliberately NOT the same answer as the identity resolvers, because it
 * is not the same class of problem: an unresolvable identity has no
 * neutral value - every candidate is a guess that gets written into the
 * vault under someone's name - while an unresolvable observability toggle
 * has exactly one, and choosing it writes nothing at all.
 *
 * Narrow on purpose: only {@link ConfigReadError} is absorbed, so an
 * unsupported platform or any other failure to locate the config at all
 * is still fatal at construction. `OPEN_SECOND_BRAIN_MCP_ROUTE_METRICS_ENABLED`
 * remains the escape hatch - it is read before the file is opened, so an
 * operator who wants the metrics on can have them on a broken config.
 */
/** The machine config at `configPath`, or `null` when it cannot be read. */
function loadMachineConfig(configPath: string | undefined): ConfigDiscovery | null {
  try {
    return discoverConfig(configPath);
  } catch {
    return null;
  }
}

function routeMetricsGate(configPath: string | undefined): boolean {
  try {
    return resolveMcpRouteMetricsEnabled(configPath);
  } catch (err) {
    if (err instanceof ConfigReadError) return false;
    throw err;
  }
}

/**
 * The config agent identity for the handshake instructions of a request
 * no token answers for, or the error saying why there is none. Never a
 * substitute name: see
 * {@link MCPServer.context} for why `resolveAgentName`'s refusal is kept
 * rather than defaulted, and `buildInstructions` for what the caller is
 * told in its place.
 */
function resolveIdentityOrReason(configPath: string | undefined): string | ConfigReadError {
  try {
    return resolveAgentName(configPath);
  } catch (err) {
    if (err instanceof ConfigReadError) return err;
    throw err;
  }
}

function toolResult(tool: ToolDefinition, structured: unknown): Record<string, unknown> {
  assertOutputContract(tool.name, tool.outputSchema, structured);
  const text = JSON.stringify(structured, sortedReplacer, 2);
  return {
    content: [{ type: "text", text }],
    structuredContent: structured,
    isError: false,
  };
}

/**
 * MCP `tools/call` result builder. Identical to {@link toolResult} for
 * tools with no `previewBudget` or small outputs, but when a budgeted
 * tool's serialized output exceeds the budget it parks the full payload
 * in `store` and swaps `content[0].text` for a bounded preview envelope.
 * `structuredContent` is always the full, contract-validated object, so
 * programmatic consumers and `outputSchema` are untouched. Exported for
 * direct unit testing of the seam.
 */
export function buildMcpToolResult(
  tool: ToolDefinition,
  structured: unknown,
  store: ArtifactStore,
  /** The caller's path redaction, for text this builder adds after it ran. */
  forCaller: (text: string) => string = (text) => text,
): Record<string, unknown> {
  assertOutputContract(tool.name, tool.outputSchema, structured);
  const serialized = JSON.stringify(structured, sortedReplacer, 2);
  const outcome = applyPreviewBudget(serialized, tool.previewBudget, store, forCaller);
  return {
    content: [{ type: "text", text: outcome.text }],
    structuredContent: structured,
    isError: false,
  };
}

/**
 * An `isError` tool result. The text is the message alone, as it always
 * was; the stable code rides on `_meta` because strict clients validate
 * `structuredContent` against the tool's output schema even on an error.
 */
function toolError(
  message: string,
  code: ToolErrorCode,
  detail?: ToolErrorDetail,
): Record<string, unknown> {
  return {
    content: [{ type: "text", text: message }],
    isError: true,
    [META_MEMBER]: { [TOOL_ERROR_META_KEY]: toolErrorMeta(code, detail) },
  };
}

function sortedReplacer(_key: string, value: unknown): unknown {
  if (value !== null && typeof value === "object" && !Array.isArray(value)) {
    const entries = Object.entries(value).toSorted(([a], [b]) => a.localeCompare(b));
    return Object.fromEntries(entries);
  }
  return value;
}

/** The member of `error.data` every JSON-RPC error answer carries. */
const ERROR_DATA_CODE_KEY = "code";

/** The look of the dream day check, or null when its code cannot be loaded, which standard error names. */
async function loadDayLook(): Promise<DreamDayLookGroup | null> {
  try {
    const { dreamDayLook, dreamDayRecordStamp, dreamOwnerCheckForgotten } =
      await openDream().dayLook();
    return { dreamDayLook, dreamDayRecordStamp, dreamOwnerCheckForgotten };
  } catch (err) {
    reportDayCheckFailure(err);
    return null;
  }
}

/** Name why the dream day check could not run on standard error; the request goes on. */
function reportDayCheckFailure(err: unknown): void {
  try {
    const message = err instanceof Error ? err.message : String(err);
    process.stderr.write(`open-second-brain: the dream day check failed: ${message}\n`);
  } catch {
    // a closed stream: nothing more to say
  }
}

/** The stderr line a thrower-supplied code outside the registry is named on. */
const UNREGISTERED_CODE_WARNING = "warning: unregistered error code on the wire: ";

/** The longest quoted code that warning line repeats. */
const UNREGISTERED_CODE_LOG_MAX = 120;

/**
 * `data` with its stable string code. A thrower-supplied string code
 * always wins; otherwise the default derived from the numeric JSON-RPC
 * code is added after the thrower's own members, so a record such as the
 * argument guard's keeps its shape and gains one key.
 *
 * A supplied code outside {@link isToolErrorCode} is still sent as it
 * is - replacing it would hide which producer chose it - and is named on
 * stderr. Every producer passes a constant token, never prose, but the
 * line exists to catch one that breaks that rule, so the code is written
 * JSON-quoted and capped: a newline in it cannot forge a second line.
 */
function withDefaultCode(code: JsonRpcErrorCode, data: MCPErrorData | undefined): JsonRpcErrorData {
  const supplied: unknown = (data as { readonly [ERROR_DATA_CODE_KEY]?: unknown } | undefined)?.[
    ERROR_DATA_CODE_KEY
  ];
  if (data !== undefined && typeof supplied === "string") {
    if (!isToolErrorCode(supplied)) {
      const quoted = JSON.stringify(supplied).slice(0, UNREGISTERED_CODE_LOG_MAX);
      process.stderr.write(`${UNREGISTERED_CODE_WARNING}${quoted}\n`);
    }
    return data as JsonRpcErrorData;
  }
  return { ...data, [ERROR_DATA_CODE_KEY]: defaultCodeForRpc(code) };
}

/**
 * The one builder every JSON-RPC error answer passes through, including
 * the transport errors of `stdio.ts` and `http.ts`, so "every error
 * response carries `error.data.code`" holds by construction.
 */
export function errorResponse(
  requestId: unknown,
  code: JsonRpcErrorCode,
  message: string,
  data?: MCPErrorData,
): JsonRpcResponse {
  return {
    jsonrpc: JSONRPC_VERSION,
    id: requestId ?? null,
    error: { code, message, data: withDefaultCode(code, data) },
  };
}

/**
 * The prefix of the INTERNAL_ERROR answer {@link internalErrorResponse}
 * builds for an unmapped throw. Handlers that throw their own
 * INTERNAL_ERROR keep their own message; `error.data.code` is the stable
 * signal, not this prefix.
 */
const INTERNAL_ERROR_PREFIX = "internal error: ";

/**
 * The INTERNAL_ERROR answer for a throw no handler mapped: the raw prose
 * through the redactor for the bind's reach, the code from the
 * classifier, which names an unknown class on stderr. One builder for the
 * dispatcher and the HTTP catch-all, so the two channels cannot drift.
 */
export function internalErrorResponse(
  requestId: unknown,
  exc: unknown,
  vault: string | null,
  reach: TransportReach,
): JsonRpcResponse {
  const raw = (exc as Error).message ?? String(exc);
  const message = redactedErrorMessage(raw, vault, reach);
  const detail = errorDetailFor(exc);
  return errorResponse(requestId, INTERNAL_ERROR, `${INTERNAL_ERROR_PREFIX}${message}`, {
    code: codeForError(exc),
    ...(detail === undefined ? {} : { reason: detail.reason, remedy: detail.remedy }),
  });
}

/**
 * Error prose for a caller, with the vault's KNOWN credential values
 * scrubbed. The fourth composition this redaction gained: the shapes-only
 * passes cannot see a resolved credential under a quiet key name, and an
 * exception is exactly where one travels (a fetch failure echoing the URL
 * it was handed, a refusal naming the field it rejected). The values come
 * from {@link resolvedSecretLiterals}, which contributes NOTHING when the
 * store is absent, empty, unreadable or locked - so a boundary that
 * cannot know the values answers byte-identically to the pre-literal
 * redactor instead of pretending to redact.
 */
function redactedErrorMessage(raw: string, vault: string | null, reach: TransportReach): string {
  // With no vault there is no vault path to hide and no custody store to
  // read literals from; the home and temp roots are still redacted.
  if (vault === null) return redactErrorForCaller(raw, "", reach, []);
  return redactErrorForCaller(
    raw,
    vault,
    reach,
    resolvedSecretLiterals(vault, deviceConfigSecretData(), restrictToOwner),
  );
}

// Re-exports so callers that previously imported the MCP identity names
// from `open_second_brain.mcp` keep working.
export { PROTOCOL_VERSION, SERVER_NAME, SERVER_VERSION };

/**
 * The MCP operations a transport is given (`core/serving/transport-contract.ts`):
 * build an {@link MCPServer}, and answer an error through the one builder.
 * The command line supplies it where it already loads this module, so the
 * transports import no MCP assembly.
 */
export const MCP_ASSEMBLY: McpAssembly<MCPServerRuntimeOptions> = Object.freeze({
  createServer: (
    context: MCPServerOptions,
    runtime: MCPServerRuntimeOptions | undefined,
    facts: TransportRuntime,
  ) => new MCPServer(context, { ...runtime, ...facts }),
  errorResponse: (requestId: unknown, code: JsonRpcErrorCode, message: string) =>
    errorResponse(requestId, code, message),
  internalErrorResponse,
  rememberPackagePaths: () => {
    rememberPackagePaths();
  },
});
