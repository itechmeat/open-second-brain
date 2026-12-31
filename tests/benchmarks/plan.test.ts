/**
 * The paid level: what it refuses to start, how it keeps to its ceilings,
 * and how a run that was stopped goes on.
 */
import { describe, expect, test } from "bun:test";
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

import { openLedger } from "../../benchmarks/lib/ledger.ts";
import type { Host } from "../../benchmarks/lib/parts.ts";
import { readPlan, sessionsOf, type Plan } from "../../benchmarks/lib/plan.ts";
import { readResults, type ResultLine } from "../../benchmarks/lib/result.ts";
import { runSessions } from "../../benchmarks/lib/sessions.ts";
import { CHMOD_CANNOT_DENY } from "../helpers/platform.ts";
import { tempDirs } from "../helpers/temp-dir.ts";
import { partsIn, partsWith, planFor, record, standIn, type Answer } from "./paid-run.ts";
import { ONE_OF_EACH, partsFolder, withCheck } from "./parts-folder.ts";

const makeTemp = tempDirs();
const REPO_ROOT = resolve(import.meta.dir, "../..");

async function setUp(
  options: {
    readonly answer?: Answer;
    readonly host?: Partial<Host>;
    readonly scenarios?: number;
    readonly plan?: Partial<Plan>;
  } = {},
) {
  const { host, requests } = standIn(options.answer, options.host);
  const parts = await partsWith(makeTemp("o2b-benchmark-parts-"), host, options.scenarios);
  const build = makeTemp("o2b-benchmark-build-");
  writeFileSync(join(build, "package.json"), "{}");
  const work = makeTemp("o2b-benchmark-work-");
  const plan = planFor(parts, work, build, options.plan);
  const run = (changes: Partial<Plan> = {}, env: Record<string, string> = {}) =>
    runSessions(parts, { ...plan, ...changes }, { env });
  return { requests, plan, work, run, parts };
}

const names = (lines: readonly ResultLine[]): string[] =>
  lines.flatMap((line) =>
    line.dimension === "quality" ? [`${line.id} ${line.arm} ${line.round}`] : [],
  );
const resultsOf = (work: string): ResultLine[] => readResults(join(work, "results.jsonl"));

describe("no session starts", () => {
  const cases: ReadonlyArray<
    readonly [string, Partial<Plan>, Record<string, string>, Partial<Host>, RegExp]
  > = [
    ["without a ceiling for the run", { runCeiling: undefined }, {}, {}, /--run-ceiling/],
    ["without one per session", { sessionCeiling: undefined }, {}, {}, /--session-ceiling/],
    ["with a ceiling of nothing", { sessionCeiling: 0 }, {}, {}, /--session-ceiling/],
    [
      "when one session could pass the ceiling of the run",
      { runCeiling: 1, sessionCeiling: 2 },
      {},
      {},
      /--session-ceiling .* --run-ceiling/,
    ],
    ["with CI set", {}, { CI: "true" }, {}, /\bCI\b/],
    ["with results inside the repository", { work: join(REPO_ROOT, "x") }, {}, {}, /--work/],
    [
      "on a platform without isolation",
      {},
      {},
      { isolation: { unavailable: () => "no namespaces here", enter: () => assert() } },
      /no namespaces here/,
    ],
    ["where the host is missing", {}, {}, { unavailable: () => "no login" }, /no login/],
  ];
  const assert = (): never => {
    throw new Error("a place was entered");
  };
  for (const [name, plan, env, host, message] of cases) {
    test(name, async () => {
      const { run, requests, work } = await setUp({ host });
      await expect(run(plan, env)).rejects.toThrow(message);
      expect(requests).toHaveLength(0);
      expect(existsSync(join(work, "ledger.jsonl"))).toBe(false);
    });
  }

  test("while another run uses the folder", async () => {
    const { run, requests, work } = await setUp();
    writeFileSync(join(work, "run.lock"), String(process.ppid));
    await expect(run()).rejects.toThrow(/another run/);
    expect(requests).toHaveLength(0);
  });
});

