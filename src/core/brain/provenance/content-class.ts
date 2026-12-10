/**
 * The content class - what kind of process produced a page's text.
 *
 * ## One member, because there is exactly one decision
 *
 * `content_class` is the sibling of `origin_channel`
 * (`src/core/origin-channel.ts`) on a different axis: the channel says
 * which process put a record in the vault, the class says what kind of
 * material the record carries. The vocabulary is closed and holds ONE
 * member, `prompt-derived` - text an agent produced from a prompt. One
 * member is enough because the stamp exists for exactly one decision:
 * shared exports leave such pages out by default (the guard seam in
 * `src/core/egress/guard.ts`), and a per-verb operator override names
 * them back in. A second member would need a second decision, and no
 * second decision is implemented; the vocabulary grows the day one is.
 *
 * ## Server-derived, like the channel it sits beside
 *
 * The class is stamped by the writer that knows the material is
 * prompt-derived, never named by the caller that sends it. Creation
 * stamps it when the write arrives over the MCP transport (an agent
 * dictated the page), and the deterministic generation pipelines - the
 * session import and the in-process report writers - stamp their own
 * output. Operator-authored CLI writes stay unmarked. A caller-supplied
 * key is dropped at the merge: a class a caller could name would be the
 * same unverifiable claim a caller-named channel would be, and the
 * census that pins the channel (`origin-channel-census.test.ts`) is why
 * this module's spellings avoid that field's every spelling.
 *
 * ## No backfill, and absence is a meaning
 *
 * Pages written before this shipped carry no key and are NOT rewritten
 * to add one, for the same reason the channel is not backfilled: a stamp
 * applied by a later pass describes the pass, not the writer. Absence
 * reads as unmarked, and the era boundary is documented rather than
 * migrated - a pre-stamp page keeps exporting exactly as it did.
 *
 * ## Two signal writers carry no stamp, on purpose
 *
 * The agent-authored signal writers behind `session-checkpoint.ts` and
 * `session-lifecycle.ts` stamp nothing. That is a NAMED SCOPING
 * DECISION, not an omission: their pages are written under `Brain/`
 * (the inbox and its lanes), and every page-carrying export walk in
 * this system excludes Brain-internal pages at the source - the OKF
 * walk and the knowledge pack compose from `collectOkfPages` (ordinary
 * pages plus the `Brain/sources/` and `Brain/reports/` lanes only), the
 * graph export skips the `Brain/` root, and the bank bundle's walk
 * skips it at the top level. A page those writers produce cannot reach
 * a shared export, so there is no egress decision for the stamp to
 * carry; the writers are left untouched rather than stamped for a leak
 * that has no path. The day an export walk starts carrying Brain-
 * internal pages, that walk is the change this module must hear about.
 *
 * ## A closed vocabulary meeting a hand editor
 *
 * On disk the key is frontmatter an operator can edit. The narrowing
 * guard refuses unknown values where a stamp is RESOLVED (a write path
 * cannot be talked into inventing a class), while the read side treats
 * any value other than the reserved member as unmarked rather than
 * throwing: a page marked by hand with a spelling this build does not
 * know is not evidence of anything, and inventing an exclusion for it
 * would let one typo silently hide pages from every shared export.
 * Hand-set scoping already has a key - `visibility` - and this axis is
 * not a second one.
 */

import { readFileSync } from "node:fs";
import { join } from "node:path";

import { atomicWriteFileSync } from "../../fs-atomic.ts";
import type { FrontmatterMap } from "../../types.ts";
import {
  CONTENT_CLASS_FIELD,
  ORIGIN_CHANNEL,
  type OriginChannelStamp,
} from "../../origin-channel.ts";

/** The on-disk key; declared in origin-channel.ts to keep the imports acyclic (see there). */
export { CONTENT_CLASS_FIELD };
// The block-boundary regex the shared parser itself closes at, and the
// byte-order mark its text entry strips before matching: the stamp's
// insertion point and the parser's read boundary are the same decision,
// so they share the constant rather than two spellings of it.
import { matchFrontmatterBlock, parseFrontmatterText } from "../../vault.ts";

