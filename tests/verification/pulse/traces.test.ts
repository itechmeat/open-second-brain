/**
 * The trace export of the pulse model (tasks 3.1, 3.2 and 3.4), through a
 * stand-in exporter that writes the ITF a guided run would write, so no
 * test shard starts Quint or Java. The real rederivation runs in the CI
 * job `verification` (`traces.ts --check`).
 */
import { describe, expect, test } from "bun:test";
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { tempDirs } from "../../helpers/temp-dir.ts";
import { DELIVER, NO_RECORD, SCHEDULES, type Schedule } from "./schedules.ts";
import {
  EXPORT_CONCURRENCY,
  KEPT_DIR,
  TRACE_EXTENSION,
  exportTraces,
  quintRunArguments,
  readTraces,
  runTraces,
  traceNameOf,
  traceText,
  type Exporter,
  type QuintRun,
} from "./traces.ts";

const mkTemp = tempDirs();

/** How a stand-in run departs from a faithful one. */
type Departure = "none" | "truncate" | "extra" | "other-record" | "exit" | "no-file";

const bigint = (n: number) => ({ "#bigint": String(n) });
const none = { tag: "None", value: { "#tup": [] } };
const some = (v: unknown) => ({ tag: "Some", value: v });

/** The ITF a guided run of `run.schedule` writes; `seed` changes the observed values. */
function itfOf(run: QuintRun, departure: Departure, seed: number): string {
  const s: Schedule = run.schedule;
  const prefix = `guided::${s.row}Machine::`;
  const readers = [...new Set([1, ...s.steps.map((step) => step.reader)])];
  const deliveries = new Map(readers.map((r) => [r, ["PRJ"]]));
  const state = (index: number, act: string, picks: Record<string, unknown>) => ({
    "#meta": { index },
    [`${prefix}choice`]: s.initial,
    [`${prefix}deliveries`]: { "#map": [...deliveries].map(([r, d]) => [bigint(r), [...d]]) },
    [`${prefix}clock`]: { "#map": readers.map((r) => [bigint(r), bigint(-1)]) },
    [`${prefix}obs`]: { "#map": readers.map((r) => [bigint(r), { seen: bigint(seed + index) }]) },
    [`${prefix}idx`]: bigint(index),
    [`${prefix}act`]: act,
    [`${prefix}reader`]: bigint(index === 0 ? 0 : s.steps[index - 1]!.reader),
    [`${prefix}record`]: index === 0 ? NO_RECORD : s.steps[index - 1]!.record,
    "mbt::actionTaken": act,
    "mbt::nondetPicks": picks,
  });
  const states = [state(0, "init", { picked: some(s.initial), r: none, x: none })];
  s.steps.forEach((step, k) => {
    if (step.act === DELIVER) deliveries.get(step.reader)!.push(step.record);
    const record = departure === "other-record" && k === 0 ? "OTHER" : step.record;
    states.push(
      state(k + 1, step.act, {
        picked: none,
        r: some(bigint(step.reader)),
        x: step.act === DELIVER ? some(record) : none,
      }),
    );
  });
  if (departure === "truncate") states.pop();
  if (departure === "extra") states.push(states.at(-1)!);
  return JSON.stringify({ vars: [], states });
}

/** A stand-in exporter that records its runs. */
function standIn(departure: (run: QuintRun) => Departure = () => "none", seed = 0) {
  const runs: QuintRun[] = [];
  const exporter: Exporter = async (run) => {
    runs.push(run);
    const d = departure(run);
    if (d === "exit") return { exitCode: 1, stdout: "", stderr: "error: [QNT510] out of bounds" };
    if (d !== "no-file") writeFileSync(run.itfPath, itfOf(run, d, seed));
    return { exitCode: 0, stdout: "[ok] No violation found", stderr: "" };
  };
  return { runs, exporter };
}

const SOME = SCHEDULES.slice(0, 4);
/** How long a held stand-in run waits before it exports, so a sibling's failure settles first. */
const HOLD_MS = 50;

