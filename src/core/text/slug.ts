/**
 * The slugs a free-form title becomes in a file name: the Latin-only
 * {@link slugify}, the any-script {@link titleSlug} and
 * {@link titleKeySlug}, and their shared `unnamed-<hash>` fallback.
 * Defined here, below every path builder, so a kernel module slugs a
 * value without importing the vault layer; `../vault.ts` re-exports them.
 */

import { createHash } from "node:crypto";

const SLUG_INVALID_RE = /[^a-z0-9]+/g;

/**
 * Hard cap on one slug, enforced by {@link slugify} by truncating from the
 * START of the string. Exported so slug-deriving callers can budget a tail
 * (a collision suffix, a per-record id) to sit INSIDE the cap instead of
 * after it, where truncation would silently drop it.
 */
export const SLUG_MAX_LEN = 64;

/** The prefix and digest length of the `unnamed-<hash>` fallback slug. */
export const SLUG_FALLBACK_PREFIX = "unnamed";
export const SLUG_FALLBACK_HASH_LEN = 8;

/**
 * Stable safe basename for a title that slugifies to nothing — empty,
 * whitespace-only, or punctuation / emoji / combining-mark-only input.
 *
 * A bare shared constant (the old `"note"`) is stable but collides: every
 * punctuation-only title lands on the same basename, so `@`, `!!!`, and an
 * emoji all fight for one filename in a synced vault. Instead we suffix a
 * short sha256 digest of the normalized input, which is
 *   - deterministic — the same empty-slug title yields the same basename on
 *     every device and under a re-slug, and
 *   - distinct — different empty-slug titles get different basenames.
 *
 * The suffix is hex (`[a-f0-9]`), so the result stays traversal-safe and is
 * idempotent under a second `slugify` pass.
 */
function unnamedFallbackSlug(normalized: string): string {
  return `${SLUG_FALLBACK_PREFIX}-${slugDigest(normalized)}`;
}

/** The short sha256 hex digest the fallback and device-name slugs carry. */
function slugDigest(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex").slice(0, SLUG_FALLBACK_HASH_LEN);
}

/**
 * Convert a free-form title to a URL-safe slug. Lowercase, alphanumeric
 * runs joined by `-`, trimmed to 64 chars. Inputs that slugify to nothing
 * (empty, whitespace-only, punctuation / emoji / combining-mark-only) fall
 * back to a stable `unnamed-<hash>` basename — see `unnamedFallbackSlug`.
 */
export function slugify(value: string): string {
  const lowered = value.trim().toLowerCase();
  let slug = lowered.replace(SLUG_INVALID_RE, "-").replace(/^-+|-+$/g, "");
  if (!slug) return unnamedFallbackSlug(lowered);
  slug = slug.slice(0, SLUG_MAX_LEN).replace(/-+$/, "");
  // Defensive only: SLUG_MAX_LEN (64) > 0 and the leading-trim above
  // guarantees a non-empty alnum-started slug here, so slicing cannot
  // produce "". Kept so a future SLUG_MAX_LEN or generation change cannot
  // silently produce an empty slug.
  return slug || unnamedFallbackSlug(lowered);
}

/**
 * Slug for a human title that names a record in a synced vault (a
 * decision, an open question, an obligation): letters, combining marks and
 * digits of ANY script stay, through the same key rule the project keys use
 * ({@link scopedRuleKey}: NFC, lowercase, NFC again, every other run one
 * `-`, at most {@link SLUG_MAX_LEN} code units, never half of a surrogate
 * pair). `slugify` keeps only `a-z0-9`, so two titles of different
 * non-Latin words, each beside the Latin word "release", both became
 * `release` and the second record was refused
 * as a duplicate, and a title with no Latin letter had no words at all.
 *
 * For an ASCII title the result is byte-identical to {@link slugify}, so
 * every slug already on disk for such a title is unchanged, except a title
 * that keys to a Windows device name (below); a title with no letter or
 * digit (combining marks alone included) falls back to the same
 * `unnamed-<hash>` slugify gives it. The output holds no path separator,
 * dot, space or Windows-forbidden character, is never a Windows device
 * name, is NFC (one key on macOS, Windows and Linux whatever form the
 * title came in), and is idempotent, so a slug passed back in as a lookup
 * key resolves to itself.
 */
