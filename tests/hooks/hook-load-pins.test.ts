/**
 * The resolved load pins of every hook entry: each hook runs in a fresh
 * process against a copy of the rules-output fixture with the minimal
 * payload of its event, and its resolved `src/` files stay within the
 * figure measured on this tree. Each figure is also held against what the
 * hook loaded in release 2.6.4 (`tests/helpers/released-start-load.ts`).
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
import { appendFileSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";

import {
  captureOutboxDir,
  handOverEvent,
  inspectCaptureOutbox,
} from "../../src/core/delivery/anticipatory-queue.ts";
import { VIEW_STATE_DIR } from "../../src/core/paths/index.ts";
import { deviceStateDirFor } from "../../src/core/store/store-paths.ts";
import { readStoreId } from "../../src/core/store/store-inspect.ts";
import { CLI_SPAWN_BUDGET_MS } from "../helpers/cli-timeout.ts";
import { lingerGuardEnv } from "../helpers/hook-linger.ts";
import { linkProject } from "../helpers/link-project.ts";
import { homeEnv } from "../helpers/platform.ts";
import { PROCESS_MARK_ENV, markedProcesses } from "../helpers/process-mark.ts";
import { HOOKS_SINCE_RELEASE, RELEASED_HOOK_LOADS } from "../helpers/released-start-load.ts";
import {
  ROUTE_NOW_ISO,
  copyFixture,
  envFor,
  makeFixture,
  type Fixture,
} from "../helpers/rules-output-fixture.ts";
import { TRACE_TIMEOUT_MS, traceHookEntry } from "../helpers/route-load-trace.ts";
import { pathWithoutClaude } from "../helpers/without-claude.ts";

/** Who holds a lock, as its record says. */
const THE_TEST = "the-test";

setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

const CLI = join(import.meta.dir, "..", "..", "src", "cli", "main.ts");

/** The longest the fixture's reindex may run: the trace helper's own child limit. */
const REINDEX_TIMEOUT_MS = TRACE_TIMEOUT_MS;
/**
 * An indexed entry runs the reindex and then the trace, each up to its own
 * child limit, so its test holds both and either child's named error
 * precedes the test timeout.
 */
const INDEXED_TEST_TIMEOUT_MS = 2 * CLI_SPAWN_BUDGET_MS;

interface HookPin {
  readonly name: string;
  readonly event: string;
  readonly pin: number;
  /**
   * The figure the pin may not pass: the one before the session capture took
   * its marker readers through the notes door, and for the routes added with
   * the search ports the one before those ports.
   */
  readonly base: number;
  /** A row of its own when one entry is pinned on more than one route. */
  readonly route?: string;
  /** The arguments of the process a hook starts for its work. */
  readonly args?: ReadonlyArray<string>;
  /** The hour's view pass was taken a moment ago: the entry starts no process. */
  readonly hourTaken?: true;
  /** Payload fields beyond the minimal payload of the event. */
  readonly extra?: Readonly<Record<string, unknown>>;
  /** Environment beyond the one every traced hook runs under. */
  readonly env?: Readonly<Record<string, string>>;
  /** A file the route must load: proof that the run got past the entry's early gates. */
  readonly reaches?: string;
  /** A folder of `src/` no file of which the route may load. */
  readonly loadsNothingOf?: string;
  /** The route must deliver the rendered memory context, not fail open to nothing. */
  readonly rendersMemory?: true;
  /**
   * The fixture holds a current search index: the entry starts a detached
   * rebuild of a missing one, a process that would outlive the trace.
   */
  readonly indexed?: true;
  /** The session wrote a note: its transcript is in the payload. */
  readonly wroteNote?: true;
  /** The session starts in a folder linked as a project. */
  readonly inProject?: true;
  /**
   * Which side of the capture outbox runs: the hook that hands its event
   * over while a worker runs, or the worker that captures it. Absent, the
   * hook captures by itself.
   */
  readonly handOver?: "hook" | "worker";
  /** The figure of the same route with the decision model as the rerank. */
  readonly decisionPin?: number | undefined;
  /** Why the run with the decision rerank loads no file of the decision model. */
  readonly withoutDecisionModel?: string;
}

/** The machine configuration of the second run: a rerank by the decision model. */
const DECISION_RERANK = "search_rerank_enabled: true\nsearch_rerank_kind: decision-model\n";

