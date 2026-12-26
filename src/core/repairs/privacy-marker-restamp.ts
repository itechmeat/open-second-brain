/**
 * Preview-first restamp of informal privacy markers (write-honesty, F1).
 *
 * The read roots deny a remote read for a page saying `access: private`,
 * `confidentiality: secret` or `sensitivity: confidential` (see
 * `paths/privacy-markers.ts`), so those pages are already withheld from a
 * remote caller. What they do NOT carry is the formal `visibility:`
 * declaration, and every consumer that reads that key directly - derived
 * pages stamped through `strictestVisibility`, an export filtering on the
 * token, an operator auditing reservations - cannot see the claim.
 *
 * This verb makes the claim formal, and it does so the way the repair-verb
 * family already does (`authored-at-backfill.ts` is the template):
 *
 *   - DRY RUN BY DEFAULT. `planPrivacyMarkerRestamp` never writes; the
 *     caller opts into mutation with `{ apply: true }`.
 *   - ADDITIVE ONLY. The reserved token is unioned into `visibility:`.
 *     No key is removed, no declared token is dropped, and a page already
 *     carrying the reserved token is not a candidate at all.
 *   - WRITTEN FROM A RE-READ. The apply loop re-parses each candidate
 *     immediately before its write and recomputes the token list from
 *     that parse, so an edit that landed between the scan and the write
 *     is honoured, and a page whose marker vanished is skipped (it stays
 *     in the reported candidate list, which is what the scan found).
 *     The re-parse is the notice-carrying one: a page whose frontmatter
 *     carries a line the scanner drops would lose that line in a
 *     rewrite, so the apply pass refuses it by name (reported in
 *     `skipped`, with the reason) and leaves its bytes untouched. The
 *     raw block is checked too, for the losses the scanner does not
 *     report: a `#` comment line and an indented nested mapping are
 *     skipped or flattened without a notice, and a rewrite would lose
 *     them all the same.
 *   - IDEMPOTENT. A re-run over a restamped vault reports no candidates
 *     and writes nothing, byte for byte.
 *   - WRITE-GUARDED AT THE ENTRY POINT, ONLY WHEN THE CALL WILL WRITE.
 *     A preview is the operator's way to find out what is there, so it
 *     runs against a root the guard would refuse; an apply asserts
 *     `assertVaultIdentityForWrite` before touching the first file.
 *   - NO RE-EMBEDDING. Only frontmatter is edited; the body and the search
 *     index are untouched, and the index picks the change up on its next
 *     normal run.
 *
 * The scan is the vault walk every root shares (`listVaultPages`), so a
 * page the walk skips - `.git`, `.obsidian`, a generated `index.md` - is
 * not restamped here either. Paths in the result are vault-relative with
 * `/` separators, so a preview reads the same on every platform.
 */

import { readFileSync } from "node:fs";
import { basename, join } from "node:path";

import {
  EXCLUDED_FILES,
  FrontmatterEditError,
  formatFrontmatter,
  matchFrontmatterBlock,
  listVaultPages,
  parseFrontmatterTextWithNotices,
  parseFrontmatterWithNotices,
  writeEditedPage,
  assertEditable,
} from "../vault.ts";
import { isViewPageText, LockedPageError } from "../fs-atomic.ts";
import { DEGRADATION_CODE } from "../integrity/index.ts";
import { vaultRelative } from "../path-safety.ts";
import { MAINTENANCE_LANE_REACH } from "../paths/index.ts";
import { REMOTE_DENY_VISIBILITY_TOKEN, normToken } from "../paths/index.ts";
import { hasPrivacyDenyMarker, visibilityIsUnclear } from "../paths/index.ts";
import type { FrontmatterMap } from "../text/index.ts";
import { assertVaultIdentityForWrite } from "../brain/vault-identity.ts";
import { heldInStore, insideBrain } from "../store/lane-entry-store.ts";
import { lanePagesInStore, readLaneEntrySnapshot } from "../store/lane-entry-store.ts";
import { listLaneTree, parseLanePage, withLaneLock, writeLanePage } from "../store/lane-pages.ts";
import { withNoteLock } from "../store/local-lock.ts";
import { BRAIN_ROOT_REL } from "../fs/index.ts";

