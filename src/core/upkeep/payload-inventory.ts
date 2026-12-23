/**
 * What the payload store holds, who points at it, and what may go
 * (t_35440e83).
 *
 * The registry (`payload-registry.ts`) writes and reads single payloads.
 * This module answers the questions about the store as a whole, which
 * the list verb, the doctor, the gc and the remote read gate all ask:
 *
 *   - which payload files exist (`Brain/.payloads/<sha256>.txt`);
 *   - which refs the vault holds, and in which files;
 *   - which stored payloads nothing references (orphans) and which
 *     referenced payloads have no file (missing);
 *   - whether a payload is reachable from something a REMOTE caller may
 *     read.
 *
 * ## "Referenced anywhere in the vault"
 *
 * Every text-shaped file ({@link TEXT_EXTENSIONS}) under the vault is
 * scanned for `osb-payload://<sha256>` or `o2b-payload://<sha256>`, except:
 *
 *   - `Brain/.payloads/` itself, which is followed TRANSITIVELY instead:
 *     a whole-turn payload can hold the placeholders of the blobs that
 *     were externalized out of it first, and those stay live exactly as
 *     long as the payload holding them does;
 *   - `Brain/.snapshots/`, whose archives carry their own copy of the
 *     store, so a restore brings back every payload the restored rows
 *     name;
 *   - `.git`, `node_modules` and `.stversions` (Syncthing's own version
 *     history) - tooling state, not vault content. The derived-store
 *     directory is NOT skipped by name: its databases are not text files
 *     and never match the extension filter, and a JSON ledger inside it
 *     that ever held a ref would be a reference like any other.
 *
 * A ref anywhere else keeps its payload, including in `.trash` and in a
 * hand-written note: the gc is dry-run by default and removes only what
 * this scan cannot find a single reference to.
 *
 * The records of the brain store and this machine's device-local state are
 * read the same way (`payload-store-references.ts`): on a machine that
 * keeps its memory in the store, they are where most references lie.
 *
 * ## An incomplete scan calls nothing unreferenced
 *
 * A page, a folder, a payload, a store shard or a body blob the scan could
 * not read may hold the only reference to a payload. Each is reported in
 * {@link PayloadInventory.unread}, and while there is one the inventory
 * names no orphan and the gc removes nothing. A link that leads nowhere is
 * such a place, because it may lead to a volume that is away. An operator
 * who knows that nothing there names a payload may say so by name
 * (`ignoreUnread`), except for a part of the store.
 *
 * A link to a folder outside is read like any other folder. Each folder is
 * read once, whatever links lead to it. The walk holds the names of the
 * folders still to read and one piece of one file, so a large folder costs
 * time and not memory.
 *
 * ## Remote readability
 *
 * Payloads are session data, and only the session turns they were cut
 * out of may grant a remote read. A continuity row carries a `private`
 * flag (set when a `<private>` region was stripped from it; the read
 * model drops such rows from every export). A payload is readable at
 * remote reach only when a non-private `session_turn` row references it,
 * or a payload that is itself remotely readable does.
 *
 * Everything else keeps a payload live for the gc and grants nothing:
 *
 *   - a summary node names a payload only because it copied the text of
 *     the turns it summarizes, and carries no `private` flag of its own -
 *     counting it would let every private turn's payload through its
 *     summary;
 *   - a page, whatever its visibility, because pages (the Brain log
 *     included) are written by tools a session turn is not - a ref pasted
 *     into a note must not turn a private payload public;
 *   - any other file (a JSON ledger, a YAML config), and an orphan: a
 *     payload nothing references is not something a remote caller can
 *     have been shown a ref for.
 *
 * Because only the continuity ledger and the store itself can grant, the
 * remote check ({@link isPayloadRemotelyReadable}) reads just those two
 * directories rather than walking the vault.
 */

import {
  closeSync,
  existsSync,
  lstatSync,
  openSync,
  readdirSync,
  readFileSync,
  readSync,
  realpathSync,
  rmSync,
  statSync,
} from "node:fs";
import { dirname, join, posix, relative, sep } from "node:path";

import { continuityLogDir } from "../audit/continuity/store.ts";
import {
  BRAIN_LOG_REL,
  BRAIN_PAYLOADS_REL,
  BRAIN_SNAPSHOTS_REL,
  vaultRelative,
} from "../brain/paths.ts";
import { STORE_VAULT_DIR } from "../fs/index.ts";
import { outsideReferences, type OutsideReferences } from "./payload-store-references.ts";
import { payloadPath, payloadsDir } from "../state/machine-state-paths.ts";
import {
  PAYLOAD_GC_GRACE_MS,
  PAYLOAD_REF_RE,
  mayHoldPayloadRef,
  payloadRefFor,
  withPayloadStoreLock,
} from "../brain/payload-registry.ts";
import { withDestructiveSnapshot, type DestructiveSnapshot } from "../snapshots/snapshot-gate.ts";
import { LOCK_WAIT_INTERACTIVE_MS } from "../brain/sync-lockfile.ts";
import { BRAIN_SNAPSHOT_REASON } from "../brain/types.ts";
import { assertVaultIdentityForWrite } from "../brain/vault-identity.ts";

