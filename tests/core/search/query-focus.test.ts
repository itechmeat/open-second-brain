/**
 * What a long query is embedded by.
 *
 * An agent puts its instructions in front of a question. Embedded whole, the
 * instructions decide which notes are near, so a query of 500 characters or
 * more is embedded by its last question, else by its last sentence, else by
 * its end. The word search keeps the whole query, and the answer says what
 * was shortened.
 *
 * The network is a double that keeps every text it is asked to embed, so each
 * case states what left the process.
 */

import { afterEach, beforeEach, describe, expect, test, type Mock } from "bun:test";

import type { ResolvedEmbeddingConfig } from "../../../src/core/search/index.ts";
import { openSearch } from "../../../src/core/search/index.ts";
import { recordEmbeddingRequests } from "../../helpers/embedding-recorder.ts";
import { FAKE_PROVIDER_KEY } from "../../helpers/fake-credentials.ts";
import { hostReindexStartInput } from "../../helpers/reindex-start-input.ts";
import { createTempVault, makeConfig, writeMd } from "../../helpers/search-fixtures.ts";
import { sqliteVecLoadable } from "../../helpers/sqlite-vec.ts";
import {
  astralLetters,
  codePointsWhere,
  sentenceTerminalsBeyondAscii,
  wordsOutsideLatin,
} from "../../helpers/unicode-samples.ts";

const { indexVault, search } = await openSearch().groups("index", "search");

const SHORTENED = "semantic-query-shortened";
const TRUNCATED = "semantic-query-truncated";
const QUESTION = "Where does the lantern stand?";

let vault: string;
let dbPath: string;
let cleanup: () => void;
let sent: string[];
let fetchDouble: Mock<typeof fetch>;

beforeEach(() => {
  ({ vault, dbPath, cleanup } = createTempVault("query-focus"));
  ({ sent, fetchDouble } = recordEmbeddingRequests());
});

afterEach(() => {
  fetchDouble.mockRestore();
  cleanup();
});

/** English instructions of exactly `length` characters that end a sentence. */
function instructions(length: number): string {
  const sentence = "Read every report with care and keep the answer brief. ";
  const text = sentence.repeat(Math.ceil(length / sentence.length)).slice(0, length - 1);
  return `${text.replace(/[\s.]$/u, "x")}.`;
}

/** Instructions and `end`, `length` characters together. */
function queryOf(length: number, end: string): string {
  return `${instructions(length - end.length - 1)} ${end}`;
}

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
      baseUrl: "https://embeddings.invalid/v1",
      model: "fake-model",
      apiKey: FAKE_PROVIDER_KEY,
      dimension: 4,
      ...semantic,
    },
  });
}

/** An index of three notes; what the run sent is dropped from the record. */
async function indexed(...args: Parameters<typeof configFor>) {
  writeMd(vault, "Notes/lantern.md", "# Lantern\n\nThe lantern stands by the harbour.\n");
  // The weakest match of the word search scores zero: this note takes that place.
  writeMd(vault, "Notes/shed.md", "# Shed\n\nTools are kept in the old wooden shed.\n");
  writeMd(vault, "Notes/orchard.md", "# Orchard\n\nForty trees grow here.\n");
  const config = configFor(...args);
  await indexVault(config, { embeddings: true });
  sent.length = 0;
  return config;
}

type Config = ReturnType<typeof configFor>;

async function ask(config: Config, query: string, more: { expand?: boolean } = {}) {
  return search(config, {
    query,
    limit: 5,
    matchMode: "any",
    transportReach: "local",
    backgroundBuild: hostReindexStartInput(),
    ...more,
  });
}

type Outcome = Awaited<ReturnType<typeof ask>>;

/** The trail entries about the length of the query. */
function lengths(outcome: Outcome) {
  return (outcome.retrievalTrail?.degraded ?? []).filter(
    ({ code }) => code === SHORTENED || code === TRUNCATED,
  );
}

const count = (text: string): number => [...text].length;

/** Whether the word search found the note about the orchard. */
const orchardByWords = (outcome: Outcome): boolean =>
  outcome.results.some(
    (r) =>
      r.path === "Notes/orchard.md" && r.reasons.some((reason) => reason.startsWith("fts5_bm25")),
  );

