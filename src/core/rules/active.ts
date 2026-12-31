/**
 * `Brain/active.md` — the auto-generated active-preferences digest.
 *
 * The file is a derived view of `Brain/preferences/` (status `confirmed`
 * and `quarantine`) plus the three most recent entries in
 * `Brain/retired/`. It is regenerated at the tail of every `dream`
 * pass and after CLI verbs that mutate preferences directly (pin,
 * unpin, future reject). It is read by:
 *
 *   - the SessionStart / PostCompact hook → injected as
 *     `additionalContext` so the agent sees current rules at the start
 *     of every session and after `/compact`;
 *   - the MCP resource `o2b://preferences/active` so MCP-capable hosts
 *     can pull it on demand.
 *
 * Properties:
 *
 *   - **Pure derivation.** No LLM, no network, no clock-dependent
 *     content beyond the `generated_at` stamp. Identical inputs
 *     produce identical *bodies* — the function only varies the
 *     frontmatter timestamp.
 *   - **Idempotent write.** The body (everything below the
 *     frontmatter) is compared against the existing file's body
 *     before writing. When equal, the file is left untouched so a
 *     no-op `dream` rerun does not bump mtime or cause Obsidian to
 *     re-render the open tab.
 *   - **Atomic write.** Uses `atomicWriteFileSync` so a crash
 *     mid-render leaves the previous version intact.
 *
 * Anchored in the v0.9.1 plan ("Brain/active.md + SessionStart /
 * PostCompact hook + MCP resources") which closes BRAIN-FUT-006.
 */

import { readSource } from "../store/read/read-context.ts";
import { configuredStore, readEntitiesOf } from "../store/read/store-entities.ts";
import { foldRuleSubjects, heldBackFromAboutMe } from "./rule-subject.ts";
import { readRuleSummary } from "./rule-subject-summary.ts";
import { legacyVaultOf } from "../brain/no-vault.ts";
import { existsSync, mkdirSync, readdirSync, readFileSync } from "node:fs";
import { dirname, posix } from "node:path";

import { atomicWriteFileSync } from "../fs-atomic.ts";
import { withPrivateShown } from "../store/caller-reach.ts";
import { keepHeldFieldsInText, parseFrontmatter, readPageToReplace } from "../vault.ts";
import type { ArtifactRefView } from "../brain/artifact-ref-view.ts";
import type { RuleShown } from "./confidence.ts";
import { computeMostApplied, type MostAppliedEntry } from "./most-applied.ts";
import { MOST_APPLIED_LIMIT_DEFAULT, MOST_APPLIED_WINDOW_DAYS_DEFAULT } from "../paths/index.ts";

import {
  compiledDigestPath,
  digestCachePath,
  digestsRenderedOnDemand,
} from "./compiled-digest-path.ts";
import { legacyMemoryPage, type MemoryPage, storeMemoryPages } from "./memory-pages.ts";
import { withLogReadPass, type LogReading } from "../audit/log-days.ts";
import { parseRetiredMeta } from "./preference.ts";
import { collectPreferences, resolveOwnerScopeDelivery } from "./preferences-collect.ts";
import { SUPERSEDED_BY_KEY, resolveChainTip, type ChainLookup } from "../paths/index.ts";
import { buildChainLookup } from "./lifecycle/tombstone-read.ts";
import { filterExpired } from "./expiration.ts";

import { BRAIN_TOMBSTONE_STATUS } from "../paths/index.ts";
import { BRAIN_PREFERENCES_REL, BRAIN_RETIRED_REL } from "../brain/path-constants.ts";
import { brainActivePath, brainDirs, brainDirsOf } from "../brain/paths.ts";
import { assertVaultIdentityForWrite } from "../brain/vault-identity.ts";

import {
  BRAIN_PREFERENCE_STATUS,
  type BrainPreference,
  type BrainRetired,
} from "../brain/types.ts";
import { isoSecondAt, withConfigFile } from "../paths/index.ts";
import type { RulePolicyPort } from "../brain/policy/index.ts";
import { chainVerdict, isPreferenceVisible } from "../paths/index.ts";
import { sortByProvenanceTrust } from "../text/index.ts";

/** The policy operations the active digest reads from its caller. */
export type ActivePolicy = Pick<
  RulePolicyPort,
  "loadBrainConfig" | "loadGuardrailsConfigSafe" | "loadIntegrityConfigSafe"
>;

const RECENTLY_RETIRED_COUNT = 3;

const FRONTMATTER_KIND = "brain-active";

