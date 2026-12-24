/**
 * Where a rule's subject records live (`rule-subject-place.ts`): with the
 * rule as the pages show it. A rule `shared` holds has them in `shared`
 * however much private history it has; a rule only `private` holds keeps
 * them there; a project name only private sources hold stays out of
 * `shared`, also from the reason a quarantine or a strike gives.
 */

import { afterEach, beforeEach, describe, expect, test } from "bun:test";

import { holdBackMisfiled, classifyRules } from "../../../src/core/rules/rule-classify.ts";
import {
  PRIVATE_PROJECT_WORDS,
  projectKey,
  subjectPlacement,
} from "../../../src/core/rules/rule-subject-place.ts";
import { readRuleSubjects, rulePartition } from "../../../src/core/rules/rule-subject-store.ts";
import { acceptBatch, closeBatch, nextBatch } from "../../../src/core/repairs/batches.ts";
import { unclassifiedIds } from "../../../src/core/rules/rule-classify.ts";
import { appendRecords, type AppendInput } from "../../../src/core/store/appender.ts";
import { openStore } from "../../../src/core/store/store-open.ts";
import type { StoreHandle } from "../../../src/core/store/store-handle.ts";
import { newUlid } from "../../../src/core/store/ulid.ts";
import { makeTestStore, type TestStore } from "../../helpers/test-store.ts";
import { records } from "../repairs/helpers.ts";

let ts: TestStore;
let store: StoreHandle;

beforeEach(() => {
  ts = makeTestStore("o2b-subject-place-");
  store = openStore({ root: ts.root, device: "test-device" });
});

afterEach(() => ts.cleanup());

function version(partition: "shared" | "private", id: string, principle: string): AppendInput {
  return {
    partition,
    stream: "events",
    kind: "preference-set",
    agent: "t",
    body: { authority: "agent", preference: id, fields: { principle, status: "confirmed" } },
  };
}

function privateTopic(project: string): AppendInput {
  return {
    partition: "private",
    stream: "topics",
    kind: "topic-create",
    agent: "t",
    topic: newUlid(Date.now()),
    body: { authority: "model", title: "t", scope: `project:${project}` },
  };
}

test("a project's key meets its spellings", () => {
  expect(projectKey("Open Second Brain")).toBe("open-second-brain");
  expect(projectKey("open_second.brain")).toBe("open-second-brain");
  expect(projectKey("  ")).toBe("");
});

describe("the partition of a rule's records", () => {
  test("shared history places it in shared, private history notwithstanding; private only in private; unknown none", () => {
    appendRecords(store, [
      version("shared", "pref-both", "Answer briefly."),
      version("private", "pref-both", "Answer briefly."),
      version("private", "pref-both", "Answer briefly."),
      version("private", "pref-private", "Back up nightly."),
      version("shared", "pref-shared", "Say what is unknown."),
    ]);
    const read = readRuleSubjects()!;
    expect(rulePartition(read, "pref-both")).toBe("shared");
    expect(rulePartition(read, "pref-private")).toBe("private");
    expect(rulePartition(read, "pref-shared")).toBe("shared");
    expect(rulePartition(read, "pref-none")).toBeNull();
  });

  test("a shared version with a private region is not a shown one", () => {
    const list = [
      {
        ...fakeRecord("r1", "pref-x"),
        body: {
          authority: "agent",
          preference: "pref-x",
          fields: { principle: "<private>x</private>", status: "confirmed" },
        },
      },
      fakeRecord("r2", "pref-x"),
    ];
    const placement = subjectPlacement(list, new Set(["r2"]));
    expect(placement.shownShared("pref-x")).toBe(false);
    expect(placement.partition("pref-x")).toBe("private");
  });
});

