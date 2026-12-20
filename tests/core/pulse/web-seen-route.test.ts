/**
 * The page's second write, `POST /seen` (change pulse-notices, design D5;
 * spec `pulse-web` "The seen route takes only the owner's same-origin
 * request", "The seen route takes only one item id and one change id",
 * "The seen route has a rate of its own", "The seen route ends one open
 * notice", "The seen route ends nothing but a notice the owner was
 * shown", "The seen route refuses when the store cannot take the mark"):
 * each refusal in its order with its status and the protective headers,
 * and each outcome of a well-formed mark, with a writer the test gives.
 * Every listener binds the IPv4 loopback address on a port the system
 * chooses and is closed after its test.
 */
import { afterEach, describe, expect, test } from "bun:test";
import { connect, type Socket } from "node:net";

import { parsePulseWebShell } from "../../../src/core/pages/pulse/web-page.ts";
import {
  PULSE_WEB_SEEN_BODY_MS,
  PULSE_WEB_SEEN_MAX_BYTES,
  PULSE_WEB_SEEN_MAX_MARKS,
  PULSE_WEB_SEEN_READS_MAX,
  PULSE_WEB_SEEN_WINDOW_MS,
} from "../../../src/core/pages/pulse/web-seen-body.ts";
import {
  PULSE_WEB_ORDER_MAX_WRITES,
  PulseWebRevision,
  servePulseWeb,
  type PulseWebSeenMark,
  type PulseWebSeenResult,
  type PulseWebServeOptions,
} from "../../../src/core/pages/pulse/web-server.ts";
import { webBody, webGroup, webItem } from "./fixtures/web-boards.ts";
import { Listeners } from "./fixtures/web-http.ts";
import { pageToken } from "./fixtures/web-token.ts";

const listeners = new Listeners();
const sockets: Socket[] = [];
afterEach(async () => {
  for (const s of sockets.splice(0)) s.destroy();
  await listeners.closeAll();
});

/**
 * A raw POST on its own connection: the head now, the body as chunks sent
 * by the test; `answer` resolves with the status line and whatever came
 * before `ms` passed.
 */
function rawPost(port: number, path: string) {
  const socket = connect(port, "127.0.0.1");
  sockets.push(socket);
  let received = "";
  socket.on("data", (d) => {
    received += d.toString("latin1");
  });
  socket.on("error", () => undefined);
  socket.write(
    `POST ${path} HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\nOrigin: http://127.0.0.1:${port}\r\n` +
      "Content-Type: application/json\r\nTransfer-Encoding: chunked\r\n\r\n",
  );
  return {
    chunk(text: string): void {
      socket.write(`${Buffer.byteLength(text).toString(16)}\r\n${text}\r\n`);
    },
    async answer(ms = 3000): Promise<string> {
      const end = Date.now() + ms;
      while (!/^HTTP\/1\.1 \d{3}/.test(received) && Date.now() < end) {
        // oxlint-disable-next-line no-await-in-loop -- a poll of the socket's bytes
        await Bun.sleep(10);
      }
      return received.split("\r\n")[0] ?? "";
    },
  };
}

const SHELL = parsePulseWebShell(
  '<!doctype html><html lang="en"><head><style>body { color: #1f1f1f; }</style></head>' +
    '<body><main id="board"></main><script>"use strict"; void 0;</script></body></html>',
);
const TOKEN = pageToken("seen");
const BOARD_TEXT = "Summary only the board holds";
/** The id of a notice and of its newest change: record identifiers of 26 characters. */
const ITEM = "01KB00000000000000000000N1";
const CHANGE = "01KB00000000000000000000C1";
const BODY = webBody([
  webGroup({
    id: "p-alpha",
    name: "alpha",
    items: [webItem({ id: ITEM, token: "al1", kind: "notice", summary: BOARD_TEXT })],
  }),
]);
const MARK = { item: ITEM, seen: CHANGE };

