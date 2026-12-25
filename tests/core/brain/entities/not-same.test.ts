/**
 * Two entities a person said are not the same: the record on one page of the
 * pair, its privacy, its undo and what the nominators do with it, on a machine
 * with pages in files and on one with pages in the store. The property holds
 * both nominators against the same brain without records.
 */
import { afterEach, describe, expect, setDefaultTimeout, test } from "bun:test";
import * as fc from "fast-check";

import { openDoctor, type DoctorPolicy } from "../../../../src/core/brain/doctor/index.ts";
import type { BrainEntity } from "../../../../src/core/claims/index.ts";
import { defaultConfigPath } from "../../../../src/core/config.ts";
import { processDirsEnv, restrictToOwner } from "../../../../src/core/runtime/index.ts";
import { readLaneText } from "../../../../src/core/store/lane-pages.ts";
import { withOperationPrivacy } from "../../../../src/core/store/operation-scope.ts";
import type { StoreEnv } from "../../store/fixtures/store-env.ts";
import { partitionRecords } from "../store-only/fixtures.ts";
import { checkProperty } from "../../../helpers/check-property.ts";
import { diagnosticHost } from "../../../helpers/diagnostic-host.ts";
import { doctorRulePolicy } from "../../../helpers/doctor-policy.ts";
import { attestationIndexStamp } from "../../../helpers/host-inputs.ts";
import { searchOperations } from "../../../helpers/search-ports.ts";
import {
  archiveEntity,
  brainOn,
  buildEntityIndex,
  editPage,
  entity,
  entityLexicalAliasCandidates,
  heldApart,
  heldApartIds,
  isPrivatePage,
  LATER,
  MACHINES,
  makePrivate,
  merge,
  meta,
  NOW,
  person,
  refusal,
  relateEntities,
  setEntitiesApart,
  upsertEntity,
  type Machine,
} from "./held-apart-fixture.ts";

setDefaultTimeout(120_000);

const ADA = "ent-people-ada-lovelace";
const ADA_K = "ent-people-ada-k-lovelace";
const A_L = "ent-people-a-lovelace";
const DEDUP_ENV = {
  OPEN_SECOND_BRAIN_ENTITY_SEMANTIC_DEDUP_ENABLED: "1",
  OPEN_SECOND_BRAIN_ENTITY_SEMANTIC_DEDUP_LEXICAL_THRESHOLD: "0.5",
} as const;

let env: StoreEnv | undefined;
afterEach(() => {
  env?.cleanup();
  env = undefined;
});

function open(machine: Machine): string {
  env = brainOn(machine);
  return env.vault;
}

const apart = (vault: string, a: string, b: string, undo = false) =>
  setEntitiesApart(vault, { a, b, undo, now: LATER });

const { runDoctor } = await openDoctor().pass();

/** What the doctor says of `vault`, its lexical nominator switched on. */
function doctorMessages(vault: string, reads: Partial<DoctorPolicy> = {}): string[] {
  const processEnv = { ...process.env, ...DEDUP_ENV };
  const { errors, warnings } = runDoctor(
    vault,
    {
      searchOperations,
      policy: { ...doctorRulePolicy, ...reads },
      protectToOwner: restrictToOwner,
      platformDirsEnv: { ...processDirsEnv(), env: processEnv },
      readIndexStamp: attestationIndexStamp,
      host: diagnosticHost,
      configPath: defaultConfigPath(),
      env: processEnv,
      readMarkdownNeutralizeMode: () => "off",
    },
    defaultConfigPath(),
  );
  return [...errors, ...warnings]
    .filter((issue) => /^(?:entity-alias-candidate|duplicate-entity)$/.test(issue.code))
    .map((issue) => issue.message);
}

/** The pairs `messages` nominate, each as its two ids in one order. */
function pairsNamed(messages: ReadonlyArray<string>): string[] {
  const pairs = messages
    .filter((message) => message.startsWith("possible alias-merge"))
    .map((message) => [...message.matchAll(/\((ent-[a-z0-9-]+)\)/g)].map((m) => m[1]!));
  return [...new Set(pairs.map((pair) => pair.toSorted().join(" ")))].toSorted();
}

const pair = (a: string, b: string): string => [a, b].toSorted().join(" ");

