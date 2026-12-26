/**
 * Vault graph export/import (Vault portability suite, Feature 5).
 *
 * `exportVaultGraph` serialises the user's vault pages (excluding the
 * Brain machinery root and the standard ignored dirs) into a stable,
 * sorted `graph.json`: one node per page with its wikilinks and typed
 * relations. Re-export is byte-identical (everything sorted, no
 * timestamps), so the format is a deterministic interchange artifact.
 *
 * The importer (`importVaultGraph`, Feature 5 Task 4) reconstructs page
 * stubs under three conflict modes. It refuses a node per entry rather
 * than aborting the run: an unreadable shape, a path that escapes the
 * vault, and a node whose path or title carries the redactor's
 * placeholder all land in `rejected` while the rest of the graph imports.
 * See {@link hasRedactedIdentity} for why a lost name is a refusal and not
 * a lossy import.
 */

import { existsSync, mkdirSync } from "node:fs";
import { dirname, join, posix, relative } from "node:path";

import {
  editFrontmatterText,
  EXCLUDED_DIRS,
  extractWikilinks,
  FrontmatterEditError,
  isFrontmatterKey,
  listVaultPages,
  matchFrontmatterBlock,
  parseFrontmatter,
  parseFrontmatterText,
  readPageForEdit,
  writeEditedPage,
  formatFrontmatter,
} from "../../vault.ts";
import type { FrontmatterMap } from "../../text/index.ts";
import { endsInsideOpenFence } from "../../text/index.ts";
import {
  extractFrontmatterRelations,
  normalizeRelationTarget,
} from "../../graph/frontmatter-relations.ts";
import { relationFromFrontmatterField } from "../../graph/relation-vocab.ts";
import { REDACTION_PLACEHOLDER } from "../../redactor.ts";
import { BRAIN_ROOT_REL, inCoreFolder } from "../../fs/index.ts";
import { ensureInsideVault } from "../../path-safety.ts";
import { isUnderBrainRoot } from "../paths.ts";
import {
  atomicWriteFileSync,
  isFileDrift,
  isViewPageFile,
  LockedPageError,
  UnreadablePageError,
} from "../../fs-atomic.ts";
import { refusedByBusyLock, withNoteLock } from "../../store/local-lock.ts";
import { realVaultRelative, toPosix } from "../../path-safety.ts";
import { assertVaultIdentityForWrite } from "../vault-identity.ts";
import { MAINTENANCE_LANE_REACH } from "../../paths/index.ts";
import { isLiveWikilinkSpan, maskCodeRegions, RICH_WIKILINK_RE, renderStub } from "../wikilink.ts";
import {
  requirePlatformDirsEnv,
  requirePolicyOperations,
  type PlatformDirsEnv,
} from "../../paths/index.ts";
import type { RuleCallerPort, RulesGatesGroup, RulesVaultMapGroup } from "../../rules/index.ts";

export const GRAPH_VERSION = "1";

/** Typed-relation frontmatter fields (v0.19.0) carried in the graph. */
export const RELATION_FIELDS = ["related", "extends", "contradicts", "superseded_by"] as const;

export interface VaultGraphNode {
  /** Obsidian basename id (wikilink target). */
  readonly id: string;
  /** Vault-relative POSIX path. */
  readonly path: string;
  readonly title: string;
  /** Sorted, de-duplicated wikilink targets in the body. */
  readonly links: ReadonlyArray<string>;
  /** Typed relations -> sorted target lists (only non-empty fields present). */
  readonly relations: Readonly<Record<string, ReadonlyArray<string>>>;
}

export interface VaultGraph {
  readonly version: string;
  readonly nodes: ReadonlyArray<VaultGraphNode>;
}

function stem(path: string): string {
  const base = path.split(/[\\/]/).pop() ?? path;
  return base.replace(/\.md$/i, "");
}

function sortedUnique(values: Iterable<string>): string[] {
  return [...new Set([...values].filter((v) => v.length > 0))].toSorted();
}

