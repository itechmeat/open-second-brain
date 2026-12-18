import { describe, expect, test } from "bun:test";
import { chmodSync } from "node:fs";
import { join } from "node:path";

import { buildGraph } from "../../scripts/boundaries/graph.ts";
import { declaration, shim } from "../helpers/boundaries-modules-fixture.ts";
import { CHMOD_CANNOT_DENY } from "../helpers/platform.ts";
import {
  candidateOf,
  doorsFixtures,
  doorsReport,
  PATHS_DOOR,
  PATHS_TIME,
  readTree,
  snapshotTree,
  TIME_SHIM,
} from "../helpers/relocation-doors.ts";

const { doorsTree, runDoors } = doorsFixtures();

const USER = `import { now } from "../core/brain/time.ts";\nexport const u = now;\n`;
const USER_DOOR = `import { now } from "../core/paths/index.ts";\nexport const u = now;\n`;

describe("the doors command retargets servable statements", () => {
  test("a forwarded value through a shim takes the door in its original quote", () => {
    const root = doorsTree({
      "src/cli/user.ts": `import { now } from '../core/brain/time.ts';\nexport const u = now;\n`,
      "src/cli/typed.ts": `import type { Shape } from "../core/brain/time.ts";\nexport const t: Shape | null = null;\n`,
      "src/core/paths/index.ts": `export { now } from "./time.ts";\nexport type { Shape } from "./time.ts";\n`,
    });
    const result = runDoors(root);
    const report = doorsReport(result);
    expect(result.exitCode).toBe(0);
    expect(readTree(root, "src/cli/user.ts")).toBe(
      `import { now } from '../core/paths/index.ts';\nexport const u = now;\n`,
    );
    expect(readTree(root, "src/cli/typed.ts")).toBe(
      `import type { Shape } from "../core/paths/index.ts";\nexport const t: Shape | null = null;\n`,
    );
    expect(report.retargeted).toContainEqual({
      importer: "src/cli/user.ts",
      line: 1,
      oldTarget: TIME_SHIM,
      door: PATHS_DOOR,
    });
    const graph = buildGraph(root);
    const edges = [...graph.edges, ...graph.importerEdges].filter(
      (edge) => !edge.external && edge.from === "src/cli/user.ts",
    );
    expect(edges.map((edge) => edge.to)).toEqual([PATHS_DOOR]);
  });

  test("a test that imports through a shim takes the door", () => {
    const root = doorsTree({
      "tests/user.test.ts": `import { now } from "../src/core/brain/time.ts";\nexport const u = now;\n`,
    });
    const result = runDoors(root);
    expect(result.exitCode).toBe(0);
    expect(readTree(root, "tests/user.test.ts")).toBe(
      `import { now } from "../src/core/paths/index.ts";\nexport const u = now;\n`,
    );
  });

  test("a destructured dynamic import of a shim takes the door", () => {
    const root = doorsTree({
      "src/cli/user.ts":
        `export const load = async (): Promise<void> => {\n` +
        `  const { now } = await import("../core/brain/time.ts");\n  void now;\n};\n`,
    });
    const result = runDoors(root);
    expect(result.exitCode).toBe(0);
    expect(readTree(root, "src/cli/user.ts")).toContain(`await import("../core/paths/index.ts")`);
    expect(readTree(root, "src/cli/user.ts")).not.toContain("brain/time.ts");
  });

  test("an importer inside the module takes the shim target by its direct path", () => {
    const root = doorsTree({
      "src/core/paths/local.ts": `import { now } from "../brain/time.ts";\nexport const mine = now;\n`,
    });
    const result = runDoors(root);
    const report = doorsReport(result);
    expect(result.exitCode).toBe(0);
    expect(readTree(root, "src/core/paths/local.ts")).toBe(
      `import { now } from "./time.ts";\nexport const mine = now;\n`,
    );
    expect(report.retargeted).toContainEqual({
      importer: "src/core/paths/local.ts",
      line: 1,
      oldTarget: TIME_SHIM,
      door: PATHS_TIME,
    });
  });

  test("a named forwarder retargets its importers to the door", () => {
    const root = doorsTree({
      "src/core/loose/fwd.ts": `export { now } from "../paths/index.ts";\n`,
      "src/cli/user.ts": `import { now } from "../core/loose/fwd.ts";\nexport const u = now;\n`,
    });
    const preview = doorsReport(runDoors(root, ["--dry-run"]));
    expect(candidateOf(preview, "src/core/loose/fwd.ts")).toMatchObject({
      kind: "forwarder",
      door: PATHS_DOOR,
      importerCount: 1,
      drained: false,
      forwardedNames: [{ name: "now", importerCount: 1, drained: false }],
    });
    const result = runDoors(root);
    expect(result.exitCode).toBe(0);
    expect(readTree(root, "src/cli/user.ts")).toBe(USER_DOOR);
  });

  test("a forwarder that imports and exports is a mixed forwarder and retargets", () => {
    const root = doorsTree({
      "src/core/loose/fwd.ts": `import { now } from "../paths/index.ts";\nexport const doubled = now;\nexport { now };\n`,
      "src/cli/user.ts": `import { now } from "../core/loose/fwd.ts";\nexport const u = now;\n`,
    });
    const preview = doorsReport(runDoors(root, ["--dry-run"]));
    expect(candidateOf(preview, "src/core/loose/fwd.ts")?.kind).toBe("mixed forwarder");
    const result = runDoors(root);
    expect(result.exitCode).toBe(0);
    expect(readTree(root, "src/cli/user.ts")).toBe(USER_DOOR);
  });

  test("an inner file imported only by its shim is a candidate and the shim keeps form", () => {
    const root = doorsTree({
      "src/core/paths/inner2.ts": `export const inner2 = 1;\n`,
      "src/core/brain/inner2.ts": shim("../paths/inner2.ts"),
    });
    const result = runDoors(root, ["--dry-run"]);
    const report = doorsReport(result);
    expect(result.exitCode).toBe(0);
    expect(candidateOf(report, "src/core/paths/inner2.ts")).toMatchObject({
      kind: "inner",
      door: PATHS_DOOR,
    });
    expect(report.kept).toContainEqual({
      importer: "src/core/brain/inner2.ts",
      line: 2,
      oldTarget: "src/core/paths/inner2.ts",
      reason: "form",
      names: [],
    });
    expect(report.retargeted.map((entry) => entry.importer)).not.toContain(
      "src/core/brain/inner2.ts",
    );
  });

  test("a preview writes nothing and lists each eligible statement", () => {
    const root = doorsTree({ "src/cli/user.ts": USER });
    const before = snapshotTree(root);
    const result = runDoors(root, ["--dry-run"]);
    const report = doorsReport(result);
    expect(result.exitCode).toBe(0);
    expect(report.dryRun).toBe(true);
    expect(snapshotTree(root)).toEqual(before);
    expect(report.retargeted).toEqual([
      { importer: "src/cli/user.ts", line: 1, oldTarget: TIME_SHIM, door: PATHS_DOOR },
    ]);
    expect(report.followUps).toContain("bun run fmt");
  });

  // A read-only file refuses its write only where permissions bind the user.
  test.skipIf(CHMOD_CANNOT_DENY)(
    "a write that fails surfaces its error instead of an unreadable tree",
    () => {
      const root = doorsTree({ "src/cli/user.ts": USER });
      chmodSync(join(root, "src", "cli", "user.ts"), 0o444);
      expect(() => runDoors(root)).toThrow(/EACCES/);
    },
  );

  test("the reported line is the line where the statement starts", () => {
    const root = doorsTree({
      "src/cli/user.ts": `import {\n  now,\n} from "../core/brain/time.ts";\nexport const u = now;\n`,
    });
    const report = doorsReport(runDoors(root, ["--dry-run"]));
    expect(report.retargeted).toEqual([
      { importer: "src/cli/user.ts", line: 1, oldTarget: TIME_SHIM, door: PATHS_DOOR },
    ]);
  });

  test("an extensionless specifier resolves to the candidate file", () => {
    const root = doorsTree({
      "src/cli/user.ts": `import { now } from "../core/brain/time";\nexport const u = now;\n`,
    });
    const result = runDoors(root);
    expect(result.exitCode).toBe(0);
    expect(readTree(root, "src/cli/user.ts")).toBe(USER_DOOR);
  });

  test("a directory specifier resolves to its index file", () => {
    const root = doorsTree({
      "src/core/loose/sub/index.ts": `export { now } from "../../paths/index.ts";\n`,
      "src/cli/user.ts": `import { now } from "../core/loose/sub";\nexport const u = now;\n`,
    });
    const result = runDoors(root);
    expect(result.exitCode).toBe(0);
    expect(readTree(root, "src/cli/user.ts")).toBe(USER_DOOR);
  });

  test("a mock argument that resolves to a candidate is listed and left unchanged", () => {
    const root = doorsTree({
      "tests/user.test.ts":
        `import { mock } from "bun:test";\n` +
        `import { now } from "../src/core/brain/time.ts";\n` +
        `mock.module("../src/core/brain/time.ts", () => { return {}; });\n` +
        `export const u = now;\n`,
    });
    const result = runDoors(root);
    const report = doorsReport(result);
    expect(result.exitCode).toBe(0);
    expect(report.mocks).toEqual([
      {
        importer: "tests/user.test.ts",
        line: 3,
        oldTarget: TIME_SHIM,
        specifier: "../src/core/brain/time.ts",
      },
    ]);
    expect(readTree(root, "tests/user.test.ts")).toContain(
      `mock.module("../src/core/brain/time.ts"`,
    );
    expect(readTree(root, "tests/user.test.ts")).toContain(`from "../src/core/paths/index.ts"`);
  });
});

