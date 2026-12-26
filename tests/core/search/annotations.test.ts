/**
 * The listings of what notes carry beside their text: the properties a
 * search can filter by, whose counts equal the pages the filter admits, and
 * the HTML comments with their lines.
 */
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { rmSync } from "node:fs";
import { join } from "node:path";

import { openSearch, type ResolvedSearchConfig } from "../../../src/core/search/index.ts";
import { TRANSPORT_REACH } from "../../../src/core/paths/index.ts";
import { appendRecord } from "../../../src/core/store/appender.ts";
import { hostReindexStartInput } from "../../helpers/reindex-start-input.ts";
import { createTempVault, makeConfig, writeMd } from "../../helpers/search-fixtures.ts";
import { LOCAL_DEVICE, makeStoreIndexFixture } from "./fixtures/brain-store-index.ts";

const { listComments, listProperties, search, indexVault } = await openSearch().groups(
  "annotations",
  "search",
  "index",
);

const local = { transportReach: TRANSPORT_REACH.local };
const remote = { transportReach: TRANSPORT_REACH.remote };

let vault: string;
let config: ResolvedSearchConfig;
let cleanup: () => void;

beforeEach(() => {
  const temp = createTempVault("annotations");
  ({ vault, cleanup } = temp);
  config = makeConfig({ vault, dbPath: temp.dbPath });
});
afterEach(() => cleanup());

/** A note whose frontmatter is `fields`, one line each, with a body no other note has. */
function note(name: string, fields: ReadonlyArray<string>, body = ""): void {
  const head = fields.length === 0 ? "" : `---\n${fields.join("\n")}\n---\n`;
  writeMd(vault, `${name}.md`, `${head}# ${name}\n\nlattice ${name.repeat(2)}\n\n${body}\n`);
}

/** The pages a search admits when it is filtered by one value. */
async function admitted(
  key: string,
  value: string,
  scope: Partial<Parameters<typeof search>[1]> = local,
): Promise<string[]> {
  const { results } = await search(config, {
    query: "lattice",
    limit: 100,
    properties: new Map([[key, [value]]]),
    backgroundBuild: hostReindexStartInput(),
    ...scope,
  });
  return [...new Set(results.map((r) => r.path))].toSorted();
}

/** Every key with all its values, as the listing gives them page by page. */
async function everything(
  scope: Parameters<typeof listProperties>[1],
): Promise<Record<string, Record<string, number>>> {
  const out: Record<string, Record<string, number>> = {};
  const { properties } = await listProperties(config, { ...scope, limit: 1000 });
  for (const { key } of properties) {
    const all = await listProperties(config, { ...scope, key, limit: 1000 });
    out[key] = Object.fromEntries(all.properties[0]!.values.map((v) => [v.value, v.count]));
  }
  return out;
}

/** Whole numbers below `n`, the same on every machine. */
function seeded(seed: number): (n: number) => number {
  let state = seed;
  return (n) => {
    state = (state * 1103515245 + 12345) % 2147483648;
    return Math.floor((state / 2147483648) * n);
  };
}

const FIELDS: ReadonlyArray<ReadonlyArray<string>> = [
  ["status: done", "status: open", "status: Done", 'status: ""', "status: [open, done, open]"],
  ["priority: 3", 'priority: "3"', "priority: 3.5", "priority: [3, high]"],
  ["ready: true", 'ready: "true"', "ready: false"],
  ["type: Report", "type: report", 'type: " REPORT "', "type: [Report, note]", 'type: ""'],
  ["pinned: true", "pinned: false", 'pinned: "true"', "pinned: yes", "pinned: [true]"],
  ["tags: [red, blue]", "tags: red", "tags: []", "aliases: [Été]"],
  ["visibility: Team", "visibility: [team, desk]", "visibility: private", 'visibility: " "'],
  ["mood: prêt", "owner_note: a = b", "nested:\n  deep: value", "empty:"],
];

