/**
 * The pulse web page's listener (design D13): four routes, GET and HEAD
 * only, the refusals in their order, the headers exactly, the event
 * stream and the revision counter. Every listener binds the IPv4 loopback
 * address on a port the system chooses and is closed after its test.
 */
import { afterEach, describe, expect, test } from "bun:test";
import { randomBytes } from "node:crypto";

import {
  parsePulseWebShell,
  pulseWebCsp,
  cspHash,
} from "../../../src/core/pages/pulse/web-page.ts";
import { loadPulseWebApp } from "../../../src/core/pages/pulse/web-app.ts";
import { OPEN_SECOND_BRAIN_VERSION } from "../../../src/core/version.ts";
import {
  PULSE_WEB_CHALLENGE_HEADER,
  PULSE_WEB_PROTOCOL,
  PulseWebRevision,
  pulseHealthProof,
  pulseStoreFingerprint,
  servePulseWeb,
  type PulseWebServeOptions,
} from "../../../src/core/pages/pulse/web-server.ts";
import { startPulseWeb } from "../../../src/core/pages/pulse/web-port.ts";
import { tempDirs } from "../../helpers/temp-dir.ts";
import {
  hostileBoard,
  oneProject,
  recordStrings,
  webBody,
  webGroup,
  webItem,
} from "./fixtures/web-boards.ts";
import { untilAsync } from "./fixtures/watch.ts";
import { Listeners, readStream, revisionsOf, stalledEventsClient } from "./fixtures/web-http.ts";
import { pageToken } from "./fixtures/web-token.ts";

const listeners = new Listeners();
afterEach(() => listeners.closeAll());
const mkTemp = tempDirs();

const SHELL = parsePulseWebShell(
  '<!doctype html><html lang="en"><head><style>body { color: #1f1f1f; }</style></head>' +
    '<body><main id="board"></main><script>"use strict"; void 0;</script></body></html>',
);
const SECRET = new Uint8Array(32).fill(7);
const BODY = webBody([
  webGroup({
    id: "p-o2b",
    name: "open-second-brain",
    items: [webItem({ id: "i1", token: "o2b1" })],
  }),
]);
const TOKEN = pageToken("s3cret");
const ROUTES = ["/", "/board.json", "/events", "/health"] as const;

const serveOptions = (): PulseWebServeOptions => ({
  bind: "127.0.0.1",
  port: 0,
  hosts: [],
  token: null,
  storeId: "store-one",
  secret: SECRET,
  shell: SHELL,
  board: () => BODY,
  revision: new PulseWebRevision(),
});

function serve(over: Partial<PulseWebServeOptions> = {}) {
  let boardCalls = 0;
  const revision = over.revision ?? new PulseWebRevision();
  const listener = listeners.add(
    servePulseWeb({
      bind: "127.0.0.1",
      port: 0,
      hosts: [],
      token: null,
      storeId: "store-one",
      secret: SECRET,
      shell: SHELL,
      board: () => {
        boardCalls += 1;
        return BODY;
      },
      keepAliveMs: 40,
      ...over,
      revision,
    }),
  );
  const origin = `http://127.0.0.1:${listener.port}`;
  const get = (path: string, init: RequestInit = {}) => fetch(`${origin}${path}`, init);
  return { listener, revision, origin, get, boardCalls: () => boardCalls };
}

/**
 * Transport headers the runtime adds by itself. Bun 1.5 names `connection`
 * on the answer to a HEAD and not on the one to a GET.
 */
const TRANSPORT = new Set(["connection", "date", "content-length", "transfer-encoding"]);

/** A response's headers, names lower-cased, without the runtime's transport headers. */
function headersOf(res: Response): Record<string, string> {
  const out: Record<string, string> = {};
  res.headers.forEach((value, name) => {
    if (!TRANSPORT.has(name)) out[name] = value;
  });
  return out;
}

/** The answer's body, a stream read briefly and dropped. */
async function bodyOf(res: Response): Promise<string> {
  if (res.headers.get("content-type")?.startsWith("text/event-stream")) {
    return readStream(res, (t) => t.includes("\n\n"), 2000);
  }
  return res.text();
}

