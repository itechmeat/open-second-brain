import { defaultConfigPath } from "../../core/config.ts";
/**
 * `brain_context` (task 3.19): the active-digest regeneration the agent
 * context opens with, with the standing-rules and scoped-rules blocks it
 * renders and the counts it reports. Split from `context-tools.ts`;
 * registration happens through that module's registry, which preserves
 * the public CONTEXT_TOOLS surface.
 */

import { MissingOperationError } from "../../core/paths/index.ts";
import { processDirsEnv, loadVaultPathField } from "../../core/runtime/index.ts";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { brainDirsOf, brainStandingRulesPath } from "../../core/brain/paths.ts";
import {
  BRAIN_ACTIVE_FILE,
  BRAIN_SCOPED_RULES_DIR,
  BRAIN_STANDING_RULES_FILE,
} from "../../core/brain/path-constants.ts";
import { BRAIN_ROOT_REL } from "../../core/fs/index.ts";
import {
  readStandingRules,
  renderStandingRules,
  renderStandingRulesFailure,
} from "../../core/rules/standing-rules.ts";
import type { StandingRules } from "../../core/rules/index.ts";
import {
  loadBrainConfig,
  resolveScopedRulesMaxChars,
  resolveStandingRulesMaxChars,
} from "../../core/brain/policy/config-exports.ts";
import { readScopedRules, SCOPED_RULES_HEADER } from "../../core/rules/scoped-rules.ts";
import type { ScopedRuleIdentity, ScopedRules } from "../../core/rules/index.ts";
import { projectKeyOf } from "../../core/brain/project-identity.ts";
import { resolveHostScope, type HostDeviceInput } from "../../core/brain/scope-identity.ts";
import { ConfigReadError } from "../../core/paths/index.ts";
import { callerLinkConfigPaths, readDeviceId, resolveDeviceId } from "../../core/config.ts";
import type { BrainConfig } from "../../core/brain/types.ts";
import { openRules } from "../../core/rules/index.ts";
import type { RegenerateActiveResult } from "../../core/rules/index.ts";
import { computeMaintenanceOverdueFlag } from "../../core/delivery/status.ts";
import { GATE_MODE } from "../../core/integrity/index.ts";
import { TRANSPORT_REACH } from "../../core/paths/index.ts";
import { parseFrontmatter, parseFrontmatterText } from "../../core/vault.ts";
import { withoutPrivateParts } from "../../core/redactor.ts";
import {
  purposeLine,
  readVaultInstructionFile,
  readVaultPurpose,
  type VaultInstructionReach,
} from "../../core/brain/vault-instruction-file.ts";
import { readPinnedContext } from "../../core/delivery/pinned.ts";
import { VaultUnexaminableError } from "../../core/fs/index.ts";
import { openPulse } from "../../core/pulse/index.ts";
import { openMaintenance } from "../../core/maintenance/index.ts";
import { servedPulseWebAddress } from "../../core/pages/index.ts";
import {
  contextReach,
  contextVault,
  type ServerContext,
  type VaultMissing,
  type VaultUnreachable,
  openRulePolicy,
} from "../tool-contract.ts";
import { pageTextAt } from "../../core/sources/provenance/reach-read.ts";
import type { ArtifactRefView } from "../../core/brain/artifact-ref-view.ts";
import { reachView } from "../../core/sources/reach-view.ts";
import { deliveryView, requestRefView, rulesShown } from "./reach-events.ts";
import { readableAtContextReach, readableAtContextReachOrUndefined } from "./reach-readable.ts";
import { holdsDeviceRoot, pathsForCaller, toolPath } from "./device-path.ts";
import {
  appendPinnedToContextContent,
  serializePinnedContext,
  shapedPinnedContent,
} from "./context-pinned-tools.ts";

export type BrainContextCounts = RegenerateActiveResult["counts"];

export const EMPTY_CONTEXT_COUNTS: BrainContextCounts = {
  confirmed: 0,
  quarantine: 0,
  retired_recent: 0,
  most_applied_30d: 0,
};

