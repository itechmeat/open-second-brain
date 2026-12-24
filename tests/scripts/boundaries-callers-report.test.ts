import { describe, expect, test } from "bun:test";

import type { ModuleReport } from "../../scripts/boundaries/report.ts";
import { CALLERS_TREE, FLAT } from "../helpers/boundaries-callers-fixture.ts";
import { replaceLine } from "../helpers/boundaries-gate-fixture.ts";
import { check, gateFixtures, run, update, write } from "../helpers/boundaries-gate.ts";
import { shim } from "../helpers/boundaries-modules-fixture.ts";
import { tempDirs } from "../helpers/temp-dir.ts";

const { treeOf } = gateFixtures(tempDirs());

const FILES = {
  ...CALLERS_TREE,
  "src/core/old.ts": shim("./fs/read.ts"),
  "src/cli/more.ts": [
    `import { config } from "../core/config.ts";`,
    `import { read } from "../core/fs/read.ts";`,
    `import { read as old } from "../core/old.ts";`,
    `import { loose } from "../core/loose/a.ts";`,
    `import { tool } from "../mcp/tool.ts";`,
    `import { start } from "../../hooks/start.ts";`,
    `export const more = [config, read, old, loose, tool, start, (p: string) => import(p)];`,
    "",
  ].join("\n"),
};

/** With a load the gate refuses and the report counts. */
const PAST_DOOR = {
  ...FILES,
  "hooks/inner.ts": `export const n = require("../src/core/fs/read.ts");\n`,
};

function reportOf(root: string): ModuleReport {
  const result = run(root, ["--report", "--json"]);
  expect(result.code).toBe(0);
  return JSON.parse(result.stdout) as ModuleReport;
}

const NOTHING = {
  doorEdges: 0,
  innerByModule: {},
  shimByModule: {},
  listedTargets: { flatRoots: 0, units: 0 },
  listedEdges: { flatRoots: 0, units: 0 },
  listedByOwner: {},
  withoutOwner: 0,
  unresolvedLoads: {},
  entryEdges: 0,
  innerByReason: {},
  innerWithoutReason: 0,
};

describe("the callers in the report", () => {
  test("every key is counted by hand", () => {
    expect(reportOf(treeOf(PAST_DOOR)).callers).toEqual({
      cli: {
        doorEdges: 1,
        innerByModule: { "core/fs": 1 },
        shimByModule: { "core/fs": 1 },
        // The constant of `mcp` that only stands for `served` counts for the file of `served`.
        listedTargets: { flatRoots: 2, units: 1 },
        listedEdges: { flatRoots: 3, units: 1 },
        listedByOwner: { "core/paths": 1 },
        withoutOwner: 2,
        unresolvedLoads: { "import()": 1 },
        entryEdges: 2,
        innerByReason: {},
        innerWithoutReason: 1,
      },
      // The inner file a hook loads by `require` counts as past the door.
      hooks: {
        ...NOTHING,
        innerByModule: { "core/fs": 1 },
        listedTargets: { flatRoots: 1, units: 0 },
        listedEdges: { flatRoots: 1, units: 0 },
        listedByOwner: { "core/paths": 1 },
        unresolvedLoads: { require: 1 },
        innerByReason: {},
        // The gate refuses the edge of a `require`, so no reason is asked of it.
        innerWithoutReason: 0,
      },
      mcp: {
        ...NOTHING,
        listedTargets: { flatRoots: 1, units: 0 },
        listedEdges: { flatRoots: 1, units: 0 },
        withoutOwner: 1,
      },
      plugins: NOTHING,
    });
  });

  test("the recorded scopes follow their lines", () => {
    const root = treeOf(FILES);
    expect(reportOf(root).recorded).toEqual({ flatRoots: false, units: false });
    expect(update(root).code).toBe(0);
    expect(reportOf(root).recorded).toEqual({ flatRoots: true, units: true });
    replaceLine(root, "boundaries/recorded.txt", "callers units", null);
    expect(reportOf(root).recorded).toEqual({ flatRoots: true, units: false });
  });

  test("a new directory under src/ is a caller", () => {
    const root = treeOf({
      ...FILES,
      "src/panel/a.ts": `import { config } from "../core/config.ts";\nexport const a = config;\n`,
    });
    expect(reportOf(root).callers["panel"]).toEqual({
      ...NOTHING,
      listedTargets: { flatRoots: 1, units: 0 },
      listedEdges: { flatRoots: 1, units: 0 },
      listedByOwner: { "core/paths": 1 },
    });
  });

  test("growth behind an equal list: the edges rise and the targets do not", () => {
    const root = treeOf(FILES);
    expect(update(root).code).toBe(0);
    const before = reportOf(root).callers["cli"]!;
    write(root, {
      "src/cli/again.ts": `import { config } from "../core/config.ts";\nexport const again = config;\n`,
    });
    const after = reportOf(root).callers["cli"]!;
    expect(after.listedTargets).toEqual(before.listedTargets);
    expect(after.listedEdges.flatRoots).toBe(before.listedEdges.flatRoots + 1);
    expect(check(root).code).toBe(0);
  });

  test("the report is no gate for a target the list lacks", () => {
    const root = treeOf(FILES);
    expect(update(root).code).toBe(0);
    write(root, { "boundaries/callers/mcp.txt": `${FLAT}\n` });
    expect(check(root).code).toBe(1);
    expect(run(root, ["--report"]).code).toBe(0);
  });

  test("the text form has one line per caller", () => {
    const lines = run(treeOf(PAST_DOOR), ["--report"]).stdout.split("\n");
    expect(lines.filter((line) => line.startsWith("callers."))).toEqual([
      "callers.cli: doorEdges 1, innerEdges 1, shimEdges 1, listedTargets.flatRoots 2, listedTargets.units 1, listedEdges.flatRoots 3, listedEdges.units 1, withoutOwner 2, unresolvedLoads 1, entryEdges 2, innerWithoutReason 1",
      "callers.hooks: doorEdges 0, innerEdges 1, shimEdges 0, listedTargets.flatRoots 1, listedTargets.units 0, listedEdges.flatRoots 1, listedEdges.units 0, withoutOwner 0, unresolvedLoads 1, entryEdges 0, innerWithoutReason 0",
      "callers.mcp: doorEdges 0, innerEdges 0, shimEdges 0, listedTargets.flatRoots 1, listedTargets.units 0, listedEdges.flatRoots 1, listedEdges.units 0, withoutOwner 1, unresolvedLoads 0, entryEdges 0, innerWithoutReason 0",
      "callers.plugins: doorEdges 0, innerEdges 0, shimEdges 0, listedTargets.flatRoots 0, listedTargets.units 0, listedEdges.flatRoots 0, listedEdges.units 0, withoutOwner 0, unresolvedLoads 0, entryEdges 0, innerWithoutReason 0",
    ]);
  });
});

describe("the lines after the verdict", () => {
  test("the gate prints the targets and edges of each caller and does not judge them", () => {
    const root = treeOf(FILES);
    expect(update(root).code).toBe(0);
    const result = check(root);
    expect(result.code).toBe(0);
    expect(result.stdout).toBe(
      [
        "boundaries: ok",
        "callers cli: flat roots 2 files, 3 edges; units 1 files, 1 edges",
        "callers hooks: flat roots 1 files, 1 edges; units 0 files, 0 edges",
        "callers mcp: flat roots 1 files, 1 edges; units 0 files, 0 edges",
        "callers plugins: flat roots 0 files, 0 edges; units 0 files, 0 edges",
        "",
      ].join("\n"),
    );
  });
});
