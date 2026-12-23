/**
 * The record envelope of the brain store (design D3), built and verified.
 *
 * Every line of every shard is one envelope:
 *
 * ```
 * { "v": 1, "id": <ulid>, "hlc": "<physical_ms>.<counter>", "device": <id>,
 *   "agent": <name>, "kind": <kind>, "scope": <scope|null>,
 *   "topic": <topic ulid|null>, "sum": <sha256 of body>, "body": { ... } }
 * ```
 *
 * `sum` is the lowercase hex sha256 of the body's canonical JSON (keys
 * sorted recursively, see `integrity/digest.ts`), so a body that another
 * implementation re-serialises with a different key order still verifies.
 * The body is normalised through JSON before it is hashed, so what is
 * hashed is exactly what a reader parses back.
 *
 * A body spilled into a blob is replaced on the line by a reference
 * `{ "$blob": <sha256>, "bytes": <n> }` whose hash equals `sum`: the blob
 * file is named by the hash of its content, and its content is the
 * canonical JSON of the body. See `blobs.ts`.
 *
 * The verification rules, the record shape and the fold order live in the
 * store engine (`src/core/store-engine/`) and are re-exported here by
 * name; this file keeps the writer's side: building a record from input.
 */

import { canonicalJson, sha256Hex } from "../integrity/index.ts";
import { BLOB_REF_BYTES_KEY, BLOB_REF_KEY, STORE_BODY_MAX_DEPTH } from "../store-engine/index.ts";
import {
  buildRecord as buildRecordEngine,
  type Hlc,
  type RecordBody,
  type StoreRecord,
} from "../store-engine/index.ts";
import { newUlid } from "./ulid.ts";

/** What a writer supplies; the id, version and checksum are derived. */
export interface RecordInput {
  readonly hlc: Hlc;
  readonly device: string;
  readonly agent: string;
  readonly kind: string;
  readonly scope?: string | null;
  readonly topic?: string | null;
  readonly body: RecordBody;
  /** Explicit id; a fresh ULID when omitted. */
  readonly id?: string;
}

/** Record kinds: lowercase words joined by hyphens. */
export const RECORD_KIND_RE = /^[a-z][a-z0-9-]{0,63}$/;
const MAX_LABEL_LENGTH = 200;

/** Canonical JSON text of a body: what `sum` hashes and what a blob holds. */
export function canonicalBodyText(body: RecordBody): string {
  return canonicalJson(body);
}

/** The checksum of a body: sha256 of its canonical JSON. */
export function bodyChecksum(body: RecordBody): string {
  return sha256Hex(canonicalBodyText(body));
}

/**
 * Whether `body` nests objects and arrays deeper than
 * {@link STORE_BODY_MAX_DEPTH}, the body itself counting as one level.
 * Iterative, so the check itself cannot exhaust the stack; it is made
 * before any recursive walk (the canonical JSON) touches the body.
 */
export function bodyTooDeep(body: unknown): boolean {
  const stack: Array<readonly [unknown, number]> = [[body, 1]];
  while (stack.length > 0) {
    const [value, depth] = stack.pop()!;
    if (value === null || typeof value !== "object") continue;
    if (depth > STORE_BODY_MAX_DEPTH) return true;
    for (const child of Array.isArray(value) ? value : Object.values(value)) {
      if (child !== null && typeof child === "object") stack.push([child, depth + 1]);
    }
  }
  return false;
}

/** The corrupt-record reason for a body nested past the bound. */
export const BODY_TOO_DEEP_REASON = `body nests deeper than ${STORE_BODY_MAX_DEPTH} levels`;

/** Whether a line body is a blob reference rather than the body itself. */
export function isBlobRef(body: RecordBody): boolean {
  const bytes = body[BLOB_REF_BYTES_KEY];
  return (
    Object.keys(body).length === 2 &&
    typeof body[BLOB_REF_KEY] === "string" &&
    typeof bytes === "number" &&
    Number.isSafeInteger(bytes) &&
    bytes >= 0
  );
}

/**
 * Why `value` is not a valid label (`agent`, `scope`): a non-empty,
 * one-line string of at most {@link MAX_LABEL_LENGTH} characters. `null`
 * when it is valid. One rule for building and for verifying.
 */
function labelProblem(value: unknown): string | null {
  if (typeof value !== "string" || value.trim() === "" || value.length > MAX_LABEL_LENGTH) {
    return `must be a non-empty string of at most ${MAX_LABEL_LENGTH} characters`;
  }
  if (/[\r\n]/.test(value)) return "must be one line";
  return null;
}

/** Whether `value` can stand as a record's `agent` or `scope`. */
export function isRecordLabel(value: unknown): value is string {
  return labelProblem(value) === null;
}

/**
 * Build a record from writer input. Throws {@link EnvelopeError} for a
 * device id the shard grammar refuses, a malformed kind, an empty agent,
 * a topic that is not a ULID, or a body that uses the reserved blob key.
 * The one implementation is the engine's (`src/core/store-engine/`): a
 * fresh id is minted through it only after every other validation has
 * passed, exactly as this file did when it held the implementation.
 */
export function buildRecord(input: RecordInput): StoreRecord {
  return buildRecordEngine(
    {
      hlc: input.hlc,
      device: input.device,
      agent: input.agent,
      kind: input.kind,
      scope: input.scope,
      topic: input.topic,
      body: input.body,
    },
    input.id ?? (() => newUlid(input.hlc.physical)),
  );
}

export {
  compareRecords,
  ENVELOPE_RULES_VERSION,
  EnvelopeError,
  verifyEnvelope,
} from "../store-engine/index.ts";
export type { EnvelopeCheck, RecordBody, StoreRecord } from "../store-engine/index.ts";
