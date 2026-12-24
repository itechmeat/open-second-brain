import { describe, expect, test } from "bun:test";

import type { ModuleReport } from "../../scripts/boundaries/report.ts";
import { callerGate } from "../helpers/boundaries-callers-fixture.ts";
import { check, gateFixtures, read, run, update, write } from "../helpers/boundaries-gate.ts";
import { tempDirs } from "../helpers/temp-dir.ts";

const fixtures = gateFixtures(tempDirs());
const { recorded } = callerGate(fixtures);
const { copyOf } = fixtures;

const REASONS = "boundaries/callers/reasons.jsonl";
const INNER = "src/core/fs/read.ts";
const COMMAND = "src/cli/inner.ts";
const TOOL = "src/mcp/inner.ts";
const HOOK = "hooks/inner.ts";

const takes = (path: string): string =>
  `import { read } from "${path}";\nexport const taken = read;\n`;

const IMPORT = `import { read } from "../core/fs/read.ts";\n`;
const SYNCHRONOUS = `${IMPORT}export function taken() {\n  return read;\n}\n`;
const ASYNCHRONOUS = `${IMPORT}export async function taken() {\n  return read;\n}\n`;

/** Three callers with one recorded inner edge each. */
const BASE = recorded({
  "package-files.txt": `# Maximum packed size: 1 bytes\n# Maximum unpacked size: 1 bytes\n${HOOK}\n`,
  [COMMAND]: takes("../core/fs/read.ts"),
  [TOOL]: takes("../core/fs/read.ts"),
  [HOOK]: takes("../src/core/fs/read.ts"),
});

const line = (file: string, reason: string, route?: string, basis?: string): string =>
  JSON.stringify({ file, target: INNER, reason, route, basis });

const ROOM = line(COMMAND, "room", COMMAND, "computed");
const AT_LOAD = line(TOOL, "at-load");

function withReasons(...lines: ReadonlyArray<string>): string {
  const root = copyOf(BASE);
  write(root, { [REASONS]: lines.map((entry) => `${entry}\n`).join("") });
  return root;
}

function reportOf(root: string): ModuleReport {
  const result = run(root, ["--report", "--json"]);
  expect(result.stderr).toBe("");
  expect(result.code).toBe(0);
  return JSON.parse(result.stdout) as ModuleReport;
}

