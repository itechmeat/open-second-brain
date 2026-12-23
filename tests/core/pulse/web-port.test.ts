/**
 * The port rule of the pulse web page (design D13, "Port rule" and
 * "Proof"): the remembered port first, then the default and the next nine,
 * then a port the system chooses; a taken port is this product only when
 * its occupant answers the challenge with the proof of the same store and
 * the same secret. The tests run the rule from a base port of their own,
 * a free run of loopback ports, never the product's default port.
 */
import { afterEach, describe, expect, test } from "bun:test";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";

import { parsePulseWebShell } from "../../../src/core/pages/pulse/web-page.ts";
import {
  PULSE_WEB_PORT_FILE,
  PULSE_WEB_SECRET_FILE,
  provesSameProduct,
  pulseWebPortCandidates,
  readOrCreateWebSecret,
  readRememberedPort,
  startPulseWeb,
  type PulseWebStart,
} from "../../../src/core/pages/pulse/web-port.ts";
import {
  PULSE_WEB_CHALLENGE_HEADER,
  PULSE_WEB_PROTOCOL,
  PulseWebRevision,
  pulseStoreFingerprint,
} from "../../../src/core/pages/pulse/web-server.ts";
import {
  PULSE_WEB_PORT,
  webAddress,
  type PulseWebSettings,
} from "../../../src/core/pages/pulse/web-settings.ts";
import { tempDirs } from "../../helpers/temp-dir.ts";
import { untilAsync } from "./fixtures/watch.ts";
import { webBody } from "./fixtures/web-boards.ts";
import { Listeners, freePortRun, holdPort } from "./fixtures/web-http.ts";
import { pageToken } from "./fixtures/web-token.ts";

const listeners = new Listeners();
afterEach(() => listeners.closeAll());
const mkTemp = tempDirs();

const SHELL = parsePulseWebShell(
  "<!doctype html><html><head><style>p{}</style></head><body><script>void 0;</script></body></html>",
);
const LOOPBACK: PulseWebSettings = {
  enabled: true,
  bind: "127.0.0.1",
  hosts: [],
  token: null,
  refusal: null,
};

interface Store {
  readonly storeId: string;
  readonly deviceStateDir: string;
}

const newStore = (storeId = "store-one"): Store => ({
  storeId,
  deviceStateDir: mkTemp("pulse-web-port-"),
});

const pulseDir = (store: Store): string => join(store.deviceStateDir, "pulse");

async function start(
  store: Store,
  basePort: number,
  settings: PulseWebSettings = LOOPBACK,
): Promise<PulseWebStart> {
  const result = await startPulseWeb({
    store,
    settings,
    board: () => webBody([]),
    revision: new PulseWebRevision(),
    shell: SHELL,
    basePort,
  });
  if (result.kind === "bound") listeners.add(result.listener);
  return result;
}

const boundPort = (result: PulseWebStart): number => {
  if (result.kind !== "bound") throw new Error(`expected a bound listener, got ${result.kind}`);
  return result.port;
};

describe("candidates", () => {
  test("the remembered port, then 7857 to 7866, then the system's choice", () => {
    const run = Array.from({ length: 10 }, (_, i) => PULSE_WEB_PORT + i);
    expect(PULSE_WEB_PORT).toBe(7857);
    expect(pulseWebPortCandidates(null)).toEqual([...run, 0]);
    expect(pulseWebPortCandidates(7859)).toEqual([7859, ...run.filter((p) => p !== 7859), 0]);
    expect(pulseWebPortCandidates(41000)).toEqual([41000, ...run, 0]);
    expect(pulseWebPortCandidates(null, 20000)).toEqual([
      ...Array.from({ length: 10 }, (_, i) => 20000 + i),
      0,
    ]);
  });
});

