/**
 * The load shape of the topics door: its static closure is the door, the
 * opener and the vocabulary a table reads; the opener imports nothing at
 * load, and each group method imports exactly its own files. Beside the
 * opener only the loaders of what the topics take from the dream and the
 * decision model load code on demand.
 */
import { describe, expect, setDefaultTimeout, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";

import { measureTree } from "../../scripts/boundaries/measure-save.ts";
import { OUTSIDE_A_METHOD, openerFacts } from "../helpers/opener-facts.ts";
import { TOPICS_GROUPS } from "../helpers/topics-groups.ts";

setDefaultTimeout(60_000);

const REPO = resolve(import.meta.dir, "..", "..");
const UNIT = join(REPO, "src", "core", "topics");
const DOOR = join(UNIT, "index.ts");
const OPEN = join(UNIT, "open.ts");

/** The files of the module a fresh process has loaded once `group` resolved. */
function loadedBy(group: string): string[] {
  const code = [
    'import { plugin } from "bun";',
    "const seen = [];",
    'plugin({ name: "seen", setup(b) { b.onLoad({ filter: /src[\\\\/]core[\\\\/].*\\.ts$/ }, async (a) => {',
    '  seen.push(a.path); return { loader: "ts", contents: await Bun.file(a.path).text() }; }); } });',
    `const { openTopics } = await import(${JSON.stringify(DOOR)});`,
    `await openTopics()[${JSON.stringify(group)}]();`,
    "console.log(JSON.stringify(seen));",
  ].join("\n");
  const child = Bun.spawnSync([process.execPath, "-e", code], { cwd: REPO, stdin: "ignore" });
  if (child.exitCode !== 0) throw new Error(child.stderr.toString());
  return (JSON.parse(child.stdout.toString()) as string[]).map((path) =>
    path.slice(join(REPO, "src", "core").length + 1).replaceAll("\\", "/"),
  );
}

describe("the load shape of the topics door", () => {
  test("the static closure of the door is the door, the opener and the vocabulary", () => {
    const measured = measureTree(REPO);
    if ("errors" in measured) throw new Error(measured.errors.join("\n"));
    expect(measured.measurement.loads.get("src/core/topics/index.ts")?.files.toSorted()).toEqual([
      "src/core/topics/constants.ts",
      "src/core/topics/index.ts",
      "src/core/topics/open.ts",
    ]);
  });

  test("the opener imports nothing at load, and each group exactly its files", () => {
    const { importsByMethod, methods, staticValueImports } = openerFacts(OPEN);
    expect(staticValueImports).toEqual([]);
    expect(importsByMethod.has(OUTSIDE_A_METHOD)).toBe(false);
    expect(methods.toSorted()).toEqual([...Object.keys(TOPICS_GROUPS), "groups"].toSorted());
    expect(
      Object.fromEntries([...importsByMethod].map(([method, files]) => [method, files.toSorted()])),
    ).toEqual(
      Object.fromEntries(
        Object.entries(TOPICS_GROUPS).map(([name, files]) => [name, Object.keys(files).toSorted()]),
      ),
    );
  });

  test("beside the opener only the three loaders load code on demand, and only two doors", () => {
    const onDemand = readdirSync(UNIT)
      .filter((file) => file !== "open.ts")
      .flatMap((file) =>
        [
          ...readFileSync(join(UNIT, file), "utf8").matchAll(
            /\b(?:await import|require|createRequire)\(([^)]*)\)/g,
          ),
        ].map((found) => `${file} ${found[1]}`),
      );
    expect(onDemand.toSorted()).toEqual([
      'decide-auto.ts "../decision-model/index.ts"',
      'decide-questions.ts "../decision-model/index.ts"',
      'verdicts.ts "../dream/index.ts"',
    ]);
  });

  test.each(["actions", "note", "review"])(
    "the group %s loads neither the questions, the planning nor the queue",
    (group) => {
      const loaded = loadedBy(group);
      const heavy = [
        "topics/decide-auto.ts",
        "topics/decide-operations.ts",
        "topics/planning.ts",
        "dream/queue/queue.ts",
        "decision-model/questions-topics.ts",
      ];
      expect(heavy.filter((file) => loaded.includes(file))).toEqual([]);
    },
  );
});
