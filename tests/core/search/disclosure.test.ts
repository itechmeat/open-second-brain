/**
 * Progressive 3-layer disclosure for the general vault search
 * (search → expand → transcript), the contract session-recall already
 * ships lifted up to the main recall surface.
 *
 * Layer 1 — `search(..., { disclosure: "cards" })` returns compact cards
 *   (path/title/score/reasons/snippet/pointer), never full content.
 * Layer 2 — `expandHit` returns the fuller note (the document's chunks
 *   reconstructed from the store).
 * Layer 3 — `expandHit` returns the raw chunk transcript, paginated by a
 *   cursor, exactly like `expandSessionRecall`.
 *
 * The default (`disclosure` absent) path stays byte-identical to the
 * pre-change full-content search, and expand reuses the existing store
 * read — it never rebuilds or writes the index.
 */

import { afterEach, beforeEach, expect, setSystemTime, test } from "bun:test";
import { Database } from "bun:sqlite";
import { statSync, utimesSync } from "node:fs";

import { expandHit } from "../../../src/core/search/cards.ts";
import { indexVault } from "../../../src/core/search/indexer.ts";
import { search } from "../../../src/core/search/search.ts";
import { SearchError } from "../../../src/core/search/search-error.ts";
import { makeConfig, createTempVault, writeMd } from "../../helpers/search-fixtures.ts";
import { hostReindexStartInput } from "../../helpers/reindex-start-input.ts";

let tmp: ReturnType<typeof createTempVault>;

beforeEach(async () => {
  tmp = createTempVault("disclosure");
  // A note long enough to split into several chunks (> the 800-token
  // budget), so layer-3 raw pagination has more than one page to walk.
  const body = Array.from(
    { length: 260 },
    (_, i) => `Paragraph ${i} discusses the migration plan and rollback strategy in detail.`,
  ).join("\n\n");
  writeMd(
    tmp.vault,
    "notes/migration.md",
    `---\ntitle: Migration Plan\n---\n\n# Migration\n\n${body}\n`,
  );
  writeMd(
    tmp.vault,
    "notes/rollback.md",
    `---\ntitle: Rollback\n---\n\n# Rollback\n\nThe rollback strategy reverts the migration in one step.\n`,
  );
  const config = makeConfig({ vault: tmp.vault, dbPath: tmp.dbPath, maxHops: 0 });
  await indexVault(config, {});
});

afterEach(() => {
  setSystemTime();
  tmp.cleanup();
});

function config() {
  return makeConfig({ vault: tmp.vault, dbPath: tmp.dbPath, maxHops: 0 });
}

test("layer 1: disclosure 'cards' returns compact cards, never full content", async () => {
  const out = await search(config(), {
    query: "migration rollback strategy",
    limit: 10,
    disclosure: "cards",
    backgroundBuild: hostReindexStartInput(),
  });

  expect(out.cards).toBeDefined();
  expect(out.cards!.length).toBeGreaterThan(0);
  // The cards lane is the payload; the heavy `results` array is empty.
  expect(out.results.length).toBe(0);
  expect(out.total).toBe(out.cards!.length);

  for (const card of out.cards!) {
    expect(typeof card.chunkId).toBe("number");
    expect(typeof card.documentId).toBe("number");
    expect(typeof card.path).toBe("string");
    expect(Array.isArray(card.reasons)).toBe(true);
    expect(typeof card.snippet).toBe("string");
    // The pointer is a D2 `path:Lstart-Lend` (or `path:Lstart`) form.
    expect(card.pointer).toMatch(/:L\d+(-L\d+)?$/);
    // A card carries a snippet, not the chunk's full content field.
    expect("content" in card).toBe(false);
  }

  // The big note's card snippet is strictly shorter than its full chunk
  // content — token economy is the whole point of the cards lane.
  const full = await search(config(), {
    query: "migration rollback strategy",
    limit: 10,
    backgroundBuild: hostReindexStartInput(),
  });
  const bigResult = full.results.find((r) => r.path === "notes/migration.md");
  const bigCard = out.cards!.find((c) => c.path === "notes/migration.md");
  expect(bigResult).toBeDefined();
  expect(bigCard).toBeDefined();
  expect(bigCard!.snippet.length).toBeLessThan(bigResult!.content.length);
});

