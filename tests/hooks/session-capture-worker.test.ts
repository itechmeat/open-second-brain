/**
 * What the worker of the capture outbox does with the time it has and with
 * what goes wrong, on the real hooks: the look at the board comes last, a
 * child ends in the time its worker gives it, and settings that cannot be
 * read decide nothing.
 */
import { afterEach, describe, expect, setDefaultTimeout, test } from "bun:test";
import {
  appendFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";

import { cards } from "../core/board/fixtures/capture.ts";
import { Clock, Repository, Session } from "../core/board/fixtures/observed-session.ts";
import { signals } from "../core/brain/fixtures/event-capture.ts";
import { parkedIn, waitingIn } from "../core/delivery/fixtures/outbox.ts";
import { CLI_SPAWN_BUDGET_MS } from "../helpers/cli-timeout.ts";
import { FAKE_VENDOR_KEY } from "../helpers/fake-credentials.ts";
import { IS_WINDOWS } from "../helpers/platform.ts";
import {
  CAPTURE_HOOK,
  type CaptureMachine,
  holdWorkerLock,
  makeCaptureMachine,
  processesEnded,
  runHook,
  seenByHost,
  SILENT,
} from "./fixtures/capture-machine.ts";

// Tests here spawn processes; see tests/helpers/cli-timeout.ts.
setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

const FIXTURES = join(import.meta.dir, "fixtures");
const HOOKS = dirname(CAPTURE_HOOK);
const WORKER = { args: ["--worker"] };

const machines: CaptureMachine[] = [];
function machine(brain: "store" | "vault" = "store"): CaptureMachine {
  const made = makeCaptureMachine(brain);
  machines.push(made);
  return made;
}
afterEach(async () => {
  for (const made of machines.splice(0).toReversed()) {
    // oxlint-disable-next-line no-await-in-loop -- one machine at a time
    await processesEnded(made.env);
    made.cleanup();
  }
});

const prompt = (text: string): Record<string, unknown> => ({
  hook_event_name: "UserPromptSubmit",
  session_id: "s1",
  prompt: text,
});
const MARKER = "@o2b feedback positive topic=tabs principle=tabs";

/** Leave one event in the outbox, as the hook does while a worker runs. */
async function leave(
  at: CaptureMachine,
  payload: Record<string, unknown>,
  env: Record<string, string> = {},
  cwd = join(at.parent, "work"),
): Promise<void> {
  const release = holdWorkerLock(at);
  expect(seenByHost(await runHook(at, payload, { env, cwd }))).toEqual(SILENT);
  release();
}

/** The one entry that waits, as it lies on the disk. */
function entryIn(at: CaptureMachine): Record<string, unknown> {
  const [name] = waitingIn(at.outbox);
  return JSON.parse(readFileSync(join(at.outbox, name!), "utf8")) as Record<string, unknown>;
}

/** Put a folder in the place of the configuration: not to be read, on every system. */
function hideConfig(at: CaptureMachine): () => void {
  const config = readFileSync(at.configPath, "utf8");
  rmSync(at.configPath);
  mkdirSync(at.configPath);
  return () => {
    rmSync(at.configPath, { recursive: true });
    writeFileSync(at.configPath, config);
  };
}

/** Every line of the hook audits below `root`, parsed. */
const audited = (root: string): Array<{ action: string; details: Record<string, unknown> }> =>
  [...new Bun.Glob("**/hook-audit/**/*.jsonl").scanSync({ cwd: root, dot: true })].flatMap((name) =>
    readFileSync(join(root, name), "utf8")
      .trimEnd()
      .split("\n")
      .map((line) => JSON.parse(line)),
  );

describe("the look at the work of a session", () => {
  // The stand-in for git is a shell script.
  for (const [whose, other] of [
    ["the worker's own settings", {}],
    ["other settings", { VAULT_AGENT_NAME: "another-agent" }],
  ] as const) {
    test.skipIf(IS_WINDOWS)(
      `begins when an end of ${whose} is captured, its parts have run and it has left the outbox`,
      async () => {
        const at = machine();
        const clock = new Clock(Math.floor(Date.now() / 1000 - 40) * 1000);
        const repository = new Repository(at, clock);
        const session = new Session(at, clock, "s1", repository.top);
        session.ask("fix the port in the settings");
        const event = { session_id: "s1", transcript_path: session.transcript, cwd: session.cwd };
        await runHook(at, { ...event, hook_event_name: "UserPromptSubmit" });
        await processesEnded(at.env);
        session.edit(repository);
        const programs = join(at.parent, "programs");
        const seen = join(at.parent, "seen-by-git");
        mkdirSync(programs);
        writeFileSync(
          join(programs, "git"),
          `#!/bin/sh\necho "$(ls "${at.outbox}" | grep -c json)" >> "${seen}"\nexec "${Bun.which("git")}" "$@"\n`,
          { mode: 0o755 },
        );
        const path = { PATH: `${programs}:${process.env["PATH"] ?? ""}` };
        // Without a folder in the payload the capture asks git nothing: only the look does.
        const end = {
          hook_event_name: "SessionEnd",
          session_id: "s1",
          transcript_path: session.transcript,
        };
        const cwd = repository.top;
        await leave(at, end, { ...path, ...other }, cwd);
        expect(seenByHost(await runHook(at, null, { ...WORKER, env: path, cwd }))).toEqual(SILENT);
        expect(cards()).toHaveLength(1);
        const waiting = readFileSync(seen, "utf8").trimEnd().split("\n");
        expect(new Set(waiting)).toEqual(new Set(["0"]));
      },
    );
  }
});

describe("the child for an entry of other settings", () => {
  test("ends in the time its worker gives it, with the part of an end it runs", async () => {
    const at = machine();
    await leave(at, { hook_event_name: "SessionEnd", session_id: "s1" });
    const [name] = waitingIn(at.outbox);
    const claimed = name!.replace(".json", "-a1.json");
    renameSync(join(at.outbox, name!), join(at.outbox, claimed));
    const child = await runHook(at, null, {
      args: ["--entry", at.outbox, claimed, String(Date.now() + 5_000)],
      preloads: [join(FIXTURES, "end-part-preload.ts")],
      env: { END_PARTS: "hang" },
    });
    // The part is ended a second early, so its failure is still an answer.
    expect(JSON.parse(child.stdout)).toEqual({ failure: "SessionEndPartFailed" });
    expect(child.exit).toBe(0);
    expect(waitingIn(at.outbox)).toEqual([claimed]);
    await processesEnded(at.env);
  });

  test("the code of its failure is the reason in the note of the event that is set aside", async () => {
    const at = machine();
    await leave(at, prompt("fix the port"), { VAULT_AGENT_NAME: "another-agent" });
    const failing = {
      ...WORKER,
      preloads: [join(FIXTURES, "child-failure-preload.ts")],
      env: { CHILD_FAILURE: "ERR_MODULE_NOT_FOUND" },
    };
    // oxlint-disable-next-line no-await-in-loop -- one worker after the other
    for (let run = 0; run < 3; run++) await runHook(at, null, failing);
    const note = parkedIn(at.outbox).find((name) => name.endsWith(".note"));
    expect(JSON.parse(readFileSync(join(at.outbox, "parked", note!), "utf8"))).toMatchObject({
      error: "ERR_MODULE_NOT_FOUND",
    });
  });
});

describe("settings that cannot be read", () => {
  test("a part of an end that finds them so is refused, and not done", async () => {
    const at = machine();
    hideConfig(at);
    const end = { hook_event_name: "SessionEnd", session_id: "s1", cwd: join(at.parent, "work") };
    const env = { OPEN_SECOND_BRAIN_GAP_LOOP_ENABLED: "true" };
    for (const part of ["pulse-session-end.ts", "gap-promote.ts"]) {
      const hook = join(HOOKS, part);
      // oxlint-disable-next-line no-await-in-loop -- one process after the other
      const asPart = await runHook(at, end, { hook, args: ["--end-part"], env });
      expect([part, asPart.exit]).toEqual([part, 75]);
      // oxlint-disable-next-line no-await-in-loop -- one process after the other
      const forHost = await runHook(at, end, { hook, env });
      expect([part, forHost.exit]).toEqual([part, 0]);
    }
  });

  test("such a part is refused also with the vault in a variable", async () => {
    const at = machine("vault");
    hideConfig(at);
    const end = { hook_event_name: "SessionEnd", session_id: "s1", cwd: join(at.parent, "work") };
    const hook = join(HOOKS, "pulse-session-end.ts");
    const part = { hook, args: ["--end-part"], env: { VAULT_DIR: at.vault } };
    expect((await runHook(at, end, part)).exit).toBe(75);
  });

  test("a message they may exclude counts as excluded, also with the vault in a variable", async () => {
    const at = machine("vault");
    hideConfig(at);
    await leave(at, prompt(`${FAKE_VENDOR_KEY}\n${MARKER}`), { VAULT_DIR: at.vault });
    expect(entryIn(at)["suppressed"]).toBe(true);
  });

  test("the event waits for them, also with the vault in a variable", async () => {
    const at = machine("vault");
    appendFileSync(at.configPath, 'sessions_ignore_message_patterns: "feedback"\n');
    const vault = { VAULT_DIR: at.vault };
    await leave(at, prompt(MARKER), vault);
    const shown = hideConfig(at);
    await runHook(at, null, { ...WORKER, env: vault });
    expect([waitingIn(at.outbox).length, signals(at)]).toEqual([1, []]);
    shown();
    await runHook(at, null, { ...WORKER, env: vault });
    expect([waitingIn(at.outbox).length, signals(at)]).toEqual([0, []]);
  });
});

describe("a brain that cannot be found", () => {
  /** A machine whose brain is the store, with no vault, and the file that says which store it is. */
  function storeOnly(): { at: CaptureMachine; identities: string[] } {
    const at = machine();
    writeFileSync(at.configPath, "");
    const identities = ["shared", "private"].map((name) => join(at.storeRoot, name, "store.json"));
    return { at, identities };
  }

  test("an event waits for a store that lost its identity, and no attempt is spent", async () => {
    const { at, identities } = storeOnly();
    await leave(at, prompt(MARKER));
    const waiting = waitingIn(at.outbox);
    // One run in which the store is there, so this machine knows what it holds.
    await runHook(at, { ...prompt("fix the port"), session_id: "s2" });
    await processesEnded(at.env);
    expect(waitingIn(at.outbox)).toEqual([]);
    await leave(at, { ...prompt(MARKER.replaceAll("tabs", "ports")), session_id: "s3" });
    const again = waitingIn(at.outbox);
    expect([waiting.length, again.length]).toEqual([1, 1]);
    const away = join(at.parent, "store.json");
    renameSync(identities[0]!, away);
    // oxlint-disable-next-line no-await-in-loop -- one worker after the other
    for (let run = 0; run < 4; run++) await runHook(at, null, WORKER);
    expect(waitingIn(at.outbox)).toEqual(again);
    renameSync(away, identities[0]!);
    await runHook(at, null, WORKER);
    expect(waitingIn(at.outbox)).toEqual([]);
    expect(signals(at)).toHaveLength(2);
  });

  test("an event of a store that is damaged is set aside with the reason, never dropped", async () => {
    const { at, identities } = storeOnly();
    await leave(at, prompt(MARKER));
    for (const identity of identities) writeFileSync(identity, "{");
    await runHook(at, null, WORKER);
    expect(waitingIn(at.outbox)).toHaveLength(1);
    // oxlint-disable-next-line no-await-in-loop -- one worker after the other
    for (let run = 0; run < 2; run++) await runHook(at, null, WORKER);
    expect(waitingIn(at.outbox)).toEqual([]);
    const note = parkedIn(at.outbox).find((name) => name.endsWith(".note"));
    expect(JSON.parse(readFileSync(join(at.outbox, "parked", note!), "utf8"))).toMatchObject({
      error: "StoreIdentityError",
    });
  });

  // Windows removes no folder a process works in.
  test.skipIf(IS_WINDOWS)(
    "a worker whose folder is gone before it starts captures into the vault of the machine",
    async () => {
      const at = machine("vault");
      const home = at.env["HOME"]!;
      await leave(at, prompt(MARKER), {}, home);
      const folder = join(at.parent, "work", "gone");
      mkdirSync(folder);
      await runHook(at, null, { ...WORKER, ...goneFolder(folder, "early") });
      expect([existsSync(folder), waitingIn(at.outbox)]).toEqual([false, []]);
      expect(signals(at)).toEqual(["tabs tabs active"]);
    },
  );
});

/** What starts a process in `folder` and removes that folder under it. */
const goneFolder = (folder: string, when: "early" | "late") => ({
  cwd: folder,
  preloads: [join(FIXTURES, "gone-folder-preload.ts")],
  env: { GONE_FOLDER: when, GONE_FOLDER_PATH: folder },
});

describe("a folder that is gone before its event is captured", () => {
  /** The folder `name` below the work folder, linked to a vault beside the machine's own. */
  function linked(at: CaptureMachine, name: string): { folder: string; vault: string } {
    const folder = join(at.parent, "work", name);
    const vault = join(at.parent, `vault-of-${name}`);
    cpSync(at.vault, vault, { recursive: true });
    mkdirSync(folder);
    writeFileSync(join(folder, ".o2b-vault.json"), JSON.stringify({ vault }));
    writeFileSync(
      join(dirname(at.configPath), "projects.json"),
      JSON.stringify({ projects: { [folder]: { vault } } }),
    );
    return { folder, vault };
  }

  test("goes to the vault its folder was linked to, under the project of the folder", async () => {
    const at = machine("vault");
    const { folder, vault } = linked(at, "alpha");
    await leave(at, { ...prompt(MARKER), cwd: folder }, {}, folder);
    rmSync(folder, { recursive: true });
    await runHook(at, null, WORKER);
    expect(waitingIn(at.outbox)).toEqual([]);
    expect([signals(at), signals({ ...at, vault })]).toEqual([[], ["tabs tabs active"]]);
    const inbox = join(vault, "Brain", "inbox");
    const [signal] = readdirSync(inbox).filter((name) => name.startsWith("sig-"));
    expect(readFileSync(join(inbox, signal!), "utf8")).toMatch(/^project: *"?alpha"?$/m);
  });

  test("is set aside with its reason when that vault is gone as well", async () => {
    const at = machine("vault");
    const { folder, vault } = linked(at, "alpha");
    await leave(at, { ...prompt(MARKER), cwd: folder }, {}, folder);
    rmSync(folder, { recursive: true });
    rmSync(vault, { recursive: true });
    // oxlint-disable-next-line no-await-in-loop -- one worker after the other
    for (let run = 0; run < 3; run++) await runHook(at, null, WORKER);
    expect([waitingIn(at.outbox), signals(at)]).toEqual([[], []]);
    const note = parkedIn(at.outbox).find((name) => name.endsWith(".note"));
    expect(JSON.parse(readFileSync(join(at.outbox, "parked", note!), "utf8"))).toMatchObject({
      error: "RecordedVaultGone",
    });
    expect(existsSync(vault)).toBe(false);
  });

  test.skipIf(IS_WINDOWS)("the parts of an end run also when its worker stood in it", async () => {
    const at = machine("vault");
    const folder = join(at.parent, "work", "alpha");
    mkdirSync(folder);
    await leave(at, { hook_event_name: "SessionEnd", session_id: "s1", cwd: folder }, {}, folder);
    await runHook(at, null, { ...WORKER, ...goneFolder(folder, "late") });
    expect([existsSync(folder), waitingIn(at.outbox)]).toEqual([false, []]);
  });

  test("an event that names no folder is given no project, as in the hook itself", async () => {
    const at = machine("vault");
    const { folder, vault } = linked(at, "alpha");
    await leave(at, { ...prompt(MARKER), cwd: " " }, {}, folder);
    await runHook(at, null, WORKER);
    const inbox = join(vault, "Brain", "inbox");
    const [signal] = readdirSync(inbox).filter((name) => name.startsWith("sig-"));
    expect(readFileSync(join(inbox, signal!), "utf8")).not.toMatch(/^project:/m);
  });

  test("the vault its worker found at the start holds when the link goes meanwhile", async () => {
    const at = machine("vault");
    const { folder, vault } = linked(at, "alpha");
    await leave(at, { ...prompt(MARKER), cwd: folder }, {}, folder);
    const link = join(folder, ".o2b-vault.json");
    const unlinking = {
      cwd: folder,
      preloads: [join(FIXTURES, "remove-at-claim-preload.ts")],
      env: { REMOVE_AT_CLAIM: link },
    };
    await runHook(at, null, { ...WORKER, ...unlinking });
    expect([existsSync(link), waitingIn(at.outbox)]).toEqual([false, []]);
    expect([signals(at), signals({ ...at, vault })]).toEqual([[], ["tabs tabs active"]]);
  });

  test("a link that is removed after the event still says where it goes", async () => {
    const at = machine("vault");
    const { folder, vault } = linked(at, "alpha");
    await leave(at, { ...prompt(MARKER), cwd: folder }, {}, folder);
    rmSync(join(folder, ".o2b-vault.json"));
    await runHook(at, null, { ...WORKER, cwd: folder });
    expect([signals(at), signals({ ...at, vault })]).toEqual([[], ["tabs tabs active"]]);
  });
});

describe("a hook that captures by itself", () => {
  const INLINE = { OPEN_SECOND_BRAIN_SESSION_CAPTURE_DEFER: "0" };

  test("names both failures, the one of the capture and the one of a part of the end", async () => {
    const at = machine("vault");
    mkdirSync(join(at.vault, "Brain"), { recursive: true });
    rmSync(join(at.vault, "Brain", "log"), { recursive: true, force: true });
    writeFileSync(join(at.vault, "Brain", "log"), "a file is in the way");
    const end = { hook_event_name: "SessionEnd", session_id: "s1" };
    const failing = {
      preloads: [join(FIXTURES, "end-part-preload.ts")],
      env: { ...INLINE, END_PARTS: "fail" },
    };
    expect(seenByHost(await runHook(at, end, failing))).toEqual(SILENT);
    const lines = audited(at.parent).map(({ action, details }) => [action, details["error"]]);
    expect(lines).toEqual([
      ["session_end_part_failed", "SessionEndPartFailed"],
      ["capture_failed", expect.not.stringContaining("Part")],
    ]);
  });

  test("runs the parts of an end whose name has white space around it, as the worker does", async () => {
    const at = machine("vault");
    const end = { hook_event_name: " SessionEnd ", session_id: "s1" };
    const spawns = join(at.parent, "spawns");
    await runHook(at, end, {
      preloads: [join(FIXTURES, "record-spawns-preload.ts")],
      env: { ...INLINE, RECORD_SPAWNS_TO: spawns },
    });
    expect(readFileSync(spawns, "utf8")).toContain("pulse-session-end.ts");
  });

  test("prints nothing and exits 0 when not even its audit line can be written", async () => {
    const at = machine();
    const preloads = ["fail-spawn-preload.ts", "no-audit-preload.ts"].map((name) =>
      join(FIXTURES, name),
    );
    expect(seenByHost(await runHook(at, prompt("fix the port"), { preloads }))).toEqual(SILENT);
    expect(readdirSync(at.outbox).filter((name) => name.endsWith(".json"))).toHaveLength(1);
  });
});
