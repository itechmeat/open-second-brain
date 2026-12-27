import { describe, expect, test } from "bun:test";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";

import { APALACHE_VERSION, verifyModels } from "../../scripts/verify-models.ts";
import { CHECK_TIMEOUT_MS, type CheckerCall } from "../../scripts/verification/runner.ts";
import type { CheckerOutcome } from "../../scripts/verification/verdict.ts";
import { tempDirs } from "../helpers/temp-dir.ts";
import {
  CONTROL_MODULE_SUFFIX,
  PULSE_PROTOCOL,
  PULSE_ROWS,
  WITNESS_NAME_SUFFIX,
  pulseMatrixChecks,
} from "../verification/pulse/matrix.ts";

const mkTemp = tempDirs();
const REPO_ROOT = join(import.meta.dir, "..", "..");

const PASS_OUT = "[ok] No violation found (3000ms).\n";
/** The cross mark Quint prints before a violated definition. */
const CROSS = String.fromCodePoint(0x274c);
const violationOut = (name: string) =>
  `[violation] Found an issue (2900ms).\n  ${CROSS} ${name}\nerror: found a counterexample\n`;
const ONE_STATE = `{"states":[{"holders":{"#set":["a"]}}]}`;

type Behaviour = "PASS" | "FAIL" | "INCONCLUSIVE" | "TIMEOUT" | "THROW" | "FAIL-NO-TRACE";

/** A stand-in for Quint: answers each call by its index, records every call. */
function standIn(answer: (call: CheckerCall, index: number) => Behaviour) {
  const calls: CheckerCall[] = [];
  const checker = async (call: CheckerCall): Promise<CheckerOutcome> => {
    const index = calls.length;
    calls.push(call);
    expect(existsSync(call.itfPath)).toBe(false);
    switch (answer(call, index)) {
      case "PASS":
        return { exitCode: 0, stdout: PASS_OUT, stderr: "" };
      case "FAIL":
        writeFileSync(call.itfPath, ONE_STATE);
        return { exitCode: 1, stdout: violationOut(call.name), stderr: "" };
      case "FAIL-NO-TRACE":
        return { exitCode: 1, stdout: violationOut(call.name), stderr: "" };
      case "TIMEOUT":
        writeFileSync(join(call.cwd, "partial.txt"), "x");
        return { exitCode: null, stdout: "", stderr: "" };
      case "THROW":
        throw new Error("cannot start");
      default:
        return { exitCode: 1, stdout: "error: Argument error\n", stderr: "" };
    }
  };
  return { calls, checker };
}

/** The control modules of the settlement report, each named by its fault. */
const SETTLEMENT_CONTROLS: ReadonlySet<string> = new Set([
  "askNobody",
  "dropFirst",
  "markAfter",
  "skipVerdict",
]);

/** The control modules of the two models of the shared process, each named by its fault. */
const SHARED_CONTROLS: ReadonlySet<string> = new Set([
  "anyFile",
  "asksOnce",
  "blindIdle",
  "drainHoldsLock",
  "endClears",
  "handOverEnds",
  "lateTurn",
  "noQuestion",
  "oneStart",
  "sentAgain",
  "startLeaves",
]);

/**
 * The behaviour a correct sample, a correct pulse protocol and a correct
 * store append, store migration, rule lifecycle, dream owner, secret
 * custody, settlement report and shared process model have. The store's out-of-assumption
 * control `concurrentStampsStale` is named apart from its single-rule
 * controls; the settlement report and the shared process name their controls by
 * their fault and their witnesses, like the sample, by what never happens.
 */
const EXPECTED_WORDS = (call: CheckerCall): Behaviour =>
  call.name.startsWith("never") ||
  call.main === "unguardedClaim" ||
  SETTLEMENT_CONTROLS.has(call.main) ||
  SHARED_CONTROLS.has(call.main) ||
  call.main === "concurrentStampsStale" ||
  call.main.endsWith(CONTROL_MODULE_SUFFIX) ||
  call.name.endsWith(WITNESS_NAME_SUFFIX)
    ? "FAIL"
    : "PASS";

interface Entry {
  id: string;
  kind: string;
  file: string;
  main: string;
  name: string;
  maxSteps: number;
  guards?: string;
  part?: number;
}

const SAMPLE: Entry[] = [
  { id: "inv", kind: "invariant", file: "model.qnt", main: "m", name: "safe", maxSteps: 4 },
  {
    id: "ctl",
    kind: "control",
    file: "controls.qnt",
    main: "unguardedClaim",
    name: "safe",
    maxSteps: 4,
    guards: "inv",
  },
  {
    id: "wit",
    kind: "witness",
    file: "model.qnt",
    main: "m",
    name: "neverHeld",
    maxSteps: 4,
    guards: "inv",
  },
];

function rootWith(protocols: Record<string, unknown>): string {
  const root = mkTemp("o2b-verify-run-");
  mkdirSync(join(root, "verification"));
  for (const [name, list] of Object.entries(protocols)) {
    const dir = join(root, "verification", name);
    mkdirSync(dir);
    writeFileSync(join(dir, "model.qnt"), "module m {}\n");
    writeFileSync(join(dir, "controls.qnt"), "module bad {}\n");
    if (list !== undefined) {
      writeFileSync(
        join(dir, "checks.json"),
        typeof list === "string" ? list : JSON.stringify(list),
      );
    }
  }
  return root;
}

async function run(
  argv: string[],
  root: string,
  answer: (call: CheckerCall, index: number) => Behaviour = EXPECTED_WORDS,
  env = {},
) {
  const { calls, checker } = standIn(answer);
  const result = await verifyModels([...argv, "--root", root, "--json"], {
    checker,
    env,
    cwd: root,
  });
  return { ...result, calls, json: JSON.parse(result.output) as typeof result.report };
}

