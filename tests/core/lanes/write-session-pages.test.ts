/**
 * A page a write session commits is a page of its lane: where the machine
 * keeps its brain pages in the store it is an entry there, so the lists and
 * the search find it, and nothing is written into the vault. Where the
 * pages are files it is a file. A path no entry of the store can have is
 * refused before the session exists.
 */
import { afterEach, describe, expect, spyOn, test } from "bun:test";
import * as fs from "node:fs";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  statSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";

import { openNotes, type WriteSessionEnvelope } from "../../../src/core/brain/notes/index.ts";
import { defaultConfigPath, readDeviceId } from "../../../src/core/config.ts";
import {
  clearOriginChannel,
  ORIGIN_CHANNEL,
  setOriginChannel,
} from "../../../src/core/origin-channel.ts";
import { TRANSPORT_REACH } from "../../../src/core/paths/index.ts";
import { processDirsEnv } from "../../../src/core/runtime/index.ts";
import { openSearch } from "../../../src/core/search/index.ts";
import { appendRecord } from "../../../src/core/store/appender.ts";
import { withPrivateWithheld } from "../../../src/core/store/caller-reach.ts";
import {
  isPrivateEntry,
  laneTextParts,
  textKeepingPrivacy,
} from "../../../src/core/store/lane-entry-store.ts";
import { probeIndexedStore, storeIndexPath } from "../../../src/core/store/index-location.ts";
import { listIngestedSources } from "../../../src/core/sources/ingest/sources-registry.ts";
import { openStoreMigration } from "../../../src/core/store-migration/index.ts";
import {
  acquireLaneLock,
  laneEntryInPrivate,
  readLaneText,
  removeLanePage,
  writeLanePage,
} from "../../../src/core/store/lane-pages.ts";
import { LaneEntryWithheldError } from "../../../src/core/store/lane-reach-guard.ts";
import { LOCK_WAIT_BUDGET_ENV } from "../../../src/core/brain/sync-lockfile.ts";
import { SNAPSHOT_GATE } from "../../helpers/destructive-effects.ts";
import { CHMOD_CANNOT_DENY } from "../../helpers/platform.ts";
import { hostReindexStartInput } from "../../helpers/reindex-start-input.ts";
import { testRulePolicy } from "../../helpers/rule-policy.ts";
import { MIGRATION_HOST } from "../../helpers/store-migration-operations.ts";
import { migrationSite } from "../../helpers/store-migration-site.ts";
import { isPrivatePageFile } from "../../../src/core/store/private-page.ts";
import { openStore } from "../../../src/core/store/store-open.ts";
import { makeConfig } from "../../helpers/search-fixtures.ts";
import { LANE_MODES, makeLaneEnv, type LaneEnv, type LaneMode } from "./fixtures/lane-env.ts";

const {
  WriteSessionRequestError,
  approveSession,
  dispatchSubmit,
  listWriteSessions,
  openArtifactSession,
  openPanelSession,
} = await openNotes().session();
const { search } = await openSearch().search();
const { runAutoTransition } = await openStoreMigration().transition();
const { reindexVault } = await openSearch().index();

/** Zero: every search looks at the store at once. */
const CATCH_UP_INTERVAL_ENV = "OPEN_SECOND_BRAIN_STORE_CATCHUP_INTERVAL_MS";
/** The lanes a session may write (`docs/cli-reference.md`). */
const SESSION_LANES = ["sources", "reports", "distillations", "notes", "decisions/panels"].map(
  (lane) => `Brain/${lane}`,
);
const NOW = "2026-11-20T10:00:00.000Z";
const SOURCE = "Brain/sources/terns.md";
/** A time before every record a test writes. */
const LONG_AGO = new Date("2026-01-01T00:00:00.000Z");
const HOUR_MS = 3_600_000;

const savedInterval = process.env[CATCH_UP_INTERVAL_ENV];
let lane: LaneEnv | null = null;
afterEach(() => {
  if (savedInterval === undefined) delete process.env[CATCH_UP_INTERVAL_ENV];
  else process.env[CATCH_UP_INTERVAL_ENV] = savedInterval;
  lane?.cleanup();
  lane = null;
});
function env(mode: LaneMode): LaneEnv {
  lane = makeLaneEnv(mode, "o2b-ws-pages-");
  return lane;
}

const page = (word: string, more = ""): string =>
  `---\nkind: brain-source\nsource_path: Articles/terns.md\n${more}---\n\n# Terns\n\nThey nest at ${word}.\n`;