/**
 * The pulse block of the server's group, or "" with the name of the member
 * on standard error when the board lacks an operation: the rules of the
 * answer never wait for the board.
 */
async function pulseBlockOf(ctx: ServerContext, vault: string | null): Promise<string> {
  const { pulseViewOperations } = await openMaintenance().pulse();
  const { pulseSessionBlock } = await openPulse().block();
  try {
    return pulseSessionBlock({
      vault,
      workspaceDir: ctx.ruleScope?.workspaceDir ?? null,
      view: await pulseViewOperations(),
      webAddress: servedPulseWebAddress,
      ...(ctx.configPath !== null ? { configPath: ctx.configPath } : {}),
    });
  } catch (err) {
    if (!(err instanceof MissingOperationError)) throw err;
    process.stderr.write(`brain_context: ${err.message}\n`);
    return "";
  }
}

/**
 * Pull-bootstrap of `Brain/active.md` + the active-preference counts.
 * Built for runtimes that have no `SessionStart` hook (Cursor, Aider,
 * raw Claude API): one tool call gives the agent the same shortcut card
 * the SessionStart-aware runtimes get injected automatically.
 *
 * Not a pure read: the bootstrap path calls `regenerateActive`, which
 * writes `Brain/active.md` whenever the on-disk body is absent or
 * stale, so the tool classifies `write` (write-mode-dominant,
 * `tool-contract.ts`) and the stdio transport never runs two bootstrap
 * calls beside each other on the concurrent read path. For a token that
 * may only read it is one: the digest is rendered in memory and the file,
 * stale or absent, is left as it is.
 *
 * Behaviour matrix:
 *   - Brain/ absent           → present:false, zero counts, and content
 *                               carrying the standing-rules block or the
 *                               statement that it could not be read (empty
 *                               for the ordinary case, where there is no
 *                               such file either).
 *   - Brain/ present, active.md absent → call regenerateActive (idempotent)
 *                                        and read the regenerated file.
 *   - Brain/ present, active.md fresh  → idempotent regenerate leaves an
 *                                        equal body on disk; the on-disk
 *                                        body is returned verbatim.
 */