describe.each([...MACHINES])("a pair held apart, pages in %s", (machine) => {
  test("one record stands on the page with the smaller id, whatever the order of the names", () => {
    const vault = open(machine);
    person(vault, "Ada Lovelace");
    person(vault, "Ada K. Lovelace");
    expect(apart(vault, "Ada Lovelace", ADA_K).changed).toBe(true);
    expect(meta(vault, ADA_K)["not_same_as"]).toEqual([ADA]);
    expect(meta(vault, ADA)["not_same_as"]).toBeUndefined();
    const before = readLaneText(vault, entity(vault, ADA_K).path);
    const again = setEntitiesApart(vault, { a: "ada k. lovelace", b: ADA, now: NOW });
    expect(again.changed).toBe(false);
    expect(readLaneText(vault, entity(vault, ADA_K).path)).toBe(before);
    expect(entity(vault, ADA).relations).toEqual([]);
    expect(entity(vault, ADA_K).relations).toEqual([]);
    expect(entity(vault, ADA_K).aliases).toEqual([]);
  });

  test("the pair is held apart in both orders and for nobody else", () => {
    const vault = open(machine);
    for (const name of ["Ada Lovelace", "Ada K. Lovelace", "A. Lovelace"]) person(vault, name);
    apart(vault, ADA, ADA_K);
    const [a, b, c] = [entity(vault, ADA), entity(vault, ADA_K), entity(vault, A_L)];
    expect([heldApart(a, b), heldApart(b, a)]).toEqual([true, true]);
    expect([heldApart(a, c), heldApart(c, b), heldApart(a, a)]).toEqual([false, false, false]);
    const idsOf = heldApartIds(vault);
    expect([idsOf(a), idsOf(b), idsOf(c)]).toEqual([[ADA_K], [ADA], []]);
  });

  test("the undo removes the record from both pages and is safe to repeat", () => {
    const vault = open(machine);
    person(vault, "Ada Lovelace");
    person(vault, "Ada K. Lovelace");
    editPage(vault, ADA, { not_same_as: [ADA_K, "ent-people-nobody"] });
    editPage(vault, ADA_K, { not_same_as: [ADA] });
    expect(apart(vault, ADA_K, ADA, true).changed).toBe(true);
    expect(meta(vault, ADA)["not_same_as"]).toEqual(["ent-people-nobody"]);
    expect("not_same_as" in meta(vault, ADA_K)).toBe(false);
    const before = readLaneText(vault, entity(vault, ADA).path);
    expect(setEntitiesApart(vault, { a: ADA, b: ADA_K, undo: true, now: NOW }).changed).toBe(false);
    expect(readLaneText(vault, entity(vault, ADA).path)).toBe(before);
  });

  test("an unknown name and one entity twice are refused before any write", () => {
    const vault = open(machine);
    person(vault, "Ada Lovelace");
    const before = readLaneText(vault, entity(vault, ADA).path);
    expect(refusal(() => apart(vault, ADA, "Grace Hopper"))).toBe(
      'entity not found: "Grace Hopper"',
    );
    expect(refusal(() => apart(vault, "Grace Hopper", ADA, true))).toContain("entity not found");
    expect(refusal(() => apart(vault, ADA, "Ada Lovelace"))).toContain(ADA);
    expect(readLaneText(vault, entity(vault, ADA).path)).toBe(before);
  });

  test("an archived entity is refused by its id with the way back", () => {
    const vault = open(machine);
    person(vault, "Ada Lovelace");
    person(vault, "Ada K. Lovelace");
    archiveEntity(vault, { query: "Ada K. Lovelace" }, { now: NOW });
    expect(refusal(() => apart(vault, ADA, ADA_K))).toContain("archived");
  });

  test("the record stands on the private page alone, whichever of the two is private", () => {
    const vault = open(machine);
    person(vault, "Ada Lovelace");
    person(vault, "Ada K. Lovelace");
    makePrivate(vault, ADA);
    const shared = env!.storeRoot;
    const before = partitionRecords(shared, "shared").length;
    apart(vault, ADA, ADA_K);
    // The smaller id is the open page's: the rule of the private side comes first.
    expect(meta(vault, ADA)["not_same_as"]).toEqual([ADA_K]);
    expect(isPrivatePage(vault, ADA_K)).toBe(false);
    expect(readLaneText(vault, entity(vault, ADA_K).path)).not.toMatch(/ada-lovelace|Ada Lovelace/);
    expect(partitionRecords(shared, "shared")).toHaveLength(before);
  });

  test("a page whose reservation cannot be read counts as private", () => {
    const vault = open(machine);
    person(vault, "Ada Lovelace");
    person(vault, "Ada K. Lovelace");
    editPage(vault, ADA, { Access: "Private " });
    expect(entity(vault, ADA).reserved).toBe(true);
    apart(vault, ADA, ADA_K);
    expect(meta(vault, ADA)["not_same_as"]).toEqual([ADA_K]);
    expect(meta(vault, ADA_K)["not_same_as"]).toBeUndefined();
  });

  test("two private entities keep the record on the page with the smaller id", () => {
    const vault = open(machine);
    person(vault, "Ada Lovelace");
    person(vault, "Ada K. Lovelace");
    makePrivate(vault, ADA);
    makePrivate(vault, ADA_K);
    apart(vault, ADA, ADA_K);
    expect(meta(vault, ADA_K)["not_same_as"]).toEqual([ADA]);
    expect(meta(vault, ADA)["not_same_as"]).toBeUndefined();
  });

  test("one becomes private later: recording again moves the record to its page", () => {
    const vault = open(machine);
    person(vault, "Ada Lovelace");
    person(vault, "Ada K. Lovelace");
    apart(vault, ADA, ADA_K);
    makePrivate(vault, ADA);
    expect(meta(vault, ADA_K)["not_same_as"]).toEqual([ADA]);
    expect(apart(vault, ADA, ADA_K).changed).toBe(true);
    expect(meta(vault, ADA)["not_same_as"]).toEqual([ADA_K]);
    expect("not_same_as" in meta(vault, ADA_K)).toBe(false);
    expect(isPrivatePage(vault, ADA_K)).toBe(false);
    expect(apart(vault, ADA, ADA_K).changed).toBe(false);
  });

  test("a page that names two entities made private since gives up both in one write and stays shared", () => {
    for (const undo of [false, true]) {
      const vault = open(machine);
      const [c, b1, b2] = ["Countess Ada", "Ada Byron", "Ada Lovelace"].map(
        (name) => person(vault, name).id,
      ) as [string, string, string];
      editPage(vault, c, { not_same_as: [b1, b2] });
      makePrivate(vault, b1);
      makePrivate(vault, b2);
      setEntitiesApart(vault, { a: c, b: b1, undo, now: LATER });
      expect(isPrivatePage(vault, c)).toBe(false);
      expect(meta(vault, c)).not.toHaveProperty("not_same_as");
      expect(heldApart(entity(vault, c), entity(vault, b1))).toBe(!undo);
      expect(heldApart(entity(vault, c), entity(vault, b2))).toBe(true);
      env!.cleanup();
    }
  });

  test("a single value written by hand stays beside the new record", () => {
    const vault = open(machine);
    const [a, b, c] = ["Ada Byron", "Ada Lovelace", "Countess Ada"].map(
      (name) => person(vault, name).id,
    ) as [string, string, string];
    editPage(vault, a, { not_same_as: b });
    expect(heldApart(entity(vault, a), entity(vault, b))).toBe(true);
    setEntitiesApart(vault, { a, b: c, now: LATER });
    expect(meta(vault, a)["not_same_as"]).toEqual([b, c]);
  });

  test.each([
    ["without a list", (id: string) => id],
    ["as a link", (id: string) => [`[[${id}]]`]],
  ])("a record written %s leaves the open page once its entity is private", (_name, written) => {
    const vault = open(machine);
    const [a, b] = ["Ada Byron", "Ada Lovelace"].map((name) => person(vault, name).id) as [
      string,
      string,
    ];
    editPage(vault, a, { not_same_as: written(b) });
    makePrivate(vault, b);
    setEntitiesApart(vault, { a, b, now: LATER });
    expect(meta(vault, a)["not_same_as"]).toBeUndefined();
    expect(meta(vault, b)["not_same_as"]).toEqual([a]);
    expect(isPrivatePage(vault, a)).toBe(false);
  });

  test("a name two categories hold is refused with the ids that tell them apart", () => {
    const vault = open(machine);
    const ids = [person(vault, "Mercury").id, person(vault, "Mercury", "places").id];
    const other = person(vault, "Venus").id;
    const said = refusal(() => setEntitiesApart(vault, { a: "Mercury", b: other, now: LATER }));
    for (const id of ids) expect(said).toContain(id);
    expect(said).toContain("by its id");
    expect(setEntitiesApart(vault, { a: ids[1]!, b: other, now: LATER }).changed).toBe(true);
  });

  test("every writer keeps the list word for word, an id that names nobody included", () => {
    const vault = open(machine);
    person(vault, "Ada Lovelace");
    person(vault, "Ada K. Lovelace");
    const list = ["ent-people-nobody", ADA_K];
    editPage(vault, ADA, { not_same_as: list });
    upsertEntity(vault, {
      category: "people",
      name: "Ada Lovelace",
      aliases: ["the analyst"],
      body: "Wrote the first program.",
      agent: "older",
      now: LATER,
      platformDirsEnv: processDirsEnv(),
    });
    expect(meta(vault, ADA)["not_same_as"]).toEqual(list);
    relateEntities(vault, {
      from: { query: "Ada Lovelace" },
      relation: "related",
      to: { query: "Ada K. Lovelace" },
      now: LATER,
    });
    archiveEntity(vault, { query: "Ada Lovelace" }, { now: LATER });
    archiveEntity(vault, { query: "Ada Lovelace" }, { now: LATER, restore: true });
    expect(meta(vault, ADA)["not_same_as"]).toEqual(list);
    apart(vault, ADA_K, "Ada Lovelace");
    // The record moves to its place; the id that names nobody stays.
    expect(meta(vault, ADA)["not_same_as"]).toEqual(["ent-people-nobody"]);
    expect(meta(vault, ADA_K)["not_same_as"]).toEqual([ADA]);
  });

  test("two doctor runs name no order of the pair and still name the third page", () => {
    const vault = open(machine);
    for (const name of ["Ada Lovelace", "Ada K. Lovelace", "A. Lovelace"]) person(vault, name);
    const free = pairsNamed(doctorMessages(vault));
    expect(free).toContain(pair(ADA, ADA_K));
    expect(free).toContain(pair(ADA, A_L));
    apart(vault, ADA, ADA_K);
    const expected = free.filter((named) => named !== pair(ADA, ADA_K));
    expect(pairsNamed(doctorMessages(vault))).toEqual(expected);
    expect(pairsNamed(doctorMessages(vault))).toEqual(expected);
    apart(vault, ADA, ADA_K, true);
    expect(pairsNamed(doctorMessages(vault))).toEqual(free);
  });
});

