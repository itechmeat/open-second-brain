/**
 * What this machine makes from a file beside a private `SKILL.md`, which
 * carries no mark of its own, is as private as what it makes from a marked
 * page; and a link to such a file is judged as the file. Asked of a brain kept
 * as files and of one in the store.
 */

import { afterEach, beforeEach, describe, expect, setDefaultTimeout, test } from "bun:test";
import { mkdirSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import { openPortability } from "../../src/core/brain/portability/index.ts";
import { TRANSPORT_REACH, type TransportReach } from "../../src/core/paths/index.ts";
import {
  isPathReadableAtReach,
  sendableVisibility,
} from "../../src/core/sources/provenance/reach-read.ts";
import { isPrivatePageFile } from "../../src/core/store/private-page.ts";
import { parseLanePage } from "../../src/core/store/lane-pages.ts";
import { openUpkeep } from "../../src/core/upkeep/index.ts";
import { insideWithheldSkill } from "../../src/core/vault.ts";
import { CLI_SPAWN_BUDGET_MS } from "../helpers/cli-timeout.ts";
import { runCli } from "../helpers/run-cli.ts";
import { pinHome, tempDirs } from "../helpers/temp-dir.ts";
import { type Args, callTool, open, secret, skillBrain } from "./private-skills-fixture.ts";
import { indexAt } from "./remote-reader-fixture.ts";

setDefaultTimeout(CLI_SPAWN_BUDGET_MS);
pinHome("o2b-skill-made-home-");
const mkTemp = tempDirs();
const { local, remote } = TRANSPORT_REACH;

/** A skill kept among the notes: both kinds of brain scan and export those. */
const SKILL = "notes/clinic-lyon";
const PAGE = `${SKILL}/guide.md`;
const SAID = "Book surgery on Monday";
const GUIDE = `---
tags: [quartz]
---
# Guide

${SAID} for the plan.

@osb feedback positive topic=quartz principle="${SAID}"
@osb skill name=steps description="${SAID}" triggers=[steps] body="${SAID}"
`;

describe.each(["files", "store"] as const)("a brain kept as %s", (mode) => {
  let vault: string;
  let configPath: string;
  let cleanup: (() => void) | undefined;

  beforeEach(() => {
    ({ vault, configPath, cleanup } = skillBrain(mode, mkTemp));
  });
  afterEach(() => {
    cleanup?.();
    cleanup = undefined;
  });

  const put = (rel: string, text: string): void => {
    mkdirSync(dirname(join(vault, rel)), { recursive: true });
    writeFileSync(join(vault, rel), text);
  };
  const call = (reach: TransportReach, name: string, args: Args = {}): Promise<string> =>
    callTool({ vault, configPath }, reach, name, args);
  const done = async (name: string, args: Args): Promise<Record<string, unknown>> => {
    const { result } = JSON.parse(await call(local, name, args));
    expect(result?.isError, JSON.stringify(result)).toBe(false);
    return result.structuredContent as Record<string, unknown>;
  };
  const cli = async (...args: string[]): Promise<string> => {
    const env = { OPEN_SECOND_BRAIN_CONFIG: configPath };
    const run = await runCli(["brain", ...args, "--vault", vault], { env });
    expect(run.returncode, run.stderr).toBe(0);
    return `${run.stdout}${run.stderr}`;
  };
  const markOf = (rel: string): unknown => parseLanePage(vault, join(vault, rel))[0]["visibility"];

  interface Made {
    readonly make: () => Promise<unknown>;
    readonly ask: readonly [string, Args];
    /** What tells of the file, which the answer holds unless it is withheld. */
    readonly tells: string;
  }
  const MADE: Readonly<Record<string, Made>> = {
    "a skill draft": {
      make: () =>
        done("brain_skill_proposals", {
          operation: "page_draft",
          page: PAGE,
          draft: { name: "steps", description: SAID, triggers: ["steps"], body: SAID },
        }),
      ask: ["brain_skill_proposals", { operation: "list" }],
      tells: "steps",
    },
    "a declaration in the text": {
      make: () => cli("scan-inline", "--path", SKILL),
      ask: ["brain_query", { topic: "quartz" }],
      tells: SAID,
    },
    "a skill declared in the text": {
      make: () => cli("scan-inline", "--path", SKILL),
      ask: ["brain_skill_proposals", { operation: "list" }],
      tells: "steps",
    },
    "an entity": {
      make: () =>
        done("brain_intake_entities", {
          entities: [{ category: "people", name: "Anna" }],
          source: PAGE,
        }),
      ask: ["brain_entity", { view: "list" }],
      tells: "clinic-lyon",
    },
  };

  test.each(Object.keys(MADE))("%s tells a remote reader nothing of the file", async (name) => {
    const { make, ask, tells } = MADE[name]!;
    put(`${SKILL}/SKILL.md`, secret("clinic-lyon"));
    put(PAGE, GUIDE);
    await make();
    // The mark is on what was made: it holds where the skill is not.
    rmSync(join(vault, SKILL), { recursive: true });
    expect(await call(remote, ...ask)).not.toContain(tells);
    if (name !== "an entity") expect(await call(local, ...ask)).toContain(tells);
  });

  test.each(Object.keys(MADE))("%s made beside an open skill is shown", async (name) => {
    const { make, ask, tells } = MADE[name]!;
    put(`${SKILL}/SKILL.md`, open("clinic-lyon"));
    put(PAGE, GUIDE);
    await make();
    expect(await call(remote, ...ask)).toContain(tells);
  });

  test.each([
    ["private", secret("clinic-lyon"), true],
    ["open", open("clinic-lyon"), false],
  ] as const)("pages made beside a skill that is %s", async (_, skill, marked) => {
    put(`${SKILL}/SKILL.md`, skill);
    put(PAGE, GUIDE);
    put(`${SKILL}/rows.csv`, "name,code\nsurgery,4711\n");
    const findings = [{ statement: SAID, sources: [PAGE] }];
    const report = { title: "Weekly", sources: [PAGE], findings };
    const pledge = { title: "Book", due: "2026-10-01", evidence: [SAID] };
    const { report_path } = await done("brain_research_report", report);
    await done("brain_pledge", { operation: "add", source: PAGE, ...pledge });
    await done("brain_intake_pledges", { source: PAGE, pledges: [{ ...pledge, title: "Plan" }] });
    const { summary_path } = await done("brain_ingest_source", {
      source_path: `${SKILL}/rows.csv`,
      summary: "Rows.",
      entities: [{ category: "concept", name: "Plan" }],
    });
    const made = [report_path, "Brain/pledges/book.md", "Brain/pledges/plan.md", summary_path].map(
      String,
    );
    expect(made.map((rel) => [rel, String(markOf(rel) ?? "").includes("private")])).toEqual(
      made.map((rel) => [rel, marked]),
    );
  });

  test("a staged rewrite is private once the skill it rewrites is", () => {
    const rewrite = "Brain/skills/pending/better.md";
    put(rewrite, "---\nkind: brain-skill-proposal\nrewrites_skill: steps\n---\n\nText.\n");
    const isPrivate = (): boolean => isPrivatePageFile(join(vault, rewrite), vault);
    expect(isPrivate()).toBe(false);
    put("Brain/skills/steps/SKILL.md", open("steps"));
    expect(isPrivate()).toBe(false);
    put("Brain/skills/steps/SKILL.md", secret("steps"));
    expect(isPrivate()).toBe(true);
    // A name that is none of a skill cannot be judged.
    put(rewrite, "---\nkind: brain-skill-proposal\nrewrites_skill: ../steps\n---\n\nText.\n");
    expect(isPrivate()).toBe(true);
  });

  // Only a store has a part that other machines read.
  test.skipIf(mode === "files").each([
    ["private", secret("clinic-lyon")],
    ["open", open("clinic-lyon")],
  ])("a batch that makes a note beside a skill that is %s", async (mark, skill) => {
    put(`${SKILL}/SKILL.md`, skill);
    await done("brain_write_batch", {
      request_id: "batch-1",
      operations: [
        { op: "append_log_line", text: "Plain words." },
        { op: "create_note", path: `${SKILL}/fresh.md`, content: "Text." },
      ],
    });
    const shared = join(vault, "..", "store", "shared");
    const written = readdirSync(shared, { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isFile())
      .map((entry) => readFileSync(join(entry.parentPath, entry.name), "utf8"))
      .join("\n");
    expect(written.includes("clinic-lyon")).toBe(mark === "open");
  });

  test("a bundle carries the file with the mark, and a pack leaves it out", async () => {
    put(`${SKILL}/SKILL.md`, secret("clinic-lyon"));
    put(PAGE, GUIDE);
    put("notes/marked.md", GUIDE.replace("---\n", "---\nvisibility: private\n"));
    put("notes/pack/SKILL.md", open("pack"));
    put("notes/pack/guide.md", GUIDE);
    const portability = await openPortability().groups("okf", "graph");
    const marks = new Map(
      portability.collectOkfPages(vault).map((p) => [p.path, p.frontmatter["visibility"]]),
    );
    expect(marks.get(PAGE)).toEqual(["private"]);
    expect(marks.get("notes/pack/guide.md")).toBeUndefined();
    const bundle = join(vault, "..", "bundle");
    await cli("okf-export", "--out", bundle);
    const written = readdirSync(join(bundle, "concepts")).filter((name) =>
      name.startsWith("guide"),
    );
    const texts = written.map((name) => readFileSync(join(bundle, "concepts", name), "utf8"));
    expect(texts.filter((text) => /^visibility:.*private/mu.test(text))).toHaveLength(1);
    const pack = join(vault, "..", "pack");
    const args = ["export", "--name", "kp", "--select", "tag:quartz", "--out", pack];
    const said = await cli("knowledge-pack", ...args);
    expect(said).toContain(PAGE);
    const inPack = readdirSync(pack, { recursive: true }).map(String);
    expect(inPack.filter((name) => name.includes("guide"))).toHaveLength(1);
    // The graph is the owner's own copy: it holds marked pages, and this one with them.
    const nodes = portability.exportVaultGraph(vault).nodes.map(({ path }) => path);
    expect(nodes).toEqual(expect.arrayContaining([PAGE, "notes/marked.md"]));
  });

  test("no open page is given its folder or a link by its title", async () => {
    put(`${SKILL}/SKILL.md`, secret("clinic-lyon"));
    put(PAGE, "---\ntitle: Lyonese\n---\n\nText.\n");
    put("notes/plain.md", "See [[guide]] of Lyonese.\n");
    const { runHealEnrichment } = await openUpkeep().groups("dreamSteps");
    await cli("links", "normalize", "notes/", "--mode", "full", "--write");
    runHealEnrichment(vault);
    expect(readFileSync(join(vault, "notes/plain.md"), "utf8")).toContain("[[guide]] of Lyonese.");
    put(`${SKILL}/SKILL.md`, open("clinic-lyon"));
    await cli("links", "normalize", "notes/", "--mode", "full", "--write");
    runHealEnrichment(vault);
    const linked = readFileSync(join(vault, "notes/plain.md"), "utf8");
    expect(linked).toContain(`[[${SKILL}/guide]] of [[Lyonese]].`);
  });

  describe("a link", () => {
    /** The one file, by every way to it. */
    const WAYS = ["A/file.md", "A/inner/deep.md", "A/again.md", "notes/file.md"];
    beforeEach(() => {
      put(`${SKILL}/more/deep.md`, "# Deep\n\nquartzword surgery\n");
      put("notes/plain.md", "# Plain\n\nquartzword plainpage\n");
      mkdirSync(join(vault, "A"));
      symlinkSync(join(vault, SKILL, "more", "deep.md"), join(vault, "A", "file.md"));
      symlinkSync(join(vault, SKILL, "more"), join(vault, "A", "inner"));
      symlinkSync("file.md", join(vault, "A", "again.md"));
      symlinkSync(`../${SKILL}/more/deep.md`, join(vault, "notes", "file.md"));
    });
    const readable = (rel: string): boolean => isPathReadableAtReach(vault, rel, remote, new Map());

    test("to a file or a folder of a private skill is judged as the file", async () => {
      put(`${SKILL}/SKILL.md`, open("clinic-lyon"));
      expect(WAYS.filter(readable)).toEqual(WAYS);
      put(`${SKILL}/SKILL.md`, secret("clinic-lyon"));
      expect(WAYS.filter(readable)).toEqual([]);
      for (const way of WAYS) {
        expect(sendableVisibility(vault, way, new Map(), true), way).toBeNull();
        expect(isPrivatePageFile(join(vault, way), vault), way).toBe(true);
      }
      await indexAt({ vault, configPath }, false);
      const search = ["brain_search", { query: "quartzword", limit: 50 }] as const;
      const found = await call(remote, ...search);
      expect(found).toContain("plainpage");
      expect(found).not.toMatch(/surgery|lyon|inner|file\.md/u);
      expect(await call(local, ...search)).toContain("surgery");
    });

    test("is asked where a skill outside the vault keeps the file", () => {
      const away = join(vault, "..", "elsewhere", "clinic");
      mkdirSync(away, { recursive: true });
      writeFileSync(join(away, "guide.md"), "text\n");
      symlinkSync(join(away, "guide.md"), join(vault, "A", "away.md"));
      expect(readable("A/away.md")).toBe(true);
      writeFileSync(join(away, "SKILL.md"), secret("clinic"));
      expect(readable("A/away.md")).toBe(false);
    });

    test("a page beside a private SKILL.md at the root of the vault stays open", () => {
      put("SKILL.md", secret("root"));
      expect(["notes/plain.md", ...WAYS].filter(readable)).toEqual(["notes/plain.md", ...WAYS]);
      expect(isPrivatePageFile(join(vault, "notes/plain.md"), vault)).toBe(false);
      expect(isPrivatePageFile(join(vault, "SKILL.md"), vault)).toBe(true);
      // Also when the vault is reached by a link.
      const other = join(vault, "..", "by-link");
      symlinkSync(vault, other);
      expect(isPathReadableAtReach(other, "A/file.md", remote, new Map())).toBe(true);
      put(`${SKILL}/SKILL.md`, secret("clinic-lyon"));
      expect(isPathReadableAtReach(other, "A/file.md", remote, new Map())).toBe(false);
    });

    test("a path that goes on below a file is judged by the file", () => {
      put(`${SKILL}/SKILL.md`, secret("clinic-lyon"));
      const inside = insideWithheldSkill(vault);
      expect(inside(join(vault, "notes/plain.md", "SKILL.md"))).toBe(false);
      expect(inside(join(vault, "A/file.md", "SKILL.md"))).toBe(true);
    });

    test("that leads nowhere or in a circle gives nothing", () => {
      symlinkSync("absent.md", join(vault, "A", "gone.md"));
      symlinkSync("circle.md", join(vault, "A", "circle.md"));
      expect(["A/gone.md", "A/circle.md"].filter(readable)).toEqual([]);
    });
  });
});
