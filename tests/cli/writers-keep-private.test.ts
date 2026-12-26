/**
 * No command writes what is private onto a page that may be read from elsewhere.
 *
 * The commands are the ones the census of writers names, which is held to the
 * command manifest: a writer that is added is driven here, or it is named below
 * with the reason it is not.
 */

import { afterEach, expect, setDefaultTimeout, test } from "bun:test";
import { mkdirSync } from "node:fs";
import { join } from "node:path";

import {
  CLI_CENSUS,
  UNDRIVEN,
  type UndrivenReason,
} from "../core/architecture/migration-gate-census/table.ts";
import { STORE_ROOT_ENV } from "../../src/core/store/constants.ts";
import { readLaneText } from "../../src/core/store/lane-pages.ts";
import type { StoreEnv } from "../core/store/fixtures/store-env.ts";
import { runCli } from "../helpers/run-cli.ts";
import { pinHome } from "../helpers/temp-dir.ts";
import {
  addressOf,
  CLOSED_WORDS,
  findingsOf,
  LAYOUTS,
  newlyShown,
  privateWordsShown,
  putPage,
  REGION,
  RESTS_ON_CLOSED,
  seedWritersBrain,
} from "../mcp/private-words-fixture.ts";

pinHome("o2b-cli-writers-home-");
setDefaultTimeout(300_000);

type Argv = ReadonlyArray<string>;

/** What a host sends when the owner writes in a chat. */
const chat = (prompt: string): string =>
  JSON.stringify({ hook_event_name: "UserPromptSubmit", session_id: "s-writers", prompt });

let env: StoreEnv | undefined;
afterEach(() => {
  env?.cleanup();
  env = undefined;
});

/** Commands that meet a closed page or a private region on their own; each must succeed. */
const MEETS_PRIVATE: ReadonlyArray<Argv> = [
  ["brain", "entity", "set", "person", "Open Person"],
  ...CLOSED_WORDS.flatMap((word): Argv[] => [
    ["brain", "entity", "set", "person", `${word} person`, "--alias", `${word}-new`],
    ["brain", "entity", "distinct", "Open Person", `${word} person`],
    ["brain", "entity", "archive", `${word} person`],
    ["brain", "entity", "archive", `${word} person`, "--restore"],
  ]),
  ["brain", "merge", "pref-hub", RESTS_ON_CLOSED, "--force"],
  ["brain", "capture", `@obligation:weekly call ${REGION} back`],
  ["brain", "capture", `an idea ${REGION} about tea`],
  ["brain", "inbox-drain", "--apply"],
  ["brain", "clusters", "run"],
  ["brain", "refresh", "--stale"],
  ["brain", "page-dedup"],
  ["brain", "tension", "detect"],
  ["brain", "scan-citations"],
  ["brain", "authored-at-backfill", "--apply"],
  ["brain", "orphan-repair", "--apply", "--confirm", "apply orphan repair"],
  ["brain", "privacy-marker-restamp", "--apply"],
  ["brain", "lint", "--consolidate", "--apply", "--yes"],
];

/** Writers that are not run here, by the reason the census gives for each. */
const NOT_RUN: Readonly<Partial<Record<UndrivenReason, ReadonlyArray<string>>>> = {
  fixtureState: [
    "brain activation",
    "brain apply-markers",
    "brain dead-letters recover",
    "brain forget-source",
    "brain lessons approve",
    "brain lessons refresh-blocks",
    "brain payload gc",
    "brain pending apply",
    "brain pending reject",
    "brain receipts",
    "brain schema sync",
    "brain semantics-backfill",
    "brain standing-rules clear",
    "brain tiers",
    "brain writes prune-images",
  ],
  host: ["aider wrap", "bootstrap", "setup", "install", "uninstall"],
  index: [
    "search event-anchor-backfill",
    "search restamp",
    "search set-aside",
    "search vector-backfill",
  ],
  inputs: [
    "brain architect",
    "brain attention-flows",
    "brain bank-import",
    "brain bench",
    "brain benchmark",
    "brain design-note",
    "brain extract-signals",
    "brain facts",
    "brain generation-reports record",
    "brain git",
    "brain graph-import",
    "brain handoff",
    "brain hygiene",
    "brain import-claude-memory",
    "brain import-session",
    "brain board close",
    "brain okf-import",
    "brain pre-compact-extract",
    "brain recurrence",
    "brain rollback",
    "brain schema apply",
    "brain settings set",
    "brain settings unset",
    "brain skill-proposals",
    "brain skill-proposals rewrite-score",
    "brain standing-rules set",
    "brain tune",
    "brain upgrade",
    "brain writes revert",
    "search rerank-fit",
    "state rollback",
  ],
  mcpBridge: ["tool-call"],
  network: ["brain telegram-capture"],
  outsideTarget: ["brain project", "brain source"],
  schema: ["brain attr", "brain label"],
};

