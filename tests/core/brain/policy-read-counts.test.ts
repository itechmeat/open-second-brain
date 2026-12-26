/**
 * How often each listed run reads `_brain.yaml`, the settings shards and
 * the freeze marker, on an unswitched machine and on a store-only one:
 * the settings and permissions commands, freeze and unfreeze, the daily
 * pass, a search, the doctor, a write batch of ten note creations and one
 * of ten note updates, one tool server answering ten reads and ten writes,
 * and the session start hook (a child process, counted by its preload).
 *
 * Every run gets a machine of its own, so nothing an earlier run read is
 * reused: the counts are those of a fresh process. The clock of a counted
 * run stands past the racy window of `fs-stamp.ts`, the regime of a
 * process that starts long after the last change and the same for every
 * run however long it takes, so a stamp vouches for its bytes at once.
 * Each run succeeds, and reads each of the three files no more often than
 * on the tree before the policy door (the table below) plus the growth the
 * design settles, and at least once wherever the base read it.
 *
 * A search that finds no index starts its background build in a process of
 * its own and answers as soon as the index is usable, while that process
 * still has its outcome to record. So the machine of a test is removed only
 * when every process the run started has ended: a worker that finds its
 * store gone counts the skipped write, and would create the folder of that
 * counter again behind the cleanup.
 */
import { testRulePolicy } from "../../helpers/rule-policy.ts";
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  setDefaultTimeout,
  setSystemTime,
  spyOn,
  test,
} from "bun:test";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { STORE_ROOT_ENV } from "../../../src/core/store/constants.ts";
import { applyWriteBatch } from "../../../src/core/brain/notes/write-batch.ts";
import * as o2bCommand from "../../../src/core/maintenance/o2b-command.ts";
import { TRANSPORT_REACH } from "../../../src/core/paths/index.ts";
import { processDirsEnv } from "../../../src/core/runtime/platform-dirs.ts";
import { gone } from "../../helpers/audit-history.ts";
import { CLI_SPAWN_BUDGET_MS } from "../../helpers/cli-timeout.ts";
import { mcpHarness } from "../../helpers/in-process-mcp.ts";
import { homeEnv } from "../../helpers/platform.ts";
import {
  countReads,
  RACY_WINDOW_PASSED_MS,
  READ_COUNTS_FILE_ENV,
  READ_COUNTS_SETTLE_ENV,
  type ReadCounts,
} from "../../helpers/read-counter.ts";
import { runCli } from "../../helpers/run-cli.ts";
import { tempDirs } from "../../helpers/temp-dir.ts";
import { makeTriggerFixture, type TriggerFixture } from "./dream-trigger/fixture.ts";
import { switchDevice } from "./store-only/fixtures.ts";
import { makeStoreEnv, type StoreEnv } from "../store/fixtures/store-env.ts";

setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = resolve(HERE, "..", "..", "..");
const HOOK = join(REPO, "hooks", "active-inject.ts");
const COUNTER = join(REPO, "tests", "helpers", "read-counter-preload.ts");
const SPAWNS = join(REPO, "tests", "hooks", "fixtures", "record-spawns-preload.ts");

const mkTemp = tempDirs();

type Fixture = "unswitched" | "store-only";

interface Machine {
  readonly fixture: Fixture;
  readonly vault: string;
  readonly configPath: string;
  readonly storeRoot: string;
}

let env: StoreEnv | null = null;
let trigger: TriggerFixture | null = null;
/** The background processes a run started: their arguments and process ids. */
let started: { readonly argv: ReadonlyArray<string>; readonly pid: number }[] = [];
let startSpy: { mockRestore(): void } | null = null;
beforeEach(() => {
  started = [];
  const start = o2bCommand.spawnSelfDetached;
  startSpy = spyOn(o2bCommand, "spawnSelfDetached").mockImplementation((argv, ...rest) => {
    const child = start(argv, ...rest);
    started.push({ argv, pid: child.pid });
    return child;
  });
});
afterEach(async () => {
  startSpy?.mockRestore();
  startSpy = null;
  const ended = await Promise.all(started.map(({ pid }) => gone(pid, CLI_SPAWN_BUDGET_MS)));
  expect(ended).toEqual(started.map(() => true));
  env?.cleanup();
  env = null;
  trigger?.cleanup();
  trigger = null;
});

