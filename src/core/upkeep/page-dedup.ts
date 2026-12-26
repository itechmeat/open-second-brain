/**
 * Page-level deduplication for Brain preferences and retired entries.
 *
 * The scope is intentionally narrow: detect EXACT duplicates after
 * Unicode/case normalisation of the rule text. This is the most
 * common case agents produce (two ingestion sessions covering the
 * same rule with different slugs), and it ships with a deterministic,
 * easily-auditable signal. Approximate near-duplicate detection
 * (shingle / MinHash / semantic) is a follow-up.
 *
 * The merge writes a `merged_into:` pointer on the secondary via
 * `setMergedInto` and optionally rewrites any `[[<secondary>]]`
 * wikilinks across the vault to point at the canonical page.
 */

import { statSync } from "node:fs";

import { compositeScopeKey, scopeFromFrontmatter } from "../scope-key.ts";
import type { MemoryPage, StoreMemoryPage } from "../rules/index.ts";
import type { PageDuplicatesPort } from "./ports.ts";
import {
  MissingOperationError,
  isMergeResolved,
  mergePointerLookup,
  readMergedInto,
  requirePolicyOperations,
} from "../paths/index.ts";
import type {
  NotesPageIdsGroup,
  NotesRetargetGroup,
  WikilinkRetargetPolicy,
} from "../brain/notes/index.ts";
import { normalizeForDedup } from "../text/index.ts";
import { logRefsNamePrivatePage } from "../store/reference-privacy.ts";
import { assertVaultIdentityForWrite } from "../brain/vault-identity.ts";

export interface PageRecord {
  /** Page identity (e.g. `pref-no-em-dashes`). */
  readonly id: string;
  /** Absolute path to the markdown file. */
  readonly path: string;
  /** Normalised dedup key (topic + principle, NFKC + casefold). */
  readonly key: string;
  /** Raw topic / principle for reporting. */
  readonly topic: string;
  readonly principle: string;
  /** Creation timestamp from frontmatter; missing entries fall back to mtime. */
  readonly createdAtMs: number;
  /**
   * The `merged_into:` pointer this page carries, or `null`. Present so
   * the grouping pass can tell a page a merge already resolved from one
   * still awaiting a decision, without a second read of the frontmatter.
   */
  readonly mergedInto: string | null;
}

export interface DedupCandidate {
  readonly key: string;
  /** All pages sharing this key, ordered by createdAtMs ascending. */
  readonly pages: ReadonlyArray<PageRecord>;
  /** Recommended canonical (oldest createdAtMs; ties broken by id ascending). */
  readonly canonical: PageRecord;
  /** Pages to merge into the canonical. */
  readonly secondaries: ReadonlyArray<PageRecord>;
}

export interface DedupReport {
  readonly candidates: ReadonlyArray<DedupCandidate>;
  /** Total pages scanned (preferences + retired). */
  readonly scanned: number;
}

/**
 * The preference and retired pages of `vault`: the folder files on an
 * unswitched machine, the pages the store's fold rebuilds on a switched
 * one ({@link memoryFolderPages}), so the dedup scan sees the same pages
 * in both modes.
 */
function readPageRecords(vault: string, { memoryFolderPages }: PageDuplicatesPort): PageRecord[] {
  const out: PageRecord[] = [];
  const sources: Array<{ folder: "preferences" | "retired"; prefix: string }> = [
    { folder: "preferences", prefix: "pref-" },
    { folder: "retired", prefix: "ret-" },
  ];
  for (const { folder, prefix } of sources) {
    for (const page of memoryFolderPages(vault, folder)) {
      const name = page.name;
      if (!name.endsWith(".md") || !name.startsWith(prefix)) continue;
      const path = page.path;
      let meta: Record<string, unknown>;
      try {
        [meta] = page.read();
      } catch (error) {
        if (error instanceof MissingOperationError) throw error;
        continue;
      }
      const id = typeof meta["id"] === "string" ? meta["id"] : name.replace(/\.md$/, "");
      const topic = typeof meta["topic"] === "string" ? meta["topic"] : "";
      const principle = typeof meta["principle"] === "string" ? meta["principle"] : "";
      const createdAtIso = typeof meta["created_at"] === "string" ? meta["created_at"] : "";
      const createdAtMs = createdAtIso ? Date.parse(createdAtIso) : pageMtimeMs(page);
      // Per-scope keying (t_37c05a34): fold the page's composite scope
      // (owner/session/project) into the dedup key so identical text in two
      // scopes is not collapsed. Additive: a scopeless page yields an empty
      // scope key, so its dedup key is byte-identical to the pre-scope world
      // and existing merges are never re-collapsed.
      const scopeKey = compositeScopeKey(scopeFromFrontmatter(meta));
      const contentKey = normalizeForDedup(`${topic}\0${principle}`);
      const key = scopeKey === "" ? contentKey : `${contentKey} ${scopeKey}`;
      out.push({
        id,
        path,
        key,
        topic,
        principle,
        createdAtMs: Number.isFinite(createdAtMs) ? createdAtMs : 0,
        mergedInto: readMergedInto(meta),
      });
    }
  }
  return out;
}