describe("lists and selections refused before any check", () => {
  const without = (field: keyof Entry) =>
    SAMPLE.map((entry, index) => {
      if (index !== 0) return entry;
      const copy: Record<string, unknown> = { ...entry };
      delete copy[field];
      return copy;
    });
  const cases: Array<[string, Record<string, unknown>]> = [
    ["no protocol", {}],
    ["a protocol without a list", { a: undefined }],
    ["a list that is not JSON", { a: "{" }],
    ["an empty list", { a: { checks: [] } }],
    ["an unknown top key", { a: { checks: SAMPLE, more: 1 } }],
    ["a missing field", { a: { checks: without("main") } }],
    ["an unknown field", { a: { checks: [{ ...SAMPLE[0], extra: 1 }, ...SAMPLE.slice(1)] } }],
    [
      "guards on an invariant",
      { a: { checks: [{ ...SAMPLE[0], guards: "inv" }, ...SAMPLE.slice(1)] } },
    ],
    [
      "an unknown kind",
      { a: { checks: [{ ...SAMPLE[0], kind: "liveness" }, ...SAMPLE.slice(1)] } },
    ],
    ["a repeated id", { a: { checks: [...SAMPLE, { ...SAMPLE[1] }] } }],
    ["a missing model", { a: { checks: SAMPLE.map((e) => ({ ...e, file: "gone.qnt" })) } }],
    [
      "a model path with a backslash",
      { a: { checks: SAMPLE.map((e) => ({ ...e, file: "x\\model.qnt" })) } },
    ],
    [
      "a model path outside",
      { a: { checks: SAMPLE.map((e) => ({ ...e, file: "../model.qnt" })) } },
    ],
    ["a zero bound", { a: { checks: SAMPLE.map((e) => ({ ...e, maxSteps: 0 })) } }],
    ["a fractional bound", { a: { checks: SAMPLE.map((e) => ({ ...e, maxSteps: 1.5 })) } }],
    ["an invariant alone", { a: { checks: [SAMPLE[0]] } }],
    ["an invariant without a witness", { a: { checks: SAMPLE.slice(0, 2) } }],
    [
      "a control at a smaller bound",
      { a: { checks: [SAMPLE[0], { ...SAMPLE[1], maxSteps: 3 }, SAMPLE[2]] } },
    ],
    [
      "a guard that names no invariant",
      { a: { checks: [SAMPLE[0], { ...SAMPLE[1], guards: "wit" }, SAMPLE[2]] } },
    ],
    [
      "a part on some checks only",
      { a: { checks: [{ ...SAMPLE[0], part: 1 }, ...SAMPLE.slice(1)] } },
    ],
    ["a part that is no number", { a: { checks: SAMPLE.map((e) => ({ ...e, part: "1" })) } }],
    ["a part of null", { a: { checks: SAMPLE.map((e) => ({ ...e, part: null })) } }],
    ["a part of zero", { a: { checks: SAMPLE.map((e) => ({ ...e, part: 0 })) } }],
    ["parts that do not begin at 1", { a: { checks: SAMPLE.map((e) => ({ ...e, part: 2 })) } }],
    [
      "a control in another part than its invariant",
      { a: { checks: SAMPLE.map((e, index) => ({ ...e, part: index === 1 ? 2 : 1 })) } },
    ],
    ["an invalid later list", { a: { checks: SAMPLE }, b: { checks: [SAMPLE[0]] } }],
    ["a control alone with a null guard", { a: { checks: [{ ...SAMPLE[1], guards: null }] } }],
    [
      "a model path below a file",
      { a: { checks: SAMPLE.map((e) => ({ ...e, file: "model.qnt/child.qnt" })) } },
    ],
  ];
  test.each(cases)("%s", async (_name, protocols) => {
    const result = await run([], rootWith(protocols));
    expect(result.exitCode).toBe(2);
    expect(result.json.error).not.toBeNull();
    expect(result.calls).toEqual([]);
  });

  test("a model whose name starts with two dots stays inside the protocol", async () => {
    const root = rootWith({ a: { checks: SAMPLE.map((e) => ({ ...e, file: "..model.qnt" })) } });
    writeFileSync(join(root, "verification", "a", "..model.qnt"), "module m {}\n");
    const result = await run([], root);
    expect(result.json.error).toBeNull();
    expect(result.calls).toHaveLength(SAMPLE.length);
  });

  test("a missing verification folder", async () => {
    const result = await run([], mkTemp("o2b-verify-empty-"));
    expect([result.exitCode, result.calls.length]).toEqual([2, 0]);
  });

  test.each([
    [["--only", "missing"]],
    [["--only", ".."]],
    [["--only", "."]],
    [["--only", "a/b"]],
    [["--only", "C:a"]],
    [["--only", "a", "--self-test"]],
    [["--only"]],
    [["--bogus"]],
  ])("the arguments %p", async (argv) => {
    const result = await run(argv, rootWith({ a: { checks: SAMPLE } }));
    expect([result.exitCode, result.calls.length]).toEqual([2, 0]);
  });

  test("a protocol linked from outside verification", async () => {
    const root = rootWith({ a: { checks: SAMPLE } });
    const outside = rootWith({ b: { checks: SAMPLE } });
    const type = process.platform === "win32" ? "junction" : "dir";
    symlinkSync(join(outside, "verification", "b"), join(root, "verification", "b"), type);
    expect((await run([], root)).exitCode).toBe(2);
    expect((await run(["--only", "b"], root)).exitCode).toBe(2);
    const only = await run(["--only", "a"], root);
    expect([only.exitCode, only.calls.length]).toEqual([0, 3]);
  });

  test("a model reached through a linked folder that leaves the protocol", async () => {
    const root = rootWith({ a: { checks: SAMPLE.map((e) => ({ ...e, file: "sub/model.qnt" })) } });
    const outside = mkTemp("o2b-verify-outside-");
    writeFileSync(join(outside, "model.qnt"), "module m {}\n");
    const type = process.platform === "win32" ? "junction" : "dir";
    symlinkSync(outside, join(root, "verification", "a", "sub"), type);
    const result = await run([], root);
    expect([result.exitCode, result.calls.length]).toEqual([2, 0]);
    expect(result.json.error).not.toBeNull();
  });

  test("a dangling link under verification", async () => {
    const root = rootWith({ a: { checks: SAMPLE } });
    const type = process.platform === "win32" ? "junction" : "dir";
    symlinkSync(join(root, "gone"), join(root, "verification", "z"), type);
    for (const argv of [[], ["--only", "z"]]) {
      const result = await run(argv, root);
      expect([result.exitCode, result.calls.length]).toEqual([2, 0]);
      expect(result.json.error).not.toBeNull();
    }
  });
});

describe("runs with a stand-in checker", () => {
  test("each check once, in list order, isolated and cleaned up", async () => {
    const root = rootWith({ a: { checks: SAMPLE }, b: { checks: SAMPLE } });
    const result = await run([], root, EXPECTED_WORDS, { FORCE_COLOR: "1", KEEP: "yes" });
    expect(result.exitCode).toBe(0);
    expect(result.json.checks.map((c) => `${c.protocol}/${c.id}:${c.actual}`)).toEqual([
      "a/inv:PASS",
      "a/ctl:FAIL",
      "a/wit:FAIL",
      "b/inv:PASS",
      "b/ctl:FAIL",
      "b/wit:FAIL",
    ]);
    const paths = result.calls.map((call) => call.itfPath);
    expect(new Set(paths).size).toBe(6);
    const temps = result.calls.map((call) => call.env["TMPDIR"]!);
    expect(new Set(temps).size).toBe(6);
    expect(temps.map((temp) => dirname(temp))).toEqual(paths.map((path) => dirname(path)));
    for (const call of result.calls) {
      expect(call.env["NO_COLOR"]).toBe("1");
      expect(call.env["FORCE_COLOR"]).toBeUndefined();
      expect(call.env["KEEP"]).toBe("yes");
      expect(call.env["APALACHE_VERSION"]).toBe(APALACHE_VERSION);
      expect(existsSync(call.itfPath)).toBe(false);
      expect(existsSync(dirname(call.cwd))).toBe(false);
    }
    expect(readdirSync(join(root, "verification", "a")).toSorted()).toEqual([
      "checks.json",
      "controls.qnt",
      "model.qnt",
    ]);
  });

  test("a list in parts: each part alone, all of them without a part, and no part that is not there", async () => {
    const second = SAMPLE.map((entry) => ({
      ...entry,
      id: `${entry.id}-2`,
      ...(entry.guards === undefined ? {} : { guards: `${entry.guards}-2` }),
      part: 2,
    }));
    const first = SAMPLE.map((entry) => ({ ...entry, part: 1 }));
    const root = rootWith({ a: { checks: [...first, ...second] }, b: { checks: SAMPLE } });
    const ids = async (only: string) => {
      const result = await run(["--only", only], root);
      return [result.exitCode, result.json.checks.map((check) => check.id)];
    };
    expect(await ids("a.1")).toEqual([0, ["inv", "ctl", "wit"]]);
    expect(await ids("a.2")).toEqual([0, ["inv-2", "ctl-2", "wit-2"]]);
    expect(await ids("a")).toEqual([0, ["inv", "ctl", "wit", "inv-2", "ctl-2", "wit-2"]]);
    for (const only of ["a.3", "a.0", "b.1", "c.1", "../a.1", `${"a".repeat(5000)}.1`])
      expect(await ids(only)).toEqual([2, []]);
  });

  test("every check runs under the one declared limit of six minutes", async () => {
    const root = rootWith({ a: { checks: SAMPLE } });
    const result = await run([], root);
    expect(result.exitCode).toBe(0);
    expect(CHECK_TIMEOUT_MS).toBe(360_000);
    expect(result.calls.map((call) => call.timeoutMs)).toEqual([
      CHECK_TIMEOUT_MS,
      CHECK_TIMEOUT_MS,
      CHECK_TIMEOUT_MS,
    ]);
  });

  test("a trace and then a violation without one", async () => {
    const root = rootWith({ a: { checks: SAMPLE } });
    const result = await run([], root, (_call, index) => (index === 1 ? "FAIL" : "FAIL-NO-TRACE"));
    expect(result.json.checks.map((c) => c.actual)).toEqual([
      "INCONCLUSIVE",
      "FAIL",
      "INCONCLUSIVE",
    ]);
    expect(result.exitCode).toBe(1);
  });

  test.each([
    [
      "a passing control",
      (c: CheckerCall) => (c.main === "unguardedClaim" ? "PASS" : EXPECTED_WORDS(c)),
      ["a/ctl"],
    ],
    [
      "a passing witness",
      (c: CheckerCall) => (c.name === "neverHeld" ? "PASS" : EXPECTED_WORDS(c)),
      ["a/wit"],
    ],
    [
      "a failing invariant",
      (c: CheckerCall) => (c.main === "m" && c.name === "safe" ? "FAIL" : EXPECTED_WORDS(c)),
      ["a/inv"],
    ],
    [
      "a timeout",
      (c: CheckerCall) => (c.main === "m" && c.name === "safe" ? "TIMEOUT" : EXPECTED_WORDS(c)),
      ["a/inv"],
    ],
    ["a failed start everywhere", () => "THROW", ["a/inv", "a/ctl", "a/wit"]],
    [
      "an inconclusive witness",
      (c: CheckerCall) => (c.name === "neverHeld" ? "INCONCLUSIVE" : EXPECTED_WORDS(c)),
      ["a/wit"],
    ],
  ] as const)("%s fails the run and is named, without a retry", async (_name, answer, named) => {
    const root = rootWith({ a: { checks: SAMPLE } });
    const result = await run([], root, answer as (c: CheckerCall) => Behaviour);
    expect(result.exitCode).toBe(1);
    expect(result.calls).toHaveLength(3);
    expect(result.json.mismatches.map((m) => m.split(":")[0])).toEqual([...named]);
    for (const call of result.calls) expect(existsSync(dirname(call.cwd))).toBe(false);
  });

  test("a failing invariant keeps its streams and its trace after the scratch is gone", async () => {
    const root = rootWith({ a: { checks: SAMPLE } });
    const failing = (c: CheckerCall): Behaviour =>
      c.main === "m" && c.name === "safe" ? "FAIL" : EXPECTED_WORDS(c);
    const result = await run([], root, failing);
    expect(result.exitCode).toBe(1);
    for (const call of result.calls) expect(existsSync(dirname(call.cwd))).toBe(false);
    expect(result.json.checks.map((c) => [c.id, c.actual, c.evidence])).toEqual([
      ["inv", "FAIL", { exitCode: 1, stdout: violationOut("safe"), stderr: "", trace: ONE_STATE }],
      ["ctl", "FAIL", null],
      ["wit", "FAIL", null],
    ]);
    const text = await verifyModels(["--root", root], {
      checker: standIn(failing).checker,
      env: {},
      cwd: root,
    });
    expect(text.output).toContain(
      `evidence of a/inv: exit 1\n  stdout:\n    [violation] Found an issue (2900ms).\n`,
    );
    expect(text.output).toContain(`  stderr: none\n  trace:\n    ${ONE_STATE}\n`);
  });

  test("an inconclusive control keeps what the checker printed, with no trace", async () => {
    const root = rootWith({ a: { checks: SAMPLE } });
    const result = await run([], root, (c) =>
      c.main === "unguardedClaim" ? "INCONCLUSIVE" : EXPECTED_WORDS(c),
    );
    expect(result.json.checks.map((c) => c.evidence)).toEqual([
      null,
      { exitCode: 1, stdout: "error: Argument error\n", stderr: "", trace: null },
      null,
    ]);
  });
});

