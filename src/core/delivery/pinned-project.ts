/**
 * The pinned note of the current task (change lighter-faster-context, design
 * D14): read, written, appended to, cleared or batch-edited by the
 * `brain_pinned_context` tool, and extended by the audit after a compaction.
 *
 * A note belongs to the project of the caller's working folder and to that
 * project's origin (`noteOwnerOf`), never to a value the caller passes, so
 * no session of another project reads it. It ends by itself: every write
 * sets an end date, which the reader judges by its own clock. An ended note
 * is still read by the tool and delivered to no session. A note written while
 * one of higher authority is in force waits until that one ends
 * (`noteInForce`), and the answer to its writer says so. A clear removes what
 * was there and keeps no later note out, whoever cleared.
 *
 * It lives in the brain store only (`store/fold-pinned.ts`): every
 * commit is one `pinned-project-set` or `pinned-project-clear` record with
 * the authority of the process's origin. A write is refused, with its reason
 * and before anything is written, where the folder belongs to no project,
 * where the project's remote is no certain address, and on a machine that is
 * not on the store. The shared note of an earlier version
 * (`store/read/pinned.ts`) is neither read nor written here.
 *
 * Every mutation reads the current text and writes the whole new one, and
 * several agents share a note. Each therefore runs under one device-local
 * lock and reads the text inside it. The lock waits rather than refusing: a
 * write is short, and a refusal would hand the agent a retry for what is
 * only ordinary contention.
 *
 * Below local reach (change `lane-reach-residuals`, design R1) the register
 * of a note is the one in `shared`, even when the machine holds `private`:
 * a read answers and names that one, a write goes there (one carrying a
 * private region is refused before anything is written), and every writing
 * form is refused with the fixed answer of the lane rule, before it reads
 * anything, while the `private` register of the note holds a record. At
 * local reach a machine holding `private` reads both registers (`noteOver`):
 * among notes of one authority the one in `private` goes first, so a remote
 * write is not lost to a local reader once that one has ended, and the note
 * of the owner holds in whichever of the two it stands.
 */

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { brainPinnedPath } from "../brain/paths.ts";
import { noteOwnerOf } from "../brain/record-origin.ts";
import { acquireLockSyncWithRetry } from "../brain/sync-lockfile.ts";
import { assertVaultIdentityForWrite } from "../brain/vault-identity.ts";
import { callerLinkConfigPaths, readDeviceId, resolveDeviceId } from "../config.ts";
import { withConfigFile } from "../paths/index.ts";
import { privateRegionTexts, sanitiseTextField } from "../redactor.ts";
import { processDirsEnv } from "../runtime/platform-dirs.ts";
import type { StoreInspection, StorePartition } from "../store-engine/index.ts";
import { privateWithheld } from "../store/caller-reach.ts";
import { DAY_MS, type Authority } from "../store/constants.ts";
import { pinnedProjectRecord } from "../store/dual-write-records.ts";
import { authorityFromOrigin } from "../store/dual-write.ts";
import { authorityRank } from "../store/fold.ts";
import {
  type NoteInForce,
  type PinnedProjectKey,
  type ProjectNotes,
} from "../store/fold-pinned.ts";
import {
  KEEP_PRIVATE_PART,
  LaneEntryWithheldError,
  assertKeepsPrivateParts,
} from "../store/lane-reach-guard.ts";
import { textCarriesPrivateRegion } from "../store/private-region.ts";
import {
  configuredStore,
  lookAtConfiguredStore,
  readEntitiesOf,
} from "../store/read/store-entities.ts";
import { pinnedTextIsPrivate } from "../store/reference-privacy.ts";
import { isStoreOnly } from "../store/store-only.ts";
import { storesStateDir } from "../store/store-paths.ts";
import { storeWrite } from "../store/store-write.ts";

export const MAX_PINNED_CONTEXT_LEN = 20_000;

