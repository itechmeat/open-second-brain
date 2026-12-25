/**
 * `writePreferenceTxn` - single chokepoint for every preference write.
 *
 * Direct writes via {@link writePreference} and indirect writes via the
 * dream pass (promotion / retirement) both flow through this function.
 * That gives the brain integrity suite one place to bolt on every
 * collision check and gate (drift, stale-update, unsafe-shrink,
 * destructive replacement, ...) without sprinkling parallel checks
 * across `preference.ts` and `dream.ts`.
 *
 * Shape:
 *
 *   1. Compute target path from `input.slug`.
 *   2. Acquire the sync lockfile (`<path>.lock`). EEXIST -> `SourceLock`
 *      collision error (typed).
 *   3. Re-read the existing preference inside the lock, if the file
 *      already exists. The expectations chain sees this snapshot
 *      verbatim - any check that depends on "current vs. proposed"
 *      reads it from `ctx.existing`.
 *   4. Run the expectations chain in order. The first one that throws
 *      `BrainCollisionError` aborts the txn; subsequent expectations
 *      do not run.
 *   5. Delegate the write to {@link writePreference} (which handles
 *      validation, frontmatter rendering, content-equality shortcut,
 *      and the atomic write itself).
 *   6. Release the lock in a `finally` block so the lock is freed
 *      regardless of whether the write or an expectation threw.
 */

import { existsSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";

import {
  BRAIN_TOMBSTONE_STATUS,
  readLifecycleState,
  requirePlatformDirsEnv,
} from "../paths/index.ts";

import { isPrivatePageFile } from "../store/private-page.ts";

import { computeContentHash } from "../integrity/index.ts";
import { appendEditHistory, type EditHistoryEntry } from "./lifecycle/edit-history.ts";
import { appendPrefAudit, type PrefAuditSink } from "./pref-audit.ts";
import { PREF_AUDIT_OP } from "../brain/types.ts";
import { preferencePathOf, retiredPathOf, validateSlug } from "../brain/paths.ts";
import { preferenceRecordAuthority } from "../store/fold-preferences.ts";
import { readStoreEntities } from "../store/read/store-entities.ts";
import { assertOutsideCore } from "../path-safety.ts";
import { parseFrontmatter } from "../vault.ts";
import {
  isRetiredEntry,
  preferenceLockTarget,
  preferencesStoreOnly,
  storePreferenceEntry,
} from "./preference-store.ts";
import {
  parsePreference,
  loadPreference,
  writePreference,
  wouldRewritePreference,
  withStandingScope,
  type WritePreferenceInput,
  type WritePreferenceOptions,
  type WritePreferenceResult,
} from "./preference.ts";
import { acquireLockSync } from "../brain/sync-lockfile.ts";
import {
  BRAIN_PREFERENCE_STATUS,
  BRAIN_RETIRED_REASON,
  type BrainPreference,
} from "../brain/types.ts";

/**
 * Machine-friendly discriminants for the collision modes covered by the
 * brain integrity suite (the first four) and for the answers of
 * {@link noUntrustedReplace} and {@link noForgottenReturn}. No human-language strings: the names
 * surface as `.kind` on {@link BrainCollisionError} and as event codes
 * in `Brain/log/`. Languages-of-output stay out of the rule itself.
 */
export const BRAIN_COLLISION_KIND = Object.freeze({
  staleUpdate: "StaleUpdate",
  unsafeShrink: "UnsafeShrink",
  sourceLock: "SourceLock",
  duplicateWrite: "DuplicateWrite",
  /** The rule is held past its trial, or pinned, with the same words: nothing to write. */
  ruleKept: "RuleKept",
  /** The rule is held past its trial, or pinned, with other words. */
  ruleHeld: "RuleHeld",
  /**
   * The owner retired the rule (rejected it, merged it away or deleted its
   * line), or it is tombstoned, whoever did that.
   */
  ruleRetiredByOwner: "RuleRetiredByOwner",
  /** The owner forgot the rule. */
  ruleForgotten: "RuleForgotten",
} as const);

export type BrainCollisionKind = (typeof BRAIN_COLLISION_KIND)[keyof typeof BRAIN_COLLISION_KIND];

/**
 * Typed error surfaced by every txn collision mode. `kind` is the
 * machine-readable discriminant; the message carries human prose only
 * for log/console rendering.
 */
export class BrainCollisionError extends Error {
  readonly kind: BrainCollisionKind;

  constructor(kind: BrainCollisionKind, message: string) {
    super(message);
    this.name = "BrainCollisionError";
    this.kind = kind;
  }
}

/**
 * Opt-in edit-history recording for the txn (v0.14.0, F4). When
 * supplied AND the write actually changes bytes, the txn appends one
 * {@link EditHistoryEntry} per changed tracked field (`principle`,
 * `scope`, `status`) to the preference's `.history.jsonl` sidecar,
 * keyed by the resulting revision. Callers that omit this leave the
 * pre-v0.14.0 behaviour untouched - no sidecar is created.
 */
export interface EditHistoryOptions {
  /** Agent identity recorded on each entry. */
  readonly agent: string;
  /** Clock for the entry timestamp; defaults to `new Date()`. */
  readonly now?: () => Date;
}

/**
 * Frontmatter fields whose before/after the edit-history trail records.
 * Kept to the content-bearing fields plus lifecycle status; derived
 * counters and timestamps are intentionally excluded so the trail
 * stays a record of meaning, not bookkeeping churn.
 */
const HISTORY_TRACKED_FIELDS = ["principle", "scope", "status"] as const;

function editHistoryEntries(
  existing: BrainPreference | null,
  proposed: WritePreferenceInput,
  revision: number,
  opts: EditHistoryOptions,
): EditHistoryEntry[] {
  const ts = (opts.now?.() ?? new Date()).toISOString();
  const reader: Record<
    (typeof HISTORY_TRACKED_FIELDS)[number],
    {
      before: string | null;
      after: string | null;
    }
  > = {
    principle: {
      before: existing?.principle ?? null,
      after: proposed.principle ?? null,
    },
    scope: {
      before: existing?.scope ?? null,
      after: proposed.scope ?? null,
    },
    status: {
      before: existing?.status ?? null,
      after: proposed.status ?? null,
    },
  };
  const out: EditHistoryEntry[] = [];
  for (const field of HISTORY_TRACKED_FIELDS) {
    const { before, after } = reader[field];
    if (before === after) continue;
    out.push({ ts, agent: opts.agent, revision, field, before, after });
  }
  return out;
}

/**
 * Context passed to every expectation. Carries the resolved path, the
 * existing preference (if any), and the proposed input. Expectations
 * must be pure relative to the txn's own state - they can throw
 * {@link BrainCollisionError} but must not mutate `ctx`.
 */
export interface WritePreferenceContext {
  /** The vault, or `null` with none (design D14). */
  readonly vault: string | null;
  readonly path: string;
  readonly existing: BrainPreference | null;
  readonly input: WritePreferenceInput;
}

/**
 * One expectation in the chain. Synchronous, runs inside the lock
 * after the existing preference (if any) has been re-read. Throws
 * {@link BrainCollisionError} to abort the write; returning normally
 * signals "ok, keep going".
 */
export type WritePreferenceExpectation = (ctx: WritePreferenceContext) => void;

/**
 * Write a preference under an exclusive sync lock, running the
 * expectations chain before the mutation. {@link writePreference}'s
 * own validation + rendering + atomic-write still runs - the txn just
 * gates it.
 *
 * Callers without collision checks pass an empty expectations array;
 * the txn then behaves identically to `writePreference(vault, input,
 * options)` aside from the lock acquire/release pair (which is cheap
 * when uncontended).
 */
export function writePreferenceTxn(
  vault: string | null,
  input: WritePreferenceInput,
  expectations: ReadonlyArray<WritePreferenceExpectation>,
  options: WritePreferenceOptions,
  history?: EditHistoryOptions,
  audit?: PrefAuditSink,
): WritePreferenceResult {
  requirePlatformDirsEnv(options?.platformDirsEnv, "writePreferenceTxn");
  const slug = validateSlug(input.slug);
  const path = preferencePathOf(vault, slug);
  // Store-only (task 2.10), and always with no vault: the lock lives in the
  // device-local state, since a lock file beside the page would write under
  // `Brain/`, and the existing preference is the store's fold.
  const storeOnly = vault === null || preferencesStoreOnly(vault, options.configPath);

  // Before the lock: its file is made beside the page.
  if (!storeOnly) assertOutsideCore(vault, path);
  let handle: ReturnType<typeof acquireLockSync>;
  try {
    handle = acquireLockSync(preferenceLockTarget(path, slug, storeOnly, options.platformDirsEnv));
  } catch (err) {
    const e = err as NodeJS.ErrnoException;
    if (e.code === "ELOCKED") {
      throw new BrainCollisionError(
        BRAIN_COLLISION_KIND.sourceLock,
        `preference write blocked by active lock: ${path}`,
      );
    }
    throw err;
  }

  try {
    const existing = storeOnly
      ? loadPreference(
          vault,
          slug,
          options.configPath !== undefined ? { configPath: options.configPath } : {},
        )
      : existsSync(path)
        ? parsePreference(path)
        : null;
    // A write over the owner's keeps a standing scope its input names none
    // of; the gates compare the content the write actually lands.
    const retained =
      storeOnly && options.overOwner === true
        ? withStandingScope(input, storePreferenceEntry(slug, options.configPath))
        : input;
    const ctx: WritePreferenceContext = Object.freeze({
      vault,
      path,
      existing,
      input: retained,
    });
    for (const expectation of expectations) {
      expectation(ctx);
    }
    // Brain Integrity Suite smart defaults (v0.12.0). The txn owns
    // two pieces of bookkeeping for callers that opt in:
    //
    //   - `_content_hash` lands automatically on promotion to
    //     `confirmed` so the doctor's drift check has something to
    //     compare against. Skipped when the caller supplies a hash
    //     of their own.
    //   - `_revision` is a monotonic write counter that increments
    //     ONLY when the proposed content would actually change the
    //     on-disk bytes. A dream-pass no-op rerun must stay
    //     byte-identical, so the txn pre-renders the would-be write
    //     with the existing revision and bumps only when
    //     `wouldRewritePreference` says the file would change.
    //
    // Callers that bypass the txn keep pre-v0.12.0 semantics.
    const autoHash =
      input.content_hash === undefined && input.status === BRAIN_PREFERENCE_STATUS.confirmed
        ? { content_hash: computeContentHash(input.principle, input.scope) }
        : {};
    const candidate: WritePreferenceInput = {
      ...input,
      ...autoHash,
      revision: input.revision ?? existing?.revision ?? 0,
    };
    const willChange =
      input.revision !== undefined ||
      existing === null ||
      wouldRewritePreference(
        vault,
        candidate,
        options.platformDirsEnv,
        options.configPath,
        options.policy,
        options.warn,
      );
    const inputWithDefaults: WritePreferenceInput = willChange
      ? {
          ...candidate,
          revision: input.revision ?? (existing?.revision ?? 0) + 1,
        }
      : candidate;
    // What the history and the audit describe: the rule as it reads after
    // the write, with a scope that stays beside an input that names none.
    const recorded =
      storeOnly && options.overOwner === true
        ? withStandingScope(inputWithDefaults, storePreferenceEntry(slug, options.configPath))
        : inputWithDefaults;
    const result = writePreference(vault, inputWithDefaults, options);
    // Edit-history (opt-in): record field-level before/after only when
    // the write actually changed bytes, keyed by the resulting
    // revision. Idempotent appends keep Syncthing peers convergent.
    if (history && willChange) {
      const entries = editHistoryEntries(existing, recorded, recorded.revision ?? 1, history);
      appendEditHistory(vault, slug, entries, options.platformDirsEnv);
    }
    // Per-preference mutation audit (opt-in, Brain lifecycle suite F1).
    // Recorded only when the write actually changed bytes; the op is the
    // lifecycle transition. The audit's own per-op no-op rule then drops
    // counter-only `update` churn so the byte-identical default holds.
    if (audit && willChange) {
      const op =
        existing === null
          ? PREF_AUDIT_OP.create
          : existing.status !== BRAIN_PREFERENCE_STATUS.confirmed &&
              inputWithDefaults.status === BRAIN_PREFERENCE_STATUS.confirmed
            ? PREF_AUDIT_OP.promote
            : PREF_AUDIT_OP.update;
      appendPrefAudit(
        vault,
        {
          pref_id: `pref-${slug}`,
          op,
          agent: audit.agent,
          ...(audit.reason !== undefined ? { reason: audit.reason } : {}),
          revision_before: existing?.revision ?? null,
          revision_after: inputWithDefaults.revision ?? null,
          hash_before: existing ? computeContentHash(existing.principle, existing.scope) : null,
          hash_after: computeContentHash(recorded.principle, recorded.scope),
          private: () =>
            storeOnly
              ? (storePreferenceEntry(slug, options.configPath)?.private ?? true)
              : isPrivatePageFile(result.path, vault),
        },
        { now: audit.now?.() ?? new Date() },
      );
    }
    return result;
  } finally {
    handle.release();
  }
}

// ----- Expectation factories -----------------------------------------------
//
// Each factory returns a {@link WritePreferenceExpectation} ready to be
// dropped into the txn's expectations array. Callers compose them
// declaratively at the call site; the txn runs them in order under the
// lock, before delegating to {@link writePreference}.

/**
 * StaleUpdate gate. The writer must declare which revision it read;
 * the txn rejects the write if the on-disk revision has moved.
 *
 * Treats a missing on-disk `_revision` field as 0 - the absent-as-zero
 * convention from {@link BrainPreference.revision}'s reader.
 */
export function expectRevision(expected: number): WritePreferenceExpectation {
  return (ctx) => {
    const current = ctx.existing?.revision ?? 0;
    if (current !== expected) {
      throw new BrainCollisionError(
        BRAIN_COLLISION_KIND.staleUpdate,
        `stale update: expected revision ${expected}, found ${current} (path=${ctx.path})`,
      );
    }
  };
}

/**
 * UnsafeShrink gate. The new principle's length must stay at or above
 * `minRatio * existingPrinciple.length`. A first-time write (no
 * existing preference) is always allowed.
 *
 * `minRatio` should be a value in `(0, 1]`. The dream pass passes
 * `cfg.confidence.unsafe_shrink_min_ratio` here when promoting or
 * refreshing a confirmed preference.
 */
export function noUnsafeShrink(minRatio: number): WritePreferenceExpectation {
  if (!Number.isFinite(minRatio) || minRatio <= 0 || minRatio > 1) {
    throw new RangeError(
      `noUnsafeShrink(minRatio) expects a finite value in (0, 1]; got ${String(minRatio)}`,
    );
  }
  return (ctx) => {
    if (!ctx.existing) return;
    const existingLen = ctx.existing.principle.length;
    if (existingLen <= 0) return;
    const newLen = ctx.input.principle.length;
    const ratio = newLen / existingLen;
    if (ratio < minRatio) {
      throw new BrainCollisionError(
        BRAIN_COLLISION_KIND.unsafeShrink,
        `unsafe shrink: new principle ${newLen} chars is below ${minRatio} * ${existingLen} (ratio=${ratio.toFixed(3)})`,
      );
    }
  };
}

/**
 * Rewind gate for a replayed record (bank-bundle restore).
 *
 * {@link expectRevision} asks "is the file still at the revision I
 * read?", which is the right question for a read-modify-write. A restore
 * asks a different one: it carries a record captured at `incoming` and
 * must decide whether replaying it moves the vault forward or backward.
 * The answer cannot be "whichever write lands last" - that resolves a
 * genuine divergence by import order.
 *
 * Refuses two cases, both as `StaleUpdate`:
 *
 *   - the on-disk revision is AHEAD of `incoming` - the vault holds an
 *     edit the record predates, and writing would discard it;
 *   - the revisions are EQUAL but the content fingerprints differ - two
 *     lineages numbered the same, so no ordering exists to trust.
 *
 * A first write (no existing file) and an equal-revision replay of
 * identical content both pass: the first has nothing to rewind, the
 * second is a no-op the writer already collapses.
 */
export function noRevisionRewind(incoming: number): WritePreferenceExpectation {
  if (!Number.isInteger(incoming) || incoming < 0) {
    throw new RangeError(
      `noRevisionRewind(incoming) expects a non-negative integer; got ${String(incoming)}`,
    );
  }
  return (ctx) => {
    const existing = ctx.existing;
    if (!existing) return;
    const current = existing.revision ?? 0;
    if (current > incoming) {
      throw new BrainCollisionError(
        BRAIN_COLLISION_KIND.staleUpdate,
        `revision rewind: incoming revision ${incoming} is behind on-disk ${current} (path=${ctx.path})`,
      );
    }
    if (current < incoming) return;
    const currentHash = computeContentHash(existing.principle, existing.scope);
    const proposedHash = computeContentHash(ctx.input.principle, ctx.input.scope);
    if (currentHash !== proposedHash) {
      throw new BrainCollisionError(
        BRAIN_COLLISION_KIND.staleUpdate,
        `divergent content at revision ${incoming}: on-disk ${currentHash} vs incoming ${proposedHash} (path=${ctx.path})`,
      );
    }
  };
}

/**
 * Gate of a replayed record nobody vouches for (an import without
 * `--trusted-restore`), at revision `incoming`. What this brain's owner
 * decided about a rule stays:
 *
 *   - a rule held past its trial (`confirmed`, `quarantine`) or pinned keeps
 *     its status, its pin and its words. The same words are `RuleKept`: the
 *     brain has the rule already, and nothing is written. Other words are
 *     refused, as a `StaleUpdate` where {@link noRevisionRewind} refuses
 *     them from anyone, else as `RuleHeld`;
 *   - a rule the owner retired stays retired (`RuleRetiredByOwner`),
 *     whatever the words, and so does a tombstoned one: neither its page nor
 *     a migrated record says who tombstoned it. Where
 *     {@link noRevisionRewind} refuses the record of a tombstoned rule from
 *     anyone, the refusal is that one;
 *   - a rule the owner forgot stays forgotten ({@link noForgottenReturn}).
 *
 * A rule the brain does not hold, holds unconfirmed and not pinned, or
 * retired for another reason meets {@link noRevisionRewind} alone.
 */
export function noUntrustedReplace(
  incoming: number,
  configPath: string,
): WritePreferenceExpectation {
  const noRewind = noRevisionRewind(incoming);
  const notForgotten = noForgottenReturn(configPath);
  /** The write a trusted restore would make: the store keeps a scope the row names none of. */
  const asTrusted = (ctx: WritePreferenceContext): WritePreferenceContext =>
    ctx.vault === null || preferencesStoreOnly(ctx.vault, configPath)
      ? {
          ...ctx,
          input: withStandingScope(ctx.input, storePreferenceEntry(ctx.input.slug, configPath)),
        }
      : ctx;
  return (ctx) => {
    notForgotten(ctx);
    const { existing, input } = ctx;
    const id = `pref-${input.slug}`;
    // The loader also returns a tombstoned rule, whose status is no trial status.
    const status: string | null = existing?.status ?? null;
    if (status === BRAIN_TOMBSTONE_STATUS) {
      // First what a trusted restore is refused for too: it is no way out then.
      noRewind(asTrusted(ctx));
      throw new BrainCollisionError(
        BRAIN_COLLISION_KIND.ruleRetiredByOwner,
        `${id} is tombstoned (path=${ctx.path})`,
      );
    }
    if (existing === null) {
      if (retiredByOwner(ctx.vault, input.slug, configPath)) {
        throw new BrainCollisionError(
          BRAIN_COLLISION_KIND.ruleRetiredByOwner,
          `the owner retired ${id}, or it is tombstoned (path=${ctx.path})`,
        );
      }
      return;
    }
    const stands =
      existing.pinned ||
      existing.status === BRAIN_PREFERENCE_STATUS.confirmed ||
      existing.status === BRAIN_PREFERENCE_STATUS.quarantine;
    const heldAs = `${existing.pinned ? "pinned and " : ""}${existing.status}`;
    if (
      stands &&
      computeContentHash(existing.principle, existing.scope) ===
        computeContentHash(input.principle, input.scope)
    ) {
      throw new BrainCollisionError(
        BRAIN_COLLISION_KIND.ruleKept,
        `${id} is held as ${heldAs} with the same words (path=${ctx.path})`,
      );
    }
    noRewind(stands ? asTrusted(ctx) : ctx);
    if (stands) {
      throw new BrainCollisionError(
        BRAIN_COLLISION_KIND.ruleHeld,
        `${id} is held as ${heldAs} with other words (path=${ctx.path})`,
      );
    }
  };
}

/**
 * Gate of a replayed record, vouched for or not: a rule the owner forgot
 * stays forgotten (`RuleForgotten`). The store's fold keeps the owner's
 * removal over a write of an import, which would be reported and change
 * nothing; only the owner's own new record brings the rule back. A brain in
 * files keeps no trace of a forgotten rule, so there is nothing to ask.
 */
export function noForgottenReturn(configPath: string): WritePreferenceExpectation {
  return (ctx) => {
    if (ctx.existing !== null) return;
    if (ctx.vault !== null && !preferencesStoreOnly(ctx.vault, configPath)) return;
    const id = `pref-${ctx.input.slug}`;
    const state = readStoreEntities(configPath)?.preferences.get(id)?.state;
    if (state === undefined || !state.removed) return;
    const removal = state.history.find((record) => record.id === state.existenceWinner);
    if (removal === undefined || preferenceRecordAuthority(removal) !== "human") return;
    throw new BrainCollisionError(
      BRAIN_COLLISION_KIND.ruleForgotten,
      `the owner forgot ${id} (path=${ctx.path})`,
    );
  };
}

/**
 * Whether the owner's own decision retired the rule `slug`, which is not
 * live: its last retirement was a rejection, or, in a store, a record of
 * the owner's authority made it (a merge, a line deleted from a rules page).
 * In files a retired page tombstoned since counts too, whoever did it: the
 * page does not say.
 */
function retiredByOwner(vault: string | null, slug: string, configPath: string): boolean {
  if (vault === null || preferencesStoreOnly(vault, configPath)) {
    const entry = storePreferenceEntry(slug, configPath);
    if (entry === undefined || !isRetiredEntry(entry)) return false;
    const { fields, fieldWinners, history } = entry.state;
    if (fields["retired_reason"] === BRAIN_RETIRED_REASON.userRejected) return true;
    const retirement = history.find((record) => record.id === fieldWinners["status"]);
    return retirement !== undefined && preferenceRecordAuthority(retirement) === "human";
  }
  // A slug retired more than once has a page per retirement
  // (`ret-<slug>.md`, `ret-<slug>-2.md`, ...), each naming the rule's id
  // as an alias; the first may be older than the alias. `ret-tea-2.md` can
  // be that page of `tea-2` or the second one of `tea`, which its alias says.
  // Numbers begin at 2 (`collisionCandidateName`): `ret-tea-1.md` is no such page.
  const numbered = `pref-${slug.replace(/-(?:[2-9]|[1-9]\d+)$/u, "")}`;
  const first = retiredPathOf(vault, slug);
  const folder = dirname(first);
  if (!existsSync(folder)) return false;
  let last = { at: Number.NEGATIVE_INFINITY, reason: null as unknown, tombstoned: false };
  for (const name of readdirSync(folder)) {
    const path = join(folder, name);
    if (path !== first && !isLaterRetirement(name, slug)) continue;
    const [meta] = parseFrontmatter(path);
    const aliases = Array.isArray(meta["aliases"]) ? meta["aliases"] : [];
    if (!aliases.includes(`pref-${slug}`) && (path !== first || aliases.includes(numbered))) {
      continue;
    }
    const at = Date.parse(String(meta["retired_at"]));
    if (Number.isFinite(at) ? at >= last.at : last.reason === null) {
      last = {
        at: Number.isFinite(at) ? at : last.at,
        reason: meta["retired_reason"],
        tombstoned: readLifecycleState(meta).tombstoned,
      };
    }
  }
  return last.tombstoned || last.reason === BRAIN_RETIRED_REASON.userRejected;
}

/** Whether `name` is a numbered retired page of `slug`: `ret-<slug>-<number>.md`. */
function isLaterRetirement(name: string, slug: string): boolean {
  const prefix = `ret-${slug}-`;
  return name.startsWith(prefix) && /^\d+\.md$/u.test(name.slice(prefix.length));
}

/**
 * DuplicateWrite gate. Triggers when the proposed content's
 * {@link computeContentHash} matches the existing `content_hash`
 * AND the existing `last_evidence_at` is within `windowMs` of `now()`.
 *
 * Use case: an agent re-fires a `dream` refresh for the same pref
 * while a previous write is still settling. The gate stays silent on
 * legacy preferences (no `content_hash`) so backfills are never
 * mis-classified as duplicates.
 *
 * `now` is injectable so tests do not depend on wall-clock.
 */
export function noDuplicateWriteWithin(
  windowMs: number,
  now: () => Date = () => new Date(),
): WritePreferenceExpectation {
  return (ctx) => {
    const existing = ctx.existing;
    if (!existing) return;
    const existingHash = existing.content_hash;
    if (!existingHash) return;
    const proposedHash = computeContentHash(ctx.input.principle, ctx.input.scope);
    if (existingHash !== proposedHash) return;
    const lastEv = existing.last_evidence_at;
    if (!lastEv) return;
    const ageMs = now().getTime() - new Date(lastEv).getTime();
    if (ageMs >= 0 && ageMs < windowMs) {
      throw new BrainCollisionError(
        BRAIN_COLLISION_KIND.duplicateWrite,
        `duplicate write: identical content hash within ${windowMs}ms window (age=${ageMs}ms)`,
      );
    }
  };
}