test("layer 2 + 3: expandHit returns the fuller note and the paginated raw transcript", async () => {
  const out = await search(config(), {
    query: "migration rollback strategy",
    limit: 10,
    disclosure: "cards",
    backgroundBuild: hostReindexStartInput(),
  });
  const card = out.cards!.find((c) => c.path === "notes/migration.md");
  expect(card).toBeDefined();

  // First raw page: one chunk only, so the multi-chunk note still has more.
  const first = await expandHit(config(), { chunkId: card!.chunkId, rawLimit: 1 });

  // Layer 2 — the fuller note.
  expect(first.note.path).toBe("notes/migration.md");
  expect(first.note.title).toBe("Migration Plan");
  expect(first.note.content.length).toBeGreaterThan(card!.snippet.length);
  expect(first.note.content).toContain("migration");
  expect(first.note.pointer).toMatch(/:L\d+(-L\d+)?$/);

  // Layer 3 — the raw chunk transcript, paginated.
  expect(first.raw_content.length).toBe(1);
  expect(typeof first.raw_content[0]!.content).toBe("string");
  expect(first.raw_content[0]!.pointer).toMatch(/:L\d+(-L\d+)?$/);
  expect(first.next_cursor).not.toBeNull();

  // Walking the cursor yields the next raw chunk.
  const second = await expandHit(config(), {
    chunkId: card!.chunkId,
    rawLimit: 1,
    cursor: first.next_cursor!,
  });
  expect(second.raw_content.length).toBe(1);
  expect(second.raw_content[0]!.chunkId).not.toBe(first.raw_content[0]!.chunkId);
});

test("expandHit on an unknown chunk fails with INVALID_INPUT", async () => {
  await expect(expandHit(config(), { chunkId: 999_999 })).rejects.toThrow(SearchError);
});

test("bit-identity: default (no disclosure) output is unchanged full-content search", async () => {
  const implicitFull = await search(config(), {
    query: "migration rollback strategy",
    limit: 10,
    backgroundBuild: hostReindexStartInput(),
  });
  const explicitFull = await search(config(), {
    query: "migration rollback strategy",
    limit: 10,
    disclosure: "full",
    backgroundBuild: hostReindexStartInput(),
  });

  // No cards lane on the default path, and the result rows carry full content.
  expect("cards" in implicitFull).toBe(false);
  expect(implicitFull.results.length).toBeGreaterThan(0);
  expect(implicitFull.results[0]!.content.length).toBeGreaterThan(0);

  // Implicit-default and explicit-'full' are the same search. The score's
  // recency layer folds in Date.now(), which drifts by microseconds
  // between two live calls, so compare the stable identity/content/order
  // projection rather than the raw floats.
  const stable = (o: typeof implicitFull) =>
    o.results.map((r) => ({
      path: r.path,
      chunkId: r.chunkId,
      documentId: r.documentId,
      title: r.title,
      content: r.content,
      startLine: r.startLine,
      endLine: r.endLine,
      searchType: r.searchType,
    }));
  expect(stable(explicitFull)).toEqual(stable(implicitFull));
  expect("cards" in explicitFull).toBe(false);
});

test("expand reuses the existing store read — no index rebuild, no new index file", async () => {
  const out = await search(config(), {
    query: "migration rollback strategy",
    limit: 10,
    disclosure: "cards",
    backgroundBuild: hostReindexStartInput(),
  });
  const card = out.cards![0]!;

  // The search above built the index; capture its identity, then expand.
  const before = statSync(tmp.dbPath);
  const result = await expandHit(config(), { chunkId: card.chunkId });
  const after = statSync(tmp.dbPath);

  // A rebuild swaps the index file in place (new mtime); a pure read does not.
  expect(after.mtimeMs).toBe(before.mtimeMs);
  expect(after.size).toBe(before.size);
  expect(result.note.documentId).toBe(card.documentId);
});

