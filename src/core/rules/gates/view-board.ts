/**
 * The board family's names and the one owned-path predicate (change
 * task-board, WP4; design D13 "Owned names", "A name already taken",
 * "Files and levels", D26 `board-names.ts`).
 *
 *  - **The names.** In the view folder: `board.md`, `board.base`, the
 *    folder `board-cards/` (item notes, D18) and the folder
 *    `board-projects/` (project pages, D22), or each with the prefix
 *    `o2b-` when a name was already taken on the first render.
 *  - **The predicate.** {@link isBoardFamilyPath} decides membership from
 *    the path alone (it reads no render record, no file and no store), so
 *    it matches the plain and the prefixed names alike: a family file,
 *    its sync-conflict copies, the view's temp files at the folder's top,
 *    and every name inside the family's two folders. The names are owned
 *    only inside the view folder; at the vault root only when the vault
 *    root is the view folder. The predicate folds case itself on every
 *    platform (unlike the vault guard's own folding, which folds only on
 *    Windows and macOS) and compares names in NFC, since some file
 *    systems return decomposed names.
 *  - **Project page names.** {@link projectPageName}: the project key cut
 *    at forty code units without splitting a surrogate pair, then `-` and
 *    the first six characters of the lower-case base32 SHA-256 of the
 *    whole key, so two keys that share their first forty characters get
 *    different files, no name differs from another only by case, and no
 *    Windows reserved name can form (`con` becomes `con-<hash>`).
 *
 * Imported only by `vault-guard.ts`, the intake, `board-family.ts` and
 * `board-check.ts`; the page, note and base modules receive every name
 * from `board-family.ts` as values.
 */

import { createHash } from "node:crypto";
import { posix } from "node:path";

import { syncConflictOriginalName } from "../../brain/ledger-shards.ts";
import {
  VIEW_BOARD_BASE,
  VIEW_BOARD_CARDS_DIR,
  VIEW_BOARD_PAGE,
  VIEW_BOARD_PREFIX,
  VIEW_BOARD_PROJECTS_DIR,
  VIEW_TEMP_PREFIX,
} from "./view-names.ts";

/** The family's four names, plain or prefixed. */
export interface BoardFamilyNames {
  readonly page: string;
  readonly base: string;
  readonly cardsDir: string;
  readonly projectsDir: string;
}

/** The family's names: plain, or each with the prefix (design D13 "A name already taken"). */
export function boardFamilyNames(prefixed: boolean): BoardFamilyNames {
  const prefix = prefixed ? VIEW_BOARD_PREFIX : "";
  return {
    page: `${prefix}${VIEW_BOARD_PAGE}`,
    base: `${prefix}${VIEW_BOARD_BASE}`,
    cardsDir: `${prefix}${VIEW_BOARD_CARDS_DIR}`,
    projectsDir: `${prefix}${VIEW_BOARD_PROJECTS_DIR}`,
  };
}

const FAMILIES = [boardFamilyNames(false), boardFamilyNames(true)];

/** The family's files at the view folder's top, case-folded. */
const FAMILY_FILES: ReadonlySet<string> = new Set(
  FAMILIES.flatMap((names) => [names.page, names.base]).map((name) => name.toLowerCase()),
);

/** The family's folders at the view folder's top, case-folded. */
const FAMILY_DIRS: ReadonlySet<string> = new Set(
  FAMILIES.flatMap((names) => [names.cardsDir, names.projectsDir]).map((name) =>
    name.toLowerCase(),
  ),
);

/** A path as the predicate compares it: forward slashes, NFC, normalised, case-folded. */
function comparable(path: string): string {
  const normal = posix.normalize(path.replaceAll("\\", "/").normalize("NFC")).toLowerCase();
  const trimmed = normal.replace(/\/+$/, "");
  return trimmed === "." ? "" : trimmed;
}

/**
 * The spellings of `path` under which a file system may open one file,
 * each in one comparable form: canonical composition, no character a file
 * system ignores, one case (upper then lower, letter by letter, so a
 * letter with two lower forms has one wherever it stands in the name), and
 * every component as written and as Windows opens it.
 * The guard of the view folder compares with it on every platform, since
 * a vault syncs to machines that read names by other rules.
 */