function machine(fixture: Fixture, prefix: string): Machine {
  env = makeStoreEnv(prefix);
  if (fixture === "store-only") switchDevice(env.storeRoot);
  return { fixture, vault: env.vault, configPath: env.configPath, storeRoot: env.storeRoot };
}

function cli(m: Machine, args: ReadonlyArray<string>) {
  return runCli(args, { env: { OPEN_SECOND_BRAIN_CONFIG: m.configPath } });
}

/** Run a command that must succeed: a run that fails early reads less and proves nothing. */
async function succeeds(m: Machine, args: ReadonlyArray<string>): Promise<void> {
  const out = await cli(m, args);
  expect({ args, exit: out.returncode, stderr: out.stderr }).toEqual({
    args,
    exit: 0,
    stderr: expect.any(String),
  });
}

const DOCUMENT = [
  "version: 1",
  "default_action: deny",
  "agents:",
  "  codex:",
  "    role: reviewer",
  "    write: allow",
  "entries:",
  "  - id: freeze-notes",
  "    agent: codex",
  "    action: write",
  "    target: notes/foo.md",
  "    verdict: deny",
].join("\n");

const BINDING = [
  "schema_version: 1",
  "write_binding:",
  "  path_prefixes:",
  '    - "Notes"',
  "",
].join("\n");

/** Prepare a machine before its counted run starts. */
async function prepare(m: Machine, what: string): Promise<void> {
  const brain = join(m.vault, "Brain");
  switch (what) {
    case "document":
      mkdirSync(brain, { recursive: true });
      writeFileSync(join(brain, "_permissions.yaml"), `${DOCUMENT}\n`, "utf8");
      return;
    case "ledger": {
      const dir = join(brain, "logs", "decisions");
      mkdirSync(dir, { recursive: true });
      writeFileSync(
        join(dir, "2026-10.aaaa.jsonl"),
        `${JSON.stringify({
          ts: "2026-10-10T10:00:00Z",
          actor: "codex",
          via: "token",
          action: "write",
          target: "notes/foo.md",
          verdict: "deny",
          source: "entry:freeze-notes",
          reason: "scoped entry",
        })}\n`,
        "utf8",
      );
      return;
    }
    case "threshold":
      await succeeds(m, ["brain", "settings", "set", "dream.candidate_threshold", "7"]);
      return;
    case "frozen":
      await succeeds(m, ["brain", "freeze", "--reason", "held"]);
      return;
    case "binding":
      writeFileSync(join(brain, "_brain.yaml"), BINDING, "utf8");
      return;
    case "binding-notes":
      writeFileSync(join(brain, "_brain.yaml"), BINDING, "utf8");
      mkdirSync(join(m.vault, "Notes"), { recursive: true });
      for (let i = 0; i < 10; i += 1) {
        writeFileSync(join(m.vault, "Notes", `kept-${i}.md`), `note ${i}\n`, "utf8");
      }
      return;
    default:
      throw new Error(`unknown preparation ${what}`);
  }
}

const SETTING = "guardrails.derived_fact_synthesis";

interface Run {
  readonly name: string;
  readonly prepare?: string;
  readonly run: (m: Machine) => Promise<void> | void;
  /** The background commands the run starts (default none). */
  readonly starts?: ReadonlyArray<string>;
}

