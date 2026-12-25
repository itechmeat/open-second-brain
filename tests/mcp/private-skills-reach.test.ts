/**
 * What a reader on another machine is told of the skills of a brain: one that
 * is marked private, or whose mark cannot be read, does not exist, and a
 * private part of an open one is withheld. On the machine itself, and for the
 * skills the product ships, nothing changes. The sweep over every tool is
 * `remote-reader-census.test.ts`.
 */

import { beforeEach, describe, expect, test } from "bun:test";
import { mkdirSync, readdirSync, symlinkSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

import { appendContinuityRecord } from "../../src/core/audit/continuity/store.ts";
import { atomicWriteFileSync } from "../../src/core/fs-atomic.ts";
import { TRANSPORT_REACH, type TransportReach } from "../../src/core/paths/index.ts";
import { JSONRPC_VERSION } from "../../src/core/serving/index.ts";
import { MCPServer } from "../../src/mcp/server.ts";
import { pinHome, tempDirs } from "../helpers/temp-dir.ts";
import { PLAIN_HEADS, UNCLEAR_HEADS } from "../helpers/unclear-heads.ts";

pinHome("o2b-private-skills-home-");
const mkTemp = tempDirs();
const { local, remote } = TRANSPORT_REACH;
const CHECKOUT = resolve(import.meta.dir, "..", "..");
const PRIVATE_HEADS: ReadonlyArray<readonly [string, string]> = [
  ["visibility", "---\nvisibility: private\n---\nunclearmark\n"],
  ["a list", "---\nvisibility: [team, private]\n---\nunclearmark\n"],
  ["an informal marker", "---\nconfidentiality: secret\n---\nunclearmark\n"],
];

let vault: string;
let configPath: string;
let repoRoot: string;

beforeEach(() => {
  const root = mkTemp("o2b-private-skills-");
  vault = join(root, "vault");
  configPath = join(root, "config.yaml");
  repoRoot = join(root, "product");
  mkdirSync(join(vault, "Brain"), { recursive: true });
  const flags = ["skill_auto_attach", "skills_attach_usage_ordering"];
  atomicWriteFileSync(
    configPath,
    [`vault: ${vault}`, ...flags.map((flag) => `${flag}: "true"`), ""].join("\n"),
  );
  shipped("pack-boxes", "---\nname: pack-boxes\ndescription: Pack boxes.\n---\n\nShipped.\n");
});

function put(root: string, dir: string, text: string, file = "SKILL.md"): void {
  mkdirSync(join(root, dir), { recursive: true });
  writeFileSync(join(root, dir, file), text);
}
const shipped = (dir: string, text: string): void => put(join(repoRoot, "skills"), dir, text);
const own = (dir: string, text: string, file?: string): void =>
  put(join(vault, "Brain", "skills"), dir, text, file);

/** The whole answer of a call, as it goes over the wire. */
async function call(
  reach: TransportReach,
  name: string,
  args: Record<string, unknown> = {},
  product = repoRoot,
): Promise<string> {
  const server = new MCPServer({ vault, configPath, repoRoot: product }, { reach });
  const params = { name, arguments: args };
  return JSON.stringify(
    await server.handleRequest({ jsonrpc: JSONRPC_VERSION, id: 1, method: "tools/call", params }),
  );
}

interface Listed {
  readonly count: number;
  readonly skills: ReadonlyArray<{ name: string; description: string; shadowed: string[] }>;
}
const contentOf = <T>(answer: string): T => JSON.parse(answer).result.structuredContent as T;
const listed = async (reach: TransportReach): Promise<Listed> =>
  contentOf<Listed>(await call(reach, "list_skills"));

describe("a skill that may not be read elsewhere", () => {
  test.each([...PRIVATE_HEADS, ...UNCLEAR_HEADS])(
    "%s: it does not exist there",
    async (_, text) => {
      const before = await call(remote, "list_skills");
      own("hidden-one", text);
      expect(await call(remote, "list_skills")).toBe(before);
      const hidden = await call(remote, "get_skill", { name: "hidden-one" });
      const absent = await call(remote, "get_skill", { name: "absent-one" });
      expect(hidden.replaceAll("hidden-one", "NAME")).toBe(absent.replaceAll("absent-one", "NAME"));
      expect((await listed(local)).count).toBe(2);
      expect(await call(local, "get_skill", { name: "hidden-one" })).toContain("unclearmark");
    },
  );

  test.each([...PLAIN_HEADS])("%s: it is open", async (_, text) => {
    own("open-one", text);
    expect((await listed(remote)).skills.map(({ name }) => name)).toContain("open-one");
    expect(await call(remote, "get_skill", { name: "open-one" })).toContain("plainmark");
  });

  test("a link in the place of a SKILL.md shows no file of it", async () => {
    own("clinic", "---\nname: clinic\nvisibility: private\n---\n");
    own("clinic", "Surgery on Monday.\n", "guide.md");
    const skills = join(vault, "Brain", "skills");
    mkdirSync(join(skills, "linked"));
    symlinkSync("../clinic/guide.md", join(skills, "linked", "SKILL.md"));
    mkdirSync(join(skills, "kept", "docs"), { recursive: true });
    writeFileSync(join(skills, "kept", "docs", "page.md"), "Kept inside.\n");
    symlinkSync("docs/page.md", join(skills, "kept", "SKILL.md"));
    expect((await listed(remote)).skills.map(({ name }) => name)).toEqual(["kept", "pack-boxes"]);
    expect(await call(remote, "get_skill", { name: "kept" })).toContain("Kept inside.");
    expect(await call(remote, "get_skill", { name: "linked" })).not.toContain("Surgery");
    expect(await call(local, "get_skill", { name: "linked" })).toContain("Surgery");
  });

  test("a link in the place of a skill's folder is judged where it leads", async () => {
    own("clinic", "---\nname: clinic\nvisibility: private\n---\n");
    own("open-one", "---\nname: open-one\n---\n");
    const skills = join(vault, "Brain", "skills");
    for (const [link, of] of [
      ["into-private", "clinic"],
      ["into-open", "open-one"],
    ] as const) {
      mkdirSync(join(skills, of, "docs"));
      writeFileSync(join(skills, of, "docs", "SKILL.md"), `---\nname: ${link}\n---\n\nSurgery.\n`);
      writeFileSync(join(skills, of, "docs", "more.md"), "Surgery.\n");
      symlinkSync(join(of, "docs"), join(skills, link));
    }
    const shown = (await listed(remote)).skills.map(({ name }) => name);
    expect(shown).toEqual(["into-open", "open-one", "pack-boxes"]);
    for (const file of [{}, { file_path: "more.md" }]) {
      const ask = (reach: TransportReach, name: string) =>
        call(reach, "get_skill", { name, ...file });
      expect(await ask(remote, "into-private")).not.toContain("Surgery");
      expect(await ask(local, "into-private")).toContain("Surgery");
      expect(await ask(remote, "into-open")).toContain("Surgery");
    }
  });

  test("the shipped skill of the same name answers, and names no other copy", async () => {
    own("mine", "---\nname: pack-boxes\nvisibility: private\n---\n\nMine.\n");
    const [skill] = (await listed(remote)).skills;
    expect(skill).toMatchObject({ name: "pack-boxes", description: "Pack boxes.", shadowed: [] });
    expect(await call(remote, "get_skill", { name: "pack-boxes" })).toContain("Shipped.");
    expect(await call(local, "get_skill", { name: "pack-boxes" })).toContain("Mine.");
  });

  test("it is not offered, and its use neither shows nor weighs", async () => {
    for (const name of ["tag-archive", "tag-builds"]) {
      own(name, `---\nname: ${name}\ndescription: Tag nightly builds.\n---\n`);
    }
    // Skills enough for the words of these to tell them from the others.
    for (const word of ["garden", "kitchen", "harbour", "library", "orchard", "workshop"]) {
      shipped(word, `---\nname: ${word}\ndescription: Tend the ${word}.\n---\n`);
    }
    const query = { query: "tag the nightly builds" };
    const use = (skill: string, times: number): void => {
      for (let at = 0; at < times; at++) {
        appendContinuityRecord(vault, {
          kind: "skill_invoked",
          createdAt: new Date(Date.now() - (at + 1) * 60_000).toISOString(),
          sourceRefs: [{ id: `sess:${skill}:${at}` }],
          payload: { skill, agent: "claude", tool: "get_skill" },
        });
      }
    };
    use("tag-archive", 1);
    // Its name ends in the one of an open skill, which must not get its use.
    own("qualified", '---\nname: "host:tag-builds"\nvisibility: private\n---\n');
    own(
      "tag-secret",
      "---\nname: tag-secret\nvisibility: private\ndescription: Tag nightly builds.\n---\n",
    );
    const usage = { operation: "usage" };
    const offered = await call(remote, "skills_attach", query);
    const used = contentOf<{ total: number }>(await call(remote, "brain_skill_proposals", usage));
    expect(offered).toMatch(/tag-archive.*tag-builds/);
    expect(offered).not.toContain("tag-secret");
    use("tag-secret", 9);
    use("host:tag-secret", 2);
    use("host:tag-builds", 9);
    expect(await call(remote, "skills_attach", query)).toBe(offered);
    const after = contentOf<{ total: number }>(await call(remote, "brain_skill_proposals", usage));
    expect(after.total).toBe(used.total);
    expect(JSON.stringify(after)).not.toContain("tag-secret");
    expect(await call(local, "skills_attach", query)).toContain("tag-secret");
    expect(await call(local, "brain_skill_proposals", usage)).toContain("host:tag-secret");
  });
});

describe("an open skill", () => {
  const REGION = "<private>the clinic in Lyon</private>";

  test("a private part of its texts is withheld, the rest arrives", async () => {
    own("visits", `---\nname: visits\n---\n\nPlan visits ${REGION} early.\n`);
    own("visits", `Ask ${REGION} first.\n`, "guide.md");
    const answers = async (reach: TransportReach): Promise<string[]> => [
      await call(reach, "list_skills"),
      await call(reach, "get_skill", { name: "visits" }),
      await call(reach, "get_skill", { name: "visits", file_path: "guide.md" }),
      await call(reach, "skills_attach", { query: "plan the visits early" }),
    ];
    for (const answer of await answers(remote)) {
      expect(answer).not.toContain("clinic");
      expect(answer).toMatch(/visits|first/);
    }
    for (const answer of await answers(local)) expect(answer).toContain("clinic");
  });

  test("a file beside it that is marked private is a file that is not there", async () => {
    own("visits", "---\nname: visits\n---\n\nPlan visits.\n");
    own("visits", "---\nvisibility: private\n---\n\nclinic\n", "hidden.md");
    const ask = (file_path: string) => call(remote, "get_skill", { name: "visits", file_path });
    expect((await ask("hidden.md")).replaceAll("hidden.md", "FILE")).toBe(
      (await ask("absent.md")).replaceAll("absent.md", "FILE"),
    );
    const here = await call(local, "get_skill", { name: "visits", file_path: "hidden.md" });
    expect(here).toContain("clinic");
  });
});

test("every shipped skill reads elsewhere as it does here", async () => {
  const names = readdirSync(join(CHECKOUT, "skills"));
  expect(names.length).toBeGreaterThan(3);
  // The place of the checkout is a path of this machine, which a remote reader
  // is not told when it lies in the home folder; the rest has to be the same.
  const told = (answer: string): string =>
    JSON.stringify(contentOf<unknown>(answer), (key, value) => (key === "path" ? "" : value));
  for (const [tool, args] of [
    ["list_skills", {}],
    ...names.map((name) => ["get_skill", { name }] as const),
  ] as const) {
    const [here, there] = [
      told(await call(local, tool, args, CHECKOUT)),
      told(await call(remote, tool, args, CHECKOUT)),
    ];
    expect(there, JSON.stringify(args)).toBe(here);
  }
});
