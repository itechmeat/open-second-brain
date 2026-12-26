/**
 * Dependency-ordered remediation planner + executor (F5).
 *
 * `planRemediation` turns findings into a deterministically-ordered
 * repair plan. Each step is classified `auto-safe` - a deterministic,
 * lossless, reversible repair that needs no human judgment - or
 * `needs-review`. `applyRemediation` mutates nothing under `dryRun`,
 * applies only auto-safe steps otherwise, and refuses past `stepCap`.
 *
 * The brain doctor stays non-mutating: this module is the only writer,
 * and it is invoked through an explicit opt-in path. The single
 * auto-safe action in this release is a content-hash re-stamp - the
 * stored `_content_hash` is bookkeeping derived from the authoritative
 * (principle, scope), so re-deriving it touches one frontmatter field
 * and preserves every byte of body content. Conservative by design:
 * contradictions, stale claims, and concept gaps are always
 * needs-review (better to under-fix than auto-mutate something needing
 * judgment).
 */

import type { DoctorPolicy, DoctorWorkPort } from "../check.ts";
import { chmodSync, existsSync, lstatSync, readdirSync } from "node:fs";
import { inCoreFolder } from "../../../fs/index.ts";
import {
  MissingOperationError,
  requirePolicyOperations,
  withConfigFile,
  type PlatformDirsEnv,
} from "../../../paths/index.ts";
import { join } from "node:path";

import { ensureInsideVault, linkBelow, vaultRelative } from "../../../path-safety.ts";
import {
  FrontmatterEditError,
  editFrontmatterText,
  editPageFrontmatter,
  assertEditable,
  readPageForEdit,
} from "../../../vault.ts";
import { REPAIR_VERDICT, requireRepairCapability } from "../../../audit/applier-capability.ts";
import { computeContentHash, verifyContentHash } from "../../../integrity/index.ts";
import { brainDirs, preferencePath } from "../../paths.ts";
import { assertVaultIdentityForWrite } from "../../vault-identity.ts";
import { acquireLockSync } from "../../sync-lockfile.ts";
import { BRAIN_PREFERENCE_STATUS, type BrainPreference } from "../../types.ts";

export type RemediationClass = "auto-safe" | "needs-review";

/** Canonical hardened modes: owner-only for files and directories. */
const FILE_TARGET_MODE = 0o600;
const DIR_TARGET_MODE = 0o700;
/** Group + other permission bits. Any set = "wider than owner-only". */
const NON_OWNER_MODE_MASK = 0o077;

export interface WidePermissionFinding {
  /** Vault-relative POSIX path of the over-permissioned entry. */
  readonly path: string;
  readonly isDir: boolean;
  /** Current permission bits (`mode & 0o777`). */
  readonly mode: number;
}

export interface RemediationStep {
  /** Finding code this step addresses. */
  readonly code: string;
  /** Machine action discriminant (`restamp-content-hash` | `review`). */
  readonly action: string;
  /** Repair target - a preference slug, id pair, or concept term. */
  readonly target: string;
  readonly classification: RemediationClass;
  /** Human-readable note for the plan preview. */
  readonly detail: string;
}

export interface RemediationPlan {
  readonly steps: ReadonlyArray<RemediationStep>;
  readonly stepCap: number;
}

export interface RemediationFindings {
  /** Confirmed preferences (slug stems) whose `_content_hash` drifted. */
  readonly driftedSlugs: ReadonlyArray<string>;
  readonly contradictions: ReadonlyArray<{ aId: string; bId: string }>;
  readonly staleClaims: ReadonlyArray<{ id: string }>;
  readonly conceptGaps: ReadonlyArray<{ term: string }>;
  /**
   * Brain/ entries whose POSIX mode is wider than owner-only (D2). Optional
   * so existing callers stay valid; absent is treated as an empty list.
   */
  readonly widePermissions?: ReadonlyArray<WidePermissionFinding>;
}

export interface PlanRemediationOptions {
  /** Maximum number of auto-safe steps `applyRemediation` will apply. */
  readonly stepCap: number;
}

