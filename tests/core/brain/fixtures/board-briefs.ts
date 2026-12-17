/**
 * Test helper for the board's sections of the today and weekly briefs
 * (task-board WP11 11.2): a `brain_brief` call through a server of a given
 * transport reach, a resource read through one, an in-process CLI verb's
 * standard output, and a board of dated cards and a pledge around one
 * day. Shared by `today-dashboard.test.ts`, `temporal/weekly-brief.test.ts`
 * and the digest's board tests. Nothing here keeps state between tests.
 */
import { spyOn } from "bun:test";

import { setBrainSetting } from "../../../../src/core/brain/policy/settings-write.ts";
import type { TransportReach } from "../../../../src/core/graph/transport-reach.ts";
import { MCPServer, PROTOCOL_VERSION } from "../../../../src/mcp/index.ts";
import { JSONRPC_VERSION } from "../../../../src/core/serving/index.ts";
import type { StoreEnv } from "../../store/fixtures/store-env.ts";
import { card, pledge } from "../../board/fixtures/projection.ts";

/** A marker every card title of the fixture carries, so an answer can be searched for any of them. */
export const BOARD_MARKER = "Zqboardmark";

/** `brain_brief` of `view` through a server of `reach` over the env's vault: the tool's result. */
export async function briefThrough(
  e: StoreEnv,
  reach: TransportReach,
  args: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  const server = new MCPServer({ vault: e.vault, configPath: e.configPath }, { reach });
  await server.handleRequest({
    jsonrpc: JSONRPC_VERSION,
    id: 1,
    method: "initialize",
    params: {
      protocolVersion: PROTOCOL_VERSION,
      capabilities: {},
      clientInfo: { name: "board-briefs-test", version: "0" },
    },
  });
  await server.handleRequest({ jsonrpc: JSONRPC_VERSION, method: "notifications/initialized" });
  const answer = (await server.handleRequest({
    jsonrpc: JSONRPC_VERSION,
    id: 2,
    method: "tools/call",
    params: { name: "brain_brief", arguments: args },
  })) as { result?: { structuredContent?: Record<string, unknown> }; error?: unknown };
  if (answer.error !== undefined) throw new Error(`error: ${JSON.stringify(answer.error)}`);
  return answer.result?.structuredContent ?? {};
}

/** `uri` read through a server of `reach` over the env's vault: the resource's text. */
export async function resourceThrough(
  e: StoreEnv,
  reach: TransportReach,
  uri: string,
): Promise<string> {
  const server = new MCPServer({ vault: e.vault, configPath: e.configPath }, { reach });
  await server.handleRequest({
    jsonrpc: JSONRPC_VERSION,
    id: 1,
    method: "initialize",
    params: {
      protocolVersion: PROTOCOL_VERSION,
      capabilities: {},
      clientInfo: { name: "board-briefs-test", version: "0" },
    },
  });
  await server.handleRequest({ jsonrpc: JSONRPC_VERSION, method: "notifications/initialized" });
  const answer = (await server.handleRequest({
    jsonrpc: JSONRPC_VERSION,
    id: 2,
    method: "resources/read",
    params: { uri },
  })) as { result?: { contents?: Array<{ text?: string }> }; error?: unknown };
  if (answer.error !== undefined) throw new Error(`error: ${JSON.stringify(answer.error)}`);
  return answer.result?.contents?.[0]?.text ?? "";
}

/** What a CLI verb run in this process writes to standard output, and its exit code. */
export async function verbOutput(
  run: (argv: string[]) => Promise<number>,
  argv: string[],
): Promise<{ readonly code: number; readonly out: string }> {
  const chunks: string[] = [];
  const spy = spyOn(process.stdout, "write").mockImplementation((chunk: unknown) => {
    chunks.push(String(chunk));
    return true;
  });
  try {
    const code = await run(argv);
    return { code, out: chunks.join("") };
  } finally {
    spy.mockRestore();
  }
}

/** The day `n` days after `day` (`YYYY-MM-DD`). */
export const dayAfter = (day: string, n: number): string =>
  new Date(Date.parse(`${day}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

/** A card title of the fixture: `name` and {@link BOARD_MARKER}. */
const title = (name: string): string => `${name} ${BOARD_MARKER}`;

/**
 * Around `today`: a To do card overdue, one due in `soon` days and one a
 * day later, an Inbox candidate due tomorrow, a ready card with no date,
 * and a pledge due tomorrow. Every card title carries {@link BOARD_MARKER}.
 */
export function datedBoard(e: StoreEnv, today: string, soon: number) {
  card(e.vault, title("Overdue card"), { due: dayAfter(today, -1) });
  card(e.vault, title("Edge card"), { due: dayAfter(today, soon) });
  card(e.vault, title("Later card"), { due: dayAfter(today, soon + 1) });
  card(e.vault, title("Candidate card"), {
    column: "inbox",
    origin: "candidate",
    due: dayAfter(today, 1),
  });
  card(e.vault, title("Undated card"));
  const slug = pledge(e.vault, "Send the signed form", dayAfter(today, 1));
  return { slug, title };
}

/** `board.due_soon_days` set to `days` by a person. */
export function dueSoonDays(e: StoreEnv, days: number): void {
  setBrainSetting(
    {
      forgetDreamOwnerCheck: () => {},
      vault: e.vault,
      configPath: e.configPath,
      authority: "human",
      agent: "cli",
    },
    "board.due_soon_days",
    days,
  );
}