// --- The section and the dates of a hit ------------------------------------

const GUIDE = "notes/guide.md";
const GUIDE_FILE_TIME = "2026-05-06T07:08:09Z";

/** The guide with `front` as its front matter: one chunk that holds several sections. */
function writeGuide(front: string, body: string = GUIDE_BODY): void {
  const abs = writeMd(tmp.vault, GUIDE, `---\ntitle: Guide\n${front}---\n\n${body}\n`);
  const at = new Date(GUIDE_FILE_TIME);
  utimesSync(abs, at, at);
}

/** {@link config} with the cache of answers switched on. */
function cachingConfig() {
  return makeConfig({ vault: tmp.vault, dbPath: tmp.dbPath, maxHops: 0, cacheEnabled: true });
}

const GUIDE_BODY = [
  "# Guide",
  "## Setup",
  "### Install",
  "Run the zeppelin installer once.",
  "```sh\n# quokka is no heading\n```",
  "### Usage",
  "Open the window on 2026-03-15.",
].join("\n\n");

/** The guide's hit as a card and as a row. */
async function guideHits(options: Partial<Parameters<typeof search>[1]> = {}) {
  const ask = async (disclosure: "cards" | "full") => {
    const out = await search(config(), {
      query: "zeppelin",
      limit: 10,
      disclosure,
      details: true,
      transportReach: "local",
      backgroundBuild: hostReindexStartInput(),
      ...options,
    });
    return (out.cards ?? out.results).find((hit) => hit.path === GUIDE)!;
  };
  return [await ask("cards"), await ask("full")] as const;
}

test("a card and a row name the section of the match and the dates of the note", async () => {
  writeGuide("created_at: 2026-04-02\ndate: 2026-03-20\nauthored_at: 2026-03-19T10:00:00Z\n");
  await indexVault(config(), {});
  for (const hit of await guideHits()) {
    expect(hit.headingPath).toBe("Guide > Setup > Install");
    expect(hit.dates).toEqual({
      filed: "2026-04-02",
      filed_source: "created_at",
      authored: "2026-03-19T10:00:00Z",
      authored_source: "authored_at",
      content: "2026-03-20",
      content_source: "date",
    });
  }
  for (const hit of await guideHits({ query: "window" })) {
    expect(hit.headingPath).toBe("Guide > Setup > Usage");
  }
});

test("a note that states no date is filed by its file and its author's time is unknown", async () => {
  writeGuide("");
  await indexVault(config(), {});
  for (const hit of await guideHits()) {
    expect(hit.dates).toEqual({
      filed: GUIDE_FILE_TIME,
      filed_source: "file_time",
      authored: "unknown",
      content: "2026-03-15",
      content_source: "body",
    });
  }
});

test("a match above every heading names no section", async () => {
  writeGuide("", `The zeppelin comes first.\n\n${GUIDE_BODY}`);
  await indexVault(config(), {});
  for (const hit of await guideHits()) expect("headingPath" in hit).toBe(false);
});

test("an answer is without section and dates unless they are asked for, also from the cache", async () => {
  writeGuide("");
  await indexVault(config(), {});
  const cached = cachingConfig();
  const ask = async (details: boolean) => {
    const out = await search(cached, {
      query: "zeppelin",
      transportReach: "local",
      backgroundBuild: hostReindexStartInput(),
      ...(details ? { details } : {}),
    });
    const hit = out.results.find((r) => r.path === GUIDE)!;
    return ["headingPath" in hit, "dates" in hit];
  };
  expect(await ask(false)).toEqual([false, false]);
  expect(await ask(true)).toEqual([true, true]);
  // Both answers are cached now, each for its own caller.
  expect(await ask(false)).toEqual([false, false]);
  expect(await ask(true)).toEqual([true, true]);
});