describe("the count of a value", () => {
  for (const [name, scope] of [
    ["by default", local],
    ["in a visibility scope", { ...local, visibility: ["team"] }],
    ["in the private scope", { ...local, visibility: ["private", "desk"] }],
    ["from another machine", { ...remote, visibility: ["team"] }],
    ["of one owner", { ...local, agentScope: "ada" }],
    ["of one project", { ...local, scope: { project: "north" } }],
  ] as const) {
    test(`equals the pages the filter of a search admits, ${name}`, async () => {
      const next = seeded(name.length);
      for (let i = 0; i < 70; i++) {
        const fields = FIELDS.filter(() => next(3) > 0).map((of) => of[next(of.length)]!);
        if (next(4) === 0) fields.push(`agent: ${next(2) === 0 ? "ada" : "bob"}`);
        if (next(4) === 0) fields.push(`project: ${next(2) === 0 ? "north" : "south"}`);
        note(`n${i}`, fields);
      }
      await indexVault(config);

      const counts = await everything(scope);
      expect(Object.keys(counts).length).toBeGreaterThan(5);
      const listed = Object.entries(counts).flatMap(([key, values]) =>
        Object.entries(values).map(([value, count]) => ({ key, value, count })),
      );
      const found = [];
      for (const { key, value } of listed) {
        found.push({ key, value, count: (await admitted(key, value, scope)).length });
      }
      expect(listed).toEqual(found);
      // A value the listing does not name admits nothing.
      for (const [key, value] of [
        ["status", "gone"],
        ["nested", "value"],
      ] as const) {
        expect(counts[key]?.[value]).toBeUndefined();
        expect(await admitted(key, value, scope)).toEqual([]);
      }
    }, 120_000);
  }

  test("two states are counted, and a smallest count leaves the counts alone", async () => {
    for (const i of [1, 2, 3]) note(`d${i}`, ["status: done"]);
    for (const i of [1, 2]) note(`o${i}`, ["status: open"]);
    await indexVault(config);

    const all = await listProperties(config, { ...local, key: "status" });
    expect(all.properties).toEqual([
      {
        key: "status",
        pages: 5,
        types: ["string"],
        values: [
          { value: "done", count: 3 },
          { value: "open", count: 2 },
        ],
        moreValues: 0,
      },
    ]);
    expect(await admitted("status", "done")).toEqual(["d1.md", "d2.md", "d3.md"]);
    expect(await admitted("status", "open")).toEqual(["o1.md", "o2.md"]);

    const often = await listProperties(config, { ...local, minCount: 3 });
    expect(often.properties).toMatchObject([
      { key: "status", pages: 5, values: [{ value: "done", count: 3 }], moreValues: 1 },
    ]);
  });

  test("a withheld page changes the count, and the answer is that of a vault without it", async () => {
    note("d1", ["status: done"]);
    note("d2", ["status: done"]);
    note("d3", ["status: done", "visibility: private", "only: here"]);
    await indexVault(config);
    const withheld = {
      local: await listProperties(config, local),
      remote: await listProperties(config, { ...remote }),
    };
    expect(withheld.local.properties).toMatchObject([
      { key: "status", pages: 2, values: [{ value: "done", count: 2 }], moreValues: 0 },
    ]);
    rmSync(join(vault, "d3.md"));
    await indexVault(config);
    expect({
      local: await listProperties(config, local),
      remote: await listProperties(config, { ...remote }),
    }).toEqual(withheld);
  });

  test("follows an edit and leaves out a note that is gone, before the index is refreshed", async () => {
    note("a", ["status: open", "type: note"]);
    note("b", ["status: open", "type: note"]);
    note("c", ["status: open", "type: note"]);
    await indexVault(config);
    note("a", ["status: done", "type: memo"]);
    rmSync(join(vault, "b.md"));

    expect(await everything(local)).toEqual({
      status: { done: 1, open: 1 },
      type: { note: 2 },
    });
    expect(await admitted("status", "done")).toEqual(["a.md"]);
    // The filter asks the index for the type, so the count does.
    expect(await admitted("type", "memo")).toEqual([]);
    expect(await admitted("type", "note")).toContain("a.md");
  });

  test("a value in a private region is not told to another machine", async () => {
    note("a", [
      "status: done",
      "salary: <private>5</private>",
      "tags: [red, <private>blue</private>]",
    ]);
    note("b", [
      "status: done",
      "<private>",
      "type: note",
      "hidden_plan: x",
      "</private>",
      "tags: [red]",
    ]);
    note("c", ["status: done", "<private>", "never: closed"]);
    await indexVault(config);
    // The region of the last note is never closed, so its whole frontmatter is kept back.
    expect(await everything({ ...remote })).toEqual({ status: { done: 2 }, tags: { red: 2 } });
    expect(Object.keys(await everything(local))).toContain("hidden_plan");
  });

  test("the checkout a handoff records is told on this machine only", async () => {
    const recorded = [
      "workspace_repository: app-one@1a2b3c4d",
      "workspace_branch: 0123456789ab",
      "workspace_commit: abc1234",
      "workspace_device: dev-1",
    ];
    note("open", ["project: app-one", ...recorded]);
    note("closed", ["project: app-one", ...recorded, "salary: <private>5</private>"]);
    await indexVault(config);
    expect(await everything({ ...remote })).toEqual({ project: { "app-one": 2 } });
    const key = "workspace_device";
    expect((await listProperties(config, { ...remote, key })).properties).toEqual([]);
    expect(await everything(local)).toMatchObject({
      workspace_repository: { "app-one@1a2b3c4d": 2 },
      workspace_branch: { "0123456789ab": 2 },
      workspace_commit: { abc1234: 2 },
      workspace_device: { "dev-1": 2 },
    });
  });

  test("what the index took from a private region is not told either, whatever the page says now", async () => {
    const hidden = ["<private>", "type: merger", "visibility: board", "pinned: true", "</private>"];
    for (const name of ["a", "b", "c"]) note(name, ["status: done", ...hidden]);
    await indexVault(config);
    note("a", ["status: done"]);
    note("b", ["status: done", "type: note", "visibility: [team]", "pinned: false"]);
    expect(await everything({ ...remote, visibility: ["board", "team"] })).toEqual({
      status: { done: 3 },
      pinned: { false: 1 },
    });
    expect((await everything({ ...local, visibility: ["board", "team"] }))["type"]).toEqual({
      merger: 3,
    });
  });

  test("a type is told only of a field the note still has", async () => {
    note("a", ["pinned: true"]);
    await indexVault(config);
    note("a", []);
    const { properties } = await listProperties(config, local);
    expect(properties).toMatchObject([
      { key: "pinned", types: [], values: [{ value: "true", count: 1 }] },
    ]);
  });
});

