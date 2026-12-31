/**
 * `brain_pinned_context` through the whole server path (t_c492e539; change
 * lighter-faster-context, design D14): whose note a call reads and writes,
 * what an answer says of its end, the ordered batch, and what a read says of
 * the shared note of an earlier version, which no call returns or changes.
 */
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { chmodSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { brainPinnedPath } from "../../src/core/brain/paths.ts";
import {
  clearPinnedContext,
  MAX_PINNED_CONTEXT_LEN,
  writePinnedContext,
} from "../../src/core/delivery/pinned-project.ts";
import { TRANSPORT_REACH } from "../../src/core/paths/index.ts";
import { JSONRPC_VERSION, loadHttpTransport } from "../../src/core/serving/index.ts";
import { appendRecord } from "../../src/core/store/appender.ts";
import { writeLaneText } from "../../src/core/store/lane-pages.ts";
import { openStore } from "../../src/core/store/store-open.ts";
import { MCPServer } from "../../src/mcp/index.ts";
import { MCP_ASSEMBLY, type MCPServerRuntimeOptions } from "../../src/mcp/server.ts";
import { withPrivateWithheld } from "../../src/core/store/caller-reach.ts";
import { makeLaneEnv, type LaneEnv, type LaneMode } from "../core/lanes/fixtures/lane-env.ts";
import { CHMOD_CANNOT_DENY } from "../helpers/platform.ts";
import { asOwner, recordsOfKind, repository, writeSharedNote } from "../helpers/pinned-note.ts";

type Json = Record<string, any>;

const DAY = 24 * 60 * 60 * 1000;
const COMMAND = "o2b brain pinned-note show --shared";
const TOOL = "brain_pinned_context";

let lane: LaneEnv;
const realNow = Date.now;
const start = (mode: LaneMode): void => {
  lane?.cleanup();
  lane = makeLaneEnv(mode, "o2b-mcp-note-");
};
beforeEach(() => start("store"));
afterEach(() => {
  Date.now = realNow;
  lane.cleanup();
});

const folder = (name: string): string => repository(join(lane.env.parent, "work", name));
const context = () => ({ vault: lane.vault, configPath: lane.env.configPath });
const request = (args: Json, name = TOOL) => ({
  jsonrpc: JSONRPC_VERSION,
  id: 9,
  method: "tools/call",
  params: { name, arguments: args },
});

/** The answer of a call from `workspaceDir`, or its error. */
async function call(
  workspaceDir: string,
  args: Json,
  options: MCPServerRuntimeOptions & { readonly tool?: string } = {},
): Promise<Json> {
  const { tool, ...runtime } = options;
  const server = new MCPServer(context(), {
    reach: TRANSPORT_REACH.local,
    workspaceDir,
    ...runtime,
  });
  const answer = (await server.handleRequest(request(args, tool))) as Json;
  if (answer["error"]) return { error: answer["error"] };
  const text = answer["result"].content[0].text as string;
  return answer["result"].isError ? { error: { message: text } } : JSON.parse(text);
}

const written = (): Json[] =>
  (["shared", "private"] as const).flatMap((partition) =>
    recordsOfKind(lane.env.storeRoot, partition, "pinned-project-set", "pinned-project-clear").map(
      (record) => record.body,
    ),
  );

describe.skipIf(CHMOD_CANNOT_DENY)("while a part of the store cannot be read", () => {
  test("a read and brain_context say that a newer note may exist, and an append says to wait", async () => {
    const [alpha, beta] = [folder("alpha"), folder("beta")];
    await call(alpha, { operation: "write", content: "the port is 1" });
    const { path } = appendRecord(openStore({ root: lane.env.storeRoot, device: "dev-b" }), {
      partition: "shared",
      stream: "events",
      kind: "rule-subject",
      agent: "agent-b",
      body: { authority: "agent", preference: "pref-x", about: "environment" },
    });
    const digest = (dir: string) => call(dir, {}, { tool: "brain_context" });
    expect((await digest(alpha))["content"]).not.toContain("newer note");
    chmodSync(path, 0o000);
    try {
      const held = await digest(alpha);
      expect(held["content"]).toMatch(/\(A newer note may exist: [^\n]+\)\n\nthe port is 1/);
      const none = await digest(beta);
      expect(none["content"]).toContain("(A newer note may exist: ");
      expect(none["pinned"]).toMatchObject({ present: false });
      const read = await call(alpha, { operation: "read" });
      expect(read["content"]).toBe("the port is 1");
      expect(read["notice"]).toContain("a newer text may exist");
      expect(read["notice"]).toContain("wait and try again");
      const stays = "a note the owner pinned in the part not read stays in force over an agent's";
      expect(read["notice"]).toContain(stays);
      const { message } = (await call(alpha, { operation: "append", content: "more" }))["error"];
      expect(message).toContain("Wait and try again");
      expect(message).toContain("only for a note that is to replace the old one");
      expect(message).toContain(stays);
      // A client that names no folder of this machine is told nothing of it.
      const remote = await call(alpha, { operation: "read" }, { reach: TRANSPORT_REACH.remote });
      expect(JSON.stringify(remote)).not.toContain("newer text");
    } finally {
      chmodSync(path, 0o600);
    }
    expect(written()).toHaveLength(1);
  });

  test("the owner's note in that part stays in force over what an agent writes meanwhile", async () => {
    const alpha = folder("alpha");
    await call(alpha, { operation: "write", content: "of the agent" });
    const { path } = appendRecord(openStore({ root: lane.env.storeRoot, device: "dev-b" }), {
      partition: "shared",
      stream: "events",
      kind: "pinned-project-set",
      agent: "agent-b",
      body: { ...written()[0]!, authority: "human", content: "of the owner" },
    });
    chmodSync(path, 0o000);
    try {
      const write = await call(alpha, { operation: "write", content: "written meanwhile" });
      expect(write).toMatchObject({ content: "written meanwhile", done: true });
    } finally {
      chmodSync(path, 0o600);
    }
    expect((await call(alpha, { operation: "read" }))["content"]).toBe("of the owner");
  });
});

describe("whose note a call reads and writes", () => {
  test("a write is read in its project and in no other", async () => {
    const [alpha, beta] = [folder("alpha"), folder("beta")];
    const note = await call(alpha, { operation: "write", content: "the port is 1" });
    expect(note).toMatchObject({ content: "the port is 1", project: "alpha", done: true });
    const read = await call(alpha, { operation: "read" });
    expect(read).toMatchObject({ present: true, content: "the port is 1", project: "alpha" });
    expect(read["done"]).toBeUndefined();
    expect(read["path"]).toBe("store:private/pinned/alpha");
    const other = await call(beta, { operation: "read" });
    expect(other).toMatchObject({ present: false, content: "" });
    expect(JSON.stringify(other)).not.toContain("alpha");
  });

  test("no argument names another project", async () => {
    const alpha = folder("alpha");
    const { error } = await call(alpha, { operation: "write", content: "x", project: "beta" });
    expect(error).toBeDefined();
    expect(written()).toEqual([]);
  });

  test("a write outside every project is refused with its reason", async () => {
    const { error } = await call(lane.env.parent, { operation: "write", content: "x" });
    expect(error.data.code).toBe("no_project");
    expect(error.message).toContain("belongs to no project");
    expect(written()).toEqual([]);
  });

  test("a caller beyond this machine reads no note and writes none", async () => {
    const alpha = folder("alpha");
    await call(alpha, { operation: "write", content: "the port is 1" });
    const remote = { reach: TRANSPORT_REACH.remote };
    const read = await call(alpha, { operation: "read" }, remote);
    expect(read).toMatchObject({ present: false, content: "" });
    for (const args of [
      { operation: "write", content: "x" },
      { operation: "append", content: "x" },
      { operation: "clear" },
      { operations: [{ op: "clear" }] },
    ]) {
      const { error } = await call(alpha, args, remote);
      expect(error.data.code).toBe("no_project");
      expect(error.message).toContain("does not say in which folder");
    }
    expect(written()).toHaveLength(1);
  });

  test("a client over HTTP gets no note of the folder the server was started in", async () => {
    const alpha = folder("alpha");
    await call(alpha, { operation: "write", content: "the port is 1" });
    const handle = await (
      await loadHttpTransport()
    ).startHttp(MCP_ASSEMBLY, context(), { host: "127.0.0.1", port: 0 }, { workspaceDir: alpha });
    try {
      const over = async (args: Json, tool?: string): Promise<string> => {
        const answer = await fetch(handle.url, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(request(args, tool)),
        });
        return await answer.text();
      };
      expect(await over({ operation: "read" })).not.toContain("the port is 1");
      expect(await over({}, "brain_context")).not.toContain("the port is 1");
      expect(await over({ operation: "write", content: "x" })).toContain("no_project");
      expect(written()).toHaveLength(1);
    } finally {
      await handle.close();
    }
  });
});

