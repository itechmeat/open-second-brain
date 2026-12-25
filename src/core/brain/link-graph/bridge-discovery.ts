/**
 * Bridge discovery (link-recall-intelligence, t_ab540afe).
 *
 * Traversal only follows edges someone wrote; unlinked-mentions only
 * catches textual name-drops. This pass finds the third kind of
 * latent structure: two notes that are embedding-near but share no
 * edge and never name each other. Orphan-first - candidates are
 * scanned in ascending inbound-link order, so weakly connected notes
 * get bridged before well-wired hubs.
 *
 * Strictly read-only against note bodies. Output is a REVIEWABLE
 * artifact (`Brain/proposals/bridges.md`, regenerated per run);
 * `acceptBridge` is the only path that mutates a user note, one pair
 * at a time, on operator/agent initiative. Dismissals persist in
 * `Brain/proposals/bridges-dismissed.json` so re-runs stay quiet.
 *
 * Similarity: chunk embeddings are unit-normalised, so the sqlite-vec
 * L2 distance converts exactly (cos = 1 - d^2 / 2). Fail-soft: a
 * vault without embeddings reports `vecAvailable: false` and proposes
 * nothing.
 */

import { basename, join, relative, resolve } from "node:path";

import type { LinkGraphStore } from "./graph-store.ts";
import { assertLaneWriteAtReach } from "../../store/lane-reach-guard.ts";
import { withNoteLock } from "../../store/local-lock.ts";
import { normalizeRelationTarget } from "../../graph/frontmatter-relations.ts";
import { toPosix } from "../../path-safety.ts";
import { isoSecondAt, MAINTENANCE_LANE_REACH, resolveNotePathIn } from "../../paths/index.ts";
import type { PolicyHandle, Safeguard, VaultScopeRules } from "../policy/index.ts";
import {
  editFrontmatterText,
  formatFrontmatter,
  FrontmatterEditError,
  leadsIntoCore,
  listVaultPages,
  parseFrontmatter,
  parseFrontmatterText,
  readPageForEdit,
  writeEditedPage,
} from "../../vault.ts";
import type {
  ClaimsEntityScopeGroup,
  ClaimsSchemaPackGroup,
  SchemaPack,
} from "../../claims/index.ts";
import { OPERATION } from "../policy/index.ts";
import { progressCounter, withProgress, type ProgressCounter } from "../../answers/progress.ts";
import {
  assertLaneWrite,
  isPrivatePageFile,
  readLaneText,
  rewriteLaneText,
  writeLaneText,
} from "../../store/lane-pages.ts";
import { assertVaultIdentityForWrite } from "../vault-identity.ts";

export const BRIDGE_DEFAULT_MIN_SIMILARITY = 0.8;
export const BRIDGE_DEFAULT_MAX_PROPOSALS = 10;
export const BRIDGE_DEFAULT_MAX_CANDIDATES = 25;
/** Chunk embeddings sampled per candidate document. */
const BRIDGE_CHUNKS_PER_DOC = 3;
/** KNN depth per sampled chunk. */
const BRIDGE_KNN_K = 10;

export interface BridgeProposal {
  readonly source: string;
  readonly target: string;
  /** Cosine similarity of the closest chunk pair, [0, 1]. */
  readonly similarity: number;
  readonly sourceInbound: number;
  readonly targetInbound: number;
}

export interface BridgeDiscoveryReport {
  readonly proposals: ReadonlyArray<BridgeProposal>;
  readonly scannedCandidates: number;
  readonly vecAvailable: boolean;
  readonly reason?: string;
}

export interface DiscoverBridgesOptions {
  readonly minSimilarity?: number;
  readonly maxProposals?: number;
  readonly maxCandidates?: number;
  /** Pair keys (see {@link bridgePairKey}) to suppress. */
  readonly dismissed?: ReadonlySet<string>;
  /**
   * Cooperative deadline (t_06784b8d): checkpointed at entry and once
   * per scanned candidate document.
   */
  readonly safeguard?: Safeguard;
  /**
   * Live progress observer (nothing-runs-unwatched, U1). Emitted at the
   * same boundaries the deadline is checked at; absence means nobody
   * asked and the scan behaves exactly as before.
   */
  readonly onProgress?: import("../../answers/progress.ts").ProgressSink;
}

/** The one stage this scan has: it walks candidates and compares them. */
const BRIDGE_STAGE = "candidates";

/** Canonical unordered pair key. */
export function bridgePairKey(a: string, b: string): string {
  return [a, b].toSorted().join("::");
}