/** U+FEFF, which may precede a page's opening fence (see vault.ts). */
const BYTE_ORDER_MARK = 0xfeff;

/**
 * The closed vocabulary. `prompt-derived` names material an agent
 * produced from a prompt: session imports, MCP note writes, and the
 * in-process generation pipelines. The value is an on-disk spelling and
 * is load-bearing; it deliberately shares no substring with the origin
 * channel's field or values, so the two axes cannot be folded by a grep.
 */
export const CONTENT_CLASS = Object.freeze({
  promptDerived: "prompt-derived",
} as const);

export type ContentClass = (typeof CONTENT_CLASS)[keyof typeof CONTENT_CLASS];

/**
 * The membership list, exported so a refusal can NAME the vocabulary
 * instead of restating it - the same rule `ORIGIN_CHANNELS` follows.
 */
export const CONTENT_CLASSES: ReadonlyArray<ContentClass> = Object.freeze(
  Object.values(CONTENT_CLASS),
);

/** Takes `unknown`: a value can arrive from frontmatter or a caller. */
export function isContentClass(value: unknown): value is ContentClass {
  return typeof value === "string" && (CONTENT_CLASSES as ReadonlyArray<string>).includes(value);
}

/** Raised by {@link resolveContentClass} for a value outside the vocabulary. */
export class ContentClassValueError extends Error {
  constructor(value: unknown) {
    super(
      `resolveContentClass: ${JSON.stringify(value)} is not a content class; ` +
        `the vocabulary is ${CONTENT_CLASSES.join(", ")}. A class is stamped by the ` +
        "writer that knows the material, never named by a caller.",
    );
    this.name = "ContentClassValueError";
  }
}

/**
 * The strict read: the class, or a named refusal. Write paths resolving
 * a class they are about to stamp go through here, so an internal
 * mistake surfaces by name instead of inventing an on-disk value.
 */
export function resolveContentClass(value: unknown): ContentClass {
  if (!isContentClass(value)) throw new ContentClassValueError(value);
  return value;
}

/**
 * The read side: the class a page carries, or `null` when it is
 * unmarked. Absence is the pre-stamp era and reads as unmarked; a value
 * outside the vocabulary reads as unmarked too (see the module
 * docblock). Never throws - this reads a disk an operator can edit.
 */
export function readContentClass(meta: FrontmatterMap): ContentClass | null {
  const value = meta[CONTENT_CLASS_FIELD];
  return isContentClass(value) ? value : null;
}

/**
 * The creation stamp for a write whose server-derived channel is known:
 * `prompt-derived` for material that arrived over the MCP transport,
 * `null` - stay unmarked, write no key - for everything else.
 *
 * The channel is the ONLY input. A CLI write and an unclaimed process
 * are the same answer, because the question is about the material, and
 * the channel is the one fact the process cannot be lied to about.
 */
export function contentClassCreationStamp(channel: OriginChannelStamp): ContentClass | null {
  return channel === ORIGIN_CHANNEL.mcpTool ? CONTENT_CLASS.promptDerived : null;
}

/**
 * Drop a caller-named class from frontmatter about to be written. Used
 * at the creation merge so a caller cannot forge the key on the way in;
 * the stamp (when there is one) is merged after it and wins regardless,
 * and on an unmarked write the key is simply absent - the honest byte.
 */
export function withoutCallerContentClass(frontmatter: FrontmatterMap): FrontmatterMap {
  if (frontmatter[CONTENT_CLASS_FIELD] === undefined) return frontmatter;
  const rest = { ...frontmatter };
  delete rest[CONTENT_CLASS_FIELD];
  return rest;
}

