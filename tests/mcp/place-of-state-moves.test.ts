/**
 * A server that was running before this machine's state moved: a store
 * appeared and switched the machine, or a rollback took it back. The
 * server must follow the move, or it writes into a vault an operator
 * froze, and into a store nothing reads any more.
 */
import { afterEach, expect, setDefaultTimeout, test } from "bun:test";
import { spawn, spawnSync, type ChildProcessWithoutNullStreams } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { createInterface } from "node:readline";

import { CLI_SPAWN_BUDGET_MS } from "../helpers/cli-timeout.ts";

setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

const MAIN = join(import.meta.dir, "..", "..", "src", "cli", "main.ts");

class Machine {
  readonly home = mkdtempSync(join(tmpdir(), "o2b-state-moves-"));
  readonly vault = join(this.home, "vault");
  private readonly env = {
    ...process.env,
    HOME: this.home,
    USERPROFILE: this.home,
    XDG_STATE_HOME: join(this.home, "state"),
    XDG_DATA_HOME: join(this.home, "data"),
    XDG_CONFIG_HOME: join(this.home, "config"),
    XDG_CACHE_HOME: join(this.home, "cache"),
    LOCALAPPDATA: join(this.home, "local"),
    APPDATA: join(this.home, "roaming"),
    OPEN_SECOND_BRAIN_CONFIG: join(this.home, "config.yaml"),
    OPEN_SECOND_BRAIN_STORE_ROOT: join(this.home, "store"),
    O2B_DEVICE_ID: "dev-a",
  };
  private server: ChildProcessWithoutNullStreams | null = null;
  private readonly answers = new Map<number, ReturnType<typeof Promise.withResolvers<string>>>();
  private asked = 0;

  constructor(files: Record<string, string> = {}) {
    mkdirSync(this.vault);
    writeFileSync(this.env.OPEN_SECOND_BRAIN_CONFIG, `vault: ${this.vault}\nagent_name: t\n`);
    for (const [rel, text] of Object.entries(files)) {
      mkdirSync(dirname(join(this.vault, rel)), { recursive: true });
      writeFileSync(join(this.vault, rel), text);
    }
  }

  /** Another process of this machine. */
  o2b(...args: string[]): void {
    const run = spawnSync(process.execPath, [MAIN, ...args], { env: this.env, encoding: "utf8" });
    expect({ args, status: run.status, stderr: run.status === 0 ? "" : run.stderr }).toEqual({
      args,
      status: 0,
      stderr: "",
    });
  }

  private ask(method: string, params: unknown): Promise<string> {
    const id = ++this.asked;
    const answer = Promise.withResolvers<string>();
    this.answers.set(id, answer);
    this.server!.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`);
    return answer.promise;
  }

  async serve(): Promise<void> {
    this.server = spawn(process.execPath, [MAIN, "mcp", "--vault", this.vault], { env: this.env });
    let stderr = "";
    this.server.stderr.setEncoding("utf8").on("data", (text: string) => (stderr += text));
    // Every question still open ends with what the server said, not in a timeout.
    const ended = (why: string): void => {
      for (const answer of this.answers.values()) {
        answer.reject(new Error(`the server ended (${why}): ${stderr}`));
      }
    };
    this.server.once("error", (error) => ended(error.message));
    this.server.once("close", (code, signal) => ended(String(code ?? signal)));
    createInterface({ input: this.server.stdout }).on("line", (line) => {
      const { id } = JSON.parse(line) as { id?: number };
      if (id === undefined) return;
      this.answers.get(id)?.resolve(line);
      this.answers.delete(id);
    });
    const clientInfo = { name: "t", version: "1" };
    await this.ask("initialize", { protocolVersion: "2025-03-26", capabilities: {}, clientInfo });
  }

  /** The server's whole answer to one tool call. */
  call(name: string, args: unknown): Promise<string> {
    return this.ask("tools/call", { name, arguments: args });
  }

  async stop(): Promise<void> {
    const server = this.server;
    if (server !== null && server.exitCode === null) {
      const ended = new Promise((resolve) => server.once("exit", resolve));
      server.kill();
      await ended;
    }
    rmSync(this.home, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
}

let machine: Machine | null = null;
afterEach(async () => {
  await machine?.stop();
  machine = null;
});

test("a server started before the store exists refuses to write once the vault is frozen", async () => {
  machine = new Machine();
  await machine.serve();
  expect(await machine.call("brain_create_note", { path: "Notes/a.md", content: "a" })).toContain(
    "created",
  );
  machine.o2b("store", "init");
  machine.o2b("brain", "freeze", "--vault", machine.vault, "--reason", "hold");
  expect(await machine.call("brain_create_note", { path: "Notes/b.md", content: "b" })).toContain(
    "vault_frozen",
  );
  expect(existsSync(join(machine.vault, "Notes", "b.md"))).toBe(false);
  // Lifted, the same server writes again.
  machine.o2b("brain", "unfreeze", "--vault", machine.vault);
  await machine.call("brain_create_note", { path: "Notes/c.md", content: "c" });
  expect(existsSync(join(machine.vault, "Notes", "c.md"))).toBe(true);
});

test("a server started before a rollback writes the vault again, and sees its freeze", async () => {
  machine = new Machine({
    "Brain/_brain.yaml": "schema_version: 1\n",
    "Brain/pinned.md": "pinned before\n",
  });
  const inbox = join(machine.vault, "Brain", "inbox");
  const signals = (): string[] => (existsSync(inbox) ? readdirSync(inbox) : []);
  const record = (topic: string): Promise<string> =>
    machine!.call("brain_feedback", { topic, signal: "positive", principle: `Keep ${topic}.` });
  machine.o2b("store", "init");
  machine.o2b("brain", "migrate-store", "--vault", machine.vault);
  await machine.serve();
  expect(await record("while-switched")).toContain("sig-");
  expect(signals().join()).not.toContain("while-switched");
  machine.o2b("brain", "migrate-store", "--rollback", "--vault", machine.vault);
  await record("after-the-rollback");
  expect(signals().join()).toContain("after-the-rollback");
  machine.o2b("brain", "freeze", "--vault", machine.vault, "--reason", "hold");
  expect(await record("while-frozen")).toContain("vault_frozen");
  expect(signals().join()).not.toContain("while-frozen");
});
