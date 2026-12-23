/**
 * The traced load of every command that shows, changes or reports the task
 * board, on a brain with one card. A command that takes an operation from
 * the board door holds the opener and only the groups of that operation;
 * a brief or a command that reads the board through a recorded edge does
 * not hold it. A render of the view takes the board from the door too. Each figure is measured and pinned; `base` is the figure
 * before the board had a door. The commands of the daily pass are held in
 * `dream-routes.test.ts`.
 */
import { afterEach, describe, expect, setDefaultTimeout, test } from "bun:test";
import { mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";

import { card, writeSource } from "../core/board/fixtures/projection.ts";
import { makeStoreEnv, type StoreEnv } from "../core/store/fixtures/store-env.ts";
import { CLI_SPAWN_BUDGET_MS } from "../helpers/cli-timeout.ts";
import { traceCliRoute } from "../helpers/route-load-trace.ts";

setDefaultTimeout(2 * CLI_SPAWN_BUDGET_MS);

const OPENER = "src/core/board/open.ts";
/** The step of the pass: no command of the board loads it, only the two briefs that read its quiet questions. */
const STEP = "src/core/board/dream-step.ts";

interface Route {
  /** `ID` stands for the card of the brain. */
  readonly args: ReadonlyArray<string>;
  /** True for a command that takes its operation from the board door. */
  readonly opens: boolean;
  /** True for a brief that prints the quiet questions, which the file of the step holds. */
  readonly step?: true;
  readonly pin: number;
  readonly base: number;
  /** Remove the private partition first, as a leave of a lost one meets it. */
  readonly lost?: true;
}

const CAPTURE = [
  "brain",
  "board",
  "capture",
  "--kind",
  "next-step",
  "--title",
  "Buy stamps",
  "--quote",
  "buy the stamps",
  "--session",
  "s-1",
];

const ROUTES: ReadonlyArray<Route> = [
  { args: ["brain", "board", "show"], opens: true, pin: 447, base: 484 },
  { args: ["brain", "board", "check", "--session", "s-1"], opens: true, pin: 447, base: 484 },
  { args: ["brain", "board", "export", "--format", "csv"], opens: true, pin: 447, base: 484 },
  { args: ["brain", "board", "open", "--surface", "text"], opens: true, pin: 447, base: 484 },
  { args: ["brain", "board", "why", "ID"], opens: true, pin: 447, base: 484 },
  { args: CAPTURE, opens: true, pin: 447, base: 484 },
  { args: ["brain", "board", "close", "ID", "--reason", "done"], opens: true, pin: 447, base: 484 },
  { args: ["brain", "today"], opens: false, pin: 414, base: 449 },
  { args: ["brain", "weekly"], opens: false, pin: 352, base: 383 },
  { args: ["brain", "morning-brief"], opens: false, step: true, pin: 451, base: 512 },
  { args: ["brain", "digest"], opens: true, step: true, pin: 496, base: 546 },
  { args: ["brain", "pulse", "list"], opens: false, pin: 350, base: 468 },
  { args: ["topic", "list"], opens: true, pin: 321, base: 396 },
  { args: ["view", "render"], opens: true, pin: 400, base: 433 },
  {
    args: ["store", "partition", "leave", "private", "--force"],
    opens: false,
    pin: 286,
    base: 522,
    lost: true,
  },
];

let env: StoreEnv | null = null;
afterEach(() => {
  env?.cleanup();
  env = null;
});

describe("the commands around the task board", () => {
  for (const route of ROUTES) {
    test(`${route.args.join(" ")} loads within its pinned figure`, () => {
      const e = makeStoreEnv("o2b-board-routes-");
      env = e;
      writeSource(e.vault);
      const id = card(e.vault, "Pay the rent");
      if (route.lost === true) rmSync(join(e.storeRoot, "private"), { recursive: true });
      const home = join(e.parent, "home");
      mkdirSync(home, { recursive: true });
      const trace = traceCliRoute(
        route.args.map((arg) => (arg === "ID" ? id : arg)),
        {
          OPEN_SECOND_BRAIN_CONFIG: e.configPath,
          OPEN_SECOND_BRAIN_STORE_ROOT: e.storeRoot,
          O2B_DEVICE_ID: "dev-a",
          HOME: home,
          XDG_STATE_HOME: join(e.parent, "state"),
          XDG_CONFIG_HOME: join(home, ".config"),
          XDG_CACHE_HOME: join(home, ".cache"),
          XDG_DATA_HOME: join(home, ".local", "share"),
        },
        e.parent,
        new Date().toISOString(),
      );
      expect([trace.exitCode, trace.exitCode === 0 ? "" : trace.stdout]).toEqual([0, ""]);
      expect(trace.files.includes(OPENER)).toBe(route.opens);
      expect(trace.files.includes(STEP)).toBe(route.step ?? false);
      console.log(
        `${route.args.join(" ")} loads ${trace.files.length} src files (before ${route.base})`,
      );
      expect(trace.files.length).toBeLessThanOrEqual(route.pin);
      expect(route.pin).toBeLessThanOrEqual(route.base);
    });
  }
});
