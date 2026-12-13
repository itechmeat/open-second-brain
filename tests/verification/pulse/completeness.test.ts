/**
 * The evidence of the pulse protocol is complete for the fifteen rows of
 * the matrix (task 1.2), and the inventory names the row and the piece of
 * evidence when one is missing or miswired. Each defect is made in a copy
 * of `verification/pulse/` in a temporary directory; the tracked files are
 * never edited.
 */
import { afterAll, describe, expect, test } from "bun:test";
import { cpSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { tempDirs } from "../../helpers/temp-dir.ts";
import {
  CHECKS_FILE,
  DECISIONS_FILE,
  FAULTS_DIR,
  INVARIANTS_FILE,
  SOURCE_PACKET_FILE,
  TRACE_SIDES,
  TRACES_DIR,
  inventoryProblems,
} from "./inventory.ts";
import { CONTROL_SUFFIX, PULSE_ROWS, WITNESS_SUFFIX } from "./matrix.ts";

const PULSE_DIR = join(import.meta.dir, "..", "..", "..", "verification", "pulse");
const mkTemp = tempDirs();
afterAll(() => undefined);

/** A fresh copy of the protocol folder with `edit` applied to it. */
function copyWith(edit: (dir: string) => void): string {
  const dir = join(mkTemp("o2b-pulse-inventory-"), "pulse");
  cpSync(PULSE_DIR, dir, { recursive: true });
  edit(dir);
  return dir;
}

const rewrite = (dir: string, file: string, change: (text: string) => string): void => {
  const path = join(dir, file);
  const before = readFileSync(path, "utf8");
  const after = change(before);
  if (after === before) throw new Error(`the edit of ${file} changed nothing`);
  writeFileSync(path, after);
};

type Listed = { checks: Array<Record<string, unknown>> };
const editChecks = (dir: string, change: (list: Listed) => void): void =>
  rewrite(dir, CHECKS_FILE, (text) => {
    const list = JSON.parse(text) as Listed;
    change(list);
    return `${JSON.stringify(list, null, 2)}\n`;
  });

/** The line of a Markdown table whose first cell is `first`. */
const tableLine = (text: string, first: string): string =>
  text.split("\n").find((line) => line.startsWith(`| ${first} |`))!;

const ROW = "latestSeen";
const OTHER = "closeRank";

describe("the evidence inventory of the pulse protocol", () => {
  test("the protocol as committed has complete evidence for every row of the matrix", () => {
    expect(inventoryProblems(PULSE_DIR)).toEqual([]);
  });

  const cases: ReadonlyArray<readonly [string, (dir: string) => void, string]> = [
    [
      "a whole row removed",
      (dir) =>
        editChecks(
          dir,
          (list) =>
            void (list.checks = list.checks.filter((c) => !String(c["id"]).startsWith(ROW))),
        ),
      `${ROW}: the invariant check ${ROW} is missing from ${CHECKS_FILE}`,
    ],
    [
      "its source removed",
      (dir) =>
        rewrite(dir, INVARIANTS_FILE, (t) =>
          t.replace(
            tableLine(t, `\`${ROW}\``),
            tableLine(t, `\`${ROW}\``).replace("| S4, S7 |", "|  |"),
          ),
        ),
      `${ROW}: no source in ${INVARIANTS_FILE}`,
    ],
    [
      "an unknown source cited",
      (dir) =>
        rewrite(dir, INVARIANTS_FILE, (t) =>
          t.replace(
            tableLine(t, `\`${ROW}\``),
            tableLine(t, `\`${ROW}\``).replace("| S4, S7 |", "| S4, S70 |"),
          ),
        ),
      `${ROW}: cites the unknown source S70`,
    ],
    [
      "a quoted clause removed from the packet",
      (dir) =>
        rewrite(dir, SOURCE_PACKET_FILE, (t) =>
          t.replace("supersedes a winner from before it", "supersedes a winner"),
        ),
      `${SOURCE_PACKET_FILE}: does not quote a close that orders after that answer supersedes a winner from before it, whatever the authorities`,
    ],
    [
      "its second example removed",
      (dir) =>
        rewrite(dir, INVARIANTS_FILE, (t) =>
          t.replace(new RegExp(`\\d+\\. \`${ROW}\`\\.[\\s\\S]*?(?=\\n\\d+\\. \`)`), (pair) =>
            pair.replaceAll("Right:", "Then:"),
          ),
        ),
      `${ROW}: the pair has no second example`,
    ],
    [
      "its witness removed",
      (dir) =>
        editChecks(
          dir,
          (list) =>
            void (list.checks = list.checks.filter((c) => c["id"] !== `${ROW}${WITNESS_SUFFIX}`)),
        ),
      `${ROW}: the witness check ${ROW}${WITNESS_SUFFIX} is missing from ${CHECKS_FILE}`,
    ],
    [
      "its patch missing while the row claims conformance",
      (dir) =>
        rewrite(dir, INVARIANTS_FILE, (t) =>
          t.replace(
            tableLine(t, `\`${ROW}\``),
            tableLine(t, `\`${ROW}\``).replace("| modelled |", "| conformant |"),
          ),
        ),
      `${ROW}: conformant without its seeded fault ${FAULTS_DIR}/${ROW}.patch`,
    ],
    [
      "its trace missing while the row claims conformance",
      (dir) => {
        rewrite(dir, INVARIANTS_FILE, (t) =>
          t.replace(
            tableLine(t, `\`${ROW}\``),
            tableLine(t, `\`${ROW}\``).replace("| modelled |", "| gated |"),
          ),
        );
        mkdirSync(join(dir, FAULTS_DIR), { recursive: true });
        writeFileSync(join(dir, FAULTS_DIR, `${ROW}.patch`), "");
        mkdirSync(join(dir, TRACES_DIR), { recursive: true });
        for (const side of TRACE_SIDES.slice(1))
          writeFileSync(join(dir, TRACES_DIR, `${ROW}-${side}.json`), "{}");
      },
      `${ROW}: gated without its trace ${TRACES_DIR}/${ROW}-${TRACE_SIDES[0]}.json`,
    ],
    [
      "its bounds removed from the decisions",
      (dir) => rewrite(dir, DECISIONS_FILE, (t) => t.replace(`${tableLine(t, ROW)}\n`, "")),
      `${ROW}: no bounds in ${DECISIONS_FILE}`,
    ],
    [
      "a control cross-wired to another row",
      (dir) =>
        editChecks(dir, (list) => {
          const control = list.checks.find((c) => c["id"] === `${ROW}${CONTROL_SUFFIX}`)!;
          control["main"] = `${OTHER}Control`;
          control["file"] = `rows/${OTHER}.qnt`;
        }),
      `${ROW}: ${ROW}${CONTROL_SUFFIX} has file rows/${OTHER}.qnt, expected rows/${ROW}.qnt`,
    ],
    [
      "a bound changed",
      (dir) =>
        editChecks(dir, (list) => void (list.checks.find((c) => c["id"] === ROW)!["maxSteps"] = 3)),
      `${ROW}: ${ROW} has maxSteps 3, expected 4`,
    ],
    [
      "a bound that the decisions do not repeat",
      (dir) =>
        rewrite(dir, DECISIONS_FILE, (t) =>
          t.replace(tableLine(t, ROW), tableLine(t, ROW).replace("| 4 |", "| 5 |")),
        ),
      `${ROW}: ${DECISIONS_FILE} bounds 5 steps, ${CHECKS_FILE} 4`,
    ],
    [
      "an id duplicated",
      (dir) =>
        editChecks(
          dir,
          (list) => void list.checks.push({ ...list.checks.find((c) => c["id"] === ROW)! }),
        ),
      `${ROW}: listed 2 times in ${CHECKS_FILE}`,
    ],
    [
      "a row file without its control",
      (dir) =>
        rewrite(dir, `rows/${ROW}.qnt`, (t) =>
          t.replace(`module ${ROW}Control {`, `module ${ROW}Spare {`),
        ),
      `${ROW}: rows/${ROW}.qnt lacks module ${ROW}Control {`,
    ],
  ];

  for (const [name, edit, expected] of cases) {
    test(`names the evidence when ${name}`, () => {
      expect(inventoryProblems(copyWith(edit))).toContain(expected);
    });
  }

  test("every row of the matrix is checked, not only the one the defects use", () => {
    for (const row of PULSE_ROWS) {
      const dir = copyWith((d) =>
        editChecks(d, (list) => void (list.checks = list.checks.filter((c) => c["id"] !== row))),
      );
      expect(inventoryProblems(dir)).toContain(
        `${row}: the invariant check ${row} is missing from ${CHECKS_FILE}`,
      );
    }
  });
});
