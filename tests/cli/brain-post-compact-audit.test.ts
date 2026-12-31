import { afterEach, beforeEach, expect, setDefaultTimeout, test } from "bun:test";
import { join } from "node:path";

import { readPinnedContext, writePinnedContext } from "../../src/core/delivery/pinned-project.ts";
import { makeLaneEnv, type LaneEnv } from "../core/lanes/fixtures/lane-env.ts";
import { repository } from "../helpers/pinned-note.ts";
import { runCli } from "../helpers/run-cli.ts";
import { CLI_SPAWN_BUDGET_MS } from "../helpers/cli-timeout.ts";

// Tests here spawn processes; see tests/helpers/cli-timeout.ts.
setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

let lane: LaneEnv;
let vault: string;
let cwd: string;

beforeEach(() => {
  lane = makeLaneEnv("store", "o2b-cli-post-compact-audit-");
  vault = lane.vault;
  cwd = repository(join(lane.env.parent, "work", "alpha"));
});
afterEach(() => lane.cleanup());

const note = () => readPinnedContext({ vault, workspaceDir: cwd });
const pin = (content: string) => writePinnedContext({ vault, workspaceDir: cwd }, content);

const PAYLOAD = JSON.stringify({
  session_id: "session-cli",
  messages: [
    { role: "system", content: "[CONTEXT SUMMARY]: Operator set a deployment freeze window." },
    { role: "user", content: "Telemetry stays opt-in for every preset." },
  ],
});

test("default off: post-compact-audit is a no-op without the gate", async () => {
  pin("- Maintain the deployment freeze window.");
  const result = await runCli(["brain", "post-compact-audit", "--vault", vault, "--json"], {
    stdin: PAYLOAD,
    cwd,
    env: { OPEN_SECOND_BRAIN_POST_COMPACT_SURVIVAL_AUDIT: "" },
  });
  expect(result.returncode).toBe(0);
  const body = JSON.parse(result.stdout);
  expect(body.enabled).toBe(false);
  expect(body.forced).toBe(false);
  expect(body.compaction_detected).toBe(false);
  expect(note().content).not.toContain("Re-asserted standing context");
});

test("gated on: re-asserts the drifted anchor from stdin", async () => {
  pin("- Maintain the deployment freeze window.");
  const result = await runCli(["brain", "post-compact-audit", "--vault", vault, "--json"], {
    stdin: PAYLOAD,
    cwd,
    env: { OPEN_SECOND_BRAIN_POST_COMPACT_SURVIVAL_AUDIT: "true" },
  });
  expect(result.returncode).toBe(0);
  expect(result.stderr).toBe("");
  const body = JSON.parse(result.stdout);
  expect(body.enabled).toBe(true);
  expect(body.compaction_detected).toBe(true);
  expect(body.drifted).toEqual(["Maintain the deployment freeze window."]);
  expect(body.reasserted).toBe(true);
  expect(note().content).toContain("Re-asserted standing context");
});

test("--force runs the audit even when the gate is off", async () => {
  pin("- Maintain the deployment freeze window.");
  const result = await runCli(
    ["brain", "post-compact-audit", "--vault", vault, "--force", "--json"],
    { stdin: PAYLOAD, cwd, env: { OPEN_SECOND_BRAIN_POST_COMPACT_SURVIVAL_AUDIT: "" } },
  );
  expect(result.returncode).toBe(0);
  const body = JSON.parse(result.stdout);
  expect(body.compaction_detected).toBe(true);
  expect(body.reasserted).toBe(true);
  expect(body.enabled).toBe(false);
  expect(body.forced).toBe(true);
});
