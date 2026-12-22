/**
 * The traced load of the commands the claims module owns. Each handler
 * opens the claims handle at its demand point and loads the groups whose
 * members it reads, so a command loads fewer files than when the door
 * loaded the whole module. Every figure is measured in a fresh process
 * against a fresh copy of the rules output fixture and pinned.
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
import { traceCliRoute } from "../helpers/route-load-trace.ts";

setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

const OPENER = "src/core/claims/open.ts";
/** A file of the group `truth` alone: an operation on the ledger loads none of it. */
const TRUTH_ONLY = "src/core/claims/truth/aggregate.ts";

/** The traced figure of each command, and its figure when the door loaded the whole module. */
const COMMANDS: ReadonlyArray<{
  readonly args: ReadonlyArray<string>;
  /** False when the operation reads no member of the handle and opens none. */
  readonly opens?: false;
  /** A file of a group the operation does not read. */
  readonly without?: string;
  /** The exit code of an operation the vocabulary, the note or a store-only machine refuses. */
  readonly exitCode?: number;
  /** What a refusal prints on stdout, so an earlier failure with the same exit code is no pass. */
  readonly refusal?: string;
  readonly pin: number;
  readonly base: number;
}> = [
  { args: ["claims", "--json"], pin: 342, base: 420 },
  { args: ["entity", "set", "tool", "Route pin", "--json"], pin: 420, base: 476 },
  { args: ["entity", "list", "--status", "active", "--json"], pin: 421, base: 476 },
  { args: ["entity", "list", "--json"], pin: 420, base: 476 },
  { args: ["entity", "lexicon", "rebuild", "--json"], pin: 407, base: 476 },
  {
    args: ["entity", "merge", "Route keep", "Route drop", "--dry-run", "--json"],
    exitCode: 1,
    refusal: "keep-not-found",
    pin: 413,
    base: 476,
  },
  { args: ["schema", "report", "--json"], pin: 656, base: 695 },
  { args: ["label", "alpha.md", "--show", "--json"], opens: false, pin: 334, base: 426 },
  { args: ["label", "alpha.md", "priority=high", "--json"], exitCode: 2, pin: 418, base: 475 },
  {
    args: ["attr", "alpha.md", "status=open", "--json"],
    exitCode: 1,
    refusal: "note declares no type",
    pin: 378,
    base: 463,
  },
  { args: ["attr", "alpha.md", "--show", "--json"], pin: 325, base: 414 },
  { args: ["dead-end", "list", "--json"], pin: 401, base: 474 },
  { args: ["design-note", "Route pin", "--json"], pin: 478, base: 525 },
  { args: ["tension", "list", "--json"], pin: 363, base: 436 },
  { args: ["truth", "slots", "--json"], pin: 429, base: 469 },
  { args: ["truth", "slots", "--entity", "Route pin", "--json"], pin: 429, base: 469 },
  {
    args: [
      "truth",
      "ingest",
      "--entity",
      "Route pin",
      "--aspect",
      "state",
      "--value",
      "on",
      "--source",
      "alpha.md",
      "--json",
    ],
    without: TRUTH_ONLY,
    pin: 404,
    base: 469,
  },
  { args: ["truth", "conflicts", "--json"], pin: 429, base: 469 },
  { args: ["truth", "aggregate", "--json"], pin: 429, base: 469 },
  { args: ["truth", "collisions", "--json"], pin: 429, base: 469 },
  { args: ["truth", "events", "--json"], pin: 487, base: 518 },
  {
    args: [
      "truth",
      "state",
      "--subject",
      "Route pin",
      "--relation",
      "depends_on",
      "--object",
      "alpha",
      "--text",
      "Route pin uses alpha.",
      "--source",
      "alpha.md",
      "--json",
    ],
    pin: 429,
    base: 469,
  },
  {
    args: ["truth", "sweep", "--json"],
    without: TRUTH_ONLY,
    exitCode: 1,
    refusal: "claim sweep refused",
    pin: 404,
    base: 469,
  },
  {
    args: [
      "facts",
      "decompose",
      "--text",
      "The sky is blue.",
      "--ingest",
      "--entity",
      "Sky",
      "--json",
    ],
    pin: 354,
    base: 414,
  },
  { args: ["facts", "decompose", "--text", "The sky is blue.", "--json"], pin: 352, base: 414 },
];

let template: Fixture;
const fresh: Fixture[] = [];

beforeAll(() => {
  setSystemTime(new Date(ROUTE_NOW_ISO));
  template = makeFixture("o2b-claims-cli-template-");
});
afterEach(() => {
  for (const f of fresh.splice(0)) rmSync(f.root, { recursive: true, force: true });
});
afterAll(() => {
  setSystemTime();
  if (template !== undefined) rmSync(template.root, { recursive: true, force: true });
});

describe("the commands of the claims module", () => {
  for (const { args, opens = true, without, exitCode = 0, refusal, pin, base } of COMMANDS) {
    const name = `brain ${args.join(" ")}`;
    test(`${name} loads within its pinned figure`, () => {
      const f = copyFixture(template);
      fresh.push(f);
      writeFileSync(join(f.vault, "alpha.md"), "# Alpha\n\nBody.\n", "utf8");
      const trace = traceCliRoute(
        ["brain", ...args, "--vault", f.vault],
        envFor(f),
        f.root,
        ROUTE_NOW_ISO,
      );
      console.log(`${name} loads ${trace.files.length} src files (before ${base})`);
      expect(trace.exitCode).toBe(exitCode);
      if (refusal !== undefined) expect(trace.stdout).toContain(refusal);
      expect(trace.files.includes(OPENER)).toBe(opens);
      if (without !== undefined) expect(trace.files).not.toContain(without);
      expect(pin).toBeLessThan(base);
      expect(trace.files.length).toBeLessThanOrEqual(pin);
    });
  }
});