/** The protocol of the toolchain proof. */
const SAMPLE_PROTOCOL = "sample";

/** The sample's three checks as the runner reports them. */
const SAMPLE_ROWS: ReadonlyArray<ReadonlyArray<string | number>> = [
  ["sample", "one-holder", "invariant", "atMostOneHolder", 6, "PASS", "PASS"],
  ["sample", "one-holder-control", "control", "atMostOneHolder", 6, "FAIL", "FAIL"],
  ["sample", "one-holder-witness", "witness", "neverHeld", 6, "FAIL", "FAIL"],
];

/** The protocol of the store append model. */
const STORE_APPEND_PROTOCOL = "store-append";

/** The store append checks (`verification/store-append/checks.json`) as the runner reports them. */
const STORE_APPEND_ROWS: ReadonlyArray<ReadonlyArray<string | number>> = [
  ["store-append", "unheldBatch", "invariant", "unheldBatch", 7, "PASS", "PASS"],
  ["store-append", "unheldBatch-control", "control", "unheldBatch", 7, "FAIL", "FAIL"],
  ["store-append", "unheldBatch-witness", "witness", "unheldBatchUnreached", 7, "FAIL", "FAIL"],
  ["store-append", "restartStamps", "invariant", "restartStamps", 9, "PASS", "PASS"],
  ["store-append", "restartStamps-control", "control", "restartStamps", 9, "FAIL", "FAIL"],
  ["store-append", "restartStamps-witness", "witness", "restartStampsUnreached", 9, "FAIL", "FAIL"],
  ["store-append", "concurrentStamps", "invariant", "concurrentStamps", 10, "PASS", "PASS"],
  ["store-append", "concurrentStamps-control", "control", "concurrentStamps", 10, "FAIL", "FAIL"],
  [
    "store-append",
    "concurrentStamps-assumption",
    "control",
    "concurrentStamps",
    10,
    "FAIL",
    "FAIL",
  ],
  [
    "store-append",
    "concurrentStamps-witness",
    "witness",
    "concurrentStampsUnreached",
    10,
    "FAIL",
    "FAIL",
  ],
  [
    "store-append",
    "concurrentStamps-takeover",
    "witness",
    "shardTakeoverUnreached",
    10,
    "FAIL",
    "FAIL",
  ],
  ["store-append", "replyOrder", "invariant", "replyOrder", 7, "PASS", "PASS"],
  ["store-append", "replyOrder-control", "control", "replyOrder", 7, "FAIL", "FAIL"],
  ["store-append", "replyOrder-witness", "witness", "replyOrderUnreached", 7, "FAIL", "FAIL"],
  ["store-append", "pendingBody", "invariant", "pendingBody", 5, "PASS", "PASS"],
  ["store-append", "pendingBody-control", "control", "pendingBody", 5, "FAIL", "FAIL"],
  ["store-append", "pendingBody-witness", "witness", "pendingBodyUnreached", 5, "FAIL", "FAIL"],
];

/** The store migration checks (`verification/store-migration/checks.json`) as the runner reports them. */
const STORE_MIGRATION_PROTOCOL = "store-migration";

