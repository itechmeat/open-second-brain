/**
 * The loader of the pulse faults refuses every way a proof could count
 * without the defect it names (task 4.2): a patch whose context is missing
 * or stands twice, one that names another file or leaves the staging
 * directory by a relative path, a drive path or a link, a staged file
 * that already exists, a copy whose import breaks, a proof that runs out
 * of time, a report of another loaded file, and a missing patch in a
 * protocol copy. The checkout's files, and those outside the staging
 * directory, stay as they were.
 */
import { describe, expect, test } from "bun:test";
import {
  linkSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";

import { tempDirs } from "../../helpers/temp-dir.ts";
import {
  CHECKOUT_FOLD,
  FAULTS_DIR_NAME,
  FOLD_PATH,
  PATCH_EXTENSION,
  PROTOCOL_DIR,
  applyPatch,
  loadedProblem,
  parsePatch,
  proveFault,
  stageFold,
} from "./faults.ts";
import { PULSE_ROWS } from "./matrix.ts";

const mkTemp = tempDirs();
const FOLD = readFileSync(CHECKOUT_FOLD, "utf8");
const patchOfRow = (row: string): string =>
  readFileSync(join(PROTOCOL_DIR, FAULTS_DIR_NAME, `${row}${PATCH_EXTENSION}`), "utf8");

/** A patch that replaces the one line `oldLine` of the checkout's fold with `newLines`. */
function replacing(oldLine: string, ...newLines: string[]): string {
  const at = FOLD.split("\n").indexOf(oldLine) + 1;
  if (at === 0) throw new Error(`no line ${oldLine}`);
  return [
    `--- a/${FOLD_PATH}`,
    `+++ b/${FOLD_PATH}`,
    `@@ -${at},1 +${at},${newLines.length} @@`,
    `-${oldLine}`,
    ...newLines.map((l) => `+${l}`),
    "",
  ].join("\n");
}

const PREPARE = "  const prepared = prepareRecords(input);";
/** The time a test that starts children may take, as task 4.3 runs this folder. */
const CHILDREN_TIMEOUT_MS = 60_000;

describe("the loader of the pulse faults", () => {
  test("applies a patch with either line ending to the unmodified copy only", () => {
    const patch = patchOfRow("closeRank");
    const applied = applyPatch(FOLD, patch);
    expect(applied).not.toBe(FOLD);
    expect(applyPatch(FOLD, patch.replaceAll("\n", "\r\n"))).toBe(applied);
    expect(readFileSync(CHECKOUT_FOLD, "utf8")).toBe(FOLD);
  });

  test("refuses a missing and a repeated patch context", () => {
    const missing = patchOfRow("closeRank").replace(" const wins =", " const winning =");
    expect(() => applyPatch(FOLD, missing)).toThrow("is missing");
    expect(() => applyPatch(FOLD, replacing("  }", "  };"))).toThrow("times");
  });

  test("refuses a patch of another file and one that leaves the copy by a relative or a drive path", () => {
    const patch = patchOfRow("closeRank");
    for (const target of [
      "src/core/pulse/records.ts",
      `../${FOLD_PATH}`,
      `C:/${FOLD_PATH}`,
      `/${FOLD_PATH}`,
    ]) {
      const other = patch.replaceAll(`/${FOLD_PATH}`, `/${target}`);
      expect(() => parsePatch(other)).toThrow(`a patch may change ${FOLD_PATH} only`);
    }
    expect(() => parsePatch(`${patch}${patch}`)).toThrow("exactly one file");
  });

  test("refuses a staging directory that a link leads out of", () => {
    const root = mkTemp("o2b-pulse-stage-");
    const outside = mkTemp("o2b-pulse-outside-");
    symlinkSync(outside, join(root, "src"), process.platform === "win32" ? "junction" : "dir");
    expect(() => stageFold(root, patchOfRow("closeRank"))).toThrow("would leave");
    expect(readdirSync(outside)).toEqual([]);
  });

  test("refuses a staged file that already exists, leaving the file it links to as it was", () => {
    const root = mkTemp("o2b-pulse-stage-");
    const target = join(mkTemp("o2b-pulse-outside-"), "fold.ts");
    writeFileSync(target, "outside\n");
    const file = join(root, ...FOLD_PATH.split("/"));
    mkdirSync(dirname(file), { recursive: true });
    linkSync(target, file);
    expect(() => stageFold(root, patchOfRow("closeRank"))).toThrow("already exists");
    expect(readFileSync(target, "utf8")).toBe("outside\n");
  });

  test("refuses a patch that changes nothing", () => {
    const root = mkTemp("o2b-pulse-stage-");
    const same = replacing(PREPARE, PREPARE);
    expect(() => stageFold(root, same)).toThrow("changes nothing");
  });

  test(
    "refuses a copy whose import resolves to no file",
    async () => {
      const importLine = 'import { parseHlc } from "../store-engine/index.ts";';
      await expect(
        proveFault(
          "closeRank",
          replacing(importLine, 'import { parseHlc } from "../store/gone.ts";'),
        ),
      ).rejects.toThrow("could not load or run its copy");
    },
    CHILDREN_TIMEOUT_MS,
  );

  test(
    "refuses a copy that does not load",
    async () => {
      await expect(
        proveFault("closeRank", replacing(PREPARE, "  const prepared = prepareRecords(input")),
      ).rejects.toThrow("could not load or run its copy");
    },
    CHILDREN_TIMEOUT_MS,
  );

  test(
    "refuses a proof that runs out of time",
    async () => {
      await expect(
        proveFault("closeRank", replacing(PREPARE, PREPARE, "  for (;;) Math.sqrt(2);"), {
          timeoutMs: 2000,
        }),
      ).rejects.toThrow("timed out after 2000 ms");
    },
    CHILDREN_TIMEOUT_MS,
  );

  test("refuses a report of a loaded file other than the staged copy", () => {
    const staged = stageFold(mkTemp("o2b-pulse-stage-"), patchOfRow("closeRank"));
    expect(loadedProblem({ loaded: staged.file, distinct: true }, staged)).toBeNull();
    expect(loadedProblem({ loaded: CHECKOUT_FOLD, distinct: true }, staged)).toContain(
      "not the staged copy",
    );
    expect(loadedProblem({ loaded: staged.file, distinct: false }, staged)).toContain(
      "is the checkout's",
    );
  });

  test(
    "a protocol copy without one patch fails, naming its row",
    async () => {
      const protocol = mkTemp("o2b-pulse-protocol-");
      mkdirSync(join(protocol, FAULTS_DIR_NAME));
      const [missing, ...kept] = [...PULSE_ROWS].toReversed();
      for (const row of kept)
        writeFileSync(join(protocol, FAULTS_DIR_NAME, `${row}${PATCH_EXTENSION}`), patchOfRow(row));
      const proc = Bun.spawn(
        [process.execPath, join(import.meta.dir, "faults.ts"), "--protocol", protocol],
        {
          stdout: "pipe",
          stderr: "pipe",
        },
      );
      const [stderr, code] = await Promise.all([new Response(proc.stderr).text(), proc.exited]);
      expect(code).toBe(1);
      expect(stderr).toContain(`the seeded fault of ${missing} is missing`);
      expect(readFileSync(CHECKOUT_FOLD, "utf8")).toBe(FOLD);
    },
    CHILDREN_TIMEOUT_MS,
  );
});
