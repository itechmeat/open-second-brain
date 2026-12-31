/**
 * One captured event as it waits in the capture outbox
 * (`anticipatory-queue.ts`): what the hook writes, and what a worker reads.
 *
 * An entry holds only what a capture reads:
 *
 *  - `payload` is a projection of the host's payload by the lists of
 *    fields below. The input of a tool call and the verdict on it are kept
 *    for a `brain_feedback` call alone, the one call a capture replays, so
 *    the content a session writes into its files is never in the outbox.
 *  - Its text fields have their secrets hidden before the file exists. The
 *    fields the host itself fills (ids, paths, names) are left as they are:
 *    a changed one would name another session or another file.
 *  - `settings` are the variables of {@link CAPTURE_SETTING_NAMES}, each
 *    with its value or `null` when it is not set. The environment is never
 *    copied and no name is taken by a prefix, because it can hold keys.
 *
 * This module is on the route of the short hook, which has to return at
 * once: it imports the redaction, the kernel's paths and what the folder of
 * an event came to (`capture-place.ts`), and nothing else.
 */

import { createHash, randomBytes } from "node:crypto";
import { statSync } from "node:fs";

import type { ContinuityRecord } from "../audit/continuity/types.ts";
import {
  beginsWithDreamSessionLine,
  type ConfigPathEnv,
  insideDreamSession,
} from "../paths/index.ts";
import { hideCredentials } from "../redactor.ts";
import {
  isRecord,
  nonEmpty,
  placeIn,
  type RecordedPlace,
  recordedPlaceOf,
  type RecordedProject,
} from "./capture-place.ts";

export { recordedPlaceOf, type RecordedProject };

/** The form of an entry. A worker leaves an entry of a later version alone. */
export const CAPTURE_ENTRY_VERSION = 1;

/**
 * The form of an entry that holds a built record beside what every entry
 * holds ({@link recordEntryOf}). A version of its own: a worker of a release
 * that does not know the record leaves the entry alone, where it would set
 * an unknown entry of version 1 aside for good.
 */
export const RECORD_ENTRY_VERSION = 2;

type Environment = Readonly<Record<string, string | undefined>>;

/**
 * The variables a capture and the two other parts of a session end judge
 * an event by, in four groups. An entry records each of them, so a worker
 * that another session started captures the event as its own session would
 * have.
 */
const SETTING_GROUPS = {
  /** Where the event belongs. */
  place: [
    "HOME",
    "USERPROFILE",
    "APPDATA",
    "LOCALAPPDATA",
    "XDG_CONFIG_HOME",
    "XDG_DATA_HOME",
    "XDG_STATE_HOME",
    "XDG_CACHE_HOME",
    "OPEN_SECOND_BRAIN_CONFIG",
    "VAULT_DIR",
    "OPEN_SECOND_BRAIN_STORE_ROOT",
    "OPEN_SECOND_BRAIN_STORE_DUAL_WRITE",
    "OPEN_SECOND_BRAIN_VIEW_TARGET",
    "OPEN_SECOND_BRAIN_SEARCH_DB",
    "OPEN_SECOND_BRAIN_DEDUP_CACHE_DIR",
  ],
  /** Who it belongs to. */
  identity: [
    "VAULT_AGENT_NAME",
    "O2B_DEVICE_ID",
    "OPEN_SECOND_BRAIN_SESSION_ID",
    "OPEN_SECOND_BRAIN_SESSION_ROLE",
    "OPEN_SECOND_BRAIN_WORK_ID",
    "OPEN_SECOND_BRAIN_LANE_ID",
    "OPEN_SECOND_BRAIN_DREAM_RUN",
  ],
  /** What may be kept of it. */
  policy: [
    "OPEN_SECOND_BRAIN_WRITE_APPROVAL_ENABLED",
    "OPEN_SECOND_BRAIN_DURABILITY_DENYLIST",
    "OPEN_SECOND_BRAIN_SESSION_CAPTURE_ROLES",
    "OPEN_SECOND_BRAIN_SESSION_HANDOFF",
    "OPEN_SECOND_BRAIN_GAP_LOOP_ENABLED",
    "OPEN_SECOND_BRAIN_GAP_LOOP_THRESHOLD",
  ],
  /** How the capture runs. */
  running: [
    "OPEN_SECOND_BRAIN_HOOK_CEILING_MS",
    "OPEN_SECOND_BRAIN_LOCK_WAIT_MS",
    "OPEN_SECOND_BRAIN_DEDUP_CACHE",
    "OPEN_SECOND_BRAIN_MODEL_CONTEXT_WINDOW",
    "PATH",
  ],
} as const;