/**
 * Propose bridges over the open store. Deterministic for a fixed
 * index state; performs no writes.
 */
export function discoverBridges(
  store: LinkGraphStore,
  opts: DiscoverBridgesOptions = {},
): BridgeDiscoveryReport {
  const progress = progressCounter(OPERATION.bridges, opts.onProgress);
  progress.start(BRIDGE_STAGE);
  return withProgress(progress, () => discoverBridgesRun(store, opts, progress));
}

function discoverBridgesRun(
  store: LinkGraphStore,
  opts: DiscoverBridgesOptions,
  progress: ProgressCounter,
): BridgeDiscoveryReport {
  const minSimilarity = opts.minSimilarity ?? BRIDGE_DEFAULT_MIN_SIMILARITY;
  const maxProposals = Math.max(1, opts.maxProposals ?? BRIDGE_DEFAULT_MAX_PROPOSALS);
  const maxCandidates = Math.max(1, opts.maxCandidates ?? BRIDGE_DEFAULT_MAX_CANDIDATES);
  const dismissed = opts.dismissed ?? new Set<string>();
  opts.safeguard?.checkpoint();

  if (!store.vecLoaded() || store.countEmbeddings() === 0) {
    return Object.freeze({
      proposals: Object.freeze([]),
      scannedCandidates: 0,
      vecAvailable: false,
      reason: "no embedding layer: index the vault with embeddings enabled first",
    });
  }

  const documents = store.listDocuments();
  const pathById = new Map<number, string>();
  for (const [path, summary] of documents) pathById.set(summary.id, path);

  // Existing doc-level edges (either direction) and inbound counts.
  const linkedPairs = new Set<string>();
  const inbound = new Map<number, number>();
  for (const { source, target } of store.resolvedDocLinkPairs()) {
    if (source === target) continue;
    const sourcePath = pathById.get(source);
    const targetPath = pathById.get(target);
    if (!sourcePath || !targetPath) continue;
    linkedPairs.add(bridgePairKey(sourcePath, targetPath));
    inbound.set(target, (inbound.get(target) ?? 0) + 1);
  }

  // Orphans first: ascending inbound count, path tie-break.
  const candidates = [...documents.entries()]
    .map(([path, summary]) => ({ path, id: summary.id, inbound: inbound.get(summary.id) ?? 0 }))
    .toSorted((a, b) =>
      a.inbound !== b.inbound ? a.inbound - b.inbound : a.path < b.path ? -1 : 1,
    )
    .slice(0, maxCandidates);

  // Best similarity per unordered pair.
  const best = new Map<string, BridgeProposal>();
  // The denominator is known here and only here: `candidates` was
  // materialised and sliced above, unlike the index walk which consumes a
  // generator and can never report a fraction.
  progress.start(BRIDGE_STAGE, candidates.length);
  for (const candidate of candidates) {
    // Cooperative deadline: abort between candidates (read-only scan).
    opts.safeguard?.checkpoint();
    progress.advance(BRIDGE_STAGE);
    const chunks = store.chunksForDocument(candidate.id).slice(0, BRIDGE_CHUNKS_PER_DOC);
    for (const chunk of chunks) {
      const embedding = store.embeddingForChunk(chunk.id);
      if (embedding === null) continue;
      for (const hit of store.semanticTopK(embedding, { limit: BRIDGE_KNN_K })) {
        if (hit.documentId === candidate.id) continue;
        const otherPath = pathById.get(hit.documentId);
        if (!otherPath) continue;
        // Unit vectors: L2^2 = 2 - 2cos.
        const similarity = 1 - (hit.distance * hit.distance) / 2;
        if (similarity < minSimilarity) continue;
        const key = bridgePairKey(candidate.path, otherPath);
        if (linkedPairs.has(key) || dismissed.has(key)) continue;
        const existing = best.get(key);
        if (existing && existing.similarity >= similarity) continue;
        best.set(
          key,
          Object.freeze({
            source: candidate.path,
            target: otherPath,
            similarity,
            sourceInbound: candidate.inbound,
            targetInbound: inbound.get(hit.documentId) ?? 0,
          }),
        );
      }
    }
  }

  const proposals = [...best.values()]
    .toSorted((a, b) =>
      a.similarity !== b.similarity
        ? b.similarity - a.similarity
        : bridgePairKey(a.source, a.target) < bridgePairKey(b.source, b.target)
          ? -1
          : 1,
    )
    .slice(0, maxProposals);

  return Object.freeze({
    proposals: Object.freeze(proposals),
    scannedCandidates: candidates.length,
    vecAvailable: true,
  });
}