/** U+FEFF, which may precede a page's opening fence (see vault.ts). */
const BYTE_ORDER_MARK = 0xfeff;

/** One page whose informal marker is not yet a formal reservation. */
export interface PrivacyMarkerRestampCandidate {
  /** Vault-relative path with `/` separators. */
  readonly path: string;
  /** The `visibility:` tokens the page would carry after the restamp. */
  readonly visibility: ReadonlyArray<string>;
  /** The frontmatter line those tokens render to, for a preview reader. */
  readonly visibilityLine: string;
}

export interface PrivacyMarkerRestampResult {
  /** Whether the run mutated files (`false` for a dry run). */
  readonly applied: boolean;
  /** Pages carrying an informal deny marker (candidates and stamped ones). */
  readonly scanned: number;
  /** Marker pages whose `visibility:` lacks the reserved token. */
  readonly candidates: ReadonlyArray<PrivacyMarkerRestampCandidate>;
  /** Files actually rewritten (0 on a dry run). */
  readonly updated: number;
  /**
   * Candidates the apply pass REFUSED to rewrite, by name, with the
   * reason. A page whose frontmatter parse reports dropped lines stays
   * untouched: the line-based scanner cannot round-trip those lines, so
   * a rewrite would silently drop them and break the no-key-removed
   * promise. Empty on a dry run; the candidate list still shows what the
   * scan found.
   */
  readonly skipped: ReadonlyArray<PrivacyMarkerRestampSkip>;
}

/** One page the apply pass refused, and why. */
export interface PrivacyMarkerRestampSkip {
  /** Vault-relative path with `/` separators. */
  readonly path: string;
  /** Why the page was not rewritten. */
  readonly reason: string;
}

export interface PrivacyMarkerRestampOptions {
  /**
   * When true, rewrite each candidate's frontmatter with the reserved
   * token unioned into `visibility:`. Default false - a pure preview.
   */
  readonly apply?: boolean;
  /**
   * Told the vault-relative path of each page the scan met that is closed
   * because its visibility cannot be read ({@link visibilityIsUnclear}). The
   * restamp leaves such a page alone: what its owner meant is theirs to say.
   */
  readonly onUnclear?: (path: string) => void;
}

/**
 * The page's declared `visibility:` tokens as WRITTEN: a string, or an
 * array, trimmed and with empty entries dropped. Unlike `pageVisibility`
 * this does not lower-case anything, because the restamp must not rewrite
 * a declared token's spelling on its way to adding one.
 */
function declaredTokens(meta: FrontmatterMap): string[] {
  const raw: unknown = meta["visibility"];
  const values: ReadonlyArray<unknown> = Array.isArray(raw)
    ? raw
    : raw === undefined || raw === null
      ? []
      : [raw];
  const out: string[] = [];
  for (const value of values) {
    if (typeof value !== "string") continue;
    const trimmed = value.trim();
    if (trimmed.length > 0) out.push(trimmed);
  }
  return out;
}

/** True when `tokens` already declares the reserved token, however spelled. */
function declaresReserved(tokens: ReadonlyArray<string>): boolean {
  return tokens.some((token) => normToken(token) === REMOTE_DENY_VISIBILITY_TOKEN);
}

/**
 * A frontmatter-safe rendering of ONE visibility token, matching the
 * writer's scalar rule closely enough for a preview: a plain identifier
 * renders bare, anything else is JSON-quoted.
 */
function renderToken(token: string): string {
  return /^[A-Za-z0-9_][\w.:/@+-]*$/.test(token) ? token : JSON.stringify(token);
}

/** The would-be frontmatter line for a token list. */
function renderVisibilityLine(tokens: ReadonlyArray<string>): string {
  return `visibility: [${tokens.map(renderToken).join(", ")}]`;
}