export interface RegenerateActiveOptions {
  /** The policy operations the module takes from its caller. */
  readonly policy: ActivePolicy;
  /** The machine config path host or entry code resolved. */
  readonly configPath: string;
  /** Wall clock for `generated_at`. Defaults to `new Date()`. */
  readonly now?: Date;
  /** The caller's own reading of the log, shared with its other readers. */
  readonly reading?: LogReading;
}

/**
 * Options for the RENDER, which — unlike the write — may be narrowed to a
 * single agent's view.
 */
export interface RenderActiveOptions extends RegenerateActiveOptions {
  /**
   * Owner scope for delivery isolation (context-integrity-gates, Unit
   * A). Enforced only when `integrity.owner_scope_delivery` is `fail`;
   * omitted, or under the default `off`, nothing is filtered and the
   * output is byte-identical to a vault without the gate.
   *
   * Deliberately absent from {@link RegenerateActiveOptions}: `active.md`
   * is ONE file shared by every agent on the vault, injected into every
   * SessionStart by `hooks/active-inject.ts` and regenerated unscoped by
   * the `o2b://preferences/active` MCP resource. A per-request visibility
   * filter that reached the write would make the file thrash between
   * narrowed and complete, and an agent could lose its OWN memories from
   * session start because another agent read the vault last.
   */
  readonly agentScope?: string;
  /**
   * `generated_at` stamp for the rendered frontmatter. Defaults to
   * {@link isoSecond} of `now`. A read-time render passes the stamp
   * already on disk so its document describes the same generation the
   * shared file does.
   */
  readonly generatedAt?: string;
  /**
   * May the reader see the record at this vault-relative path? A record
   * it may not is treated as absent: its line, its count and its place in
   * the most-applied list all go, exactly as if the file did not exist.
   * Omitted, nothing is filtered. Like {@link agentScope}, it never
   * reaches the shared write.
   */
  readonly readable?: (rel: string) => boolean;
  /**
   * The reader is below local reach: the most-applied counts leave out
   * events of the store's `private` partition. Never reaches the write.
   */
  readonly withholdsPrivate?: boolean;
  /**
   * The reader's view of the log: a use beside a page it hides is not among
   * the most-applied counts. Never reaches the write.
   */
  readonly refs?: ArtifactRefView;
  /** Gives a rule as this reader may see it. Never reaches the write. */
  readonly ruleShown?: RuleShown;
}

/** Who is reading the shared digest: the two read-time narrowings. */
export interface ActiveReaderOptions extends Pick<
  RenderActiveOptions,
  "policy" | "reading" | "readable" | "refs" | "ruleShown" | "agentScope"
> {
  /**
   * The reader arrived below local reach. Such a reader is always handed
   * the in-memory render, never the file: whether a record is withheld
   * from it must not decide between a fresh render and a file that may
   * be stale, or the choice itself tells it the record exists.
   */
  readonly restricted?: boolean;
  /**
   * Nobody brought the file up to date for this reader, who may only read:
   * the stamp on disk is reused only while the file still says what a
   * render says now, and never for a reader something may be withheld from
   * ({@link readerNarrowsActive}): its stamp would tell that a record it
   * cannot see changed.
   */
  readonly unrefreshed?: boolean;
}

/** A rendered digest that has NOT been written anywhere. */
export interface ActiveRender {
  /** Body only, no frontmatter — what the idempotency check compares. */
  readonly body: string;
  /** Frontmatter + body: exactly the bytes a write would store. */
  readonly document: string;
  readonly counts: RegenerateActiveResult["counts"];
}

export interface RegenerateActiveResult {
  /** Absolute path of the written file. */
  readonly path: string;
  /** Whether the rendered body differed from the previous file content. */
  readonly changed: boolean;
  readonly counts: {
    readonly confirmed: number;
    readonly quarantine: number;
    readonly retired_recent: number;
    /**
     * Length of the `Most-applied (30d)` section in this render
     * pass. Zero when no `apply-evidence (result: applied)` events
     * lie inside the trailing 30-day window or no preference still
     * maps to one. `brain_context` echoes this through to MCP
     * clients so they can render a counts ribbon without parsing
     * the markdown body.
     */
    readonly most_applied_30d: number;
  };
}

/**
 * Render the active digest WITHOUT writing it.
 *
 * The read-time half of this module. `active.md` is a single file shared
 * by every agent on the vault, so a scope-narrowed view has to be
 * produced here and delivered to the one caller that asked for it —
 * never persisted. {@link regenerateActive} is the write, and it never
 * takes a scope.
 *
 * Errors thrown by individual preference / retired parsers are caught
 * and the offending file is omitted from the render. This does not raise
 * on parse failures because a single corrupted frontmatter must not break
 * the agent's view of every healthy rule. Corruption is the domain of
 * `brain_doctor`; this render's job is to surface what is knowable.
 */
