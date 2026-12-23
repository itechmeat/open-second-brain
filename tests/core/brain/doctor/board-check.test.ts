/**
 * The board's doctor check (task-board WP10 10.4; design D6.9, L4.6; spec
 * board-capture "Capture health is shown"): `board-capture-silent`, advice in
 * the uncertain stream, exactly once in every pass that runs the store-side
 * checks (a vault with its tree, a store-only vault without `Brain/`, no
 * vault, the archived tree), never from a read that is not whole, and
 * nothing below local reach, where `boardCheck` returns before it reads
 * anything (a spy shows `captureHealth` was not called). Each test opens one
 * store environment of its own.
 */
import { OWN_STORE } from "../../../helpers/own-store.ts";
import { doctorRulePolicy as testRulePolicy } from "../../../helpers/doctor-policy.ts";
import { defaultConfigPath } from "../../../../src/core/config.ts";
import {
  afterEach,
  describe,
  expect,
  setDefaultTimeout,
  setSystemTime,
  spyOn,
  test,
} from "bun:test";
import { chmodSync, readdirSync } from "node:fs";
import { join } from "node:path";

import * as health from "../../../../src/core/board/capture-health.ts";
import { BOARD_STREAM } from "../../../../src/core/board/constants.ts";
import { runDoctor } from "../../../../src/core/brain/doctor/run.ts";
import { BOARD_CAPTURE_SILENT_CODE } from "../../../../src/core/brain/doctor/board-check.ts";
import { DIAGNOSTIC_SIGNALS } from "../../../../src/core/brain/policy/signals/registry.ts";
import { TRANSPORT_REACH } from "../../../../src/core/graph/transport-reach.ts";
import { appendRecord } from "../../../../src/core/store/appender.ts";
import { openStore } from "../../../../src/core/store/store-open.ts";
import { runMigration } from "../../store-migration/fixtures/migrate.ts";
import { MCPServer, PROTOCOL_VERSION } from "../../../../src/mcp/index.ts";
import { JSONRPC_VERSION } from "../../../../src/core/serving/index.ts";
import { CLI_SPAWN_BUDGET_MS } from "../../../helpers/cli-timeout.ts";
import { CHMOD_CANNOT_DENY } from "../../../helpers/platform.ts";
import { DAY } from "../../board/fixtures/actions.ts";
import { agentCapture, capture, captured } from "../../board/fixtures/capture.ts";
import { MARKER, seedSessions } from "../../board/fixtures/capture-health.ts";
import { makeFleet, type Fleet } from "../../store-migration/fixtures/fleet.ts";
import { makeStoreEnv, type StoreEnv } from "../../store/fixtures/store-env.ts";
import { resolveMarkdownNeutralizeModeForProcess } from "../../../../src/core/runtime/markdown-neutralize-mode.ts";
import { restrictToOwner } from "../../../../src/core/runtime/owner-acl.ts";
import { processDirsEnv } from "../../../../src/core/runtime/platform-dirs.ts";
import { attestationIndexStamp } from "../../../helpers/host-inputs.ts";
import { diagnosticHost } from "../../../helpers/diagnostic-host.ts";
import { searchOperations } from "../../../helpers/search-ports.ts";

// The archived-tree case runs a migration and a doctor pass.
setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

let env: StoreEnv | undefined;
let fleet: Fleet | undefined;
let locked: string[] = [];
afterEach(() => {
  setSystemTime();
  for (const path of locked) chmodSync(path, 0o644);
  locked = [];
  env?.cleanup();
  env = undefined;
  fleet?.cleanup();
  fleet = undefined;
});

/** A capture `ago` ms before now, its title carrying the marker. */
function captureAgo(ago: number): string {
  const at = Date.now() - ago;
  setSystemTime(new Date(at));
  const answer = capture(null, [captured("next-step", `${MARKER} ship the beta`)], agentCapture());
  setSystemTime();
  expect(answer.results.map((r) => r.result)).toEqual(["created"]);
  return new Date(at).toISOString().slice(0, 10);
}

/** Every finding of `code` in every stream of a doctor result. */
function findings(result: ReturnType<typeof runDoctor>, code = BOARD_CAPTURE_SILENT_CODE) {
  return [...result.warnings, ...result.errors, ...(result.uncertain ?? [])].filter(
    (f) => f.code === code,
  );
}

/**
 * The silent case: two sessions this week and, with `captured`, a capture
 * twenty days ago (`withCapture`: a capture is stamped by this device's
 * clock, so it comes before any record of today); else nothing ever captured.
 */
