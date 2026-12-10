/**
 * Obsidian and the vault board's page for "show the board" (change
 * task-board, WP18; design D11.2, D11.3, D13; spec board-show "Obsidian
 * opens the board without piling up tabs", "Only the common board opens
 * as the Bases file").
 *
 *  - **Present** ({@link obsidianPresent}): the view folder lies inside
 *    the configured vault, the vault root holds `.obsidian/`, and the
 *    per-user `obsidian.json` exists in one of the platform's places. Only
 *    existence is checked; no file's contents are read.
 *  - **The page** ({@link vaultBoardPage}): the vault board's file of the
 *    selected board (`board.md` for the common board, the project's page
 *    for a project board, the plain names or the prefixed ones), when a
 *    render record of this store names it ({@link renderedViewPages}), it
 *    is a regular file and its frontmatter names this store (`o2b_store`);
 *    the vault has no page for the no-project board or a topic's board.
 *    `board.base` is offered only when a render record names it too
 *    (review of WP18, finding 4). Only the page's frontmatter store and
 *    whether it holds an item line are read.
 *  - **Reads** (review of WP18, finding 3): every file read or looked at
 *    in the vault or in Obsidian's configuration is taken only as a
 *    regular file or a directory itself, no link followed, a file read
 *    with a size bound and nothing waited for (`regular-file.ts`); a link,
 *    a FIFO, a device or an oversized file is not there.
 *  - **The target** ({@link obsidianTarget}): for the common board only,
 *    `board.base` instead of `board.md` by the machine setting, or under
 *    `auto` when the vault does not enable the Kanban plugin, enables
 *    Bases, has notes on and holds `board.base`; a project board always its
 *    page. A file is chosen only after its existence is checked.
 *  - **The link** ({@link obsidianLink}): `obsidian://open?path=` and the
 *    page's absolute path, encoded, with no pane type, so Obsidian replaces
 *    its last active tab. The path is one the product built from fixed
 *    names; nothing of a card reaches it.
 */

import { join } from "node:path";

import type { StoreHandle } from "../store/store-open.ts";
import { isPathInsideResolved } from "../store/store-paths.ts";
import { boardFamilyNames, projectPageName } from "../view/board-names.ts";
import { catchUpWhere } from "../view/catch-up.ts";
import { VIEW_RENDER_KIND } from "../view/constants.ts";
import { matchFrontmatterBlock } from "../vault.ts";
import { isOwnDirectory, isOwnRegularFile, readOwnRegularFile } from "./regular-file.ts";
import type { BoardObsidianPage } from "./machine-settings.ts";
import type { BoardLevel } from "./projection.ts";

/** The per-user Obsidian configuration file's places for `platform` (design D11.2). */
export function obsidianConfigPlaces(
  platform: NodeJS.Platform,
  env: Readonly<Record<string, string | undefined>>,
  home: string,
): string[] {
  const file = "obsidian.json";
  if (platform === "darwin")
    return [join(home, "Library", "Application Support", "obsidian", file)];
  if (platform === "win32") {
    const appData = env["APPDATA"] ?? "";
    return appData === "" ? [] : [join(appData, "obsidian", file)];
  }
  const xdg = env["XDG_CONFIG_HOME"] ?? "";
  return [
    join(xdg === "" ? join(home, ".config") : xdg, "obsidian", file),
    join(home, ".var", "app", "md.obsidian.Obsidian", "config", "obsidian", file),
    join(home, "snap", "obsidian", "current", ".config", "obsidian", file),
  ];
}

/** The most of a plugin list the vault's Obsidian configuration is read for. */
const PLUGIN_LIST_MAX_BYTES = 256 * 1024;

/** The view-relative pages the render records of `store` name (its view's own records). */
export function renderedViewPages(store: StoreHandle): ReadonlySet<string> {
  const read = catchUpWhere(store, (record) => record.kind === VIEW_RENDER_KIND);
  const pages = new Set<string>();
  for (const record of read.records.get("shared") ?? []) {
    const page = record.body["page"];
    if (typeof page === "string") pages.add(page);
  }
  return pages;
}

/** Whether Obsidian is present for the view folder (see the module docblock). */
export function obsidianPresent(options: {
  readonly vault: string | null;
  readonly viewDir: string | null;
  readonly platform: NodeJS.Platform;
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly home: string;
}): boolean {
  const { vault, viewDir } = options;
  if (vault === null || viewDir === null) return false;
  if (!isPathInsideResolved(viewDir, vault, process.platform)) return false;
  if (!isOwnDirectory(join(vault, ".obsidian"))) return false;
  return obsidianConfigPlaces(options.platform, options.env, options.home).some(isOwnRegularFile);
}

/** The vault board's page of a board level, or why there is none (design D11 row 6). */
export type VaultBoardPage =
  | {
      readonly present: true;
      /** The page's absolute path. */
      readonly path: string;
      /** `board.base` beside it, with the same names, when a render record names it; else `null`. */
      readonly base: string | null;
      /** Whether the page holds at least one item line. */
      readonly showsItems: boolean;
    }
  | { readonly present: false; readonly reason: VaultPageMissing };