export function renderActive(vault: string | null, opts: RenderActiveOptions): ActiveRender {
  return withConfigFile(opts.configPath, () => renderActiveAt(vault, opts));
}

function renderActiveAt(
  vault: string | null,
  opts: RenderActiveOptions,
  expirationNow?: Date,
): ActiveRender {
  const now = opts.now ?? new Date();

  const readable = opts.readable ?? READ_EVERYTHING;
  const { ruleShown } = opts;
  const stored = filterExpired(
    readActivePreferences(vault, opts.agentScope, readable, opts.configPath, opts.policy),
    { now: expirationNow ?? now },
  );
  const preferences =
    ruleShown === undefined ? stored : stored.map((preference) => ruleShown(preference));
  // Only the id, the reason and the date of a retired rule are rendered:
  // nothing `ruleShown` would change.
  const retiredRecent = readRecentlyRetired(
    vault,
    RECENTLY_RETIRED_COUNT,
    opts.agentScope,
    readable,
    opts.configPath,
    opts.policy,
  );

  // Confirmed prefs sort by confidence then id. When provenance trust
  // ordering is on, re-rank stated > deduced > inferred as the primary key
  // (stable, so the confidence order is preserved within a trust band). Off
  // by default -> byte-identical.
  const order = digestOrder(vault, opts.withholdsPrivate === true, opts.configPath);
  const confirmedByConfidence = preferences
    .filter((p) => p.status === BRAIN_PREFERENCE_STATUS.confirmed)
    .toSorted((a, b) => compareForDigest(a, b, order));
  const confirmed = sortByProvenanceTrust(
    confirmedByConfidence,
    opts.policy.loadGuardrailsConfigSafe(vault, opts.configPath).provenance_trust_ordering,
  );
  const quarantine = preferences
    .filter((p) => p.status === BRAIN_PREFERENCE_STATUS.quarantine)
    .toSorted(sortByIdAscending);

  // Read window/limit from `_brain.yaml:active.most_applied_*`. The
  // strict loader throws when the file is ABSENT too, and a vault that
  // has never run `brain init` must still get its digest, so that case
  // lands on the defaults here.
  //
  // The catch only ever sees that case: an unreadable `_brain.yaml`
  // already raised out of `loadGuardrailsConfigSafe` above, which is
  // deliberate - a config the operator wrote but broke must not quietly
  // resolve to defaults on a surface the agent reads as its rule set.
  let windowDays = MOST_APPLIED_WINDOW_DAYS_DEFAULT;
  let limit = MOST_APPLIED_LIMIT_DEFAULT;
  try {
    const cfg = opts.policy.loadBrainConfig(vault, opts.configPath);
    if (cfg.active?.most_applied) {
      windowDays = cfg.active.most_applied.window_days;
      limit = cfg.active.most_applied.limit;
    }
  } catch {
    // intentional fallback — an uninitialised vault has no config to read
  }

  // Most-applied draws from the active candidates (confirmed +
  // quarantine) only — retired preferences are reported in their own
  // section below and never resurrected through the hot list.
  const mostApplied = computeMostApplied(vault, [...confirmed, ...quarantine], {
    now,
    windowDays,
    limit,
    withholdsPrivate: opts.withholdsPrivate === true,
    ...(opts.refs !== undefined ? { refs: opts.refs } : {}),
    ...(opts.reading !== undefined ? { reading: opts.reading } : {}),
  });

  const body = renderBody({
    confirmed,
    quarantine,
    retiredRecent,
    mostApplied,
    windowDays,
  });

  return {
    body,
    document: renderDocument(body, opts.generatedAt ?? isoSecondAt({ nowMs: now.getTime() })),
    counts: {
      confirmed: confirmed.length,
      quarantine: quarantine.length,
      retired_recent: retiredRecent.length,
      most_applied_30d: mostApplied.length,
    },
  };
}

/**
 * Must this reader be handed the in-memory render rather than the file?
 *
 * Decided on who is reading, never on what is withheld: an enforced owner
 * scope or a restricted reach always renders, so the answer does not
 * depend on whether a record the reader cannot see exists. The common
 * case - a local reader with no enforced scope - is served the file's own
 * bytes, unchanged.
 */
