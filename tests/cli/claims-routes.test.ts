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

/** The traced figure of each command, and its figure when the door loaded the whole module. */
const COMMANDS: ReadonlyArray<{
  readonly args: ReadonlyArray<string>;
  readonly pin: number;
  readonly base: number;
}> = [
  { args: ["claims", "--json"], pin: 343, base: 421 },
  { args: ["entity", "set", "tool", "Route pin", "--json"], pin: 420, base: 476 },
  { args: ["entity", "list", "--json"], pin: 421, base: 476 },
  { args: ["entity", "lexicon", "rebuild", "--json"], pin: 407, base: 476 },
  { args: ["schema", "report", "--json"], pin: 661, base: 699 },
  { args: ["label", "alpha.md", "--show", "--json"], pin: 371, base: 426 },
  { args: ["attr", "alpha.md", "--show", "--json"], pin: 329, base: 414 },
  { args: ["dead-end", "list", "--json"], pin: 401, base: 474 },
  { args: ["design-note", "Route pin", "--json"], pin: 482, base: 529 },
  { args: ["tension", "list", "--json"], pin: 364, base: 436 },
  { args: ["truth", "slots", "--json"], pin: 432, base: 472 },
  { args: ["facts", "decompose", "--text", "The sky is blue.", "--json"], pin: 354, base: 414 },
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
  for (const { args, pin, base } of COMMANDS) {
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
      expect(trace.exitCode).toBe(0);
      expect(trace.files).toContain(OPENER);
      expect(trace.files.length).toBeLessThanOrEqual(pin);
    });
  }
});
