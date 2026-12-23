import { TEST_DREAM } from "../../helpers/board-dream.ts";
import { OWN_STORE } from "../../helpers/own-store.ts";
import { openInstall } from "../../../src/core/install/index.ts";
import { testPlace } from "../../helpers/dream-place.ts";
import { defaultConfigPath } from "../../../src/core/config.ts";
/**
 * The quiet questions in the full digest, for a local reader only
 * (task-board WP12 12.3; design D10.2, L4.2; spec board-reminders "The
 * digest holds board questions in its Markdown form only", "Board content
 * stays out of shared and remote answers"; finding 8 of the first post-cut
 * check, closing review part 3 finding 7, finding 5 of the seventh
 * acceptance review). The morning brief and its other callers:
 * `digest-board-morning.test.ts`.
 */
import { testRulePolicy } from "../../helpers/rule-policy.ts";
import { afterEach, describe, expect, setSystemTime, test } from "bun:test";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

import { runBoardDreamStep } from "../../../src/core/board/dream-step.ts";
import { pendingDreamDigest } from "../../../src/core/delivery/digest-brief.ts";
import { renderDigest } from "../../helpers/topic-review.ts";
import { TRANSPORT_REACH, type TransportReach } from "../../../src/core/graph/transport-reach.ts";
import { readLaneText } from "../../../src/core/store/lane-pages.ts";
import { cmdBrainDigest } from "../../../src/cli/brain/verbs/digest.ts";
import { MCPServer, PROTOCOL_VERSION } from "../../../src/mcp/index.ts";
import { JSONRPC_VERSION } from "../../../src/core/serving/index.ts";
import { DREAM_MARKER, dreamEnv, onDay, type DreamEnv } from "../board/fixtures/dream.ts";
import { card, writeSource } from "../board/fixtures/projection.ts";
import { verbOutput } from "./fixtures/board-briefs.ts";
import { storePagesIn } from "../../../src/core/rules/memory-pages.ts";
import { BOARD_TOPICS } from "../../helpers/board-topics.ts";

const { BOARD_HOST } = await openInstall().boardHost();

let env: DreamEnv | undefined;
const savedSnapshots = process.env["OPEN_SECOND_BRAIN_REPORT_SNAPSHOTS"];
afterEach(() => {
  setSystemTime();
  if (savedSnapshots === undefined) delete process.env["OPEN_SECOND_BRAIN_REPORT_SNAPSHOTS"];
  else process.env["OPEN_SECOND_BRAIN_REPORT_SNAPSHOTS"] = savedSnapshots;
  env?.e.cleanup();
  env = undefined;
});

/** A switched store with `count` quiet cards, each with its question pending; their identities. */
function quietBoard(prefix: string, count: number): { d: DreamEnv; ids: string[] } {
  const d = (env = dreamEnv(prefix, { switched: true }));
  writeSource(d.e.vault);
  const ids = Array.from({ length: count }, (_, i) =>
    card(d.e.vault, `Quiet ${DREAM_MARKER} card ${i}`),
  );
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
  return { d, ids };
}

/** One server of `reach` over the env, initialized; its requests. */
async function serverAt(d: DreamEnv, reach: TransportReach) {
  const server = new MCPServer({ vault: d.e.vault, configPath: d.e.configPath }, { reach });
  await server.handleRequest({
    jsonrpc: JSONRPC_VERSION,
    id: 1,
    method: "initialize",
    params: {
      protocolVersion: PROTOCOL_VERSION,
      capabilities: {},
      clientInfo: { name: "digest-board-test", version: "0" },
    },
  });
  await server.handleRequest({ jsonrpc: JSONRPC_VERSION, method: "notifications/initialized" });
  let id = 2;
  return {
    brief: async (args: Record<string, unknown>) =>
      (
        (await server.handleRequest({
          jsonrpc: JSONRPC_VERSION,
          id: id++,
          method: "tools/call",
          params: { name: "brain_brief", arguments: args },
        })) as { result?: { structuredContent?: Record<string, unknown> } }
      ).result?.structuredContent ?? {},
    resource: async (uri: string) =>
      (
        (await server.handleRequest({
          jsonrpc: JSONRPC_VERSION,
          id: id++,
          method: "resources/read",
          params: { uri },
        })) as { result?: { contents?: Array<{ text?: string }> } }
      ).result?.contents?.[0]?.text ?? "",
  };
}

/** Whether `text` holds anything of the cards: a title, an identity, or a count of them. */
function holdsBoard(text: string, ids: ReadonlyArray<string>): string[] {
  const found: string[] = [];
  if (text.includes(DREAM_MARKER)) found.push("title");
  for (const id of ids) if (text.includes(id)) found.push(id);
  if (/quiet cards?/iu.test(text)) found.push("quiet");
  return found;
}