/** How long a note lasts when its writer names no number of days. */
export const PINNED_DEFAULT_DAYS = 14;
export const PINNED_MIN_DAYS = 1;
export const PINNED_MAX_DAYS = 90;

/** What a refusal names on a machine that still keeps its brain in files. */
const STORE_MOVE_COMMAND = "o2b brain migrate-store";

/** Who reads or writes a note, and from where. */
export interface PinnedCaller {
  readonly vault: string | null;
  /** The caller's working folder, whose project the note is; `null` when it is not known. */
  readonly workspaceDir: string | null;
  /**
   * The machine config that names the brain; without one, that of the
   * running operation or the process, as for every operation here.
   */
  readonly configPath?: string | null | undefined;
  /** Set for a caller that never writes with the owner's authority, whatever process it runs in. */
  readonly agentOnly?: boolean;
}

/** The authority of a write of `caller`. */
const writerOf = (caller: PinnedCaller): Authority =>
  caller.agentOnly === true ? "agent" : authorityFromOrigin();

/** The line a session gets instead of a note that ended. */
const endedLine = (project: string, expiresAt: string): string =>
  `The pinned note of ${project} ended on ${expiresAt.slice(0, 10)}. ` +
  "`brain_pinned_context` still reads it.";

/** What a session gets before the note, or instead of one, when the read may have missed a newer text. */
const INCOMPLETE_LINE = "(A newer note may exist: a part of the brain store cannot be read now.)";

/** A register that holds no text for this caller. */
const emptyNote = (path: string, project?: string): PinnedContext => ({
  path,
  present: false,
  content: "",
  delivered: "",
  ...(project === undefined ? {} : { project }),
});

/** `note` as the read `missed` a record that may belong to it, or as it is. */
const withGaps = (note: PinnedContext, missed: boolean): PinnedContext =>
  missed
    ? {
        ...note,
        incomplete: true,
        delivered: [INCOMPLETE_LINE, note.delivered].filter((part) => part !== "").join("\n\n"),
      }
    : note;

export interface PinnedWriteOptions {
  /** After how many days the note ends, {@link PINNED_DEFAULT_DAYS} when absent. */
  readonly expiresInDays?: unknown;
}

export interface PinnedContext {
  /** The name of the register the note lives in; no file path. */
  readonly path: string;
  readonly present: boolean;
  readonly content: string;
  /** The project the note belongs to, where the caller's folder has a certain one. */
  readonly project?: string;
  /** When the note ends or ended (ISO 8601), while there is a text. */
  readonly expiresAt?: string;
  /** Whether it has ended by this machine's clock, while there is a text. */
  readonly ended?: boolean;
  /**
   * What of it goes to a session by itself: the text of a current note, one
   * line for one that ended, "" for none, after a line of its own when the
   * read is {@link incomplete}. The tool alone answers with {@link content}.
   */
  readonly delivered: string;
  /** Set by a read while the note of an earlier version still holds a text here. */
  readonly olderNote?: true;
  /** The read this note comes from may have missed a newer text. */
  readonly incomplete?: true;
  /**
   * Set by a write that is kept and does not take effect, because a note of
   * higher authority is in force: when that one ends.
   */
  readonly outrankedUntil?: string;
  /** Set by an append to a text that had ended and was left out: when that one ended. */
  readonly leftOutEnded?: string;
}

/** Whose note the caller's folder names, or why there is none. */
type Owner =
  | { readonly key: PinnedProjectKey }
  | { readonly refused: "no_project" | "ambiguous_project" | "not_on_store" };

/**
 * Whose note a caller reads and writes. `write` lets a machine that has no
 * device id yet get one, as the write itself would: the origin of a
 * repository without a remote names the device.
 */