describe("the ceilings", () => {
  test("the arms alternate from one session to the next", async () => {
    const { run } = await setUp({ scenarios: 2, plan: { rounds: 2 } });
    const { lines } = await run();
    expect(names(lines)).toEqual([
      "S1 base 1",
      "S1 control 1",
      "S2 base 1",
      "S2 control 1",
      "S1 base 2",
      "S1 control 2",
      "S2 base 2",
      "S2 control 2",
    ]);
  });

  test("a session is reserved before its launch, and the host is given its ceiling", async () => {
    const counted: number[] = [];
    let work = "";
    const made = await setUp({
      answer: () => {
        counted.push(openLedger(work).counted());
        return record({ charge: 0.25 });
      },
    });
    work = made.work;
    await made.run();
    expect(counted).toEqual([2, 2.25]);
    expect(openLedger(work).counted()).toBe(0.5);
    expect(made.requests.map((request) => request.ceiling)).toEqual([
      ["--ceiling", "2"],
      ["--ceiling", "2"],
    ]);
  });

  test("a session that could pass the ceiling of the run is not started", async () => {
    const { run, requests } = await setUp({
      answer: () => record({ charge: 1.5 }),
      plan: { rounds: 4, runCeiling: 5 },
    });
    const outcome = await run();
    expect(requests).toHaveLength(3);
    expect(outcome).toMatchObject({ stopped: "ceiling", left: 5 });
  });

  test("sessions side by side reserve for each other", async () => {
    const { run, requests } = await setUp({ plan: { rounds: 8, runCeiling: 5, workers: 4 } });
    const { stopped } = await run();
    // Every charge is 0.5, so a seventh session ends at 3.5 and the eighth would need 5.5.
    expect(requests.length).toBeLessThanOrEqual(7);
    expect(stopped).toBe("ceiling");
  });

  test("a session without a readable charge keeps its reservation through a resume", async () => {
    const { run, work, requests } = await setUp({ answer: () => record({ charge: null }) });
    await run();
    expect(openLedger(work).counted()).toBe(4);
    await run();
    expect(requests).toHaveLength(2);
    expect(openLedger(work).counted()).toBe(4);
    expect(await run({ rounds: 2, runCeiling: 5 })).toMatchObject({ stopped: "ceiling", left: 2 });
  });
});

describe("a fault of the runner itself", () => {
  test("lets the sessions beside it finish and starts no other", async () => {
    let ended = 0;
    const { run, work } = await setUp({
      plan: { rounds: 4, workers: 2 },
      host: {
        session: async () => {
          await Bun.sleep(ended === 0 ? 20 : 120);
          ended += 1;
          // The results cannot be written any more.
          if (ended === 1) mkdirSync(join(work, "results.jsonl"));
          return record();
        },
      },
    });
    await expect(run()).rejects.toThrow();
    expect(ended).toBe(2);
    expect(existsSync(join(work, "run.lock"))).toBe(false);
  });

  test("with a file of a kept place removes that file and costs no result", async () => {
    const said: string[] = [];
    const places: string[] = [];
    const { parts, plan, work } = await setUp({
      host: {
        redact: (text) => {
          if (text === "marie, broken") throw new Error("cannot read: marie, broken");
          return text.replaceAll("marie", "<account>");
        },
        session: async ({ place }) => {
          places.push(place.outside);
          for (const name of ["a", "z"]) writeFileSync(join(place.outside, name), "by marie");
          writeFileSync(join(place.outside, "note"), "marie, broken");
          return record();
        },
      },
    });
    const { left } = await runSessions(parts, plan, {
      env: {},
      keep: true,
      report: (line) => said.push(line),
    });
    expect(left).toBe(0);
    expect(resultsOf(work)).toHaveLength(4);
    for (const place of places) {
      expect(existsSync(join(place, "note"))).toBe(false);
      const kept = ["a", "z"].map((name) => readFileSync(join(place, name), "utf8"));
      expect(kept).toEqual(["by <account>", "by <account>"]);
    }
    expect(said.join("\n")).toContain("1 file of the place");
    expect(said.join("\n")).not.toContain("marie");
  });
});

test.skipIf(CHMOD_CANNOT_DENY)(
  "a file of a kept place that stays as it is does not keep the others from being cleaned",
  async () => {
    const said: string[] = [];
    const { parts, plan } = await setUp({
      host: {
        redact: (text) => text.replaceAll("marie", "<account>"),
        session: async ({ place }) => {
          const shut = join(place.outside, "a-shut");
          mkdirSync(shut);
          writeFileSync(join(shut, "note"), "marie");
          chmodSync(join(shut, "note"), 0o400);
          chmodSync(shut, 0o500);
          writeFileSync(join(place.outside, "z"), "marie");
          shutFolders.push(shut);
          return record();
        },
      },
    });
    const shutFolders: string[] = [];
    try {
      await runSessions(parts, plan, { env: {}, keep: true, report: (line) => said.push(line) });
      for (const shut of shutFolders) {
        expect(readFileSync(join(shut, "../z"), "utf8")).toBe("<account>");
      }
      expect(said.join("\n")).toContain("1 file of the place");
      expect(said.join("\n")).toContain("may still name the account");
    } finally {
      for (const shut of shutFolders) chmodSync(shut, 0o700);
    }
  },
);