describe("the four routes", () => {
  test("/ serves the packaged page", async () => {
    const { get } = serve();
    const res = await get("/");
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("text/html; charset=utf-8");
    expect(res.headers.get("content-language")).toBe("en");
    expect(await res.text()).toBe(SHELL.html);
  });

  test("/board.json serves the provider's board with the counter's revision", async () => {
    const { get, revision } = serve();
    const first = await get("/board.json");
    expect(first.headers.get("content-type")).toBe("application/json; charset=utf-8");
    expect(await first.json()).toEqual({ ...BODY, revision: 0 });
    revision.raise();
    expect(((await (await get("/board.json")).json()) as { revision: number }).revision).toBe(1);
  });

  test("/health holds the product, the protocol, the version, the instance and the store's fingerprint only", async () => {
    const { get, revision } = serve();
    revision.raise();
    const first = (await (await get("/health")).json()) as Record<string, unknown>;
    expect(first).toEqual({
      product: "open-second-brain",
      protocol: PULSE_WEB_PROTOCOL,
      version: OPEN_SECOND_BRAIN_VERSION,
      instance: expect.stringMatching(/^[A-Za-z0-9_-]{16,}$/),
      store: pulseStoreFingerprint("store-one"),
      proof: null,
    });
    expect(pulseStoreFingerprint("store-one")).not.toContain("store-one");
    expect(pulseStoreFingerprint("store-one")).not.toBe(pulseStoreFingerprint("store-two"));
    const again = (await (await get("/health")).json()) as Record<string, unknown>;
    expect(again["instance"]).toBe(first["instance"]);
    const other = serve();
    const otherHealth = (await (await other.get("/health")).json()) as Record<string, unknown>;
    expect(otherHealth["instance"]).not.toBe(first["instance"]);
  });

  test("/health needs no token and leaks nothing of the board", async () => {
    const board = hostileBoard();
    const { get, listener } = serve({ token: TOKEN, board: () => board });
    const nonce = randomBytes(16);
    const res = await get("/health", {
      headers: { [PULSE_WEB_CHALLENGE_HEADER]: nonce.toString("base64") },
    });
    expect(res.status).toBe(200);
    const text = await res.text();
    const health = JSON.parse(text) as Record<string, unknown>;
    expect(Object.keys(health).toSorted()).toEqual([
      "instance",
      "product",
      "proof",
      "protocol",
      "store",
      "version",
    ]);
    expect(health["proof"]).toBe(pulseHealthProof(SECRET, "store-one", listener.port, nonce));
    for (const s of recordStrings(board).filter((v) => /^[a-z_-]+: /.test(v))) {
      expect({ s, leaked: text.includes(s) }).toEqual({ s, leaked: false });
    }
    expect(text).not.toContain("store-one");
    expect(text).not.toContain(TOKEN);
    expect(/[/\\]/.test(JSON.stringify([health["product"], health["version"]]))).toBe(false);
    for (const [method, status] of [
      ["HEAD", 200],
      ["POST", 405],
    ] as const) {
      const r = await get("/health", { method, ...(method === "POST" ? { body: "x" } : {}) });
      expect({ method, status: r.status }).toEqual({ method, status });
      await r.text();
    }
    const foreign: Array<Record<string, string>> = [
      { Host: "foreign.example.org" },
      { Origin: "http://foreign.example.org" },
      { "Sec-Fetch-Site": "cross-site" },
    ];
    for (const headers of foreign) {
      const r = await get("/health", { headers });
      expect({ headers, status: r.status }).toEqual({ headers, status: 403 });
      await r.text();
    }
  });

  test("/health answers a challenge with the HMAC of the store id, the port asked and the nonce", async () => {
    const { get, listener } = serve();
    const nonce = randomBytes(16);
    const res = await get("/health", {
      headers: { [PULSE_WEB_CHALLENGE_HEADER]: nonce.toString("base64") },
    });
    const health = (await res.json()) as { proof: string | null };
    expect(health.proof).toBe(pulseHealthProof(SECRET, "store-one", listener.port, nonce));
    expect(health.proof).not.toBe(pulseHealthProof(SECRET, "store-two", listener.port, nonce));
    expect(health.proof).not.toBe(pulseHealthProof(SECRET, "store-one", listener.port + 1, nonce));
    const malformed = await get("/health", {
      headers: { [PULSE_WEB_CHALLENGE_HEADER]: "not base64 of 16 bytes" },
    });
    expect(((await malformed.json()) as { proof: unknown }).proof).toBeNull();
  });

  test("HEAD answers every route with the headers of GET and an empty body", async () => {
    const { get } = serve();
    for (const path of ROUTES) {
      const full = await get(path);
      const fullHeaders = headersOf(full);
      await bodyOf(full);
      const head = await get(path, { method: "HEAD" });
      expect(head.status).toBe(200);
      expect(headersOf(head)).toEqual(fullHeaders);
      expect(await head.text()).toBe("");
    }
  });
});