describe("a forwarder created by the run", () => {
  const files = {
    "src/core/loose/reexport.ts": `export { now } from "../brain/time.ts";\n`,
    "src/cli/user.ts": `import { now } from "../core/loose/reexport.ts";\nexport const u = now;\n`,
  };

  test("a filtered run retargets the re-export, reports the created forwarder and a repeat edits nothing", () => {
    const root = doorsTree(files);
    const result = runDoors(root, ["--from", TIME_SHIM]);
    const report = doorsReport(result);
    expect(result.exitCode).toBe(0);
    expect(readTree(root, "src/core/loose/reexport.ts")).toBe(
      `export { now } from "../paths/index.ts";\n`,
    );
    expect(readTree(root, "src/cli/user.ts")).toBe(files["src/cli/user.ts"]);
    expect(report.createdForwarders).toEqual(["src/core/loose/reexport.ts"]);
    const second = doorsReport(runDoors(root, ["--from", TIME_SHIM]));
    expect(second.edited).toEqual([]);
    expect(second.retargeted).toEqual([]);
    expect(readTree(root, "src/cli/user.ts")).toBe(files["src/cli/user.ts"]);
    expect(readTree(root, "src/core/loose/reexport.ts")).toBe(
      `export { now } from "../paths/index.ts";\n`,
    );
  });

  test("a file of another declared module that takes the door is no created forwarder", () => {
    const root = doorsTree({
      "src/core/sessions/module.json": declaration("domain", ["core/paths"]),
      "src/core/sessions/use.ts": `import { now } from "../brain/time.ts";\nexport const u = now;\n`,
    });
    const result = runDoors(root);
    const report = doorsReport(result);
    expect(result.exitCode).toBe(0);
    expect(readTree(root, "src/core/sessions/use.ts")).toBe(
      `import { now } from "../paths/index.ts";\nexport const u = now;\n`,
    );
    expect(report.createdForwarders).toEqual([]);
  });

  test("a door of another module never forwards from another module's door", () => {
    const text = `export { now } from "../brain/time.ts";\n`;
    const root = doorsTree({
      "src/core/sessions/module.json": declaration("domain", ["core/paths"]),
      "src/core/sessions/index.ts": text,
    });
    const result = runDoors(root);
    const report = doorsReport(result);
    expect(result.exitCode).toBe(0);
    expect(readTree(root, "src/core/sessions/index.ts")).toBe(text);
    expect(report.kept).toContainEqual({
      importer: "src/core/sessions/index.ts",
      line: 1,
      oldTarget: TIME_SHIM,
      reason: "boundary",
      names: ["now"],
    });
    expect(report.createdForwarders).toEqual([]);
  });

  test("an unfiltered run afterwards lists the created forwarder and its importer", () => {
    const root = doorsTree(files);
    expect(runDoors(root, ["--from", TIME_SHIM]).exitCode).toBe(0);
    const preview = doorsReport(runDoors(root, ["--dry-run"]));
    expect(candidateOf(preview, "src/core/loose/reexport.ts")).toMatchObject({
      kind: "forwarder",
      door: PATHS_DOOR,
    });
    expect(preview.retargeted).toContainEqual({
      importer: "src/cli/user.ts",
      line: 1,
      oldTarget: "src/core/loose/reexport.ts",
      door: PATHS_DOOR,
    });
  });
});

