/**
 * Private text never reaches an embedding endpoint on another machine.
 *
 * The network is a double that records every text it is asked to embed, so
 * each case states what left the process and not what a predicate answered.
 * Every page carries a word of its own; a word in the record is a page that
 * was sent.
 */

import { afterEach, beforeEach, describe, expect, spyOn, test, type Mock } from "bun:test";
import { unlinkSync } from "node:fs";

import { declaresVisibilityUnclearly } from "../../../src/core/paths/index.ts";
import type { ResolvedEmbeddingConfig } from "../../../src/core/search/index.ts";
import { openSearch } from "../../../src/core/search/index.ts";
import { recordEmbeddingRequests } from "../../helpers/embedding-recorder.ts";
import { FAKE_PROVIDER_KEY } from "../../helpers/fake-credentials.ts";
import { hostReindexStartInput } from "../../helpers/reindex-start-input.ts";
import { createTempVault, makeConfig, writeMd } from "../../helpers/search-fixtures.ts";
import { sqliteVecLoadable } from "../../helpers/sqlite-vec.ts";

const {
  estimatePendingEmbeddingSpend,
  indexCheck,
  indexStatus,
  indexVault,
  makeProvider,
  planVectorBackfill,
  probeRetrievalCorpus,
  readPendingVectorCensus,
  reindexVault,
  search,
  Store,
} = await openSearch().groups(
  "embedding",
  "index",
  "search",
  "store",
  "diagnostics",
  "vectorBackfill",
);

const EXTERNAL = "https://embeddings.invalid/v1";
const PROXY_KEYS = ["http_proxy", "https_proxy", "all_proxy", "no_proxy"].flatMap((name) => [
  name,
  name.toUpperCase(),
]);

let vault: string;
let dbPath: string;
let cleanup: () => void;
/** Every text any embedding request carried, in order. */
let sent: string[];
let fetchDouble: Mock<typeof fetch>;
let savedProxies: Map<string, string | undefined>;
/** Runs before a request is answered: the place a page changes during a run. */
let duringRequest: (() => void) | null;

beforeEach(() => {
  const made = createTempVault("private-embed");
  vault = made.vault;
  dbPath = made.dbPath;
  cleanup = made.cleanup;
  duringRequest = null;
  savedProxies = new Map(PROXY_KEYS.map((key) => [key, process.env[key]]));
  for (const key of PROXY_KEYS) delete process.env[key];
  ({ sent, fetchDouble } = recordEmbeddingRequests(() => duringRequest?.()));
});

afterEach(() => {
  fetchDouble.mockRestore();
  for (const [key, value] of savedProxies) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  cleanup();
});

function configFor(
  semantic: Partial<ResolvedEmbeddingConfig> = {},
  more: Partial<Parameters<typeof makeConfig>[0]> = {},
) {
  return makeConfig({
    vault,
    dbPath,
    ...more,
    semantic: {
      enabled: true,
      provider: "openai-compat",
      baseUrl: EXTERNAL,
      model: "fake-model",
      apiKey: FAKE_PROVIDER_KEY,
      dimension: 4,
      ...semantic,
    },
  });
}

/** Which of `words` stand in a text that was sent. */
function leaked(...words: string[]): string[] {
  const all = sent.join("\n");
  return words.filter((word) => all.includes(word));
}

function page(frontmatter: string, body: string): string {
  return `---\n${frontmatter}\n---\n${body}\n`;
}

const HIDDEN = ["lockedmark", "accessmark", "unclearmark", "logmark", "quotemark", "regionmark"];
const OPEN = ["openmark", "teammark", "shellmark"];

/** One page of every kind the rule tells apart. */
function writePages(): void {
  writeMd(vault, "notes/open.md", "# Open\n\nopenmark is for everyone.\n");
  writeMd(vault, "notes/team.md", page("visibility: team", "# Team\n\nteammark for the team."));
  writeMd(vault, "notes/locked.md", page("visibility: private", "# Locked\n\nlockedmark stays."));
  writeMd(vault, "notes/access.md", page("access: secret", "# Access\n\naccessmark stays."));
  writeMd(
    vault,
    "notes/unclear.md",
    page('"visibility": private', "# Unclear\n\nunclearmark has a key no reader knows."),
  );
  writeMd(
    vault,
    "notes/region.md",
    "# Region\n\nshellmark is open. <private>regionmark is not.</private>\n",
  );
  writeMd(
    vault,
    "notes/tension.md",
    page(
      "type: tension\nsubject_a: notes/open.md\nsubject_b: notes/locked.md",
      "# Tension\n\nquotemark repeats a sentence of a private page.",
    ),
  );
  writeMd(vault, "Brain/log/2026-01-01.md", "# Log\n\nlogmark is the machine's own record.\n");
}