function open(
  e: LaneEnv,
  targetPath: string,
  over: { intent?: "create" | "overwrite" | "merge"; requireReview?: boolean } = {},
): WriteSessionEnvelope {
  return openArtifactSession(e.vault, {
    readDeviceId,
    agent: "tester",
    targetPath,
    now: NOW,
    ...over,
  });
}
function submit(e: LaneEnv, sessionId: string, artifact: string): WriteSessionEnvelope {
  return dispatchSubmit(e.vault, {
    sessionId,
    text: artifact,
    now: NOW,
    policy: testRulePolicy,
    configPath: defaultConfigPath(),
  });
}
const commit = (
  e: LaneEnv,
  target: string,
  text: string,
  intent: "create" | "overwrite" | "merge" = "create",
): WriteSessionEnvelope => submit(e, open(e, target, { intent }).session_id, text);

const textAt = (e: LaneEnv, target: string): string | null =>
  readLaneText(e.vault, join(e.vault, target));

/** How many records the store holds of the pages in the lane of {@link SOURCE}; a session is one of another lane. */
const sourceRecords = (e: LaneEnv): number =>
  e.laneRecords().filter(({ body }) => body["lane"] === "sources").length;

/** A file an earlier release left at `target`, which no list reads on a store machine. */
function leaveFile(e: LaneEnv, target: string, text: string): string {
  const path = join(e.vault, target);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
  return path;
}

/**
 * An agent's removal of the page at `target`, and a file the store never
 * took in at its path, last written before the removal (`old`) or after it.
 */
function removedOverFile(e: LaneEnv, target: string, text: string, old = true): string {
  const path = join(e.vault, target);
  writeLanePage(e.vault, path, { kind: "brain-source" }, "Of another machine.\n");
  removeLanePage(e.vault, path, SNAPSHOT_GATE);
  leaveFile(e, target, text);
  if (old) utimesSync(path, LONG_AGO, LONG_AGO);
  return path;
}

/** The import of late writes, as a session start or `o2b brain migrate-store` runs it. */
function importLateWrites(e: LaneEnv): void {
  const run = runAutoTransition({
    store: openStore({ root: e.env.storeRoot, device: "dev-a" }),
    vault: e.vault,
    agent: "tester",
    at: migrationSite(),
    vaultId: null,
    trigger: "worker",
    preferenceText: MIGRATION_HOST.preferenceText,
  });
  expect(["imported", "idle"]).toContain(run.status);
}

for (const mode of LANE_MODES) {
  describe(`a committed page is a page of its lane (${mode})`, () => {
    test("in every lane a session may write", () => {
      const e = env(mode);
      const before = e.vaultHash();
      for (const folder of SESSION_LANES) {
        for (const name of ["terns.md", "deep/terns.md"]) {
          const target = `${folder}/${name}`;
          expect(commit(e, target, page(folder)).status).toBe("done");
          expect(textAt(e, target)).toBe(page(folder));
          expect(existsSync(join(e.vault, target))).toBe(mode === "legacy");
        }
      }
      // On a store machine no byte lands in the vault, nor in the root a
      // machine without a vault is handed.
      if (mode !== "legacy") expect(e.vaultHash()).toBe(before);
      expect(listIngestedSources(e.vault).map((s) => s.path)).toEqual([SOURCE]);
    });

    test("merge and overwrite change the page, create refuses it", () => {
      const e = env(mode);
      commit(e, SOURCE, page("the north shore"));
      expect(commit(e, SOURCE, page("the pier")).errors.map((x) => x.code)).toEqual([
        "target-exists",
      ]);
      expect(textAt(e, SOURCE)).toBe(page("the north shore"));

      const merged = open(e, SOURCE, { intent: "merge" });
      expect(submit(e, merged.session_id, page("the marsh")).status).toBe("done");
      expect(textAt(e, SOURCE)).toBe(
        `${page("the north shore")}\n<!-- o2b:ws-merge ${merged.session_id} -->\n\n${page("the marsh")}`,
      );

      expect(commit(e, SOURCE, page("the dunes"), "overwrite").status).toBe("done");
      expect(textAt(e, SOURCE)).toBe(page("the dunes"));
    });

    test("an approved page, and a target taken while it waited for review", () => {
      const e = env(mode);
      const approve = (sessionId: string): WriteSessionEnvelope =>
        approveSession(
          e.vault,
          { sessionId, now: NOW, policy: testRulePolicy },
          defaultConfigPath(),
        );
      const first = open(e, SOURCE, { requireReview: true });
      const second = open(e, SOURCE, { requireReview: true });
      expect(submit(e, first.session_id, page("the north shore")).status).toBe("needs-review");
      expect(submit(e, second.session_id, page("the pier")).status).toBe("needs-review");
      expect(textAt(e, SOURCE)).toBeNull();
      expect(approve(first.session_id).status).toBe("done");
      expect(approve(second.session_id).errors.map((x) => x.code)).toEqual(["target-exists"]);
      expect(textAt(e, SOURCE)).toBe(page("the north shore"));
    });
  });
}