test("records of the brain store are in neither listing", async () => {
  const fx = makeStoreIndexFixture();
  try {
    const store = fx.open(LOCAL_DEVICE);
    for (const partition of ["shared", "private"] as const) {
      appendRecord(store, {
        partition,
        stream: "events",
        kind: "decision",
        agent: "ada",
        body: { text: "lattice <!-- record -->" },
      });
    }
    fx.writeNote("a.md", "---\nstatus: done\n---\nlattice <!-- note -->\n");
    config = fx.config();
    await indexVault(config);
    expect((await admitted("visibility", "private")).length).toBe(1);
    const wide = { ...local, visibility: ["private"] };
    expect(await everything(wide)).toEqual({ status: { done: 1 } });
    expect((await listComments(config, wide)).comments.map((c) => c.path)).toEqual(["a.md"]);
  } finally {
    fx.cleanup();
  }
});

describe("the listing of the properties", () => {
  test("names the types of a key and its ten most frequent values", async () => {
    for (let i = 0; i < 12; i++) note(`n${i}`, [`mix: v${String(i).padStart(2, "0")}`]);
    note("m1", ["mix: 4"]);
    note("m2", ["mix: true"]);
    note("m3", ["mix: [v05, v07]"]);
    await indexVault(config);
    const { properties, total, nextOffset } = await listProperties(config, local);
    expect({ total, nextOffset }).toEqual({ total: 1, nextOffset: null });
    expect(properties[0]).toMatchObject({
      key: "mix",
      pages: 15,
      types: ["boolean", "list", "number", "string"],
      moreValues: 4,
    });
    expect(properties[0]!.values).toHaveLength(10);
    expect(properties[0]!.values.slice(0, 3)).toEqual([
      { value: "v05", count: 2 },
      { value: "v07", count: 2 },
      { value: "4", count: 1 },
    ]);
  });

  test("goes page by page over keys and over the values of one key", async () => {
    for (let i = 0; i < 7; i++) note(`n${i}`, [`k${i}: x`, `all: v${i}`]);
    await indexVault(config);
    const keys: string[] = [];
    const values: string[] = [];
    for (let offset: number | null = 0; offset !== null;) {
      const part = await listProperties(config, { ...local, offset, limit: 3 });
      expect(part.total).toBe(8);
      keys.push(...part.properties.map((p) => p.key));
      offset = part.nextOffset;
    }
    for (let offset: number | null = 0; offset !== null;) {
      const part = await listProperties(config, { ...local, key: "all", offset, limit: 3 });
      expect({ total: part.total, pages: part.properties[0]!.pages }).toEqual({
        total: 7,
        pages: 7,
      });
      const shown = part.properties[0]!.values;
      expect(part.properties[0]!.moreValues).toBe(7 - shown.length);
      values.push(...shown.map((v) => v.value));
      offset = part.nextOffset;
    }
    const once = await listProperties(config, { ...local, key: "all", minCount: 1 });
    expect(once.properties[0]!.values.map((v) => v.value)).toEqual(values);
    expect((await listProperties(config, { ...local, key: "all", minCount: 2 })).total).toBe(0);
    expect(keys).toEqual(["all", "k0", "k1", "k2", "k3", "k4", "k5", "k6"]);
    expect(values).toEqual(["v0", "v1", "v2", "v3", "v4", "v5", "v6"]);
    expect(await listProperties(config, { ...local, key: "none" })).toEqual({
      properties: [],
      total: 0,
      nextOffset: null,
    });
  });

  test("refuses a wrong argument by its name", async () => {
    note("a", ["status: done"]);
    await indexVault(config);
    for (const minCount of [0, -1, 1.5, Number.NaN]) {
      await expect(listProperties(config, { ...local, minCount })).rejects.toThrow(
        "min_count must be a positive whole number",
      );
    }
    await expect(listProperties(config, { ...local, limit: 0 })).rejects.toThrow("limit must be");
    await expect(listComments(config, { ...local, offset: -1 })).rejects.toThrow("offset must be");
  });

  test("ends when its signal says so", async () => {
    note("a", ["status: done"]);
    await indexVault(config);
    await expect(
      listProperties(config, { ...local, signal: AbortSignal.abort(new Error("time is up")) }),
    ).rejects.toThrow("time is up");
  });
});

