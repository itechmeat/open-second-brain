/**
 * The mandatory freeze check of storage (design Decision 2 of the change
 * `decouple-storage-and-diagnostics`, "Mandatory write gate"): the marker
 * `frozen.json`, its read, its cache and the refusal every content write
 * meets. Storage owns this enforcement, so a direct write through a
 * storage gate is refused without importing policy or migration. The
 * policy face of the freeze, `core/brain/freeze-marker.ts`, takes these
 * names from here and adds the writer's helpers.
 *
 * Above the door the marker is resolved through the settling lookup of
 * `state/machine-state.ts` (`machineStateLocation`) before `frozen.json`
 * is read, so a pending bare-vault, all-store or backup copy of the
 * marker is settled first and still blocks the write. A check that runs
 * from inside a store append resolves without settling instead
 * ({@link readFreezeMarkerPeeked}), so the lookup moves no file while a
 * migration or device switch may be in flight; it still refuses when such
 * a pending copy of the marker exists, without moving it.
 *
 * ## An unreadable marker is a freeze
 *
 * A marker that is PRESENT and does not parse carries no ambiguity of
 * intent: somebody put a file called `frozen.json` in the state
 * directory, and the only reading under which a parse error should
 * reopen the vault is one where a truncated sync is allowed to cancel an
 * operator's stop. So a marker that cannot be read freezes, and the
 * refusal names {@link FREEZE_MARKER_UNREADABLE_REASON} rather than
 * inventing a reason it did not read.
 *
 * The same holds for a marker nobody can look at (a folder this account
 * may not enter, a failing disk): only a look that proves nothing is there
 * reads as absent. That refusal names the place to make readable, since a
 * brain that was never frozen meets it too and has no freeze to lift. A link
 * at the marker's place that leads nowhere (a loop, a target that is gone)
 * stops writes as well, and there `unfreeze` is the way out: it removes the
 * link. A link whose target cannot be examined for another reason may lead to
 * a real freeze, so it is a place to make readable like any other.
 *
 * ## The two lanes
 *
 * The freeze cannot cover literally every write, because the events that
 * record the freeze - `freeze`, `unfreeze`, `write-refused` - are
 * themselves writes into `Brain/log/`. {@link WRITE_LANE} names that
 * split once: `content` is everything the freeze holds, `audit` is the
 * log appender and the freeze's own marker writer.
 */

import { lstatSync, readFileSync, statSync } from "node:fs";
import { isAbsolute, join, relative, resolve } from "node:path";

import { stampOfStats, stampVouches, type FileStamp } from "../fs/index.ts";
import {
  DEGRADATION_CODE,
  degradationNotice,
  formatDegradationNotice,
  type DegradationNotice,
} from "../integrity/index.ts";
import { BRAIN_INTERNAL_STATE_REL } from "../brain/path-constants.ts";
import {
  machineStatePathIn,
  pendingStateSources,
  pendingStoreStateSources,
  rememberedStateLocation,
} from "../state/machine-state.ts";

/** Marker schema version. Bumped only on an incompatible field change. */
export const FREEZE_MARKER_SCHEMA_VERSION = 1;

/** Marker filename inside `Brain/.state/`. */
export const FROZEN_MARKER_FILE = "frozen.json";

/** Site name carried by every notice this module emits. */
const SITE = "brain.freeze";

/**
 * The one command that ends a freeze, spelled once.
 *
 * Every refusal carries it - the thrown error, the MCP refusal payload,
 * the doctor finding - because a stop with no named way out is a dead end
 * for whoever hits it, including the operator who set it.
 */
export const FREEZE_NEXT_COMMAND = "o2b brain unfreeze";

/** The command that names the place to make readable, when the marker cannot be examined. */
const EXAMINE_NEXT_COMMAND = "o2b brain doctor";

/**
 * The reason reported when the marker is present and could not be read.
 * See the module docblock for why that is a freeze and not an absence.
 */
export const FREEZE_MARKER_UNREADABLE_REASON = "marker-unreadable";

/**
 * Which half of the write surface a caller belongs to.
 *
 * `content` is everything the freeze exists to hold: notes, preferences,
 * signals, state, snapshots - every byte an agent or a pass produces.
 * `audit` is the record of what happened, which has to keep working while
 * the vault is frozen or the freeze erases its own evidence.
 */
export const WRITE_LANE = Object.freeze({
  content: "content",
  audit: "audit",
} as const);

export type WriteLane = (typeof WRITE_LANE)[keyof typeof WRITE_LANE];

