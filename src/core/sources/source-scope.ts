/**
 * A folder of sources as the scope of a forget: which targets lie in it, what
 * its plan is made of, and the hash that names the plan. `source-cleanup.ts`
 * traces, plans and removes; it loads this file only when a folder is forgotten.
 *
 * A target lies in the folder when it is written as a place in the vault and
 * its real place is below that of the folder, whatever spelling named it. A
 * bare name never does: after a namesake was deleted it can point at the wrong
 * file.
 */
import { createHash } from "node:crypto";
import { readFileSync, statSync } from "node:fs";
import { isAbsolute, join, posix, relative } from "node:path";

import { brainDirs } from "../brain/paths.ts";
import { BRAIN_ROOT_REL } from "../fs/index.ts";
import { realVaultRelative, toPosix, vaultRelative } from "../path-safety.ts";
import { foldSignals, SIGNAL_REMOVED_KIND, SIGNAL_STATE_KIND } from "../store/fold-signals.ts";
import { brainRelOfEntry } from "../store/lane-paths.ts";
import { isPrivatePageFile } from "../store/private-page.ts";
import { configuredStore } from "../store/read/store-entities.ts";
import { readStreamRecords } from "../store/read/stream-read.ts";
import { STORE_PARTITIONS, type StorePartition, type StoreRecord } from "../store-engine/index.ts";
import { insideWithheldSkill } from "../vault.ts";
import { vaultShapedIdentity } from "./intake/source-trust.ts";

/** How a target stands to the folder: a file in it, one that only partly reads as such, or none. */
export type FolderPlace = "whole" | "part" | "none";

/** A page of the plan, as the plan names it. */
export interface PlannedPage {
  /** Its path below the vault. */
  readonly path: string;
  readonly id: string;
  /** What it is, by the folder it lies in. */
  readonly kind: string;
}

/** What names the state of one page of the plan. */
export interface PageMark {
  /** The records or the bytes the page is made of. */
  readonly sum: string;
  /** Whether the private partition holds any of it. */
  readonly private: boolean;
}

/** What the hash of a plan is made of. */
export interface HashedPlan {
  readonly entries: ReadonlyArray<PlannedPage>;
  readonly marks: ReadonlyMap<string, PageMark>;
  /** The rows of the manifest that go, by key, with the hash of the content taken in. */
  readonly rows: ReadonlyMap<string, string>;
  /** The originals with the hash of their bytes. */
  readonly originals: ReadonlyMap<string, string>;
  /** The archived texts that go, by a name that is the hash of the text. */
  readonly archives: ReadonlyArray<string>;
  readonly includeOriginals: boolean;
}

export interface SourceFolder {
  /** The folder, relative to the vault. */
  readonly folder: string;
  /** Where the target of a link, or a path as it stands, lies. */
  readonly placeOf: (target: string) => FolderPlace;
  /** Whether a target is written as a place in the vault. */
  readonly isPlace: (target: string) => boolean;
  /** The state of each page now; a page that is not there has none. */
  readonly marksOf: (
    entries: ReadonlyArray<PlannedPage>,
    storeOnly: boolean,
  ) => ReadonlyMap<string, PageMark>;
  /**
   * The ids of the signals the store has forgotten and that stated sources of
   * this folder only. A run that stopped behind its signals leaves the rules
   * that rested on them, and nothing else tells whose they were.
   */
  readonly forgottenSignals: (
    inFolder: (link: string) => boolean,
  ) => ReadonlyMap<string, ForgottenSources>;
  readonly hashOf: (plan: HashedPlan) => string;
}

/** What a forgotten signal stated as its sources. */
export interface ForgottenSources {
  /** The entries of its `source` list. */
  readonly links: ReadonlyArray<string>;
  /** The path of the session it came from, when that is a file of the folder. */
  readonly files: ReadonlyArray<string>;
}

/** A folder that is no scope, with the reason. */
export interface RefusedFolder {
  readonly refused: string;
}

const HEADING_MARK = "#";
/** A name no page has; put below a folder it asks how a file there would be read. */
const PROBE = "x";

const isBelow = (path: string, folder: string): boolean => path.startsWith(`${folder}/`);
const sha256 = (data: string | Uint8Array): string =>
  createHash("sha256").update(data).digest("hex");