const RUNS: ReadonlyArray<Run> = [
  {
    name: "permissions show",
    prepare: "document",
    run: (m) => succeeds(m, ["brain", "permissions", "show", "--json"]),
  },
  {
    name: "permissions ledger",
    prepare: "ledger",
    run: (m) => succeeds(m, ["brain", "permissions", "ledger", "--json"]),
  },
  {
    name: "settings get",
    prepare: "threshold",
    run: (m) => succeeds(m, ["brain", "settings", "get", "dream.candidate_threshold"]),
  },
  {
    name: "settings list",
    prepare: "threshold",
    run: (m) => succeeds(m, ["brain", "settings", "list"]),
  },
  {
    name: "settings set",
    run: (m) => succeeds(m, ["brain", "settings", "set", "dream.candidate_threshold", "9"]),
  },
  {
    name: "settings unset",
    prepare: "threshold",
    run: (m) => succeeds(m, ["brain", "settings", "unset", "dream.candidate_threshold"]),
  },
  {
    name: "freeze",
    run: (m) => succeeds(m, ["brain", "freeze", "--json"]),
  },
  {
    name: "unfreeze",
    prepare: "frozen",
    run: (m) => succeeds(m, ["brain", "unfreeze", "--json"]),
  },
  {
    name: "brain doctor",
    run: (m) => succeeds(m, ["brain", "doctor", "--json"]),
  },
  {
    name: "one search",
    run: (m) => succeeds(m, ["search", "query", "kingfisher", "--json"]),
    starts: ["search reindex"],
  },
  {
    name: "write batch of ten note creations",
    prepare: "binding",
    run: (m) => {
      const result = applyWriteBatch(
        m.vault,
        Array.from({ length: 10 }, (_, i) => ({
          kind: "create_note" as const,
          path: `Notes/batch-${i}.md`,
          content: `note ${i}`,
        })),
        { policy: testRulePolicy, platformDirsEnv: processDirsEnv(), configPath: m.configPath },
      );
      expect(result.applied).toBe(10);
    },
  },
  {
    // Updates resolve their targets in the privacy judgement as well, so
    // this batch reaches all three memo sites.
    name: "write batch of ten note updates",
    prepare: "binding-notes",
    run: (m) => {
      const result = applyWriteBatch(
        m.vault,
        Array.from({ length: 10 }, (_, i) => ({
          kind: "update_note" as const,
          path: `Notes/kept-${i}.md`,
          body: `updated ${i}`,
        })),
        { policy: testRulePolicy, platformDirsEnv: processDirsEnv(), configPath: m.configPath },
      );
      expect(result.applied).toBe(10);
    },
  },
  {
    // On an unswitched machine a value off the shipped default counts as
    // the operator's, so the ten writes there set the default itself: each
    // is a whole write that changes nothing.
    name: "tool server: ten reads and ten writes",
    run: async (m) => {
      const legacy = m.fixture === "unswitched";
      const harness = mcpHarness(mkTemp, {
        brain: legacy,
        config: "agent_name: claude\n",
        runtime: { reach: TRANSPORT_REACH.local },
      });
      if (legacy) {
        writeFileSync(join(harness.vault, "Brain", "_brain.yaml"), "schema_version: 1\n", "utf8");
      }
      // A shipped default the read names, so the write on a legacy tree is a no-op.
      const name = legacy ? "dream.candidate_threshold" : SETTING;
      for (let i = 0; i < 10; i += 1) {
        // oxlint-disable-next-line no-await-in-loop -- one server, one call at a time, in order
        const read = await harness.call("brain_settings", { action: "get", name });
        expect([read.isError, read.text]).toEqual([false, expect.any(String)]);
        const value = legacy ? (read.structured as { default: unknown }).default : i % 2 === 0;
        expect(value).not.toBeUndefined();
        // oxlint-disable-next-line no-await-in-loop -- one server, one call at a time, in order
        const written = await harness.call("brain_settings", { action: "set", name, value });
        expect([written.isError, written.text]).toEqual([false, expect.any(String)]);
      }
    },
  },
];

/**
 * The counts of each run on the tree before the policy door, by fixture
 * (`evidence.md`, the read counts of the base). A run reads each of the
 * three files no more often than this plus its accepted growth, and at
 * least once where this count is above zero.
 */
