/**
 * The projects a rule is compared with (change lighter-faster-context,
 * design D13), read from real stores: the board's project records and the
 * scopes of topics make a project known, a rule's own label never does, and
 * a record that cannot be read in one of the three streams takes every
 * certainty away. Then what the choice makes of the texts of the digests.
 */
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { chmodSync, rmSync } from "node:fs";
import { join } from "node:path";

import { STORE_LINE_CAP_BYTES } from "../../../src/core/store-engine/index.ts";
import { openRules, type RuleReader } from "../../../src/core/rules/index.ts";
import { appendRecord } from "../../../src/core/store/appender.ts";
import { blobPath } from "../../../src/core/store/store-paths.ts";
import { STORE_ROOT_ENV } from "../../../src/core/store/constants.ts";
import { withPrivateWithheld } from "../../../src/core/store/caller-reach.ts";
import {
  partitionDir,
  type StorePartition,
  type StoreStream,
} from "../../../src/core/store-engine/index.ts";
import { newUlid } from "../../../src/core/store/ulid.ts";
import { CHMOD_CANNOT_DENY } from "../../helpers/platform.ts";
import { makeTempStore, type TempStore } from "../store/fixtures/temp-store.ts";

const { chooseDigestRules, readProjectTable, rulesIn } = await openRules().groups("choice");

let tmp: TempStore;
let savedRoot: string | undefined;
beforeEach(() => {
  tmp = makeTempStore("o2b-rule-table-");
  savedRoot = process.env[STORE_ROOT_ENV];
  process.env[STORE_ROOT_ENV] = tmp.root;
});
afterEach(() => {
  if (savedRoot === undefined) delete process.env[STORE_ROOT_ENV];
  else process.env[STORE_ROOT_ENV] = savedRoot;
  tmp.cleanup();
});

interface Write {
  readonly partition?: StorePartition;
  readonly device?: string;
  /** Larger than a line may be, so its body goes to a blob. */
  readonly spilled?: boolean;
}

function put(stream: StoreStream, kind: string, body: Record<string, unknown>, how: Write = {}) {
  return appendRecord(tmp.open(how.device ?? "dev-a"), {
    partition: how.partition ?? "shared",
    stream,
    kind,
    agent: "t",
    ...(stream === "topics" ? { topic: newUlid() } : {}),
    body: { ...body, ...(how.spilled === true ? { note: "x".repeat(STORE_LINE_CAP_BYTES) } : {}) },
  });
}
const board = (key: string, name: string, how?: Write) =>
  put(
    "pulse",
    "pulse-project",
    { key, id: `id-${key}`, name, origin: "repository", letters: "ab" },
    how,
  );
const topic = (scope: string, how?: Write) =>
  put("topics", "topic-create", { authority: "agent", title: "T", scope }, how);
const rule = (preference: string, about: Record<string, unknown>, how?: Write) =>
  put("events", "rule-subject", { authority: "agent", preference, ...about }, how);

/** The owner joins the group of an older version to a project, or puts it outside of all. */
const adopt = (key: string, project: string | null, how?: Write) =>
  put(
    "pulse",
    "pulse-adopt",
    {
      old_key: key,
      ...(project === null ? { outside: true } : { project_id: `id-${project}` }),
      authority: "human",
    },
    how,
  );

/** The owner names a project on the board. */
const display = (key: string, name: string, how?: Write) =>
  put(
    "settings",
    "setting-entry",
    { authority: "human", key: "pulse.project_names", entry: `${key} ${name}`, present: true },
    how,
  );

const table = () => {
  const { projects, complete } = readProjectTable(tmp.open("dev-a"));
  return {
    complete,
    projects: [...projects.values()].map((names) => [...names].toSorted()).toSorted(),
  };
};

describe("the projects a store knows", () => {
  test("come from the board and from the scopes of topics, one group for each key", () => {
    board("alpha", "Shop");
    // Another machine met the project under another name.
    board("alpha", "Alpha Store", { device: "dev-b" });
    topic("project:Alpha");
    topic("project:beta", { partition: "private" });
    topic("personal");
    expect(table()).toEqual({
      complete: true,
      projects: [["alpha", "alpha-store", "shop"], ["beta"]],
    });
  });

  test("go by the display name the owner set on the board as well", () => {
    board("alpha", "Alpha Store");
    display("alpha", "Shop");
    display("beta", "Till");
    expect(table()).toEqual({
      complete: true,
      projects: [
        ["alpha", "alpha-store", "shop"],
        ["beta", "till"],
      ],
    });
  });

  test("count a group the owner joined to a project as that project, by its first joining", () => {
    // 2.2.0 went by the folder, later versions go by the remote.
    topic("project:my-folder");
    board("shop", "Shop", { device: "dev-z" });
    board("beta", "Beta");
    adopt("my-folder", "shop", { device: "dev-m" });
    adopt("my-folder", "beta");
    expect(table().projects).toEqual([["beta"], ["my-folder", "shop"]]);
  });

  test("keep a group apart that was put outside, joined to nothing known, or has a project of its own", () => {
    for (const key of ["left", "lost", "own"]) topic(`project:${key}`);
    board("shop", "Shop");
    board("own", "Own");
    adopt("left", null);
    adopt("left", "shop");
    adopt("lost", "nobody");
    adopt("own", "shop");
    expect(table().projects).toEqual([["left"], ["lost"], ["own"], ["own", "shop"]]);
  });

  test("a rule's own label makes none known", () => {
    rule("pref-a", { about: "project", project: "ghost" });
    expect(table()).toEqual({ complete: true, projects: [] });
  });

  test("a caller below local reach is not told of a private one", () => {
    board("alpha", "Alpha");
    topic("project:beta", { partition: "private" });
    expect(withPrivateWithheld(true, table).projects).toEqual([["alpha"]]);
  });
});