test("every command that writes is run here or named with a reason", () => {
  const own = new Set(MEETS_PRIVATE.map((argv) => argv.slice(0, 2).join(" ")));
  const left: Partial<Record<UndrivenReason, string[]>> = {};
  for (const [name, row] of Object.entries(CLI_CENSUS)) {
    if (row.kind !== "writer" || "argv" in row || own.has(name)) continue;
    (left[row.undriven] ??= []).push(name);
  }
  expect(left).toEqual(NOT_RUN as typeof left);
  for (const reason of Object.keys(left)) expect(Object.keys(UNDRIVEN)).toContain(reason);
});

test.each([...LAYOUTS])("no command shows a private word, pages kept as %s", async (layout) => {
  env = await seedWritersBrain(layout);
  const { vault, configPath, parent } = env;
  const dir = join(parent, "dir");
  mkdirSync(dir);
  const note = newlyShown(env);
  const home = {
    OPEN_SECOND_BRAIN_CONFIG: configPath,
    VAULT_DIR: vault,
    HOME: join(parent, "home"),
    XDG_STATE_HOME: join(parent, "state"),
    LOCALAPPDATA: join(parent, "state"),
    [STORE_ROOT_ENV]: env.storeRoot,
    CENSUS_SEALED_VALUE: "census-sealed",
    OPEN_SECOND_BRAIN_SEARCH_FRESHEN_INTERVAL_S: "0",
  };
  const run = async (argv: Argv, stdin?: string): Promise<string | null> => {
    const result = await runCli(
      argv.map((arg) => arg.replace("{vault}", vault).replace("{dir}", dir)),
      {
        // `attest` reads a passphrase from stdin: a child process gets an empty one,
        // this process could hold an open pipe and wait for ever.
        ...(stdin === undefined ? { subprocess: argv[1] === "attest" } : { stdin }),
        env: home,
      },
    );
    note(`o2b ${argv.join(" ")}`);
    if (stdin !== undefined && !/"facts_extracted":\s*[1-9]/.test(result.stdout))
      return result.stdout;
    return result.returncode === 0
      ? null
      : `o2b ${argv.join(" ")}: ${result.returncode} ${result.stderr.slice(0, 400)}`;
  };
  const failed: Array<string | null> = [];
  // oxlint-disable-next-line no-await-in-loop -- the commands build on one brain
  for (const argv of MEETS_PRIVATE) failed.push(await run(argv));
  for (const word of CLOSED_WORDS) {
    const said = chat(`please write to ${addressOf(word)} tomorrow`);
    // oxlint-disable-next-line no-await-in-loop -- the commands build on one brain
    failed.push(await run(["brain", "session-hook", "--json"], said));
    const entity = join(vault, "Brain", "entities", "person", `ent-person-${word}.md`);
    // The writer did reach the page it had to keep closed.
    if (!readLaneText(vault, entity)?.includes(`${word}-new`)) failed.push(`${word}: no new alias`);
  }
  expect(failed.filter((line) => line !== null)).toEqual([]);
  // The merged rule took over the evidence that is open.
  const hub = await runCli(["brain", "query", "--preference", "pref-hub", "--json"], {
    subprocess: false,
    env: home,
  });
  expect(hub.stdout).toContain("[[typed]]");
  for (const [name, row] of Object.entries(CLI_CENSUS)) {
    // The settings of a host are no page.
    if (row.kind !== "writer" || !("argv" in row) || name === "brain protect") continue;
    // oxlint-disable-next-line no-await-in-loop -- the commands build on one brain
    for (const argv of [...(row.prepare ?? []), row.argv]) await run(argv);
  }
  expect(findingsOf(env)).toEqual([]);

  // The look itself works: a page that names one by hand is found.
  putPage(vault, "notes/control.md", "names zzheld by hand\n");
  expect([...privateWordsShown(env).keys()]).toEqual(["notes/control.md"]);
});
