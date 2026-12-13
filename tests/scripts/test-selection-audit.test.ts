/**
 * The daily audit attributes a reproducible failure from actual recorded
 * execution: a selected run is compared with a complete run of the same
 * failing revision, and an independent historical affected run that left
 * the failing consumer out is named `missed` for its multi-commit push.
 * The verdict follows the recorded evidence (selected, execution gap,
 * document exemption) and never a selector run again.
 */

import { beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdirSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import {
  hostPlatform,
  runAudit,
  type AuditResult,
} from "../../scripts/test-selection/audit/audit.ts";
import {
  buildRecord,
  executionAgreement,
  type ExecutionRecord,
  type ShardEvidence,
  shardEvidence,
} from "../../scripts/test-selection/audit/evidence.ts";
import {
  canonicalEnvelope,
  canonicalPlan,
  inventoryDigest,
  PLAN_SCHEMA,
  type Plan,
  SELECTOR_VERSION,
  sha256,
} from "../../scripts/test-selection/plan.ts";
import { Replayer } from "../../scripts/test-selection/audit/replay.ts";
import { CLI_SPAWN_BUDGET_MS } from "../helpers/cli-timeout.ts";
import {
  apiDouble,
  buildHistory,
  execution,
  failuresDir,
  git,
  type History,
  OTHER_TEST,
  omittingRecords,
  pushRecord,
  pushRuns,
  REPOSITORY,
  VALUE_FAILURE,
  VALUE_TEST,
} from "../helpers/audit-history.ts";
import { tempDirs } from "../helpers/temp-dir.ts";

setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

const mkTemp = tempDirs();
const PLATFORM = hostPlatform();
const QUICK_INSTALL = (): string[] => [process.execPath, "-e", "0"];

let history: History;

beforeAll(() => {
  history = buildHistory(join(mkTemp("o2b-audit-repo-"), "repo"));
});

/** Run `files` with the real runner at `revision` in a fresh checkout and read the evidence. */
function execute(revision: string, files: ReadonlyArray<string>) {
  const root = mkTemp("o2b-audit-run-");
  const checkout = join(root, "checkout");
  git(root, "clone", "--quiet", "--no-checkout", history.repo, checkout);
  git(checkout, "checkout", "--quiet", revision);
  const junit = join(root, "junit");
  mkdirSync(junit);
  const run = spawnSync(
    process.execPath,
    [
      "test",
      ...files.map((file) => `./${file}`),
      "--reporter=junit",
      `--reporter-outfile=${join(junit, "batch-1.xml")}`,
    ],
    { cwd: checkout, encoding: "utf8", windowsHide: true },
  );
  return shardEvidence({
    platform: PLATFORM,
    shard: 1,
    mode: "affected",
    junitDir: junit,
    exitCode: run.status ?? 1,
  });
}

const REPLAY_TEST = (_dir: string, file: string, report: string): string[] => [
  process.execPath,
  "test",
  `./${file}`,
  "--reporter=junit",
  `--reporter-outfile=${report}`,
];

async function audit(records: {
  push1: ExecutionRecord;
  push2: ExecutionRecord;
  push3: ExecutionRecord;
}) {
  const root = mkTemp("o2b-audit-out-");
  const transport = apiDouble(pushRuns(history, records));
  const replay = { tempParent: join(root, "temp"), install: QUICK_INSTALL, test: REPLAY_TEST };
  const replayer = new Replayer({ ...replay, repo: history.repo });
  try {
    const result = await runAudit(
      {
        repository: REPOSITORY,
        runId: "900",
        head: history.push3,
        platform: PLATFORM,
        failuresDir: failuresDir(root, PLATFORM, [{ file: VALUE_TEST, tests: VALUE_FAILURE }]),
        jobs: [],
        good: history.good,
        out: join(root, "out"),
        transport,
        repo: history.repo,
        replay,
      },
      replayer,
    );
    return { result, transport, root, installs: new Map(replayer.installs) };
  } finally {
    replayer.close();
  }
}

function only(result: AuditResult) {
  expect(result.verdicts).toHaveLength(1);
  return result.verdicts[0]!;
}

describe("selected and complete executions of one failing revision", () => {
  test("they agree when the selection covers the changed dependency", () => {
    const selected = execute(history.push2, [VALUE_TEST]);
    const complete = execute(history.push2, [OTHER_TEST, VALUE_TEST]);
    expect(selected.complete).toBe(true);
    expect(complete.complete).toBe(true);
    expect(selected.failures.map((entry) => entry.file)).toEqual([VALUE_TEST]);
    expect(complete.failures.map((entry) => entry.file)).toEqual([VALUE_TEST]);
    expect(executionAgreement(selected, complete, [VALUE_TEST])).toEqual({
      agree: true,
      omitted: [],
      disagreements: [],
    });
  });

  test("an affected selection that omits the consumer passes while the complete run fails", () => {
    const reduced = execute(history.push2, [OTHER_TEST]);
    const complete = execute(history.push2, [OTHER_TEST, VALUE_TEST]);
    expect(reduced.exitCode).toBe(0);
    expect(reduced.failures).toEqual([]);
    expect(complete.exitCode).not.toBe(0);
    const agreement = executionAgreement(reduced, complete, [OTHER_TEST]);
    expect(agreement.omitted).toEqual([VALUE_TEST]);
    expect(agreement.agree).toBe(true);
  });
});

describe("attribution from recorded push evidence", () => {
  test("the omitting multi-commit push is missed", async () => {
    const { result } = await audit(omittingRecords(history));
    const verdict = only(result);
    expect(verdict.verdict).toBe("missed");
    expect(verdict.push).toEqual({
      runId: "102",
      attempt: "1",
      base: history.push1,
      head: history.push2,
    });
    // The push spans two commits; the audit names the push, not a commit inside it.
    expect(git(history.repo, "rev-list", "--count", `${history.push1}..${history.push2}`)).toBe(
      "2",
    );
  });

  test("the corrected record that holds the failed execution gives selected", async () => {
    const records = omittingRecords(history);
    const corrected = {
      ...records,
      push2: pushRecord({
        runId: 102,
        base: history.push1,
        head: history.push2,
        mode: "affected",
        selected: [OTHER_TEST, VALUE_TEST],
        linux: execution({
          observed: [OTHER_TEST, VALUE_TEST],
          failed: [{ file: VALUE_TEST, tests: VALUE_FAILURE }],
        }),
      }),
    };
    const verdict = only((await audit(corrected)).result);
    expect(verdict.verdict).toBe("selected");
    expect(verdict.push?.head).toBe(history.push2);
  });

  test("a selected file a complete runner record proves was not executed is an execution gap", async () => {
    const records = omittingRecords(history);
    const gap = {
      ...records,
      push2: pushRecord({
        runId: 102,
        base: history.push1,
        head: history.push2,
        mode: "affected",
        selected: [OTHER_TEST, VALUE_TEST],
        linux: execution({ observed: [OTHER_TEST], coverageComplete: false }),
      }),
    };
    expect(only((await audit(gap)).result).verdict).toBe("execution-gap");
  });

  test("a verified document-only record is a document exemption", async () => {
    const records = omittingRecords(history);
    const none = {
      ...records,
      push2: pushRecord({
        runId: 102,
        base: history.push1,
        head: history.push2,
        mode: "none",
        selected: [],
        linux: execution({}),
      }),
    };
    expect(only((await audit(none)).result).verdict).toBe("document-exemption");
  });

  test("an unverified none proves nothing", async () => {
    const records = omittingRecords(history);
    const unverified = {
      ...records,
      push2: pushRecord({
        runId: 102,
        base: history.push1,
        head: history.push2,
        mode: "none",
        selected: [],
        linux: execution({}),
        planVerified: false,
      }),
    };
    expect(only((await audit(unverified)).result).verdict).toBe("unattributed");
  });
});

describe("the audit never recomputes a selection", () => {
  test("a record of other selection rules is judged by what it recorded", async () => {
    const records = omittingRecords(history);
    const otherRules = {
      ...records,
      push2: { ...records.push2, selector: 999 },
    };
    expect(only((await audit(otherRules)).result).verdict).toBe("missed");
  });

  test("a recovery pass that executed the file and recorded its failure gives selected", async () => {
    const records = omittingRecords(history);
    const recovered = {
      ...records,
      push2: pushRecord({
        runId: 102,
        base: history.push1,
        head: history.push2,
        mode: "recovery",
        originalMode: "affected",
        selected: null,
        linux: execution({
          observed: [OTHER_TEST, VALUE_TEST],
          failed: [{ file: VALUE_TEST, tests: VALUE_FAILURE }],
        }),
      }),
    };
    expect(only((await audit(recovered)).result).verdict).toBe("selected");
  });

  test("the audit loads no selector module", () => {
    const root = join(import.meta.dir, "../../scripts");
    const sources = [
      join(root, "test-selection-audit.ts"),
      join(root, "test-selection-evidence.ts"),
      ...readdirSync(join(root, "test-selection/audit")).map((name) =>
        join(root, "test-selection/audit", name),
      ),
    ];
    const allowed = new Set(["./plan.ts", "../plan.ts"]);
    for (const source of sources) {
      const text = readFileSync(source, "utf8");
      for (const match of text.matchAll(/from\s+"(\.[^"]+)"/g)) {
        const specifier = match[1]!;
        const local = specifier.startsWith("./") && !specifier.slice(2).includes("/");
        const auditModule =
          specifier.startsWith("./test-selection/audit/") ||
          specifier === "./test-selection-evidence.ts";
        expect({ source, specifier, ok: local || auditModule || allowed.has(specifier) }).toEqual({
          source,
          specifier,
          ok: true,
        });
      }
    }
  });
});

