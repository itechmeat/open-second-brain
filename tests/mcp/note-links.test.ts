/**
 * `brain_note_links` over a real index: the rows of a note, the chain between
 * two notes, and what a caller who may not read everything is told. The rules
 * of the graph are held by `tests/contract/link-graph-note-links.test.ts`.
 */

import { beforeAll, describe, expect, spyOn, test } from "bun:test";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import { TRANSPORT_REACH, type TransportReach } from "../../src/core/paths/index.ts";
import * as memoryIds from "../../src/core/store/read/memory-ids.ts";
import { pinHome, tempDirs } from "../helpers/temp-dir.ts";
import { makeTwoBrains } from "../helpers/two-brains.ts";
import { callTool, indexAt, request } from "./remote-reader-fixture.ts";

pinHome("o2b-note-links-");
const makeTemp = tempDirs();

const { local, remote } = TRANSPORT_REACH;
const PRIVATE = "---\nvisibility: private\n---\n";

type Notes = Readonly<Record<string, string>>;
interface VaultAt {
  readonly vault: string;
  readonly configPath: string;
}
interface Row {
  readonly path: string;
  readonly directions?: ReadonlyArray<string>;
}
interface Answer {
  readonly path: string;
  readonly links?: ReadonlyArray<Row>;
  readonly total?: number;
  readonly to?: string;
  readonly connected?: boolean;
  readonly hops?: number;
  readonly max_hops?: number;
  readonly chain?: ReadonlyArray<Row>;
}

function writeNotes(at: VaultAt, notes: Notes): void {
  for (const [name, text] of Object.entries(notes)) {
    const file = join(at.vault, name);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, text);
  }
}

/** A vault with these notes and no index yet. */
function unindexed(notes: Notes): VaultAt {
  const root = makeTemp("o2b-note-links-");
  const at = { vault: join(root, "vault"), configPath: join(root, "config.yaml") };
  mkdirSync(at.vault);
  writeFileSync(at.configPath, `vault: ${JSON.stringify(at.vault)}\n`);
  writeNotes(at, notes);
  return at;
}

async function vaultOf(notes: Notes): Promise<VaultAt> {
  const at = unindexed(notes);
  await indexAt(at, false);
  return at;
}

/** What the server answers; a refusal is thrown with its words. */
async function ask(
  at: VaultAt,
  args: Record<string, unknown>,
  reach: TransportReach = local,
): Promise<Answer> {
  const { result, error } = await request(at, reach, "tools/call", {
    name: "brain_note_links",
    arguments: args,
  });
  if (error !== undefined) throw new Error(String(error["message"]));
  const { isError, content } = result as {
    isError?: boolean;
    content: ReadonlyArray<{ text: string }>;
  };
  if (isError === true) throw new Error(content[0]!.text);
  return JSON.parse(content[0]!.text) as Answer;
}

async function refusal(
  at: VaultAt,
  args: Record<string, unknown>,
  reach: TransportReach = local,
): Promise<string> {
  return ask(at, args, reach).then(
    (answer) => `not refused: ${JSON.stringify(answer)}`,
    (error: unknown) => (error as Error).message,
  );
}

const rows = async (at: VaultAt, path: string, reach?: TransportReach): Promise<unknown> =>
  (await ask(at, { path }, reach)).links;
const row = (path: string, ...directions: string[]): Row => ({ path, directions });