/** The folder `asked` names, or why it cannot be forgotten. */
export function sourceFolder(vault: string, asked: string): SourceFolder | RefusedFolder {
  const place = folderPlace(vault, asked);
  if (typeof place !== "string") return place;
  let real: string | null;
  try {
    real = realVaultRelative(vault, place);
  } catch {
    real = null;
  }
  if (real === null) return outside(asked);
  const brain = vaultRelative(brainDirs(vault).brain, vault);
  const realBrain = realVaultRelative(vault, brain) ?? brain;
  for (const [folder, core] of [
    [place, brain],
    [real, realBrain],
  ] as const) {
    if (folder === core || isBelow(folder, core) || isBelow(core, folder)) {
      return refused(asked, `${brain}/ is the brain itself, not a folder of sources`);
    }
  }
  if (statSync(join(vault, place), { throwIfNoEntry: false })?.isDirectory() === false) {
    return refused(asked, "it is a file; forget it without --folder");
  }
  return folderScope(vault, place, real);
}

const refused = (asked: string, reason: string): RefusedFolder => ({
  refused: `${JSON.stringify(asked)} cannot be forgotten as a folder: ${reason}`,
});
const outside = (asked: string): RefusedFolder => refused(asked, "it lies outside the vault");

/** The folder as a path below the vault, read as the path of a source in it would be. */
function folderPlace(vault: string, asked: string): string | RefusedFolder {
  const written = toPosix(isAbsolute(asked) ? relative(vault, asked) : asked.trim());
  if (isAbsolute(written)) return outside(asked);
  const plain = posix.normalize(written).replace(/\/+$/u, "");
  if (plain === "" || plain === ".") return refused(asked, "it is the vault itself");
  if (plain === ".." || plain.startsWith("../")) return outside(asked);
  const probe = vaultShapedIdentity(vault, `${plain}/${PROBE}`);
  if (probe !== null) return probe.slice(0, -(PROBE.length + 1));
  // The shape is refused for a first part with a dot or a scheme, and for a
  // place a link carries out of the vault.
  return plain.split("/")[0]!.includes(".") || written.includes("//") || plain.includes(":")
    ? refused(asked, "it reads like the address of a site")
    : outside(asked);
}

function folderScope(vault: string, folder: string, realFolder: string): SourceFolder {
  const known = new Map<string, FolderPlace>();
  /** The place of one reading of a target. */
  const readingAt = (target: string): FolderPlace => {
    const path = vaultShapedIdentity(vault, target);
    if (path === null) return "none";
    let real: string | null;
    try {
      real = realVaultRelative(vault, path);
    } catch {
      real = null;
    }
    if (real !== null && isBelow(real, realFolder)) return "whole";
    return isBelow(path, folder) ? "part" : "none";
  };
  const ownMarks = folder.split(HEADING_MARK).length - 1;
  /** The target in full and before each `#` that is not one of the folder's own. */
  const readings = (target: string): string[] => {
    const full = target.trim();
    const parts = full.split(HEADING_MARK);
    const cut = parts.map((_, at) => parts.slice(0, at).join(HEADING_MARK).trim());
    // A name can begin with the mark: what stands before it is then a folder, no file.
    const isName = (path: string): boolean => path !== "" && !path.endsWith("/");
    return [full, ...cut.slice(ownMarks + 1).filter(isName)];
  };
  const placeOf = (target: string): FolderPlace => {
    let place = known.get(target);
    if (place === undefined) {
      const found = new Set(readings(target).map(readingAt));
      place = found.size === 1 ? [...found][0]! : "part";
      known.set(target, place);
    }
    return place;
  };
  const isPlace = (target: string): boolean => vaultShapedIdentity(vault, target) !== null;
  return {
    folder,
    placeOf,
    isPlace,
    marksOf: (entries, storeOnly) => (storeOnly ? recordMarks(entries) : fileMarks(vault, entries)),
    forgottenSignals: (inFolder) =>
      forgottenSignals(inFolder, (file) => (isPlace(file) ? placeOf(file) === "whole" : null)),
    hashOf: (plan) => hashOf(folder, plan),
  };
}

const sorted = (map: ReadonlyMap<string, string>): ReadonlyArray<readonly [string, string]> =>
  [...map].toSorted(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));

