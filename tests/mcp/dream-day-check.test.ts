/**
 * The dream day check in the MCP server (change `dream-session-trigger`,
 * design D2): at `initialize`, and at the first tool call of a new UTC day
 * (a long-lived server, a host whose plugin never sends `initialize`);
 * one check per day of a server, none on its other calls. The note goes
 * into the instructions of `initialize`, at local reach only. The check
 * itself is spied (`check.ts` is tested on its own); the clock is set.
 */
import { openStoreMigration } from "../../src/core/store-migration/index.ts";
import { testPlace } from "../helpers/dream-place.ts";
import { afterEach, beforeEach, describe, expect, setSystemTime, spyOn, test } from "bun:test";

import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import * as check from "../../src/core/dream/trigger/check.ts";
import * as dueStep from "../../src/core/dream/trigger/due.ts";
import { MissingOperationError } from "../../src/core/paths/index.ts";
import { StaleServerGuard } from "../../src/mcp/stale-server.ts";
import { forgetDreamOwnerCheck } from "../../src/core/dream/trigger/forget.ts";
import {
  emptyDreamTriggerRecord,
  updateDreamTriggerRecord,
  writeDreamTriggerRecord,
} from "../../src/core/dream/trigger/record.ts";
import { TRANSPORT_REACH } from "../../src/core/paths/index.ts";
import { MCPServer, PROTOCOL_VERSION } from "../../src/mcp/index.ts";
import { CONNECTION_CHECK_ENV, CONNECTION_CHECK_ON } from "../../src/core/runtime/index.ts";
import { JSONRPC_VERSION } from "../../src/core/serving/index.ts";
import { makeTriggerFixture, type TriggerFixture } from "../core/brain/dream-trigger/fixture.ts";

let f: TriggerFixture;
let calls: Array<{ notes: boolean | undefined }>;
let spy: ReturnType<typeof spyOn>;
let note: string | undefined;

beforeEach(() => {
  f = makeTriggerFixture();
  calls = [];
  note = undefined;
  spy = spyOn(check, "dreamDayLook").mockImplementation((_config, options) => {
    calls.push({ notes: options.notes });
    return { result: note === undefined ? { started: false } : { started: false, note } };
  });
  setSystemTime(new Date("2026-11-20T09:00:00.000Z"));
});

afterEach(() => {
  setSystemTime();
  spy.mockRestore();
  f.cleanup();
});

let id = 0;

async function initialize(target: MCPServer): Promise<string> {
  id += 1;
  const res = (await target.handleRequest({
    jsonrpc: JSONRPC_VERSION,
    id,
    method: "initialize",
    params: {
      protocolVersion: PROTOCOL_VERSION,
      capabilities: {},
      clientInfo: { name: "t", version: "0" },
    },
  })) as { result: { instructions: string } };
  return res.result.instructions;
}

async function call(target: MCPServer): Promise<void> {
  id += 1;
  await target.handleRequest({
    jsonrpc: JSONRPC_VERSION,
    id,
    method: "tools/call",
    params: { name: "brain_dream_owner", arguments: {} },
  });
}

function server(reach: "local" | "remote" = "local"): MCPServer {
  return new MCPServer(
    { vault: null, configPath: f.configPath },
    { reach: reach === "local" ? TRANSPORT_REACH.local : TRANSPORT_REACH.remote },
  );
}

describe("the dream day check of an MCP server", () => {
  test("one check at initialize, none on the calls of the same day", async () => {
    const s = server();
    await initialize(s);
    await call(s);
    await call(s);
    expect(calls).toEqual([{ notes: true }]);
    // The server hands the check the launcher that starts the worker.
    expect(typeof spy.mock.calls[0]![1].launcher.spawn).toBe("function");
  });

  test("a long-lived server checks again at its first call of a new day", async () => {
    const s = server();
    await initialize(s);
    await call(s);
    setSystemTime(new Date("2026-11-21T00:00:01.000Z"));
    await call(s);
    await call(s);
    expect(calls).toEqual([{ notes: true }, { notes: false }]);
  });

  test("a server that never got initialize checks at its first call", async () => {
    const s = server();
    await call(s);
    await call(s);
    expect(calls).toEqual([{ notes: false }]);
  });

  test("a server started only to see whether it answers looks at no day, whatever it is asked", async () => {
    process.env[CONNECTION_CHECK_ENV] = CONNECTION_CHECK_ON;
    let s: MCPServer;
    try {
      s = server();
    } finally {
      delete process.env[CONNECTION_CHECK_ENV];
    }
    await initialize(s);
    await call(s);
    expect(calls).toEqual([]);
  });

  test("the check is given the config the server read at its start", async () => {
    const s = server();
    await initialize(s);
    expect(spy.mock.calls[0]![0]).toMatchObject({ path: f.configPath, exists: true });
  });

  test("a config that could not be read at the start is read again at the next check", async () => {
    // A folder where the config file belongs: the read at the start fails.
    const broken = join(f.tmp, "broken.yaml");
    mkdirSync(broken);
    const s = new MCPServer({ vault: null, configPath: broken }, { reach: TRANSPORT_REACH.local });
    await initialize(s);
    expect(spy.mock.calls[0]![0]).toBeNull();
    // Repaired: the next day's check reads it.
    rmSync(broken, { recursive: true });
    writeFileSync(broken, "agent_name: claude\n");
    setSystemTime(new Date("2026-11-21T00:00:01.000Z"));
    await call(s);
    expect(spy.mock.calls[1]![0]).toMatchObject({ path: broken, exists: true });
  });

  test("a verb on this machine that clears the owner check makes the next call look again", async () => {
    writeDreamTriggerRecord(f.recordPath, {
      ...emptyDreamTriggerRecord(f.storeRoot),
      owner: { device: "dev-b", agent: "codex", revision: null, mine: false },
      owner_checked_day: "2026-11-20",
    });
    const s = server();
    await initialize(s);
    await call(s);
    // A write that keeps today's owner check changes nothing.
    updateDreamTriggerRecord(f.recordPath, f.storeRoot, (r) => ({ ...r, failures: 1 }));
    await call(s);
    expect(calls).toEqual([{ notes: true }]);
    // This machine took the role: the owner check is cleared (`forget.ts`).
    forgetDreamOwnerCheck(testPlace(f.configPath));
    await call(s);
    await call(s);
    expect(calls).toEqual([{ notes: true }, { notes: false }]);
  });

  test("the note goes into the instructions at local reach only", async () => {
    note =
      "Dream is owned by dev-b (codex) and last covered 2026-11-15. To run it here: o2b dream owner --here";
    const local = await initialize(server("local"));
    expect(local.endsWith(`\n\n${note}`)).toBe(true);
    const remote = await initialize(server("remote"));
    expect(remote).not.toContain(note);
    expect(calls).toEqual([{ notes: true }, { notes: false }]);
  });
});

