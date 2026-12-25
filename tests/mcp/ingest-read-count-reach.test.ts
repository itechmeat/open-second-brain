/**
 * `lines_read` of `brain_ingest_source` as a caller meets it: the two refusals
 * with their codes and numbers, what is no whole number, and, below local
 * reach, the length of the text that caller is given and one answer for an
 * absent file and a private one.
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { INVALID_PARAMS } from "../../src/core/serving/index.ts";
import { MCPError } from "../../src/mcp/protocol.ts";
import type { MCPServer } from "../../src/mcp/server.ts";
import { TOOL_ERROR_CODE } from "../../src/mcp/tool-error-codes.ts";
import { makeLaneEnv, type LaneEnv } from "../core/lanes/fixtures/lane-env.ts";
import { treeSnapshot } from "../helpers/vault-digest.ts";
import { localServer, server } from "./lane-private-partition-reach-writes-fixture.ts";

const TOOL = "brain_ingest_source";
const OPEN = "Notes/open.md";
const PRIVATE = "Notes/private.md";
const PARTLY = "Notes/partly.md";
const ABSENT = "Notes/absent.md";

describe.each(["legacy", "store"] as const)("lines_read on a %s machine", (mode) => {
  let lane: LaneEnv;
  let remote: MCPServer;
  let local: MCPServer;

  beforeAll(() => {
    lane = makeLaneEnv(mode, "o2b-read-count-tool-");
    mkdirSync(join(lane.vault, "Notes"), { recursive: true });
    const write = (rel: string, text: string) => writeFileSync(join(lane.vault, rel), text);
    write(OPEN, "one\ntwo\nthree\nfour\n");
    write(PRIVATE, "---\nvisibility: private\n---\none\n");
    write(PARTLY, "one\n<private>\nkept\nhere\n</private>\ntwo\n");
    remote = server(lane);
    local = localServer(lane);
  });
  afterAll(() => lane.cleanup());

  const args = (path: string, linesRead: unknown) => ({
    source_path: path,
    summary: "A summary.",
    entities: [{ category: "concept", name: "Restaking" }],
    lines_read: linesRead,
  });
  const take = async (s: MCPServer, path: string, linesRead: unknown) =>
    (await s.callTool(TOOL, args(path, linesRead))) as { structuredContent: unknown };

  /** The refusal of a call, which has to leave the vault and the store as they were. */
  async function refusal(s: MCPServer, path: string, linesRead: unknown): Promise<MCPError> {
    const every = () => [...treeSnapshot(lane.vault), ...treeSnapshot(lane.env.storeRoot)];
    const before = every();
    const error = await take(s, path, linesRead).then(
      () => new Error("not refused"),
      (cause: unknown) => cause,
    );
    expect(error).toBeInstanceOf(MCPError);
    expect(every()).toEqual(before);
    return error as MCPError;
  }

  test("a short read is refused with both numbers", async () => {
    const error = await refusal(local, OPEN, 3);
    expect(error.code).toBe(INVALID_PARAMS);
    expect(error.data).toEqual({ code: TOOL_ERROR_CODE.sourceReadShort, lines_read: 3, lines: 4 });
    expect(error.message).toContain(OPEN);
  });

  test.each([-1, 1.5, "many", "1.5", true, { count: 4 }, 1e300])(
    "%p is no number of lines",
    async (value) => {
      const error = await refusal(local, OPEN, value);
      expect([error.code, error.data]).toEqual([INVALID_PARAMS, undefined]);
      expect(error.message).toContain("lines_read must be a non-negative integer");
    },
  );

  test("below local reach an absent file and a private one get one answer", async () => {
    const [absent, hidden, address] = await Promise.all(
      [ABSENT, PRIVATE, "https://example.org/a"].map(async (path) => {
        const { code, message, data } = await refusal(remote, path, 1);
        return { code, data, words: message.replace(path, "PATH") };
      }),
    );
    expect(absent!.data).toEqual({ code: TOOL_ERROR_CODE.sourceNotCountable, lines_read: 1 });
    expect(hidden).toEqual(absent!);
    expect(address).toEqual(absent!);
  });

  test("below local reach the length is that of the text the caller is given", async () => {
    expect((await refusal(remote, PARTLY, 2)).data).toMatchObject({ lines_read: 2, lines: 3 });
    expect((await take(remote, PARTLY, 3)).structuredContent).toMatchObject({
      source_lines_read: 3,
    });
    expect((await refusal(local, PARTLY, 3)).data).toMatchObject({ lines_read: 3, lines: 6 });
  });

  test("a complete count is answered, and a call without one names none", async () => {
    expect((await take(local, OPEN, "4")).structuredContent).toMatchObject({
      source_lines_read: 4,
    });
    expect((await take(local, OPEN, undefined)).structuredContent).not.toHaveProperty(
      "source_lines_read",
    );
  });
});
