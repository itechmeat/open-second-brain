/**
 * `bun run scripts/pulse-web-icons.ts` - regenerate the application icons
 * of the pulse page (`src/core/pulse/web/icons/`) from the Open Second
 * Brain logo the page already carries as its inline SVG tab icon in
 * `src/core/pages/pulse/web/shell.html`, so the icons and the tab icon stay one
 * drawing. Needs `resvg` and ImageMagick 7 (`magick`) on the PATH.
 *
 *   - `icon-192.png`, `icon-512.png`: the logo as drawn, its rounded tile
 *     on a transparent ground (manifest purpose `any`);
 *   - `icon-maskable-512.png`: the tile's colour edge to edge and the mark
 *     scaled about the centre so its farthest point lies inside the safe
 *     zone of a maskable icon, a circle of 40 percent of the side (manifest
 *     purpose `maskable`);
 *   - `apple-touch-icon.png`: 180 pixels, the tile edge to edge with no
 *     transparency, for the home screen of iOS.
 *
 * Each icon is rendered by `resvg -w <n> -h <n>` and written by
 * `magick <png> -strip -define png:compression-level=9`, `-alpha off` and
 * `PNG24:` for the opaque two, `PNG32:` for the other two.
 */

import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const ROOT = resolve(import.meta.dir, "..");
const SHELL = join(ROOT, "src", "core", "pages", "pulse", "web", "shell.html");
const OUT = join(ROOT, "src", "core", "pages", "pulse", "web", "icons");

/** The radius of the maskable safe zone, as a part of the side, with a margin. */
const SAFE_RADIUS = 0.39;

function run(command: string[], stdout: "pipe" | "ignore" = "ignore"): Uint8Array {
  const done = Bun.spawnSync(command, { stdout, stderr: "pipe" });
  if (done.exitCode !== 0) {
    throw new Error(`${command[0]} failed: ${new TextDecoder().decode(done.stderr).trim()}`);
  }
  return done.stdout ?? new Uint8Array();
}

/** The inline SVG tab icon of the shell. */
function logoSvg(): string {
  const html = readFileSync(SHELL, "utf8");
  const match =
    /<link rel="icon" type="image\/svg\+xml" href="data:image\/svg\+xml;base64,([^"]+)">/.exec(
      html,
    );
  if (match === null) throw new Error("the shell has no inline SVG icon");
  return Buffer.from(match[1] ?? "", "base64").toString("utf8");
}

/** The farthest opaque pixel of a square PNG from its centre, as a part of its side. */
function farthestReach(png: string, side: number): number {
  const alpha = run(["magick", png, "-alpha", "extract", "-depth", "8", "gray:-"], "pipe");
  const centre = (side - 1) / 2;
  let reach = 0;
  for (let y = 0; y < side; y += 1) {
    for (let x = 0; x < side; x += 1) {
      if ((alpha[y * side + x] ?? 0) > 8) {
        reach = Math.max(reach, Math.hypot(x - centre, y - centre));
      }
    }
  }
  return reach / side;
}

const work = mkdtempSync(join(tmpdir(), "pulse-web-icons-"));
try {
  const svg = logoSvg();
  const tile = /<rect [^>]*\/>/.exec(svg)?.[0];
  const viewBox = /viewBox="([^"]+)"/.exec(svg)?.[1]?.split(/\s+/).map(Number);
  if (tile === undefined || viewBox?.length !== 4) throw new Error("the logo has no tile");
  const [x = 0, y = 0, width = 0, height = 0] = viewBox;
  const square = tile.replace(/\srx="[^"]*"/, "");
  const mark = svg.slice(svg.indexOf(tile) + tile.length, svg.lastIndexOf("</svg>"));
  const open = svg.slice(0, svg.indexOf(tile));

  const file = (name: string, text: string): string => {
    const path = join(work, name);
    writeFileSync(path, text);
    return path;
  };
  const render = (source: string, side: number, name: string): string => {
    const path = join(work, name);
    run(["resvg", "-w", String(side), "-h", String(side), source, path]);
    return path;
  };
  const write = (png: string, name: string, opaque: boolean): void => {
    const flags = opaque ? ["-alpha", "off"] : [];
    const format = opaque ? "PNG24" : "PNG32";
    run([
      "magick",
      png,
      ...flags,
      "-strip",
      "-define",
      "png:compression-level=9",
      `${format}:${join(OUT, name)}`,
    ]);
  };

  const any = file("any.svg", svg);
  const edge = file("edge.svg", `${open}${square}${mark}</svg>`);
  const reach = farthestReach(
    render(file("mark.svg", `${open}${mark}</svg>`), 1024, "mark.png"),
    1024,
  );
  const scale = (SAFE_RADIUS / reach).toFixed(4);
  const cx = (x + width / 2).toFixed(2);
  const cy = (y + height / 2).toFixed(2);
  const maskable = file(
    "maskable.svg",
    `${open}${square}<g transform="translate(${cx} ${cy}) scale(${scale}) translate(-${cx} -${cy})">${mark}</g></svg>`,
  );

  write(render(any, 192, "any-192.png"), "icon-192.png", false);
  write(render(any, 512, "any-512.png"), "icon-512.png", false);
  write(render(maskable, 512, "maskable-512.png"), "icon-maskable-512.png", true);
  write(render(edge, 180, "edge-180.png"), "apple-touch-icon.png", true);
  process.stdout.write(`icons written to ${OUT} (mark scaled by ${scale} in the maskable icon)\n`);
} finally {
  rmSync(work, { recursive: true, force: true });
}
