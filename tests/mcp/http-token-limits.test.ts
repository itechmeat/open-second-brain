/**
 * What a token's limits do to a request over HTTP: a token that may only
 * read is answered for its reads and refused for every write, a token past
 * its end is answered like one nobody minted, and a limit set while the
 * server runs holds at the next request, also on a connection that is
 * already open. The records are written by the token store itself; the
 * clock is the test's own.
 */
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  setDefaultTimeout,
  setSystemTime,
  test,
} from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import type { ServerResponse } from "node:http";
import { connect, type Socket } from "node:net";
import { join } from "node:path";
import { Writable } from "node:stream";

import {
  limitAgentToken,
  mintAgentToken,
  revokeAgentToken,
  tokenStorePath,
} from "../../src/core/brain/secrets/index.ts";
import { restrictToOwner } from "../../src/core/runtime/index.ts";
import {
  JSONRPC_VERSION,
  loadHttpTransport,
  type HttpServerHandle,
} from "../../src/core/serving/index.ts";
import { MCP_ASSEMBLY } from "../../src/mcp/server.ts";
import { readTokenNote } from "../../src/mcp/token-access.ts";
import { fakeCredential } from "../helpers/fake-credentials.ts";
import { mcpHarness, type McpHarness } from "../helpers/in-process-mcp.ts";
import { tempDirs } from "../helpers/temp-dir.ts";
import { CLI_SPAWN_BUDGET_MS } from "../helpers/cli-timeout.ts";

// A brain is built on disk for each test, which a loaded machine makes slow.
setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

const READ_NOTE = readTokenNote("token_read_only");

const mkTemp = tempDirs();

type Json = Record<string, unknown>;
type Limits = Parameters<typeof mintAgentToken>[5];

const NOTE = "notes/lattice.md";
const HANDSHAKE = {
  protocolVersion: "2025-06-18",
  capabilities: {},
  clientInfo: { name: "test", version: "1" },
};

let h: McpHarness;
let handle: HttpServerHandle | null = null;

beforeEach(async () => {
  h = mcpHarness(mkTemp, { config: "agent_name: host" });
  await h.call("brain_create_note", {
    path: NOTE,
    frontmatter: { title: "Lattice widgets" },
    content: "Lattice widgets hold.",
  });
});

afterEach(async () => {
  setSystemTime();
  const running = handle;
  handle = null;
  await running?.close();
});

/** The stored name of the token this file calls `slug`. */
const stored = (slug: string): string => `mcp_token_${slug}`;
const mint = (slug: string, limits: Limits = {}): string =>
  mintAgentToken(h.vault, stored(slug), slug, h.configPath, restrictToOwner, limits).tokenMaterial;
const limit = (slug: string, change: NonNullable<Limits>): void => {
  limitAgentToken(h.vault, stored(slug), change, h.configPath, restrictToOwner);
};
const revoke = (slug: string): boolean =>
  revokeAgentToken(h.vault, stored(slug), h.configPath, restrictToOwner);

/** What the server writes to standard error. */
class Lines extends Writable {
  text = "";
  override _write(chunk: Buffer | string, _encoding: string, done: () => void): void {
    this.text += String(chunk);
    done();
  }
}

async function start(tokensRequired = true, apiKey?: string): Promise<Lines> {
  const stderr = new Lines();
  const { startHttp } = await loadHttpTransport();
  handle = await startHttp(
    MCP_ASSEMBLY,
    { vault: h.vault, configPath: h.configPath },
    { host: "127.0.0.1", port: 0, tokensRequired, stderr, ...(apiKey ? { apiKey } : {}) },
  );
  return stderr;
}

const rpc = (method: string, params: Json = {}): Json => ({
  jsonrpc: JSONRPC_VERSION,
  id: 1,
  method,
  params,
});
const toolCall = (name: string, args: Json): Json => rpc("tools/call", { name, arguments: args });
const append = (text: string): Json => toolCall("brain_append_note", { path: NOTE, content: text });
const search = (extra: Json = {}): Json =>
  toolCall("brain_search", { query: "lattice widgets", ...extra });

const headersOf = (key?: string): Record<string, string> => ({
  "content-type": "application/json",
  accept: "application/json",
  ...(key === undefined ? {} : { authorization: `Bearer ${key}` }),
});

/** One request on a connection of its own. */
async function post(body: unknown, key?: string): Promise<Response> {
  const headers = { ...headersOf(key), connection: "close" };
  return await fetch(handle!.url, { method: "POST", headers, body: JSON.stringify(body) });
}