/** What each stream holds for the choice, written so that its body lies in a blob on demand. */
const STREAMS: ReadonlyArray<[string, (how: Write) => ReturnType<typeof put>]> = [
  ["events", (how) => rule("pref-x", { about: "environment" }, how)],
  ["pulse", (how) => board("beta", "Beta", how)],
  ["topics", (how) => topic("project:beta", how)],
  ["settings", (how) => display("beta", "Beta", how)],
];

describe("a read that is not complete", () => {
  beforeEach(() => {
    rule("pref-a", { about: "project", project: "alpha" });
    board("alpha", "Alpha");
    topic("project:alpha");
  });

  test("is not one whose bodies lie outside the lines and are there", () => {
    for (const [, write] of STREAMS) write({ spilled: true, device: "dev-b" });
    expect(table().complete).toBe(true);
  });

  test.each(STREAMS)("a missing body among the %s", (_stream, write) => {
    const { record } = write({ spilled: true, device: "dev-b" });
    rmSync(blobPath(partitionDir(tmp.root, "shared"), record.sum));
    expect(table().complete).toBe(false);
  });

  test.skipIf(CHMOD_CANNOT_DENY).each(STREAMS)("an unreadable file of the %s", (_stream, write) => {
    const { path } = write({ device: "dev-b" });
    chmodSync(path, 0o000);
    try {
      expect(table().complete).toBe(false);
    } finally {
      chmodSync(path, 0o600);
    }
  });
});

