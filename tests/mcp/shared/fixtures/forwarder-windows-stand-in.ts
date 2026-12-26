/**
 * The command line of a code root made for the tests of the forwarder for
 * Windows: copied to `<root>/src/cli/main.ts`, so it imports nothing of the
 * product. As `mcp shared serve` it is a shared process on a named pipe with an
 * address file; with every other words it is the ordinary command, a server on
 * its standard handles.
 *
 * `<root>/plan.json` holds what the first starts of a shared process do instead
 * of serving, one entry per start. Every start and every hello is written down
 * in the root as one line of JSON.
 */

import { randomBytes } from "node:crypto";
import { appendFileSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { join } from "node:path";

type Frame = Record<string, unknown>;

const root = join(import.meta.dir, "..", "..");
const words = process.argv.slice(2);
const serves = words[0] === "mcp" && words[1] === "shared" && words[2] === "serve";

const record = (file: string, entry: object): void =>
  appendFileSync(join(root, file), `${JSON.stringify(entry)}\n`);

/** Answer one frame through `write`; `hold` is never answered and `crash` ends the process. */
function serve(frame: Frame, write: (line: string) => void): void {
  if (frame["method"] === "crash") process.kill(process.pid, "SIGKILL");
  if (frame["id"] === undefined || frame["method"] === "hold") return;
  const after = Number((frame["params"] as Frame | undefined)?.["after"] ?? 0);
  const answer = (): void =>
    write(
      `${JSON.stringify({ jsonrpc: "2.0", id: frame["id"], result: { pid: process.pid, serves, words } })}\n`,
    );
  if (after > 0) setTimeout(answer, after);
  else answer();
}

/** Hand every whole line of `chunk` and what came before it to `take`; the rest, at the end too. */
function lines(take: (line: string) => void): { add(chunk: Uint8Array): void; rest(): string } {
  const decoder = new TextDecoder();
  let buffer = "";
  return {
    add(chunk) {
      buffer += decoder.decode(chunk, { stream: true });
      const whole = buffer.split("\n");
      buffer = whole.pop() ?? "";
      for (const line of whole) take(line);
    },
    rest: () => buffer,
  };
}

record("commands.jsonl", {
  words,
  serves,
  pid: process.pid,
  cwd: process.cwd(),
  flags: process.execArgv,
  names: Object.keys(process.env),
  timer: process.env["BUN_GC_TIMER_DISABLE"] ?? null,
});

if (serves) {
  const starts = readFileSync(join(root, "commands.jsonl"), "utf8")
    .split("\n")
    .filter((line) => line.includes('"serves":true')).length;
  const plan = JSON.parse(readFileSync(join(root, "plan.json"), "utf8")) as ReadonlyArray<
    number | "killed" | { readonly after: number }
  >;
  const how = plan[starts - 1];
  if (how === "killed") process.kill(process.pid, "SIGKILL");
  if (typeof how === "number") process.exit(how);
  if (typeof how === "object") Bun.sleepSync(how.after);

  const address = words[words.indexOf("--socket") + 1]!;
  const word = randomBytes(16).toString("hex");
  const pipe = `\\\\.\\pipe\\o2b-${randomBytes(16).toString("hex")}`;
  let open = 0;
  const server = createServer({ allowHalfOpen: true }, (conn) => {
    let welcomed = false;
    open += 1;
    conn.on("error", () => {});
    conn.on("close", () => {
      open -= 1;
      if (open === 0) setTimeout(() => open === 0 && process.exit(0), 2000);
    });
    let running = 0;
    let ending = false;
    const write = (line: string): void => {
      running -= 1;
      conn.write(line);
      if (ending && running === 0) conn.end();
    };
    const reader = lines((line) => {
      if (line === "\u0004") {
        record("ends.jsonl", { pid: process.pid });
        ending = true;
        if (running === 0) conn.end();
        return;
      }
      const frame = JSON.parse(line) as Frame;
      if (!welcomed) {
        record("hellos.jsonl", frame);
        if (frame["o2b_door"] !== word) {
          conn.end('{"o2b_refused":"door","message":"no word"}\n');
          return;
        }
        welcomed = true;
        conn.write('{"o2b_welcome":1}\n');
        return;
      }
      if (frame["id"] !== undefined && frame["method"] !== "hold") running += 1;
      serve(frame, write);
    });
    conn.on("data", (chunk) => reader.add(chunk));
  });
  server.listen(pipe, () => {
    const made = `${address}.${process.pid}.tmp`;
    writeFileSync(made, `${pipe}\n${word}\n`);
    // A forwarder that reads the old file keeps it for a moment.
    for (let tried = 1; ; tried += 1) {
      try {
        renameSync(made, address);
        break;
      } catch (error) {
        if (tried === 100) throw error;
        Bun.sleepSync(10);
      }
    }
    // Nobody may ever come: the test that asked for it is over then.
    setTimeout(() => open === 0 && process.exit(0), 10_000);
  });
} else if (words.includes("--probe")) {
  process.exit(7);
} else {
  const reader = lines((line) => {
    serve(JSON.parse(line) as Frame, (answer) => void process.stdout.write(answer));
  });
  for await (const chunk of Bun.stdin.stream()) reader.add(chunk);
  if (reader.rest() !== "") {
    serve(JSON.parse(reader.rest()) as Frame, (answer) => void process.stdout.write(answer));
  }
  record("ends.jsonl", { pid: process.pid });
}
