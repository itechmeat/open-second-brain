/**
 * A1 (t_657b365e): fact-extract anchoring applies the label quality gate
 * to stored entity labels. A junk-label node is skipped-with-log and the
 * skip never breaks the enclosing capture (per-fact containment).
 */

import { testRulePolicy } from "../../helpers/rule-policy.ts";
import { processDirsEnv } from "../../../src/core/runtime/platform-dirs.ts";
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { defaultConfigPath, readDeviceId } from "../../../src/core/config.ts";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { bootstrapBrain } from "../../../src/core/install/init.ts";
import { atomicWriteFileSync } from "../../../src/core/fs-atomic.ts";
import { writeFrontmatterAtomic } from "../../../src/core/vault.ts";
import { brainDirs } from "../../../src/core/brain/paths.ts";
import { readLogDay } from "../../../src/core/brain/log-jsonl.ts";
import { __clearEntityIndexCache } from "../../../src/core/claims/entities/index-builder.ts";
import { routeExtractedFacts, type ExtractedFact } from "../../../src/core/claims/fact-extract.ts";
import type { DedupIndexEntry } from "../../../src/core/brain/dedup-hash.ts";
import { ideographs } from "../../helpers/unicode-samples.ts";
import { FACT_ROUTE_HOST } from "../../../src/core/rules/signal.ts";
import { ambientGuardrails } from "../../helpers/policy-capabilities.ts";

let vault: string;
let configHome: string;

const NOW = new Date("2026-07-18T12:00:00Z");

beforeEach(() => {
  vault = mkdtempSync(join(tmpdir(), "o2b-anchor-vault-"));
  configHome = mkdtempSync(join(tmpdir(), "o2b-anchor-cfg-"));
  const configPath = join(configHome, "config.yaml");
  atomicWriteFileSync(configPath, `vault: ${vault}\n`);
  bootstrapBrain(vault, { configPath });
  __clearEntityIndexCache();
});

afterEach(() => {
  rmSync(vault, { recursive: true, force: true });
  rmSync(configHome, { recursive: true, force: true });
  __clearEntityIndexCache();
});

function writeEntityNode(
  category: string,
  id: string,
  name: string,
  aliases: ReadonlyArray<string> = [],
): void {
  const dir = join(brainDirs(vault).entities, category);
  mkdirSync(dir, { recursive: true });
  writeFrontmatterAtomic(
    join(dir, `${id}.md`),
    {
      kind: "brain-entity",
      entity_id: id,
      category,
      name,
      ...(aliases.length > 0 ? { aliases: [...aliases] } : {}),
      status: "active",
      created_at: "2026-07-18T00:00:00Z",
      updated_at: "2026-07-18T00:00:00Z",
      tags: ["brain", "brain/entity"],
    },
    `# ${name}`,
    { overwrite: true },
  );
  __clearEntityIndexCache();
}

function inboxSignalBodies(): string[] {
  const dir = brainDirs(vault).inbox;
  return readdirSync(dir)
    .filter((f) => f.startsWith("sig-") && f.endsWith(".md"))
    .map((f) => readFileSync(join(dir, f), "utf8"));
}