export type CaptureSettingName = (typeof SETTING_GROUPS)[keyof typeof SETTING_GROUPS][number];

/** Every variable an entry records, group by group. */
export const CAPTURE_SETTING_NAMES: ReadonlyArray<CaptureSettingName> = Object.freeze(
  Object.values(SETTING_GROUPS).flat(),
);

/**
 * What decides whether and where a search sends text. An entry holds no
 * value of these, because an address can carry a login, only whether they
 * are the same ({@link sendingOf}). A capture that runs under others searches
 * by words alone: what a session holds goes to no service it did not name.
 */
const SENDING_NAMES = [
  "OPEN_SECOND_BRAIN_SEARCH_SEMANTIC",
  "OPEN_SECOND_BRAIN_EMBEDDING_PROVIDER",
  "OPEN_SECOND_BRAIN_EMBEDDING_BASE_URL",
  "OPEN_SECOND_BRAIN_EMBEDDING_MODEL",
  "OPEN_SECOND_BRAIN_EMBEDDING_ALLOW_INSECURE_HTTP",
  "OPEN_SECOND_BRAIN_SEARCH_RERANK_ENABLED",
  "OPEN_SECOND_BRAIN_SEARCH_RERANK_PROVIDER",
  "OPEN_SECOND_BRAIN_SEARCH_RERANK_BASE_URL",
  "OPEN_SECOND_BRAIN_SEARCH_RERANK_KIND",
  "OPEN_SECOND_BRAIN_SEARCH_RERANK_MODEL",
  "OPEN_SECOND_BRAIN_SEARCH_RERANK_ENV_KEY",
  "OPEN_SECOND_BRAIN_SEARCH_RERANK_ALLOW_INSECURE_HTTP",
] as const;
/** Of a key only whether there is one: its value is never looked at. */
const SENDING_KEY = "OPEN_SECOND_BRAIN_EMBEDDING_KEY";
/** The model that can rank instead of a service; each of its providers has names of its own. */
const SENDING_PREFIX = "OPEN_SECOND_BRAIN_DECISION_MODEL_";
const HOLDS_A_KEY_RE = /(?<!_ENV)_KEY$/i;
/** The switches of the two searches that send text. */
const SENDING_SWITCHES = [
  "OPEN_SECOND_BRAIN_SEARCH_SEMANTIC",
  "OPEN_SECOND_BRAIN_SEARCH_RERANK_ENABLED",
] as const;

/** Variables a capture reads and an entry does not record, with the reason. */
export interface CaptureSettingsLeftOut {
  readonly reason: string;
  readonly names: ReadonlyArray<string>;
}

/**
 * What the three parts read beside {@link CAPTURE_SETTING_NAMES}. A
 * capture takes these from the worker that runs it. A test runs the parts
 * with a recording environment and fails on a name that is on neither
 * list (`tests/core/delivery/capture-settings.test.ts`).
 */
