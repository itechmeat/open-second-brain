/**
 * The common preload (`tests/setup.ts`) spells out three names instead of
 * importing them, so its import graph stays small. Each spelling must
 * stay equal to the constant its defining module exports.
 */

import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { MARKDOWN_NEUTRALIZE_MODE_ENV } from "../../src/core/brain/text/neutralize-markdown.ts";
import { DEFAULT_STORE_ROOT_ENV } from "./test-store.ts";
import { TEST_DEVICE_ID } from "./test-vault.ts";

const SETUP = readFileSync(join(import.meta.dir, "..", "setup.ts"), "utf8");

/** The value the common preload gives a local constant, read from its text. */
function spelled(name: string): string | null {
  const match = new RegExp(`^const ${name} = "([^"]*)";$`, "m").exec(SETUP);
  return match === null ? null : match[1]!;
}

describe("the common preload's spelled-out constants", () => {
  test.each([
    ["MARKDOWN_NEUTRALIZE_MODE_ENV", MARKDOWN_NEUTRALIZE_MODE_ENV],
    ["DEFAULT_STORE_ROOT_ENV", DEFAULT_STORE_ROOT_ENV],
    ["TEST_DEVICE_ID", TEST_DEVICE_ID],
  ])("%s equals its defining module's value", (name, value) => {
    expect(spelled(name)).toBe(value);
  });

  test("the preload imports none of their defining modules, nor the shared MCP mode", () => {
    const imported = [...SETUP.matchAll(/^import [^;]* from "([^"]+)";$/gm)].map((m) => m[1]);
    expect(imported).not.toContain("../src/core/brain/text/neutralize-markdown.ts");
    expect(imported).not.toContain("./helpers/test-store.ts");
    expect(imported).not.toContain("./helpers/test-vault.ts");
    expect(imported).not.toContain("./helpers/shared-mode.ts");
    expect(imported).toContain("./helpers/preload-handoff.ts");
  });
});
