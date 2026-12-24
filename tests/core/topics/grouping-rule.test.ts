/**
 * The grouping rule (`plan.ts` `groups`): records join by their subject,
 * not by the workflow words every project writes. A word a large share of
 * the pool says joins nothing, a record joins a group on three shared
 * signature words, and a theme led twice is proposed once. And the largest
 * group the rule makes still fits the parts a session is handed.
 */

import { expect, test } from "bun:test";
import type { TopicCandidate } from "../../../src/core/topics/candidates.ts";
import { foldTopics } from "../../../src/core/topics/fold.ts";
import { planTopics } from "../../../src/core/topics/plan.ts";
import {
  answerBytes,
  TAKE_ANSWER_MAX_BYTES,
  TAKE_PARTS_MAX,
  takeParts,
} from "../../../src/mcp/dream-executor.ts";

const SETTINGS = {
  minRecords: 5,
  minSessions: 2,
  quietDays: 30,
  minNotes: 1,
  minNoteSessions: 1,
  minNoteDays: 1,
};

function note(n: number, text: string): TopicCandidate {
  return {
    id: `r${String(n).padStart(3, "0")}`,
    kind: "note",
    text,
    project: null,
    session: `s${n % 3}`,
    at: n,
    private: false,
    topic: null,
  };
}

/** Workflow words every project writes, in more records than the rule calls rare. */
const WORKFLOW = "merged opened released branch ready review";

/** Thirty records of thirty projects that share only the workflow words. */
function busyDay(): TopicCandidate[] {
  return Array.from({ length: 30 }, (_, i) => note(i, `project${i} component${i} ${WORKFLOW}`));
}

function askedMembers(candidates: ReadonlyArray<TopicCandidate>, minRecords = 5): string[][] {
  const plan = planTopics(foldTopics([]), candidates, { ...SETTINGS, minRecords }, 0);
  return plan.asks.groups.map((g) => [...g.members]);
}

test("records that share only common workflow words do not group", () => {
  expect(askedMembers(busyDay())).toEqual([]);
});

test("records that share a rare subject group, whatever workflow words they also say", () => {
  const subject = [100, 101, 102, 103, 104].map((n) =>
    note(n, `vaultwarden backup restore drill ${WORKFLOW} step${n}`),
  );
  expect(askedMembers([...busyDay(), ...subject])).toEqual([subject.map((c) => c.id)]);
});

test("one theme led twice is proposed as one group, not two", () => {
  // The second leader shares two words with the first (one short of a
  // join), but the two groups' cores share them: one theme, one proposal.
  const first = [200, 201, 202].map((n) => note(n, `garden watering schedule alley beds`));
  const second = [203, 204, 205].map((n) => note(n, `garden watering hoses pump timer`));
  expect(askedMembers([...first, ...second], 3)).toEqual([[...first, ...second].map((c) => c.id)]);
});

test("the largest group of ten thousand records fits the parts of one item, each record in it and the prompt whole", () => {
  // A word that more than one record in a hundred says joins nothing, and a group is led by at
  // most twenty words, two of which a record has to share: so many records join one leader.
  const RECORDS = 10_000;
  const uses = RECORDS / 100;
  const words = Array.from({ length: 20 }, (_, i) => `garden${String.fromCharCode(97 + i)}`);
  const texts = [words.join(" ")];
  for (let use = 1; use < uses; use++) {
    for (let w = 0; w < words.length; w += 2) texts.push(`${words[w]} ${words[w + 1]}`);
  }
  // The longest note, of characters that are escaped twice in an answer; the ids as long as a record's.
  const large = texts.map((text) => `${text} `.padEnd(4_096, '"x" '));
  const records = Array.from({ length: RECORDS }, (_, i) => ({
    ...note(i, large[i] ?? "to be"),
    id: String(i).padStart(26, "0"),
  }));
  const [group] = askedMembers(records);
  expect(group).toHaveLength(large.length);

  // What the wording of the topic asks (`topic-wording`): every member with its text.
  const prompt = "Write the title and the goal of the topic. ".repeat(20);
  const parts = takeParts({
    id: "x",
    generation: 1,
    operation: "topic-wording",
    question: prompt,
    payload: { members: group!.map((id) => ({ id, text: large[Number(id)]! })), prompt },
    evidence: group!.slice(0, 200),
  });
  expect(parts.length).toBeLessThanOrEqual(TAKE_PARTS_MAX);
  for (const part of parts) {
    expect(answerBytes({ items: [part] })).toBeLessThanOrEqual(TAKE_ANSWER_MAX_BYTES);
  }
  const payloads = parts.flatMap((part) => {
    const payload = part["payload"] as { prompt?: string; members?: Array<{ id: string }> };
    return payload === undefined ? [] : [payload];
  });
  expect(payloads.map((payload) => payload.prompt ?? "").join("")).toBe(prompt);
  const handed = payloads.flatMap((payload) => payload.members ?? []);
  expect([...new Set(handed.map((member) => member.id))]).toEqual(group!);
}, 60_000);
