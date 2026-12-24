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
 * The checks of a record, the record shape and the fold order live in the
 * store engine (`src/core/store-engine/`) and are re-exported here by
 * name; this file keeps the writer's side: building a record from input.
 */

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
  BODY_TOO_DEEP_REASON,
  bodyChecksum,
  bodyTooDeep,
  canonicalBodyText,
  compareRecords,
  ENVELOPE_RULES_VERSION,
  EnvelopeError,
  isBlobRef,
  isRecordLabel,
  RECORD_KIND_RE,
  verifyEnvelope,
} from "../store-engine/index.ts";
export type { EnvelopeCheck, RecordBody, StoreRecord } from "../store-engine/index.ts";
