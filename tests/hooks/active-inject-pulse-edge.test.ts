/**
 * The pulse block at the edge of the host's limit: a start text whose block
 * version 2.7.1 delivered is delivered with it here too, although the line at
 * its end has more to say now. That line gives way first, then the text of
 * lower rank; the block goes whole or not at all.
 */
import { afterEach, beforeEach, describe, expect, setDefaultTimeout, test } from "bun:test";
import { rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { HOST_CONTEXT_CEILING_CHARS, utf8Bytes } from "../../hooks/lib/host-context-ceiling.ts";
import { DIGEST_CUT_NOTE_SHORT_RESERVE } from "../../src/core/delivery/agent-context/digest-cut-note.ts";
import { openRules } from "../../src/core/rules/index.ts";
import { appendRecord } from "../../src/core/store/appender.ts";
import { openStore } from "../../src/core/store/store-open.ts";
import { newUlid } from "../../src/core/store/ulid.ts";
import { CLI_SPAWN_BUDGET_MS } from "../helpers/cli-timeout.ts";
import { ruledBrain, type RuledBrain } from "../helpers/ruled-brain.ts";
import { waitForSelfHealChildren } from "../helpers/self-heal-children.ts";

const { rulesIn } = await openRules().groups("choice");

setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

/** What 2.7.1 kept free for the line at the end, with the blank line before it. */
const KEPT_FREE_BY_271 = 347 + 2;
const WHEN = "Before you work in the folder of another project, read its rules.";
const QUESTION = "Which way should the import go";

let brain: RuledBrain;
beforeEach(() => {
  brain = ruledBrain();
  writeFileSync(
    join(brain.vault, "Brain", "_brain.yaml"),
    "schema_version: 1\nactive:\n  standing_rules_max_chars: 50000\n",
  );
  const store = openStore({ root: brain.storeRoot, device: "dev-seed" });
  const claim = newUlid(Date.now());
  const put = (kind: string, body: Record<string, unknown>) =>
    appendRecord(store, { partition: "shared", stream: "pulse", kind, agent: "seed", body });
  put("pulse-slot", { ref: claim, slot: 1, replaces: null, authority: "agent" });
  put("pulse-item", {
    ref: newUlid(Date.now()),
    claim,
    n: 1,
    project: "alpha",
    kind: "question",
    summary: QUESTION,
    details: null,
    waiting: "blocked",
    meanwhile: null,
    deadline: null,
    key: null,
    session: null,
    authority: "agent",
  });
});
afterEach(async () => {
  await waitForSelfHealChildren(brain.vault);
  rmSync(brain.parent, { recursive: true, force: true });
});

const standing = (chars: number, letter = "x"): void =>
  writeFileSync(join(brain.vault, "Brain", "standing-rules.md"), `- ${letter.repeat(chars)}\n`);

const FOREIGN = Array.from({ length: 40 }, (_, i) => `pref-beta-${i}`);
const OWN = Array.from({ length: 60 }, (_, i) => `pref-alpha-${i}`);

/** The hosts that get the block, each with the unit it counts in and a letter for the rules. */
const HOSTS = [
  ["a host that counts characters", (t: string) => t.length, "x", () => ({})],
  [
    "a host that counts bytes",
    utf8Bytes,
    "é",
    () => ({
      transcript_path: join(brain.parent, "home", ".codex", "sessions", "2026", "rollout.jsonl"),
    }),
  ],
] as const;

describe("the largest start text whose pulse block 2.7.1 delivered", () => {
  test("the short line takes no more than 2.7.1 kept free", () => {
    expect(DIGEST_CUT_NOTE_SHORT_RESERVE + 2).toBeLessThanOrEqual(KEPT_FREE_BY_271);
  });

  test.each(
    HOSTS.flatMap(([host, measure, letter, extra]) =>
      [true, false].map((leftOut) => ({ host, measure, letter, extra, leftOut })),
    ),
  )("on $host, with rules left out: $leftOut", async ({ measure, letter, extra, leftOut }) => {
    if (leftOut) for (const id of FOREIGN) brain.subject(id, { about: "project", project: "beta" });
    brain.writeRules([...(leftOut ? FOREIGN : []), ...OWN], "Keep the wording plain. ".repeat(9));
    const start = () =>
      brain.runHook("active-inject", {
        hook_event_name: "SessionStart",
        source: "startup",
        session_id: "session-0001",
        cwd: brain.project("alpha"),
        ...extra(),
      });
    const blockEnd = (text: string): number =>
      text.indexOf("</untrusted_source>", text.indexOf('origin="pulse-board"')) +
      "</untrusted_source>".length;

    // The operator's rules and the block, and nothing else, up to the edge.
    standing(100, letter);
    const small = await start();
    expect(small).toContain(QUESTION);
    const used = measure(small.slice(0, blockEnd(small)));
    const room = HOST_CONTEXT_CEILING_CHARS - KEPT_FREE_BY_271 - 2 - used;
    const letters = Math.floor(room / measure(letter));
    standing(100 + letters, letter);
    const text = await start();
    expect(measure(text.slice(0, blockEnd(text)))).toBeGreaterThan(used + room - 2);
    expect(text).toContain(QUESTION);
    expect(measure(text)).toBeLessThanOrEqual(HOST_CONTEXT_CEILING_CHARS);
    // The line still says what is missing, why, and how to read it.
    const last = text.split("\n").at(-1)!;
    expect(rulesIn(text)).toEqual([]);
    expect(last).toStartWith("_Injection truncated to budget:");
    expect(last).toMatch(/\b60 rule/);
    expect(last).toContain("`brain_context`");
    expect(last.includes("40 rules about another project")).toBe(leftOut);
    expect(last.includes(WHEN)).toBe(leftOut);
  });

  test("with room for it, the line is the whole one", async () => {
    brain.writeRules(OWN, "Keep the wording plain. ".repeat(20));
    standing(3000);
    const text = await brain.runHook("active-inject", {
      hook_event_name: "SessionStart",
      source: "startup",
      cwd: brain.project("alpha"),
    });
    expect(text).toContain(QUESTION);
    expect(text.split("\n").at(-1)).toMatch(/: kept \d+ of \d+ characters\. Not shown: /);
  });
});
