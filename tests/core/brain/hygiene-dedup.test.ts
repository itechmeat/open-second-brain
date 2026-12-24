import { defaultConfigPath } from "../../../src/core/config.ts";
/**
 * Semantic dedup detector layer
 * (continuity-hygiene-freshness suite, Task 9; kanban t_da3f138f).
 *
 * Embedding cosine similarity above the threshold (default 0.97)
 * nominates near-duplicate preferences for merge, across topic
 * buckets. When no usable embedding provider exists (or it fails),
 * the detector falls back to the deterministic lexical layer and the
 * report says so - lexical similarity is never passed off as
 * semantic.
 */

import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";

import type { EmbeddingProvider } from "../../../src/core/search/embeddings/contract.ts";
import {
  detectDedup,
  detectSemanticDedup,
} from "../../../src/core/upkeep/hygiene/detectors/dedup.ts";
import { restrictToOwner } from "../../../src/core/runtime/owner-acl.ts";
import { processDirsEnv } from "../../../src/core/runtime/platform-dirs.ts";
import { recordingEmbedder } from "../../helpers/embedding-recorder.ts";
import { searchOperations } from "../../helpers/search-ports.ts";
import { hygieneScanPort } from "../../helpers/upkeep-ports.ts";

let vault: string;

beforeEach(() => {
  vault = mkdtempSync(join(tmpdir(), "o2b-hygiene-dedup-"));
  mkdirSync(join(vault, "Brain", "preferences"), { recursive: true });
});

afterEach(() => {
  rmSync(vault, { recursive: true, force: true });
});

function writePref(
  slug: string,
  topic: string,
  principle: string,
  mergedInto?: string,
  extra: ReadonlyArray<string> = [],
): void {
  const lines = [
    "---",
    "kind: brain-preference",
    `id: pref-${slug}`,
    "tags: [brain, brain/preference]",
    `topic: ${topic}`,
    "_status: confirmed",
    `principle: ${principle}`,
    "created_at: 2026-01-01T00:00:00Z",
    "unconfirmed_until: 2026-01-15T00:00:00Z",
  ];
  if (mergedInto !== undefined) lines.push(`merged_into: ${mergedInto}`);
  lines.push(...extra, "---", "");
  writeFileSync(join(vault, "Brain", "preferences", `pref-${slug}.md`), lines.join("\n"), "utf8");
}

function fixedVectorProvider(vectors: Readonly<Record<string, number[]>>): EmbeddingProvider {
  return {
    name: "fixed",
    model: "fixed-test",
    dimension: 3,
    embed: (texts) => Promise.resolve(texts.map((text) => vectors[text] ?? [0, 0, 1])),
    ping: () => Promise.resolve({ ok: true as const, dimension: 3 }),
  };
}