/** The absolute path of a vault-relative, `/`-separated candidate path. */
function absolutePath(vault: string, relPath: string): string {
  return join(vault, ...relPath.split("/"));
}

/**
 * The first line of the raw frontmatter block that a rewrite through the
 * writer cannot round-trip even though the scanner raised NO notice - so
 * the refuse-on-notice guard cannot see it. The scanner skips a `#`
 * comment line silently (the format documents comments as content it
 * discards) and trims each line before matching key/value, so an indented
 * nested mapping is silently flattened into top-level keys. Either way a
 * rewrite re-serialises the parsed map and the original bytes are gone:
 * a comment is deleted, a nested map is flattened. Spelled from the raw
 * text, not from the parsed map, because the loss is in the bytes the
 * parse throws away.
 */
/** The skip reason for frontmatter lines the parse reported dropping. */
function droppedLinesReason(notices: ReadonlyArray<{ readonly code: string }>): string {
  const code = notices[0]!.code;
  return notices.length === 1
    ? `frontmatter parse dropped 1 line; rewriting would lose it (${code})`
    : `frontmatter parse dropped ${notices.length} lines; rewriting would lose them (${code})`;
}

/**
 * Why rewriting a page whose text is `text` from its parsed fields would
 * lose a line (a line the parse reports dropping, or one it skips without
 * a notice), or `null` when nothing would be lost.
 */
function frontmatterLoss(text: string): string | null {
  const notices = parseFrontmatterTextWithNotices(text)[2];
  if (notices.length > 0) return droppedLinesReason(notices);
  const loss = unroundtrippableFrontmatterLine(text);
  return loss === null
    ? null
    : `${loss}; the writer cannot round-trip it, so rewriting would lose it`;
}

function unroundtrippableFrontmatterLine(raw: string): string | null {
  const text = raw.charCodeAt(0) === BYTE_ORDER_MARK ? raw.slice(1) : raw;
  const block = matchFrontmatterBlock(text);
  if (block === null) return null;
  const lines = block.block.split("\n");
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    const trimmed = line.trim();
    if (trimmed === "") continue;
    if (trimmed.startsWith("#")) return `frontmatter line ${i + 1} is a comment`;
    if (/^\s/.test(line)) return `frontmatter line ${i + 1} is indented`;
  }
  return null;
}

/**
 * Scan the vault for informal privacy markers that are not formally
 * reserved. When `apply` is set, union the reserved token into each
 * candidate's `visibility:` through {@link writeFrontmatterAtomic};
 * otherwise report the candidates and write nothing.
 */
/**
 * The frontmatter with the reserved token unioned into `visibility:`, or
 * `null` when the page no longer carries a marker or is already formal
 * (an edit since the scan): a reservation this run no longer owes.
 */
function stampedFields(meta: FrontmatterMap): FrontmatterMap | null {
  if (!hasPrivacyDenyMarker(meta)) return null;
  const declared = declaredTokens(meta);
  if (declaresReserved(declared)) return null;
  return {
    ...meta,
    visibility: Object.freeze([...declared, REMOTE_DENY_VISIBILITY_TOKEN]),
  };
}

/**
 * The pages the restamp scans, with their frontmatter. An unswitched
 * machine walks the whole vault, `Brain/` included. On a store-only
 * machine the `Brain/` pages are lane entries: the walk leaves out the
 * folder (a frozen legacy copy the store no longer reads, which an apply
 * must never rewrite) and the lane store's pages are read instead.
 */
function restampPages(
  vault: string,
): ReadonlyArray<{ readonly path: string; readonly metadata: FrontmatterMap }> {
  const walked = listVaultPages(vault, { reach: MAINTENANCE_LANE_REACH });
  if (!lanePagesInStore(vault)) return walked;
  const skip = new Set(EXCLUDED_FILES.map((name) => name.toLowerCase()));
  const lanes = listLaneTree(vault, join(vault, BRAIN_ROOT_REL), ".md")
    .filter((path) => !skip.has(basename(path).toLowerCase()))
    .map((path) => ({ path, metadata: parseLanePage(vault, path)[0] }));
  return [...walked.filter((page) => !insideBrain(vault, page.path)), ...lanes];
}