export const CAPTURE_SETTINGS_LEFT_OUT: ReadonlyArray<CaptureSettingsLeftOut> = Object.freeze([
  {
    reason:
      "tunes how embeddings are made and changes nothing a capture writes; one is a key, and those that say where text goes are compared",
    names: [
      "ALLOW_INSECURE_HTTP",
      "BASE_URL",
      "BATCH",
      "BATCH_TOKENS",
      "CONCURRENCY",
      "COST_GATE",
      "DIM",
      "EXTRA_BODY",
      "INPUT_WINDOW_TOKENS",
      "KEY",
      "MAX_RETRIES",
      "MODEL",
      "PREFIX_PASSAGE",
      "PREFIX_QUERY",
      "PRICE_MODEL",
      "PRICE_USD_PER_MTOK",
      "PROVIDER",
      "TIMEOUT",
    ].map((name) => `OPEN_SECOND_BRAIN_EMBEDDING_${name}`),
  },
  {
    reason:
      "tunes how the brain is searched and changes nothing a capture writes; those that say where text goes are compared",
    names: [
      "ACTIVATION",
      "CACHE_ENABLED",
      "CACHE_TTL",
      "CHAIN_STOP",
      "CHAIN_STOP_SCORE",
      "CHUNK_MIN_SIZE",
      "CHUNK_OVERLAP",
      "CHUNK_SIZE",
      "FRESHEN_EMBEDDINGS",
      "FRESHEN_INTERVAL_S",
      "FTS_DIACRITICS",
      "FTS_STEMMER",
      "FUSION_MODE",
      "HOP_DECAY",
      "HYBRID_DEADLINE",
      "INTENT_ENABLED",
      "ITERATIVE",
      "ITERATIVE_MAX_ROUNDS",
      "KW_WEIGHT",
      "LEARNED_WEIGHTS",
      "MAX_EXPANSION_PER_HIT",
      "MAX_HOPS",
      "METADATA_BOOST_GATE",
      "MMR_LAMBDA",
      "POOL_MAX_PER_SESSION",
      "POOL_MULTIPLIER",
      "RECENCY_AMPLITUDE",
      "RECENCY_SCALE",
      "RECENCY_SHAPE",
      "RELATIONAL_ARM",
      "RELATIONAL_RERANK_PIN",
      "RELATION_POLARITY",
      "RERANK_ALLOW_INSECURE_HTTP",
      "RERANK_BASE_URL",
      "RERANK_ENABLED",
      "RERANK_ENV_KEY",
      "RERANK_KIND",
      "RERANK_MIN_SCORE",
      "RERANK_MODEL",
      "RERANK_PROVIDER",
      "RERANK_TOP_K",
      "RESUME_REINDEX",
      "RRF_K",
      "SELF_TUNING",
      "SEMANTIC",
      "SEM_WEIGHT",
      "SHUTDOWN_GRACE",
      "SUPERSEDE_FADE",
      "SYNONYM_ENABLED",
      "SYNONYM_MAX_TERMS",
      "TRIGRAM_MAX_SELECTIVITY",
      "TRIGRAM_MIN_CHUNKS",
      "TRIGRAM_PREFILTER",
      "TRUST_GATE",
      "TRUST_GATE_MODE",
      "TWO_PASS",
    ].map((name) => `OPEN_SECOND_BRAIN_SEARCH_${name}`),
  },
  {
    reason: "says whether the hook hands an event over; an entry exists only when it did",
    names: ["OPEN_SECOND_BRAIN_SESSION_CAPTURE_DEFER"],
  },
  {
    reason: "belongs to the system or to a library and says nothing about a session",
    names: [
      "SystemRoot",
      "ComSpec",
      "PATHEXT",
      "NODE_DEBUG",
      "GRACEFUL_FS_PLATFORM",
      "TEST_GRACEFUL_FS_GLOBAL_PATCH",
    ],
  },
]);

/** The recorded settings: each name with its value, `null` when it was not set. */
export type CaptureSettings = Readonly<Record<CaptureSettingName, string | null>>;

/** The projection of a hook payload, under the payload's own names. */
export type CapturePayload = Readonly<Record<string, unknown>>;

