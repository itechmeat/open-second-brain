/**
 * The program of `secret-resolver-install.test.ts`. Run as
 * `bun secret-resolver-install-child.ts <root> <entry|none> <vault>`, it
 * loads one entry module (or none), then resolves the telegram token the
 * environment names as a `$secret:` reference through the configuration's
 * resolver port, and writes one report line: `resolved:<value>` or
 * `refused:<message>`. Only the entry it loads can have installed the
 * resolver, because this program imports nothing from `src/` statically.
 */

import { writeSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const [root, entry, vault] = process.argv.slice(2) as [string, string, string];

const OPENCLAW_ENTRY = "src/openclaw/index.ts";

if (entry === OPENCLAW_ENTRY) {
  // The bridge imports the plugin SDK of its host, which this package does
  // not install; a stand-in that returns the entry definition is enough to
  // load the module.
  Bun.plugin({
    name: "openclaw-plugin-entry-stand-in",
    setup(build) {
      build.module("openclaw/plugin-sdk/plugin-entry", () => ({
        exports: { definePluginEntry: (definition: unknown) => definition },
        loader: "object",
      }));
    },
  });
}

const load = (path: string): Promise<unknown> => import(pathToFileURL(join(root, path)).href);

if (entry !== "none") await load(entry);
const config = (await load("src/core/config.ts")) as typeof import("../../src/core/config.ts");
const acl = (await load(
  "src/core/runtime/owner-acl.ts",
)) as typeof import("../../src/core/runtime/owner-acl.ts");

let line: string;
try {
  line = `resolved:${config.resolveTelegramBotToken(undefined, vault, acl.restrictToOwner)}`;
} catch (err) {
  line = `refused:${err instanceof Error ? err.message : String(err)}`;
}
writeSync(1, `${line}\n`);
