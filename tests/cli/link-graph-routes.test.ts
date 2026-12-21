/**
 * The traced load of the link graph commands whose handlers take another
 * module's door at their demand point. `brain moc-audit` opens the policy
 * settings group and `brain bridges accept` the claims door and the policy
 * scope group, both at execution, because the command really uses them:
 * their figures are accepted and pinned here. `brain inbox-drain`, owned
 * by another module, opens the policy settings group at the same demand
 * point and is pinned at its measured figure, below its figure before
 * that point existed.
 */
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  setDefaultTimeout,
  setSystemTime,
  test,
} from "bun:test";
import { rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { CLI_SPAWN_BUDGET_MS } from "../helpers/cli-timeout.ts";
import {
  ROUTE_NOW_ISO,
  copyFixture,
  envFor,
  makeFixture,
  type Fixture,
} from "../helpers/rules-output-fixture.ts";
import { traceCliRoute, traceCliUnowned } from "../helpers/route-load-trace.ts";

setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

/** The accepted traced figure of each owned command, and its figure before the demand point. */
const OWNED: ReadonlyArray<{
  readonly name: string;
  readonly args: ReadonlyArray<string>;
  readonly exitCode: number;
  readonly pin: number;
  readonly base: number;
}> = [
  {
    // A hub the audit does not find: the settings group is opened before the audit runs.
    name: "moc-audit",
    args: ["brain", "moc-audit", "hub", "--json"],
    exitCode: 1,
    pin: 452,
    base: 445,
  },
  {
    name: "bridges accept",
    args: ["brain", "bridges", "accept", "alpha.md", "beta.md", "--json"],
    exitCode: 0,
    pin: 689,
    base: 645,
  },
  {
    // A sibling action of the same handler file: no door at its demand point.
    name: "bridges list",
    args: ["brain", "bridges", "list", "--json"],
    exitCode: 0,
    pin: 638,
    base: 645,
  },
];

/** The unowned command at the same demand point, pinned at its measured figure. */
const INBOX_DRAIN_ARGS = ["brain", "inbox-drain", "--json"] as const;
const INBOX_DRAIN_PIN = 611;
/** Its figure before the demand point. */
const INBOX_DRAIN_BASE = 633;

let template: Fixture;
const fresh: Fixture[] = [];

beforeAll(() => {
  setSystemTime(new Date(ROUTE_NOW_ISO));
  template = makeFixture("o2b-link-graph-cli-template-");
});
afterEach(() => {
  for (const f of fresh.splice(0)) rmSync(f.root, { recursive: true, force: true });
});
afterAll(() => {
  setSystemTime();
  if (template !== undefined) rmSync(template.root, { recursive: true, force: true });
});

/** A fresh copy of the template with two notes and a hub page. */
function newFixture(): Fixture {
  const f = copyFixture(template);
  fresh.push(f);
  writeFileSync(join(f.vault, "alpha.md"), "# Alpha\n\nBody about beta.\n");
  writeFileSync(join(f.vault, "beta.md"), "# Beta\n\nBody.\n");
  writeFileSync(
    join(f.vault, "hub.md"),
    "# Hub\n\n[[alpha]] [[beta]] [[gamma]] [[delta]] [[eps]]\n",
  );
  return f;
}

describe("the link graph commands with a door at their demand point", () => {
  for (const command of OWNED) {
    test(`${command.name} loads within its accepted figure`, () => {
      const f = newFixture();
      const trace = traceCliRoute(
        [...command.args, "--vault", f.vault],
        envFor(f),
        f.root,
        ROUTE_NOW_ISO,
      );
      expect(trace.exitCode).toBe(command.exitCode);
      console.log(`${command.name} loads ${trace.files.length} src files (before ${command.base})`);
      expect(trace.files.length).toBeLessThanOrEqual(command.pin);
    });
  }

  test("inbox-drain, owned by another module, loads no more than before the demand point", () => {
    const f = newFixture();
    const trace = traceCliUnowned(
      [...INBOX_DRAIN_ARGS, "--vault", f.vault],
      envFor(f),
      f.root,
      ROUTE_NOW_ISO,
    );
    expect(trace.exitCode).toBe(0);
    console.log(`inbox-drain loads ${trace.files.length} src files (before ${INBOX_DRAIN_BASE})`);
    expect(trace.files.length).toBeLessThanOrEqual(INBOX_DRAIN_PIN);
  });
});