export async function toolBrainContext(ctx: ServerContext): Promise<Record<string, unknown>> {
  const { compiledDigestPath, digestsRenderedOnDemand } = await openRules().digests();
  const { regenerateActive, readerNarrowsActive, renderActiveForReader } =
    await openRules().digests();
  const { vaultPathField } = await loadVaultPathField();
  // `null` on a server with no vault (design D14): the digest renders from
  // the store's folds into the device-local cache, and there is no vault
  // file to read (standing rules, scoped rules, the instruction file).
  const vault = contextVault(ctx);
  const dirs = brainDirsOf(vault);
  // The operator's rules first: whatever the memory layer below does,
  // including a vault this process cannot tell is switched or not, the
  // rules lead the answer or it says why they could not be read.
  const standing =
    ctx.vaultMissing !== undefined
      ? missingVaultStandingBlock(ctx.vaultMissing)
      : vault === null
        ? ctx.vaultUnreachable === undefined
          ? NO_STANDING_BLOCK
          : unreachableStandingBlock(ctx.vaultUnreachable)
        : readStandingBlock(vault);
  const scoped = readScopedBlock(ctx);
  // The pulse block of the server's group (design D11), the text the
  // session start hook injects, for hosts without hooks; "" when empty,
  // with no group or off the store. Computed before the memory layer is
  // looked at, so every return below carries it.
  const pulse = await pulseBlockOf(ctx, vault);
  let activePath: string;
  let onDemand: boolean;
  try {
    // `Brain/active.md` on an unswitched machine; on a store-only one the
    // device-local cache the digest is rendered into on demand (D14 item 7).
    activePath = compiledDigestPath(vault, "active", ctx.configPath ?? undefined);
    onDemand = digestsRenderedOnDemand(vault, ctx.configPath ?? undefined);
  } catch (err) {
    if (!(err instanceof VaultUnexaminableError)) throw err;
    // Neither the legacy tree nor the store can be read as this vault's
    // memory: say so in `error`, beside the rules, never "no memory". The
    // paths are where the legacy layout keeps the files; the pinned
    // context is not read, and `maintenance_overdue` is null (not read).
    return {
      vault_path: vaultPathField(ctx),
      present: false,
      active_path: join(dirs.brain, "active.md"),
      content: prependBlock(standing.text, prependBlock(scoped?.text ?? "", "")),
      counts: EMPTY_CONTEXT_COUNTS,
      generated_at: null,
      pinned: serializePinnedContext(ctx, {
        path: join(dirs.brain, "pinned.md"),
        present: false,
        content: "",
      }),
      maintenance_overdue: null,
      error: err.message,
      pulse,
      ...standingRulesField(ctx, standing),
      ...scopedRulesField(scoped),
    };
  }
  const pinned = readPinnedContext(vault, ctx.configPath);
  // The request's delivery binding, resolved ONCE and used for the active
  // body AND the pinned scratchpad beside it (delivery-trust, lane A): one
  // frontmatter cache serves the whole assembly, instead of the pinned
  // serializer building a second binding per call.
  const delivery = deliveryView(ctx);
  // Bounded to the single newest `Brain/log/` day - see
  // `computeMaintenanceOverdueFlag`'s docblock for the cost bound. This
  // is the always-loaded path, so the full `maintenance_debt` derivation
  // on `computeBrainStatus` never runs here.
  const reach = contextReach(ctx);
  const atReach: { readonly refs?: ArtifactRefView } =
    reach === TRANSPORT_REACH.local ? {} : { refs: reachView(vault, reach) };
  const maintenanceOverdue = computeMaintenanceOverdueFlag(vault, atReach);

  // The operator's standing rules, resolved before anything else this
  // surface assembles - INCLUDING the no-Brain return below. `brain_context`
  // is the pull-mode twin of the SessionStart hook, so the constitution has
  // to lead the content here for exactly the reason it leads the injected
  // payload: on the error branch further down, which zeroes `content` and
  // would otherwise hand a runtime the memory layer's failure and none of
  // the rules that still govern it, and equally on the branch that reports
  // `Brain/` as absent. That probe answers false for a directory it cannot
  // TRAVERSE as well as one that is not there, and it was the one return
  // path that said nothing at all about the rules - the last silent answer
  // on a surface where every other path either carries the block or states
  // why it could not be read.
  // (`standing` above.) The scoped operator rules for the project,
  // harness and host this server was launched for - local reach only, see
  // `readScopedBlock` - are read beside the constitution, before the
  // no-Brain return, for the same reason: the rules govern a session
  // whatever the memory layer did.

  // A store-only machine keeps its memory in the store, `Brain/` or not.
  if (!onDemand && !existsSync(dirs.brain)) {
    return {
      vault_path: vaultPathField(ctx),
      present: false,
      active_path: activePath,
      content: prependBlock(standing.text, prependBlock(scoped?.text ?? "", "")),
      counts: EMPTY_CONTEXT_COUNTS,
      generated_at: null,
      pinned: serializePinnedContext(ctx, pinned, undefined, undefined, {
        shapeBody: true,
        delivery,
      }),
      maintenance_overdue: maintenanceOverdue,
      pulse,
      ...standingRulesField(ctx, standing),
      ...scopedRulesField(scoped),
    };
  }

  let counts: BrainContextCounts = EMPTY_CONTEXT_COUNTS;
  let error: string | undefined;
  const policy = await openRulePolicy();
  const readOnly = ctx.requestIdentity?.readOnly === true;
  try {
    // The SHARED file is regenerated unscoped, always. `active.md` is one
    // file for the whole vault - injected into every agent's SessionStart
    // by `hooks/active-inject.ts` and regenerated unscoped by the
    // `o2b://preferences/active` resource - so narrowing the WRITE to this
    // caller would make it thrash and could drop an agent's own memories
    // from its session start (context-integrity-gates, A3).
    if (!readOnly) {
      counts = regenerateActive(vault, {
        policy,
        configPath: ctx.configPath ?? defaultConfigPath(),
      }).counts;
    }
  } catch (err) {
    error = (err as Error)?.message ?? String(err);
  }

  // After a successful regenerateActive, active.md is guaranteed to
  // exist (the function either wrote it or confirmed an equal body
  // already on disk). A read failure here is an unrelated filesystem
  // race, not a missing-file branch — handle it in the same `error`
  // slot the regenerate failure uses.
  let content = "";
  let generatedAt: string | null = null;
  if (!error && !readOnly) {
    try {
      content = readFileSync(activePath, "utf8");
      const [meta] = parseFrontmatter(activePath);
      const v = meta["generated_at"];
      if (typeof v === "string" && v.trim().length > 0) {
        generatedAt = v;
      }
    } catch (err) {
      error = (err as Error)?.message ?? String(err);
      content = "";
      generatedAt = null;
    }
  }
  // What this ONE caller is handed, not what is on disk, answers at its
  // reach and under the owner gate. This surface takes no arguments, so
  // `ServerContext.agentName` is its only source of identity and the
  // minted reach its only source of distance. A preference or retired
  // record the caller cannot read is absent from its digest - principle,
  // counts and most-applied entry alike. A local caller with no enforced
  // owner scope keeps the file's own bytes; any other caller gets the
  // reader render, decided on its reach rather than on what is withheld,
  // and stamped with the generation already on disk. A token that may only
  // read always gets the render: nothing above brought the file up to date.
  if (!error) {
    let isNarrowed = true;
    try {
      const configPath = ctx.configPath ?? defaultConfigPath();
      // The name of the caller may be what cannot be read below: with an
      // enforced owner scope it could be anyone.
      const gate = policy.loadIntegrityConfigSafe(vault, configPath).owner_scope_delivery;
      isNarrowed = contextReach(ctx) !== TRANSPORT_REACH.local || gate === GATE_MODE.fail;
      const readable = readableAtContextReachOrUndefined(ctx);
      // With a vault the uses are judged by the owner gate too, as in
      // `brain_query`; with none every page is a store record.
      const judge = atReach.refs !== undefined && vault !== null ? requestRefView(ctx) : null;
      const refs = judge ?? atReach.refs;
      const reader = {
        policy,
        ...(readable !== undefined ? { readable } : {}),
        restricted: contextReach(ctx) !== TRANSPORT_REACH.local,
        ...(refs === undefined ? {} : { refs, ...(await rulesShown(false, refs, vault)) }),
        ...(ctx.agentName !== undefined ? { agentScope: ctx.agentName } : {}),
      };
      isNarrowed = readerNarrowsActive(vault, reader, configPath);
      if (readOnly) {
        const render = renderActiveForReader(vault, { ...reader, unrefreshed: true }, configPath);
        content = render.document;
        counts = render.counts;
        const stamp = parseFrontmatterText(content)[0]["generated_at"];
        if (typeof stamp === "string" && stamp.trim().length > 0) generatedAt = stamp;
      } else if (isNarrowed) {
        const narrowed = renderActiveForReader(vault, reader, configPath);
        content = narrowed.document;
        counts = narrowed.counts;
      }
    } catch (err) {
      error = (err as Error)?.message ?? String(err);
      // What was read above is the file of every reader, which one with a digest
      // of its own may not see. Any other keeps it beside the error.
      if (isNarrowed) {
        content = "";
        counts = EMPTY_CONTEXT_COUNTS;
        generatedAt = null;
      }
    }
  }

  // Constitution first, then the scoped rules, then the memory body -
  // and the body is shaped BEFORE the assembly (delivery-trust, lane A):
  // the fence wraps the stored-record bytes only. The constitution and
  // the scoped rules are the operator's own voice delivered local-only,
  // and the pinned scratchpad shapes through the same binding beside
  // this assembly, so neither slips past the fence the body carries.
  // An unfetchable body has nothing to fence: the pinned scratchpad's
  // shaper skips empty bodies, and the main body answers the same way
  // instead of wrapping an empty block in the fence.
  if (content.length > 0) {
    content = delivery.shape(content, `${BRAIN_ROOT_REL}/${BRAIN_ACTIVE_FILE}`);
  }
  content = prependBlock(standing.text, prependBlock(scoped?.text ?? "", content));
  content = appendPinnedToContextContent(content, shapedPinnedContent(ctx, pinned, delivery));

  // Optional vault-root instruction file (v0.10.17). Absent file =
  // field omitted so hosts that strip unknown fields stay
  // byte-identical.
  //
  // A THROW IS NOT AN ABSENCE. This used to be `catch { null }`, which
  // put an operator configuration error - an absolute path, a `..`
  // segment, an empty name - and an unreadable file on the same wire as
  // a vault that simply has no instruction file: the field vanished and
  // nothing said why. The reason now rides its own key, so the
  // enrichment stays best-effort without being silent.
  //
  // Below local reach the file answers as any page does: a private one is
  // not there, and a private region gives way to its placeholder.
  let vaultInstruction: ReturnType<typeof readVaultInstructionFile> = null;
  let vaultInstructionError: string | undefined;
  try {
    vaultInstruction =
      vault === null
        ? null
        : readVaultInstructionFile(
            vault,
            ctx.configPath ?? defaultConfigPath(),
            undefined,
            vaultInstructionReach(ctx, vault),
          );
  } catch (err) {
    vaultInstructionError = (err as Error)?.message ?? String(err);
  }

  return {
    vault_path: vaultPathField(ctx),
    present: true,
    active_path: activePath,
    content,
    counts,
    generated_at: generatedAt,
    pinned: serializePinnedContext(ctx, pinned, undefined, undefined, {
      shapeBody: true,
      delivery,
    }),
    maintenance_overdue: maintenanceOverdue,
    ...(error ? { error } : {}),
    pulse,
    ...standingRulesField(ctx, standing),
    ...scopedRulesField(scoped),
    ...(vaultInstruction
      ? {
          vault_instruction: {
            path: vaultInstruction.path,
            content: vaultInstruction.content,
            lines: vaultInstruction.lines,
          },
        }
      : {}),
    ...(vaultInstructionError !== undefined
      ? { vault_instruction_error: vaultInstructionError }
      : {}),
  };
}