/**
 * The store writes of the audit lane, by stream and kind: the one shared
 * list the vault-side lane and the store door both derive from. On the
 * vault side the audit lane is requested by the Brain log appender
 * (`log-event` records in the `log` stream) and the attestation writer
 * (`attestation` records in `events`); on a store-only machine those
 * same writes reach the store door, whose freeze check exempts this list
 * (beside the view records of {@link VIEW_LOG_STORE_WRITES} and the
 * migration `settings` stream, which the legacy appender never froze
 * either). The freeze marker writer and the key
 * generator write no store record, and the migration snapshot reaches
 * the store only through the log appender, so no other pair belongs
 * here.
 */
export const AUDIT_LANE_STORE_WRITES: ReadonlyArray<{
  readonly stream: string;
  readonly kind: string;
}> = Object.freeze([
  Object.freeze({ stream: "log", kind: "log-event" }),
  Object.freeze({ stream: "events", kind: "attestation" }),
]);

/** Whether one store record belongs to the audit lane ({@link AUDIT_LANE_STORE_WRITES}). */
export function isAuditLaneStoreWrite(stream: string, kind: string): boolean {
  return AUDIT_LANE_STORE_WRITES.some((w) => w.stream === stream && w.kind === kind);
}

/**
 * The view records of the `log` stream, by stream and kind: the view
 * writer (`core/view/view-records.ts`) appends renders, passes and
 * replaced-page records there and has no freeze check of its own. Before
 * the store door existed the store appender froze nothing, so these were
 * written while frozen; the door keeps that, exempting exactly this list
 * beside {@link AUDIT_LANE_STORE_WRITES}. The kinds are the view's
 * constants (`core/view/constants.ts`), spelled here because storage does
 * not import the view; a test holds the two spellings equal.
 */
export const VIEW_LOG_STORE_WRITES: ReadonlyArray<{
  readonly stream: string;
  readonly kind: string;
}> = Object.freeze([
  Object.freeze({ stream: "log", kind: "view-render" }),
  Object.freeze({ stream: "log", kind: "view-pass" }),
  Object.freeze({ stream: "log", kind: "view-replaced" }),
]);

/** Whether one store record is a view record of the `log` stream ({@link VIEW_LOG_STORE_WRITES}). */
export function isViewLogStoreWrite(stream: string, kind: string): boolean {
  return VIEW_LOG_STORE_WRITES.some((w) => w.stream === stream && w.kind === kind);
}

/**
 * The durable freeze record. Like the identity marker it carries nothing
 * machine-local except `device_id`, which names the device that SET the
 * freeze rather than a path - so the file is byte-identical on every peer
 * and means the same thing on each of them.
 */
export interface FreezeMarker {
  readonly schema: number;
  /** When the freeze was set, ISO-8601 UTC. */
  readonly frozen_at: string;
  /** Agent identity that set it, as `resolveAgentName` reports it. */
  readonly by: string;
  /** Device that set it, or the empty string when unresolvable. */
  readonly device_id: string;
  /** Operator-supplied reason, or the empty string when none was given. */
  readonly reason: string;
}

/**
 * The freeze marker below a machine-state root already resolved. Only its
 * folder has to lie in the root: a link at the marker's own place is a marker
 * like any other, read as one and removed as one, never written through.
 */
export function markerPathIn(root: string): string {
  return join(machineStatePathIn(root, BRAIN_INTERNAL_STATE_REL), FROZEN_MARKER_FILE);
}

/**
 * A write was attempted against a frozen vault.
 *
 * Carries the marker's fields beside the structured notice so a caller -
 * the MCP boundary, a CLI verb, an internal writer - reports the evidence
 * rather than re-parsing the message. The shape mirrors
 * `VaultIdentityMismatchError`, which is the other refusal this guard can
 * raise, so both are handled the same way at a call site.
 */
export class VaultFrozenError extends Error {
  readonly notice: DegradationNotice;
  readonly frozen_at: string;
  readonly by: string;
  readonly reason: string;
  readonly next_command: string;

  constructor(notice: DegradationNotice, marker: FreezeMarker, options?: ErrorOptions) {
    super(formatDegradationNotice(notice), options);
    this.name = "VaultFrozenError";
    this.notice = notice;
    this.frozen_at = marker.frozen_at;
    this.by = marker.by;
    this.reason = marker.reason;
    // Unfreezing cannot remove a marker behind a place this account may not enter.
    this.next_command =
      freezeMarkerUnexamined(marker) && !freezeMarkerBrokenLink(marker)
        ? EXAMINE_NEXT_COMMAND
        : FREEZE_NEXT_COMMAND;
  }
}