function ownerOf(caller: PinnedCaller, write: boolean): Owner {
  const { vault, workspaceDir } = caller;
  // No vault means store-only too (design D14 of the brain store).
  if (vault !== null && !isStoreOnly({ vault })) return { refused: "not_on_store" };
  const owner = noteOwnerOf(
    workspaceDir,
    vault,
    callerLinkConfigPaths(),
    (write ? resolveDeviceId() : readDeviceId()) ?? "",
  );
  if (owner === null) return { refused: "no_project" };
  return owner.certain ? { key: owner.key } : { refused: "ambiguous_project" };
}

const FOLDER_UNKNOWN =
  "a pinned note belongs to the project a session works in, and this connection does not say in " +
  "which folder that is, so nothing was written. Pin it from a session on this machine, or with " +
  "`o2b tool-call brain_pinned_context` in the project's folder";

const REFUSED: Readonly<Record<"no_project" | "ambiguous_project" | "not_on_store", string>> =
  Object.freeze({
    no_project:
      "a pinned note belongs to a project, and this folder belongs to no project, so nothing was " +
      "written. Work from the folder of the project's repository, or link this folder with " +
      "`o2b brain project link .`",
    ambiguous_project:
      "the git remote of this project is no certain address (its host is missing, its port is no " +
      "number, or its path holds a dot segment, a query or a fragment), so the note could be " +
      "another repository's and nothing was written. Correct the remote's URL, or link this " +
      "folder with `o2b brain project link .`",
    not_on_store:
      "this machine does not keep its brain in the store yet, and a pinned note is kept there " +
      `only, so nothing was written. Move this machine with \`${STORE_MOVE_COMMAND}\``,
  });

const INCOMPLETE =
  "a record of the brain store that may belong to this note cannot be read on this machine now, " +
  "so this could drop a newer text and nothing was written. Wait and try again once the files of " +
  "the store can be read (`o2b brain doctor` names them). A write of a whole text goes through, and " +
  "is meant only for a note that is to replace the old one; a note the owner pinned in the part " +
  "not read stays in force over an agent's";

/** The note's owner, or the refusal of a write without one. */
function writableOwner(caller: PinnedCaller): PinnedProjectKey {
  const owner = ownerOf(caller, true);
  if ("key" in owner) return owner.key;
  throw new PinnedBatchError(
    owner.refused,
    -1,
    owner.refused === "no_project" && caller.workspaceDir === null
      ? FOLDER_UNKNOWN
      : REFUSED[owner.refused],
  );
}

/**
 * Prefix of the name reported for a note: `store:<partition>/pinned/<project>`,
 * the register the text lives in. It is a name, not a file path.
 */
const PINNED_STORE_NAME_PREFIX = "store:";

/**
 * The partition whose register this machine writes and reads first:
 * `private` when it holds that partition (FORMAT.md, "Pinned context"),
 * and `shared` otherwise and below local reach.
 */
function ownPartition(store: StoreInspection | null): StorePartition {
  if (privateWithheld()) return "shared";
  return store !== null && store.partitions.has("private") ? "private" : "shared";
}

const registerName = (partition: StorePartition, project?: string): string =>
  `${PINNED_STORE_NAME_PREFIX}${partition}/pinned${project === undefined ? "" : `/${project}`}`;

/**
 * Whether the shared note of an earlier version still holds a text this
 * caller may ask for: in a partition of the store it may read, or in
 * `Brain/pinned.md` on a machine that is not on the store. Judged here and
 * not by the reader of that note (`store/read/pinned.ts`), which nothing
 * but the command that shows it loads.
 */
function olderNoteHeld(vault: string | null): boolean {
  if (vault !== null && !isStoreOnly({ vault })) {
    const file = brainPinnedPath(vault);
    try {
      return existsSync(file) && readFileSync(file, "utf8").trim() !== "";
    } catch {
      // A file that cannot be read may hold a note; the command it is shown with says why.
      return true;
    }
  }
  const store = configuredStore();
  if (store === null) return false;
  const withheld = privateWithheld();
  return [...readEntitiesOf(store).pinned].some(
    ([partition, fold]) =>
      !(withheld && partition === "private") && (fold.content ?? "").trim() !== "",
  );
}