/** What the caller may see of the instruction file; at local reach all of it. */
function vaultInstructionReach(
  ctx: ServerContext,
  vault: string,
): VaultInstructionReach | undefined {
  return contextReach(ctx) === TRANSPORT_REACH.local
    ? undefined
    : { readable: textReadableFor(ctx, vault), shown: withoutPrivateParts };
}

/**
 * The purpose of the served vault as the handshake shows it to this caller,
 * or `null`. Throws where the instruction file cannot be read.
 */
export function vaultPurposeFor(ctx: ServerContext): string | null {
  const vault = contextVault(ctx);
  if (vault === null) return null;
  const configPath = ctx.configPath ?? undefined;
  const raw = readVaultPurpose(
    vault,
    configPath ?? defaultConfigPath(),
    vaultInstructionReach(ctx, vault),
  );
  if (raw === null) return null;
  const reach = contextReach(ctx);
  return purposeLine(
    raw,
    (line) => pathsForCaller(line, vault, reach, configPath),
    (line) => holdsDeviceRoot(line, vault, reach, configPath),
  );
}

/** Whether the caller may read a page whose text can be read: a mark in any other file would be missed. */
function textReadableFor(ctx: ServerContext, vault: string): (rel: string) => boolean {
  const readable = readableAtContextReach(ctx);
  return (rel) => readable(rel) && pageTextAt(vault, rel, new Map()) !== null;
}

