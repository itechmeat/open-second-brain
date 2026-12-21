/**
 * The tools of the rules module through its door: every owned route through
 * `mcpHarness` against the store of the captured outputs, equal to its
 * fixture, and its resolved load within the pinned figure and the base
 * ceiling. The unrelated `brain_note` request sharing the evidence handler
 * file is pinned at its traced figure.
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
import { mkdirSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";

import { CLI_SPAWN_BUDGET_MS } from "../helpers/cli-timeout.ts";
import { mcpHarness } from "../helpers/in-process-mcp.ts";
import {
  AGENT,
  FIXTURE_DIR,
  ROUTE_NOW_ISO,
  TOOLS,
  copyFixture,
  envFor,
  fixtureBytes,
  makeFixture,
  type Fixture,
} from "../helpers/rules-output-fixture.ts";
import { traceMcpRoute } from "../helpers/route-load-trace.ts";

setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

/** The resolved files each tool loads in a fresh process on this head. */
const HEAD_PINS: Readonly<Record<string, number>> = {
  brain_feedback: 1727,
  brain_apply_evidence: 1727,
  brain_expire: 1727,
  brain_retention: 1727,
  brain_audit: 1727,
  brain_extract_signals: 1727,
  brain_lifecycle: 1727,
  brain_rules: 1727,
};

/** The resolved files each tool loaded on the base, before the door. */
const BASE_PINS: Readonly<Record<string, number>> = {
  brain_feedback: 1689,
  brain_apply_evidence: 1689,
  brain_expire: 1689,
  brain_retention: 1689,
  brain_audit: 1689,
  brain_extract_signals: 1689,
  brain_lifecycle: 1689,
  brain_rules: 1689,
};

/**
 * The unrelated request sharing the evidence handler file. The head figure
 * is 10 files above the base: the claims door closure the rule writers'
 * static claims door import adds, stated in the design of the change.
 */
const BRAIN_NOTE_PIN = 1699;
const BRAIN_NOTE_BASE = 1689;
const BRAIN_NOTE_ARGS = { text: "route pin note" };

let template: Fixture;
const fresh: Fixture[] = [];

beforeAll(() => {
  setSystemTime(new Date(ROUTE_NOW_ISO));
  template = makeFixture("o2b-rules-mcp-template-");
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

function harnessFor(f: Fixture) {
  return mcpHarness(
    (prefix) => {
      const dir = join(f.root, prefix);
      mkdirSync(dir, { recursive: true });
      return dir;
    },
    { brain: false, config: `agent_name: ${AGENT}\n` },
  );
}

describe("the tool routes of the rules door", () => {
  for (const tool of TOOLS) {
    test(`${tool.name} matches its captured result`, async () => {
      const f = newFixture();
      const saved = new Map(Object.entries(process.env));
      try {
        const harness = harnessFor(f);
        Object.assign(process.env, envFor({ ...f, configPath: harness.configPath }));
        const outcome = await harness.call(tool.name, tool.args);
        expect(
          fixtureBytes(
            { isError: outcome.isError, text: outcome.text, structured: outcome.structured },
            f.root,
          ),
        ).toBe(fixtureFile(join("tools", `${tool.name}.json`)));
      } finally {
        for (const key of Object.keys(process.env)) {
          if (!saved.has(key)) delete process.env[key];
        }
        for (const [key, value] of saved) if (value !== undefined) process.env[key] = value;
      }
    });

    test(`${tool.name} loads within its pinned figure and the base ceiling`, () => {
      const f = newFixture();
      const harness = harnessFor(f);
      const env = {
        ...(process.env as Record<string, string>),
        ...envFor(f),
        OPEN_SECOND_BRAIN_CONFIG: harness.configPath,
      };
      const trace = traceMcpRoute(
        harness.vault,
        harness.configPath,
        tool.name,
        tool.args,
        env,
        ROUTE_NOW_ISO,
      );
      const captured = JSON.parse(fixtureFile(join("tools", `${tool.name}.json`))) as {
        readonly isError: boolean;
        readonly structured?: { readonly code?: string } | null;
      };
      expect(trace.exitCode).toBe(0);
      expect(JSON.parse(trace.stdout)).toEqual({
        isError: captured.isError,
        code: captured.isError ? (captured.structured?.code ?? null) : null,
      });
      const files = trace.files;
      const pin = HEAD_PINS[tool.name];
      expect(pin).toBeGreaterThan(0);
      expect(files.length).toBeLessThanOrEqual(pin!);
      expect(files.length).toBeLessThanOrEqual((BASE_PINS[tool.name] ?? 0) + 600);
    });
  }

  test("brain_note beside brain_apply_evidence loads within its traced figure and base ceiling", () => {
    const f = newFixture();
    const harness = harnessFor(f);
    const env = {
      ...(process.env as Record<string, string>),
      ...envFor(f),
      OPEN_SECOND_BRAIN_CONFIG: harness.configPath,
    };
    const trace = traceMcpRoute(
      harness.vault,
      harness.configPath,
      "brain_note",
      BRAIN_NOTE_ARGS,
      env,
      ROUTE_NOW_ISO,
    );
    expect(trace.exitCode).toBe(0);
    expect(JSON.parse(trace.stdout)).toEqual({ isError: false, code: null });
    const files = trace.files;
    expect(files.length).toBeLessThanOrEqual(BRAIN_NOTE_PIN);
    expect(files.length).toBeLessThanOrEqual(BRAIN_NOTE_BASE + 600);
  });
});