/**
 * What holds a referring file: the vault folder, one partition of the brain
 * store, or this machine's own state. A caller below local reach is told
 * nothing of a `private` one.
 */
export type ReferencePlace = "vault" | "shared" | "private" | "machine";

/** Whether a caller below local reach may be told of something in `place`. */
export function isNameablePlace(place: ReferencePlace): boolean {
  return place === "vault" || place === "shared";
}

/** A place that may name payloads and could not be read. */
export interface UnreadReferencePlace {
  /** Named like {@link PayloadReferrer.path}; `.` for the vault folder itself. */
  readonly path: string;
  readonly reason: string;
  /** Whether an operator may vouch that nothing there names a payload. */
  readonly ignorable: boolean;
  /** Below local reach only one in the vault or the shared partition is told of. */
  readonly place: ReferencePlace;
}

/** One file (and, for a ledger, one line) that names a payload. */
export interface PayloadReferrer {
  /**
   * Vault-relative POSIX path of the referring file. One outside the vault
   * starts with what holds it: `store/<partition>/`, `state/`.
   */
  readonly path: string;
  /** Where the file lies; only a `vault` path can be joined to the vault. */
  readonly place: ReferencePlace;
  /** 1-based line, for a continuity ledger row. */
  readonly line?: number;
  /** Whether a remote caller may read this referrer. */
  readonly remoteReadable: boolean;
}

/** One stored payload file. */
export interface StoredPayload {
  readonly sha256: string;
  readonly ref: string;
  /** Vault-relative POSIX path of the file. */
  readonly path: string;
  readonly bytes: number;
  /** Distinct referring files/rows, transitive through other payloads. */
  readonly referrers: number;
  readonly remoteReadable: boolean;
}

/** A ref some file holds whose payload file is gone. */
export interface MissingPayload {
  readonly sha256: string;
  readonly ref: string;
  readonly referrers: ReadonlyArray<PayloadReferrer>;
}

export interface PayloadInventory {
  readonly stored: ReadonlyArray<StoredPayload>;
  /** Payloads nothing references; always empty while {@link unread} is not. */
  readonly orphans: ReadonlyArray<StoredPayload>;
  readonly missing: ReadonlyArray<MissingPayload>;
  /** Places the scan could not read, so what they reference is unknown. */
  readonly unread: ReadonlyArray<UnreadReferencePlace>;
  /** Folders of the vaults whose pages were read, the named one first. */
  readonly vaultsRead: ReadonlyArray<string>;
}

/**
 * What one reader may see of the refs a vault holds. A referrer it leaves
 * out is asked for before anything is counted, so the inventory names,
 * orders and counts as the same vault without that referrer.
 */
export interface PayloadReaderView {
  /** Whether the reader may read the page at a vault-relative path. */
  readonly readable: (rel: string) => boolean;
  /**
   * The reader is below local reach: only pages, the shareable rows of the
   * continuity ledger and the store's shared partition refer, and a payload
   * reached through one of them. Every other file (a private or summary row,
   * a log day, a JSON ledger, this machine's own state) can hold the ref of
   * a private record and carries no visibility of its own to judge it by.
   */
  readonly withholdsPrivate: boolean;
}

/** What a gc pass found and, with `apply`, removed. */
export interface PayloadGcResult {
  readonly applied: boolean;
  /** Unreferenced payloads past the grace period: removed on apply. */
  readonly orphans: ReadonlyArray<StoredPayload>;
  /**
   * Unreferenced payloads younger than {@link PAYLOAD_GC_GRACE_MS}, left
   * for a later pass: an import may be about to name them.
   */
  readonly deferred: ReadonlyArray<StoredPayload>;
  readonly removed: ReadonlyArray<string>;
  readonly bytes: number;
  /** The recovery point taken before anything was removed. */
  readonly snapshot: DestructiveSnapshot | null;
  /** Places the scan could not read. While there is one, nothing is removed. */
  readonly unread: ReadonlyArray<UnreadReferencePlace>;
  /** See {@link PayloadInventory.vaultsRead}: what only another vault names is not known. */
  readonly vaultsRead: ReadonlyArray<string>;
}