const STORE_MIGRATION_ROWS: ReadonlyArray<ReadonlyArray<string | number>> = [
  ["store-migration", "gateHeld", "invariant", "gateHeld", 3, "PASS", "PASS"],
  ["store-migration", "gateHeld-control", "control", "gateHeld", 3, "FAIL", "FAIL"],
  ["store-migration", "gateHeld-witness", "witness", "gateHeldUnreached", 3, "FAIL", "FAIL"],
  ["store-migration", "oneRunnerPerVault", "invariant", "oneRunnerPerVault", 3, "PASS", "PASS"],
  [
    "store-migration",
    "oneRunnerPerVault-control",
    "control",
    "oneRunnerPerVault",
    3,
    "FAIL",
    "FAIL",
  ],
  [
    "store-migration",
    "oneRunnerPerVault-witness",
    "witness",
    "oneRunnerPerVaultUnreached",
    3,
    "FAIL",
    "FAIL",
  ],
  ["store-migration", "backupBeforeImport", "invariant", "backupBeforeImport", 4, "PASS", "PASS"],
  [
    "store-migration",
    "backupBeforeImport-control",
    "control",
    "backupBeforeImport",
    4,
    "FAIL",
    "FAIL",
  ],
  [
    "store-migration",
    "backupBeforeImport-witness",
    "witness",
    "backupBeforeImportUnreached",
    4,
    "FAIL",
    "FAIL",
  ],
  ["store-migration", "importOnce", "invariant", "importOnce", 3, "PASS", "PASS"],
  ["store-migration", "importOnce-control", "control", "importOnce", 3, "FAIL", "FAIL"],
  ["store-migration", "importOnce-witness", "witness", "importOnceUnreached", 3, "FAIL", "FAIL"],
  [
    "store-migration",
    "laterMachineWaitsForCut",
    "invariant",
    "laterMachineWaitsForCut",
    4,
    "PASS",
    "PASS",
  ],
  [
    "store-migration",
    "laterMachineWaitsForCut-control",
    "control",
    "laterMachineWaitsForCut",
    4,
    "FAIL",
    "FAIL",
  ],
  [
    "store-migration",
    "laterMachineWaitsForCut-witness",
    "witness",
    "laterMachineWaitsForCutUnreached",
    4,
    "FAIL",
    "FAIL",
  ],
  [
    "store-migration",
    "removalAfterVerifiedCopy",
    "invariant",
    "removalAfterVerifiedCopy",
    4,
    "PASS",
    "PASS",
  ],
  [
    "store-migration",
    "removalAfterVerifiedCopy-control",
    "control",
    "removalAfterVerifiedCopy",
    4,
    "FAIL",
    "FAIL",
  ],
  [
    "store-migration",
    "removalAfterVerifiedCopy-witness",
    "witness",
    "removalAfterVerifiedCopyUnreached",
    4,
    "FAIL",
    "FAIL",
  ],
  [
    "store-migration",
    "removalWaitsForCohort",
    "invariant",
    "removalWaitsForCohort",
    4,
    "PASS",
    "PASS",
  ],
  [
    "store-migration",
    "removalWaitsForCohort-control",
    "control",
    "removalWaitsForCohort",
    4,
    "FAIL",
    "FAIL",
  ],
  [
    "store-migration",
    "removalWaitsForCohort-witness",
    "witness",
    "removalWaitsForCohortUnreached",
    4,
    "FAIL",
    "FAIL",
  ],
  ["store-migration", "nothingLeavesUnkept", "invariant", "nothingLeavesUnkept", 5, "PASS", "PASS"],
  [
    "store-migration",
    "nothingLeavesUnkept-control",
    "control",
    "nothingLeavesUnkept",
    5,
    "FAIL",
    "FAIL",
  ],
  [
    "store-migration",
    "nothingLeavesUnkept-witness",
    "witness",
    "nothingLeavesUnkeptUnreached",
    5,
    "FAIL",
    "FAIL",
  ],
  [
    "store-migration",
    "lateLinesBeforeRemoval",
    "invariant",
    "lateLinesBeforeRemoval",
    4,
    "PASS",
    "PASS",
  ],
  [
    "store-migration",
    "lateLinesBeforeRemoval-control",
    "control",
    "lateLinesBeforeRemoval",
    4,
    "FAIL",
    "FAIL",
  ],
  [
    "store-migration",
    "lateLinesBeforeRemoval-witness",
    "witness",
    "lateLinesBeforeRemovalUnreached",
    4,
    "FAIL",
    "FAIL",
  ],
  ["store-migration", "lateLinesOnce", "invariant", "lateLinesOnce", 4, "PASS", "PASS"],
  ["store-migration", "lateLinesOnce-control", "control", "lateLinesOnce", 4, "FAIL", "FAIL"],
  [
    "store-migration",
    "lateLinesOnce-witness",
    "witness",
    "lateLinesOnceUnreached",
    4,
    "FAIL",
    "FAIL",
  ],
  ["store-migration", "rollbackOnce", "invariant", "rollbackOnce", 4, "PASS", "PASS"],
  ["store-migration", "rollbackOnce-control", "control", "rollbackOnce", 4, "FAIL", "FAIL"],
  [
    "store-migration",
    "rollbackOnce-witness",
    "witness",
    "rollbackOnceUnreached",
    4,
    "FAIL",
    "FAIL",
  ],
  [
    "store-migration",
    "rollbackRestoresWhole",
    "invariant",
    "rollbackRestoresWhole",
    5,
    "PASS",
    "PASS",
  ],
  [
    "store-migration",
    "rollbackRestoresWhole-control",
    "control",
    "rollbackRestoresWhole",
    5,
    "FAIL",
    "FAIL",
  ],
  [
    "store-migration",
    "rollbackRestoresWhole-witness",
    "witness",
    "rollbackRestoresWholeUnreached",
    5,
    "FAIL",
    "FAIL",
  ],
];

/** The protocol of the rule lifecycle model. */
const RULE_LIFECYCLE_PROTOCOL = "rule-lifecycle";

/** The 32 rule lifecycle checks (`verification/rule-lifecycle/checks.json`) as the runner reports them. */
const RULE_LIFECYCLE_ROWS: ReadonlyArray<ReadonlyArray<string | number>> = [
  ["rule-lifecycle", "retireKeeps", "invariant", "retireKeeps", 3, "PASS", "PASS"],
  ["rule-lifecycle", "retireKeeps-control", "control", "retireKeeps", 3, "FAIL", "FAIL"],
  ["rule-lifecycle", "retireKeeps-witness", "witness", "retireKeepsUnreached", 3, "FAIL", "FAIL"],
  ["rule-lifecycle", "retiredStays", "invariant", "retiredStays", 3, "PASS", "PASS"],
  ["rule-lifecycle", "retiredStays-control", "control", "retiredStays", 3, "FAIL", "FAIL"],
  ["rule-lifecycle", "retiredStays-witness", "witness", "retiredStaysUnreached", 3, "FAIL", "FAIL"],
  ["rule-lifecycle", "ownerWins", "invariant", "ownerWins", 3, "PASS", "PASS"],
  ["rule-lifecycle", "ownerWins-control", "control", "ownerWins", 3, "FAIL", "FAIL"],
  ["rule-lifecycle", "ownerWins-witness", "witness", "ownerWinsUnreached", 3, "FAIL", "FAIL"],
  ["rule-lifecycle", "mergeOnce", "invariant", "mergeOnce", 4, "PASS", "PASS"],
  ["rule-lifecycle", "mergeOnce-control", "control", "mergeOnce", 4, "FAIL", "FAIL"],
  ["rule-lifecycle", "mergeOnce-witness", "witness", "mergeOnceUnreached", 4, "FAIL", "FAIL"],
  ["rule-lifecycle", "chainTip", "invariant", "chainTip", 3, "PASS", "PASS"],
  ["rule-lifecycle", "chainTip-control", "control", "chainTip", 3, "FAIL", "FAIL"],
  ["rule-lifecycle", "chainTip-witness", "witness", "chainTipUnreached", 3, "FAIL", "FAIL"],
  ["rule-lifecycle", "stateOnly", "invariant", "stateOnly", 3, "PASS", "PASS"],
  ["rule-lifecycle", "stateOnly-control", "control", "stateOnly", 3, "FAIL", "FAIL"],
  ["rule-lifecycle", "stateOnly-witness", "witness", "stateOnlyUnreached", 3, "FAIL", "FAIL"],
  ["rule-lifecycle", "strikeGate", "invariant", "strikeGate", 3, "PASS", "PASS"],
  ["rule-lifecycle", "strikeGate-control", "control", "strikeGate", 3, "FAIL", "FAIL"],
  ["rule-lifecycle", "strikeGate-witness", "witness", "strikeGateUnreached", 3, "FAIL", "FAIL"],
  ["rule-lifecycle", "stateAsOne", "invariant", "stateAsOne", 3, "PASS", "PASS"],
  ["rule-lifecycle", "stateAsOne-control", "control", "stateAsOne", 3, "FAIL", "FAIL"],
  ["rule-lifecycle", "stateAsOne-witness", "witness", "stateAsOneUnreached", 3, "FAIL", "FAIL"],
  ["rule-lifecycle", "restoreMatches", "invariant", "restoreMatches", 5, "PASS", "PASS"],
  ["rule-lifecycle", "restoreMatches-control", "control", "restoreMatches", 5, "FAIL", "FAIL"],
  [
    "rule-lifecycle",
    "restoreMatches-witness",
    "witness",
    "restoreMatchesUnreached",
    5,
    "FAIL",
    "FAIL",
  ],
  ["rule-lifecycle", "retiredStays-create", "witness", "createUnreached", 3, "FAIL", "FAIL"],
  ["rule-lifecycle", "mergeOnce-limitA", "witness", "limitAUnreached", 4, "FAIL", "FAIL"],
  ["rule-lifecycle", "mergeOnce-limitB", "witness", "limitBUnreached", 4, "FAIL", "FAIL"],
  ["rule-lifecycle", "retiredStays-limitC", "witness", "limitCUnreached", 3, "FAIL", "FAIL"],
  ["rule-lifecycle", "mergeOnce-limitD", "witness", "limitDUnreached", 4, "FAIL", "FAIL"],
];

