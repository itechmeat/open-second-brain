/**
 * The path helpers of the file door that follow links: a missing path and
 * a link that leaves the vault get the answers every caller relies on, and
 * the two older homes of the helpers answer with the same functions.
 */
import { describe, expect, test } from "bun:test";
import { mkdirSync, realpathSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import * as files from "../../../src/core/fs/index.ts";
import { openRules } from "../../../src/core/rules/index.ts";
import * as hostFacts from "../../../src/core/runtime/host-facts.ts";
import { tempDirs } from "../../helpers/temp-dir.ts";

const mkTemp = tempDirs();

/** A vault reached through a link, beside a folder outside it. */
function linkedVault() {
  const base = realpathSync(mkTemp("o2b-path-helpers-"));
  const vault = join(base, "vault");
  const outside = join(base, "outside");
  const alias = join(base, "alias");
  mkdirSync(join(vault, "notes"), { recursive: true });
  mkdirSync(outside);
  symlinkSync(vault, alias, "dir");
  symlinkSync(outside, join(vault, "leaves"), "dir");
  return { base, vault, outside, alias };
}

describe("a folder relative to the vault", () => {
  test("a missing folder is found by either spelling of the vault", () => {
    const { vault, alias } = linkedVault();
    expect(files.inVault(alias, join(vault, "view", "new"))).toBe("view/new");
    expect(files.inVault(vault, join(alias, "view", "new"))).toBe("view/new");
    expect(files.inVault(vault, alias)).toBe("");
  });

  test("a link that leaves the vault is outside, with a missing tail too", () => {
    const { vault, outside } = linkedVault();
    expect(files.inVault(vault, join(vault, "leaves"))).toBeNull();
    expect(files.inVault(vault, join(vault, "leaves", "missing"))).toBeNull();
    expect(files.inVault(vault, outside)).toBeNull();
  });

  test("a child whose name starts with two dots is inside, and no folder has no answer", () => {
    const { vault } = linkedVault();
    expect(files.inVault(vault, join(vault, "..view"))).toBe("..view");
    expect(files.inVault(vault, null)).toBeNull();
  });
});

describe("the real path of a log", () => {
  test("a missing path comes back as given, a link as its target", () => {
    const { vault, outside, alias } = linkedVault();
    const missing = join(alias, "missing");
    for (const realOf of [files.realPathOf, files.realPathResolver()]) {
      expect(realOf(missing)).toBe(missing);
      expect(realOf(join(vault, "leaves"))).toBe(outside);
    }
  });

  test("a key counts by its own spelling first, then by its real path", () => {
    const { vault, alias } = linkedVault();
    const log = join(vault, "notes", "log.jsonl");
    const linked = join(alias, "notes", "log.jsonl");
    writeFileSync(log, "");
    expect(files.realPathKeyLookup([linked, log])(log)).toBe(log);
    expect(files.realPathKeyLookup([linked])(log)).toBe(linked);
    expect(files.realPathKeyLookup([join(alias, "gone")])(join(vault, "gone"))).toBeUndefined();
  });
});

test("the older homes forward the same functions", async () => {
  expect((await openRules().gates()).inVault).toBe(files.inVault);
  expect(hostFacts.realPathOf).toBe(files.realPathOf);
  expect(hostFacts.realPathResolver).toBe(files.realPathResolver);
  expect(hostFacts.realPathKeyLookup).toBe(files.realPathKeyLookup);
});