const BASE: Readonly<Record<string, Readonly<Partial<Record<Fixture, ReadCounts>>>>> = {
  "permissions show": {
    unswitched: { brainYaml: 0, settingsShards: 0, freezeMarker: 0 },
    "store-only": { brainYaml: 0, settingsShards: 2, freezeMarker: 0 },
  },
  "permissions ledger": {
    unswitched: { brainYaml: 0, settingsShards: 0, freezeMarker: 0 },
    "store-only": { brainYaml: 0, settingsShards: 1, freezeMarker: 0 },
  },
  "settings get": {
    unswitched: { brainYaml: 1, settingsShards: 0, freezeMarker: 0 },
    "store-only": { brainYaml: 0, settingsShards: 1, freezeMarker: 0 },
  },
  "settings list": {
    unswitched: { brainYaml: 1, settingsShards: 0, freezeMarker: 0 },
    "store-only": { brainYaml: 0, settingsShards: 2, freezeMarker: 0 },
  },
  "settings set": {
    unswitched: { brainYaml: 3, settingsShards: 0, freezeMarker: 0 },
    "store-only": { brainYaml: 0, settingsShards: 5, freezeMarker: 0 },
  },
  "settings unset": {
    unswitched: { brainYaml: 3, settingsShards: 0, freezeMarker: 0 },
    "store-only": { brainYaml: 0, settingsShards: 4, freezeMarker: 0 },
  },
  freeze: {
    unswitched: { brainYaml: 0, settingsShards: 0, freezeMarker: 0 },
    "store-only": { brainYaml: 0, settingsShards: 1, freezeMarker: 0 },
  },
  unfreeze: {
    unswitched: { brainYaml: 0, settingsShards: 0, freezeMarker: 1 },
    "store-only": { brainYaml: 0, settingsShards: 0, freezeMarker: 1 },
  },
  "brain doctor": {
    unswitched: { brainYaml: 12, settingsShards: 0, freezeMarker: 0 },
    "store-only": { brainYaml: 1, settingsShards: 25, freezeMarker: 0 },
  },
  "one search": {
    unswitched: { brainYaml: 4, settingsShards: 0, freezeMarker: 0 },
    "store-only": { brainYaml: 0, settingsShards: 4, freezeMarker: 0 },
  },
  "write batch of ten note creations": {
    unswitched: { brainYaml: 21, settingsShards: 0, freezeMarker: 0 },
    "store-only": { brainYaml: 0, settingsShards: 12, freezeMarker: 0 },
  },
  "write batch of ten note updates": {
    unswitched: { brainYaml: 21, settingsShards: 0, freezeMarker: 0 },
    "store-only": { brainYaml: 0, settingsShards: 12, freezeMarker: 0 },
  },
  "tool server: ten reads and ten writes": {
    unswitched: { brainYaml: 31, settingsShards: 0, freezeMarker: 0 },
    "store-only": { brainYaml: 0, settingsShards: 52, freezeMarker: 0 },
  },
  "one dream pass": {
    unswitched: { brainYaml: 0, settingsShards: 97, freezeMarker: 0 },
    "store-only": { brainYaml: 0, settingsShards: 67, freezeMarker: 0 },
  },
  "the session start hook": { unswitched: { brainYaml: 0, settingsShards: 32, freezeMarker: 0 } },
};

/**
 * Accepted growth over the base counts, with its measured number
 * (`openspec/changes/policy-door/evidence.md`, section 0.6 and 3.2):
 * the settings fold lives in a caller-owned handle or run memo now, so a
 * direct entry point that runs once per operation no longer keeps it
 * across calls. A run reads each file no more often than its base count
 * plus the growth listed here; every key not listed stays at or below its
 * base count.
 */
const ACCEPTED_GROWTH: Readonly<
  Record<string, Readonly<Partial<Record<Fixture, Partial<ReadCounts>>>>>
> = {
  // Its look for a command in the settings of the brain reads the file once,
  // on a switched machine too, where no other check reads it as settings.
  "brain doctor": {
    unswitched: { brainYaml: 1 },
    "store-only": { brainYaml: 1, settingsShards: 11 },
  },
  "one search": { "store-only": { settingsShards: 2 } },
  "one dream pass": { unswitched: { settingsShards: 7 }, "store-only": { settingsShards: 7 } },
  "the session start hook": { unswitched: { settingsShards: 5 } },
};

const KEYS: ReadonlyArray<keyof ReadCounts> = ["brainYaml", "settingsShards", "freezeMarker"];