export interface CaptureEntry extends RecordedPlace {
  readonly version: typeof CAPTURE_ENTRY_VERSION | typeof RECORD_ENTRY_VERSION;
  /** Random, 32 hexadecimal digits: the lifecycle line of the event carries it. */
  readonly id: string;
  /** ISO time of the event. */
  readonly at: string;
  /** Whether the event closes its session. The name of the file says it too. */
  readonly kind: "end" | "event";
  /** `null` when the host handed over no object: no capture is possible, and the worker sets it aside. */
  readonly payload: CapturePayload | null;
  /** The working folder of the hook. */
  readonly cwd: string;
  readonly settings: CaptureSettings;
  /** The stamp of {@link sendingOf}; absent when the session set none of its names. */
  readonly sending?: string;
  /**
   * What the capture boundary said about the message as it was received.
   * Present only when hiding secrets changed the message; when true, the
   * message is not in the payload.
   */
  readonly suppressed?: boolean;
  /**
   * A session end: the size of the transcript at hand-over, absent when
   * there is none. A second firing of one end finds the same size; an end
   * whose session was resumed in between finds a larger one.
   */
  readonly transcriptBytes?: number;
  /** Version {@link RECORD_ENTRY_VERSION} alone: the record to write as it is, and all there is to capture. */
  readonly record?: ContinuityRecord;
  /** With `record`: the id of the store its brain was, absent where the vault itself was the brain. */
  readonly store?: string;
  /** With `record`, and written by an earlier state alone: whether it was judged private when it was made. The record says so itself. */
  readonly private?: boolean;
}

export interface CaptureEntryOptions {
  readonly cwd: string;
  readonly env: Environment;
  readonly now: Date;
  /**
   * Whether the capture boundary suppresses this message, as received.
   * Asked only when hiding secrets changed it: a pattern that matches the
   * hidden part would no longer see it. A caller that cannot read the
   * settings answers true, as the boundary does.
   */
  readonly suppressed: (received: string) => boolean | Promise<boolean>;
}

/** Fields the host fills: ids, paths and names, kept as they are. */
const HOST_FIELDS = [
  "hook_event_name",
  "event",
  "session_id",
  "parent_session_id",
  "root_session_id",
  "agent_id",
  "transcript_path",
  "cwd",
  "source",
  "work_id",
  "lane_id",
  "tool_name",
] as const;

/** The input fields of a `brain_feedback` call a replay reads. */
const FEEDBACK_INPUT_FIELDS = [
  "topic",
  "signal",
  "principle",
  "scope",
  "agent",
  "raw",
  "source",
  "force_confirmed",
] as const;

/** The fields of a tool's answer that say the call failed (`core/brain/tool-outcome.ts`). */
const TOOL_VERDICT_FIELDS = ["is_error", "isError", "success"] as const;

const FEEDBACK_TOOL = "brain_feedback";

/** `isBrainFeedbackToolName` of `core/brain/session-lifecycle.ts`, which this route cannot load; a test holds both equal. */
function isFeedbackTool(name: unknown): boolean {
  const tool = nonEmpty(name);
  return tool !== undefined && (tool === FEEDBACK_TOOL || tool.endsWith(`__${FEEDBACK_TOOL}`));
}

/** Whether a payload is of the event that closes a session. */
export function isSessionEnd(payload: CapturePayload | null): boolean {
  const event = nonEmpty(payload?.["hook_event_name"]) ?? nonEmpty(payload?.["event"]);
  return event === "SessionEnd";
}

/** The size of the transcript `payload` names, or `null` when there is no such file. */
function transcriptBytesOf(payload: CapturePayload): number | null {
  const path = nonEmpty(payload["transcript_path"]);
  if (path === undefined) return null;
  try {
    const file = statSync(path);
    return file.isFile() ? file.size : null;
  } catch {
    // Not there or not to be read: the size is unknown, and the end says so.
    return null;
  }
}

/** Where a payload holds the message, and the message; the precedence of the capture. */
function messageOf(
  payload: Record<string, unknown>,
): { readonly field: "prompt" | "message"; readonly text: string } | null {
  const prompt = nonEmpty(payload["prompt"]);
  if (prompt !== undefined) return { field: "prompt", text: prompt };
  const message = payload["message"];
  const text = isRecord(message) ? message["content"] : message;
  return nonEmpty(text) === undefined ? null : { field: "message", text: text as string };
}

