/**
 * A scratch brain on each kind of machine, pages in files and pages in the
 * store, with the entity pages the tests of a pair held apart need.
 */
import { join } from "node:path";

import type { DestructiveSnapshotGate } from "../../../../src/core/brain/types.ts";
import { openClaims, type BrainEntity } from "../../../../src/core/claims/index.ts";
import { processDirsEnv } from "../../../../src/core/runtime/index.ts";
import {
  laneEntryInPrivate,
  parseLanePage,
  writeLanePage,
} from "../../../../src/core/store/lane-pages.ts";
import { makeStoreEnv, type StoreEnv } from "../../store/fixtures/store-env.ts";
import { switchDevice } from "../store-only/fixtures.ts";

export const {
  applyEntityMerge,
  archiveEntity,
  buildEntityIndex,
  entityLexicalAliasCandidates,
  entityMergePlanHash,
  heldApart,
  heldApartIds,
  planEntityMerge,
  recordNotSame,
  relateEntities,
  setEntitiesApart,
  upsertEntity,
} = await openClaims().groups("entities", "entityIndex", "entityMerge", "entityPairs");

export const NOW = new Date("2026-12-25T09:00:00Z");
export const LATER = new Date("2026-12-26T09:00:00Z");
export const MACHINES = ["files", "store"] as const;
export type Machine = (typeof MACHINES)[number];

export function brainOn(machine: Machine): StoreEnv {
  const env = makeStoreEnv("o2b-apart-", { dualWrite: false });
  if (machine === "store") switchDevice(env.storeRoot);
  return env;
}

export function person(vault: string, name: string, category = "people"): BrainEntity {
  return upsertEntity(vault, {
    category,
    name,
    agent: "t",
    now: NOW,
    platformDirsEnv: processDirsEnv(),
  }).entity;
}

/** The entity `id` as its page holds it now. */
export function entity(vault: string, id: string): BrainEntity {
  const found = buildEntityIndex(vault).entities.find((e) => e.id === id);
  if (found === undefined) throw new Error(`no entity ${id}`);
  return found;
}

/** The page's frontmatter as it is stored. */
export function meta(vault: string, id: string): Record<string, unknown> {
  return { ...parseLanePage(vault, entity(vault, id).path)[0] };
}

/** Write `fields` over the page of `id`, as a hand edit or another program does. */
export function editPage(vault: string, id: string, fields: Record<string, unknown>): void {
  const { path } = entity(vault, id);
  const [before, body] = parseLanePage(vault, path);
  writeLanePage(vault, path, { ...before, ...fields } as typeof before, body, { overwrite: true });
}

export function makePrivate(vault: string, id: string): void {
  editPage(vault, id, { visibility: ["private"] });
}

/** Whether the page of `id` left the part every machine syncs. */
export function isPrivatePage(vault: string, id: string): boolean {
  const { path, reserved } = entity(vault, id);
  return reserved === true || laneEntryInPrivate(vault, path);
}

/** A recovery point that archives nothing, for a test that merges many times. */
export const noArchive: DestructiveSnapshotGate = (vault, _reason, op) => {
  const snapshot = { runId: "run", path: join(vault, "none") } as Parameters<typeof op>[0];
  return {
    snapshot,
    result: op(snapshot),
    recoverability: { state: "covered", coverage: [], blockers: [] },
  };
};

export function merge(vault: string, keep: string, drop: string, force = false): void {
  const refs = { keep, drop };
  const plan = planEntityMerge(vault, refs, { bypassEntityGuard: force });
  applyEntityMerge(vault, refs, {
    withDestructiveSnapshot: noArchive,
    recordNotSame,
    expectHash: entityMergePlanHash(plan),
    bypassEntityGuard: force,
    now: LATER,
  });
}

/** The code or the message a call was refused with; "" when it was not. */
export function refusal(run: () => unknown): string {
  try {
    run();
  } catch (error) {
    return (error as { code?: string }).code ?? (error as Error).message;
  }
  return "";
}