async function vectorCount(): Promise<number> {
  const store = await Store.open(configFor(), { mode: "read" });
  try {
    return store.counts().embeddings;
  } finally {
    await store.close();
  }
}

/** Search for the word the ranking cases share as a reader who asks for private pages too. */
function ask(
  config: ReturnType<typeof configFor>,
  opts: { limit: number; transportReach?: "local" | "remote" },
) {
  return search(config, {
    query: "lantern",
    transportReach: "local",
    visibility: ["private"],
    ...opts,
    backgroundBuild: hostReindexStartInput(),
  });
}

describe.skipIf(!sqliteVecLoadable())("the paths that fill the index", () => {
  test("the incremental index sends open text only", async () => {
    writePages();
    await indexVault(configFor(), { embeddings: true });
    expect(leaked(...HIDDEN)).toEqual([]);
    expect(leaked(...OPEN)).toEqual(OPEN);
  });

  test("the rebuild sends open text only", async () => {
    writePages();
    await indexVault(configFor());
    await reindexVault(configFor(), { embeddings: true });
    expect(leaked(...HIDDEN)).toEqual([]);
    expect(leaked(...OPEN)).toEqual(OPEN);
  });

  test("the vector backfill sends open text only, vault-wide and for a private folder", async () => {
    writePages();
    await indexVault(configFor());
    const scoped = await planVectorBackfill(configFor(), {
      apply: true,
      pathPrefixes: ["notes/locked.md"],
    });
    expect([sent, scoped.pending, scoped.embedded]).toEqual([[], 0, 0]);
    await planVectorBackfill(configFor(), { apply: true });
    expect(leaked(...HIDDEN)).toEqual([]);
    expect(leaked(...OPEN)).toEqual(OPEN);
  });

  test("the second hosted provider gets open text only", async () => {
    writePages();
    await indexVault(configFor({ provider: "zeroentropy", dimension: null, model: "zembed-1" }), {
      embeddings: true,
    }).catch(() => undefined);
    expect(leaked(...HIDDEN)).toEqual([]);
    expect(leaked(...OPEN)).toEqual(OPEN);
  });

  test("a request that is retried carries the same open text", async () => {
    writePages();
    let failures = 1;
    const answer = fetchDouble.getMockImplementation()!;
    fetchDouble.mockImplementation((async (url: string, init?: RequestInit) => {
      const response = await answer(url, init);
      return failures-- > 0 ? new Response("busy", { status: 503 }) : response;
    }) as unknown as typeof fetch);
    const stats = await indexVault(configFor(), { embeddings: true });
    expect(stats.embeddingsRetries).toBeGreaterThan(0);
    expect(leaked(...HIDDEN)).toEqual([]);
    expect(leaked(...OPEN)).toEqual(OPEN);
  });

  test("a store record is not sent, and is counted apart from the pages", async () => {
    writeMd(vault, "notes/open.md", "# Open\n\nopenmark\n");
    await indexVault(configFor());
    const store = await Store.open(configFor(), { mode: "write" });
    try {
      const id = store.upsertDocument({
        path: ".brain-store/shared/event-1",
        title: "event",
        contentHash: "event-1",
        mtime: 1_700_000_000,
        size: 10,
        visibility: [],
      });
      store.replaceChunks(id, [
        {
          chunkIndex: 0,
          content: "eventmark",
          contentHash: "event-1-0",
          startLine: 1,
          endLine: 1,
          tokenCount: 2,
        },
      ]);
    } finally {
      await store.close();
    }
    const result = await planVectorBackfill(configFor(), { apply: true });
    expect(leaked("eventmark", "openmark")).toEqual(["openmark"]);
    expect(result.withheld).toMatchObject({ pages: 0, records: 1, chunks: 1 });
  });
});