/** `answered`, the code the call was refused with, or the HTTP status of a refused request. */
function verdictOf(status: number, body: string): string | number {
  if (status !== 200) return status;
  const answer = JSON.parse(body) as {
    readonly error?: { readonly message?: string; readonly data?: { readonly code?: string } };
    readonly result?: { readonly isError?: boolean };
  };
  if (answer.error !== undefined) return answer.error.data?.code ?? answer.error.message ?? "error";
  return answer.result?.isError === true ? "failed" : "answered";
}

async function verdict(body: unknown, key?: string): Promise<string | number> {
  const response = await post(body, key);
  return verdictOf(response.status, await response.text());
}

const note = (): string => readFileSync(join(h.vault, NOTE), "utf8");

describe("a token that may only read", () => {
  test("a search is answered, an append is refused by name and leaves the page as it was", async () => {
    const reader = mint("reader", { access: "read" });
    await start();
    const before = note();
    expect(await verdict(search(), reader)).toBe("answered");
    const refused = (await (await post(append("more"), reader)).json()) as {
      readonly error: { readonly message: string; readonly data: Json };
    };
    expect(refused.error.data).toEqual({ code: "token_read_only", tool: "brain_append_note" });
    expect(refused.error.message).toContain("brain_append_note");
    expect(refused.error.message).toContain("may only read");
    expect(note()).toBe(before);
  });

  test("of two operations of one tool the reading one is answered, the writing one refused", async () => {
    const reader = mint("reader", { access: "read" });
    await start();
    expect(await verdict(toolCall("brain_pulse", { op: "read" }), reader)).toBe("answered");
    const write = toolCall("brain_pulse", { op: "write", changes: [] });
    expect(await verdict(write, reader)).toBe("token_read_only");
  });

  test("a writing argument of a reading tool is refused", async () => {
    const reader = mint("reader", { access: "read" });
    await start();
    expect(await verdict(search({ reinforce: [NOTE] }), reader)).toBe("token_read_only");
  });

  test("a call packed into a batch or sent as a notification does not run", async () => {
    const reader = mint("reader", { access: "read" });
    await start();
    const before = note();
    const batch = (await (await post([append("in a batch")], reader)).json()) as Json;
    expect(batch["error"]).toBeDefined();
    const { id: _id, ...notification } = append("without an id");
    await (await post(notification, reader)).text();
    expect(note()).toBe(before);
  });

  test("an access nobody defined reads and does not write", async () => {
    const reader = mint("reader", { access: "read" });
    const path = tokenStorePath(h.vault, restrictToOwner);
    const map = readFileSync(path, "utf8");
    writeFileSync(path, map.replace('"access": "read"', '"access": "admin"'));
    expect(readFileSync(path, "utf8")).not.toBe(map);
    await start();
    expect(await verdict(search(), reader)).toBe("answered");
    expect(await verdict(append("more"), reader)).toBe("token_read_only");
  });

  test("the handshake says so in one sentence more; every other one gets the same bytes", async () => {
    const reader = mint("reader", { access: "read" });
    const writer = mint("writer");
    const ending = mint("ending", { expiresAt: "2100-01-01T00:00:00Z" });
    await start();
    const greet = async (key: string): Promise<string> =>
      await (await post(rpc("initialize", HANDSHAKE), key)).text();
    const plain = await greet(writer);
    expect(plain).not.toContain(READ_NOTE);
    const instructions = (text: string): string =>
      (JSON.parse(text) as { result: { instructions: string } }).result.instructions;
    const told = instructions(await greet(reader));
    expect(told.startsWith(`${READ_NOTE}\n\n`)).toBe(true);
    const untold = told.slice(READ_NOTE.length).trimStart();
    expect(untold.replaceAll("@reader", "@writer")).toBe(instructions(plain));
    expect((await greet(ending)).replaceAll("@ending", "@writer")).toBe(plain);
  });
});