/** The pinned note of the caller's project; one of no certain project has none. */
export function readPinnedContext(caller: PinnedCaller): PinnedContext {
  return withConfigFile(caller.configPath, () => {
    const owner = ownerOf(caller, false);
    const note =
      "key" in owner
        ? readNote(owner.key)
        : emptyNote(registerName(ownPartition(configuredStore())));
    return olderNoteHeld(caller.vault) ? { ...note, olderNote: true as const } : note;
  });
}

/** The partitions whose registers this caller reads, the first one leading. */
const partitionsRead = (store: StoreInspection): StorePartition[] => [
  ...new Set<StorePartition>([ownPartition(store), "shared"]),
];

/** The registers this caller reads and the notes one read found in them; `null` without a store. */
function notesRead(): {
  readonly partitions: StorePartition[];
  readonly notes: ProjectNotes;
} | null {
  const store = configuredStore();
  if (store === null) return null;
  return { partitions: partitionsRead(store), notes: readEntitiesOf(store).pinnedProjects };
}

/** One read of a note, for a writer. */
interface HeldNote {
  readonly note: PinnedContext;
  /** The text a write of this writer takes the place of, one that ended included. */
  readonly own: string;
  /** When {@link own} ended; `null` while it holds or waits. */
  readonly ownEnded: string | null;
  /** Whose text the note is; `null` when there is none. */
  readonly authority: Authority | null;
}

/** The note `key` names, from the registers this caller reads. */
const readNote = (key: PinnedProjectKey): PinnedContext => readHeld(key, "human").note;

/** What an append or a replace builds on: a text that ended would hold again. */
const baseOf = ({ own, ownEnded }: HeldNote): string => (ownEnded === null ? own : "");

/**
 * The note `key` names, and the text a change of it by `writer` changes: that
 * of the note, or under a note `writer` cannot replace its own that waits for
 * the end of that one, if there is one. The text of the stronger note is never
 * taken over, or it would go on as the writer's once that note has ended.
 * All of it, and whether a newer text may have been missed, comes from the same
 * read: a file that can be read again a moment later says nothing about a text
 * read before.
 */
function readHeld(key: PinnedProjectKey, writer: Authority): HeldNote {
  const { project } = key;
  const read = notesRead();
  if (read === null) {
    const missing = emptyNote(registerName("shared", project), project);
    const note = withGaps(missing, lookAtConfiguredStore() !== "absent");
    return { note, own: "", ownEnded: null, authority: null };
  }
  const { partitions, notes } = read;
  const missed = partitions.some((partition) => notes.missed.has(partition));
  const held = notes.held(partitions, key);
  if (held === null || held.current.text === null) {
    const none = emptyNote(registerName(partitions[0]!, project), project);
    return { note: withGaps(none, missed), own: "", ownEnded: null, authority: null };
  }
  const { ended, text, authority } = held.current;
  const { expiresAt } = text;
  const content = text.content.trimEnd();
  const note: PinnedContext = {
    path: registerName(held.partition, project),
    present: true,
    content,
    project,
    expiresAt,
    ended,
    delivered: ended ? endedLine(project, expiresAt) : content,
  };
  const outranked = !ended && authorityRank(authority) > authorityRank(writer);
  const own = outranked ? notes.held(partitions, key, writer)?.current : held.current;
  return {
    note: withGaps(note, missed),
    own: own?.text?.content.trimEnd() ?? "",
    ownEnded: own?.ended === true ? (own.text?.expiresAt ?? null) : null,
    authority,
  };
}

/** The text in force of the note `key` when a write by `writer` does not replace it. */
function strongerNote(key: PinnedProjectKey, writer: Authority): NoteInForce["text"] {
  const read = notesRead();
  const current = read?.notes.held(read.partitions, key)?.current;
  if (current === undefined || current.ended) return null;
  const stronger = authorityRank(current.authority) > authorityRank(writer);
  return stronger ? current.text : null;
}