test("a pair private by its partition alone keeps the shared part free of its id", () => {
  const vault = open("store");
  person(vault, "Ada K. Lovelace");
  withOperationPrivacy(true, () => person(vault, "Ada Lovelace"));
  apart(vault, ADA_K, ADA);
  expect(meta(vault, ADA)["not_same_as"]).toEqual([ADA_K]);
  const shared = JSON.stringify(partitionRecords(env!.storeRoot, "shared"));
  expect(shared).not.toContain(ADA);
  expect(shared).not.toContain("Ada Lovelace");
});

test("an empty value holds nobody apart", () => {
  const vault = open("files");
  person(vault, "Ada Lovelace");
  person(vault, "Ada K. Lovelace");
  editPage(vault, ADA, { not_same_as: "" });
  expect(entity(vault, ADA).not_same_as).toBeUndefined();
  expect(heldApart(entity(vault, ADA), entity(vault, ADA_K))).toBe(false);
  editPage(vault, ADA, { not_same_as: ["", "  "] });
  expect(entity(vault, ADA).not_same_as).toBeUndefined();
});

test("two pages that claim one alias are reported although they are held apart", () => {
  const vault = open("files");
  person(vault, "Ada Lovelace");
  person(vault, "Ada K. Lovelace");
  for (const id of [ADA, ADA_K]) editPage(vault, id, { aliases: ["the countess"] });
  apart(vault, ADA, ADA_K);
  const messages = doctorMessages(vault);
  expect(messages.some((message) => message.startsWith("alias 'the countess'"))).toBe(true);
});

