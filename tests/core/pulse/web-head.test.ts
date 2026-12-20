/**
 * The head of the pulse web page: the tags a private, read-only,
 * self-updating board page carries and no more, the tags that let a phone
 * install it as an application (its manifest, the home screen icon and the
 * standalone window of iOS), and its tab icon, the Open Second Brain logo
 * of the brand artwork, inlined as `data:` images so that it needs no route
 * and no request: an SVG, and a 32 pixel PNG for a browser that shows no
 * SVG icon. The page that carries them is refused like every other answer.
 */
import { afterEach, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { loadPulseWebApp } from "../../../src/core/pages/pulse/web-app.ts";
import { PULSE_WEB_SHELL_PATH, loadPulseWebShell } from "../../../src/core/pages/pulse/web-page.ts";
import { PulseWebRevision, servePulseWeb } from "../../../src/core/pages/pulse/web-server.ts";
import { OPEN_SECOND_BRAIN_VERSION } from "../../../src/core/version.ts";
import { oneProject } from "./fixtures/web-boards.ts";
import {
  decodeIcon,
  headTagsText,
  pngChunks,
  pngSize,
  tagsOf,
  type TagAttributes,
} from "./fixtures/web-head.ts";
import { Listeners } from "./fixtures/web-http.ts";
import { pageToken } from "./fixtures/web-token.ts";

const listeners = new Listeners();
afterEach(() => listeners.closeAll());

const BANNER = join(
  import.meta.dir,
  "..",
  "..",
  "..",
  "docs",
  "brand",
  "banner-open-second-brain-apb.svg",
);
const DESCRIPTION =
  "The pulse board of Open Second Brain: what the agents of each project report and need from you, updated live.";
const TOKEN = pageToken("icon");

const html = (): string => readFileSync(PULSE_WEB_SHELL_PATH, "utf8");
const head = (): string => headTagsText(html());
const metas = (): TagAttributes[] => tagsOf(head(), "meta");
const links = (): TagAttributes[] => tagsOf(head(), "link");

/** The value of a custom property in the one rule of `selector` inside `media` (or outside any). */
function customProperty(style: string, name: string, media: string | null): string | undefined {
  const text = style.replace(/\/\*[\s\S]*?\*\//g, "");
  const block =
    media === null
      ? text.slice(0, text.indexOf("@media"))
      : text.slice(text.indexOf(`@media ${media}`));
  return new RegExp(`${name}\\s*:\\s*([^;]+);`).exec(block)?.[1]?.trim();
}

/** The `d` of every path of the Open Second Brain logo in the brand banner. */
function logoPaths(): string[] {
  const banner = readFileSync(BANNER, "utf8");
  const group = banner.slice(banner.indexOf("<g "), banner.indexOf("</g>"));
  return [...group.matchAll(/\sd="([^"]+)"/g)].map((m) => m[1] ?? "");
}

function serve(token: string | null) {
  const listener = listeners.add(
    servePulseWeb({
      bind: "127.0.0.1",
      port: 0,
      hosts: [],
      token,
      storeId: "store-one",
      secret: new Uint8Array(32),
      shell: loadPulseWebShell(),
      app: loadPulseWebApp(),
      board: () => oneProject([]),
      revision: new PulseWebRevision(),
    }),
  );
  return (path: string, init: RequestInit = {}) =>
    fetch(`http://127.0.0.1:${listener.port}${path}`, init);
}

describe("the meta tags", () => {
  test("the head carries the tags of a private, read-only board page and no more", () => {
    expect(/<title>([^<]*)<\/title>/.exec(head())?.[1]).toBe("Pulse · Open Second Brain");
    expect(metas()).toEqual([
      { charset: "utf-8" },
      { name: "viewport", content: "width=device-width, initial-scale=1, viewport-fit=cover" },
      { name: "color-scheme", content: "light dark" },
      { name: "description", content: DESCRIPTION },
      { name: "robots", content: "noindex, nofollow" },
      { name: "theme-color", content: "#1f1f1f", media: "(prefers-color-scheme: light)" },
      { name: "theme-color", content: "#0c0b0b", media: "(prefers-color-scheme: dark)" },
      { name: "application-name", content: "Open Second Brain Pulse" },
      { name: "mobile-web-app-capable", content: "yes" },
      { name: "apple-mobile-web-app-capable", content: "yes" },
      { name: "apple-mobile-web-app-title", content: "Pulse" },
      // White text on a black bar in both themes, above the page rather than over it.
      { name: "apple-mobile-web-app-status-bar-style", content: "black" },
    ]);
  });

  test("the page links its manifest with credentials and its home screen icon, both beside it", () => {
    const [manifest, , , touch] = links();
    expect(manifest).toEqual({
      rel: "manifest",
      href: "manifest.webmanifest",
      crossorigin: "use-credentials",
    });
    expect(touch).toEqual({
      rel: "apple-touch-icon",
      sizes: "180x180",
      href: "apple-touch-icon.png",
    });
  });

  test("the cover viewport comes with the safe area on the header and the page frame", () => {
    const style = loadPulseWebShell().style.replace(/\/\*[\s\S]*?\*\//g, "");
    const rule = (selector: string): string =>
      new RegExp(`(?:^|\\n)${selector.replace(".", "\\.")} \\{([^}]*)\\}`).exec(style)?.[1] ?? "";
    const masthead = rule(".masthead");
    expect(masthead).toContain("padding-block-start: env(safe-area-inset-top, 0px);");
    expect(masthead).toContain(
      "padding-inline: env(safe-area-inset-left, 0px) env(safe-area-inset-right, 0px);",
    );
    const page = rule(".page");
    expect(page).toContain(
      "padding-block: var(--space-5) calc(var(--space-7) + env(safe-area-inset-bottom, 0px));",
    );
    expect(page).toContain(
      "padding-inline: env(safe-area-inset-left, 0px) env(safe-area-inset-right, 0px);",
    );
    // No other element is fixed or sticky to the edges a notch or a home indicator covers.
    expect(style).not.toMatch(/position:\s*sticky/);
    const fixed = [...style.matchAll(/([^{}]+)\{[^}]*position:\s*fixed/g)].map((m) => m[1]?.trim());
    expect(fixed).toEqual([".copy-buffer"]);
  });

  test("theme-color is the header bar's colour of each theme as the stylesheet defines it", () => {
    const style = loadPulseWebShell().style;
    const light = customProperty(style, "--mast", null);
    const dark = customProperty(style, "--mast", "(prefers-color-scheme: dark)");
    expect(light).toMatch(/^#[0-9a-f]{6}$/);
    expect(dark).toMatch(/^#[0-9a-f]{6}$/);
    const theme = metas().filter((m) => m["name"] === "theme-color");
    expect(theme.map((m) => [m["media"], m["content"]])).toEqual([
      ["(prefers-color-scheme: light)", light],
      ["(prefers-color-scheme: dark)", dark],
    ]);
  });

  test("no sharing preview: no Open Graph, no card, no preview image and no other link", () => {
    for (const meta of metas()) {
      expect({ meta, property: "property" in meta || "itemprop" in meta }).toEqual({
        meta,
        property: false,
      });
      expect(/^(og|twitter|fb|article|al):/i.test(meta["name"] ?? "")).toBe(false);
    }
    expect(head()).not.toMatch(/\bog:|twitter:|image_src|thumbnail|msapplication/i);
    expect(links().map((l) => l["rel"])).toEqual(["manifest", "icon", "icon", "apple-touch-icon"]);
  });

  test("no tag carries board text, an address, a host name or anything of the machine", () => {
    const values = [
      /<title>([^<]*)<\/title>/.exec(head())?.[1] ?? "",
      ...metas().flatMap((m) => Object.values(m)),
    ];
    for (const value of values) {
      expect({
        value,
        machine:
          /https?:|\/\/|example\.org|localhost|127\.0\.0\.1|\.md\b|=o2b|token|[{}<>]/i.test(
            value,
          ) || value.includes(OPEN_SECOND_BRAIN_VERSION),
      }).toEqual({ value, machine: false });
    }
  });
});

describe("the icon", () => {
  test("the tab icon is the Open Second Brain logo of the brand artwork, an SVG with nothing to load or run", () => {
    const [, tab] = links();
    const icon = decodeIcon(tab ?? {});
    expect([icon.rel, icon.type, tab?.["type"]]).toEqual([
      "icon",
      "image/svg+xml",
      "image/svg+xml",
    ]);
    const svg = icon.bytes.toString("utf8");
    const paths = logoPaths();
    expect(paths).toHaveLength(6);
    for (const d of paths) expect(svg.includes(`d="${d}"`)).toBe(true);
    expect([...svg.matchAll(/<path\b/g)]).toHaveLength(paths.length);
    expect(svg.startsWith('<svg xmlns="http://www.w3.org/2000/svg" viewBox="')).toBe(true);
    expect(svg.replace('xmlns="http://www.w3.org/2000/svg"', "")).not.toMatch(
      /https?:|\/\/|href|<image|<script|<style|<foreignObject|url\(|@import|\son[a-z]+=/i,
    );
    // The logo's own ground, as the banner draws it: the tile under the mark.
    expect(svg).toMatch(/<rect [^>]*fill="#1f1f1f"\/>/);
  });

  test("a 32 pixel PNG for a browser without SVG icons and an opaque 180 pixel PNG for the home screen", async () => {
    const [, , fallback] = links();
    const png = decodeIcon(fallback ?? {});
    expect([png.rel, png.type, png.sizes]).toEqual(["icon", "image/png", "32x32"]);
    expect(pngSize(png.bytes)).toEqual({ width: 32, height: 32 });
    const res = await serve(null)("/apple-touch-icon.png");
    expect([res.status, res.headers.get("content-type")]).toEqual([200, "image/png"]);
    const bytes = Buffer.from(await res.arrayBuffer());
    expect(pngSize(bytes)).toEqual({ width: 180, height: 180 });
    // Colour type 2 or 3 without a transparency chunk: the phone draws no black behind it.
    expect([2, 3]).toContain(bytes.readUInt8(25));
    expect(pngChunks(bytes)).not.toContain("tRNS");
    expect(pngChunks(bytes).at(-1)).toBe("IEND");
  });

  test("the tab icons are inline, and the policy adds only the page's own images and manifest", async () => {
    const [manifest, svg, png, touch] = links();
    for (const link of [svg, png])
      expect(link?.["href"]).toMatch(/^data:image\/(svg\+xml|png);base64,/);
    expect([manifest?.["href"], touch?.["href"]]).toEqual([
      "manifest.webmanifest",
      "apple-touch-icon.png",
    ]);
    expect(head()).not.toMatch(/\ssrc=/);
    const res = await serve(null)("/");
    const policy = res.headers.get("content-security-policy") ?? "";
    const directives = new Map(
      policy.split(";").map((d) => {
        const [name = "", ...sources] = d.trim().split(/\s+/);
        return [name, sources] as const;
      }),
    );
    expect(directives.get("default-src")).toEqual(["'none'"]);
    expect(directives.get("img-src")).toEqual(["data:", "'self'"]);
    expect(directives.get("manifest-src")).toEqual(["'self'"]);
    expect(directives.get("connect-src")).toEqual(["'self'"]);
    expect([...directives.keys()]).toEqual([
      "default-src",
      "script-src",
      "style-src",
      "img-src",
      "manifest-src",
      "connect-src",
      "base-uri",
      "form-action",
      "frame-ancestors",
    ]);
    expect(await res.text()).toBe(html());
  });
});

describe("served with the page", () => {
  test("the icon comes with the page and is refused with it: wrong host, no token, another site", async () => {
    const get = serve(TOKEN);
    const page = await get(`/${TOKEN}/`);
    expect(page.status).toBe(200);
    expect(await page.text()).toContain('rel="apple-touch-icon"');
    const refusals: Array<[string, RequestInit, number, string]> = [
      [`/${TOKEN}/`, { headers: { Host: "pulse.example.org" } }, 403, "forbidden host"],
      ["/", {}, 401, "unauthorized"],
      [`/${TOKEN}/`, { headers: { "Sec-Fetch-Site": "cross-site" } }, 403, "forbidden origin"],
      [`/${TOKEN}/`, { headers: { Origin: "http://pulse.example.org" } }, 403, "forbidden origin"],
    ];
    const answers = await Promise.all(
      refusals.map(async ([path, init]) => {
        const res = await get(path, init);
        return {
          path,
          status: res.status,
          text: await res.text(),
          type: res.headers.get("content-type"),
        };
      }),
    );
    expect(answers).toEqual(
      refusals.map(([path, , status, text]) => ({
        path,
        status,
        text,
        type: "text/plain; charset=utf-8",
      })),
    );
  });

  test("a browser's own /favicon.ico stays a plain refusal that reveals nothing", async () => {
    const answers: Array<[string | null, string, number, string]> = [
      [TOKEN, "/favicon.ico", 401, "unauthorized"],
      [TOKEN, `/${TOKEN}/favicon.ico`, 404, "not found"],
      [null, "/favicon.ico", 404, "not found"],
    ];
    const seen = await Promise.all(
      answers.map(async ([token, path]) => {
        const res = await serve(token)(path);
        return {
          path,
          status: res.status,
          text: await res.text(),
          type: res.headers.get("content-type"),
        };
      }),
    );
    expect(seen).toEqual(
      answers.map(([, path, status, text]) => ({
        path,
        status,
        text,
        type: "text/plain; charset=utf-8",
      })),
    );
  });
});