/** The marker every present-but-unparseable file collapses to. */
const UNREADABLE_MARKER: FreezeMarker = Object.freeze({
  schema: FREEZE_MARKER_SCHEMA_VERSION,
  frozen_at: "",
  by: "",
  device_id: "",
  reason: FREEZE_MARKER_UNREADABLE_REASON,
});

/**
 * Stamp of the marker the last read parsed, per marker path.
 *
 * The check sits in front of every content write - the same
 * append-heavy loops `vault-identity.ts` measures - so the steady-state
 * cost has to be one syscall rather than an open-read-parse. The marker
 * is written through `atomicWriteFileSync` (temp file plus rename), but
 * a same-size rewrite in place inside one tick of the volume's clock
 * keeps inode, size and times, so the stamp vouches for the parsed bytes
 * only once it has settled (`fs-stamp.ts`). Whether the vault is frozen
 * never comes from the cache: an absent file is seen by the stat itself.
 */
interface MarkerStamp {
  readonly stamp: FileStamp;
  readonly marker: FreezeMarker;
}
const MARKER_STAMPS = new Map<string, MarkerStamp>();

/**
 * Marker path per device-local state root, so its containment is checked
 * once. Which root a vault's state lives in is never kept here: it changes
 * while a process runs (`machine-state.ts` `rememberedStateLocation`).
 */
const MARKER_PATHS = new Map<string, string>();

/**
 * How many times the marker's BYTES have been read and parsed, process
 * wide.
 *
 * Exported for the cache test, which is the only place the hot-path claim
 * in the docblock above is actually measured. A counter rather than a
 * spy: the alternative is monkey-patching `node:fs` in a test, which
 * pins the implementation instead of the property.
 */
let reloadCount = 0;

export function freezeMarkerReloadCount(): number {
  return reloadCount;
}

/**
 * Drop every cached marker. Exported for tests, which run many vaults in
 * one process; production code has no reason to call it.
 */
export function resetFreezeMarkerCache(): void {
  MARKER_STAMPS.clear();
  MARKER_PATHS.clear();
}

/** Errors of a look that prove no marker is at the path. */
const ABSENT_CODES: ReadonlySet<string> = new Set(["ENOENT", "ENOTDIR", "ENAMETOOLONG"]);

/** How the reason of a marker that is a link leading nowhere begins. */
const BROKEN_LINK_REASON = `${FREEZE_MARKER_UNREADABLE_REASON} (broken link, `;

const codeOf = (err: unknown): string => (err as NodeJS.ErrnoException | null)?.code ?? "unknown";

/** Whether a look that failed with `err` proves that no marker is there. */
export function provesNoMarker(err: unknown): boolean {
  return ABSENT_CODES.has(codeOf(err));
}

/** The marker a failed look stands for: none when the failure proves absence, else a freeze. */
function markerOfFailedLook(err: unknown): FreezeMarker | null {
  if (provesNoMarker(err)) return null;
  const code = codeOf(err);
  return Object.freeze({
    ...UNREADABLE_MARKER,
    reason: `${FREEZE_MARKER_UNREADABLE_REASON} (${code})`,
  });
}

/**
 * Whether anything stands, or may stand, at `path`, the place of a marker:
 * false only when the look proves nothing is there. A link counts, whatever
 * it leads to.
 */
export function freezeMarkerMayStandAt(path: string): boolean {
  try {
    return lstatSync(path, { throwIfNoEntry: false }) !== undefined;
  } catch (err) {
    return !ABSENT_CODES.has(codeOf(err));
  }
}

/**
 * Whether `marker` stands for a place that could not be looked at, so that
 * nobody knows whether the brain is frozen. A marker that was read always
 * has a time.
 */
export function freezeMarkerUnexamined(marker: FreezeMarker): boolean {
  return (
    marker.frozen_at === "" && marker.reason.startsWith(`${FREEZE_MARKER_UNREADABLE_REASON} (`)
  );
}

/**
 * Whether an unexamined `marker` is a link at the marker's own place that
 * leads nowhere, which `unfreeze` removes.
 */
export function freezeMarkerBrokenLink(marker: FreezeMarker): boolean {
  return marker.frozen_at === "" && marker.reason.startsWith(BROKEN_LINK_REASON);
}