test("a heading cut in two for its length is kept back once its line is private", async () => {
  const heading = `## Plan ${"harbour wall ".repeat(600).trim()}`;
  const body = (around: string) => `# Guide\n\n${around}\n\nThe zeppelin.`;
  writeGuide("", body(heading));
  await indexVault(config(), {});
  const [open] = await guideHits();
  expect(open.headingPath).toEndWith("harbour wall");
  // As long as the line is public, a caller on another machine is told it too.
  for (const hit of await guideHits({ transportReach: "remote" })) {
    expect(hit.headingPath).toBe(open.headingPath);
  }
  writeGuide("", body(`<private>\n${heading}\n</private>`));
  for (const hit of await guideHits({ transportReach: "remote" })) {
    expect(hit.headingPath).toBe("Guide");
  }
});

test("a match in private text does not tell another machine its section", async () => {
  const body = (around: (text: string) => string) =>
    `# Guide\n\n## Setup\n\nA lamp.\n\n## Usage\n\n${around("The zeppelin.")}\n\n## Notes\n\nA rope.`;
  const closed = (text: string) => `<private>\n${text}\n</private>`;
  const paths = async (transportReach: "local" | "remote") =>
    (await guideHits({ transportReach })).map((hit) => hit.headingPath);
  // The region stands in the index, or was put around the text since.
  for (const indexed of [closed, (text: string) => text]) {
    writeGuide("", body(indexed));
    await indexVault(config(), { force: true });
    writeGuide("", body(closed));
    expect(await paths("local")).toEqual(["Guide > Usage", "Guide > Usage"]);
    expect(await paths("remote")).toEqual(["Guide", "Guide"]);
  }
});

test("a match in a line cut in two and private since tells no section either", async () => {
  const line = `${"harbour wall ".repeat(900)}the zeppelin.`;
  const body = (text: string) => `# Guide\n\n## Usage\n\n${text}\n\n## Notes\n\nA rope.`;
  writeGuide("", body(line));
  await indexVault(config(), {});
  writeGuide("", body(`<private>\n${line}\n</private>`));
  const [card] = await guideHits();
  expect(card.headingPath).toBe("Guide > Usage");
  for (const hit of await guideHits({ transportReach: "remote" })) {
    expect(hit.headingPath).toBe("Guide");
  }
});

test("below local reach a private heading and a date of the text are kept back", async () => {
  writeGuide(
    "",
    "# Guide\n\n<private>\n\n## Hidden\n\nOn 2026-03-15.\n\n</private>\n\n### Install\n\nThe zeppelin.",
  );
  await indexVault(config(), {});
  for (const hit of await guideHits()) {
    expect(hit.headingPath).toBe("Guide > Hidden > Install");
    expect(hit.dates!.content).toBe("2026-03-15");
  }
  // A caller that names no reach is treated as one on another machine.
  for (const transportReach of ["remote", undefined] as const) {
    for (const hit of await guideHits({ transportReach })) {
      expect(hit.headingPath).toBe("Guide > Install");
      expect(hit.dates).toEqual({
        filed: GUIDE_FILE_TIME,
        filed_source: "file_time",
        authored: "unknown",
      });
    }
  }
});

const FRONT_DATES = [
  ["created_at: 2026-04-02", "filed", "2026-04-02"],
  ["authored_at: 2026-03-19T10:00:00Z", "authored", "2026-03-19T10:00:00Z"],
  ["date: 2026-03-20", "content", "2026-03-20"],
  ["valid_from: 2026-03-01", "content", "2026-03-01/.."],
] as const;

