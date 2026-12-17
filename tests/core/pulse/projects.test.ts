import { defaultConfigPath } from "../../../src/core/config.ts";
/**
 * Projects (design D1, D4; spec `pulse-board` "An item is named by a
 * token", "A project is an association or a repository, and everything
 * else is outside projects"): the project record a project's first raise
 * writes, the letters proposed from its name by a pure function, the
 * canonical id of a project by record order with every id of its key
 * resolving to it, and two projects claiming one set of letters resolved
 * by record order the same way on every machine.
 */
import { afterEach, beforeEach, describe, expect, test } from "bun:test";

import { PULSE_STREAM, SESSION_ROLE_ENV } from "../../../src/core/pulse/constants.ts";
import { foldPulse, type PulseFold } from "../../../src/core/pulse/fold.ts";
import { pulseWrite, type PulseCaller } from "../../../src/core/pulse/handler.ts";
import type { PulseProject } from "../../../src/core/pulse/identity.ts";
import { proposeLetters } from "../../../src/core/pulse/projects.ts";
import type { StoreRecord } from "../../../src/core/store/envelope.ts";
import { readStreamRecords } from "../../../src/core/store/read/stream-read.ts";
import { isUlid } from "../../../src/core/store/ulid.ts";
import { withDeviceId } from "../../helpers/device-id.ts";
import { makeTestStore, type TestStore } from "../../helpers/test-store.ts";
import { at, projectRec, raiseRec, ref } from "./fixtures/records.ts";
import { repoProject } from "./fixtures/project.ts";
import { withChangeText } from "./fixtures/change-text.ts";
import { wordsOutsideLatin } from "../../helpers/unicode-samples.ts";
import { PULSE_VIEW_OPERATIONS } from "../../../src/core/maintenance/pulse-operations.ts";

describe("proposeLetters", () => {
  test.each([
    ["Sample Notes Box", "snb"],
    ["sample-notes-box", "snb"],
    ["agentic playbooks builder and more", "apb"],
    ["Golden Fish", "gf"],
    ["golden_fish", "gf"],
    // One word: its first letter, then the first consonant after it.
    ["Beta", "bt"],
    ["alpha", "al"],
    // No consonant after the first letter: the next letter.
    ["Io", "io"],
    // Marks are dropped, digits split words.
    ["Été Notes", "en"],
    ["web3 tools", "wt"],
    // One letter in all: padded with x.
    ["Q", "qx"],
    // No ASCII letter at all (caseless letters outside the Latin script,
    // built from Unicode properties): the letters of "project".
    [wordsOutsideLatin(1, 6, "caseless")[0]!, "pr"],
  ])("%s proposes %s", (name, letters) => {
    expect(proposeLetters(name, [])).toBe(letters);
  });

  test("a taken proposal: its last letter replaced by x, z, v, w, j, then pairs with its first letter", () => {
    expect(proposeLetters("Golden Fish", ["gf"])).toBe("gx");
    expect(proposeLetters("Golden Fish", ["gf", "gx"])).toBe("gz");
    expect(proposeLetters("Golden Fish", ["gf", "gx", "gz", "gv", "gw"])).toBe("gj");
    const tail = ["gf", "gx", "gz", "gv", "gw", "gj"];
    expect(proposeLetters("Golden Fish", tail)).toBe("ga");
    // Pairs in lexical order, skipping q and every taken pair.
    const aToP = "abcdefghijklmnop".split("").map((c) => `g${c}`);
    expect(proposeLetters("Golden Fish", [...tail, ...aToP])).toBe("gr");
    expect(proposeLetters("Sample Notes Box", ["snb"])).toBe("snx");
    expect(proposeLetters("Sample Notes Box", ["snb", "snx", "snz", "snv", "snw", "snj"])).toBe(
      "sa",
    );
  });

  test("never q and always two to four lower-case letters, whatever is taken", () => {
    const taken: string[] = [];
    for (let i = 0; i < 60; i++) {
      const letters = proposeLetters("Golden Fish", taken);
      expect(letters).toMatch(/^[a-z]{2,4}$/);
      expect(letters).not.toBe("q");
      expect(taken).not.toContain(letters);
      taken.push(letters);
    }
  });

  test("a pure function: the order of taken letters does not matter", () => {
    const taken = ["gf", "gx", "gz"];
    expect(proposeLetters("Golden Fish", taken)).toBe(
      proposeLetters("Golden Fish", taken.toReversed()),
    );
    expect(proposeLetters("Golden Fish", new Set(taken))).toBe("gv");
  });
});

/** Each item's id, token and group, by id. */
const view = (fold: PulseFold): Array<[string, string, string]> =>
  [...fold.items.values()]
    .map((i): [string, string, string] => [i.id, i.number, i.project])
    .toSorted((a, b) => (a[0] < b[0] ? -1 : 1));

/** Every arrival order of `records` folds to the same tokens. */
function tokens(records: ReadonlyArray<StoreRecord>): Array<[string, string, string]> {
  const forward = view(foldPulse(records, { now: at(60) }));
  expect(view(foldPulse(records.toReversed(), { now: at(60) }))).toEqual(forward);
  return forward;
}