/** `value` with the credentials of every string inside it hidden. */
function hiddenIn(value: unknown): unknown {
  if (typeof value === "string") return hideCredentials(value);
  if (Array.isArray(value)) return value.map(hiddenIn);
  if (!isRecord(value)) return value;
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, hiddenIn(item)]));
}

function picked(value: unknown, fields: ReadonlyArray<string>): unknown {
  if (!isRecord(value)) return null;
  return Object.fromEntries(
    fields.filter((name) => name in value).map((name) => [name, value[name]]),
  );
}

/** The fields of `payload` a capture reads; `message` is the message as it will be kept, `null` for none. */
function projected(
  payload: Record<string, unknown>,
  message: ReturnType<typeof messageOf>,
): CapturePayload {
  const out: Record<string, unknown> = {};
  for (const name of HOST_FIELDS) if (typeof payload[name] === "string") out[name] = payload[name];
  const depth = payload["compression_depth"];
  if (typeof depth === "number") out["compression_depth"] = depth;
  if (payload["interrupted"] === true) out["interrupted"] = true;
  if (message !== null) out[message.field] = message.text;
  if (isFeedbackTool(payload["tool_name"])) {
    if ("tool_input" in payload) {
      out["tool_input"] = hiddenIn(picked(payload["tool_input"], FEEDBACK_INPUT_FIELDS));
    }
    if ("tool_response" in payload) {
      const answer = picked(payload["tool_response"], TOOL_VERDICT_FIELDS);
      out["tool_response"] = isRecord(answer)
        ? Object.fromEntries(Object.entries(answer).filter(([, said]) => typeof said === "boolean"))
        : null;
    }
  }
  return out;
}

/** The recorded settings of the environment `env`. */
export function captureSettingsOf(env: Environment): CaptureSettings {
  return Object.fromEntries(
    CAPTURE_SETTING_NAMES.map((name) => [name, env[name] ?? null]),
  ) as Record<CaptureSettingName, string | null>;
}

/**
 * One stamp for what the environment `env` says about sending text to a
 * service, or `undefined` when it says nothing. No value can be read from it.
 */
export function sendingOf(env: Environment): string | undefined {
  const values = SENDING_NAMES.map((name) => env[name] ?? null);
  const hasKey = Boolean(env[SENDING_KEY]);
  const ranking = Object.keys(env)
    .filter((name) => name.toUpperCase().startsWith(SENDING_PREFIX) && env[name] !== undefined)
    .toSorted()
    .map((name) => [name, HOLDS_A_KEY_RE.test(name) ? Boolean(env[name]) : env[name]]);
  if (!hasKey && ranking.length === 0 && values.every((value) => value === null)) return undefined;
  return createHash("sha256")
    .update(JSON.stringify([hasKey, ranking, ...values]))
    .digest("hex");
}

/**
 * The entry of the event `payload` (already in the internal names,
 * `normalizeHookPayload`), or `null` for a dream session, which records
 * nothing.
 */
export async function captureEntryOf(
  payload: unknown,
  options: CaptureEntryOptions,
): Promise<CaptureEntry | null> {
  if (insideDreamSession(options.env)) return null;
  const record = isRecord(payload) ? payload : null;
  const received = record === null ? null : messageOf(record);
  if (beginsWithDreamSessionLine(received?.text)) return null;
  const kept = received === null ? null : { ...received, text: hideCredentials(received.text) };
  const suppressed =
    received === null || kept?.text === received.text
      ? undefined
      : await options.suppressed(received.text);
  const end = isSessionEnd(record);
  const bytes = record !== null && end ? transcriptBytesOf(record) : null;
  const sending = sendingOf(options.env);
  return {
    version: CAPTURE_ENTRY_VERSION,
    id: randomBytes(16).toString("hex"),
    at: options.now.toISOString(),
    kind: end ? "end" : "event",
    payload: record === null ? null : projected(record, suppressed === true ? null : kept),
    cwd: options.cwd,
    settings: captureSettingsOf(options.env),
    ...(sending === undefined ? {} : { sending }),
    ...(suppressed === undefined ? {} : { suppressed }),
    ...(bytes === null ? {} : { transcriptBytes: bytes }),
  };
}