/** What the search for drifted hashes reads of the rules. */
type DriftReads = Pick<
  DoctorPolicy,
  "memoryFromStore" | "parsePreference" | "storePreferenceRecords"
>;

const DRIFT_MEMBERS = Object.freeze([
  "memoryFromStore",
  "parsePreference",
  "storePreferenceRecords",
] as const satisfies ReadonlyArray<keyof DriftReads>);

/** What the re-stamp of a content hash reads and writes of the rules. */
type RestampOperations = Pick<
  DoctorWorkPort,
  | "loadPreference"
  | "parsePreference"
  | "preferenceLockTarget"
  | "preferencesStoreOnly"
  | "routePreferencePage"
>;

const RESTAMP_MEMBERS = Object.freeze([
  "loadPreference",
  "parsePreference",
  "preferenceLockTarget",
  "preferencesStoreOnly",
  "routePreferencePage",
] as const satisfies ReadonlyArray<keyof RestampOperations>);

export interface ApplyRemediationOptions {
  /** The operations a re-stamp calls, from the caller. */
  readonly policy: RestampOperations;
  /** When true, compute the outcome but make no writes. */
  readonly dryRun: boolean;
  /** The machine config of the repaired brain; absent, the running operation's. */
  readonly configPath?: string;
  /** Platform directories of the host, for the preference lock path. */
  readonly platformDirsEnv: PlatformDirsEnv;
}

export interface RemediationOutcome {
  readonly applied: ReadonlyArray<RemediationStep>;
  readonly skipped: ReadonlyArray<RemediationStep>;
  readonly dryRun: boolean;
}

/** The finding codes this planner emits, spelled once. */
const REMEDIATION_CODE = Object.freeze({
  widePermissions: "wide-permissions",
  contentHashDrift: "content-hash-drift",
  contradictoryPreferences: "contradictory-preferences",
  staleClaim: "stale-claim",
  conceptGap: "concept-gap",
} as const);

// Fixed dependency order: bookkeeping repairs first, then semantic
// review steps. Pinned explicitly so the plan is identical on every
// Syncthing peer.
const CODE_ORDER: ReadonlyMap<string, number> = new Map([
  [REMEDIATION_CODE.widePermissions, 0],
  [REMEDIATION_CODE.contentHashDrift, 1],
  [REMEDIATION_CODE.contradictoryPreferences, 2],
  [REMEDIATION_CODE.staleClaim, 3],
  [REMEDIATION_CODE.conceptGap, 4],
]);

/**
 * The step classification for a finding code, read from the published
 * applier capability table rather than decided here (no-dead-ends, task
 * 8). Before that table existed each applier carried its own private
 * verdict, so "is this auto-fixable?" had three answers that nothing kept
 * in agreement. A code the table does not classify raises
 * `UnclassifiedRepairCodeError` - defaulting it to needs-review would
 * quietly hide a planner and table that had drifted apart.
 */
function classify(code: string): RemediationClass {
  return requireRepairCapability(code).verdict === REPAIR_VERDICT.mechanical
    ? "auto-safe"
    : "needs-review";
}

/**
 * Scan `Brain/preferences/` for confirmed preferences whose stored
 * `_content_hash` no longer matches their live (principle, scope) -
 * the auto-safe re-stamp targets. Returns slug stems (no `pref-`
 * prefix), sorted for determinism. Files that fail to parse are
 * skipped (their schema errors surface through the doctor).
 *
 * `configPath` is the machine config of the scanned brain; absent, the
 * running operation's.
 */
export function collectDriftedSlugs(
  vault: string,
  policy: DriftReads,
  options: { readonly configPath?: string } = {},
): string[] {
  requirePolicyOperations(policy, DRIFT_MEMBERS, "collectDriftedSlugs");
  return withConfigFile(options.configPath, () => driftedUnderConfig(vault, policy));
}

