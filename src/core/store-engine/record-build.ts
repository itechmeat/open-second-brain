/**
 * Building a record from writer input: the one implementation behind
 * the door ({@link appendRecord}) and the legacy adapter
 * (`src/core/store/envelope.ts` `buildRecord` delegates here). It
 * lives beside `envelope.ts` rather than in it because the envelope
 * check's source is pinned to its rules version: writer-side code
 * must not churn the hash every machine trusts verified lines by.
 */

import { BLOB_REF_KEY, STORE_FORMAT_VERSION } from "../store/constants.ts";
import {
  BODY_TOO_DEEP_REASON,
  bodyChecksum,
  bodyTooDeep,
  EnvelopeError,
  isRecordLabel,
  RECORD_KIND_RE,
  type RecordBody,
  type StoreRecord,
} from "./envelope.ts";
import { formatHlc, type Hlc } from "./hlc.ts";
import { isValidDeviceId, isUlid } from "./ids.ts";

/** What a writer supplies to {@link buildRecord}; the id, version and checksum are derived. */
export interface RecordBuildInput {
  readonly hlc: Hlc;
  readonly device: string;
  readonly agent: string;
  readonly kind: string;
  readonly scope?: string | null;
  readonly topic?: string | null;
  readonly body: RecordBody;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** The most characters a label may have: the reader's bound (`envelope.ts`). */
const MAX_LABEL_LENGTH = 200;

/**
 * Why `value` cannot stand as a label (`agent`, `scope`), or `null` when
 * it can. Whether it can is the reader's own rule, {@link isRecordLabel}
 * (a non-empty string after trimming, at most {@link MAX_LABEL_LENGTH}
 * characters, no CR or LF), so the writer never refuses a label the
 * reader accepts nor builds one it refuses. The messages are the ones
 * the legacy writer gave.
 */
function labelProblem(value: unknown): string | null {
  if (isRecordLabel(value)) return null;
  if (typeof value === "string" && value.trim() !== "" && value.length <= MAX_LABEL_LENGTH) {
    return "must be one line";
  }
  return `must be a non-empty string of at most ${MAX_LABEL_LENGTH} characters`;
}

function builtLabel(
  name: string,
  value: string | null | undefined,
  nullable: boolean,
): string | null {
  if (value === null || value === undefined) {
    if (nullable) return null;
    throw new EnvelopeError(`record ${name} is required`);
  }
  const problem = labelProblem(value);
  if (problem !== null) throw new EnvelopeError(`record ${name} ${problem}`);
  return value;
}

/**
 * Build one record from writer input. The id is minted only after every
 * other validation has passed, so a refused input consumes no id: pass
 * the id itself, or a factory that mints it. Throws {@link EnvelopeError}
 * for an invalid device, kind, agent, scope or topic, a body that is not
 * a JSON object or nests past the bound, a body using the reserved blob
 * key, or an id that is not a ULID.
 */
export function buildRecord(input: RecordBuildInput, id: string | (() => string)): StoreRecord {
  if (!isValidDeviceId(input.device)) {
    throw new EnvelopeError(
      `record device "${input.device}" is not a valid device id (lowercase letters, digits and hyphens, not "sync-conflict")`,
    );
  }
  if (!RECORD_KIND_RE.test(input.kind)) {
    throw new EnvelopeError(`record kind "${input.kind}" must match ${RECORD_KIND_RE}`);
  }
  const agent = builtLabel("agent", input.agent, false)!;
  const scope = builtLabel("scope", input.scope, true);
  const topic = input.topic ?? null;
  if (topic !== null && !isUlid(topic)) {
    throw new EnvelopeError(`record topic "${topic}" must be a topic id (ULID) or null`);
  }
  if (!isPlainObject(input.body)) throw new EnvelopeError("record body must be a JSON object");
  if (bodyTooDeep(input.body)) throw new EnvelopeError(`record ${BODY_TOO_DEEP_REASON}`);
  if (BLOB_REF_KEY in input.body) {
    throw new EnvelopeError(`record body must not use the reserved key "${BLOB_REF_KEY}"`);
  }
  const resolvedId = typeof id === "function" ? id() : id;
  if (!isUlid(resolvedId)) throw new EnvelopeError(`record id "${resolvedId}" must be a ULID`);
  const body = JSON.parse(JSON.stringify(input.body)) as RecordBody;
  return {
    v: STORE_FORMAT_VERSION,
    id: resolvedId,
    hlc: formatHlc(input.hlc),
    device: input.device,
    agent,
    kind: input.kind,
    scope,
    topic,
    sum: bodyChecksum(body),
    body,
  };
}