export function readerNarrowsActive(
  vault: string | null,
  opts: ActiveReaderOptions,
  configPath: string,
): boolean {
  if (opts.restricted === true) return true;
  return (
    resolveOwnerScopeDelivery(vault, opts.agentScope, configPath, opts.policy).enforcedScope !==
    null
  );
}

/**
 * The digest as ONE reader may see it, rendered in memory with the
 * `generated_at` stamp already on disk, so the narrowed document names
 * the same generation the shared file does. Nothing is written. Callers
 * ask {@link readerNarrowsActive} first and serve the file otherwise.
 */
export function renderActiveForReader(
  vault: string | null,
  opts: ActiveReaderOptions,
  configPath: string,
): ActiveRender {
  const path = compiledDigestPath(vault, "active", configPath);
  const { restricted, unrefreshed, ...reader } = opts;
  const { policy, reading } = opts;
  const stale =
    unrefreshed === true &&
    (readerNarrowsActive(vault, opts, configPath) ||
      readExistingBody(path) !==
        withPrivateShown(() =>
          renderActive(vault, { policy, configPath, ...(reading && { reading }) }),
        ).body.trim());
  const generatedAt = stale ? null : readGeneratedAt(path);
  return renderActive(vault, {
    ...reader,
    ...(generatedAt !== null ? { generatedAt } : {}),
    withholdsPrivate: restricted === true,
    configPath,
  });
}

/**
 * The bytes of `Brain/active.md` this reader may be handed: the file
 * itself for a local reader with no enforced scope, the reader render
 * otherwise. The file must exist; the caller regenerates it first.
 */
export function readActiveForReader(
  vault: string | null,
  opts: ActiveReaderOptions,
  configPath: string,
): string {
  return readerNarrowsActive(vault, opts, configPath)
    ? renderActiveForReader(vault, opts, configPath).document
    : readFileSync(compiledDigestPath(vault, "active", configPath), "utf8");
}

/**
 * The file a reader of the shared digest reads: `Brain/active.md` on an
 * unswitched machine, as it is; on a store-only machine the device-local
 * cache, rendered first (D14 item 7: the digest is rendered on demand,
 * and the cache keeps its generation while the body is unchanged).
 */
export function activeDigestPathForRead(
  vault: string | null,
  opts: RegenerateActiveOptions,
): string {
  // Everything the render reads below follows the given configuration too.
  return withConfigFile(opts.configPath, () => activeDigestPathUnderConfig(vault, opts));
}

function activeDigestPathUnderConfig(vault: string | null, opts: RegenerateActiveOptions): string {
  if (vault !== null && !digestsRenderedOnDemand(vault)) return brainActivePath(vault);
  // The cached generation stands while a render at its own instant still
  // gives its body: what changed since is time alone, as for a vault file
  // the next dream pass has not rewritten yet. A changed input renders now.
  const path = compiledDigestPath(vault, "active");
  const now = opts.now ?? new Date();
  const stamp = readGeneratedAt(path);
  const stampMs = stamp === null ? Number.NaN : Date.parse(stamp);
  // One read pass: the check render and a regeneration share one log read.
  // The cache is a local reader's file: checked with nothing withheld.
  return withPrivateShown(() =>
    withLogReadPass(() => {
      if (stamp !== null && !Number.isNaN(stampMs)) {
        // Keep the log window at the cached generation, but do not keep serving
        // a preference whose explicit expiration has passed since then.
        const atStamp = renderActiveAt(
          vault,
          { now: new Date(stampMs), policy: opts.policy, configPath: opts.configPath },
          now,
        );
        if (readExistingBody(path) === atStamp.body.trim()) return path;
      }
      return regenerateActive(vault, { now, policy: opts.policy, configPath: opts.configPath })
        .path;
    }),
  );
}

/**
 * Regenerate `<vault>/Brain/active.md`. Returns whether the body
 * actually changed (callers don't need to skip the call themselves —
 * the function makes the right decision internally).
 *
 * The write is ALWAYS unscoped: see {@link RenderActiveOptions.agentScope}
 * for why a per-request visibility filter must not reach this file.
 */
export function regenerateActive(
  vault: string | null,
  opts: RegenerateActiveOptions,
): RegenerateActiveResult {
  return withConfigFile(opts.configPath, () => regenerateUnderConfig(vault, opts));
}