// ----- The law over generated registries ------------------------------------

const POOL: ReadonlyArray<readonly [category: string, name: string]> = [
  ["people", "Ada Lovelace"],
  ["people", "Ada K. Lovelace"],
  ["people", "A. Lovelace"],
  ["people", "Lovelace Ada King"],
  ["people", "Grace Hopper"],
  ["people", "G. Hopper"],
  ["orgs", "Acme Paris Works"],
  ["orgs", "Acme Paris"],
  ["orgs", "Acme Lyon Works"],
];

interface Plan {
  readonly members: ReadonlyArray<number>;
  /** Two members and whether the record is written by hand on the page the command would not take. */
  readonly records: ReadonlyArray<readonly [number, number, boolean]>;
  readonly merge: readonly [number, number];
}

const plans: fc.Arbitrary<Plan> = fc.record({
  members: fc.uniqueArray(fc.nat(POOL.length - 1), { minLength: 3, maxLength: 7 }),
  records: fc.array(fc.tuple(fc.nat(6), fc.nat(6), fc.boolean()), { maxLength: 3 }),
  merge: fc.tuple(fc.nat(6), fc.nat(6)),
});

type Nominator = (vault: string) => ReadonlyArray<string>;
const lexical: Nominator = (vault) =>
  entityLexicalAliasCandidates(vault, { threshold: 0.5 }).map((c) => pair(c.a, c.b));