describe("the listing of the comments", () => {
  const rows = async (
    input: Parameters<typeof listComments>[1],
  ): Promise<Array<[string, number, string]>> =>
    (await listComments(config, input)).comments.map((c) => [c.path, c.line, c.text]);

  test("a mark in two of three notes, the third in a code fence", async () => {
    writeMd(vault, "a.md", "# A\n\ntext <!-- review -->\n");
    writeMd(vault, "b.md", "<!-- review -->\n<!-- other -->\n");
    writeMd(vault, "c.md", "```\n<!-- review -->\n```\n\n<!-- never closed review\n");
    await indexVault(config);
    expect(await rows({ ...local, text: "review" })).toEqual([
      ["a.md", 3, "<!-- review -->"],
      ["b.md", 1, "<!-- review -->"],
    ]);
    expect(await rows({ ...local, text: "Review" })).toEqual([]);
    expect(await rows(local)).toHaveLength(3);
  });

  test("a comment over several lines stands once, two on one line stand twice", async () => {
    writeMd(vault, "a.md", "1\n2\n3\n<!-- opens\n5\n6\n7\n8\ncloses -->\n<!--x--> and <!--y-->\n");
    await indexVault(config);
    expect(await rows(local)).toEqual([
      ["a.md", 4, "<!-- opens\n5\n6\n7\n8\ncloses -->"],
      ["a.md", 10, "<!--x-->"],
      ["a.md", 10, "<!--y-->"],
    ]);
    const first = await listComments(config, { ...local, limit: 2 });
    expect({ total: first.total, nextOffset: first.nextOffset }).toEqual({
      total: 3,
      nextOffset: 2,
    });
    const rest = await listComments(config, { ...local, limit: 2, offset: 2 });
    expect(rest).toMatchObject({ comments: [{ text: "<!--y-->" }], total: 3, nextOffset: null });
  });

  test("a private region stays on this machine, also for the text asked for", async () => {
    const page = [
      "<!-- open mark -->",
      "<private>",
      "<!-- hidden mark -->",
      "</private>",
      "<!-- half mark <private>inner</private> end -->",
    ].join("\n");
    writeMd(vault, "a.md", `${page}\n`);
    await indexVault(config);
    expect(await rows({ ...local, text: "mark" })).toHaveLength(3);
    expect(await rows({ ...remote, text: "mark" })).toEqual([
      ["a.md", 1, "<!-- open mark -->"],
      ["a.md", 5, "<!-- half mark ***PRIVATE*** end -->"],
    ]);
    expect(await rows({ ...remote, text: "inner" })).toEqual([]);
    expect((await listComments(config, { ...remote, text: "hidden" })).total).toBe(0);
  });

  // Tens of milliseconds. A look at every region for every comment takes far longer than the limit.
  test("a page of many comments and many regions is read once", async () => {
    writeMd(vault, "a.md", "<!-- m -->\n");
    await indexVault(config);
    writeMd(vault, "a.md", "<private>x</private>\n<!--a-->\n".repeat(120_000));
    const { total } = await listComments(config, { ...remote, limit: 1 });
    expect(total).toBe(120_000);
  }, 10_000);

  test("a withheld note and a note that is gone are left out", async () => {
    writeMd(vault, "a.md", "<!-- m -->\n");
    writeMd(vault, "b.md", "---\nvisibility: private\n---\n<!-- m -->\n");
    writeMd(vault, "c.md", "<!-- m -->\n");
    await indexVault(config);
    rmSync(join(vault, "c.md"));
    const answer = { comments: [{ path: "a.md", line: 1, text: "<!-- m -->" }], total: 1 };
    expect(await listComments(config, local)).toMatchObject(answer);
    expect(await listComments(config, { ...remote })).toMatchObject(answer);
    expect(await rows({ ...local, visibility: ["private"] })).toHaveLength(2);
  });
});