describe("the end of a token", () => {
  const END = "2027-03-01T12:00:00Z";
  const endMs = Date.parse(END);

  test("it is answered immediately before the end and refused exactly at it", async () => {
    const ending = mint("ending", { expiresAt: END });
    await start();
    setSystemTime(new Date(endMs - 1));
    expect(await verdict(rpc("ping"), ending)).toBe("answered");
    setSystemTime(new Date(endMs));
    expect(await verdict(rpc("ping"), ending)).toBe(401);
  });

  test("an ended, a revoked and an unknown token get one and the same answer", async () => {
    const ended = mint("ended", { expiresAt: END });
    const revoked = mint("revoked", { access: "read" });
    mint("kept");
    await start();
    revoke("revoked");
    setSystemTime(new Date(endMs));
    const answers = [];
    for (const key of [ended, revoked, fakeCredential("o2bt_", "nobody-minted-this")]) {
      const response = await post(rpc("ping"), key);
      const headers = [...response.headers].filter(([name]) => name !== "date").toSorted();
      answers.push({ status: response.status, headers, body: await response.text() });
    }
    expect(answers[0]!.status).toBe(401);
    expect(answers[1]).toEqual(answers[0]!);
    expect(answers[2]).toEqual(answers[0]!);
  });

  test("a request without a credential stays refused once the only token has ended", async () => {
    mint("ending", { expiresAt: END });
    await start();
    setSystemTime(new Date(endMs));
    expect(await verdict(rpc("ping"))).toBe(401);
  });
});

describe("a limit changed while the server runs", () => {
  test("it holds at the next request and leaves the other token as it was", async () => {
    const first = mint("first");
    const second = mint("second");
    await start();
    expect(await verdict(append("one"), first)).toBe("answered");
    expect(await verdict(append("two"), second)).toBe("answered");
    limit("first", { access: "read" });
    const between = note();
    expect(await verdict(append("three"), first)).toBe("token_read_only");
    expect(note()).toBe(between);
    expect(await verdict(append("four"), second)).toBe("answered");
    limit("first", { access: "write" });
    expect(await verdict(append("five"), first)).toBe("answered");
  });

  test("the only limited token revoked: a request without a credential is refused", async () => {
    mint("reader", { access: "read" });
    await start();
    expect(await verdict(rpc("ping"))).toBe(401);
    revoke("reader");
    expect(await verdict(rpc("ping"))).toBe(401);
  });

  test("the only token without a limit revoked: a request without a credential is refused", async () => {
    const only = mint("only");
    await start();
    expect(await verdict(append("one"), only)).toBe("answered");
    revoke("only");
    const between = note();
    expect(await verdict(append("two"), only)).toBe(401);
    expect(await verdict(append("three"))).toBe(401);
    expect(note()).toBe(between);
    // The next token opens the server again, to its holder.
    expect(await verdict(append("four"), mint("next"))).toBe("answered");
  });
});

/** One TCP connection that carries one HTTP request after the other. */
class Kept {
  #received = "";
  #waiting: (() => void) | null = null;
  #closed = false;

  private constructor(readonly socket: Socket) {
    socket.setEncoding("utf8");
    socket.on("data", (text: string) => {
      this.#received += text;
      this.#waiting?.();
    });
    socket.on("close", () => {
      this.#closed = true;
      this.#waiting?.();
    });
    socket.on("error", () => {});
  }

  static async open(port: number): Promise<Kept> {
    const socket = connect(port, "127.0.0.1");
    await new Promise<void>((resolve, reject) => {
      socket.once("connect", resolve);
      socket.once("error", reject);
    });
    return new Kept(socket);
  }

  /** The head of a request whose body has `length` bytes. */
  head(key: string, length: number): void {
    const headers = { ...headersOf(key), host: "127.0.0.1", "content-length": String(length) };
    const lines = Object.entries(headers).map(([name, value]) => `${name}: ${value}`);
    this.socket.write(`POST / HTTP/1.1\r\n${lines.join("\r\n")}\r\n\r\n`);
  }

