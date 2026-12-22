/**
 * The six promises of the search contract page, exercised through the door
 * of `core/search` only. Every vault is temporary, with a store, a
 * configuration and a device state of its own, and embeddings come from the
 * deterministic local provider.
 */
import { afterEach, describe, expect, setDefaultTimeout, setSystemTime, test } from "bun:test";
import { cpSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import { openSearch, RETRIEVAL_DEGRADATION, SearchError } from "../../src/core/search/index.ts";
import type {
  IndexStats,
  ReindexStartInput,
  ResolvedSearchConfig,
} from "../../src/core/search/index.ts";
import { TRANSPORT_REACH } from "../../src/core/graph/transport-reach.ts";
import { appendRecord } from "../../src/core/store/appender.ts";
import { openStore } from "../../src/core/store/store-open.ts";
import { switchDevice } from "../core/brain/store-only/fixtures.ts";
import { makeStoreEnv, type StoreEnv } from "../core/store/fixtures/store-env.ts";
import { host } from "../helpers/host-inputs.ts";
import { hostReindexStartInput } from "../helpers/reindex-start-input.ts";
import { createTempVault, makeConfig, writeMd } from "../helpers/search-fixtures.ts";
import { searchOperations } from "../helpers/search-ports.ts";

setDefaultTimeout(60_000);

const {
  captureRecallFeedback,
  indexStatus,
  indexVault,
  loadFeedbackEvents,
  parseRecallBenchmarkDataset,
  readLearnedWeights,
  resolveSearchConfig,
  search,
  Store,
} = await openSearch().groups("bench", "config", "index", "search", "store", "weights");

const CORPUS = join(import.meta.dir, "..", "fixtures", "recall-benchmark");
type SearchOptions = Parameters<typeof search>[1];

/** The variable that sets how long a store read is trusted before the next check. */
const CATCH_UP_INTERVAL = "OPEN_SECOND_BRAIN_STORE_CATCHUP_INTERVAL_MS";

/** A term every note of a pair of vaults holds. */
const TERM = "lattice";

const cleanups: Array<() => void> = [];
afterEach(() => {
  setSystemTime();
  for (const cleanup of cleanups.splice(0).toReversed()) cleanup();
});

type Overrides = Omit<Parameters<typeof makeConfig>[0], "vault" | "dbPath">;

/** A temporary vault with an index path of its own. */
function plainVault(overrides: Overrides = {}): ResolvedSearchConfig {
  const { vault, dbPath, cleanup } = createTempVault("search-promises");
  cleanups.push(cleanup);
  return makeConfig({ vault, dbPath, ...overrides });
}

const vaultOf = (config: ResolvedSearchConfig): string => config.vault!;

const ask = (config: ResolvedSearchConfig, query: string, extra: Partial<SearchOptions> = {}) =>
  search(config, {
    query,
    limit: 10,
    transportReach: TRANSPORT_REACH.local,
    backgroundBuild: hostReindexStartInput(),
    ...extra,
  });

const pathsOf = async (
  config: ResolvedSearchConfig,
  query: string,
  extra: Partial<SearchOptions> = {},
): Promise<string[]> => (await ask(config, query, extra)).results.map((r) => r.path).toSorted();

/** Every stored link with the path of the document it resolves to. */
async function storedLinks(config: ResolvedSearchConfig): Promise<unknown[]> {
  const store = await Store.open(config, { mode: "read" });
  try {
    return store.rawQuery(
      "SELECT s.path AS source, l.target_path AS target, d.path AS resolved FROM links l " +
        "JOIN documents s ON s.id = l.source_document_id " +
        "LEFT JOIN documents d ON d.id = l.target_document_id ORDER BY 1, 2",
    );
  } finally {
    await store.close();
  }
}

/** The code of the refusal of `run`, or null when it was not refused. */
async function refusalOf(run: () => Promise<unknown>): Promise<string | null> {
  try {
    await run();
    return null;
  } catch (error) {
    if (error instanceof SearchError) return error.code;
    throw error;
  }
}

describe("the promises of core/search, through its door", () => {
  test("1. ranking is deterministic", async () => {
    const config = plainVault({
      semantic: { enabled: true, provider: "local", dimension: 256 },
    });
    cpSync(join(CORPUS, "vault"), vaultOf(config), { recursive: true });
    await indexVault(config, { embeddings: true });
    const { queries } = parseRecallBenchmarkDataset(
      JSON.parse(readFileSync(join(CORPUS, "dataset.json"), "utf8")),
    );
    expect(queries.length).toBeGreaterThan(5);

    setSystemTime(new Date()); // one instant for both passes
    const pass = async (): Promise<unknown[]> => {
      const ranked: unknown[] = [];
      for (const { id, query } of queries) {
        // eslint-disable-next-line no-await-in-loop -- one index, one query at a time
        const { results } = await ask(config, query);
        ranked.push([id, results.map((r) => [r.path, r.score])]);
      }
      return ranked;
    };
    const first = await pass();
    expect(JSON.stringify(first)).toContain(".md");
    expect(await pass()).toEqual(first);
  });

  test("2. indexing an unchanged vault changes nothing, and an edit is indexed", async () => {
    const config = plainVault();
    const vault = vaultOf(config);
    writeMd(vault, "heron.md", "---\naliases: [grey-heron]\n---\n# Heron\n\nA wader.\n");
    writeMd(vault, "river.md", "# River\n\nHome of the [[grey-heron]] and [[pond.md]].\n");
    writeMd(vault, "pond.md", "# Pond\n\nStill water.\n");

    const runs: IndexStats[] = [await indexVault(config)];
    const links = await storedLinks(config);
    expect(links).toHaveLength(2);
    expect(links).not.toContainEqual(expect.objectContaining({ resolved: null }));
    runs.push(await indexVault(config));
    expect(runs.map((r) => r.linkResolutionSkipped)).toEqual([false, true]);
    expect(await storedLinks(config)).toEqual(links);

    writeMd(vault, "pond.md", "# Pond\n\nStill water, and a bittern among the reeds.\n");
    await indexVault(config);
    expect(await pathsOf(config, "bittern")).toEqual(["pond.md"]);
  });

  test("3. results stay within the visibility of the caller", async () => {
    const config = plainVault();
    writeMd(vaultOf(config), "open.md", `# Open\n\n${TERM} notes about widgets\n`);
    writeMd(
      vaultOf(config),
      "tagged.md",
      `---\nvisibility: [team]\n---\n# Tagged\n\n${TERM} notes about widgets\n`,
    );
    await indexVault(config);
    expect(await pathsOf(config, TERM)).toEqual(["open.md"]);
    expect(await pathsOf(config, TERM, { visibility: ["ops"] })).toEqual(["open.md"]);
    expect(await pathsOf(config, TERM, { visibility: ["team"] })).toEqual(["open.md", "tagged.md"]);
  });

  test("4. a missing semantic lane is reported, a chosen keyword search is not", async () => {
    const config = plainVault({
      semantic: { enabled: true, provider: "local", model: "local", dimension: 8 },
    });
    writeMd(vaultOf(config), "open.md", `# Open\n\n${TERM} notes about widgets\n`);
    await indexVault(config, {}); // no embeddings, so the semantic lane has nothing to read
    const degraded = (warnings: ReadonlyArray<string>): boolean =>
      warnings.some((w) => w.startsWith("hybrid_degraded:"));

    const wanted = await ask(config, TERM, { semantic: true });
    expect(wanted.results.map((r) => r.path)).toEqual(["open.md"]);
    expect(degraded(wanted.warnings)).toBe(true);
    const chosen = await ask(config, TERM, { keywordOnly: true });
    expect(chosen.results.map((r) => r.path)).toEqual(["open.md"]);
    expect(degraded(chosen.warnings)).toBe(false);
  });

  test("5. an index has one writer at a time, and indexes of other vaults are free", async () => {
    const [a, b] = [plainVault(), plainVault()];
    const openWriter = (config: ResolvedSearchConfig) => Store.open(config, { mode: "write" });
    const first = await openWriter(a);
    try {
      expect(await refusalOf(() => openWriter(a))).toBe("INDEX_LOCKED");
      const other = await openWriter(b);
      await other.close();
    } finally {
      await first.close();
    }
    const later = await openWriter(a);
    await later.close();
  });
});

/** The process variables that decide which store and device state a call uses. */
const PLACE_ENV = [
  "HOME",
  "XDG_STATE_HOME",
  "LOCALAPPDATA",
  "OPEN_SECOND_BRAIN_CONFIG",
  "OPEN_SECOND_BRAIN_STORE_ROOT",
  "O2B_DEVICE_ID",
] as const;

interface Place {
  readonly env: StoreEnv;
  readonly config: ResolvedSearchConfig;
  /** Make the process a machine that holds this vault and its store. */
  enter(): ResolvedSearchConfig;
}

/** A machine whose memory is in its own store, holding one vault. */
function machine(note: string): Place {
  const env = makeStoreEnv("o2b-search-promises-", { dualWrite: false });
  cleanups.push(env.cleanup);
  switchDevice(env.storeRoot);
  const vars = PLACE_ENV.map((key) => [key, process.env[key]] as const);
  writeNote(env.vault, "shared.md", note);
  const config = resolveSearchConfig({
    searchOperations,
    ...host(),
    vault: env.vault,
    configPath: env.configPath,
  });
  expect(config.brainStore).not.toBeNull();
  return {
    env,
    config,
    enter: () => {
      for (const [key, value] of vars) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
      return config;
    },
  };
}

function writeNote(vault: string, rel: string, words: string): void {
  const path = join(vault, "Notes", rel);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `# Note\n\n${TERM} ${words}\n`, "utf8");
}