const PAYLOAD_FILE_RE = /^([a-f0-9]{64})\.txt$/;
const TEXT_EXTENSIONS: ReadonlySet<string> = new Set([
  ".md",
  ".jsonl",
  ".json",
  ".txt",
  ".yaml",
  ".yml",
  ".canvas",
  ".base",
  ".csv",
  ".markdown",
  ".mdx",
  ".html",
  ".htm",
  ".org",
  ".log",
  ".ndjson",
]);
const SKIPPED_DIR_NAMES: ReadonlySet<string> = new Set([".git", "node_modules", ".stversions"]);
const SKIPPED_PATHS: ReadonlySet<string> = new Set([BRAIN_PAYLOADS_REL, BRAIN_SNAPSHOTS_REL]);
/** Unread places listed by name; the rest are counted. */
const MAX_UNREAD_LISTED = 100;
/** What the row that counts the rest is called. */
export const MORE_UNREAD = "...";
/** Bytes of a file held at a time, and the longest text a ref takes (see {@link refsInFile}). */
const READ_PIECE_BYTES = 1024 * 1024;
const MAX_REF_CHARS = 128;
let pieceBuffer: Buffer | null = null;
const CONTINUITY_PREFIX = `${BRAIN_LOG_REL}/continuity/`;

/** Every payload file in the store, sorted by digest. */
export function listStoredPayloadFiles(
  vault: string,
  configPath?: string,
): ReadonlyArray<{ sha256: string; bytes: number }> {
  const dir = payloadsDir(vault, configPath);
  if (!existsSync(dir)) return Object.freeze([]);
  const out: Array<{ sha256: string; bytes: number }> = [];
  for (const name of readdirSync(dir)) {
    const match = PAYLOAD_FILE_RE.exec(name);
    if (match === null) continue;
    const path = join(dir, name);
    let size: number;
    try {
      const stat = lstatSync(path);
      if (!stat.isFile()) continue;
      size = stat.size;
    } catch {
      continue;
    }
    out.push({ sha256: match[1]!, bytes: size });
  }
  out.sort((a, b) => (a.sha256 < b.sha256 ? -1 : a.sha256 > b.sha256 ? 1 : 0));
  return Object.freeze(out);
}

/** The references a scan found, and the places it could not read. */
export interface PayloadReferenceScan {
  readonly refs: ReadonlyMap<string, PayloadReferrer[]>;
  readonly unread: ReadonlyArray<UnreadReferencePlace>;
  readonly vaultsRead: ReadonlyArray<string>;
}

/**
 * Every payload ref this machine holds, keyed by digest, with the files
 * (and ledger rows) that hold it - transitive through the store - and every
 * place that could not be read. `configPath` names the machine config the
 * brain store is found by (default: the discovered one). An unread place
 * named in `ignoreUnread`, or below one named there, is not reported; what
 * can be read still counts. With `vaultOnly` neither the store nor the
 * machine's own state is read. With `view`, the refs one reader may see
 * ({@link PayloadReaderView}).
 */
