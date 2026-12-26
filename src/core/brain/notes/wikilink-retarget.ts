/**
 * The wikilink retarget pass: match, and optionally rewrite, every
 * wikilink spelling of a set of targets under a root of the vault. The
 * note lifecycle, the page merge and the retire paths share it.
 */

import { STORE_VAULT_DIR, inCoreFolder } from "../../fs/index.ts";
import {
  existsSync,
  readFileSync,
  readdirSync,
  realpathSync,
  statSync,
  type Dirent,
} from "node:fs";
import { join, posix, relative, sep } from "node:path";

import { atomicWriteFileSync, isLockedPage, isViewPageText } from "../../fs-atomic.ts";
import { realpathInsideVault } from "../../path-safety.ts";
import { formatFrontmatter, parseFrontmatterText } from "../../vault.ts";
import { requirePolicyOperations } from "../../paths/index.ts";
import type { VaultScopeRules } from "../policy/index.ts";
import type { WikilinkRetargetPolicy, WikilinkWalkPolicy } from "./note-walk.ts";
import { withNoteLock } from "../../store/local-lock.ts";
import { isStoreOnly } from "../../store/store-only.ts";
import { BRAIN_ROOT_REL } from "../paths.ts";
import { codeRegions } from "../wikilink.ts";
import { assertVaultIdentityForWrite } from "../vault-identity.ts";

/**
 * One wikilink target spelling, and what it should become.
 *
 * `to` is OPTIONAL, and that is the whole reason this shape exists
 * rather than a pair of strings. A note-file delete has to know how many
 * inbound references it is about to strand and must rewrite none of
 * them, while a rename has to rewrite exactly the same set; running the
 * two through one matcher is what stops "what would change" and "what
 * changed" from becoming two different opinions of the same vault. An
 * absent `to` is match-only.
 */
export interface WikilinkRetarget {
  /** Target spelling to match, e.g. `Projects/Old` or `pref-foo`. */
  readonly from: string;
  /** Replacement spelling. Absent means count the matches, rewrite nothing. */
  readonly to?: string;
}

/**
 * One file the rewrite pass could not write, and the reason the
 * filesystem gave.
 *
 * Carried rather than thrown because the pass has already written the
 * files before it, and a throw discards the record of which ones those
 * were - see {@link retargetWikilinks} for the argument.
 */
export interface WikilinkRewriteFailure {
  /** Vault-relative POSIX path of the file that kept its old spellings. */
  readonly path: string;
  /** The filesystem's own message, never a re-description of it. */
  readonly reason: string;
}

/** Why a page of {@link WikilinkRetargetReport.viewPages} keeps its links. */
export const VIEW_PAGE_LINKS_KEPT =
  "a page of the human view, written by the view writer only; its links stay as they are";

/** Why a page of {@link WikilinkRetargetReport.lockedPages} keeps its links. */
export const LOCKED_PAGE_LINKS_KEPT =
  "PAGE_LOCKED: its owner locked the page; its links stay as they are until the line " +
  "`locked: true` is taken out of its front matter in an editor";