describe("the notes linked to a note", () => {
  const MANY = Array.from({ length: 60 }, (_, n) => `many/n${String(n).padStart(2, "0")}`);
  let at: VaultAt;
  beforeAll(async () => {
    at = await vaultOf({
      "alpha.md": "[[beta]] and [[alpha]]\n",
      "beta.md": "Beta.\n",
      "gamma.md": "[[delta]]\n",
      "delta.md": "[[alpha]] and [gamma](gamma.md)\n",
      "lonely.md": "Nothing.\n",
      "hub.md": `${MANY.map((name) => `[[${name}]]`).join(" ")}\n`,
      ...Object.fromEntries(MANY.map((name) => [`${name}.md`, "One of many.\n"])),
      "a/plan.md": "A.\n",
      "b/plan.md": "B.\n",
      "deep/only here.md": "Deep.\n",
    });
  });

  test("have a row each with their directions, sorted, and no row for the note itself", async () => {
    expect(await ask(at, { path: "alpha.md" })).toEqual({
      path: "alpha.md",
      links: [row("beta.md", "outgoing"), row("delta.md", "incoming")],
      total: 2,
    });
  });

  test("count once when both link to each other", async () => {
    expect(await ask(at, { path: "gamma" })).toEqual({
      path: "gamma.md",
      links: [row("delta.md", "outgoing", "incoming")],
      total: 1,
    });
  });

  test("are none for a note without links", async () => {
    expect(await ask(at, { path: "lonely" })).toEqual({ path: "lonely.md", links: [], total: 0 });
  });

  test("are cut at the limit, and counted whole", async () => {
    const cut = await ask(at, { path: "hub" });
    expect(cut.links).toEqual(MANY.slice(0, 50).map((name) => row(`${name}.md`, "outgoing")));
    expect(cut.total).toBe(60);
    expect((await ask(at, { path: "hub", limit: 200 })).links).toHaveLength(60);
    const one = await ask(at, { path: "hub", limit: 1 });
    expect(one.links).toHaveLength(1);
    expect(one.total).toBe(60);
    for (const limit of [0, 201, 1.5, "5"]) {
      expect(await refusal(at, { path: "hub", limit })).toContain("limit");
    }
  });

  test("are asked for by path, with or without the ending, or by the name one note has", async () => {
    for (const path of ["deep/only here.md", "deep/only here", "only here", "only here.md"]) {
      expect((await ask(at, { path })).path).toBe("deep/only here.md");
    }
    const several = await refusal(at, { path: "plan" });
    expect(several).toContain("'plan' names more than one note");
    expect(several).toContain("path");
    expect(several).not.toContain("a/plan");
    expect(await refusal(at, { path: "alpha", to: "plan.md" })).toContain(
      "'plan.md' names more than one note",
    );
    for (const nowhere of ["nowhere", "../alpha.md", "deep"]) {
      expect(await refusal(at, { path: nowhere })).toContain(`no note '${nowhere}'`);
      expect(await refusal(at, { path: "alpha", to: nowhere })).toContain(`no note '${nowhere}'`);
    }
    expect(await refusal(at, {})).toContain("path");
  });
});

test("a note is found by a name in either form of its letters, however its file is named", async () => {
  const folder = "R\u00e9sum\u00e9s";
  const [composed, apart] = [`${folder}/Caf\u00e9.md`, `${folder}/Th\u00e9.md`];
  const at = await vaultOf({
    [composed]: "[[Th\u00e9]]\n",
    // As a Mac may write it: the name on the disk is not the one in the index.
    [`${folder}/The\u0301.md`]: "Tea.\n",
    // The folder a second time, where the file system keeps the two names apart.
    [`${folder.normalize("NFD")}/Menu.md`]: "Menu.\n",
  });
  expect(await rows(at, `${folder}/Menu.md`)).toEqual([]);
  for (const path of [composed, composed.normalize("NFD"), "Cafe\u0301"]) {
    expect(await ask(at, { path })).toEqual({
      path: composed,
      links: [row(apart, "outgoing")],
      total: 1,
    });
  }
  expect((await ask(at, { path: composed, to: apart.normalize("NFD") })).hops).toBe(1);
  rmSync(join(at.vault, folder, "The\u0301.md"));
  expect(await rows(at, composed)).toEqual([]);
});

test("the pages of the brain store are built once for a call, however many notes it reads", async () => {
  const brains = makeTwoBrains();
  // Asked before each build whether the machine reads the store.
  const built = spyOn(memoryIds, "memoryFromStore");
  try {
    const names = Array.from({ length: 12 }, (_, n) => `n${n}`);
    writeNotes(brains.given, {
      "one.md": "One.\n",
      "from one.md": "[[one]]\n",
      "many.md": "Many.\n",
      ...Object.fromEntries(names.map((name) => [`${name}.md`, "[[many]]\n"])),
    });
    await indexAt(brains.given, false);
    const builds = async (path: string, total: number): Promise<number> => {
      built.mockClear();
      expect((await ask(brains.given, { path }, remote)).total).toBe(total);
      return built.mock.calls.length;
    };
    const few = await builds("one", 1);
    expect(few).toBeGreaterThan(0);
    expect(await builds("many", names.length)).toBe(few);
  } finally {
    built.mockRestore();
    brains.cleanup();
  }
});

test("without an index the refusal names the command that builds one", async () => {
  const at = unindexed({ "alpha.md": "[[beta]]\n" });
  for (const reach of [local, remote]) {
    expect(await refusal(at, { path: "alpha" }, reach)).toEndWith(
      "search index not initialised. Run: o2b search index",
    );
  }
});