/** The doctor's derived name variants alone: the lexical nominator answers nothing. */
const derived =
  (reads: Partial<DoctorPolicy> = {}): Nominator =>
  (vault) =>
    pairsNamed(doctorMessages(vault, { entityLexicalAliasCandidates: () => [], ...reads }));

interface Reached {
  held: number;
  unheldSimilar: number;
  merges: number;
}

/**
 * Whether each nominator names, before and after one merge, what it names in the
 * same brain without its records minus the pairs held apart: `true`, or where not.
 */
function lawHolds(
  plan: Plan,
  nominators: ReadonlyArray<Nominator>,
  reached: Reached,
): boolean | string {
  const brain = brainOn("files");
  try {
    const vault = brain.vault;
    const ids = plan.members.map((at) => person(vault, POOL[at]![1], POOL[at]![0]).id);
    const at = (n: number): string => ids[n % ids.length]!;
    const [keep, drop] = [at(plan.merge[0]), at(plan.merge[1])];
    const wanted = plan.records
      .map(([a, b, byHand]) => [at(a), at(b), byHand] as const)
      .filter(([a, b]) => a !== b);
    const held = new Set(wanted.map(([a, b]) => pair(a, b)));
    const mergeRefused = held.has(pair(keep, drop));
    const names = (): string[][] => nominators.map((nominate) => [...nominate(vault)].toSorted());
    const without = names();
    for (const [a, b, byHand] of wanted) {
      if (!byHand) apart(vault, a, b);
      else {
        const [small, great] = [a, b].toSorted() as [string, string];
        const list = entity(vault, great).not_same_as ?? [];
        editPage(vault, great, { not_same_as: [...list, small] });
      }
    }
    const minus = (all: string[][]): string[][] =>
      all.map((named) => named.filter((one) => !held.has(one)));
    for (const one of without.flat()) {
      if (held.has(one)) reached.held++;
      else reached.unheldSimilar++;
    }
    if (JSON.stringify(names()) !== JSON.stringify(minus(without))) return "before the merge";
    if (keep === drop) return true;
    const refused = refusal(() => merge(vault, keep, drop, true));
    const categoryOf = (id: string): string => entity(vault, id).category;
    if (refused === "category-mismatch") return categoryOf(keep) !== categoryOf(drop) || refused;
    if (mergeRefused) return refused === "held-apart" || "the merge of a pair held apart ran";
    if (refused !== "") return refused;
    reached.merges++;
    // What C was held apart from, A is now.
    for (const one of Array.from(held)) {
      const [a, b] = one.split(" ") as [string, string];
      if (a === drop) held.add(pair(keep, b));
      if (b === drop) held.add(pair(keep, a));
    }
    const after = names();
    const left = new Map(buildEntityIndex(vault).entities.map((e) => [e.id, e]));
    for (const one of held) {
      const [a, b] = one.split(" ").map((id) => left.get(id));
      if (a !== undefined && b !== undefined && !heldApart(a, b)) return `${one} was lost`;
    }
    // The records are taken away: what is left is the brain without them.
    for (const { id, not_same_as } of left.values()) {
      if (not_same_as !== undefined) editPage(vault, id, { not_same_as: [] });
    }
    return JSON.stringify(after) === JSON.stringify(minus(names())) || "after the merge";
  } finally {
    brain.cleanup();
  }
}

describe("the law over generated registries, records and one merge", () => {
  const SEED = 20261225;

  test("both nominators name what they named without records minus the pairs held apart", async () => {
    const reached: Reached = { held: 0, unheldSimilar: 0, merges: 0 };
    const run = await checkProperty(
      fc.property(plans, (plan) => {
        expect(lawHolds(plan, [lexical, derived()], reached)).toBe(true);
      }),
      { seed: SEED, numRuns: 120 },
    );
    expect(run.counterexample).toBeNull();
    expect(run.failed).toBe(false);
    for (const count of Object.values(reached)) expect(count).toBeGreaterThanOrEqual(10);
  });

  test("a nominator that looks the pair up in one order only is found", async () => {
    const oneOrder = (a: BrainEntity, b: BrainEntity): boolean =>
      a.not_same_as?.includes(b.id) === true;
    const run = await checkProperty(
      fc.property(plans, (plan) => {
        const reached: Reached = { held: 0, unheldSimilar: 0, merges: 0 };
        expect(lawHolds(plan, [derived({ heldApart: oneOrder })], reached)).toBe(true);
      }),
      { seed: SEED, numRuns: 120 },
    );
    expect(run.failed).toBe(true);
  });
});
