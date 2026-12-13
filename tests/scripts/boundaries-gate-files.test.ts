import { describe, expect, test } from "bun:test";
import { posix, win32 } from "node:path";

import {
  baselineComponentsOfUnit,
  baselinePathOfUnit,
  entryUnit,
  parseEntryLine,
  serializeEntry,
  unitOfBaselineComponents,
} from "../../scripts/boundaries/entries.ts";
import { canonicalFiles } from "../../scripts/boundaries/gate.ts";
import { normaliseText, parseStore } from "../../scripts/boundaries/store.ts";
import type { Breach } from "../../scripts/boundaries/types.ts";

describe("entry lines", () => {
  const lines: ReadonlyArray<readonly [string, Breach]> = [
    [
      `{"rule":"Y2","file":"src/cli/a.ts","target":"src/mcp/b.ts"}`,
      { form: "edge", rule: "Y2", file: "src/cli/a.ts", target: "src/mcp/b.ts", external: false },
    ],
    [
      `{"rule":"C3","file":"src/core/x/a.ts","external":"node:child_process"}`,
      {
        form: "edge",
        rule: "C3",
        file: "src/core/x/a.ts",
        target: "node:child_process",
        external: true,
      },
    ],
    [
      `{"rule":"L4","file":"src/core/a.ts","count":1}`,
      { form: "count", rule: "L4", file: "src/core/a.ts", count: 1 },
    ],
  ];
  for (const [line, entry] of lines) {
    test(`the ${entry.form === "count" ? "count" : entry.external ? "external" : "source"} shape reads and writes the same line`, () => {
      expect(parseEntryLine(line)).toEqual(entry);
      expect(serializeEntry(entry)).toBe(line);
    });
  }

  test("a line written in any other form is no entry", () => {
    for (const line of [
      `{"file":"src/core/a.ts","rule":"L4","count":1}`,
      `{"rule":"L4","file":"src/core/a.ts","count":1.5}`,
      `{"rule":"L4","file":"src/core/a.ts","count":"1"}`,
      `{"rule":"L4","file":"","count":1}`,
      `{"rule":"Y2","file":"src/cli/a.ts","external":"node:fs"}`,
      `{"rule":"L1","file":"src/cli/a.ts","target":"src/cli/b.ts"}`,
      `["rule","L4"]`,
      ``,
    ]) {
      expect(parseEntryLine(line)).toBeNull();
    }
  });
});

describe("units from paths alone", () => {
  test("an importer outside src/ is filed under the unit of its source target, which need not exist", () => {
    const entry = parseEntryLine(
      `{"rule":"Y2","file":"tests/gone.test.ts","target":"src/core/brain/doctor/gone.ts"}`,
    )!;
    expect(entryUnit(entry)).toBe("core/brain/doctor");
  });

  test("an entry of a file directly in src/ or an outside file with an external target has no unit", () => {
    expect(entryUnit(parseEntryLine(`{"rule":"L4","file":"src/x.ts","count":1}`)!)).toBeNull();
    expect(
      entryUnit(parseEntryLine(`{"rule":"C2","file":"tests/a.ts","external":"node:process"}`)!),
    ).toBeNull();
  });

  test("where an entry of src/core/brain/doctor lies", () => {
    expect(baselinePathOfUnit("core/brain/doctor")).toBe(
      "boundaries/baseline/core/brain/doctor.jsonl",
    );
    expect(baselinePathOfUnit("core")).toBe("boundaries/baseline/core.jsonl");
    expect(baselinePathOfUnit("core/brain")).toBe("boundaries/baseline/core/brain.jsonl");
    expect(baselinePathOfUnit("cli")).toBe("boundaries/baseline/cli.jsonl");
  });

  test("the file names rule L3 gives, and no other", () => {
    expect(unitOfBaselineComponents(["cli.jsonl"])).toBe("cli");
    expect(unitOfBaselineComponents(["core.jsonl"])).toBe("core");
    expect(unitOfBaselineComponents(["core", "brain.jsonl"])).toBe("core/brain");
    expect(unitOfBaselineComponents(["core", "fs.jsonl"])).toBe("core/fs");
    expect(unitOfBaselineComponents(["core", "brain", "doctor.jsonl"])).toBe("core/brain/doctor");
    for (const components of [
      ["cli", "x.jsonl"],
      ["core", "fs", "x.jsonl"],
      ["core", "brain", "doctor", "x.jsonl"],
      ["cli.json"],
      [".jsonl"],
      ["..", "x.jsonl"],
      [],
    ]) {
      expect(unitOfBaselineComponents(components)).toBeNull();
    }
  });

  test("case 22: a platform whose separator is a backslash still gives forward slashes", () => {
    const root = win32.join("C:\\", "repo");
    for (const unit of ["cli", "core", "core/brain", "core/brain/doctor"]) {
      const components = baselineComponentsOfUnit(unit);
      const native = win32.join(root, "boundaries", "baseline", ...components);
      expect(native).toContain("\\");
      const back = win32
        .relative(win32.join(root, "boundaries", "baseline"), native)
        .split(win32.sep);
      expect(unitOfBaselineComponents(back)).toBe(unit);
      expect(baselinePathOfUnit(unit)).toBe(posix.join("boundaries", "baseline", ...components));
      expect(baselinePathOfUnit(unit)).not.toContain("\\");
    }
  });
});

describe("the canonical files", () => {
  test("entries are written into the file of their unit, sorted, each line ended by a line feed", () => {
    const entries: Breach[] = [
      { form: "count", rule: "L4", file: "src/core/a.ts", count: 1 },
      {
        form: "edge",
        rule: "Y2",
        file: "tests/a.test.ts",
        target: "src/cli/a.ts",
        external: false,
      },
      { form: "count", rule: "C2", file: "src/core/b.ts", count: 2 },
    ];
    expect(Object.fromEntries(canonicalFiles({ lines: ["rule C2", "rule L4"], entries }))).toEqual({
      "boundaries/recorded.txt": "rule C2\nrule L4\n",
      "boundaries/baseline/core.jsonl": `{"rule":"L4","file":"src/core/a.ts","count":1}\n{"rule":"C2","file":"src/core/b.ts","count":2}\n`,
      "boundaries/baseline/cli.jsonl": `{"rule":"Y2","file":"tests/a.test.ts","target":"src/cli/a.ts"}\n`,
    });
  });

  test("carriage returns before line feeds are read as line feeds; a bare one is refused", () => {
    expect(normaliseText("a\r\nb\r\n")).toBe("a\nb\n");
    expect(normaliseText("a\rb\n")).toBeNull();
    const store = parseStore(
      new Map([
        ["boundaries/recorded.txt", "rule L4\r\n"],
        ["boundaries/baseline/core.jsonl", `{"rule":"L4","file":"src/core/a.ts","count":1}\r\n`],
      ]),
    );
    expect(store.recorded.defects).toEqual([]);
    expect(store.baselineFiles[0]!.defects).toEqual([]);
    expect(store.baselineFiles[0]!.entries).toHaveLength(1);
  });

  test("a store keeps reading the other lines of a file with one it cannot read", () => {
    const store = parseStore(
      new Map([
        [
          "boundaries/baseline/core.jsonl",
          `{"rule":"L4","file":"src/core/a.ts","count":1}\nnot an entry\n{"rule":"L4","file":"src/core/b.ts","count":1}\n`,
        ],
      ]),
    );
    const file = store.baselineFiles[0]!;
    expect(file.unreadable).toBe(true);
    expect(file.entries).toHaveLength(2);
    expect(file.defects).toEqual(["line 2 is no entry"]);
  });
});