export function scanPayloadReferences(
  vault: string,
  configPath?: string,
  ignoreUnread: ReadonlyArray<string> = [],
  vaultOnly = false,
  view?: PayloadReaderView,
): PayloadReferenceScan {
  const refs = new Map<string, PayloadReferrer[]>();
  const add = (sha256: string, referrer: PayloadReferrer): void => {
    const list = refs.get(sha256);
    if (list === undefined) refs.set(sha256, [referrer]);
    else list.push(referrer);
  };
  // A file or a row refers only as far as the reader may see it; a payload
  // is reached through one that does.
  const refer = (sha256: string, referrer: PayloadReferrer): void => {
    if (view === undefined || refersFor(view, referrer)) add(sha256, referrer);
  };
  const unread: UnreadReferencePlace[] = [];
  // An empty value (a shell variable that did not expand) vouches for nothing.
  const ignored = ignoreUnread
    .filter((path) => path.trim() !== "")
    .map((path) => path.replace(/(?<=.)\/+$/, ""));
  let unlisted = 0;
  let unlistedNameable = false;
  const miss = (path: string, reason: string, ignorable: boolean, place: ReferencePlace): void => {
    if (ignorable && ignored.some((at) => path === at || path.startsWith(`${at}/`))) return;
    if (unread.length >= MAX_UNREAD_LISTED) {
      unlisted++;
      unlistedNameable ||= isNameablePlace(place);
    } else unread.push(Object.freeze({ path, reason, ignorable, place }));
  };
  const outside: OutsideReferences = vaultOnly
    ? { folders: [], gaps: [] }
    : outsideReferences(vault, configPath);
  for (const gap of outside.gaps) {
    miss(gap.path, gap.reason, gap.ignorable === true, gap.partition ?? "machine");
  }

  const walks: ReferenceWalk[] = [];
  const roots = new Set<string>();
  const open = (path: string, mustExist: boolean, walk: Omit<ReferenceWalk, "root">): boolean => {
    let root: string;
    try {
      root = realpathSync(path);
    } catch (err) {
      // A state folder this machine never wrote holds no reference.
      if (mustExist || !isNotFound(err)) walk.miss("", readFailure(err));
      return false;
    }
    if (roots.has(root)) return true;
    roots.add(root);
    walks.push({ ...walk, root });
    return true;
  };
  // Vaults whose pages are read, and those whose folder could not be listed.
  const opened: string[] = [];
  const closed = new Set<string>();
  const own = open(vault, true, {
    at: "",
    everyFile: false,
    visit: (rel, path, linked) =>
      scanVaultFile(rel, path, linked, refer, (reason) =>
        miss(rel, reason, true, vaultFilePlace(rel)),
      ),
    miss: (rel, reason) => {
      if (rel === "") closed.add(vault);
      miss(rel === "" ? "." : rel, reason, rel !== "", vaultFilePlace(rel));
    },
  });
  if (own) opened.push(vault);
  for (const folder of outside.folders) {
    const place = folder.partition ?? "machine";
    const named = (rel: string): string => (rel === "" ? folder.label : `${folder.label}/${rel}`);
    const missed = (rel: string, reason: string): void => {
      if (rel === "") closed.add(folder.root);
      miss(named(rel), reason, folder.partition === null, place);
    };
    const found = open(folder.root, folder.mustExist, {
      at: "",
      everyFile: folder.partition !== null,
      visit: (rel, path) => {
        for (const sha256 of refsInFile(path, (reason) => missed(rel, reason))) {
          refer(sha256, { path: named(rel), place, remoteReadable: false });
        }
      },
      miss: missed,
    });
    if (found && folder.isVault === true) opened.push(folder.root);
  }
  // A link met on the way adds the folder it leads to as one more walk.
  while (walks.length > 0) walkTextFiles(walks.pop()!, roots, walks);
  // Transitive pass: a payload reachable from the vault keeps the
  // payloads its own text names. Remote readability is resolved after,
  // because a payload's readability depends on its referrers'.
  const expanded = new Set<string>();
  const queue = [...refs.keys()];
  const contained = new Map<string, ReadonlyArray<string>>();
  const unreadPayloads = new Map<string, string>();
  while (queue.length > 0) {
    const sha256 = queue.shift()!;
    if (expanded.has(sha256)) continue;
    expanded.add(sha256);
    const inner = payloadRefsInside(vault, sha256, configPath, (reason) =>
      unreadPayloads.set(sha256, reason),
    );
    contained.set(sha256, inner);
    for (const child of inner) if (!expanded.has(child)) queue.push(child);
  }
  const spread = (from: (r: PayloadReferrer) => boolean): ReadonlySet<string> => {
    const reached = new Set<string>();
    for (const [sha256, list] of refs) if (list.some(from)) reached.add(sha256);
    // A set hands out what is added while it is walked.
    for (const sha256 of reached)
      for (const child of contained.get(sha256) ?? []) reached.add(child);
    return reached;
  };
  const remote = spread((r) => r.remoteReadable);
  // A payload may be named below local reach only when a file that may be
  // names it, directly or through such a payload.
  const nameable = spread((r) => isNameablePlace(r.place));
  const payloadPlace = (sha256: string): ReferencePlace =>
    nameable.has(sha256) ? "vault" : "private";
  for (const [sha256, reason] of unreadPayloads) {
    miss(posix.join(BRAIN_PAYLOADS_REL, `${sha256}.txt`), reason, true, payloadPlace(sha256));
  }
  for (const [sha256, inner] of contained) {
    const path = posix.join(BRAIN_PAYLOADS_REL, `${sha256}.txt`);
    const place = payloadPlace(sha256);
    for (const child of inner) add(child, { path, place, remoteReadable: remote.has(sha256) });
  }
  if (unlisted > 0) {
    unread.push(
      Object.freeze({
        path: MORE_UNREAD,
        reason: `${unlisted} more place(s) could not be read either`,
        ignorable: false,
        place: unlistedNameable ? "vault" : "machine",
      }),
    );
  }

  return {
    refs,
    unread: Object.freeze(unread),
    vaultsRead: Object.freeze(opened.filter((folder) => !closed.has(folder))),
  };
}

