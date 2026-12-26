/**
 * A page a write session commits is a page of its lane: where the machine
 * keeps its brain pages in the store it is an entry there, so the lists and
 * the search find it, and nothing is written into the vault. Where the
 * pages are files it is a file. A path no entry of the store can have is
 * refused before the session exists.
 */
import { afterEach, describe, expect, spyOn, setDefaultTimeout, test } from "bun:test";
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

/** One test submits a page in every lane: more than a slow machine does in the default limit. */
const TEST_LIMIT_MS = 60_000;
setDefaultTimeout(TEST_LIMIT_MS);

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

const page = (word: string, more = "", source = "Articles/terns.md"): string =>
  `---\nkind: brain-source\nsource_path: ${source}\n${more}---\n\n# Terns\n\nThey nest at ${word}.\n`;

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
          // A source has one page, so every page here is of a source of its own.
          const text = page(folder, "", `Articles/${folder}/${name}`);
          expect(commit(e, target, text).status).toBe("done");
          expect(textAt(e, target)).toBe(text);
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

  test("two commits onto one page take turns", () => {
    const e = env("store");
    commit(e, SOURCE, page("the north shore"));
    const { session_id } = open(e, SOURCE, { intent: "merge" });
    const other = acquireLaneLock(e.vault, join(e.vault, SOURCE));
    process.env[LOCK_WAIT_BUDGET_ENV] = "40";
    try {
      expect(() => submit(e, session_id, page("the pier"))).toThrow();
    } finally {
      delete process.env[LOCK_WAIT_BUDGET_ENV];
      other.release();
    }
    expect(submit(e, session_id, page("the pier")).status).toBe("done");
    expect(textAt(e, SOURCE)).toContain("the north shore");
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