function serve(over: Partial<PulseWebServeOptions> = {}) {
  const marks: PulseWebSeenMark[] = [];
  const orders: string[][] = [];
  const listener = listeners.add(
    servePulseWeb({
      bind: "127.0.0.1",
      port: 0,
      hosts: [],
      token: TOKEN,
      storeId: "store-one",
      secret: new Uint8Array(32),
      shell: SHELL,
      board: () => BODY,
      revision: new PulseWebRevision(),
      order: (ids) => {
        orders.push([...ids]);
        return "saved";
      },
      seen: (mark) => {
        marks.push(mark);
        return "seen";
      },
      ...over,
    }),
  );
  const origin = `http://127.0.0.1:${listener.port}`;
  const post = (path: string, init: RequestInit = {}) =>
    fetch(`${origin}${path}`, { method: "POST", ...init });
  return { listener, origin, post, marks, orders };
}

/** A same-origin JSON post of `body`. */
const good = (
  origin: string,
  body: unknown = MARK,
  headers: Record<string, string> = {},
): RequestInit => ({
  method: "POST",
  headers: {
    Origin: origin,
    "Sec-Fetch-Site": "same-origin",
    "Content-Type": "application/json",
    ...headers,
  },
  body: typeof body === "string" ? body : JSON.stringify(body),
});

const PROTECTIVE = [
  "content-security-policy",
  "x-frame-options",
  "x-content-type-options",
  "referrer-policy",
  "cross-origin-resource-policy",
  "cache-control",
];

/** Every answer of the route: the protective headers, no board text, no permission header. */
async function answered(res: Response, status: number): Promise<string> {
  expect(res.status).toBe(status);
  for (const name of PROTECTIVE) expect(res.headers.get(name)).not.toBeNull();
  expect(res.headers.get("content-security-policy")).toBe(SHELL.csp);
  const text = await res.text();
  expect(text.includes(BOARD_TEXT)).toBe(false);
  expect(text.includes(ITEM)).toBe(false);
  res.headers.forEach((_value, name) => expect(name.startsWith("access-control-")).toBe(false));
  return text;
}

describe("the method", () => {
  test("every method but POST on /seen is 405 with Allow: POST, also a preflight; POST elsewhere is 405 with Allow: GET, HEAD", async () => {
    const { origin, post, marks } = serve();
    for (const path of [`/${TOKEN}/seen`, "/seen"]) {
      for (const method of ["GET", "HEAD", "PUT", "DELETE", "PATCH", "OPTIONS"]) {
        const res = await fetch(`${origin}${path}`, {
          method,
          headers:
            method === "OPTIONS"
              ? {
                  Origin: "http://pulse.example.org",
                  "Access-Control-Request-Method": "POST",
                  "Access-Control-Request-Headers": "content-type",
                }
              : {},
        });
        await answered(res, 405);
        expect({ path, method, allow: res.headers.get("allow") }).toEqual({
          path,
          method,
          allow: "POST",
        });
      }
    }
    for (const path of [`/${TOKEN}/`, `/${TOKEN}/board.json`, `/${TOKEN}/events`, "/health"]) {
      const res = await post(path, good(origin));
      await answered(res, 405);
      expect(res.headers.get("allow")).toBe("GET, HEAD");
    }
    // No other path is a write: an ask is never answered or ended through the page.
    for (const path of [`/${TOKEN}/answer`, `/${TOKEN}/done`, `/${TOKEN}/seen/all`]) {
      const res = await post(path, good(origin));
      await answered(res, 405);
      expect(res.headers.get("allow")).toBe("GET, HEAD");
    }
    expect(marks).toEqual([]);
  });
});