/** A page's mtime: the file's, or the store's twin of it for a rebuilt page. */
function pageMtimeMs(page: MemoryPage): number {
  if (page.stored) return (page as StoreMemoryPage).updatedMs;
  return statSync(page.path).mtimeMs;
}

/**
 * Scan the vault and group pages by their dedup key. Only groups
 * with at least 2 members are returned. The "canonical" pick is the
 * page with the oldest `created_at` (and the lowest id as
 * tie-breaker), which biases toward keeping the first-recorded
 * version of any rule.
 *
 * Pages a merge already resolved leave the pool before the canonical is
 * picked (GitHub #180). Without that filter the pass re-proposed every
 * merge it had ever applied, forever: the pointer it writes is invisible
 * to the key, so the finished cluster looked exactly like an untouched
 * one to this function and to the six surfaces that read through it.
 * That was not only noise - re-applying rewrote a deliberate
 * `merged_into` at a new canonical, and on pages with no `created_at`
 * (where the ordering falls back to an mtime the merge itself moved) the
 * second pass reversed the pair and wrote a cycle.
 *
 * `keep`, asked with each page's absolute path, bounds the pool: a page it
 * leaves out is grouped with nothing, so the groups are those of the same
 * vault without that page. The path is asked and not the id, because two
 * files may claim one id and only one of them be the reader's to read.
 */
export function findDuplicateCandidates(
  vault: string,
  operations: PageDuplicatesPort,
  keep?: (path: string) => boolean,
): DedupReport {
  requirePolicyOperations(operations, ["memoryFolderPages"], "findDuplicateCandidates");
  const pages = readPageRecords(vault, operations);
  const records = keep === undefined ? pages : pages.filter((page) => keep(page.path));
  const pointerOf = mergePointerLookup(records.map((r) => [r.id, r.mergedInto] as const));
  const byKey = new Map<string, PageRecord[]>();
  for (const r of records) {
    if (r.key.trim().length === 0) continue; // skip empty / malformed pages
    const arr = byKey.get(r.key);
    if (arr) arr.push(r);
    else byKey.set(r.key, [r]);
  }
  const candidates: DedupCandidate[] = [];
  for (const [key, group] of byKey) {
    // Resolved members are dropped rather than the whole group skipped:
    // a third page that duplicates the canonical after an earlier merge
    // is still a real finding.
    const live = group.filter((r) => !isMergeResolved(r.id, pointerOf));
    if (live.length < 2) continue;
    live.sort((a, b) => {
      if (a.createdAtMs !== b.createdAtMs) return a.createdAtMs - b.createdAtMs;
      return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
    });
    const canonical = live[0]!;
    candidates.push({
      key,
      pages: Object.freeze(live.slice()),
      canonical,
      secondaries: Object.freeze(live.slice(1)),
    });
  }
  candidates.sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
  return Object.freeze({
    scanned: records.length,
    candidates: Object.freeze(candidates),
  });
}

/** The link rewrite of the notes module and the operations it reads. */
export type PatchWikilinksPolicy = WikilinkRetargetPolicy &
  Pick<NotesRetargetGroup, "retargetWikilinks">;

/** The operations a page merge reads from its caller. */
export type PageMergePolicy = PatchWikilinksPolicy & Pick<NotesPageIdsGroup, "setMergedInto">;

const PATCH_WIKILINKS_POLICY_MEMBERS = Object.freeze([
  "retargetWikilinks",
  "resolveVaultScopeAt",
  "matchScope",
  "mayDescend",
  "pathCovers",
  "rewriteStorePreference",
  "storePreferencePages",
] as const satisfies ReadonlyArray<keyof PatchWikilinksPolicy>);

/**
 * The members of {@link PageMergePolicy}, asked for by name before any
 * write. A caller that collects the failures of a batch asks first, so a
 * missing operation is never one more collected failure.
 */
export const PAGE_MERGE_POLICY_MEMBERS = Object.freeze([
  ...PATCH_WIKILINKS_POLICY_MEMBERS,
  "setMergedInto",
] as const satisfies ReadonlyArray<keyof PageMergePolicy>);

