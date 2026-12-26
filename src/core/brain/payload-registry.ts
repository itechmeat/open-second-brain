/**
 * Lossless externalized payload registry (t_35440e83).
 *
 * Session import stores every recalled turn in the continuity ledger,
 * and recall search reads those rows directly. A pasted screenshot as a
 * data URI, a base64 attachment or a multi-megabyte tool dump would sit
 * in that ledger forever, be scanned by every recall query and be handed
 * back in every snippet. The registry moves such content out of the row
 * into a content-addressed file and leaves a compact placeholder:
 *
 *   Brain/.payloads/<sha256>.txt
 *   [payload: osb-payload://<sha256> chars=N]
 *
 * This release still writes the scheme released versions wrote, and every
 * reader here accepts it and the current `o2b-payload://` alike
 * (`short-name.ts`), so a machine on an older release sharing the vault
 * keeps every payload it finds a referrer for.
 *
 * What moves:
 *
 *   - a data URI or a base64 run (>= 80 chars of the base64 alphabet)
 *     longer than `maxInlineChars`, replaced in place;
 *   - when `maxTextChars` is set and the text is STILL longer than that
 *     after the blobs moved, the whole remaining text - which covers a
 *     giant plain tool output that no blob pattern matches. The row
 *     keeps a bounded head preview (never splitting a placeholder) so
 *     recall can still find the turn, followed by the placeholder.
 *
 * A whole-text payload can itself contain blob placeholders; those refs
 * stay live through the payload that holds them (see
 * `payload-inventory.ts`, which follows them transitively).
 *
 * Every byte that reaches disk is first stripped of `<private>` regions
 * and passed through `redactRawOutput` - the same sanitisation the
 * continuity store applies to a row, without the receipt-sized scan
 * window, so a payload never holds what the row it came from could not.
 * The page a caller reads back is therefore the exact stored (sanitised)
 * text, character for character.
 *
 * Text that needs no externalization is returned UNCHANGED - not even
 * sanitised - so an ordinary session imports byte-identically to the
 * pre-registry behaviour and the continuity store's own sanitiser stays
 * the one that decides that row.
 */

import { existsSync, mkdirSync, readFileSync, utimesSync } from "node:fs";

import { atomicWriteFileSync } from "../fs-atomic.ts";
import { sha256Hex } from "../integrity/index.ts";
import {
  hideDeclaredInText,
  readDeclaredList,
  redactRawOutput,
  stripPrivateAndSignIn,
} from "../redactor.ts";
import { payloadPath, payloadsDir } from "../state/machine-state-paths.ts";
import { acquireLockSyncWithRetry } from "./sync-lockfile.ts";
import { assertVaultIdentityForWrite } from "./vault-identity.ts";
import { PAYLOAD_SCHEME_WRITTEN, spellingsOf } from "../short-name.ts";

export interface PayloadRegistryOptions {
  readonly vault: string;
  /** Blobs (data URIs, base64 runs) longer than this are externalized. */
  readonly maxInlineChars: number;
  /**
   * Text still longer than this after blob externalization is moved out
   * whole. Absent means no whole-text bound (blobs only).
   */
  readonly maxTextChars?: number;
  /** Head preview kept inline beside a whole-text placeholder. */
  readonly previewChars?: number;
  /** The text of the owner's declared patterns, hidden in what is stored; a reader stores nothing. */
  readonly declared: string | undefined;
}

export interface ExternalizedPayload {
  readonly ref: string;
  readonly placeholder: string;
  readonly sha256: string;
  readonly chars: number;
}

export interface ExternalizedText {
  readonly text: string;
  readonly payloads: ReadonlyArray<ExternalizedPayload>;
}

export interface PayloadPage {
  readonly ref: string;
  readonly offset: number;
  readonly limit: number;
  readonly content: string;
  /** Length of the whole stored payload, in characters. */
  readonly totalChars: number;
  readonly nextOffset: number | null;
}

/**
 * The ref scheme every placeholder is written with: still the released one,
 * so a machine on an older release that shares the vault keeps the payload
 * ({@link PAYLOAD_SCHEME_WRITTEN}).
 */
export const PAYLOAD_REF_PREFIX = PAYLOAD_SCHEME_WRITTEN;

/** Every scheme a ref is read under, the current first (`short-name.ts`). */
export const PAYLOAD_REF_PREFIXES: ReadonlyArray<string> = spellingsOf("payloadScheme");

/**
 * Every ref inside a larger text. Global, so callers must use it through
 * `matchAll` (which clones it) rather than `exec` on the shared instance.
 */