describe("detectSemanticDedup", () => {
  test("reports embedding pairs above the threshold across topic buckets", async () => {
    writePref("a", "writing-style", "Never use exclamation marks in docs");
    writePref("b", "doc-tone", "Do not use exclamation marks in documentation");
    writePref("c", "git", "Always rebase before merge");
    const provider = fixedVectorProvider({
      "Never use exclamation marks in docs": [1, 0, 0],
      "Do not use exclamation marks in documentation": [0.999, 0.0447, 0],
      "Always rebase before merge": [0, 1, 0],
    });
    const result = await detectSemanticDedup(
      vault,
      {
        operations: hygieneScanPort,
        searchOperations,
        platformDirsEnv: processDirsEnv(),
        protectToOwner: restrictToOwner,
        provider,
      },
      defaultConfigPath(),
    );
    expect(result.method).toBe("embedding");
    expect(result.findings).toHaveLength(1);
    const finding = result.findings[0]!;
    expect(finding.targets).toEqual(["pref-a", "pref-b"]);
    expect(finding.proposed_action).toBe("merge");
    expect(finding.evidence["method"]).toBe("embedding");
    expect(finding.evidence["model"]).toBe("fixed-test");
  });

  test("falls back to the lexical layer when the provider fails", async () => {
    writePref("x", "same-topic", "Collect the metrics before optimizing the code");
    writePref("y", "same-topic", "Collect the metrics before optimizing the code base");
    const broken: EmbeddingProvider = {
      name: "broken",
      model: "broken",
      dimension: 3,
      embed: () => Promise.reject(new Error("provider down")),
      ping: () => Promise.resolve({ ok: false as const, reason: "down" }),
    };
    const result = await detectSemanticDedup(
      vault,
      {
        operations: hygieneScanPort,
        searchOperations,
        platformDirsEnv: processDirsEnv(),
        protectToOwner: restrictToOwner,
        provider: broken,
      },
      defaultConfigPath(),
    );
    expect(result.method).toBe("lexical");
    expect(result.findings.length).toBeGreaterThan(0);
    expect(result.findings[0]?.evidence["method"]).toBe("lexical");
  });

  test("falls back to lexical when no provider is usable", async () => {
    const result = await detectSemanticDedup(
      vault,
      {
        operations: hygieneScanPort,
        searchOperations,
        platformDirsEnv: processDirsEnv(),
        protectToOwner: restrictToOwner,
        provider: null,
      },
      defaultConfigPath(),
    );
    expect(result.method).toBe("lexical");
    expect(result.findings).toHaveLength(0);
  });

  test("a preference the merge already resolved is not nominated again", async () => {
    // Same fixture as the embedding test above, except `pref-b` now
    // carries the pointer a merge would have stamped on it. The hygiene
    // scan repeated this finding forever alongside `page-dedup` (GitHub
    // #180); both detectors now ask the one shared predicate.
    writePref("a", "writing-style", "Never use exclamation marks in docs");
    writePref("b", "doc-tone", "Do not use exclamation marks in documentation", "pref-a");
    const provider = fixedVectorProvider({
      "Never use exclamation marks in docs": [1, 0, 0],
      "Do not use exclamation marks in documentation": [0.999, 0.0447, 0],
    });
    const result = await detectSemanticDedup(
      vault,
      {
        operations: hygieneScanPort,
        searchOperations,
        platformDirsEnv: processDirsEnv(),
        protectToOwner: restrictToOwner,
        provider,
      },
      defaultConfigPath(),
    );
    expect(result.findings).toHaveLength(0);
  });
});

test("a provider on another machine gets the text of no private rule", async () => {
  writePref("one", "one", "First open rule");
  writePref("two", "two", "Second open rule");
  writePref("three", "three", "Private rule", undefined, ["visibility: private"]);
  writePref("four", "four", "Rule of unclear visibility", undefined, ['"visibility": private']);
  const sentTo = async (textStaysOnMachine: boolean): Promise<string[]> => {
    const provider = recordingEmbedder(textStaysOnMachine);
    await detectSemanticDedup(
      vault,
      {
        operations: hygieneScanPort,
        searchOperations,
        platformDirsEnv: processDirsEnv(),
        protectToOwner: restrictToOwner,
        provider,
      },
      defaultConfigPath(),
    );
    return provider.sent.toSorted();
  };
  expect(await sentTo(false)).toEqual(["First open rule", "Second open rule"]);
  expect(await sentTo(true)).toHaveLength(4);
});

describe("detectDedup", () => {
  test("nominates a near-duplicate pair", () => {
    writePref("x", "same-topic", "Collect the metrics before optimizing the code");
    writePref("y", "same-topic", "Collect the metrics before optimizing the code base");
    const findings = detectDedup(vault, {
      operations: hygieneScanPort,
      now: new Date(0),
      configPath: defaultConfigPath(),
    });
    expect(findings).toHaveLength(1);
    expect(findings[0]!.targets).toEqual(["pref-x", "pref-y"]);
  });

  test("a preference the merge already resolved is not nominated again", () => {
    writePref("x", "same-topic", "Collect the metrics before optimizing the code");
    writePref("y", "same-topic", "Collect the metrics before optimizing the code base", "pref-x");
    expect(
      detectDedup(vault, {
        operations: hygieneScanPort,
        now: new Date(0),
        configPath: defaultConfigPath(),
      }),
    ).toHaveLength(0);
  });
});
