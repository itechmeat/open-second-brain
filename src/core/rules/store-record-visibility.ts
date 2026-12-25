/**
 * The visibility of a store record that a reference names (design D14
 * item 18, task 2.10). On a store-only machine a preference or a signal is
 * a record of the folds, not a file: a reference to one resolves to the
 * path its page would have (`artifact-ref-resolve.ts`), and no file is
 * there to read. The reach and ownership views ask here first, so such a
 * record is judged by its own partition and fields:
 *
 *  - at a reach: a record of the `private` partition, or one whose fields
 *    reserve it (`visibility:` or an informal privacy marker), is withheld
 *    below local reach; a shared record is readable like an open page;
 *  - under an owner scope: the record's `owner:` field, by the rule a
 *    page's `owner:` follows.
 *
 * Any other path (`undefined` from the lookup) is a vault page and keeps
 * its file-based judgement. The page views are built once per view.
 */

import { isOwnerVisible, pageOwner } from "../paths/index.ts";
import type { ArtifactRef, ArtifactRefView } from "../brain/artifact-ref-view.ts";
import { remoteDenyVisibilityTokens } from "../paths/index.ts";
import { isRemotelyReadable, REMOTE_DENY_VISIBILITY_TOKEN } from "../paths/index.ts";
import type { TransportReach } from "../paths/index.ts";
import { memoryEntities, memoryFromStore } from "../store/read/memory-ids.ts";
import { type StoreMemoryPage, storeRecordPages } from "./memory-pages.ts";
import { join } from "node:path";
import { laneEntryInPrivate, lanePagesInStore } from "../store/lane-entry-store.ts";
import { laneVaultRoot, readLanePage } from "../store/lane-pages.ts";
import {
  artifactRefScope,
  laneRefMatch,
  namedPagesOf,
  storeLaneEntryAt,
  unreadRecords,
} from "../brain/artifact-ref-resolve.ts";
import { ensureInsideVault } from "../path-safety.ts";
import { BRAIN_ROOT_REL } from "../fs/index.ts";
import {
  ANCHORED_WIKILINK_RE,
  stripBrainIdPrefix,
  stripWikilinkDecoration,
} from "../brain/wikilink.ts";

/**
 * The store record whose page would sit at a vault-relative path: a memory
 * record, or a lane entry the store holds (design D6 item 2), judged by
 * its fields and its partition.
 */
export type StoreRecordLookup = (rel: string) => VisibilityRecord | undefined;

/**
 * A lookup over the store's records, or `null` on a machine that reads
 * neither its memory records nor its lane pages from the store. After the
 * memory records, a `Brain/` path that names a lane entry of the fold of
 * every partition answers with that entry's fields and its partition
 * (`laneEntryInPrivate`; a failed question answers private).
 */
export function storeRecordLookup(vault: string | null): StoreRecordLookup | null {
  const root = vault ?? laneVaultRoot(null);
  const memory = vault === null || memoryFromStore(vault);
  let lanes: boolean;
  try {
    lanes = lanePagesInStore(root);
  } catch {
    lanes = false;
  }
  if (!memory && !lanes) return null;
  let byRel: Map<string, StoreMemoryPage> | null = null;
  return (rel) => {
    const spelled = rel.replace(/\\/g, "/");
    if (memory) {
      const all = () => privateLast(storeRecordPages(vault, { signalStates: "all" }));
      byRel ??= new Map(all().map((page) => [page.rel, page] as const));
      const page = byRel.get(spelled);
      if (page !== undefined) return page;
    }
    return lanes ? (storeLaneEntryAt(root, spelled) ?? undefined) : undefined;
  };
}

/** The pages in the order in which a map by name keeps the private one of two (fail closed). */
const privateLast = (pages: ReadonlyArray<StoreMemoryPage>): StoreMemoryPage[] =>
  pages.toSorted((a, b) => Number(a.private) - Number(b.private));

/**
 * What a visibility rule reads of a record: its vault-relative page path,
 * its fields as frontmatter, and whether the store holds it in `private`.
 * A memory record's page and a record-lane page (`lanePageVisible`) both
 * have it, so every view judges both by its own rule. `removed`: a lane
 * path whose entry a record held in `private` removed (`storeLaneEntryAt`),
 * which has no fields.
 */
export type VisibilityRecord = Pick<StoreMemoryPage, "rel" | "meta" | "private"> & {
  readonly removed?: true;
};

/** Whether a store record may be read at `reach`. */
export function isStoreRecordReadableAtReach(
  page: VisibilityRecord,
  reach: TransportReach,
): boolean {
  const tokens = [...remoteDenyVisibilityTokens(page.meta)];
  if (page.private && !tokens.includes(REMOTE_DENY_VISIBILITY_TOKEN)) {
    tokens.push(REMOTE_DENY_VISIBILITY_TOKEN);
  }
  return isRemotelyReadable(tokens, reach);
}

/** Whether a store record is visible under the owner scope `scope`. */
export function isStoreRecordOwnerVisible(page: VisibilityRecord, scope: string): boolean {
  return isOwnerVisible(pageOwner(page.meta), scope);
}

/**
 * A reference view for a machine with no vault (design D14): every memory
 * page is a store record, so a reference resolves to the record it names,
 * by vault-relative page path or by id (`[[pref-x]]`, `pref-x`,
 * `Brain/preferences/pref-x.md`), and `pageVisible` judges it. A
 * reference that names no record names nothing that could be hidden, as a
 * bare id with no artifact on disk does on a vault.
 *
 * `withholdsPrivate`: the caller is below local reach, so a `Brain/` path
 * is judged as the page of the lane entry its lane match names, in
 * whichever spelling named it (an extensionless path), as
 * `artifactRefView` judges it (change `lane-reach-residuals`, design R3).
 */