export const PAYLOAD_REF_RE = new RegExp(
  `(?:${PAYLOAD_REF_PREFIXES.join("|")})([a-f0-9]{64})`,
  "g",
);

/** Whether `text` may hold a ref, in either scheme: the cheap test before a scan. */
export const mayHoldPayloadRef = (text: string): boolean =>
  PAYLOAD_REF_PREFIXES.some((prefix) => text.includes(prefix));

/** Default head preview kept beside a whole-text placeholder. */
export const DEFAULT_PAYLOAD_PREVIEW_CHARS = 1_000;

/** Default page size of a payload read. */
export const DEFAULT_PAYLOAD_PAGE_CHARS = 4_000;

const DATA_URI_RE = /data:[^\s\])"'>]+/g;
const BASE64_RUN_RE = /\b[A-Za-z0-9+/]{80,}={0,2}\b/g;
const PLACEHOLDER_OPEN = "[payload: ";

/** A ref that is not `osb-payload://` or `o2b-payload://`, then 64 lowercase hex. */
export class PayloadRefError extends Error {
  constructor(ref: string) {
    super(`invalid payload ref: ${JSON.stringify(ref)} - expected ${PAYLOAD_REF_PREFIX}<sha256>`);
    this.name = "PayloadRefError";
  }
}

/** A well-formed ref whose file is not in the store. */
export class PayloadNotFoundError extends Error {
  readonly ref: string;
  constructor(ref: string) {
    super(
      `missing payload: ${ref} - the file under Brain/.payloads/ is gone; a snapshot ` +
        "restore brings it back if one was taken while it existed",
    );
    this.name = "PayloadNotFoundError";
    this.ref = ref;
  }
}

/** The sha256 a ref names. Throws {@link PayloadRefError} on anything else. */
export function payloadIdFromRef(ref: string): string {
  const prefix =
    typeof ref === "string" ? PAYLOAD_REF_PREFIXES.find((p) => ref.startsWith(p)) : undefined;
  if (prefix === undefined) throw new PayloadRefError(String(ref));
  const id = ref.slice(prefix.length);
  if (!/^[a-f0-9]{64}$/.test(id)) throw new PayloadRefError(ref);
  return id;
}

/** The ref for a sha256. */
export function payloadRefFor(sha256: string): string {
  return `${PAYLOAD_REF_PREFIX}${sha256}`;
}

/**
 * The sanitisation every stored payload goes through: private regions
 * out, one-time codes and login links out, then the redactor with no scan-window cap (a payload is exactly
 * the content that is too large for the default window), then the words the owner declared.
 */
export function sanitizePayloadText(text: string, declared: string | undefined): string {
  const scanned = redactRawOutput(stripPrivateAndSignIn(text), {
    maxInput: Number.POSITIVE_INFINITY,
  });
  return hideDeclaredInText(scanned, readDeclaredList(declared));
}

export class PayloadRegistry {
  private readonly vault: string;
  private readonly maxInlineChars: number;
  private readonly maxTextChars: number | undefined;
  private readonly previewChars: number;
  private readonly declared: string | undefined;

  constructor(opts: PayloadRegistryOptions) {
    this.vault = opts.vault;
    this.declared = opts.declared;
    this.maxInlineChars = Math.max(1, opts.maxInlineChars);
    this.maxTextChars =
      opts.maxTextChars === undefined ? undefined : Math.max(1, opts.maxTextChars);
    this.previewChars = Math.max(0, opts.previewChars ?? DEFAULT_PAYLOAD_PREVIEW_CHARS);
  }

  /** True when {@link externalizeOversized} would move anything out of `text`. */
  needsExternalization(text: string): boolean {
    if (this.maxTextChars !== undefined && text.length > this.maxTextChars) return true;
    return this.hasOversizedBlob(text);
  }

  externalizeOversized(text: string): ExternalizedText {
    if (!this.needsExternalization(text)) {
      return Object.freeze({ text, payloads: Object.freeze([]) });
    }
    const payloads: ExternalizedPayload[] = [];
    let output = sanitizePayloadText(text, this.declared);
    output = this.replaceMatches(output, DATA_URI_RE, payloads);
    output = this.replaceMatches(output, BASE64_RUN_RE, payloads);
    if (this.maxTextChars !== undefined && output.length > this.maxTextChars) {
      const whole = this.put(output);
      payloads.push(whole);
      output = `${safePreview(output, this.previewChars)}\n${whole.placeholder}`;
    }
    return Object.freeze({ text: output, payloads: Object.freeze(payloads) });
  }