function hashOf(folder: string, plan: HashedPlan): string {
  const entries = new Map(
    plan.entries.map(({ path, kind, id }) => [
      path,
      JSON.stringify([kind, id, plan.marks.get(path)?.sum ?? null]),
    ]),
  );
  return sha256(
    JSON.stringify([
      folder,
      plan.includeOriginals,
      sorted(entries),
      sorted(plan.rows),
      sorted(plan.originals),
      plan.archives.toSorted(),
    ]),
  );
}

function fileMarks(vault: string, entries: ReadonlyArray<PlannedPage>): Map<string, PageMark> {
  const marks = new Map<string, PageMark>();
  const ofSkill = insideWithheldSkill(vault);
  for (const { path } of entries) {
    const file = join(vault, path);
    try {
      marks.set(path, {
        sum: sha256(readFileSync(file)),
        private: isPrivatePageFile(file, vault, ofSkill),
      });
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== "ENOENT") throw err;
    }
  }
  return marks;
}

/** Every record of the store's entries, with the partition that holds it. */
function storeRecords(): Array<{
  readonly partition: StorePartition;
  readonly record: StoreRecord;
}> {
  const store = configuredStore();
  if (store === null) return [];
  return STORE_PARTITIONS.filter((partition) => store.partitions.has(partition)).flatMap(
    (partition) =>
      readStreamRecords(store.root, partition, { stream: "events" }).records.map((record) => ({
        partition,
        record,
      })),
  );
}

/** What a record is about, in the words of a plan's entry: a rule, a signal, or the page of a lane. */
function subjectOf({ kind, body }: StoreRecord): string | null {
  const text = (field: string): string | null =>
    typeof body[field] === "string" ? body[field] : null;
  if (kind === SIGNAL_STATE_KIND || kind === SIGNAL_REMOVED_KIND) return text("signal");
  if (text("preference") !== null) return text("preference");
  const [lane, entry] = [text("lane"), text("entry")];
  return lane !== null && entry !== null
    ? posix.join(BRAIN_ROOT_REL, brainRelOfEntry(lane, entry))
    : text("id");
}

function recordMarks(entries: ReadonlyArray<PlannedPage>): Map<string, PageMark> {
  if (entries.length === 0) return new Map();
  const records = new Map<string, string[]>();
  const closed = new Set<string>();
  for (const { partition, record } of storeRecords()) {
    const subject = subjectOf(record);
    if (subject === null) continue;
    const ids = records.get(subject) ?? [];
    ids.push(`${partition} ${record.id}`);
    records.set(subject, ids);
    if (partition === "private") closed.add(subject);
  }
  const marks = new Map<string, PageMark>();
  for (const { path, id, kind } of entries) {
    // The store keys a rule by `pref-<slug>` in both of its lives.
    const rule = kind === "preference" || kind === "retired" ? id.replace(/^ret-/u, "pref-") : id;
    const subject = [path, rule].find((name) => records.has(name));
    if (subject === undefined) continue;
    marks.set(path, {
      sum: sha256(JSON.stringify(records.get(subject)!.toSorted())),
      private: closed.has(subject),
    });
  }
  return marks;
}

/**
 * `sessionIn` says of the session a signal came from whether it is a file of the
 * folder, and `null` when it is no file of the vault: then it is no source, as
 * for a signal that is still there.
 */
function forgottenSignals(
  inFolder: (link: string) => boolean,
  sessionIn: (session: string) => boolean | null,
): ReadonlyMap<string, ForgottenSources> {
  const records = storeRecords().map(({ record }) => record);
  const { removed, signals } = foldSignals(records);
  const stated = new Map<string, { links: string[]; sessions: string[] }>();
  for (const record of records) {
    const id = subjectOf(record);
    if (id === null || !removed.has(id) || signals.has(id)) continue;
    const { frontmatter, fields } = record.body as Record<string, Record<string, unknown>>;
    const said = (field: string): string[] =>
      [frontmatter?.[field], fields?.[field]]
        .flat()
        .filter((one): one is string => typeof one === "string");
    const known = stated.get(id) ?? { links: [], sessions: [] };
    known.links.push(...said("source"));
    known.sessions.push(...said("session_ref"));
    stated.set(id, known);
  }
  return new Map(
    [...stated].flatMap(([id, { links, sessions }]) => {
      const files = sessions.filter((session) => sessionIn(session) !== null);
      const isOfFolder =
        links.length + files.length > 0 &&
        links.every(inFolder) &&
        files.every((file) => sessionIn(file) === true);
      return isOfFolder ? [[id, { links, files }] as const] : [];
    }),
  );
}