function driftedUnderConfig(vault: string, policy: DriftReads): string[] {
  const dir = brainDirs(vault).preferences;
  // Store-only (task 2.10): the preference fold, by the page's rules.
  const fromStore = policy.memoryFromStore(vault);
  if (!fromStore && !existsSync(dir)) return [];
  const reads: ReadonlyArray<() => BrainPreference> = fromStore
    ? policy.storePreferenceRecords(vault).records.map((r) => () => r.pref)
    : readdirSync(dir)
        .filter((name) => name.endsWith(".md") && name.startsWith("pref-"))
        .map((name) => () => policy.parsePreference(join(dir, name)));
  const out: string[] = [];
  for (const read of reads) {
    try {
      const pref = read();
      // Only confirmed preferences carry a txn-stamped hash; a legacy
      // or unconfirmed pref without one is not a drift target (and
      // verifyContentHash is neutral on absent hashes anyway).
      if (pref.status !== BRAIN_PREFERENCE_STATUS.confirmed) continue;
      if (!pref.content_hash) continue;
      const check = verifyContentHash({
        principle: pref.principle,
        scope: pref.scope,
        content_hash: pref.content_hash,
      });
      if (!check.ok) out.push(pref.id.replace(/^pref-/, ""));
    } catch (err) {
      if (err instanceof MissingOperationError) throw err;
      // schema error - reported by the doctor
    }
  }
  return out.toSorted((a, b) => a.localeCompare(b));
}

export interface CollectWidePermissionsOptions {
  /** Injectable platform for testing; defaults to `process.platform`. */
  readonly platform?: NodeJS.Platform;
  /** Injectable logger for the Windows skip line; defaults to stderr. */
  readonly log?: (message: string) => void;
}

/**
 * Scan `Brain/` for files/dirs whose POSIX mode exposes group/other
 * permissions - the `harden-permissions` targets. Symlinks are skipped
 * (a chmod would touch the link target, not the link), and so are folders
 * of version control and keys, whose files keep the mode their tool gave.
 *
 * On Windows the walk is skipped entirely: POSIX file modes are not
 * meaningful there. Per the no-silent-fallback rule this skip is logged
 * with an explicit reason rather than returning an empty list quietly.
 *
 * Returns findings sorted by path for deterministic plans. Already-tight
 * entries (owner-only) produce no finding, which is what makes the
 * migration idempotent across runs.
 */
export function collectWidePermissions(
  vault: string,
  opts: CollectWidePermissionsOptions = {},
): WidePermissionFinding[] {
  const platform = opts.platform ?? process.platform;
  if (platform === "win32") {
    const log = opts.log ?? ((m: string): void => void process.stderr.write(`${m}\n`));
    log("harden-permissions: skipped on win32 (POSIX file modes are not meaningful)");
    return [];
  }
  const root = brainDirs(vault).brain;
  if (!existsSync(root)) return [];
  const out: WidePermissionFinding[] = [];
  const visit = (abs: string): void => {
    let st;
    try {
      st = lstatSync(abs);
    } catch {
      return;
    }
    // Never chmod through a symlink (it would retarget the link's target).
    if (st.isSymbolicLink()) return;
    const isDir = st.isDirectory();
    if (!isDir && !st.isFile()) return;
    const mode = st.mode & 0o777;
    if ((mode & NON_OWNER_MODE_MASK) !== 0) {
      out.push({ path: vaultRelative(abs, vault), isDir, mode });
    }
    if (isDir) {
      let names: string[];
      try {
        names = readdirSync(abs);
      } catch {
        return;
      }
      for (const name of names) if (!inCoreFolder(name)) visit(join(abs, name));
    }
  };
  visit(root);
  return out.toSorted((a, b) => a.path.localeCompare(b.path));
}

