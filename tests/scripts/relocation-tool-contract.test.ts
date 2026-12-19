/**
 * The command-line contract of the exact load comparison and the
 * clean-copy recipe of the relocation acceptance.
 */
import { describe, expect, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

import { catalogue } from "../helpers/boundaries-modules-fixture.ts";
import { gateFixtures, remove, run, write } from "../helpers/boundaries-gate.ts";
import { tempDirs } from "../helpers/temp-dir.ts";

const REPO = resolve(import.meta.dir, "..", "..");
const mkTemp = tempDirs();
const { treeOf, copyOf } = gateFixtures(mkTemp);

describe("the exact load comparison with --declared", () => {
  const MAIN = "src/cli/main.ts";
  const A = "src/core/a/a.ts";
  const A_MOVED = "src/core/a2/a.ts";
  const TREE: Readonly<Record<string, string>> = {
    "docs/module-catalogue.json": catalogue(),
    [MAIN]: `import { a } from "../core/a/a.ts";\nexport const main = a;\n`,
    [A]: `export const a = 1;\n`,
    "src/mcp/index.ts": `export const mcp = 1;\n`,
    "src/openclaw/index.ts": `export const openclaw = 1;\n`,
  };

  function planFile(): string {
    const path = join(mkTemp("o2b-direct-plan-"), "plan.json");
    writeFileSync(
      path,
      JSON.stringify({
        moves: [{ from: A, to: A_MOVED }],
        resources: [],
        located: [],
        manual: [],
      }),
      "utf8",
    );
    return path;
  }

  test("accepts --declared 0 together with --exact", () => {
    const base = treeOf(TREE);
    const saved = join(mkTemp("o2b-measure-saved-"), "saved");
    expect(run(base, ["--measure", "--save", saved]).code).toBe(0);
    const head = copyOf(base);
    write(head, {
      [A_MOVED]: TREE[A]!,
      [MAIN]: `import { a } from "../core/a2/a.ts";\nexport const main = a;\n`,
    });
    remove(head, A);
    const result = run(head, [
      "--measure",
      "--compare",
      saved,
      "--plan",
      planFile(),
      "--exact",
      "--declared",
      "0",
    ]);
    expect(result.code).toBe(0);
    expect(result.stdout).toContain("findings 0");
  });

  test("a true exact finding is still reported and a plan is still required", () => {
    const base = treeOf(TREE);
    const saved = join(mkTemp("o2b-measure-saved-"), "saved");
    expect(run(base, ["--measure", "--save", saved]).code).toBe(0);
    const withoutPlan = run(base, ["--measure", "--compare", saved, "--exact"]);
    expect(withoutPlan.code).toBe(2);
    const head = copyOf(base);
    const result = run(head, [
      "--measure",
      "--compare",
      saved,
      "--plan",
      planFile(),
      "--exact",
      "--declared",
      "0",
    ]);
    expect(result.code).toBe(1);
    expect(result.stdout).toContain(`added ${MAIN} ${A}`);
  });

  test("a declared count other than zero stays a usage error under --exact", () => {
    const base = treeOf(TREE);
    const saved = join(mkTemp("o2b-measure-saved-"), "saved");
    expect(run(base, ["--measure", "--save", saved]).code).toBe(0);
    for (const declared of ["1", "-1"]) {
      const result = run(base, [
        "--measure",
        "--compare",
        saved,
        "--plan",
        planFile(),
        "--exact",
        "--declared",
        declared,
      ]);
      expect(result.code).toBe(2);
      expect(result.stderr).toContain("usage:");
    }
  });
});

function git(root: string, args: ReadonlyArray<string>): void {
  const proc = Bun.spawnSync(["git", ...args], {
    cwd: root,
    stdout: "pipe",
    stderr: "pipe",
    env: {
      ...process.env,
      HOME: root,
      GIT_AUTHOR_NAME: "Fixture",
      GIT_AUTHOR_EMAIL: "fixture@example.invalid",
      GIT_COMMITTER_NAME: "Fixture",
      GIT_COMMITTER_EMAIL: "fixture@example.invalid",
    },
  });
  if (proc.exitCode !== 0) {
    throw new Error(`git ${args.join(" ")} failed: ${new TextDecoder().decode(proc.stderr)}`);
  }
}

describe("the clean-copy recipe", () => {
  test.skipIf(process.platform === "win32")(
    "skips paths deleted from the working tree without an error",
    () => {
      const graduation = readFileSync(join(REPO, "docs/module-graduation.md"), "utf8");
      const script = [...graduation.matchAll(/```sh\n([\s\S]*?)```/g)]
        .map((match) => match[1]!)
        .find((block) => block.includes("git ls-files -co --exclude-standard"));
      expect(script).toBeDefined();
      const root = mkTemp("o2b-copy-recipe-repo-");
      write(root, {
        "keep.txt": "keep\n",
        "gone.txt": "gone\n",
      });
      git(root, ["init", "-q"]);
      git(root, ["add", "-A"]);
      git(root, ["commit", "-qm", "base"]);
      remove(root, "gone.txt");
      const T = mkTemp("o2b-copy-recipe-");
      const result = Bun.spawnSync(["bash", "-euo", "pipefail", "-c", script!], {
        cwd: root,
        stdout: "pipe",
        stderr: "pipe",
        env: { ...process.env, T, HOME: root },
      });
      expect(new TextDecoder().decode(result.stderr)).toBe("");
      expect(result.exitCode).toBe(0);
      expect(readFileSync(join(T, "copy", "keep.txt"), "utf8")).toBe("keep\n");
      expect(() => readFileSync(join(T, "copy", "gone.txt"), "utf8")).toThrow();
    },
  );
});
