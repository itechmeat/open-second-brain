/**
 * How the upkeep verbs refuse (change upkeep-data-guards): a frozen vault
 * is answered with one error line, and a payload gc that could not read
 * every place names it, removes nothing and exits 1.
 */

import { afterEach, beforeEach, describe, expect, setDefaultTimeout, test } from "bun:test";
import { existsSync, mkdirSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import { frozenMarkerPath } from "../../src/core/brain/freeze-marker.ts";
import { PAYLOAD_GC_GRACE_MS, PayloadRegistry } from "../../src/core/brain/payload-registry.ts";
import { payloadPath } from "../../src/core/state/machine-state-paths.ts";
import { makeStoreEnv, type StoreEnv } from "../core/store/fixtures/store-env.ts";
import { CLI_SPAWN_BUDGET_MS } from "../helpers/cli-timeout.ts";
import { runCli } from "../helpers/run-cli.ts";

// Tests here spawn processes; see tests/helpers/cli-timeout.ts.
setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

let store: StoreEnv;

beforeEach(() => {
  store = makeStoreEnv("o2b-upkeep-refusals-", { dualWrite: false, legacyTree: true });
});
afterEach(() => {
  store.cleanup();
});

const run = (args: string[]) =>
  runCli(args, { env: { OPEN_SECOND_BRAIN_CONFIG: store.configPath } });

describe("a frozen vault", () => {
  test("lint and payload gc refuse with one line and no stack trace", async () => {
    const marker = frozenMarkerPath(store.vault);
    mkdirSync(dirname(marker), { recursive: true });
    writeFileSync(
      marker,
      JSON.stringify({
        schema: 1,
        frozen_at: "2026-12-01T00:00:00Z",
        device: "dev-a",
        store: store.storeRoot,
        storeId: "x",
      }),
    );
    for (const args of [
      ["brain", "lint", "--consolidate", "--apply", "--yes"],
      ["brain", "payload", "gc", "--apply"],
    ]) {
      const result = await run(args);
      expect(result.returncode).toBe(1);
      expect(result.stdout).toBe("");
      expect(result.stderr).toMatch(/^error: brain .* failed: vault-frozen/);
      expect(result.stderr).not.toMatch(/\n\s+at /);
      expect(result.stderr).not.toContain(".ts:");
    }
  });
});

describe("a place the payload gc cannot read", () => {
  test.skipIf(process.platform === "win32")("is named, and nothing is removed", async () => {
    const { payloads } = new PayloadRegistry({
      vault: store.vault,
      maxInlineChars: 10,
      declared: undefined,
    }).externalizeOversized("QUJD".repeat(300));
    const file = payloadPath(store.vault, payloads[0]!.ref.replace(/^.*\/\//, ""));
    const old = new Date(Date.now() - PAYLOAD_GC_GRACE_MS - 60_000);
    utimesSync(file, old, old);
    // A name the shell would change when it stood in double quotes.
    symlinkSync(join(store.parent, "gone"), join(store.vault, "Away $HOME"));

    const text = await run(["brain", "payload", "gc", "--apply"]);
    expect(text.returncode).toBe(1);
    expect(text.stderr).toContain("not read: Away $HOME: ");
    expect(text.stderr).toContain("nothing was removed");

    const json = await run(["brain", "payload", "gc", "--json"]);
    expect(json.returncode).toBe(1);
    expect(JSON.parse(json.stdout)).toMatchObject({
      ok: false,
      orphans: [],
      removed: [],
      unread: [{ path: "Away $HOME" }],
    });
    expect(existsSync(file)).toBe(true);

    // The way out is in the message, and it works.
    expect(text.stderr).toContain("--ignore-unread 'Away $HOME'");
    const out = await run(["brain", "payload", "gc", "--apply", "--ignore-unread", "Away $HOME"]);
    expect(out.returncode).toBe(0);
    expect(existsSync(file)).toBe(false);
  });
});
