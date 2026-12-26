/**
 * A small tool server for the tests of the connection check. Its last
 * argument is the JSON of a {@link WireServerScript}: what it lists, what it
 * writes besides, and how it ends. The variables it reads by name come from
 * the registration under test.
 */
import { appendFileSync, writeFileSync } from "node:fs";
import { createInterface } from "node:readline";

export interface WireServerScript {
  /** The names of each page of `tools/list`. */
  readonly pages?: ReadonlyArray<ReadonlyArray<string>>;
  /** Name every page as followed by another one, forever. */
  readonly endless?: boolean;
  /** Lines written to standard output before anything is read. */
  readonly noise?: ReadonlyArray<string>;
  /** Bytes of one line without an end, written before anything is read. */
  readonly flood?: number;
  /** End with this code before anything is read. */
  readonly exit?: number;
  /** Lines of the error output; `{NAME}` and `{NAME:form}` stand for a variable. */
  readonly errors?: ReadonlyArray<string>;
  /** The method that gets no answer, and none after it. */
  readonly silentFrom?: string;
  /** Refuse this method with an error answer. */
  readonly refuse?: string;
  /** Start a program that stays, and write its process id and this one's to this file. */
  readonly lingerPidFile?: string;
  /** Stay after the end of the input and after SIGTERM. */
  readonly stubborn?: boolean;
  /** Append each message read to this file, one per line. */
  readonly heardFile?: string;
  /** Write the folder and the named variables this server got to this file. */
  readonly started?: { readonly file: string; readonly names: ReadonlyArray<string> };
  /** Ask the client this before the answer to `initialize`. */
  readonly asks?: string;
}

const FORMS: Readonly<Record<string, (value: string) => string>> = {
  base64: (value) => Buffer.from(value).toString("base64"),
  basic: (value) => Buffer.from(`user:${value}`).toString("base64"),
  hex: (value) => Buffer.from(value).toString("hex"),
  uri: (value) => encodeURIComponent(value),
  json: (value) => JSON.stringify(value).slice(1, -1),
  upper: (value) => value.toUpperCase(),
  head: (value) => value.slice(0, 12),
  tail: (value) => value.slice(-12),
};

/** `line` with each `{NAME}` and `{NAME:form}` replaced by the variable, in that form. */
function filled(line: string): string {
  return line.replace(/\{([A-Z_]+)(?::([a-z0-9]+))?\}/g, (_, name: string, form?: string) => {
    const value = process.env[name] ?? "";
    return form === undefined ? value : FORMS[form]!(value);
  });
}

/** Be the server of `script`. */
export function serve(script: WireServerScript): void {
  const say = (message: Record<string, unknown>): void => {
    process.stdout.write(`${JSON.stringify({ jsonrpc: "2.0", ...message })}\n`);
  };
  if (script.started !== undefined) {
    const seen = script.started.names.map((name) => [name, process.env[name] ?? null]);
    writeFileSync(
      script.started.file,
      JSON.stringify({ cwd: process.cwd(), env: Object.fromEntries(seen) }),
    );
  }
  if (script.lingerPidFile !== undefined) {
    const staying = Bun.spawn([process.execPath, "-e", "setInterval(() => {}, 1000)"], {
      stdin: "ignore",
      stdout: "inherit",
      stderr: "inherit",
    });
    staying.unref();
    writeFileSync(script.lingerPidFile, `${staying.pid} ${process.pid}`);
  }
  for (const line of script.errors ?? []) process.stderr.write(`${filled(line)}\n`);
  for (const line of script.noise ?? []) process.stdout.write(`${filled(line)}\n`);
  if (script.flood !== undefined) process.stdout.write("x".repeat(script.flood));
  if (script.exit !== undefined) process.exit(script.exit);
  if (script.stubborn === true) {
    process.on("SIGTERM", () => {});
    setInterval(() => {}, 1000);
  }
  const pages = script.pages ?? [[]];
  let silent = false;
  createInterface({ input: process.stdin }).on("line", (line) => {
    if (script.heardFile !== undefined) appendFileSync(script.heardFile, `${line}\n`);
    const { id, method, params } = JSON.parse(line) as {
      id?: number;
      method?: string;
      params?: { cursor?: string };
    };
    if (method === undefined || id === undefined) return;
    silent ||= method === script.silentFrom;
    if (silent) return;
    if (method === script.refuse) {
      say({ id, error: { code: -32000, message: filled("no entry for {SERVER_LOGIN}") } });
      return;
    }
    if (method === "initialize") {
      if (script.asks !== undefined) say({ id: "from-the-server", method: script.asks });
      say({ method: "notifications/message", params: { level: "info", data: "starting" } });
      say({
        id,
        result: {
          protocolVersion: "2025-06-18",
          capabilities: { tools: {} },
          serverInfo: { name: "small", version: "1" },
        },
      });
      return;
    }
    const page = Number(params?.cursor ?? "0");
    const more = script.endless === true || page + 1 < pages.length;
    const tools = (pages[page] ?? []).map((name) => ({ name, inputSchema: { type: "object" } }));
    say({ id, result: { tools, ...(more ? { nextCursor: String(page + 1) } : {}) } });
  });
}

if (import.meta.main) serve(JSON.parse(process.argv.at(-1)!) as WireServerScript);