describe("a page of a write session on a store machine", () => {
  test("is found by a search, also after an overwrite", async () => {
    const e = env("store");
    const store = probeIndexedStore(e.env.storeRoot, processDirsEnv());
    if (store === null) throw new Error("no store under the fixture root");
    const config = {
      ...makeConfig({ vault: e.vault, dbPath: storeIndexPath(store, e.vault) }),
      brainStore: store,
    };
    // Every write is read at once, not after the pause between two looks at the store.
    process.env[CATCH_UP_INTERVAL_ENV] = "0";
    const found = async (query: string): Promise<string[]> => {
      const { results } = await search(config, {
        query,
        limit: 5,
        transportReach: TRANSPORT_REACH.local,
        backgroundBuild: hostReindexStartInput(),
      });
      return results.map((hit) => hit.content).filter((text) => text.includes(query));
    };
    await reindexVault(config);
    commit(e, SOURCE, page("ternhaven"));
    expect(await found("ternhaven")).toHaveLength(1);
    commit(e, SOURCE, page("dunehaven"), "overwrite");
    expect(await found("dunehaven")).toHaveLength(1);
    // A file left at its path is imported as an earlier version: neither shown nor found.
    leaveFile(e, SOURCE, page("shorehaven"));
    importLateWrites(e);
    expect([textAt(e, SOURCE), await found("shorehaven")]).toEqual([page("dunehaven"), []]);
    expect(await found("dunehaven")).toHaveLength(1);
  });

  test("a panel's note is a page of its lane", () => {
    const e = env("store");
    const before = e.vaultHash();
    const target = "Brain/decisions/panels/where-terns-nest.md";
    const opened = openPanelSession(e.vault, {
      readDeviceId,
      agent: "tester",
      topic: "Where terns nest",
      personas: ["technical"],
      targetPath: target,
      now: NOW,
    });
    let answer: WriteSessionEnvelope = opened;
    for (const text of ["They need open sand.", "Keep the shore closed in spring."]) {
      answer = submit(e, opened.session_id, text);
    }
    expect(answer.status).toBe("done");
    expect(textAt(e, target)).toContain("Keep the shore closed in spring.");
    expect(e.vaultHash()).toBe(before);
  });

  test("a reserved page is written to the private partition, and an overwrite keeps it there", () => {
    const e = env("store");
    commit(e, SOURCE, page("the cove", "visibility: private\n"));
    expect(laneEntryInPrivate(e.vault, join(e.vault, SOURCE))).toBe(true);
    commit(e, SOURCE, page("the pier"), "overwrite");
    expect(textAt(e, SOURCE)).toBe(page("the pier"));
    expect(laneEntryInPrivate(e.vault, join(e.vault, SOURCE))).toBe(true);
  });

  test("a page still in the file an earlier release left keeps what is committed when it is imported", () => {
    const e = env("store");
    const REPORT = "Brain/reports/terns.md";
    const merged = leaveFile(e, SOURCE, page("the north shore"));
    const overwritten = leaveFile(e, REPORT, page("the north shore"));
    expect(commit(e, SOURCE, page("the pier")).errors.map((x) => x.code)).toEqual([
      "target-exists",
    ]);
    expect(readFileSync(merged, "utf8")).toBe(page("the north shore"));

    const done = commit(e, SOURCE, page("the marsh"), "merge");
    expect([done.status, done.prompt]).toEqual([
      "done",
      expect.stringContaining("o2b brain migrate-store"),
    ]);
    expect(commit(e, REPORT, page("the dunes"), "overwrite").status).toBe("done");
    // The store must not hold a copy that the import would put the file over.
    expect([textAt(e, SOURCE), textAt(e, REPORT)]).toEqual([null, null]);
    expect(readFileSync(overwritten, "utf8")).toBe(page("the dunes"));

    importLateWrites(e);
    expect(textAt(e, SOURCE)).toBe(readFileSync(merged, "utf8"));
    expect(textAt(e, SOURCE)).toContain("the north shore");
    expect(textAt(e, SOURCE)).toContain("the marsh");
    expect(textAt(e, REPORT)).toBe(page("the dunes"));

    // Imported once, the page lives in the store and the file is history.
    expect(commit(e, REPORT, page("the cliff"), "overwrite").status).toBe("done");
    importLateWrites(e);
    expect(textAt(e, REPORT)).toBe(page("the cliff"));
  });

  test.each([
    ["by its mark", page("the cove", "visibility: private\n"), ""],
    ["by a private region", page("the cove <private>and the reef</private>"), ""],
    ["whatever the new text declares", page("the cove", "visibility: private\n"), "team"],
  ])("a file kept private %s stays so when its text is replaced", (_, left, declared) => {
    const e = env("store");
    leaveFile(e, SOURCE, left);
    const text = page("the pier", declared === "" ? "" : `visibility: ${declared}\n`);
    expect(commit(e, SOURCE, text, "overwrite").status).toBe("done");
    importLateWrites(e);
    expect(laneEntryInPrivate(e.vault, join(e.vault, SOURCE))).toBe(true);
    expect(textAt(e, SOURCE)).toContain("the pier");
    expect(textAt(e, SOURCE)).toContain(
      declared === "" ? "visibility: private" : "visibility: [team, private]",
    );
  });

  // What a text says beside its own mark ends when the page it names is opened,
  // and a link to the page itself with this very write.
  describe.each([
    ["the page by its name", "See [[terns]].", ""],
    ["the page by its path", "See [[Brain/sources/terns]].", ""],
    ["a part of the page", "See [[terns#Terns]].", ""],
    ["the page in a field of its head", "", "page: Brain/sources/terns.md\n"],
    ["another private page", "See [[gulls]].", ""],
  ])("a private file whose new text names %s", (_, link, field) => {
    test.each(["merge", "overwrite"] as const)("is private after the import of a %s", (intent) => {
      const e = env("store");
      const gulls = leaveFile(e, "Brain/sources/gulls.md", page("a", "visibility: private\n"));
      const path = leaveFile(e, SOURCE, page("the cove", "visibility: private\n"));
      expect(commit(e, SOURCE, `${page("the pier", field)}\n${link}\n`, intent).status).toBe(
        "done",
      );
      expect(isPrivatePageFile(path)).toBe(true);
      writeFileSync(gulls, page("a"));
      importLateWrites(e);
      expect(laneEntryInPrivate(e.vault, path)).toBe(true);
      expect(textAt(e, SOURCE)).toContain("the pier");
    });
  });

  test("an open file with a private part gets no mark while its new text holds such a part", () => {
    const e = env("store");
    const part = "the cove <private>and the reef</private>";
    const path = leaveFile(e, SOURCE, page(part));
    expect(commit(e, SOURCE, page("the pier"), "merge").status).toBe("done");
    expect(isPrivatePageFile(path)).toBe(false);
    expect(readFileSync(path, "utf8")).toStartWith(page(part));
    importLateWrites(e);
    expect(laneEntryInPrivate(e.vault, path)).toBe(true);
  });

  test("the mark of a file that was private changes no other line of the new text", () => {
    const e = env("store");
    const head = (visibility: string): string =>
      [
        "---",
        "# Of the survey.",
        "kind: brain-source",
        ...(visibility === "" ? [] : visibility.split("\n")),
        "place:",
        "  coast: north # of the river",
        '  tags: ["a", "b"]',
        "---",
        "",
        "# Terns",
        "",
      ].join("\n");
    const marked = "visibility: [team, private]";
    const cases: ReadonlyArray<readonly [string, string]> = [
      [head("visibility: team"), head(marked)],
      [head("visibility:\n  - team"), head(marked)],
      // A mark that cannot be read closes the page as it is.
      [head("visibility:\n- team # ours"), head("visibility:\n- team # ours")],
      [head(""), head("").replace("\n---\n\n#", "\nvisibility: private\n---\n\n#")],
    ];
    for (const [i, [text, kept]] of cases.entries()) {
      const target = `Brain/sources/terns-${i}.md`;
      const path = leaveFile(e, target, page("the cove", "visibility: private\n"));
      expect(commit(e, target, text, "overwrite").status).toBe("done");
      expect(readFileSync(path, "utf8")).toBe(kept);
    }
  });

  test("a text whose head never closes gets a head of its own with the mark", () => {
    const e = env("store");
    const path = leaveFile(e, SOURCE, page("the cove", "visibility: private\n"));
    const kept = (text: string): string => textKeepingPrivacy(e.vault, path, text);
    expect(kept("---\nkind: note\n\nTerns.\n")).toBe(
      "---\nvisibility: private\n---\n\n---\nkind: note\n\nTerns.\n",
    );
  });

  // Each `visibility` a text may declare, and the lines it has with the mark; `null` where the
  // field cannot be read, which closes the page as it is.
  test.each<readonly [string, string, string | null]>([
    ["one word", "visibility: team", "visibility: [team, private]"],
    ["nothing", "visibility:", "visibility: private"],
    [
      "an inline list with a map",
      "visibility: [team, {a: b}]",
      "visibility: [team, {a: b}, private]",
    ],
    [
      "an inline list that ends in a comma",
      "visibility: [{a: b},]",
      "visibility: [{a: b}, private]",
    ],
    ["words over two lines", "visibility: team\n  ops", "visibility: [team, private]"],
    [
      "a word over a deeper field",
      "visibility: team\n  a: b",
      "visibility: [team, private]\n  a: b",
    ],
    ["a word over a stray item", "visibility: team\n- ops", "visibility: [team, private]\n- ops"],
    [
      "a list with a comment inside",
      "visibility:\n  - team\n  # ours\n  - ops",
      "visibility:\n  - team\n  # ours\n  - ops\n  - private",
    ],
    [
      "a list with a comment first",
      "visibility:\n    # ours\n    - team",
      "visibility:\n    # ours\n    - team\n    - private",
    ],
    [
      "a list at the margin with a comment",
      "visibility:\n- team\n# ours\n- ops",
      "visibility:\n- team\n# ours\n- ops\n- private",
    ],
    [
      "a list with a map",
      "visibility:\n  - who:\n      - team\n      - ops\n  - crew",
      "visibility:\n  - who:\n      - team\n      - ops\n  - crew\n  - private",
    ],
    [
      "a list with a map last",
      "visibility:\n  - crew\n  - who:\n      - team",
      "visibility:\n  - crew\n  - who:\n      - team\n  - private",
    ],
    [
      "a list of lists",
      "visibility:\n  - - team\n    - ops\n  - [crew, ops]",
      "visibility:\n  - - team\n    - ops\n  - [crew, ops]\n  - private",
    ],
    ["a comment alone", "visibility: # ours", "visibility: private\n  # ours"],
    [
      "a list under a comment",
      "visibility: # ours\n    - team",
      "visibility:\n    # ours\n    - team\n    - private",
    ],
    [
      "the field twice",
      "visibility: team\nvisibility:\n  # ours\n  - ops",
      "visibility: team\nvisibility:\n  # ours\n  - ops\n  - private",
    ],
    ["a comment over a deeper field", "visibility: # ours\n  a: b", null],
    ["a list with a map of words", "visibility:\n  - a: b\n    c: d\n  - team", null],
    ["a list with a comment after an item", "visibility:\n  - team # ours", null],
    ["block text", "visibility: |\n  team", null],
    ["an inline list over several lines", "visibility: [\n  team,\n  ops,\n]", null],
    ["an anchor", "visibility: &who\n  - team", null],
    ["a quoted key", '"visibility":\n  - team', null],
    ["a deeper map", "visibility:\n  # ours\n  who: team", null],
  ])("the mark leaves every line outside a visibility of %s as it was", (_, declared, marked) => {
    const e = env("store");
    const path = leaveFile(e, SOURCE, page("the cove", "visibility: private\n"));
    for (const eol of ["\n", "\r\n"]) {
      const text = (visibility: string): string =>
        [
          "---",
          "# Of the survey.",
          "place:",
          "  coast: north # of the river",
          visibility,
          "other:",
          "  - bird: tern # and gull",
          "# The end.",
          "---",
          "",
          "# Terns",
          "",
        ]
          .join("\n")
          .replaceAll("\n", eol);
      const kept = textKeepingPrivacy(e.vault, path, text(declared));
      expect(kept).toBe(text(marked ?? declared));
      const { fields, body } = laneTextParts(path, kept);
      expect(isPrivateEntry(e.vault, fields, body, kept)).toBe(true);
    }
  });

  test("a visibility that holds one of its own keeps its lines below a mark at the end", () => {
    const e = env("store");
    const path = leaveFile(e, SOURCE, page("the cove", "visibility: private\n"));
    const head = "---\nplace:\nvisibility: team\n  coast: north\n  visibility: ops\n";
    expect(textKeepingPrivacy(e.vault, path, `${head}---\n\nTerns.\n`)).toBe(
      `${head}visibility: [ops, private]\n---\n\nTerns.\n`,
    );
  });

  test("a field below that is named visibility too does not take the mark away", () => {
    const e = env("store");
    const path = leaveFile(e, SOURCE, page("the cove", "visibility: private\n"));
    const text = (above: string, below: string): string =>
      `\uFEFF---\n${above}place:\n  visibility: ops\n  coast: north\n${below}---\n\nTerns.\n`;
    const moved = [
      ["visibility: team\n", "visibility: [team, private]\n"],
      ["visibility:\n  # ours\n  - team\n", "visibility:\n  # ours\n  - team\n  - private\n"],
    ] as const;
    for (const [above, below] of moved) {
      expect(textKeepingPrivacy(e.vault, path, text(above, ""))).toBe(text("", below));
    }
  });

  test.each([
    ["on time", 0],
    ["two seconds ahead", 2_000],
    ["two hours ahead", 7_200_000],
  ])(
    "a page created where a removed one left a file keeps its text when the file is imported, the clock of the removal %s",
    (_, ahead) => {
      const e = env("store");
      const path = join(e.vault, SOURCE);
      const real = Date.now;
      Date.now = () => real() + ahead;
      try {
        writeLanePage(e.vault, path, { kind: "brain-source" }, "Of another machine.\n");
        removeLanePage(e.vault, path, SNAPSHOT_GATE);
      } finally {
        Date.now = real;
      }
      leaveFile(e, SOURCE, page("the north shore"));
      utimesSync(path, LONG_AGO, LONG_AGO);
      const done = commit(e, SOURCE, page("the pier"));
      expect([done.status, done.prompt]).toEqual([
        "done",
        expect.stringContaining("o2b brain migrate-store"),
      ]);
      importLateWrites(e);
      expect(textAt(e, SOURCE)).toBe(page("the pier"));

      // The file the store took in is history: once removed, the page is created in the store.
      removeLanePage(e.vault, path, SNAPSHOT_GATE);
      expect(commit(e, SOURCE, page("the dunes")).status).toBe("done");
      expect(textAt(e, SOURCE)).toBe(page("the dunes"));
      expect(readFileSync(path, "utf8")).toBe(page("the pier"));
      importLateWrites(e);
      expect(textAt(e, SOURCE)).toBe(page("the dunes"));
    },
  );

  test("a page created in a waiting file is there for the next session, before any import", () => {
    const e = env("store");
    const path = removedOverFile(e, SOURCE, page("the north shore"));
    expect(commit(e, SOURCE, page("the pier")).status).toBe("done");
    expect(open(e, SOURCE).existing?.first_heading).toBe("Terns");
    expect(commit(e, SOURCE, page("the dunes")).errors.map((x) => x.code)).toEqual([
      "target-exists",
    ]);
    expect(readFileSync(path, "utf8")).toBe(page("the pier"));

    expect(commit(e, SOURCE, page("the marsh"), "merge").status).toBe("done");
    importLateWrites(e);
    expect(textAt(e, SOURCE)).toContain("the pier");
    expect(textAt(e, SOURCE)).toContain("the marsh");
  });

  test("a waiting file written after the removal is the page, an older one is not", () => {
    const e = env("store");
    const later = removedOverFile(e, SOURCE, page("the north shore"), false);
    const older = removedOverFile(e, "Brain/reports/terns.md", page("the north shore"));
    expect(commit(e, SOURCE, page("the pier")).errors.map((x) => x.code)).toEqual([
      "target-exists",
    ]);
    expect(readFileSync(later, "utf8")).toBe(page("the north shore"));
    for (const target of [SOURCE, "Brain/reports/terns.md"]) {
      expect(commit(e, target, page("the marsh"), "merge").status).toBe("done");
    }
    expect(readFileSync(later, "utf8")).toContain("the north shore");
    expect(readFileSync(older, "utf8")).toBe(page("the marsh"));
  });

  test("a file beside a store that cannot be read whole is left alone until it can", () => {
    const e = env("store");
    const path = leaveFile(e, SOURCE, page("the north shore"));
    const shard = appendRecord(openStore({ root: e.env.storeRoot, device: "dev-b" }), {
      partition: "shared",
      stream: "events",
      kind: "note",
      agent: "tester",
      body: { text: "Of another machine." },
    }).path;
    const whole = readFileSync(shard, "utf8");
    const before = sourceRecords(e);
    writeFileSync(shard, `not json\n${whole}`);
    for (const intent of ["create", "merge", "overwrite"] as const) {
      const { session_id } = open(e, SOURCE, { intent });
      expect(() => submit(e, session_id, page("the pier"))).toThrow("cannot be read in full");
      expect(readFileSync(path, "utf8")).toBe(page("the north shore"));
    }
    const { session_id } = open(e, SOURCE, { intent: "merge" });
    expect(() => submit(e, session_id, page("the pier"))).toThrow(WriteSessionRequestError);
    expect(textAt(e, SOURCE)).toBeNull();
    writeFileSync(shard, whole);
    // No refused submit wrote anything.
    expect(sourceRecords(e)).toBe(before);
    // The refused submit left the session open.
    expect(submit(e, session_id, page("the pier")).status).toBe("done");
    expect(readFileSync(path, "utf8")).toContain("the north shore");
  });

  test.skipIf(CHMOD_CANNOT_DENY)("a file that cannot be read is left alone until it can", () => {
    const e = env("store");
    const path = removedOverFile(e, SOURCE, page("the north shore"), false);
    const before = sourceRecords(e);
    const { session_id } = open(e, SOURCE, { intent: "merge" });
    chmodSync(path, 0o000);
    try {
      expect(() => submit(e, session_id, page("the pier"))).toThrow("cannot be read in full");
      const create = open(e, SOURCE);
      expect(() => submit(e, create.session_id, page("the pier"))).toThrow(
        "Make the file readable",
      );
    } finally {
      chmodSync(path, 0o644);
    }
    expect(sourceRecords(e)).toBe(before);
    expect(submit(e, session_id, page("the pier")).status).toBe("done");
    expect(readFileSync(path, "utf8")).toContain("the north shore");
  });

  test("text an editor saves as the file is looked at stays", () => {
    const e = env("store");
    const path = removedOverFile(e, SOURCE, page("the north shore"));
    const { session_id } = open(e, SOURCE, { requireReview: true });
    expect(submit(e, session_id, page("the pier")).status).toBe("needs-review");
    const stat = fs.statSync;
    let saved = false;
    // The save lands right after the look at the time of the file.
    const spy = spyOn(fs, "statSync").mockImplementation(((
      at: string,
      options?: fs.StatSyncOptions,
    ) => {
      const seen = stat(at, options);
      if (at === path && !saved) {
        saved = true;
        writeFileSync(path, page("the reef"));
      }
      return seen;
    }) as typeof fs.statSync);
    const approve = (): WriteSessionEnvelope =>
      approveSession(
        e.vault,
        { sessionId: session_id, now: NOW, policy: testRulePolicy },
        defaultConfigPath(),
      );
    try {
      expect(approve).toThrow("changed while the commit was being prepared");
    } finally {
      spy.mockRestore();
    }
    expect(saved).toBe(true);
    expect(approve().errors.map((x) => x.code)).toEqual(["target-exists"]);
    expect(readFileSync(path, "utf8")).toBe(page("the reef"));
  });

  test("a caller below local reach neither opens nor commits onto a reserved waiting file", () => {
    const e = env("store");
    const kept = page("the cove", "visibility: private\n");
    const below = <T>(fn: () => T): T => withPrivateWithheld(true, fn);
    const path = removedOverFile(e, SOURCE, page("the cove"));
    // Opened while the file was open to all, and reserved since.
    const { session_id } = below(() => open(e, SOURCE));
    writeFileSync(path, kept);
    utimesSync(path, LONG_AGO, LONG_AGO);
    expect(() =>
      below(() =>
        openArtifactSession(e.vault, {
          readDeviceId,
          agent: "tester",
          targetPath: SOURCE,
          readable: () => false,
          now: NOW,
        }),
      ),
    ).toThrow(LaneEntryWithheldError);
    expect(() => below(() => submit(e, session_id, page("the pier")))).toThrow(
      LaneEntryWithheldError,
    );
    expect(readFileSync(path, "utf8")).toBe(kept);
    // An open file is replaced from there as before.
    const report = removedOverFile(e, "Brain/reports/terns.md", page("the cove"));
    expect(below(() => commit(e, "Brain/reports/terns.md", page("the pier"))).status).toBe("done");
    expect(readFileSync(report, "utf8")).toBe(page("the pier"));
  });

  test("a caller below local reach gets one answer for a reserved waiting file that is the page", () => {
    const e = env("store");
    const kept = page("the cove", "visibility: private\n");
    const panels = "Brain/decisions/panels/where-terns-nest.md";
    const below = <T>(fn: () => T): T => withPrivateWithheld(true, fn);
    const panel = below(() =>
      openPanelSession(e.vault, {
        readDeviceId,
        agent: "tester",
        topic: "Where terns nest",
        personas: ["technical"],
        targetPath: panels,
        now: NOW,
      }),
    );
    below(() => submit(e, panel.session_id, "They need open sand."));
    const created = below(() => open(e, SOURCE));
    const parked = below(() => open(e, SOURCE, { requireReview: true }));
    below(() => submit(e, parked.session_id, page("the pier")));
    // Files the store never held arrive after the sessions were opened.
    const files = [leaveFile(e, SOURCE, kept), leaveFile(e, panels, kept)];
    const attempts = [
      () => submit(e, created.session_id, page("the pier")),
      () => submit(e, panel.session_id, "Keep the shore closed in spring."),
      () =>
        approveSession(
          e.vault,
          { sessionId: parked.session_id, now: NOW, policy: testRulePolicy },
          defaultConfigPath(),
        ),
    ];
    for (const attempt of attempts) {
      expect(() => below(attempt)).toThrow(LaneEntryWithheldError);
    }
    // None of them counted as an attempt.
    expect(listWriteSessions(e.vault, NOW).map(({ attempts: made }) => made)).toEqual([0, 0, 0]);
    for (const path of files) expect(readFileSync(path, "utf8")).toBe(kept);
  });

  test("a waiting file gets the time of now when only another machine's clock is ahead", () => {
    const e = env("store");
    appendRecord(
      openStore({ root: e.env.storeRoot, device: "dev-b" }),
      {
        partition: "shared",
        stream: "events",
        kind: "note",
        agent: "tester",
        body: { text: "Of another machine." },
      },
      { now: () => Date.now() + 2 * HOUR_MS },
    );
    const path = removedOverFile(e, SOURCE, page("the north shore"));
    // The removal is stamped after that record, two hours from now.
    expect(e.laneRecords().at(-1)!.hlc > String(Date.now() + HOUR_MS)).toBe(true);
    expect(commit(e, SOURCE, page("the pier")).status).toBe("done");
    expect(statSync(path).mtimeMs).toBeLessThan(Date.now() + HOUR_MS);
    importLateWrites(e);
    expect(textAt(e, SOURCE)).toBe(page("the pier"));
  });

  test("two commits onto one page take turns", () => {
    const e = env("store");
    const waiting = leaveFile(e, SOURCE, page("the north shore"));
    commit(e, "Brain/reports/terns.md", page("the north shore"));
    for (const target of [SOURCE, "Brain/reports/terns.md"]) {
      const { session_id } = open(e, target, { intent: "merge" });
      const other = acquireLaneLock(e.vault, join(e.vault, target));
      process.env[LOCK_WAIT_BUDGET_ENV] = "40";
      try {
        expect(() => submit(e, session_id, page("the pier"))).toThrow();
      } finally {
        delete process.env[LOCK_WAIT_BUDGET_ENV];
        other.release();
      }
      expect(submit(e, session_id, page("the pier")).status).toBe("done");
    }
    expect(readFileSync(waiting, "utf8")).toContain("the north shore");
  });

  test("text an editor saves into a waiting file during a commit stays", () => {
    const e = env("store");
    const path = leaveFile(e, SOURCE, page("the north shore"));
    const { session_id } = open(e, SOURCE, { intent: "merge" });
    const real = Date.now;
    // The clock is asked last between the read of the file and its write.
    let saves = 0;
    Date.now = () => {
      saves += 1;
      writeFileSync(path, page(`the reef ${saves}`));
      return real();
    };
    let refusal: unknown;
    try {
      submit(e, session_id, page("the pier"));
    } catch (exc) {
      refusal = exc;
    } finally {
      Date.now = real;
    }
    expect(refusal).toBeInstanceOf(WriteSessionRequestError);
    expect(
      (refusal as InstanceType<typeof WriteSessionRequestError>).errors.map((x) => x.code),
    ).toEqual(["target-changed"]);
    expect((refusal as Error).message).not.toContain(e.vault);
    expect(readFileSync(path, "utf8")).toContain("the reef");
    expect(submit(e, session_id, page("the pier")).status).toBe("done");
    expect(readFileSync(path, "utf8")).toContain("the reef");
  });

  test("a page a person removed is created in the store, whatever file is left", () => {
    const e = env("store");
    const path = join(e.vault, SOURCE);
    writeLanePage(e.vault, path, { kind: "brain-source" }, "Of another machine.\n");
    setOriginChannel(ORIGIN_CHANNEL.cli);
    try {
      removeLanePage(e.vault, path, SNAPSHOT_GATE);
    } finally {
      clearOriginChannel();
    }
    leaveFile(e, SOURCE, page("the north shore"));
    expect(commit(e, SOURCE, page("the pier")).status).toBe("done");
    expect(textAt(e, SOURCE)).toBe(page("the pier"));
    importLateWrites(e);
    expect(textAt(e, SOURCE)).toBe(page("the pier"));
  });

  test("a removed page can be created again", () => {
    const e = env("store");
    writeLanePage(e.vault, join(e.vault, SOURCE), { kind: "brain-source" }, "Old.\n");
    removeLanePage(e.vault, join(e.vault, SOURCE), SNAPSHOT_GATE);
    expect(commit(e, SOURCE, page("the pier")).status).toBe("done");
    expect(textAt(e, SOURCE)).toBe(page("the pier"));
  });

  test("a path no entry can have is refused before a session exists", () => {
    const e = env("store");
    const before = e.vaultHash();
    const opens = [
      () => open(e, "Brain/Sources/terns.md"),
      () => open(e, "Brain/sources/a:b.md"),
      () => open(e, "Brain/sources/terns\nand gulls.md"),
      () => open(e, `Brain/sources/${"deep/".repeat(120)}terns.md`),
      () => open(e, "Brain/sources/terns.sync-conflict-20261120-100000-ABCDEFG.md"),
      () => open(e, "Brain/sources/terns (Ann's conflicted copy 2026-11-20).md"),
      () =>
        openPanelSession(e.vault, {
          readDeviceId,
          agent: "tester",
          topic: "Where terns nest",
          targetPath: "Brain/Notes/terns.md",
          now: NOW,
        }),
    ];
    for (const attempt of opens) {
      let refusal: unknown;
      try {
        attempt();
      } catch (exc) {
        refusal = exc;
      }
      expect(refusal).toBeInstanceOf(WriteSessionRequestError);
      expect(
        (refusal as InstanceType<typeof WriteSessionRequestError>).errors.map((x) => x.code),
      ).toEqual(["target-unnamed"]);
      expect((refusal as Error).message).toContain("nothing was written");
    }
    expect(listWriteSessions(e.vault, NOW)).toEqual([]);
    expect(e.vaultHash()).toBe(before);
  });
});

test("a machine whose pages are files takes a lane folder in another letter case", () => {
  const e = env("legacy");
  expect(commit(e, "Brain/Sources/terns.md", page("the pier")).status).toBe("done");
  expect(readFileSync(join(e.vault, "Brain/Sources/terns.md"), "utf8")).toBe(page("the pier"));
});