/**
 * Stamp `content_class: prompt-derived` onto a page an in-process
 * pipeline has just written.
 *
 * This exists for the generation writers whose bytes are composed by
 * their own writer function (the signal writer, for one, renders its
 * frontmatter internally and exposes no extension point), so the stamp
 * cannot ride the frontmatter map the way it does in `createNote`. It is
 * still a CREATION-time stamp: the caller invokes it on the same run
 * that wrote the page, the line is inserted as text so every other byte
 * of the just-written document survives untouched, the write is atomic,
 * and a page already carrying the class is a no-op. A file without a
 * frontmatter block is a named refusal rather than a silent miss - the
 * one state where the stamp could be quietly lost is the one state this
 * refuses to paper over.
 *
 * The insertion point is the block boundary the SHARED PARSER closes at
 * ({@link matchFrontmatterBlock}), never a raw fence search: a close fence that
 * carries trailing whitespace - or ends the file without a newline -
 * is a close the parser accepts and a `"\n---\n"` search misses, and a
 * search that misses runs on to the next bare `---` line in the page,
 * planting the stamp outside the parsed block where the page reads
 * unmarked. Where the stamp lands is a question with one right answer,
 * and it is whatever `parseFrontmatterText` would answer.
 */
export function stampPromptDerivedLine(abs: string): void {
  const raw = readFileSync(abs, "utf8");
  // The same byte-order-mark strip the parser applies, spliced back in
  // around the write so a BOM'd page keeps its first byte.
  const stripped = raw.charCodeAt(0) === BYTE_ORDER_MARK ? raw.slice(1) : raw;
  const prefix = raw.length - stripped.length;
  const match = matchFrontmatterBlock(stripped);
  if (match === null) {
    throw new Error(`stampPromptDerivedLine: ${abs} has no frontmatter block to stamp`);
  }
  // The idempotency guard reads the RAW key, not `readContentClass`: the
  // read side maps an out-of-vocabulary value to unmarked (that is its
  // documented posture toward a hand edit or a newer build's spelling),
  // but the stamp must not read that as "no key" - planting a second
  // `content_class:` line gives the frontmatter a duplicate key, which
  // strict YAML consumers reject. A page carrying the reserved member is
  // the byte-level no-op; a page carrying anything ELSE under the key is
  // a state this stamp refuses to overwrite, named, and leaves untouched.
  const existing = parseFrontmatterText(stripped)[0][CONTENT_CLASS_FIELD];
  if (existing === CONTENT_CLASS.promptDerived) return;
  if (existing !== undefined) {
    throw new Error(
      `stampPromptDerivedLine: ${abs} already carries ${CONTENT_CLASS_FIELD}: ` +
        `${JSON.stringify(existing)}; the stamp writes only an unmarked page`,
    );
  }
  // The block match ends with the close fence (`\n---` plus any
  // trailing whitespace), and the close is the only `\n---` inside the
  // match - a non-empty lazy body stops at the first one, and an empty
  // block is a close fence right after its opener. The line goes right
  // after the newline that precedes that fence: the last line INSIDE
  // the block, wherever the fence's own line ends.
  const closeStart = stripped.slice(0, match.length).lastIndexOf("\n---");
  if (closeStart < 0) {
    throw new Error(`stampPromptDerivedLine: ${abs} has a frontmatter block with no close fence`);
  }
  const at = prefix + closeStart + 1;
  const line = `${CONTENT_CLASS_FIELD}: ${CONTENT_CLASS.promptDerived}\n`;
  atomicWriteFileSync(abs, `${raw.slice(0, at)}${line}${raw.slice(at)}`);
}

/**
 * Whether the page at `vault`-relative `relPath` carries the reserved
 * class. The predicate the export verbs hand to the guard's
 * `egressContentClassSplit`: one page, one frontmatter read. A page that
 * cannot be read (deleted between collection and the split, or never a
 * page at all) reads as unmarked - the split omits what it can PROVE is
 * marked, and everything else stays on the export path it was on.
 */
