/**
 * The record that two entities are not the same (`not_same_as`): one id in the
 * list of one page of the pair. It lives on a page, so it reaches every machine
 * the page reaches. `heldApart` of `index-builder.ts` reads it from either page;
 * this module, which nothing on a read path imports, writes it.
 */

import { assertLaneWrite } from "../../store/lane-pages.ts";
import { isoSecondAt } from "../../paths/index.ts";
import { normalizeEntityName } from "./canonical.ts";
import {
  buildEntityIndex,
  isPrivateEntity,
  notSameEntries,
  notSameId,
  parseEntityFile,
  type EntityIndex,
} from "./index-builder.ts";
import { writeLockedEntity } from "./locked-write.ts";
import { EntityAmbiguityError, resolveWriteTarget, writeEntityFile } from "./registry.ts";
import { ENTITY_STATUS_SCOPE, entityStatusInScope } from "./status-scope.ts";
import type { BrainEntity } from "./types.ts";

/** The two sides, each an entity id, name or alias, and whether the record is taken back. */
export interface SetEntitiesApartInput {
  readonly a: string;
  readonly b: string;
  readonly undo?: boolean;
  readonly now: Date;
}

/** The two entities as resolved, and whether a page was written. */
export interface SetEntitiesApartResult {
  readonly a: BrainEntity;
  readonly b: BrainEntity;
  readonly changed: boolean;
}

export interface RecordNotSameOptions {
  readonly now: Date;
  /** The one of the two that the operation under way is about to make private. */
  readonly turnsPrivate?: BrainEntity;
}

/**
 * Record that `a` and `b` are not the same, on one page: the private one when
 * exactly one of the two is private, so no open page names it, else the one
 * with the smaller id. A record on the other page is taken off after the right
 * one stands, so a stop between the two writes loses nothing. An open page that
 * is written here also gives up its other records that name a page made private
 * since ({@link recordOnPrivatePages}). Returns whether a page was written.
 */
export function recordNotSame(
  vault: string,
  a: BrainEntity,
  b: BrainEntity,
  opts: RecordNotSameOptions,
): boolean {
  const holder = recordHolder(vault, a, b, opts.turnsPrivate);
  const other = holder === a ? b : a;
  const moved = recordOnPrivatePages(vault, holder, other.id, opts.now);
  const written = editRecord(vault, holder, { add: other.id, remove: moved }, opts.now);
  return takeOff(vault, other, holder.id, opts.now) || written;
}

/** Take the record back from both pages. Returns whether a page was written. */
function forgetNotSame(vault: string, a: BrainEntity, b: BrainEntity, now: Date): boolean {
  const first = takeOff(vault, a, b.id, now);
  return takeOff(vault, b, a.id, now) || first;
}

/** Take `id` off the page of `entity`, and with it what no longer belongs on an open page. */
function takeOff(vault: string, entity: BrainEntity, id: string, now: Date): boolean {
  if (!recordedOn(vault, entity).includes(id)) return false;
  const moved = recordOnPrivatePages(vault, entity, id, now);
  return editRecord(vault, entity, { remove: [id, ...moved] }, now);
}

/** The ids the page of `entity` names now. */
function recordedOn(vault: string, entity: BrainEntity): ReadonlyArray<string> {
  return (parseEntityFile(entity.path, vault) ?? entity).not_same_as ?? [];
}

/**
 * Put every record of an open page that names a page made private since onto
 * that private page, and return the ids to take off the open one. In a store an
 * open page written with such an id is itself made private, so all of them go
 * in the one write that follows. `except` is the partner the caller handles.
 */
function recordOnPrivatePages(
  vault: string,
  entity: BrainEntity,
  except: string,
  now: Date,
): ReadonlyArray<string> {
  const ids = new Set(recordedOn(vault, entity).filter((id) => id !== except));
  if (ids.size === 0 || isPrivateEntity(vault, entity)) return [];
  const partners = buildEntityIndex(vault).entities.filter(
    (other) => ids.has(other.id) && isPrivateEntity(vault, other),
  );
  for (const partner of partners) editRecord(vault, partner, { add: entity.id }, now);
  return partners.map((partner) => partner.id);
}