// ── proposal artifact ────────────────────────────────────────────────────────

function proposalsPath(vault: string): string {
  return join(vault, "Brain", "proposals", "bridges.md");
}

/** The dismissal list of `vault`, an entry a dismissal addresses with a write. */
export function dismissedBridgesPath(vault: string): string {
  return join(vault, "Brain", "proposals", "bridges-dismissed.json");
}

/**
 * Regenerate the reviewable proposals artifact. Derived file: the
 * whole document is replaced on every run.
 */
export function writeBridgeProposals(
  vault: string,
  report: BridgeDiscoveryReport,
  opts: { readonly now: Date },
): string {
  // Vault-identity write guard (context-integrity-gates, Unit J).
  assertLaneWrite(vault);
  const path = proposalsPath(vault);
  const lines: string[] = [
    "# Bridge proposals",
    "",
    "Auto-generated by `o2b brain links discover`. Do not edit - regenerated",
    "on every run. Accept a pair with `o2b brain links accept <source> <target>`,",
    "silence one with `o2b brain links dismiss <source> <target>`.",
    "",
  ];
  if (report.proposals.length === 0) {
    lines.push(
      report.vecAvailable
        ? "No bridge proposals: every embedding-near pair is already linked or dismissed."
        : `No bridge proposals: ${report.reason ?? "vec layer unavailable"}.`,
    );
  } else {
    lines.push("| source | target | similarity | inbound (src/tgt) |");
    lines.push("| --- | --- | --- | --- |");
    for (const p of report.proposals) {
      lines.push(
        `| [[${noteId(p.source)}]] (${p.source}) | [[${noteId(p.target)}]] (${p.target}) | ${p.similarity.toFixed(3)} | ${p.sourceInbound}/${p.targetInbound} |`,
      );
    }
  }
  const content = formatFrontmatter(
    {
      kind: "brain-bridge-proposals",
      generated_at: isoSecondAt({ nowMs: opts.now.getTime() }),
      proposals: report.proposals.length,
      scanned_candidates: report.scannedCandidates,
    },
    lines.join("\n"),
  );
  rewriteLaneText(vault, path, content);
  return path;
}

/** Persisted dismissals, unordered pair keys. Fail-soft read. */
export function readDismissedBridges(vault: string): Set<string> {
  const text = readLaneText(vault, dismissedBridgesPath(vault));
  if (text === null) return new Set();
  try {
    const parsed: unknown = JSON.parse(text);
    const pairs = (parsed as { pairs?: unknown }).pairs;
    if (!Array.isArray(pairs)) return new Set();
    return new Set(pairs.filter((p): p is string => typeof p === "string"));
  } catch {
    return new Set();
  }
}

/** Persist one dismissal; returns true when it was new. */
export function dismissBridge(vault: string, source: string, target: string): boolean {
  // Vault-identity write guard (context-integrity-gates, Unit J).
  assertLaneWrite(vault);
  // A caller still inside a below-reach scope (not the tool, which
  // judges before it shows `private`): a list held in `private` refuses.
  assertLaneWriteAtReach(vault, [dismissedBridgesPath(vault)]);
  const key = bridgePairKey(source, target);
  const dismissed = readDismissedBridges(vault);
  if (dismissed.has(key)) return false;
  dismissed.add(key);
  writeLaneText(
    vault,
    dismissedBridgesPath(vault),
    JSON.stringify({ pairs: [...dismissed].toSorted() }, null, 2) + "\n",
  );
  return true;
}

// ── accept ───────────────────────────────────────────────────────────────────

export interface AcceptBridgeResult {
  readonly changed: boolean;
  /** Normalised related targets after the write. */
  readonly related: ReadonlyArray<string>;
}

/** Note id used inside a wikilink: basename without `.md`. */
function noteId(relPath: string): string {
  return basename(relPath, ".md");
}

/**
 * What accepting a bridge takes from its caller: the scope members of one
 * policy handle and the claims operations, composed where the accept is
 * handled from the policy and claims doors.
 *
 * The members decide only what the policy and claims modules decide: the
 * scope and entity status of the namesakes that choose the spelling of
 * the link, and whether the schema pack allows the link. Every other
 * refusal of an accept (the vault identity guard, a path outside the
 * vault, through a link or not, a missing endpoint) is decided inside
 * {@link acceptBridge} and no member can skip it. A missing member
 * refuses before anything is read or written.
 */