/**
 * A wikilink rewrite that gave up partway: `rewritten` files were
 * repointed before the write that refused.
 *
 * Carrying the count on the error is what lets the merge's fail-soft
 * caller report how far the pass got - the rewrite half landed, so a
 * bare message would leave the reader unable to tell how much of the
 * repoint the vault actually took.
 */
export class PatchWikilinksError extends Error {
  /** Files the pass rewrote before the one it could not. */
  readonly rewritten: number;
  constructor(rewritten: number, path: string, reason: string) {
    super(
      `patchWikilinks: rewrote ${rewritten} file(s), then could not write ` + `${path}: ${reason}`,
    );
    this.name = "PatchWikilinksError";
    this.rewritten = rewritten;
  }
}

/**
 * Rewrite every `[[<oldTarget>]]` reference inside `<vault>/Brain/`
 * to `[[<newTarget>]]`. Returns the number of files touched.
 *
 * The page merge's spelling of `retargetWikilinks`: one id-shaped
 * target, the Brain root, applied. Kept as its own name because that IS
 * the merge's whole vocabulary - a page id is not a path and has no
 * basename spelling - and widening the merge's call site would have made
 * it answer questions it does not ask.
 *
 * Raises a {@link PatchWikilinksError} on a write failure rather than
 * reporting it. The merge's caller counts files and has nowhere to put
 * the identity of one that did not take, so for THIS spelling a failure
 * has to be an error; the note-file lifecycle, which does have somewhere
 * to put it, reads `failed`.
 */
export function patchWikilinks(
  vault: string,
  configPath: string,
  oldTarget: string,
  newTarget: string,
  policy: PatchWikilinksPolicy,
): number {
  requirePolicyOperations(policy, PATCH_WIKILINKS_POLICY_MEMBERS, "patchWikilinks");
  if (oldTarget === newTarget) {
    // Vault-identity write guard (context-integrity-gates, Unit J):
    // asserted on the no-op path too, so a caller pointed at a foreign
    // vault is refused whether or not its arguments happened to be equal.
    assertVaultIdentityForWrite(vault);
    return 0;
  }
  const report = policy.retargetWikilinks(vault, configPath, [{ from: oldTarget, to: newTarget }], {
    policy,
  });
  const first = report.failed[0];
  if (first !== undefined) {
    throw new PatchWikilinksError(report.rewritten.length, first.path, first.reason);
  }
  return report.rewritten.length;
}

export interface MergePageResult {
  readonly canonical: string;
  readonly secondary: string;
  /** Files whose wikilinks were rewritten to point at the canonical. */
  readonly wikilinksUpdated: number;
}

/**
 * Merge a secondary page into a canonical one:
 *   1. Stamp `merged_into:` on the secondary.
 *   2. Rewrite `[[<secondary>]]` wikilinks to `[[<canonical>]]`.
 *
 * Returns the number of vault files touched by the wikilink patcher
 * so the caller can report it. Idempotent: calling twice with the
 * same arguments leaves the merged-into pointer in place and yields
 * `wikilinksUpdated: 0` on the second call.
 *
 * Raises when the canonical is private and the secondary is not, and
 * `MergeChainError` rather than writing when the secondary
 * already points at a different canonical, or when the canonical
 * already resolves back through the secondary. Neither is reachable
 * from {@link findDuplicateCandidates} any more, which is the point: a
 * merge this pass proposes is one it has established is still open.
 */
export function mergePage(
  vault: string,
  secondaryId: string,
  canonicalId: string,
  configPath: string,
  policy: PageMergePolicy,
): MergePageResult {
  // Before the pointer lands: a policy value that cannot rewrite the links refuses the merge whole.
  requirePolicyOperations(policy, PAGE_MERGE_POLICY_MEMBERS, "mergePage");
  // The pointer and the rewritten links would name a private page on open ones.
  if (
    logRefsNamePrivatePage(vault, [canonicalId]) &&
    !logRefsNamePrivatePage(vault, [secondaryId])
  ) {
    throw new Error(
      `nothing was merged, because ${canonicalId} is private and ${secondaryId} is not: ` +
        `mark ${secondaryId} \`visibility: private\` as well, or remove one of the two`,
    );
  }
  // Also before it: a page that cannot be read may link to the secondary.
  const [unread] = policy.retargetWikilinks(vault, configPath, [{ from: secondaryId }], {
    policy,
    apply: false,
  }).unread;
  if (unread !== undefined) {
    throw new Error(
      `nothing was merged, because ${unread.path} may link to ${secondaryId} and ${unread.reason}`,
    );
  }
  policy.setMergedInto(vault, secondaryId, canonicalId);
  const touched = patchWikilinks(vault, configPath, secondaryId, canonicalId, policy);
  return Object.freeze({
    canonical: canonicalId,
    secondary: secondaryId,
    wikilinksUpdated: touched,
  });
}