describe("the chain between two notes", () => {
  let at: VaultAt;
  beforeAll(async () => {
    const line = Array.from({ length: 8 }, (_, n) => [`line/${n}.md`, `[[line/${n + 1}]]\n`]);
    at = await vaultOf({
      "alpha.md": "[[beta]]\n",
      "beta.md": "Beta.\n",
      "gamma.md": "[[beta]]\n",
      "left.md": "[[way b]] [[way a]]\n",
      "way a.md": "[[right]]\n",
      "way b.md": "[[right]]\n",
      "right.md": "Right.\n",
      ...Object.fromEntries(line),
    });
  });

  test("names each step with its direction", async () => {
    expect(await ask(at, { path: "alpha", to: "gamma" })).toEqual({
      path: "alpha.md",
      to: "gamma.md",
      connected: true,
      hops: 2,
      chain: [{ path: "alpha.md" }, row("beta.md", "outgoing"), row("gamma.md", "incoming")],
    });
  });

  test("is the first in the order of the paths among equals", async () => {
    const { chain } = await ask(at, { path: "left", to: "right" });
    expect(chain!.map(({ path }) => path)).toEqual(["left.md", "way a.md", "right.md"]);
  });

  test("has at most six steps", async () => {
    expect((await ask(at, { path: "line/0", to: "line/6" })).hops).toBe(6);
    expect(await ask(at, { path: "line/0", to: "line/7" })).toEqual({
      path: "line/0.md",
      to: "line/7.md",
      connected: false,
      max_hops: 6,
    });
  });

  test("holds one note and no step for the same note twice", async () => {
    expect(await ask(at, { path: "alpha", to: "alpha.md" })).toEqual({
      path: "alpha.md",
      to: "alpha.md",
      connected: true,
      hops: 0,
      chain: [{ path: "alpha.md" }],
    });
  });
});

describe("what the caller may not read is not there", () => {
  const OPEN: Notes = {
    "alpha.md": "[[beta]] and [[Plan]]\n",
    "beta.md": "Beta.\n",
    "omega.md": "Omega.\n",
    "a/Plan.md": "A plan.\n",
    "far.md": "[[beta]]\n",
    "way.md": "[[far]] [[omega]]\n",
    "isle.md": "Isle.\n",
  };
  const HIDDEN: Notes = {
    "bridge.md": `${PRIVATE}[[alpha]] [[omega]] [[isle]]\n`,
    "b/Plan.md": `${PRIVATE}Another plan.\n`,
  };
  let at: VaultAt;
  let bare: VaultAt;
  beforeAll(async () => {
    at = await vaultOf({ ...OPEN, ...HIDDEN });
    bare = await vaultOf(OPEN);
  });

  test("every remote answer is that of a vault without the hidden notes, byte for byte", async () => {
    const questions: ReadonlyArray<Record<string, unknown>> = [
      ...["alpha", "isle", "Plan", "bridge", "bridge.md", "b/Plan.md"].map((path) => ({ path })),
      ...["bridge", "b/Plan", "isle", "omega", "Plan"].map((to) => ({ path: "alpha", to })),
    ];
    const answers = new Set<string>();
    for (const args of questions) {
      const told = await callTool(at, remote, "brain_note_links", args);
      expect(told, JSON.stringify(args)).toBe(
        await callTool(bare, remote, "brain_note_links", args),
      );
      answers.add(told);
    }
    expect(answers.size).toBeGreaterThan(questions.length / 2);
  });

  test("a hidden note takes no name, no row and no chain from a remote caller", async () => {
    expect(await rows(at, "alpha")).toEqual([
      row("beta.md", "outgoing"),
      row("bridge.md", "incoming"),
    ]);
    expect(await rows(at, "alpha", remote)).toEqual([
      row("a/Plan.md", "outgoing"),
      row("beta.md", "outgoing"),
    ]);
    const hops = async (to: string, reach: TransportReach): Promise<unknown> =>
      (await ask(at, { path: "alpha", to }, reach)).hops;
    expect(await hops("omega", local)).toBe(2);
    expect(await hops("omega", remote)).toBe(4);
    expect(await hops("isle", local)).toBe(2);
    expect(await hops("isle", remote)).toBeUndefined();
  });

  test("a hidden note is refused in the words for one that is nowhere", async () => {
    for (const [args, key] of [
      [{}, "path"],
      [{ path: "alpha" }, "to"],
    ] as const) {
      const hidden = await refusal(at, { ...args, [key]: "bridge" }, remote);
      const absent = await refusal(at, { ...args, [key]: "nowhere" }, remote);
      expect(absent).toContain("no note 'nowhere'");
      expect(hidden.replaceAll("bridge", "nowhere")).toBe(absent);
    }
  });

  test("a note of another owner is not there while the owner gate is on", async () => {
    const gated = await vaultOf({
      "alpha.md": "[[beta]] [[theirs]]\n",
      "beta.md": "Beta.\n",
      "theirs.md": "---\nowner: somebody-else\n---\n[[beta]]\n",
      "Brain/_brain.yaml": "schema_version: 1\nintegrity:\n  owner_scope_delivery: fail\n",
    });
    expect(await rows(gated, "alpha")).toEqual([row("beta.md", "outgoing")]);
    expect(await refusal(gated, { path: "theirs" })).toContain("no note 'theirs'");
  });
});

