/**
 * A brain that keeps its pages has records in its store before it migrates:
 * the cards and topics of the task board, the items of the pulse board and
 * the pages the human view published. A migration, the switch and a way back
 * move none of them, their writers are refused while the run holds the gate,
 * and the diagnosis reads them after the switch.
 */
import { afterEach, beforeEach, expect, setDefaultTimeout, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { openBoard } from "../../../src/core/board/index.ts";
import { openPulse, type PulseCaller } from "../../../src/core/pulse/index.ts";
import { deviceSwitchedHere } from "../../../src/core/store/store-only.ts";
import { openTopics } from "../../../src/core/topics/index.ts";
import { PULSE_VIEW_OPERATIONS } from "../../helpers/pulse-operations.ts";
import { runCli } from "../../helpers/run-cli.ts";
import { VIEW_TARGET_ENV } from "../../../src/core/paths/index.ts";
import { humanContext } from "../board/fixtures/actions.ts";
import { card, topic } from "../board/fixtures/projection.ts";
import { withChangeText } from "../pulse/fixtures/change-text.ts";
import { MIGRATION_STEP } from "./fixtures/migrate.ts";
import { makeMigrationBench, type MigrationBench } from "./fixtures/migration-env.ts";
import { migrateStore, rollback } from "./fixtures/outcome.ts";

setDefaultTimeout(60_000);

const { runBoardAction } = await openBoard().actions();
const { runTopicAction } = await openTopics().actions();
const { pulseWrite } = await openPulse().groups("call");

const CALLER: PulseCaller = {
  project: { origin: "repository", name: "atlas", key: "atlas" },
  agent: "agent-1",
  session: null,
  authority: "agent",
};

let bench: MigrationBench;
beforeEach(() => {
  bench = makeMigrationBench("o2b-native-records-");
});
afterEach(() => bench.cleanup());

const configPath = (): string => bench.env["OPEN_SECOND_BRAIN_CONFIG"]!;

const raise = (summary: string) =>
  pulseWrite(
    { view: PULSE_VIEW_OPERATIONS, caller: CALLER, configPath: configPath() },
    withChangeText({
      changes: [{ action: "raise", kind: "question", summary, waiting: "blocked" }],
    }),
  );

/** The records of `ids` as the store holds them now, one entry for each time it does. */
const held = (ids: ReadonlySet<string>) =>
  bench
    .records()
    .filter((record) => ids.has(record.id))
    .toSorted((a, b) => (a.id < b.id ? -1 : 1));

const cli = (...args: string[]) =>
  runCli(args, { env: { ...bench.env, [VIEW_TARGET_ENV]: join(bench.fx.parent, "view") } });

const pulsePage = (): string => readFileSync(join(bench.fx.parent, "view", "pulse.md"), "utf8");

/** What `write` ends with: the name of its refusal, or "written". */
function outcome(write: () => unknown): string {
  try {
    write();
  } catch (error) {
    return (error as Error).name;
  }
  return "written";
}

test("a migration and a way back keep the records of the boards and the view, and stop their writers", async () => {
  expect((await cli("view", "writer", "--here")).returncode).toBe(0);
  const rent = card(bench.vault, "Pay the rent");
  topic("A house", "personal");
  expect(raise("Which one?").status).toBe("ok");
  expect((await cli("view", "render")).returncode).toBe(0);
  expect(pulsePage()).toContain("Which one?");
  const native = new Set(bench.records().map((record) => record.id));
  const before = held(native);
  expect(before.length).toBe(native.size);

  const refused: Array<readonly [string, string]> = [];
  const during = (): void => {
    const note = { action: "note", id: rent, progress: "half done" } as const;
    const create = {
      action: "create",
      title: "New",
      scope: "personal",
      authority: "human",
    } as const;
    refused.push(
      ["card", outcome(() => runBoardAction(bench.vault, note, humanContext()))],
      ["topic", outcome(() => runTopicAction(create, { humanRequest: true }))],
      ["pulse", outcome(() => raise("Another?"))],
    );
  };
  const run = migrateStore(bench.vault, {
    settleMs: 0,
    hooks: { atStep: (step) => (step === MIGRATION_STEP.gateClosed ? during() : undefined) },
  });
  expect(run.ok).toBe(true);
  expect(refused).toEqual([
    ["card", "MigrationInProgressError"],
    ["topic", "MigrationInProgressError"],
    ["pulse", "MigrationInProgressError"],
  ]);
  expect(held(native)).toEqual(before);

  // The switched machine writes them again, shows them and diagnoses them.
  expect(raise("After the switch?").status).toBe("ok");
  expect((await cli("view", "render")).returncode).toBe(0);
  expect(pulsePage()).toContain("Which one?");
  const doctor = JSON.parse((await cli("brain", "doctor", "--json")).stdout) as {
    readonly [stream: string]: ReadonlyArray<{ readonly code: string }> | undefined;
  };
  const codes = ["errors", "warnings", "uncertain"].flatMap((stream) =>
    (doctor[stream] ?? []).map((issue) => issue.code),
  );
  expect(codes.filter((code) => /^(?:board|view|pulse)-/u.test(code))).toEqual([]);

  const switched = (): boolean => deviceSwitchedHere(bench.store(), bench.store().device);
  expect(switched()).toBe(true);
  rollback(bench.vault);
  expect(switched()).toBe(false);
  expect(held(native)).toEqual(before);
  expect(pulsePage()).toContain("Which one?");
  expect(raise("After the way back?").status).toBe("ok");
});