describe("the end of a note", () => {
  test("expires_in_days sets it, and a number out of range is refused with the range", async () => {
    const alpha = folder("alpha");
    const NOW = Date.UTC(2026, 10, 6, 12, 0, 0);
    Date.now = () => NOW;
    const ends = (days: number): string => new Date(NOW + days * DAY).toISOString();
    const write = (extra: Json) => call(alpha, { operation: "write", content: "x", ...extra });
    expect((await write({}))["expires_at"]).toBe(ends(14));
    expect((await write({ expires_in_days: 3 }))["expires_at"]).toBe(ends(3));
    const batch = await call(alpha, {
      operations: [{ op: "append", content: "y" }],
      expires_in_days: 90,
    });
    expect(batch["expires_at"]).toBe(ends(90));
    const before = written().length;
    for (const days of [0, 91]) {
      const { error } = await write({ expires_in_days: days });
      expect(error.message).toMatch(/1.*90/s);
    }
    expect(written()).toHaveLength(before);
  });

  test("an ended note is still read, with its date, and brain_context has one line for it", async () => {
    const alpha = folder("alpha");
    const NOW = Date.now();
    await call(alpha, { operation: "write", content: "the port is 1", expires_in_days: 1 });
    const current = await call(alpha, {}, { tool: "brain_context" });
    expect(current["content"].split("the port is 1")).toHaveLength(2);
    expect(JSON.stringify(current["pinned"])).not.toContain("the port is 1");
    expect(current["pinned"]).toMatchObject({ present: true, project: "alpha" });
    Date.now = () => NOW + 2 * DAY;
    const read = await call(alpha, { operation: "read" });
    expect(read).toMatchObject({ present: true, content: "the port is 1", ended: true });
    expect(Date.parse(read["expires_at"])).toBeLessThan(Date.now());
    const later = await call(alpha, {}, { tool: "brain_context" });
    expect(JSON.stringify(later)).not.toContain("the port is 1");
    expect(later["content"]).toContain("The pinned note of alpha ended on");
    expect(later["pinned"]).toMatchObject({ present: true, ended: true });
    for (const args of [
      { operation: "append", content: "the port is 2" },
      { operations: [{ op: "append", content: "the port is 2" }] },
    ]) {
      const added = await call(alpha, args);
      expect(added["content"]).toBe("the port is 2");
      expect(added["notice"]).toContain(`ended on ${read["expires_at"].slice(0, 10)}`);
      expect((await call(alpha, { operation: "append", content: "y" }))["notice"]).toBeUndefined();
      Date.now = () => NOW;
      await call(alpha, { operation: "write", content: "the port is 1", expires_in_days: 1 });
      Date.now = () => NOW + 2 * DAY;
    }
  });
});