/**
 * The standing-rules block and the record behind it, or neither.
 *
 * The two travel together because the response reports them in two
 * different places - the block is prepended to `content`, the record
 * becomes the `standing_rules` key - and a read that FAILED produces a
 * block but no record: there is no path/content/truncated triple to
 * report for bytes nobody could read, and the block itself is what says
 * so in words the agent will read.
 */
export interface StandingBlock {
  readonly text: string;
  readonly rules: StandingRules | null;
}

export const NO_STANDING_BLOCK: StandingBlock = Object.freeze({ text: "", rules: null });

/**
 * The standing-rules block for a vault that cannot be reached: the shape a
 * failed read has (`renderStandingRulesFailure`) - the path, the reason and
 * the statement that no rules are in force.
 *
 * The rules are NOT read from the store. The store holds the operator's
 * memories (preferences, lessons, context packs); the operator's rules live
 * in the vault, and a vault that cannot be reached is a vault whose rules
 * are unknown - never "there are none".
 *
 * The path is vault-relative, and it is built textually rather than
 * through `brainStandingRulesPath`: that helper resolves the path inside
 * the vault, which is exactly what cannot be done with a vault that cannot
 * be examined. The vault itself is named in the reason.
 */
function unreachableStandingBlock(unreachable: VaultUnreachable): StandingBlock {
  const path = `${BRAIN_ROOT_REL}/${BRAIN_STANDING_RULES_FILE}`;
  return Object.freeze({
    text: renderStandingRulesFailure(path, new Error(unreachable.reason)),
    rules: null,
  });
}

