/**
 * Operator standing rules: `Brain/standing-rules.md`
 * (silence-is-not-an-answer, U8).
 *
 * Every other lane of the session preamble is something the agent
 * learned about itself - preferences it recorded, lessons it distilled,
 * packs it assembled. This one is the operator talking, and the whole
 * point of the file is that it outranks all of that. So it is injected
 * first, it is exempt from the adaptive injection budget, it survives a
 * memory-layer failure because it is read outside that boundary, and no
 * tool can rewrite it.
 *
 * UNEDITABILITY IS MOSTLY INHERITED, AND THE REST IS ONE NAMED GUARD.
 * The honest scope of that claim belongs here rather than in a release
 * note. `Brain/` is the machinery root that `resolveNoteTarget` refuses
 * outright, so `Brain/standing-rules.md` is un-writable through the four
 * CALLER-NAMED note-write tools - `brain_create_note`,
 * `brain_update_note`, `brain_append_note` and `brain_write_batch` - which
 * all resolve their target through that one envelope. That class is the
 * boundary the write-site census maintains, and it is the class an agent
 * can address by naming a path.
 *
 * It is not the whole class, which is why {@link
 * assertStandingRulesNotTargeted} exists. `brain_labels` also takes a
 * caller-named path, and it reaches the file through the weaker
 * `resolveNotePath`, which checks containment and symlinks only - so the
 * inherited refusal did not cover it and a label write could rewrite the
 * operator's frontmatter. The guard is deliberately NOT the Brain-root
 * refusal moved down a layer: several legitimate callers write inside
 * `Brain/` through that same resolver (marker write-back, tombstones,
 * temporal replace), so what the guard names is one file.
 *
 * Neither mechanism is a claim that no code in this process can open the
 * file for writing; a module reaching `node:fs` directly is a different
 * population, counted by that same census.
 *
 * OPERATOR BYTES ARE OPAQUE. The reader performs exactly three
 * operations on them: read, trim, and line-boundary trimming at a
 * character cap. It never splits on headings, never inspects words,
 * never classifies, and the truncation notice is assembled from integers
 * and the path alone - so a rules file written in any language is capped
 * and reported identically to one written in English. Any future word
 * list or heading split here would break that, which is why the reader
 * has no branch that reads the content at all.
 *
 * ABSENCE AND FAILURE ARE DIFFERENT ANSWERS. {@link readStandingRules}
 * returns `null` only for a file that is not there or whose trimmed body
 * is empty. Every other outcome throws, naming the path and the reason,
 * and the hook path renders {@link renderStandingRulesFailure} rather
 * than degrading to nothing in silence. A constitution that disappears
 * without a word is worse than one that was never written.
 */

import { readFileSync } from "node:fs";
import { relative } from "node:path";

import { heldInStore, storeEntry, storeEntryWithheld } from "../store/lane-entry-store.ts";
import { laneFoldIncomplete, laneStoreFold } from "../store/lane-fold-cache.ts";
import { rawParsesBack, renderLaneText } from "../store/lane-raw.ts";
import { legacyArchivePath } from "./gates/legacy-archive.ts";
import type { PlatformDirsEnv } from "../paths/index.ts";
import { brainStandingRulesPath } from "../brain/paths.ts";

// The write guard of the operator's rules file and scoped rules folder is a
// path validator, so it lives with the brain paths; it stays reachable here
// by name for its callers.
export { assertStandingRulesNotTargeted, StandingRulesWriteRefusedError } from "../brain/paths.ts";
import { applySectionBudget } from "../brain/text/text-budget.ts";

/**
 * Character cap for the standing-rules block. Generous next to the
 * default injection budget because this lane is exempt from that budget
 * and is the operator's own voice: the cap exists to stop a runaway file
 * from swallowing the context window, not to ration the operator.
 * Override via `active.standing_rules_max_chars`.
 */
export {
  STANDING_RULES_MAX_CHARS_DEFAULT,
  STANDING_RULES_MAX_CHARS_MAX,
  STANDING_RULES_MAX_CHARS_MIN,
} from "../paths/index.ts";
import { STANDING_RULES_MAX_CHARS_DEFAULT } from "../paths/index.ts";

/**
 * Budget-section key for the single section the cap operates on. The
 * body is never split, so there is exactly one, and the key never
 * reaches a rendered surface - the notice is built from integers.
 */
export const STANDING_RULES_SECTION_KEY = "standing-rules";

/**
 * The precedence sentence this project prepends to the operator's text.
 *
 * Authored here, in English, and never derived from the file: the
 * operator writes rules, not the framing that gives them force. Keeping
 * the framing ours is also what lets the block below it be treated as
 * opaque bytes - the agent is told how to weigh the text without anyone
 * having had to read it.
 */