/** Whether a file or a ledger row refers to a payload for this reader. */
function refersFor(view: PayloadReaderView, referrer: PayloadReferrer): boolean {
  // Neither the private partition nor this machine's own state refers for a
  // remote caller. A record of the shared partition was judged when written.
  if (referrer.place !== "vault") return !view.withholdsPrivate || isNameablePlace(referrer.place);
  // Only a ledger row carries a line. A page's verdict is asked last: it
  // reads the page's frontmatter.
  if (referrer.line !== undefined) return !view.withholdsPrivate || referrer.remoteReadable;
  if (view.withholdsPrivate) {
    if (!referrer.path.endsWith(".md") || referrer.path.startsWith(`${BRAIN_LOG_REL}/`)) {
      return false;
    }
  }
  return view.readable(referrer.path);
}

/**
 * Stored, orphaned and missing payloads in one pass. With `briefWhenEmpty`
 * a payload folder that holds nothing has the vault alone read, and no
 * unread place is reported: the doctor runs often, and no payload is at stake.
 * With `view`, the referrers are those one reader may see; a payload then
 * counts as an orphan when only withheld referrers name it, so a caller that
 * passes a view must not report the orphans.
 */
export function buildPayloadInventory(
  vault: string,
  configPath?: string,
  ignoreUnread: ReadonlyArray<string> = [],
  briefWhenEmpty = false,
  view?: PayloadReaderView,
): PayloadInventory {
  const files = listStoredPayloadFiles(vault, configPath);
  // Reference discovery scans the store, state and bound vaults even when
  // the payload store is empty: a ref to a missing payload can live there,
  // and an unread place still leaves that list incomplete.
  const brief = briefWhenEmpty && files.length === 0;
  const scan = scanPayloadReferences(vault, configPath, ignoreUnread, brief, view);
  const { refs } = scan;
  const unread = brief ? Object.freeze([]) : scan.unread;
  const storedSet = new Set(files.map((file) => file.sha256));
  const stored = files.map((file) => {
    const referrers = refs.get(file.sha256) ?? [];
    return Object.freeze({
      sha256: file.sha256,
      ref: payloadRefFor(file.sha256),
      path: posix.join(BRAIN_PAYLOADS_REL, `${file.sha256}.txt`),
      bytes: file.bytes,
      referrers: referrers.length,
      remoteReadable: referrers.some((r) => r.remoteReadable),
    });
  });
  const missing = [...refs.entries()]
    .filter(([sha256]) => !storedSet.has(sha256))
    .map(([sha256, referrers]) =>
      Object.freeze({ sha256, ref: payloadRefFor(sha256), referrers: Object.freeze(referrers) }),
    )
    .toSorted((a, b) => (a.sha256 < b.sha256 ? -1 : a.sha256 > b.sha256 ? 1 : 0));
  return Object.freeze({
    stored: Object.freeze(stored),
    orphans: Object.freeze(
      unread.length > 0 ? [] : stored.filter((entry) => entry.referrers === 0),
    ),
    missing: Object.freeze(missing),
    unread,
    vaultsRead: scan.vaultsRead,
  });
}

/**
 * May a caller at remote reach read the payload `sha256`?
 *
 * Only when a non-private session turn references it, directly or through
 * a chain of payloads that starts at one - see the module docblock. Reads
 * the continuity ledger and the payload store only.
 */
export function isPayloadRemotelyReadable(vault: string, sha256: string): boolean {
  const granted = new Set<string>();
  const queue: string[] = [];
  const dir = continuityLogDir(vault);
  let names: string[] = [];
  try {
    names = readdirSync(dir);
  } catch {
    names = [];
  }
  for (const name of names) {
    if (!name.endsWith(".jsonl")) continue;
    let text: string;
    try {
      if (!lstatSync(join(dir, name)).isFile()) continue;
      text = readFileSync(join(dir, name), "utf8");
    } catch {
      continue;
    }
    if (!mayHoldPayloadRef(text)) continue;
    for (const line of text.split("\n")) {
      if (!mayHoldPayloadRef(line) || !continuityRowIsShareable(line)) continue;
      for (const ref of distinctRefs(line)) {
        if (!granted.has(ref)) {
          granted.add(ref);
          queue.push(ref);
        }
      }
    }
  }
  while (queue.length > 0) {
    if (granted.has(sha256)) return true;
    for (const child of payloadRefsInside(vault, queue.shift()!)) {
      if (!granted.has(child)) {
        granted.add(child);
        queue.push(child);
      }
    }
  }
  return granted.has(sha256);
}

/**
 * Remove every payload file nothing references and that is older than
 * {@link PAYLOAD_GC_GRACE_MS}. While a place that may hold a reference
 * cannot be read, nothing is removed and the result names it.
 *
 * Dry-run unless `apply`: the plan is the same scan the apply performs.
 * The apply re-plans INSIDE the recovery point and under the payload
 * store lock, so a payload an import referenced between the dry run and
 * the apply is never removed, an import cannot land a row naming a
 * payload while it is being removed, and every removal sits behind a
 * snapshot that still holds the file.
 */
