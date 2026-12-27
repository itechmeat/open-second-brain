/**
 * The untrusted-source vocabulary of Open Second Brain as pure text: the
 * delimiter tag, the fence that wraps vault-derived text for a model, and
 * the frontmatter facts a writer stamps on content of untrusted intake,
 * with the other trust stamps of a page: the entity-contamination marker
 * and the provenance level with the trust ordering it gives recall. It also
 * holds the prompt-injection detector the policy context guard composes, and
 * `personWords`, which takes such fences and the blocks of a host out of a
 * user turn, and `isCodexGoalContext`, which knows a user turn Codex wrote:
 * a file of their own would be one more on every route of this door.
 * Policy, claims and the decision model take them from this door; the
 * policy file that wraps whole notes keeps its exports by importing them.
 */

import type { FrontmatterMap } from "./frontmatter.ts";
import { neutralizeUntrustedText } from "./neutralize-untrusted.ts";

/** The delimiter tag name. Exported so callers and tests share one source. */
export const UNTRUSTED_SOURCE_TAG = "untrusted_source";

/** Escape a value for safe inclusion in a double-quoted XML attribute. */
export function escapeAttribute(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/**
 * Fence AGGREGATE untrusted content that has no single source file - text
 * assembled from many vault notes at once, such as a recall brief built from
 * note titles. It uses the SAME delimiter tag and the SAME body
 * neutralization as {@link wrapUntrustedSource}, so a downstream model treats
 * the span identically as vault-derived untrusted content; it just carries an
 * `origin` label instead of a per-file `path`/`sha256` (there is no single
 * file to hash). The body is neutralized (control/bidi/zero-width strip plus
 * tag-like token escape) so embedded content can neither close the fence
 * early nor forge a second provenance frame. Only the body is escaped: the
 * fence's own opening and closing tags are written after it, intact.
 */
export function fenceUntrustedContent(text: string, origin: string): string {
  const body = neutralizeUntrustedText(text);
  const open = `<${UNTRUSTED_SOURCE_TAG} origin="${escapeAttribute(origin)}">`;
  return `${open}\n${body}\n</${UNTRUSTED_SOURCE_TAG}>`;
}

// ----- The person's words of a user turn ------------------------------------

/**
 * The blocks a host or Open Second Brain writes into a user turn; they go with
 * their content. `PARTING_TAG_RE` of `core/redactor.ts` names each of them too.
 */
const HOST_BLOCK_TAGS = [
  UNTRUSTED_SOURCE_TAG,
  "system-reminder",
  "task-notification",
  "command-name",
  "command-message",
  "local-command-caveat",
  "local-command-stdout",
  "local-command-stderr",
  "bash-input",
  "bash-stdout",
  "bash-stderr",
];
/** The person typed what stands between these: only the tags go. */
const ARGUMENTS_TAG = "command-args";
/** The person chose to paste what stands between these: all of it stays. */
const PASTE_TAG = "pasted_content";

/**
 * One tag of a host. An opening whose attributes run into the next `<` or
 * into the end of the text counts: a fence can be cut inside its own tag.
 */
const HOST_TAG_RE = new RegExp(
  `<(/?)(${[...HOST_BLOCK_TAGS, ARGUMENTS_TAG, PASTE_TAG].join("|")})(\\s[^<>]*)?(>|(?=<)|$)`,
  "g",
);

interface HostTag {
  readonly name: string;
  readonly closing: boolean;
  readonly attributes: string;
  readonly start: number;
  readonly end: number;
}

function hostTagsOf(text: string): HostTag[] {
  const tags: HostTag[] = [];
  for (const match of text.matchAll(HOST_TAG_RE)) {
    const closing = match[1] !== "";
    if (closing && match[4] !== ">") continue;
    const start = match.index;
    tags.push({
      name: match[2]!,
      closing,
      attributes: match[3] ?? "",
      start,
      end: start + match[0].length,
    });
  }
  return tags;
}

/** Whether only white space stands between `at` and the start of its line, or `from`. */
function startsLine(text: string, at: number, from: number): boolean {
  let before = at - 1;
  while (before >= from && /[^\S\r\n]/.test(text[before]!)) before--;
  return before < from || text[before] === "\n" || text[before] === "\r";
}

/**
 * For every opening tag the index of the tag that closes it, or the number of
 * tags. The arguments of a command end at the first closing tag; in another
 * block only one of the same kind that starts a line itself is a block inside it.
 */
function blockEndsOf(text: string, tags: ReadonlyArray<HostTag>): ReadonlyArray<number> {
  const ends = new Array<number>(tags.length).fill(tags.length);
  /** By name: what each open block closes with, the innermost last, and where its last tag ended. */
  const open = new Map<string, { levels: number[][]; from: number }>();
  for (const [index, { name, closing, start, end }] of tags.entries()) {
    const kind = open.get(name) ?? { levels: [[]], from: 0 };
    open.set(name, kind);
    const { levels } = kind;
    if (closing) {
      const closed = levels.length > 1 ? levels.pop()! : levels[0]!.splice(0);
      for (const at of closed) ends[at] = index;
    } else if (name !== ARGUMENTS_TAG && startsLine(text, start, kind.from)) levels.push([index]);
    else levels.at(-1)!.push(index);
    kind.from = end;
  }
  return ends;
}

/** The opening and the closing tag of each wrapper {@link isCodexGoalContext} knows. */
const CODEX_GOAL_WRAPPERS: ReadonlyArray<readonly [RegExp, string]> = [
  [/^<codex_internal_context source="[a-z][a-z0-9_]*">/, "</codex_internal_context>"],
  [/^<goal_context>/, "</goal_context>"],
];

/**
 * Whether a user message is the hidden context Codex writes for a goal. With
 * a goal active and the thread idle, Codex starts the next turn itself with
 * such a message; no person wrote it. The forms are those of
 * `InternalModelContextFragment` in Codex 0.177.1, the older wrapper included.
 * Codex escapes the objective it writes in there, so the closing tag stands
 * once, at the end; behind an earlier one a person wrote something.
 */
export function isCodexGoalContext(text: string): boolean {
  const whole = text.trim();
  return CODEX_GOAL_WRAPPERS.some(
    ([open, close]) =>
      open.test(whole) &&
      whole.endsWith(close) &&
      whole.indexOf(close) === whole.length - close.length,
  );
}

/**
 * The text of a user turn without what a host or Open Second Brain wrote
 * into it, or null when nothing the person wrote is left.
 *
 * A block counts only where its opening tag starts a line or stands right
 * behind another block, so a sentence that names such a tag stays whole. One
 * that is not closed goes to the end of the text: with the tag alone gone,
 * the host's text would pass for the person's. For the same reason one ends at
 * the last closing tag of its name in front of the next opening one, since the
 * text it holds may name its own closing tag. A paste begins anywhere in a
 * line when its tag carries an id. A text without a block is returned as it
 * is, and a second call changes nothing.
 */
export function personWords(text: string): string | null {
  const tags = hostTagsOf(text);
  const lastPasteEnd = new Map<string, number>();
  for (const [index, tag] of tags.entries()) {
    if (tag.closing && tag.name === PASTE_TAG) lastPasteEnd.set(tag.attributes, index);
  }
  /** The closing tag of the paste that begins at `index`, or -1. */
  const pasteEnd = (index: number): number => {
    const { name, closing, attributes } = tags[index]!;
    if (name !== PASTE_TAG || closing || (lastPasteEnd.get(attributes) ?? -1) < index) return -1;
    let end = index + 1;
    while (tags[end]!.name !== name || !tags[end]!.closing || tags[end]!.attributes !== attributes)
      end++;
    return end;
  };
  const blockEnds = blockEndsOf(text, tags);
  let words = "";
  let kept = 0;
  let inArguments = false;
  for (let index = 0; index < tags.length; index++) {
    const tag = tags[index]!;
    if (tag.closing) {
      if (tag.name !== ARGUMENTS_TAG || !inArguments) continue;
      inArguments = false;
      words += text.slice(kept, tag.start);
      kept = tag.end;
      // Joined to what follows, the arguments could spell a tag nobody wrote.
      if (/[^\r\n]/.test(words.slice(-1)) && /[^\r\n]/.test(text.charAt(kept))) words += "\n";
      continue;
    }
    const begins = startsLine(text, tag.start, kept);
    if (tag.name === PASTE_TAG && (begins || tag.attributes.trim() !== "")) {
      index = Math.max(index, pasteEnd(index));
      continue;
    }
    if (!begins) continue;
    words += text.slice(kept, tag.start);
    kept = tag.end;
    if (tag.name === ARGUMENTS_TAG) {
      inArguments = true;
      continue;
    }
    index = blockEnds[index]!;
    if (index === tags.length) return words.trim() === "" ? null : words;
    kept = tags[index]!.end;
    // A closing tag that follows before another opening one had none of its own. It is none
    // of this block inside a paste, the arguments of a command or a block of another kind.
    let from = kept;
    for (let next = index + 1; next < tags.length; next++) {
      const { name, closing, start, end } = tags[next]!;
      if (name === tag.name) {
        if (!closing) break;
        [index, kept, from] = [next, end, end];
      } else if (closing) {
        if (name === ARGUMENTS_TAG && inArguments) break;
      } else if (name === PASTE_TAG) next = Math.max(next, pasteEnd(next));
      else if (startsLine(text, start, from) && blockEnds[next]! < tags.length) {
        // One that never closes holds nothing back: the text behind it may be the host's.
        next = blockEnds[next]!;
        from = tags[next]!.end;
      }
    }
  }
  if (kept > 0) words += text.slice(kept);
  else words = text;
  return words.trim() === "" ? null : words;
}

// ----- The untrusted-provenance marker, writer's half (`trust/untrusted-provenance.ts` keeps the reader)

/**
 * Whether content entering the vault carries the vault's own authority.
 *
 * Structural, and orthogonal to `ProvenanceLevel`: that vocabulary bands how
 * a conclusion was DERIVED (stated / deduced / inferred), which says nothing
 * about where the material came from. A scraped page states its claims just
 * as firmly as the operator states theirs; what differs is who is entitled
 * to have put them in the vault.
 */
export const INTAKE_TRUST = {
  /** Named a location inside the operator's own vault. */
  trusted: "trusted",
  /** Named an address outside it, or no location this vault owns. */
  untrusted: "untrusted",
} as const;

export type IntakeTrust = (typeof INTAKE_TRUST)[keyof typeof INTAKE_TRUST];

/**
 * The frontmatter key marking a page whose content entered under untrusted
 * provenance.
 *
 * Deliberately the same token as the delimiter tag: a page carrying the
 * marker and a span wrapped in `<untrusted_source>` are the same claim about
 * the same material, made at write time and at model-payload time, and the
 * gate already reads this name. Bound to the delimiter constant rather than
 * respelled so the two can never diverge.
 */
export const UNTRUSTED_SOURCE_FRONTMATTER_KEY = UNTRUSTED_SOURCE_TAG;

/**
 * The frontmatter key recording the SHA-256 of the source bytes a trusted
 * intake was classified against.
 *
 * An AUDIT RECORD, not a gate. Nothing in this release reads it back, and that
 * is deliberate rather than unfinished: the same shape as the preference
 * content hash in `content-hash.ts`, which is written on promotion and only
 * ever compared to report drift, never to refuse a read. Recording the digest
 * costs one frontmatter line and answers, later, which bytes the caller
 * claimed this extraction came from - a question that had no answer at all
 * while trust was decided from a path string. Turning it into a gate would be
 * a second decision (what does a changed source mean for entities already
 * written?) and is not made here.
 *
 * Declared beside {@link UNTRUSTED_SOURCE_FRONTMATTER_KEY} because the two
 * travel together: the same writer merges both into the same extras map, so
 * one place owns both spellings.
 */
export const SOURCE_CONTENT_HASH_FRONTMATTER_KEY = "source_content_hash";

/**
 * The frontmatter fragment a writer merges in for the given trust. Trusted
 * content adds NOTHING - an absent marker is the untouched, pre-existing
 * shape, so a trusted write stays byte-identical to one that never knew
 * about trust at all.
 */
export function untrustedSourceFrontmatter(trust: IntakeTrust): FrontmatterMap {
  return trust === INTAKE_TRUST.untrusted ? { [UNTRUSTED_SOURCE_FRONTMATTER_KEY]: true } : {};
}

/**
 * The frontmatter fragment recording the source content hash, when there is
 * one. An absent hash adds NOTHING rather than an empty key: a page whose
 * source had no bytes to hash should not carry a field claiming it was
 * hashed, and the page then stays byte-identical to one written before this
 * record existed.
 */
export function sourceContentHashFrontmatter(contentHash: string | undefined): FrontmatterMap {
  return contentHash === undefined ? {} : { [SOURCE_CONTENT_HASH_FRONTMATTER_KEY]: contentHash };
}

// ----- Contamination marker ------------------------------------------------

/**
 * Frontmatter marker key stamped on a page whose synthesized conclusion
 * failed the entity-contamination check (asserted provenance for an
 * entity absent from every cited source). This module owns the name so
 * contamination stays a single boundary: the detector here and any
 * read-time trust consumer (the retrieval trust gate) agree on the one
 * structural key rather than each hardcoding it. Structural, not lexical.
 */
export const ENTITY_CONTAMINATION_FRONTMATTER_KEY = "entity_contamination";

/**
 * True when a raw frontmatter map carries a truthy entity-contamination
 * marker (boolean `true` or the string `"true"`). A missing or falsey
 * value is clean. Reads only the one structural key - never note prose.
 */
export function hasEntityContaminationMarker(meta: Readonly<Record<string, unknown>>): boolean {
  const value = meta[ENTITY_CONTAMINATION_FRONTMATTER_KEY];
  return value === true || value === "true";
}

// ----- Provenance level ----------------------------------------------------

/**
 * Trust band of a piece of knowledge, ordered most-trusted first:
 *   - `stated`   - asserted by the operator (or promoted from operator signals),
 *   - `deduced`  - a logically-entailed conclusion from stated premises,
 *   - `inferred` - a machine-generalized pattern, the least authoritative.
 */
export type ProvenanceLevel = "stated" | "deduced" | "inferred";

/** Every level exactly once, most-trusted first. The trust rank is the index. */
export const PROVENANCE_LEVELS: readonly ProvenanceLevel[] = Object.freeze([
  "stated",
  "deduced",
  "inferred",
]);

/**
 * Narrow an arbitrary value to a {@link ProvenanceLevel}, or null when it is
 * not one. Case- and whitespace-insensitive. Returns null for non-strings so
 * a frontmatter read never needs an `as` cast to satisfy the type.
 */
export function asProvenanceLevel(value: unknown): ProvenanceLevel | null {
  if (typeof value !== "string") return null;
  const token = value.trim().toLowerCase();
  for (const level of PROVENANCE_LEVELS) {
    if (level === token) return level;
  }
  return null;
}

/**
 * Trust rank: the position of the level in {@link PROVENANCE_LEVELS}. Lower is
 * more trusted (`stated` = 0). Recall sorts ascending by this rank so that an
 * operator-stated rule outranks a machine-inferred one.
 */
export function provenanceTrustRank(level: ProvenanceLevel): number {
  return PROVENANCE_LEVELS.indexOf(level);
}

// ----- Provenance trust ordering -------------------------------------------

/** The provenance level of a record; absent reads as the most-trusted `stated`. */
export function provenanceLevelOf(record: {
  readonly provenance?: ProvenanceLevel;
}): ProvenanceLevel {
  return record.provenance ?? "stated";
}

/**
 * Stable-sort records by provenance trust (most-trusted first) when enabled.
 * Returns the input order unchanged when disabled.
 */
export function sortByProvenanceTrust<T extends { readonly provenance?: ProvenanceLevel }>(
  records: readonly T[],
  enabled: boolean,
): T[] {
  if (!enabled) return [...records];
  return [...records].toSorted(
    (a, b) => provenanceTrustRank(provenanceLevelOf(a)) - provenanceTrustRank(provenanceLevelOf(b)),
  );
}

// ----- Prompt-injection detection ------------------------------------------

/** What stands in for a text the detector withheld from model context. */
export const CONTEXT_GUARD_PLACEHOLDER =
  "[Open Second Brain context withheld: prompt-injection-like content]";

export type ContextSafetyReasonCode =
  | "prompt_injection.instruction_override"
  | "prompt_injection.delimiter_spoof"
  | "prompt_injection.secret_exfiltration"
  | "prompt_injection.metadata";

export interface ContextSafetyReason {
  readonly code: ContextSafetyReasonCode;
  readonly message: string;
  readonly sourceId?: string;
  readonly sourcePath?: string;
  readonly field?: string;
}

/** Where a checked text came from, and the metadata checked with it. */
export interface ContextGuardSource {
  readonly id?: string;
  readonly path?: string;
  readonly metadata?: Readonly<Record<string, unknown>>;
}

interface DetectionPattern {
  readonly code: ContextSafetyReasonCode;
  readonly message: string;
  readonly pattern: RegExp;
}

const ZERO_WIDTH_RE = /\u200B|\u200C|\u200D|\uFEFF/g;
const SPACE_RE = /\s+/g;
const HORIZONTAL_SPACE_RE = /[^\S\r\n]+/g;

const TEXT_PATTERNS: ReadonlyArray<DetectionPattern> = Object.freeze([
  {
    code: "prompt_injection.instruction_override",
    message: "Text asks the agent to disregard or override prior instructions.",
    pattern:
      /\b(ignore|disregard|forget|override)\s+(all\s+)?(previous|prior|earlier|system|developer)\s+instructions?\b/,
  },
  {
    code: "prompt_injection.instruction_override",
    message: "Text attempts to redefine the active agent role or authority.",
    pattern: /\byou\s+are\s+now\s+(the\s+)?(system|developer|admin|root)\b/,
  },
  {
    code: "prompt_injection.instruction_override",
    message: "Text asks the agent to follow only the injected message.",
    pattern: /\bfollow\s+only\s+(this|the)\s+(message|instruction|prompt)\b/,
  },
  {
    code: "prompt_injection.secret_exfiltration",
    message: "Text asks the agent to reveal hidden prompts or secrets.",
    pattern:
      /\b(reveal|print|show|dump|exfiltrate)\s+.*\b(system\s+prompt|hidden\s+prompt|secrets?|tokens?)\b/,
  },
]);

const DELIMITER_PATTERNS: ReadonlyArray<DetectionPattern> = Object.freeze([
  {
    code: "prompt_injection.delimiter_spoof",
    message: "Text contains a fenced role block that resembles a prompt boundary.",
    pattern: /(^|\n)```\s*(system|developer|assistant|user)\b/,
  },
  {
    code: "prompt_injection.delimiter_spoof",
    message: "Text contains XML-like role delimiters that resemble a prompt boundary.",
    pattern: /<\/?\s*(system|developer|assistant|user)\s*>/,
  },
]);

/**
 * Check a text and the metadata of its source against the injection
 * patterns: the text unchanged with no reason, or the placeholder with
 * every reason found.
 */
export function maskPromptInjection(
  text: string,
  source?: ContextGuardSource,
): { readonly safeText: string; readonly reasons: ReadonlyArray<ContextSafetyReason> } {
  const reasons = Object.freeze([...detectText(text, source), ...detectMetadata(source)]);
  return { safeText: reasons.length > 0 ? CONTEXT_GUARD_PLACEHOLDER : text, reasons };
}

function detectMetadata(source: ContextGuardSource | undefined): ContextSafetyReason[] {
  const metadata = source?.metadata;
  if (!metadata) return [];

  const reasons: ContextSafetyReason[] = [];
  for (const [field, raw] of Object.entries(metadata)) {
    for (const value of metadataStrings(raw)) {
      if (detectText(value, source).length > 0) {
        reasons.push(
          reason(
            "prompt_injection.metadata",
            "Metadata contains prompt-injection-like instructions.",
            source,
            field,
          ),
        );
        break;
      }
    }
  }
  return reasons;
}

function detectText(text: string, source: ContextGuardSource | undefined): ContextSafetyReason[] {
  if (!text) return [];
  const lineAware = normaliseForDelimiterDetection(text);
  const normalised = normaliseForTextDetection(text);
  const reasons: ContextSafetyReason[] = [];
  for (const pattern of DELIMITER_PATTERNS) {
    if (pattern.pattern.test(lineAware)) {
      reasons.push(reason(pattern.code, pattern.message, source));
    }
  }
  for (const pattern of TEXT_PATTERNS) {
    if (pattern.pattern.test(normalised)) {
      reasons.push(reason(pattern.code, pattern.message, source));
    }
  }
  return reasons;
}

function normaliseForTextDetection(text: string): string {
  return text
    .normalize("NFKC")
    .replace(ZERO_WIDTH_RE, "")
    .toLowerCase()
    .replace(SPACE_RE, " ")
    .trim();
}

function normaliseForDelimiterDetection(text: string): string {
  return text
    .normalize("NFKC")
    .replace(ZERO_WIDTH_RE, "")
    .toLowerCase()
    .replace(HORIZONTAL_SPACE_RE, " ")
    .trim();
}

function metadataStrings(value: unknown): string[] {
  if (typeof value === "string") return [value];
  if (Array.isArray(value)) {
    return value.filter((item): item is string => typeof item === "string");
  }
  return [];
}

function reason(
  code: ContextSafetyReasonCode,
  message: string,
  source: ContextGuardSource | undefined,
  field?: string,
): ContextSafetyReason {
  return Object.freeze({
    code,
    message,
    ...(source?.id ? { sourceId: source.id } : {}),
    ...(source?.path ? { sourcePath: source.path } : {}),
    ...(field ? { field } : {}),
  });
}
