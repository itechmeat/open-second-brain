/**
 * The configuration an operation is given decides its brain (change
 * `given-config-path`): the lineage a session capture reads and writes, the
 * quiet refresh of the active digest, and the checkpoint tool.
 */
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { appendFileSync, existsSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import { readDeviceId } from "../../src/core/config.ts";
import {
  readLineageLedger,
  recordLineageObservation,
  sessionLineageGapsPath,
} from "../../src/core/audit/lineage/ledger.ts";
import { captureSessionLifecycleEvent } from "../../src/core/brain/session-lifecycle.ts";
import { withConfigFile } from "../../src/core/paths/index.ts";
import { openRules } from "../../src/core/rules/index.ts";
import { restrictToOwner } from "../../src/core/runtime/owner-acl.ts";
import { processDirsEnv } from "../../src/core/runtime/platform-dirs.ts";
import { SYNTHESIS_TOOLS } from "../../src/mcp/brain/synthesis-tools.ts";
import { testRulePolicy } from "../helpers/rule-policy.ts";
import { searchOperations, stampReads } from "../helpers/search-ports.ts";
import {
  anyFileHolding,
  brainEntries,
  filesHolding,
  makeTwoBrains,
  type Brain,
  type TwoBrains,
} from "../helpers/two-brains.ts";

const rules = await openRules().groups("digests");

const NOW = new Date("2026-05-15T10:00:00Z");
const JUST_BEFORE = "2026-05-15T09:59:00Z";

let b: TwoBrains;
let cwd: string;
beforeEach(() => {
  b = makeTwoBrains();
  cwd = join(dirname(b.given.vault), "work");
  mkdirSync(cwd);
});
afterEach(() => b.cleanup());

describe("the lineage of a captured session", () => {
  const capture = (sessionId: string, more: Record<string, unknown> = {}) =>
    captureSessionLifecycleEvent(
      b.given.vault,
      { hook_event_name: "UserPromptSubmit", session_id: sessionId, cwd, prompt: "hi", ...more },
      {
        policy: testRulePolicy,
        stampReads,
        searchOperations,
        platformDirsEnv: processDirsEnv(),
        readDeviceId,
        protectToOwner: restrictToOwner,
        configPath: b.given.configPath,
        env: process.env,
        agent: "tester",
        now: NOW,
      },
    );
  const ledger = (brain: Brain) => readLineageLedger(brain.vault, { configPath: brain.configPath });

  test("is recorded in the given brain", async () => {
    await capture("s-1");
    expect([...ledger(b.given).keys()]).toEqual(["s-1"]);
    expect([...ledger(b.other).keys()]).toEqual([]);
  });

  test("goes back to the root the given brain knows of its parent", async () => {
    for (const [brain, rootId] of [
      [b.given, "root-given"],
      [b.other, "root-other"],
    ] as const) {
      recordLineageObservation(
        brain.vault,
        {
          sessionId: "s-parent",
          at: JUST_BEFORE,
          event: "PreCompact",
          lineage: { rootId, parentId: null, depth: 1, source: "payload" },
        },
        { configPath: brain.configPath },
      );
    }
    const result = await capture("s-child", { parent_session_id: "s-parent" });
    expect(result.lineage?.rootId).toBe("root-given");
  });

  // A session with a recorded gap has spoken before: it continues nothing.
  for (const [gapIn, root] of [
    ["given", undefined],
    ["other", "s-before"],
  ] as const) {
    test(`a gap recorded in the ${gapIn} brain ${root === undefined ? "holds it back" : "does not concern it"}`, async () => {
      recordLineageObservation(
        b.given.vault,
        {
          sessionId: "s-before",
          at: JUST_BEFORE,
          cwd,
          event: "PreCompact",
          compressionEvidence: true,
        },
        { configPath: b.given.configPath },
      );
      const brain = b[gapIn];
      const gaps = withConfigFile(brain.configPath, () => sessionLineageGapsPath(brain.vault));
      mkdirSync(dirname(gaps), { recursive: true });
      const gap = {
        sid: "s-after",
        at: JUST_BEFORE,
        rat: new Date().toISOString(),
        event: "Stop",
        reason: "x",
      };
      writeFileSync(gaps, `${JSON.stringify(gap)}\n`);
      expect((await capture("s-after")).lineage?.rootId).toBe(root);
    });
  }

  test("a rule spoken in the prompt and the handoff note go to the given brain", async () => {
    appendFileSync(b.given.configPath, "session_handoff: true\n");
    const before = brainEntries(b.other);
    const prompt = '@o2b feedback positive topic=desk principle="Keep the desk clear"';
    expect((await capture("s-1", { prompt })).signals_created).toBe(1);
    const transcript = join(import.meta.dir, "..", "fixtures", "sessions", "claude-minimal.jsonl");
    const end = { hook_event_name: "SessionEnd", transcript_path: transcript };
    expect((await capture("s-1", end)).handoff_path).toBeDefined();
    expect(filesHolding(b.given, "shared", "Keep the desk clear").length).toBeGreaterThan(0);
    expect(brainEntries(b.other)).toEqual(before);
  });

  test("carries the work id the given file declares", async () => {
    appendFileSync(b.given.configPath, "work_id: work-given\n");
    appendFileSync(b.other.configPath, "work_id: work-other\n");
    await capture("s-1");
    expect(ledger(b.given).get("s-1")?.workId).toBe("work-given");
  });
});

describe("the quiet refresh of the active digest", () => {
  test("asks the given brain whether it keeps the digest in the vault", () => {
    // The given vault has a legacy tree and no store; the other brain renders on demand.
    const vault = join(dirname(b.given.vault), "plain");
    mkdirSync(join(vault, "Brain", "preferences"), { recursive: true });
    const configPath = join(vault, "config.yaml");
    writeFileSync(configPath, `vault: ${vault}\nstore_root: ${join(vault, "no-store")}\n`);
    rules.regenerateActiveQuiet(vault, {
      configPath,
      now: NOW,
      policy: testRulePolicy,
      legacyOnly: true,
    });
    expect(existsSync(join(vault, "Brain", "active.md"))).toBe(true);
  });
});

describe("the checkpoint tool", () => {
  test("saves into the brain of its server", async () => {
    const tool = SYNTHESIS_TOOLS.find((t) => t.name === "brain_session_checkpoint");
    const other = brainEntries(b.other);
    // Remote reach: the board of the machine is no part of this answer.
    const ctx = { vault: b.given.vault, configPath: b.given.configPath, reach: "remote" };
    await tool!.handler(ctx as never, { session_id: "s-1", request: "Tool summary" });
    expect(anyFileHolding(b.given, "Tool summary")).not.toEqual([]);
    expect(brainEntries(b.other)).toEqual(other);
  });
});