/**
 * Below local reach, refuse a write while the `private` register of the
 * note holds a record, or may hold one the read could not fold (fail
 * closed): the caller may neither replace nor learn of it. Called before the
 * write reads anything.
 */
function assertWritableAtReach(key: PinnedProjectKey): void {
  if (!privateWithheld()) return;
  const store = configuredStore();
  if (store === null || !store.partitions.has("private")) return;
  const notes = readEntitiesOf(store).pinnedProjects;
  const held = notes.get("private")?.note(key.project, key.origin);
  if (held !== undefined || notes.missed.has("private")) throw new LaneEntryWithheldError();
}

/** Refuse a change that builds on the text `held` when that may not be the newest one. */
function assertReadWhole(held: PinnedContext, index = -1): void {
  if (held.incomplete === true) throw new PinnedBatchError("incomplete_read", index, INCOMPLETE);
}

/** When a note written now ends; refuses a number of days out of range. */
function endOf(expiresInDays: unknown): string {
  const days = expiresInDays ?? PINNED_DEFAULT_DAYS;
  if (
    typeof days !== "number" ||
    !Number.isInteger(days) ||
    days < PINNED_MIN_DAYS ||
    days > PINNED_MAX_DAYS
  ) {
    throw new PinnedBatchError(
      "expiry_out_of_range",
      -1,
      `expires_in_days must be a whole number from ${PINNED_MIN_DAYS} to ${PINNED_MAX_DAYS}`,
      { min: PINNED_MIN_DAYS, max: PINNED_MAX_DAYS },
    );
  }
  return new Date(Date.now() + days * DAY_MS).toISOString();
}

/** A new state of a note: its text and when that ends, or `null` for a clear. */
type NextNote = { readonly content: string; readonly expiresAt: string } | null;

/**
 * Append the record of `next`. A text goes to `private` when it names a
 * private page or holds what is left of a private region, else to the
 * partition this machine keeps its notes in. Below local reach it is judged
 * on what the caller may read only: it goes to `shared`, never to
 * `private`, where its outcome would tell a private page from an open one,
 * and one carrying a private region is refused. A change that leaves no text
 * is a clear, in whichever form it was asked for.
 */
function commit(
  caller: PinnedCaller,
  key: PinnedProjectKey,
  asked: NextNote,
  writer: Authority = writerOf(caller),
): PinnedContext {
  const next = asked?.content === "" ? null : asked;
  const withheld = privateWithheld();
  if (withheld && next !== null && textCarriesPrivateRegion(next.content)) {
    throw new LaneEntryWithheldError();
  }
  const { vault } = caller;
  storeWrite(
    () =>
      pinnedProjectRecord(
        key,
        next,
        writer,
        withheld
          ? "shared"
          : next !== null && pinnedTextIsPrivate(vault, next.content)
            ? "private"
            : "private-when-held",
      ),
    { vault },
  );
  // Asked after the write: the record may have opened the register read first.
  const stronger = strongerNote(key, writer);
  return {
    path: registerName(ownPartition(configuredStore()), key.project),
    present: true,
    content: next?.content ?? "",
    delivered: next?.content ?? "",
    project: key.project,
    ...(next === null ? {} : { expiresAt: next.expiresAt, ended: false }),
    ...(stronger === null ? {} : { outrankedUntil: stronger.expiresAt }),
  };
}

/**
 * Run one change of the caller's note under the notes' lock, with the text
 * as it stands there. What refuses a write without reading the note runs
 * before the lock, so a refused one neither waits for it nor takes it.
 */
function change<T>(caller: PinnedCaller, fn: (key: PinnedProjectKey, held: HeldNote) => T): T {
  const key = writableOwner(caller);
  // With no vault the store write checks the store identity instead.
  if (caller.vault !== null) assertVaultIdentityForWrite(caller.vault);
  assertWritableAtReach(key);
  const handle = acquireLockSyncWithRetry(join(storesStateDir(processDirsEnv()), "pinned"));
  try {
    assertWritableAtReach(key);
    return fn(key, readHeld(key, writerOf(caller)));
  } finally {
    handle.release();
  }
}

