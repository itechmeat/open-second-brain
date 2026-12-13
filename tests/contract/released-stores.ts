/**
 * Vaults written by released versions of Open Second Brain
 * (`tests/fixtures/released-stores/<version>.txt`): the list of versions,
 * the texts of the scenario each release ran, and the shared steps that
 * open such a vault with the current code.
 *
 * Each fixture is the vault that one release wrote with six of its own
 * commands, kept as a tree archive (`tests/helpers/tree-archive.ts`) and
 * built once by the builder `CLAUDE.md` names under "Stored data
 * baseline", which nothing here starts. A fixture is never rebuilt to make a test pass: a test that fails on an
 * unchanged fixture has found a release whose data the current code no
 * longer reads.
 */

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

/** The released versions whose vaults are kept, oldest first. */
export const RELEASED_VERSIONS = ["2.0.1", "2.2.0", "2.6.1", "2.6.4"] as const;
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
});

/** The commands each release ran on a fresh vault, after `o2b init --vault <vault> ...`. */
export function releasedScenarioCommands(vault: string): ReadonlyArray<ReadonlyArray<string>> {
  const s = RELEASED_SCENARIO;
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