/** What one {@link retargetWikilinks} pass read, matched and wrote. */
export interface WikilinkRetargetReport {
  /**
   * Every Markdown file the walk read, vault-relative POSIX, sorted.
   *
   * Carried rather than counted because a caller deciding whether a bare
   * `[[Basename]]` spelling unambiguously names one note needs the
   * population the rewrite would act on - and that is exactly this list,
   * not a second walk under a second rule set.
   */
  readonly files: ReadonlyArray<string>;
  /** Files holding at least one matched spelling, vault-relative, sorted. */
  readonly matched: ReadonlyArray<string>;
  /** Files this pass rewrote. Always empty when `apply` is false. */
  readonly rewritten: ReadonlyArray<string>;
  /**
   * Files whose bytes changed but could not be written, sorted by path.
   * Always empty when `apply` is false.
   */
  readonly failed: ReadonlyArray<WikilinkRewriteFailure>;
  /**
   * Pages and folders the pass could not read, sorted by path: what they
   * link to is unknown, so {@link matched} may fall short. A pass that
   * applies lists them in {@link failed} too, because a link there was not
   * rewritten. With a `readable` predicate a folder is called `.`, since the
   * predicate judges pages and cannot say whether its name may be told.
   */
  readonly unread: ReadonlyArray<WikilinkRewriteFailure>;
  /**
   * Pages of the human view that hold a matched spelling, sorted. They are
   * passed over, by a counting pass too, and never stand in `matched`; an
   * applying pass names only those whose links it would have changed.
   */
  readonly viewPages: ReadonlyArray<string>;
  /**
   * Pages their owner locked that hold a matched spelling, sorted. They stand
   * in {@link matched}, and an applying pass, which leaves them as they are,
   * lists in {@link failed} those whose links it would have changed.
   */
  readonly lockedPages: ReadonlyArray<string>;
  /**
   * How many files the `readable` predicate refused. Zero when no
   * predicate was given.
   *
   * A count, never paths: this pass's reports cross tool boundaries, and
   * the filenames a caller may not read are exactly what the predicate
   * was supplied to withhold - naming them, or even counting them out
   * per directory, would hand the caller the existence leak the
   * predicate exists to prevent.
   */
  readonly withheld: number;
}

export interface RetargetWikilinksOptions {
  /** The scope operations and the preference page writers the pass reads from its caller. */
  readonly policy: WikilinkRetargetPolicy;
  /**
   * Vault-relative directory to walk. Defaults to the Brain root, which
   * is where this function's first caller (the page merge) lives.
   *
   * A note-file rename passes `""` - the vault root - because a user
   * note is referenced from user notes and from Brain artifacts alike,
   * and a rewrite that saw only one of those would report a number that
   * looked like coverage and was not.
   */
  readonly root?: string;
  /** False walks and counts without writing a byte. Defaults to true. */
  readonly apply?: boolean;
  /**
   * Vault-relative POSIX prefixes this pass READS and REPORTS but never
   * writes, matched segment-wise via `pathCovers` of the policy value.
   *
   * The note-file lifecycle passes `Brain/log` here. That tree is an
   * append-only record of what an agent said at an instant, so a rename
   * rewriting a spelling inside it would change what the record says was
   * said - and unlike a live wikilink, a log line is not a navigation
   * aid that goes stale, it is testimony. It is still read and still
   * reported as an inbound reference, because withholding the disclosure
   * would be the opposite defect.
   *
   * The page merge deliberately passes nothing: it repoints one page id
   * at the id it was declared a duplicate of, which is the same subject
   * under a new name rather than a different subject.
   */
  readonly neverRewrite?: ReadonlyArray<string>;
  /**
   * Whether a vault-relative path is a page of the human view whose edits
   * count as the owner's. Such a page, and any file that holds the id line
   * of one, is never rewritten, and is named in
   * {@link WikilinkRetargetReport.viewPages} when it holds a matched
   * spelling: the view renders it from the records, and a link changed on
   * the page would be read back as the owner's edit.
   */
  readonly viewPage?: (rel: string) => boolean;
  /**
   * The vault-relative paths the caller may read. A file the predicate
   * refuses is never opened, never matched, never rewritten and never
   * NAMED in the report - it is counted in
   * {@link WikilinkRetargetReport.withheld} and nothing else. This is
   * the caller-reach gate for restricted sweeps: without it the walk
   * reads every matching page's bytes and would rewrite them, so a
   * restricted caller could both read the disclosure and write into
   * pages it cannot see. Absent, every walked file may be read.
   */
  readonly readable?: (rel: string) => boolean;
}

/** The operations a wikilink walk reads from its policy value. */
const WIKILINK_WALK_POLICY_MEMBERS = Object.freeze([
  "resolveVaultScopeAt",
  "matchScope",
  "mayDescend",
] as const satisfies ReadonlyArray<keyof WikilinkWalkPolicy>);