describe("the owner's same-origin request only", () => {
  test("without the token it is 401", async () => {
    const { origin, post, marks } = serve();
    await answered(await post("/seen", good(origin)), 401);
    await answered(await post("/wrong-token-0123456789/seen", good(origin)), 401);
    await answered(
      await post("/seen", good(origin, MARK, { Authorization: "Bearer wrong-token-0123456789" })),
      401,
    );
    expect(marks).toEqual([]);
  });

  test("a rebinding host name is 403 even with an Origin equal to it", async () => {
    const { post, marks } = serve();
    const forged = good("http://pulse.example.org", MARK, { Host: "pulse.example.org" });
    expect(await answered(await post(`/${TOKEN}/seen`, forged), 403)).toBe("forbidden host");
    expect(marks).toEqual([]);
  });

  test("a missing, foreign or cross-site origin is 403", async () => {
    const { origin, post, marks } = serve();
    const cases: Array<Record<string, string>> = [
      { "Content-Type": "application/json" },
      { Origin: "http://pulse.example.org", "Content-Type": "application/json" },
      { Origin: origin, "Sec-Fetch-Site": "cross-site", "Content-Type": "application/json" },
      { Origin: origin, "Sec-Fetch-Site": "same-site", "Content-Type": "application/json" },
      { Origin: origin, "Sec-Fetch-Site": "none", "Content-Type": "application/json" },
      { Origin: "null", "Content-Type": "application/json" },
      // A form another page posts: the browser names that page as its origin.
      {
        Origin: "http://pulse.example.org",
        "Sec-Fetch-Site": "cross-site",
        "Content-Type": "application/x-www-form-urlencoded",
      },
    ];
    for (const headers of cases) {
      const res = await post(`/${TOKEN}/seen`, { headers, body: JSON.stringify(MARK) });
      expect({ headers, text: await answered(res, 403) }).toEqual({
        headers,
        text: "forbidden origin",
      });
    }
    expect(marks).toEqual([]);
  });

  test("a post with the marks of a top-level navigation is 403: the page's exemption never reaches a write", async () => {
    const { origin, post, marks } = serve();
    const navigation = { "Sec-Fetch-Mode": "navigate", "Sec-Fetch-Dest": "document" };
    const cases: Array<Record<string, string>> = [
      { ...navigation, "Sec-Fetch-Site": "cross-site", "Content-Type": "application/json" },
      {
        ...navigation,
        Origin: origin,
        "Sec-Fetch-Site": "cross-site",
        "Content-Type": "application/json",
      },
      {
        ...navigation,
        Origin: origin,
        "Sec-Fetch-Site": "none",
        "Content-Type": "application/json",
      },
      { ...navigation, "Content-Type": "application/json" },
    ];
    for (const headers of cases) {
      for (const path of [`/${TOKEN}/seen`, `/${TOKEN}/order`]) {
        const res = await post(path, { headers, body: JSON.stringify(MARK) });
        expect({ path, headers, text: await answered(res, 403) }).toEqual({
          path,
          headers,
          text: "forbidden origin",
        });
      }
    }
    expect(marks).toEqual([]);
  });

  test("the refusals come in their order: method, token, host, origin, content type", async () => {
    const { origin, marks } = serve();
    const all = { Host: "pulse.example.org", Origin: "http://other.example.org" };
    // Everything wrong at once: the method.
    expect((await fetch(`${origin}/seen`, { method: "GET", headers: all })).status).toBe(405);
    // A POST with no token, a foreign host and origin and no JSON: the token.
    expect(
      (await fetch(`${origin}/seen`, { method: "POST", headers: all, body: "x" })).status,
    ).toBe(401);
    // With the token: the host.
    const hosted = await fetch(`${origin}/${TOKEN}/seen`, {
      method: "POST",
      headers: all,
      body: "x",
    });
    expect(await answered(hosted, 403)).toBe("forbidden host");
    // With the host: the origin.
    const sourced = await fetch(`${origin}/${TOKEN}/seen`, {
      method: "POST",
      headers: { Origin: all.Origin },
      body: "x",
    });
    expect(await answered(sourced, 403)).toBe("forbidden origin");
    // With the origin: the content type.
    const typed = await fetch(`${origin}/${TOKEN}/seen`, {
      method: "POST",
      headers: { Origin: origin, "Content-Type": "text/plain" },
      body: "x",
    });
    await answered(typed, 415);
    expect(marks).toEqual([]);
  });
});

