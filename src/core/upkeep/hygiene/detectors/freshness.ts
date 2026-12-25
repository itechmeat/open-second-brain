/**
 * Freshness detector (continuity-hygiene-freshness suite; kanban
 * t_d9624ef6): wraps the source-freshness substrate as a hygiene
 * detector. Stale pages propose `recompile` (the targeted-recompile
 * executor picks them up); orphaned pages propose `review` - deleting
 * a page because its sources vanished is an operator call.
 *
 * After them it names the source pages and distillations whose source is a
 * file of the vault: one that has changed since the page was made or is
 * missing, several source pages about one source, and in one last finding
 * how many pages cannot be told about. All of these propose `review`: no
 * command takes a source in again, that takes a reader.
 *
 * Below local reach an absent source gets the silence a hidden one gets, or
 * the finding would tell that the hidden file is there.
 */

import { statSync } from "node:fs";
import { join, posix } from "node:path";

import { BRAIN_DISTILLATIONS_REL, BRAIN_SOURCES_REL } from "../../../brain/path-constants.ts";
import { vaultRelative } from "../../../path-safety.ts";
import { TRANSPORT_REACH } from "../../../paths/index.ts";
import { privateRegionSpans } from "../../../redactor.ts";
import { BRAIN_DISTILLATION_KIND } from "../../../sources/distill/distill-source.ts";
import { scanFreshness, sourceShown } from "../../../sources/freshness.ts";
import { BRAIN_SOURCE_KIND } from "../../../sources/ingest/ingest.ts";
import {
  readSourceOrigin,
  sourceIdentity,
  SourceTrustError,
  vaultShapedIdentity,
} from "../../../sources/intake/source-trust.ts";
import {
  type FrontmatterCache,
  isPathReadableAtReach,
  storedMemoryPageText,
} from "../../../sources/provenance/reach-read.ts";
import { isArchiveHash } from "../../../sources/provenance/source-archive.ts";
import { privateWithheld } from "../../../store/caller-reach.ts";
import { lanePageExists, parseLanePage } from "../../../store/lane-pages.ts";
import {
  SOURCE_CONTENT_HASH_FRONTMATTER_KEY,
  UNTRUSTED_SOURCE_FRONTMATTER_KEY,
  type FrontmatterMap,
} from "../../../text/index.ts";
import { lanePageRels } from "./capture-scope.ts";
import { hygieneFindingId, walkedPageShown } from "./id.ts";
import type { HygieneDetectorContext, HygieneFinding, HygieneSeverity } from "../types.ts";

/**
 * The bytes one sweep reads of the sources of pages. The sweep can run at the
 * end of a turn, so it has a bound; a file that no longer fits is not checked.
 * Below local reach the files that are or may be private in part are read
 * without counting towards it, each up to the size limit of an ingest.
 */
const SOURCE_SWEEP_MAX_BYTES = 256 * 1024 * 1024;

export function detectFreshness(
  vault: string,
  ctx: Pick<HygieneDetectorContext, "readable" | "visible"> = {},
): ReadonlyArray<HygieneFinding> {
  const report = scanFreshness(vault, ctx.readable);
  const shown = (page: string): boolean => walkedPageShown(ctx, vaultRelative(page, vault));
  const findings: HygieneFinding[] = [];
  for (const stale of report.stale.filter(({ page }) => shown(page))) {
    findings.push(
      Object.freeze({
        id: hygieneFindingId("freshness", [stale.page]),
        detector: "freshness" as const,
        severity: "action" as const,
        title: `Derived page is stale: ${stale.changed_sources.length} changed, ${stale.missing_sources.length} missing source(s)`,
        targets: Object.freeze([stale.page]),
        proposed_action: "recompile" as const,
        evidence: Object.freeze({
          changed_sources: stale.changed_sources,
          missing_sources: stale.missing_sources,
        }),
      }),
    );
  }
  for (const orphan of report.orphaned.filter(shown)) {
    findings.push(
      Object.freeze({
        id: hygieneFindingId("freshness", [orphan]),
        detector: "freshness" as const,
        severity: "warning" as const,
        title: "Derived page is orphaned: every recorded source is gone",
        targets: Object.freeze([orphan]),
        proposed_action: "review" as const,
        evidence: Object.freeze({}),
      }),
    );
  }
  for (const invalid of report.invalid_contract.filter(shown)) {
    findings.push(
      Object.freeze({
        id: hygieneFindingId("freshness", [invalid]),
        detector: "freshness" as const,
        severity: "info" as const,
        title: "Source-freshness contract is malformed on this page",
        targets: Object.freeze([invalid]),
        proposed_action: "review" as const,
        evidence: Object.freeze({}),
      }),
    );
  }
  findings.push(...sourceFindings(vault, ctx.readable));
  return Object.freeze(findings);
}

