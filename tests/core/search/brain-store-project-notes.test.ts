/**
 * What a search finds of the pinned notes of the projects (change
 * lighter-faster-context, design D14): the current note of every project,
 * with the project's name in the hit. A replaced, a cleared and an ended
 * text is not found, and the end is judged when the search runs, whatever
 * the index and what is kept of the store say by then.
 */
import { Database } from "bun:sqlite";
import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { chmodSync, readdirSync, renameSync } from "node:fs";
import { join } from "node:path";

import { TRANSPORT_REACH } from "../../../src/core/paths/index.ts";
import { openSearch, type ResolvedSearchConfig } from "../../../src/core/search/index.ts";
import { CHMOD_CANNOT_DENY } from "../../helpers/platform.ts";
import { hostReindexStartInput } from "../../helpers/reindex-start-input.ts";
import { makeStoreIndexFixture, type StoreIndexFixture } from "./fixtures/brain-store-index.ts";
import { indexedTexts, storeWriter, type Write, type Writer } from "./fixtures/current-text.ts";

const { indexVault, reindexVault, search } = await openSearch().groups("index", "search");

/** Zero: every search looks at the store at once. */
const CATCH_UP_INTERVAL_ENV = "OPEN_SECOND_BRAIN_STORE_CATCHUP_INTERVAL_MS";
const HOUR = 60 * 60 * 1000;
const [ONE, TWO] = ["a", "b"].map((digit) => digit.repeat(64));

let fx: StoreIndexFixture;
let write: Writer;
let savedInterval: string | undefined;
const realNow = Date.now;

beforeEach(() => {
  savedInterval = process.env[CATCH_UP_INTERVAL_ENV];
  process.env[CATCH_UP_INTERVAL_ENV] = "0";
  fx = makeStoreIndexFixture("o2b-store-notes-");
  write = storeWriter(fx);
});

afterEach(() => {
  Date.now = realNow;
  if (savedInterval === undefined) delete process.env[CATCH_UP_INTERVAL_ENV];
  else process.env[CATCH_UP_INTERVAL_ENV] = savedInterval;
  fx.cleanup();
});

interface Note {
  readonly project?: string;
  readonly origin?: string | null;
  readonly endsIn?: number;
  readonly partition?: "shared" | "private";
  readonly authority?: "human" | "agent";
}

const pin = (content: string, note: Note = {}): void => {
  const { project = "alpha", origin = ONE, endsIn = HOUR, partition = "shared" } = note;
  const { authority = "agent" } = note;
  const expires_at = new Date(realNow() + endsIn).toISOString();
  write({
    kind: "pinned-project-set",
    partition,
    body: { authority, project, origin, content, expires_at },
  });
};
const clear = (note: Pick<Note, "authority" | "partition"> = {}): void =>
  void write({
    kind: "pinned-project-clear",
    ...(note.partition === undefined ? {} : { partition: note.partition }),
    body: {
      project: "alpha",
      origin: ONE,
      ...(note.authority === undefined ? {} : { authority: note.authority }),
    },
  });

const ask = async (config: ResolvedSearchConfig, query = "terns") => {
  const { results } = await search(config, {
    query,
    details: true,
    transportReach: TRANSPORT_REACH.local,
    backgroundBuild: hostReindexStartInput(),
  });
  return results;
};
const found = async (config: ResolvedSearchConfig): Promise<string> =>
  JSON.stringify((await ask(config)).map((hit) => hit.content));

test("the notes of all projects are found, and each hit names its project", async () => {
  pin("The terns of firstword.", { project: "alpha" });
  pin("The terns of secondword.", { project: "beta", origin: TWO });
  const config = fx.config();
  await indexVault(config);
  const hits = await ask(config);
  const named = hits.map((hit) => [hit.title, /(?:first|second)word/.exec(hit.content)?.[0]]);
  expect(named.toSorted()).toEqual([
    ["Pinned note of the project alpha", "firstword"],
    ["Pinned note of the project beta", "secondword"],
  ]);
  // The origin is a digest: no search asks for it.
  expect(JSON.stringify(hits)).not.toContain(ONE);
});