/** Replace the note of the caller's project with `content`. */
export function writePinnedContext(
  caller: PinnedCaller,
  content: unknown,
  options: PinnedWriteOptions = {},
): PinnedContext {
  return withConfigFile(caller.configPath, () => {
    const text = normalisePinnedContentNoTruncate(content);
    const expiresAt = endOf(options.expiresInDays);
    return change(caller, (key, { own }) => {
      assertKeepsPrivateParts(own, text, KEEP_PRIVATE_PART.pinned);
      assertWithinPinnedBudget(text, "write");
      return commit(caller, key, { content: text, expiresAt });
    });
  });
}

/** Add `content` to the text a change builds on ({@link baseOf}), a blank line between. */
export function appendPinnedContext(
  caller: PinnedCaller,
  content: unknown,
  options: PinnedWriteOptions = {},
): PinnedContext {
  return withConfigFile(caller.configPath, () => {
    const incoming = normalisePinnedContentNoTruncate(content);
    const expiresAt = endOf(options.expiresInDays);
    if (incoming.length === 0) {
      throw new PinnedBatchError("invalid_operation", -1, "append requires a content with a text");
    }
    return change(caller, (key, held) => {
      assertReadWhole(held.note);
      const text = extended(baseOf(held), incoming);
      return { ...commit(caller, key, { content: text, expiresAt }), ...leftOut(held) };
    });
  });
}

/**
 * Add `block` to the caller's current note and keep its end date and its authority: what the
 * audit after a compaction writes, which is no write of a session. `false`,
 * and nothing written, where there is no current note to extend, it holds
 * `marker` already, or a write of this process would not replace it.
 */
export function extendPinnedContext(caller: PinnedCaller, block: string, marker: string): boolean {
  return withConfigFile(caller.configPath, () => {
    const isOpen = (note: PinnedContext): boolean =>
      note.ended === false && !note.content.includes(marker);
    if (!isOpen(readPinnedContext(caller))) return false;
    return change(caller, (key, { note, authority }) => {
      if (!isOpen(note) || strongerNote(key, writerOf(caller)) !== null) return false;
      assertReadWhole(note);
      const text = extended(note.content, block);
      commit(caller, key, { content: text, expiresAt: note.expiresAt! }, authority!);
      return true;
    });
  });
}

const joined = (current: string, incoming: string): string =>
  current.length > 0 ? `${current}\n\n${incoming}` : incoming;

/** What the answer to an append says of the text it was asked to build on. */
const leftOut = ({ ownEnded }: HeldNote): Pick<PinnedContext, "leftOutEnded"> =>
  ownEnded === null ? {} : { leftOutEnded: ownEnded };

/** Clear the note of the caller's project. */
export function clearPinnedContext(caller: PinnedCaller): PinnedContext {
  return withConfigFile(caller.configPath, () =>
    change(caller, (key, { own }) => {
      if (privateWithheld()) assertKeepsPrivateParts(own, "");
      return commit(caller, key, null);
    }),
  );
}

/**
 * Normalise pinned-context input WITHOUT the length cap. The budget is
 * enforced separately and explicitly so over-budget input is rejected
 * (`budget_exceeded`) instead of being silently truncated to look like a
 * successful write. Sanitisation (redaction, control-char stripping,
 * NFC) still applies.
 */
const normalisePinnedContentNoTruncate = (content: unknown): string => checkedText(content).trim();

const checkedText = (text: unknown): string =>
  sanitiseTextField(text, { maxLen: Number.POSITIVE_INFINITY });

/**
 * Hint surfaced on every `budget_exceeded` rejection: tells the agent how
 * to recover (shrink/consolidate, then retry — optionally via the atomic
 * batch `operations` mode so consolidate+rewrite happen in one call).
 */