export function storeRecordRefView(
  pageVisible: (page: VisibilityRecord) => boolean,
  withholdsPrivate = false,
): ArtifactRefView {
  let pages: {
    byRel: Map<string, StoreMemoryPage>;
    byId: Map<string, StoreMemoryPage>;
    bySlug: Map<string, StoreMemoryPage>;
  } | null = null;
  let listed: ReturnType<typeof storeRecordPages> | null = null;
  const allPages = () => (listed ??= privateLast(storeRecordPages(null, { signalStates: "all" })));
  const lookup = (spelled: string): StoreMemoryPage | undefined => {
    if (pages === null) {
      const all = allPages();
      pages = {
        byRel: new Map(all.map((page) => [page.rel, page] as const)),
        byId: new Map(all.map((page) => [page.id, page] as const)),
        // `pref-x` and `ret-x` are one preference: a reference written
        // before a retire (`[[pref-x]]`) still names the retired record.
        bySlug: new Map(
          all
            .filter((page) => page.kind !== "signal")
            .map((page) => [stripBrainIdPrefix(page.id), page] as const),
        ),
      };
    }
    const base = spelled.replace(/^.*\//, "").replace(/\.md$/, "");
    return (
      pages.byRel.get(spelled) ??
      pages.byId.get(base) ??
      (/^(pref|ret)-/.test(base) ? pages.bySlug.get(stripBrainIdPrefix(base)) : undefined)
    );
  };
  // One verdict per lane page per view: a long result list naming the same
  // pages reads and parses each once.
  const laneVerdicts = new Map<string, boolean>();
  let laneScope: ReturnType<typeof artifactRefScope> | null = null;
  const laneVisible = (rel: string): boolean => {
    let verdict = laneVerdicts.get(rel);
    if (verdict === undefined) {
      verdict = lanePageVisible(rel, pageVisible);
      laneVerdicts.set(rel, verdict);
    }
    return verdict;
  };
  const laneMatch = (spelled: string) => {
    const root = laneVaultRoot(null);
    laneScope ??= artifactRefScope(root);
    return laneRefMatch(root, spelled, laneScope);
  };
  const visible = (ref: ArtifactRef): boolean => {
    if (ref === null || ref === undefined || ref.length === 0) return true;
    const spelled = refTarget(ref);
    const page = lookup(spelled);
    if (page !== undefined) return pageVisible(page);
    // A path into `Brain/` that names no memory record is a record-lane
    // page (a decision, a pledge, a tension): judged by its own record's
    // visibility, and hidden when there is none (fail closed). Below local
    // reach the page of the entry the lane match names answers, so an
    // extensionless spelling is judged as its `.md` twin. A bare id that
    // names nothing names nothing that could be hidden.
    if (spelled.startsWith(`${BRAIN_ROOT_REL}/`)) {
      const match = withholdsPrivate ? laneMatch(spelled) : null;
      return laneVisible(match?.kind === "entry" ? match.rel : spelled);
    }
    // A bare id that names no memory record may name a lane entry the
    // store holds (a decision, a source, an entity): judged by that
    // entry's record (design D6 item 3).
    const lane = laneMatch(spelled);
    if (lane.kind === "none") return true;
    // The store cannot say what the reference names: judged as a record
    // of the `private` partition (fail closed).
    if (lane.kind === "unknown") return pageVisible({ rel: spelled, meta: {}, private: true });
    return laneVisible(lane.rel);
  };
  return Object.freeze({
    filtersNothing: false,
    visible,
    row: (...refs: ReadonlyArray<ArtifactRef>) => refs.every(visible),
    keep: <T>(rows: ReadonlyArray<T>, refsOf: (r: T) => ReadonlyArray<ArtifactRef>) =>
      rows.filter((r) => refsOf(r).every(visible)),
    pages: namedPagesOf({
      root: laneVaultRoot(null),
      hasNotes: false,
      names: () => new Set(allPages().map((page) => page.id)),
      heads: allPages,
      unread: () => unreadRecords(memoryEntities({ vault: null })),
    }),
  });
}

/**
 * The target a reference spells, parsed as the vault view and the
 * write-side judge parse it: the anchored wikilink body, alias and anchor
 * removed, POSIX separators.
 */
function refTarget(ref: string): string {
  const anchored = ANCHORED_WIKILINK_RE.exec(ref.trim());
  return stripWikilinkDecoration(anchored === null ? ref : anchored[1]!).replace(/\\/g, "/");
}

/**
 * Whether the record-lane page at `Brain/`-rooted `rel` is visible: its
 * record, judged by the view's own rule (`pageVisible`: the reach, the
 * owner scope, the reader's paths) over its fields and its partition, and
 * hidden when there is none (fail closed). A reference that leaves the
 * `Brain/` tree (a `..` or `.` segment) names no lane page and is hidden
 * without reading anything, so a caller cannot probe the device's files.
 */
function lanePageVisible(rel: string, pageVisible: (page: VisibilityRecord) => boolean): boolean {
  const segments = rel.split("/");
  if (segments.some((segment) => segment === ".." || segment === "." || segment === "")) {
    return false;
  }
  const root = laneVaultRoot(null);
  let page;
  let held: boolean;
  try {
    const path = ensureInsideVault(join(root, ...segments), join(root, BRAIN_ROOT_REL));
    page = readLanePage(root, path);
    held = page !== null && laneEntryInPrivate(root, path);
  } catch {
    return false;
  }
  if (page === null) return false;
  return pageVisible({ rel, meta: page.frontmatter, private: held });
}