export function isPromptDerivedPage(vault: string, relPath: string): boolean {
  let text: string;
  try {
    text = readFileSync(join(vault, relPath), "utf8");
  } catch {
    return false;
  }
  return readContentClass(parseFrontmatterText(text)[0]) === CONTENT_CLASS.promptDerived;
}

/**
 * A citation target that names an absolute resource, not a vault page.
 * The same shape the OKF source resolver keys on; a target a URL parser
 * accepts cannot be a vault page, so it can never name an omitted one.
 */
const ABSOLUTE_RESOURCE_RE = /^[A-Za-z][A-Za-z0-9+.-]*:\/\//;

/** Basename of a vault-relative or bare path, separators of either platform dropped. */
function basenameOf(p: string): string {
  return p.split(/[\\/]/).pop() ?? p;
}

/**
 * The id a bare citation target names a page by: the basename minus one
 * trailing `.md`. Pages end in `.md`, so this - not a strip of any
 * extension - is the stem a reader resolves a bare target against.
 */
function pageStem(p: string): string {
  const base = basenameOf(p);
  return base.replace(/\.md$/i, "");
}

/**
 * Build the predicate that answers whether one structured reference
 * target - a graph link, a typed-relation target, a citation - names one
 * of the pages a content-class split left out.
 *
 * The export verbs split their page collections BEFORE composition, and
 * that is the whole story for the pages themselves; but a KEPT page can
 * still name an omitted one in its structured references, and a
 * reference is a disclosure of the omitted page's name. The verbs drop
 * those references (never the kept page's prose) and count the drops
 * into their omission notice; this matcher is the one reading of "does
 * this target name an omitted page" they share, so the three exporters
 * cannot grow three answers.
 *
 * The matching mirrors how a consumer resolves targets, in three shapes:
 * an absolute resource (a URL) names no vault page; a path-shaped target
 * names an omitted page on the exact path, with or without the `.md`
 * suffix; a bare target names one on the stem. Dropping on ANY stem
 * collision is the deliberate direction: a target that could name either
 * a kept or an omitted page is dropped, because a wrong citation is
 * worse than a missing one.
 *
 * Fail-open, like the split's page predicate: a target that matches
 * nothing in the omitted list names a kept page or a dangling one, and
 * stays exactly as the kept page wrote it.
 */
export function omittedPageReferenceMatcher(
  omitted: ReadonlyArray<string>,
): (target: string) => boolean {
  const paths = new Set(omitted);
  const stems = new Set(omitted.map(pageStem));
  return (target: string): boolean => {
    if (target.length === 0 || ABSOLUTE_RESOURCE_RE.test(target)) return false;
    if (target.includes("/")) return paths.has(target) || paths.has(`${target}.md`);
    return stems.has(target) || stems.has(pageStem(target));
  };
}

/** How deep {@link treeCarriesPromptDerived} descends before it stops. */
const TREE_SEARCH_DEPTH = 8;

/**
 * Whether a JSON-shaped tree carries the reserved class anywhere - the
 * tripwire the transcript export walks each streamed record through.
 * Transcript records have no frontmatter and carry no class today, and
 * the day a producer adds one this is what keeps the corpus from
 * silently shipping (or silently emptying): the record is omitted and
 * named, or the export refuses. Depth-bounded so a pathological tree
 * cannot turn the check into a walk of unbounded cost; a class marker
 * deeper than that is not a record shape, it is data.
 */
export function treeCarriesPromptDerived(value: unknown, depth = 0): boolean {
  if (depth > TREE_SEARCH_DEPTH) return false;
  if (Array.isArray(value))
    return value.some((entry) => treeCarriesPromptDerived(entry, depth + 1));
  if (value !== null && typeof value === "object") {
    const record = value as Record<string, unknown>;
    // The key names the field; a bare string elsewhere in the tree is
    // content, not a claim about itself.
    if (readContentClass(record as FrontmatterMap) !== null) return true;
    return Object.values(record).some((entry) => treeCarriesPromptDerived(entry, depth + 1));
  }
  return false;
}