/**
 * Stamp one store-held lane entry, under its lane lock: `"updated"` when
 * written, `null` when it owes no stamp any more, or the reason it was
 * skipped. The entry is read once; the write lands only while the store
 * still holds that read, so an edit that landed since (another process, a
 * sync) is never replaced by fields computed from the older entry.
 */
function restampLaneEntry(vault: string, absolute: string): string | null {
  const snapshot = readLaneEntrySnapshot(vault, absolute);
  if (snapshot === null) {
    return "page could not be re-read before the write (the store no longer holds it)";
  }
  // A record the fold could not read may be a newer version of the entry:
  // a write from this read would replace it. Judged on the same read.
  if (!snapshot.whole) {
    return "the lane store could not be read in full; run the restamp again once it reads";
  }
  // The entry's stored text can hold lines its parsed fields omit (a
  // folded block scalar, a comment): a write from the fields would drop
  // them from the store. Refused by name, as a file is.
  const loss = frontmatterLoss(snapshot.text);
  if (loss !== null) return loss;
  const stamped = stampedFields(snapshot.page.frontmatter);
  if (stamped === null) return null;
  if (!snapshot.unchanged()) {
    return "page changed while it was read for the write; run the restamp again";
  }
  // The stamp only adds the reserved token to an entry another writer
  // made: it keeps that writer's authority, so a later writer of the same
  // standing (an agent refreshing a source summary, a person) can still
  // replace the entry. Written at the operator's authority it would
  // outrank every later agent write of the whole entry.
  writeLanePage(vault, absolute, stamped, snapshot.page.body, {
    overwrite: true,
    ...(snapshot.authority !== null ? { authority: snapshot.authority } : {}),
  });
  return "updated";
}