describe.skipIf(!sqliteVecLoadable())("a long query is embedded by its question", () => {
  test("a query of 499 characters is embedded unchanged and gives no report", async () => {
    const config = await indexed();
    const query = queryOf(499, QUESTION);
    expect(count(query)).toBe(499);
    const outcome = await ask(config, query);
    expect(sent).toEqual([query]);
    expect(lengths(outcome)).toEqual([]);
    expect(outcome.warnings).toEqual([]);
  });

  test("a query of 500 characters is embedded by its question and reports both lengths", async () => {
    const config = await indexed();
    const query = queryOf(500, QUESTION);
    expect(count(query)).toBe(500);
    const outcome = await ask(config, query);
    expect(sent).toEqual([QUESTION]);
    expect(lengths(outcome)).toEqual([
      { code: SHORTENED, detail: { queryChars: 500, embeddedChars: count(QUESTION) } },
    ]);
    expect(outcome.warnings).toHaveLength(1);
    expect(outcome.warnings[0]).toContain("last question");
    expect(outcome.warnings[0]).toContain(`${count(QUESTION)} of 500`);
    expect(outcome.warnings[0]).not.toContain("lantern");
    // The lane ran, so the answer is not one of words alone.
    expect(outcome.results.some((r) => r.semanticScore > 0)).toBe(true);
  });

  test("the length counts letters, not the units they are stored in", async () => {
    const config = await indexed();
    const query = `${astralLetters(5).join("").repeat(80)} ${QUESTION}`;
    expect(query.length).toBeGreaterThan(500);
    expect(count(query)).toBeLessThan(500);
    await ask(config, query);
    expect(sent).toEqual([query]);
  });

  test("blank space around a query does not make it long", async () => {
    const config = await indexed();
    const query = queryOf(499, QUESTION);
    const outcome = await ask(config, `${query}\n\n`);
    expect(sent.map((text) => text.trim())).toEqual([query]);
    expect(lengths(outcome)).toEqual([]);
  });

  test("the last of two questions is taken, also when a sentence follows it", async () => {
    const config = await indexed();
    const query = `Who planted the orchard? ${instructions(600)} ${QUESTION} Answer in one line.`;
    const outcome = await ask(config, query);
    expect(sent).toEqual([QUESTION]);
    expect(lengths(outcome)).toEqual([
      { code: SHORTENED, detail: { queryChars: count(query), embeddedChars: count(QUESTION) } },
    ]);
  });

  test("without a question the last sentence of two words is taken", async () => {
    const config = await indexed();
    const last = "Find the note about the lantern.";
    const outcome = await ask(config, `${instructions(600)} ${last} Thanks.`);
    expect(sent).toEqual([last]);
    expect(outcome.warnings.some((w) => w.includes("last sentence"))).toBe(true);
  });

  test("without a sentence of two words the last 500 characters are taken", async () => {
    const config = await indexed();
    // No two parts of it are equal, so the end is told from the beginning.
    const query = Array.from({ length: 240 }, (_, i) => `ab${100 + i}`).join("");
    const outcome = await ask(config, query);
    expect(sent).toEqual([query.slice(-500)]);
    expect(lengths(outcome)).toEqual([
      { code: SHORTENED, detail: { queryChars: 1200, embeddedChars: 500 } },
    ]);
  });

  test("one long sentence is embedded whole, and nothing is reported", async () => {
    const config = await indexed();
    const query = `${"the lantern and ".repeat(40)}the harbour`;
    const outcome = await ask(config, query);
    expect(sent).toEqual([query]);
    expect(lengths(outcome)).toEqual([]);
  });

  test("a part longer than the window keeps its end, and both facts are reported", async () => {
    const config = await indexed({ inputWindowTokens: 16 });
    const question = `Which of ${"the old and ".repeat(20)}new harbours has a lantern?`;
    const query = `${instructions(600)} ${question}`;
    const outcome = await ask(config, query);
    expect(sent).toHaveLength(1);
    expect(question.endsWith(sent[0]!)).toBe(true);
    expect(sent[0]).toEndWith("has a lantern?");
    expect(lengths(outcome)).toEqual([
      { code: SHORTENED, detail: { queryChars: count(query), embeddedChars: count(sent[0]!) } },
      { code: TRUNCATED, detail: { windowTokens: 16 } },
    ]);
    expect(outcome.warnings).toHaveLength(1);
    expect(outcome.warnings[0]).toContain("16-token");
  });

  test("a query under 500 characters that exceeds the window is embedded by its question", async () => {
    const config = await indexed({ inputWindowTokens: 16 });
    const outcome = await ask(config, queryOf(300, QUESTION));
    expect(sent).toEqual([QUESTION]);
    expect(lengths(outcome)).toEqual([
      { code: SHORTENED, detail: { queryChars: 300, embeddedChars: count(QUESTION) } },
    ]);
  });

  test("a cut never parts the two halves of one letter", async () => {
    const config = await indexed({ inputWindowTokens: 40 });
    const query = astralLetters(7).join("").repeat(100);
    await ask(config, query);
    expect(sent).toHaveLength(1);
    expect(sent[0]!.length).toBeGreaterThan(0);
    expect(Buffer.from(sent[0]!, "utf8").toString("utf8")).toBe(sent[0]!);
    expect(query.endsWith(sent[0]!)).toBe(true);
  });

  test("the word search uses the whole query", async () => {
    const config = await indexed();
    const outcome = await ask(config, `Remember the orchard. ${instructions(600)} ${QUESTION}`);
    expect(sent).toEqual([QUESTION]);
    expect(orchardByWords(outcome)).toBe(true);
  });

  test("a query searched by words alone is neither embedded nor reported", async () => {
    const config = await indexed();
    const outcome = await search(config, {
      query: queryOf(900, QUESTION),
      keywordOnly: true,
      transportReach: "local",
      backgroundBuild: hostReindexStartInput(),
    });
    expect(sent).toEqual([]);
    expect(lengths(outcome)).toEqual([]);
  });
});