test("two projects of one name keep a note each", async () => {
  pin("The terns of firstword.", { origin: ONE });
  pin("The terns of secondword.", { origin: TWO });
  const config = fx.config();
  await indexVault(config);
  expect(await ask(config)).toHaveLength(2);
});

describe("a replaced and a cleared text", () => {
  test.each([
    ["before the index is built", true],
    ["after the index is built", false],
  ])("is not found when it was %s", async (_when, first) => {
    pin("The terns of oldword.");
    const config = fx.config();
    if (!first) {
      await indexVault(config);
      expect(await found(config)).toContain("oldword");
    }
    pin("The terns of newword.");
    if (first) await indexVault(config);
    expect(await found(config)).toContain("newword");
    expect(await found(config)).not.toContain("oldword");
    expect([...(await indexedTexts(config)).values()].join()).not.toContain("oldword");
    clear();
    expect(await ask(config)).toEqual([]);
    expect(await ask(config, "alpha")).toEqual([]);
    await reindexVault(config);
    expect(await ask(config)).toEqual([]);
  });

  test("the shared register shows nothing while private holds the project's note", async () => {
    pin("The terns of oldword.");
    pin("The terns of newword.", { partition: "private" });
    // Another project's private note takes nothing from this one's shared note.
    pin("The terns of otherword.", { project: "beta", origin: TWO });
    const config = fx.config();
    await indexVault(config);
    const text = await found(config);
    expect(text).toContain("newword");
    expect(text).toContain("otherword");
    expect(text).not.toContain("oldword");
  });

  test("a record that is no valid note is not shown", async () => {
    for (const body of [
      {
        project: "alpha",
        origin: "no digest",
        content: "The terns of badword.",
        expires_at: "2999-01-01T00:00:00Z",
      },
      { project: "alpha", origin: ONE, content: "The terns of badword." },
    ]) {
      write({ kind: "pinned-project-set", body });
    }
    const config = fx.config();
    await indexVault(config);
    expect(await ask(config)).toEqual([]);
  });
});

describe("an ended note is not found", () => {
  const later = (): void => {
    Date.now = () => realNow() + 2 * HOUR;
  };
  const cached = (enabled: boolean): ResolvedSearchConfig => {
    const base = fx.config();
    return { ...base, recall: { ...base.recall, cacheEnabled: enabled } };
  };

  test.each([false, true])(
    "without a new index run, with the kept answers %p",
    async (cacheEnabled) => {
      pin("The terns of oldword.");
      const config = cached(cacheEnabled);
      await indexVault(config);
      expect(await found(config)).toContain("oldword");
      later();
      expect(await ask(config)).toEqual([]);
    },
  );

  test("after an incremental run and after a rebuild", async () => {
    pin("The terns of oldword.");
    const config = fx.config();
    await indexVault(config);
    later();
    pin("The terns of newword.", { project: "beta", origin: TWO, endsIn: 3 * HOUR });
    await indexVault(config);
    expect(await found(config)).not.toContain("oldword");
    expect(await found(config)).toContain("newword");
    await reindexVault(config);
    expect(await found(config)).not.toContain("oldword");
    expect(await found(config)).toContain("newword");
  });
});

describe("a note that waits behind a stronger one", () => {
  test.each([
    ["before", true],
    ["after", false],
  ])("is found once that one ended, written %s the index was built", async (_when, first) => {
    pin("The terns of olderword.", { endsIn: 9 * HOUR });
    pin("The terns of ownerword.", { authority: "human" });
    const config = fx.config();
    if (!first) await indexVault(config);
    pin("The terns of laterword.", { endsIn: 3 * HOUR });
    if (first) await indexVault(config);
    expect(await found(config)).toContain("ownerword");
    expect(await found(config)).not.toContain("laterword");
    Date.now = () => realNow() + 2 * HOUR;
    const text = await found(config);
    expect(text).toContain("laterword");
    expect(text).not.toMatch(/olderword|ownerword/);
    Date.now = () => realNow() + 4 * HOUR;
    expect(await ask(config)).toEqual([]);
  });
});

