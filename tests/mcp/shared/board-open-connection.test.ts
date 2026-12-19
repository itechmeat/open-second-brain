/**
 * Task board characterization, case 3 (task-board-door, task 1.1): the
 * `brain_board` open action inside a connection of the shared MCP server,
 * whose environment differs from the process's. The desktop check, the
 * surface it chooses and the program it starts are decided from the
 * connection's environment, as on the base.
 */
import { afterEach, describe, expect, test } from "bun:test";
import { chmodSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { delimiter, join } from "node:path";

import {
  connectionFrom,
  installConnectionScopedProcess,
  runInConnection,
} from "../../../src/core/runtime/connection-context.ts";
import { mcpHarness, type McpHarness } from "../../helpers/in-process-mcp.ts";
import { makeTestStore, type TestStore } from "../../helpers/test-store.ts";
import { tempDirs } from "../../helpers/temp-dir.ts";
import { card } from "../../core/board/fixtures/projection.ts";

installConnectionScopedProcess();

const mkTemp = tempDirs();
const CLEARED = [
  "DISPLAY",
  "WAYLAND_DISPLAY",
  "SSH_CONNECTION",
  "SSH_CLIENT",
  "SSH_TTY",
  "OPEN_SECOND_BRAIN_BOARD_SURFACE",
] as const;

let store: TestStore | undefined;
let savedConfig: string | undefined;
let logPath: string | undefined;
let binDir: string | undefined;
const savedKeys = new Map<string, string | undefined>();

afterEach(() => {
  for (const [key, value] of savedKeys) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  savedKeys.clear();
  if (savedConfig === undefined) delete process.env["OPEN_SECOND_BRAIN_CONFIG"];
  else process.env["OPEN_SECOND_BRAIN_CONFIG"] = savedConfig;
  savedConfig = undefined;
  store?.cleanup();
  store = undefined;
});

function remember(key: string): void {
  if (!savedKeys.has(key)) savedKeys.set(key, process.env[key]);
}

function harnessAndOpener(): { readonly harness: McpHarness; readonly opener: string } {
  store = makeTestStore("o2b-board-open-conn-store-");
  savedConfig = process.env["OPEN_SECOND_BRAIN_CONFIG"];
  const harness = mcpHarness(mkTemp, { brain: false, config: "agent_name: agent-a\n" });
  process.env["OPEN_SECOND_BRAIN_CONFIG"] = harness.configPath;
  card(harness.vault, "Open the connection board");
  binDir = mkTemp("o2b-board-open-bin-");
  logPath = join(binDir, "xdg-open.log");
  const script = join(binDir, "xdg-open");
  writeFileSync(
    script,
    `#!/bin/sh\nprintf '%s\\n' "$*" >> '${logPath.replaceAll("'", "'\\''")}'\nexit 0\n`,
  );
  chmodSync(script, 0o755);
  // The process itself has neither a display nor a remote shell, and no
  // board opener command is configured.
  for (const key of [...CLEARED, "OPEN_SECOND_BRAIN_BOARD_OPEN_COMMAND"]) {
    remember(key);
    delete process.env[key];
  }
  remember("PATH");
  return { harness, opener: script };
}

function connectionWith(extra: Record<string, string>, cwd: string) {
  const base: Record<string, string> = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (value !== undefined) base[key] = value;
  }
  return connectionFrom("board-open-case", { ...base, ...extra }, cwd);
}

/**
 * Right after a connection ends, the process environment still has neither a
 * display nor a remote shell, and its search path is the one it had before.
 */
function expectProcessEnvUnchanged(processPath: string | undefined): void {
  expect({
    DISPLAY: process.env["DISPLAY"],
    SSH_CONNECTION: process.env["SSH_CONNECTION"],
    PATH: process.env["PATH"],
  }).toEqual({ DISPLAY: undefined, SSH_CONNECTION: undefined, PATH: processPath });
}

describe.skipIf(process.platform === "darwin" || process.platform === "win32")(
  "brain_board open at local reach inside a connection",
  () => {
    test("DISPLAY only in the connection opens the page with the connection's xdg-open", async () => {
      const { harness } = harnessAndOpener();
      const env = connectionWith(
        { DISPLAY: ":0", PATH: `${binDir!}${delimiter}${process.env["PATH"] ?? ""}` },
        process.cwd(),
      );
      const processPath = process.env["PATH"];
      const outcome = await runInConnection(env, () =>
        harness.call("brain_board", { action: "open", board: "common" }),
      );
      expectProcessEnvUnchanged(processPath);
      expect(outcome.isError).toBe(false);
      expect(JSON.stringify(outcome.structured)).toContain("opened-html");
      expect(existsSync(logPath!)).toBe(true);
      expect(readFileSync(logPath!, "utf8").trim().split("\n")).toHaveLength(1);
      expect(readFileSync(logPath!, "utf8")).toContain("board.html");
    });

    test("SSH_CONNECTION only in the connection starts no opener and answers remote-shell", async () => {
      const { harness } = harnessAndOpener();
      const remote = connectionWith(
        {
          SSH_CONNECTION: "10.0.0.2 51234 10.0.0.1 22",
          PATH: `${binDir!}${delimiter}${process.env["PATH"] ?? ""}`,
        },
        process.cwd(),
      );
      const processPath = process.env["PATH"];
      const outcome = await runInConnection(remote, () =>
        harness.call("brain_board", { action: "open", board: "common" }),
      );
      expectProcessEnvUnchanged(processPath);
      expect(outcome.isError).toBe(false);
      expect(JSON.stringify(outcome.structured)).toContain("no-desktop");
      expect(JSON.stringify(outcome.structured)).toContain("remote-shell");
      expect(existsSync(logPath!)).toBe(false);
    });
  },
);