describe("the record of one attempt binds its plan to what ran", () => {
  const HEAD = "b".repeat(40);
  const identity = {
    repository: REPOSITORY,
    workflow: "ci",
    event: "push",
    runId: "55",
    attempt: "2",
    head: HEAD,
  };
  const A = "tests/a.test.ts";
  const B = "tests/b.test.ts";

  function plan(mode: "none" | "affected"): string {
    const affected = mode === "affected";
    const value: Plan = {
      schema: PLAN_SCHEMA,
      selector: SELECTOR_VERSION,
      range: { base: "c".repeat(40), head: HEAD },
      mode,
      reasons: [],
      forced: [],
      inventory: { count: 5, digest: inventoryDigest(["x"]) },
      selected: affected ? [A, B] : [],
      slices: affected ? { linux: [[A, B]], windows: [[A], [B]] } : null,
      mcpShared: { run: false, files: [], reasons: [] },
      macos: { run: false },
      python: { run: false, reasons: [] },
    };
    return canonicalPlan(value);
  }

  function envelope(bytes: string, attempt = "2"): string {
    return canonicalEnvelope({
      schema: PLAN_SCHEMA,
      plan: sha256(bytes),
      repository: REPOSITORY,
      event: "push",
      runId: "55",
      attempt,
      head: HEAD,
    });
  }

  function shard(platform: "linux" | "windows", id: number, files: string[]): ShardEvidence {
    return {
      schema: 1,
      kind: "shard",
      platform,
      shard: id,
      mode: "affected",
      exitCode: 0,
      complete: true,
      problems: [],
      reports: 1,
      observed: files.map((file) => ({ file, count: 1 })),
      failures: [],
      suspects: [],
    };
  }

  const covering = [shard("linux", 1, [A, B]), shard("windows", 1, [A]), shard("windows", 2, [B])];

  test("a verified none records an explicit empty execution", () => {
    const bytes = plan("none");
    const record = buildRecord({
      identity,
      planBytes: bytes,
      envelopeBytes: envelope(bytes),
      shards: [],
      results: {},
    });
    expect(record.planVerified).toBe(true);
    expect(record.effective.mode).toBe("none");
    expect(record.selected).toEqual([]);
    for (const platform of ["linux", "windows"] as const) {
      expect(record.platforms[platform]).toMatchObject({
        runnerComplete: true,
        coverageComplete: true,
        observed: [],
      });
    }
  });

  test("an affected attempt whose shards observed exactly its assignment is complete", () => {
    const bytes = plan("affected");
    const record = buildRecord({
      identity,
      planBytes: bytes,
      envelopeBytes: envelope(bytes),
      shards: covering,
      results: {},
    });
    expect(record.base).toBe("c".repeat(40));
    expect(record.selector).toBe(SELECTOR_VERSION);
    expect(record.platforms.linux.coverageComplete).toBe(true);
    expect(record.platforms.windows.coverageComplete).toBe(true);
  });

  test("a missing, repeated or unassigned file is incomplete coverage and never inferred", () => {
    const bytes = plan("affected");
    const cases: ReadonlyArray<ShardEvidence[]> = [
      [shard("linux", 1, [A]), shard("windows", 1, [A]), shard("windows", 2, [B])],
      [
        shard("linux", 1, [A, B, "tests/c.test.ts"]),
        shard("windows", 1, [A]),
        shard("windows", 2, [B]),
      ],
      [shard("linux", 1, [A, B]), shard("windows", 1, [A, B]), shard("windows", 2, [B])],
      [shard("linux", 1, [A, B]), shard("windows", 1, [A])],
    ];
    for (const shards of cases) {
      const record = buildRecord({
        identity,
        planBytes: bytes,
        envelopeBytes: envelope(bytes),
        shards,
        results: {},
      });
      const both =
        record.platforms.linux.coverageComplete && record.platforms.windows.coverageComplete;
      expect(both).toBe(false);
    }
  });

  test("a plan bound to another attempt is not verified and the record falls back", () => {
    const bytes = plan("affected");
    const record = buildRecord({
      identity,
      planBytes: bytes,
      envelopeBytes: envelope(bytes, "1"),
      shards: covering,
      results: {},
    });
    expect(record.planVerified).toBe(false);
    expect(record.effective.mode).toBe("full");
    expect(record.selected).toBeNull();
    expect(record.base).toBeNull();
  });

  test("a recovery pass is the effective execution and its own shards are recorded", () => {
    const bytes = plan("affected");
    const recovery = { ...shard("linux", 1, [A]), mode: "recovery" };
    const record = buildRecord({
      identity,
      planBytes: bytes,
      envelopeBytes: envelope(bytes),
      shards: [...covering, recovery],
      results: { "recover-linux": { result: "success" }, "recover-windows": "success" },
    });
    expect(record.effective.mode).toBe("recovery");
    expect(record.original?.mode).toBe("affected");
    expect(record.platforms.linux.observed).toEqual([A]);
    expect(record.platforms.linux.shards.map((entry) => entry.mode)).toEqual(["recovery"]);
  });
});