describe("refusals", () => {
  test("every other method is 405 with Allow, on every route, and nothing is read", async () => {
    const { get, boardCalls } = serve();
    for (const path of [...ROUTES, "/settings"]) {
      for (const method of ["POST", "PUT", "DELETE", "PATCH", "OPTIONS"]) {
        const res = await get(path, { method, body: method === "OPTIONS" ? undefined : "x" });
        expect({ path, method, status: res.status }).toEqual({ path, method, status: 405 });
        expect(res.headers.get("allow")).toBe("GET, HEAD");
        await res.text();
      }
    }
    expect(boardCalls()).toBe(0);
  });

  test("the method rule names both writes: every method but POST on /order and /seen is 405 with Allow: POST", async () => {
    // Change pulse-notices: the page has two writes, and no other path takes a POST.
    const { get, origin, boardCalls } = serve();
    for (const path of ["/order", "/seen"]) {
      for (const method of ["GET", "HEAD", "PUT", "DELETE", "PATCH", "OPTIONS"]) {
        const res = await get(path, { method });
        expect({ path, method, status: res.status }).toEqual({ path, method, status: 405 });
        expect(res.headers.get("allow")).toBe("POST");
        res.headers.forEach((_value, name) =>
          expect(name.startsWith("access-control-")).toBe(false),
        );
        await res.text();
      }
      // With no writer the write itself is not found.
      const post = await get(path, {
        method: "POST",
        headers: { Origin: origin, "Content-Type": "application/json" },
        body: "{}",
      });
      expect({ path, status: post.status }).toEqual({ path, status: 404 });
      await post.text();
    }
    for (const path of ["/answer", "/done", "/withdraw", "/seen/all", "/order/x"]) {
      const res = await get(path, { method: "POST", body: "x" });
      expect({ path, status: res.status }).toEqual({ path, status: 405 });
      expect(res.headers.get("allow")).toBe("GET, HEAD");
      await res.text();
    }
    expect(boardCalls()).toBe(0);
  });

  test("an unknown path is 404 with the same protective headers", async () => {
    const { get } = serve();
    for (const path of [
      "/settings",
      "/stop",
      "/answer",
      "/index.html",
      "/board.json/x",
      "/events/",
    ]) {
      const res = await get(path);
      expect(res.status).toBe(404);
      expect(res.headers.get("content-security-policy")).toBe(SHELL.csp);
      expect(res.headers.get("cache-control")).toBe("no-store");
      await res.text();
    }
  });

  test("a foreign Host is 403 on every route; the loopback names at the bound port are served", async () => {
    const { get, listener } = serve();
    for (const path of ROUTES) {
      for (const host of ["foreign.example.org", "pulse.example.org", "127.0.0.1:1", "localhost"]) {
        const res = await get(path, { headers: { Host: host } });
        expect({ path, host, status: res.status }).toEqual({ path, host, status: 403 });
        await res.text();
      }
    }
    for (const host of [
      `localhost:${listener.port}`,
      `[::1]:${listener.port}`,
      `127.0.0.1:${listener.port}`,
    ]) {
      const res = await get("/board.json", { headers: { Host: host } });
      expect({ host, status: res.status }).toEqual({ host, status: 200 });
      await res.text();
    }
  });

  test("a taken port is refused, never shared, also by a second listener of this product", () => {
    const { listener } = serve();
    let code: unknown;
    try {
      listeners.add(servePulseWeb({ ...serveOptions(), port: listener.port }));
    } catch (err) {
      code = (err as { code?: unknown }).code;
    }
    expect(code).toBe("EADDRINUSE");
  });

  test("a malformed Host is 403 with the protective headers and no trace of the program", async () => {
    const { get, listener } = serve();
    for (const host of [`127.0.0.1:${listener.port}/`, "a b", `127.0.0.1:${listener.port}\\x`]) {
      for (const path of ROUTES) {
        const res = await get(path, { headers: { Host: host } });
        const text = await res.text();
        expect({ host, path, status: res.status }).toEqual({ host, path, status: 403 });
        expect(res.headers.get("content-security-policy")).toBe(SHELL.csp);
        expect(/stack|\.ts\b|\/home\/|Error/.test(text)).toBe(false);
      }
    }
  });

  test("a cross-origin Sec-Fetch-Site or Origin is 403; same-origin and none are served", async () => {
    const { get, origin } = serve();
    const cases: Array<[Record<string, string>, number]> = [
      [{ "Sec-Fetch-Site": "cross-site" }, 403],
      [{ "Sec-Fetch-Site": "same-site" }, 403],
      [{ "Sec-Fetch-Site": "same-origin" }, 200],
      [{ "Sec-Fetch-Site": "none" }, 200],
      [{ Origin: "http://foreign.example.org" }, 403],
      [{ Origin: "null" }, 403],
      [{ Origin: origin }, 200],
    ];
    for (const path of ROUTES) {
      for (const [headers, status] of cases) {
        const res = await get(path, { headers });
        expect({ path, headers, status: res.status }).toEqual({ path, headers, status });
        await bodyOf(res);
      }
    }
  });

  test("a top-level navigation to the shell accepts cross-site and same-site fetch marks", async () => {
    const { get } = serve();
    const navigation = {
      "Sec-Fetch-Mode": "navigate",
      "Sec-Fetch-Dest": "document",
      "Sec-Fetch-User": "?1",
    };
    await Promise.all(
      ["cross-site", "same-site"].map(async (site) => {
        const res = await get("/", { headers: { ...navigation, "Sec-Fetch-Site": site } });
        expect({ status: res.status, type: res.headers.get("content-type") }).toEqual({
          status: 200,
          type: "text/html; charset=utf-8",
        });
        await res.text();
      }),
    );
  });

  test("a top-level navigation to the shell keeps token, host, origin, route, mode and destination refusals", async () => {
    const { get, listener } = serve({ token: TOKEN, hosts: ["pulse.example.org"] });
    const navigation = {
      "Sec-Fetch-Site": "cross-site",
      "Sec-Fetch-Mode": "navigate",
      "Sec-Fetch-Dest": "document",
      "Sec-Fetch-User": "?1",
    };
    await Promise.all(
      (
        [
          [`/${TOKEN}`, navigation],
          ["/", { ...navigation, Authorization: `Bearer ${TOKEN}` }],
          ["/", { ...navigation, Authorization: `Bearer ${TOKEN}`, Host: "pulse.example.org" }],
        ] as Array<[string, Record<string, string>]>
      ).map(async ([path, headers]) => {
        const res = await get(path, { headers });
        expect(res.status).toBe(200);
        expect(res.headers.get("content-type")).toBe("text/html; charset=utf-8");
        await res.text();
      }),
    );

    const noToken = await get("/", { headers: navigation });
    expect([noToken.status, await noToken.text()]).toEqual([401, "unauthorized"]);
    const badHost = await get("/", {
      headers: { ...navigation, Authorization: `Bearer ${TOKEN}`, Host: "foreign.example.org" },
    });
    expect([badHost.status, await badHost.text()]).toEqual([403, "forbidden host"]);
    const foreignOrigin = await get("/", {
      headers: {
        ...navigation,
        Authorization: `Bearer ${TOKEN}`,
        Origin: "https://foreign.example.org",
      },
    });
    expect([foreignOrigin.status, await foreignOrigin.text()]).toEqual([403, "forbidden origin"]);

    const framed = ["iframe", "frame", "embed", "object"];
    await Promise.all(
      framed.map(async (destination) => {
        const res = await get(`/${TOKEN}`, {
          headers: {
            ...navigation,
            Authorization: `Bearer ${TOKEN}`,
            "Sec-Fetch-Dest": destination,
          },
        });
        expect([destination, res.status, await res.text()]).toEqual([
          destination,
          403,
          "forbidden origin",
        ]);
      }),
    );
    await Promise.all(
      ["cors", "no-cors"].map(async (mode) => {
        const res = await get(`/${TOKEN}`, {
          headers: { ...navigation, Authorization: `Bearer ${TOKEN}`, "Sec-Fetch-Mode": mode },
        });
        expect([mode, res.status, await res.text()]).toEqual([mode, 403, "forbidden origin"]);
      }),
    );
    const head = await get(`/${TOKEN}`, {
      method: "HEAD",
      headers: { ...navigation, Authorization: `Bearer ${TOKEN}` },
    });
    expect(head.status).toBe(403);
    expect(await head.text()).toBe("");
    expect(listener.port).toBeGreaterThan(0);
  });

  test("cross-site navigations to data and installable routes remain refused", async () => {
    const { get } = serve({ app: loadPulseWebApp() });
    const headers = {
      "Sec-Fetch-Site": "cross-site",
      "Sec-Fetch-Mode": "navigate",
      "Sec-Fetch-Dest": "document",
      "Sec-Fetch-User": "?1",
    };
    await Promise.all(
      ["/board.json", "/events", "/manifest.webmanifest", "/icon-192.png"].map(async (path) => {
        const res = await get(path, { headers });
        expect([path, res.status, await res.text()]).toEqual([path, 403, "forbidden origin"]);
      }),
    );
  });

  test("a host name listed in pulse_web_hosts is served like a loopback request", async () => {
    const { get } = serve({ hosts: ["pulse.example.org"] });
    const listed: Array<Record<string, string>> = [
      { Host: "pulse.example.org" },
      { Host: "pulse.example.org:443" },
      {
        Host: "pulse.example.org",
        Origin: "https://pulse.example.org",
        "Sec-Fetch-Site": "same-origin",
      },
    ];
    for (const headers of listed) {
      const res = await get("/board.json", { headers });
      expect({ headers, status: res.status }).toEqual({ headers, status: 200 });
      await res.text();
    }
    const other = await get("/board.json", { headers: { Host: "board.example.org" } });
    expect(other.status).toBe(403);
  });

  test("with a token, a request with neither the prefix nor the header is 401, /health aside", async () => {
    const { get } = serve({ token: TOKEN });
    for (const path of [
      "/",
      "/board.json",
      "/events",
      "/settings",
      "/wrong-token-0123456789/board.json",
      `/${pageToken("wrong")}/health`,
    ]) {
      const res = await get(path);
      expect({ path, status: res.status }).toEqual({ path, status: 401 });
      await res.text();
    }
    const wrong = await get("/board.json", {
      headers: { Authorization: `Bearer ${pageToken("wrong")}` },
    });
    expect(wrong.status).toBe(401);
    const header = await get("/board.json", { headers: { Authorization: `Bearer ${TOKEN}` } });
    expect(header.status).toBe(200);
    expect(((await header.json()) as { schema: number }).schema).toBe(1);
    for (const path of [
      "/health",
      `/${TOKEN}`,
      `/${TOKEN}/`,
      `/${TOKEN}/board.json`,
      `/${TOKEN}/health`,
      `/${TOKEN}/events`,
    ]) {
      const res = await get(path);
      expect({ path, status: res.status }).toEqual({ path, status: 200 });
      await bodyOf(res);
    }
    expect(await (await get(`/${TOKEN}/`)).text()).toBe(SHELL.html);
    const unknown = await get(`/${TOKEN}/settings`);
    expect(unknown.status).toBe(404);
  });

  test("the refusals come in their order: method, token, host, origin", async () => {
    const { get } = serve({ token: TOKEN });
    const foreign = { Host: "foreign.example.org", Origin: "http://foreign.example.org" };
    expect((await get("/board.json", { method: "POST", body: "x", headers: foreign })).status).toBe(
      405,
    );
    expect((await get("/board.json", { headers: foreign })).status).toBe(401);
    expect((await get(`/${TOKEN}/board.json`, { headers: foreign })).status).toBe(403);
    expect(
      (await get(`/${TOKEN}/board.json`, { headers: { Origin: "http://foreign.example.org" } }))
        .status,
    ).toBe(403);
  });

  test("a non-loopback bind without a token refuses the listener and throws nothing", async () => {
    const start = await startPulseWeb({
      store: { storeId: "store-one", deviceStateDir: mkTemp("pulse-web-refuse-") },
      settings: {
        enabled: true,
        bind: "192.0.2.10",
        hosts: [],
        token: null,
        refusal: "pulse_web_token is unset",
      },
      board: () => BODY,
      revision: new PulseWebRevision(),
    });
    expect(start.kind).toBe("listener-failed");
    if (start.kind === "listener-failed") expect(start.message).toContain("pulse_web_token");
  });
});

