/**
 * The page's one write, `POST /order` (change pulse-project-order, design
 * D3; spec `pulse-web` "The order route takes only the owner's
 * same-origin request", "The order route takes only a small list of ids"
 * and "The order route writes the order and announces it"): each refusal
 * in its order with its status and the protective headers, and a good
 * write. Every listener binds the IPv4 loopback address on a port the
 * system chooses and is closed after its test.
 */
import { afterEach, describe, expect, test } from "bun:test";
import { connect, type Socket } from "node:net";

import { parsePulseWebShell } from "../../../src/core/pages/pulse/web-page.ts";
import { PULSE_PROJECT_ORDER_MAX } from "../../../src/core/store/fold-settings.ts";
import {
  PULSE_WEB_ORDER_MAX_BYTES,
  PulseWebRevision,
  servePulseWeb,
  type PulseWebServeOptions,
} from "../../../src/core/pages/pulse/web-server.ts";
import { webBody, webGroup, webItem } from "./fixtures/web-boards.ts";
import { Listeners } from "./fixtures/web-http.ts";
import { pageToken } from "./fixtures/web-token.ts";
import {
  capitalised,
  caselessLetters,
  ideographs,
  letterWithLastingMark,
  wordsOutsideLatin,
} from "../../helpers/unicode-samples.ts";

const listeners = new Listeners();
const sockets: Socket[] = [];
afterEach(async () => {
  for (const s of sockets.splice(0)) s.destroy();
  await listeners.closeAll();
});