describe("projects in the fold", () => {
  test("two ids of one key are one project, with the first record's id and letters", () => {
    const [idA, idB] = [ref(at(0)), ref(at(2))];
    const [itemA, itemB] = [ref(at(1)), ref(at(3))];
    const records = [
      projectRec({ at: at(0), device: "dev-a", key: "beta-tools", id: idA, letters: "bt" }),
      raiseRec({ at: at(1), device: "dev-a", item: itemA, project_id: idA, n: 1 }),
      // Minted by the other machine before it saw the first: other letters too.
      projectRec({ at: at(2), device: "dev-b", key: "beta-tools", id: idB, letters: "be" }),
      raiseRec({ at: at(3), device: "dev-b", item: itemB, project_id: idB, n: 2 }),
    ];
    expect(tokens(records)).toEqual(
      [
        [itemA, "bt1", "beta-tools"],
        [itemB, "bt2", "beta-tools"],
      ].toSorted((a, b) => (a[0]! < b[0]! ? -1 : 1)) as Array<[string, string, string]>,
    );
    const fold = foldPulse(records, { now: at(60) });
    expect([fold.items.get(itemA)!.projectId, fold.items.get(itemB)!.projectId]).toEqual([
      idA,
      idA,
    ]);
    expect(fold.rejected).toEqual([]);
  });

  test("two projects claiming one set of letters: the first in record order holds them", () => {
    const [idA, idB] = [ref(at(0)), ref(at(2))];
    const [itemA, itemB] = [ref(at(1)), ref(at(3))];
    const records = [
      projectRec({
        at: at(0),
        device: "dev-a",
        key: "sample-notes-box",
        name: "Sample Notes Box",
        id: idA,
        letters: "snb",
      }),
      raiseRec({ at: at(1), device: "dev-a", item: itemA, project_id: idA, n: 1 }),
      projectRec({
        at: at(2),
        device: "dev-b",
        key: "silver-north-bay",
        name: "Silver North Bay",
        id: idB,
        letters: "snb",
      }),
      raiseRec({ at: at(3), device: "dev-b", item: itemB, project_id: idB, n: 1 }),
    ];
    const byItem = new Map(tokens(records).map(([item, token]) => [item, token]));
    expect(byItem.get(itemA)).toBe("snb1");
    // The other project's next proposal with the first's letters taken.
    expect(byItem.get(itemB)).toBe(proposeLetters("Silver North Bay", ["snb"]) + "1");
    expect(byItem.get(itemB)).toBe("snx1");
  });

  test("a raise naming a project no record defines is rejected", () => {
    const item = ref(at(1));
    const fold = foldPulse([raiseRec({ at: at(1), item, project_id: ref(at(0)), n: 1 })], {
      now: at(60),
    });
    expect(fold.items.has(item)).toBe(false);
    expect(fold.rejected).toHaveLength(1);
  });

  test("outside projects needs no record: q and its own counter", () => {
    const [a, b] = [ref(at(1)), ref(at(2))];
    expect(
      tokens([
        raiseRec({ at: at(1), item: a, project_id: "outside", n: 1 }),
        raiseRec({ at: at(2), item: b, project_id: "outside", n: 2 }),
      ]).map(([, token]) => token),
    ).toEqual([a, b].toSorted().map((id) => (id === a ? "q1" : "q2")));
  });
});

const agent = (project: PulseProject): PulseCaller => ({
  project,
  agent: "agent-1",
  session: null,
  authority: "agent",
});

/** Raise one notice in `project` on `dev-a`. */
function raise(project: PulseProject, summary: string): void {
  const answer = withDeviceId("dev-a", () =>
    pulseWrite(
      { view: PULSE_VIEW_OPERATIONS, caller: agent(project), configPath: defaultConfigPath() },
      withChangeText({ changes: [{ action: "raise", kind: "notice", summary }] }),
    ),
  );
  expect(answer.status).toBe("ok");
}

describe("the project record of a write", () => {
  let store: TestStore;
  let savedRole: string | undefined;
  beforeEach(() => {
    store = makeTestStore("o2b-pulse-projects-");
    savedRole = process.env[SESSION_ROLE_ENV];
    delete process.env[SESSION_ROLE_ENV];
  });
  afterEach(() => {
    store.cleanup();
    if (savedRole === undefined) delete process.env[SESSION_ROLE_ENV];
    else process.env[SESSION_ROLE_ENV] = savedRole;
  });

  const records = () => readStreamRecords(store.root, "shared", { stream: PULSE_STREAM }).records;

  test("the first raise of a project writes its record once, before the item", () => {
    raise(repoProject("Sample Notes Box"), "first");
    raise(repoProject("Sample Notes Box"), "second");
    const all = records();
    expect(all.map((r) => r.kind)).toEqual(["pulse-project", "pulse-raise", "pulse-raise"]);
    const project = all[0]!.body;
    expect(project).toMatchObject({
      key: "sample-notes-box",
      name: "Sample Notes Box",
      letters: "snb",
      origin: "repository",
      authority: "agent",
    });
    expect(isUlid(project["id"])).toBe(true);
    expect(all.slice(1).map((r) => r.body["project_id"])).toEqual([project["id"], project["id"]]);
  });

  test("an association keeps its origin, and a second project takes free letters", () => {
    raise({ origin: "association", name: "Sample Notes Box", key: "sample-notes-box" }, "one");
    raise(repoProject("Silver North Bay"), "two");
    const projects = records().filter((r) => r.kind === "pulse-project");
    expect(projects.map((r) => [r.body["origin"], r.body["letters"]])).toEqual([
      ["association", "snb"],
      ["repository", "snx"],
    ]);
  });

  test("outside projects writes no project record", () => {
    raise("outside", "loose");
    expect(records().map((r) => [r.kind, r.body["project_id"]])).toEqual([
      ["pulse-raise", "outside"],
    ]);
  });
});