describe("routeExtractedFacts anchoring with a junk-label node", () => {
  test("skips the junk node, logs the skip, and still captures the fact", () => {
    writeEntityNode("orgs", "ent-orgs-acme", "Acme");
    writeEntityNode("orgs", "ent-orgs-junk", "***");

    const facts: ExtractedFact[] = [{ family: "quantity", text: "acme shipped 5 units", line: 1 }];
    const dedup = new Map<string, DedupIndexEntry>();
    const result = routeExtractedFacts(
      vault,
      {
        policy: testRulePolicy,
        ...ambientGuardrails(vault, defaultConfigPath()),
        host: FACT_ROUTE_HOST,
        configPath: defaultConfigPath(),
        env: process.env,
        facts,
        agent: "claude-dev-agent",
        now: NOW,
        sessionRef: "session#turn-1",
        dedup,
        platformDirsEnv: processDirsEnv(),
        readDeviceId,
      },
      defaultConfigPath(),
    );

    // The capture completed - the junk-label skip did not break it.
    expect(result.created).toBe(1);

    // The written signal anchors the valid entity but never the junk one.
    const bodies = inboxSignalBodies();
    const anchored = bodies.find((b) => b.includes("entities:"));
    expect(anchored).toBeDefined();
    expect(anchored!).toContain("ent-orgs-acme");
    expect(anchored!).not.toContain("ent-orgs-junk");

    // The skip is logged under the dedicated event kind.
    const log = readLogDay(vault, "2026-07-18");
    const skip = log.entries.find((e) => e.eventType === "entity-anchor-skip");
    expect(skip).toBeDefined();
    expect(skip!.body["entity"]).toBe("ent-orgs-junk");
    expect(skip!.body["reason"]).toBe("empty");
  });

  test("anchors on a valid alias even when the name fails the gate, and logs the name skip", () => {
    // The name is structurally junk but a valid alias survives the gate.
    // The entity must NOT be silently excluded: it anchors via the alias,
    // aligned with the atomic-facts anchoring path, while the name skip is
    // still logged.
    writeEntityNode("orgs", "ent-orgs-junkname", "***", ["Initech"]);

    const dedup = new Map<string, DedupIndexEntry>();
    const result = routeExtractedFacts(
      vault,
      {
        policy: testRulePolicy,
        ...ambientGuardrails(vault, defaultConfigPath()),
        host: FACT_ROUTE_HOST,
        configPath: defaultConfigPath(),
        env: process.env,
        facts: [{ family: "quantity", text: "initech shipped 7 units", line: 1 }],
        agent: "claude-dev-agent",
        now: NOW,
        sessionRef: "session#turn-3",
        dedup,
        platformDirsEnv: processDirsEnv(),
        readDeviceId,
      },
      defaultConfigPath(),
    );
    expect(result.created).toBe(1);

    // Anchored via the valid alias form.
    const anchored = inboxSignalBodies().find((b) => b.includes("entities:"));
    expect(anchored).toBeDefined();
    expect(anchored!).toContain("ent-orgs-junkname");

    // The junk NAME skip is still logged.
    const log = readLogDay(vault, "2026-07-18");
    const skip = log.entries.find(
      (e) => e.eventType === "entity-anchor-skip" && e.body["entity"] === "ent-orgs-junkname",
    );
    expect(skip).toBeDefined();
    expect(skip!.body["reason"]).toBe("empty");
  });

  test("a decorated stored name still anchors after sanitisation", () => {
    // A historical node whose name carries Markdown emphasis is still a
    // valid label after stripping, so anchoring must resolve it.
    writeEntityNode("orgs", "ent-orgs-globex", "**Globex**");
    const dedup = new Map<string, DedupIndexEntry>();
    routeExtractedFacts(
      vault,
      {
        policy: testRulePolicy,
        ...ambientGuardrails(vault, defaultConfigPath()),
        host: FACT_ROUTE_HOST,
        configPath: defaultConfigPath(),
        env: process.env,
        facts: [{ family: "quantity", text: "globex raised 10 units", line: 1 }],
        agent: "claude-dev-agent",
        now: NOW,
        sessionRef: "session#turn-2",
        dedup,
        platformDirsEnv: processDirsEnv(),
        readDeviceId,
      },
      defaultConfigPath(),
    );
    const anchored = inboxSignalBodies().find((b) => b.includes("entities:"));
    expect(anchored).toBeDefined();
    expect(anchored!).toContain("ent-orgs-globex");
  });
});

/**
 * Separator-tolerant anchoring at the capture boundary (note-change truth
 * maintenance, F3): a fact's text anchors a stored form spelled with a
 * different separator run, a slug-prefixed form anchors through its last
 * path segment, and the word-boundary rule keeps a mid-word mention out of
 * the persisted `entities:` field.
 */