/** The operations a wikilink retarget reads from its policy value. */
export const WIKILINK_RETARGET_POLICY_MEMBERS = Object.freeze([
  ...WIKILINK_WALK_POLICY_MEMBERS,
  "pathCovers",
  "rewriteStorePreference",
  "storePreferencePages",
] as const satisfies ReadonlyArray<keyof WikilinkRetargetPolicy>);

/**
 * Refuse by name, before any read or write, a policy value without an
 * operation a retarget reads. A caller that collects the failures of a
 * batch asks this first, so a missing operation is never one more
 * collected failure.
 */
export function requireRetargetOperations(policy: unknown, consumer: string): void {
  requirePolicyOperations(policy, WIKILINK_RETARGET_POLICY_MEMBERS, consumer);
}

/**
 * Directory names never walked, whatever the root and whatever the
 * operator declared.
 *
 * These duplicate entries in `DEFAULT_VAULT_IGNORE_PATHS` on purpose: an
 * operator who declares `vault.ignore_paths` REPLACES that default list
 * rather than extending it, so a vault that excludes `Private` would
 * otherwise start walking `.trash`. The vault scope below is the policy;
 * this set is the floor under it. The folders of the fixed core are judged
 * by their real place in the walk below.
 */
const RETARGET_SKIP_DIRS: ReadonlySet<string> = new Set([
  STORE_VAULT_DIR,
  ".git",
  ".obsidian",
  ".trash",
  ".stversions",
  "node_modules",
]);

/** One stretch of a document, and whether it is code. */
interface DocumentSegment {
  readonly text: string;
  readonly code: boolean;
}

/**
 * Split `raw` into alternating prose and code segments. Concatenating
 * every `text` back together reproduces `raw` byte for byte, which is
 * what lets the rewrite below transform the prose halves in place
 * without needing a second opinion about where the code was.
 *
 * Code is a fenced block or an inline code span, the regions every link
 * reader masks ({@link codeRegions}). A `[[Projects/Old]]` inside
 * either is a QUOTATION of a link - a tutorial showing the syntax, a
 * design note quoting a vault's contents, a README explaining how a
 * rename behaves - and rewriting it edits documentation into describing a
 * vault that never existed. It matters here because this walk's root
 * reaches every user note rather than `Brain/`.
 */
function segmentCode(raw: string): DocumentSegment[] {
  const out: DocumentSegment[] = [];
  let last = 0;
  for (const [start, end] of codeRegions(raw)) {
    if (start > last) out.push({ text: raw.slice(last, start), code: false });
    out.push({ text: raw.slice(start, end), code: true });
    last = end;
  }
  out.push({ text: raw.slice(last), code: false });
  return out;
}