describe("the texts of the digests", () => {
  const ACTIVE = [
    "# Active Brain Preferences",
    "",
    "## Confirmed (4)",
    "",
    "- `pref-own` (scope: a) — Own.",
    "- `pref-other` (scope: a) — Other.",
    "  It goes on here.",
    "- `pref-tone` (scope: a) — Tone.",
    "- `pref-none` (scope: a) — None.",
    "",
    "## Most-applied (30d) (2)",
    "",
    "- `pref-other` (applied_in_window: 3)",
    "- `pref-none` (applied_in_window: 2)",
    "",
    "## Quarantine (1)",
    "",
    "_Probationary rules._",
    "",
    "- `pref-other-too` (applied: 0) — Other too.",
    "",
    "## Recently retired (last 2)",
    "",
    "- `ret-other` — superseded on 2026-12-11",
    "- `ret-gone` — superseded on 2026-12-11",
    "",
  ].join("\n");
  const LESSONS = "# Lessons\n\n## Preferred (1)\n\n- `pref-other` (score: +1) — Other.\n";
  const choose = (reader: Partial<RuleReader> = {}) =>
    chooseDigestRules([ACTIVE, LESSONS], { project: "alpha", receiver: "main", ...reader });

  beforeEach(() => {
    board("alpha", "Shop");
    board("beta", "Beta");
    rule("pref-own", { about: "project", project: "Shop" });
    // A retired rule keeps the subject it had, under the id it had.
    for (const id of ["pref-other", "pref-other-too"]) {
      rule(id, { about: "project", project: "beta" });
    }
    rule("pref-tone", { about: "person", facet: "tone" });
  });

  test("lose a rule wherever it stands, count what is left and drop what is empty", () => {
    const chosen = choose();
    expect(chosen).toMatchObject({ otherProject: 3, role: 0 });
    expect(chosen.bodies).toEqual([
      [
        "# Active Brain Preferences",
        "",
        "## Confirmed (3)",
        "",
        "- `pref-own` (scope: a) — Own.",
        "- `pref-tone` (scope: a) — Tone.",
        "- `pref-none` (scope: a) — None.",
        "",
        "## Most-applied (30d) (1)",
        "",
        "- `pref-none` (applied_in_window: 2)",
        "",
        "## Recently retired (last 1)",
        "",
        "- `ret-gone` — superseded on 2026-12-11",
        "",
      ].join("\n"),
      "",
    ]);
  });

  /** A rule whose text has paragraphs, a heading that ends in a number and a list. */
  const LONG = (id: string) => [
    `- \`${id}\` (confidence: low) — First of ${id}.`,
    "",
    `Second of ${id}.`,
    "",
    `## Steps of ${id} (2)`,
    "",
    `- \`lint\` - of ${id}`,
    `- \`npm test\` - of ${id}`,
  ];

  test("lose the whole text of a rule, however many paragraphs it has, and keep all of another", () => {
    const active = (count: number, ...rules: string[]) =>
      [
        "# Active Brain Preferences",
        "",
        `## Confirmed (${count})`,
        "",
        ...rules,
        "",
        "## Recently retired (last 1)",
        "",
        "- `ret-gone` — superseded on 2026-12-11",
        "",
      ].join("\n");
    const lessons = `# Lessons\n\n## Avoid (2)\n\n${LONG("pref-other").join("\n")}\n- \`de-1\` (score: -1) — A way.\n`;
    for (const order of [
      ["pref-other", "pref-own"],
      ["pref-own", "pref-other"],
      ["pref-other", "pref-own", "pref-other-too"],
    ]) {
      const chosen = chooseDigestRules([active(order.length, ...order.flatMap(LONG)), lessons], {
        project: "alpha",
        receiver: "main",
      });
      expect(chosen.bodies).toEqual([
        active(1, ...LONG("pref-own")),
        "# Lessons\n\n## Avoid (1)\n\n- `de-1` (score: -1) — A way.\n",
      ]);
    }
  });

  test("a rule filed under the display name set on the board is left out elsewhere", () => {
    rule("pref-other", { about: "project", project: "Till" });
    display("beta", "Till");
    const texts = choose();
    expect(texts.otherProject).toBe(3);
    expect(rulesIn(...texts.bodies)).not.toContain("pref-other");
    expect(rulesIn(...choose({ project: "beta" }).bodies)).toContain("pref-other");
  });

  test("a rule under the older name of the session's project stays, and is left out elsewhere", () => {
    topic("project:my-folder");
    adopt("my-folder", "alpha");
    rule("pref-own", { about: "project", project: "my-folder" });
    expect(rulesIn(...choose().bodies)).toContain("pref-own");
    expect(rulesIn(...choose({ project: "my-folder" }).bodies)).toContain("pref-own");
    expect(rulesIn(...choose({ project: "beta" }).bodies)).not.toContain("pref-own");
  });

  test("a display name that is the key of another project makes no session one of it", () => {
    display("alpha", "Beta");
    rule("pref-own", { about: "project", project: "alpha" });
    expect(rulesIn(...choose({ project: "beta" }).bodies)).not.toContain("pref-own");
    expect(rulesIn(...choose({ project: "alpha" }).bodies)).toContain("pref-own");
    // Filed under the name of both, it is about either.
    for (const project of ["alpha", "beta"]) {
      expect(rulesIn(...choose({ project }).bodies)).toContain("pref-other");
    }
  });

  test("a display name that is another project's recorded name too decides nothing", () => {
    board("gamma", "Ledger");
    display("alpha", "Ledger");
    rule("pref-none", { about: "project", project: "Ledger" });
    for (const project of ["alpha", "gamma", "beta", null]) {
      expect(rulesIn(...choose({ project }).bodies)).toContain("pref-none");
    }
  });

  test("a subagent and a child lose the rules of the owner's own session too", () => {
    for (const receiver of ["subagent", "child"] as const) {
      const { bodies, otherProject, role } = choose({ receiver });
      expect({ otherProject, role }).toEqual({ otherProject: 3, role: 1 });
      expect(rulesIn(...bodies)).toEqual(["pref-own", "pref-none", "ret-gone"]);
    }
  });

  test("a private subject leaves nothing out for a caller below local reach", () => {
    rule("pref-none", { about: "project", project: "beta" }, { partition: "private" });
    expect(rulesIn(...choose().bodies)).not.toContain("pref-none");
    const remote = withPrivateWithheld(true, choose);
    expect(rulesIn(...remote.bodies)).toContain("pref-none");
    expect(rulesIn(...remote.bodies)).not.toContain("pref-other");
  });

  test("nothing changes when nothing is left out, or no store or not all of it can be read", () => {
    const whole = { bodies: [ACTIVE, LESSONS], otherProject: 0, role: 0 };
    expect(choose({ project: undefined })).toEqual(whole);
    const { record } = topic("project:gamma", { spilled: true, device: "dev-b" });
    rmSync(blobPath(partitionDir(tmp.root, "shared"), record.sum));
    expect(choose()).toEqual(whole);
    process.env[STORE_ROOT_ENV] = join(tmp.parent, "none");
    expect(choose()).toEqual(whole);
  });
});