describe("routeExtractedFacts separator-tolerant anchoring (F3)", () => {
  test("spaced fact text anchors a hyphenated stored name", () => {
    writeEntityNode("people", "ent-people-ada-lovelace", "Ada-Lovelace");
    const dedup = new Map<string, DedupIndexEntry>();
    const result = routeExtractedFacts(
      vault,
      {
        policy: testRulePolicy,
        ...ambientGuardrails(vault, defaultConfigPath()),
        host: FACT_ROUTE_HOST,
        configPath: defaultConfigPath(),
        env: process.env,
        facts: [{ family: "quantity", text: "ada lovelace shipped 5 units", line: 1 }],
        agent: "claude-dev-agent",
        now: NOW,
        sessionRef: "session#turn-4",
        dedup,
        platformDirsEnv: processDirsEnv(),
        readDeviceId,
      },
      defaultConfigPath(),
    );
    expect(result.created).toBe(1);
    const anchored = inboxSignalBodies().find((b) => b.includes("entities:"));
    expect(anchored).toBeDefined();
    expect(anchored!).toContain("ent-people-ada-lovelace");
  });

  test("spaced fact text anchors a slug-prefixed alias form", () => {
    // The stored name cannot match the text, so only the slug-prefixed
    // alias - through its last path segment - can anchor the node.
    writeEntityNode("people", "ent-people-ada-lovelace", "Initech", ["people/ada_lovelace"]);
    const dedup = new Map<string, DedupIndexEntry>();
    const result = routeExtractedFacts(
      vault,
      {
        policy: testRulePolicy,
        ...ambientGuardrails(vault, defaultConfigPath()),
        host: FACT_ROUTE_HOST,
        configPath: defaultConfigPath(),
        env: process.env,
        facts: [{ family: "quantity", text: "ada lovelace shipped 5 units", line: 1 }],
        agent: "claude-dev-agent",
        now: NOW,
        sessionRef: "session#turn-5",
        dedup,
        platformDirsEnv: processDirsEnv(),
        readDeviceId,
      },
      defaultConfigPath(),
    );
    expect(result.created).toBe(1);
    const anchored = inboxSignalBodies().find((b) => b.includes("entities:"));
    expect(anchored).toBeDefined();
    expect(anchored!).toContain("ent-people-ada-lovelace");
  });

  test("a mid-word mention never anchors into a signal", () => {
    writeEntityNode("people", "ent-people-ada", "Ada");
    const dedup = new Map<string, DedupIndexEntry>();
    const result = routeExtractedFacts(
      vault,
      {
        policy: testRulePolicy,
        ...ambientGuardrails(vault, defaultConfigPath()),
        host: FACT_ROUTE_HOST,
        configPath: defaultConfigPath(),
        env: process.env,
        facts: [{ family: "quantity", text: "canada shipped 5 units", line: 1 }],
        agent: "claude-dev-agent",
        now: NOW,
        sessionRef: "session#turn-6",
        dedup,
        platformDirsEnv: processDirsEnv(),
        readDeviceId,
      },
      defaultConfigPath(),
    );
    expect(result.created).toBe(1);
    expect(inboxSignalBodies().every((b) => !b.includes("ent-people-ada"))).toBe(true);
  });

  test("fact text in ideographs anchors a stored name in ideographs into a signal", () => {
    // Ideographs touch the name on both sides - a script written without
    // word spaces suspends the word-boundary rule, so the mention anchors.
    const [before = "", ...rest] = ideographs(10);
    const name = rest.slice(0, 4).join("");
    const after = rest.slice(4).join("");
    writeEntityNode("people", "ent-people-ideograph-name", name);
    const dedup = new Map<string, DedupIndexEntry>();
    const result = routeExtractedFacts(
      vault,
      {
        policy: testRulePolicy,
        ...ambientGuardrails(vault, defaultConfigPath()),
        host: FACT_ROUTE_HOST,
        configPath: defaultConfigPath(),
        env: process.env,
        facts: [{ family: "quantity", text: `${before}${name}${after}`, line: 1 }],
        agent: "claude-dev-agent",
        now: NOW,
        sessionRef: "session#turn-7",
        dedup,
        platformDirsEnv: processDirsEnv(),
        readDeviceId,
      },
      defaultConfigPath(),
    );
    expect(result.created).toBe(1);
    const anchored = inboxSignalBodies().find((b) => b.includes("entities:"));
    expect(anchored).toBeDefined();
    expect(anchored!).toContain("ent-people-ideograph-name");
  });
});