describe("reads of the settings, the shards and the marker per run", () => {
  for (const fixture of ["unswitched", "store-only"] as const) {
    for (const run of RUNS) {
      test(`${run.name} (${fixture})`, async () => {
        const m = machine(fixture, `o2b-read-counts-${fixture}-`);
        if (run.prepare !== undefined) await prepare(m, run.prepare);
        setSystemTime(Date.now() + RACY_WINDOW_PASSED_MS);
        const counter = countReads();
        try {
          await run.run(m);
        } finally {
          counter.stop();
          setSystemTime();
        }
        const commands = started.map(({ argv }) => {
          const at = argv.indexOf("search");
          return at < 0 ? argv.join(" ") : argv.slice(at, at + 2).join(" ");
        });
        expect(commands).toEqual([...(run.starts ?? [])]);
        report(run.name, fixture, counter.counts);
      });
    }
  }

  const DREAM: Readonly<Record<"vault" | "env", Fixture>> = {
    vault: "unswitched",
    env: "store-only",
  };
  for (const layout of ["vault", "env"] as const) {
    test(`one dream pass (${DREAM[layout]})`, async () => {
      trigger = makeTriggerFixture({ layout });
      setSystemTime(Date.now() + RACY_WINDOW_PASSED_MS);
      const counter = countReads();
      let result;
      try {
        result = await runCli(["dream", "run"], {
          env: { OPEN_SECOND_BRAIN_CONFIG: trigger.configPath },
        });
      } finally {
        counter.stop();
        setSystemTime();
      }
      expect(result.returncode).toBe(0);
      report("one dream pass", DREAM[layout], counter.counts);
    });
  }

  test("the session start hook, in a child process", async () => {
    trigger = makeTriggerFixture();
    const scratch = mkTemp("o2b-read-counts-hook-");
    const out = join(scratch, "counts.json");
    const spawns = join(scratch, "spawns.log");
    const child = Bun.spawn(["bun", "--preload", COUNTER, "--preload", SPAWNS, HOOK], {
      stdin: "pipe",
      stdout: "pipe",
      stderr: "pipe",
      env: {
        ...process.env,
        ...homeEnv(join(trigger.tmp, "home")),
        OPEN_SECOND_BRAIN_CONFIG: trigger.configPath,
        [STORE_ROOT_ENV]: trigger.storeRoot,
        O2B_DEVICE_ID: "dev-a",
        OPEN_SECOND_BRAIN_DREAM_AUTO: "false",
        OPEN_SECOND_BRAIN_RUNTIME_NOTICES: "false",
        [READ_COUNTS_FILE_ENV]: out,
        [READ_COUNTS_SETTLE_ENV]: "1",
        RECORD_SPAWNS_TO: spawns,
      },
    });
    child.stdin.write(JSON.stringify({ hook_event_name: "SessionStart", source: "startup" }));
    await child.stdin.end();
    const stderr = await new Response(child.stderr).text();
    await new Response(child.stdout).text();
    expect({ exit: await child.exited, stderr }).toEqual({ exit: 0, stderr: "" });
    expect(existsSync(out)).toBe(true);
    expect(existsSync(spawns)).toBe(false);
    report("the session start hook", "unswitched", JSON.parse(readFileSync(out, "utf8")));
  });
});

/** Hold one measured run to the counts of the base, and print them when `O2B_PRINT_READS` is set. */
function report(name: string, fixture: Fixture, measured: ReadCounts): void {
  const base = BASE[name]?.[fixture];
  if (base === undefined) throw new Error(`no base counts recorded for ${name} (${fixture})`);
  if (process.env["O2B_PRINT_READS"] !== undefined) {
    console.log(`READS ${name} (${fixture}) ${JSON.stringify(measured)}`);
  }
  for (const key of KEYS) {
    // A counter that stopped intercepting counts nothing: where the base
    // read a file, the run must be seen reading it.
    if (base[key] > 0 && measured[key] === 0) {
      expect([name, fixture, key, measured[key]]).toEqual([name, fixture, key, base[key]]);
    }
    const ceiling = base[key] + (ACCEPTED_GROWTH[name]?.[fixture]?.[key] ?? 0);
    if (measured[key] <= ceiling) continue;
    expect([name, fixture, key, measured[key]]).toEqual([name, fixture, key, ceiling]);
  }
}