/** What the text of an outbox file turned out to be. */
export type ReadCaptureEntry =
  | { readonly kind: "entry"; readonly entry: CaptureEntry & { readonly payload: CapturePayload } }
  /** Written by a later version of the product: not this worker's to judge. */
  | { readonly kind: "newer" }
  | { readonly kind: "malformed" };

const MALFORMED: ReadCaptureEntry = Object.freeze({ kind: "malformed" });
const ID_RE = /^[0-9a-f]{32}$/;

function isByteCount(value: unknown): value is number {
  return Number.isSafeInteger(value) && (value as number) >= 0;
}

/**
 * The entry of an event with what the folder of its session came to; `null`
 * where {@link captureEntryOf} gives none. `source` names this machine.
 */
export async function placedEntryOf(
  payload: unknown,
  options: CaptureEntryOptions,
  source: ConfigPathEnv,
): Promise<CaptureEntry | null> {
  const entry = await captureEntryOf(payload, options);
  if (entry === null) return null;
  const { cwd, env } = options;
  const folder = nonEmpty(entry.payload?.["cwd"]) === undefined ? cwd : entry.payload!["cwd"];
  return { ...entry, ...recordedPlaceOf(cwd, { ...source, env }, folder as string) };
}

/** A finished record, and the brain it belongs to: `vault` and `store` of its entry. */
export interface RecordEntryOptions
  extends Pick<CaptureEntryOptions, "cwd" | "env" | "now">, Pick<CaptureEntry, "vault" | "store"> {
  readonly record: ContinuityRecord;
  /** The session the record is about: its entries are captured one after another. */
  readonly session: string;
}

/**
 * The entry of a finished record: what a hook found out about a turn, whose
 * write the host would otherwise wait for. It holds the record, the settings
 * of the session and its brain, and nothing of what was said.
 */
export function recordEntryOf({
  record,
  session,
  cwd,
  env,
  now,
  vault,
  store,
}: RecordEntryOptions): CaptureEntry {
  const sending = sendingOf(env);
  return {
    version: RECORD_ENTRY_VERSION,
    id: randomBytes(16).toString("hex"),
    at: now.toISOString(),
    kind: "event",
    payload: { session_id: session },
    cwd,
    settings: captureSettingsOf(env),
    ...(sending === undefined ? {} : { sending }),
    ...(vault === undefined ? {} : { vault }),
    record,
    ...(store === undefined ? {} : { store }),
  };
}

const RECORD_ID_RE = /^ctn_\d{14}_[0-9a-f]{16}$/;

/** Whether `value` is the record of a checked answer, the one kind an entry holds. */
function isHandedRecord(value: unknown): value is ContinuityRecord {
  return (
    isRecord(value) &&
    value["kind"] === "reply_presence" &&
    typeof value["id"] === "string" &&
    RECORD_ID_RE.test(value["id"]) &&
    typeof value["createdAt"] === "string" &&
    !Number.isNaN(Date.parse(value["createdAt"])) &&
    Array.isArray(value["sourceRefs"]) &&
    isRecord(value["payload"]) &&
    typeof value["private"] === "boolean" &&
    typeof value["redacted"] === "boolean"
  );
}

