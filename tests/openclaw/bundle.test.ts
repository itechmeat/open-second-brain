/**
 * Smoke test for the built OpenClaw bundle (`openclaw/index.js`).
 *
 * The bundle is the actual artifact OpenClaw loads via `package.json`'s
 * `openclaw.extensions`. We can't import it directly because it imports the
 * SDK as an external. CI (and release) already rebuild the bundle and
 * `diff -q` it against this committed file, so content assertions here
 * would only re-assert what that gate enforces; what remains are the
 * artifact's existence, the pointer that routes OpenClaw to it, and the
 * retired-surface ratchets that must hold in every future rebuild.
 */

import { beforeAll, describe, expect, test } from "bun:test";
import { existsSync, readFileSync, statSync } from "node:fs";
import { join, dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const BUNDLE = join(ROOT, "openclaw", "index.js");

let bundleText: string;

beforeAll(() => {
  // 128 KB bundle; read once and share across the substring-search tests
  // instead of re-reading on every assertion.
  bundleText = readFileSync(BUNDLE, "utf8");
});

describe("openclaw bundle", () => {
  test("file exists and is non-empty", () => {
    expect(existsSync(BUNDLE)).toBe(true);
    const size = statSync(BUNDLE).size;
    expect(size).toBeGreaterThan(1000);
  });

  test("does not register the retired event_log_append tool (§32G)", () => {
    // §32G (v0.10.8) removed `event_log_append` from every runtime.
    // The OpenClaw bundle must not contain the registration block.
    expect(bundleText).not.toContain(`name: "event_log_append"`);
  });

  test("does not register the retired second_brain_capture tool (§32G)", () => {
    expect(bundleText).not.toContain(`name: "second_brain_capture"`);
  });

  test("the manifest declares exactly the tools the bundle registers", () => {
    // OpenClaw reads `contracts.tools` from the manifest; a name the bundle
    // does not register would be a tool the host expects and never gets.
    const manifest = JSON.parse(readFileSync(join(ROOT, "openclaw.plugin.json"), "utf8"));
    const registered = [...bundleText.matchAll(/registerTool\(\{\s*name: "([a-z_]+)"/g)].map(
      (m) => m[1],
    );
    expect(registered.length).toBeGreaterThan(0);
    expect(manifest.contracts.tools).toEqual(registered);
  });

  test("does NOT contain Python references", () => {
    expect(bundleText).not.toContain("python3");
    expect(bundleText).not.toContain("from open_second_brain");
  });

  test("package.json points to ./openclaw/index.js", () => {
    const pkg = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8"));
    expect(pkg.openclaw.extensions).toEqual(["./openclaw/index.js"]);
  });

  test("carries the version from package.json, not its maintainer scripts", () => {
    const pkg = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8"));
    const scripts: ReadonlyArray<string> = Object.values(pkg.scripts);
    expect(scripts.length).toBeGreaterThan(0);
    expect(scripts.filter((command) => bundleText.includes(command))).toEqual([]);
    expect(bundleText).toContain(JSON.stringify(pkg.version));
  });
});