describe("the port rule", () => {
  test("another program on the first port moves the service to the next and is left alone", async () => {
    const base = freePortRun(11);
    const other = holdPort(listeners, base);
    const result = await start(newStore(), base);
    expect(boundPort(result)).toBe(base + 1);
    if (result.kind === "bound") expect(result.address).toBe(webAddress("127.0.0.1", base + 1));
    expect(await (await fetch(`http://127.0.0.1:${other.port}/`)).text()).toBe("another program");
  });

  test("the remembered port is tried first and the bound port is remembered", async () => {
    const base = freePortRun(11);
    const store = newStore();
    mkdirSync(pulseDir(store), { recursive: true });
    writeFileSync(join(pulseDir(store), PULSE_WEB_PORT_FILE), `${base + 3}\n`);
    expect(readRememberedPort(pulseDir(store))).toBe(base + 3);
    expect(boundPort(await start(store, base))).toBe(base + 3);
    const fresh = newStore();
    expect(boundPort(await start(fresh, base))).toBe(base);
    expect(readRememberedPort(pulseDir(fresh))).toBe(base);
  });

  test("the tenth move binds the last port of the run, and past it the system chooses", async () => {
    const base = freePortRun(11);
    for (let p = base; p < base + 9; p += 1) holdPort(listeners, p);
    expect(boundPort(await start(newStore(), base))).toBe(base + 9);
    const store = newStore();
    const chosen = boundPort(await start(store, base));
    expect(chosen).toBeGreaterThan(0);
    expect(chosen < base || chosen > base + 9).toBe(true);
    expect(readRememberedPort(pulseDir(store))).toBe(chosen);
  });

  // The start of a service that holds the store's claim never defers to a
  // port's occupant: one that proves to be this product for this store (a
  // former service of the store) is left alone, named, and passed over.
  test("a start for the same store takes the next port and names the one it proved", async () => {
    const base = freePortRun(11);
    const store = newStore();
    const first = boundPort(await start(store, base));
    const second = await start(store, base);
    expect(second.kind).toBe("bound");
    if (second.kind !== "bound") return;
    expect(second.port).toBe(base + 1);
    expect(second.proven).toEqual([first]);
    expect((await fetch(`http://127.0.0.1:${first}/health`)).status).toBe(200);
  });

  test("with a token set, the proof still holds and the start still takes the next port", async () => {
    const base = freePortRun(11);
    const store = newStore();
    const withToken: PulseWebSettings = { ...LOOPBACK, token: pageToken("s3cret") };
    const first = boundPort(await start(store, base, withToken));
    expect((await fetch(`http://127.0.0.1:${first}/board.json`)).status).toBe(401);
    const second = await start(store, base, withToken);
    expect(second).toMatchObject({ kind: "bound", port: base + 1, proven: [first] });
  });

  test("the same store id with another secret, or another store with the same secret, is not this product", async () => {
    const base = freePortRun(11);
    const store = newStore("store-one");
    expect(boundPort(await start(store, base))).toBe(base);
    expect(boundPort(await start(newStore("store-one"), base))).toBe(base + 1);
    const sameSecret: Store = { storeId: "store-two", deviceStateDir: store.deviceStateDir };
    expect(boundPort(await start(sameSecret, base))).toBe(base + 2);
  });

  test("a program that names the product without a valid proof is not the product", async () => {
    const base = freePortRun(11);
    const health = (proof: string | null) =>
      JSON.stringify({
        product: "open-second-brain",
        protocol: PULSE_WEB_PROTOCOL,
        version: "0.0.0",
        instance: "another-program-0001",
        store: pulseStoreFingerprint("store-one"),
        proof,
      });
    holdPort(listeners, base, health(null));
    holdPort(listeners, base + 1, health(Buffer.alloc(32, 1).toString("base64")));
    holdPort(listeners, base + 2, "{ not json");
    expect(boundPort(await start(newStore("store-one"), base))).toBe(base + 3);
  });

  test("an answer relayed from another port does not verify, and the start binds a port of its own", async () => {
    const base = freePortRun(11);
    const store = newStore("store-one");
    // The genuine listener of the store, on a port the start tries after the relay's.
    const genuine = boundPort(await start(store, base + 5));
    rmSync(join(pulseDir(store), PULSE_WEB_PORT_FILE));
    // An impostor on the first port passes the challenge on to the genuine listener.
    const relay = Bun.serve({
      hostname: "127.0.0.1",
      port: base,
      fetch: async (req) => {
        const nonce = req.headers.get(PULSE_WEB_CHALLENGE_HEADER) ?? "";
        const res = await fetch(`http://127.0.0.1:${genuine}/health`, {
          headers: { Host: `127.0.0.1:${genuine}`, [PULSE_WEB_CHALLENGE_HEADER]: nonce },
        });
        return new Response(await res.text(), {
          headers: { "content-type": "application/json" },
        });
      },
    });
    listeners.add({ close: () => relay.stop(true) });
    const secret = readOrCreateWebSecret(pulseDir(store));
    expect(
      await provesSameProduct({ bind: "127.0.0.1", port: genuine, storeId: "store-one", secret }),
    ).toBe(true);
    expect(
      await provesSameProduct({ bind: "127.0.0.1", port: base, storeId: "store-one", secret }),
    ).toBe(false);
    expect(boundPort(await start(store, base))).toBe(base + 1);
  });

  test("a reply longer than 4096 bytes is not this product, and no more of it is read", async () => {
    const base = freePortRun(1);
    let cancelled = false;
    const chunk = new TextEncoder().encode(" ".repeat(1024));
    const endless = Bun.serve({
      hostname: "127.0.0.1",
      port: base,
      fetch: () =>
        new Response(
          new ReadableStream<Uint8Array>({
            async pull(controller) {
              await Bun.sleep(1);
              controller.enqueue(chunk);
            },
            cancel() {
              cancelled = true;
            },
          }),
          { headers: { "content-type": "application/json" } },
        ),
    });
    listeners.add({ close: () => endless.stop(true) });
    const started = Date.now();
    const proven = await provesSameProduct({
      bind: "127.0.0.1",
      port: base,
      storeId: "store-one",
      secret: new Uint8Array(32),
      timeoutMs: 5000,
    });
    expect(proven).toBe(false);
    expect(Date.now() - started).toBeLessThan(2000);
    expect(await untilAsync(async () => cancelled, 2000)).toBe(true);
  });

  test("the challenge is answered only by the same store and secret", async () => {
    const base = freePortRun(11);
    const store = newStore("store-one");
    const port = boundPort(await start(store, base));
    const secret = readOrCreateWebSecret(pulseDir(store));
    const ask = (storeId: string, key: Uint8Array) =>
      provesSameProduct({ bind: "127.0.0.1", port, storeId, secret: key });
    expect(await ask("store-one", secret)).toBe(true);
    expect(await ask("store-two", secret)).toBe(false);
    expect(await ask("store-one", new Uint8Array(32))).toBe(false);
  });
});