describe.skipIf(!sqliteVecLoadable())("a visibility that cannot be told", () => {
  const UNCLEAR: ReadonlyArray<readonly [string, string]> = [
    ["a quoted key", '---\n"visibility": private\n---\nunclearmark\n'],
    ["a key in another case", "---\nVisibility: private\n---\nunclearmark\n"],
    ["a block that never closes", "---\nvisibility: private\n\nunclearmark\n"],
    ["a list that never closes", "---\nvisibility: [private\n---\nunclearmark\n"],
    ["a nested value", "---\nvisibility:\n  level: private\n---\nunclearmark\n"],
    ["a comment after the value", "---\nvisibility: private # for now\n---\nunclearmark\n"],
    ["the key twice", "---\nvisibility: private\nvisibility: team\n---\nunclearmark\n"],
    ["two words in one value", "---\nvisibility: private, team\n---\nunclearmark\n"],
    ["a quote that never closes", '---\nvisibility: "private\n---\nunclearmark\n'],
    ["a list in a list", "---\nvisibility: [[private]]\n---\nunclearmark\n"],
    ["no space before a structure", "---\nvisibility:{level: private}\n---\nunclearmark\n"],
    ["an escape", '---\nvisibility: "\\x70rivate"\n---\nunclearmark\n'],
    ["a map on one line", "---\n{visibility: private}\n---\nunclearmark\n"],
    ["an explicit key", "---\n? visibility\n: private\n---\nunclearmark\n"],
    ["a character that is not seen", "---\nvisibility: private\u200b\n---\nunclearmark\n"],
    ["a character that is not seen in the key", "---\nvisi\u200bbility: team\n---\nunclearmark\n"],
    ["a marker as an item of a list", "---\n- access: private\n---\nunclearmark\n"],
    ["a list under an item", "---\n- access:\n  - private\n---\nunclearmark\n"],
    ["a quoted marker with a list", '---\n"access": [private, team]\n---\nunclearmark\n'],
    ["a list in an item", "---\n- access: [team, private]\n---\nunclearmark\n"],
    ["a head under a title", "# Title\n---\naccess: secret\n---\nunclearmark\n"],
    ["marker words in one value", "---\naccess: private, secret\n---\nunclearmark\n"],
    ["a head after an empty line", "\n---\nvisibility: private\n---\nunclearmark\n"],
    ["a fence with a comment", "--- # head\nvisibility: private\n---\nunclearmark\n"],
    ["a head after an empty pair", "---\n---\nvisibility: private\n\nunclearmark\n"],
    ["old line ends", "---\rvisibility: private\r---\runclearmark\r"],
    ["a head in TOML", '+++\nvisibility = "private"\n+++\nunclearmark\n'],
  ];
  for (const [title, text] of UNCLEAR) {
    test(`is not sent: ${title}`, async () => {
      writeMd(vault, "notes/unclear.md", text);
      writeMd(vault, "notes/open.md", "openmark\n");
      await indexVault(configFor(), { embeddings: true });
      expect(leaked("unclearmark", "openmark")).toEqual(["openmark"]);
    });
  }

  test("is not sent: a page that is gone since it was indexed", async () => {
    const gone = writeMd(vault, "notes/gone.md", "gonemark\n");
    writeMd(vault, "notes/open.md", "openmark\n");
    await indexVault(configFor());
    unlinkSync(gone);
    await planVectorBackfill(configFor(), { apply: true });
    expect(leaked("gonemark", "openmark")).toEqual(["openmark"]);
  });

  const PLAIN: ReadonlyArray<readonly [string, string]> = [
    ["nothing said of it", page("title: Plain\ntags: [a, b]", "plainmark")],
    ["other words, alone and in a list", page("visibility: [team, 'agent:one']", "plainmark")],
    ["no value", page("visibility:\ntitle: Plain", "plainmark")],
    ["a marker that is a sentence", page("sensitivity: not confidential", "plainmark")],
    ["the word in the text", "---\ntitle: Plain\n---\nvisibility: private\nplainmark\n"],
    [
      "a title, a rule and text with such a word",
      "# Title\n---\nplainmark was said of it:\naccess: secret\n---\n",
    ],
    ["a rule, text and a list of hours", "---\nplainmark\n- Access: from 9\n- access: write\n"],
    ["a list of hours in a head", "---\n- Access: from 9\n---\nplainmark\n"],
    ["a rule on top and the word further down", "---\n\nplainmark\n\n---\naccess: secret\n"],
  ];
  for (const [title, text] of PLAIN) {
    test(`is sent: ${title}`, async () => {
      writeMd(vault, "notes/plain.md", text);
      await indexVault(configFor(), { embeddings: true });
      expect(leaked("plainmark")).toEqual(["plainmark"]);
    });
  }
});