export function openedSpellings(path: string): ReadonlySet<string> {
  const plain = comparable(path.replace(/\p{Default_Ignorable_Code_Point}/gu, ""));
  // Composed again last: a letter with no upper form of its own comes back in parts.
  const folded = Array.from(plain.toUpperCase(), (letter) => letter.toLowerCase())
    .join("")
    .normalize("NFC");
  return new Set([folded, folded.split("/").map(openedName).join("/")]);
}

/** Whether a top-level `name` (case-folded) is a family file, one of its conflict copies, or a view temp file. */
function isFamilyFileName(name: string): boolean {
  if (FAMILY_FILES.has(name) || name.startsWith(VIEW_TEMP_PREFIX)) return true;
  // Only the forms the sync tools of the design write (`.sync-conflict-<stamp>`
  // and ` (conflicted copy <date>)`): a user's `board (draft).md` is no copy
  // of the board page (review of WP2, finding 10).
  const original = syncConflictOriginalName(name);
  return original !== null && FAMILY_FILES.has(original);
}

/**
 * Whether `relPath` is one of the board family's owned names in the view
 * folder `viewRel` (both relative to one base, the vault: `viewRel` is
 * `""` when the view folder is the vault root). Pure: from the path alone.
 */
export function isBoardFamilyPath(viewRel: string, relPath: string): boolean {
  const view = comparable(viewRel);
  // Every component as Windows opens it, the view folder's too (review of
  // the WP8 fixes, finding 8).
  const path = comparable(relPath).split("/").map(openedName).join("/");
  let inside: string;
  if (view === "") inside = path;
  else if (path.startsWith(`${view}/`)) inside = path.slice(view.length + 1);
  else return false;
  if (inside === "" || inside === ".." || inside.startsWith("../")) return false;
  const parts = inside.split("/");
  if (FAMILY_DIRS.has(parts[0]!)) return true;
  return parts.length === 1 && isFamilyFileName(parts[0]!);
}

/**
 * A path component as Windows opens it (review of WP8, finding 7):
 * anything from a colon is a stream name, and trailing dots and spaces are
 * dropped, so `board.md.`, `board.md ` and `board.md::$DATA` open
 * `board.md`. Cut on every platform, so a name is owned the same way
 * wherever the vault syncs to. A parent or current step, and a component
 * the cut would empty, stay as they are. An 8.3 short name is not
 * recognised (design Limits 31).
 */
function openedName(name: string): string {
  if (name === "." || name === "..") return name;
  const colon = name.indexOf(":");
  const opened = (colon === -1 ? name : name.slice(0, colon)).replace(/[. ]+$/u, "");
  return opened === "" ? name : opened;
}

/** The longest slug of a project page name, in UTF-16 code units (design D13). */
const PROJECT_SLUG_MAX_UNITS = 40;

/** Characters of the hash a project page name ends with. */
const PROJECT_HASH_CHARS = 6;

/** The lower-case base32 alphabet (RFC 4648): letters and digits only. */
const BASE32_ALPHABET = "abcdefghijklmnopqrstuvwxyz234567";

