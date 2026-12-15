/**
 * Packaged resources resolve from the unpacked copy (relocation-rules
 * Decision 8): the package is packed and installed into a temporary
 * home, its command line initialises a starter vault whose manual and
 * base templates are written from the bundled templates, and the pulse
 * page shell and icons are read through the unpacked module that loads
 * them beside itself. Every result is compared with the bytes of the
 * tracked resource of the same basename under `src`. No path under `src/` is named,
 * so the test is green before a relocation and must stay green after
 * it; it fails when a resource is left out of the package.
 */
import { expect, test } from "bun:test";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

import { installPacked, packCheckout, runPackedCommand } from "../helpers/packed-install.ts";
import { tempDirs } from "../helpers/temp-dir.ts";

const REPO = resolve(import.meta.dir, "..", "..");
/** The packaged tree; test fixtures elsewhere hold copies of the same resources. */
const SOURCE_ROOT = join(REPO, "src");
const makeTemp = tempDirs();
const PACK_BUDGET_MS = 600_000;

function walkFiles(dir: string, into: string[]): string[] {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === "node_modules" || entry.name === ".git") continue;
    const path = join(dir, entry.name);
    if (entry.isDirectory()) walkFiles(path, into);
    else if (entry.isFile()) into.push(path);
  }
  return into;
}

function trackedByBasename(name: string): string {
  const hits = walkFiles(SOURCE_ROOT, []).filter((path) => basename(path) === name);
  expect(hits.length).toBeGreaterThan(0);
  return hits[0]!;
}

function bytesOf(path: string): Buffer {
  return readFileSync(path);
}

const MANUAL_TEMPLATE = "_BRAIN.md.tpl";
/** A `{{key}}` placeholder of a template. */
const PLACEHOLDER = /\{\{\s*([a-z_]+)\s*\}\}/g;

/**
 * A pattern that matches exactly the renderings of `template`: every
 * literal byte in place and each placeholder filled by text without a
 * line break, captured under its key.
 */
function renderingPattern(template: string): RegExp {
  const escape = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  let source = "";
  let at = 0;
  const seen = new Set<string>();
  for (const match of template.matchAll(PLACEHOLDER)) {
    const key = match[1]!;
    source += escape(template.slice(at, match.index));
    source += seen.has(key) ? `\\k<${key}>` : `(?<${key}>[^\\n]*)`;
    seen.add(key);
    at = match.index + match[0].length;
  }
  return new RegExp(`^${source}${escape(template.slice(at))}$`);
}

const ICONS_DIR = "icons";
const ICON_EXTENSION = ".png";

/** The icon files of a directory, sorted; none when it does not exist. */
function pngNames(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((name) => name.endsWith(ICON_EXTENSION))
    .toSorted();
}

test(
  "packaged resources resolve from the unpacked copy",
  async () => {
    const packed = packCheckout();
    const install = installPacked(packed, "bun");
    const vault = join(makeTemp("o2b-packed-vault-"), "vault");
    mkdirSync(join(vault, "Brain"), { recursive: true });
    const configPath = join(vault, "..", "config.yaml");
    writeFileSync(configPath, `vault: ${JSON.stringify(vault)}\n`, "utf8");

    const initialized = runPackedCommand(install, "o2b", [
      "brain",
      "init",
      "--vault",
      vault,
      "--config",
      configPath,
    ]);
    expect(initialized.exitCode).toBe(0);

    // The manual template, rendered by the unpacked copy into the vault.
    const manualPath = join(vault, "Brain", "_BRAIN.md");
    expect(existsSync(manualPath)).toBe(true);
    const manual = readFileSync(manualPath, "utf8");
    const trackedTemplate = trackedByBasename(MANUAL_TEMPLATE);
    const installedTemplate = walkFiles(install.installDir, []).filter(
      (path) => basename(path) === MANUAL_TEMPLATE,
    );
    expect(installedTemplate).toHaveLength(1);
    expect(bytesOf(installedTemplate[0]!)).toEqual(bytesOf(trackedTemplate));
    // The manual is the whole template with each placeholder filled by
    // one line of text, the vault name with the vault's own.
    const rendered = renderingPattern(readFileSync(trackedTemplate, "utf8")).exec(manual);
    expect(rendered).not.toBeNull();
    expect(rendered!.groups?.["vault_name"]).toBe(basename(vault));

    // The four base templates, copied byte for byte.
    const baseNames = walkFiles(SOURCE_ROOT, [])
      .map((path) => basename(path))
      .filter((name) => name.endsWith(".base"));
    expect(new Set(baseNames).size).toBe(4);
    for (const name of new Set(baseNames)) {
      const written = join(vault, "Brain", "bases", name);
      expect(existsSync(written)).toBe(true);
      expect(bytesOf(written)).toEqual(bytesOf(trackedByBasename(name)));
    }

    // The shell page and its icons, read through the unpacked module
    // that loads them beside itself, found without naming its path.
    const installedFiles = walkFiles(join(install.installDir, "src"), []).filter((path) =>
      path.endsWith(".ts"),
    );
    const shellModulePath = installedFiles.find((path) =>
      readFileSync(path, "utf8").includes("export function loadPulseWebShell"),
    );
    expect(shellModulePath).toBeDefined();
    const shellModule = (await import(pathToFileURL(shellModulePath!).href)) as {
      readonly PULSE_WEB_SHELL_PATH: string;
      loadPulseWebShell: () => { readonly html: string };
    };
    expect(shellModule.loadPulseWebShell().html.length).toBeGreaterThan(0);
    const unpackedShell = shellModule.PULSE_WEB_SHELL_PATH;
    const trackedShell = trackedByBasename(basename(unpackedShell));
    expect(bytesOf(unpackedShell)).toEqual(bytesOf(trackedShell));

    // Every icon tracked beside the shell is in the package, with its bytes.
    const trackedIcons = join(dirname(trackedShell), ICONS_DIR);
    const unpackedIcons = join(dirname(unpackedShell), ICONS_DIR);
    const iconNames = pngNames(trackedIcons);
    expect(iconNames.length).toBeGreaterThan(0);
    expect(pngNames(unpackedIcons)).toEqual(iconNames);
    for (const name of iconNames) {
      expect(bytesOf(join(unpackedIcons, name))).toEqual(bytesOf(join(trackedIcons, name)));
    }
  },
  PACK_BUDGET_MS,
);