describe.skipIf(!sqliteVecLoadable())("sentences are read by Unicode property", () => {
  test("a wide question mark ends a question of ideographs without word spaces", async () => {
    const config = await indexed();
    const [wide] = codePointsWhere((ch) => ch.normalize("NFKC") === "?", 1, 0xff00);
    const [stop] = sentenceTerminalsBeyondAscii(1, 0x3000);
    const [first, second, third] = wordsOutsideLatin(3, 8, "ideograph", 0x4e00);
    const question = `${second}${third}${wide}`;
    await ask(config, `${`${first}${stop}`.repeat(70)}${question}${first}${stop}`);
    expect(sent).toEqual([question]);
  });

  test("a sentence end that is no plain question mark falls to the last sentence", async () => {
    const config = await indexed();
    const words = wordsOutsideLatin(4, 5, "caseless", 0x620);
    const [mark] = codePointsWhere(
      (ch) => /\p{Sentence_Terminal}/u.test(ch) && !ch.normalize("NFKC").includes("?"),
      1,
      0x61f,
    );
    const question = `${words.join(" ")}${mark}`;
    await ask(config, `${instructions(600)} ${question}`);
    expect(sent).toEqual([question]);
  });

  test("a French question keeps its accents and the space before its mark", async () => {
    const config = await indexed();
    const question = "Où se trouve la lanterne du château ?";
    await ask(config, `${"Lis chaque note et réponds en une phrase. ".repeat(15)}${question}`);
    expect(sent).toEqual([question]);
  });

  test("a closing quote, a bracket or a second mark does not hide the question", async () => {
    const config = await indexed();
    for (const end of ['"Where is the lantern?"', "Where is the lantern?!", "(Where is it now?)"]) {
      sent.length = 0;
      // One search after the other: the record is read between them.
      // eslint-disable-next-line no-await-in-loop
      await ask(config, `${instructions(600)}\n${end}\nAnswer in one line.`);
      expect(sent).toEqual([end]);
    }
  });

  test("a question of one word does not stand for the query, the one before it does", async () => {
    const config = await indexed();
    await ask(config, queryOf(620, `${QUESTION} Why?`));
    expect(sent).toEqual([QUESTION]);
  });

  test("a question goes on over a wrapped line, and not over a list or a blank line", async () => {
    const config = await indexed();
    const start = instructions(600);
    for (const [end, part] of [
      [
        "Where does the lantern\nof the harbour stand?",
        "Where does the lantern of the harbour stand?",
      ],
      ["Where does the lantern  \r\n  stand?", "Where does the lantern stand?"],
      ["- the harbour\n- the orchard\nWhere is the lantern?", "Where is the lantern?"],
      ["the harbour\n\nwhere is the lantern?", "where is the lantern?"],
      ["Answer in one line.\nwhere is the lantern?", "where is the lantern?"],
      ['Say "yes."\nwhere is the lantern?', "where is the lantern?"],
      ["Where is the lantern of\nHamburg?", "Where is the lantern of Hamburg?"],
      ["Where is the lantern?\n\nHamburg?", "Where is the lantern?"],
    ] as const) {
      sent.length = 0;
      // One search after the other: the record is read between them.
      // eslint-disable-next-line no-await-in-loop
      await ask(config, `${start}\n${end}`);
      expect(sent).toEqual([part]);
    }
  });

  test("a mark without a word is no question", async () => {
    const config = await indexed();
    await ask(config, `${instructions(600)} ${QUESTION}\n\n??\n`);
    expect(sent).toEqual([QUESTION]);
  });
});