describe("the trace export", () => {
  test("the guided run is asked for on the TypeScript backend with one sample of exactly the schedule's steps", async () => {
    const args = quintRunArguments(3, "/tmp/out.itf.json", "guided.qnt");
    expect(args[args.indexOf("--backend") + 1]).toBe("typescript");
    expect(args).toContain("--mbt");
    expect(args).toContain("--max-samples=1");
    expect(args).toContain("--max-steps=3");
    const { runs, exporter } = standIn();
    const modules: string[] = [];
    await exportTraces(SOME, async (run) => {
      modules.push(readFileSync(join(run.cwd, "guided.qnt"), "utf8"));
      return exporter(run);
    });
    expect(modules).toHaveLength(SOME.length);
    for (const [index, run] of runs.entries()) {
      expect(run.args[run.args.indexOf("--backend") + 1]).toBe("typescript");
      expect(run.args).toContain(`--max-steps=${run.schedule.steps.length}`);
      expect(modules[index]).toContain(`${run.schedule.row}Machine(rule = NO_RULE, guided = true,`);
      expect(existsSync(run.cwd)).toBe(false);
    }
  });

  test("two independent exports give the same parsed traces, every schedule once", async () => {
    const first = await exportTraces(SCHEDULES, standIn().exporter);
    const second = await exportTraces(SCHEDULES, standIn().exporter);
    expect(first.map((t) => t.schedule)).toEqual(SCHEDULES.map((s) => s.name));
    expect(JSON.parse(JSON.stringify(first))).toEqual(JSON.parse(JSON.stringify(second)));
  });

  const refused: ReadonlyArray<readonly [string, Departure, string]> = [
    [
      "a disabled action or a choice outside its domain, which ends the run early while Quint exits 0",
      "truncate",
      "states, expected",
    ],
    ["a run longer than its schedule", "extra", "states, expected"],
    ["a run that chose another record than the schedule", "other-record", "chose reader"],
    ["a failed export", "exit", "exited 1"],
    ["a run that wrote no trace", "no-file", "wrote no trace"],
  ];
  for (const [name, departure, message] of refused) {
    test(`refuses ${name}`, async () => {
      const result = await runTraces(
        ["--out", join(mkTemp("o2b-pulse-traces-"), "out")],
        standIn(() => departure).exporter,
        SOME,
      );
      expect(result.code).toBe(1);
      expect(result.lines.join("\n")).toContain(message);
      expect(result.lines.join("\n")).toContain(`trace ${SOME[0]!.name}`);
    });

    test(`removes its work directory after ${name}`, async () => {
      const { runs, exporter } = standIn(() => departure);
      await expect(exportTraces(SOME, exporter)).rejects.toThrow(message);
      expect(runs.length).toBeGreaterThan(0);
      for (const run of runs) expect(existsSync(run.cwd)).toBe(false);
    });
  }

  test("a failed run stops new runs and waits for the active ones before removing the work directory", async () => {
    const schedules = SCHEDULES.slice(0, EXPORT_CONCURRENCY + 2);
    const failing = schedules[0]!.name;
    const { exporter } = standIn((run) => (run.schedule.name === failing ? "exit" : "none"));
    const started: QuintRun[] = [];
    const finished: Array<{ readonly name: string; readonly kept: boolean }> = [];
    const held: Exporter = async (run) => {
      started.push(run);
      if (run.schedule.name !== failing) await Bun.sleep(HOLD_MS);
      const kept = existsSync(run.cwd);
      const outcome = kept ? await exporter(run) : { exitCode: 1, stdout: "", stderr: "gone" };
      finished.push({ name: run.schedule.name, kept });
      return outcome;
    };
    await expect(exportTraces(schedules, held)).rejects.toThrow(
      `trace ${failing}: the guided run exited 1`,
    );
    expect(started.map((run) => run.schedule.name)).toEqual(
      schedules.slice(0, EXPORT_CONCURRENCY).map((s) => s.name),
    );
    expect(finished).toHaveLength(EXPORT_CONCURRENCY);
    expect(finished.every((run) => run.kept)).toBe(true);
    for (const run of started) expect(existsSync(run.cwd)).toBe(false);
  });

  test("refuses an inventory that lists a name twice, before any run", async () => {
    const { runs, exporter } = standIn();
    const result = await runTraces(["--check"], exporter, [...SOME, SOME[1]!]);
    expect(result).toEqual({ code: 1, lines: [`the schedule ${SOME[1]!.name} is listed twice`] });
    expect(runs).toEqual([]);
  });

  test("writes into a fresh directory only and leaves an occupied one as it was", async () => {
    const occupied = mkTemp("o2b-pulse-traces-");
    writeFileSync(join(occupied, "keep.txt"), "mine");
    const { runs, exporter } = standIn();
    const result = await runTraces(["--out", occupied], exporter, SOME);
    expect(result.code).toBe(1);
    expect(result.lines[0]).toContain("is not empty");
    expect(readdirSync(occupied)).toEqual(["keep.txt"]);
    expect(readFileSync(join(occupied, "keep.txt"), "utf8")).toBe("mine");
    expect(runs).toEqual([]);
    const fresh = join(mkTemp("o2b-pulse-traces-"), "new");
    expect((await runTraces(["--out", fresh], exporter, SOME)).code).toBe(0);
    expect(readdirSync(fresh).toSorted()).toEqual(
      SOME.map((s) => `${s.name}${TRACE_EXTENSION}`).toSorted(),
    );
  });

  test("a usage error is exit 2", async () => {
    for (const argv of [[], ["--check", "--out", "x"], ["--out"], ["--sideways"]]) {
      // oxlint-disable-next-line no-await-in-loop -- one argument list at a time.
      expect((await runTraces(argv, standIn().exporter, SOME)).code).toBe(2);
    }
  });
});