describe("a kept answer that a waiting note was held back from", () => {
  const MINUTE = 60 * 1000;
  const keeping = (cacheTtlSeconds = 300): ResolvedSearchConfig => {
    const base = fx.config();
    return { ...base, recall: { ...base.recall, cacheEnabled: true, cacheTtlSeconds } };
  };
  const kept = (config: ResolvedSearchConfig): number => {
    const index = new Database(config.dbPath, { readonly: true });
    try {
      return index.query("SELECT 1 FROM query_cache").all().length;
    } finally {
      index.close();
    }
  };
  const words = async (config: ResolvedSearchConfig, query: string): Promise<string> =>
    JSON.stringify((await ask(config, query)).map((hit) => hit.content));

  test("is not served once the note before it has ended", async () => {
    pin("The terns of ownerword.", { authority: "human", endsIn: 2 * MINUTE });
    pin("The terns of laterword.", { endsIn: 9 * HOUR });
    const config = keeping();
    await indexVault(config);
    expect(await words(config, "laterword")).toBe("[]");
    Date.now = () => realNow() + 3 * MINUTE;
    expect(await words(config, "laterword")).toContain("laterword");
  });

  test("is served while no note ends within its time", async () => {
    pin("The terns of ownerword.", { authority: "human" });
    pin("The terns of laterword.", { endsIn: 9 * HOUR });
    const config = keeping();
    await indexVault(config);
    expect(await words(config, "laterword")).toBe("[]");
    expect(kept(config)).toBe(1);
  });

  test("is not served once that note has ended, though answers are kept longer by then", async () => {
    pin("The terns of ownerword.", { authority: "human", endsIn: 2 * MINUTE });
    pin("The terns of laterword.", { endsIn: 9 * HOUR });
    await indexVault(keeping());
    expect(await words(keeping(60), "laterword")).toBe("[]");
    expect(kept(keeping())).toBe(1);
    Date.now = () => realNow() + 3 * MINUTE;
    expect(await words(keeping(300), "laterword")).toContain("laterword");
  });

  /** The store was looked at a moment ago: the next searches do not look again, whatever it holds by then. */
  const lookedAt = async (config: ResolvedSearchConfig): Promise<void> => {
    expect(await words(config, "terns")).toContain("ownerword");
    process.env[CATCH_UP_INTERVAL_ENV] = String(HOUR);
  };
  /** The files that hold the notes. */
  const notes = (): string[] => {
    const events = join(fx.root, "shared", "events");
    return readdirSync(events, { recursive: true, encoding: "utf8" })
      .filter((name) => name.endsWith(".jsonl"))
      .map((name) => join(events, name));
  };
  const readable = (mode: 0o600 | 0): void => {
    for (const path of notes()) chmodSync(path, mode);
  };
  const away = (gone: boolean): void => {
    const [from, to] = [fx.root, `${fx.root}-away`];
    renameSync(gone ? from : to, gone ? to : from);
  };

  const isNotMadeWhile = (lose: () => void, bring: () => void) => async () => {
    pin("The terns of ownerword.");
    const config = keeping();
    await indexVault(config);
    await lookedAt(config);
    lose();
    try {
      expect(await words(config, "ownerword")).toBe("[]");
      expect(kept(config)).toBe(1);
    } finally {
      bring();
    }
    expect(await words(config, "ownerword")).toContain("ownerword");
    expect(kept(config)).toBe(2);
  };

  test.skipIf(CHMOD_CANNOT_DENY)(
    "is not made while a file of the notes cannot be read",
    isNotMadeWhile(
      () => readable(0),
      () => readable(0o600),
    ),
  );

  test(
    "is not made while the store is away",
    isNotMadeWhile(
      () => away(true),
      () => away(false),
    ),
  );

  test.skipIf(CHMOD_CANNOT_DENY)(
    "is not made when the notes can be read again only after they were searched",
    async () => {
      pin("The terns of ownerword.");
      const config = keeping();
      await indexVault(config);
      await lookedAt(config);
      readable(0);
      const real = Database.prototype.run;
      // The first step of keeping an answer removes the older ones.
      const spy = spyOn(Database.prototype, "run").mockImplementation(function (
        this: Database,
        ...args
      ) {
        if (args[0].startsWith("DELETE FROM query_cache WHERE generation")) readable(0o600);
        return real.apply(this, args);
      });
      try {
        expect(await words(config, "ownerword")).toBe("[]");
      } finally {
        spy.mockRestore();
        readable(0o600);
      }
      expect(await words(config, "ownerword")).toContain("ownerword");
    },
  );

  /**
   * Run `searches` with the store away until an answer is kept, from the
   * moment its words are looked up on or from the start: whoever asks before
   * or after finds it whole.
   */
  const awayWhileFiltered = async (
    searches: () => Promise<void>,
    fromTheStart = false,
  ): Promise<void> => {
    const { query, run } = Database.prototype;
    let gone = false;
    const move = (to: boolean): void => {
      if (gone !== to) away((gone = to));
    };
    const spies = [
      spyOn(Database.prototype, "query").mockImplementation(function (this: Database, sql: string) {
        if (sql.includes(" MATCH ?")) move(true);
        return query.call(this, sql);
      } as typeof query),
      spyOn(Database.prototype, "run").mockImplementation(function (this: Database, ...args) {
        if (args[0].startsWith("DELETE FROM query_cache WHERE generation")) move(false);
        return run.apply(this, args);
      }),
    ];
    try {
      move(fromTheStart);
      await searches();
    } finally {
      for (const spy of spies) spy.mockRestore();
      move(false);
    }
  };
  const preference: Write = {
    kind: "preference-set",
    body: { preference: "pref-a", fields: { principle: "The terns of ownerword." } },
  };

  test.each([
    ["a note", () => pin("The terns of ownerword.")],
    ["a record of another kind", () => void write(preference)],
  ])("is not made when %s could not be seen while it was filtered", async (_what, record) => {
    record();
    const config = keeping();
    await indexVault(config);
    await lookedAt(config);
    await awayWhileFiltered(async () => expect(await words(config, "ownerword")).toBe("[]"));
    expect(kept(config)).toBe(1);
    expect(await words(config, "ownerword")).toContain("ownerword");
    expect(kept(config)).toBe(2);
  });

  test("does not take the place of a whole one that could not be asked about", async () => {
    pin("The terns of ownerword.");
    const config = keeping();
    await indexVault(config);
    await lookedAt(config);
    expect(await words(config, "ownerword")).toContain("ownerword");
    await awayWhileFiltered(async () => expect(await words(config, "ownerword")).toBe("[]"), true);
    expect(await words(config, "ownerword")).toContain("ownerword");
  });
});

describe("a note written after one that no longer holds", () => {
  const cases: ReadonlyArray<[string, () => void]> = [
    ["the owner cleared", () => clear({ authority: "human" })],
    ["was cleared in the private register", () => clear({ partition: "private" })],
    ["ended in it", () => pin("The terns of endedword.", { partition: "private", endsIn: -HOUR })],
  ];
  test.each(cases)("is found, and the older one %s is not", async (_what, end) => {
    pin("The terns of olderword.", { endsIn: 9 * HOUR });
    const config = fx.config();
    await indexVault(config);
    expect(await found(config)).toContain("olderword");
    end();
    expect(await ask(config)).toEqual([]);
    pin("The terns of laterword.");
    for (const again of [indexVault, reindexVault]) {
      const text = await found(config);
      expect(text).toContain("laterword");
      expect(text).not.toMatch(/olderword|endedword/);
      // eslint-disable-next-line no-await-in-loop -- one index after the other
      await again(config);
    }
  });
});