test("why a session broke off or was refused is told without the account", async () => {
  for (const ended of ["error", "refused"] as const) {
    const said: string[] = [];
    const { parts, plan, work } = await setUp({
      answer: () => record({ ended, why: "ask ana@example.org", charge: 0 }),
      host: { redact: (text) => text.replaceAll("ana@example.org", "<account>") },
    });
    await runSessions(parts, plan, { env: {}, report: (line) => said.push(line) });
    const told = JSON.stringify([said, resultsOf(work)]);
    expect(told).toContain("ask <account>");
    expect(told).not.toContain("ana@example.org");
  }
});

test("the host removes what a killed run left, also when no session can start", async () => {
  let tidied = 0;
  const { parts, plan } = await setUp({
    host: { tidy: () => (tidied += 1), unavailable: () => "it is not logged in" },
  });
  await expect(runSessions(parts, plan, { env: {} })).rejects.toThrow("not logged in");
  expect(tidied).toBe(1);
});

test("the host is asked before a run whether its longest session can start", async () => {
  const asked: number[] = [];
  const { run } = await setUp({
    host: {
      unavailable: (seconds) => {
        asked.push(seconds);
        return null;
      },
    },
  });
  await run();
  expect(asked).toEqual([300]);
});

describe("a stopped run goes on", () => {
  test("after 30 of 48 sessions, one without a readable charge, 18 more run", async () => {
    const { run, work, requests } = await setUp({
      scenarios: 4,
      plan: { rounds: 6 },
      answer: (_, started) => {
        if (started === 31) return record({ ended: "refused", why: "no session now", charge: 0 });
        return record({ charge: started === 12 ? null : 0.5 });
      },
    });
    expect(await run()).toMatchObject({ stopped: "account", left: 18 });
    expect(new Set(names(resultsOf(work))).size).toBe(30);
    expect(openLedger(work).counted()).toBe(29 * 0.5 + 2);

    const more = await run();
    expect(more).toMatchObject({ stopped: null, left: 0 });
    expect(requests).toHaveLength(31 + 18);
    expect(new Set(names(resultsOf(work))).size).toBe(48);
    expect(names(resultsOf(work))).toHaveLength(48);
    expect(openLedger(work).counted()).toBe(47 * 0.5 + 2);
  });

  test("a session whose run was killed runs again, and its reservation stays", async () => {
    const { run, work, requests } = await setUp();
    openLedger(work).reserve("S1 base", 2);
    await run();
    expect(requests).toHaveLength(2);
    expect(openLedger(work).counted()).toBe(3);
  });

  test("a finished session is not taken for one of another build", async () => {
    const { run, plan, requests } = await setUp();
    await run();
    writeFileSync(join(plan.arms[0]!.build, "package.json"), '{ "version": "2.0.0" }');
    await run();
    expect(requests).toHaveLength(4);
  });
});

describe("a single check of a scenario", () => {
  test("is judged alone, and the others are judged by a later session", async () => {
    const { host, requests } = standIn();
    const root = makeTemp("o2b-benchmark-parts-");
    partsFolder(root, { ...ONE_OF_EACH, "scenarios/S1.ts": withCheck("early") });
    const parts = await partsIn(root, host);
    const build = makeTemp("o2b-benchmark-build-");
    const work = makeTemp("o2b-benchmark-work-");
    const run = async (...scenarios: string[]) => {
      const arms = [{ name: "base", build, env: {} }];
      const plan = planFor(parts, work, build, { scenarios, arms });
      const { lines, left } = await runSessions(parts, plan, { env: {} });
      return [left, ...lines.flatMap((line) => (line.dimension === "quality" ? [line.part] : []))];
    };
    expect(await run("S1/early")).toEqual([0, "early"]);
    expect(await run("S1/early")).toEqual([0]);
    expect(requests).toHaveLength(1);
    expect(await run("S1")).toEqual([0, "early", "result"]);
    expect(requests).toHaveLength(2);
  });
});