/** A directory of traces exported by the stand-in, as `--check --dir` reads them. */
async function keptCopy(): Promise<string> {
  const dir = join(mkTemp("o2b-pulse-kept-"), "traces");
  expect((await runTraces(["--out", dir], standIn().exporter, SOME)).code).toBe(0);
  return dir;
}
const check = (dir: string, exporter: Exporter = standIn().exporter) =>
  runTraces(["--check", "--dir", dir], exporter, SOME);
const edit = (dir: string, name: string, change: (trace: Record<string, unknown>) => void) => {
  const path = join(dir, `${name}${TRACE_EXTENSION}`);
  const trace = JSON.parse(readFileSync(path, "utf8")) as Record<string, unknown>;
  change(trace);
  writeFileSync(path, `${JSON.stringify(trace, null, 2)}\n`);
};

describe("comparing with the kept traces", () => {
  test("agrees with traces it exported", async () => {
    expect(await check(await keptCopy())).toEqual({
      code: 0,
      lines: [expect.stringContaining(`${SOME.length} traces agree`)],
    });
  });

  test("names the trace and the step of an intermediate state that differs though the last one agrees", async () => {
    const dir = await keptCopy();
    edit(dir, SOME[2]!.name, (t) => {
      const states = t["states"] as Array<{ readers: Record<string, { obs: { seen: number } }> }>;
      states[1]!.readers["1"]!.obs.seen += 100;
    });
    const result = await check(dir);
    expect(result.code).toBe(1);
    expect(result.lines).toEqual([
      `trace ${SOME[2]!.name}: step 1 (deliver) differs at .readers.1.obs.seen`,
    ]);
  });

  test("a single changed choice fails", async () => {
    const dir = await keptCopy();
    edit(dir, SOME[0]!.name, (t) => {
      (t["states"] as Array<{ record: string }>)[1]!.record = "V";
    });
    expect((await check(dir)).lines).toEqual([
      `trace ${SOME[0]!.name}: step 1 (deliver) differs at .record`,
    ]);
  });

  test("refuses a missing, an extra, an empty and an unknown-version trace", async () => {
    const missing = await keptCopy();
    const gone = join(missing, `${SOME[3]!.name}${TRACE_EXTENSION}`);
    writeFileSync(gone, "");
    expect((await check(missing)).lines).toEqual([`trace ${SOME[3]!.name} is empty`]);
    const extra = await keptCopy();
    cpSync(
      join(extra, `${SOME[0]!.name}${TRACE_EXTENSION}`),
      join(extra, `sameBoard-spare${TRACE_EXTENSION}`),
    );
    edit(extra, "sameBoard-spare", (t) => void (t["schedule"] = "sameBoard-spare"));
    expect((await check(extra)).lines).toEqual([
      "trace sameBoard-spare is kept but no schedule derives it",
    ]);
    const version = await keptCopy();
    edit(version, SOME[1]!.name, (t) => void (t["version"] = 99));
    expect((await check(version)).lines).toEqual([
      `trace ${SOME[1]!.name} has the unknown version 99`,
    ]);
    const dropped = await keptCopy();
    const rest = readdirSync(dropped).filter((f) => f !== `${SOME[3]!.name}${TRACE_EXTENSION}`);
    const only = join(mkTemp("o2b-pulse-kept-"), "traces");
    mkdirSync(only);
    for (const f of rest) cpSync(join(dropped, f), join(only, f));
    expect((await check(only)).lines).toEqual([
      `trace ${SOME[3]!.name} is missing from the kept traces`,
    ]);
  });

  test("a kept trace read with either line ending compares the same", async () => {
    const dir = await keptCopy();
    const path = join(dir, `${SOME[0]!.name}${TRACE_EXTENSION}`);
    writeFileSync(path, readFileSync(path, "utf8").replaceAll("\n", "\r\n"));
    expect((await check(dir)).code).toBe(0);
  });

  test("the committed traces are exactly the inventory, one file per schedule", () => {
    const kept = readTraces(KEPT_DIR);
    expect([...kept.keys()].toSorted()).toEqual(SCHEDULES.map((s) => s.name).toSorted());
    for (const s of SCHEDULES) {
      const trace = kept.get(s.name)!;
      expect([s.name, trace.states.length]).toEqual([s.name, s.steps.length + 1]);
      expect(JSON.parse(traceText(trace))).toEqual(trace);
    }
  });
});