/** Escape a literal for use inside a regular expression. */
function escapeForRegExp(literal: string): string {
  return literal.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Apply one retarget to one stretch of prose. Wikilinks can carry
 * aliases (`[[target|some alias]]`) and section anchors
 * (`[[target#heading]]`); the target portion alone is replaced.
 */
function rewriteOne(raw: string, retarget: WikilinkRetarget): string {
  const to = retarget.to;
  if (to === undefined || to === retarget.from) return raw;
  const pattern = new RegExp(`\\[\\[${escapeForRegExp(retarget.from)}(?=[#|\\]])`, "g");
  return raw.replaceAll(`[[${retarget.from}]]`, `[[${to}]]`).replace(pattern, `[[${to}`);
}

/**
 * True when `segment` carries at least one `[[<from>]]`-shaped reference.
 *
 * CASE-SENSITIVE, and deliberately so. Obsidian resolves a wikilink
 * case-insensitively, so `[[projects/old]]` is a live reference this pass
 * leaves dangling while reporting `filesRewritten: 0` - a real gap, and
 * one that is NOT this module's to close alone. Every other resolver in
 * this project is case-sensitive on the same question:
 * `store/links.ts`'s ladder compares `d.basename = l.target_path` with
 * SQLite's default binary collation, and
 * `notes/note-title-resolver.ts:120` compares titles with `===`. Making
 * only the rewriter case-insensitive would give this pass a different
 * opinion of "a live reference" than the index and the title resolver
 * have, so a rename would repoint spellings the rest of the project still
 * reads as naming something else. Case-insensitive resolution is a
 * project-wide decision with a migration behind it, and taking it here
 * would be taking it in the one place least able to hold it.
 */
function mentionsIn(segment: string, from: string): boolean {
  return new RegExp(`\\[\\[${escapeForRegExp(from)}(?=[#|\\]])`).test(segment);
}

/** One Markdown file the walk admitted. */
interface WalkedFile {
  readonly abs: string;
  /** Vault-relative POSIX path. */
  readonly rel: string;
}

/** Vault-relative POSIX form of an absolute path under `vault`. */
function relOf(vault: string, abs: string): string {
  return relative(vault, abs).split(sep).join(posix.sep);
}

/** Realpath, or `null` when it cannot be resolved. */
function realpathOrNull(target: string): string | null {
  try {
    return realpathSync(target);
  } catch {
    return null;
  }
}

/**
 * Every `.md` file under `dir` this pass may read, depth-first, carrying
 * the vault-relative path every rule is judged on.
 *
 * Three refusals, none of which the walk needed while its only root was
 * `Brain/` and all of which it needs now that a note rename points it at
 * the vault:
 *
 *   - a symlink whose realpath leaves the vault is not followed, for
 *     files and directories alike. `vault/linked -> /tmp/OUTSIDE` is an
 *     ordinary Obsidian arrangement, and the previous walk read those
 *     bytes, rewrote them, and reported them under a vault-relative
 *     path they do not have. {@link realpathInsideVault} is the same
 *     predicate the doctor's `symlink-escape` lint asks.
 *   - a directory whose realpath has already been walked is not walked
 *     again, so a symlink cycle terminates at the first repeat instead
 *     of at the kernel's `ELOOP` some forty levels down - which read the
 *     same file dozens of times, rewrote it dozens of times, and
 *     inflated the carrier count the bare-basename decision is made
 *     from until one note read as two.
 *   - `vault.ignore_paths` / `vault.include_paths` are obeyed, through
 *     the `matchScope` / `mayDescend` pair of the policy value every other
 *     walker in this project uses. A path the operator declared out of
 *     scope must not be rewritten, and must not be NAMED in a report
 *     that crosses a tool boundary either: the filenames inside an
 *     excluded directory are exactly what the exclusion was for.
 */
function markdownFilesUnder(
  vault: string,
  dir: string,
  rules: VaultScopeRules,
  policy: Pick<WikilinkWalkPolicy, "matchScope" | "mayDescend">,
  miss: (rel: string, err: unknown, folder: boolean) => void = () => {},
): WalkedFile[] {
  const out: WalkedFile[] = [];
  const stack: WalkedFile[] = [{ abs: dir, rel: relOf(vault, dir) }];
  const walkedDirs = new Set<string>();
  // A page of the fixed core is neither read nor rewritten, by whatever
  // link or spelling the walk came to it.
  const vaultReal = realpathOrNull(vault) ?? vault;
  const liesInCore = (real: string): boolean => inCoreFolder(relOf(vaultReal, real));
  const dirReal = realpathOrNull(dir);
  if (dirReal !== null) walkedDirs.add(dirReal);
  while (stack.length > 0) {
    const current = stack.pop()!;
    let entries: Dirent[];
    try {
      entries = readdirSync(current.abs, { withFileTypes: true });
    } catch (err) {
      miss(current.rel, err, true);
      continue;
    }
    // Sorted so that which of two aliasing spellings of one directory
    // wins the visited-set race is a property of the vault rather than
    // of readdir order, and a report crossing a tool boundary is
    // reproducible.
    entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    for (const entry of entries) {
      const abs = join(current.abs, entry.name);
      const rel = current.rel === "" ? entry.name : `${current.rel}${posix.sep}${entry.name}`;
      if (entry.isSymbolicLink() && !realpathInsideVault(abs, vault)) continue;
      let info;
      try {
        info = statSync(abs);
      } catch (err) {
        // The listing says what a plain file is, and one that is not a page
        // holds no link. Any other name may be a folder of pages.
        const page = entry.name.endsWith(".md");
        const mayHoldLinks = entry.isFile()
          ? page && policy.matchScope(rel, rules).inScope
          : !RETARGET_SKIP_DIRS.has(entry.name) && policy.mayDescend(rel, rules);
        if (mayHoldLinks) miss(rel, err, !page);
        continue;
      }
      if (info.isDirectory()) {
        if (RETARGET_SKIP_DIRS.has(entry.name)) continue;
        if (!policy.mayDescend(rel, rules)) continue;
        const real = realpathOrNull(abs);
        if (real === null || liesInCore(real) || walkedDirs.has(real)) continue;
        walkedDirs.add(real);
        stack.push({ abs, rel });
        continue;
      }
      if (!info.isFile()) continue;
      if (!entry.name.endsWith(".md")) continue;
      if (!policy.matchScope(rel, rules).inScope) continue;
      if (entry.isSymbolicLink()) {
        const real = realpathOrNull(abs);
        if (real === null || liesInCore(real)) continue;
      }
      out.push({ abs, rel });
    }
  }
  return out;
}

/**
 * Rewrite wikilink targets across a subtree of the vault, or count what
 * a rewrite would touch.
 *
 * This used to be `patchWikilinks`: Brain-scoped by a hard-coded
 * `join(vault, "Brain")` and keyed on one id-shaped target at a time. A
 * user note lives outside `Brain/`, is referenced from both sides of
 * that boundary, and is spelled three different ways in Obsidian
 * (`[[Projects/Old]]`, `[[Projects/Old.md]]`, `[[Old]]`), so neither
 * narrowing survived contact with a note-file rename. Both are now
 * caller decisions and the default is the old behaviour exactly.
 *
 * Retargets are applied longest-spelling-first so a shorter prefix
 * cannot consume a longer one's match, and every replacement is anchored
 * at `[[`, so a spelling that has already been rewritten is not a
 * candidate for the next retarget in the list.
 *
 * Reads each Markdown file once; writes only where the bytes change.
 *
 * A write that FAILS is recorded in {@link WikilinkRetargetReport.failed}
 * and the pass continues. Throwing was the previous behaviour and it is
 * the worse of the two: by the time one file cannot be written the pass
 * has already rewritten the files before it, and the throw discards the
 * only record of which those were - leaving the caller unable to tell a
 * rename that half-applied from one that never started. A caller that
 * needs a failure to be fatal reads `failed` and raises it itself, which
 * is what {@link patchWikilinks} does.
 */
export function retargetWikilinks(
  vault: string,
  configPath: string,
  retargets: ReadonlyArray<WikilinkRetarget>,
  opts: RetargetWikilinksOptions,
): WikilinkRetargetReport {
  const policy = opts?.policy;
  requireRetargetOperations(policy, "retargetWikilinks");
  const apply = opts.apply !== false;
  // Vault-identity write guard (context-integrity-gates, Unit J). A
  // counting pass writes nothing, so it asserts nothing: refusing to
  // COUNT against a foreign vault would deny a caller the blast radius
  // it needs in order to decide not to write.
  if (apply) assertVaultIdentityForWrite(vault);

  const root = opts.root === undefined ? BRAIN_ROOT_REL : opts.root;
  const abs = root === "" ? vault : join(vault, root);
  const empty = Object.freeze({
    files: Object.freeze([]),
    matched: Object.freeze([]),
    rewritten: Object.freeze([]),
    failed: Object.freeze([]),
    unread: Object.freeze([]),
    viewPages: Object.freeze([]),
    lockedPages: Object.freeze([]),
    withheld: 0,
  });
  // Store-only (task 2.10): the legacy `Brain/` tree is read-only to this
  // machine (design D11a); the preferences the store's fold holds are
  // rewritten instead, each as the fields the rewrite changes.
  // A counting pass reads the same side the applying pass writes, so its
  // blast radius matches; only the writes are gated on `apply`.
  const storeOnly = isStoreOnly({ vault, configPath });
  if (!existsSync(abs) && !storeOnly) return empty;

  const rules = policy.resolveVaultScopeAt(vault, configPath).rules;
  const neverRewrite = opts.neverRewrite ?? [];
  const readable = opts.readable;
  const ordered = [...retargets].toSorted((a, b) => b.from.length - a.from.length);
  const files: string[] = [];
  const matched: string[] = [];
  const rewritten: string[] = [];
  const failed: WikilinkRewriteFailure[] = [];
  const unread: WikilinkRewriteFailure[] = [];
  const viewPages: string[] = [];
  const lockedPages: string[] = [];
  let withheld = 0;
  const miss = (rel: string, err: unknown, folder: boolean): void => {
    // Gone since it was listed: it links to nothing any more. The legacy
    // tree is not asked once switched, readable or not.
    if ((err as NodeJS.ErrnoException | null)?.code === "ENOENT") return;
    if (storeOnly && policy.pathCovers(BRAIN_ROOT_REL, rel)) return;
    if (readable !== undefined && !folder && !readable(rel)) {
      withheld += 1;
      return;
    }
    const code = (err as NodeJS.ErrnoException | null)?.code ?? "unknown error";
    const path = rel === "" || (folder && readable !== undefined) ? "." : rel;
    unread.push({ path, reason: `it could not be read (${code})` });
  };

  const rewriteText = (raw: string): string | null => {
    const segments = segmentCode(raw);
    const prose = segments.filter((segment) => !segment.code);
    if (!ordered.some((retarget) => prose.some((s) => mentionsIn(s.text, retarget.from)))) {
      return null;
    }
    return segments
      .map((segment) => (segment.code ? segment.text : ordered.reduce(rewriteOne, segment.text)))
      .join("");
  };
  const storePages = storeOnly
    ? policy
        .storePreferencePages(vault)
        .filter((page) => root === "" || policy.pathCovers(root, page.rel))
    : [];
  for (const page of storePages) {
    if (readable !== undefined && !readable(page.rel)) {
      withheld += 1;
      continue;
    }
    files.push(page.rel);
    const raw = formatFrontmatter(page.meta, page.body);
    const next = rewriteText(raw);
    if (next === null) continue;
    matched.push(page.rel);
    if (!apply) continue;
    if (neverRewrite.some((prefix) => policy.pathCovers(prefix, page.rel)) || next === raw)
      continue;
    try {
      const [nextMeta, nextBody] = parseFrontmatterText(next);
      if (policy.rewriteStorePreference(vault, page, nextMeta, undefined, nextBody)) {
        rewritten.push(page.rel);
      }
    } catch (err) {
      failed.push({ path: page.rel, reason: err instanceof Error ? err.message : String(err) });
    }
  }

  const walked = existsSync(abs) ? markdownFilesUnder(vault, abs, rules, policy, miss) : [];
  for (const file of walked) {
    // The legacy tree is read-only once switched (see above).
    if (storeOnly && policy.pathCovers(BRAIN_ROOT_REL, file.rel)) continue;
    // Asked BEFORE the read, so a file the caller may not read contributes
    // nothing - not its bytes, not a match, not a rewrite, not its name.
    if (readable !== undefined && !readable(file.rel)) {
      withheld += 1;
      continue;
    }
    let raw: string;
    try {
      raw = readFileSync(file.abs, "utf8");
    } catch (err) {
      miss(file.rel, err, false);
      continue;
    }
    files.push(file.rel);
    const segments = segmentCode(raw);
    const prose = segments.filter((segment) => !segment.code);
    if (!ordered.some((retarget) => prose.some((s) => mentionsIn(s.text, retarget.from)))) continue;
    if (isViewPageText(raw) || opts.viewPage?.(file.rel) === true) {
      // An applying pass names only a page whose link it would have changed.
      if (!apply || rewriteText(raw) !== raw) viewPages.push(file.rel);
      continue;
    }
    matched.push(file.rel);
    const locked = isLockedPage(file.abs, raw);
    if (locked) lockedPages.push(file.rel);
    if (!apply) continue;
    if (neverRewrite.some((prefix) => policy.pathCovers(prefix, file.rel))) continue;
    const next = segments
      .map((segment) => (segment.code ? segment.text : ordered.reduce(rewriteOne, segment.text)))
      .join("");
    if (next === raw) continue;
    if (locked) {
      failed.push({ path: file.rel, reason: LOCKED_PAGE_LINKS_KEPT });
      continue;
    }
    try {
      const wrote = withNoteLock(file.abs, () => {
        // The walk may have read this note long ago; text another writer
        // gave it since then is kept, and its links are rewritten too.
        const held = readFileSync(file.abs, "utf8");
        const text = held === raw ? next : rewriteText(held);
        if (text === null || text === held) return false;
        return atomicWriteFileSync(file.abs, text, { expectBefore: held });
      });
      if (wrote) rewritten.push(file.rel);
    } catch (err) {
      // Gone since the walk read it: it links to nothing any more.
      if ((err as NodeJS.ErrnoException | null)?.code === "ENOENT" && !existsSync(file.abs)) {
        continue;
      }
      failed.push({ path: file.rel, reason: err instanceof Error ? err.message : String(err) });
    }
  }

  if (apply) failed.push(...unread);

  const byPath = (a: WikilinkRewriteFailure, b: WikilinkRewriteFailure): number =>
    a.path < b.path ? -1 : a.path > b.path ? 1 : 0;
  return Object.freeze({
    files: Object.freeze(files.toSorted()),
    matched: Object.freeze(matched.toSorted()),
    rewritten: Object.freeze(rewritten.toSorted()),
    failed: Object.freeze(failed.toSorted(byPath)),
    unread: Object.freeze(unread.toSorted(byPath)),
    viewPages: Object.freeze(viewPages.toSorted()),
    lockedPages: Object.freeze(lockedPages.toSorted()),
    withheld,
  });
}

/**
 * True when a page OTHER than `excludeRel` carries `basename` under the
 * retarget root: the bare-basename link spelling `[[basename]]` then
 * resolves to more than one page, and a retarget keyed on the spelling
 * alone would repoint links that meant the other page - silent
 * mis-linking of pages the caller never considered.
 *
 * The population is the retarget's own - same default root, same scope
 * rules - so a page whose links the pass would never touch cannot
 * manufacture a collision, and a page whose links it WOULD touch cannot
 * hide from one. A caller's `readable` predicate is deliberately not
 * applied: a withheld page still exists on disk, and existence is what
 * makes the spelling ambiguous.
 */
export function basenameCollides(
  vault: string,
  configPath: string,
  basename: string,
  excludeRel: string,
  policy: WikilinkWalkPolicy,
  opts: Pick<RetargetWikilinksOptions, "root"> = {},
): boolean {
  requirePolicyOperations(policy, WIKILINK_WALK_POLICY_MEMBERS, "basenameCollides");
  const root = opts.root === undefined ? BRAIN_ROOT_REL : opts.root;
  const abs = root === "" ? vault : join(vault, root);
  if (!existsSync(abs)) return false;
  const rules = policy.resolveVaultScopeAt(vault, configPath).rules;
  for (const file of markdownFilesUnder(vault, abs, rules, policy)) {
    if (file.rel === excludeRel) continue;
    const name = file.rel.split("/").at(-1) ?? "";
    if (name.replace(/\.md$/, "") === basename) return true;
  }
  return false;
}