export const STANDING_RULES_HEADER =
  "## Operator standing rules\n\n" +
  "The rules below are written by the operator of this vault. " +
  "They take precedence over every recalled preference, lesson and context pack that follows.";

/** Blank-line separator between the header, the body and the notice. */
const BLOCK_SEPARATOR = "\n\n";

/** A capped or uncapped read of the operator's standing rules. */
export interface StandingRules {
  /** Absolute path the bytes came from; named in the truncation notice. */
  readonly path: string;
  /** Operator bytes: trimmed, and cut at a line boundary when over the cap. Never reformatted. */
  readonly text: string;
  /** True when the cap removed anything. */
  readonly truncated: boolean;
  readonly keptLines: number;
  readonly totalLines: number;
  readonly keptChars: number;
  readonly totalChars: number;
}

export interface ReadStandingRulesOptions {
  /** Platform directories of the host, for the legacy archive path. */
  readonly platformDirsEnv: PlatformDirsEnv;
  /** Character cap; defaults to {@link STANDING_RULES_MAX_CHARS_DEFAULT}. */
  readonly maxChars?: number;
}

/**
 * Read `Brain/standing-rules.md`, trimmed and capped at a line boundary.
 *
 * Returns `null` for exactly two conditions: the file does not exist, or
 * its trimmed body is empty. Both mean the operator has written no rules,
 * which is a legitimate state and not a failure. Anything else - a
 * permission denial, a directory where the file should be, a read that
 * fails mid-stream - throws with the path and the reason, because the
 * caller must be able to tell "no rules" from "the rules could not be
 * read" and there is no cached substitute for a constitution.
 */
export function readStandingRules(
  vault: string,
  opts: ReadStandingRulesOptions,
): StandingRules | null {
  const path = brainStandingRulesPath(vault);

  // Read first and classify the failure, rather than probing with
  // `existsSync` and reading after: the probe leaves a window in which
  // the answer changes between the two syscalls, and ENOENT from the
  // read itself IS the absence the probe was looking for.
  let raw: string;
  try {
    raw = readOperatorRuleFile(vault, path, opts.platformDirsEnv);
  } catch (err) {
    if (isFileAbsent(err)) return null;
    throw new Error(`standing rules at ${path} could not be read: ${describeError(err)}`, {
      cause: err,
    });
  }

  const trimmed = raw.trim();
  if (trimmed.length === 0) return null;

  const totalChars = trimmed.length;
  const totalLines = countLines(trimmed);
  const maxChars = opts.maxChars ?? STANDING_RULES_MAX_CHARS_DEFAULT;
  if (totalChars <= maxChars) {
    return freeze(path, trimmed, false, totalLines, totalChars, totalLines, totalChars);
  }

  // The cap goes through the shared section budgeter so the cut is the
  // same line-boundary trim the injected memory bodies get. One section,
  // so there is nothing to drop whole and nothing to reorder: the only
  // behaviour reached is the tail trim.
  //
  // No `notice` is passed. The notice belongs to the RENDER, not to the
  // capped text: `text` is the operator's own bytes and `keptChars`
  // counts them, so letting this project's prose into that string would
  // make the record describe something partly ours.
  const capped = applySectionBudget(
    [{ key: STANDING_RULES_SECTION_KEY, priority: 0, text: trimmed }],
    maxChars,
  );
  const text = capped.body;
  return freeze(path, text, true, countLines(text), text.length, totalLines, totalChars);
}

/**
 * The text of one operator rule file at `path` (the constitution or a
 * scoped rule), as `readFileSync(path, "utf8")` reads it: a missing file
 * throws an `ENOENT` error, any other failure throws as it is.
 *
 * On a switched machine the store holds the rules, as entries of the
 * `standing-rule` lane (design D14 item 4), and the store is the truth
 * there whether or not a legacy `Brain/` tree is still on disk. The entry
 * reads back as the file said: its kept `raw` text when it has one, its
 * bare text when the file had no frontmatter (no `---` block is invented
 * in front of the operator's words), the rendering of its fields and text
 * otherwise. An entry that is not there while the store could not be read
 * whole is a failure, never "no rules": the missing records may hold them.
 */
