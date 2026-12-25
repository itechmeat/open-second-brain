/**
 * In-memory identity index over `Brain/entities/`.
 *
 * Built on every read by walking the Markdown files - the registry is
 * small (tens to low hundreds of entities), the walk is cheap, and a
 * persisted index file under Syncthing would reintroduce the very
 * write-conflict class the Memory Integrity Suite removes. The files
 * are the single source of truth; this index is a pure projection.
 *
 * Lookup maps contain the entities admitted at the CANONICAL status scope
 * (`status-scope.ts`) - today, `active` alone. Archived and quarantined
 * entities stay in `entities`, which is the raw projection the registry,
 * doctor and audit paths filter for themselves, but never resolve through
 * `byKey` / `byAlias`. Duplicate identity claims - possible via hand
 * edits or sync merges - are reported as `conflicts`, with the walk's
 * first claimant kept in the lookup maps so reads stay deterministic.
 */

import { existsSync, readdirSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";

import { stampKey } from "../../fs/index.ts";
import { parseFrontmatter } from "../../vault.ts";
import {
  declaresVisibilityUnclearly,
  isRemotelyReadable,
  remoteDenyVisibilityTokens,
  TRANSPORT_REACH,
} from "../../paths/index.ts";
import {
  extractFrontmatterRelations,
  normalizeRelationTarget,
} from "../../graph/frontmatter-relations.ts";
import { brainDirs } from "../../brain/paths.ts";
import { entityIdentityKey, normalizeEntityName } from "./canonical.ts";
import { ENTITY_STATUS_SCOPE, entityStatusInScope } from "./status-scope.ts";
import {
  BRAIN_ENTITY_KIND,
  BRAIN_ENTITY_STATUS,
  isBrainEntityStatus,
  type BrainEntity,
  type EntityConflict,
  type EntityConflictKind,
} from "./types.ts";
import { lanePagesInStore } from "../../store/lane-entry-store.ts";
import {
  isPrivateFrontmatter,
  laneEntryInPrivate,
  laneStoreStamp,
  listLaneTree,
  parseLanePage,
  readLaneText,
} from "../../store/lane-pages.ts";

export interface EntityIndex {
  /** Every parseable entity (any status), sorted by id. */
  readonly entities: ReadonlyArray<BrainEntity>;
  /** Active entities by identity key `category:normalized-name`. */
  readonly byKey: ReadonlyMap<string, BrainEntity>;
  /** Active entities by normalized alias (aliases are globally unique). */
  readonly byAlias: ReadonlyMap<string, BrainEntity>;
  /** Duplicate identity claims for doctor / write-time refusal. */
  readonly conflicts: ReadonlyArray<EntityConflict>;
}

/**
 * The two ways one key can be claimed twice, named once. The literals
 * were spelled at the two `claim` sites below, at the doctor's message,
 * and at every consumer that had to ask which kind it was holding.
 */
export const ENTITY_CONFLICT_KIND = Object.freeze({
  duplicateName: "duplicate-name",
  duplicateAlias: "duplicate-alias",
} as const satisfies Record<string, EntityConflictKind>);

/**
 * The conflict of `kind` claiming `key`, or `null` when the key is held
 * once (the ordinary case) or not at all.
 *
 * Published so the WRITE seam and the DOCTOR ask one question rather than
 * two: `upsertEntity` must refuse the identity keys the doctor reports as
 * contested, and a second re-derivation of "contested" here would be free
 * to disagree with this one.
 */
export function findEntityConflict(
  index: EntityIndex,
  kind: EntityConflictKind,
  key: string,
): EntityConflict | null {
  return index.conflicts.find((c) => c.kind === kind && c.key === key) ?? null;
}

/**
 * The records a conflict names, in the walk order it recorded them.
 *
 * `EntityConflict` carries paths and not records - deliberately, so the
 * doctor's finding stays a statement about files - and every consumer
 * that needs the ids or the raw labels behind those paths resolves them
 * here instead of widening the shared record type.
 */
export function conflictClaimants(
  index: EntityIndex,
  conflict: EntityConflict,
): ReadonlyArray<BrainEntity> {
  const byPath = new Map(index.entities.map((e) => [e.path, e]));
  const out: BrainEntity[] = [];
  for (const path of conflict.paths) {
    const entity = byPath.get(path);
    if (entity !== undefined) out.push(entity);
  }
  return out;
}

/** The entries of `not_same_as` as a page writes them; a person may write one without a list. */
export function notSameEntries(meta: Readonly<Record<string, unknown>>): ReadonlyArray<string> {
  const raw = meta["not_same_as"];
  const entries: ReadonlyArray<unknown> = Array.isArray(raw) ? raw : [raw];
  return entries.filter((e): e is string => typeof e === "string" && e.trim().length > 0);
}

/** The id an entry of `not_same_as` names, also one written as a link. */
export function notSameId(entry: string): string {
  return normalizeRelationTarget(entry) ?? entry.trim();
}

/** Whether a person said that `a` and `b` are not the same; the record stands on either page. */
export function heldApart(a: BrainEntity, b: BrainEntity): boolean {
  if (a.id === b.id) return false;
  return a.not_same_as?.includes(b.id) === true || b.not_same_as?.includes(a.id) === true;
}

/** Every entity of `index` that `entity` is held apart from; an id that names nobody is none. */
export function heldApartFrom(index: EntityIndex, entity: BrainEntity): ReadonlyArray<BrainEntity> {
  return index.entities.filter((other) => heldApart(entity, other));
}

/** The ids each entity of the registry is held apart from, for the output of the entity commands. */
export function heldApartIds(vault: string): (entity: BrainEntity) => ReadonlyArray<string> {
  const index = buildEntityIndex(vault);
  return (entity) => [...new Set(heldApartFrom(index, entity).map((other) => other.id))];
}

/**
 * Whether the name of `entity` must stay on this machine: its page is reserved,
 * lives in the private partition, or does not say clearly who may read it.
 */
export function isPrivateEntity(vault: string, entity: BrainEntity): boolean {
  if (entity.reserved === true || laneEntryInPrivate(vault, entity.path)) return true;
  const text = readLaneText(vault, entity.path);
  return text === null || declaresVisibilityUnclearly(text);
}

/** Parse one entity file; `null` when it is not a valid entity. */
export function parseEntityFile(path: string, vault?: string): BrainEntity | null {
  // With its vault, a store-only machine reads the page from its lane record.
  const [meta, body] = vault !== undefined ? parseLanePage(vault, path) : parseFrontmatter(path);
  if (meta["kind"] !== BRAIN_ENTITY_KIND) return null;
  const id = typeof meta["entity_id"] === "string" ? meta["entity_id"] : "";
  const category = typeof meta["category"] === "string" ? meta["category"] : "";
  const name = typeof meta["name"] === "string" ? meta["name"] : "";
  const status = meta["status"];
  if (!id || !category || !name || !isBrainEntityStatus(status)) return null;
  const aliasesRaw = meta["aliases"];
  const aliases = Array.isArray(aliasesRaw)
    ? aliasesRaw.filter((a): a is string => typeof a === "string" && a.trim().length > 0)
    : [];
  const notSame = notSameEntries(meta).map(notSameId);
  const createdAt = typeof meta["created_at"] === "string" ? meta["created_at"] : "";
  const updatedAt = typeof meta["updated_at"] === "string" ? meta["updated_at"] : createdAt;
  if (!createdAt) return null;
  const archivedAt = typeof meta["archived_at"] === "string" ? meta["archived_at"] : undefined;
  const sourceAgent = typeof meta["source_agent"] === "string" ? meta["source_agent"] : undefined;
  const confidence = typeof meta["confidence"] === "string" ? meta["confidence"] : undefined;
  return Object.freeze({
    id,
    category,
    name,
    aliases: Object.freeze(aliases),
    status,
    ...(sourceAgent !== undefined ? { source_agent: sourceAgent } : {}),
    ...(confidence !== undefined ? { confidence } : {}),
    created_at: createdAt,
    updated_at: updatedAt,
    ...(archivedAt !== undefined && status === BRAIN_ENTITY_STATUS.archived
      ? { archived_at: archivedAt }
      : {}),
    ...(isRemotelyReadable(remoteDenyVisibilityTokens(meta), TRANSPORT_REACH.remote)
      ? {}
      : { reserved: true as const }),
    relations: Object.freeze(extractFrontmatterRelations(meta)),
    ...(notSame.length > 0 ? { not_same_as: Object.freeze(notSame) } : {}),
    path,
    body,
  });
}

/** Sorted absolute paths of every `.md` under `Brain/entities/`, one level of category dirs. */
function walkEntityFiles(vault: string, inStore: boolean): string[] {
  const root = brainDirs(vault).entities;
  // A store-only machine keeps the same one-level layout as lane entries.
  if (inStore) {
    return listLaneTree(vault, root).filter((path) => relative(root, path).split(sep).length <= 2);
  }
  if (!existsSync(root)) return [];
  const out: string[] = [];
  for (const entry of readdirSync(root, { withFileTypes: true }).toSorted((a, b) =>
    a.name.localeCompare(b.name),
  )) {
    if (entry.isFile() && entry.name.endsWith(".md")) {
      out.push(join(root, entry.name));
      continue;
    }
    if (!entry.isDirectory()) continue;
    const dir = join(root, entry.name);
    for (const name of readdirSync(dir).toSorted()) {
      if (name.endsWith(".md")) out.push(join(dir, name));
    }
  }
  return out;
}

/**
 * Cheap change-signature over the entity files: sorted paths plus each
 * file's nanosecond mtime and byte size. Skips the per-file `readFileSync`
 * + frontmatter parse that dominates a full build, so it is safe to run on
 * every query. Nanosecond resolution + size closes the sub-millisecond
 * in-place-edit window a dir-mtime-only probe would leave open.
 *
 * Returns the walked file list alongside the signature so a cache miss
 * reuses this walk instead of scanning the directory tree a second time.
 */
function entityIndexSignature(
  vault: string,
  inStore: boolean,
): { files: string[]; signature: string } {
  const files = walkEntityFiles(vault, inStore);
  // On a store-only machine the store's change stamp stands in for mtimes.
  if (inStore) {
    return { files, signature: `store\0${laneStoreStamp(vault)}\0${files.join("\n")}` };
  }
  const parts: string[] = [];
  for (const path of files) {
    try {
      // A stamp too recent to vouch for the bytes is unique per call
      // (`fs-stamp.ts`): a same-size edit in the same tick of the
      // volume's clock as the last build keeps mtime and size.
      // The clock is captured before the stat, and the files are read
      // only after the signature: a stamp vouches only as of its look.
      const observedAtMs = Date.now();
      const st = statSync(path, { bigint: true });
      parts.push(`${path}\0${stampKey(st, observedAtMs)}`);
    } catch {
      // File vanished between walk and stat: fold in a distinct marker so
      // the signature still changes relative to a build that saw it.
      parts.push(`${path}\0-`);
    }
  }
  return { files, signature: parts.join("\n") };
}

interface IndexCacheEntry {
  readonly signature: string;
  readonly index: EntityIndex;
}

/** Per-vault memo. Small (a process serves one vault); capped defensively. */
const INDEX_CACHE = new Map<string, IndexCacheEntry>();
const INDEX_CACHE_MAX = 16;

/**
 * Build the identity index, reusing the last result when nothing under
 * `Brain/entities/` changed since (keyed by each file's stat stamp,
 * `fs-stamp.ts`). The registry rebuilds after each write, so the memo also
 * serves those callers correctly: a write shifts the signature and forces a
 * fresh build. A file changed less than the racy window ago gives a
 * signature no other build shares, so a same-size write inside one tick of
 * the volume's clock (which keeps mtime and size) is never served from the
 * memo; the price is a rebuild per call for a couple of seconds after a
 * change.
 */
export function buildEntityIndex(vault: string): EntityIndex {
  // The mode is decided once per build: asking it per page re-ran the
  // store-only predicate (and on an unswitched machine with a store, a
  // store inspection) for every entity file.
  const inStore = lanePagesInStore(vault);
  const { files, signature } = entityIndexSignature(vault, inStore);
  const cached = INDEX_CACHE.get(vault);
  if (cached && cached.signature === signature) return cached.index;
  const index = buildEntityIndexUncached(vault, files, inStore);
  if (INDEX_CACHE.size >= INDEX_CACHE_MAX && !INDEX_CACHE.has(vault)) {
    const oldest = INDEX_CACHE.keys().next().value;
    if (oldest !== undefined) INDEX_CACHE.delete(oldest);
  }
  INDEX_CACHE.set(vault, Object.freeze({ signature, index }));
  return index;
}

/** Drop memoized indexes. Test-only hook so suites start from a cold cache. */
export function __clearEntityIndexCache(): void {
  INDEX_CACHE.clear();
}

function buildEntityIndexUncached(vault: string, files: string[], inStore: boolean): EntityIndex {
  const entities: BrainEntity[] = [];
  for (const path of files) {
    const entity = parseEntityFile(path, inStore ? vault : undefined);
    if (entity !== null) entities.push(entity);
  }
  entities.sort((a, b) => a.id.localeCompare(b.id));
  return indexOver(entities);
}

/** May the reader of one request see this entity's page? */
export type EntityKeep = (entity: BrainEntity) => boolean;

/**
 * The index over the entities `keep` admits, for a reader who may not see
 * every page: a refused record holds no name, claims no alias and makes no
 * name ambiguous, exactly as if its page were absent. The index itself
 * when nothing is refused.
 */
export function entityIndexOver(index: EntityIndex, keep: EntityKeep): EntityIndex {
  const kept = index.entities.filter(keep);
  return kept.length === index.entities.length ? index : indexOver(kept);
}

function indexOver(entities: ReadonlyArray<BrainEntity>): EntityIndex {
  const byKey = new Map<string, BrainEntity>();
  const byAlias = new Map<string, BrainEntity>();
  const claims = new Map<string, { kind: EntityConflictKind; paths: string[] }>();

  const claim = (
    kind: EntityConflictKind,
    key: string,
    entity: BrainEntity,
    map: Map<string, BrainEntity>,
  ): void => {
    const existing = claims.get(`${kind}\0${key}`);
    if (existing) {
      existing.paths.push(entity.path);
      return;
    }
    claims.set(`${kind}\0${key}`, { kind, paths: [entity.path] });
    map.set(key, entity);
  };

  for (const entity of entities) {
    if (!entityStatusInScope(entity.status, ENTITY_STATUS_SCOPE.canonical)) continue;
    let key: string;
    try {
      key = entityIdentityKey(entity.category, entity.name);
    } catch {
      continue; // malformed category - doctor reports through conflicts elsewhere
    }
    claim(ENTITY_CONFLICT_KIND.duplicateName, key, entity, byKey);
    for (const alias of entity.aliases) {
      const normalized = normalizeEntityName(alias);
      if (!normalized) continue;
      claim(ENTITY_CONFLICT_KIND.duplicateAlias, normalized, entity, byAlias);
    }
  }

  const conflicts: EntityConflict[] = [];
  for (const [packed, { kind, paths }] of claims) {
    if (paths.length < 2) continue;
    conflicts.push(
      Object.freeze({
        kind,
        key: packed.slice(packed.indexOf("\0") + 1),
        paths: Object.freeze(paths),
      }),
    );
  }

  return Object.freeze({
    entities: Object.freeze([...entities]),
    byKey,
    byAlias,
    conflicts: Object.freeze(conflicts),
  });
}

/**
 * Whether the product may write the name of entity `named` on a page by its own
 * choice: not when that entity is private and the page is open. `page` is the
 * entity whose page it is, or `null` for a page that is open. An edge a person
 * asks for by name is theirs to write.
 */
export function mayNameEntity(
  vault: string,
  page: BrainEntity | null,
  named: BrainEntity,
): boolean {
  const isPrivate = ({ path }: BrainEntity): boolean =>
    laneEntryInPrivate(vault, path) || isPrivateFrontmatter(parseLanePage(vault, path)[0]);
  return !isPrivate(named) || (page !== null && isPrivate(page));
}
