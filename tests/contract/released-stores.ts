/**
 * Vaults written by released versions of Open Second Brain
 * (`tests/fixtures/released-stores/<version>.txt`): the list of versions,
 * the texts of the scenario each release ran, and the shared steps that
 * open such a vault with the current code.
 *
 * Each fixture is the vault that one release wrote with a few of its own
 * commands, kept as a tree archive (`tests/helpers/tree-archive.ts`) and
 * built once by the builder `CLAUDE.md` names under "Stored data
 * baseline", which nothing here starts. A fixture is never rebuilt to make a test pass: a test that fails on an
 * unchanged fixture has found a release whose data the current code no
 * longer reads.
 */

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { REPO_ROOT } from "../../scripts/surface-snapshot.ts";
import { REMOVE_SCRATCH_TIMEOUT_MS, removeScratch } from "../e2e/fixtures/update-machine.ts";
import { CLI_CHILD_LIMIT_MS, CLI_SPAWN_BUDGET_MS } from "../helpers/cli-timeout.ts";
import { homeEnv } from "../helpers/platform.ts";
import { markedProcessesEnded, PROCESS_MARK_ENV } from "../helpers/process-mark.ts";
import { runCli } from "../helpers/run-cli.ts";
import { decodeTree } from "../helpers/tree-archive.ts";

/** The released versions whose vaults are kept, oldest first. */
export const RELEASED_VERSIONS = ["2.0.1", "2.2.0", "2.6.1", "2.6.4", "2.7.0", "2.7.1"] as const;
export type ReleasedVersion = (typeof RELEASED_VERSIONS)[number];

/** The texts of the scenario every release ran. */
export const RELEASED_SCENARIO = Object.freeze({
  agent: "agent-a",
  device: "dev-a",
  preferenceTopic: "plain-words",
  preferencePrinciple: "Use plain words in every answer.",
  signalTopic: "tests-first",
  signalPrinciple: "Write the failing test first.",
  note: "The release notes were drafted.",
  topicTitle: "Compatibility baseline",
  /** Written by 2.7.1 alone, the last release whose pinned note every project shares. */
  sharedNote: "The gauge service listens on 40112.",
});

/** The commands `version` ran on a fresh vault, after `o2b init --vault <vault> ...`. */
export function releasedScenarioCommands(
  vault: string,
  version: string,
): ReadonlyArray<ReadonlyArray<string>> {
  const s = RELEASED_SCENARIO;
  const sharedNote = ["operation=write", `content=${s.sharedNote}`];
  return [
    ["init", "--vault", vault, "--agent-name", s.agent, "--timezone", "UTC"],
    ["brain", "init"],
    [
      "brain",
      "feedback",
      "--topic",
      s.preferenceTopic,
      "--signal",
      "positive",
      "--principle",
      s.preferencePrinciple,
      "--force-confirmed",
    ],
    [
      "brain",
      "feedback",
      "--topic",
      s.signalTopic,
      "--signal",
      "positive",
      "--principle",
      s.signalPrinciple,
    ],
    ["brain", "note", s.note],
    ["topic", "create", s.topicTitle],
    ...(version === "2.7.1"
      ? [["tool-call", "brain_pinned_context", ...sharedNote.flatMap((arg) => ["--tool-arg", arg])]]
      : []),
  ];
}

/** The repository-relative directory of the fixtures. */
export const RELEASED_STORES_DIR = "tests/fixtures/released-stores";

/** The repository-relative path of one fixture. */
export function releasedStorePath(version: string): string {
  return `${RELEASED_STORES_DIR}/${version}.txt`;
}

/** The platform path of one fixture below `root`. */
export function releasedStoreFile(root: string, version: string): string {
  return join(root, ...releasedStorePath(version).split("/"));
}

