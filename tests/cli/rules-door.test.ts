/**
 * The commands of the rules module through its door: every owned route
 * through `runInProcess` against the store of the captured outputs, equal
 * to its fixture, and its resolved load within the pinned figure and the
 * base ceiling.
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
import { traceCliRoute } from "../helpers/route-load-trace.ts";

setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

/** The resolved files each command loads in a fresh process on this head. */
const HEAD_PINS: Readonly<Record<string, number>> = {
  feedback: 423,
  "apply-evidence": 313,
  retention: 339,
  reject: 425,
  merge: 411,
  audit: 313,
  lifecycle: 413,
  expire: 407,
  rules: 284,
  "standing-rules": 360,
  "extract-signals": 410,
  signal: 342,
  lessons: 405,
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
      console.log(`${command.name} loads ${files.length} src files (pin ${pin})`);
      expect(pin).toBeGreaterThan(0);
      expect(files.length).toBeLessThanOrEqual(pin!);
      expect(files.length).toBeLessThanOrEqual((BASE_PINS[command.name] ?? 0) + 600);
    });
  }
});
