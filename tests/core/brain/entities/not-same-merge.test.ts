/**
 * A merge and the pairs held apart: the pair itself is refused, and what the
 * dropped entity was held apart from the survivor is held apart from after it,
 * each record under the privacy of its own page. On a machine with pages in
 * files and on one with pages in the store.
 */
import { afterEach, describe, expect, setDefaultTimeout, test } from "bun:test";

import { withPrivateWithheld } from "../../../../src/core/store/caller-reach.ts";
import { readLaneText } from "../../../../src/core/store/lane-pages.ts";
import type { StoreEnv } from "../../store/fixtures/store-env.ts";
import { partitionRecords } from "../store-only/fixtures.ts";
import {
  applyEntityMerge,
  brainOn,
  buildEntityIndex,
  editPage,
  entity,
  entityMergePlanHash,
  heldApart,
  isPrivatePage,
  LATER,
  MACHINES,
  makePrivate,
  merge,
  meta,
  noArchive,
  person,
  planEntityMerge,
  recordNotSame,
  refusal,
  relateEntities,
  setEntitiesApart,
  type Machine,
} from "./held-apart-fixture.ts";

setDefaultTimeout(60_000);

const A = "ent-people-ada-lovelace";
const B = "ent-people-ada-byron";
const C = "ent-people-countess-ada";

let env: StoreEnv | undefined;
afterEach(() => {
  env?.cleanup();
  env = undefined;
});

function three(machine: Machine): string {
  env = brainOn(machine);
  for (const name of ["Ada Lovelace", "Ada Byron", "Countess Ada"]) person(env.vault, name);
  return env.vault;
}

const apart = (vault: string, a: string, b: string): boolean =>
  setEntitiesApart(vault, { a, b, now: LATER }).changed;

const pages = (vault: string): Array<string | null> =>
  buildEntityIndex(vault).entities.map((e) => readLaneText(vault, e.path));