/** Read the text of an outbox file. */
export function readCaptureEntry(text: string): ReadCaptureEntry {
  let stored: unknown;
  try {
    stored = JSON.parse(text);
  } catch {
    return MALFORMED;
  }
  if (!isRecord(stored)) return MALFORMED;
  const { version, id, at, kind, payload, cwd, settings, sending, suppressed, transcriptBytes } =
    stored;
  if (Number.isInteger(version) && (version as number) > RECORD_ENTRY_VERSION) {
    return { kind: "newer" };
  }
  if (version !== CAPTURE_ENTRY_VERSION && version !== RECORD_ENTRY_VERSION) return MALFORMED;
  const { record, store, private: kept } = stored;
  const handed = version === RECORD_ENTRY_VERSION;
  if (handed ? !isHandedRecord(record) : record !== undefined) return MALFORMED;
  if (handed && store !== undefined && nonEmpty(store) === undefined) return MALFORMED;
  if (handed && kept !== undefined && typeof kept !== "boolean") return MALFORMED;
  if (!isRecord(payload) || !isRecord(settings)) return MALFORMED;
  if (typeof id !== "string" || !ID_RE.test(id) || typeof cwd !== "string") return MALFORMED;
  if (typeof at !== "string" || Number.isNaN(Date.parse(at))) return MALFORMED;
  if (kind !== "end" && kind !== "event") return MALFORMED;
  if (sending !== undefined && typeof sending !== "string") return MALFORMED;
  if (suppressed !== undefined && typeof suppressed !== "boolean") return MALFORMED;
  if (transcriptBytes !== undefined && !isByteCount(transcriptBytes)) return MALFORMED;
  const place = placeIn(stored);
  if (place === null) return MALFORMED;
  const recorded: Record<string, string | null> = {};
  for (const name of CAPTURE_SETTING_NAMES) {
    // A name the list gained after the entry was written counts as not set.
    const value = settings[name] ?? null;
    if (value !== null && typeof value !== "string") return MALFORMED;
    recorded[name] = value;
  }
  return {
    kind: "entry",
    entry: {
      version,
      id,
      at,
      kind,
      payload,
      cwd,
      settings: recorded as CaptureSettings,
      ...(sending === undefined ? {} : { sending }),
      ...place,
      ...(suppressed === undefined ? {} : { suppressed }),
      ...(transcriptBytes === undefined ? {} : { transcriptBytes }),
      ...(handed ? { record: record as ContinuityRecord } : {}),
      ...(handed && store !== undefined ? { store: store as string } : {}),
      ...(handed && kept !== undefined ? { private: kept as boolean } : {}),
    },
  };
}

/**
 * The settings, the folder and the brain an event is judged by, as one
 * comparable text. The folder belongs to it: a pointer file of a project
 * names the vault of the sessions that run below it, and may name another
 * one by now.
 */
export function capturePlaceOf(at: {
  readonly settings: CaptureSettings;
  readonly sending?: string;
  readonly cwd: string;
  readonly vault?: string;
  readonly store?: string;
}): string {
  const settings = CAPTURE_SETTING_NAMES.map((name) => at.settings[name]);
  const { cwd, vault = null, store = null, sending = null } = at;
  return JSON.stringify([cwd, vault, store, sending, ...settings]);
}

/**
 * The environment a child process captures an entry in: the one of this
 * worker (`env`) with every recorded name set as recorded or removed. When
 * `sending` of the entry is not the worker's own, both searches that send
 * text are off.
 */
export function captureEnvironment(
  settings: CaptureSettings,
  env: Environment,
  platform: string,
  sending?: string,
): Record<string, string> {
  // Names differ only in case on Windows (`Path`), and a copy of the
  // environment is a plain object that would hold both spellings.
  const spelled = (name: string): string => (platform === "win32" ? name.toUpperCase() : name);
  const recorded = new Set<string>(CAPTURE_SETTING_NAMES);
  const out: Record<string, string> = {};
  for (const [name, value] of Object.entries(env)) {
    if (value !== undefined && !recorded.has(spelled(name))) out[name] = value;
  }
  for (const name of CAPTURE_SETTING_NAMES) {
    const value = settings[name];
    if (value !== null) out[name] = value;
  }
  if (sending !== sendingOf(env)) {
    for (const name of SENDING_SWITCHES) {
      // Another spelling of the name would be read instead on Windows.
      for (const held of Object.keys(out)) if (spelled(held) === name) delete out[held];
      out[name] = "false";
    }
  }
  return out;
}
