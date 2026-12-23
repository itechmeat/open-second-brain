/**
 * Verification delta (v0.10.16).
 *
 * Independent verification layer that compares a dream-pass summary
 * against the current vault state and classifies each cited
 * preference id into one of four states:
 *
 *   - `confirmed`        - preference exists on disk and the dream
 *                          claim matches state (applied_count > 0
 *                          where applicable).
 *   - `drift`            - preference exists, status matches the
 *                          dream claim, but applied_count is zero
 *                          ("claimed applied but no artifact ever
 *                          recorded").
 *   - `regression`       - the preference cited as confirmed is now
 *                          present in `Brain/retired/` (moved out
 *                          after the dream claim).
 *   - `missing_evidence` - the dream cites a `pref-*` id with no
 *                          corresponding file on disk.
 *
 * The function is pure read-only: it never mutates the vault. It
 * defers all file parsing to the existing `parsePreference` /
 * `parseRetired` helpers, so any parse error surfaces as a single
 * `missing_evidence` entry (the artifact is unreachable from this
 * read path).
 */

import { existsSync } from "node:fs";

import { preferencePath, retiredPath } from "../../brain/paths.ts";
import { vaultRelative } from "../../path-safety.ts";
import { memoryFromStore } from "../../store/read/memory-ids.ts";
import { loadPreference, preferencePresence } from "../preference.ts";

export type VerificationDeltaState = "confirmed" | "drift" | "regression" | "missing_evidence";

export interface VerificationDeltaEntry {
  /** `pref-*` id from the dream summary. */
  readonly id: string;
  readonly state: VerificationDeltaState;
  /** Vault-relative path of the artifact that triggered the verdict (when present). */
  readonly path?: string;
  /** Optional one-line context for the operator. */
  readonly note?: string;
}

export interface VerificationDeltaSummaryCounts {
  readonly confirmed: number;
  readonly drift: number;
  readonly regression: number;
  readonly missing_evidence: number;
}

export interface VerificationDeltaResult {
  readonly entries: ReadonlyArray<VerificationDeltaEntry>;
  readonly summary: VerificationDeltaSummaryCounts;
}

/**
 * The fields of a dream pass summary (`DreamRunSummary`) the delta reads:
 * the preference ids the pass confirmed, created and retired. A dream
 * summary carries them, so it is handed in as it is.
 */
export interface VerificationDreamSummary {
  readonly new_unconfirmed: ReadonlyArray<string>;
  readonly confirmed: ReadonlyArray<string>;
  readonly retired: ReadonlyArray<{ readonly id: string }>;
}

export function computeVerificationDelta(
  vault: string,
  dream: VerificationDreamSummary,
): VerificationDeltaResult {
  const entries: VerificationDeltaEntry[] = [];

  for (const id of dream.confirmed) {
    entries.push(classifyConfirmedClaim(vault, id));
  }

  // `new_unconfirmed` entries are treated like a freshly-claimed
  // preference: existence is enough; the applied_count is not yet
  // expected to be non-zero.
  for (const id of dream.new_unconfirmed) {
    entries.push(classifyUnconfirmedClaim(vault, id));
  }

  // Retired entries: dream said "I just retired this". Verify the
  // retired file exists.
  for (const rec of dream.retired) {
    entries.push(classifyRetiredClaim(vault, rec.id));
  }

  const summary: VerificationDeltaSummaryCounts = {
    confirmed: countBy(entries, "confirmed"),
    drift: countBy(entries, "drift"),
    regression: countBy(entries, "regression"),
    missing_evidence: countBy(entries, "missing_evidence"),
  };

  return Object.freeze({
    entries: Object.freeze(entries),
    summary: Object.freeze(summary),
  });
}