/** The door every resolution with that rerank takes its decision operations from. */
const DECISION_DOOR = "src/core/decision-model/index.ts";

/** The claims door the memory entries load at their memory path. */
const CLAIMS_DOOR = "src/core/claims/index.ts";

/** The notes door the session capture takes its marker operations from. */
const NOTES_DOOR = "src/core/brain/notes/index.ts";

/** A recorded session transcript the handoff note is written from. */
const TRANSCRIPT = join(import.meta.dir, "..", "fixtures", "sessions", "claude-minimal.jsonl");

/** A fixture preference the rendered active body carries for every receiver. */
const RENDERED_MEMORY_MARKER = "pref-small-functions";

interface HookOutput {
  readonly hookSpecificOutput?: { readonly additionalContext?: string };
}

/** A route of the session capture, with the figures of the worker that takes the same event from the outbox. */
interface CaptureRoute extends HookPin {
  readonly worker: number;
  readonly workerDecisionPin?: number;
}

/** The session capture that captures by itself, with the hand-over switched off. */
const CAPTURE_ROUTES: ReadonlyArray<CaptureRoute> = [
  {
    name: "session-capture",
    event: "UserPromptSubmit",
    pin: 456,
    worker: 462,
    base: 647,
    decisionPin: 470,
    workerDecisionPin: 476,
    reaches: NOTES_DOOR,
  },
  {
    name: "session-capture",
    event: "UserPromptSubmit",
    pin: 456,
    worker: 462,
    base: 647,
    route: "marked prompt",
    extra: { prompt: '@o2b feedback positive topic=pins principle="Pin every route"' },
    reaches: NOTES_DOOR,
  },
  {
    name: "session-capture",
    event: "PostToolUse",
    pin: 469,
    worker: 475,
    base: 661,
    route: "replayed feedback call",
    extra: {
      tool_name: "brain_feedback",
      tool_input: { topic: "pins", signal: "positive", principle: "Pin every route" },
    },
    reaches: "src/core/brain/sessions/validate-feedback.ts",
  },
  {
    name: "session-capture",
    event: "SessionEnd",
    pin: 419,
    worker: 425,
    base: 647,
    route: "handoff note",
    extra: { transcript_path: TRANSCRIPT },
    env: { OPEN_SECOND_BRAIN_SESSION_HANDOFF: "true" },
    reaches: "src/core/delivery/handoff.ts",
  },
];

/** The file of the outbox: a route that reaches it handed its event over. */
const CAPTURE_ENTRY = "src/core/delivery/capture-entry.ts";

const CAPTURE_HAND_OVERS: ReadonlyArray<HookPin> = [
  {
    name: "session-capture",
    event: "UserPromptSubmit",
    pin: 81,
    base: 468,
    route: "handed over",
    handOver: "hook",
    reaches: CAPTURE_ENTRY,
  },
  {
    name: "session-capture",
    event: "PostToolUse",
    pin: 81,
    base: 481,
    route: "tool call handed over",
    handOver: "hook",
    reaches: CAPTURE_ENTRY,
  },
  {
    name: "session-capture",
    event: "SessionEnd",
    pin: 81,
    base: 464,
    route: "end handed over",
    extra: { transcript_path: TRANSCRIPT },
    handOver: "hook",
    reaches: CAPTURE_ENTRY,
  },
];

