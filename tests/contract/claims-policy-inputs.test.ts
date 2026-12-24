/**
 * Claims takes the capabilities and values of the policy module from its
 * caller (design section "The policy door and the claims capabilities"):
 * a call without one is refused with a `TypeError` that names it, before
 * any file is read for writing or written.
 */

import { describe, expect, test } from "bun:test";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { openClaims } from "../../src/core/claims/index.ts";
import { defaultConfigPath, readDeviceId } from "../../src/core/config.ts";
import { FACT_ROUTE_HOST } from "../../src/core/rules/signal.ts";
import { processDirsEnv } from "../../src/core/runtime/platform-dirs.ts";
import { tempDirs } from "../helpers/temp-dir.ts";

const {
  assignNoteAttribute,
  assignNoteLabel,
  deriveFact,
  loadSchemaPack,
  removeNoteAttribute,
  removeNoteLabel,
  routeExtractedFacts,
} = await openClaims().groups("attributes", "derivedFacts", "extraction", "labels", "schemaPack");

const mkTemp = tempDirs();

function vaultWithNote(): string {
  const vault = join(mkTemp("o2b-claims-policy-inputs-"), "vault");
  mkdirSync(join(vault, "Brain"), { recursive: true });
  mkdirSync(join(vault, "Notes"), { recursive: true });
  writeFileSync(
    join(vault, "Brain", "_brain.yaml"),
    "schema_version: 1\nschema:\n  page_types: [paper]\n  attributes:\n    - paper.status=reading status\n  labels:\n    - priority=high\n",
    "utf8",
  );
  writeFileSync(
    join(vault, "Notes", "rollout.md"),
    "---\ntitle: Rollout\ntype: paper\n---\n\nCanary first.\n",
    "utf8",
  );
  return vault;
}

/** Run `write`, expect a TypeError naming `name`, and the note unchanged. */
function refusedBeforeWrite(vault: string, name: string, write: () => unknown): void {
  const path = join(vault, "Notes", "rollout.md");
  const before = readFileSync(path);
  expect(write).toThrow(TypeError);
  expect(write).toThrow(name);
  expect(readFileSync(path).equals(before)).toBe(true);
}

describe("the caller-named write check comes from the caller", () => {
  test("each label and attribute write without it is refused before any effect", () => {
    const vault = vaultWithNote();
    const pack = loadSchemaPack(vault);
    const cfg = defaultConfigPath();
    const label = {
      dimension: "priority",
      value: "high",
      pack,
      agent: "tester",
      now: new Date("2026-06-04T10:00:00Z"),
      platformDirsEnv: processDirsEnv(),
    };
    refusedBeforeWrite(vault, "caller-named write check", () =>
      assignNoteLabel(vault, "Notes/rollout.md", label as never, cfg),
    );
    refusedBeforeWrite(vault, "caller-named write check", () =>
      removeNoteLabel(vault, "Notes/rollout.md", { dimension: "priority", pack } as never, cfg),
    );
    refusedBeforeWrite(vault, "caller-named write check", () =>
      assignNoteAttribute(
        vault,
        "Notes/rollout.md",
        { field: "status", value: "queued", pack } as never,
        cfg,
      ),
    );
    refusedBeforeWrite(vault, "caller-named write check", () =>
      removeNoteAttribute(vault, "Notes/rollout.md", { field: "status" } as never, cfg),
    );
  });
});

describe("configuration reads arrive as values", () => {
  test("a capture with facts and no guardrails values is refused", () => {
    const vault = vaultWithNote();
    const input = {
      host: FACT_ROUTE_HOST,
      configPath: defaultConfigPath(),
      env: {},
      facts: [{ family: "url", text: "https://example.com/a", line: 1 }],
      agent: "tester",
      now: new Date("2026-06-04T10:00:00Z"),
      sessionRef: "session#turn-1",
      dedup: new Map(),
      platformDirsEnv: processDirsEnv(),
      readDeviceId,
    };
    expect(() => routeExtractedFacts(vault, input as never, defaultConfigPath())).toThrow(
      "routeExtractedFacts requires ambientWriteback from the caller",
    );
    expect(() =>
      routeExtractedFacts(
        vault,
        { ...input, ambientWriteback: true } as never,
        defaultConfigPath(),
      ),
    ).toThrow("routeExtractedFacts requires ambientTtlDays from the caller");
  });

  test("a derived fact without the unconfirmed window is refused", () => {
    const vault = vaultWithNote();
    expect(() =>
      deriveFact(
        vault,
        { slug: "d", topic: "t", principle: "p", premises: ["a"], level: "inferred" },
        {
          now: new Date("2026-06-04T10:00:00Z"),
          platformDirsEnv: processDirsEnv(),
          host: { memoryPageExists: () => true, writePreference: () => ({}) as never },
        } as never,
        defaultConfigPath(),
      ),
    ).toThrow("derived fact requires the unconfirmed window days from the caller");
  });
});