function classifyConfirmedClaim(vault: string, id: string): VerificationDeltaEntry {
  const slug = stripPrefPrefix(id);
  if (slug === null) {
    return Object.freeze({ id, state: "missing_evidence", note: "unrecognised id prefix" });
  }
  // Path construction can throw for slugs that violate the slug-safety
  // contract (`validateSlug` inside `preferencePath`). A malformed id
  // is a missing-evidence verdict, not a fatal abort.
  let prefPath: string;
  try {
    prefPath = preferencePath(vault, slug);
  } catch (err) {
    return Object.freeze({
      id,
      state: "missing_evidence",
      note: `invalid slug: ${(err as Error).message}`,
    });
  }
  if (pageExists(vault, slug, prefPath, "active")) {
    try {
      const pref = loadPreference(vault, slug);
      if (pref === null) throw new Error(`preference pref-${slug} vanished while it was read`);
      // Validate the on-disk status against the dream claim. If dream
      // said "confirmed" but the file is still `unconfirmed` (or
      // sitting in `quarantine`), the claim does not match disk.
      // Report as drift even when applied_count is non-zero. The
      // `retired` status never lands here because retired pages live
      // under `retired/`, not `preferences/`.
      if (pref.status !== "confirmed") {
        return Object.freeze({
          id,
          state: "drift",
          path: vaultRelative(prefPath, vault),
          note: `claimed confirmed but on-disk status is '${pref.status}'`,
        });
      }
      if (pref.applied_count > 0) {
        return Object.freeze({
          id,
          state: "confirmed",
          path: vaultRelative(prefPath, vault),
        });
      }
      return Object.freeze({
        id,
        state: "drift",
        path: vaultRelative(prefPath, vault),
        note: "claimed confirmed but applied_count is zero",
      });
    } catch (err) {
      return Object.freeze({
        id,
        state: "missing_evidence",
        path: vaultRelative(prefPath, vault),
        note: `parse error: ${(err as Error).message}`,
      });
    }
  }
  // Not under preferences/: check whether it moved to retired/.
  let retPath: string;
  try {
    retPath = retiredPath(vault, slug);
  } catch {
    return Object.freeze({ id, state: "missing_evidence" });
  }
  if (pageExists(vault, slug, retPath, "retired")) {
    return Object.freeze({
      id,
      state: "regression",
      path: vaultRelative(retPath, vault),
      note: "dream claimed confirmed but preference is now retired",
    });
  }
  return Object.freeze({ id, state: "missing_evidence" });
}

function classifyUnconfirmedClaim(vault: string, id: string): VerificationDeltaEntry {
  const slug = stripPrefPrefix(id);
  if (slug === null) {
    return Object.freeze({ id, state: "missing_evidence", note: "unrecognised id prefix" });
  }
  let prefPath: string;
  try {
    prefPath = preferencePath(vault, slug);
  } catch (err) {
    return Object.freeze({
      id,
      state: "missing_evidence",
      note: `invalid slug: ${(err as Error).message}`,
    });
  }
  if (pageExists(vault, slug, prefPath, "active")) {
    return Object.freeze({
      id,
      state: "confirmed",
      path: vaultRelative(prefPath, vault),
    });
  }
  let retPath: string;
  try {
    retPath = retiredPath(vault, slug);
  } catch {
    return Object.freeze({ id, state: "missing_evidence" });
  }
  if (pageExists(vault, slug, retPath, "retired")) {
    return Object.freeze({
      id,
      state: "regression",
      path: vaultRelative(retPath, vault),
      note: "dream claimed unconfirmed but preference is already retired",
    });
  }
  return Object.freeze({ id, state: "missing_evidence" });
}

function classifyRetiredClaim(vault: string, id: string): VerificationDeltaEntry {
  const slug = stripRetPrefix(id);
  if (slug === null) {
    return Object.freeze({ id, state: "missing_evidence", note: "unrecognised id prefix" });
  }
  let retPath: string;
  try {
    retPath = retiredPath(vault, slug);
  } catch (err) {
    return Object.freeze({
      id,
      state: "missing_evidence",
      note: `invalid slug: ${(err as Error).message}`,
    });
  }
  if (pageExists(vault, slug, retPath, "retired")) {
    return Object.freeze({
      id,
      state: "confirmed",
      path: vaultRelative(retPath, vault),
    });
  }
  // Symmetric to `classifyConfirmedClaim`: if dream said "retired"
  // but the file is still under preferences/ (i.e. dream's claim does
  // not match disk), treat as a regression rather than as
  // missing_evidence so the verdict reflects the disagreement.
  let stillActivePath: string;
  try {
    stillActivePath = preferencePath(vault, slug);
  } catch {
    return Object.freeze({
      id,
      state: "missing_evidence",
      note: "dream claimed retired but no file under retired/",
    });
  }
  if (pageExists(vault, slug, stillActivePath, "active")) {
    return Object.freeze({
      id,
      state: "regression",
      path: vaultRelative(stillActivePath, vault),
      note: "dream claimed retired but preference is still under preferences/",
    });
  }
  return Object.freeze({
    id,
    state: "missing_evidence",
    note: "dream claimed retired but no file under retired/",
  });
}

/**
 * Whether the preference `slug` is `presence`: its page at `path` exists on
 * an unswitched machine; the store's fold holds it so on a store-only one
 * (task 2.10), where no page is written.
 */
function pageExists(
  vault: string,
  slug: string,
  path: string,
  presence: "active" | "retired",
): boolean {
  if (memoryFromStore(vault)) return preferencePresence(vault, slug) === presence;
  return existsSync(path);
}

function stripPrefPrefix(id: string): string | null {
  if (id.startsWith("pref-")) return id.slice("pref-".length);
  return null;
}

function stripRetPrefix(id: string): string | null {
  if (id.startsWith("ret-")) return id.slice("ret-".length);
  return null;
}

function countBy(
  entries: ReadonlyArray<VerificationDeltaEntry>,
  state: VerificationDeltaState,
): number {
  let n = 0;
  for (const e of entries) {
    if (e.state === state) n += 1;
  }
  return n;
}