describe("the filters of the doors command", () => {
  test("within limits the run to importers below the given path", () => {
    const root = doorsTree({
      "src/cli/user.ts": USER,
      "tests/user.test.ts": `import { now } from "../src/core/brain/time.ts";\nexport const u = now;\n`,
    });
    const result = runDoors(root, ["--within", "tests/"]);
    const report = doorsReport(result);
    expect(result.exitCode).toBe(0);
    expect(readTree(root, "tests/user.test.ts")).toContain(`from "../src/core/paths/index.ts"`);
    expect(readTree(root, "src/cli/user.ts")).toBe(USER);
    expect(report.retargeted.map((entry) => entry.importer)).toEqual(["tests/user.test.ts"]);
  });

  test("within matches whole path segments", () => {
    const root = doorsTree({
      "src/core/brain.ts": `import { now } from "./brain/time.ts";\nexport const a = now;\n`,
      "src/core/brain/notes.ts": `import { now } from "./time.ts";\nexport const b = now;\n`,
    });
    const result = runDoors(root, ["--within", "src/core/brain"]);
    expect(result.exitCode).toBe(0);
    expect(readTree(root, "src/core/brain/notes.ts")).toBe(
      `import { now } from "../paths/index.ts";\nexport const b = now;\n`,
    );
    expect(readTree(root, "src/core/brain.ts")).toBe(
      `import { now } from "./brain/time.ts";\nexport const a = now;\n`,
    );
  });

  test("from limits the run to statements of the named candidate", () => {
    const root = doorsTree({
      "src/core/brain/other.ts": shim("../paths/time.ts"),
      "src/cli/user.ts": USER,
      "src/cli/other-user.ts": `import { now } from "../core/brain/other.ts";\nexport const u = now;\n`,
    });
    const result = runDoors(root, ["--from", TIME_SHIM]);
    const report = doorsReport(result);
    expect(result.exitCode).toBe(0);
    expect(readTree(root, "src/cli/user.ts")).toBe(USER_DOOR);
    expect(readTree(root, "src/cli/other-user.ts")).toBe(
      `import { now } from "../core/brain/other.ts";\nexport const u = now;\n`,
    );
    expect(report.retargeted.map((entry) => entry.oldTarget)).toEqual([TIME_SHIM]);
  });
});