export interface BridgeAcceptPort {
  /** The schema pack whose `related` link constraints the accept honors. */
  readonly pack?: SchemaPack;
  /** The paths the caller may read; one it may not is answered as missing. Absent, every path. */
  readonly readable?: (rel: string) => boolean;
  /** Match one vault-relative path against resolved scope rules. */
  readonly matchScope: Awaited<ReturnType<PolicyHandle["scope"]>>["matchScope"];
  /**
   * Resolve the vault's scope rules. Called once per accept, after both
   * endpoints are validated, exactly where the basename census needs them.
   */
  readonly resolveScopeRules: () => VaultScopeRules;
  readonly linkConstraintAllows: ClaimsSchemaPackGroup["linkConstraintAllows"];
  readonly vaultPageInStatusScope: ClaimsEntityScopeGroup["vaultPageInStatusScope"];
  readonly ENTITY_STATUS_SCOPE: ClaimsEntityScopeGroup["ENTITY_STATUS_SCOPE"];
}

/** The members of {@link BridgeAcceptPort} an accept cannot run without. */
const BRIDGE_ACCEPT_OPERATIONS = [
  "matchScope",
  "resolveScopeRules",
  "linkConstraintAllows",
  "vaultPageInStatusScope",
] as const;

/** Refuse a port with a missing member, before any read or write. */
function assertBridgeAcceptPort(port: BridgeAcceptPort): void {
  if (port === null || typeof port !== "object") {
    throw new TypeError("acceptBridge requires its operations from its caller");
  }
  for (const name of BRIDGE_ACCEPT_OPERATIONS) {
    if (typeof port[name] !== "function") {
      throw new TypeError(`acceptBridge requires ${name} from its caller`);
    }
  }
  const scope = port.ENTITY_STATUS_SCOPE as { readonly readable?: unknown } | undefined;
  if (scope === null || typeof scope !== "object" || scope.readable === undefined) {
    throw new TypeError("acceptBridge requires ENTITY_STATUS_SCOPE from its caller");
  }
}

/**
 * Accept one proposal: append `related: "[[target]]"` to the source
 * note's frontmatter. Idempotent (normalised target comparison);
 * validates both endpoints exist inside the vault; honors a schema
 * pack's `related` link constraints when one is supplied. Refused when the
 * target is private and the source is not, and when the source lies in the
 * fixed core of the vault scope. When the
 * target's basename is ambiguous across the vault, the wikilink keeps
 * the full vault-relative path so the edge cannot point at the wrong
 * note.
 */
export function acceptBridge(
  vault: string,
  source: string,
  target: string,
  opts: BridgeAcceptPort,
): AcceptBridgeResult {
  assertBridgeAcceptPort(opts);
  // The link is written into the source note's frontmatter, a vault write
  // like any other: frozen vault, wrong store and running migration refuse.
  assertVaultIdentityForWrite(vault);
  // The note context wants a fully qualified root; a vault named relative
  // to the working directory (`--vault ./notes`) is resolved here, once.
  const notes = { vaultRoot: resolve(vault) };
  const reached = {
    mustExist: true,
    ...(opts.readable !== undefined ? { readable: opts.readable } : {}),
  };
  const sourceAbs = resolveNotePathIn(notes, source, reached);
  const targetAbs = resolveNotePathIn(notes, target, reached);
  if (leadsIntoCore(vault, source)) {
    throw new Error(
      `nothing was linked, because ${source} lies in a version control or key folder: ` +
        "no note is changed there",
    );
  }

  // The error names no page; the one it is about is the source.
  const ofSource = <T>(run: () => T): T => {
    try {
      return run();
    } catch (err) {
      if (!(err instanceof FrontmatterEditError)) throw err;
      throw new FrontmatterEditError(`${source} was left as it is: ${err.message}`, { cause: err });
    }
  };
  const raw = ofSource(() => readPageForEdit(sourceAbs));
  const [meta] = parseFrontmatterText(raw);
  const targetBase = noteId(target);
  const targetFull = target.replace(/\.md$/u, "");
  const ambiguous = countBasenameMatches(vault, targetBase, target, opts) > 1;
  const link = `[[${ambiguous ? targetFull : targetBase}]]`;

  const current = meta["related"];
  const items: string[] =
    current === undefined || current === ""
      ? []
      : Array.isArray(current)
        ? current.map(String)
        : [String(current)];

  // Idempotency is checked BEFORE constraint validation: re-accepting
  // an already-present link returns changed:false without re-judging
  // it, because no write occurs either way. Both the basename and the
  // full-path form count as already-linked.
  const existingNorm = new Set(items.map((item) => normalizeRelationTarget(item)));
  if (existingNorm.has(targetBase) || existingNorm.has(targetFull)) {
    return Object.freeze({ changed: false, related: Object.freeze([...items]) });
  }

  if (isPrivatePageFile(targetAbs, vault) && !isPrivatePageFile(sourceAbs, vault)) {
    throw new Error(
      `nothing was linked, because ${target} is private and ${source} is not: ` +
        `mark ${source} \`visibility: private\` as well, or write the link yourself`,
    );
  }

  if (opts.pack && Object.keys(opts.pack.link_constraints).length > 0) {
    const sourceType = frontmatterType(meta);
    const targetType = frontmatterType(
      parseFrontmatter(resolveNotePathIn(notes, target, { mustExist: true }))[0],
    );
    if (!opts.linkConstraintAllows(opts.pack.link_constraints, "related", sourceType, targetType)) {
      const declared = opts.pack.link_constraints["related"] ?? [];
      throw new Error(
        `link constraint violation: related ${sourceType ?? "?"}->${targetType ?? "?"} is not allowed ` +
          `(declared: ${declared.join(", ")})`,
      );
    }
  }

  const next = [...items, link];
  const related = next.length === 1 ? next[0]! : next;
  ofSource(() =>
    writeEditedPage(sourceAbs, raw, editFrontmatterText(raw, { related }), withNoteLock),
  );
  return Object.freeze({ changed: true, related: Object.freeze(next) });
}