describe("the reason of a recorded inner edge of a caller", () => {
  test("a file with a line for some edges passes, and an edge without one does not fail", () => {
    expect(check(withReasons(ROOM, AT_LOAD), BASE).findings).toEqual([]);
    expect(check(BASE, BASE).findings).toEqual([]);
  });

  test("every reason of the five is read, and room with either basis", () => {
    for (const reason of ["at-load", "condition", "shim"]) {
      expect(check(withReasons(line(COMMAND, reason))).findings).toEqual([]);
    }
    for (const basis of ["measured", "computed"]) {
      expect(check(withReasons(line(COMMAND, "room", COMMAND, basis))).findings).toEqual([]);
    }
    const root = withReasons(line(COMMAND, "sync"));
    write(root, { [COMMAND]: SYNCHRONOUS });
    expect(check(root).findings).toEqual([]);
  });

  test("at-load and sync hold only while the caller uses the name in that place", () => {
    for (const [reason, text] of [
      ["at-load", SYNCHRONOUS],
      ["at-load", ASYNCHRONOUS],
      ["sync", takes("../core/fs/read.ts")],
      ["sync", ASYNCHRONOUS],
    ] as const) {
      const root = withReasons(line(COMMAND, reason));
      write(root, { [COMMAND]: text });
      expect(check(root).findings).toEqual([
        `stale D1 ${REASONS} -> ${INNER}: ${COMMAND} uses it no more in the place the reason ${reason} names; run bun run boundaries:update -- --base origin/main`,
      ]);
      expect(update(root).code).toBe(0);
      expect(check(root).findings).toEqual([]);
      expect(reportOf(root).callers["cli"]).toMatchObject({ innerWithoutReason: 1 });
    }
  });

  test("room holds only while its route is a file of the tree", () => {
    const gone = "src/cli/renamed.ts";
    const root = withReasons(line(COMMAND, "room", gone, "measured"), AT_LOAD);
    expect(check(root).findings).toEqual([
      `stale D1 ${REASONS} -> ${INNER}: ${COMMAND} has the reason room for the route ${gone}, which is no file of the tree; run bun run boundaries:update -- --base origin/main`,
    ]);
    const named = copyOf(root);
    write(named, { [REASONS]: `${line(COMMAND, "room", HOOK, "measured")}\n${AT_LOAD}\n` });
    expect(check(named).findings).toEqual([]);
    expect(update(root).code).toBe(0);
    expect(read(root, REASONS)).toBe(`${AT_LOAD}\n`);
    expect(check(root).findings).toEqual([]);
  });

  test("an unknown reason and a line of another form are refused, and the update writes nothing", () => {
    for (const bad of [
      line(COMMAND, "later"),
      line(COMMAND, "room"),
      line(COMMAND, "room", "", "computed"),
      line(COMMAND, "room", COMMAND),
      line(COMMAND, "room", COMMAND, "guessed"),
      line(COMMAND, "shim", undefined, "computed"),
      line(COMMAND, "shim", COMMAND),
      JSON.stringify({ target: INNER, file: COMMAND, reason: "shim" }),
      JSON.stringify({ file: COMMAND, reason: "shim" }),
      "room",
    ]) {
      const root = withReasons(bad);
      const result = check(root);
      expect(result.findings).toEqual([
        `malformed - ${REASONS}: line 1 is no reason of an inner edge; write {"file","target","reason"} with the reason at-load, sync, condition or shim, or the reason room with its "route" and the "basis" measured or computed`,
      ]);
      expect(update(root).code).toBe(1);
      expect(read(root, REASONS)).toBe(`${bad}\n`);
    }
  });

  test("a line twice and lines out of order are refused, and the update orders them", () => {
    const root = withReasons(AT_LOAD, ROOM);
    expect(check(root).findings).toEqual([
      `malformed - ${REASONS}: holds its lines out of order; run bun run boundaries:update -- --base origin/main`,
    ]);
    expect(update(root).code).toBe(0);
    expect(read(root, REASONS)).toBe(`${ROOM}\n${AT_LOAD}\n`);
    expect(check(withReasons(ROOM, ROOM)).findings).toHaveLength(1);
  });

  test("a line whose edge has ended is stale until the update removes it", () => {
    const root = withReasons(ROOM, AT_LOAD);
    write(root, { [COMMAND]: takes("../core/fs/index.ts") });
    expect(update(copyOf(root)).code).toBe(0);
    expect(check(root, BASE).findings).toContain(
      `stale D1 ${REASONS} -> ${INNER}: ${COMMAND} imports it no more; run bun run boundaries:update -- --base origin/main`,
    );
    expect(update(root, BASE).code).toBe(0);
    expect(read(root, REASONS)).toBe(`${AT_LOAD}\n`);
    expect(check(root, BASE).findings).toEqual([]);
  });

  test("a line for a test is stale, since a test is no caller", () => {
    const file = "tests/inner.test.ts";
    const root = recorded({ [file]: takes("../src/core/fs/read.ts") });
    write(root, { [REASONS]: `${line(file, "shim")}\n` });
    expect(check(root).findings).toHaveLength(1);
  });
});

describe("the reasons in the report", () => {
  test("the edges are counted by reason, and those without one apart", () => {
    const { callers } = reportOf(withReasons(ROOM, AT_LOAD));
    expect(callers["cli"]).toMatchObject({ innerByReason: { room: 1 }, innerWithoutReason: 0 });
    expect(callers["mcp"]).toMatchObject({
      innerByReason: { "at-load": 1 },
      innerWithoutReason: 0,
    });
    expect(callers["hooks"]).toMatchObject({ innerByReason: {}, innerWithoutReason: 1 });
  });

  test("the text form gives both sums", () => {
    const text = run(withReasons(ROOM, AT_LOAD), ["--report"]).stdout;
    expect(text).toMatch(/^callers\.cli: .*, innerWithoutReason 0$/m);
    expect(text).toMatch(/^callers\.hooks: .*, innerWithoutReason 1$/m);
    expect(text).toMatch(/^callers\.mcp: .*, inner\.at-load 1, innerWithoutReason 0$/m);
  });
});