describe("spent and invalid from filters", () => {
  test("a drained inner file and a removed path select nothing and are listed drained", () => {
    const root = doorsTree({
      "src/core/paths/inner2.ts": `export const inner2 = 1;\n`,
      "src/core/paths/local.ts": `import { inner2 } from "./inner2.ts";\nexport const mine = inner2;\n`,
    });
    const before = snapshotTree(root);
    const result = runDoors(root, [
      "--from",
      "src/core/paths/inner2.ts",
      "--from",
      "src/core/brain/gone.ts",
    ]);
    const report = doorsReport(result);
    expect(result.exitCode).toBe(0);
    expect(report.drained).toContain("src/core/paths/inner2.ts");
    expect(report.drained).toContain("src/core/brain/gone.ts");
    expect(report.edited).toEqual([]);
    expect(snapshotTree(root)).toEqual(before);
  });

  test("a directory in the filter refuses with not-candidate and writes nothing", () => {
    const root = doorsTree({ "src/cli/user.ts": USER });
    const before = snapshotTree(root);
    const result = runDoors(root, ["--from", "src/core/brain"]);
    const report = doorsReport(result);
    expect(result.exitCode).toBe(1);
    expect(report.refusals).toEqual([
      expect.objectContaining({ from: "src/core/brain", code: "not-candidate" }),
    ]);
    expect(report.drained).not.toContain("src/core/brain");
    expect(snapshotTree(root)).toEqual(before);
  });

  test("a candidate whose statements the within filter leaves out is not drained", () => {
    const root = doorsTree({ "src/cli/user.ts": USER });
    const result = runDoors(root, ["--from", TIME_SHIM, "--within", "tests"]);
    const report = doorsReport(result);
    expect(result.exitCode).toBe(0);
    expect(report.drained).not.toContain(TIME_SHIM);
    expect(report.retargeted).toEqual([]);
    expect(report.edited).toEqual([]);
    expect(readTree(root, "src/cli/user.ts")).toBe(USER);
  });

  test("a path that is no candidate refuses with not-candidate and writes nothing", () => {
    const root = doorsTree({
      "src/core/loose/plain.ts": `export const plain = 1;\n`,
      "src/cli/user.ts": USER,
    });
    const before = snapshotTree(root);
    const result = runDoors(root, ["--from", "src/core/loose/plain.ts"]);
    const report = doorsReport(result);
    expect(result.exitCode).toBe(1);
    expect(report.refusals).toEqual([
      expect.objectContaining({ from: "src/core/loose/plain.ts", code: "not-candidate" }),
    ]);
    expect(snapshotTree(root)).toEqual(before);
  });
});