function regenerateUnderConfig(
  vault: string | null,
  opts: RegenerateActiveOptions,
): RegenerateActiveResult {
  const { policy, configPath, reading, now = new Date() } = opts;
  const onDemand = digestsRenderedOnDemand(vault);
  if (!onDemand && vault !== null) assertVaultIdentityForWrite(vault);
  const cached = onDemand || vault === null;
  const path = cached ? digestCachePath(vault, "active") : brainActivePath(vault);
  // The file is shared with every later reader, so it is rendered with
  // nothing withheld even for a caller below local reach (who is served
  // its own render, `renderActiveForReader`).
  const rendered = withPrivateShown(() =>
    renderActive(vault, { now, policy, configPath, ...(reading && { reading }) }),
  );

  // `readExistingBody` returns the trimmed body (parseFrontmatter
  // trims internally), so compare against the trimmed render for an
  // apples-to-apples byte check.
  const existingBody = readExistingBody(path);
  const changed = existingBody === null || existingBody !== rendered.body.trim();
  if (changed) {
    // The device-local cache directory of a store-only machine may not
    // exist yet; the vault's `Brain/` always does when this is reached.
    if (onDemand) mkdirSync(dirname(path), { recursive: true });
    // The cache is this product's own file: an unreadable one is replaced, so
    // a session start gets its digest. The vault's page is a page like any.
    const [held] = cached ? parseFrontmatter(path) : readPageToReplace(path);
    atomicWriteFileSync(path, keepHeldFieldsInText(held, rendered.document), { ownFile: cached });
  }

  return { path, changed, counts: rendered.counts };
}

/**
 * Wrapper around {@link regenerateActive} that swallows failures with a
 * stderr warning. Used by `dream` and `setPinned` — both treat the
 * digest as a derived view: when its write fails (disk full,
 * permissions, etc.), the real state-changing work is still valid
 * and the next call will retry. We don't want a missing summary file
 * to mask the success of the underlying operation.
 *
 * Exported as the single source of truth for fire-and-warn semantics
 * so the same swallow shape isn't copy-pasted at each call site.
 */
export function regenerateActiveQuiet(
  vault: string | null,
  opts: RegenerateActiveOptions & { legacyOnly?: boolean },
): void {
  try {
    if (opts.legacyOnly && digestsRenderedOnDemand(vault, opts.configPath)) return;
    regenerateActive(vault, opts);
  } catch (err) {
    process.stderr.write(`warning: regenerate active.md failed: ${(err as Error).message}\n`);
  }
}

// ----- Scan helpers --------------------------------------------------------

const READ_EVERYTHING = (_rel: string): boolean => true;

/**
 * The `generated_at` stamp of a compiled digest file on disk, or null when
 * absent or unreadable. Shared by the active and lessons reader renders.
 */
export function readGeneratedAt(path: string): string | null {
  if (!existsSync(path)) return null;
  try {
    const [meta] = parseFrontmatter(path);
    const value = meta["generated_at"];
    return typeof value === "string" && value.trim().length > 0 ? value : null;
  } catch {
    // A torn header has no stamp to reuse; the render then stamps its own.
    return null;
  }
}

function readActivePreferences(
  vault: string | null,
  agentScope: string | undefined,
  readable: (rel: string) => boolean,
  configPath: string,
  policy: ActivePolicy,
): BrainPreference[] {
  // With no vault the folders are the store's (design D14).
  const dirs = brainDirsOf(vault);
  // The shared delivery-path walk (context-integrity-gates, Unit A) owns
  // the listing and the parse; a corrupted or status/folder-mismatched
  // file is omitted there, and `brain_doctor` is the surface that flags
  // it. See the module docblock for the rationale.
  const out: BrainPreference[] = [];
  for (const { name, pref } of collectPreferences(dirs.preferences, {
    ownerScope: resolveOwnerScopeDelivery(vault, agentScope, configPath, policy),
  }).entries) {
    if (!readable(posix.join(BRAIN_PREFERENCES_REL, name))) continue;
    // Belief lifecycle suite (t_7d5a3589): a tombstoned (incl.
    // superseded-non-tip) preference remains on disk for audit but
    // never appears in the active-preferences digest.
    if ((pref.status as string) === BRAIN_TOMBSTONE_STATUS) continue;
    out.push(pref);
  }
  return out;
}

function legacyRetiredPages(vault: string | null): MemoryPage[] {
  const root = legacyVaultOf(vault, "readRecentlyRetired");
  const dir = brainDirs(root).retired;
  if (!existsSync(dir)) return [];
  return readdirSync(dir).map((name) => legacyMemoryPage(root, "retired", name));
}

/**
 * Retirement KEEPS ownership (context-integrity-gates, A7): a retired
 * memory is withdrawn from the active set, never published. The gate
 * verdict is resolved exactly as it is for the active preferences, so a
 * vault with the gate off - or a caller with no scope - sees the same
 * list it always did.
 */