/** Why the vault board's page is missing. */
export type VaultPageMissing =
  | "no-view-folder"
  | "vault-board-off"
  | "no-page-for-level"
  | "not-rendered"
  | "not-this-store";

/** At most this many bytes of a page are read: its frontmatter and its first lines. */
const PAGE_HEAD_BYTES = 64 * 1024;

/** The store a page's frontmatter names (`o2b_store`), or `null`. */
function pageStore(text: string): string | null {
  // The block boundary is the shared parser's (`matchFrontmatterBlock`),
  // not a private lazy-fence regex: on the empty fence pair
  // `formatFrontmatter({})` writes, a private regex scans past the pair
  // and can lift an `o2b_store:` line out of the body the parser reads
  // as body, claiming another store's board page as this one's.
  const fm = matchFrontmatterBlock(text);
  if (fm === null) return null;
  const line = /^o2b_store:\s*"?([^"\r\n]*?)"?\s*$/mu.exec(fm.block);
  return line === null ? null : line[1]!;
}

/** The vault board's page of `level` in `viewDir` for the store `storeId` (see the module docblock). */
export function vaultBoardPage(options: {
  readonly viewDir: string | null;
  readonly storeId: string;
  readonly level: BoardLevel;
  readonly vaultBoard: boolean;
  /** The view-relative pages this store's render records name ({@link renderedViewPages}). */
  readonly rendered: () => ReadonlySet<string>;
}): VaultBoardPage {
  const { viewDir, level } = options;
  if (level.kind === "topic" || level.kind === "no-project") {
    return { present: false, reason: "no-page-for-level" };
  }
  if (viewDir === null) return { present: false, reason: "no-view-folder" };
  if (!options.vaultBoard) return { present: false, reason: "vault-board-off" };
  let foreign = false;
  for (const prefixed of [false, true]) {
    const names = boardFamilyNames(prefixed);
    const rel =
      level.kind === "common"
        ? names.page
        : `${names.projectsDir}/${projectPageName(level.key)}.md`;
    const path = join(viewDir, ...rel.split("/"));
    // A project page's folder is checked too: a link there is not followed (closure finding 7).
    if (level.kind === "project" && !isOwnDirectory(join(viewDir, names.projectsDir))) continue;
    if (!isOwnRegularFile(path) || !options.rendered().has(rel)) continue;
    const text = readOwnRegularFile(path, PAGE_HEAD_BYTES);
    if (text === null || pageStore(text) !== options.storeId) {
      foreign = true;
      continue;
    }
    return {
      present: true,
      path,
      base: options.rendered().has(names.base) ? join(viewDir, names.base) : null,
      showsItems: /^- \[[ xX]\] /mu.test(text),
    };
  }
  return { present: false, reason: foreign ? "not-this-store" : "not-rendered" };
}

/** Whether the vault's community plugins list the Kanban plugin. */
function kanbanEnabled(vault: string): boolean {
  try {
    const text = readOwnRegularFile(
      join(vault, ".obsidian", "community-plugins.json"),
      PLUGIN_LIST_MAX_BYTES,
      { whole: true },
    );
    if (text === null) return false;
    const list = JSON.parse(text) as unknown;
    return Array.isArray(list) && list.includes("obsidian-kanban");
  } catch {
    return false;
  }
}

/** Whether the vault's core plugins enable Bases: an array holding it, or an object with it `true`. */
function basesEnabled(vault: string): boolean {
  try {
    const text = readOwnRegularFile(
      join(vault, ".obsidian", "core-plugins.json"),
      PLUGIN_LIST_MAX_BYTES,
      { whole: true },
    );
    if (text === null) return false;
    const core = JSON.parse(text) as unknown;
    if (Array.isArray(core)) return core.includes("bases");
    return (
      typeof core === "object" &&
      core !== null &&
      (core as Record<string, unknown>)["bases"] === true
    );
  } catch {
    return false;
  }
}

/** The file Obsidian is asked to open (see the module docblock). */
export function obsidianTarget(options: {
  readonly vault: string;
  readonly viewDir: string;
  readonly level: BoardLevel;
  /** The selected board's page. */
  readonly page: string;
  /** `board.base` with the page's names when a render record names it, else `null`. */
  readonly base: string | null;
  /** `board.vault_notes`. */
  readonly notes: boolean;
  readonly setting: BoardObsidianPage;
}): { readonly path: string; readonly base: boolean } {
  const page = { path: options.page, base: false };
  if (options.level.kind !== "common" || options.setting === "board") return page;
  if (options.base === null || !isOwnRegularFile(options.base)) return page;
  if (options.setting === "base") return { path: options.base, base: true };
  const auto = !kanbanEnabled(options.vault) && basesEnabled(options.vault) && options.notes;
  return auto ? { path: options.base, base: true } : page;
}

/** Obsidian's link that opens `path` in its last active tab: no pane type (design D11.3). */
export function obsidianLink(path: string): string {
  return `obsidian://open?path=${encodeURIComponent(path)}`;
}