describe("the secret and the refusals", () => {
  test("the secret is 32 bytes in a file of mode 0600 inside a directory of mode 0700, and kept", () => {
    const store = newStore();
    const dir = pulseDir(store);
    const secret = readOrCreateWebSecret(dir);
    const path = join(dir, PULSE_WEB_SECRET_FILE);
    expect(existsSync(path)).toBe(true);
    expect(secret.length).toBe(32);
    expect(readFileSync(path).equals(Buffer.from(secret))).toBe(true);
    if (process.platform !== "win32") {
      expect(statSync(path).mode & 0o777).toBe(0o600);
      expect(statSync(dir).mode & 0o777).toBe(0o700);
    }
    expect(readOrCreateWebSecret(dir)).toEqual(secret);
  });

  test("a pulse folder made earlier with a wider mode is narrowed to 0700 with the secret", () => {
    const dir = pulseDir(newStore());
    mkdirSync(dir, { recursive: true, mode: 0o755 });
    chmodSync(dir, 0o755);
    readOrCreateWebSecret(dir);
    if (process.platform !== "win32") {
      expect(statSync(dir).mode & 0o777).toBe(0o700);
      expect(statSync(join(dir, PULSE_WEB_SECRET_FILE)).mode & 0o777).toBe(0o600);
    }
  });

  test("off binds nothing", async () => {
    const result = await start(newStore(), freePortRun(1), { ...LOOPBACK, enabled: false });
    expect(result).toEqual({ kind: "off" });
  });

  test("an address that cannot be bound is listener-failed, not thrown", async () => {
    const result = await start(newStore(), freePortRun(1), {
      enabled: true,
      bind: "192.0.2.10",
      hosts: [],
      token: pageToken("s3cret"),
      refusal: null,
    });
    expect(result.kind).toBe("listener-failed");
  });
});