function fakeRecord(id: string, preference: string) {
  return {
    v: 1,
    id,
    hlc: `${id === "r1" ? 1_700_000_000_000 : 1_700_000_000_001}.0`,
    device: "d",
    agent: "t",
    kind: "preference-set",
    scope: null,
    topic: null,
    sum: "",
    body: { authority: "agent", preference, fields: { principle: "p", status: "confirmed" } },
  };
}

describe("a private project's name stays out of shared", () => {
  test("a project only a private topic names is withheld; one the pulse board names is not; a new one is not", () => {
    appendRecords(store, [
      version("shared", "pref-a", "Keep the board tidy."),
      version("private", "pref-a", "Keep the board tidy."),
      privateTopic("Hidden Lab"),
      {
        partition: "shared",
        stream: "pulse",
        kind: "pulse-project",
        agent: "t",
        body: { name: "Atlas", key: "atlas" },
      },
    ]);
    const placement = readRuleSubjects()!.placement;
    expect(placement.projectWithheld("pref-a", "hidden-lab")).toBe(true);
    expect(placement.projectWithheld("pref-a", "ATLAS")).toBe(false);
    expect(placement.projectWithheld("pref-a", "Brand New")).toBe(false);
    expect(placement.subjectPartition("pref-a", { about: "project", project: "Hidden Lab" })).toBe(
      "private",
    );
    expect(placement.subjectPartition("pref-a", { about: "environment" })).toBe("shared");
    expect(placement.reasonFor("pref-a", "it names the project Hidden Lab")).toBe(
      `it names the project ${PRIVATE_PROJECT_WORDS}`,
    );
    expect(placement.reasonFor("pref-a", "it names the project Atlas")).toBe(
      "it names the project Atlas",
    );
  });

  test("a private name in full-width letters is masked in a reason as its plain spelling is", () => {
    appendRecords(store, [
      version("shared", "pref-a", "Keep the board tidy."),
      privateTopic("\uFF48\uFF49\uFF44\uFF44\uFF45\uFF4E-\uFF4C\uFF41\uFF42"),
    ]);
    const placement = readRuleSubjects()!.placement;
    expect(placement.projectWithheld("pref-a", "hidden-lab")).toBe(true);
    // A refusal names the project as `namedProject` reads it: normalised.
    expect(placement.reasonFor("pref-a", "refused: it names the project hidden-lab")).toBe(
      `refused: it names the project ${PRIVATE_PROJECT_WORDS}`,
    );
    expect(
      placement.reasonFor(
        "pref-a",
        "it names the project \uFF48\uFF49\uFF44\uFF44\uFF45\uFF4E Lab",
      ),
    ).toBe(`it names the project ${PRIVATE_PROJECT_WORDS}`);
  });

  test("the later check holds a shared person rule back in shared, without the private name", () => {
    appendRecords(store, [
      version("shared", "pref-lab", "Keep the Hidden Lab notes short."),
      version("private", "pref-lab", "Keep the Hidden Lab notes short."),
    ]);
    classifyRules([{ preference: "pref-lab", about: "person", facet: "working-style" }], {
      agent: "agent-a",
      authority: "agent",
      now: new Date(),
    });
    // The project is learned since, from a private topic.
    appendRecords(store, [privateTopic("Hidden Lab")]);
    const held = holdBackMisfiled({ now: new Date() });
    expect(held.map((h) => h.preference)).toEqual(["pref-lab"]);
    const quarantine = records(store, "shared").find((r) => r.kind === "rule-subject-quarantine")!;
    expect(String(quarantine.body["reason"])).toBe(`it names the project ${PRIVATE_PROJECT_WORDS}`);
    expect(JSON.stringify(records(store, "shared"))).not.toContain('Hidden Lab"');
    expect(readRuleSubjects()!.placement.sharedSubjects.get("pref-lab")?.quarantine).not.toBeNull();
  });
});