/** The hook entries in event order with the measured figure of each. */
const HOOKS: ReadonlyArray<HookPin> = [
  // What a host waits for: the event goes into the outbox, and a worker
  // runs, so none is started that would outlive the traced process.
  ...CAPTURE_HAND_OVERS,
  // The worker behind it, held to the figures of the hook that captures by itself.
  ...CAPTURE_ROUTES.map(({ worker, workerDecisionPin, ...route }): HookPin => ({
    ...route,
    pin: worker,
    decisionPin: workerDecisionPin,
    route: route.route === undefined ? "worker" : `worker, ${route.route}`,
    args: ["--worker"],
    handOver: "worker",
  })),
  // An event that names a transcript: the board looks at the work of the sessions as well.
  {
    name: "session-capture",
    event: "UserPromptSubmit",
    pin: 526,
    base: 647,
    route: "worker, observed work",
    extra: { transcript_path: TRANSCRIPT },
    args: ["--worker"],
    handOver: "worker",
    reaches: "src/core/board/observed-work.ts",
  },
  ...CAPTURE_ROUTES,
  { name: "recall-inject", event: "UserPromptSubmit", pin: 282, base: 543 },
  {
    name: "recall-inject",
    event: "UserPromptSubmit",
    pin: 517,
    base: 567,
    route: "enabled",
    env: { OPEN_SECOND_BRAIN_RECALL_INJECT_ENABLED: "true" },
    reaches: "src/core/search/search.ts",
    indexed: true,
    decisionPin: 519,
  },
  { name: "nav-inject", event: "UserPromptSubmit", pin: 206, base: 525 },
  {
    name: "nav-inject",
    event: "UserPromptSubmit",
    pin: 303,
    base: 527,
    route: "enabled",
    env: { OPEN_SECOND_BRAIN_NAV_TIER_ENABLED: "true" },
    reaches: "src/core/search/search-config.ts",
    indexed: true,
    decisionPin: 317,
  },
  { name: "neighbour-updates", event: "UserPromptSubmit", pin: 336, base: 558, decisionPin: 338 },
  { name: "counterparty-brief", event: "UserPromptSubmit", pin: 72, base: 249 },
  {
    name: "counterparty-brief",
    event: "UserPromptSubmit",
    pin: 232,
    base: 249,
    route: "enabled",
    env: { OPEN_SECOND_BRAIN_COUNTERPARTY_BRIEF_ENABLED: "true" },
    reaches: "src/core/commitments/counterparty-brief.ts",
  },
  { name: "pulse-reply", event: "UserPromptSubmit", pin: 282, base: 533 },
  { name: "reground-deliver", event: "UserPromptSubmit", pin: 76, base: 160 },
  { name: "post-write-reminder", event: "PostToolUse", pin: 4, base: 84 },
  {
    name: "subagent-inject",
    event: "PostToolUse",
    pin: 1,
    base: 666,
    decisionPin: 1,
    loadsNothingOf: "src/core/store/",
    withoutDecisionModel:
      "a write outside a sub-agent carries no agent id, so the hook ends before it composes",
  },
  // The routes that render the digests load three files for the choice of the
  // rules a receiver gets: the hook's part, the door of `core/rules` and the choice.
  // The first edit of a sub-agent whose start the host did not announce.
  {
    name: "subagent-inject",
    event: "PostToolUse",
    pin: 384,
    base: 669,
    decisionPin: 398,
    route: "sub-agent edit",
    extra: { agent_id: "hook-load-pin-agent" },
    reaches: CLAIMS_DOOR,
    rendersMemory: true,
  },
  {
    name: "subagent-inject",
    event: "SubagentStart",
    pin: 387,
    base: 669,
    decisionPin: 401,
    route: "sub-agent delivery",
    extra: { agent_id: "hook-load-pin-agent" },
    reaches: CLAIMS_DOOR,
    rendersMemory: true,
  },
  { name: "pretool-orient", event: "PreToolUse", pin: 72, base: 213 },
  { name: "pretool-host-backup", event: "PreToolUse", pin: 0, base: 74 },
  { name: "pulse-gate", event: "PreToolUse", pin: 2, base: 76 },
  {
    name: "active-inject",
    event: "SessionStart",
    pin: 684,
    base: 930,
    decisionPin: 686,
    reaches: CLAIMS_DOOR,
    rendersMemory: true,
    indexed: true,
  },
  { name: "gap-agenda", event: "SessionStart", pin: 72, base: 235 },
  {
    name: "gap-agenda",
    event: "SessionStart",
    pin: 224,
    base: 235,
    route: "enabled",
    env: { OPEN_SECOND_BRAIN_GAP_LOOP_ENABLED: "true" },
    reaches: "src/core/search/gaps/gap-loop.ts",
  },
  { name: "backlog-nudge", event: "SessionStart", pin: 72, base: 171 },
  {
    name: "backlog-nudge",
    event: "SessionStart",
    pin: 283,
    base: 294,
    route: "enabled",
    env: { OPEN_SECOND_BRAIN_BACKLOG_NUDGE_ENABLED: "true" },
    reaches: "src/core/brain/sessions/mining-census.ts",
  },
  { name: "log-catchup", event: "SessionStart", pin: 207, base: 223 },
  // The route taken by default asks for the hour's pass.
  {
    name: "view-render",
    event: "SessionStart",
    pin: 225,
    base: 487,
    env: { OPEN_SECOND_BRAIN_VIEW_WORKER: "on" },
    hourTaken: true,
    reaches: "src/core/view/start-pass.ts",
  },
  { name: "view-render", event: "SessionStart", pin: 221, base: 487, route: "turned off" },
  {
    name: "view-render",
    event: "SessionStart",
    pin: 448,
    base: 487,
    route: "the pass beside the start",
    args: ["--pass"],
    reaches: "src/core/view/render.ts",
  },
  // Four routes: no project, the switch turned off, a project, and the report of settled writes.
  { name: "session-resume", event: "SessionStart", pin: 146, base: 146 },
  {
    name: "session-resume",
    event: "SessionStart",
    pin: 72,
    base: 72,
    route: "turned off",
    env: { OPEN_SECOND_BRAIN_PROJECT_RESUME_ENABLED: "false" },
  },
  {
    name: "session-resume",
    event: "SessionStart",
    pin: 219,
    base: 219,
    route: "in a project",
    inProject: true,
    reaches: "src/core/project-history/resume/block.ts",
  },
  {
    name: "session-resume",
    event: "SessionStart",
    pin: 152,
    base: 152,
    route: "reports settled writes",
    env: { OPEN_SECOND_BRAIN_WRITE_APPROVAL_REPORT_SETTLED: "true" },
    reaches: "src/core/brain/notes/pending/settlement.ts",
  },
  { name: "stop-log-guardrail", event: "Stop", pin: 224, base: 511 },
  { name: "answer-quote-check", event: "Stop", pin: 255, base: 265 },
  { name: "hygiene-digest", event: "Stop", pin: 72, base: 160 },
  {
    name: "hygiene-digest",
    event: "Stop",
    pin: 478,
    base: 590,
    route: "full digest",
    env: { OPEN_SECOND_BRAIN_HYGIENE_DIGEST_ENABLED: "true" },
    reaches: "src/core/search/link-ratchet.ts",
    indexed: true,
    wroteNote: true,
    decisionPin: 491,
  },
  { name: "stop-advisory-deliver", event: "Stop", pin: 72, base: 92 },
  { name: "pulse-session-end", event: "SessionEnd", pin: 272, base: 525 },
  { name: "gap-promote", event: "SessionEnd", pin: 264, base: 536 },
  {
    name: "gap-promote",
    event: "SessionEnd",
    pin: 437,
    base: 536,
    route: "enabled",
    env: { OPEN_SECOND_BRAIN_GAP_LOOP_ENABLED: "true" },
    indexed: true,
    decisionPin: 450,
  },
];