describe.skipIf(!sqliteVecLoadable())("a visibility that changes", () => {
  test("a page that becomes private keeps its vector and is not sent again", async () => {
    const body = "# Turn\n\nturnmark lantern\n";
    writeMd(vault, "notes/turn.md", body);
    await indexVault(configFor(), { embeddings: true });
    expect(leaked("turnmark")).toEqual(["turnmark"]);
    sent.length = 0;
    writeMd(vault, "notes/turn.md", page("visibility: private", body));
    await indexVault(configFor(), { embeddings: true });
    writeMd(vault, "notes/turn.md", page("visibility: private", `${body}\nlatermark\n`));
    await indexVault(configFor(), { embeddings: true });
    await reindexVault(configFor(), { embeddings: true });
    expect(sent).toEqual([]);
  });

  test("the vector of an unchanged private page survives the next index", async () => {
    const body = "# Turn\n\nturnmark lantern\n";
    writeMd(vault, "notes/turn.md", body);
    await indexVault(configFor(), { embeddings: true });
    const before = await vectorCount();
    writeMd(vault, "notes/turn.md", `---\nvisibility: private\n---\n${body}`);
    await indexVault(configFor(), { embeddings: true });
    expect([before, await vectorCount()]).toEqual([1, 1]);
  });

  test("a page that becomes public is embedded at the next index, once", async () => {
    const body = "# Turn\n\nturnmark lantern\n";
    writeMd(vault, "notes/turn.md", page("visibility: private", body));
    await indexVault(configFor(), { embeddings: true });
    expect(sent).toEqual([]);
    writeMd(vault, "notes/turn.md", body);
    await indexVault(configFor(), { embeddings: true });
    expect(leaked("turnmark")).toEqual(["turnmark"]);
    sent.length = 0;
    await indexVault(configFor(), { embeddings: true });
    expect(sent).toEqual([]);
  });

  test("a page marked private since it was indexed is not sent by a backfill", async () => {
    writeMd(vault, "notes/turn.md", "turnmark\n");
    await indexVault(configFor());
    writeMd(vault, "notes/turn.md", page("visibility: private", "turnmark"));
    await planVectorBackfill(configFor(), { apply: true });
    expect(sent).toEqual([]);
  });

  test("a page edited since it was indexed waits for the index, and is still owed a vector", async () => {
    writeMd(vault, "notes/turn.md", "turnmark\n");
    await indexVault(configFor());
    writeMd(vault, "notes/turn.md", "turnmark latermark\n");
    const result = await planVectorBackfill(configFor(), { apply: true });
    expect([sent, result.pending, result.withheld, result.changedSinceIndex]).toEqual([
      [],
      0,
      null,
      1,
    ]);
    const census = readPendingVectorCensus(dbPath, undefined, configFor());
    expect(census).toMatchObject({ verdict: "measured", pending: 1 });
    expect("withheld" in census).toBe(false);
    await indexVault(configFor(), { embeddings: true });
    expect(leaked("latermark")).toEqual(["latermark"]);
  });

  test("rebuilds go on after a page with a vector became private", async () => {
    writeMd(vault, "notes/open.md", "openmark\n");
    writeMd(vault, "notes/turn.md", "turnmark\n");
    await indexVault(configFor(), { embeddings: true });
    writeMd(vault, "notes/turn.md", page("visibility: private", "turnmark"));
    sent.length = 0;
    for (let i = 0; i < 4; i++) await reindexVault(configFor(), { embeddings: true });
    expect(leaked("turnmark")).toEqual([]);
    expect(await vectorCount()).toBe(1);
  });

  test("a page marked private while a run is under way is not sent by it", async () => {
    writeMd(vault, "notes/a.md", "firstmark\n");
    writeMd(vault, "notes/b.md", "secondmark\n");
    await indexVault(configFor());
    duringRequest = () => {
      for (const [name, word] of [
        ["a", "firstmark"],
        ["b", "secondmark"],
      ] as const) {
        writeMd(vault, `notes/${name}.md`, page("visibility: private", word));
      }
    };
    await planVectorBackfill(configFor({ model: "one-at-a-time", batchSize: 1, concurrency: 1 }), {
      apply: true,
    });
    expect(sent).toHaveLength(1);
  });
});

