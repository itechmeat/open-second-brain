/**
 * The other ways to a skill a reader on another machine may not know of: the
 * files beside its `SKILL.md`, a staged rewrite of it, its recorded use, a
 * draft of its name, and links. Asked of a brain kept as files and of one in
 * the store. The skill tools themselves are in `private-skills-reach.test.ts`.
 */

import { afterEach, beforeEach, describe, expect, setDefaultTimeout, test } from "bun:test";
import { chmodSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import { appendContinuityRecord } from "../../src/core/audit/continuity/store.ts";
import { skillBenchmarkSpecPath, skillBenchmarkTasksPath } from "../../src/core/brain/paths.ts";
import { TRANSPORT_REACH, type TransportReach } from "../../src/core/paths/index.ts";
import {
  isPathReadableAtReach,
  sendableVisibility,
} from "../../src/core/sources/provenance/reach-read.ts";
import { listSkillAcceptJournals } from "../../src/core/surface/skill-accept-journal.ts";
import { LANE_ENTRY_WITHHELD_MESSAGE } from "../../src/core/store/lane-reach-guard.ts";
import { parseLanePage, writeLaneText } from "../../src/core/store/lane-pages.ts";
import { stageScoredRewriteProposal } from "../../src/core/surface/skill-proposals.ts";
import {
  buildSkillRewriteSpec,
  skillRewriteSpecHash,
} from "../../src/core/surface/skill-rewrite-spec.ts";
import { parseSkillBenchmarkTasks } from "../../src/core/surface/skill-rewrite-tasks.ts";
import { listVaultPages } from "../../src/core/vault.ts";
import { CLI_SPAWN_BUDGET_MS } from "../helpers/cli-timeout.ts";
import { CHMOD_CANNOT_DENY } from "../helpers/platform.ts";
import { pinHome, tempDirs } from "../helpers/temp-dir.ts";
import { type Args, callTool, open, secret, skillBrain } from "./private-skills-fixture.ts";
import { indexAt } from "./remote-reader-fixture.ts";

setDefaultTimeout(CLI_SPAWN_BUDGET_MS);
pinHome("o2b-skill-ways-home-");
const mkTemp = tempDirs();
const { local, remote } = TRANSPORT_REACH;

describe.each(["files", "store"] as const)("a brain kept as %s", (mode) => {
  let root: string;
  let vault: string;
  let configPath: string;
  let skills: string;
  let cleanup: (() => void) | undefined;

  beforeEach(() => {
    ({ root, vault, configPath, skills, cleanup } = skillBrain(mode, mkTemp));
  });
  afterEach(() => {
    cleanup?.();
    cleanup = undefined;
  });

  const put = (dir: string, text: string, file = "SKILL.md"): void => {
    mkdirSync(join(skills, dir), { recursive: true });
    writeFileSync(join(skills, dir, file), text);
  };
  const rel = (path: string): string => join(skills, path).slice(vault.length + 1);
  const call = (reach: TransportReach, name: string, args: Args = {}): Promise<string> =>
    callTool({ vault, configPath }, reach, name, args);
  const content = async <T>(reach: TransportReach, name: string, args: Args): Promise<T> =>
    JSON.parse(await call(reach, name, args)).result.structuredContent as T;

  describe("the files beside a SKILL.md", () => {
    const readable = (path: string): boolean =>
      isPathReadableAtReach(vault, rel(path), remote, new Map());

    test("no tool gives their text or names their folder", async () => {
      put("clinic-lyon", secret("clinic-lyon"));
      put("clinic-lyon", "# Steps\n\nquartzword surgery on Monday\n", "guide.md");
      put("clinic-lyon/more", "# Deeper\n\nquartzword surgery on Friday\n", "deep.md");
      put("pack", open("pack"));
      put("pack", "# Boxes\n\nquartzword boxes\n", "guide.md");
      await indexAt({ vault, configPath }, false);
      const asked: ReadonlyArray<readonly [string, Args]> = [
        ["brain_search", { query: "quartzword" }],
        ["second_brain_query", {}],
        ["brain_deep_synthesis", { topic: "quartzword" }],
        ["brain_file_context", { file_path: "quartzword.md" }],
        ["brain_idea_discovery", {}],
        ["brain_doctor", {}],
      ];
      for (const [tool, args] of asked) {
        const answer = await call(remote, tool, args);
        expect(answer, tool).not.toMatch(/clinic-lyon|surgery/u);
      }
      const search = asked[0]!;
      expect(await call(remote, ...search)).toContain("quartzword boxes");
      expect(await call(local, ...search)).toContain("surgery");
    });

    test("every SKILL.md above a file is asked, at any depth", () => {
      for (const file of ["pack/a.md", "pack/inner/b.md", "pack/inner/deep/c.md"]) {
        put(dirname(file), "text\n", file.split("/").at(-1));
      }
      put("pack", open("pack"));
      put("pack/inner", secret("inner"));
      expect(["pack/a.md", "pack/inner/b.md", "pack/inner/deep/c.md"].map(readable)).toEqual([
        true,
        false,
        false,
      ]);
      put("pack/inner", open("inner"));
      put("pack", secret("pack"));
      expect(["pack/SKILL.md", "pack/a.md", "pack/inner/SKILL.md"].map(readable)).toEqual([
        false,
        false,
        false,
      ]);
      // However the path is spelled.
      expect(readable("pack/../pack/a.md")).toBe(false);
      expect(isPathReadableAtReach(vault, rel("pack/a.md"), local, new Map())).toBe(true);
    });

    test("a list of the pages of the vault and a sender leave them out", () => {
      put("clinic", secret("clinic"));
      put("clinic", "text\n", "guide.md");
      put("pack", open("pack"));
      put("pack", "text\n", "guide.md");
      const pages = (reach: TransportReach): string[] =>
        listVaultPages(vault, { reach }).map(({ path }) => path);
      expect(pages(local)).toContain(join(skills, "clinic", "guide.md"));
      expect(pages(remote)).not.toContain(join(skills, "clinic", "guide.md"));
      expect(pages(remote)).toContain(join(skills, "pack", "guide.md"));
      const sent = (path: string, leavesMachine: boolean): unknown =>
        sendableVisibility(vault, rel(path), new Map(), leavesMachine);
      expect(sent("clinic/guide.md", true)).toBeNull();
      expect(sent("clinic/guide.md", false)).toEqual([]);
      expect(sent("pack/guide.md", true)).toEqual([]);
    });

    test("a SKILL.md that is there and cannot be read keeps them", () => {
      put("clinic", "text\n", "guide.md");
      expect(readable("clinic/guide.md")).toBe(true);
      mkdirSync(join(skills, "clinic", "SKILL.md"));
      expect(readable("clinic/guide.md")).toBe(false);
    });

    test("get_skill of an open skill serves nothing of a private one inside it", async () => {
      put("pack", open("pack"));
      put("pack/inner", secret("inner"));
      put("pack/inner", "surgery\n", "notes.md");
      const ask = (reach: TransportReach, file_path: string): Promise<string> =>
        call(reach, "get_skill", { name: "pack", file_path });
      const absent = (await ask(remote, "absent")).replaceAll("absent", "FILE");
      for (const file of ["inner/notes.md", "inner/SKILL.md", "inner"]) {
        expect((await ask(remote, file)).replaceAll(file, "FILE"), file).toBe(absent);
      }
      expect(await ask(local, "inner/notes.md")).toContain("surgery");
    });
  });

  describe("a staged rewrite", () => {
    const NAME = "example-skill";
    const FIXTURE = join(import.meta.dir, "..", "fixtures", "skill-bench", NAME);
    const status = { skill_name: NAME };
    const list = { operation: "list" };

    /** The benchmark of the skill and a rewrite of it that won, as the command line leaves them. */
    const stage = (): string => {
      const tasks = readFileSync(join(FIXTURE, "tasks.json"), "utf8");
      for (const [path, text] of [
        [skillBenchmarkTasksPath(vault, NAME), tasks],
        [skillBenchmarkSpecPath(vault, NAME), readFileSync(join(FIXTURE, "spec.json"), "utf8")],
      ] as const) {
        mkdirSync(dirname(path), { recursive: true });
        writeLaneText(vault, path, text);
      }
      const spec = buildSkillRewriteSpec(
        NAME,
        parseSkillBenchmarkTasks(JSON.parse(tasks), "tasks.json"),
      );
      return stageScoredRewriteProposal(vault, {
        skill: {
          name: NAME,
          description: "Clinic visits.",
          triggers: ["clinic"],
          body: "quartzword surgery on Monday",
        },
        spec,
        specHash: skillRewriteSpecHash(spec),
        baselineScore: 0.5,
        candidateScore: 0.9,
        heldoutScore: 1,
        incumbentVersion: 1,
      }).path;
    };
    const answers = async (): Promise<string[]> => [
      await call(remote, "brain_skill_rewrite_status", status),
      await call(remote, "brain_skill_proposals", list),
      await call(remote, "brain_procedural_graph", { operation: "hints" }),
    ];

    test("it takes the visibility of the skill it rewrites", () => {
      put(NAME, secret(NAME, "version: 1\n"));
      expect(parseLanePage(vault, stage())[0]["visibility"]).toEqual(["private"]);
    });

    test("one of an open skill carries no mark and is shown", async () => {
      put(NAME, open(NAME, "version: 1\n"));
      expect(parseLanePage(vault, stage())[0]).not.toHaveProperty("visibility");
      expect(await call(remote, "brain_skill_proposals", list)).toContain(NAME);
      expect(await call(remote, "brain_skill_rewrite_status", status)).toContain("spec_hash");
    });

    test("one staged without a mark is judged by its skill, a skill that is gone included", async () => {
      const before = await answers();
      put(NAME, open(NAME, "version: 1\n"));
      const page = stage();
      const query = { query: "quartzword" };
      await indexAt({ vault, configPath }, false);
      put(NAME, secret(NAME, "version: 1\n"));
      const hidden = async (): Promise<void> => {
        expect(parseLanePage(vault, page)[0]).not.toHaveProperty("visibility");
        expect(await answers()).toEqual(before);
        expect(await call(remote, "brain_search", query)).not.toContain("surgery");
        expect(
          listVaultPages(vault, { reach: remote }).filter(({ path }) => path === page),
        ).toEqual([]);
      };
      await hidden();
      rmSync(join(skills, NAME), { recursive: true });
      await hidden();
      expect(await call(local, "brain_skill_proposals", list)).toContain(NAME);
      expect(await call(local, "brain_skill_rewrite_status", status)).toContain("spec_hash");
    });
  });

  describe("the recorded use", () => {
    const use = (skill: string): void => {
      appendContinuityRecord(vault, {
        kind: "skill_invoked",
        createdAt: new Date(Date.now() - 60_000).toISOString(),
        sourceRefs: [{ id: `sess:${skill}` }],
        payload: { skill, agent: "claude", tool: "get_skill" },
      });
    };
    const used = async (reach: TransportReach): Promise<[string, number][]> => {
      const args = { operation: "usage" };
      const { usage, total } = await content<{
        usage: { skill: string; invocationCount: number }[];
        total: number;
      }>(reach, "brain_skill_proposals", args);
      expect(total).toBe(usage.length);
      return usage
        .map(({ skill, invocationCount }): [string, number] => [skill, invocationCount])
        .toSorted(([a], [b]) => (a < b ? -1 : 1));
    };

    test("a name does not come back once its private skill is renamed, broken or gone", async () => {
      put("dir-a", secret("clinic-lyon"));
      use("clinic-lyon");
      use("host:clinic-lyon");
      expect(await used(remote)).toEqual([]);
      put("dir-a", secret("clinic-paris"));
      expect(await used(remote)).toEqual([]);
      put("dir-a", "---\nname: clinic-lyon\nvisibility: private\n\nHidden body.\n");
      expect(await used(remote)).toEqual([]);
      rmSync(join(skills, "dir-a"), { recursive: true });
      expect(await used(remote)).toEqual([]);
      expect(await used(local)).toEqual([
        ["clinic-lyon", 1],
        ["host:clinic-lyon", 1],
      ]);
    });

    test("a row belongs to the skill of its whole name, then of the longest", async () => {
      put("dir-open", open("team:plan"));
      put("dir-secret", secret("plan"));
      for (const name of ["team:plan", "host:team:plan", "plan", "host:plan"]) use(name);
      expect(await used(remote)).toEqual([["team:plan", 2]]);
      put("dir-open", secret("team:plan"));
      put("dir-secret", open("plan"));
      // Under the name of the open skill: the recorded one may be a private skill's.
      expect(await used(remote)).toEqual([["plan", 2]]);
      expect(await used(local)).toHaveLength(4);
    });
  });

  test("a draft of a private skill's name is refused before anything is written", async () => {
    writeFileSync(join(vault, "notes", "open.md"), "# Open\n\nSteps.\n");
    const { slug } = await content<{ slug: string }>(remote, "brain_skill_proposals", {
      operation: "page_draft",
      page: "notes/open.md",
      draft: { name: "steps", description: "Take.", triggers: ["steps"], body: "Do." },
    });
    put("steps", secret("steps"));
    const accept = { operation: "accept", slug };
    const answer = await call(remote, "brain_skill_proposals", accept);
    expect(answer).toContain(LANE_ENTRY_WITHHELD_MESSAGE);
    expect(answer).not.toMatch(/already exists|SKILL\.md/u);
    expect(listSkillAcceptJournals(vault)).toEqual([]);
    expect(readFileSync(join(skills, "steps", "SKILL.md"), "utf8")).toBe(secret("steps"));
    expect(await call(remote, "brain_skill_proposals", { operation: "list" })).toContain(slug);
    // On this machine, and for an open skill, the refusal says why.
    expect(await call(local, "brain_skill_proposals", accept)).toContain("skill already exists");
    put("steps", open("steps"));
    expect(await call(remote, "brain_skill_proposals", accept)).toContain("skill already exists");
  });

  describe("links", () => {
    test("one that leads out of an open skill answers as one that leads nowhere", async () => {
      put("pack", open("pack"));
      put("clinic", secret("clinic"));
      put("clinic", "text\n", "guide.md");
      symlinkSync("../clinic/guide.md", join(skills, "pack", "a.md"));
      symlinkSync("../nowhere/guide.md", join(skills, "pack", "b.md"));
      const ask = (reach: TransportReach, file_path: string): Promise<string> =>
        call(reach, "get_skill", { name: "pack", file_path });
      expect((await ask(remote, "a.md")).replaceAll("a.md", "FILE")).toBe(
        (await ask(remote, "b.md")).replaceAll("b.md", "FILE"),
      );
      expect(await ask(local, "a.md")).toContain("skill_invalid_path");
    });

    // The folder the doctor sweeps for links is `Brain/`, which the store keeps no skills in.
    test("the doctor names one only when its target is open", async () => {
      const at = join(vault, "Brain", "linked");
      mkdirSync(at, { recursive: true });
      const away = join(root, "elsewhere");
      const link = (name: string, file: string, text: string): void => {
        mkdirSync(join(away, name), { recursive: true });
        writeFileSync(join(away, name, file), text);
        symlinkSync(join(away, name), join(at, name));
      };
      link("clinic-lyon", "SKILL.md", secret("clinic-lyon"));
      link("ward-lyon", "notes.txt", "text\n");
      link("open-boxes", "SKILL.md", open("open-boxes"));
      symlinkSync(join(away, "gone-lyon"), join(at, "gone-lyon"));
      const doctor = await call(remote, "brain_doctor");
      expect(doctor).not.toContain("lyon");
      expect(doctor).toContain("open-boxes");
      const here = await call(local, "brain_doctor");
      for (const name of ["clinic-lyon", "ward-lyon", "open-boxes"]) expect(here).toContain(name);
    });

    test.skipIf(CHMOD_CANNOT_DENY)(
      "nor does it name a folder of a skill that cannot be looked into",
      async () => {
        const folder = join(vault, "Brain", "skills", "clinic-lyon");
        mkdirSync(folder, { recursive: true });
        chmodSync(folder, 0);
        try {
          expect(await call(remote, "brain_doctor")).not.toContain("clinic-lyon");
          expect(await call(local, "brain_doctor")).toContain("clinic-lyon");
        } finally {
          chmodSync(folder, 0o700);
        }
      },
    );
  });
});