const SESSION_ID = "hook-load-pin-session";
const PROMPT = "Review the current notes.";
const TOOL_NAME = "Write";

describe("the hook pins against release 2.6.4", () => {
  const pins = new Map(
    HOOKS.map((h) => [h.route === undefined ? h.name : `${h.name} (${h.route})`, h.pin]),
  );

  test("the route each hook takes by default has its figure", () => {
    const plain = HOOKS.filter((hook) => hook.route === undefined).map((hook) => hook.name);
    expect(plain.filter((name) => RELEASED_HOOK_LOADS[name] === undefined)).toEqual([
      ...HOOKS_SINCE_RELEASE,
    ]);
  });

  for (const [label, { released, above }] of Object.entries(RELEASED_HOOK_LOADS)) {
    test(`${label} is at or below its figure, or names why it is above`, () => {
      const pin = pins.get(label);
      expect(pin).toBeDefined();
      // Both ways: a reason that is no longer needed fails too.
      expect(pin! > released).toBe(above !== undefined);
    });
  }
});

let template: Fixture;
const fresh: Fixture[] = [];

beforeAll(() => {
  setSystemTime(new Date(ROUTE_NOW_ISO));
  template = makeFixture("o2b-hook-load-template-");
});
afterEach(() => {
  for (const f of fresh.splice(0)) rmSync(f.root, { recursive: true, force: true });
});
afterAll(() => {
  setSystemTime();
  if (template !== undefined) rmSync(template.root, { recursive: true, force: true });
});