/** The protocol of the capture outbox model. */
const CAPTURE_OUTBOX_PROTOCOL = "capture-outbox";

/** The 31 capture outbox checks (`verification/capture-outbox/checks.json`) as the runner reports them. */
const CAPTURE_OUTBOX_ROWS: ReadonlyArray<ReadonlyArray<string | number>> = [
  ["capture-outbox", "noEventLost-first-end", "invariant", "noEventLost", 8, "PASS", "PASS"],
  ["capture-outbox", "noEventLost-control-removal", "control", "noEventLost", 8, "FAIL", "FAIL"],
  [
    "capture-outbox",
    "noEventLost-first-end-witness",
    "witness",
    "neverLeftAfterRefusal",
    8,
    "FAIL",
    "FAIL",
  ],
  ["capture-outbox", "noEventLost-interrupted", "invariant", "noEventLost", 8, "PASS", "PASS"],
  [
    "capture-outbox",
    "noEventLost-control-refused-fact",
    "control",
    "noEventLost",
    8,
    "FAIL",
    "FAIL",
  ],
  [
    "capture-outbox",
    "noEventLost-interrupted-witness",
    "witness",
    "neverLeftAfterRefusal",
    8,
    "FAIL",
    "FAIL",
  ],
  ["capture-outbox", "noEventLost-parked-start", "invariant", "noEventLost", 8, "PASS", "PASS"],
  [
    "capture-outbox",
    "noEventLost-control-parked-start",
    "control",
    "noEventLost",
    8,
    "FAIL",
    "FAIL",
  ],
  [
    "capture-outbox",
    "noEventLost-parked-start-witness",
    "witness",
    "neverLaterEndLeft",
    8,
    "FAIL",
    "FAIL",
  ],
  ["capture-outbox", "noEventLost-two-ends", "invariant", "noEventLost", 8, "PASS", "PASS"],
  ["capture-outbox", "noEventLost-control-lost-start", "control", "noEventLost", 8, "FAIL", "FAIL"],
  [
    "capture-outbox",
    "noEventLost-two-ends-witness",
    "witness",
    "neverLaterEndLeft",
    8,
    "FAIL",
    "FAIL",
  ],
  ["capture-outbox", "oneLinePerEvent", "invariant", "oneLinePerEvent", 8, "PASS", "PASS"],
  [
    "capture-outbox",
    "oneLinePerEvent-control-no-look",
    "control",
    "oneLinePerEvent",
    8,
    "FAIL",
    "FAIL",
  ],
  [
    "capture-outbox",
    "oneLinePerEvent-control-second-attempt",
    "control",
    "oneLinePerEvent",
    8,
    "FAIL",
    "FAIL",
  ],
  [
    "capture-outbox",
    "oneLinePerEvent-control-worker-lock",
    "control",
    "oneLinePerEvent",
    8,
    "FAIL",
    "FAIL",
  ],
  [
    "capture-outbox",
    "oneLinePerEvent-control-event-lock",
    "control",
    "oneLinePerEvent",
    8,
    "FAIL",
    "FAIL",
  ],
  [
    "capture-outbox",
    "oneLinePerEvent-control-late-end",
    "control",
    "oneLinePerEvent",
    8,
    "FAIL",
    "FAIL",
  ],
  ["capture-outbox", "oneLinePerEvent-witness", "witness", "neverFoundLine", 8, "FAIL", "FAIL"],
  [
    "capture-outbox",
    "oneLinePerEvent-witness-second-firing",
    "witness",
    "neverSecondFiring",
    8,
    "FAIL",
    "FAIL",
  ],
  ["capture-outbox", "refusalParksNothing", "invariant", "refusalParksNothing", 8, "PASS", "PASS"],
  [
    "capture-outbox",
    "refusalParksNothing-control-refusal",
    "control",
    "refusalParksNothing",
    8,
    "FAIL",
    "FAIL",
  ],
  [
    "capture-outbox",
    "refusalParksNothing-witness",
    "witness",
    "neverRefusedToTheLimit",
    8,
    "FAIL",
    "FAIL",
  ],
  ["capture-outbox", "endPartsRun", "invariant", "endPartsRun", 8, "PASS", "PASS"],
  ["capture-outbox", "endPartsRun-control-found-line", "control", "endPartsRun", 8, "FAIL", "FAIL"],
  [
    "capture-outbox",
    "endPartsRun-control-later-firing",
    "control",
    "endPartsRun",
    8,
    "FAIL",
    "FAIL",
  ],
  ["capture-outbox", "endPartsRun-witness", "witness", "neverEndLeftAfterCrash", 8, "FAIL", "FAIL"],
  ["capture-outbox", "runningSessionKept", "invariant", "runningSessionKept", 8, "PASS", "PASS"],
  [
    "capture-outbox",
    "runningSessionKept-control-resume",
    "control",
    "runningSessionKept",
    8,
    "FAIL",
    "FAIL",
  ],
  [
    "capture-outbox",
    "runningSessionKept-control-early-look",
    "control",
    "runningSessionKept",
    8,
    "FAIL",
    "FAIL",
  ],
  ["capture-outbox", "runningSessionKept-witness", "witness", "neverOmitted", 8, "FAIL", "FAIL"],
];

/** The protocol of the dream owner model. */
const DREAM_OWNER_PROTOCOL = "dream-owner";

/** The 24 dream owner checks (`verification/dream-owner/checks.json`) as the runner reports them. */
const DREAM_OWNER_ROWS: ReadonlyArray<ReadonlyArray<string | number>> = [
  ["dream-owner", "convergence", "invariant", "convergence", 10, "PASS", "PASS"],
  ["dream-owner", "convergence-control", "control", "convergence", 10, "FAIL", "FAIL"],
  ["dream-owner", "convergence-witness", "witness", "convergenceUnreached", 10, "FAIL", "FAIL"],
  ["dream-owner", "localGate", "invariant", "localGateSound", 10, "PASS", "PASS"],
  ["dream-owner", "localGate-control", "control", "localGateSound", 10, "FAIL", "FAIL"],
  ["dream-owner", "localGate-witness", "witness", "localGateUnreached", 10, "FAIL", "FAIL"],
  ["dream-owner", "quiescentAgreement", "invariant", "quiescentAgreement", 10, "PASS", "PASS"],
  [
    "dream-owner",
    "quiescentAgreement-control",
    "control",
    "quiescentAgreement",
    10,
    "FAIL",
    "FAIL",
  ],
  [
    "dream-owner",
    "quiescentAgreement-witness",
    "witness",
    "quiescentUnreached",
    10,
    "FAIL",
    "FAIL",
  ],
  ["dream-owner", "handoverContinuity", "invariant", "handoverContinuity", 10, "PASS", "PASS"],
  [
    "dream-owner",
    "handoverContinuity-control",
    "control",
    "handoverContinuity",
    10,
    "FAIL",
    "FAIL",
  ],
  ["dream-owner", "handoverContinuity-witness", "witness", "handoverUnreached", 10, "FAIL", "FAIL"],
  ["dream-owner", "handoverContinuity-crash", "witness", "crashUnreached", 10, "FAIL", "FAIL"],
  ["dream-owner", "localGate-start-control", "control", "localGateSound", 10, "FAIL", "FAIL"],
  [
    "dream-owner",
    "localGate-start-witness",
    "witness",
    "startRefusedUnreached",
    10,
    "FAIL",
    "FAIL",
  ],
  ["dream-owner", "quiescentAgreement-split", "witness", "supersededUnreached", 10, "FAIL", "FAIL"],
  [
    "dream-owner",
    "handoverContinuity-admission",
    "witness",
    "admissionWaitUnreached",
    10,
    "FAIL",
    "FAIL",
  ],
  ["dream-owner", "convergenceArrival", "invariant", "convergenceArrival", 10, "PASS", "PASS"],
  [
    "dream-owner",
    "convergenceArrival-control",
    "control",
    "convergenceArrival",
    10,
    "FAIL",
    "FAIL",
  ],
  ["dream-owner", "convergenceArrival-witness", "witness", "arrivalUnreached", 10, "FAIL", "FAIL"],
  ["dream-owner", "releaseSound", "invariant", "releaseSound", 10, "PASS", "PASS"],
  ["dream-owner", "releaseSound-control", "control", "releaseSound", 10, "FAIL", "FAIL"],
  ["dream-owner", "releaseSound-witness", "witness", "releaseNoneUnreached", 10, "FAIL", "FAIL"],
  ["dream-owner", "releaseSound-unread", "witness", "releaseUnreadUnreached", 10, "FAIL", "FAIL"],
];