describe("a batch that has nothing to offer says why", () => {
  test("rules resting as uncertain and rules the repair files by shape are counted", () => {
    appendRecords(store, [
      version("shared", "pref-path", "Keep logs under ~/work/logs/ always."),
      version("shared", "pref-rest", "Prefer fewer, larger changes."),
    ]);
    const read = readRuleSubjects()!;
    const at = Date.now();
    const first = nextBatch(read, store.deviceStateDir, at, unclassifiedIds(read));
    if (first.status !== "batch") throw new Error(first.status);
    expect(first.batch.ids).toEqual(["pref-rest"]);
    expect(first.projects).toEqual([]);
    // Set it aside as uncertain, as closing an answered batch does.
    closeBatch(
      store.deviceStateDir,
      {
        batch: first.batch.id,
        items: [],
        uncertain: 1,
        uncertainIds: ["pref-rest"],
        repair: { rule: "rules-without-subject", version: "2.6.3", run: first.batch.id },
      },
      at,
    );
    expect(nextBatch(read, store.deviceStateDir, at, unclassifiedIds(read))).toEqual({
      status: "none",
      uncertain: 1,
      byShape: 1,
    });
  });
});

describe("a batch of one project in several spellings collapses", () => {
  test("six answers that name one known project in six spellings are rejected", () => {
    appendRecords(store, [
      {
        partition: "shared",
        stream: "pulse",
        kind: "pulse-project",
        agent: "t",
        body: { name: "Atlas", key: "atlas" },
      },
      ...["a", "b", "c", "d", "e", "f"].map((x) =>
        version("shared", `pref-${x}`, `Rule ${x} keeps its own words.`),
      ),
    ]);
    const read = readRuleSubjects()!;
    const at = Date.now();
    const next = nextBatch(read, store.deviceStateDir, at, unclassifiedIds(read));
    if (next.status !== "batch") throw new Error(next.status);
    expect(next.batch.ids.length).toBe(6);
    const spellings = ["Atlas", "atlas", "ATLAS", "AtLaS", "aTlAs", "atlaS"];
    expect(() =>
      acceptBatch(
        read,
        store.deviceStateDir,
        next.batch.id,
        next.batch.ids.map((preference, i) => ({
          preference,
          about: "project",
          project: spellings[i]!,
        })),
        at,
      ),
    ).toThrow(/does not collapse to one label/u);
  });

  test("an answer that drops the separators of a known name is filed under its spelling", () => {
    appendRecords(store, [
      {
        partition: "shared",
        stream: "pulse",
        kind: "pulse-project",
        agent: "t",
        body: { name: "Hidden Lab", key: "hidden-lab" },
      },
      ...["a", "b", "c", "d", "e", "f"].map((x) =>
        version("shared", `pref-${x}`, `Rule ${x} keeps its own words.`),
      ),
    ]);
    const read = readRuleSubjects()!;
    const at = Date.now();
    const next = nextBatch(read, store.deviceStateDir, at, unclassifiedIds(read));
    if (next.status !== "batch") throw new Error(next.status);
    // Six answers, three spelled as stored and three without the space, are one label.
    expect(() =>
      acceptBatch(
        read,
        store.deviceStateDir,
        next.batch.id,
        next.batch.ids.map((preference, i) => ({
          preference,
          about: "project",
          project: i % 2 === 0 ? "Hidden Lab" : "HiddenLab",
        })),
        at,
      ),
    ).toThrow(/does not collapse to one label/u);
    const again = nextBatch(read, store.deviceStateDir, at, unclassifiedIds(read));
    if (again.status !== "batch") throw new Error(again.status);
    const accepted = acceptBatch(
      read,
      store.deviceStateDir,
      again.batch.id,
      again.batch.ids.map((preference, i) =>
        i === 0
          ? { preference, about: "project", project: "HiddenLab" }
          : { preference, about: "environment" },
      ),
      at,
    );
    expect(accepted.items[0]).toEqual({
      preference: again.batch.ids[0]!,
      about: "project",
      project: "Hidden Lab",
    });
  });
});
