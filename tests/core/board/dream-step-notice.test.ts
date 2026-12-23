/**
 * A quiet question in the digest notice of a local hook and in the MCP
 * `initialize` instructions (task-board WP12 12.2; design D10.1, L4.3;
 * finding 7 of the fifth round, finding 2 of the seventh acceptance
 * review): a local hook's session-start notice names the question with its
 * commands; a server on a remote transport, through its own
 * `handleInitialize`, announces no digest that only a board question makes
 * pending and holds nothing of the card; a server on a loopback transport
 * announces the digest.
 */
import { TEST_DREAM } from "../../helpers/board-dream.ts";
import { testPlace } from "../../helpers/dream-place.ts";
import { afterEach, describe, expect, setDefaultTimeout, setSystemTime, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { OWN_STORE } from "../../helpers/own-store.ts";
import { openInstall } from "../../../src/core/install/index.ts";
import { runBoardDreamStep } from "../../../src/core/board/dream-step.ts";
import { pendingDreamDigest } from "../../../src/core/delivery/digest-brief.ts";
import {
  renderLogDayHeader,
  renderLogEntryBlock,
  type BrainLogEntry,
} from "../../../src/core/brain/log.ts";
import { TRANSPORT_REACH, type TransportReach } from "../../../src/core/graph/transport-reach.ts";
import { MCPServer, PROTOCOL_VERSION } from "../../../src/mcp/index.ts";
import { JSONRPC_VERSION } from "../../../src/core/serving/index.ts";
import { CLI_SPAWN_BUDGET_MS } from "../../helpers/cli-timeout.ts";
import { runBoardHook } from "../../hooks/fixtures/board-hook.ts";
import { DREAM_MARKER, dreamEnv, onDay, type DreamEnv } from "./fixtures/dream.ts";
import { card, writeSource } from "./fixtures/projection.ts";
import { BOARD_TOPICS } from "../../helpers/board-topics.ts";

const { BOARD_HOST } = await openInstall().boardHost();

setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

let env: DreamEnv | undefined;
afterEach(() => {
  setSystemTime();
  env?.e.cleanup();
  env = undefined;
});

/** A store whose one card has a pending quiet question; its identity. */
function quietQuestion(prefix: string): { d: DreamEnv; identity: string } {
  const d = (env = dreamEnv(prefix));
  writeSource(d.e.vault);
  const identity = card(d.e.vault, `Quiet ${DREAM_MARKER} card`);
  runBoardDreamStep({
    topics: BOARD_TOPICS,
    dream: TEST_DREAM,
    boardHost: BOARD_HOST,
    place: testPlace(),
    vault: d.e.vault,
    store: d.store(),
    nowMs: onDay(31).getTime(),
    owned: true,
  });
  setSystemTime();
  return { d, identity };
}

async function instructionsAt(d: DreamEnv, reach: TransportReach): Promise<string> {
  const server = new MCPServer({ vault: d.e.vault, configPath: d.e.configPath }, { reach });
  const answer = (await server.handleRequest({
    jsonrpc: JSONRPC_VERSION,
    id: 1,
    method: "initialize",
    params: {
      protocolVersion: PROTOCOL_VERSION,
      capabilities: {},
      clientInfo: { name: "dream-step-notice-test", version: "0" },
    },
  })) as { result?: { instructions?: string } };
  return answer.result?.instructions ?? "";
}

/** A finalized dream run `run` whose digest names one new preference titled `title`. */
function writeDreamDigest(vault: string, run: string, title: string): void {
  const date = "2026-11-28";
  const entry: BrainLogEntry = {
    timestamp: `${date}T10:00:00Z`,
    eventType: "dream",
    body: { run_id: run, new_unconfirmed: [`[[pref-release-notes|${title}]]`] },
  };
  mkdirSync(join(vault, "Brain", "log", "dream-runs"), { recursive: true });
  writeFileSync(
    join(vault, "Brain", "log", `${date}.md`),
    `${renderLogDayHeader(date)}\n${renderLogEntryBlock(entry)}`,
  );
  writeFileSync(
    join(vault, "Brain", "log", "dream-runs", `${run}.jsonl`),
    '{"phase":"started"}\n{"phase":"finalized"}\n',
  );
}

const ANNOUNCEMENT = "A dream digest is available";

describe("the quiet question in the digest notice (12.2)", () => {
  test("pendingDreamDigest names the question with its keep command at local reach; at remote reach and with no reach, nothing", () => {
    const { d, identity } = quietQuestion("o2b-dream-notice-digest-");
    const local = pendingDreamDigest(d.e.vault, undefined, TRANSPORT_REACH.local, {
      source: OWN_STORE,
    });
    expect(local?.text).toContain(`o2b brain board ack ${identity}`);
    expect(local?.text).toContain(DREAM_MARKER);
    expect(local?.text.endsWith("full: o2b brain digest")).toBe(true);
    expect(pendingDreamDigest(d.e.vault, undefined, TRANSPORT_REACH.remote)).toBeNull();
    expect(pendingDreamDigest(d.e.vault)).toBeNull();
  });

  test("the session-start notice of a local hook: a dream digest that becomes pending later the same UTC day comes with the quiet question again, since the once-a-day rule holds for a notice only quiet questions make pending; the start after holds neither (the quiet-only case whole: tests/hooks/active-inject-board-quiet.test.ts)", async () => {
    const { d, identity } = quietQuestion("o2b-dream-notice-hook-");
    const spawns = join(d.e.parent, "spawns.jsonl");
    const first = await runBoardHook(d.e, d.e.vault, { spawns });
    expect(first.exit).toBe(0);
    expect(first.context).toContain(`o2b brain board ack ${identity}`);
    expect(first.context).not.toContain("Dream digest:");
    // A dream pass of the same day writes a digest with a change.
    writeDreamDigest(d.e.vault, "dream-2026-11-28-100000", "Keep the release notes short");
    const second = await runBoardHook(d.e, d.e.vault, { spawns });
    expect(second.exit).toBe(0);
    expect(second.context).toContain("Dream digest: New 1");
    expect(second.context).toContain("Keep the release notes short");
    expect(second.context).toContain(`o2b brain board ack ${identity}`);
    const third = await runBoardHook(d.e, d.e.vault, { spawns });
    expect(third.exit).toBe(0);
    expect(third.context).not.toContain("Dream digest:");
    expect(third.context).not.toContain(identity);
  });

  test("initialize over a remote transport holds no digest announcement and nothing of the card; over a loopback transport it announces the digest", async () => {
    const { d, identity } = quietQuestion("o2b-dream-notice-initialize-");
    const remote = await instructionsAt(d, TRANSPORT_REACH.remote);
    expect(remote).not.toContain(ANNOUNCEMENT);
    for (const absent of [identity, DREAM_MARKER, "quiet"]) expect(remote).not.toContain(absent);
    const local = await instructionsAt(d, TRANSPORT_REACH.local);
    expect(local).toContain(ANNOUNCEMENT);
    expect(local).not.toContain(DREAM_MARKER);
  });
});