describe.skipIf(!sqliteVecLoadable())(
  "a query with a text of its own for the vector search",
  () => {
    test("a short query that its expansion makes long is embedded as before", async () => {
      const config = await indexed();
      const query = `${"the lantern of the old harbour ".repeat(13)}and the orchard?`;
      expect(count(query)).toBeLessThan(500);
      const outcome = await ask(config, query, { expand: true });
      expect(sent).toHaveLength(1);
      expect(count(sent[0]!)).toBeGreaterThan(500);
      expect(sent[0]).toStartWith(`${query}\n\n`);
      expect(lengths(outcome)).toEqual([]);
    });

    test("an expanded long query is embedded by its own last sentence, not by the added text", async () => {
      const config = await indexed();
      const last = "Find the note about the lantern.";
      const outcome = await ask(config, queryOf(700, last), { expand: true });
      expect(sent).toEqual([last]);
      expect(lengths(outcome)).toEqual([
        { code: SHORTENED, detail: { queryChars: 700, embeddedChars: count(last) } },
      ]);
    });

    test("when only the added text exceeds the window, the query alone is embedded", async () => {
      const config = await indexed({ inputWindowTokens: 16 });
      const outcome = await ask(config, QUESTION, { expand: true });
      expect(sent).toEqual([QUESTION]);
      expect(lengths(outcome)).toEqual([]);
    });

    test("a passage the caller declared for the vector search is embedded as declared", async () => {
      const config = await indexed();
      const passage = `The lantern stands by the harbour. ${instructions(600)}`;
      const outcome = await search(config, {
        query: "lantern",
        structuredQuery: {
          intent: null,
          lex: { include: ["lantern"], exclude: [] },
          vec: [],
          hyde: [passage],
        },
        transportReach: "local",
        backgroundBuild: hostReindexStartInput(),
      });
      expect(sent).toEqual([passage]);
      expect(lengths(outcome)).toEqual([]);
    });

    test("only the window shortens declared texts, also when one repeats the query", async () => {
      const config = await indexed({ inputWindowTokens: 40 });
      const passage = "Is it the harbour? The lantern stands by it. ".repeat(6).trim();
      const outcome = await search(config, {
        query: "lantern",
        structuredQuery: {
          intent: null,
          lex: { include: ["lantern"], exclude: [] },
          vec: ["lantern"],
          hyde: [passage],
        },
        transportReach: "local",
        backgroundBuild: hostReindexStartInput(),
      });
      expect(sent).toHaveLength(1);
      expect(passage).toEndWith(sent[0]!);
      // More than the last sentence: as much of the end as the window holds.
      expect(sent[0]!.split("lantern").length).toBeGreaterThan(2);
      expect(lengths(outcome).map(({ code }) => code)).toEqual([TRUNCATED]);
      expect(outcome.warnings.join("\n")).toContain(
        `cut to the 40-token embedding input window: ${count(sent[0]!)} code point(s) embedded`,
      );
    });
  },
);

test.skipIf(!sqliteVecLoadable())(
  "two long queries with one question do not share a cached answer",
  async () => {
    const config = await indexed({}, { cacheEnabled: true });
    const first = `Remember the harbour. ${instructions(600)} ${QUESTION}`;
    const second = `Remember the orchard. ${instructions(600)} ${QUESTION}`;
    expect(orchardByWords(await ask(config, first))).toBe(false);
    const fresh = await ask(config, second);
    expect(orchardByWords(fresh)).toBe(true);
    expect(sent).toEqual([QUESTION, QUESTION]);

    // A repeated query is served from the cache, its report included.
    const cached = await ask(config, second);
    expect(sent).toHaveLength(2);
    expect(lengths(cached)).toEqual(lengths(fresh));
    expect(cached.warnings).toEqual(fresh.warnings);
  },
);
