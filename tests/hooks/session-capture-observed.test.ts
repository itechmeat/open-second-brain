/**
 * The cards that follow the work of a session, on the real hook: it puts the
 * event into the outbox, and the worker it starts looks at the work after the
 * capture. Home, store, state and repository lie on a scratch machine. The
 * rule itself is held by `tests/core/board/observed-work.test.ts`.
 */
import { afterEach, describe, expect, setDefaultTimeout, test } from "bun:test";
import {
  appendFileSync,
  cpSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";

import { cards, privateBoard } from "../core/board/fixtures/capture.ts";
import {
  Clock,
  deviceRecords,
  HOUR,
  Repository,
  SECOND,
  Session,
  setBoardCapture,
} from "../core/board/fixtures/observed-session.ts";
import { logLines } from "../core/brain/fixtures/event-capture.ts";
import { parkedIn } from "../core/delivery/fixtures/outbox.ts";
import { observeAfter } from "../../hooks/lib/capture-observed.ts";
import { resolveHookTarget } from "../../hooks/lib/hook-vault.ts";
import { captureEntryOf } from "../../src/core/delivery/capture-entry.ts";
import { writeCaptureEntry } from "../../src/core/delivery/anticipatory-queue.ts";
import { CLI_SPAWN_BUDGET_MS } from "../helpers/cli-timeout.ts";
import {
  type CaptureMachine,
  type HookOptions,
  cleanUpMachines,
  makeCaptureMachine,
  runHook,
  seenByHost,
  settled,
  SILENT,
  waitFor,
} from "./fixtures/capture-machine.ts";

// Tests here spawn processes; see tests/helpers/cli-timeout.ts.
setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

const FAIL_SPAWN = join(import.meta.dir, "fixtures", "fail-spawn-preload.ts");

const machines: CaptureMachine[] = [];
afterEach(() => cleanUpMachines(machines));

/** A machine, a session of a person on it and the repository it works in, whose time began `ago` ms ago. */
function setup(ago = 40 * SECOND) {
  const at = makeCaptureMachine("store");
  machines.push(at);
  const clock = new Clock(Math.floor((Date.now() - ago) / 1000) * 1000);
  const repository = new Repository(at, clock);
  const session = new Session(at, clock, "s-1", repository.top);
  return { at, clock, repository, session };
}
type Setup = ReturnType<typeof setup>;

const payloadOf = ({ session }: Setup, event: string, more: Record<string, unknown> = {}) => ({
  hook_event_name: event,
  session_id: session.id,
  transcript_path: session.transcript,
  cwd: session.cwd,
  ...more,
});

/** The host fires `event`; resolves when its worker is gone. */
async function fire(
  on: Setup,
  event: string,
  more: Record<string, unknown> = {},
  options: HookOptions = {},
): Promise<void> {
  const run = await runHook(on.at, payloadOf(on, event, more), { cwd: on.session.cwd, ...options });
  expect(seenByHost(run)).toEqual(SILENT);
  expect(await waitFor(() => settled(on.at))).toBe(true);
  expect(parkedIn(on.at.outbox)).toEqual([]);
}

/** The board as title and column. */
const board = () => cards().map(({ title, column }) => [title, column]);
const REQUEST = "fix the port in the settings";

/** The person asks and the session changes a file. */
async function work(on: Setup, options: HookOptions = {}): Promise<void> {
  on.session.ask(REQUEST);
  await fire(on, "UserPromptSubmit", { prompt: REQUEST }, options);
  on.session.edit(on.repository);
}

describe("the worker behind the session capture", () => {
  test("a typed request, an edit and a commit: one card, in Done with the commit's subject", async () => {
    const on = setup();
    await work(on);
    on.session.commit(on.repository, "the port is read from the settings");
    await fire(on, "Stop");
    expect(board()).toEqual([[REQUEST, "done"]]);
    expect(privateBoard(on.at.storeRoot).at(-1)?.record.body["evidence"]).toBe(
      "the port is read from the settings",
    );
    expect(cards()[0]!.source).toBe("session:s-1");
    // The end of the session finds the card where it is.
    await fire(on, "SessionEnd");
    expect(board()).toEqual([[REQUEST, "done"]]);
  });

  test("a session that ends with its work not committed: the card is in To do", async () => {
    const on = setup();
    await work(on);
    await fire(on, "SessionEnd");
    expect(board()).toEqual([[REQUEST, "todo"]]);
    expect(JSON.stringify(cards()[0]!.notes)).toContain("1 changed file is not committed");
  });

  test("a killed session: its card is in To do at the next event of another one, twelve hours later", async () => {
    const on = setup(13 * HOUR);
    on.session.ask(REQUEST);
    // The event of the request, as the hook wrote it thirteen hours ago.
    const entry = await captureEntryOf(payloadOf(on, "UserPromptSubmit", { prompt: REQUEST }), {
      cwd: on.session.cwd,
      env: on.at.env,
      now: new Date(on.clock.tick()),
      suppressed: () => false,
    });
    expect((await writeCaptureEntry(on.at.outbox, entry!)).written).toBe(true);
    on.session.edit(on.repository);
    const other = new Session(on.at, on.clock, "s-2", on.repository.top);
    await fire({ ...on, session: other }, "UserPromptSubmit", { prompt: "what is this" });
    expect(board()).toEqual([[REQUEST, "todo"]]);
  });

  test("a question: no card", async () => {
    const on = setup();
    on.session.ask("what does the port do");
    await fire(on, "UserPromptSubmit", { prompt: "what does the port do" });
    on.session.call("Read", { file_path: on.repository.path("a.ts") });
    await fire(on, "Stop");
    await fire(on, "SessionEnd");
    expect(board()).toEqual([]);
  });

  test("an agent that called the board tool: no card beside its own", async () => {
    const on = setup();
    on.session.ask(REQUEST);
    await fire(on, "UserPromptSubmit", { prompt: REQUEST });
    on.session.call("mcp__board__brain_board", { action: "capture" });
    on.session.edit(on.repository);
    await fire(on, "Stop");
    expect(board()).toEqual([]);
  });

  test("a transcript that is there only after the first event: the work of the first turn is seen", async () => {
    const on = setup();
    rmSync(on.session.transcript);
    await fire(on, "UserPromptSubmit", { prompt: REQUEST });
    on.session.ask(REQUEST);
    on.session.edit(on.repository);
    await fire(on, "Stop");
    expect(board()).toEqual([[REQUEST, "doing"]]);
  });
});

describe("no card", () => {
  const child: HookOptions = { env: { OPEN_SECOND_BRAIN_SESSION_ROLE: "child" } };
  const CASES: ReadonlyArray<readonly [string, HookOptions, Record<string, unknown>]> = [
    ["a child session", child, {}],
    ["a delegated agent", {}, { agent_id: "agent-1" }],
  ];
  for (const [name, options, more] of CASES) {
    test(name, async () => {
      const on = setup();
      on.session.ask(REQUEST);
      on.session.edit(on.repository);
      await fire(on, "Stop", more, options);
      expect([board(), deviceRecords(on.at)]).toEqual([[], []]);
      expect(logLines(on.at)).not.toEqual([]);
    });
  }

  test("the end of a session nobody typed a request in: the board is not asked", async () => {
    const on = setup();
    on.session.call("Read", { file_path: on.repository.path("a.ts") });
    await fire(on, "SessionEnd");
    expect([board(), deviceRecords(on.at)]).toEqual([[], []]);
    expect(logLines(on.at)).not.toEqual([]);
    // The end of one with a request is recorded, whatever became of it.
    on.session.ask("what does the port do");
    await fire(on, "SessionEnd");
    expect([board(), deviceRecords(on.at).length]).toEqual([[], 1]);
  });

  test("a session the person excludes: it is not even recorded", async () => {
    const on = setup();
    appendFileSync(on.at.configPath, 'sessions_ignore_patterns: "s-*"\n');
    await work(on);
    await fire(on, "Stop");
    expect([board(), deviceRecords(on.at)]).toEqual([[], []]);
  });

  test("a request whose words the person excludes", async () => {
    const on = setup();
    appendFileSync(on.at.configPath, 'sessions_ignore_message_patterns: "the port"\n');
    await work(on);
    await fire(on, "Stop");
    expect(board()).toEqual([]);
    expect(deviceRecords(on.at)).toHaveLength(1);
  });

  test("a request whose words the settings of its own session exclude, looked at under other settings", async () => {
    for (const excluded of [true, false]) {
      const on = setup();
      const config = join(on.at.parent, "other-config.yaml");
      const line = excluded ? 'sessions_ignore_message_patterns: "the port"\n' : "";
      writeFileSync(config, readFileSync(on.at.configPath, "utf8") + line);
      const own = { env: { OPEN_SECOND_BRAIN_CONFIG: config } };
      // oxlint-disable-next-line no-await-in-loop -- one machine after the other
      await fire(on, "UserPromptSubmit", { prompt: REQUEST }, own);
      on.session.ask(REQUEST);
      on.session.edit(on.repository);
      lookedLongAgo(on.at);
      const other = new Session(on.at, on.clock, "s-2", on.repository.top);
      // oxlint-disable-next-line no-await-in-loop -- as above
      await fire({ ...on, session: other }, "UserPromptSubmit", { prompt: "what is this" });
      expect([excluded, board()]).toEqual([excluded, excluded ? [] : [[REQUEST, "doing"]]]);
    }
  });

  /** A vault with settings of its own beside the store of the machine, and a config that names it. */
  function ownPlace(on: Setup): { vault: string; config: string; settings: string } {
    const vault = join(on.at.parent, "own");
    const config = join(on.at.parent, "own.yaml");
    mkdirSync(vault);
    const other = makeCaptureMachine("vault");
    cpSync(join(other.vault, "Brain"), join(vault, "Brain"), { recursive: true });
    other.cleanup();
    writeFileSync(config, `vault: ${vault}\n`);
    return { vault, config, settings: join(vault, "Brain", "_brain.yaml") };
  }

  /** What a worker does after an event of `session` captured under `config`. */
  function looks(on: Setup, session: Session, config: string): Promise<void> {
    process.env["OPEN_SECOND_BRAIN_CONFIG"] = config;
    const { id, transcript, cwd } = session;
    const event = { session: id, transcript, cwd, at: on.clock.tick() };
    return observeAfter({ ...event, turnOver: false, sessionEnded: false }, resolveHookTarget()!);
  }

  /** What became of the settings of a session before a worker looked at it. */
  const GONE: ReadonlyArray<readonly [string, (own: { vault: string; config: string }) => string]> =
    [
      ["the config is gone", ({ config }) => config],
      ["the vault is gone", ({ vault }) => vault],
      ["the brain folder of the vault is gone", ({ vault }) => join(vault, "Brain")],
      ["the settings of the vault are gone", ({ vault }) => join(vault, "Brain", "_brain.yaml")],
    ];
  test.each(GONE)("a session whose settings cannot be read any more: %s", async (_name, of) => {
    for (const damaged of [false, true]) {
      const on = setup();
      const own = ownPlace(on);
      // oxlint-disable-next-line no-await-in-loop -- one machine after the other
      await looks(on, on.session, own.config);
      on.session.ask(REQUEST);
      on.session.edit(on.repository);
      const path = of(own);
      renameSync(path, `${path}.away`);
      // Something else stands in its place: a folder for a file, a file for the vault.
      if (damaged && !path.endsWith("yaml")) writeFileSync(path, "");
      else if (damaged) mkdirSync(path);
      const second = new Session(on.at, on.clock, "s-2", on.repository.top);
      lookedLongAgo(on.at);
      // oxlint-disable-next-line no-await-in-loop -- as above
      await looks(on, second, on.at.configPath);
      expect([damaged, board()]).toEqual([damaged, []]);
      // They are back: the session waited for them.
      rmSync(path, { recursive: true, force: true });
      renameSync(`${path}.away`, path);
      lookedLongAgo(on.at);
      // oxlint-disable-next-line no-await-in-loop -- as above
      await looks(on, second, on.at.configPath);
      expect([damaged, board()]).toEqual([damaged, [[REQUEST, "doing"]]]);
    }
  });

  test("settings that go while the session runs: its next event does not make earlier words readable", async () => {
    const on = setup();
    const own = ownPlace(on);
    writeFileSync(
      own.settings,
      `${readFileSync(own.settings, "utf8")}\nsessions:\n  ignore_message_patterns: ["the port"]\n`,
    );
    await looks(on, on.session, own.config);
    on.session.ask(REQUEST);
    await looks(on, on.session, own.config);
    on.session.edit(on.repository);
    rmSync(own.settings);
    lookedLongAgo(on.at);
    await looks(on, on.session, own.config);
    expect([board(), deviceRecords(on.at).length]).toEqual([[], 1]);
  });

  test("a vault that never had a settings file is one without exclusions; one whose file is damaged or came later is not", async () => {
    const on = setup();
    const own = ownPlace(on);
    rmSync(own.settings);
    await looks(on, on.session, own.config);
    on.session.ask(REQUEST);
    on.session.edit(on.repository);
    // A file nobody can read stands there now: what it leaves out is not known.
    mkdirSync(own.settings);
    lookedLongAgo(on.at);
    const second = new Session(on.at, on.clock, "s-2", on.repository.top);
    await looks(on, second, on.at.configPath);
    expect(board()).toEqual([]);
    rmSync(own.settings, { recursive: true });
    lookedLongAgo(on.at);
    await looks(on, second, on.at.configPath);
    expect(board()).toEqual([[REQUEST, "doing"]]);
    expect(auditLines(join(on.at.parent, "state")).join("\n")).toContain("SettingsUnreadableError");
  });

  test("a machine that never had a config file is one without exclusions", async () => {
    const on = setup();
    rmSync(on.at.configPath);
    await work(on);
    await fire(on, "Stop");
    expect(board()).toEqual([[REQUEST, "doing"]]);
  });

  test("with board.capture off", async () => {
    const on = setup();
    await setBoardCapture(on.at, "off");
    await work(on);
    await fire(on, "Stop");
    expect([board(), deviceRecords(on.at)]).toEqual([[], []]);
  });

  test("from the hook that captures an event itself: a host waits for it", async () => {
    const on = setup();
    const options = { env: { OPEN_SECOND_BRAIN_SESSION_CAPTURE_DEFER: "0" } };
    await work(on, options);
    await fire(on, "Stop", {}, options);
    expect([board(), deviceRecords(on.at)]).toEqual([[], []]);
    expect(logLines(on.at)).not.toEqual([]);
  });

  test("from the hook whose worker did not start: a host waits for it as well", async () => {
    const on = setup();
    const options = { preloads: [FAIL_SPAWN] };
    await work(on, options);
    await fire(on, "Stop", {}, options);
    expect([board(), deviceRecords(on.at)]).toEqual([[], []]);
    expect(logLines(on.at)).not.toEqual([]);
  });
});

test("a failed look is one audit line with codes alone, and the event is captured", async () => {
  const on = setup();
  await work(on);
  // Git is not to be found: nothing it is asked gets an answer.
  await fire(on, "Stop", {}, { env: { PATH: join(on.at.parent, "no-programs") } });
  expect(board()).toEqual([]);
  const lines = auditLines(join(on.at.parent, "state")).filter((line) =>
    line.includes("observed_work_failed"),
  );
  expect(lines).toHaveLength(1);
  expect(lines[0]).not.toContain(REQUEST);
  expect(lines[0]).not.toContain(on.repository.top);
});

/** Let the time between two looks at the records of the machine be over. */
function lookedLongAgo(at: CaptureMachine): void {
  const state = join(at.parent, "state");
  for (const name of new Bun.Glob("**/observed-work/*.json").scanSync({ cwd: state })) {
    const path = join(state, name);
    writeFileSync(path, JSON.stringify({ ...JSON.parse(readFileSync(path, "utf8")), looked: 0 }));
  }
}

function auditLines(state: string): string[] {
  const names = new Bun.Glob("**/hook-audit/**/*.jsonl").scanSync({ cwd: state });
  return [...names].flatMap((name) =>
    readFileSync(join(state, name), "utf8").trimEnd().split("\n"),
  );
}