/** What stands at the place a source names, as far as this sweep could tell. */
type SourceLook =
  | { readonly state: "read"; readonly digest: string; readonly holdsPrivatePart: boolean }
  | { readonly state: "missing" }
  | { readonly state: "unchecked" };

/** The findings about source pages and distillations, in the order of their paths. */
function sourceFindings(
  vault: string,
  callerReadable: HygieneDetectorContext["readable"],
): ReadonlyArray<HygieneFinding> {
  const below = privateWithheld();
  const cache: FrontmatterCache = new Map();
  const remotely = (rel: string): boolean =>
    isPathReadableAtReach(vault, rel, TRANSPORT_REACH.remote, cache);
  // A caller below local reach that brings no rule of its own gets that of a remote reader.
  const readable = callerReadable ?? (below ? remotely : undefined);
  const lookAt = sourceReader(vault, cache, below);

  const findings: HygieneFinding[] = [];
  const pagesOf = new Map<string, string[]>();
  let withoutDigest = 0;
  let notChecked = 0;
  for (const page of sourcedPages(vault)) {
    if (readable?.(page) === false) continue;
    const [meta] = parseLanePage(vault, join(vault, page));
    const isSourcePage = meta["kind"] === BRAIN_SOURCE_KIND;
    if (!isSourcePage && meta["kind"] !== BRAIN_DISTILLATION_KIND) continue;
    const source = vaultSourceOf(vault, meta);
    if (source === null || !sourceShown(vault, source, readable)) continue;
    const look = lookAt(source);
    if (below && (look.state !== "read" || look.holdsPrivatePart)) continue;

    if (isSourcePage) pagesOf.set(source, [...(pagesOf.get(source) ?? []), page]);
    const digest = pageDigest(meta, isSourcePage);
    // A trusted distillation always has a digest; one without it says nothing of a file.
    if (digest === null && !isSourcePage) continue;
    if (look.state === "unchecked") {
      notChecked += 1;
    } else if (look.state === "missing") {
      if (digest !== null || !isMarkedUntrusted(meta)) {
        findings.push(missingFinding(page, source, digest));
      }
    } else if (digest === null) {
      // An ingest stamps no page about a source a remote reader may not read whole.
      if (look.holdsPrivatePart || !sourceShown(vault, source, remotely)) notChecked += 1;
      else withoutDigest += 1;
    } else if (digest !== look.digest) {
      findings.push(
        changedFinding(page, source, below ? null : { page: digest, now: look.digest }),
      );
    }
  }
  for (const [source, pages] of pagesOf) {
    if (pages.length > 1) findings.push(doubleFinding(source, pages, below));
  }
  if (withoutDigest + notChecked > 0) {
    findings.push(countFinding(withoutDigest, below ? null : notChecked));
  }
  return findings;
}

/** The pages under the folders of source pages and distillations, sorted. */
function sourcedPages(vault: string): ReadonlyArray<string> {
  return [BRAIN_DISTILLATIONS_REL, BRAIN_SOURCES_REL]
    .flatMap((dir) => lanePageRels(vault, dir).map((rel) => posix.join(dir, rel)))
    .toSorted();
}

/** The identity of the page's source when it is a place in the vault; `null` for an address. */
function vaultSourceOf(vault: string, meta: FrontmatterMap): string | null {
  const source = meta["source_path"];
  if (typeof source !== "string" || vaultShapedIdentity(vault, source) === null) return null;
  return sourceIdentity(vault, source);
}

/**
 * The digest of the source's bytes the page carries. An early distillation has
 * it under `source_hash` alone; on a source page that key holds another hash.
 */
function pageDigest(meta: FrontmatterMap, isSourcePage: boolean): string | null {
  const digest =
    meta[SOURCE_CONTENT_HASH_FRONTMATTER_KEY] ?? (isSourcePage ? null : meta["source_hash"]);
  return isArchiveHash(digest) ? digest : null;
}

/** Whether the page was written about a source that was no file of the vault then. */
function isMarkedUntrusted(meta: FrontmatterMap): boolean {
  return String(meta[UNTRUSTED_SOURCE_FRONTMATTER_KEY]) === "true";
}

/**
 * Looks at each source once, with the read of the ingest, so the digests are
 * comparable. Below local reach a file with a private part does not count
 * towards the bound: its size would decide which other pages are checked.
 */