function collectRelations(meta: FrontmatterMap): Record<string, ReadonlyArray<string>> {
  const grouped = new Map<string, string[]>();
  for (const edge of extractFrontmatterRelations(meta)) {
    const arr = grouped.get(edge.relation);
    if (arr) arr.push(edge.target);
    else grouped.set(edge.relation, [edge.target]);
  }
  const out: Record<string, ReadonlyArray<string>> = {};
  for (const [relation, targets] of grouped) out[relation] = sortedUnique(targets);
  return out;
}

/**
 * Export every user vault page (Brain machinery excluded) as a stable,
 * sorted graph. Pure and read-only. A page of the human view is left out,
 * since an import refuses it, and named to `onViewPage`.
 */
export function exportVaultGraph(vault: string, onViewPage?: (path: string) => void): VaultGraph {
  const pages = listVaultPages(vault, {
    skipDirs: [...EXCLUDED_DIRS, BRAIN_ROOT_REL],
    reach: MAINTENANCE_LANE_REACH,
  });
  const nodes: VaultGraphNode[] = [];
  for (const page of pages) {
    const path = relative(vault, page.path).split(/[\\/]/).join(posix.sep);
    if (isViewPageFile(page.path)) {
      onViewPage?.(path);
      continue;
    }
    let body: string;
    let meta: FrontmatterMap;
    try {
      const [m, b] = parseFrontmatter(page.path);
      meta = m;
      body = b;
    } catch {
      continue;
    }
    const links = sortedUnique(
      extractWikilinks(body)
        .map((t) => normalizeRelationTarget(t))
        .filter((t): t is string => t !== null),
    );
    nodes.push({
      id: stem(page.path),
      path,
      title: page.title,
      links,
      relations: collectRelations(meta),
    });
  }
  nodes.sort((a, b) =>
    a.id < b.id ? -1 : a.id > b.id ? 1 : a.path < b.path ? -1 : a.path > b.path ? 1 : 0,
  );
  return { version: GRAPH_VERSION, nodes };
}

// ----- Import --------------------------------------------------------------

export type GraphImportMode = "skip" | "overwrite" | "merge";

export interface GraphImportResult {
  readonly created: string[];
  readonly skipped: string[];
  readonly overwritten: string[];
  readonly merged: string[];
  /**
   * Node paths the importer refused: a node whose shape is not readable,
   * one whose path escapes the vault, and one whose path or title carries
   * the redactor's placeholder (see {@link hasRedactedIdentity}).
   */
  readonly rejected: string[];
  /** Those of `rejected` that are pages of the human view, each with why. */
  readonly viewPages: Array<{ readonly path: string; readonly reason: string }>;
  /** Those of `rejected` whose page could not be read, changed without a loss or taken, or that its owner locked, each with why. */
  readonly unreadablePages: Array<{ readonly path: string; readonly reason: string }>;
}

/** Shape the importer reads from a graph node (loosely typed for JSON input). */
interface GraphNodeInput {
  readonly path: string;
  readonly title?: string;
  readonly links?: ReadonlyArray<string>;
  readonly relations?: Readonly<Record<string, ReadonlyArray<string>>>;
}

const isStringArray = (v: unknown): boolean =>
  Array.isArray(v) && v.every((item) => typeof item === "string");

/**
 * Runtime guard for one untrusted JSON node. `path` must be a string;
 * `title` (when present) a string; `links` a string array; `relations`
 * a plain object whose every value is a string array. Anything else is
 * rejected so the import skips it rather than throwing mid-run.
 */
function isValidGraphNode(node: unknown): node is GraphNodeInput {
  if (!node || typeof node !== "object") return false;
  const n = node as Record<string, unknown>;
  if (typeof n["path"] !== "string") return false;
  if (n["title"] !== undefined && typeof n["title"] !== "string") return false;
  if (n["links"] !== undefined && !isStringArray(n["links"])) return false;
  if (n["relations"] !== undefined) {
    const rel = n["relations"];
    if (!rel || typeof rel !== "object" || Array.isArray(rel)) return false;
    if (!Object.values(rel).every((targets) => isStringArray(targets))) return false;
  }
  return true;
}