function readRecentlyRetired(
  vault: string | null,
  limit: number,
  agentScope: string | undefined,
  readable: (rel: string) => boolean,
  configPath: string,
  policy: ActivePolicy,
): BrainRetired[] {
  // Store pages on a store-only machine; only an unswitched machine
  // resolves (and guards) the legacy folder, so a read never trips the
  // write guard (frozen vault, migration in progress) for a folder it
  // does not read.
  const pages = storeMemoryPages(vault, "retired") ?? legacyRetiredPages(vault);
  const scope = resolveOwnerScopeDelivery(vault, agentScope, configPath, policy).enforcedScope;
  const out: BrainRetired[] = [];
  // The serve-with-correction chain index, built on the first
  // pointer-bearing record and reused for the rest of the walk: a vault
  // whose retired records carry no pointer never pays for it.
  let chainLookup: ChainLookup | null = null;
  for (const page of pages) {
    const name = page.name;
    // Filtered BEFORE the newest-first cut, so a withheld record never
    // pushes a visible one out of the list either.
    if (!name.endsWith(".md") || !readable(posix.join(BRAIN_RETIRED_REL, name))) continue;
    const full = page.path;
    try {
      const retired = parseRetiredMeta(page.read()[0], full);
      if (scope !== null && !isPreferenceVisible(retired, scope)) continue;
      // Serve-with-correction coupling (truth-correctable-time-aware,
      // contract item 3): a retired record whose frontmatter declares a
      // successor - the serveable-retired regime - is digested only
      // beside its resolved, readable chain-tip correction and is
      // omitted fail-closed otherwise. A record with no pointer is not
      // in the predicate's regime and keeps today's rendering.
      const pointer = retired[SUPERSEDED_BY_KEY];
      if (typeof pointer === "string" && pointer.trim() !== "") {
        chainLookup ??= buildChainLookup(vault, readable);
        const verdict = chainVerdict(
          posix.join(BRAIN_RETIRED_REL, name),
          resolveChainTip(pointer, chainLookup),
        );
        if (verdict.action === "drop") continue;
      }
      out.push(retired);
    } catch {
      // Same rationale as readActivePreferences.
    }
  }
  // Newest first; an unparseable date sorts last, and the id breaks ties so
  // the order never depends on how the folder or the store lists its pages.
  const time = (r: BrainRetired): number => {
    const t = Date.parse(r.retired_at);
    return Number.isNaN(t) ? Number.NEGATIVE_INFINITY : t;
  };
  out.sort((a, b) => {
    const ta = time(a);
    const tb = time(b);
    if (ta !== tb) return tb > ta ? 1 : -1;
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  });
  return out.slice(0, limit);
}

// ----- Render helpers ------------------------------------------------------

interface RenderInput {
  readonly confirmed: ReadonlyArray<BrainPreference>;
  readonly quarantine: ReadonlyArray<BrainPreference>;
  readonly retiredRecent: ReadonlyArray<BrainRetired>;
  readonly mostApplied: ReadonlyArray<MostAppliedEntry>;
  readonly windowDays: number;
}

function renderBody(input: RenderInput): string {
  const out: string[] = [];
  out.push("# Active Brain Preferences");
  out.push("");
  out.push("Auto-generated by `dream`. Do not edit — changes will be overwritten.");
  out.push("");

  out.push(`## Confirmed (${input.confirmed.length})`);
  out.push("");
  if (input.confirmed.length === 0) {
    out.push("_No confirmed preferences yet._");
  } else {
    for (const p of input.confirmed) out.push(renderConfirmedLine(p));
  }
  out.push("");

  if (input.mostApplied.length > 0) {
    out.push(`## Most-applied (${input.windowDays}d) (${input.mostApplied.length})`);
    out.push("");
    for (const m of input.mostApplied) out.push(renderMostAppliedLine(m));
    out.push("");
  }

  if (input.quarantine.length > 0) {
    out.push(`## Quarantine (${input.quarantine.length})`);
    out.push("");
    out.push(
      "_Probationary rules — still active, but recent evidence is dominantly negative. One further `violated` evidence event retires the rule._",
    );
    out.push("");
    for (const p of input.quarantine) out.push(renderQuarantineLine(p));
    out.push("");
  }

  if (input.retiredRecent.length > 0) {
    out.push(`## Recently retired (last ${input.retiredRecent.length})`);
    out.push("");
    for (const r of input.retiredRecent) out.push(renderRetiredLine(r));
    out.push("");
  }

  // Trim trailing blank line so consecutive renders compare cleanly.
  while (out.length > 0 && out[out.length - 1] === "") out.pop();
  return out.join("\n") + "\n";
}