describe("what is no longer in the vault", () => {
  test("a deleted note is in no row and no chain, and a removed link is not told remotely", async () => {
    const at = await vaultOf({
      "alpha.md": "[[gone]] [[beta]]\n",
      "gone.md": "[[beta]] [[omega]]\n",
      "beta.md": "Beta.\n",
      "omega.md": "Omega.\n",
    });
    rmSync(join(at.vault, "gone.md"));
    for (const reach of [local, remote]) {
      expect(await rows(at, "alpha", reach)).toEqual([row("beta.md", "outgoing")]);
      expect((await ask(at, { path: "alpha", to: "omega" }, reach)).connected).toBe(false);
      expect(await refusal(at, { path: "gone" }, reach)).toContain("no note 'gone'");
    }
    writeNotes(at, { "alpha.md": "The link was taken out.\n" });
    expect(await rows(at, "alpha")).toEqual([row("beta.md", "outgoing")]);
    expect(await rows(at, "alpha", remote)).toEqual([]);
  });
});

describe("a link in private text is private", () => {
  let at: VaultAt;
  beforeAll(async () => {
    at = await vaultOf({
      "gamma.md": "Open text. <private>[[echo]]</private>\n",
      "echo.md": "Echo.\n",
      "both.md": "[[echo]] and <private>[[echo]]</private>\n",
      "one way.md": "[[other way]]\n",
      "other way.md": "Text. <private>\n[[one way]]\n</private>\n",
      "plain.md": "[echo](echo.md) <private>[both](both.md)</private>\n",
      "called.md": "---\naliases: [open name]\n---\nCalled.\n",
      "hushed.md": "---\n<private>\naliases: [hush name]\n</private>\n---\nHushed.\n",
      "hush caller.md": "[[hush name]]\n",
      "open caller.md": "[[open name]]\n",
    });
  });

  test("one that stands only in a private region is no row and no step", async () => {
    expect(await rows(at, "gamma")).toEqual([row("echo.md", "outgoing")]);
    expect(await rows(at, "gamma", remote)).toEqual([]);
    const chain = { path: "gamma", to: "both" };
    expect((await ask(at, chain)).hops).toBe(2);
    expect((await ask(at, chain, remote)).connected).toBe(false);
  });

  test("one that stands in open text as well is a row", async () => {
    expect(await rows(at, "both", remote)).toEqual([row("echo.md", "outgoing")]);
  });

  test("a Markdown link is judged like one in double brackets", async () => {
    const [both, echo] = [row("both.md", "outgoing"), row("echo.md", "outgoing")];
    expect(await rows(at, "plain")).toEqual([both, echo]);
    expect(await rows(at, "plain", remote)).toEqual([echo]);
  });

  test("the open direction of two is shown alone, in a row and in a step", async () => {
    const whole = row("other way.md", "outgoing", "incoming");
    const open = row("other way.md", "outgoing");
    expect(await rows(at, "one way")).toEqual([whole]);
    expect(await rows(at, "one way", remote)).toEqual([open]);
    const chain = { path: "one way", to: "other way" };
    expect((await ask(at, chain)).chain).toEqual([{ path: "one way.md" }, whole]);
    expect((await ask(at, chain, remote)).chain).toEqual([{ path: "one way.md" }, open]);
  });

  test("an alias in a private part of the front matter means nothing to a remote caller", async () => {
    expect(await rows(at, "open caller", remote)).toEqual([row("called.md", "outgoing")]);
    expect(await rows(at, "hush caller")).toEqual([row("hushed.md", "outgoing")]);
    expect(await rows(at, "hush caller", remote)).toEqual([]);
  });
});
