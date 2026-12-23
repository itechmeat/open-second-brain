/**
 * Claims taken from a private page, in the answers that quote or count
 * claims below local reach: the truth part of a design-note plan and the
 * collisions of a trigger scan. The answer is the one a vault without the
 * page and its claims gives.
 */

import { afterEach, describe, expect, test } from "bun:test";

import {
  notePage,
  type PrivateEntryPair,
  privateEntryPair,
  remoteAnswers,
  toolAnswer,
} from "../helpers/private-entry-pair.ts";

const SAVED_CONFIG = process.env["OPEN_SECOND_BRAIN_CONFIG"];
let pair: PrivateEntryPair | null = null;

afterEach(() => {
  pair?.remove();
  pair = null;
  if (SAVED_CONFIG === undefined) delete process.env["OPEN_SECOND_BRAIN_CONFIG"];
  else process.env["OPEN_SECOND_BRAIN_CONFIG"] = SAVED_CONFIG;
});

const reserved = true;
const HOUR_MS = 60 * 60 * 1000;
const start = Date.now() - 24 * HOUR_MS;
/** A recorded claim; `hour` orders it among the others. */
const claim = (
  agent: string,
  entity: string,
  value: string,
  source: string,
  hour: number,
): string =>
  `${JSON.stringify({
    v: 1,
    ts: new Date(start + hour * HOUR_MS).toISOString(),
    agent,
    entity,
    aspect: "date",
    value,
    valueKind: "text",
    source,
  })}\n`;

const RECORD = {
  operation: "ingest",
  entity: "venue",
  aspect: "city",
  value: "undecided",
  source: "[[Notes/a]]",
};

const shared = {
  "Notes/a.md": notePage("Launch in May."),
  "Notes/b.md": notePage("Launch in June."),
  "Brain/truth/claims.device-a.jsonl":
    claim("agent-a", "launch", "may", "[[Notes/a]]", 1) +
    claim("agent-b", "launch", "june", "[[Notes/b]]", 2),
};

describe("claims of a private page below local reach", () => {
  const plan = { topic: "launch date" };

  test("a design-note plan quotes no value taken from one", async () => {
    pair = privateEntryPair(shared, {
      "Notes/hidden.md": notePage("Launch in July.", { reserved }),
      "Brain/truth/claims.device-b.jsonl": claim(
        "agent-a",
        "launch",
        "reserved-july",
        "[[Notes/hidden]]",
        9,
      ),
    });
    // Any claim recorded on the machine folds the state the plan reads.
    for (const vault of [pair.withEntry, pair.withoutEntry]) {
      await toolAnswer(vault, "brain_truth", RECORD, true);
    }
    const local = await toolAnswer(pair.withEntry, "brain_design_note", plan, true);
    expect(local).toContain("reserved-july");
    const remote = await remoteAnswers(pair, "brain_design_note", plan);
    expect(remote.withEntry).toBe(remote.withoutEntry);
    expect(remote.withEntry).toContain('"truth_slots"');
    expect(remote.withEntry).not.toContain("reserved-july");
  });

  test("a trigger scan neither counts nor names one, on the first scan and on the next", async () => {
    pair = privateEntryPair(shared, {
      "Notes/hidden-a.md": notePage("One.", { reserved }),
      "Notes/hidden-b.md": notePage("Two.", { reserved }),
      "Brain/truth/claims.device-b.jsonl":
        claim("agent-c", "reserved-deal", "one", "[[Notes/hidden-a]]", 3) +
        claim("agent-d", "reserved-deal", "two", "[[Notes/hidden-b]]", 4) +
        claim("agent-c", "launch", "july", "[[Notes/hidden-a]]", 5),
    });
    for (const round of ["first", "second"]) {
      const remote = await remoteAnswers(pair, "brain_trigger", { operation: "scan" });
      expect(remote.withEntry, round).toBe(remote.withoutEntry);
      expect(remote.withEntry, round).toContain("agent_collision:launch:agent-a+agent-b");
      expect(remote.withEntry, round).not.toContain("reserved-deal");
    }
  });

  test("a local scan still finds the collision", async () => {
    pair = privateEntryPair(shared, {
      "Notes/hidden-a.md": notePage("One.", { reserved }),
      "Notes/hidden-b.md": notePage("Two.", { reserved }),
      "Brain/truth/claims.device-b.jsonl":
        claim("agent-c", "reserved-deal", "one", "[[Notes/hidden-a]]", 6) +
        claim("agent-d", "reserved-deal", "two", "[[Notes/hidden-b]]", 7),
    });
    const local = await toolAnswer(pair.withEntry, "brain_trigger", { operation: "scan" }, true);
    expect(local).toContain("agent_collision:reserved-deal:agent-c+agent-d");
  });
});