const DREAM_QUEUE_PROTOCOL = "dream-queue";

/** The 10 late answer checks (`verification/dream-queue/checks.json`) as the runner reports them. */
const DREAM_QUEUE_ROWS: ReadonlyArray<ReadonlyArray<string | number>> = [
  ["dream-queue", "applyFresh", "invariant", "applyFresh", 10, "PASS", "PASS"],
  ["dream-queue", "applyFresh-control", "control", "applyFresh", 10, "FAIL", "FAIL"],
  ["dream-queue", "applyFresh-witness", "witness", "goneAtApplyUnreached", 10, "FAIL", "FAIL"],
  ["dream-queue", "applyFresh-between", "witness", "removedBetweenUnreached", 10, "FAIL", "FAIL"],
  ["dream-queue", "applyOnce", "invariant", "applyOnce", 10, "PASS", "PASS"],
  ["dream-queue", "applyOnce-control", "control", "applyOnce", 10, "FAIL", "FAIL"],
  ["dream-queue", "applyOnce-witness", "witness", "finishedAgainUnreached", 10, "FAIL", "FAIL"],
  ["dream-queue", "privateNote", "invariant", "privateNote", 10, "PASS", "PASS"],
  ["dream-queue", "privateNote-control", "control", "privateNote", 10, "FAIL", "FAIL"],
  ["dream-queue", "privateNote-witness", "witness", "sharedBeforeUnreached", 10, "FAIL", "FAIL"],
];

/** The protocol of the note revision model. */
const NOTE_REVISION_PROTOCOL = "note-revision";

/** The 13 note revision checks (`verification/note-revision/checks.json`) as the runner reports them. */
const NOTE_REVISION_ROWS: ReadonlyArray<ReadonlyArray<string | number>> = [
  ["note-revision", "namedRevision", "invariant", "namedRevision", 10, "PASS", "PASS"],
  ["note-revision", "namedRevision-control", "control", "namedRevision", 10, "FAIL", "FAIL"],
  [
    "note-revision",
    "namedRevision-witness",
    "witness",
    "namedAppliedUnreached",
    10,
    "FAIL",
    "FAIL",
  ],
  ["note-revision", "namedRevision-gap", "witness", "saveReplacedUnreached", 10, "FAIL", "FAIL"],
  ["note-revision", "oneWinner", "invariant", "oneWinner", 12, "PASS", "PASS"],
  ["note-revision", "oneWinner-control", "control", "oneWinner", 12, "FAIL", "FAIL"],
  ["note-revision", "oneWinner-witness", "witness", "oneRefusedUnreached", 12, "FAIL", "FAIL"],
  ["note-revision", "oneWinner-back", "witness", "cameBackUnreached", 12, "FAIL", "FAIL"],
  ["note-revision", "oneWinner-overtaken", "witness", "overtakenUnreached", 12, "FAIL", "FAIL"],
  ["note-revision", "oneWinner-early", "witness", "overtakenEarlyUnreached", 12, "FAIL", "FAIL"],
  ["note-revision", "refusalKeeps", "invariant", "refusalKeeps", 12, "PASS", "PASS"],
  ["note-revision", "refusalKeeps-control", "control", "refusalKeeps", 12, "FAIL", "FAIL"],
  ["note-revision", "refusalKeeps-witness", "witness", "refusedLastUnreached", 12, "FAIL", "FAIL"],
];

/** The protocol of the observed work model. */
const OBSERVED_WORK_PROTOCOL = "observed-work";

/** The 10 observed work checks (`verification/observed-work/checks.json`) as the runner reports them. */
const OBSERVED_WORK_ROWS: ReadonlyArray<ReadonlyArray<string | number>> = [
  ["observed-work", "oneOpenCard", "invariant", "oneOpenCard", 8, "PASS", "PASS"],
  ["observed-work", "oneOpenCard-control", "control", "oneOpenCard", 8, "FAIL", "FAIL"],
  ["observed-work", "oneOpenCard-witness", "witness", "neverJoined", 8, "FAIL", "FAIL"],
  ["observed-work", "doneIsCommitted", "invariant", "doneIsCommitted", 8, "PASS", "PASS"],
  ["observed-work", "doneIsCommitted-control", "control", "doneIsCommitted", 8, "FAIL", "FAIL"],
  [
    "observed-work",
    "doneIsCommitted-unread-control",
    "control",
    "doneIsCommitted",
    8,
    "FAIL",
    "FAIL",
  ],
  ["observed-work", "doneIsCommitted-witness", "witness", "neverClosed", 8, "FAIL", "FAIL"],
  ["observed-work", "handsOff", "invariant", "handsOff", 8, "PASS", "PASS"],
  ["observed-work", "handsOff-control", "control", "handsOff", 8, "FAIL", "FAIL"],
  ["observed-work", "handsOff-witness", "witness", "neverHeldBack", 8, "FAIL", "FAIL"],
];

/** The protocol of the secret custody model. */
const SECRET_CUSTODY_PROTOCOL = "secret-custody";

/** The 13 secret custody checks (`verification/secret-custody/checks.json`) as the runner reports them. */
const SECRET_CUSTODY_ROWS: ReadonlyArray<ReadonlyArray<string | number>> = [
  ["secret-custody", "invocationAuthority", "invariant", "invocationAuthority", 8, "PASS", "PASS"],
  [
    "secret-custody",
    "invocationAuthority-control",
    "control",
    "invocationAuthority",
    8,
    "FAIL",
    "FAIL",
  ],
  [
    "secret-custody",
    "invocationAuthority-witness",
    "witness",
    "invocationGuardUnreached",
    8,
    "FAIL",
    "FAIL",
  ],
  ["secret-custody", "protectionClean", "invariant", "protectionClean", 8, "PASS", "PASS"],
  ["secret-custody", "protectionClean-control", "control", "protectionClean", 8, "FAIL", "FAIL"],
  [
    "secret-custody",
    "protectionClean-witness",
    "witness",
    "protectionUnreached",
    8,
    "FAIL",
    "FAIL",
  ],
  ["secret-custody", "credentialAuthority", "invariant", "credentialAuthority", 8, "PASS", "PASS"],
  [
    "secret-custody",
    "credentialAuthority-control",
    "control",
    "credentialAuthority",
    8,
    "FAIL",
    "FAIL",
  ],
  [
    "secret-custody",
    "credentialAuthority-witness",
    "witness",
    "credentialUnreached",
    8,
    "FAIL",
    "FAIL",
  ],
  ["secret-custody", "credentialAuthority-end", "witness", "tokenEndUnreached", 8, "FAIL", "FAIL"],
  ["secret-custody", "credentialScope", "invariant", "credentialScope", 8, "PASS", "PASS"],
  ["secret-custody", "credentialScope-control", "control", "credentialScope", 8, "FAIL", "FAIL"],
  ["secret-custody", "credentialScope-witness", "witness", "scopeUnreached", 8, "FAIL", "FAIL"],
];

