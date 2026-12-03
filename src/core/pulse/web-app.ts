/**
 * The pulse page as an installable web application: its web app manifest
 * and its icons, served by the page's own listener beside the page
 * (`web-server.ts`), on the same access rule as the page.
 *
 * The manifest names only relative addresses (`./` for the start and the
 * scope, the icon files beside it), so the browser resolves them against
 * the address it fetched the manifest from and one manifest fits every
 * host name and every path a reverse proxy puts the page under. It names
 * no `id`: the application's identity is then its resolved start address,
 * so two services under two paths of one host are two applications,
 * where an `id` of `./` would resolve against the host alone and make
 * them one. It holds nothing private and nothing of the machine: no host,
 * no store, no token, no project. Its colours are the page's own: the
 * header bar's colour of the light theme (the page's light `theme-color`)
 * and the paper of the light theme.
 *
 * The icons are the Open Second Brain logo, the drawing of the page's
 * inline tab icon, as packaged PNG files under `web/icons/`, regenerated
 * by `scripts/pulse-web-icons.ts`. They are read once at start, like the
 * page shell, and only when each is a regular file of at most
 * {@link PULSE_WEB_ICON_MAX_BYTES} and not itself a symbolic link: an
 * icon that is itself a link, a FIFO or larger ends the start with the
 * reason. The folders that hold the icons are not checked.
 */

import { createHash } from "node:crypto";
import { resolve } from "node:path";

import { PULSE_WEB_DIR, readPackagedWebFile } from "./web-page.ts";

/** The packaged icons' folder name in {@link PULSE_WEB_DIR}. */
export const PULSE_WEB_ICONS_FOLDER = "icons";

/** The packaged icons. */
export const PULSE_WEB_ICONS_DIR = resolve(PULSE_WEB_DIR, PULSE_WEB_ICONS_FOLDER);

/** The largest icon the start reads, in bytes: the four packaged ones are under 60 KiB together. */
export const PULSE_WEB_ICON_MAX_BYTES = 256 * 1024;

/** The route of the manifest. */
export const PULSE_WEB_MANIFEST_ROUTE = "/manifest.webmanifest";

/** The content type of the manifest. */
export const PULSE_WEB_MANIFEST_TYPE = "application/manifest+json";

/** The colour of the header bar in the light theme: the page's light `theme-color`. */
export const PULSE_WEB_THEME_COLOR = "#1f1f1f";

/** The paper of the light theme: the page's background. */
export const PULSE_WEB_BACKGROUND_COLOR = "#fbfaf6";

/** One packaged icon: its file, its side in pixels and what the manifest says it is for. */
export interface PulseWebIconSpec {
  readonly file: string;
  readonly size: number;
  /** `null` for the iOS home screen icon, which the head links and the manifest does not name. */
  readonly purpose: "any" | "maskable" | null;
}

/** The packaged icons, in the manifest's order, the iOS home screen icon last. */
export const PULSE_WEB_ICONS: ReadonlyArray<PulseWebIconSpec> = [
  { file: "icon-192.png", size: 192, purpose: "any" },
  { file: "icon-512.png", size: 512, purpose: "any" },
  { file: "icon-maskable-512.png", size: 512, purpose: "maskable" },
  { file: "apple-touch-icon.png", size: 180, purpose: null },
];

/** The web app manifest of the page. */
export function pulseWebManifest(): Record<string, unknown> {
  return {
    name: "Open Second Brain Pulse",
    short_name: "Pulse",
    description:
      "The pulse board of Open Second Brain: what the agents of each project report and need from you, updated live.",
    lang: "en",
    start_url: "./",
    scope: "./",
    display: "standalone",
    background_color: PULSE_WEB_BACKGROUND_COLOR,
    theme_color: PULSE_WEB_THEME_COLOR,
    icons: PULSE_WEB_ICONS.flatMap((icon) =>
      icon.purpose === null
        ? []
        : [
            {
              src: icon.file,
              sizes: `${icon.size}x${icon.size}`,
              type: "image/png",
              purpose: icon.purpose,
            },
          ],
    ),
  };
}

/** One file of the application, as the listener serves it. */
export interface PulseWebAppFile {
  readonly body: Uint8Array;
  readonly type: string;
  /** A strong validator of the bytes, quoted. */
  readonly etag: string;
  /** The manifest: never served under the token's address prefix. */
  readonly manifest: boolean;
}

/** The manifest and the icons by route path (`/manifest.webmanifest`, `/icon-192.png`, ...). */
export interface PulseWebApp {
  readonly files: ReadonlyMap<string, PulseWebAppFile>;
}

/** A quoted strong validator of some bytes. */
function etagOf(body: Uint8Array): string {
  return `"${createHash("sha256").update(body).digest("base64url").slice(0, 27)}"`;
}

/**
 * Read the packaged icons and build the manifest; throws
 * `PulseWebFileRefused` naming the icon and the reason when one is not a
 * regular file of at most {@link PULSE_WEB_ICON_MAX_BYTES}.
 */
export function loadPulseWebApp(dir: string = PULSE_WEB_ICONS_DIR): PulseWebApp {
  const files = new Map<string, PulseWebAppFile>();
  const manifest = new TextEncoder().encode(`${JSON.stringify(pulseWebManifest(), null, 2)}\n`);
  files.set(PULSE_WEB_MANIFEST_ROUTE, {
    body: manifest,
    type: PULSE_WEB_MANIFEST_TYPE,
    etag: etagOf(manifest),
    manifest: true,
  });
  for (const icon of PULSE_WEB_ICONS) {
    const body = new Uint8Array(
      readPackagedWebFile(
        resolve(dir, icon.file),
        `the packaged page icon ${icon.file}`,
        PULSE_WEB_ICON_MAX_BYTES,
      ),
    );
    files.set(`/${icon.file}`, { body, type: "image/png", etag: etagOf(body), manifest: false });
  }
  return { files };
}

/** Whether an `If-None-Match` header names the validator (or is `*`). */
export function matchesEtag(header: string | null, etag: string): boolean {
  if (header === null) return false;
  return header
    .split(",")
    .map((tag) => tag.trim().replace(/^W\//, ""))
    .some((tag) => tag === "*" || tag === etag);
}