/**
 * Number of vault pages sharing one basename (without `.md`).
 *
 * The page at `target` - the one the caller explicitly named and
 * `acceptBridge` has already validated to exist - is always counted.
 * The two rules below filter only the OTHER namesakes:
 *
 *   - Entity status: a quarantined entity page is not counted (the walk
 *     has no skip list, so it reaches `Brain/entities/` like any other
 *     subtree).
 *   - Vault scope (t_fd842db0): a page outside the operator's scope -
 *     an `ignore_paths` entry, outside the `include_paths` allowlist, or
 *     under a frozen default ignore - is not part of the vault by
 *     definition (`vault-scope`'s own reading), so it can no more anchor
 *     a wikilink than a missing file would. This is the same rule set
 *     the scope-aware lint and resolution surfaces resolve by
 *     (`page-dedup`'s basename census, the note-title resolver); the
 *     narrow walk below stays untouched because its population feeds a
 *     dozen unrelated products.
 *
 * Skipping the target itself would let an in-scope twin answer the
 * census alone: an out-of-scope target with a twin would then be
 * spelled `[[basename]]`, and the wikilink would resolve to the twin.
 *
 * The census decides the SPELLING only: `acceptBridge` validates
 * existence, not scope, so a caller who explicitly names an
 * out-of-scope target still gets it accepted - that edge predates the
 * scope filter and is unchanged by it.
 */
function countBasenameMatches(
  vault: string,
  base: string,
  target: string,
  port: Pick<
    BridgeAcceptPort,
    "matchScope" | "resolveScopeRules" | "vaultPageInStatusScope" | "ENTITY_STATUS_SCOPE"
  >,
): number {
  // Resolved once, above the loop: one existsSync + YAML load per
  // accept, which is per operator action.
  const rules = port.resolveScopeRules();
  const targetRel = toPosix(target);
  let count = 0;
  for (const page of listVaultPages(vault, { reach: MAINTENANCE_LANE_REACH })) {
    if (basename(page.path, ".md") !== base) continue;
    // The scope predicate needs the vault-relative POSIX path: a raw
    // host path would silently never match a path rule.
    const pageRel = toPosix(relative(vault, page.path));
    // The named target counts itself, before any scope skip: its
    // existence is already validated, and only the OTHER candidates
    // are subject to the filters below.
    if (pageRel === targetRel) {
      count++;
      continue;
    }
    if (!port.vaultPageInStatusScope(page.metadata, port.ENTITY_STATUS_SCOPE.readable)) continue;
    if (!port.matchScope(pageRel, rules).inScope) continue;
    count++;
  }
  return count;
}

function frontmatterType(meta: Record<string, unknown>): string | null {
  const raw = meta["type"];
  return typeof raw === "string" && raw.trim().length > 0 ? raw.trim().toLowerCase() : null;
}