export function readOperatorRuleFile(
  vault: string,
  path: string,
  platformDirsEnv: PlatformDirsEnv,
): string {
  // A vault this process cannot examine is neither layout: `heldInStore`
  // throws `StoreOnlyUndeterminedError`, a failure, never "no rules".
  if (!heldInStore(vault, path)) return readFileSync(path, "utf8");
  const value = storeEntry(vault, path);
  if (value === null) {
    // The caller's fold, for the verdict and the names alike: below local
    // reach a `private` gap is never named. The view then holds no entry
    // (`partitionUnknown`): a rule file `shared` holds fails to read rather
    // than answer "no rules", with no cause given, and one it does not hold
    // is absent, as it is while the private partition can be read.
    const fold = laneStoreFold();
    if (laneFoldIncomplete(fold)) {
      const missing = fold.unreadable;
      throw new Error(
        "the brain store could not be read whole" +
          (missing.length > 0 ? ` (${missing.join(", ")})` : " (a record's body has not arrived)"),
      );
    }
    if (storeEntryWithheld(vault, path)) throw new Error("the entry cannot be shown now");
    const absent = new Error(
      `ENOENT: no standing rule entry for '${path}'`,
    ) as NodeJS.ErrnoException;
    absent.code = ENOENT;
    throw absent;
  }
  if (value.raw !== undefined && rawParsesBack(path, value.raw, value.fields, value.text)) {
    return value.raw;
  }
  if (Object.keys(value.fields).length === 0) return value.text;
  return (
    keptOriginalOf(vault, path, value.fields, value.text, platformDirsEnv) ??
    renderLaneText(path, value.fields, value.text)
  );
}

/**
 * The bytes of a rule file a release before the `raw` field imported as
 * fields and text only, when this machine still keeps them: the file in
 * the legacy tree, or its copy in the archive the tree's removal kept in
 * the device-local state. Served only when they parse back to exactly the
 * entry's fields and text, so an entry changed since the migration never
 * reads the old file; `null` when neither copy is there or matches (the
 * entry's rendering applies, its YAML re-serialised).
 */
function keptOriginalOf(
  vault: string,
  path: string,
  fields: Readonly<Record<string, unknown>>,
  text: string,
  platformDirsEnv: PlatformDirsEnv,
): string | null {
  const archived = legacyArchivePath(vault, relative(vault, path), platformDirsEnv);
  for (const candidate of archived === null ? [path] : [path, archived]) {
    let kept: string;
    try {
      kept = readFileSync(candidate, "utf8");
    } catch {
      continue;
    }
    if (rawParsesBack(path, kept, fields, text)) return kept;
  }
  return null;
}

/**
 * Render the injected block: the precedence header, the operator's text,
 * and - only when the cap removed something - a notice built from
 * integers and the path.
 */
export function renderStandingRules(rules: StandingRules): string {
  const parts = [STANDING_RULES_HEADER, rules.text];
  if (rules.truncated) parts.push(renderTruncationNotice(rules));
  return parts.join(BLOCK_SEPARATOR);
}

/**
 * The block emitted in place of the rules when the read threw.
 *
 * The constitution never degrades to nothing without saying so, so this
 * names the file, names the reason, and states in one sentence that no
 * standing rules are in force for this session. An agent that sees the
 * ordinary header and no rules would reasonably conclude the operator
 * wrote none; this is what stops that conclusion being drawn from a
 * permission error.
 */
export function renderStandingRulesFailure(path: string, error: unknown): string {
  return [
    STANDING_RULES_HEADER,
    `UNAVAILABLE: ${path} could not be read (${describeError(error)}). ` +
      "No standing rules are in force this session.",
  ].join(BLOCK_SEPARATOR);
}

/**
 * The truncation notice: kept and total lines, kept and total
 * characters, and where the whole text lives.
 *
 * Integers and a path only. That is not terseness - it is what makes the
 * sentence identical whatever language the operator writes in, because
 * nothing in it is derived from the bytes that were cut.
 */
function renderTruncationNotice(rules: StandingRules): string {
  return (
    `_Standing rules truncated to the configured cap: kept ${rules.keptLines} of ` +
    `${rules.totalLines} lines, ${rules.keptChars} of ${rules.totalChars} characters. ` +
    `Read ${rules.path} for the full text._`
  );
}

function freeze(
  path: string,
  text: string,
  truncated: boolean,
  keptLines: number,
  keptChars: number,
  totalLines: number,
  totalChars: number,
): StandingRules {
  return Object.freeze({
    path,
    text,
    truncated,
    keptLines,
    totalLines,
    keptChars,
    totalChars,
  });
}

/** The one errno that means "the operator has not written this file". */
const ENOENT = "ENOENT";

function isFileAbsent(err: unknown): boolean {
  return typeof err === "object" && err !== null && (err as NodeJS.ErrnoException).code === ENOENT;
}

function describeError(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/**
 * Newline-delimited line count. Empty text is 0 lines; a trailing
 * newline does not add a phantom line. The body is always trimmed
 * before it gets here, so the second case is theoretical and cheap to
 * keep correct anyway.
 */
function countLines(text: string): number {
  if (text.length === 0) return 0;
  let count = 0;
  for (let i = 0; i < text.length; i++) {
    if (text.charCodeAt(i) === 0x0a) count++;
  }
  if (text.charCodeAt(text.length - 1) !== 0x0a) count++;
  return count;
}