function renderConfirmedLine(p: BrainPreference): string {
  const tags: string[] = [];
  if (p.scope) tags.push(`scope: ${p.scope}`);
  tags.push(`confidence: ${p.confidence}${formatConfidenceValueTail(p)}`);
  if (p.pinned) tags.push("pinned");
  return digestEntry(`- \`${p.id}\` (${tags.join(", ")}) — ${p.principle}`);
}

function renderMostAppliedLine(m: MostAppliedEntry): string {
  const p = m.preference;
  const tags: string[] = [];
  if (p.scope) tags.push(`scope: ${p.scope}`);
  // Display label is window-agnostic; the actual window length is in the
  // `## Most-applied (Nd)` section header. The struct field
  // (`MostAppliedEntry.applied_30d`) keeps its v0.10.10 name so internal
  // consumers (MCP counts, e2e tests) don't break.
  tags.push(`applied_in_window: ${m.applied_30d}`);
  // One-liner by design (token-diet): every most-applied preference is
  // confirmed or quarantined, so its principle text is already rendered
  // verbatim in the section above - repeating it here duplicated ~31%
  // of the injected bytes on a real vault.
  return digestEntry(`- \`${p.id}\` (${tags.join(", ")})`);
}

function renderQuarantineLine(p: BrainPreference): string {
  const tags: string[] = [];
  if (p.scope) tags.push(`scope: ${p.scope}`);
  tags.push(`applied: ${p.applied_count} / violated: ${p.violated_count}`);
  if (p.confidence_value !== null) {
    tags.push(`conf: ${p.confidence_value.toFixed(2)}`);
  }
  if (p.pinned) tags.push("pinned");
  return digestEntry(`- \`${p.id}\` (${tags.join(", ")}) — ${p.principle}`);
}

/**
 * Tail rendered next to the confidence band in the `confidence:`
 * metadata. When a commitment tier is set (Belief lifecycle suite, B3),
 * the tier label is rendered in place of the raw confidence float; the
 * band itself is unchanged. When no tier is set, the numeric
 * `confidence_value` is rendered as before (empty when it is `null`, e.g.
 * a legacy preference written before v0.10.3). Unset commitment therefore
 * keeps the output byte-identical to today.
 */
function formatConfidenceValueTail(p: BrainPreference): string {
  if (p.commitment !== undefined) return ` (${p.commitment})`;
  if (p.confidence_value === null) return "";
  return ` (${p.confidence_value.toFixed(2)})`;
}

function renderRetiredLine(r: BrainRetired): string {
  const date = r.retired_at.slice(0, 10);
  return digestEntry(`- \`${r.id}\` — ${r.retired_reason} on ${date}`);
}

function renderDocument(body: string, generatedAt: string): string {
  const lines: string[] = [
    "---",
    `kind: ${FRONTMATTER_KIND}`,
    `generated_at: ${generatedAt}`,
    "---",
    "",
    body.trimEnd(),
    "",
  ];
  return lines.join("\n");
}

/** Find an existing stale vault digest using the same body comparison as regeneration. */
export function legacyActiveIsStale(
  vault: string,
  configPath: string,
  path: string,
  now: Date,
  policy: ActivePolicy,
): boolean {
  if (!existsSync(path) || digestsRenderedOnDemand(vault, configPath, { persistSwitch: false })) {
    return false;
  }
  return readExistingBody(path) !== renderActive(vault, { now, policy, configPath }).body.trim();
}

function readExistingBody(path: string): string | null {
  if (!existsSync(path)) return null;
  try {
    const [, body] = parseFrontmatter(path);
    // `parseFrontmatter` returns the body already stripped of the
    // frontmatter block and leading separator newline. We compare
    // against `renderBody`'s output, which also lacks frontmatter —
    // both sides go through the same trim semantics so the
    // idempotency check is byte-correct without bespoke regex work.
    return body;
  } catch {
    return null;
  }
}

/** What the digest order reads from the store beside the rules themselves. */
interface DigestOrder {
  /** Rules about the owner as a person, not held back (`rule-subject.ts`). */
  readonly person: ReadonlySet<string>;
  /** Rules the owner wrote or reworded (a human-authority set). */
  readonly owner: ReadonlySet<string>;
}

const NO_ORDER: DigestOrder = { person: new Set(), owner: new Set() };