describe("a round without a verdict", () => {
  test("is run again twice and then left as not measured", async () => {
    const { run, work, requests } = await setUp({
      answer: () => record({ ended: "error", why: "the session broke off" }),
      plan: { arms: [] },
    });
    const arm = { name: "base", build: makeTemp("o2b-benchmark-build-"), env: {} };
    const outcome = await run({ arms: [arm] });
    expect(requests).toHaveLength(3);
    expect(outcome).toMatchObject({ stopped: null, left: 1 });
    expect(resultsOf(work)).toHaveLength(3);
    expect(resultsOf(work)[0]).toMatchObject({
      verdict: "none",
      missed: ["the session broke off"],
    });
    await run({ arms: [arm] });
    expect(requests).toHaveLength(3);
  });

  test("gives way to the first repeat that has one", async () => {
    const { run, work, requests } = await setUp({
      answer: (_, started) => record(started === 1 ? { ended: "error", why: "broke off" } : {}),
    });
    expect(await run()).toMatchObject({ left: 0 });
    expect(requests).toHaveLength(3);
    const verdicts = resultsOf(work).flatMap((line) =>
      line.dimension === "quality" ? [[line.arm, line.verdict]] : [],
    );
    expect(verdicts).toEqual([
      ["base", "none"],
      ["control", "pass"],
      ["base", "pass"],
    ]);
  });
});

describe("a plan file", () => {
  const write = (plan: unknown): string => {
    const file = join(makeTemp("o2b-benchmark-plan-"), "plan.json");
    writeFileSync(file, JSON.stringify(plan));
    return file;
  };
  const build = makeTemp("o2b-benchmark-build-");
  const whole = { base: build, control: true, scenarios: ["S1"], model: "one", rounds: 8 };

  test("names the arms; control is the base build with the memory text deferred", () => {
    const plan = readPlan({ ...JSON.parse(JSON.stringify(whole)), work: "w" });
    expect(plan.arms).toEqual([
      { name: "base", build, env: {} },
      { name: "control", build, env: { OPEN_SECOND_BRAIN_PROMPT_MEMORY: "deferred" } },
    ]);
    expect(plan).toMatchObject({ rounds: 8, sample: "first", workers: 1 });
    expect(plan.runCeiling).toBeUndefined();
  });

  test("a plan that names no scenario takes all of them", async () => {
    const parts = await partsWith(makeTemp("o2b-benchmark-parts-"), standIn().host, 3);
    const plan = readPlan({ ...whole, scenarios: undefined, control: false, rounds: 1 });
    expect(sessionsOf(parts, plan).map(({ scenario }) => scenario.id)).toEqual(["S1", "S2", "S3"]);
    expect(() => readPlan({ ...whole, scenarios: [] })).toThrow(/scenarios/);
  });

  test("an unknown field and a wrong one are refused by name", () => {
    expect(() => readPlan({ ...whole, sceanrios: [] })).toThrow(/sceanrios/);
    expect(() => readPlan({ ...whole, rounds: 0 })).toThrow(/rounds/);
    expect(() => readPlan({ ...whole, workers: 9 })).toThrow(/workers/);
    expect(() => readPlan({ ...whole, base: undefined })).toThrow(/base/);
  });

  test("a plan file or an option that cannot be read starts nothing and is told", () => {
    const folder = makeTemp("o2b-benchmark-plan-");
    const broken = join(folder, "broken.json");
    writeFileSync(broken, "{");
    const free = ["free", "--build", REPO_ROOT, "--work", folder];
    for (const [args, message] of [
      [["paid", "--plan", join(folder, "absent.json")], "the plan file cannot be read"],
      [["paid", "--plan", broken], "the plan file cannot be read"],
      [["paid", "--no-such-option"], "--no-such-option"],
      [[...free, "--round", "0"], "--round"],
      [[...free, "--repeats", "1.5"], "--repeats"],
      [[...free, "--arm", "an arm"], "--arm"],
    ] as const) {
      const { exitCode, stderr } = Bun.spawnSync({
        cmd: [process.execPath, join(REPO_ROOT, "benchmarks/run.ts"), ...args],
        stderr: "pipe",
      });
      expect([exitCode, stderr.toString().split("\n")[0]]).toEqual([
        2,
        expect.stringContaining(message),
      ]);
    }
  }, 20_000);

  test("the command starts nothing without a ceiling and says which option is missing", () => {
    mkdirSync(join(build, "hooks"), { recursive: true });
    const env: Record<string, string | undefined> = { ...process.env, CI: undefined };
    const result = Bun.spawnSync({
      cmd: [
        process.execPath,
        join(REPO_ROOT, "benchmarks/run.ts"),
        "paid",
        "--plan",
        write({ ...whole, scenarios: ["L1"], model: "opus" }),
        "--work",
        makeTemp("o2b-benchmark-work-"),
      ],
      env,
      stderr: "pipe",
    });
    expect(result.stderr.toString()).toContain("--run-ceiling");
    expect(result.exitCode).toBe(2);
  });
});