/**
 * A raw POST of the order on its own connection: the head now, the body as
 * chunks sent by the test; `answer` resolves with the status line and
 * whatever came before `ms` passed.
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
const TOKEN = pageToken("order");
const BOARD_TEXT = "Summary only the board holds";
const BODY = webBody([
  webGroup({
    id: "p-alpha",
    name: "alpha",
    items: [webItem({ id: "i1", token: "al1", summary: BOARD_TEXT })],
  }),
]);

function serve(over: Partial<PulseWebServeOptions> = {}) {
  const written: string[][] = [];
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
        written.push([...ids]);
        return ids.length === 0 ? "empty" : "saved";
      },
      ...over,
    }),
  );
  const origin = `http://127.0.0.1:${listener.port}`;
  const post = (path: string, init: RequestInit = {}) =>
    fetch(`${origin}${path}`, { method: "POST", ...init });
  return { listener, origin, post, written };
}

/** A same-origin JSON post of `body` with the token prefix. */
const good = (
  origin: string,
  body: unknown,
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

async function expectRefused(res: Response, status: number): Promise<string> {
  expect(res.status).toBe(status);
  for (const name of PROTECTIVE) expect(res.headers.get(name)).not.toBeNull();
  const text = await res.text();
  expect(text.includes(BOARD_TEXT)).toBe(false);
  res.headers.forEach((_value, name) => expect(name.startsWith("access-control-")).toBe(false));
  return text;
}

describe("the method", () => {
  test("every method but POST on /order is 405 with Allow: POST; POST elsewhere is 405 with Allow: GET, HEAD", async () => {
    const { origin, post, written } = serve();
    for (const method of ["GET", "HEAD", "PUT", "DELETE", "OPTIONS"]) {
      const res = await fetch(`${origin}/${TOKEN}/order`, { method });
      await expectRefused(res, 405);
      expect(res.headers.get("allow")).toBe("POST");
    }
    for (const path of [`/${TOKEN}/`, `/${TOKEN}/board.json`, `/${TOKEN}/events`, "/health"]) {
      const res = await post(path, good(origin, { order: ["p-alpha"] }));
      await expectRefused(res, 405);
      expect(res.headers.get("allow")).toBe("GET, HEAD");
    }
    expect(written).toEqual([]);
  });
});

describe("the owner's same-origin request only", () => {
  test("without the token it is 401", async () => {
    const { origin, post, written } = serve();
    await expectRefused(await post("/order", good(origin, { order: ["p-alpha"] })), 401);
    await expectRefused(
      await post("/wrong-token-0123456789/order", good(origin, { order: [] })),
      401,
    );
    expect(written).toEqual([]);
  });

  test("a rebinding host name is 403 even with an Origin equal to it", async () => {
    const { origin, post, written } = serve();
    const forged = good(
      "http://pulse.example.org",
      { order: ["p-alpha"] },
      {
        Host: "pulse.example.org",
      },
    );
    expect(await expectRefused(await post(`/${TOKEN}/order`, forged), 403)).toBe("forbidden host");
    void origin;
    expect(written).toEqual([]);
  });

  test("a missing, foreign or cross-site origin is 403", async () => {
    const { origin, post, written } = serve();
    const cases: Array<Record<string, string>> = [
      { "Content-Type": "application/json" },
      { Origin: "http://pulse.example.org", "Content-Type": "application/json" },
      { Origin: origin, "Sec-Fetch-Site": "cross-site", "Content-Type": "application/json" },
      { Origin: origin, "Sec-Fetch-Site": "same-site", "Content-Type": "application/json" },
      { Origin: origin, "Sec-Fetch-Site": "none", "Content-Type": "application/json" },
      { Origin: "null", "Content-Type": "application/json" },
    ];
    for (const headers of cases) {
      const res = await post(`/${TOKEN}/order`, {
        headers,
        body: JSON.stringify({ order: ["p-alpha"] }),
      });
      expect({ headers, text: await expectRefused(res, 403) }).toEqual({
        headers,
        text: "forbidden origin",
      });
    }
    expect(written).toEqual([]);
  });
});

describe("a small list of ids only", () => {
  test("another content type is 415, also a form post", async () => {
    const { origin, post, written } = serve();
    for (const type of ["text/plain", "application/x-www-form-urlencoded", "multipart/form-data"]) {
      const res = await post(
        `/${TOKEN}/order`,
        good(origin, "order=p-alpha", { "Content-Type": type }),
      );
      await expectRefused(res, 415);
    }
    const missing = await post(`/${TOKEN}/order`, {
      headers: { Origin: origin },
      body: new Blob([JSON.stringify({ order: ["p-alpha"] })]),
    });
    await expectRefused(missing, 415);
    expect(written).toEqual([]);
  });

  test("a chunked body with no length is refused 413 as it crosses the cap, before it ends", async () => {
    const { listener, written } = serve();
    const req = rawPost(listener.port, `/${TOKEN}/order`);
    req.chunk('{"order":["p-alpha"],"pad":"');
    for (let i = 0; i <= PULSE_WEB_ORDER_MAX_BYTES / 500; i += 1) req.chunk("x".repeat(500));
    // No last chunk: the body never ends, so only a reader that counts as it reads can answer.
    expect(await req.answer()).toBe("HTTP/1.1 413 Payload Too Large");
    expect(written).toEqual([]);
  });

  test("a body that does not arrive whole within the deadline is 408; at most two are read at once", async () => {
    const { listener, origin, post, written } = serve({ orderBodyMs: 400 });
    const slow = rawPost(listener.port, `/${TOKEN}/order`);
    slow.chunk('{"order":[');
    const other = rawPost(listener.port, `/${TOKEN}/order`);
    other.chunk('{"order":[');
    await Bun.sleep(100);
    // Two bodies are being read: a third request waits for none of them.
    const third = await post(`/${TOKEN}/order`, good(origin, { order: ["p-alpha"] }));
    await expectRefused(third, 503);
    expect(await slow.answer()).toBe("HTTP/1.1 408 Request Timeout");
    expect(await other.answer()).toBe("HTTP/1.1 408 Request Timeout");
    const after = await post(`/${TOKEN}/order`, good(origin, { order: ["p-alpha"] }));
    expect(after.status).toBe(204);
    expect(written).toEqual([["p-alpha"]]);
  });

  test("a body over the cap is 413", async () => {
    const { origin, post, written } = serve();
    const big = JSON.stringify({ order: ["p-alpha"], pad: "x".repeat(PULSE_WEB_ORDER_MAX_BYTES) });
    await expectRefused(await post(`/${TOKEN}/order`, good(origin, big)), 413);
    expect(written).toEqual([]);
  });

  test("a body that is not exactly { order: [ids] } is 400", async () => {
    const bodies: unknown[] = [
      "not json",
      "[]",
      "null",
      { order: "p-alpha" },
      { order: ["p-alpha"], extra: true },
      {},
      { order: [7] },
      { order: ["old:Notes"] },
      { order: ["x:notes"] },
      { order: ["a".repeat(65)] },
      { order: Array.from({ length: PULSE_PROJECT_ORDER_MAX + 1 }, (_, i) => `p${i}`) },
    ];
    for (const body of bodies) {
      // A listener per body: the rate counts ten writes a minute.
      const { origin, post, written } = serve();
      const res = await post(`/${TOKEN}/order`, good(origin, body));
      expect({ body, status: res.status }).toEqual({ body, status: 400 });
      await expectRefused(res, 400);
      expect(written).toEqual([]);
    }
  });

  test("the eleventh write within a minute is 429 with Retry-After", async () => {
    const { origin, post, written } = serve();
    for (let i = 0; i < 10; i += 1) {
      // oxlint-disable-next-line no-await-in-loop -- the writes are counted in order
      const res = await post(`/${TOKEN}/order`, good(origin, { order: ["p-alpha"] }));
      expect(res.status).toBe(204);
    }
    const res = await post(`/${TOKEN}/order`, good(origin, { order: ["p-alpha"] }));
    await expectRefused(res, 429);
    const retry = Number(res.headers.get("retry-after"));
    expect(retry).toBeGreaterThan(0);
    expect(retry).toBeLessThanOrEqual(60);
    expect(written).toHaveLength(10);
  });
});

describe("the write", () => {
  test("a good write is 204 with no body; ids go to the writer as sent, repeats dropped", async () => {
    const { origin, post, written } = serve();
    const res = await post(
      `/${TOKEN}/order`,
      good(origin, { order: ["p-gamma", "outside", "p-gamma", "unknown"] }),
    );
    expect(res.status).toBe(204);
    expect(await res.text()).toBe("");
    for (const name of PROTECTIVE) expect(res.headers.get(name)).not.toBeNull();
    expect(written).toEqual([["p-gamma", "outside", "unknown"]]);
  });

  test("the Authorization header stands for the prefix; a charset is accepted", async () => {
    const { origin, written } = serve();
    const res = await fetch(`${origin}/order`, {
      ...good(
        origin,
        { order: ["outside"] },
        {
          Authorization: `Bearer ${TOKEN}`,
          "Content-Type": "application/json; charset=utf-8",
        },
      ),
    });
    expect(res.status).toBe(204);
    expect(written).toEqual([["outside"]]);
  });

  test("a writer that fails is 503 with a fixed line; a list that keeps nothing is 204", async () => {
    const failing = serve({
      order: () => {
        throw new Error("the store is gone");
      },
    });
    const res = await failing.post(`/${TOKEN}/order`, good(failing.origin, { order: ["p-alpha"] }));
    expect(await expectRefused(res, 503)).toBe("the order could not be saved");
    const empty = serve();
    const none = await empty.post(`/${TOKEN}/order`, good(empty.origin, { order: [] }));
    expect(none.status).toBe(204);
  });

  test("a group 2.2.0 wrote is named old:<key>; the limit is the setting's", async () => {
    const { origin, post, written } = serve();
    const ids = Array.from({ length: PULSE_PROJECT_ORDER_MAX - 1 }, (_, i) => `p${i}`);
    const res = await post(`/${TOKEN}/order`, good(origin, { order: ["old:notes", ...ids] }));
    expect(res.status).toBe(204);
    expect(written[0]?.[0]).toBe("old:notes");
    expect(written[0]).toHaveLength(PULSE_PROJECT_ORDER_MAX);
  });

  test("a board that cannot be read whole, or another store, refuses the write 503 with its own line", async () => {
    for (const [answer, line] of [
      ["incomplete", "the board could not be read whole; the order was not saved"],
      [
        "other-store",
        "the service no longer serves the store its configuration names; the order was not saved",
      ],
    ] as const) {
      const { origin, post } = serve({ order: () => answer });
      const res = await post(`/${TOKEN}/order`, good(origin, { order: ["p-alpha"] }));
      expect(await expectRefused(res, 503)).toBe(line);
    }
  });

  test("a listener with no writer answers 404 to the write", async () => {
    const { origin, post } = serve({ order: undefined });
    await expectRefused(await post(`/${TOKEN}/order`, good(origin, { order: ["p-alpha"] })), 404);
  });
});

describe("the closure review of the order route (change pulse-project-order)", () => {
  test("an old: id is checked by the board's own key rule: a key of letters outside the Latin script is taken (finding 3)", async () => {
    // A key of lowercase letters outside the Latin script, and one that
    // holds a combining mark NFC keeps, built from Unicode properties.
    const [notes] = wordsOutsideLatin(1, 6, "lower");
    const marked = `${letterWithLastingMark().text}${caselessLetters(3).join("")}-1`;
    const { origin, post, written } = serve();
    const res = await post(
      `/${TOKEN}/order`,
      good(origin, { order: [`old:${notes}`, `old:${marked}`] }),
    );
    expect(res.status).toBe(204);
    expect(written).toEqual([[`old:${notes}`, `old:${marked}`]]);
    for (const bad of [`old:${capitalised(notes!)}`, "old:notes-", "old:my notes", "old:"]) {
      const refused = serve();
      // oxlint-disable-next-line no-await-in-loop -- one listener per body
      const r = await refused.post(`/${TOKEN}/order`, good(refused.origin, { order: [bad] }));
      expect({ bad, status: r.status }).toEqual({ bad, status: 400 });
    }
  });

  test("the largest valid order, 64 ids of the longest form, is read whole (finding 4)", async () => {
    const { origin, post, written } = serve();
    // 64 distinct keys of 64 code units of three bytes each (ideographs,
    // built from Unicode properties), every one escaped as JSON may send it.
    const [filler, ...heads] = ideographs(PULSE_PROJECT_ORDER_MAX + 1, 0x4e00);
    expect(Buffer.byteLength(filler!)).toBe(3);
    const ids = heads.map((head) => `old:${head}${filler!.repeat(63)}`);
    // Every character of every id is escaped, the `old:` prefix and its colon
    // included: JSON may write any character as a `\uXXXX` escape.
    const escaped =
      '{"order":[' +
      ids
        .map(
          (id) =>
            `"${[...id].map((c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`).join("")}"`,
        )
        .join(",") +
      "]}";
    expect(Buffer.byteLength(escaped)).toBeLessThanOrEqual(PULSE_WEB_ORDER_MAX_BYTES);
    expect(Buffer.byteLength(escaped)).toBeGreaterThan(26_000);
    const res = await post(`/${TOKEN}/order`, good(origin, escaped));
    expect(res.status).toBe(204);
    expect(written[0]).toHaveLength(PULSE_PROJECT_ORDER_MAX);
    const over = serve();
    const big = JSON.stringify({ order: ["p-alpha"], pad: "x".repeat(PULSE_WEB_ORDER_MAX_BYTES) });
    await expectRefused(await over.post(`/${TOKEN}/order`, good(over.origin, big)), 413);
  });

  test("requests turned away while two bodies are read use none of the write allowance (finding 8)", async () => {
    const { listener, origin, post, written } = serve({ orderBodyMs: 400 });
    const slow = rawPost(listener.port, `/${TOKEN}/order`);
    slow.chunk('{"order":[');
    const other = rawPost(listener.port, `/${TOKEN}/order`);
    other.chunk('{"order":[');
    await Bun.sleep(100);
    for (let i = 0; i < 8; i += 1) {
      // oxlint-disable-next-line no-await-in-loop -- each is turned away in turn
      await expectRefused(await post(`/${TOKEN}/order`, good(origin, { order: ["p-alpha"] })), 503);
    }
    expect(await slow.answer()).toBe("HTTP/1.1 408 Request Timeout");
    expect(await other.answer()).toBe("HTTP/1.1 408 Request Timeout");
    const after = await post(`/${TOKEN}/order`, good(origin, { order: ["p-alpha"] }));
    expect(after.status).toBe(204);
    expect(written).toEqual([["p-alpha"]]);
  });

  test("a body that keeps trickling is cut at its deadline from admission, and its slot is used again (finding 9)", async () => {
    const { listener, origin, post, written } = serve({ orderBodyMs: 400 });
    const trickle = rawPost(listener.port, `/${TOKEN}/order`);
    const admitted = Date.now();
    trickle.chunk('{"order":[');
    // A chunk every 100 ms for twice the deadline: a deadline restarted at each chunk never ends.
    const sender = setInterval(() => trickle.chunk(" "), 100);
    try {
      expect(await trickle.answer(2000)).toBe("HTTP/1.1 408 Request Timeout");
    } finally {
      clearInterval(sender);
    }
    const took = Date.now() - admitted;
    expect(took).toBeGreaterThanOrEqual(350);
    expect(took).toBeLessThan(800);
    const again = rawPost(listener.port, `/${TOKEN}/order`);
    again.chunk('{"order":[');
    const reused = await post(`/${TOKEN}/order`, good(origin, { order: ["p-alpha"] }));
    expect(reused.status).toBe(204);
    expect(written).toEqual([["p-alpha"]]);
    expect(await again.answer()).toBe("HTTP/1.1 408 Request Timeout");
  });
});
