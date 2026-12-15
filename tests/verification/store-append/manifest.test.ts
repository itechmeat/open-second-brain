/**
 * The manifest of the kept store append traces: exact keys, one sorted
 * entry per kept file, a pinned backend and a sample count, and no option
 * that conflicts with a key or repeats.
 */
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import {
  CHECK_MODE,
  DERIVE_GROUPS,
  ENTRY_KEYS,
  keptFiles,
  MANIFEST_FILE,
  PINNED_BACKEND,
  propertyOf,
  readManifest,
  TraceError,
  traceMode,
  TRACES_DIR,
  validateManifest,
  WRITE_MODE,
  type ManifestEntry,
} from "./traces.ts";

const KEPT = JSON.parse(readFileSync(join(TRACES_DIR, MANIFEST_FILE), "utf8")) as ManifestEntry[];
const FILES = keptFiles();
const TAKEOVER = KEPT.findIndex((e) => e.file === "concurrentStamps-takeover.itf.json");

/** The kept manifest with entry `index` replaced by `change` of it. */
function withEntry(index: number, change: (e: Record<string, unknown>) => Record<string, unknown>) {
  return KEPT.map((e, i) => (i === index ? change({ ...e }) : e));
}

describe("the kept manifest", () => {
  test("lists every kept trace once, sorted by file, with exact keys", () => {
    const entries = readManifest();
    expect(entries.map((e) => e.file)).toEqual(FILES);
    for (const entry of KEPT) expect(Object.keys(entry).toSorted()).toEqual([...ENTRY_KEYS]);
    for (const entry of entries) {
      expect(entry.args).toContain(PINNED_BACKEND);
      expect(entry.args.some((a) => a.startsWith("--max-samples="))).toBe(true);
    }
  });

  test("puts every entry in exactly one derivation group", () => {
    for (const entry of KEPT) {
      const groups = Object.values(DERIVE_GROUPS).filter((properties) =>
        properties.includes(propertyOf(entry.file)),
      );
      expect(groups.length).toBe(1);
    }
  });

  test("names a witness trace of each of the five properties", () => {
    const properties = new Set(KEPT.map((e) => propertyOf(e.file)));
    expect([...properties].toSorted()).toEqual([
      "concurrentStamps",
      "pendingBody",
      "replyOrder",
      "restartStamps",
      "unheldBatch",
    ]);
  });
});

describe("a manifest is refused", () => {
  const refusals: ReadonlyArray<readonly [string, unknown, RegExp]> = [
    ["that is not an array", { entries: KEPT }, /not an array/],
    ["with an extra key", withEntry(0, (e) => ({ ...e, note: "x" })), /has the keys/],
    ["with a missing key", withEntry(0, ({ seed: _seed, ...rest }) => rest), /has the keys/],
    ["with a seed that is not a decimal string", withEntry(0, (e) => ({ ...e, seed: 7 })), /seed/],
    ["with a leading zero in the seed", withEntry(0, (e) => ({ ...e, seed: "07" })), /seed/],
    ["with a bound of zero", withEntry(0, (e) => ({ ...e, maxSteps: 0 })), /maxSteps/],
    [
      "with a model outside the protocol",
      withEntry(0, (e) => ({ ...e, model: "verification/pulse/merge.qnt" })),
      /model/,
    ],
    [
      "with a backslash in the model path",
      withEntry(0, (e) => ({ ...e, model: "verification\\store-append\\model.qnt" })),
      /model/,
    ],
    [
      "with a file name that carries a folder",
      withEntry(0, (e) => ({ ...e, file: "sub/x.itf.json" })),
      /file/,
    ],
    [
      "with an option that sets a key",
      withEntry(0, (e) => ({ ...e, args: [...(e["args"] as string[]), "--seed=9"] })),
      /conflicts with a key/,
    ],
    [
      "with an option given twice",
      withEntry(0, (e) => ({ ...e, args: [...(e["args"] as string[]), "--max-samples=2"] })),
      /given twice/,
    ],
    [
      "without the pinned backend",
      withEntry(0, (e) => ({
        ...e,
        args: (e["args"] as string[]).map((a) => (a === PINNED_BACKEND ? "--backend=rust" : a)),
      })),
      /backend is not pinned/,
    ],
    [
      "without a sample count",
      withEntry(0, (e) => ({
        ...e,
        args: (e["args"] as string[]).filter((a) => !a.startsWith("--max-samples=")),
      })),
      /no sample count/,
    ],
    [
      "that keeps another check's run under the takeover file",
      withEntry(TAKEOVER, (e) => ({
        ...e,
        seed: "3",
        args: (e["args"] as string[]).map((a) =>
          a.startsWith("--invariant=") ? "--invariant=concurrentStampsUnreached" : a,
        ),
      })),
      /invariant is not the one of the check concurrentStamps-takeover/,
    ],
    [
      "with a module other than its check's",
      withEntry(TAKEOVER, (e) => ({ ...e, main: "replyOrderModel" })),
      /main is not the module/,
    ],
    [
      "with a bound other than its check's",
      withEntry(TAKEOVER, (e) => ({ ...e, maxSteps: 9 })),
      /maxSteps is not the bound/,
    ],
    [
      "with a model other than its check's",
      withEntry(TAKEOVER, (e) => ({ ...e, model: "verification/store-append/controls.qnt" })),
      /model is not the one of the check/,
    ],
    [
      "without an invariant",
      withEntry(TAKEOVER, (e) => ({
        ...e,
        args: (e["args"] as string[]).filter((a) => !a.startsWith("--invariant=")),
      })),
      /invariant is not the one/,
    ],
    ["with an entry listed twice", [KEPT[0], ...KEPT], /not sorted by file, or lists/],
    ["out of order", [...KEPT].toReversed(), /not sorted by file/],
  ];
  for (const [name, value, message] of refusals) {
    test(name, () => {
      expect(() => validateManifest(value, FILES)).toThrow(message);
    });
  }

  test("whose file names no witness check of the protocol", () => {
    const renamed = KEPT.map((e) =>
      e.file === "unheldBatch-witness.itf.json" ? { ...e, file: "unheldBatch-extra.itf.json" } : e,
    );
    expect(() =>
      validateManifest(
        renamed,
        renamed.map((e) => e.file),
      ),
    ).toThrow(/names no witness check/);
    const control = KEPT.map((e) =>
      e.file === "unheldBatch-witness.itf.json"
        ? { ...e, file: "unheldBatch-control.itf.json" }
        : e,
    );
    expect(() =>
      validateManifest(
        control,
        control.map((e) => e.file),
      ),
    ).toThrow(/names no witness check/);
  });

  test("that lists a file the folder does not keep, or misses one it keeps", () => {
    expect(() => validateManifest(KEPT, FILES.slice(1))).toThrow(/listed but missing/);
    expect(() => validateManifest(KEPT, [...FILES, "zzz-extra.itf.json"])).toThrow(
      /kept but not listed/,
    );
  });
});

describe("the command line", () => {
  test("takes exactly one of --write and --check", () => {
    expect(traceMode([WRITE_MODE])).toBe(WRITE_MODE);
    expect(traceMode([CHECK_MODE])).toBe(CHECK_MODE);
    for (const argv of [[], ["--out"], [CHECK_MODE, WRITE_MODE], [CHECK_MODE, "--dir"]]) {
      expect(() => traceMode(argv)).toThrow(TraceError);
    }
  });
});
