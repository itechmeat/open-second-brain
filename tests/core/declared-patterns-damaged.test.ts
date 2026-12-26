/**
 * A damaged list of declared words: the entries that can be used count, the
 * others are named by their number, and nothing throws.
 */
import { afterAll, describe, expect, test } from "bun:test";
import * as fc from "fast-check";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  declaredListSource,
  discoverConfig,
  setConfigJsonValue,
  setConfigValue,
} from "../../src/core/config.ts";
import { DECLARED_PATTERNS_SETTING } from "../../src/core/paths/index.ts";
import { declaredForExport, redactConfigMapping } from "../../src/core/egress/guard.ts";
import {
  DECLARED_LIMITS,
  type DeclaredList,
  declaredExporter,
  hideDeclaredInText,
  readDeclaredList,
  REDACTION_PLACEHOLDER,
} from "../../src/core/redactor.ts";

const folder = mkdtempSync(join(tmpdir(), "o2b-declared-"));
afterAll(() => rmSync(folder, { recursive: true, force: true }));

const numbersOf = (list: DeclaredList): number[] => list.findings.map((finding) => finding.entry);

/** What no list may hold as an entry, each named by the reason it is given. */
const DAMAGED: ReadonlyArray<readonly [unknown, string]> = [
  ["acme", "not_an_entry"],
  [null, "not_an_entry"],
  [7, "not_an_entry"],
  [["acme"], "not_an_entry"],
  [{}, "not_an_entry"],
  [{ pattern: 7 }, "not_an_entry"],
  [{ pattern: "acme", except: "x" }, "not_an_entry"],
  [{ pattern: "" }, "empty"],
  [{ pattern: "*" }, "too_few_fixed"],
  [{ pattern: "a*b*c" }, "star_place"],
  [{ pattern: "ac(me" }, "character"],
  [{ pattern: "x".repeat(DECLARED_LIMITS.patternLength + 1) }, "too_long"],
];

describe("one entry of several is damaged", () => {
  for (const [entry, problem] of DAMAGED) {
    test(`${problem}: ${JSON.stringify(entry).slice(0, 40)}`, () => {
      const list = readDeclaredList(
        JSON.stringify([{ pattern: "acme" }, entry, { pattern: "north" }]),
      );
      expect(list.findings).toEqual([{ entry: 2, problem: problem as never }]);
      expect(hideDeclaredInText("acme and north", list)).toBe("(redacted) and (redacted)");
    });
  }

  test("a damaged exception leaves its pattern in force", () => {
    const list = readDeclaredList(
      JSON.stringify([{ pattern: "acme*", except: ["a**", 7, "acme-docs"] }]),
    );
    expect(numbersOf(list)).toEqual([1, 1]);
    expect(hideDeclaredInText("acme-x acme-docs", list)).toBe("(redacted) acme-docs");
  });
});

describe("the whole value is damaged", () => {
  for (const text of ["{", "7", '"acme"', "{}", "null", "[", "acme"]) {
    test(JSON.stringify(text), () => {
      const list = readDeclaredList(text);
      expect(list.findings).toEqual([{ entry: 0, problem: "not_a_list" }]);
      expect(hideDeclaredInText("acme", list)).toBe("acme");
    });
  }

  test("nothing declared is no finding", () => {
    for (const text of [undefined, "", "  ", "[]"]) {
      expect(readDeclaredList(text)).toEqual({ rules: [], findings: [] });
    }
  });
});

