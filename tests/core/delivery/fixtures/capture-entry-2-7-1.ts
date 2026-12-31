/**
 * How release 2.7.1 reads the text of an outbox file: `readCaptureEntry` of
 * its `src/core/delivery/capture-entry.ts` with what it needs, copied as it
 * was. It never follows the product: it stands for the version an outbox may
 * meet after a return to it.
 */

const VERSION = 1;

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

const SETTING_NAMES: ReadonlyArray<string> = Object.values(SETTING_GROUPS).flat();

interface Project {
  readonly folder: string;
  readonly via: "named" | "linked" | "repository";
  readonly name?: string;
}

interface Place {
  readonly vault?: string;
  readonly project?: Project;
}

export type ReadIn271 =
  | { readonly kind: "entry"; readonly entry: Readonly<Record<string, unknown>> }
  | { readonly kind: "newer" }
  | { readonly kind: "malformed" };

const MALFORMED: ReadIn271 = Object.freeze({ kind: "malformed" });
const ID_RE = /^[0-9a-f]{32}$/;

function isByteCount(value: unknown): value is number {
  return Number.isSafeInteger(value) && (value as number) >= 0;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function nonEmpty(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() !== "" ? value.trim() : undefined;
}

/** The recorded place in `stored`, or `null` when it is not one. */
function placeIn({ vault, project }: Record<string, unknown>): Place | null {
  if (vault !== undefined && nonEmpty(vault) === undefined) return null;
  const place = vault === undefined ? {} : { vault: vault as string };
  if (project === undefined) return place;
  const known = recordedProjectIn(project);
  return known === null ? null : { ...place, project: known };
}

/** `value` as a recorded project, or `null` when it is not one. */
function recordedProjectIn(value: unknown): Project | null {
  if (!isRecord(value)) return null;
  const { folder, via, name } = value;
  if (nonEmpty(folder) === undefined) return null;
  if (via !== "named" && via !== "linked" && via !== "repository") return null;
  if (name !== undefined && typeof name !== "string") return null;
  return { folder: folder as string, via, ...(name === undefined ? {} : { name }) };
}

/** What a worker of 2.7.1 takes the text of an outbox file for. */
export function readCaptureEntryOf271(text: string): ReadIn271 {
  let stored: unknown;
  try {
    stored = JSON.parse(text);
  } catch {
    return MALFORMED;
  }
  if (!isRecord(stored)) return MALFORMED;
  const { version, id, at, kind, payload, cwd, settings, sending, suppressed, transcriptBytes } =
    stored;
  if (Number.isInteger(version) && (version as number) > VERSION) {
    return { kind: "newer" };
  }
  if (version !== VERSION || !isRecord(payload) || !isRecord(settings)) {
    return MALFORMED;
  }
  if (typeof id !== "string" || !ID_RE.test(id) || typeof cwd !== "string") return MALFORMED;
  if (typeof at !== "string" || Number.isNaN(Date.parse(at))) return MALFORMED;
  if (kind !== "end" && kind !== "event") return MALFORMED;
  if (sending !== undefined && typeof sending !== "string") return MALFORMED;
  if (suppressed !== undefined && typeof suppressed !== "boolean") return MALFORMED;
  if (transcriptBytes !== undefined && !isByteCount(transcriptBytes)) return MALFORMED;
  const place = placeIn(stored);
  if (place === null) return MALFORMED;
  const recorded: Record<string, string | null> = {};
  for (const name of SETTING_NAMES) {
    // A name the list gained after the entry was written counts as not set.
    const value = settings[name] ?? null;
    if (value !== null && typeof value !== "string") return MALFORMED;
    recorded[name] = value;
  }
  return {
    kind: "entry",
    entry: {
      version: VERSION,
      id,
      at,
      kind,
      payload,
      cwd,
      settings: recorded,
      ...(sending === undefined ? {} : { sending }),
      ...place,
      ...(suppressed === undefined ? {} : { suppressed }),
      ...(transcriptBytes === undefined ? {} : { transcriptBytes }),
    },
  };
}
