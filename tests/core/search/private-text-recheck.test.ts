/**
 * What asking again costs: a run that judges its pages batch by batch reads
 * their files each time, and builds the memory pages of the store once.
 */

import { afterEach, beforeEach, expect, test } from "bun:test";

import { readDeviceId } from "../../../src/core/config.ts";
import { openRules } from "../../../src/core/rules/index.ts";
import { processDirsEnv } from "../../../src/core/runtime/index.ts";
import { openSearch } from "../../../src/core/search/index.ts";
import {
  cacheForRecheck,
  type FrontmatterCache,
  readCachedFrontmatterEntry,
  storedMemoryPageText,
} from "../../../src/core/sources/provenance/reach-read.ts";
import { FAKE_PROVIDER_KEY } from "../../helpers/fake-credentials.ts";
import { testRulePolicy } from "../../helpers/rule-policy.ts";
import { createTempVault, makeConfig, writeMd } from "../../helpers/search-fixtures.ts";
import { makeTwoBrains, type TwoBrains } from "../../helpers/two-brains.ts";

const { storeRecordPages, writeSignal } = await openRules().groups("pages", "signals");

let brains: TwoBrains;
let vault: string;
let first: string;

beforeEach(() => {
  brains = makeTwoBrains();
  vault = brains.given.vault;
  process.env["OPEN_SECOND_BRAIN_CONFIG"] = brains.given.configPath;
  first = storeRecordPages(vault, { signalStates: "all" })[0]!.rel;
});

afterEach(() => brains.cleanup());

/** One more memory page in the store, and its path. */
function anotherMemoryPage(): string {
  const known = new Set(storeRecordPages(vault, { signalStates: "all" }).map((p) => p.rel));
  writeSignal(
    vault,
    {
      topic: "later",
      signal: "negative",
      agent: "tester",
      principle: "Written while the run was under way",
      created_at: "2026-05-02T10:00:00Z",
      date: "2026-05-02",
      slug: "later",
    },
    { policy: testRulePolicy, platformDirsEnv: processDirsEnv(), readDeviceId },
  );
  return storeRecordPages(vault, { signalStates: "all" }).find((p) => !known.has(p.rel))!.rel;
}

test("the store's pages are taken over, and a file is read anew", () => {
  writeMd(vault, "notes/a.md", "---\ntitle: before\n---\ntext\n");
  const cache: FrontmatterCache = new Map();
  expect(storedMemoryPageText(cache, vault, first)).not.toBeNull();
  expect(readCachedFrontmatterEntry(cache, vault, "notes/a.md").meta["title"]).toBe("before");
  const later = anotherMemoryPage();
  writeMd(vault, "notes/a.md", "---\nvisibility: private\n---\ntext\n");

  const next = cacheForRecheck(cache, vault, ["notes/a.md"]);
  expect(readCachedFrontmatterEntry(next, vault, "notes/a.md").meta["visibility"]).toBe("private");
  expect(storedMemoryPageText(next, vault, later)).toBeNull();
});

test("a page of the store, or one that repeats a note, has them built again", () => {
  writeMd(vault, "notes/t.md", "---\ntype: tension\nsubject_a: a.md\nsubject_b: b.md\n---\nx\n");
  const cache: FrontmatterCache = new Map();
  expect(storedMemoryPageText(cache, vault, first)).not.toBeNull();
  const later = anotherMemoryPage();
  for (const path of [first, "notes/t.md"]) {
    const next = cacheForRecheck(cache, vault, ["notes/a.md", path]);
    expect([path, storedMemoryPageText(next, vault, later) !== null]).toEqual([path, true]);
  }
});

test("how far the pending pages are read is the caller's to say", async () => {
  const made = createTempVault("priv-status");
  try {
    const { indexStatus, indexVault } = await openSearch().groups("index");
    const config = makeConfig({
      vault: made.vault,
      dbPath: made.dbPath,
      semantic: {
        enabled: true,
        provider: "openai-compat",
        baseUrl: "https://embeddings.invalid/v1",
        model: "fake-model",
        apiKey: FAKE_PROVIDER_KEY,
        dimension: 4,
      },
    });
    writeMd(made.vault, "a.md", "---\nvisibility: private\n---\nhidden\n");
    await indexVault(config);
    const withheld = async (pendingPages: "full" | "owed" | "none") =>
      (await indexStatus(config, { pendingPages })).embeddingWithheld?.chunks;
    const hidden = await withheld("full");
    expect(hidden).toBeGreaterThan(0);
    expect([await withheld("owed"), await withheld("none")]).toEqual([hidden, undefined]);
    writeMd(made.vault, "b.md", "open\n");
    await indexVault(config);
    expect([await withheld("full"), await withheld("owed")]).toEqual([hidden, undefined]);
  } finally {
    made.cleanup();
  }
});