/** One command of the opening table (design Decision 5) and what its output must show. */
export interface ReleasedCommand {
  readonly name: "repair status" | "repair run" | "doctor" | "preference" | "signal" | "topic list";
  readonly args: ReadonlyArray<string>;
  /** What breaks the row in the parsed JSON output, or null. */
  readonly check: (output: Record<string, unknown>) => string | null;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

/** The commands both passes run, in order. */
export const RELEASED_COMMANDS: ReadonlyArray<ReleasedCommand> = [
  {
    name: "repair status",
    args: ["brain", "repair", "status", "--json"],
    check: (out) =>
      asRecord(out["off"])?.["all"] === false ? null : `off.all is ${JSON.stringify(out["off"])}`,
  },
  {
    name: "repair run",
    args: ["brain", "repair", "run", "--json"],
    check: (out) => (out["ok"] === true ? null : `ok is ${JSON.stringify(out["ok"])}`),
  },
  {
    name: "doctor",
    args: ["brain", "doctor", "--json"],
    check: (out) =>
      Array.isArray(out["errors"]) && out["errors"].length === 0
        ? null
        : `errors is ${JSON.stringify(out["errors"])}`,
  },
  {
    name: "preference",
    args: ["brain", "query", "--preference", `pref-${RELEASED_SCENARIO.preferenceTopic}`, "--json"],
    check: (out) => {
      const pref = asRecord(out["preference"]);
      if (pref?.["principle"] !== RELEASED_SCENARIO.preferencePrinciple) {
        return `preference.principle is ${JSON.stringify(pref?.["principle"])}`;
      }
      return pref["status"] === "confirmed"
        ? null
        : `preference.status is ${JSON.stringify(pref["status"])}`;
    },
  },
  {
    name: "signal",
    args: ["brain", "query", "--topic", RELEASED_SCENARIO.signalTopic, "--json"],
    check: (out) => {
      const signals = out["signals"];
      if (!Array.isArray(signals) || signals.length !== 1) {
        return `signals is ${JSON.stringify(signals)}`;
      }
      const principle = asRecord(signals[0])?.["principle"];
      return principle === RELEASED_SCENARIO.signalPrinciple
        ? null
        : `the signal's principle is ${JSON.stringify(principle)}`;
    },
  },
  {
    name: "topic list",
    args: ["topic", "list", "--json"],
    check: (out) => {
      const topics = out["topics"];
      if (!Array.isArray(topics) || topics.length !== 1) {
        return `topics is ${JSON.stringify(topics)}`;
      }
      const title = asRecord(topics[0])?.["title"];
      return title === RELEASED_SCENARIO.topicTitle
        ? null
        : `the topic's title is ${JSON.stringify(title)}`;
    },
  },
];

/**
 * What breaks the row of `command` in an exit code and the standard output
 * of its run, or null. The output is accepted with line feeds or with a
 * carriage return and a line feed.
 */
export function commandBreach(
  command: ReleasedCommand,
  code: number,
  stdout: string,
): string | null {
  if (code !== 0) return `${command.name}: exit code ${code}`;
  let parsed: unknown;
  try {
    parsed = JSON.parse(stdout.replace(/\r\n/g, "\n"));
  } catch {
    return `${command.name}: the output is not JSON: ${stdout.slice(0, 400)}`;
  }
  const record = asRecord(parsed);
  if (record === null) return `${command.name}: the output is not a JSON object`;
  const breach = command.check(record);
  return breach === null ? null : `${command.name}: ${breach}`;
}

/** The name of the format page a release copies into the store root and each partition. */
const FORMAT_PAGE = "FORMAT.md";

/**
 * The paths of the fixture's `entries` whose earlier bytes `dir` no longer
 * holds: a shard (`.jsonl`) must exist and start with the fixture's bytes;
 * a format page must hold the fixture's bytes or those of `shippedFormat`;
 * every other file must hold exactly the fixture's bytes.
 */
export function earlierBytesBroken(
  entries: ReadonlyMap<string, Uint8Array>,
  dir: string,
  shippedFormat: Uint8Array,
): string[] {
  const broken: string[] = [];
  for (const [path, expected] of entries) {
    const file = join(dir, ...path.split("/"));
    if (!existsSync(file)) {
      broken.push(path);
      continue;
    }
    const actual = readFileSync(file);
    const same = (bytes: Uint8Array): boolean => Buffer.compare(actual, bytes) === 0;
    if (path.endsWith(".jsonl")) {
      const prefix = actual.subarray(0, expected.length);
      if (actual.length < expected.length || Buffer.compare(prefix, expected) !== 0) {
        broken.push(path);
      }
    } else if (path.split("/").at(-1) === FORMAT_PAGE) {
      if (!same(expected) && !same(shippedFormat)) broken.push(path);
    } else if (!same(expected)) {
      broken.push(path);
    }
  }
  return broken;
}

/** Every file below `dir`, by its relative path with forward slashes, as bytes. */
export function treeBytes(dir: string): Map<string, Buffer> {
  const out = new Map<string, Buffer>();
  const walk = (at: string, prefix: string): void => {
    for (const entry of readdirSync(at, { withFileTypes: true })) {
      const rel = prefix === "" ? entry.name : `${prefix}/${entry.name}`;
      const full = join(at, entry.name);
      if (entry.isDirectory()) walk(full, rel);
      else if (entry.isFile()) out.set(rel, readFileSync(full));
    }
  };
  walk(dir, "");
  return new Map([...out].toSorted(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
}

/** The paths whose bytes differ between two snapshots of one tree, files added or gone included. */
function changedPaths(
  before: ReadonlyMap<string, Buffer>,
  after: ReadonlyMap<string, Buffer>,
): string[] {
  const paths = new Set([...before.keys(), ...after.keys()]);
  return [...paths].filter((path) => {
    const a = before.get(path);
    const b = after.get(path);
    return a === undefined || b === undefined || Buffer.compare(a, b) !== 0;
  });
}

/** One machine that opens a copy of a released vault with the current code. */
export interface ReleasedMachine {
  readonly scratch: string;
  readonly vault: string;
  readonly env: Record<string, string>;
  readonly entries: ReadonlyMap<string, Buffer>;
}

/**
 * Decode the fixture of `version` into `<scratch>/vault` and build the
 * environment of one machine: per-user directories under the scratch
 * directory, the device `dev-a`, the automatic dream off, and the three
 * switches of the test sandbox set back (content repairs on, the
 * automatic store migration at its default, no store root, so the store
 * is found in the vault). Every process it starts carries the scratch
 * directory as its mark.
 */
export function releasedMachine(version: ReleasedVersion): ReleasedMachine {
  const scratch = mkdtempSync(join(tmpdir(), `o2b-released-${version}-`));
  const vault = join(scratch, "vault");
  mkdirSync(vault);
  const parsed = decodeTree(readFileSync(releasedStoreFile(REPO_ROOT, version), "utf8"), vault);
  const config = join(scratch, "config", "open-second-brain", "config.yaml");
  mkdirSync(join(config, ".."), { recursive: true });
  const s = RELEASED_SCENARIO;
  writeFileSync(
    config,
    `vault: ${JSON.stringify(vault)}\nagent_name: "${s.agent}"\ndevice_id: "${s.device}"\n`,
  );
  const env: Record<string, string> = {
    ...homeEnv(join(scratch, "home")),
    XDG_CONFIG_HOME: join(scratch, "config"),
    XDG_STATE_HOME: join(scratch, "state"),
    XDG_DATA_HOME: join(scratch, "data"),
    XDG_CACHE_HOME: join(scratch, "cache"),
    LOCALAPPDATA: join(scratch, "localappdata"),
    APPDATA: join(scratch, "appdata"),
    OPEN_SECOND_BRAIN_CONFIG: config,
    OPEN_SECOND_BRAIN_DEDUP_CACHE_DIR: join(scratch, "dedup-cache"),
    O2B_DEVICE_ID: s.device,
    OPEN_SECOND_BRAIN_DREAM_AUTO: "false",
    O2B_REPAIRS_OFF: "none",
    OPEN_SECOND_BRAIN_AUTO_STORE_MIGRATION: "",
    OPEN_SECOND_BRAIN_STORE_ROOT: "",
    [PROCESS_MARK_ENV]: scratch,
  };
  return { scratch, vault, env, entries: parsed.files };
}

/**
 * One pass: every command of {@link RELEASED_COMMANDS} in a child process
 * with the vault as its working directory (in no git repository, so no
 * command stamps a project), then a wait until every process of the
 * machine, detached ones included, has ended. Returns the breaches.
 */
async function releasedPass(machine: ReleasedMachine): Promise<string[]> {
  const breaches: string[] = [];
  for (const command of RELEASED_COMMANDS) {
    // oxlint-disable-next-line no-await-in-loop -- the commands run in their order, one at a time
    const result = await runCli(command.args, {
      env: machine.env,
      cwd: machine.vault,
      subprocess: true,
      limitMs: CLI_CHILD_LIMIT_MS,
    });
    const breach = commandBreach(command, result.returncode, result.stdout);
    if (breach !== null) breaches.push(`${breach}\nstderr:\n${result.stderr}`);
  }
  await markedProcessesEnded(machine.scratch, CLI_SPAWN_BUDGET_MS);
  return breaches;
}

/** The timeout of a block that starts the six children of one pass. */
const PASS_TIMEOUT_MS = 3 * CLI_SPAWN_BUDGET_MS;

/**
 * The cases of one released version (design Decision 5): the release's
 * content is read, no earlier byte is changed, and a second pass changes
 * nothing. Called once by the test file of that version.
 */
export function releasedVaultCases(version: ReleasedVersion): void {
  describe(`the vault ${version} wrote, opened with the current code`, () => {
    let machine: ReleasedMachine | null = null;
    let afterFirst: Map<string, Buffer> | null = null;
    let firstBreaches: string[] | null = null;

    // The first pass runs in setup, so a test selected alone still finds its result.
    beforeAll(async () => {
      machine = releasedMachine(version);
      firstBreaches = await releasedPass(machine);
      afterFirst = treeBytes(machine.vault);
    }, CLI_SPAWN_BUDGET_MS + PASS_TIMEOUT_MS);

    afterAll(async () => {
      // A repair run may render the read-only pulse page into the vault.
      await removeScratch(machine?.scratch ?? null);
    }, REMOVE_SCRATCH_TIMEOUT_MS);

    test("the release's content is read", () => {
      expect(firstBreaches).toEqual([]);
    });

    test(
      "no earlier byte is changed",
      () => {
        expect(afterFirst).not.toBeNull();
        const shipped = readFileSync(join(REPO_ROOT, "src", "core", "store", FORMAT_PAGE));
        expect(earlierBytesBroken(machine!.entries, machine!.vault, shipped)).toEqual([]);
      },
      CLI_SPAWN_BUDGET_MS,
    );

    test(
      "a second pass changes nothing",
      async () => {
        expect(afterFirst).not.toBeNull();
        const breaches = await releasedPass(machine!);
        const afterSecond = treeBytes(machine!.vault);
        expect(breaches).toEqual([]);
        expect(changedPaths(afterFirst!, afterSecond)).toEqual([]);
      },
      PASS_TIMEOUT_MS,
    );
  });
}