describe.each([...MACHINES])("a merge and a pair held apart, pages in %s", (machine) => {
  test("the pair itself is refused, with and without force, and nothing is written", () => {
    const vault = three(machine);
    apart(vault, A, C);
    const before = pages(vault);
    for (const force of [false, true]) {
      expect(refusal(() => merge(vault, A, C, force))).toBe("held-apart");
      expect(refusal(() => merge(vault, C, A, force))).toBe("held-apart");
    }
    expect(() => planEntityMerge(vault, { keep: A, drop: C })).toThrow(
      `o2b brain entity distinct ${A} ${C} --undo`,
    );
    expect(pages(vault)).toEqual(before);
  });

  test("the third entity is held apart from the survivor, whichever page named the pair", () => {
    for (const named of [B, C]) {
      const vault = three(machine);
      editPage(vault, named, { not_same_as: [named === B ? C : B] });
      merge(vault, A, C, true);
      expect(heldApart(entity(vault, A), entity(vault, B))).toBe(true);
      expect(refusal(() => merge(vault, A, B, true))).toBe("held-apart");
      env!.cleanup();
    }
  });

  test("the plan names the entities and its hash changes with them", () => {
    const vault = three(machine);
    const refs = { keep: A, drop: C };
    const force = { bypassEntityGuard: true };
    const free = planEntityMerge(vault, refs, force);
    expect(free.pairs_held_apart).toEqual([]);
    apart(vault, B, C);
    const plan = planEntityMerge(vault, refs, force);
    expect(plan.pairs_held_apart).toEqual([B]);
    expect(entityMergePlanHash(plan)).not.toBe(
      entityMergePlanHash({ ...plan, pairs_held_apart: [] }),
    );
  });

  test("without the operation that records them such a merge is refused before any write", () => {
    const vault = three(machine);
    apart(vault, B, C);
    const before = pages(vault);
    const refs = { keep: A, drop: C };
    const plan = planEntityMerge(vault, refs, { bypassEntityGuard: true });
    expect(() =>
      applyEntityMerge(vault, refs, {
        withDestructiveSnapshot: noArchive,
        expectHash: entityMergePlanHash(plan),
        bypassEntityGuard: true,
        now: LATER,
      }),
    ).toThrow("recordNotSame");
    expect(pages(vault)).toEqual(before);
  });

  test("without a recovery point nothing is written, the records included", () => {
    const vault = three(machine);
    apart(vault, B, C);
    const before = pages(vault);
    const refs = { keep: A, drop: C };
    const plan = planEntityMerge(vault, refs, { bypassEntityGuard: true });
    expect(() =>
      applyEntityMerge(vault, refs, {
        withDestructiveSnapshot: () => {
          throw new Error("no recovery point");
        },
        recordNotSame,
        expectHash: entityMergePlanHash(plan),
        bypassEntityGuard: true,
        now: LATER,
      }),
    ).toThrow("no recovery point");
    expect(pages(vault)).toEqual(before);
  });

  test("a merge that stops after the records is finished by a repeated call", () => {
    const vault = three(machine);
    apart(vault, B, C);
    const refs = { keep: A, drop: C };
    const plan = planEntityMerge(vault, refs, { bypassEntityGuard: true });
    expect(() =>
      applyEntityMerge(vault, refs, {
        withDestructiveSnapshot: noArchive,
        recordNotSame: (at, a, b, opts) => {
          recordNotSame(at, a, b, opts);
          if (a.id === A) throw new Error("stopped");
          return true;
        },
        expectHash: entityMergePlanHash(plan),
        bypassEntityGuard: true,
        now: LATER,
      }),
    ).toThrow("stopped");
    expect(entity(vault, C).status).toBe("active");
    merge(vault, A, C, true);
    expect(heldApart(entity(vault, A), entity(vault, B))).toBe(true);
  });

  test("a private third entity keeps the record, and the survivor stays shared", () => {
    const vault = three(machine);
    makePrivate(vault, B);
    apart(vault, B, C);
    merge(vault, A, C, true);
    expect(isPrivatePage(vault, A)).toBe(false);
    expect(readLaneText(vault, entity(vault, A).path)).not.toContain(B);
    expect(new Set(meta(vault, B)["not_same_as"] as string[])).toEqual(new Set([A, C]));
    expect(heldApart(entity(vault, A), entity(vault, B))).toBe(true);
  });

  test("a third entity that became private after the record does not take the survivor with it", () => {
    const vault = three(machine);
    editPage(vault, C, { not_same_as: [B] });
    makePrivate(vault, B);
    merge(vault, A, C, true);
    expect(isPrivatePage(vault, A)).toBe(false);
    expect(readLaneText(vault, entity(vault, A).path)).not.toContain(B);
    expect(heldApart(entity(vault, A), entity(vault, B))).toBe(true);
  });

  test("records of the survivor and of a page that points at the dropped one keep both shared", () => {
    const vault = three(machine);
    const D = person(vault, "Grace Hopper").id;
    editPage(vault, A, { not_same_as: [B] });
    editPage(vault, D, { not_same_as: [B] });
    relateEntities(vault, {
      from: { query: "Grace Hopper" },
      relation: "related",
      to: { query: "Countess Ada" },
      now: LATER,
    });
    makePrivate(vault, B);
    merge(vault, A, C, true);
    for (const id of [A, D]) {
      expect(isPrivatePage(vault, id)).toBe(false);
      expect(readLaneText(vault, entity(vault, id).path)).not.toContain(B);
      expect(heldApart(entity(vault, id), entity(vault, B))).toBe(true);
    }
    expect(readLaneText(vault, entity(vault, D).path)).toContain(A);
  });

  test("a third entity whose page is not here yet stays held apart from the survivor", () => {
    const vault = three(machine);
    const absent = "ent-people-ada-q-lovelace";
    editPage(vault, A, { not_same_as: B });
    editPage(vault, C, { not_same_as: [`[[${absent}]]`, absent] });
    const plan = planEntityMerge(vault, { keep: A, drop: C }, { bypassEntityGuard: true });
    expect(plan.pairs_held_apart).toEqual([absent]);
    merge(vault, A, C, true);
    expect(meta(vault, A)["not_same_as"]).toEqual([B, absent]);
    expect(person(vault, "Ada Q Lovelace").id).toBe(absent);
    expect(heldApart(entity(vault, A), entity(vault, absent))).toBe(true);
  });

  test("an archived third entity keeps its status and its date", () => {
    const vault = three(machine);
    editPage(vault, C, { not_same_as: [B] });
    editPage(vault, B, { status: "archived", archived_at: "2026-12-01T00:00:00Z" });
    merge(vault, A, C, true);
    expect(entity(vault, B).archived_at).toBe("2026-12-01T00:00:00Z");
    expect(heldApart(entity(vault, A), entity(vault, B))).toBe(true);
  });

  test("a survivor the merge makes private is not named by the open third page", () => {
    const vault = three(machine);
    apart(vault, B, C);
    makePrivate(vault, C);
    merge(vault, A, C, true);
    expect(isPrivatePage(vault, A)).toBe(true);
    expect(isPrivatePage(vault, B)).toBe(false);
    expect(readLaneText(vault, entity(vault, B).path)).not.toContain(A);
    expect(heldApart(entity(vault, A), entity(vault, B))).toBe(true);
  });

  test("a caller below local reach learns no private id and loses no pair in silence", () => {
    const vault = three(machine);
    makePrivate(vault, B);
    apart(vault, B, C);
    const refs = { keep: A, drop: C };
    withPrivateWithheld(true, () => {
      const plan = planEntityMerge(vault, refs, { bypassEntityGuard: true });
      expect(JSON.stringify(plan)).not.toContain(B);
      expect(
        refusal(() =>
          applyEntityMerge(vault, refs, {
            withDestructiveSnapshot: noArchive,
            recordNotSame,
            expectHash: entityMergePlanHash(plan),
            bypassEntityGuard: true,
            now: LATER,
          }),
        ),
      ).toBe("this entry cannot be written at this reach");
    });
    expect(entity(vault, C).status).toBe("active");
  });
});

test("the shared part names no private third entity after the merge, the log included", () => {
  const vault = three("store");
  // Judged from here on: the page was open when it was written.
  makePrivate(vault, B);
  const before = new Set(partitionRecords(env!.storeRoot, "shared").map((r) => r.id));
  apart(vault, B, C);
  merge(vault, A, C, true);
  const added = partitionRecords(env!.storeRoot, "shared").filter((r) => !before.has(r.id));
  expect(added.length).toBeGreaterThan(0);
  expect(JSON.stringify(added)).not.toContain(B);
});