export function collectPayloadGarbage(
  vault: string,
  opts: {
    readonly apply: boolean;
    readonly now?: Date;
    readonly configPath: string;
    /** Unread places the operator vouches for (see {@link scanPayloadReferences}). */
    readonly ignoreUnread?: ReadonlyArray<string>;
  },
): PayloadGcResult {
  const nowMs = (opts.now ?? new Date()).getTime();
  // With nothing stored there is nothing to remove: the gc does not read
  // the store, state or bound vaults, and no unread place withholds it.
  if (listStoredPayloadFiles(vault, opts.configPath).length === 0) {
    if (opts.apply) assertVaultIdentityForWrite(vault);
    return Object.freeze({
      applied: opts.apply,
      orphans: Object.freeze([]),
      deferred: Object.freeze([]),
      removed: Object.freeze([]),
      bytes: 0,
      snapshot: null,
      unread: Object.freeze([]),
      vaultsRead: Object.freeze([]),
    });
  }
  const plan = () => {
    const { orphans, unread, vaultsRead } = buildPayloadInventory(
      vault,
      opts.configPath,
      opts.ignoreUnread,
    );
    return { ...splitByGrace(vault, opts.configPath, orphans, nowMs), unread, vaultsRead };
  };
  if (!opts.apply) {
    const split = plan();
    return Object.freeze({
      applied: false,
      orphans: split.removable,
      deferred: split.deferred,
      removed: Object.freeze([]),
      bytes: sumBytes(split.removable),
      snapshot: null,
      unread: split.unread,
      vaultsRead: split.vaultsRead,
    });
  }
  assertVaultIdentityForWrite(vault);
  const planned = plan();
  if (planned.removable.length === 0) {
    return Object.freeze({
      applied: true,
      orphans: planned.removable,
      deferred: planned.deferred,
      removed: Object.freeze([]),
      bytes: 0,
      snapshot: null,
      unread: planned.unread,
      vaultsRead: planned.vaultsRead,
    });
  }
  const gated = withDestructiveSnapshot(
    vault,
    BRAIN_SNAPSHOT_REASON.payloadGc,
    () =>
      withPayloadStoreLock(
        vault,
        () => {
          const split = plan();
          const removed: string[] = [];
          for (const orphan of split.removable) {
            rmSync(payloadPath(vault, orphan.sha256, opts.configPath), { force: true });
            removed.push(orphan.path);
          }
          return { ...split, removed };
        },
        // Operator-run: a busy import answers with a named ELOCKED after a
        // short wait rather than a frozen terminal.
        LOCK_WAIT_INTERACTIVE_MS,
        opts.configPath,
      ),
    { ...(opts.now !== undefined ? { now: opts.now } : {}), configPath: opts.configPath },
  );
  return Object.freeze({
    applied: true,
    orphans: gated.result.removable,
    deferred: gated.result.deferred,
    removed: Object.freeze(gated.result.removed),
    bytes: sumBytes(gated.result.removable),
    snapshot: gated.snapshot,
    unread: gated.result.unread,
    vaultsRead: gated.result.vaultsRead,
  });
}

/**
 * Orphans past the grace period, and the ones still inside it. A file
 * whose age cannot be read is deferred: not knowing it is old is not a
 * reason to remove it.
 */
function splitByGrace(
  vault: string,
  configPath: string,
  orphans: ReadonlyArray<StoredPayload>,
  nowMs: number,
): { removable: ReadonlyArray<StoredPayload>; deferred: ReadonlyArray<StoredPayload> } {
  const removable: StoredPayload[] = [];
  const deferred: StoredPayload[] = [];
  for (const orphan of orphans) {
    let mtimeMs: number;
    try {
      mtimeMs = lstatSync(payloadPath(vault, orphan.sha256, configPath)).mtimeMs;
    } catch {
      deferred.push(orphan);
      continue;
    }
    (nowMs - mtimeMs >= PAYLOAD_GC_GRACE_MS ? removable : deferred).push(orphan);
  }
  return { removable: Object.freeze(removable), deferred: Object.freeze(deferred) };
}

/** One continuity row longer than the bound, reported per shard. */
export interface OversizedContinuityShard {
  /** Vault-relative POSIX path of the shard. */
  readonly path: string;
  readonly rows: number;
  readonly largestChars: number;
}

/**
 * Continuity shards holding rows longer than `maxRowChars`.
 *
 * A row written through the registry carries at most the text bound plus
 * its envelope, so a longer row predates the registry or came from a
 * writer that bypassed it. Reported per shard rather than per row: a
 * pre-registry vault can hold thousands, and the answer an operator needs
 * is where they are and how bad the worst one is.
 */