  /**
   * Whether {@link externalizeOversized} could move anything out of
   * `text`: every blob it moves is longer than the inline bound, and the
   * whole-text rule needs the text bound exceeded, so a shorter text is
   * left as it is. Cheap, so a caller can skip the store lock for the
   * common short turn.
   */
  mayExternalize(text: string): boolean {
    return text.length > Math.min(this.maxInlineChars, this.maxTextChars ?? Infinity);
  }

  get(ref: string, opts: { readonly offset: number; readonly limit: number }): PayloadPage {
    const path = payloadPath(this.vault, payloadIdFromRef(ref));
    if (!existsSync(path)) throw new PayloadNotFoundError(ref);
    const text = readFileSync(path, "utf8");
    const offset = Math.max(0, Math.floor(opts.offset));
    const limit = Math.max(1, Math.floor(opts.limit));
    const content = text.slice(offset, offset + limit);
    const next = offset + limit < text.length ? offset + limit : null;
    return Object.freeze({
      ref,
      offset,
      limit,
      content,
      totalChars: text.length,
      nextOffset: next,
    });
  }

  private hasOversizedBlob(text: string): boolean {
    for (const pattern of [DATA_URI_RE, BASE64_RUN_RE]) {
      for (const match of text.matchAll(pattern)) {
        if (match[0].length > this.maxInlineChars) return true;
      }
    }
    return false;
  }

  private replaceMatches(text: string, pattern: RegExp, payloads: ExternalizedPayload[]): string {
    return text.replace(pattern, (match: string) => {
      if (match.length <= this.maxInlineChars) return match;
      const payload = this.put(match);
      payloads.push(payload);
      return payload.placeholder;
    });
  }

  private put(text: string): ExternalizedPayload {
    // Vault-identity write guard (context-integrity-gates, Unit J). The
    // registry externalizes oversized payloads into `Brain/.payloads/`,
    // so this is the class's only byte-producing path.
    assertVaultIdentityForWrite(this.vault);
    // Sanitised again at the write itself, so no caller can land
    // unredacted bytes here by skipping `externalizeOversized`. Both
    // passes are idempotent on already-sanitised text.
    const stored = sanitizePayloadText(text, this.declared);
    const sha256 = sha256Hex(stored);
    const ref = payloadRefFor(sha256);
    const placeholder = `[payload: ${ref} chars=${stored.length}]`;
    const path = payloadPath(this.vault, sha256);
    // Content-addressed: an existing file already holds these bytes. It is
    // touched instead, so a payload an orphan sweep was about to take is
    // young again the moment a new row is going to name it (see
    // PAYLOAD_GC_GRACE_MS).
    if (!existsSync(path)) {
      mkdirSync(payloadsDir(this.vault), { recursive: true });
      atomicWriteFileSync(path, stored);
    } else {
      try {
        const now = new Date();
        utimesSync(path, now, now);
      } catch {
        // A file that vanished or refuses a touch is written again by the
        // next put; the lock below is what orders this against a gc.
      }
    }
    return Object.freeze({ ref, placeholder, sha256, chars: stored.length });
  }
}

/**
 * How long an unreferenced payload is left alone by the gc. A session
 * import writes the payload first and the continuity row that names it
 * after, so for a moment every new payload is an orphan; the grace keeps
 * a sweep from taking it in that window, and a put that finds the file
 * already there touches it for the same reason.
 */
export const PAYLOAD_GC_GRACE_MS = 10 * 60 * 1000;

/**
 * Run `fn` holding the payload store's writer lock (`Brain/.payloads.lock`).
 * A session import holds it from the first payload it writes until the
 * row naming it is appended, and the gc holds it while it re-plans and
 * removes, so a removal can never land between the two halves of an
 * import. `budgetMs` is how long to wait for a holder (see
 * `sync-lockfile.ts`; omitted, the default budget and its environment
 * override apply); the operator-run gc passes the interactive budget.
 * `configPath` picks the store as in `payloadsDir`.
 */
export function withPayloadStoreLock<T>(
  vault: string,
  fn: () => T,
  budgetMs?: number,
  configPath?: string,
): T {
  const handle = acquireLockSyncWithRetry(payloadsDir(vault, configPath), budgetMs);
  try {
    return fn();
  } finally {
    handle.release();
  }
}

/**
 * The first `limit` characters of `text`, cut back so no placeholder is
 * split: a half placeholder would be a ref nothing can resolve and a
 * bracket nothing closes.
 */
function safePreview(text: string, limit: number): string {
  if (limit <= 0) return "";
  let head = text.slice(0, limit);
  const open = head.lastIndexOf(PLACEHOLDER_OPEN);
  if (open >= 0 && head.indexOf("]", open) < 0) head = head.slice(0, open);
  return head;
}
