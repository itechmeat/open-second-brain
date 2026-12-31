/** A tool server of a build, spoken to over its standard input and output. */
import { join } from "node:path";

import type { ServerFact } from "./facts.ts";
import { projectFolder, type Place } from "./place.ts";

const PROTOCOL = "2025-06-18";
const ANSWER_SECONDS = 60;

export interface ServerClient {
  /** The answer to a request; an error of the server is thrown with its words. */
  ask(method: string, params?: Readonly<Record<string, unknown>>): Promise<Record<string, unknown>>;
  close(): Promise<void>;
}

/** Starts `o2b mcp` with `args`; the caller closes it. */
export function startServer(
  place: Place,
  args: readonly string[],
  env: Readonly<Record<string, string>> = {},
): ServerClient {
  const child = place.start([join(place.build, "scripts/o2b"), "mcp", ...args], {
    cwd: projectFolder(place),
    env: { CLAUDE_PLUGIN_ROOT: place.build, ...env },
  });
  const lines = child.stdout.pipeThrough(new TextDecoderStream()).getReader();
  const complaints = new Response(child.stderr).text();
  let buffer = "";
  let sent = 0;

  const nextLine = async (): Promise<string> => {
    for (;;) {
      const end = buffer.indexOf("\n");
      if (end >= 0) {
        const line = buffer.slice(0, end);
        buffer = buffer.slice(end + 1);
        return line;
      }
      const { done, value } = await lines.read();
      if (done) {
        const said = (await complaints).trim().slice(-400);
        throw new Error(`the server ${args.join(" ")} ended: ${said}`);
      }
      buffer += value;
    }
  };
  const send = (message: Readonly<Record<string, unknown>>): void => {
    child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", ...message })}\n`);
    void child.stdin.flush();
  };

  return {
    async ask(method, params = {}) {
      const id = ++sent;
      const timer = setTimeout(() => child.kill("SIGKILL"), ANSWER_SECONDS * 1000);
      try {
        send({ id, method, params });
        for (;;) {
          const message = JSON.parse(await nextLine()) as {
            readonly id?: number;
            readonly result?: Record<string, unknown>;
            readonly error?: { readonly message: string };
          };
          if (message.id !== id) continue;
          if (message.error !== undefined) throw new Error(`${method}: ${message.error.message}`);
          if (method === "initialize") send({ method: "notifications/initialized" });
          return message.result ?? {};
        }
      } finally {
        clearTimeout(timer);
      }
    },
    async close() {
      await child.stdin.end();
      const timer = setTimeout(() => child.kill("SIGKILL"), 5000);
      await child.exited;
      clearTimeout(timer);
    },
  };
}

export const INITIALIZE = {
  protocolVersion: PROTOCOL,
  capabilities: {},
  clientInfo: { name: "benchmark", version: "1" },
} as const;

export interface WireTool {
  readonly name: string;
  readonly [field: string]: unknown;
}

/** What a server tells a host when it connects. */
export async function greet(
  client: ServerClient,
): Promise<{ readonly instructions: string; readonly tools: readonly WireTool[] }> {
  const { instructions } = await client.ask("initialize", INITIALIZE);
  const { tools } = await client.ask("tools/list");
  return {
    instructions: typeof instructions === "string" ? instructions : "",
    tools: tools as readonly WireTool[],
  };
}

/** Starts a server, reads what it tells a host, and ends it. */
export async function readServer(
  place: Place,
  args: readonly string[],
  env: Readonly<Record<string, string>> = {},
): Promise<{ readonly instructions: string; readonly tools: readonly WireTool[] }> {
  const client = startServer(place, args, env);
  try {
    return await greet(client);
  } finally {
    await client.close();
  }
}

export const serverFact = (
  name: string,
  { instructions, tools }: Awaited<ReturnType<typeof readServer>>,
): ServerFact => ({ name, instructions, tools: tools.map((tool) => tool.name) });