function newFixture(hook: HookPin, config: string): Fixture {
  const f = copyFixture(template);
  fresh.push(f);
  if (config !== "") appendFileSync(f.configPath, `\n${config}`);
  if (hook.indexed === true) buildSearchIndex(f);
  if (hook.hourTaken === true) takeViewHour(f);
  return f;
}

/**
 * The child hook's environment: the fixture's own paths, the background
 * switches that keep a hook from starting workers that would outlive it
 * (the deferred capture, freshen, repair, migration, dream and pulse
 * watch service), and a mark every process it starts hands on, so a
 * detached one is found after the hook has exited.
 */
function hookEnv(f: Fixture): Record<string, string> {
  return {
    ...homeEnv(f.root),
    ...envFor(f),
    HOME: f.root,
    OPEN_SECOND_BRAIN_SESSION_CAPTURE_DEFER: "0",
    ...lingerGuardEnv(),
    [PROCESS_MARK_ENV]: basename(f.root),
  };
}

/**
 * Set the outbox of the fixture up for `side`: a worker that runs, so the
 * hook starts none, or the event the worker finds, recorded under the
 * settings it runs with.
 */
async function prepareOutbox(
  side: "hook" | "worker",
  payload: string,
  f: Fixture,
  env: Readonly<Record<string, string>>,
): Promise<void> {
  const outbox = captureOutboxDir({ platform: process.platform, home: f.root, env });
  if (side === "hook") {
    const holder = { pid: process.pid, started: null, at: Date.now(), token: THE_TEST };
    mkdirSync(join(outbox, "locks"), { recursive: true });
    writeFileSync(join(outbox, "locks", "worker.holder"), JSON.stringify(holder));
    return;
  }
  const written = await handOverEvent(outbox, JSON.parse(payload), {
    cwd: f.root,
    env: { ...env, PATH: pathWithoutClaude() },
    now: new Date(),
    suppressed: () => false,
  });
  expect(written).toMatchObject({ written: true });
}

/** Record that the hour's view pass started just now, as a session start before this one did. */
function takeViewHour(f: Fixture): void {
  const env = envFor(f);
  const state = deviceStateDirFor(readStoreId(join(f.storeRoot, "shared"))!, {
    platform: process.platform,
    home: env["HOME"]!,
    env,
  });
  mkdirSync(join(state, VIEW_STATE_DIR), { recursive: true });
  writeFileSync(
    join(state, VIEW_STATE_DIR, "last-auto-pass.json"),
    JSON.stringify({ at: Date.parse(ROUTE_NOW_ISO) }),
  );
}

/**
 * Build the fixture's search index: a session start on a store-only vault
 * with no index starts a detached rebuild, a process that outlives the
 * traced hook and writes into the fixture. With a current index the
 * session start has nothing to repair. The index's folder is named after
 * the vault's path, so each copy builds its own.
 */
function buildSearchIndex(f: Fixture): void {
  const result = Bun.spawnSync(
    [process.execPath, CLI, "search", "reindex", "--vault", f.vault, "--config", f.configPath],
    {
      cwd: f.root,
      env: { ...hookEnv(f), PATH: process.env["PATH"] ?? "", TMPDIR: tmpdir() },
      stdout: "pipe",
      stderr: "pipe",
      timeout: REINDEX_TIMEOUT_MS,
    },
  );
  // The reindex answers the limit's stop signal and may still exit with a
  // code, so the timeout is read from its own flag, never from the code.
  if (result.exitedDueToTimeout === true) {
    throw new Error(
      `search reindex of the fixture did not finish within ${REINDEX_TIMEOUT_MS} ms: ${result.stderr.toString()}`,
    );
  }
  if (result.exitCode !== 0) {
    const ending =
      result.exitCode === null ? `signal ${result.signalCode}` : `code ${result.exitCode}`;
    throw new Error(
      `search reindex of the fixture failed with ${ending}: ${result.stderr.toString()}`,
    );
  }
}

/** A transcript in which the session wrote one note of the vault. */
function noteTranscript(f: Fixture): string {
  const folder = join(f.root, ".claude", "projects", "example");
  mkdirSync(folder, { recursive: true });
  const path = join(folder, "session.jsonl");
  const input = { file_path: join(f.vault, "Brain", "note.md"), content: "An example." };
  const rows = [
    { type: "user", message: { role: "user", content: PROMPT } },
    {
      type: "assistant",
      message: {
        role: "assistant",
        content: [{ type: "tool_use", id: "example", name: TOOL_NAME, input }],
      },
    },
  ];
  writeFileSync(path, rows.map((row) => `${JSON.stringify(row)}\n`).join(""));
  return path;
}