const BUDGET_HINT =
  "consolidate or shorten the content below the budget and retry; the atomic `operations` batch mode can clear/replace and rewrite in a single call";

/**
 * Reject over-budget pinned content with a structured signal before any
 * write. Shared by the single-operation commit and the batch projection
 * so both surfaces enforce the budget identically. `operation` is
 * `"batch"` for the ordered-operations path.
 */
function assertWithinPinnedBudget(content: string, operation: "write" | "append" | "batch"): void {
  if (content.length <= MAX_PINNED_CONTEXT_LEN) return;
  throw new PinnedBatchError(
    "budget_exceeded",
    -1,
    `pinned context ${operation} of ${content.length} chars exceeds the ${MAX_PINNED_CONTEXT_LEN} budget`,
    {
      operation,
      length: content.length,
      budget: MAX_PINNED_CONTEXT_LEN,
      over_by: content.length - MAX_PINNED_CONTEXT_LEN,
      hint: BUDGET_HINT,
    },
  );
}

/**
 * The parts of `base` marked private, set aside while a change works on what
 * stands around them: `hide` puts a mark in the place of each, so a change
 * takes a part whole or not at all, and `whole` checks the text the change
 * comes to and puts the parts back as they were. What several operations make
 * together is no part of `base` and is checked like any other text.
 */
function privatePartsOf(base: string): {
  readonly hide: (text: string) => string;
  readonly whole: (text: string) => string;
} {
  // The longest first: a part can hold the text of another.
  const parts = [...new Set(privateRegionTexts(base))].toSorted((a, b) => b.length - a.length);
  // Of control characters, which the check takes out of every text a caller gives.
  const mark = (at: number): string => `\u0001${"\u0000".repeat(at)}\u0002`;
  // The space beside a part is left out of the check: after a label it would
  // be read as the value, which is the part.
  const whole = (text: string, at = 0): string =>
    at === parts.length
      ? text.replace(/\S(?:[^]*\S)?/, (words) => checkedText(words))
      : text
          .split(mark(at))
          .map((around) => whole(around, at + 1))
          .join(parts[at]);
  return {
    hide: (text) => parts.reduce((left, part, at) => left.replaceAll(part, mark(at)), text),
    whole: (text) => whole(text).trim(),
  };
}

/** `base` and `incoming`, a blank line between, checked as a whole. */
function extended(base: string, incoming: string): string {
  const { hide, whole } = privatePartsOf(base);
  const text = whole(joined(hide(base), incoming));
  assertWithinPinnedBudget(text, "append");
  return text;
}

// ----- Atomic batch operations (t_c492e539) --------------------------------

/**
 * Ordered pinned-context mutation. Mirrors the single-operation surface
 * (`write` / `append` / `clear`) plus a targeted `replace` that swaps an
 * exact text segment. The batch is projected entirely in memory and only
 * the final state is written, so any invalid op aborts with zero disk
 * mutation.
 */
export type PinnedOperation =
  | { readonly op: "write"; readonly content?: unknown }
  | { readonly op: "append"; readonly content?: unknown }
  | { readonly op: "clear" }
  | { readonly op: "replace"; readonly find?: unknown; readonly replace?: unknown };

export type PinnedBatchErrorCode =
  | "invalid_operation"
  | "replace_target_missing"
  | "budget_exceeded"
  | "expiry_out_of_range"
  | "no_project"
  | "ambiguous_project"
  | "not_on_store"
  | "incomplete_read";

/**
 * A refused change of a note. Thrown before any write happens, so the note
 * is guaranteed unchanged.
 * Carries machine-readable detail (offending op index, budget sizes) so
 * the MCP layer can surface a structured error instead of opaque prose.
 */
export class PinnedBatchError extends Error {
  readonly code: PinnedBatchErrorCode;
  /** Index of the offending operation; `-1` for a failure of the whole call. */
  readonly index: number;
  readonly details: Readonly<Record<string, unknown>>;