function silent(vault: string | null, e: { vault: string }, withCapture = true): string | null {
  const last = withCapture ? captureAgo(20 * DAY) : null;
  seedSessions(
    e,
    [
      { id: "s-1", hooks: vault !== null, ago: 2 * DAY },
      { id: "s-2", hooks: false, ago: DAY, host: "hermes" },
    ],
    vault,
  );
  return last;
}

function switched(root: string): void {
  appendRecord(openStore({ root, device: "dev-a" }), {
    partition: "shared",
    stream: "settings",
    kind: "device-switched",
    agent: "test",
    body: { authority: "human", device: "dev-a" },
  });
}

describe("board-capture-silent (WP10 10.4)", () => {
  test("the registry names it with the next command", () => {
    expect(DIAGNOSTIC_SIGNALS.get(BOARD_CAPTURE_SILENT_CODE)?.nextCommand).toBe(
      "o2b brain board show",
    );
  });

  test("a vault with its tree: advice once in the uncertain stream, dates and counts only; nothing on a healthy store", () => {
    const e = (env = makeStoreEnv("o2b-doctor-board-silent-"));
    const last = silent(e.vault, e);
    const result = runDoctor(
      e.vault,
      {
        searchOperations,
        policy: testRulePolicy,
        protectToOwner: restrictToOwner,
        platformDirsEnv: processDirsEnv(),
        readIndexStamp: attestationIndexStamp,
        host: diagnosticHost,
        env: process.env,
        readMarkdownNeutralizeMode: resolveMarkdownNeutralizeModeForProcess,
        configPath: e.configPath,
        board: OWN_STORE,
      },
      defaultConfigPath(),
    );
    const found = findings(result);
    expect(found.length).toBe(1);
    expect(
      (result.uncertain ?? []).filter((u) => u.code === BOARD_CAPTURE_SILENT_CODE).length,
    ).toBe(1);
    expect(found[0]!.message).toContain(`nothing captured since ${last}`);
    expect(JSON.stringify(result)).not.toContain(MARKER);
  });

  test("a healthy store: nothing; the same store fifteen days later, with a session and no capture since, once", () => {
    const e = (env = makeStoreEnv("o2b-doctor-board-healthy-"));
    captureAgo(DAY);
    seedSessions(e, [{ id: "s-1", hooks: true, ago: DAY }]);
    expect(
      findings(
        runDoctor(
          e.vault,
          {
            searchOperations,
            policy: testRulePolicy,
            protectToOwner: restrictToOwner,
            platformDirsEnv: processDirsEnv(),
            readIndexStamp: attestationIndexStamp,
            host: diagnosticHost,
            env: process.env,
            readMarkdownNeutralizeMode: resolveMarkdownNeutralizeModeForProcess,
            configPath: e.configPath,
            board: OWN_STORE,
          },
          defaultConfigPath(),
        ),
      ),
    ).toEqual([]);
    // The same store made silent (lead ruling 11 on the review of WP10): the check runs.
    setSystemTime(new Date(Date.now() + 15 * DAY));
    seedSessions(e, [{ id: "s-2", hooks: true, ago: 0 }]);
    expect(
      findings(
        runDoctor(
          e.vault,
          {
            searchOperations,
            policy: testRulePolicy,
            protectToOwner: restrictToOwner,
            platformDirsEnv: processDirsEnv(),
            readIndexStamp: attestationIndexStamp,
            host: diagnosticHost,
            env: process.env,
            readMarkdownNeutralizeMode: resolveMarkdownNeutralizeModeForProcess,
            configPath: e.configPath,
            board: OWN_STORE,
          },
          defaultConfigPath(),
        ),
      ).length,
    ).toBe(1);
  });

  test("a store-only machine whose vault holds no Brain/: once", () => {
    const e = (env = makeStoreEnv("o2b-doctor-board-store-only-", { legacyTree: false }));
    switched(e.storeRoot);
    silent(e.vault, e, false);
    expect(
      findings(
        runDoctor(
          e.vault,
          {
            searchOperations,
            policy: testRulePolicy,
            protectToOwner: restrictToOwner,
            platformDirsEnv: processDirsEnv(),
            readIndexStamp: attestationIndexStamp,
            host: diagnosticHost,
            env: process.env,
            readMarkdownNeutralizeMode: resolveMarkdownNeutralizeModeForProcess,
            configPath: e.configPath,
            board: OWN_STORE,
          },
          defaultConfigPath(),
        ),
      ).length,
    ).toBe(1);
  });

  test("a machine with no vault and a readable store: once", () => {
    const e = (env = makeStoreEnv("o2b-doctor-board-no-vault-", {
      legacyTree: false,
      configureVault: false,
    }));
    silent(null, e, false);
    expect(
      findings(
        runDoctor(
          null,
          {
            searchOperations,
            policy: testRulePolicy,
            protectToOwner: restrictToOwner,
            platformDirsEnv: processDirsEnv(),
            readIndexStamp: attestationIndexStamp,
            host: diagnosticHost,
            env: process.env,
            readMarkdownNeutralizeMode: resolveMarkdownNeutralizeModeForProcess,
            configPath: e.configPath,
            board: OWN_STORE,
          },
          defaultConfigPath(),
        ),
      ).length,
    ).toBe(1);
  });

  test("the archived-tree pass: once", () => {
    fleet = makeFleet(["dev-a"]);
    const a = fleet.machine("dev-a");
    a.use();
    expect(runMigration(a.vault, { settleMs: 0, configPath: defaultConfigPath() }).ok).toBe(true);
    silent(a.vault, { vault: a.vault }, false);
    expect(
      findings(
        runDoctor(
          a.vault,
          {
            searchOperations,
            policy: testRulePolicy,
            protectToOwner: restrictToOwner,
            platformDirsEnv: processDirsEnv(),
            readIndexStamp: attestationIndexStamp,
            host: diagnosticHost,
            configPath: defaultConfigPath(),
            board: OWN_STORE,
            env: process.env,
            readMarkdownNeutralizeMode: resolveMarkdownNeutralizeModeForProcess,
          },
          defaultConfigPath(),
        ),
      ).length,
    ).toBe(1);
  });

  test.skipIf(CHMOD_CANNOT_DENY)(
    "a board shard made unreadable: no board-capture-silent (POSIX only)",
    () => {
      const e = (env = makeStoreEnv("o2b-doctor-board-partial-"));
      silent(e.vault, e);
      const dir = join(e.storeRoot, "private", BOARD_STREAM, "dev-a");
      for (const name of readdirSync(dir)) {
        chmodSync(join(dir, name), 0o000);
        locked.push(join(dir, name));
      }
      expect(
        findings(
          runDoctor(
            e.vault,
            {
              searchOperations,
              policy: testRulePolicy,
              protectToOwner: restrictToOwner,
              platformDirsEnv: processDirsEnv(),
              readIndexStamp: attestationIndexStamp,
              host: diagnosticHost,
              env: process.env,
              readMarkdownNeutralizeMode: resolveMarkdownNeutralizeModeForProcess,
              configPath: e.configPath,
              board: OWN_STORE,
            },
            defaultConfigPath(),
          ),
        ),
      ).toEqual([]);
    },
  );

  test("below local reach: runDoctor with a remote reach or withholdsPrivate, and brain_doctor over a remote transport, report nothing and never compute the health", async () => {
    const e = (env = makeStoreEnv("o2b-doctor-board-remote-"));
    silent(e.vault, e);
    const spy = spyOn(health, "captureHealth");
    try {
      const results = [
        runDoctor(
          e.vault,
          {
            searchOperations,
            policy: testRulePolicy,
            protectToOwner: restrictToOwner,
            platformDirsEnv: processDirsEnv(),
            readIndexStamp: attestationIndexStamp,
            host: diagnosticHost,
            env: process.env,
            readMarkdownNeutralizeMode: resolveMarkdownNeutralizeModeForProcess,
            configPath: e.configPath,
            board: OWN_STORE,
            reach: TRANSPORT_REACH.remote,
          },
          defaultConfigPath(),
        ),
        runDoctor(
          e.vault,
          {
            searchOperations,
            policy: testRulePolicy,
            protectToOwner: restrictToOwner,
            platformDirsEnv: processDirsEnv(),
            readIndexStamp: attestationIndexStamp,
            host: diagnosticHost,
            env: process.env,
            readMarkdownNeutralizeMode: resolveMarkdownNeutralizeModeForProcess,
            configPath: e.configPath,
            board: OWN_STORE,
            withholdsPrivate: true,
          },
          defaultConfigPath(),
        ),
      ];
      for (const result of results) expect(findings(result)).toEqual([]);
      const server = new MCPServer(
        { vault: e.vault, configPath: e.configPath },
        { reach: TRANSPORT_REACH.remote },
      );
      await server.handleRequest({
        jsonrpc: JSONRPC_VERSION,
        id: 1,
        method: "initialize",
        params: {
          protocolVersion: PROTOCOL_VERSION,
          capabilities: {},
          clientInfo: { name: "t", version: "0" },
        },
      });
      const reply = await server.handleRequest({
        jsonrpc: JSONRPC_VERSION,
        id: 2,
        method: "tools/call",
        params: { name: "brain_doctor", arguments: {} },
      });
      const text = JSON.stringify(reply);
      expect(text).not.toContain(BOARD_CAPTURE_SILENT_CODE);
      expect(text).not.toContain("capture health");
      expect(spy).toHaveBeenCalledTimes(0);
    } finally {
      spy.mockRestore();
    }
  });
});
