/**
 * An invented store shaped like a long-lived brain: most rules have
 * versions in both partitions (the shared rule the pages show, and the
 * private history the nightly pass and private sessions add to it), a few
 * exist only in `private`. Shared by the re-home repair's tests and the
 * end-to-end test of the subject path.
 */

import { join } from "node:path";
import { readFileSync } from "node:fs";

import { appendRecords, type AppendInput } from "../../../src/core/store/appender.ts";
import type { StoreHandle } from "../../../src/core/store/store-handle.ts";
import { runViewPass } from "../../../src/core/view/render.ts";
import { claimViewWriter } from "../../helpers/view-writer.ts";
import { VIEW_RULES, VIEW_TOPICS } from "../../helpers/view-ports.ts";
import { VIEW_BOARD, VIEW_PULSE } from "../../helpers/pulse-operations.ts";

type Partition = "shared" | "private";

/** One rule of the invented brain. */
export interface BrainRule {
  readonly id: string;
  readonly principle: string;
  /** Where its versions are: both partitions (the common case), or one. */
  readonly in: "both" | Partition;
}

/** Append `rules` as a long-lived brain holds them: in `both`, a few private versions after the shared one. */
export function seedRules(store: StoreHandle, rules: ReadonlyArray<BrainRule>): void {
  const inputs: AppendInput[] = [];
  const version = (partition: Partition, id: string, principle: string): AppendInput => ({
    partition,
    stream: "events",
    kind: "preference-set",
    agent: "dream",
    body: { authority: "agent", preference: id, fields: { principle, status: "confirmed" } },
  });
  for (const rule of rules) {
    if (rule.in === "both") {
      inputs.push(version("shared", rule.id, rule.principle));
      // Private history: the nightly confirmations of the same rule.
      for (let i = 0; i < 3; i++) inputs.push(version("private", rule.id, rule.principle));
    } else {
      inputs.push(version(rule.in, rule.id, rule.principle));
    }
  }
  appendRecords(store, inputs);
}

/** A subject record as 2.6.3 wrote it, in the partition 2.6.3 chose. */
export function subjectAs263(
  partition: Partition,
  preference: string,
  answer: Readonly<Record<string, unknown>>,
  authority: "agent" | "product" | "human",
  repair: { readonly rule: string; readonly run: string; readonly key: string } | null,
  agent = "agent-a",
): AppendInput {
  const target = `pref:${preference}`;
  return {
    partition,
    stream: "events",
    kind: "rule-subject",
    agent,
    body: {
      authority,
      preference,
      ...answer,
      ...(repair === null ? {} : { repair: { ...repair, version: "2.6.3", target } }),
    },
  };
}

/** Render the human view into `<parent>/view` (two passes, as the session start does). */
export function render(store: StoreHandle, parent: string, now: () => number): void {
  const view = join(parent, "view");
  claimViewWriter(store, { agent: "t", now });
  runViewPass(store, {
    pulse: VIEW_PULSE,
    board: VIEW_BOARD,
    rules: VIEW_RULES,
    topics: VIEW_TOPICS,
    target: view,
    vault: null,
    agent: "t",
    now,
  });
  runViewPass(store, {
    pulse: VIEW_PULSE,
    board: VIEW_BOARD,
    rules: VIEW_RULES,
    topics: VIEW_TOPICS,
    target: view,
    vault: null,
    agent: "t",
    now,
  });
}

export function page(parent: string, name: string): string {
  return readFileSync(join(parent, "view", name), "utf8");
}

/** The lines of section `heading` of a page (until the next heading). */
export function section(text: string, heading: string): string[] {
  const lines = text.split("\n");
  const at = lines.indexOf(`## ${heading}`);
  if (at < 0) return [];
  const out: string[] = [];
  for (const line of lines.slice(at + 1)) {
    if (line.startsWith("## ")) break;
    // The rule's words, without the note of how it has been used.
    if (line.startsWith("- ")) out.push(line.slice(2).replace(/ _\([^)]*\)_$/u, ""));
  }
  return out;
}