/**
 * The block for a vault whose folder is not there: the notice, in the
 * `UNAVAILABLE:` shape the other unreadable case uses, so the leading
 * slot of the content says what is wrong with the machine instead of
 * reporting an empty brain.
 *
 * The operator's rules are in that folder, so they are unknown here -
 * never "there are none". The notice carries that, and the remedy.
 */
function missingVaultStandingBlock(missing: VaultMissing): StandingBlock {
  return Object.freeze({
    text: `UNAVAILABLE: ${missing.notice} No standing rules are in force this session.`,
    rules: null,
  });
}

/**
 * The scoped-rules block for a vault that cannot be reached: the scoped
 * block's own shape - its header and an `UNAVAILABLE:` line - naming the
 * reason the vault is out of reach.
 */
function unreachableScopedRules(unreachable: VaultUnreachable): ScopedRules {
  return Object.freeze({
    identity: Object.freeze({ project: null, harness: null, host: null }),
    files: Object.freeze([]),
    text: [
      SCOPED_RULES_HEADER,
      `UNAVAILABLE: ${BRAIN_ROOT_REL}/${BRAIN_SCOPED_RULES_DIR} could not be read ` +
        `(${unreachable.reason}). No scoped operator rules are in force this session.`,
    ].join("\n\n"),
  });
}

export function readStandingBlock(vault: string): StandingBlock {
  const path = brainStandingRulesPath(vault);
  let cfg: BrainConfig | null = null;
  try {
    cfg = loadBrainConfig(vault, defaultConfigPath());
  } catch {
    // A `_brain.yaml` this surface cannot read resolves the cap to its
    // default; the config failure itself surfaces through the `error`
    // slot that the regenerate arm above already populates.
  }
  try {
    const rules = readStandingRules(vault, {
      platformDirsEnv: processDirsEnv(),
      maxChars: resolveStandingRulesMaxChars(cfg),
    });
    if (rules === null) return NO_STANDING_BLOCK;
    return Object.freeze({ text: renderStandingRules(rules), rules });
  } catch (err) {
    return Object.freeze({ text: renderStandingRulesFailure(path, err), rules: null });
  }
}

/**
 * The optional `standing_rules` key, or nothing.
 *
 * Both return shapes spread it from here so the two cannot disagree about
 * when the key appears. It is omitted for a vault whose operator wrote no
 * rules AND for a read that failed - the failure has no path/content/
 * truncated triple to report, and the block inside `content` is what says
 * so in words.
 */
export function standingRulesField(
  ctx: ServerContext,
  standing: StandingBlock,
): Record<string, unknown> {
  if (standing.rules === null) return {};
  return {
    standing_rules: {
      path: toolPath(ctx, standing.rules.path),
      content: standing.rules.text,
      truncated: standing.rules.truncated,
    },
  };
}

