/**
 * A preload standing for another build of the same source tree, for the
 * processes `verified-prefixes-durable.test.ts` spawns:
 *
 *  - `O2B_FIXTURE_PRODUCT_VERSION` replaces the `version` of the root
 *    `package.json` as the process imports it (a release that changed
 *    nothing else);
 *  - `O2B_FIXTURE_RULES_VERSION` replaces the value of
 *    `ENVELOPE_RULES_VERSION` in `src/core/store-engine/envelope.ts` (a build
 *    whose envelope check judges lines by other rules).
 *
 * Nothing on disk changes; each replacement fails loudly when its target
 * is not there, so the stand cannot pass by replacing nothing.
 */
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { plugin } from "bun";

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "..");

/** A filter that matches exactly one file of this repository. */
function only(...parts: string[]): RegExp {
  return new RegExp(`^${resolve(REPO, ...parts).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`);
}

const productVersion = process.env["O2B_FIXTURE_PRODUCT_VERSION"];
const rulesVersion = process.env["O2B_FIXTURE_RULES_VERSION"];

plugin({
  name: "verified-prefixes-build",
  setup(build) {
    if (productVersion !== undefined) {
      build.onLoad({ filter: only("package.json") }, (args) => {
        const manifest = JSON.parse(readFileSync(args.path, "utf8")) as Record<string, unknown>;
        if (typeof manifest["version"] !== "string" || manifest["name"] !== "open-second-brain") {
          throw new Error(`not the product manifest: ${args.path}`);
        }
        const changed = { ...manifest, version: productVersion };
        return { exports: { ...changed, default: changed }, loader: "object" };
      });
    }
    if (rulesVersion !== undefined) {
      build.onLoad({ filter: only("src", "core", "store-engine", "envelope.ts") }, (args) => {
        const source = readFileSync(args.path, "utf8");
        const rule = /export const ENVELOPE_RULES_VERSION = \d+;/;
        if (!rule.test(source)) throw new Error(`no ENVELOPE_RULES_VERSION in ${args.path}`);
        return {
          contents: source.replace(rule, `export const ENVELOPE_RULES_VERSION = ${rulesVersion};`),
          loader: "ts",
        };
      });
    }
  },
});