describe("the headers, exactly", () => {
  const SECURITY = {
    "x-frame-options": "DENY",
    "x-content-type-options": "nosniff",
    "referrer-policy": "no-referrer",
    "cross-origin-resource-policy": "same-origin",
    "cache-control": "no-store",
  };

  test("the policy names the served script and style by hash", async () => {
    const { get } = serve();
    const html = await (await get("/")).text();
    const script = /<script>([\s\S]*?)<\/script>/i.exec(html)?.[1] ?? "";
    const style = /<style>([\s\S]*?)<\/style>/.exec(html)?.[1] ?? "";
    const expected =
      "default-src 'none'; " +
      `script-src 'sha256-${cspHash(script)}'; style-src 'sha256-${cspHash(style)}'; ` +
      "img-src data: 'self'; manifest-src 'self'; connect-src 'self'; base-uri 'none'; " +
      "form-action 'none'; frame-ancestors 'none'";
    expect(pulseWebCsp(script, style)).toBe(expected);
    expect((await get("/")).headers.get("content-security-policy")).toBe(expected);
  });

  test("every answer carries exactly the protective headers and its content type", async () => {
    const { get } = serve({ token: TOKEN });
    const expectations: Array<[string, RequestInit, number, Record<string, string>]> = [
      [
        `/${TOKEN}/`,
        {},
        200,
        { "content-type": "text/html; charset=utf-8", "content-language": "en" },
      ],
      [`/${TOKEN}/board.json`, {}, 200, { "content-type": "application/json; charset=utf-8" }],
      [`/${TOKEN}/health`, {}, 200, { "content-type": "application/json; charset=utf-8" }],
      [
        `/${TOKEN}/events`,
        {},
        200,
        { "content-type": "text/event-stream; charset=utf-8", "x-accel-buffering": "no" },
      ],
      [`/${TOKEN}/stop`, {}, 404, { "content-type": "text/plain; charset=utf-8" }],
      ["/board.json", {}, 401, { "content-type": "text/plain; charset=utf-8" }],
      [
        `/${TOKEN}/`,
        { method: "POST", body: "x" },
        405,
        { "content-type": "text/plain; charset=utf-8", allow: "GET, HEAD" },
      ],
      [
        `/${TOKEN}/`,
        { headers: { Host: "foreign.example.org" } },
        403,
        { "content-type": "text/plain; charset=utf-8" },
      ],
    ];
    for (const [path, init, status, own] of expectations) {
      const res = await get(path, init);
      expect({ path, status: res.status }).toEqual({ path, status });
      expect({ path, headers: headersOf(res) }).toEqual({
        path,
        headers: { "content-security-policy": SHELL.csp, ...SECURITY, ...own },
      });
      await bodyOf(res);
    }
  });
});

