/**
 * `.github/scripts/shard-coverage.sh` and the `validate` and `windows`
 * checks prove exact coverage: a complete run's shards together ran
 * every tracked test file once, and an affected run's shards ran exactly
 * their slices of the plan, on both platforms.
 *
 * Each rejection is its own case on an otherwise exact cover, so every
 * check of the script is shown to fail by itself.
 */

import { describe, expect, setDefaultTimeout, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import { CLI_SPAWN_BUDGET_MS } from "../helpers/cli-timeout.ts";
import { tempDirs } from "../helpers/temp-dir.ts";
import {
  changesOracle,
  makePlan,
  makeWorkspace,
  publish,
  ROOT,
  timingsUpload,
  WORKSPACE_TESTS,
  nativeShard,
} from "../helpers/workflow-fixtures.ts";
import { loadWorkflow, runWorkflow, type Oracle } from "../helpers/workflow-harness.ts";
import type { Value } from "../helpers/workflow-expressions.ts";
import { canonicalPlan } from "../../scripts/test-selection/plan.ts";

setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

const COVERAGE = join(ROOT, ".github/scripts/shard-coverage.sh");
const TRACKED = [
  "tests/a.test.ts",
  "tests/b/c.test.ts",
  "tests/d.test.ts",
  "tests/e.test.ts",
  "tests/f.test.ts",
  "tests/g.test.ts",
];
const mkTemp = tempDirs();

type Uploads = Record<string, Record<string, string>>;

/** A checkout tracking `TRACKED` and committed timings, and the uploads as artifact folders. */
function coverage(
  uploads: Uploads,
  args: string[] = [],
  committed?: string,
): { status: number | null; out: string } {
  const repo = mkTemp("o2b-coverage-");
  const git = (...a: string[]) => spawnSync("git", a, { cwd: repo, encoding: "utf8" });
  git("init", "-q");
  for (const file of [...TRACKED, "tests/helpers/util.ts"]) {
    mkdirSync(dirname(join(repo, file)), { recursive: true });
    writeFileSync(join(repo, file), "");
  }
  mkdirSync(join(repo, ".github"), { recursive: true });
  for (const platform of ["linux", "windows"]) {
    writeFileSync(
      join(repo, `.github/${platform}-test-timings.json`),
      committed ?? timingsUpload(TRACKED),
    );
  }
  git("add", ".");
  const dir = join(repo, "uploads");
  mkdirSync(dir, { recursive: true });
  for (const [name, files] of Object.entries(uploads)) {
    for (const [path, content] of Object.entries(files)) {
      mkdirSync(dirname(join(dir, name, path)), { recursive: true });
      writeFileSync(join(dir, name, path), content);
    }
  }
  const run = spawnSync("bash", [COVERAGE, dir, ...args.map((a) => a.replace("$REPO", repo))], {
    cwd: repo,
    encoding: "utf8",
    env: { PATH: process.env["PATH"] ?? "", TMPDIR: repo },
  });
  return { status: run.status, out: `${run.stdout}${run.stderr}` };
}

const upload = (files: string[], observed?: string[]): Record<string, string> => ({
  "timings.json": timingsUpload(files),
  ...(observed === undefined ? {} : { "observed.txt": `${observed.join("\n")}\n` }),
});

/** Six complete Linux shards over `TRACKED`, one file each. */
function fullLinux(): Uploads {
  return Object.fromEntries(TRACKED.map((file, i) => [`linux-timings-${i + 1}`, upload([file])]));
}

const SUBSET = ["tests/a.test.ts", "tests/b/c.test.ts", "tests/d.test.ts"];
const SLICES = {
  linux: [["tests/a.test.ts", "tests/d.test.ts"], ["tests/b/c.test.ts"]],
  windows: [["tests/a.test.ts"], ["tests/b/c.test.ts"], ["tests/d.test.ts"]],
};

/** An affected plan over `TRACKED` written next to the uploads, and its argument. */
function subsetPlan(slices = SLICES): string[] {
  const dir = mkTemp("o2b-coverage-plan-");
  const plan = makePlan(
    { dir, sha: "a".repeat(40), base: "b".repeat(40) },
    { mode: "affected", selected: SUBSET, slices, inventory: TRACKED },
  );
  writeFileSync(join(dir, "plan.json"), canonicalPlan(plan));
  return ["--plan", join(dir, "plan.json")];
}

function subsetUploads(platform: "linux" | "windows"): Uploads {
  return Object.fromEntries(
    SLICES[platform].map((slice, i) => [`${platform}-timings-${i + 1}`, upload(slice, slice)]),
  );
}

describe.skipIf(process.platform === "win32")("shard-coverage.sh accepts exact covers", () => {
  test("six complete Linux shards that ran every tracked file once", () => {
    const r = coverage(fullLinux());
    expect(r.out).toContain("6 assigned test files; the linux shards ran 6");
    expect(r.status).toBe(0);
  });

  test("ten complete Windows shards", () => {
    const tracked = Array.from({ length: 10 }, (_, i) => `tests/w${i}.test.ts`);
    const uploads: Uploads = {};
    tracked.forEach((file, i) => (uploads[`windows-timings-${i + 1}`] = upload([file])));
    const r = coverageWith(tracked, uploads, ["--platform", "windows"]);
    expect(r.out).toContain("10 assigned test files; the windows shards ran 10");
    expect(r.status).toBe(0);
  });

  test("an affected subset on both platforms, each shard exactly its slice", () => {
    for (const platform of ["linux", "windows"] as const) {
      const r = coverage(subsetUploads(platform), ["--platform", platform, ...subsetPlan()]);
      expect({ platform, out: r.out, status: r.status }).toMatchObject({ platform, status: 0 });
      expect(r.out).toContain(`3 assigned test files; the ${platform} shards ran 3`);
    }
  });

  test("a recovery pass under its own artifact names", () => {
    const uploads = Object.fromEntries(
      Object.entries(fullLinux()).map(([name, files]) => [`recovery-${name}`, files]),
    );
    expect(coverage(uploads, ["--prefix", "recovery-linux-timings-"]).status).toBe(0);
    // The primary names are not a recovery pass.
    expect(coverage(fullLinux(), ["--prefix", "recovery-linux-timings-"]).status).toBe(1);
  });

  test("a key a Windows shard wrote with backslashes is the same file", () => {
    const uploads = fullLinux();
    uploads["linux-timings-2"] = upload(["tests\\b\\c.test.ts"]);
    expect(coverage(uploads).status).toBe(0);
  });
});

/** The same as `coverage` over another tracked inventory. */
function coverageWith(
  tracked: string[],
  uploads: Uploads,
  args: string[],
): { status: number | null; out: string } {
  const repo = mkTemp("o2b-coverage-");
  spawnSync("git", ["init", "-q"], { cwd: repo });
  for (const file of tracked) {
    mkdirSync(dirname(join(repo, file)), { recursive: true });
    writeFileSync(join(repo, file), "");
  }
  spawnSync("git", ["add", "."], { cwd: repo });
  const dir = join(repo, "uploads");
  for (const [name, files] of Object.entries(uploads)) {
    for (const [path, content] of Object.entries(files)) {
      mkdirSync(join(dir, name), { recursive: true });
      writeFileSync(join(dir, name, path), content);
    }
  }
  const run = spawnSync("bash", [COVERAGE, dir, ...args], {
    cwd: repo,
    encoding: "utf8",
    env: { PATH: process.env["PATH"] ?? "", TMPDIR: repo },
  });
  return { status: run.status, out: `${run.stdout}${run.stderr}` };
}

describe.skipIf(process.platform === "win32")(
  "shard-coverage.sh rejects each defect by itself",
  () => {
    const cases: Array<[string, () => { status: number | null; out: string }, string]> = [
      [
        "a tracked file no shard ran",
        () => {
          const u = fullLinux();
          u["linux-timings-2"] = upload(["tests/a.test.ts"]);
          return coverage(u);
        },
        "no shard ran 1 assigned test files",
      ],
      [
        "a file two shards ran",
        () => {
          const u = fullLinux();
          u["linux-timings-1"] = upload(["tests/a.test.ts", "tests/b/c.test.ts"]);
          return coverage(u);
        },
        "1 test files ran in more than one shard",
      ],
      [
        "a file nobody assigned",
        () => {
          const u = fullLinux();
          u["linux-timings-1"] = upload(["tests/a.test.ts", "tests/zz.test.ts"]);
          return coverage(u);
        },
        "files nobody assigned",
      ],
      [
        "a file run in a slice it was not assigned to",
        () => {
          const u = subsetUploads("linux");
          u["linux-timings-1"] = upload(["tests/a.test.ts"], ["tests/a.test.ts"]);
          u["linux-timings-2"] = upload(
            ["tests/b/c.test.ts", "tests/d.test.ts"],
            ["tests/b/c.test.ts", "tests/d.test.ts"],
          );
          return coverage(u, subsetPlan());
        },
        "ran other files than its slice",
      ],
      [
        "an empty upload",
        () => {
          const u = fullLinux();
          u["linux-timings-3"] = upload([]);
          return coverage(u);
        },
        "linux-timings-3 is empty",
      ],
      [
        "a stale upload: the committed timings, untouched",
        () => {
          const u = fullLinux();
          const committed = timingsUpload(["tests/d.test.ts"]);
          u["linux-timings-3"] = { "timings.json": committed };
          return coverage(u, [], committed);
        },
        "untouched: no execution wrote it",
      ],
      [
        "a missing shard upload",
        () => {
          const u = fullLinux();
          delete u["linux-timings-6"];
          u["linux-timings-3"] = upload(["tests/d.test.ts", "tests/g.test.ts"]);
          return coverage(u);
        },
        "no upload from linux shard(s) 6",
      ],
      [
        "a shard number outside the run",
        () => {
          const u = fullLinux();
          u["linux-timings-7"] = u["linux-timings-6"]!;
          delete u["linux-timings-6"];
          return coverage(u);
        },
        "upload from unexpected linux shard(s) 7",
      ],
      [
        "an affected run with more shards than slices",
        () => {
          const u = subsetUploads("linux");
          u["linux-timings-3"] = upload(["tests/e.test.ts"], ["tests/e.test.ts"]);
          return coverage(u, subsetPlan());
        },
        "unexpected linux shard(s) 3",
      ],
      [
        "no Windows artifacts at all",
        () => coverage({}, ["--platform", "windows"]),
        "no upload from windows shard(s) 1 2 3 4 5 6 7 8 9 10",
      ],
      [
        "a file observed twice across a slice's batches",
        () => {
          const u = subsetUploads("linux");
          u["linux-timings-1"] = upload(SLICES.linux[0]!, [...SLICES.linux[0]!, "tests/a.test.ts"]);
          return coverage(u, subsetPlan());
        },
        "observed a file twice",
      ],
      [
        "an affected slice upload without its observed files",
        () => {
          const u = subsetUploads("linux");
          u["linux-timings-1"] = upload(SLICES.linux[0]!);
          return coverage(u, subsetPlan());
        },
        "linux-timings-1 holds no observed.txt",
      ],
      [
        "timings that disagree with the observed files",
        () => {
          const u = subsetUploads("linux");
          u["linux-timings-1"] = upload(SLICES.linux[0]!, ["tests/a.test.ts"]);
          return coverage(u, subsetPlan());
        },
        "timed other files than it observed",
      ],
      [
        "an upload that is not a shard of the run",
        () => ({
          ...coverage({ ...fullLinux(), "windows-timings-1": upload(["tests/a.test.ts"]) }),
        }),
        "unexpected upload windows-timings-1",
      ],
      [
        "an upload with two timing files",
        () => {
          const u = fullLinux();
          u["linux-timings-1"] = {
            ...upload(["tests/a.test.ts"]),
            "more.json": timingsUpload(["tests/a.test.ts"]),
          };
          return coverage(u);
        },
        "holds 2 timing files",
      ],
    ];

    for (const [name, run, message] of cases) {
      test(name, () => {
        const r = run();
        expect({ name, status: r.status }).toEqual({ name, status: 1 });
        expect(r.out).toContain(message);
      });
    }
  },
);

/**
 * The aggregates, run as jobs of ci.yml: their verdict step and their
 * coverage steps, over the uploads the shards handed on.
 */
describe.skipIf(process.platform === "win32")("validate and windows accept exact covers", () => {
  const workflow = loadWorkflow(join(ROOT, ".github/workflows/ci.yml"));

  async function aggregates(mode: "full" | "affected", tamper?: (uploads: Uploads) => void) {
    const workspace = makeWorkspace(mkTemp("o2b-coverage-ws-"));
    const event = { name: "pull_request" as const, sha: workspace.sha };
    const slices = {
      linux: [WORKSPACE_TESTS.slice(0, 2), WORKSPACE_TESTS.slice(2, 3)],
      windows: [WORKSPACE_TESTS.slice(0, 3)],
    };
    const plan = makePlan(
      workspace,
      mode === "full" ? { mode } : { mode, selected: WORKSPACE_TESTS.slice(0, 3), slices },
    );
    const published = publish(plan, event);
    const uploads: Uploads = {};
    if (mode === "full") {
      for (let k = 1; k <= 6; k += 1)
        uploads[`linux-timings-${k}`] = {
          "linux-timings.json": timingsUpload(nativeShard(WORKSPACE_TESTS, k, 6)),
        };
      for (let k = 1; k <= 10; k += 1)
        uploads[`windows-timings-${k}`] = {
          "windows-timings.json": timingsUpload(nativeShard(WORKSPACE_TESTS, k, 10)),
        };
    } else {
      for (const platform of ["linux", "windows"] as const)
        slices[platform].forEach(
          (s, i) =>
            (uploads[`${platform}-timings-${i + 1}`] = {
              [`${platform}-timings.json`]: timingsUpload(s),
              "observed.txt": `${s.join("\n")}\n`,
            }),
        );
    }
    tamper?.(uploads);
    const planOutputs = {
      verified: "true",
      mode,
      linux_slices: mode === "affected" ? "2" : "0",
      windows_slices: mode === "affected" ? "1" : "0",
      python: String(mode === "full"),
      mcp_shared: String(plan.mcpShared.run),
      macos: String(plan.macos.run),
      plan_digest: published.digest,
    };
    const oracle = (job: string, _matrix: Record<string, Value>): Oracle => {
      if (job === "changes") return changesOracle(mode, published);
      if (job === "plan") return { result: "success", outputs: planOutputs };
      if (job === "execution") {
        return {
          result: "success",
          outputs: { decision: mode, fault: "none", recover: "false", primary_ok: "true" },
        };
      }
      if (job.startsWith("recover-")) return { result: "skipped" };
      if (job === "validate-python") return { result: mode === "full" ? "success" : "skipped" };
      if (job === "mcp-shared-mode") return { result: plan.mcpShared.run ? "success" : "skipped" };
      if (job === "package-macos") return { result: plan.macos.run ? "success" : "skipped" };
      return { result: "success" };
    };
    const result = await runWorkflow(
      {
        workflow,
        workspace: workspace.dir,
        event,
        execute: new Set(["validate", "windows"]),
        oracle,
        artifacts: {
          ...uploads,
          "test-selection": { "plan.json": published.plan, "envelope.json": published.envelope },
        },
      },
      mkTemp("o2b-coverage-run-"),
    );
    return result;
  }

  for (const mode of ["full", "affected"] as const) {
    test(`a ${mode} run whose shards ran exactly their assignment passes both checks`, async () => {
      const result = await aggregates(mode);
      for (const check of ["validate", "windows"]) {
        const run = result.jobs.get(check)!;
        const coverageSteps = run.instances[0]!.steps.filter((s) =>
          s.name.includes("ran in exactly one"),
        );
        expect({ check, ran: coverageSteps.map((s) => s.ran) }).toEqual({ check, ran: [true] });
        expect({
          check,
          result: run.result,
          log: run.instances[0]!.steps.map((s) => s.stderr).join(""),
        }).toMatchObject({ check, result: "success" });
      }
    });

    test(`a ${mode} run with a Windows shard missing fails windows and passes validate`, async () => {
      const result = await aggregates(mode, (u) => delete u["windows-timings-1"]);
      expect(result.jobs.get("windows")!.result).toBe("failure");
      expect(result.jobs.get("validate")!.result).toBe("success");
    });
  }
});
