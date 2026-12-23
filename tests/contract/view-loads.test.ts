/**
 * The traced load of the routes that reach the human view, each in a fresh
 * process over a copy of the rules-output fixture: at or below its pinned
 * figure, and no figure above the one before the view had a door. The hook
 * entries are pinned in `tests/hooks/hook-load-pins.test.ts`. A command
 * loads the files of the group it opens and no other.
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
import { rmSync } from "node:fs";

import { CLI_SPAWN_BUDGET_MS } from "../helpers/cli-timeout.ts";
import { traceCliUnowned, traceHookEntry, traceMcpRoute } from "../helpers/route-load-trace.ts";
import {
  ROUTE_NOW_ISO,
  copyFixture,
  envFor,
  makeFixture,
  type Fixture,
} from "../helpers/rules-output-fixture.ts";

setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

const VIEW = "src/core/view/";
/** Files only a render needs. */
const RENDERER = [`${VIEW}render.ts`, `${VIEW}corrections.ts`];

interface Route {
  readonly args: ReadonlyArray<string>;
  readonly pin: number;
  /** The figure before the door. */
  readonly base: number;
  /** Whether the route renders pages. */
  readonly renders?: true;
}

const COMMANDS: ReadonlyArray<Route> = [
  { args: ["view", "writer"], pin: 252, base: 418 },
  { args: ["view", "recover", "about-me.md"], pin: 282, base: 418 },
  { args: ["view", "render"], pin: 400, base: 418, renders: true },
  { args: ["store", "path"], pin: 286, base: 523 },
  { args: ["topic", "list"], pin: 321, base: 407 },
  { args: ["brain", "dream", "--dry-run"], pin: 749, base: 814, renders: true },
  { args: ["brain", "migrate-store", "--status"], pin: 399, base: 708 },
  { args: ["brain", "doctor"], pin: 891, base: 979 },
  { args: ["brain", "pulse", "--json"], pin: 350, base: 456 },
];

let template: Fixture;
const fresh: Fixture[] = [];

beforeAll(() => {
  setSystemTime(new Date(ROUTE_NOW_ISO));
  template = makeFixture("o2b-view-loads-template-");
});
afterEach(() => {
  for (const f of fresh.splice(0)) rmSync(f.root, { recursive: true, force: true });
});
afterAll(() => {
  setSystemTime();
  if (template !== undefined) rmSync(template.root, { recursive: true, force: true });
});

function fixture(): Fixture {
  const f = copyFixture(template);
  fresh.push(f);
  return f;
}

describe("what the routes of the human view load", () => {
  for (const { args, pin, base, renders } of COMMANDS) {
    test(`o2b ${args.join(" ")}`, () => {
      const f = fixture();
      const { files } = traceCliUnowned([...args], envFor(f), f.root, ROUTE_NOW_ISO);
      console.log(`${args.join(" ")} loads ${files.length} src files (before ${base})`);
      expect(files.length).toBeLessThanOrEqual(pin);
      expect(pin).toBeLessThanOrEqual(base);
      expect(RENDERER.filter((file) => files.includes(file))).toEqual(renders ? RENDERER : []);
    });
  }

  test("the topic tool loads the view only for the page of a topic", () => {
    const run = (args: Record<string, unknown>): ReadonlyArray<string> => {
      const f = fixture();
      return traceMcpRoute(f.vault, f.configPath, "brain_topic", args, envFor(f), ROUTE_NOW_ISO)
        .files;
    };
    const list = run({ action: "list" });
    const show = run({ action: "show", topic: "none" });
    console.log(`brain_topic loads ${list.length} and ${show.length} src files (before 1496)`);
    expect(list.length).toBeLessThanOrEqual(1325);
    expect(show.length).toBeLessThanOrEqual(1328);
    expect(show).toContain(`${VIEW}topic-show.ts`);
    expect(list).not.toContain(`${VIEW}topic-show.ts`);
    for (const files of [list, show]) {
      expect(RENDERER.filter((file) => files.includes(file))).toEqual([]);
    }
  });

  for (const [hook, event] of [
    ["pulse-reply", "UserPromptSubmit"],
    ["pulse-session-end", "SessionEnd"],
    ["stop-log-guardrail", "Stop"],
  ] as const) {
    test(`the hook ${hook} takes its audit folder without the renderer`, () => {
      const f = fixture();
      const payload = JSON.stringify({ hook_event_name: event, session_id: "s-1", cwd: f.vault });
      const { files } = traceHookEntry(hook, payload, envFor(f), f.root, ROUTE_NOW_ISO);
      expect([hook, RENDERER.filter((file) => files.includes(file))]).toEqual([hook, []]);
    });
  }
});