describe.skipIf(!sqliteVecLoadable())("which address is on this machine", () => {
  async function embedAt(baseUrl: string): Promise<string[]> {
    writePages();
    await indexVault(configFor({ baseUrl, allowInsecureHttp: true }), { embeddings: true });
    return leaked(...HIDDEN);
  }

  for (const host of ["127.0.0.1", "localhost", "[::1]"]) {
    test(`${host} gets every page as before`, async () => {
      expect(await embedAt(`http://${host}:9/v1`)).toEqual(HIDDEN);
    });
  }

  for (const host of ["192.168.1.20", "10.0.0.5", "localhost.example", "127.0.0.1.example"]) {
    test(`${host} is another machine`, async () => {
      expect(await embedAt(`http://${host}:9/v1`)).toEqual([]);
      expect(leaked(...OPEN)).toEqual(OPEN);
    });
  }

  for (const key of ["HTTP_PROXY", "all_proxy"]) {
    test(`a loopback address behind ${key} is another machine`, async () => {
      process.env[key] = "http://proxy.invalid:3128";
      expect(await embedAt("http://127.0.0.1:9/v1")).toEqual([]);
    });
  }

  test("a loopback address the proxy settings name as direct is this machine", async () => {
    process.env["HTTP_PROXY"] = "http://proxy.invalid:3128";
    process.env["NO_PROXY"] = "127.0.0.1";
    expect(await embedAt("http://127.0.0.1:9/v1")).toEqual(HIDDEN);
  });

  test("no request follows a redirect", async () => {
    await embedAt("http://127.0.0.1:9/v1");
    const modes = fetchDouble.mock.calls.map((call) => (call[1] as RequestInit).redirect);
    expect(new Set(modes)).toEqual(new Set(["error"]));
  });
});

describe.skipIf(!sqliteVecLoadable())("what stays out is counted, and is no backlog", () => {
  test("index, status, check, backfill and preview agree", async () => {
    writePages();
    const config = configFor();
    const stats = await indexVault(config, { embeddings: true });
    // The page with a region is none of them: it is sent without the region.
    const expected = {
      pages: 5,
      records: 0,
      reasons: { private: 3, unreadable: 1, internal: 1 },
    };
    expect(stats.embeddingsWithheld).toMatchObject(expected);
    const status = await indexStatus(config);
    expect(status.embeddingWithheld).toMatchObject(expected);
    const check = await indexCheck(config);
    expect(check.pendingVectors).toMatchObject({ verdict: "measured", pending: 0 });
    expect(check.recommendations.join("\n")).not.toContain("embeddings");
    expect(await estimatePendingEmbeddingSpend(config)).toBeNull();
    expect((await planVectorBackfill(config)).pending).toBe(0);
    const text = JSON.stringify([stats.embeddingsWithheld, status.embeddingWithheld]);
    for (const name of ["locked", "access", "unclear", "tension", "2026-01-01"]) {
      expect(text).not.toContain(name);
    }
  });

  test("a local endpoint leaves nothing out and says nothing", async () => {
    writePages();
    const config = configFor({ baseUrl: "http://127.0.0.1:9/v1" });
    const stats = await indexVault(config, { embeddings: true });
    expect("embeddingsWithheld" in stats).toBe(false);
    expect("embeddingWithheld" in (await indexStatus(config))).toBe(false);
  });

  test("a page still owed a vector stays pending beside the withheld ones", async () => {
    writePages();
    await indexVault(configFor());
    const census = readPendingVectorCensus(dbPath, undefined, configFor());
    expect(census).toMatchObject({ verdict: "measured", pending: 4, withheld: { pages: 5 } });
  });

  test("a vault of private pages alone is not told to embed", async () => {
    writeMd(vault, "notes/locked.md", page("visibility: private", "lockedmark lantern"));
    await indexVault(configFor(), { embeddings: true });
    const outcome = await ask(configFor(), { limit: 5 });
    expect(outcome.results.map((r) => r.path)).toEqual(["notes/locked.md"]);
    expect(outcome.warnings.join("\n")).not.toContain("o2b search index --embeddings");
    const remote = await ask(configFor(), { limit: 5, transportReach: "remote" });
    expect(remote.warnings.join("\n")).not.toContain("no indexed page may be sent");
  });

  test("a search that finds nothing does not call the index unfinished", async () => {
    writePages();
    await indexVault(configFor(), { embeddings: true });
    const answer = async () => (await probeRetrievalCorpus(() => configFor(), "local")).state;
    expect(await answer()).toBe("not_found");
    writeMd(vault, "notes/new.md", "newmark\n");
    await indexVault(configFor());
    expect(await answer()).toBe("unknown");
  });
});

