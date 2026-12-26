/**
 * The pages of the trigger queue name notes and rules, private ones too, so
 * no remote reader opens one. The trigger tool still answers such a reader:
 * with the triggers whose every artifact it may read.
 */

import { describe, expect, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";

import { createTriggers } from "../../src/core/commitments/triggers/store.ts";
import { TRANSPORT_REACH } from "../../src/core/paths/index.ts";
import { isPathReadableAtReach } from "../../src/core/sources/provenance/reach-read.ts";
import { mcpHarness } from "../helpers/in-process-mcp.ts";
import { tempDirs } from "../helpers/temp-dir.ts";

const mkTemp = tempDirs();

describe("a queue with an open and a private subject", () => {
  for (const [reach, listed, opened] of [
    [TRANSPORT_REACH.local, ["Daily/open.md", "Daily/secretmark.md"], [true, true]],
    [TRANSPORT_REACH.remote, ["Daily/open.md"], [false, false]],
  ] as const) {
    test(`${reach} reach`, async () => {
      const { vault, call } = mcpHarness(mkTemp, { runtime: { reach } });
      mkdirSync(join(vault, "Daily"));
      writeFileSync(join(vault, "Daily", "open.md"), "open\n");
      writeFileSync(join(vault, "Daily", "secretmark.md"), "---\naccess: secret\n---\nheld\n");
      const { created } = createTriggers(
        vault,
        ["Daily/open.md", "Daily/secretmark.md"].map((path) => ({
          kind: "orphan_research" as const,
          urgency: "medium" as const,
          reason: `nobody links [[${path.replace(".md", "")}]]`,
          suggestedAction: "read it",
          sourceArtifacts: [path],
          contextSnippets: [],
          cooldownKey: `orphan_research:${path}`,
        })),
        { now: new Date(Date.now() - 60_000) },
      );
      expect(created).toHaveLength(2);
      const pages = created.map((trigger) => `Brain/triggers/${basename(trigger.path)}`);
      const readable = pages.map((rel) => isPathReadableAtReach(vault, rel, reach, new Map()));
      expect(readable).toEqual([...opened]);

      const { text, structured } = await call("brain_trigger", { operation: "list" });
      const { triggers } = structured as { triggers: { source_artifacts: string[] }[] };
      expect(triggers.flatMap((t) => t.source_artifacts).toSorted()).toEqual([...listed]);
      expect(text.includes("secretmark")).toBe(reach === TRANSPORT_REACH.local);
    });
  }
});