/** A folder linked as a project of the fixture's vault. */
function linkedFolder(f: Fixture): string {
  const folder = join(f.root, "app-one");
  mkdirSync(folder, { recursive: true });
  linkProject(folder, f.vault, f.configPath);
  return folder;
}

function payloadFor(hook: HookPin, f: Fixture): string {
  const payload: Record<string, unknown> = {
    hook_event_name: hook.event,
    session_id: SESSION_ID,
    cwd: f.root,
  };
  if (hook.event === "UserPromptSubmit") payload["prompt"] = PROMPT;
  if (hook.event === "PostToolUse" || hook.event === "PreToolUse") {
    payload["tool_name"] = TOOL_NAME;
    payload["tool_input"] = { file_path: join(f.vault, "Brain", "note.md") };
  }
  if (hook.wroteNote === true) payload["transcript_path"] = noteTranscript(f);
  if (hook.inProject === true) payload["cwd"] = linkedFolder(f);
  return JSON.stringify({ ...payload, ...hook.extra });
}

describe("the load pins of the hook entries", () => {
  const runs = HOOKS.flatMap((hook) => {
    const label = hook.route === undefined ? hook.name : `${hook.name} (${hook.route})`;
    const plain = { hook, label, pin: hook.pin, config: "" };
    if (hook.decisionPin === undefined) return [plain];
    return [
      plain,
      {
        hook,
        label: `${label} with the decision rerank`,
        pin: hook.decisionPin,
        config: DECISION_RERANK,
      },
    ];
  });
  for (const { hook, label, pin, config } of runs) {
    const timeout = hook.indexed === true ? INDEXED_TEST_TIMEOUT_MS : CLI_SPAWN_BUDGET_MS;
    test(
      `${label} loads within its pinned figure`,
      async () => {
        const f = newFixture(hook, config);
        const payload = payloadFor(hook, f);
        const env = {
          ...hookEnv(f),
          ...(hook.handOver === undefined ? {} : { OPEN_SECOND_BRAIN_SESSION_CAPTURE_DEFER: "1" }),
          ...hook.env,
        };
        if (hook.handOver !== undefined) await prepareOutbox(hook.handOver, payload, f, env);
        const trace = traceHookEntry(hook.name, payload, env, f.root, ROUTE_NOW_ISO, hook.args);
        expect(trace.exitCode).toBe(0);
        if (hook.handOver !== undefined) {
          const outbox = captureOutboxDir({ platform: process.platform, home: f.root, env });
          // The hook leaves its event there, the worker has captured it.
          const { waiting, parked } = inspectCaptureOutbox(outbox);
          expect({ waiting, parked }).toEqual({
            waiting: hook.handOver === "hook" ? 1 : 0,
            parked: 0,
          });
        }
        // Nothing the run started outlives it: no process carrying the
        // fixture's mark is alive (Linux lists them).
        expect(markedProcesses(basename(f.root))).toEqual([]);
        const files = trace.files;
        if (config !== "") {
          expect(files.includes(DECISION_DOOR)).toBe(hook.withoutDecisionModel === undefined);
        }
        console.log(`${label} loads ${files.length} src files`);
        const through = RELEASED_HOOK_LOADS[label]?.above?.through;
        if (through !== undefined) expect(files).toContain(through);
        if (hook.reaches !== undefined) expect(files).toContain(hook.reaches);
        const { loadsNothingOf } = hook;
        if (loadsNothingOf !== undefined) {
          expect(files.filter((file) => file.startsWith(loadsNothingOf))).toEqual([]);
        }
        if (hook.rendersMemory === true) {
          expect(trace.stdout.trim()).not.toBe("");
          const output = JSON.parse(trace.stdout) as HookOutput;
          expect(output.hookSpecificOutput?.additionalContext ?? "").toContain(
            RENDERED_MEMORY_MARKER,
          );
        }
        expect(files.length).toBeLessThanOrEqual(pin);
        expect(pin).toBeLessThanOrEqual(hook.base);
      },
      timeout,
    );
  }
});