describe.skipIf(!sqliteVecLoadable())("search still finds the private page by words", () => {
  /** The private page answers the query best; the public ones come close and have a vector. */
  async function rankedPaths(fusionMode: "linear" | "rrf"): Promise<string[]> {
    writeMd(
      vault,
      "notes/locked.md",
      page("visibility: private", "# Lantern\n\nlantern lantern lantern repair\n"),
    );
    for (let i = 0; i < 6; i++) {
      writeMd(vault, `notes/open-${i}.md`, `# Note ${i}\n\nA lantern, a lantern. ${i}\n`);
    }
    // The weakest hit is worth nothing by words, so the others keep a share.
    writeMd(vault, "notes/weak.md", `# Weak\n\nlantern ${"filler words ".repeat(150)}\n`);
    const config = configFor({}, { fusionMode, mmrLambda: 1, maxHops: 0 });
    await indexVault(config, { embeddings: true });
    expect(leaked("lantern repair", "lantern lantern")).toEqual([]);
    const outcome = await ask(config, { limit: 3 });
    return outcome.results.map((r) => r.path);
  }

  for (const mode of ["linear", "rrf"] as const) {
    test(`it stays first in the ${mode} ranking`, async () => {
      expect((await rankedPaths(mode))[0]).toBe("notes/locked.md");
    });
  }

  test("a caller on another machine still does not get it", async () => {
    await rankedPaths("linear");
    const outcome = await ask(configFor(), { limit: 10, transportReach: "remote" });
    expect(outcome.results.length).toBeGreaterThan(0);
    expect(outcome.results.map((r) => r.path)).not.toContain("notes/locked.md");
  });

  test("the text of a query is sent as before", async () => {
    await rankedPaths("linear");
    expect(sent.at(-1)).toBe("lantern");
  });
});

test("a provider says whether its texts stay on this machine", () => {
  const staysAt = (baseUrl: string) =>
    makeProvider({ ...configFor({ baseUrl }).semantic, configPath: null }).textStaysOnMachine;
  expect([EXTERNAL, "http://127.0.0.1:9/v1"].map(staysAt)).toEqual([false, true]);
});

describe("the check of a head reads a long one once", () => {
  /** How often the check trims a line: once for each line it looks at. */
  function linesRead(text: string): number {
    const { trim } = String.prototype;
    const spy = spyOn(String.prototype, "trim").mockImplementation(function (this: string) {
      return trim.call(this);
    });
    try {
      declaresVisibilityUnclearly(text);
      return spy.mock.calls.length;
    } finally {
      spy.mockRestore();
    }
  }
  const HEADS: Readonly<Record<string, (lines: number) => string>> = {
    "items without a value": (n) => `# Title\n---\n${"- access:\n".repeat(n)}---\n`,
    "items of every key": (n) =>
      `# Title\n---\n${"- access:\n- visibility:\n- sensitivity:\n".repeat(n / 3)}---\n`,
    "keys without a value": (n) => `# Title\n---\n${"access:\n".repeat(n)}---\n`,
    "keys of a head the reader takes": (n) => `---\n${"access:\n- open\n".repeat(n / 2)}---\n`,
  };
  for (const [name, head] of Object.entries(HEADS)) {
    test(name, () => {
      const lines = 1200;
      const read = linesRead(head(lines));
      expect(read).toBeGreaterThan(lines / 2);
      expect(read).toBeLessThan(lines * 20);
    });
  }
});