describe("renderDigest and its readers (12.3)", () => {
  test("for a local reader the Markdown digest holds both questions with their commands; below local reach and in JSON, neither", () => {
    const { d, ids } = quietBoard("o2b-digest-board-render-", 2);
    const local = renderDigest(
      d.e.vault,
      { boardStore: OWN_STORE, policy: testRulePolicy, storePagesIn, format: "markdown" },
      defaultConfigPath(),
    ).content;
    for (const id of ids) {
      expect(local).toContain(`o2b brain board ack ${id}`);
      expect(local).toContain(`o2b brain board defer ${id} --until `);
      expect(local).toContain(`o2b brain board close ${id} --reason cancelled`);
    }
    const remote = renderDigest(
      d.e.vault,
      {
        boardStore: OWN_STORE,
        policy: testRulePolicy,
        storePagesIn,
        format: "markdown",
        withholdsPrivate: true,
      },
      defaultConfigPath(),
    ).content;
    expect(holdsBoard(remote, ids)).toEqual([]);
    const json = renderDigest(
      d.e.vault,
      { boardStore: OWN_STORE, policy: testRulePolicy, storePagesIn, format: "json" },
      defaultConfigPath(),
    ).content;
    expect(holdsBoard(json, ids)).toEqual([]);
  });

  test("the session-start notice names the questions the full digest holds for a local reader", () => {
    const { d, ids } = quietBoard("o2b-digest-board-notice-", 2);
    const notice =
      pendingDreamDigest(d.e.vault, undefined, TRANSPORT_REACH.local, { source: OWN_STORE })
        ?.text ?? "";
    const full = renderDigest(
      d.e.vault,
      { boardStore: OWN_STORE, policy: testRulePolicy, storePagesIn, format: "markdown" },
      defaultConfigPath(),
    ).content;
    expect(notice).toContain("full: o2b brain digest");
    for (const id of ids) {
      expect(notice).toContain(`o2b brain board ack ${id}`);
      expect(full).toContain(`o2b brain board ack ${id}`);
    }
  });

  test("brain_brief view=digest and o2b://digest/latest over a remote transport hold neither, also after a local read through the same kind of server", async () => {
    const { d, ids } = quietBoard("o2b-digest-board-remote-", 2);
    const local = await serverAt(d, TRANSPORT_REACH.local);
    expect(String((await local.brief({ view: "digest" }))["content"])).toContain(ids[0]!);
    expect(await local.resource("o2b://digest/latest")).toContain(ids[0]!);
    const remote = await serverAt(d, TRANSPORT_REACH.remote);
    const whole = JSON.stringify(await remote.brief({ view: "digest" }));
    expect(holdsBoard(whole, ids)).toEqual([]);
    expect(holdsBoard(await remote.resource("o2b://digest/latest"), ids)).toEqual([]);
  });
});

/** The digest snapshot's records in the store's shared partition (lane `reports`), and the snapshot read back through the lane reader. */
function snapshot(d: DreamEnv): { lane: string; shared: string[] } {
  const date = new Date().toISOString().slice(0, 10);
  const lane = readLaneText(
    d.e.vault,
    join(d.e.vault, "Brain", "reports", "digest", `${date}.json`),
  );
  const dir = join(d.e.storeRoot, "shared");
  const shared = readdirSync(dir, { recursive: true, encoding: "utf8" })
    .map((rel) => join(dir, rel))
    .filter((path) => statSync(path).isFile())
    .flatMap((path) => readFileSync(path, "latin1").split("\n"))
    .filter((line) => line.includes('"lane":"reports"') && line.includes('"entry":"digest/'));
  return { lane: lane ?? "", shared };
}

describe("the digest snapshot holds no board question (finding 5 of the seventh acceptance review)", () => {
  test("a local o2b brain digest and a local brain_brief view=digest show the questions; the JSON form and the snapshot hold none, and its bytes are those of a store without quiet cards", async () => {
    process.env["OPEN_SECOND_BRAIN_REPORT_SNAPSHOTS"] = "true";
    const payloads: string[] = [];
    for (const count of [2, 0]) {
      const { d, ids } = quietBoard(`o2b-digest-board-snapshot-${count}-`, count);
      // One clock for both stores: the digest's window is the run's.
      setSystemTime(new Date("2026-11-20T12:00:00Z"));
      // oxlint-disable-next-line no-await-in-loop -- one store after the other
      const cli = (await verbOutput(cmdBrainDigest, ["--vault", d.e.vault])).out;
      // oxlint-disable-next-line no-await-in-loop -- one store after the other
      const tool = await (await serverAt(d, TRANSPORT_REACH.local)).brief({ view: "digest" });
      for (const id of ids) {
        expect(cli).toContain(`o2b brain board ack ${id}`);
        expect(String(tool["content"])).toContain(`o2b brain board ack ${id}`);
      }
      const json = renderDigest(
        d.e.vault,
        { boardStore: OWN_STORE, policy: testRulePolicy, storePagesIn, format: "json" },
        defaultConfigPath(),
      ).content;
      expect(holdsBoard(json, ids)).toEqual([]);
      const { lane, shared } = snapshot(d);
      expect(lane).not.toBe("");
      expect(shared.length).toBeGreaterThan(0);
      for (const text of [lane, ...shared]) expect(holdsBoard(text, ids)).toEqual([]);
      payloads.push(JSON.stringify((JSON.parse(lane) as { payload: unknown }).payload));
      env?.e.cleanup();
      env = undefined;
    }
    expect(payloads[0]).toBe(payloads[1]);
  });
});