function sourceReader(
  vault: string,
  cache: FrontmatterCache,
  below: boolean,
): (source: string) => SourceLook {
  const looks = new Map<string, SourceLook>();
  let bytesRead = 0;
  const lookAt = (source: string): SourceLook => {
    if (bytesRead + sizeOf(join(vault, source)) > SOURCE_SWEEP_MAX_BYTES)
      return { state: "unchecked" };
    let origin: ReturnType<typeof readSourceOrigin>;
    try {
      origin = readSourceOrigin(vault, source);
    } catch (error) {
      // Over the limit of the ingest, or the filesystem refuses the read.
      if (error instanceof SourceTrustError) return { state: "unchecked" };
      throw error;
    }
    if (origin.bytes === undefined || origin.contentHash === undefined) {
      return { state: heldByStore(vault, source, cache) ? "unchecked" : "missing" };
    }
    const holdsPrivatePart = hasPrivatePart(origin.bytes, below);
    if (!below || !holdsPrivatePart) bytesRead += origin.bytes.length;
    return { state: "read", digest: origin.contentHash, holdsPrivatePart };
  };
  return (source) => {
    const look = looks.get(source) ?? lookAt(source);
    looks.set(source, look);
    return look;
  };
}

/** The size of the file, or 0 when there is none to ask; the read itself then says why. */
function sizeOf(path: string): number {
  try {
    return statSync(path).size;
  } catch {
    return 0;
  }
}

/** Whether a page that is no file here is a record of the store: it moved, it is not gone. */
function heldByStore(vault: string, source: string, cache: FrontmatterCache): boolean {
  return (
    lanePageExists(vault, join(vault, source)) ||
    storedMemoryPageText(cache, vault, source) !== null
  );
}

/** Whether the bytes hold a private region. With `strict`, bytes that are no text may hold one. */
function hasPrivatePart(bytes: Uint8Array, strict: boolean): boolean {
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: strict }).decode(bytes);
  } catch {
    return true;
  }
  return privateRegionSpans(text).length > 0;
}

function reviewFinding(
  severity: HygieneSeverity,
  title: string,
  targets: ReadonlyArray<string>,
  evidence: Readonly<Record<string, unknown>>,
): HygieneFinding {
  return Object.freeze({
    id: hygieneFindingId("freshness", targets),
    detector: "freshness" as const,
    severity,
    title,
    targets: Object.freeze([...targets]),
    proposed_action: "review" as const,
    evidence: Object.freeze(evidence),
  });
}

/** `digests` is `null` below local reach, where the title names no path either. */
function changedFinding(
  page: string,
  source: string,
  digests: { readonly page: string; readonly now: string } | null,
): HygieneFinding {
  if (digests === null) {
    const title = "The source of a page has changed since the page was made";
    return reviewFinding("warning", title, [page], { source });
  }
  const title = `The source of ${page} has changed since the page was made: ${source}`;
  return reviewFinding("warning", title, [page], {
    source,
    page_digest: digests.page,
    source_digest: digests.now,
  });
}

/** Reported at local reach only. A synced vault may lack the file on this machine alone. */
function missingFinding(page: string, source: string, digest: string | null): HygieneFinding {
  const title =
    `The source of ${page} is missing: ${source} was removed or renamed, ` +
    "or is not on this machine";
  return reviewFinding("warning", title, [page], {
    source,
    ...(digest !== null ? { page_digest: digest } : {}),
  });
}

function doubleFinding(
  source: string,
  pages: ReadonlyArray<string>,
  below: boolean,
): HygieneFinding {
  const title = `${pages.length} source pages are about one source`;
  const named = below ? title : `${title}, ${source}: ${pages.join(", ")}`;
  return reviewFinding("warning", named, pages, { source });
}

/** One finding for both numbers; `notChecked` is `null` below local reach. */
function countFinding(withoutDigest: number, notChecked: number | null): HygieneFinding {
  const parts: string[] = [];
  if (withoutDigest > 0) {
    parts.push(
      `${withoutDigest} source page(s) carry no digest of their source, so a change of it ` +
        "is not seen; an ingest of the source adds the digest",
    );
  }
  if (notChecked !== null && notChecked > 0) {
    parts.push(
      `${notChecked} page(s) cannot be checked: the source is over the size limit of an ingest, ` +
        "cannot be read, is private in whole or in part, or is past the bound of one sweep",
    );
  }
  return reviewFinding("info", parts.join(". "), [], {
    without_digest: withoutDigest,
    ...(notChecked !== null ? { not_checked: notChecked } : {}),
  });
}