/** What the due step of a server did: its calls, and what each answers. */
describe("a day that is due", () => {
  let due: ReturnType<typeof spyOn>;
  let written: ReturnType<typeof spyOn>;
  let answer: () => { started: boolean; note?: string };

  beforeEach(() => {
    spy.mockImplementation(((_config: unknown, options: { notes?: boolean }) => {
      calls.push({ notes: options.notes });
      return { due: { marker: "input" } };
    }) as unknown as typeof check.dreamDayLook);
    answer = () => ({ started: true });
    due = spyOn(dueStep, "runDueDreamDay").mockImplementation(() => answer());
    written = spyOn(process.stderr, "write").mockImplementation(() => true);
  });

  afterEach(() => {
    due.mockRestore();
    written.mockRestore();
  });

  const said = (): string => written.mock.calls.map((c: unknown[]) => String(c[0])).join("");

  test("the due step runs once with the input of the look", async () => {
    const s = server();
    await initialize(s);
    await call(s);
    expect(due.mock.calls).toEqual([[{ marker: "input" }, await openStoreMigration().workerLog()]]);
    expect(said()).toBe("");
  });

  test("calls in parallel look once and start one worker", async () => {
    const s = server();
    await Promise.all([call(s), initialize(s), call(s)]);
    expect(calls).toHaveLength(1);
    expect(due.mock.calls).toHaveLength(1);
  });

  test("the note of the due step goes into the instructions", async () => {
    answer = () => ({ started: false, note: "the note of the due step" });
    expect(await initialize(server())).toContain("the note of the due step");
  });

  test("the record the due step writes does not make the next call look again", async () => {
    answer = () => {
      writeDreamTriggerRecord(f.recordPath, {
        ...emptyDreamTriggerRecord(f.storeRoot),
        owner_checked_day: "2026-11-20",
      });
      return { started: true };
    };
    const s = server();
    await call(s);
    await call(s);
    expect(calls).toHaveLength(1);
  });

  test("an operation the due step lacks is named, the request answered, and the next call looks again", async () => {
    answer = () => {
      throw new MissingOperationError("runDueDreamDay requires spawn");
    };
    const s = server();
    expect(await initialize(s)).not.toBe("");
    expect(said()).toContain("spawn");
    answer = () => ({ started: true });
    await call(s);
    await call(s);
    expect(calls).toHaveLength(2);
    expect(due.mock.calls).toHaveLength(2);
  });

  test("an operation the look lacks is named and the next call looks again", async () => {
    spy.mockImplementationOnce(() => {
      throw new MissingOperationError("dreamDayLook requires processAlive");
    });
    const s = server();
    expect(await initialize(s)).not.toBe("");
    expect(said()).toContain("processAlive");
    await call(s);
    expect(due.mock.calls).toHaveLength(1);
  });

  test("a stale server looks at nothing and leaves the day unmarked", async () => {
    // `initialize` asks as a read, the tool of `call` as a write.
    const stale = (["reason", "reasonForRead"] as const).map((look) =>
      spyOn(StaleServerGuard.prototype, look).mockReturnValue("outdated"),
    );
    const s = server();
    try {
      await initialize(s);
      await call(s);
      expect(calls).toEqual([]);
    } finally {
      for (const look of stale) look.mockRestore();
    }
    await call(s);
    expect(calls).toHaveLength(1);
    expect(due.mock.calls).toHaveLength(1);
  });
});