export function planPrivacyMarkerRestamp(
  vault: string,
  opts: PrivacyMarkerRestampOptions = {},
): PrivacyMarkerRestampResult {
  const apply = opts.apply === true;
  // The write guard is a WRITE guard: a preview writes nothing, so it is
  // not gated. Asserted before the walk so a refusal cannot land after
  // the first byte.
  if (apply) assertVaultIdentityForWrite(vault);

  const candidates: PrivacyMarkerRestampCandidate[] = [];
  let scanned = 0;

  for (const page of restampPages(vault)) {
    if (visibilityIsUnclear(page.metadata)) opts.onUnclear?.(vaultRelative(page.path, vault));
    if (!hasPrivacyDenyMarker(page.metadata)) continue;
    scanned++;
    const declared = declaredTokens(page.metadata);
    // Already formal: the marker adds nothing, so the page is not a
    // candidate and the run stays a no-op on it.
    if (declaresReserved(declared)) continue;
    const visibility = Object.freeze([...declared, REMOTE_DENY_VISIBILITY_TOKEN]);
    candidates.push(
      Object.freeze({
        path: vaultRelative(page.path, vault),
        visibility,
        visibilityLine: renderVisibilityLine(visibility),
      }),
    );
  }
  candidates.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));

  let updated = 0;
  const skipped: PrivacyMarkerRestampSkip[] = [];
  if (apply) {
    for (const candidate of candidates) {
      const absolute = absolutePath(vault, candidate.path);
      if (heldInStore(vault, absolute)) {
        // A lane entry: its fields are structured, so the stamp is a
        // lane write of the re-read entry with the token unioned in, and
        // no frontmatter line can be lost on the way.
        const reason = withLaneLock(vault, absolute, () => restampLaneEntry(vault, absolute));
        if (reason === "updated") updated++;
        else if (reason !== null) skipped.push(Object.freeze({ path: candidate.path, reason }));
        continue;
      }
      // Write-time recompute: the candidate list describes the vault as
      // the scan saw it, but the page is re-parsed here, immediately
      // before its write, and an edit that landed in between (operator,
      // sync) is the state this write is responsible for. The tokens are
      // therefore recomputed from the just-parsed frontmatter - the
      // declared tokens as they stand now, plus the reserved token while
      // the marker is still present - never copied off the scanned
      // candidate, which would clobber a token the edit declared. A page
      // whose marker vanished is no longer a reservation this run owes:
      // it is skipped, while staying in the reported candidate list,
      // which is what the scan found. The already-reserved case skips
      // for the same reason the scan never nominated such a page.
      //
      // The re-parse is the NOTICE-CARRYING one, and a notice skips the
      // page by name: the scanner is line-based, so a line it drops (a
      // folded block scalar, a stray dash item) cannot round-trip through
      // the writer - rewriting would silently lose it and break the
      // no-key-removed promise above. The page keeps its informal marker
      // (the read roots still deny it) and stays in the candidate list;
      // the refusal is reported, never silent.
      const [, , parseNotices] = parseFrontmatterWithNotices(absolute);
      if (parseNotices.length > 0) {
        // The reason names the failure the page actually has: a notice
        // whose code is `frontmatter-unreadable` is a READ failure (the
        // file was deleted or moved between the scan and the write), not
        // a YAML problem, and saying "dropped line" would send the
        // operator looking at frontmatter the page does not have.
        const first = parseNotices[0]!;
        skipped.push(
          Object.freeze({
            path: candidate.path,
            reason:
              first.code === DEGRADATION_CODE.frontmatterUnreadable
                ? `page could not be re-read before the write (${first.detail})`
                : droppedLinesReason(parseNotices),
          }),
        );
        continue;
      }
      // The notice guard above covers the lines the scanner REPORTS. A
      // comment line and an indented nested mapping are lost silently -
      // the scanner skips or flattens them without a notice - so the raw
      // block is checked for them here, before any write. The re-read is
      // guarded on its own: a page that vanished between the parse above
      // and this read is refused as unreadable rather than crashing the
      // apply pass.
      let raw: string;
      try {
        raw = readFileSync(absolute, "utf8");
      } catch (err) {
        const code = (err as NodeJS.ErrnoException).code ?? String(err);
        skipped.push(
          Object.freeze({
            path: candidate.path,
            reason: `page could not be re-read before the write (${code})`,
          }),
        );
        continue;
      }
      if (isViewPageText(raw)) {
        skipped.push(
          Object.freeze({
            path: candidate.path,
            reason: "a page of the human view, written by the view writer only",
          }),
        );
        continue;
      }
      const loss = unroundtrippableFrontmatterLine(raw);
      if (loss !== null) {
        skipped.push(
          Object.freeze({
            path: candidate.path,
            reason: `${loss}; the writer cannot round-trip it, so rewriting would lose it`,
          }),
        );
        continue;
      }
      // The fields and the text of the bytes the write compares with, not of
      // the parse above, which read the page a moment earlier.
      const [held, text, notices] = parseFrontmatterTextWithNotices(raw);
      if (notices.length > 0) {
        const reason = droppedLinesReason(notices);
        skipped.push(Object.freeze({ path: candidate.path, reason }));
        continue;
      }
      const next = stampedFields(held);
      if (next === null) continue;
      try {
        assertEditable(vault, absolute);
        writeEditedPage(absolute, raw, formatFrontmatter(next, text), withNoteLock);
      } catch (err) {
        if (!(err instanceof FrontmatterEditError || err instanceof LockedPageError)) throw err;
        skipped.push(Object.freeze({ path: candidate.path, reason: err.message }));
        continue;
      }
      updated++;
    }
  }

  return Object.freeze({
    applied: apply,
    scanned,
    candidates: Object.freeze(candidates),
    updated,
    skipped: Object.freeze(skipped),
  });
}