describe("the path rules of trace names", () => {
  test("a name is read from a native path of either platform, spaces and all", () => {
    expect(
      traceNameOf("C:\\Users\\a b\\repo\\verification\\pulse\\traces\\closeRank-left.json"),
    ).toBe("closeRank-left");
    expect(traceNameOf("/home/a b/repo/verification/pulse/traces/closeRank-left.json")).toBe(
      "closeRank-left",
    );
    expect(traceNameOf("closeRank-left.json")).toBe("closeRank-left");
    expect(traceNameOf("traces/closeRank-left.txt")).toBeNull();
    expect(traceNameOf("traces/.json")).toBeNull();
  });

  test("a name in the wrong case or a similar sibling does not stand for the schedule", async () => {
    const dir = join(mkTemp("o2b-pulse-kept-"), "traces");
    expect((await runTraces(["--out", dir], standIn().exporter, SOME)).code).toBe(0);
    const name = SOME[0]!.name;
    for (const wrong of [name.toLowerCase(), `${name}2`]) {
      const copy = join(mkTemp("o2b-pulse-kept-"), "traces");
      cpSync(dir, copy, { recursive: true });
      const text = readFileSync(join(copy, `${name}${TRACE_EXTENSION}`), "utf8").replace(
        `"schedule": "${name}"`,
        `"schedule": "${wrong}"`,
      );
      writeFileSync(join(copy, `${wrong}${TRACE_EXTENSION}`), text);
      // On a case-insensitive file system the wrong-case write lands in the original file,
      // whose name then differs from the schedule it names; either way the check names it.
      // oxlint-disable-next-line no-await-in-loop -- one wrong name at a time.
      const result = await runTraces(["--check", "--dir", copy], standIn().exporter, SOME);
      const lines = result.lines.join("\n");
      expect(lines).toContain(wrong);
    }
  });
});