/**
 * Whether a node lost the identity that names it.
 *
 * A graph node is addressed by its `path` and displayed by its `title`,
 * and {@link REDACTION_PLACEHOLDER} is a single constant: two nodes
 * redacted in the same field are not two anonymous pages, they are one
 * path, and importing both writes the second over the first while
 * reporting two creations. The page a redacted path names cannot be
 * recovered from the bundle, so the node is refused.
 *
 * `links` and `relations` are deliberately NOT checked: those name OTHER
 * pages. A target that no longer resolves is a dangling wikilink, which is
 * the vault's ordinary state and what the stub-scaffolding verb is for -
 * losing a reference is not losing this node's identity.
 */
function hasRedactedIdentity(node: GraphNodeInput): boolean {
  if (node.path.includes(REDACTION_PLACEHOLDER)) return true;
  return node.title !== undefined && node.title.includes(REDACTION_PLACEHOLDER);
}

/**
 * Add to the page at `path` the links and relations it lacks. A relation of
 * the known vocabulary the page has no value for becomes a field when it
 * names one target; every other new target is a link in the text.
 */
function mergeIntoPage(
  path: string,
  title: string,
  links: ReadonlyArray<string>,
  relations: Readonly<Record<string, ReadonlyArray<string>>>,
): void {
  const raw = readPageForEdit(path);
  const [meta, body] = parseFrontmatterText(raw);
  const linked = new Set(normalizedTargets(extractWikilinks(body)));
  const live = liveWikilinks(body);
  const held = extractFrontmatterRelations(meta);
  const changes: Record<string, string> = Object.hasOwn(meta, "title") ? {} : { title };
  const added = new Set<string>();
  const link = (target: string): void => {
    if (linked.has(target)) return;
    // A media target is no link to `extractWikilinks`, so look for a live one.
    const isMedia = extractWikilinks(`[[${target}]]`).length === 0;
    if (isMedia) {
      const present = wikilinkRepresentable(target)
        ? live.targets.has(target)
        : LIVE_WIKILINK_ENDS.some((end) => live.masked.includes(`[[${target}${end}`));
      if (present) return;
    }
    added.add(target);
  };
  for (const target of normalizedTargets(links)) link(target);
  for (const [name, targets] of Object.entries(relations)) {
    const relation = relationFromFrontmatterField(name);
    const own = held.filter((edge) => edge.relation === relation);
    const fresh = normalizedTargets(targets).filter(
      (target) => !own.some((edge) => edge.target === target),
    );
    const key = Object.keys(meta).find((name) => relationFromFrontmatterField(name) === relation);
    // A value that names no page (`"[[#Section]]"`) is a value all the same.
    const free = key === undefined || String(meta[key]) === "";
    if (relation !== null && free && own.length === 0 && fresh.length === 1) {
      changes[key ?? relation] = `[[${fresh[0]}]]`;
      held.push({ relation, target: fresh[0]! });
    } else {
      for (const target of fresh) link(target);
    }
  }
  const lines = [...added].toSorted().map((target) => `- [[${target}]]`);
  const appended = lines.join("\n");
  if (
    added.size > 0 &&
    endsInsideOpenFence([rawBody(raw), appended].filter(Boolean).join("\n\n"))
  ) {
    throw new FrontmatterEditError("its text ends inside an open code fence");
  }
  const next = lines.length === 0 ? body : [body, appended].filter(Boolean).join("\n\n");
  writeEditedPage(path, raw, editFrontmatterText(raw, changes, next), withNoteLock);
}

/** Whether `err` refuses this one page and leaves it as it is, so the import goes on. */
function keepsPageAsItIs(err: unknown): err is Error {
  return (
    err instanceof FrontmatterEditError ||
    err instanceof LockedPageError ||
    err instanceof UnreadablePageError
  );
}

