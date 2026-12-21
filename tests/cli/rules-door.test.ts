/**
 * The commands of the rules module through its door: every owned route
 * through `runInProcess` against the store of the captured outputs, equal
 * to its fixture, and its resolved load within the pinned figure and the
 * base ceiling. The unowned `brain note` command is pinned at its traced
 * figure.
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
import { readFileSync, rmSync } from "node:fs";
import { join } from "node:path";

import { main } from "../../src/cli/main.ts";
import { CLI_SPAWN_BUDGET_MS } from "../helpers/cli-timeout.ts";
import { runInProcess } from "../helpers/in-process-cli.ts";
import {
  COMMANDS,
  FIXTURE_DIR,
  ROUTE_NOW_ISO,
  copyFixture,
  envFor,
  fixtureBytes,
  makeFixture,
  type Fixture,
} from "../helpers/rules-output-fixture.ts";
import { traceCliRoute, traceCliUnowned } from "../helpers/route-load-trace.ts";

setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

/** The resolved files each command loads in a fresh process on this head. */
const HEAD_PINS: Readonly<Record<string, number>> = {
  feedback: 650,
  "apply-evidence": 624,
  retention: 624,
  reject: 641,
  merge: 639,
  audit: 624,
  lifecycle: 647,
  expire: 638,
  rules: 624,
  "standing-rules": 650,
  "extract-signals": 640,
  signal: 624,
  lessons: 659,
};

/** The resolved files each command loaded on the base, before the door. */
const BASE_PINS: Readonly<Record<string, number>> = {
  feedback: 435,
  "apply-evidence": 406,
  retention: 417,
  reject: 453,
  merge: 438,
  audit: 362,
  lifecycle: 458,
  expire: 436,
  rules: 369,
  "standing-rules": 409,
  "extract-signals": 444,
  signal: 417,
  lessons: 473,
};

/**
 * The unowned command pinned at its traced head figure and base ceiling.
 * The head figure is 71 files above the base: the claims door closure the
 * rule writers' static claims door import adds (the schema pack reader of
 * `src/core/rules/preference.ts`), stated in the design of the change.
 */
const BRAIN_NOTE_PIN = 587;
const BRAIN_NOTE_BASE = 516;
const BRAIN_NOTE_ARGS = ["brain", "note", "route pin note", "--json"] as const;

let template: Fixture;
const fresh: Fixture[] = [];

beforeAll(() => {
  setSystemTime(new Date(ROUTE_NOW_ISO));
  template = makeFixture("o2b-rules-cli-template-");
});
afterEach(() => {
  for (const f of fresh.splice(0)) rmSync(f.root, { recursive: true, force: true });
});
afterAll(() => {
  setSystemTime();
  if (template !== undefined) rmSync(template.root, { recursive: true, force: true });
});

function newFixture(): Fixture {
  const f = copyFixture(template);
  fresh.push(f);
  return f;
}

function fixtureFile(rel: string): string {
  return readFileSync(join(FIXTURE_DIR, rel), "utf8");
}

describe("the command routes of the rules door", () => {
  for (const command of COMMANDS) {
    test(`brain ${command.name} matches its captured output`, async () => {
      const f = newFixture();
      const saved = new Map(Object.entries(process.env));
      try {
        Object.assign(process.env, envFor(f));
        const result = await runInProcess(main, command.args, {
          env: { ...(process.env as Record<string, string>) },
          cwd: f.root,
        });
        expect(
          fixtureBytes(
            { stdout: result.stdout, stderr: result.stderr, returncode: result.returncode },
            f.root,
          ),
        ).toBe(fixtureFile(join("commands", `${command.name}.json`)));
      } finally {
        for (const key of Object.keys(process.env)) {
          if (!saved.has(key)) delete process.env[key];
        }
        for (const [key, value] of saved) if (value !== undefined) process.env[key] = value;
      }
    });

    test(`brain ${command.name} loads within its pinned figure and the base ceiling`, () => {
      const f = newFixture();
      const trace = traceCliRoute(command.args, envFor(f), f.root, ROUTE_NOW_ISO);
      const captured = JSON.parse(fixtureFile(join("commands", `${command.name}.json`))) as {
        readonly returncode: number;
      };
      expect(trace.exitCode).toBe(captured.returncode);
      const files = trace.files;
      const pin = HEAD_PINS[command.name];
      expect(pin).toBeGreaterThan(0);
      expect(files.length).toBeLessThanOrEqual(pin!);
      expect(files.length).toBeLessThanOrEqual((BASE_PINS[command.name] ?? 0) + 600);
    });
  }

  test("brain note, owned by another module, loads within its traced figure and base ceiling", () => {
    const f = newFixture();
    const trace = traceCliUnowned([...BRAIN_NOTE_ARGS], envFor(f), f.root, ROUTE_NOW_ISO);
    expect(trace.exitCode).toBe(0);
    const files = trace.files;
    expect(files.length).toBeLessThanOrEqual(BRAIN_NOTE_PIN);
    expect(files.length).toBeLessThanOrEqual(BRAIN_NOTE_BASE + 600);
  });
});