export function planRemediation(
  findings: RemediationFindings,
  opts: PlanRemediationOptions,
): RemediationPlan {
  const steps: RemediationStep[] = [];

  for (const perm of findings.widePermissions ?? []) {
    steps.push({
      code: REMEDIATION_CODE.widePermissions,
      action: "harden-permissions",
      target: perm.path,
      classification: classify(REMEDIATION_CODE.widePermissions),
      detail:
        `chmod ${perm.isDir ? "0700" : "0600"} ${perm.path} ` +
        `(currently ${perm.mode.toString(8).padStart(3, "0")})`,
    });
  }

  for (const slug of findings.driftedSlugs) {
    steps.push({
      code: REMEDIATION_CODE.contentHashDrift,
      action: "restamp-content-hash",
      target: slug,
      classification: classify(REMEDIATION_CODE.contentHashDrift),
      detail: `re-stamp _content_hash for pref-${slug} from its current content`,
    });
  }
  for (const c of findings.contradictions) {
    steps.push({
      code: REMEDIATION_CODE.contradictoryPreferences,
      action: "review",
      target: `${c.aId}|${c.bId}`,
      classification: classify(REMEDIATION_CODE.contradictoryPreferences),
      detail: `reconcile or retire one of [[${c.aId}]] / [[${c.bId}]]`,
    });
  }
  for (const s of findings.staleClaims) {
    steps.push({
      code: REMEDIATION_CODE.staleClaim,
      action: "review",
      target: s.id,
      classification: classify(REMEDIATION_CODE.staleClaim),
      detail: `re-confirm or retire [[${s.id}]]`,
    });
  }
  for (const g of findings.conceptGaps) {
    steps.push({
      code: REMEDIATION_CODE.conceptGap,
      action: "review",
      target: g.term,
      classification: classify(REMEDIATION_CODE.conceptGap),
      detail: `capture a dedicated preference for '${g.term}'`,
    });
  }

  steps.sort(
    (a, b) =>
      (CODE_ORDER.get(a.code) ?? 99) - (CODE_ORDER.get(b.code) ?? 99) ||
      a.target.localeCompare(b.target),
  );
  return { steps, stepCap: opts.stepCap };
}

/**
 * Re-stamp a preference's `_content_hash` to match its authoritative
 * (principle, scope). The file is round-tripped through
 * `parseFrontmatter` -> `writeFrontmatterAtomic`, preserving field
 * order and body verbatim; only the `_content_hash` value is rewritten.
 * In-scope files are confirmed preferences that previously carried a
 * txn-written (canonical) hash, so re-serialisation is a no-op for
 * every other field. The write goes through the same `.lock` file the
 * txn uses, so it is serialised against concurrent preference writes.
 * It deliberately bypasses the txn (and so does not bump `_revision`
 * or record edit-history): a hash re-stamp is bookkeeping, not a
 * content change.
 *
 * Returns true when a write happened, false when the file is gone, the
 * hash was already correct, or the lock could not be acquired.
 *
 * @throws {FrontmatterEditError} when the page is left as it was.
 */
function restampContentHash(
  vault: string,
  slug: string,
  platformDirsEnv: PlatformDirsEnv,
  policy: RestampOperations,
): boolean {
  const path = preferencePath(vault, slug);
  // Store-only (task 2.10): the preference is the store's fold, the lock is
  // device-local, and the re-stamp is one record of the field.
  const storeOnly = policy.preferencesStoreOnly(vault);
  if (!storeOnly && !existsSync(path)) return false;
  // Before the lock: its file is made beside the page.
  if (!storeOnly) assertEditable(vault, path);
  let handle: ReturnType<typeof acquireLockSync>;
  try {
    handle = acquireLockSync(policy.preferenceLockTarget(path, slug, storeOnly, platformDirsEnv));
  } catch (err) {
    if (err instanceof MissingOperationError) throw err;
    return false; // contended - leave for a later run
  }
  try {
    const pref = storeOnly ? policy.loadPreference(vault, slug) : policy.parsePreference(path);
    if (pref === null) return false;
    // Defence in depth: only re-stamp confirmed preferences that
    // already carry a hash, so a direct call cannot stamp a hash onto a
    // legacy/unconfirmed record outside the drift path.
    if (pref.status !== BRAIN_PREFERENCE_STATUS.confirmed) return false;
    if (!pref.content_hash) return false;
    const correct = computeContentHash(pref.principle, pref.scope);
    if (pref.content_hash === correct) return false;
    policy.routePreferencePage({
      vault,
      slug,
      frontmatter: { _content_hash: correct },
      legacy: () => {
        editPageFrontmatter(path, { _content_hash: correct });
      },
    });
    return true;
  } finally {
    handle.release();
  }
}