const append = ({ env }: Place, text: string): void => {
  appendRecord(openStore({ root: env.storeRoot, device: "dev-a" }), {
    partition: "shared",
    stream: "events",
    kind: "decision",
    agent: "agent-a",
    body: { text },
  });
};

describe("the promises of core/search across vaults", () => {
  test("6. vaults do not affect each other", async () => {
    const saved = process.env[CATCH_UP_INTERVAL];
    process.env[CATCH_UP_INTERVAL] = "0";
    cleanups.push(() => {
      if (saved === undefined) delete process.env[CATCH_UP_INTERVAL];
      else process.env[CATCH_UP_INTERVAL] = saved;
    });
    const a = machine("kestrel");
    const b = machine("dipper");
    const shared = "Notes/shared.md";

    // The first search of each vault finds no index and joins a build: both
    // starts are in flight at once, each for the index of its own vault.
    const started: string[] = [];
    const build = (place: Place): ReindexStartInput => ({
      ...hostReindexStartInput(),
      resolveChildConfig: async () => place.config,
      startReindex: async (vault) => {
        started.push(vault);
        await indexVault(place.config);
      },
    });
    const firstA = ask(a.enter(), TERM, { backgroundBuild: build(a) });
    const firstB = ask(b.enter(), TERM, { backgroundBuild: build(b) });
    const texts = [await firstA, await firstB].map((o) =>
      o.results.map((r) => [r.path, r.content.includes("kestrel"), r.content.includes("dipper")]),
    );
    expect(started.toSorted()).toEqual([a.env.vault, b.env.vault].toSorted());
    expect(texts).toEqual([[[shared, true, false]], [[shared, false, true]]]);

    // A store record of one machine is caught up into its own index only.
    a.enter();
    append(a, "godwit decision");
    expect(await pathsOf(a.config, "godwit")).toHaveLength(1);
    expect(await pathsOf(b.enter(), "godwit")).toEqual([]);

    // An open writer of one index holds up no run over the other.
    const writer = await Store.open(a.enter(), { mode: "write" });
    try {
      b.enter();
      writeNote(b.env.vault, "extra.md", "dipper again");
      await indexVault(b.config);
    } finally {
      await writer.close();
    }
    expect(await pathsOf(b.config, TERM)).toEqual(["Notes/extra.md", shared]);
    expect(await pathsOf(a.enter(), TERM)).toEqual([shared]);

    // A verdict teaches the weights of its own vault only.
    await captureRecallFeedback(
      a.config,
      { query: TERM, resultPath: shared, verdict: "up", transportReach: TRANSPORT_REACH.local },
      hostReindexStartInput(),
    );
    expect([
      loadFeedbackEvents(a.env.vault).length,
      readLearnedWeights(a.env.vault)?.events,
    ]).toEqual([1, 1]);
    b.enter();
    expect([loadFeedbackEvents(b.env.vault).length, readLearnedWeights(b.env.vault)]).toEqual([
      0,
      null,
    ]);

    // What is behind an old index is counted for that index.
    writeNote(b.env.vault, "late.md", "dipper late");
    const counts = [
      (await indexStatus(a.enter())).documents,
      (await indexStatus(b.enter())).documents,
    ];
    expect(counts[1]).toBe(2);
    setSystemTime(new Date(Date.now() + 3 * 3_600_000));
    const behindOf = async (place: Place): Promise<unknown> => {
      const { retrievalTrail } = await ask(place.enter(), TERM);
      return retrievalTrail?.degraded.find((d) => d.code === RETRIEVAL_DEGRADATION.indexStale)
        ?.detail;
    };
    expect(await behindOf(b)).toMatchObject({ behindCount: 1 });
    expect(await behindOf(a)).toMatchObject({ behindCount: 0 });

    // A vanished note of one vault stays in the other.
    setSystemTime();
    a.enter();
    unlinkSync(join(a.env.vault, shared));
    await indexVault(a.config);
    expect(await pathsOf(a.config, TERM)).toEqual([]);
    expect(await pathsOf(b.enter(), TERM)).toEqual(["Notes/extra.md", shared]);
  });
});
