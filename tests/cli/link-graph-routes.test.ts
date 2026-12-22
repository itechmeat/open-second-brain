/**
 * The traced load of every link graph command, whose handler opens the
 * link graph door at its demand point beside the policy, rules, claims or
 * notes door whose operations it passes on. Each figure is measured and
 * pinned, at or below the figure before the link graph door, but for one:
 * `brain orphan-repair` loads four files more, because it takes the rules
 * and the notes operations through their doors and no removal at that
 * point makes up for the openers. `brain inbox-drain`, owned by another
 * module, is pinned at its measured figure.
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

/** The opener every owned command loads at its demand point. */
const OPENER = "src/core/brain/link-graph/open.ts";

/** The accepted traced figure of each owned command, and its figure before the link graph door. */
const OWNED: ReadonlyArray<{
  readonly name: string;
  readonly args: ReadonlyArray<string>;
  readonly exitCode: number;
  /** Whether the action opens the link graph door: a list of written proposals does not. */
  readonly opensDoor?: false;
  readonly pin: number;
  readonly base: number;
}> = [
  {
    // A hub the audit does not find: the settings group is opened before the audit runs.
    name: "moc-audit",
    args: ["brain", "moc-audit", "hub", "--json"],
    exitCode: 1,
    pin: 441,
    base: 445,
  },
  {
    name: "bridges accept",
    args: ["brain", "bridges", "accept", "alpha.md", "beta.md", "--json"],
    exitCode: 0,
    pin: 629,
    base: 634,
  },
  {
    // A sibling action of the same handler file: it reads the written proposals and opens no door.
    name: "bridges list",
    args: ["brain", "bridges", "list", "--json"],
    exitCode: 0,
    opensDoor: false,
    pin: 623,
    base: 631,
  },
  {
    name: "backlinks",
    args: ["brain", "backlinks", "pref-hub", "--json"],
    exitCode: 0,
    pin: 461,
    base: 465,
  },
  {
    name: "clusters list",
    args: ["brain", "clusters", "list", "--json"],
    exitCode: 0,
    opensDoor: false,
    pin: 631,
    base: 639,
  },
  {
    name: "co-occurrence",
    args: ["brain", "co-occurrence", "--json"],
    exitCode: 0,
    pin: 332,
    base: 335,
  },
  {
    name: "hallways",
    args: ["brain", "hallways", "mine", "--json"],
    exitCode: 0,
    pin: 365,
    base: 367,
  },
  {
    name: "links",
    args: ["brain", "links", "normalize", "--json"],
    exitCode: 0,
    pin: 615,
    base: 620,
  },
  {
    // Four files above its figure before the door: the openers of link graph, rules and notes.
    name: "orphan-repair",
    args: ["brain", "orphan-repair", "--json"],
    exitCode: 0,
    pin: 356,
    base: 354,
  },
  {
    name: "repair-lane",
    args: ["brain", "repair-lane", "--json"],
    exitCode: 0,
    pin: 487,
    base: 505,
  },
  {
    name: "synthesise",
    args: ["brain", "synthesise", "pref-hub", "--json"],
    exitCode: 0,
    pin: 394,
    base: 398,
  },
  {
    name: "unlinked",
    args: ["brain", "unlinked", "pref-hub", "--json"],
    exitCode: 0,
    pin: 385,
    base: 387,
  },
];

/** The unowned command at the same demand point, pinned at its measured figure. */
const INBOX_DRAIN_ARGS = ["brain", "inbox-drain", "--json"] as const;
const INBOX_DRAIN_PIN = 549;
/** Its figure before the link graph door. */
const INBOX_DRAIN_BASE = 564;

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
      expect([command.name, trace.files.includes(OPENER)]).toEqual([
        command.name,
        command.opensDoor ?? true,
      ]);
      console.log(`${command.name} loads ${trace.files.length} src files (before ${command.base})`);
      expect(trace.files.length).toBeLessThanOrEqual(command.pin);
      expect([command.name, command.pin <= command.base]).toEqual([
        command.name,
        command.name !== "orphan-repair",
      ]);
    });
  }

  test("inbox-drain, owned by another module, loads no more than before the link graph door", () => {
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