test("a date in a private region of the front matter is kept back, one beside it is not", async () => {
  const fallback = { filed: GUIDE_FILE_TIME, authored: "unknown", content: undefined };
  for (const [line, field, value] of FRONT_DATES) {
    const closedPart = "<private>\nsalary: x\n</private>\n";
    for (const [front, remote] of [
      [`<private>\n${line}\n</private>\n`, fallback[field]],
      [`${closedPart}${line}\n`, value],
    ] as const) {
      writeGuide(front);
      await indexVault(config(), {});
      for (const [transportReach, expected] of [
        ["local", value],
        ["remote", remote],
      ] as const) {
        const [card, row] = await guideHits({ transportReach });
        expect([line, row.dates![field]]).toEqual([line, expected]);
        expect(card.dates).toEqual(row.dates);
        // The instant the index holds may be the private one.
        const instant = field === "authored" && transportReach === "local";
        expect("authoredAt" in row).toBe(instant);
      }
    }
  }
});

test("a private authoring instant does not show in a score on another machine", async () => {
  setSystemTime(new Date("2026-05-20T00:00:00Z"));
  const line = "authored_at: 2026-04-19T10:00:00Z";
  const scored = async (front: string, transportReach: "local" | "remote" | undefined) => {
    writeGuide(front);
    await indexVault(config(), {});
    const [, row] = await guideHits({ transportReach });
    const { score, reasons, breakdown, authoredAt } = row as Awaited<
      ReturnType<typeof search>
    >["results"][number];
    return { score, reasons, breakdown, authoredAt };
  };
  const hidden = `<private>\n${line}\n</private>\n`;
  for (const reach of ["remote", undefined] as const) {
    const undated = await scored("", reach);
    expect(undated.breakdown).toBeDefined();
    expect(await scored(hidden, reach)).toEqual(undated);
    // An open instant counts there as it does here.
    expect(await scored(`${line}\n`, reach)).toEqual(await scored(`${line}\n`, "local"));
  }
  expect((await scored(hidden, "local")).score).not.toBe((await scored("", "local")).score);
});

test("nor in a cached one, once a page keeps its instant to itself", async () => {
  setSystemTime(new Date("2026-05-20T00:00:00Z"));
  const line = "authored_at: 2026-04-19T10:00:00Z";
  writeGuide(`${line}\n`);
  await indexVault(config(), {});
  const cached = cachingConfig();
  const score = async () => {
    const out = await search(cached, {
      query: "zeppelin",
      transportReach: "remote",
      selfHeal: false,
      backgroundBuild: hostReindexStartInput(),
    });
    return out.results.find((r) => r.path === GUIDE)!.score;
  };
  /** When each stored answer was computed. */
  const cachedAt = () => {
    const db = new Database(tmp.dbPath, { readonly: true });
    try {
      return db.query("SELECT created_at FROM query_cache").all();
    } finally {
      db.close();
    }
  };
  const open = await score();
  expect(await score()).toBe(open);
  writeGuide(`<private>\n${line}\n</private>\n`);
  const hidden = await score();
  expect(hidden).not.toBe(open);
  // That answer holds nothing private, so it is served from the cache.
  const stored = cachedAt();
  setSystemTime(new Date("2026-05-20T00:00:30Z"));
  expect(await score()).toBe(hidden);
  expect(cachedAt()).toEqual(stored);
});

test("a date made private since the last run is kept back", async () => {
  const dates = "valid_until: 2027-01-01\nauthored_at: 2026-03-19T10:00:00Z\n";
  writeGuide(dates);
  await indexVault(config(), {});
  const kept = { filed: GUIDE_FILE_TIME, filed_source: "file_time", authored: "unknown" };
  const [open] = await guideHits({ transportReach: "remote", selfHeal: false });
  expect(open.dates).toMatchObject({ content: "../2027-01-01", authored_source: "authored_at" });
  writeGuide(`<private>\n${dates}</private>\n`);
  const [now] = await guideHits({ transportReach: "remote", selfHeal: false });
  expect(now.dates).toEqual(kept);
});