/**
 * What a preview asks before it announces a re-stamp: the change is made
 * and thrown away.
 *
 * @throws {FrontmatterEditError} when the apply would leave the page as it is.
 */
function assertRestampable(vault: string, slug: string, policy: RestampOperations): void {
  const path = preferencePath(vault, slug);
  if (policy.preferencesStoreOnly(vault) || !existsSync(path)) return;
  assertEditable(vault, path);
  editFrontmatterText(readPageForEdit(path), { _content_hash: "0" });
}

/**
 * Chmod a Brain/ entry to owner-only (`0o600` file, `0o700` dir). The
 * path is re-validated through `ensureInsideVault` and re-stat'd so the
 * canonical mode is derived at apply time, keeping the operation
 * idempotent (an already-tight entry writes nothing). Returns true when
 * a chmod happened, false when the entry is gone, reached through a
 * symlink, in a version control or key folder, or already owner-only.
 */
function hardenPermissions(vault: string, relPath: string): boolean {
  let abs: string;
  try {
    abs = ensureInsideVault(join(vault, relPath), vault);
  } catch {
    return false; // path escapes the vault - never touch it
  }
  let st;
  try {
    st = lstatSync(abs);
  } catch {
    return false;
  }
  const isDir = st.isDirectory();
  if (!isDir && !st.isFile()) return false;
  if ((st.mode & NON_OWNER_MODE_MASK) === 0) return false; // already hardened
  // `chmod` follows links: every part of the path is looked at right before
  // it, since a folder of it may have been replaced since the plan.
  if (linkBelow(abs, vault) || inCoreFolder(relPath)) return false;
  chmodSync(abs, isDir ? DIR_TARGET_MODE : FILE_TARGET_MODE);
  return true;
}

export function applyRemediation(
  vault: string,
  plan: RemediationPlan,
  opts: ApplyRemediationOptions,
): RemediationOutcome {
  requirePolicyOperations(opts?.policy, RESTAMP_MEMBERS, "applyRemediation");
  return withConfigFile(opts.configPath, () => applyUnderConfig(vault, plan, opts));
}

function applyUnderConfig(
  vault: string,
  plan: RemediationPlan,
  opts: ApplyRemediationOptions,
): RemediationOutcome {
  // Vault-identity write guard (context-integrity-gates, Unit J), placed
  // per the one rule the three appliers now share: at the entry point,
  // before any other work, and only when the call will write. See the
  // write-guard section of `applier-capability.ts`. This applier used to
  // assert unconditionally, so a preview - the surface an operator
  // reaches for to find out what is wrong - was refused on a root where
  // nothing would have been written.
  if (!opts.dryRun) assertVaultIdentityForWrite(vault);
  const applied: RemediationStep[] = [];
  const skipped: RemediationStep[] = [];
  let budget = plan.stepCap;

  for (const step of plan.steps) {
    if (step.classification !== "auto-safe" || budget <= 0) {
      skipped.push(step);
      continue;
    }
    let didWrite = opts.dryRun;
    if (step.action === "restamp-content-hash") {
      try {
        if (opts.dryRun) assertRestampable(vault, step.target, opts.policy);
        else didWrite = restampContentHash(vault, step.target, opts.platformDirsEnv, opts.policy);
      } catch (err) {
        // The page cannot be changed without losing something: left as it is.
        if (!(err instanceof FrontmatterEditError)) throw err;
        skipped.push({ ...step, detail: `${step.detail}; left as it is: ${err.message}` });
        continue;
      }
    } else if (step.action === "harden-permissions" && !opts.dryRun) {
      didWrite = hardenPermissions(vault, step.target);
    }
    if (didWrite) {
      applied.push(step);
      budget--;
    } else {
      skipped.push(step);
    }
  }

  return { applied, skipped, dryRun: opts.dryRun };
}