/**
 * The person rules and the owner's own rules, from the same source the
 * rules come from, at no extra read of the store:
 *
 *  - a store-only machine: the entity read the rules themselves came from
 *    (`readEntitiesOf`, cached per store until an `events` shard changes),
 *    which keeps the subject records beside the preferences;
 *  - a machine whose rules come from the vault: the device-local rule
 *    summary the nightly pass, the repair worker, `rules classify` and
 *    `rules check` keep (`rule-subject-summary.ts`); never a store read.
 *
 * A reader below local reach (`withholdsPrivate`) is ordered by the
 * records of `shared` only. None when nothing can be read (the order then
 * falls back to the other keys).
 */
function digestOrder(
  vault: string | null,
  withholdsPrivate: boolean,
  configPath?: string,
): DigestOrder {
  try {
    const source = readSource({
      vault,
      ...(configPath !== undefined ? { configPath } : {}),
    });
    if (source.kind === "legacy") {
      const store = configuredStore(configPath);
      const summary = store === null ? null : readRuleSummary(store.storeId);
      if (summary === null) return NO_ORDER;
      return withholdsPrivate
        ? { person: new Set(summary.person_shared), owner: new Set(summary.owner_shared) }
        : { person: new Set(summary.person), owner: new Set(summary.owner) };
    }
    if (source.store === null) return NO_ORDER;
    const entities = readEntitiesOf(source.store);
    const subjectRecords = entities.ruleSubjectRecords
      .filter((e) => !withholdsPrivate || e.partition !== "private")
      .map((e) => e.record);
    const person = new Set<string>();
    for (const [id, subject] of foldRuleSubjects(subjectRecords)) {
      if (
        subject.about === "person" &&
        !heldBackFromAboutMe(subject, entities.preferences.get(id)?.state)
      ) {
        person.add(id);
      }
    }
    const owner = new Set<string>();
    for (const [id, entry] of entities.preferences) {
      if (
        entry.state.history.some(
          (r) =>
            r.kind === "preference-set" &&
            r.body["authority"] === "human" &&
            !(withholdsPrivate && entry.privateRecordIds.has(r.id)),
        )
      ) {
        owner.add(id);
      }
    }
    return { person, owner };
  } catch {
    return NO_ORDER;
  }
}

function timeOf(value: string | null | undefined): number {
  const ms = typeof value === "string" ? Date.parse(value) : Number.NaN;
  return Number.isFinite(ms) ? ms : 0;
}

/**
 * The order of the confirmed rules in the digest: rules about the person
 * first, then confidence (band, then value), and ties broken by the
 * owner's authority, the applied count and the newest confirmation. The
 * id only breaks a full tie, so which rules a session sees first is never
 * decided by the first letter of a slug.
 */
function compareForDigest(a: BrainPreference, b: BrainPreference, order: DigestOrder): number {
  const person = Number(order.person.has(b.id)) - Number(order.person.has(a.id));
  if (person !== 0) return person;
  const bands = { high: 0, medium: 1, low: 2 } as const;
  const band = bands[a.confidence] - bands[b.confidence];
  if (band !== 0) return band;
  const value = (b.confidence_value ?? -1) - (a.confidence_value ?? -1);
  if (value !== 0) return value;
  const owner = Number(order.owner.has(b.id)) - Number(order.owner.has(a.id));
  if (owner !== 0) return owner;
  const applied = (b.applied_count ?? 0) - (a.applied_count ?? 0);
  if (applied !== 0) return applied;
  const newest = timeOf(b.confirmed_at ?? b.created_at) - timeOf(a.confirmed_at ?? a.created_at);
  if (newest !== 0) return newest;
  return a.id.localeCompare(b.id);
}

function sortByIdAscending(a: BrainPreference, b: BrainPreference): number {
  return a.id.localeCompare(b.id);
}

/** A line end with a text after it, whichever of them a reader may split at. */
const CONTINUATION_RE = /(\r\n|[\n\r\u2028\u2029])(?=[^\n\r\u2028\u2029])/g;

/**
 * One entry of `active.md` or `lessons.md` as its renderer writes it: the text
 * of a rule may hold headings and lists of its own, so every line after the
 * first is indented. Only what the renderer writes itself starts at the edge,
 * and whoever reads the digest by lines (the choice of rules, the budget, the
 * delivery ledger) takes no text of a rule for a heading or another entry. In
 * Markdown the text stays part of its list item.
 */
export function digestEntry(text: string): string {
  return text.replace(CONTINUATION_RE, "$1  ");
}