/** How the report names a page an edit refused. */
function leftAsItIs(path: string, err: Error): { path: string; reason: string } {
  return { path, reason: `the page was left as it is: ${err.message}` };
}

const LIVE_WIKILINK_ENDS = ["]]", "|", "#"] as const;
const BYTE_ORDER_MARK = 0xfeff;

/** The body text as written, keeping the indentation `parseFrontmatterText` trims. */
function rawBody(raw: string): string {
  const text = raw.charCodeAt(0) === BYTE_ORDER_MARK ? raw.slice(1) : raw;
  const block = matchFrontmatterBlock(text);
  if (block === null) return text;
  // The matcher folds whitespace after the closing fence into its length;
  // start at the line break before the first body line to keep its indent.
  const start = text.slice(0, block.length).lastIndexOf("\n") + 1;
  return text.slice(start);
}

/** Whether `target` can appear in a wikilink the parser reads back. */
function wikilinkRepresentable(target: string): boolean {
  const link = `[[${target}]]`;
  for (const match of link.matchAll(RICH_WIKILINK_RE)) {
    if (match[0] === link && isLiveWikilinkSpan(link, 0, link.length)) return true;
  }
  return false;
}

interface LiveWikilinks {
  /** `body` with code regions blanked. */
  readonly masked: string;
  /** Normalized targets of its live wikilinks. */
  readonly targets: ReadonlySet<string>;
}

/** Every live wikilink target in `body`, outside code and escapes, read once. */
function liveWikilinks(body: string): LiveWikilinks {
  const masked = maskCodeRegions(body, (region) => " ".repeat(region.length));
  const targets = new Set<string>();
  for (const match of masked.matchAll(RICH_WIKILINK_RE)) {
    if (!isLiveWikilinkSpan(masked, match.index!, match.index! + match[0].length)) continue;
    // In a table cell the alias pipe is written `\|`.
    const target = normalizeRelationTarget(match[1]!.replaceAll("\\|", "|"));
    if (target !== null) targets.add(target);
  }
  return { masked, targets };
}

function normalizedTargets(targets: ReadonlyArray<string>): string[] {
  return [...new Set(targets.map((target) => normalizeRelationTarget(target)))].filter(
    (target): target is string => target !== null,
  );
}

/**
 * Give the page at `path` the title, relations and text of the graph, in its
 * own text: every other field stays as written, block text, nested values and
 * comments included. Relation names come from the bundle, so one outside the
 * known vocabulary never replaces a field the page holds.
 */
function overwritePage(path: string, stub: FrontmatterMap, body: string): void {
  const raw = readPageForEdit(path);
  const [held] = parseFrontmatterText(raw);
  const isRelation = (key: string): boolean => relationFromFrontmatterField(key) !== null;
  const gone = Object.keys(held).filter(isRelation);
  const [given, text] = relationsAsLinks(
    stub,
    body,
    (key) => isRelation(key) || !Object.hasOwn(held, key),
  );
  const changes = { ...Object.fromEntries(gone.map((key) => [key, null])), ...given };
  writeEditedPage(path, raw, editFrontmatterText(raw, changes, text, true), withNoteLock);
}

/**
 * The stub with every relation that cannot be a field of the page turned
 * into a link in the text: one `asField` refuses, or one whose name is no
 * frontmatter key.
 */
function relationsAsLinks(
  stub: FrontmatterMap,
  body: string,
  asField: (key: string) => boolean,
): [FrontmatterMap, string] {
  const fields: FrontmatterMap = {};
  const lines = new Set<string>();
  for (const [key, value] of Object.entries(stub)) {
    if (key === "title" || (isFrontmatterKey(key) && asField(key))) fields[key] = value;
    else lines.add(`- ${String(value)}\n`);
  }
  return [fields, body + [...lines].filter((line) => !body.includes(line)).join("")];
}

/** The view folder guard the imports and the pack uninstall read from their caller. */
export type ViewFolderGuardPort = Pick<RulesGatesGroup, "viewFolderRefusalWith">;

