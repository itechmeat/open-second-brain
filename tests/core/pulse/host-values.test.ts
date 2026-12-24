/**
 * The board takes every value of its host from the caller (change
 * pulse-board-door, design Decision 2, row G6; spec `pulse-board-module`
 * "Host values come from the caller"). The withheld account names are in
 * `outdated-server-list.test.ts`.
 *
 * The store root and the state folder stay as they are: the store engine
 * reads them, not the board.
 */
import { afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, realpathSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { pulseDispatcherHost } from "../../../src/core/runtime/pulse-command.ts";
import { PULSE_CHILD_ROLE, SESSION_ROLE_ENV } from "../../../src/core/pulse/constants.ts";
import type { PulseDispatcherHost } from "../../../src/core/pulse/dispatcher-host.ts";
import {
  pulseRead,
  pulseSessionEnd,
  pulseWrite,
  type PulseCaller,
} from "../../../src/core/pulse/handler.ts";
import { pulseProjectOf } from "../../../src/core/pulse/identity.ts";
import { movePulseItem } from "../../../src/core/pulse/move.ts";
import { pulseSessionBlock } from "../../../src/core/pulse/session-block.ts";
import { runPulseDispatcher } from "../../../src/core/pulse/trigger-run.ts";
import { readStreamRecords } from "../../../src/core/store/read/stream-read.ts";
import { openStore } from "../../../src/core/store/store-open.ts";
import type { StoreHandle } from "../../../src/core/store/store-handle.ts";
import { treeSnapshot } from "../../helpers/vault-digest.ts";
import { makeStoreEnv, type StoreEnv } from "../store/fixtures/store-env.ts";
import { withChangeText } from "./fixtures/change-text.ts";
import { boardFiles, viewWith } from "./fixtures/host-record.ts";
import { repoProject } from "./fixtures/project.ts";

const leave: Array<() => void> = [];
afterEach(() => {
  for (const restore of leave.splice(0).toReversed()) restore();
});

interface Host {
  readonly env: StoreEnv;
  readonly store: StoreHandle;
  /** A repository at the home folder the caller names, and one beside it. */
  readonly home: string;
  readonly work: string;
  readonly view: ReturnType<typeof viewWith>;
}

/** A machine whose caller passes a home folder, an environment and names of its own. */
function machine(): Host {
  const env = makeStoreEnv("o2b-pulse-host-");
  leave.push(() => env.cleanup());
  const root = realpathSync(env.parent);
  const home = join(root, "given-home");
  const work = join(root, "sample-notes-box");
  for (const dir of [home, work]) mkdirSync(join(dir, ".git"), { recursive: true });
  const view = viewWith({
    env: () => ({}),
    homeDir: () => home,
    tempRoots: () => [],
    agentName: () => "given-agent",
    deviceId: () => "dev-a",
  });
  return { env, store: openStore({ root: env.storeRoot, device: "dev-a" }), home, work, view };
}

const caller: PulseCaller = {
  project: repoProject("sample-notes-box"),
  agent: "agent-one",
  session: "host-session",
  authority: "agent",
};

/** What the board answers and appends for a fixed run of calls, without identifiers and times. */
function outcomes(m: Host): unknown {
  const call = { view: m.view, caller, configPath: m.env.configPath };
  const raised = pulseWrite(
    call,
    withChangeText({ changes: [{ action: "raise", kind: "notice", summary: "One notice" }] }),
  );
  if (raised.status !== "ok") throw new Error(JSON.stringify(raised));
  const token = raised.results[0]!.token!;
  pulseWrite(call, withChangeText({ lines: { now: "working" } }));
  movePulseItem(m.store, token, "outside", { ...call, agent: "owner" });
  const block = pulseSessionBlock({
    vault: null,
    workspaceDir: m.work,
    configPath: m.env.configPath,
    view: m.view,
    webAddress: () => null,
  });
  pulseSessionEnd(call);
  const read = pulseRead(call, { scope: "all" });
  return {
    token,
    block,
    groups: "groups" in read ? read.groups.map((g) => [g.project, g.project_name]) : read,
    projects: [m.home, m.work].map((dir) => pulseProjectOf(dir, null, m.view.host)),
    records: readStreamRecords(m.env.storeRoot, "shared", { stream: "pulse" }).records.map((r) => [
      r.kind,
      r.agent,
      r.device,
    ]),
    files: Object.keys(boardFiles(m.store)).toSorted(),
  };
}

/** Point the environment of this process at a decoy folder; the folder. */
function enterDecoy(m: Host): string {
  const decoy = join(realpathSync(m.env.parent), "decoy");
  mkdirSync(join(decoy, ".git"), { recursive: true });
  const config = join(decoy, "config.yaml");
  writeFileSync(config, "agent_name: decoy-agent\ndevice_id: decoy\npulse_command: decoy\n");
  const values: Record<string, string> = {
    HOME: decoy,
    USERPROFILE: decoy,
    USER: "decoy",
    LOGNAME: "decoy",
    USERNAME: "decoy",
    OPEN_SECOND_BRAIN_CONFIG: config,
    VAULT_AGENT_NAME: "decoy-agent",
    O2B_DEVICE_ID: "decoy",
    // The working repository is a temp root of the process alone.
    TMPDIR: m.work,
    TEMP: m.work,
    TMP: m.work,
    [SESSION_ROLE_ENV]: PULSE_CHILD_ROLE,
  };
  for (const [name, value] of Object.entries(values)) {
    const saved = process.env[name];
    process.env[name] = value;
    leave.push(() => {
      if (saved === undefined) delete process.env[name];
      else process.env[name] = saved;
    });
  }
  return decoy;
}

describe("the values of the host", () => {
  test("a decoy environment, home folder, configuration and role change no outcome", () => {
    const expected = outcomes(machine());
    const m = machine();
    const decoy = enterDecoy(m);
    const before = treeSnapshot(decoy, { mtime: true });
    expect(outcomes(m)).toEqual(expected);
    expect(treeSnapshot(decoy, { mtime: true })).toEqual(before);
    expect(pulseProjectOf(m.work, null, m.view.host)).toMatchObject({ name: "sample-notes-box" });
    const roots = { ...m.view.host, tempRoots: () => [m.work] };
    expect(pulseProjectOf(m.work, null, roots)).toBe("outside");
    // The same folder is the home folder or a project by what the caller names, not by the process.
    expect(pulseProjectOf(decoy, null, m.view.host)).toMatchObject({ name: "decoy" });
  });

  test("the role of a child session is the one of the environment the caller passes", () => {
    const m = machine();
    const child = {
      ...m.view,
      host: { ...m.view.host, env: () => ({ [SESSION_ROLE_ENV]: "child" }) },
    };
    const answer = pulseWrite(
      { view: child, caller, configPath: m.env.configPath },
      withChangeText({ changes: [{ action: "raise", kind: "notice", summary: "Refused" }] }),
    );
    expect(answer).toMatchObject({ status: "refused", reason: "child-session" });
  });
});

describe("the dispatcher of the change command", () => {
  test("registers its stop handler through its host alone, and removes it with the host's remover", async () => {
    const m = machine();
    const signals = ["SIGTERM", "SIGINT"] as const;
    const own = () => signals.map((signal) => process.listeners(signal));
    pulseWrite(
      { view: m.view, caller, configPath: m.env.configPath },
      withChangeText({ changes: [{ action: "raise", kind: "notice", summary: "The baseline" }] }),
    );
    pulseWrite(
      { view: m.view, caller, configPath: m.env.configPath },
      withChangeText({ changes: [{ action: "raise", kind: "notice", summary: "Queued" }] }),
    );
    const before = own();
    const seen: string[] = [];
    const host: PulseDispatcherHost = {
      ...pulseDispatcherHost(),
      onStop: (handler) => {
        seen.push(`added ${typeof handler}`);
        return () => void seen.push("removed");
      },
      runCommand: async (request) => {
        seen.push(request.input.includes("Queued") ? "ran" : "ran without the change");
        expect(own()).toEqual(before);
        return {
          status: 0,
          signal: null,
          timedOut: false,
          error: null,
          truncated: false,
          stdout: "",
          stderr: "",
          stopFailure: null,
        };
      },
    };
    const code = await runPulseDispatcher(m.store, {
      now: Date.now,
      configPath: m.env.configPath,
      host,
      settings: m.view.host,
    });
    expect(code).toBe(0);
    expect(seen).toEqual(["added function", "ran", "removed"]);
    expect(own()).toEqual(before);
  });
});