export function findOversizedContinuityRows(
  vault: string,
  maxRowChars: number,
): ReadonlyArray<OversizedContinuityShard> {
  const dir = continuityLogDir(vault);
  if (!existsSync(dir)) return Object.freeze([]);
  const out: OversizedContinuityShard[] = [];
  for (const name of readdirSync(dir).toSorted()) {
    if (!name.endsWith(".jsonl")) continue;
    const abs = join(dir, name);
    let text: string;
    try {
      text = readFileSync(abs, "utf8");
    } catch {
      continue;
    }
    let rows = 0;
    let largest = 0;
    for (const line of text.split("\n")) {
      if (line.length <= maxRowChars) continue;
      rows++;
      largest = Math.max(largest, line.length);
    }
    if (rows > 0) out.push({ path: vaultRelative(abs, vault), rows, largestChars: largest });
  }
  return Object.freeze(out);
}

function sumBytes(entries: ReadonlyArray<StoredPayload>): number {
  return entries.reduce((total, entry) => total + entry.bytes, 0);
}

/**
 * The payloads the file at `path` names, read in pieces so its size does
 * not matter; none after `miss` was told why it cannot be read.
 */
function refsInFile(path: string, miss: (reason: string) => void): ReadonlySet<string> {
  const found = new Set<string>();
  let fd: number | null = null;
  try {
    fd = openSync(path, "r");
    const piece = (pieceBuffer ??= Buffer.allocUnsafe(READ_PIECE_BYTES));
    let tail = "";
    for (;;) {
      const read = readSync(fd, piece, 0, piece.length, null);
      if (read === 0) break;
      // A ref is ASCII, so any byte may stand for one character here.
      const text = tail + piece.toString("latin1", 0, read);
      if (mayHoldPayloadRef(text)) for (const sha256 of distinctRefs(text)) found.add(sha256);
      tail = text.slice(-MAX_REF_CHARS);
    }
  } catch (err) {
    miss(readFailure(err));
  } finally {
    if (fd !== null) closeSync(fd);
  }
  return found;
}

const isNotFound = (err: unknown): boolean =>
  (err as NodeJS.ErrnoException | null)?.code === "ENOENT";

/** Why a read failed, without the absolute path a system message carries. */
function readFailure(err: unknown): string {
  const code = (err as NodeJS.ErrnoException | null)?.code;
  return `it could not be read (${code ?? (err instanceof Error ? err.name : "unknown error")})`;
}

/** The payloads the stored payload `sha256` names; one that is gone names none. */
function payloadRefsInside(
  vault: string,
  sha256: string,
  configPath?: string,
  miss?: (reason: string) => void,
): ReadonlyArray<string> {
  let text: string;
  try {
    text = readFileSync(payloadPath(vault, sha256, configPath), "utf8");
  } catch (err) {
    if ((err as NodeJS.ErrnoException | null)?.code !== "ENOENT") miss?.(readFailure(err));
    return [];
  }
  const out = new Set<string>();
  for (const match of text.matchAll(PAYLOAD_REF_RE)) {
    if (match[1] !== sha256) out.add(match[1]!);
  }
  return [...out];
}

/** A folder to walk for references. */
interface ReferenceWalk {
  /** The folder's real path. */
  readonly root: string;
  /** What the folder is called: empty, or the link that leads to it. */
  readonly at: string;
  /** Read every file whatever its name (a store partition), not only the text-shaped ones. */
  readonly everyFile: boolean;
  /** Handed every file that may name a payload; `linked` when a link outside led to it. */
  readonly visit: (rel: string, path: string, linked: boolean) => void;
  /** Handed every place not read. */
  readonly miss: (rel: string, reason: string) => void;
}

const isTextName = (name: string): boolean => {
  const dot = name.lastIndexOf(".");
  return dot >= 0 && TEXT_EXTENSIONS.has(name.slice(dot).toLowerCase());
};

/**
 * Read the folder of `walk`. `roots` holds the real path of every folder
 * that has a walk of its own: one of those met below is left to it. A link
 * to a folder outside all of them is added to `walks`, and so is one into a
 * folder such a walk passes over by name (never one of `SKIPPED_PATHS`).
 * Each folder added enters `roots`, so links cannot loop.
 */