/** The pulse matrix (`tests/verification/pulse/matrix.ts`) as the runner reports it when every word is expected. */
const PULSE_MATRIX_ROWS: ReadonlyArray<ReadonlyArray<string | number>> = pulseMatrixChecks().map(
  (c) => [c.protocol, c.id, c.kind, c.name, c.maxSteps, c.expected, c.expected],
);

const rowsOf = (
  checks: ReadonlyArray<{
    protocol: string;
    id: string;
    kind: string;
    name: string;
    maxSteps: number;
    expected: string;
    actual: string;
  }>,
): Array<Array<string | number>> =>
  checks.map((c) => [c.protocol, c.id, c.kind, c.name, c.maxSteps, c.expected, c.actual]);

/** The protocol of the settlement report model. */
const SETTLEMENT_REPORT_PROTOCOL = "settlement-report";

/** The settlement report checks (`verification/settlement-report/checks.json`) as the runner reports them. */
const SETTLEMENT_REPORT_ROWS: ReadonlyArray<ReadonlyArray<string | number>> = [
  ["settlement-report", "after-settled", "invariant", "reportAfterSettled", 10, "PASS", "PASS"],
  [
    "settlement-report",
    "after-settled-control",
    "control",
    "reportAfterSettled",
    10,
    "FAIL",
    "FAIL",
  ],
  ["settlement-report", "after-settled-witness", "witness", "neverReported", 10, "FAIL", "FAIL"],
  ["settlement-report", "once", "invariant", "reportOnce", 10, "PASS", "PASS"],
  ["settlement-report", "once-control", "control", "reportOnce", 10, "FAIL", "FAIL"],
  ["settlement-report", "once-witness", "witness", "neverTwoLooked", 10, "FAIL", "FAIL"],
  ["settlement-report", "not-lost", "invariant", "reportNotLost", 10, "PASS", "PASS"],
  ["settlement-report", "not-lost-control", "control", "reportNotLost", 10, "FAIL", "FAIL"],
  [
    "settlement-report",
    "not-lost-witness",
    "witness",
    "neverReportedAfterCrash",
    10,
    "FAIL",
    "FAIL",
  ],
  ["settlement-report", "only-asked", "invariant", "reportOnlyAsked", 10, "PASS", "PASS"],
  ["settlement-report", "only-asked-control", "control", "reportOnlyAsked", 10, "FAIL", "FAIL"],
  ["settlement-report", "only-asked-witness", "witness", "neverSettledUnasked", 10, "FAIL", "FAIL"],
];

/** The protocol of the shared process's session model. */
const SHARED_SESSION_PROTOCOL = "shared-process-session";

/** The shared process's session checks (`verification/shared-process-session/checks.json`) as the runner reports them. */
const SHARED_SESSION_ROWS: ReadonlyArray<ReadonlyArray<string | number>> = [
  ["shared-process-session", "lost-once", "invariant", "lostOnce", 9, "PASS", "PASS"],
  ["shared-process-session", "lost-once-control", "control", "lostOnce", 9, "FAIL", "FAIL"],
  [
    "shared-process-session",
    "lost-once-witness",
    "witness",
    "neverLostAfterRun",
    9,
    "FAIL",
    "FAIL",
  ],
  [
    "shared-process-session",
    "not-run-is-not-run",
    "invariant",
    "notRunIsNotRun",
    8,
    "PASS",
    "PASS",
  ],
  [
    "shared-process-session",
    "not-run-is-not-run-control",
    "control",
    "notRunIsNotRun",
    8,
    "FAIL",
    "FAIL",
  ],
  [
    "shared-process-session",
    "not-run-is-not-run-witness",
    "witness",
    "neverToldNotRun",
    8,
    "FAIL",
    "FAIL",
  ],
  ["shared-process-session", "idle-keeps", "invariant", "idleKeeps", 8, "PASS", "PASS"],
  ["shared-process-session", "idle-keeps-control", "control", "idleKeeps", 8, "FAIL", "FAIL"],
  [
    "shared-process-session",
    "idle-keeps-witness",
    "witness",
    "neverAskedWhileFree",
    8,
    "FAIL",
    "FAIL",
  ],
  [
    "shared-process-session",
    "kept-until-its-end",
    "invariant",
    "keptUntilItsEnd",
    8,
    "PASS",
    "PASS",
  ],
  [
    "shared-process-session",
    "kept-until-its-end-control",
    "control",
    "keptUntilItsEnd",
    8,
    "FAIL",
    "FAIL",
  ],
  [
    "shared-process-session",
    "kept-until-its-end-witness",
    "witness",
    "neverTwoServe",
    8,
    "FAIL",
    "FAIL",
  ],
];

/** The protocol of the shared process's start model. */
const SHARED_START_PROTOCOL = "shared-process-start";

/** The shared process's start checks (`verification/shared-process-start/checks.json`) as the runner reports them. */
const SHARED_START_ROWS: ReadonlyArray<ReadonlyArray<string | number>> = [
  ["shared-process-start", "one-accepting", "invariant", "oneAccepting", 7, "PASS", "PASS"],
  ["shared-process-start", "one-accepting-control-1", "control", "oneAccepting", 7, "FAIL", "FAIL"],
  ["shared-process-start", "one-accepting-control-2", "control", "oneAccepting", 7, "FAIL", "FAIL"],
  [
    "shared-process-start",
    "one-accepting-witness",
    "witness",
    "neverSecondLockFile",
    7,
    "FAIL",
    "FAIL",
  ],
  ["shared-process-start", "serves-at-address", "invariant", "servesAtAddress", 7, "PASS", "PASS"],
  [
    "shared-process-start",
    "serves-at-address-control",
    "control",
    "servesAtAddress",
    7,
    "FAIL",
    "FAIL",
  ],
  [
    "shared-process-start",
    "serves-at-address-witness",
    "witness",
    "neverServesAfterEnd",
    7,
    "FAIL",
    "FAIL",
  ],
  ["shared-process-start", "no-own-server", "invariant", "noOwnServer", 8, "PASS", "PASS"],
  ["shared-process-start", "no-own-server-control-1", "control", "noOwnServer", 8, "FAIL", "FAIL"],
  ["shared-process-start", "no-own-server-control-2", "control", "noOwnServer", 8, "FAIL", "FAIL"],
  [
    "shared-process-start",
    "no-own-server-witness-1",
    "witness",
    "neverChildGone",
    8,
    "FAIL",
    "FAIL",
  ],
  [
    "shared-process-start",
    "no-own-server-witness-2",
    "witness",
    "neverBesideDraining",
    8,
    "FAIL",
    "FAIL",
  ],
  ["shared-process-start", "watch-kept", "invariant", "watchKept", 8, "PASS", "PASS"],
  ["shared-process-start", "watch-kept-control-1", "control", "watchKept", 8, "FAIL", "FAIL"],
  ["shared-process-start", "watch-kept-control-2", "control", "watchKept", 8, "FAIL", "FAIL"],
  ["shared-process-start", "watch-kept-witness", "witness", "neverAskedTwice", 8, "FAIL", "FAIL"],
];

/** The protocol of the folder forget model. */
const SOURCE_PURGE_PROTOCOL = "source-purge";

/** The 5 folder forget checks (`verification/source-purge/checks.json`) as the runner reports them. */
const SOURCE_PURGE_ROWS: ReadonlyArray<ReadonlyArray<string | number>> = [
  ["source-purge", "purgeMatches", "invariant", "purgeMatches", 11, "PASS", "PASS"],
  ["source-purge", "purgeMatches-control", "control", "purgeMatches", 11, "FAIL", "FAIL"],
  ["source-purge", "purgeMatches-witness", "witness", "refusedUnreached", 11, "FAIL", "FAIL"],
  ["source-purge", "purgeMatches-again", "witness", "finishedAgainUnreached", 11, "FAIL", "FAIL"],
  [
    "source-purge",
    "purgeMatches-behind",
    "witness",
    "replacedBehindTraceUnreached",
    11,
    "FAIL",
    "FAIL",
  ],
];