  constructor(
    code: PinnedBatchErrorCode,
    index: number,
    message: string,
    details: Readonly<Record<string, unknown>> = {},
  ) {
    super(message);
    this.name = "PinnedBatchError";
    this.code = code;
    this.index = index;
    this.details = details;
  }
}

export interface PinnedBatchResult extends PinnedContext {
  /** Number of operations applied (== operations.length on success). */
  readonly applied: number;
  /** Terminal success marker: the write committed, do not re-call. */
  readonly done: true;
}

/**
 * Apply an ordered batch of operations to the note of the caller's project.
 *
 * Every operation is validated and projected against an in-memory copy of
 * the text read under the lock; one record is written, at the end, only if
 * every operation and the final budget check pass. A malformed op, an absent
 * `replace` target or an over-budget final projection throws
 * {@link PinnedBatchError} and writes nothing.
 */
export function applyPinnedOperations(
  caller: PinnedCaller,
  operations: ReadonlyArray<PinnedOperation>,
  options: PinnedWriteOptions = {},
): PinnedBatchResult {
  return withConfigFile(caller.configPath, () => {
    if (!Array.isArray(operations) || operations.length === 0) {
      throw new PinnedBatchError("invalid_operation", -1, "operations must be a non-empty array");
    }
    const expiresAt = endOf(options.expiresInDays);
    return change(caller, (key, held) => {
      const { note, own } = held;
      // What follows a write or a clear builds on that one.
      const first = operations[0]?.op;
      if (first === "append" || first === "replace") assertReadWhole(note, 0);
      const rewrites = operations.some((operation) => operation?.op !== "append");
      // Asked before any operation runs, so the answer of a `replace` below
      // local reach tells nothing about a private part.
      if (rewrites) assertKeepsPrivateParts(own, "");
      const { hide, whole } = privatePartsOf(baseOf(held));
      let projected = hide(baseOf(held));
      operations.forEach((operation, index) => {
        projected = projectPinnedOperation(projected, operation, index, hide);
      });
      const content = whole(projected);
      if (rewrites) assertKeepsPrivateParts(own, content, KEEP_PRIVATE_PART.pinned);
      assertWithinPinnedBudget(content, "batch");
      const written = commit(caller, key, { content, expiresAt });
      const without = first === "append" ? leftOut(held) : {};
      return { ...written, ...without, applied: operations.length, done: true as const };
    });
  });
}

function projectPinnedOperation(
  current: string,
  operation: PinnedOperation,
  index: number,
  hide: (text: string) => string,
): string {
  const op = (operation as { readonly op?: unknown } | null | undefined)?.op;
  switch (op) {
    case "write":
      return normalisePinnedContentNoTruncate((operation as { content?: unknown }).content);
    case "append": {
      const incoming = normalisePinnedContentNoTruncate(
        (operation as { content?: unknown }).content,
      );
      if (incoming.length === 0) return current;
      return joined(current, incoming);
    }
    case "clear":
      return "";
    case "replace": {
      const find = (operation as { find?: unknown }).find;
      if (typeof find !== "string" || find.length === 0) {
        throw new PinnedBatchError(
          "invalid_operation",
          index,
          `operation ${index}: replace requires a non-empty string 'find'`,
        );
      }
      const target = hide(find);
      // No stored text holds one of these: in `current` they stand only in a mark.
      const looksForMark = ["\u0000", "\u0001", "\u0002"].some((char) => find.includes(char));
      if (looksForMark || !current.includes(target)) {
        throw new PinnedBatchError(
          "replace_target_missing",
          index,
          `operation ${index}: replace target not found in current pinned context`,
          { find },
        );
      }
      const replacement = checkedText((operation as { replace?: unknown }).replace);
      return current.split(target).join(replacement);
    }
    default:
      throw new PinnedBatchError(
        "invalid_operation",
        index,
        `operation ${index}: unknown op '${String(op)}' (expected write|append|clear|replace)`,
      );
  }
}