describe("a write under a note the owner pinned", () => {
  const forms: ReadonlyArray<Json> = [
    { operation: "write", content: "x" },
    { operation: "append", content: "x" },
    { operation: "clear" },
    { operations: [{ op: "write", content: "x" }] },
  ];
  const HOW = "o2b tool-call brain_pinned_context";

  test.each(forms)(
    "%j says that it is not in force, until when and who changes that",
    async (args) => {
      const alpha = folder("alpha");
      const caller = { vault: lane.vault, workspaceDir: alpha };
      expect((await call(alpha, args))["in_force"]).toBeUndefined();
      const owners = asOwner(() => writePinnedContext(caller, "the owner's", { expiresInDays: 5 }));
      const answer = await call(alpha, args);
      expect(answer).toMatchObject({ done: true, in_force: false });
      expect(answer["notice"]).toContain(owners.expiresAt!.slice(0, 10));
      expect(answer["notice"]).toContain("`brain_pinned_context` reads it");
      expect(answer["notice"]).toContain("Only the owner");
      expect(answer["notice"]).toContain(HOW);
      expect((await call(alpha, { operation: "read" }))["content"]).toBe("the owner's");
      asOwner(() => clearPinnedContext(caller));
      const after = await call(alpha, args);
      expect(after["in_force"]).toBeUndefined();
      expect(after["notice"]).toBeUndefined();
      const { content } = await call(alpha, { operation: "read" });
      expect(content).toBe(args["operation"] === "clear" ? "" : "x");
    },
  );

  test.each(forms)("%j says the same of one in the other partition", async (args) => {
    const alpha = folder("alpha");
    const caller = { vault: lane.vault, workspaceDir: alpha };
    const { expiresAt } = withPrivateWithheld(true, () =>
      asOwner(() => writePinnedContext(caller, "the owner's plan", { expiresInDays: 5 })),
    );
    const answer = await call(alpha, args);
    expect(answer).toMatchObject({ done: true, in_force: false });
    expect(answer["notice"]).toContain(expiresAt!.slice(0, 10));
    expect(answer["notice"]).not.toContain("plan");
    const { content } = await call(alpha, {}, { tool: "brain_context" });
    expect(content).toContain("the owner's plan");
  });
});

