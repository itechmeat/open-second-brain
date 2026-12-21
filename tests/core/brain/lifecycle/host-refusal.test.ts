import { defaultConfigPath } from "../../../../src/core/config.ts";
/**
 * The lifecycle writes refuse a missing or partial host before any read
 * or write: the target page stays byte-identical.
 */

import { testRulePolicy } from "../../../helpers/rule-policy.ts";
import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { correct } from "../../../../src/core/rules/lifecycle/correction.ts";
import { temporalReplace } from "../../../../src/core/rules/lifecycle/temporal-replace.ts";
import { supersede, tombstone } from "../../../../src/core/rules/lifecycle/tombstone.ts";
import { LIFECYCLE_HOST } from "../../../helpers/lifecycle-host.ts";
import { writeFrontmatter } from "../../../../src/core/vault.ts";

let vault: string;

beforeEach(() => {
  vault = mkdtempSync(join(tmpdir(), "o2b-lifecycle-host-refusal-"));
  mkdirSync(join(vault, "Brain", "preferences"), { recursive: true });
  mkdirSync(join(vault, "Brain", "log"), { recursive: true });
});

afterEach(() => {
  rmSync(vault, { recursive: true, force: true });
});

function writeFact(slug: string): string {
  const rel = join("Brain", "preferences", `pref-${slug}.md`);
  writeFrontmatter(
    join(vault, rel),
    { kind: "brain-preference", id: `pref-${slug}`, _status: "confirmed", topic: slug },
    "Prose.",
  );
  return rel;
}

test("tombstone and supersede refuse a missing or partial host and write nothing", () => {
  const rel = writeFact("kept");
  const before = readFileSync(join(vault, rel), "utf8");
  const partial = { resolveAgentName: LIFECYCLE_HOST.resolveAgentName } as never;
  expect(() =>
    tombstone({ vault, path: rel, reason: "r", agent: "a" } as unknown as Parameters<
      typeof tombstone
    >[0]),
  ).toThrow(TypeError);
  expect(() =>
    tombstone({
      policy: testRulePolicy,
      vault,
      host: partial,
      path: rel,
      reason: "r",
      agent: "a",
      configPath: defaultConfigPath(),
    }),
  ).toThrow(TypeError);
  expect(() =>
    supersede({
      policy: testRulePolicy,
      vault,
      host: partial,
      predecessor: rel,
      successor: "pref-next",
      agent: "a",
      configPath: defaultConfigPath(),
    }),
  ).toThrow(TypeError);
  expect(readFileSync(join(vault, rel), "utf8")).toBe(before);
});

test("temporalReplace refuses a missing agent resolver and writes nothing", () => {
  const pred = writeFact("pred");
  const succ = writeFact("succ");
  const before = readFileSync(join(vault, pred), "utf8");
  expect(() =>
    temporalReplace({
      vault,
      host: {} as never,
      predecessor: pred,
      successor: succ,
      at: "2026-07-18T12:00:00Z",
      agent: "a",
    }),
  ).toThrow(TypeError);
  expect(readFileSync(join(vault, pred), "utf8")).toBe(before);
});

test("correct refuses a host without the lifecycle operations and writes nothing", () => {
  const rel = writeFact("wrong");
  const before = readFileSync(join(vault, rel), "utf8");
  expect(() =>
    correct({
      policy: testRulePolicy,
      vault,
      host: { claimGraphStorePages: () => [], resolveDeviceId: () => "d" } as never,
      target: rel,
      successor: "pref-right",
      dryRun: false,
      agent: "a",
      configPath: defaultConfigPath(),
    }),
  ).toThrow(TypeError);
  expect(readFileSync(join(vault, rel), "utf8")).toBe(before);
});

test("correct refuses a host without the wikilink retarget and writes nothing", () => {
  const rel = writeFact("nor-target");
  const before = readFileSync(join(vault, rel), "utf8");
  expect(() =>
    correct({
      policy: testRulePolicy,
      vault,
      host: {
        resolveAgentName: LIFECYCLE_HOST.resolveAgentName,
        appendDecisionChangeReceipt: LIFECYCLE_HOST.appendDecisionChangeReceipt,
        claimGraphStorePages: () => [],
        resolveDeviceId: () => "d",
      } as never,
      target: rel,
      successor: "pref-right",
      dryRun: false,
      agent: "a",
      configPath: defaultConfigPath(),
    }),
  ).toThrow(
    "correct: the host's agent resolver, decision-change receipt append and wikilink retarget are required",
  );
  expect(readFileSync(join(vault, rel), "utf8")).toBe(before);
});

test("correct refuses a host without the decision-change receipt append and writes nothing", () => {
  const rel = writeFact("no-receipt");
  const before = readFileSync(join(vault, rel), "utf8");
  expect(() =>
    correct({
      policy: testRulePolicy,
      vault,
      host: {
        resolveAgentName: LIFECYCLE_HOST.resolveAgentName,
        retargetWikilinks: LIFECYCLE_HOST.retargetWikilinks,
        claimGraphStorePages: () => [],
        resolveDeviceId: () => "d",
      } as never,
      target: rel,
      successor: "pref-right",
      dryRun: false,
      agent: "a",
      configPath: defaultConfigPath(),
    }),
  ).toThrow(
    "correct: the host's agent resolver, decision-change receipt append and wikilink retarget are required",
  );
  expect(readFileSync(join(vault, rel), "utf8")).toBe(before);
});