function walkTextFiles(walk: ReferenceWalk, roots: Set<string>, walks: ReferenceWalk[]): void {
  const linked = walk.at !== "";
  const stack: string[] = [""];
  while (stack.length > 0) {
    const below = stack.pop()!;
    const dir = below === "" ? walk.root : join(walk.root, below);
    const named = [walk.at, below].filter((part) => part !== "").join("/");
    let entries: string[];
    try {
      entries = readdirSync(dir);
    } catch (err) {
      walk.miss(named, readFailure(err));
      continue;
    }
    for (const name of entries) {
      const rel = named === "" ? name : `${named}/${name}`;
      if (SKIPPED_DIR_NAMES.has(name) || SKIPPED_PATHS.has(rel)) continue;
      const abs = join(dir, name);
      let stat;
      try {
        stat = lstatSync(abs);
      } catch (err) {
        walk.miss(rel, readFailure(err));
        continue;
      }
      if (stat.isDirectory()) {
        if (!roots.has(abs)) stack.push(below === "" ? name : `${below}/${name}`);
      } else if (stat.isSymbolicLink()) {
        if (walk.everyFile) walk.miss(rel, "it is a link, which the store does not read");
        else followLink(walk, rel, abs, name, roots, walks);
      } else if (stat.isFile() && (walk.everyFile || isTextName(name))) {
        walk.visit(rel, abs, linked);
      }
    }
  }
}

/** Read the text file, or add the folder, the link at `abs` leads to when no walk meets it. */
function followLink(
  walk: ReferenceWalk,
  rel: string,
  abs: string,
  name: string,
  roots: Set<string>,
  walks: ReferenceWalk[],
): void {
  let target: string;
  let stat;
  try {
    target = realpathSync(abs);
    stat = statSync(target);
  } catch (err) {
    // Whatever its name, it may lead to a text file or folder on a volume that is away.
    walk.miss(rel, isNotFound(err) ? "it is a link that leads nowhere" : readFailure(err));
    return;
  }
  const root = nearestRoot(roots, target);
  if (root !== null) {
    const parts = relative(root, target).split(sep);
    const passedOver = parts.some((part) => SKIPPED_DIR_NAMES.has(part));
    // The walk of that root meets it, unless it passes the folder or the name over.
    if (!passedOver && (stat.isDirectory() || isTextName(target))) return;
    if (SKIPPED_PATHS.has(parts.slice(0, 2).join("/"))) return;
  }
  if (stat.isDirectory()) {
    roots.add(target);
    walks.push({ ...walk, root: target, at: rel });
  } else if (stat.isFile() && (isTextName(name) || isTextName(target))) {
    walk.visit(rel, target, true);
  }
}

/** The one of `roots` that is `path` or holds it most closely, or null. */
function nearestRoot(roots: ReadonlySet<string>, path: string): string | null {
  for (let at = path; ; at = dirname(at)) {
    if (roots.has(at)) return at;
    if (dirname(at) === at) return null;
  }
}

/** Where a path of the vault folder lies: a store kept there has its private partition too. */
function vaultFilePlace(rel: string): ReferencePlace {
  const held = `${STORE_VAULT_DIR}/private`;
  return rel === held || rel.startsWith(`${held}/`) ? "private" : "vault";
}

function scanVaultFile(
  rel: string,
  path: string,
  linked: boolean,
  add: (sha256: string, referrer: PayloadReferrer) => void,
  miss: (reason: string) => void,
): void {
  if (rel.startsWith(CONTINUITY_PREFIX) && rel.endsWith(".jsonl")) {
    let text: string;
    try {
      text = readFileSync(path, "utf8");
    } catch (err) {
      miss(readFailure(err));
      return;
    }
    if (!mayHoldPayloadRef(text)) return;
    const lines = text.split("\n");
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i]!;
      if (!mayHoldPayloadRef(line)) continue;
      const remoteReadable = continuityRowIsShareable(line);
      for (const sha256 of distinctRefs(line)) {
        add(sha256, { path: rel, place: "vault", line: i + 1, remoteReadable });
      }
    }
    return;
  }
  // Pages and every other file keep a payload live; none grants a remote
  // read (see the module docblock). A store in the vault that cannot be
  // opened is met here as plain files. A folder outside may hold anything,
  // a copy of the private partition too, so it is not named below local reach.
  const place = linked ? "machine" : vaultFilePlace(rel);
  for (const sha256 of refsInFile(path, miss)) {
    add(sha256, { path: rel, place, remoteReadable: false });
  }
}

function distinctRefs(text: string): ReadonlySet<string> {
  return new Set([...text.matchAll(PAYLOAD_REF_RE)].map((match) => match[1]!));
}

/** A ledger row that grants remote reads: a parseable, non-private session turn. */
function continuityRowIsShareable(line: string): boolean {
  try {
    const row = JSON.parse(line) as { private?: unknown; kind?: unknown };
    return row.kind === "session_turn" && row.private !== true;
  } catch {
    return false;
  }
}
