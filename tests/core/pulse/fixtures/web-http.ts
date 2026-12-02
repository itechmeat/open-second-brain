/**
 * Shared pieces of the pulse web server and port tests: the machine
 * config, a run of free loopback ports, programs that hold a port,
 * readers of an event stream and a client that stalls on one. Every
 * listener and client a helper opens is handed to the caller's
 * `afterEach`/`afterAll` through {@link Listeners}.
 */
import { writeFileSync } from "node:fs";
import { connect } from "node:net";

/**
 * Write the machine config at `path`: an agent name and the given keys,
 * every value single-quoted as the config reader strips one pair.
 */
export function writeWebConfig(path: string, keys: Readonly<Record<string, string>>): void {
  const lines = ["agent_name: owner-agent"];
  for (const [key, value] of Object.entries(keys)) lines.push(`${key}: '${value}'`);
  writeFileSync(path, `${lines.join("\n")}\n`);
}

/** Something a test opened and must close. */
interface Closable {
  close(): unknown;
}

/** The listeners a test file opened; `closeAll` in its `afterEach`. */
export class Listeners {
  readonly #open: Closable[] = [];

  add<T extends Closable>(listener: T): T {
    this.#open.push(listener);
    return listener;
  }

  async closeAll(): Promise<void> {
    for (const l of this.#open.splice(0).reverse()) await l.close();
  }
}

/** A plain Bun server wrapped as a closable that stops at once. */
function closable(server: ReturnType<typeof Bun.serve>): Closable & { readonly port: number } {
  const port = server.port;
  if (typeof port !== "number") throw new Error("server bound without a port");
  return { port, close: () => server.stop(true) };
}

/** Whether every port of `ports` can be bound on the IPv4 loopback address now. */
function allFree(ports: ReadonlyArray<number>): boolean {
  const held: Array<ReturnType<typeof Bun.serve>> = [];
  try {
    for (const port of ports) {
      held.push(Bun.serve({ hostname: "127.0.0.1", port, fetch: () => new Response("") }));
    }
    return true;
  } catch {
    return false;
  } finally {
    for (const s of held) s.stop(true);
  }
}

/**
 * The first port of `count` consecutive free loopback ports, picked at
 * random below the range the system hands out for outgoing connections and
 * away from the product's default port.
 */
export function freePortRun(count: number): number {
  for (let attempt = 0; attempt < 50; attempt += 1) {
    const base = 20_000 + Math.floor(Math.random() * 9_000);
    const ports = Array.from({ length: count }, (_, i) => base + i);
    if (allFree(ports)) return base;
  }
  throw new Error(`no run of ${count} free loopback ports found`);
}

/** Another program on `port`: it answers every request with `body`. */
export function holdPort(listeners: Listeners, port: number, body = "another program") {
  return listeners.add(
    closable(
      Bun.serve({
        hostname: "127.0.0.1",
        port,
        fetch: () => new Response(body, { headers: { "content-type": "application/json" } }),
      }),
    ),
  );
}

/** The text of an event stream read until `done` holds for it or `ms` pass. */
export async function readStream(
  response: Response,
  done: (text: string) => boolean,
  ms = 5000,
): Promise<string> {
  const body = response.body;
  if (body === null) return "";
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let text = "";
  const deadline = Date.now() + ms;
  try {
    while (!done(text) && Date.now() < deadline) {
      const left = deadline - Date.now();
      let timer: ReturnType<typeof setTimeout> | undefined;
      let chunk: Awaited<ReturnType<typeof reader.read>> | null;
      try {
        // oxlint-disable-next-line no-await-in-loop -- one chunk at a time, each raced against what is left
        chunk = await Promise.race([
          reader.read().catch(() => null),
          new Promise<null>((r) => {
            timer = setTimeout(() => r(null), left);
          }),
        ]);
      } finally {
        clearTimeout(timer);
      }
      if (chunk === null || chunk.done) break;
      text += decoder.decode(chunk.value, { stream: true });
    }
  } finally {
    await reader.cancel().catch(() => undefined);
  }
  return text;
}

/** Whether the event stream of `response` ends within `ms`; what arrives meanwhile is read and dropped. */
export async function streamEnds(response: Response, ms = 5000): Promise<boolean> {
  const body = response.body;
  if (body === null) return true;
  const reader = body.getReader();
  const deadline = Date.now() + ms;
  try {
    while (Date.now() < deadline) {
      const left = deadline - Date.now();
      // oxlint-disable-next-line no-await-in-loop -- one chunk at a time until the end
      let timer: ReturnType<typeof setTimeout> | undefined;
      let chunk: "end" | "chunk" | "wait";
      try {
        // oxlint-disable-next-line no-await-in-loop -- one chunk at a time, each raced against what is left
        chunk = await Promise.race([
          reader.read().then(
            (c): "end" | "chunk" => (c.done ? "end" : "chunk"),
            (): "end" => "end",
          ),
          new Promise<"wait">((r) => {
            timer = setTimeout(() => r("wait"), left);
          }),
        ]);
      } finally {
        clearTimeout(timer);
      }
      if (chunk === "end") return true;
      if (chunk === "wait") return false;
    }
    return false;
  } finally {
    await reader.cancel().catch(() => undefined);
  }
}

/**
 * A client of `/events` at the loopback `port` that sends its request and
 * then never reads the answer, as a stalled reader does. Handed to
 * `listeners`, so the test's `afterEach` closes it.
 */
export function stalledEventsClient(
  listeners: Listeners,
  port: number,
): { dropped(): boolean; close(): void } {
  let dropped = false;
  const socket = connect(port, "127.0.0.1", () => {
    socket.write(`GET /events HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\n\r\n`);
    socket.pause();
  });
  socket.on("error", () => {
    dropped = true;
  });
  socket.on("close", () => {
    dropped = true;
  });
  return listeners.add({
    dropped: () => dropped,
    close: () => {
      socket.destroy();
    },
  });
}

/** The revisions an event stream's text names, in order. */
export function revisionsOf(text: string): number[] {
  return [...text.matchAll(/^data: \{"revision":(\d+)\}$/gm)].map((m) => Number(m[1]));
}
