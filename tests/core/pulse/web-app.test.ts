/**
 * The pulse page as an installable web application: the web app manifest
 * and the icons served beside the page, their headers, and their access
 * rule, which is the page's own, except that the manifest is not served
 * under the token's address prefix, so Chromium's install flow never takes
 * an address that carries the token as a start address. The packaged
 * files are read at start only when each is a regular file of a bounded
 * size and not itself a link, so a file that is itself a link, a FIFO or
 * oversized ends the start at once. Every listener binds the IPv4 loopback address on a port
 * the system chooses and is closed after its test.
 */
import { afterEach, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { cpSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import {
  PULSE_WEB_ICONS,
  PULSE_WEB_ICONS_DIR,
  PULSE_WEB_MANIFEST_ROUTE,
  loadPulseWebApp,
  type PulseWebApp,
} from "../../../src/core/pages/pulse/web-app.ts";
import { PULSE_WEB_DIR, loadPulseWebShell } from "../../../src/core/pages/pulse/web-page.ts";
import { startPulseWeb } from "../../../src/core/pages/pulse/web-port.ts";
import { PulseWebRevision, servePulseWeb } from "../../../src/core/pages/pulse/web-server.ts";
import { OPEN_SECOND_BRAIN_VERSION } from "../../../src/core/version.ts";
import { tempDirs } from "../../helpers/temp-dir.ts";
import { oneProject } from "./fixtures/web-boards.ts";
import { pngChunks, pngSize } from "./fixtures/web-head.ts";
import { Listeners } from "./fixtures/web-http.ts";
import { pageToken } from "./fixtures/web-token.ts";

const listeners = new Listeners();
afterEach(() => listeners.closeAll());
const mkTemp = tempDirs();

const SHELL = loadPulseWebShell();
const APP = loadPulseWebApp();
const TOKEN = pageToken("install");
const WRONG = pageToken("wrong");
const HOST = "pulse.example.org";
const STORE_ID = "store-install-one";
const ICON_ROUTES = [
  "/icon-192.png",
  "/icon-512.png",
  "/icon-maskable-512.png",
  "/apple-touch-icon.png",
];
const APP_ROUTES = [PULSE_WEB_MANIFEST_ROUTE, ...ICON_ROUTES];

function serve(options: { token?: string | null; hosts?: string[]; app?: PulseWebApp } = {}) {
  const listener = listeners.add(
    servePulseWeb({
      bind: "127.0.0.1",
      port: 0,
      hosts: options.hosts ?? [],
      token: options.token ?? null,
      storeId: STORE_ID,
      secret: new Uint8Array(32),
      shell: SHELL,
      app: options.app ?? APP,
      board: () => oneProject([]),
      revision: new PulseWebRevision(),
    }),
  );
  const base = `http://127.0.0.1:${listener.port}`;
  return {
    base,
    get: (path: string, init: RequestInit = {}) => fetch(`${base}${path}`, init),
  };
}

/**
 * The headers of an answer but the runtime's own that differ between two
 * answers. Bun 1.5 names `connection` on the answer to a HEAD only.
 */
const steadyHeaders = (res: Response): Record<string, string> =>
  Object.fromEntries(
    [...res.headers.entries()].filter(
      ([name]) => !["connection", "date", "content-length"].includes(name),
    ),
  );

type Get = (path: string, init?: RequestInit) => Promise<Response>;

/** One request to the page, the manifest and the home screen icon each, the same way. */
async function threeWays(get: Get, prefix: string, init: RequestInit = {}) {
  return Promise.all(
    ["/", PULSE_WEB_MANIFEST_ROUTE, "/apple-touch-icon.png"].map(async (route) => {
      const res = await get(`${prefix}${route}`, init);
      return { status: res.status, text: res.status === 200 ? "" : await res.text() };
    }),
  );
}

/** The value of a custom property in the root rule (`media` null) or in the rule of `media`. */
function customProperty(name: string, media: string | null): string | undefined {
  const text = SHELL.style.replace(/\/\*[\s\S]*?\*\//g, "");
  const block =
    media === null
      ? text.slice(0, text.indexOf("@media"))
      : text.slice(text.indexOf(`@media ${media}`));
  return new RegExp(`${name}\\s*:\\s*([^;]+);`).exec(block)?.[1]?.trim();
}

interface ManifestIcon {
  readonly src: string;
  readonly sizes: string;
  readonly type: string;
  readonly purpose: string;
}

async function manifestOf(res: Response): Promise<Record<string, unknown>> {
  return (await res.json()) as Record<string, unknown>;
}

/**
 * The start address and the identity a browser gives the application
 * installed from the page at `page`, by the processing rules of the Web
 * Application Manifest: `start_url` is resolved against the manifest's
 * address (the page's address when it is absent); `id` defaults to that
 * start address, and an `id` the manifest gives is resolved against the
 * start address's origin, not its path.
 */
function installedAs(manifest: Record<string, unknown>, page: string) {
  const manifestUrl = new URL(PULSE_WEB_MANIFEST_ROUTE.slice(1), page);
  const start = manifest["start_url"];
  const startUrl =
    typeof start === "string" && start !== "" ? new URL(start, manifestUrl) : new URL(page);
  const given = manifest["id"];
  const id =
    typeof given === "string" && given !== "" ? new URL(given, startUrl.origin) : new URL(startUrl);
  id.hash = "";
  return {
    start: startUrl.href,
    id: id.href,
    icon: new URL("icon-192.png", manifestUrl).href,
  };
}

describe("the manifest", () => {
  test("is served at its route as a web app manifest with the protective headers", async () => {
    const { get } = serve();
    const res = await get(PULSE_WEB_MANIFEST_ROUTE);
    expect(res.status).toBe(200);
    const headers = Object.fromEntries(
      [...res.headers.entries()].filter(
        ([name]) => !["connection", "date", "content-length"].includes(name),
      ),
    );
    expect(headers).toEqual({
      "content-security-policy": SHELL.csp,
      "x-frame-options": "DENY",
      "x-content-type-options": "nosniff",
      "referrer-policy": "no-referrer",
      "cross-origin-resource-policy": "same-origin",
      "cache-control": "private, no-cache",
      "content-type": "application/manifest+json",
      etag: expect.stringMatching(/^"[A-Za-z0-9_-]{27}"$/),
    });
    expect(res.headers.has("access-control-allow-origin")).toBe(false);
    await manifestOf(res);
  });

  test("names the application, its window and its colours, every address relative to the page", async () => {
    const manifest = await manifestOf(await serve().get(PULSE_WEB_MANIFEST_ROUTE));
    expect(Object.keys(manifest).toSorted()).toEqual(
      [
        "background_color",
        "description",
        "display",
        "icons",
        "lang",
        "name",
        "scope",
        "short_name",
        "start_url",
        "theme_color",
      ].toSorted(),
    );
    expect(manifest).toMatchObject({
      name: "Open Second Brain Pulse",
      short_name: "Pulse",
      start_url: "./",
      scope: "./",
      display: "standalone",
      lang: "en",
    });
    expect(String(manifest["description"])).toMatch(/^[A-Z][^!]*\.$/);
    expect(String(manifest["description"])).toContain("Open Second Brain");
    // The description of D1: the board is where agents report to the owner too.
    expect(String(manifest["description"])).toBe(
      "The pulse board of Open Second Brain: what the agents of each project report and need from you, updated live.",
    );
    // The header bar of the light theme and its paper, as the stylesheet defines them.
    expect(manifest["theme_color"]).toBe(customProperty("--mast", null));
    expect(manifest["background_color"]).toBe(customProperty("--paper", null));
    expect(manifest["lang"]).toBe(/<html lang="([^"]+)">/.exec(SHELL.html)?.[1]);
  });

  test("installs as the page's own address under any host and any path, two paths of one host two applications", async () => {
    const manifest = await manifestOf(await serve().get(PULSE_WEB_MANIFEST_ROUTE));
    const pages = [
      "http://127.0.0.1:7857/",
      "https://pulse.example.org/",
      "https://pulse.example.org/pulse-a/",
      "https://pulse.example.org/pulse-b/",
    ];
    expect(pages.map((page) => installedAs(manifest, page))).toEqual(
      pages.map((page) => ({ start: page, id: page, icon: `${page}icon-192.png` })),
    );
  });

  test("holds nothing private and nothing of the machine", async () => {
    const { get, base } = serve({ hosts: ["pulse.example.org"] });
    const text = await (await get(PULSE_WEB_MANIFEST_ROUTE)).text();
    for (const banned of [
      base,
      new URL(base).port,
      STORE_ID,
      OPEN_SECOND_BRAIN_VERSION,
      "pulse.example.org",
      "127.0.0.1",
      "localhost",
      'open-second-brain"',
      "http",
      "//",
    ]) {
      expect({ banned, found: text.includes(banned) }).toEqual({ banned, found: false });
    }
  });

  test("lists a 192 and a 512 pixel icon for any use and a separate maskable one", async () => {
    const manifest = await manifestOf(await serve().get(PULSE_WEB_MANIFEST_ROUTE));
    const icons = manifest["icons"] as ManifestIcon[];
    expect(icons.map((i) => [i.sizes, i.type, i.purpose])).toEqual([
      ["192x192", "image/png", "any"],
      ["512x512", "image/png", "any"],
      ["512x512", "image/png", "maskable"],
    ]);
    for (const icon of icons) expect(icon.src).toMatch(/^[a-z0-9-]+\.png$/);
  });
});

describe("the installed application start", () => {
  test("the installed application starts on Android", async () => {
    const { get } = serve();
    const res = await get("/", {
      headers: {
        "Sec-Fetch-Site": "cross-site",
        "Sec-Fetch-Mode": "navigate",
        "Sec-Fetch-Dest": "document",
        "Sec-Fetch-User": "?1",
      },
    });
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("text/html; charset=utf-8");
    expect(await res.text()).toBe(SHELL.html);
  });
});

describe("the icons", () => {
  test("every icon the manifest names answers a PNG of the size it declares", async () => {
    const { get, base } = serve();
    const manifestUrl = `${base}${PULSE_WEB_MANIFEST_ROUTE}`;
    const icons = (await manifestOf(await get(PULSE_WEB_MANIFEST_ROUTE)))[
      "icons"
    ] as ManifestIcon[];
    const seen = await Promise.all(
      icons.map(async (icon) => {
        const res = await fetch(new URL(icon.src, manifestUrl));
        const bytes = Buffer.from(await res.arrayBuffer());
        const { width, height } = pngSize(bytes);
        return {
          src: icon.src,
          status: res.status,
          type: res.headers.get("content-type"),
          nosniff: res.headers.get("x-content-type-options"),
          size: `${width}x${height}`,
        };
      }),
    );
    expect(seen).toEqual(
      icons.map((icon) => ({
        src: icon.src,
        status: 200,
        type: "image/png",
        nosniff: "nosniff",
        size: icon.sizes,
      })),
    );
  });

  test("the maskable icon and the home screen icon are opaque edge to edge, the others keep their rounded corners", async () => {
    const { get } = serve();
    const read = async (path: string) => Buffer.from(await (await get(path)).arrayBuffer());
    const touch = await read("/apple-touch-icon.png");
    const maskable = await read("/icon-maskable-512.png");
    expect(pngSize(touch)).toEqual({ width: 180, height: 180 });
    for (const bytes of [touch, maskable]) {
      // Colour type 2 or 3 without a transparency chunk: no alpha anywhere.
      expect([2, 3]).toContain(bytes.readUInt8(25));
      expect(pngChunks(bytes)).not.toContain("tRNS");
    }
    const rounded = await Promise.all(["/icon-192.png", "/icon-512.png"].map(read));
    expect(rounded.map((bytes) => bytes.readUInt8(25))).toEqual([6, 6]);
  });

  test("the four icons stay small", () => {
    const total = [...APP.files.values()]
      .filter((file) => file.type === "image/png")
      .reduce((sum, file) => sum + file.body.byteLength, 0);
    expect(PULSE_WEB_ICONS).toHaveLength(4);
    expect(total).toBeLessThan(60 * 1024);
  });
});

describe("the methods and the validator", () => {
  test("HEAD answers the headers of GET with an empty body", async () => {
    const { get } = serve();
    const pairs = await Promise.all(
      APP_ROUTES.map(async (path) => {
        const full = await get(path);
        await full.arrayBuffer();
        const head = await get(path, { method: "HEAD" });
        return {
          path,
          status: head.status,
          body: await head.text(),
          same: steadyHeaders(head),
          full: steadyHeaders(full),
        };
      }),
    );
    for (const pair of pairs) {
      expect({ path: pair.path, status: pair.status, body: pair.body }).toEqual({
        path: pair.path,
        status: 200,
        body: "",
      });
      expect(pair.same).toEqual(pair.full);
    }
  });

  test("any other method is refused 405 with Allow: GET, HEAD", async () => {
    const { get } = serve();
    const answers = await Promise.all(
      APP_ROUTES.flatMap((path) =>
        ["POST", "PUT", "DELETE"].map(async (method) => {
          const res = await get(path, { method });
          return { path, method, status: res.status, allow: res.headers.get("allow") };
        }),
      ),
    );
    for (const answer of answers) {
      expect(answer).toEqual({ ...answer, status: 405, allow: "GET, HEAD" });
    }
  });

  test("a request that names the current validator gets 304 and no body, another gets the file", async () => {
    const { get } = serve();
    const seen = await Promise.all(
      APP_ROUTES.map(async (path) => {
        const first = await get(path);
        const etag = first.headers.get("etag") ?? "";
        await first.arrayBuffer();
        const again = await get(path, { headers: { "If-None-Match": `"other", ${etag}` } });
        const changed = await get(path, { headers: { "If-None-Match": '"other"' } });
        await changed.arrayBuffer();
        return {
          path,
          again: [again.status, await again.text(), again.headers.get("cache-control")],
          changed: changed.status,
        };
      }),
    );
    expect(seen).toEqual(
      APP_ROUTES.map((path) => ({ path, again: [304, "", "private, no-cache"], changed: 200 })),
    );
  });

  test("changed icon bytes of the same length get another validator, and the previous one no longer answers 304", async () => {
    const dir = mkTemp("pulse-web-icons-");
    cpSync(PULSE_WEB_ICONS_DIR, dir, { recursive: true });
    const before = serve({ app: loadPulseWebApp(dir) });
    const icon = join(dir, "icon-192.png");
    // One byte replaced, the length kept: a validator of the length alone would not see it.
    const changedBytes = readFileSync(icon);
    changedBytes[changedBytes.length - 1] = (changedBytes.at(-1) ?? 0) ^ 0xff;
    writeFileSync(icon, changedBytes);
    const after = serve({ app: loadPulseWebApp(dir) });
    const first = await before.get("/icon-192.png");
    const previous = first.headers.get("etag") ?? "";
    await first.arrayBuffer();
    const again = await after.get("/icon-192.png", { headers: { "If-None-Match": previous } });
    const body = Buffer.from(await again.arrayBuffer());
    const current = again.headers.get("etag") ?? "";
    const revalidated = await after.get("/icon-192.png", { headers: { "If-None-Match": current } });
    expect({
      status: again.status,
      newValidator: current !== previous && /^"[A-Za-z0-9_-]{27}"$/.test(current),
      newBytes: body.equals(changedBytes),
      revalidated: revalidated.status,
    }).toEqual({ status: 200, newValidator: true, newBytes: true, revalidated: 304 });
  });

  test("unchanged files read again by another start keep their validators and answer 304", async () => {
    const dir = mkTemp("pulse-web-icons-");
    cpSync(PULSE_WEB_ICONS_DIR, dir, { recursive: true });
    const first = loadPulseWebApp(dir);
    const again = loadPulseWebApp(dir);
    const { get } = serve({ app: again });
    const seen = await Promise.all(
      APP_ROUTES.map(async (path) => {
        const earlier = first.files.get(path)?.etag ?? "";
        const res = await get(path, { headers: { "If-None-Match": earlier } });
        return { path, same: again.files.get(path)?.etag === earlier, status: res.status };
      }),
    );
    expect(seen).toEqual(APP_ROUTES.map((path) => ({ path, same: true, status: 304 })));
  });

  test("a request naming the current validator that fails the access rule gets the refusal, never 304", async () => {
    const { get } = serve({ token: TOKEN });
    const bearer = { Authorization: `Bearer ${TOKEN}` };
    // Label, address prefix, routes, headers, and the refusal expected.
    const cases: Array<[string, string, string[], Record<string, string>, number, string]> = [
      ["no token", "", APP_ROUTES, {}, 401, "unauthorized"],
      ["a wrong token", "", APP_ROUTES, { Authorization: `Bearer ${WRONG}` }, 401, "unauthorized"],
      ["an unlisted host", "", APP_ROUTES, { ...bearer, Host: HOST }, 403, "forbidden host"],
      [
        "another site",
        "",
        APP_ROUTES,
        { ...bearer, "Sec-Fetch-Site": "cross-site" },
        403,
        "forbidden origin",
      ],
      [
        "a foreign origin",
        "",
        APP_ROUTES,
        { ...bearer, Origin: `http://${HOST}` },
        403,
        "forbidden origin",
      ],
      [
        "the manifest under the token's prefix",
        `/${TOKEN}`,
        [PULSE_WEB_MANIFEST_ROUTE],
        {},
        404,
        "not found",
      ],
    ];
    const asks = cases.flatMap(([label, prefix, routes, headers, status, text]) =>
      routes.flatMap((path) =>
        ["GET", "HEAD"].map((method) => ({ label, prefix, headers, path, method, status, text })),
      ),
    );
    const seen = await Promise.all(
      asks.map(async ({ label, prefix, headers, path, method }) => {
        const etag = APP.files.get(path)?.etag ?? "";
        const res = await get(`${prefix}${path}`, {
          method,
          headers: { ...headers, "If-None-Match": etag },
        });
        return {
          label,
          path,
          method,
          status: res.status,
          text: await res.text(),
          etag: res.headers.get("etag"),
        };
      }),
    );
    expect(seen).toEqual(
      asks.map(({ label, path, method, status, text }) => ({
        label,
        path,
        method,
        status,
        text: method === "HEAD" ? "" : text,
        etag: null,
      })),
    );
  });
});

describe("the access rule of the page", () => {
  test("a refused request is refused the same for the page, the manifest and the icons", async () => {
    const { get } = serve({ token: TOKEN });
    const bearer = { Authorization: `Bearer ${TOKEN}` };
    const cases: Array<[string, string, RequestInit, number, string]> = [
      ["no token", "", {}, 401, "unauthorized"],
      ["a wrong token", "", { headers: { Authorization: `Bearer ${WRONG}` } }, 401, "unauthorized"],
      ["an unlisted host", "", { headers: { ...bearer, Host: HOST } }, 403, "forbidden host"],
      [
        "an unlisted host, prefixed",
        `/${TOKEN}`,
        { headers: { Host: HOST } },
        403,
        "forbidden host",
      ],
      [
        "another site",
        "",
        { headers: { ...bearer, "Sec-Fetch-Site": "cross-site" } },
        403,
        "forbidden origin",
      ],
      [
        "a foreign origin",
        "",
        { headers: { ...bearer, Origin: `http://${HOST}` } },
        403,
        "forbidden origin",
      ],
    ];
    const seen = await Promise.all(
      cases.map(async ([label, prefix, init]) => ({
        label,
        answers: await threeWays(get, prefix, init),
      })),
    );
    expect(seen).toEqual(
      cases.map(([label, , , status, text]) => ({
        label,
        answers: [0, 1, 2].map(() => ({ status, text })),
      })),
    );
  });

  test("a listed host and the token in the header serve all three", async () => {
    const { get } = serve({ token: TOKEN, hosts: ["pulse.example.org"] });
    const init = { headers: { Authorization: `Bearer ${TOKEN}`, Host: "pulse.example.org" } };
    expect(await threeWays(get, "", init)).toEqual(
      [0, 1, 2].map(() => ({ status: 200, text: "" })),
    );
  });

  test("without a token the loopback page serves all three", async () => {
    const { get } = serve();
    expect(await threeWays(get, "")).toEqual([0, 1, 2].map(() => ({ status: 200, text: "" })));
  });

  test("under the token's address prefix the page and the icons are served and the manifest is not", async () => {
    const { get } = serve({ token: TOKEN });
    expect(await threeWays(get, `/${TOKEN}`)).toEqual([
      { status: 200, text: "" },
      { status: 404, text: "not found" },
      { status: 200, text: "" },
    ]);
    const icons = await Promise.all(
      ICON_ROUTES.map(async (route) => {
        const res = await get(`/${TOKEN}${route}`);
        await res.arrayBuffer();
        return [route, res.status];
      }),
    );
    expect(icons).toEqual(ICON_ROUTES.map((route) => [route, 200]));
  });
});

/** A copy of the packaged web folder, `change` applied to it. */
function webCopy(change: (dir: string) => void): string {
  const dir = mkTemp("pulse-web-files-");
  cpSync(PULSE_WEB_DIR, dir, { recursive: true });
  change(dir);
  return dir;
}

/** Put a FIFO with no writer at `path`, in place of the file there. */
function fifoAt(path: string): void {
  rmSync(path);
  expect(spawnSync("mkfifo", [path]).status).toBe(0);
}

describe("the packaged files at start", () => {
  const IS_WINDOWS = process.platform === "win32";
  const NO_FIFO = IS_WINDOWS || Bun.which("mkfifo") === null;
  const WORKER = join(import.meta.dir, "fixtures", "web-start-worker.ts");
  /** How long a start in the second process may take before it counts as held. */
  const START_LIMIT_MS = 10_000;
  const settings = { enabled: true, bind: "127.0.0.1", hosts: [], token: null, refusal: null };

  /** The start's outcome on the web folder `webDir`, in this process. */
  async function startOn(webDir: string) {
    const start = await startPulseWeb({
      store: { storeId: STORE_ID, deviceStateDir: mkTemp("pulse-web-files-state-") },
      settings,
      board: () => oneProject([]),
      revision: new PulseWebRevision(),
      basePort: 0,
      webDir,
    });
    if (start.kind === "bound") listeners.add(start.listener);
    return start.kind === "listener-failed"
      ? { kind: start.kind, message: start.message }
      : { kind: start.kind };
  }

  /**
   * The start's outcome on the web folder `webDir`, in a second process: a
   * read that waits holds that process, which is killed at the limit
   * (`held`), never this one.
   */
  function startElsewhere(webDir: string) {
    const run = spawnSync(process.execPath, [WORKER, webDir, mkTemp("pulse-web-files-state-")], {
      encoding: "utf8",
      timeout: START_LIMIT_MS,
      killSignal: "SIGKILL",
    });
    if (run.signal !== null) return { kind: "held" };
    if (run.status !== 0) throw new Error(`the start process failed: ${run.stderr}`);
    return JSON.parse(run.stdout.trim()) as { kind: string; message?: string };
  }

  test("an unchanged copy of the folder starts", async () => {
    expect(await startOn(webCopy(() => undefined))).toEqual({ kind: "bound" });
  });

  test("an icon larger than the cap ends the start with the reason", async () => {
    const dir = webCopy((d) => {
      const icon = join(d, "icons", "icon-maskable-512.png");
      writeFileSync(icon, Buffer.concat([readFileSync(icon), Buffer.alloc(256 * 1024)]));
    });
    expect(await startOn(dir)).toEqual({
      kind: "listener-failed",
      message: "the packaged page icon icon-maskable-512.png is larger than 256 KiB",
    });
  });

  test.skipIf(IS_WINDOWS)(
    "an icon that is a symbolic link ends the start with the reason",
    async () => {
      const dir = webCopy((d) => {
        const icon = join(d, "icons", "icon-512.png");
        const elsewhere = join(d, "elsewhere.png");
        cpSync(icon, elsewhere);
        rmSync(icon);
        symlinkSync(elsewhere, icon);
      });
      expect(await startOn(dir)).toEqual({
        kind: "listener-failed",
        message: "the packaged page icon icon-512.png is a symbolic link",
      });
    },
  );

  test.skipIf(NO_FIFO)(
    "an icon that is a FIFO with no writer ends the start at once with the reason",
    () => {
      const dir = webCopy((d) => fifoAt(join(d, "icons", "icon-192.png")));
      expect(startElsewhere(dir)).toEqual({
        kind: "listener-failed",
        message: "the packaged page icon icon-192.png is not a regular file",
      });
    },
    START_LIMIT_MS * 2,
  );

  test.skipIf(NO_FIFO)(
    "a page shell that is a FIFO with no writer ends the start at once with the reason",
    () => {
      const dir = webCopy((d) => fifoAt(join(d, "shell.html")));
      expect(startElsewhere(dir)).toEqual({
        kind: "listener-failed",
        message: "the packaged page shell is not a regular file",
      });
    },
    START_LIMIT_MS * 2,
  );
});

test("a started service serves the packaged manifest and icons", async () => {
  const start = await startPulseWeb({
    store: { storeId: STORE_ID, deviceStateDir: mkTemp("pulse-web-app-") },
    settings: { enabled: true, bind: "127.0.0.1", hosts: [], token: null, refusal: null },
    board: () => oneProject([]),
    revision: new PulseWebRevision(),
    basePort: 0,
  });
  if (start.kind !== "bound") throw new Error(`expected a bound listener, got ${start.kind}`);
  listeners.add(start.listener);
  const statuses = await Promise.all(
    APP_ROUTES.map(async (path) => {
      const res = await fetch(`http://127.0.0.1:${start.port}${path}`);
      await res.arrayBuffer();
      return [path, res.status, res.headers.get("content-type")];
    }),
  );
  expect(statuses).toEqual(
    APP_ROUTES.map((path) => [
      path,
      200,
      path === PULSE_WEB_MANIFEST_ROUTE ? "application/manifest+json" : "image/png",
    ]),
  );
});