describe("one item id and one change id only", () => {
  test("another content type is 415, also a form post with the page's own origin", async () => {
    const { origin, post, marks } = serve();
    for (const type of ["text/plain", "application/x-www-form-urlencoded", "multipart/form-data"]) {
      const res = await post(
        `/${TOKEN}/seen`,
        good(origin, JSON.stringify(MARK), { "Content-Type": type }),
      );
      await answered(res, 415);
    }
    const missing = await post(`/${TOKEN}/seen`, {
      headers: { Origin: origin },
      body: new Blob([JSON.stringify(MARK)]),
    });
    await answered(missing, 415);
    expect(marks).toEqual([]);
  });

  test("a body over 1024 bytes is 413 by its length", async () => {
    const { origin, post, marks } = serve();
    expect(PULSE_WEB_SEEN_MAX_BYTES).toBe(1024);
    const big = JSON.stringify({ ...MARK, pad: "x".repeat(PULSE_WEB_SEEN_MAX_BYTES) });
    await answered(await post(`/${TOKEN}/seen`, good(origin, big)), 413);
    expect(marks).toEqual([]);
  });

  test("a chunked body with no length is refused 413 as it crosses the cap, before it ends", async () => {
    const { listener, marks } = serve();
    const req = rawPost(listener.port, `/${TOKEN}/seen`);
    req.chunk(`{"item":"${ITEM}","pad":"`);
    for (let i = 0; i <= PULSE_WEB_SEEN_MAX_BYTES / 100; i += 1) req.chunk("x".repeat(100));
    // No last chunk: the body never ends, so only a reader that counts as it reads can answer.
    expect(await req.answer()).toBe("HTTP/1.1 413 Payload Too Large");
    expect(marks).toEqual([]);
  });

  test("a body that does not arrive whole within the deadline is 408; a third body while two are read is 503 and charges nothing", async () => {
    const { listener, origin, post, marks } = serve({ seenBodyMs: 1500 });
    const slow = rawPost(listener.port, `/${TOKEN}/seen`);
    slow.chunk('{"item":');
    const other = rawPost(listener.port, `/${TOKEN}/seen`);
    other.chunk('{"item":');
    await Bun.sleep(100);
    // Two bodies are being read: every further request is turned away, and none is counted.
    for (let i = 0; i < PULSE_WEB_SEEN_MAX_MARKS + 5; i += 1) {
      // oxlint-disable-next-line no-await-in-loop -- each is turned away in turn
      const res = await post(`/${TOKEN}/seen`, good(origin));
      expect(await answered(res, 503)).toBe("too many marks are being read at once");
      expect(res.headers.get("retry-after")).toBeNull();
    }
    expect(await slow.answer()).toBe("HTTP/1.1 408 Request Timeout");
    expect(await other.answer()).toBe("HTTP/1.1 408 Request Timeout");
    // The allowance is whole but for the two slow bodies: 58 more marks are taken.
    for (let i = 0; i < PULSE_WEB_SEEN_MAX_MARKS - 2; i += 1) {
      // oxlint-disable-next-line no-await-in-loop -- the marks are counted in order
      expect((await post(`/${TOKEN}/seen`, good(origin))).status).toBe(204);
    }
    await answered(await post(`/${TOKEN}/seen`, good(origin)), 429);
    expect(marks).toHaveLength(PULSE_WEB_SEEN_MAX_MARKS - 2);
  });

  test("a body that keeps trickling is cut at its deadline from admission, and its slot is used again", async () => {
    const { listener, origin, post, marks } = serve({ seenBodyMs: 400 });
    const trickle = rawPost(listener.port, `/${TOKEN}/seen`);
    const admitted = Date.now();
    trickle.chunk('{"item":');
    const sender = setInterval(() => trickle.chunk(" "), 100);
    try {
      expect(await trickle.answer(2000)).toBe("HTTP/1.1 408 Request Timeout");
    } finally {
      clearInterval(sender);
    }
    const took = Date.now() - admitted;
    expect(took).toBeGreaterThanOrEqual(350);
    expect(took).toBeLessThan(800);
    const again = rawPost(listener.port, `/${TOKEN}/seen`);
    again.chunk('{"item":');
    expect((await post(`/${TOKEN}/seen`, good(origin))).status).toBe(204);
    expect(marks).toEqual([MARK]);
    expect(await again.answer()).toBe("HTTP/1.1 408 Request Timeout");
  });

  test("a body that is not exactly { item, seen } is 400", async () => {
    const bodies: unknown[] = [
      "not json",
      "",
      "[]",
      "null",
      `"${ITEM}"`,
      [MARK],
      {},
      { item: ITEM },
      { seen: CHANGE },
      { item: ITEM, seen: CHANGE, all: true },
      { item: ITEM, seen: CHANGE, project: "p-alpha" },
      { item: "al1", seen: null },
      { item: "o2b7", seen: null },
      { item: ITEM.toLowerCase(), seen: CHANGE },
      { item: `${ITEM}0`, seen: CHANGE },
      { item: ITEM.slice(1), seen: CHANGE },
      { item: 7, seen: CHANGE },
      { item: null, seen: CHANGE },
      { item: [ITEM], seen: CHANGE },
      { item: ITEM, seen: "latest" },
      { item: ITEM, seen: "" },
      { item: ITEM, seen: 0 },
      { item: ITEM, seen: false },
      { item: ITEM, seen: [CHANGE] },
      { item: ITEM, seen: { id: CHANGE } },
      { items: [ITEM], seen: CHANGE },
    ];
    const { origin, post, marks } = serve();
    for (const body of bodies) {
      const res = await post(`/${TOKEN}/seen`, good(origin, body));
      expect({ body, status: res.status }).toEqual({ body, status: 400 });
      expect(await answered(res, 400)).toBe(
        "the mark is one object with an item id and a change id",
      );
    }
    // A repeated key is one key to the reader: the last value stands, and it is checked.
    const repeated = await post(
      `/${TOKEN}/seen`,
      good(origin, `{"item":"${ITEM}","seen":"${CHANGE}","seen":"latest"}`),
    );
    await answered(repeated, 400);
    expect(marks).toEqual([]);
  });

  test("both identifiers written as six-byte escapes are read whole, within the allowance", async () => {
    const { origin, post, marks } = serve();
    const escaped = (text: string): string =>
      [...text].map((c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`).join("");
    const body = `{"${escaped("item")}":"${escaped(ITEM)}","${escaped("seen")}":"${escaped(CHANGE)}"}`;
    expect(Buffer.byteLength(body)).toBeGreaterThan(300);
    expect(Buffer.byteLength(body)).toBeLessThan(400);
    const res = await post(`/${TOKEN}/seen`, good(origin, body));
    expect(res.status).toBe(204);
    expect(marks).toEqual([MARK]);
  });
});

describe("the limits", () => {
  test("are the design's, apart from the order's", () => {
    expect({
      bytes: PULSE_WEB_SEEN_MAX_BYTES,
      marks: PULSE_WEB_SEEN_MAX_MARKS,
      windowMs: PULSE_WEB_SEEN_WINDOW_MS,
      bodyMs: PULSE_WEB_SEEN_BODY_MS,
      reads: PULSE_WEB_SEEN_READS_MAX,
    }).toEqual({ bytes: 1024, marks: 60, windowMs: 60_000, bodyMs: 5000, reads: 2 });
    expect(PULSE_WEB_ORDER_MAX_WRITES).toBe(10);
  });
});

describe("a rate of its own", () => {
  test("twelve marks in ten seconds are all taken", async () => {
    const { origin, post, marks } = serve();
    const started = Date.now();
    for (let i = 0; i < 12; i += 1) {
      // oxlint-disable-next-line no-await-in-loop -- the marks are sent in turn, as the page sends them
      const res = await post(`/${TOKEN}/seen`, good(origin));
      expect({ i, status: res.status }).toEqual({ i, status: 204 });
    }
    expect(Date.now() - started).toBeLessThan(10_000);
    expect(marks).toHaveLength(12);
  });

  test("the 61st mark within a minute is 429 with Retry-After, and writes nothing", async () => {
    const { origin, post, marks } = serve();
    expect(PULSE_WEB_SEEN_MAX_MARKS).toBe(60);
    for (let i = 0; i < 60; i += 1) {
      // oxlint-disable-next-line no-await-in-loop -- the marks are counted in order
      expect((await post(`/${TOKEN}/seen`, good(origin))).status).toBe(204);
    }
    const res = await post(`/${TOKEN}/seen`, good(origin));
    expect(await answered(res, 429)).toBe("too many marks in a minute");
    const retry = Number(res.headers.get("retry-after"));
    expect(Number.isInteger(retry)).toBe(true);
    expect(retry).toBeGreaterThan(0);
    expect(retry).toBeLessThanOrEqual(60);
    expect(marks).toHaveLength(60);
  });

  test("the two rates are apart: ten orders do not charge the marks, and sixty marks do not charge the orders", async () => {
    const { origin, post, marks, orders } = serve();
    for (let i = 0; i < 10; i += 1) {
      // oxlint-disable-next-line no-await-in-loop -- the writes are counted in order
      const res = await post(`/${TOKEN}/order`, good(origin, { order: ["p-alpha"] }));
      expect(res.status).toBe(204);
    }
    // An eleventh order is refused; a mark is taken.
    await answered(await post(`/${TOKEN}/order`, good(origin, { order: ["p-alpha"] })), 429);
    expect((await post(`/${TOKEN}/seen`, good(origin))).status).toBe(204);
    expect(marks).toHaveLength(1);

    const other = serve();
    for (let i = 0; i < 60; i += 1) {
      // oxlint-disable-next-line no-await-in-loop -- the marks are counted in order
      expect((await other.post(`/${TOKEN}/seen`, good(other.origin))).status).toBe(204);
    }
    await answered(await other.post(`/${TOKEN}/seen`, good(other.origin)), 429);
    const order = await other.post(`/${TOKEN}/order`, good(other.origin, { order: ["p-alpha"] }));
    expect(order.status).toBe(204);
    expect(other.orders).toEqual([["p-alpha"]]);
    expect(orders).toHaveLength(10);
  });

  test("a mark refused for its shape is counted: the rate is charged before the body is read", async () => {
    const { origin, post, marks } = serve();
    for (let i = 0; i < 60; i += 1) {
      // oxlint-disable-next-line no-await-in-loop -- the marks are counted in order
      expect((await post(`/${TOKEN}/seen`, good(origin, { item: "o2b7" }))).status).toBe(400);
    }
    await answered(await post(`/${TOKEN}/seen`, good(origin)), 429);
    expect(marks).toEqual([]);
  });

  test("a request refused before the rate is not counted: method, token, host, origin and content type", async () => {
    const { origin, post, marks } = serve();
    for (let i = 0; i < 70; i += 1) {
      // oxlint-disable-next-line no-await-in-loop -- each is refused in turn
      await (await post("/seen", good(origin))).text();
    }
    for (let i = 0; i < 70; i += 1) {
      // oxlint-disable-next-line no-await-in-loop -- each is refused in turn
      const res = await post(
        `/${TOKEN}/seen`,
        good(origin, MARK, { "Content-Type": "text/plain" }),
      );
      expect(res.status).toBe(415);
    }
    expect((await post(`/${TOKEN}/seen`, good(origin))).status).toBe(204);
    expect(marks).toEqual([MARK]);
  });
});

describe("the outcomes of a well-formed mark", () => {
  test("a mark is 204 with no body; the item id and the change id go to the writer as sent", async () => {
    const { origin, post, marks } = serve();
    const res = await post(`/${TOKEN}/seen`, good(origin));
    expect(await answered(res, 204)).toBe("");
    expect(marks).toEqual([MARK]);
  });

  test("a change id of null is taken: the page showed no change for the item", async () => {
    const { origin, post, marks } = serve();
    const res = await post(`/${TOKEN}/seen`, good(origin, { item: ITEM, seen: null }));
    expect(res.status).toBe(204);
    expect(marks).toEqual([{ item: ITEM, seen: null }]);
  });

  test("the Authorization header stands for the prefix; a charset is accepted", async () => {
    const { origin, marks } = serve();
    const res = await fetch(`${origin}/seen`, {
      ...good(origin, MARK, {
        Authorization: `Bearer ${TOKEN}`,
        "Content-Type": "application/json; charset=utf-8",
      }),
    });
    expect(res.status).toBe(204);
    expect(marks).toEqual([MARK]);
  });

  test("a repeat, a notice ended before, is 204 with no body too", async () => {
    const { origin, post } = serve({ seen: () => "ended" });
    const res = await post(`/${TOKEN}/seen`, good(origin));
    expect(await answered(res, 204)).toBe("");
  });

  test("an async writer is awaited", async () => {
    const { origin, post } = serve({
      seen: async (): Promise<PulseWebSeenResult> => {
        await Bun.sleep(20);
        return "changed";
      },
    });
    await answered(await post(`/${TOKEN}/seen`, good(origin)), 409);
  });

  test.each([
    ["changed", 409, "the notice changed since the page showed it; it was not marked"],
    ["not-notice", 422, "the item is not a notice; nothing was marked"],
    ["unknown", 404, "no item of the board has this id"],
    ["incomplete", 503, "the board could not be read whole; the notice was not marked"],
    [
      "other-store",
      503,
      "the service no longer serves the store its configuration names; the notice was not marked",
    ],
    ["busy", 503, "the board is busy; the notice was not marked"],
  ] as const)(
    "a mark the writer answers %s is %i with one fixed line",
    async (result, status, line) => {
      const { origin, post } = serve({ seen: () => result as PulseWebSeenResult });
      const res = await post(`/${TOKEN}/seen`, good(origin));
      expect(await answered(res, status)).toBe(line);
      expect(res.headers.get("content-type")).toBe("text/plain; charset=utf-8");
      // Only a busy lock names a wait.
      expect(res.headers.get("retry-after")).toBe(result === "busy" ? "1" : null);
    },
  );

  test("a writer that fails is 503 with a fixed line that names nothing of the failure", async () => {
    const { origin, post } = serve({
      seen: () => {
        throw new Error(`the store at /a/path/of/the/machine is gone: ${BOARD_TEXT}`);
      },
    });
    const res = await post(`/${TOKEN}/seen`, good(origin));
    expect(await answered(res, 503)).toBe("the mark could not be saved");
    expect(res.headers.get("retry-after")).toBeNull();
  });

  test("a listener with no writer answers 404 to the mark, and keeps the method rule", async () => {
    const { origin, post } = serve({ seen: undefined });
    await answered(await post(`/${TOKEN}/seen`, good(origin)), 404);
    const get = await fetch(`${origin}/${TOKEN}/seen`);
    await answered(get, 405);
    expect(get.headers.get("allow")).toBe("POST");
    // The order route is served as before.
    expect((await post(`/${TOKEN}/order`, good(origin, { order: ["p-alpha"] }))).status).toBe(204);
  });
});