/** What makes writing go on past a marker that cannot be examined, worded once. */
export function unexaminedMarkerRemedy(marker: FreezeMarker): string {
  return freezeMarkerBrokenLink(marker)
    ? `It is a link that leads nowhere: \`${FREEZE_NEXT_COMMAND}\` removes the link, and writing goes on`
    : "Make its folder and every folder above it readable for this account (for a link, those " +
        "of its target too), and writing goes on " +
        `unless the vault is frozen; then \`${FREEZE_NEXT_COMMAND}\` lifts it`;
}

/** Parse the marker's bytes, or report the unreadable collapse. */
function parseMarker(path: string): FreezeMarker {
  reloadCount += 1;
  let parsed: Partial<FreezeMarker>;
  try {
    parsed = JSON.parse(readFileSync(path, "utf8")) as Partial<FreezeMarker>;
  } catch {
    return UNREADABLE_MARKER;
  }
  if (parsed === null || typeof parsed !== "object") return UNREADABLE_MARKER;
  // `frozen_at` is the one field a freeze cannot be reconstructed without:
  // a refusal that cannot say WHEN the vault was stopped is not a record,
  // it is a wall. Its absence therefore reads as unreadable rather than as
  // a freeze with an empty timestamp.
  if (typeof parsed.frozen_at !== "string" || parsed.frozen_at === "") return UNREADABLE_MARKER;
  return Object.freeze({
    schema: typeof parsed.schema === "number" ? parsed.schema : FREEZE_MARKER_SCHEMA_VERSION,
    frozen_at: parsed.frozen_at,
    by: typeof parsed.by === "string" ? parsed.by : "",
    device_id: typeof parsed.device_id === "string" ? parsed.device_id : "",
    reason: typeof parsed.reason === "string" ? parsed.reason : "",
  });
}

/** The marker at `path`, or `null` when no file is there; parsed bytes are kept by stamp. */
function markerAt(path: string): FreezeMarker | null {
  // `throwIfNoEntry: false` for the same reason `currentVaultId` uses it:
  // an absent marker is the steady state, and the throwing form built and
  // discarded one Error, with its stack, per guarded write. The `catch`
  // stays because the option suppresses ENOENT only: every other stat
  // failure (EACCES) is a freeze nobody can read, not an absence. The look
  // does not follow a link, or one whose target is gone would read as absent.
  // Taken before the stat, so it is no later than the read of the bytes.
  const readAtMs = Date.now();
  let stat;
  try {
    // bigint: the inode compared below is exact on Windows too (NTFS ids
    // exceed 2^53; `fs-identity.ts`).
    stat = lstatSync(path, { bigint: true, throwIfNoEntry: false });
  } catch (err) {
    MARKER_STAMPS.delete(path);
    return markerOfFailedLook(err);
  }
  if (stat?.isSymbolicLink() === true) {
    try {
      stat = statSync(path, { bigint: true });
    } catch (err) {
      MARKER_STAMPS.delete(path);
      const code = codeOf(err);
      // Behind any other failure a real freeze may stand.
      if (code !== "ELOOP" && !ABSENT_CODES.has(code)) return markerOfFailedLook(err);
      return Object.freeze({ ...UNREADABLE_MARKER, reason: `${BROKEN_LINK_REASON}${code})` });
    }
  }
  if (stat === undefined) {
    MARKER_STAMPS.delete(path);
    return null;
  }
  const cached = MARKER_STAMPS.get(path);
  if (cached !== undefined && stampVouches(cached.stamp, stat)) {
    return cached.marker;
  }
  const marker = parseMarker(path);
  MARKER_STAMPS.set(path, { stamp: stampOfStats(stat, readAtMs), marker });
  return marker;
}

/**
 * The freeze marker for `vault`, or `null` when the vault is not frozen. A
 * present marker that does not parse returns {@link UNREADABLE_MARKER},
 * that is, a freeze, never `null`. Settled: a pending bare-vault, all-store
 * or backup copy of the marker is adopted or restored first, so it still
 * blocks the write. The settling lookup can move files, which the write
 * above the door already does on its way in.
 */
export function readFreezeMarker(vault: string): FreezeMarker | null {
  const location = rememberedStateLocation(resolve(vault));
  let path = MARKER_PATHS.get(location.root);
  if (path === undefined) {
    path = markerPathIn(location.root);
    if (location.relocated) MARKER_PATHS.set(location.root, path);
  }
  return markerAt(path);
}