export function titleSlug(value: string): string {
  const key = titleKeySlug(value);
  return WINDOWS_DEVICE_KEY_RE.test(key) ? `${key}-${slugDigest(key)}` : key;
}

/**
 * {@link titleSlug} without the Windows device-name suffix, for a slug
 * that only ever sits inside a longer name: a prefixed and suffixed file
 * stem (`src-<slug>-<hash>`, `design-<date>-<slug>`, `adr-<sha>-<slug>`),
 * an entity id, a tag segment, a grouping key. Such a name is never a bare
 * device name, so `CON` keeps the stem `con` it always had, and for every
 * ASCII value the result is byte-identical to {@link slugify}.
 */
export function titleKeySlug(value: string): string {
  const key = scopedRuleKey(value);
  if (key === null || !TITLE_KEY_WORD_RE.test(key)) {
    return unnamedFallbackSlug(value.trim().toLowerCase());
  }
  return key;
}

/**
 * True when `value` holds a letter or digit of any script, so its slug is
 * made of its own words; false when the slug would be the hashed
 * `unnamed-<hash>` fallback. Asked of the value itself, never of the slug,
 * so a literal title such as `unnamed-deadbeef` is a title with words.
 */
export function hasTitleWords(value: string): boolean {
  const key = scopedRuleKey(value);
  return key !== null && TITLE_KEY_WORD_RE.test(key);
}

/**
 * A letter or digit. A key of combining marks alone (a variation selector
 * left after the symbol it modified was dropped: `"\u2764\uFE0F"` and
 * `"\u2600\uFE0F"` both key to `"\uFE0F"`) names nothing, so such titles
 * take the hashed fallback and stay apart.
 */
const TITLE_KEY_WORD_RE = /[\p{L}\p{N}]/u;

/**
 * The device names Windows reserves in every folder and with any extension,
 * as a lowercase key: `con`, `prn`, `aux`, `nul`, and the `com` and `lpt`
 * ports numbered 0-9 or with a superscript digit (`com¹`). A captured note
 * is `captured/<slug>.md` and an obligation `<slug>.md`, with no prefix to
 * protect them, so such a key gets the digest of itself as a suffix: still
 * readable, stable on every machine, and a fixed point of `titleSlug`.
 */
const WINDOWS_DEVICE_KEY_RE = /^(?:con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³])$/u;

// The scoped-rule key rule: the file key a project, harness or host value is
// keyed by. The settings grammar of the brain store enforces it, the scoped
// operator rules and the record readers key by it, and the title slugs above
// build on it.

/** The longest scoped-rule key, in code units. */
export const SCOPED_RULE_KEY_MAX_CHARS = 64;

/**
 * Hard cap on a signal `scope` slug; shared with config validation so a
 * configured `feedback.default_scope` cannot diverge from the write rule.
 */
export const SCOPE_MAX_LEN = 128;

const NON_KEY_RUN = /[^\p{L}\p{M}\p{N}]+/gu;

/**
 * File key for one scope value: NFC, lowercase, NFC again (lowercasing
 * can decompose), every run of characters that are not a Unicode letter,
 * combining mark or digit becomes one `-`, leading and trailing dashes
 * removed, capped at {@link SCOPED_RULE_KEY_MAX_CHARS} code units (never
 * half of a surrogate pair), `null` when nothing is left. No language is
 * enumerated, so a name with no Latin character still keys, and a word
 * written with vowel signs or diacritic marks keys whole.
 */
export function scopedRuleKey(value: string): string | null {
  const folded = value.normalize("NFC").toLowerCase().normalize("NFC").replace(NON_KEY_RUN, "-");
  const trimmed = stripDashes(capCodeUnits(stripDashes(folded), SCOPED_RULE_KEY_MAX_CHARS));
  return trimmed === "" ? null : trimmed;
}

/** Slice to `max` code units without leaving half of a surrogate pair. */
function capCodeUnits(value: string, max: number): string {
  if (value.length <= max) return value;
  const cut = value.slice(0, max);
  const last = cut.charCodeAt(cut.length - 1);
  return last >= 0xd800 && last <= 0xdbff ? cut.slice(0, -1) : cut;
}

function stripDashes(value: string): string {
  let start = 0;
  let end = value.length;
  while (start < end && value[start] === "-") start += 1;
  while (end > start && value[end - 1] === "-") end -= 1;
  return value.slice(start, end);
}