  /** The next answer on this connection. */
  async answer(): Promise<string | number> {
    for (;;) {
      const end = this.#received.indexOf("\r\n\r\n");
      if (end !== -1) {
        const head = this.#received.slice(0, end);
        const status = Number(/^HTTP\/1\.1 (\d{3})/u.exec(head)![1]);
        const body = bodyOf(head, this.#received.slice(end + 4));
        if (body !== null) {
          this.#received = body.rest;
          return verdictOf(status, body.text);
        }
      }
      if (this.#closed) throw new Error("the server closed the connection");
      await new Promise<void>((resolve) => {
        this.#waiting = resolve;
      });
      this.#waiting = null;
    }
  }

  async send(body: Json, key: string): Promise<string | number> {
    const text = JSON.stringify(body);
    this.head(key, Buffer.byteLength(text));
    this.socket.write(text);
    return await this.answer();
  }
}

/** The body of one answer and what follows it, or null while it is incomplete. */
function bodyOf(head: string, received: string): { text: string; rest: string } | null {
  const length = /^content-length: (\d+)$/imu.exec(head);
  if (length !== null) {
    const bytes = Buffer.from(received, "utf8");
    const size = Number(length[1]);
    if (bytes.length < size) return null;
    return {
      text: bytes.subarray(0, size).toString("utf8"),
      rest: bytes.subarray(size).toString("utf8"),
    };
  }
  const end = received.indexOf("0\r\n\r\n");
  if (end === -1) return null;
  const chunks = received.slice(0, end).split("\r\n");
  return { text: chunks.filter((_, at) => at % 2 === 1).join(""), rest: received.slice(end + 5) };
}

describe("a connection that is already open", () => {
  async function connected(key: string): Promise<{ kept: Kept; connections: () => number }> {
    let count = 0;
    handle!.server.on("connection", () => {
      count += 1;
    });
    const kept = await Kept.open(handle!.port);
    expect(await kept.send(rpc("initialize", HANDSHAKE), key)).toBe("answered");
    return { kept, connections: () => count };
  }

  test("a token narrowed after the handshake is refused its next write on the same connection", async () => {
    const token = mint("ada");
    await start();
    const { kept, connections } = await connected(token);
    expect(await kept.send(append("before"), token)).toBe("answered");
    limit("ada", { access: "read" });
    const before = note();
    expect(await kept.send(append("after"), token)).toBe("token_read_only");
    expect(await kept.send(search(), token)).toBe("answered");
    expect(note()).toBe(before);
    expect(connections()).toBe(1);
    kept.socket.destroy();
  });

  test("a token that ends or is revoked after the handshake is refused on the same connection", async () => {
    const end = Date.now() + 3_600_000;
    const ending = mint("ending", { expiresAt: new Date(end).toISOString() });
    const revoked = mint("revoked");
    await start();
    const { kept, connections } = await connected(ending);
    setSystemTime(new Date(end - 1000));
    expect(await kept.send(rpc("ping"), ending)).toBe("answered");
    expect(await kept.send(rpc("ping"), revoked)).toBe("answered");
    setSystemTime(new Date(end));
    expect(await kept.send(rpc("ping"), ending)).toBe(401);
    revoke("revoked");
    expect(await kept.send(rpc("ping"), revoked)).toBe(401);
    expect(connections()).toBe(1);
    kept.socket.destroy();
  });

  for (const [name, change, expected] of [
    ["narrowed", (): void => limit("ada", { access: "read" }), "token_read_only"],
    ["revoked", (): void => void revoke("ada"), 401],
  ] as const) {
    test(`a token ${name} while the body is still on its way is judged by what holds when the call starts`, async () => {
      const token = mint("ada");
      await start();
      const before = note();
      const kept = await Kept.open(handle!.port);
      const text = JSON.stringify(append("late"));
      const parsed = new Promise<ServerResponse>((resolve) => {
        handle!.server.prependOnceListener("request", (_req, res) => resolve(res));
      });
      kept.head(token, Buffer.byteLength(text));
      kept.socket.write(text.slice(0, 10));
      const response = await parsed;
      change();
      kept.socket.write(text.slice(10));
      expect(await kept.answer()).toBe(expected);
      // The body has arrived, so a refusal has nothing left to wait for.
      expect(response.writableEnded).toBe(true);
      expect(note()).toBe(before);
      kept.socket.destroy();
    });
  }
});

describe("the start of a server without the credential requirement", () => {
  const WARNING = /mcp_tokens_required/u;

  test("a limited token is named in one line, an ended one included", async () => {
    mint("reader", { access: "read", expiresAt: "2027-03-01T12:00:00Z" });
    setSystemTime(new Date("2027-04-01T00:00:00Z"));
    const { text } = await start(false);
    expect(text).toMatch(WARNING);
    expect(text.trimEnd().split("\n")).toHaveLength(1);
  });

  test("nothing is said with the requirement on, without a limit or once the token is revoked", async () => {
    mint("writer");
    expect((await start(false)).text).toBe("");
    await handle!.close();
    mint("reader", { access: "read" });
    expect((await start(true)).text).toBe("");
    await handle!.close();
    revoke("reader");
    expect((await start(false)).text).toBe("");
  });

  test("nothing is said when every request needs a credential anyway, by the shared key", async () => {
    mint("reader", { access: "read" });
    const { text } = await start(false, fakeCredential("sk-", "shared-operator-key"));
    expect(text).toBe("");
    expect(await verdict(rpc("ping"))).toBe(401);
  });

  test("a token map that cannot be read does not stop the start", async () => {
    mint("reader", { access: "read" });
    writeFileSync(tokenStorePath(h.vault, restrictToOwner), "not json");
    await start(false);
    expect(await verdict(rpc("ping"))).toBe("answered");
  });
});