/** The freeze marker below a machine-state root the caller names, whatever the configuration names. */
export function readFreezeMarkerIn(root: string): FreezeMarker | null {
  return markerAt(markerPathIn(root));
}

/**
 * The freeze marker for `vault`, resolved without settling it: no folder
 * is adopted, seeded or restored and no file moves. For a check that runs
 * from inside a store append, where moving machine state mid-write could
 * race the migration or device switch in flight. It still sees what the
 * settling read would bring in: a marker at the resolved root, or else a
 * marker at any source the settling lookup would adopt, seed or restore
 * into that root right now (`machine-state.ts` `pendingStateSources`), so
 * it refuses wherever the settling read refuses, without moving the copy.
 */
export function readFreezeMarkerPeeked(vault: string): FreezeMarker | null {
  const root = resolve(vault);
  return peekedMarker(() => pendingStateSources(root));
}

/**
 * {@link readFreezeMarkerPeeked} of the store whose device state directory
 * is `storeStateDir`: the marker in that store's own device-local state,
 * or in a source the settling lookup would move there, whichever store the
 * configuration names. For the admission of an append, which must judge
 * the store it writes.
 */
export function readStoreFreezeMarkerPeeked(
  storeStateDir: string,
  storeId: string,
): FreezeMarker | null {
  const dir = resolve(storeStateDir);
  return peekedMarker(() => pendingStoreStateSources(dir, storeId));
}

/**
 * The peeked marker of the location `pending` names: the marker at that
 * location, or else at the first pending source holding a copy of it.
 * The sources are looked up on every read, never skipped because an
 * earlier read found none: a source another process creates later (the
 * folder of all stores) still refuses, as it would on a first read. Only
 * the parsed marker is cached, by its file stamp.
 */
function peekedMarker(pending: () => ReturnType<typeof pendingStateSources>): FreezeMarker | null {
  const { location, sources } = pending();
  const target = markerPathIn(location.root);
  const marker = markerAt(target);
  if (marker !== null) return marker;
  for (const source of sources) {
    const rel = relative(source.to, target);
    if (rel === "" || rel.startsWith("..") || isAbsolute(rel)) continue;
    const copy = markerAt(join(source.from, rel));
    // Settling moves no link, so one that leads nowhere never becomes the
    // marker, and `unfreeze` would not find it.
    if (copy !== null && !freezeMarkerBrokenLink(copy)) return copy;
  }
  return null;
}

/** The `vault-frozen` notice for `marker`, worded once. */
export function vaultFrozenNotice(vault: string, marker: FreezeMarker): DegradationNotice {
  const why = marker.reason === "" ? "no reason given" : marker.reason;
  if (freezeMarkerUnexamined(marker)) {
    return degradationNotice({
      code: DEGRADATION_CODE.vaultFrozen,
      site: SITE,
      path: resolve(vault),
      detail:
        `refusing to write: the freeze marker ${BRAIN_INTERNAL_STATE_REL}/${FROZEN_MARKER_FILE} ` +
        `cannot be examined (${why}), so this vault counts as frozen. ` +
        `${unexaminedMarkerRemedy(marker)}. \`${EXAMINE_NEXT_COMMAND}\` names the place`,
    });
  }
  return degradationNotice({
    code: DEGRADATION_CODE.vaultFrozen,
    site: SITE,
    path: resolve(vault),
    detail:
      `refusing to write: this vault was frozen at ${marker.frozen_at} by ` +
      `${marker.by === "" ? "an unnamed agent" : marker.by} (${why}). ` +
      `Run \`${FREEZE_NEXT_COMMAND}\` to lift it`,
  });
}

/**
 * Assert that the content lane may write to `vault`.
 *
 * Throws {@link VaultFrozenError} while the marker is present, including
 * when it is present and unreadable. Returns silently otherwise; it never
 * writes, creates, or repairs anything.
 */
export function assertVaultNotFrozen(vault: string): void {
  const marker = readFreezeMarker(vault);
  if (marker === null) return;
  throw new VaultFrozenError(vaultFrozenNotice(vault, marker), marker);
}

/**
 * {@link assertVaultNotFrozen} through the peeked resolution: refuses
 * while the marker is present at the resolved root or at a source the
 * settling lookup would move into it, and moves no file. For checks that
 * run inside a store append.
 */
export function assertVaultNotFrozenPeeked(vault: string): void {
  const marker = readFreezeMarkerPeeked(vault);
  if (marker === null) return;
  throw new VaultFrozenError(vaultFrozenNotice(vault, marker), marker);
}