test("a heading made private since the last run is kept back, from the cache as well", async () => {
  writeGuide("", "# Guide\n\n## Hidden\n\nThe zeppelin, on 2026-03-15.");
  await indexVault(config(), {});
  const cached = cachingConfig();
  const ask = async (transportReach: "local" | "remote") => {
    const out = await search(cached, {
      query: "zeppelin",
      details: true,
      transportReach,
      selfHeal: false,
      backgroundBuild: hostReindexStartInput(),
    });
    const hit = out.results.find((r) => r.path === GUIDE)!;
    return [hit.headingPath, hit.dates!.content];
  };
  const open = ["Guide > Hidden", "2026-03-15"];
  expect([await ask("local"), await ask("remote")]).toEqual([open, open]);
  writeGuide("", "# Guide\n\n<private>\n\n## Hidden\n\n</private>\n\nThe zeppelin, on 2026-03-15.");
  expect(await ask("remote")).toEqual(["Guide", undefined]);
  expect(await ask("local")).toEqual(open);
});

test("an expand with the section of a card returns that section and nothing of its neighbour", async () => {
  writeGuide("");
  await indexVault(config(), {});
  const [{ chunkId, headingPath }] = await guideHits();
  const whole = await expandHit(config(), { chunkId, transportReach: "local" });
  const part = await expandHit(config(), {
    chunkId,
    transportReach: "local",
    section: headingPath!,
  });
  const install =
    "### Install\nRun the zeppelin installer once.\n```sh\n# quokka is no heading\n```";
  expect(part.note.content).toBe(install);
  expect(part.raw_content.map((c) => c.content)).toEqual([install]);
  expect(JSON.stringify(part)).not.toContain("Usage");
  expect(whole.note.content).toContain("Usage");
  expect(part.next_cursor).toBeNull();
  // The lines are the ones the index holds for the chunk the section stands in.
  expect(part.note.pointer).toBe("notes/guide.md:L5-L19");

  const setup = await expandHit(config(), {
    chunkId,
    transportReach: "local",
    section: "Guide > Setup",
  });
  expect(setup.note.content).toStartWith("## Setup\n### Install");
  expect(setup.note.content).toEndWith("Open the window on 2026-03-15.");
});

test("a section the note does not have is refused by its name, without a text of the note", async () => {
  writeGuide("");
  await indexVault(config(), {});
  const [{ chunkId }] = await guideHits();
  for (const section of ["Guide > Removal", "Install", ""]) {
    const refused = await expandHit(config(), { chunkId, transportReach: "local", section }).catch(
      (e: unknown) => e,
    );
    expect(refused).toBeInstanceOf(SearchError);
    expect((refused as SearchError).message).toBe(
      `the note of chunk ${chunkId} has no section: ${section}`,
    );
  }
});

test("a section over several chunks pages through its own chunks only", async () => {
  const long = (word: string) =>
    Array.from({ length: 200 }, (_, i) => `The ${word} paragraph ${i} says what it says.`);
  const body = ["# Guide", "## Before", ...long("early"), "## Middle", "The zeppelin."];
  writeGuide("", [...body, ...long("central"), "## After", ...long("late")].join("\n\n"));
  await indexVault(config(), {});
  const [{ chunkId, headingPath }] = await guideHits();
  expect(headingPath).toBe("Guide > Middle");
  const section = headingPath!;
  const texts: string[] = [];
  let cursor: string | undefined;
  do {
    const page = await expandHit(config(), {
      chunkId,
      transportReach: "local",
      rawLimit: 1,
      section,
      ...(cursor !== undefined ? { cursor } : {}),
    });
    expect(page.note.content.split("\n")).toEqual([
      "## Middle",
      "The zeppelin.",
      ...long("central"),
    ]);
    expect(page.raw_content).toHaveLength(1);
    texts.push(page.raw_content[0]!.content);
    cursor = page.next_cursor ?? undefined;
  } while (cursor !== undefined);
  expect(texts.length).toBeGreaterThan(1);
  expect(texts.join("\n")).not.toMatch(/early|late|After|Before/);
  expect(texts.join("\n")).toContain("The central paragraph 199 says");
});