describe("every list", () => {
  test("is read without a throw, and the good entries hide what they hide alone", async () => {
    const good = fc.constantFrom({ pattern: "acme*" }, { pattern: "north wind" });
    const anything = fc.oneof(
      fc.constantFrom(...DAMAGED.map(([entry]) => entry)),
      fc.jsonValue({ maxDepth: 2 }),
    );
    await fc.assert(
      fc.property(fc.array(fc.oneof(good, anything), { maxLength: 8 }), (entries) => {
        const text = "acme-x sails with the north wind";
        const list = readDeclaredList(JSON.stringify(entries));
        const sound = entries.filter(
          (entry) => readDeclaredList(JSON.stringify([entry])).findings.length === 0,
        );
        const alone = readDeclaredList(JSON.stringify(sound));
        expect(hideDeclaredInText(text, list)).toBe(hideDeclaredInText(text, alone));
        const damaged = entries.flatMap((entry, k) => (sound.includes(entry) ? [] : [k + 1]));
        expect([...new Set(numbersOf(list))]).toEqual(damaged);
      }),
      { numRuns: 400 },
    );
  });

  test("the limits of the list hold for its first entries", () => {
    const many = Array.from({ length: DECLARED_LIMITS.patterns + 2 }, (_, k) => ({
      pattern: `name${k}`,
    }));
    const list = readDeclaredList(JSON.stringify(many));
    expect(list.rules).toHaveLength(DECLARED_LIMITS.patterns);
    // Each entry behind the limit is named, for none of them is in use.
    expect(numbersOf(list)).toEqual([DECLARED_LIMITS.patterns + 1, DECLARED_LIMITS.patterns + 2]);

    const long = Array.from({ length: 30 }, (_, k) => ({ pattern: `${k}`.padEnd(90, "x") }));
    const cut = readDeclaredList(JSON.stringify(long));
    expect(cut.rules.length).toBeLessThan(long.length);
    expect(cut.findings).toEqual(
      long.slice(cut.rules.length).map((_, index) => ({
        entry: cut.rules.length + index + 1,
        problem: "list_too_long",
      })),
    );
  });
});

describe("the list in the machine configuration", () => {
  const path = join(folder, "config.yaml");
  const entries = [{ pattern: "acme*", except: ["acme-docs"] }];

  test("it comes back as it was written, and every print of the configuration hides it", () => {
    setConfigValue("agent_name", "claude", path);
    setConfigJsonValue(DECLARED_PATTERNS_SETTING, entries, path);
    const source = declaredListSource(path);
    expect(source).toEqual({ text: JSON.stringify(entries), unreadable: false });
    expect(redactConfigMapping(discoverConfig(path).data)).toEqual({
      agent_name: "claude",
      [DECLARED_PATTERNS_SETTING]: REDACTION_PLACEHOLDER,
    });
    const { hide } = declaredForExport(source);
    expect(hide("acme-x acme-docs").value).toBe("(redacted-1) acme-docs");
  });

  test("a configuration that is a folder stops nothing and is said", () => {
    const source = declaredListSource(folder);
    expect(source).toEqual({ text: undefined, unreadable: true });
    const declared = declaredForExport(source);
    expect(declared.hide("acme").value).toBe("acme");
    expect(declared.notice()).toContain("could not be read");
    const noList = declaredForExport({ text: "acme", unreadable: false }).notice();
    expect(noList).toContain("is no list, so no declared pattern was applied");
    expect(noList).not.toContain("acme");
  });

  test("a list written on lines of its own is said", () => {
    writeFileSync(path, `${DECLARED_PATTERNS_SETTING}:\n  - "acme"\n`);
    const declared = declaredForExport(declaredListSource(path));
    expect(declared.hide("acme").value).toBe("acme");
    expect(declared.notice()).toContain("is no list, so no declared pattern was applied");
  });

  test("an export says how many entries it left out and prints none of them", () => {
    writeFileSync(
      path,
      `${DECLARED_PATTERNS_SETTING}: "[{"pattern":"zz*zz*zz"},{"pattern":"acme"}]"\n`,
    );
    const declared = declaredForExport(declaredListSource(path));
    expect(declared.hide({ text: "acme", acme: 1 }).value).toEqual({
      text: "(redacted-1)",
      acme: 1,
    } as never);
    const notice = declared.notice();
    expect(notice).toContain("1 declared pattern(s)");
    expect(notice).toContain("1 name(s) of fields");
    expect(notice).not.toMatch(/zz|acme/);
    expect(declaredForExport({ text: undefined, unreadable: false }).notice()).toBe("");
  });

  test("the exporter of one command keeps its numbers", () => {
    const hide = declaredExporter(readDeclaredList(JSON.stringify([{ pattern: "acme*" }])));
    expect(hide("acme-1 acme-2").value).toBe("(redacted-1) (redacted-2)");
    expect(hide("acme-2").value).toBe("(redacted-2)");
  });
});