describe("the event stream and the revision", () => {
  test("every connection names the current revision at once, then one line per raise, with keep-alives", async () => {
    const { get, revision } = serve();
    revision.raise();
    revision.raise();
    const res = await get("/events");
    const text = readStream(res, (t) => revisionsOf(t).length >= 2 && t.includes(": keep-alive"));
    await Bun.sleep(60);
    revision.raise();
    const seen = await text;
    expect(revisionsOf(seen)).toEqual([2, 3]);
    expect(seen).toContain("\n: keep-alive\n");
    for (const line of seen.split("\n").filter((l) => l !== "")) {
      expect(line === ": keep-alive" || /^data: \{"revision":\d+\}$/.test(line)).toBe(true);
    }
    const second = await readStream(await get("/events"), (t) => revisionsOf(t).length >= 1);
    expect(revisionsOf(second)).toEqual([3]);
  });

  test("reads raise no revision: only the counter's raise does", async () => {
    const { get, revision } = serve();
    await (await get("/board.json")).text();
    await (await get("/health")).text();
    await readStream(await get("/events"), (t) => revisionsOf(t).length >= 1);
    await (await get("/")).text();
    expect(revision.current).toBe(0);
    expect(revision.raise()).toBe(1);
    expect(((await (await get("/board.json")).json()) as { revision: number }).revision).toBe(1);
  });

  test("closing the listener ends every open stream", async () => {
    const { get, listener } = serve();
    const res = await get("/events");
    const reading = readStream(res, () => false, 3000);
    await Bun.sleep(30);
    const started = Date.now();
    await listener.close();
    expect(revisionsOf(await reading)).toEqual([0]);
    expect(Date.now() - started).toBeLessThan(2000);
  });

  test("at most 32 streams are open at once: the 33rd is 503 with the page's headers, and a freed slot is taken again", async () => {
    const { get } = serve({ keepAliveMs: 60_000 });
    const open: Response[] = [];
    try {
      for (let i = 0; i < 32; i += 1) {
        // oxlint-disable-next-line no-await-in-loop -- one connection after the other
        const res = await get("/events");
        expect({ i, status: res.status }).toEqual({ i, status: 200 });
        open.push(res);
      }
      const extra = await get("/events");
      expect(extra.status).toBe(503);
      expect(headersOf(extra)).toEqual({
        "content-security-policy": SHELL.csp,
        "x-frame-options": "DENY",
        "x-content-type-options": "nosniff",
        "referrer-policy": "no-referrer",
        "cross-origin-resource-policy": "same-origin",
        "cache-control": "no-store",
        "content-type": "text/plain; charset=utf-8",
      });
      await extra.text();
      // Reads that are no stream are still served.
      expect((await get("/board.json")).status).toBe(200);
      await open.shift()!.body!.cancel();
      expect(
        await untilAsync(async () => {
          const res = await get("/events");
          if (res.status === 200) open.push(res);
          else await res.text();
          return res.status === 200;
        }),
      ).toBe(true);
    } finally {
      await Promise.all(open.map((res) => res.body?.cancel().catch(() => undefined)));
    }
  });

  test("a stream whose reader takes nothing is dropped by the service; a reader that reads keeps its stream", async () => {
    const { get, listener, revision } = serve({ keepAliveMs: 60_000 });
    const honest = await get("/events");
    const reader = honest.body!.getReader();
    const decoder = new TextDecoder();
    let tail = "";
    const read = (async () => {
      for (;;) {
        // oxlint-disable-next-line no-await-in-loop -- the honest reader takes each chunk
        const chunk = await reader.read().catch(() => null);
        if (chunk === null || chunk.done) return;
        tail = (tail + decoder.decode(chunk.value, { stream: true })).slice(-200);
      }
    })();
    try {
      const stalled = stalledEventsClient(listeners, listener.port);
      await Bun.sleep(50);
      // Revisions in short bursts, until the stalled reader's buffers are full and it is dropped.
      for (let burst = 0; burst < 4000 && !stalled.dropped(); burst += 1) {
        for (let i = 0; i < 400; i += 1) revision.raise();
        // oxlint-disable-next-line no-await-in-loop -- the runtime writes between two bursts
        await Bun.sleep(1);
      }
      expect(stalled.dropped()).toBe(true);
      const last = revision.raise();
      expect(await untilAsync(async () => tail.includes(`{"revision":${last}}`))).toBe(true);
    } finally {
      await reader.cancel().catch(() => undefined);
      await read;
    }
  });

  test("a board that changes between two fetches is served new, both no-store", async () => {
    let board = oneProject([webItem({ id: "i1", token: "o2b1" })]);
    const { get } = serve({ board: () => board });
    const first = await get("/board.json");
    board = oneProject([
      webItem({ id: "i1", token: "o2b1" }),
      webItem({ id: "i2", token: "o2b2" }),
    ]);
    const second = await get("/board.json");
    expect(first.headers.get("cache-control")).toBe("no-store");
    expect(second.headers.get("cache-control")).toBe("no-store");
    await first.text();
    const groups = ((await second.json()) as { groups: Array<{ items: unknown[] }> }).groups;
    expect(groups[0]?.items).toHaveLength(2);
  });
});