/**
 * `null` when a run's checks are exactly the discovery expected for its
 * selection (every protocol in name order, or the sample alone), else a
 * line naming what differs.
 */
function discoveryMismatch(
  only: string | null,
  rows: ReadonlyArray<ReadonlyArray<string | number>>,
): string | null {
  const expected =
    only === SAMPLE_PROTOCOL
      ? SAMPLE_ROWS
      : [
          ...CAPTURE_OUTBOX_ROWS,
          ...DREAM_OWNER_ROWS,
          ...DREAM_QUEUE_ROWS,
          ...NOTE_REVISION_ROWS,
          ...OBSERVED_WORK_ROWS,
          ...PULSE_MATRIX_ROWS,
          ...RULE_LIFECYCLE_ROWS,
          ...SAMPLE_ROWS,
          ...SECRET_CUSTODY_ROWS,
          ...SETTLEMENT_REPORT_ROWS,
          ...SHARED_SESSION_ROWS,
          ...SHARED_START_ROWS,
          ...SOURCE_PURGE_ROWS,
          ...STORE_APPEND_ROWS,
          ...STORE_MIGRATION_ROWS,
        ];
  const actual = JSON.stringify(rows);
  return actual === JSON.stringify(expected)
    ? null
    : `expected ${expected.length} checks of ${only ?? "every protocol"}, got ${rows.length}: ${actual}`;
}

describe("the real sample", () => {
  const snapshot = () =>
    readdirSync(join(REPO_ROOT, "verification", "sample")).map((name) => [
      name,
      readFileSync(join(REPO_ROOT, "verification", "sample", name), "utf8"),
    ]);

  test("all protocols give the capture outbox, dream owner, dream queue, note revision, observed work, pulse, rule lifecycle, sample, secret custody, settlement report, shared process session and start, source purge, store append and store migration checks in name order, --only sample the sample alone", async () => {
    for (const only of [null, SAMPLE_PROTOCOL] as const) {
      const result = await run(only === null ? [] : ["--only", only], REPO_ROOT);
      expect(result.exitCode).toBe(0);
      expect(discoveryMismatch(only, rowsOf(result.json.checks))).toBeNull();
      expect(result.json.quintVersion).toBe("0.35.0");
      expect(result.json.apalacheVersion).toBe(APALACHE_VERSION);
    }
  });

  test("the discovery check rejects an omitted protocol, an unexpected word, a non-sample result and a missing triple", async () => {
    const all = rowsOf((await run([], REPO_ROOT)).json.checks);
    expect(discoveryMismatch(null, all)).toBeNull();
    const withoutPulse = all.filter((row) => row[0] !== PULSE_PROTOCOL);
    expect(discoveryMismatch(null, withoutPulse)).toContain("expected");
    const withoutStore = all.filter((row) => row[0] !== STORE_APPEND_PROTOCOL);
    expect(discoveryMismatch(null, withoutStore)).toContain("expected");
    const withoutMigration = all.filter((row) => row[0] !== STORE_MIGRATION_PROTOCOL);
    expect(discoveryMismatch(null, withoutMigration)).toContain("expected");
    for (const protocol of [
      RULE_LIFECYCLE_PROTOCOL,
      CAPTURE_OUTBOX_PROTOCOL,
      DREAM_OWNER_PROTOCOL,
      DREAM_QUEUE_PROTOCOL,
      NOTE_REVISION_PROTOCOL,
      OBSERVED_WORK_PROTOCOL,
      SECRET_CUSTODY_PROTOCOL,
      SETTLEMENT_REPORT_PROTOCOL,
      SHARED_SESSION_PROTOCOL,
      SHARED_START_PROTOCOL,
      SOURCE_PURGE_PROTOCOL,
    ]) {
      const withoutProtocol = all.filter((row) => row[0] !== protocol);
      expect(discoveryMismatch(null, withoutProtocol)).toContain("expected");
    }
    const unexpectedWord = all.map((row, index) =>
      index === 0 ? [...row.slice(0, 6), "FAIL"] : row,
    );
    expect(discoveryMismatch(null, unexpectedWord)).toContain("expected");
    expect(discoveryMismatch(SAMPLE_PROTOCOL, all)).toContain("expected");
    const lastRow = PULSE_ROWS.at(-1)!;
    const withoutTriple = all.filter((row) => !String(row[1]).startsWith(lastRow));
    expect(withoutTriple).toHaveLength(all.length - 3);
    expect(discoveryMismatch(null, withoutTriple)).toContain("expected");
  });

  test("the self-test succeeds only when all three checks fail on the copy", async () => {
    const before = snapshot();
    const all = await run(["--self-test"], REPO_ROOT, () => "FAIL");
    expect(all.exitCode).toBe(0);
    expect(all.calls.map((c) => [c.main, c.name])).toEqual([
      ["unguardedClaim", "atMostOneHolder"],
      ["unguardedClaim", "atMostOneHolder"],
      ["model", "neverHeld"],
    ]);
    expect(all.calls[0]!.file.endsWith("controls.qnt")).toBe(true);
    for (const index of [0, 1, 2]) {
      for (const other of ["PASS", "INCONCLUSIVE", "TIMEOUT"] as const) {
        const result = await run(["--self-test"], REPO_ROOT, (_c, i) =>
          i === index ? other : "FAIL",
        );
        expect([index, other, result.exitCode]).toEqual([index, other, 1]);
        for (const call of result.calls) {
          expect(existsSync(call.file)).toBe(false);
          expect(existsSync(dirname(call.cwd))).toBe(false);
        }
      }
    }
    const broken = await run(["--self-test"], REPO_ROOT, () => "THROW");
    expect(broken.exitCode).toBe(1);
    expect(broken.json.checks[0]!.actual).toBe("INCONCLUSIVE");
    expect(snapshot()).toEqual(before);
  });
});

describe("pins of the tools", () => {
  const EXACT = /^\d+\.\d+\.\d+$/;
  function pinProblems(manifest: { devDependencies?: Record<string, string> }): string[] {
    const wanted = { "@informalsystems/quint": "0.35.0", "fast-check": "5.0.1" };
    return Object.entries(wanted).flatMap(([name, version]) => {
      const pin = manifest.devDependencies?.[name];
      return pin !== undefined && EXACT.test(pin) && pin === version ? [] : [name];
    });
  }

  function cacheKeyProblems(workflow: string): string[] {
    const wanted = `\${{ runner.os }}-apalache-${APALACHE_VERSION}`;
    const problems: string[] = [];
    for (const leg of ["verification-protocol", "verify-self-test"]) {
      const block =
        workflow
          .split(/\n {2}(?=[a-z][a-z-]*:\n)/)
          .find((candidate) => candidate.startsWith(`${leg}:`)) ?? "";
      if (block === "") {
        problems.push(`no ${leg} job`);
        continue;
      }
      const keys = [...block.matchAll(/^\s+key: (.+)$/gm)].map((match) => match[1]!.trim());
      if (keys.length !== 1 || keys[0] !== wanted) {
        problems.push(`${leg} cache keys ${keys.join(", ")}`);
      }
    }
    return problems;
  }

  test("the development dependencies are exact and current", () => {
    const manifest = JSON.parse(readFileSync(join(REPO_ROOT, "package.json"), "utf8"));
    expect(pinProblems(manifest)).toEqual([]);
    const ranged = {
      devDependencies: { ...manifest.devDependencies, "@informalsystems/quint": "^0.35.0" },
    };
    expect(pinProblems(ranged)).toEqual(["@informalsystems/quint"]);
    const stale = { devDependencies: { ...manifest.devDependencies, "fast-check": "4.11.1" } };
    expect(pinProblems(stale)).toEqual(["fast-check"]);
  });

  test("the cache key of every verification leg names the exported Apalache version", () => {
    const workflow = readFileSync(join(REPO_ROOT, ".github", "workflows", "ci.yml"), "utf8");
    expect(cacheKeyProblems(workflow)).toEqual([]);
    const stale = workflow.replace(`-apalache-${APALACHE_VERSION}`, "-apalache-0.61.0");
    expect(cacheKeyProblems(stale)).not.toEqual([]);
  });
});