/** The lower-case base32 form of `bytes`. */
function base32(bytes: Uint8Array): string {
  let out = "";
  let buffer = 0;
  let bits = 0;
  for (const byte of bytes) {
    buffer = ((buffer << 8) | byte) & 0xffff;
    bits += 8;
    while (bits >= 5) {
      out += BASE32_ALPHABET[(buffer >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += BASE32_ALPHABET[(buffer << (5 - bits)) & 31];
  return out;
}

/**
 * The file name, without `.md`, of the project page of the project key
 * `key` in `board-projects/` (design D13 "Files and levels").
 */
export function projectPageName(key: string): string {
  // A project key is already lower case, letters, combining marks, digits and `-` (D4);
  // anything else is replaced, so no character a file system refuses can occur.
  const safe = key
    .normalize("NFC")
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}-]/gu, "-");
  let slug = safe.slice(0, PROJECT_SLUG_MAX_UNITS);
  const last = slug.charCodeAt(slug.length - 1);
  if (slug.length > 0 && last >= 0xd800 && last <= 0xdbff) slug = slug.slice(0, -1);
  const hash = base32(createHash("sha256").update(key, "utf8").digest()).slice(
    0,
    PROJECT_HASH_CHARS,
  );
  return `${slug}-${hash}`;
}

/** Characters of an item's key (design D13.5). */
const ITEM_KEY_CHARS = 12;

/**
 * The key of a board item (design D13.5): the first twelve characters of
 * the lower-case base32 SHA-256 of its identity, letters and digits only,
 * stable across renders and machines. It names the item's note.
 */
export function boardItemKey(identity: string): string {
  return base32(createHash("sha256").update(identity, "utf8").digest()).slice(0, ITEM_KEY_CHARS);
}

/** The note file name of the item whose key is `key`, in the family's cards folder (design D18). */
export function boardNoteName(key: string): string {
  return `${VIEW_BOARD_PREFIX}${key}.md`;
}

/** Whether `name` (NFC) has the exact shape of a card note the family writes. */
export function isBoardNoteName(name: string): boolean {
  return /^o2b-[a-z2-7]{12}\.md$/u.test(name);
}

/** Whether `name` (NFC) has the exact shape of a project page the family writes. */
export function isProjectPageFileName(name: string): boolean {
  return /^[\p{L}\p{M}\p{N}-]{0,40}-[a-z2-7]{6}\.md$/u.test(name);
}

/**
 * Which entry of the view folder takes a family name (review of WP15 and
 * WP16, finding 6): `entries` are the names the view folder holds, as
 * listed; a family name is taken by the entry equal to it under the
 * predicate's own comparison (NFC, case folded, as Windows opens it), on
 * every platform and whoever wrote the entry. The answer is that entry's
 * name, or `null` when the name is free. Pure: the caller lists the folder.
 */
export function entryTaking(entries: Iterable<string>): (name: string) => string | null {
  const byKey = new Map<string, string>();
  for (const entry of entries) {
    const key = openedName(comparable(entry));
    if (!byKey.has(key)) byKey.set(key, entry);
  }
  return (name) => byKey.get(openedName(comparable(name))) ?? null;
}

/** The names the family uses, and whether they are the prefixed set. */
export interface BoardFamilyChoice {
  readonly names: BoardFamilyNames;
  readonly prefixed: boolean;
}

/** Whether `page` (relative to the view folder) is one of the files of `names`. */
function ownedBy(names: BoardFamilyNames, page: string): boolean {
  return (
    page === names.page ||
    page === names.base ||
    page.startsWith(`${names.cardsDir}/`) ||
    page.startsWith(`${names.projectsDir}/`)
  );
}

/**
 * The names the family uses (design D13 "A name already taken"): the set
 * a render record of this store already names, for good; on the first
 * render the plain set when none of its names is taken in the view
 * folder, else the prefixed set when none of its names is; `null` when
 * both are taken (there is no vault board, and doctor says so).
 * `recordedPages` are the pages of this store's render records, relative
 * to the view folder; `taken` says whether a name exists there.
 */
export function chooseBoardFamilyNames(
  recordedPages: Iterable<string>,
  taken: (name: string) => boolean,
): BoardFamilyChoice | null {
  const plain = boardFamilyNames(false);
  const prefixed = boardFamilyNames(true);
  const pages = [...recordedPages];
  if (pages.some((page) => ownedBy(plain, page))) return { names: plain, prefixed: false };
  if (pages.some((page) => ownedBy(prefixed, page))) return { names: prefixed, prefixed: true };
  const free = (names: BoardFamilyNames): boolean =>
    ![names.page, names.base, names.cardsDir, names.projectsDir].some(taken);
  if (free(plain)) return { names: plain, prefixed: false };
  if (free(prefixed)) return { names: prefixed, prefixed: true };
  return null;
}