/** The vault map readers, the settings operations and the view folder guard the import reads from its caller. */
export type GraphImportPolicy = Pick<RulesVaultMapGroup, "loadVaultMap" | "resolveTokens"> &
  Pick<RuleCallerPort, "getBrainSettingAt" | "carryOverBrainSetting"> &
  ViewFolderGuardPort;

/** Every member of {@link GraphImportPolicy}, checked before the first read or write. */
export const GRAPH_IMPORT_MEMBERS: ReadonlyArray<keyof GraphImportPolicy> = Object.freeze([
  "loadVaultMap",
  "resolveTokens",
  "getBrainSettingAt",
  "carryOverBrainSetting",
  "viewFolderRefusalWith",
]);

/**
 * Reconstruct vault page stubs from a graph under one conflict mode.
 * `skip` (default) never overwrites and is idempotent; `overwrite`
 * replaces; `merge` adds the wikilinks and relations the existing page
 * lacks and keeps everything else on it.
 * Every write is guarded by {@link ensureInsideVault}.
 */
export function importVaultGraph(
  vault: string,
  // Untrusted input (JSON from a graph.json or a bank bundle); every node
  // is shape-guarded per entry below, so the element type is `unknown`
  // rather than a structural promise the runtime does not enforce.
  graph: { nodes?: ReadonlyArray<unknown> },
  opts: {
    platformDirsEnv: PlatformDirsEnv;
    configPath: string;
    mode?: GraphImportMode;
    policy: GraphImportPolicy;
  },
): GraphImportResult {
  requirePlatformDirsEnv(opts?.platformDirsEnv, "importVaultGraph");
  requirePolicyOperations(opts.policy, GRAPH_IMPORT_MEMBERS, "importVaultGraph");
  // Vault-identity write guard (context-integrity-gates, Unit J).
  assertVaultIdentityForWrite(vault);
  const mode: GraphImportMode = opts.mode ?? "skip";
  const result: GraphImportResult = {
    created: [],
    skipped: [],
    overwritten: [],
    merged: [],
    rejected: [],
    viewPages: [],
    unreadablePages: [],
  };

  const viewRefusalOf = (rel: string): string | null =>
    opts.policy.viewFolderRefusalWith(vault, rel, "a graph import", opts.platformDirsEnv, {
      configPath: opts.configPath,
    });
  const vaultMap = opts.policy.loadVaultMap(
    vault,
    opts.platformDirsEnv,
    opts.configPath,
    opts.policy,
  );
  // Guard the container shape: a non-array `nodes` (string, object, scalar)
  // from untrusted JSON would otherwise throw or mis-iterate. Per-entry
  // validation below still rejects each malformed element.
  const nodes = Array.isArray(graph.nodes) ? graph.nodes : [];
  for (const node of nodes) {
    // Validate the node shape per entry: a single malformed JSON node is
    // rejected and the import continues, instead of throwing and aborting
    // the whole run. `graph` arrives from untrusted JSON, so the static
    // GraphNodeInput type is not a runtime guarantee.
    if (!isValidGraphNode(node)) {
      result.rejected.push(String((node as { path?: unknown })?.path ?? "<invalid-node>"));
      continue;
    }
    // A node whose own name was redacted before it reached this bundle.
    // The export boundary refuses to emit one; a bundle written by an
    // earlier build, or scrubbed by another tool, can still carry it.
    if (hasRedactedIdentity(node)) {
      result.rejected.push(node.path);
      continue;
    }
    // Resolve `{{role}}` tokens in the target path via the vault-map so a
    // portable graph can address user folders abstractly (v0.22.0).
    const relPath = opts.policy.resolveTokens(vaultMap, node.path);
    // The `Brain/` machinery root is not addressable from an untrusted
    // graph bundle, in any mode. `skip` would still CREATE a missing
    // target and `overwrite` rewrites existing files, so without this
    // refusal a bundle could plant or replace standing rules, vault
    // identity, or the write binding's own config - the same wall the
    // note-target envelope applies to every caller-named note write.
    //
    // The wall reads the path the way the filesystem will: separators
    // normalized (`\` is one on Windows), `.`/`..` collapsed
    // (`./Brain/x`, `x/../Brain/x`), and the Brain segment compared
    // case-insensitively (`brain/x` opens `Brain/` on macOS and
    // Windows). A second read after containment checks where the bytes
    // actually land, so a vault folder that is a symlink into `Brain/`
    // does not carry the write past the lexical check.
    // A folder of the fixed core (version control, keys) takes no page
    // either, by name or through such a link.
    if (isUnderBrainRoot(relPath) || inCoreFolder(relPath)) {
      result.rejected.push(node.path);
      continue;
    }
    let path: string;
    try {
      path = ensureInsideVault(join(vault, relPath), vault);
    } catch {
      result.rejected.push(node.path);
      continue;
    }
    // A landing path that cannot be resolved (a note used as a folder, a
    // link loop, an unreadable folder) is rejected like any other bad
    // node rather than aborting the rest of the import.
    let landsAt: string | null;
    try {
      landsAt = realVaultRelative(vault, relative(vault, path));
    } catch {
      landsAt = null;
    }
    if (landsAt === null || isUnderBrainRoot(landsAt) || inCoreFolder(landsAt)) {
      result.rejected.push(node.path);
      continue;
    }
    // A page of the human view is the view writer's, a missing one too: the
    // view would read an imported page as the owner's edit.
    const named = toPosix(relative(vault, path));
    let viewRefusal: string | null = null;
    for (const rel of new Set([named, landsAt])) viewRefusal ??= viewRefusalOf(rel);
    if (viewRefusal === null && mode !== "skip" && isViewPageFile(path)) {
      viewRefusal = `a page of the human view, written by the view writer only: ${named}`;
    }
    if (viewRefusal !== null) {
      result.rejected.push(node.path);
      result.viewPages.push({ path: node.path, reason: viewRefusal });
      continue;
    }
    const title = node.title ?? node.path;
    const incomingLinks = node.links ?? [];
    const incomingRelations = node.relations ?? {};
    const exists = existsSync(path);

    if (exists && mode === "skip") {
      result.skipped.push(node.path);
      continue;
    }

    if (exists && mode === "merge") {
      try {
        mergeIntoPage(path, title, incomingLinks, incomingRelations);
        result.merged.push(node.path);
      } catch (err) {
        if (!keepsPageAsItIs(err)) throw err;
        result.rejected.push(node.path);
        result.unreadablePages.push(leftAsItIs(node.path, err));
      }
      continue;
    }

    const [stub, body] = renderStub(title, incomingLinks, incomingRelations);
    // A graph node carries links and relations only: what the page itself
    // declares (its reservation, owner and own keys) is not the graph's to
    // drop when it is overwritten either.
    if (exists) {
      try {
        overwritePage(path, stub, body);
        result.overwritten.push(node.path);
      } catch (err) {
        if (!keepsPageAsItIs(err)) throw err;
        result.rejected.push(node.path);
        result.unreadablePages.push(leftAsItIs(node.path, err));
      }
      continue;
    }
    try {
      mkdirSync(dirname(path), { recursive: true });
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code ?? "unknown error";
      result.rejected.push(node.path);
      result.unreadablePages.push({
        path: node.path,
        reason: `the folder of the page could not be made (${code})`,
      });
      continue;
    }
    // A note another writer made since the look above is not the import's to
    // replace; it is named, and the import goes on.
    const text = formatFrontmatter(...relationsAsLinks(stub, body, () => true));
    try {
      withNoteLock(path, () => atomicWriteFileSync(path, text, { expectBefore: null }));
      result.created.push(node.path);
    } catch (err) {
      const drift = isFileDrift(err);
      if (!drift && !refusedByBusyLock(err)) throw err;
      result.rejected.push(node.path);
      result.unreadablePages.push({
        path: node.path,
        reason: drift
          ? "the page already exists: another writer made it meanwhile, so it was left as it is"
          : (err as Error).message,
      });
    }
  }

  return result;
}