describe("the candidate preview", () => {
  test("a drained shim is listed drained and a document that names it is a reference", () => {
    const root = doorsTree({
      "docs/notes.md": `See src/core/brain/time.ts for the old path.\n`,
      "native/notes.txt": `src/core/brain/time.ts\n`,
    });
    const report = doorsReport(runDoors(root, ["--dry-run"]));
    expect(candidateOf(report, TIME_SHIM)).toMatchObject({ kind: "shim", drained: true });
    expect(candidateOf(report, TIME_SHIM)?.references).toContain("docs/notes.md");
    expect(candidateOf(report, TIME_SHIM)?.references).toContain("native/notes.txt");
  });

  test("an extensionless import the command keeps counts as an importer of the candidate", () => {
    const user = `import * as time from "../src/core/brain/time";\nexport const u = time;\n`;
    const root = doorsTree({ "tests/user.test.ts": user });
    const report = doorsReport(runDoors(root, ["--dry-run"]));
    expect(report.kept).toContainEqual({
      importer: "tests/user.test.ts",
      line: 1,
      oldTarget: TIME_SHIM,
      reason: "form",
      names: [],
    });
    expect(candidateOf(report, TIME_SHIM)).toMatchObject({ importerCount: 1, drained: false });
  });

  test("a mixed forwarder is drained only by name", () => {
    const root = doorsTree({
      "src/core/loose/fwd.ts": `import { now } from "../paths/index.ts";\nexport { now };\nexport const extra = 1;\n`,
    });
    const report = doorsReport(runDoors(root, ["--dry-run"]));
    expect(candidateOf(report, "src/core/loose/fwd.ts")).toMatchObject({
      kind: "mixed forwarder",
      drained: false,
      forwardedNames: [{ name: "now", importerCount: 0, drained: true }],
    });
  });

  test("a namespace consumer keeps every forwarded name of a mixed forwarder", () => {
    const root = doorsTree({
      "src/core/loose/fwd.ts": `import { now } from "../paths/index.ts";\nexport { now };\nexport const extra = 1;\n`,
      "src/cli/user.ts": `import * as fwd from "../core/loose/fwd.ts";\nexport const u = fwd.now;\n`,
    });
    const report = doorsReport(runDoors(root, ["--dry-run"]));
    expect(candidateOf(report, "src/core/loose/fwd.ts")?.forwardedNames).toEqual([
      { name: "now", importerCount: 1, drained: false },
    ]);
  });
});

describe("review regression filters and specifiers", () => {
  test("within the repository root selects every importer", () => {
    const root = doorsTree({ "src/cli/user.ts": USER });
    const result = runDoors(root, ["--within", "."]);
    expect(result.exitCode).toBe(0);
    expect(readTree(root, "src/cli/user.ts")).toBe(USER_DOOR);
  });

  test("an extensionless outside importer makes an inner file a candidate", () => {
    const root = doorsTree({
      "src/cli/user.ts": `import { now } from "../core/paths/time";\nexport const u = now;\n`,
    });
    const result = runDoors(root, ["--from", PATHS_TIME]);
    expect(result.exitCode).toBe(0);
    expect(readTree(root, "src/cli/user.ts")).toBe(USER_DOOR);
  });

  test("a directory specifier with a trailing slash takes the door", () => {
    const root = doorsTree({
      "src/core/loose/sub/index.ts": `export { now } from "../../paths/index.ts";\n`,
      "src/cli/user.ts": `import { now } from "../core/loose/sub/";\nexport const u = now;\n`,
    });
    const result = runDoors(root);
    expect(result.exitCode).toBe(0);
    expect(readTree(root, "src/cli/user.ts")).toBe(USER_DOOR);
  });
});