test("brain_context puts the operator's rules before the note", async () => {
  const alpha = folder("alpha");
  writeLaneText(
    lane.vault,
    join(lane.vault, "Brain", "standing-rules.md"),
    "Never force-push to main.\n",
  );
  await call(alpha, { operation: "write", content: "Deploy window is Tuesday." });
  const { content } = await call(alpha, {}, { tool: "brain_context" });
  expect(content).toMatch(/Never force-push to main\.[^]*## Pinned context\n\nDeploy window/);
});

describe("the shared note of an earlier version", () => {
  test("a read names the command that shows it and returns nothing of it", async () => {
    const alpha = folder("alpha");
    const plain = await call(alpha, {}, { tool: "brain_context" });
    expect((await call(alpha, { operation: "read" }))["notice"]).toBeUndefined();
    writeSharedNote(lane.env.storeRoot, "an old secret plan", { partition: "private" });
    for (const from of [alpha, lane.env.parent]) {
      const read = await call(from, { operation: "read" });
      expect(read["notice"]).toContain(COMMAND);
      expect(read).toMatchObject({ present: false, content: "" });
      expect(JSON.stringify(read)).not.toContain("old secret");
    }
    // The start of a session neither carries nor names it.
    const { generated_at: _then, ...before } = plain;
    const { generated_at: _now, ...after } = await call(alpha, {}, { tool: "brain_context" });
    const undated = (value: Json) =>
      JSON.stringify(value).replaceAll(/\d{4}-\d\d-\d\dT[\d:.]+Z/g, "T");
    expect(undated(after)).toBe(undated(before));
    await call(alpha, { operation: "write", content: "of alpha" });
    await call(alpha, { operation: "clear" });
    const old = recordsOfKind(lane.env.storeRoot, "private", "pinned-set", "pinned-clear");
    expect(old).toHaveLength(1);
  });

  test("a remote caller is told of the shared partition's note alone", async () => {
    const remote = { reach: TRANSPORT_REACH.remote };
    writeSharedNote(lane.env.storeRoot, "old", { partition: "private" });
    expect((await call("/", { operation: "read" }, remote))["notice"]).toBeUndefined();
    writeSharedNote(lane.env.storeRoot, "old");
    expect((await call("/", { operation: "read" }, remote))["notice"]).toContain(COMMAND);
  });

  test("on a machine not on the store the file stays as it is and a write names the way there", async () => {
    start("legacy");
    const alpha = folder("alpha");
    expect((await call(alpha, { operation: "read" }))["notice"]).toBeUndefined();
    const file = brainPinnedPath(lane.vault);
    writeFileSync(file, "text of the file\n");
    const read = await call(alpha, { operation: "read" });
    expect(read["notice"]).toContain(COMMAND);
    expect(JSON.stringify(read)).not.toContain("text of the file");
    expect(JSON.stringify(await call(alpha, {}, { tool: "brain_context" }))).not.toContain(
      "text of the file",
    );
    for (const args of [
      { operation: "write", content: "x" },
      { operation: "append", content: "x" },
      { operation: "clear" },
      { operations: [{ op: "write", content: "x" }] },
    ]) {
      const { error } = await call(alpha, args);
      expect(error.data.code).toBe("not_on_store");
      expect(error.message).toContain("o2b brain migrate-store");
    }
    expect(readFileSync(file, "utf8")).toBe("text of the file\n");
    expect(written()).toEqual([]);
  });
});

describe("batch operations and the budget", () => {
  test("applies an ordered batch atomically and reports operations_applied", async () => {
    const alpha = folder("alpha");
    const result = await call(alpha, {
      operations: [
        { op: "write", content: "alpha" },
        { op: "append", content: "beta" },
        { op: "replace", find: "alpha", replace: "ALPHA" },
      ],
    });
    expect(result).toMatchObject({ done: true, operations_applied: 3, content: "ALPHA\n\nbeta" });
    expect(written().map((body) => body["content"])).toEqual(["ALPHA\n\nbeta"]);
    expect(existsSync(brainPinnedPath(lane.vault))).toBe(false);
  });

  test("an over-budget write is rejected with a structured budget signal and no write", async () => {
    const content = "x".repeat(MAX_PINNED_CONTEXT_LEN + 100);
    const { error } = await call(folder("alpha"), { operation: "write", content });
    expect(error.message).toContain("brain_pinned_context");
    expect(error.data).toMatchObject({
      code: "budget_exceeded",
      budget: MAX_PINNED_CONTEXT_LEN,
      length: content.length,
    });
    expect(written()).toEqual([]);
  });

  test("a malformed middle op aborts with a structured error and no write", async () => {
    const alpha = folder("alpha");
    await call(alpha, { operation: "write", content: "seed" });
    const { error } = await call(alpha, {
      operations: [{ op: "append", content: "nope" }, { op: "frobnicate" }],
    });
    expect(error.message).toContain("brain_pinned_context");
    expect((await call(alpha, { operation: "read" }))["content"]).toBe("seed");
  });
});