/** Put a block at the head of the content, or leave the content alone. */
export function prependBlock(block: string, content: string): string {
  if (block.length === 0) return content;
  const trimmed = content.trimStart();
  return trimmed.length === 0 ? `${block}\n` : `${block}\n\n${trimmed}`;
}

/**
 * The scoped operator rules rendered for this server's scope, or nothing.
 *
 * LOCAL REACH ONLY. The scope is resolved from facts about the process
 * that serves the call - the directory it was launched in, the harness
 * its registration names, the device it runs on - and at remote reach
 * none of them describes the caller. So at remote reach nothing is read
 * at all: not the files, not the pointer, not the device id, and the
 * answer is byte-identical whether or not any scoped file exists.
 *
 * The identity comes from {@link ServerContext.ruleScope} and the device
 * id; no argument of this tool can name it (the tool takes none).
 */
export function readScopedBlock(ctx: ServerContext): ScopedRules | null {
  if (contextReach(ctx) !== TRANSPORT_REACH.local) return null;
  // Scoped rules are vault files; a server with no vault has none. A
  // server whose vault cannot be reached says why it has none.
  if (contextVault(ctx) === null) {
    return ctx.vaultUnreachable === undefined ? null : unreachableScopedRules(ctx.vaultUnreachable);
  }
  let host: { readonly host: string | null; readonly unreadable: boolean };
  try {
    const device: HostDeviceInput = (() => {
      try {
        // A token that may only read mints no id into the configuration:
        // without one no host file can match, as with the id opted out.
        const deviceId =
          ctx.requestIdentity?.readOnly === true
            ? (readDeviceId(ctx.configPath) ?? "")
            : resolveDeviceId(ctx.configPath ?? undefined);
        return { kind: "resolved", deviceId };
      } catch (err) {
        if (err instanceof ConfigReadError) return { kind: "unreadable" };
        throw err;
      }
    })();
    host = resolveHostScope(device);
  } catch {
    // A device id that cannot be resolved for any other reason (a config
    // home that cannot be created, say) must not take the bootstrap
    // surface down with it. It matches no host file, and the block says
    // so when there is a host file it could have matched.
    host = { host: null, unreadable: true };
  }
  const identity: ScopedRuleIdentity = {
    project: projectKeyOf(ctx.ruleScope?.workspaceDir ?? null, ctx.vault, {
      configPaths: callerLinkConfigPaths(),
    }),
    harness: ctx.ruleScope?.harness ?? null,
    host: host.host,
  };
  let rules: ScopedRules;
  try {
    rules = readScopedRules(ctx.vault, identity, {
      platformDirsEnv: processDirsEnv(),
      maxChars: scopedRulesMaxChars(ctx.vault),
      hostUnreadable: host.unreadable,
    });
  } catch {
    // The reader renders every per-file failure as an `UNAVAILABLE:` line
    // and does not throw for one; anything that still escapes it must not
    // take the constitution and the memory layer down with the scoped block.
    return null;
  }
  return rules.text.length === 0 ? null : rules;
}

/**
 * The configured cap, or its default when `_brain.yaml` cannot be read
 * (that failure surfaces through the regenerate arm's `error` slot, as
 * for the constitution's cap).
 */
export function scopedRulesMaxChars(vault: string): number {
  let cfg: BrainConfig | null = null;
  try {
    cfg = loadBrainConfig(vault, defaultConfigPath());
  } catch {
    // absorbed - see above
  }
  return resolveScopedRulesMaxChars(cfg);
}

/**
 * The optional `scoped_rules` key, or nothing: present only when a file
 * matched or the host notice applies, so a vault with no scoped rules -
 * and every remote caller - keeps today's bytes.
 */
export function scopedRulesField(scoped: ScopedRules | null): Record<string, unknown> {
  if (scoped === null) return {};
  return {
    scoped_rules: {
      scope: {
        project: scoped.identity.project,
        harness: scoped.identity.harness,
        host: scoped.identity.host,
      },
      files: scoped.files.map((file) => ({
        path: file.path,
        axis: file.axis,
        truncated: file.truncated,
      })),
    },
  };
}
