/**
 * The notes commands that obtain the policy groups where they run: each
 * route traced in a fresh process against a fresh copy of the rules output
 * fixture, its resolved load within the pinned figure. The figure of each
 * includes the policy door's eager closure, which the command loads at its
 * demand point (an accepted load of these owned, non-hot routes).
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
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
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

setDefaultTimeout(CLI_SPAWN_BUDGET_MS * 3);

/** The resolved files each route loads in a fresh process on this head. */
const HEAD_PINS = {
  noteMove: 707,
  sessionSubmit: 434,
  sessionApprove: 434,
  panelSubmit: 434,
} as const;

/**
 * The resolved files each route loaded before the policy groups moved to
 * the demand point. The session branches gain the policy door's eager
 * closure (4 files); the applied move loads fewer files than before.
 */
const BASE_FIGURES = {
  noteMove: 711,
  sessionSubmit: 430,
  sessionApprove: 430,
  panelSubmit: 430,
} as const;

/** The most a route may load beyond its base figure: the policy door's eager closure. */
const OPENER_FLOOR = 4;

function expectWithinPin(name: keyof typeof HEAD_PINS, files: number): void {
  expect(files).toBeLessThanOrEqual(HEAD_PINS[name]);
  expect(files - BASE_FIGURES[name]).toBeLessThanOrEqual(OPENER_FLOOR);
}

let template: Fixture;
const fresh: Fixture[] = [];

beforeAll(() => {
  setSystemTime(new Date(ROUTE_NOW_ISO));
  template = makeFixture("o2b-notes-cli-template-");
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

function run(f: Fixture, args: ReadonlyArray<string>) {
  return traceCliRoute(args, envFor(f), f.root, ROUTE_NOW_ISO);
}

/** A session opened with review required, and the body file a test submits to it. */
function openedSession(f: Fixture): { readonly id: string; readonly body: string } {
  const opened = run(f, [
    "brain",
    "session",
    "open",
    "--target",
    "Brain/notes/route-pin.md",
    "--require-review",
    "--json",
  ]);
  expect(opened.exitCode).toBe(0);
  const id = (JSON.parse(opened.stdout) as { readonly session_id: string }).session_id;
  const body = join(f.root, "route-pin-body.md");
  writeFileSync(body, "---\nkind: note\n---\n# Route pin\n\nbody\n", "utf8");
  return { id, body };
}

describe("the notes routes that load the policy groups at their demand point", () => {
  test("brain note-lifecycle move loads within its pinned figure", () => {
    const f = newFixture();
    mkdirSync(join(f.vault, "Notes"), { recursive: true });
    writeFileSync(join(f.vault, "Notes", "route-pin.md"), "# Route pin\n\nbody\n", "utf8");
    const trace = run(f, [
      "brain",
      "note-lifecycle",
      "move",
      "Notes/route-pin.md",
      "Archive/route-pin.md",
      "--apply",
      "--json",
    ]);
    expect(trace.exitCode).toBe(0);
    expect(JSON.parse(trace.stdout)).toMatchObject({ ok: true, applied: true });
    console.log(`brain note-lifecycle move: ${trace.files.length} files`);
    expectWithinPin("noteMove", trace.files.length);
  });

  test("brain session submit loads within its pinned figure", () => {
    const f = newFixture();
    const { id, body } = openedSession(f);
    const trace = run(f, ["brain", "session", "submit", id, "--file", body, "--json"]);
    expect(trace.exitCode).toBe(0);
    expect(JSON.parse(trace.stdout)).toMatchObject({ ok: true, status: "needs-review" });
    console.log(`brain session submit: ${trace.files.length} files`);
    expectWithinPin("sessionSubmit", trace.files.length);
  });

  test("brain session approve loads within its pinned figure", () => {
    const f = newFixture();
    const { id, body } = openedSession(f);
    expect(run(f, ["brain", "session", "submit", id, "--file", body, "--json"]).exitCode).toBe(0);
    const trace = run(f, ["brain", "session", "approve", id, "--json"]);
    expect(trace.exitCode).toBe(0);
    expect(JSON.parse(trace.stdout)).toMatchObject({ ok: true });
    console.log(`brain session approve: ${trace.files.length} files`);
    expectWithinPin("sessionApprove", trace.files.length);
  });

  test("brain panel submit loads within its pinned figure", () => {
    const f = newFixture();
    const opened = run(f, ["brain", "panel", "open", "Route pin", "--json"]);
    expect(opened.exitCode).toBe(0);
    const id = (JSON.parse(opened.stdout) as { readonly session_id: string }).session_id;
    const body = join(f.root, "route-pin-step.md");
    writeFileSync(body, "Feasible.\n", "utf8");
    const trace = run(f, ["brain", "panel", "submit", id, "--file", body, "--json"]);
    expect(trace.exitCode).toBe(0);
    expect(JSON.parse(trace.stdout)).toMatchObject({ status: "needs-llm-step" });
    console.log(`brain panel submit: ${trace.files.length} files`);
    expectWithinPin("panelSubmit", trace.files.length);
  });
});