/** Resolve both sides, then record the pair or take the record back. */
export function setEntitiesApart(
  vault: string,
  input: SetEntitiesApartInput,
): SetEntitiesApartResult {
  assertLaneWrite(vault);
  const index = buildEntityIndex(vault);
  const a = resolveSide(index, input.a);
  const b = resolveSide(index, input.b);
  if (a.id === b.id) throw new Error(`both sides are ${a.id}; name two different entities`);
  const changed =
    input.undo === true
      ? forgetNotSame(vault, a, b, input.now)
      : recordNotSame(vault, a, b, { now: input.now });
  return { a, b, changed };
}

function recordHolder(
  vault: string,
  a: BrainEntity,
  b: BrainEntity,
  turnsPrivate: BrainEntity | undefined,
): BrainEntity {
  const [aPrivate, bPrivate] = [isPrivateEntity(vault, a), isPrivateEntity(vault, b)];
  if (aPrivate !== bPrivate) return aPrivate ? a : b;
  if (!aPrivate && turnsPrivate !== undefined) return turnsPrivate.id === a.id ? a : b;
  return a.id < b.id ? a : b;
}

/** One side by exact id first, then by the name or alias of an active entity. */
function resolveSide(index: EntityIndex, query: string): BrainEntity {
  const trimmed = query.trim();
  const byId = index.entities.filter((entity) => entity.id === trimmed);
  if (byId.length > 1) {
    throw new Error(
      `${byId.length} pages share the id ${trimmed} (${byId.map((e) => e.path).join(", ")}); ` +
        "archive or rename one copy first",
    );
  }
  const found = byId[0];
  if (found === undefined) {
    const named = resolveName(index, trimmed);
    if (named === null) throw new Error(`entity not found: ${JSON.stringify(query)}`);
    return named;
  }
  if (!entityStatusInScope(found.status, ENTITY_STATUS_SCOPE.canonical)) {
    throw new Error(
      `${found.id} has the status ${found.status}; restore it first ` +
        "(o2b brain entity archive <name> --restore)",
    );
  }
  return found;
}

/** The active entity `name` names; one name in two categories is told apart by the id. */
function resolveName(index: EntityIndex, name: string): BrainEntity | null {
  try {
    return resolveWriteTarget(index, { query: name }, false);
  } catch (error) {
    if (!(error instanceof EntityAmbiguityError)) throw error;
    const key = normalizeEntityName(name);
    const ids = index.entities
      .filter(
        (e) =>
          entityStatusInScope(e.status, ENTITY_STATUS_SCOPE.canonical) &&
          [e.name, ...e.aliases].some((n) => normalizeEntityName(n) === key),
      )
      .map((e) => e.id);
    throw new Error(
      `${JSON.stringify(name)} names more than one entity (${ids.join(", ")}); name it by its id`,
      { cause: error },
    );
  }
}

/**
 * Put the id `add` on the page of `entity` and take the ids `remove` off it, in
 * one write that keeps every other entry as it is written, one written without a
 * list included. Nothing is written when the page already says so.
 */
function editRecord(
  vault: string,
  entity: BrainEntity,
  { add, remove = [] }: { readonly add?: string; readonly remove?: ReadonlyArray<string> },
  now: Date,
): boolean {
  const held = recordedOn(vault, entity);
  const adds = add !== undefined && !held.includes(add);
  if (!adds && !remove.some((id) => held.includes(id))) return false;
  writeLockedEntity(
    vault,
    entity,
    isoSecondAt({ nowMs: now.getTime() }),
    (draft) => {
      const kept = notSameEntries(draft.extras).filter((e) => !remove.includes(notSameId(e)));
      const list = adds ? [...kept, add] : kept;
      if (list.length > 0) draft.extras["not_same_as"] = list;
      else delete draft.extras["not_same_as"];
      // A merge writes the page of an archived partner too, which keeps its date.
      if (draft.entity.archived_at !== undefined) {
        draft.fields["archived_at"] = draft.entity.archived_at;
      }
    },
    (fields, extras, body, replaces) =>
      writeEntityFile(vault, entity.path, fields, extras, body, { overwrite: true, replaces }),
  );
  return true;
}
