/**
 * Grounded agent-stated claim core (truth-correctable-time-aware,
 * task 4): a stated claim { subject, relation, object } asserted with
 * its assertion `text` commits as one ledger event with the
 * `agent_stated` extractor tag - entity is the normalized subject,
 * aspect the relation token (validated against the single relation
 * vocabulary), value the object display form. The payload boundary
 * refuses whole calls (unknown relation, missing text, missing source,
 * empty agent, malformed ts) with nothing written; the anchoring verdict
 * is per claim, so
 * grounded claims commit while ungrounded claims are reported back
 * with machine reason codes. Anchoring uses the one occurrence kernel
 * (`anchorEntityForms`, quality-gated normalized match forms,
 * minimum length 3).
 */

import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  anchorEntityForms,
  type AtomicEntityLike,
} from "../../../../src/core/claims/atomic-facts.ts";
import {
  appendStatedClaims,
  StatedClaimsRefusal,
  type StatedClaim,
} from "../../../../src/core/claims/truth/stated-claims.ts";
import { readClaimEvents } from "../../../../src/core/claims/truth/store.ts";
import { withDeviceId } from "../../../helpers/device-id.ts";
import { resolveDeviceId } from "../../../../src/core/config.ts";

let vault: string;

beforeEach(() => {
  vault = mkdtempSync(join(tmpdir(), "o2b-truth-stated-"));
  // A legacy Brain/ tree: an unswitched machine (a vault without one is store-only).
  mkdirSync(join(vault, "Brain"), { recursive: true });
});

afterEach(() => {
  rmSync(vault, { recursive: true, force: true });
});

const PAYLOAD = {
  ts: "2026-06-01T10:00:00Z",
  agent: "claude-dev-agent",
  source: "[[Brain/notes/standup.md]]",
  text: "Alice Mason joined Google in June after leaving Meta.",
} as const;

function claim(over: Partial<StatedClaim> = {}): StatedClaim {
  return { subject: "Alice Mason", relation: "extends", object: "Google", ...over };
}

const ALICE: AtomicEntityLike = {
  id: "ent-alice",
  name: "Alice Mason",
  aliases: ["AM", "Alice"],
  status: "active",
};

const ATLAS_PRIME: AtomicEntityLike = {
  id: "ent-atlas-prime",
  name: "Atlas Prime",
  aliases: [],
  status: "active",
};

describe("anchorEntityForms", () => {
  test("returns the quality-gated normalized forms that occur in the text", () => {
    expect(anchorEntityForms("Alice Mason joined Google.", ["Alice Mason", "Google"])).toEqual([
      "alice mason",
      "google",
    ]);
  });

  test("drops forms shorter than three characters before matching", () => {
    // "al" would substring-match "Alice", but the quality gate excludes it.
    expect(anchorEntityForms("Alice walked.", ["al"])).toEqual([]);
  });

  test("drops structurally invalid forms", () => {
    expect(anchorEntityForms("nothing anchors here", ["!!!"])).toEqual([]);
  });
});

describe("appendStatedClaims", () => {
  test("commits a grounded claim as a ledger event with the agent_stated tag", () => {
    const outcome = withDeviceId("", () =>
      appendStatedClaims(vault, { ...PAYLOAD, claims: [claim()] }, { resolveDeviceId }),
    );
    expect(outcome.ungrounded).toEqual([]);
    expect(outcome.committed).toHaveLength(1);
    const event = outcome.committed[0]!.event;
    expect(event.entity).toBe("alice mason");
    expect(event.aspect).toBe("extends");
    expect(event.value).toBe("Google");
    expect(event.extractor).toBe("agent_stated");
    expect(event.source).toBe(PAYLOAD.source);
    expect(event.agent).toBe(PAYLOAD.agent);
    // The event is in the ledger.
    const events = readClaimEvents(vault).events;
    expect(events).toHaveLength(1);
    expect(events[0]!.extractor).toBe("agent_stated");
  });

  test("refuses an unknown relation before any write", () => {
    expect(() =>
      withDeviceId("", () =>
        appendStatedClaims(
          vault,
          { ...PAYLOAD, claims: [claim({ relation: "joined" })] },
          { resolveDeviceId },
        ),
      ),
    ).toThrow(StatedClaimsRefusal);
    expect(readClaimEvents(vault).events).toHaveLength(0);
  });

  test("one unknown relation refuses the whole payload, valid claims included", () => {
    expect(() =>
      withDeviceId("", () =>
        appendStatedClaims(
          vault,
          {
            ...PAYLOAD,
            claims: [claim(), claim({ subject: "Alice Mason", relation: "hates" })],
          },
          { resolveDeviceId },
        ),
      ),
    ).toThrow(/unknown relation/);
    expect(readClaimEvents(vault).events).toHaveLength(0);
  });

  test("missing text refuses the whole payload", () => {
    expect(() =>
      withDeviceId("", () =>
        appendStatedClaims(
          vault,
          { ...PAYLOAD, text: "   ", claims: [claim()] },
          { resolveDeviceId },
        ),
      ),
    ).toThrow(/text/);
    expect(readClaimEvents(vault).events).toHaveLength(0);
  });

  test("missing source refuses the whole payload", () => {
    expect(() =>
      withDeviceId("", () =>
        appendStatedClaims(
          vault,
          { ...PAYLOAD, source: "", claims: [claim()] },
          { resolveDeviceId },
        ),
      ),
    ).toThrow(/source/);
    expect(readClaimEvents(vault).events).toHaveLength(0);
  });

  test("a malformed ts refuses the whole payload through the refusal channel, before any write", () => {
    // Two grounded claims: a boundary that validated ts only inside the
    // append loop would leave the payload's refusal to the store's plain
    // Error - outside the documented refusal channel - instead of this
    // whole-call refusal with nothing written.
    expect(() =>
      withDeviceId("", () =>
        appendStatedClaims(
          vault,
          {
            ...PAYLOAD,
            ts: "2026-06-01 10:00:00",
            claims: [claim(), claim({ object: "Meta" })],
          },
          { resolveDeviceId },
        ),
      ),
    ).toThrow(StatedClaimsRefusal);
    expect(readClaimEvents(vault).events).toHaveLength(0);
  });

  test("an empty agent refuses the whole payload through the refusal channel, before any write", () => {
    expect(() =>
      withDeviceId("", () =>
        appendStatedClaims(
          vault,
          {
            ...PAYLOAD,
            agent: "   ",
            claims: [claim(), claim({ object: "Meta" })],
          },
          { resolveDeviceId },
        ),
      ),
    ).toThrow(StatedClaimsRefusal);
    expect(readClaimEvents(vault).events).toHaveLength(0);
  });

  test("an unanchored subject is reported back and never written", () => {
    const outcome = withDeviceId("", () =>
      appendStatedClaims(
        vault,
        {
          ...PAYLOAD,
          claims: [claim({ subject: "Bob Stone" })],
        },
        { resolveDeviceId },
      ),
    );
    expect(outcome.committed).toEqual([]);
    expect(outcome.ungrounded).toHaveLength(1);
    expect(outcome.ungrounded[0]!.reasons).toEqual(["subject_unanchored"]);
    expect(readClaimEvents(vault).events).toHaveLength(0);
  });

  test("an unanchored object is reported back with its own reason", () => {
    const outcome = withDeviceId("", () =>
      appendStatedClaims(
        vault,
        {
          ...PAYLOAD,
          claims: [claim({ object: "Apple" })],
        },
        { resolveDeviceId },
      ),
    );
    expect(outcome.committed).toEqual([]);
    expect(outcome.ungrounded[0]!.reasons).toEqual(["object_unanchored"]);
  });

  test("verdicts are per claim: a grounded claim commits beside reported-back ones", () => {
    const outcome = withDeviceId("", () =>
      appendStatedClaims(
        vault,
        {
          ...PAYLOAD,
          claims: [claim(), claim({ subject: "Bob Stone" }), claim({ object: "Apple" })],
        },
        { resolveDeviceId },
      ),
    );
    expect(outcome.committed).toHaveLength(1);
    expect(outcome.committed[0]!.event.value).toBe("Google");
    expect(outcome.ungrounded).toHaveLength(2);
    expect(outcome.ungrounded.map((u) => u.reasons).toSorted()).toEqual([
      ["object_unanchored"],
      ["subject_unanchored"],
    ]);
    expect(readClaimEvents(vault).events).toHaveLength(1);
  });

  test("both anchors missing report both reasons", () => {
    const outcome = withDeviceId("", () =>
      appendStatedClaims(
        vault,
        {
          ...PAYLOAD,
          claims: [claim({ subject: "Bob Stone", object: "Apple" })],
        },
        { resolveDeviceId },
      ),
    );
    expect(outcome.ungrounded[0]!.reasons).toEqual(["subject_unanchored", "object_unanchored"]);
  });

  test("a form shorter than the quality gate never anchors a subject", () => {
    const outcome = withDeviceId("", () =>
      appendStatedClaims(
        vault,
        {
          ...PAYLOAD,
          claims: [claim({ subject: "Al" })],
        },
        { resolveDeviceId },
      ),
    );
    // "Al" occurs inside "Alice" but the minimum-length gate excludes it.
    expect(outcome.committed).toEqual([]);
    expect(outcome.ungrounded[0]!.reasons).toEqual(["subject_unanchored"]);
  });

  test("registry aliases extend the anchoring forms of a named entity", () => {
    const outcome = withDeviceId("", () =>
      appendStatedClaims(
        vault,
        {
          ...PAYLOAD,
          text: "Alice joined Google in June after leaving Meta.",
          claims: [claim()],
        },
        { resolveDeviceId, entities: [ALICE] },
      ),
    );
    // The text says "Alice", not "Alice Mason": the alias anchors.
    expect(outcome.ungrounded).toEqual([]);
    expect(outcome.committed).toHaveLength(1);
    expect(outcome.committed[0]!.event.entity).toBe("alice mason");
  });

  test("a claim whose text spells the entity with different separators still anchors", () => {
    const outcome = withDeviceId("", () =>
      appendStatedClaims(
        vault,
        {
          ...PAYLOAD,
          text: "atlas-prime joined Google in June after leaving Meta.",
          claims: [claim({ subject: "Atlas Prime", object: "Google" })],
        },
        { resolveDeviceId, entities: [ATLAS_PRIME] },
      ),
    );
    // The text hyphenates the name the claim states spaced: separator
    // runs are interchangeable at match time, so the folded verdict
    // resolves one token sequence either way and the claim commits
    // under the canonical spelling.
    expect(outcome.ungrounded).toEqual([]);
    expect(outcome.committed).toHaveLength(1);
    expect(outcome.committed[0]!.event.entity).toBe("atlas prime");
  });

  test("a mid-word occurrence never anchors: Canada does not anchor Ada", () => {
    const outcome = withDeviceId("", () =>
      appendStatedClaims(
        vault,
        {
          ...PAYLOAD,
          text: "The Canada rollout touched Google in June.",
          claims: [claim({ subject: "Ada", object: "Google" })],
        },
        { resolveDeviceId },
      ),
    );
    // "Canada" contains "ada" as a substring, but every occurrence must
    // sit at a word boundary, so the mid-word hit never anchors the
    // subject while the object still does.
    expect(outcome.committed).toEqual([]);
    expect(outcome.ungrounded[0]!.reasons).toEqual(["subject_unanchored"]);
  });

  test("an inflected subject anchors: the boundary rule binds the leading side only", () => {
    // H1 (PR 268 review): a language that attaches case endings with no
    // space glues an ending onto a name (its genitive, say) - the two-sided
    // rule refused the hit and reported the claim subject_unanchored. An
    // English plural glues its ending on the same way. Only the character
    // before the hit must be a token edge.
    const outcome = withDeviceId("", () =>
      appendStatedClaims(
        vault,
        {
          ...PAYLOAD,
          text: "Both Atlases shipped on time and Google approved the budget.",
          claims: [claim({ subject: "Atlas", object: "Google" })],
        },
        { resolveDeviceId },
      ),
    );
    expect(outcome.ungrounded).toEqual([]);
    expect(outcome.committed).toHaveLength(1);
    expect(outcome.committed[0]!.event.entity).toBe("atlas");
  });

  test("a claim with an empty subject reports missing_subject", () => {
    const outcome = withDeviceId("", () =>
      appendStatedClaims(
        vault,
        { ...PAYLOAD, claims: [claim({ subject: "  " })] },
        { resolveDeviceId },
      ),
    );
    expect(outcome.committed).toEqual([]);
    expect(outcome.ungrounded[0]!.reasons).toEqual(["missing_subject"]);
  });

  test("a claim with an empty object reports missing_object", () => {
    const outcome = withDeviceId("", () =>
      appendStatedClaims(
        vault,
        { ...PAYLOAD, claims: [claim({ object: "" })] },
        { resolveDeviceId },
      ),
    );
    expect(outcome.committed).toEqual([]);
    expect(outcome.ungrounded[0]!.reasons).toEqual(["missing_object"]);
  });

  test("an empty claims payload writes nothing and reports nothing", () => {
    const outcome = withDeviceId("", () =>
      appendStatedClaims(vault, { ...PAYLOAD, claims: [] }, { resolveDeviceId }),
    );
    expect(outcome.committed).toEqual([]);
    expect(outcome.ungrounded).toEqual([]);
    expect(readClaimEvents(vault).events).toHaveLength(0);
  });
});

describe("payload sampleId (answer-trust, task B2)", () => {
  test("a present sampleId is trimmed and threads onto every committed event", () => {
    const outcome = withDeviceId("", () =>
      appendStatedClaims(
        vault,
        {
          ...PAYLOAD,
          sampleId: "  rcpt-2026-0601-abcd  ",
          claims: [claim()],
        },
        { resolveDeviceId },
      ),
    );
    expect(outcome.committed).toHaveLength(1);
    expect(outcome.committed[0]!.event.sample_id).toBe("rcpt-2026-0601-abcd");
    const events = readClaimEvents(vault).events;
    expect(events[0]!.sample_id).toBe("rcpt-2026-0601-abcd");
  });

  test("a multi-claim payload threads the same sampleId onto each commit", () => {
    const outcome = withDeviceId("", () =>
      appendStatedClaims(
        vault,
        {
          ...PAYLOAD,
          sampleId: "rcpt-1",
          claims: [claim(), claim({ subject: "Bob Stone", object: "Meta" })],
        },
        { resolveDeviceId },
      ),
    );
    // The text anchors Alice Mason and Meta but not Bob Stone, so the
    // second claim reports back and only the first commits.
    expect(outcome.committed).toHaveLength(1);
    expect(outcome.committed[0]!.event.sample_id).toBe("rcpt-1");
  });

  test("an empty or whitespace-only sampleId refuses the whole payload, before any write", () => {
    // Named refusal, never coerced: a blank id is not an absent one.
    expect(() =>
      withDeviceId("", () =>
        appendStatedClaims(
          vault,
          { ...PAYLOAD, sampleId: "", claims: [claim()] },
          { resolveDeviceId },
        ),
      ),
    ).toThrow(StatedClaimsRefusal);
    expect(() =>
      withDeviceId("", () =>
        appendStatedClaims(
          vault,
          { ...PAYLOAD, sampleId: "   ", claims: [claim()] },
          { resolveDeviceId },
        ),
      ),
    ).toThrow(/sample_id/);
    expect(readClaimEvents(vault).events).toHaveLength(0);
  });

  test("a sampleId over the 256-character cap refuses the whole payload, naming the limit", () => {
    // L2.1 regression: the same shape check the store append applies,
    // fired HERE so an unacceptable id refuses before the first write
    // instead of surfacing mid-loop.
    expect(() =>
      withDeviceId("", () =>
        appendStatedClaims(
          vault,
          { ...PAYLOAD, sampleId: "r".repeat(300), claims: [claim()] },
          { resolveDeviceId },
        ),
      ),
    ).toThrow(/sample_id must be a non-empty string of at most 256 characters/);
    // Exactly at the cap threads.
    const atCap = withDeviceId("", () =>
      appendStatedClaims(
        vault,
        { ...PAYLOAD, sampleId: "r".repeat(256), claims: [claim()] },
        { resolveDeviceId },
      ),
    );
    expect(atCap.committed[0]!.event.sample_id).toHaveLength(256);
  });

  test("a sampleId carrying a control character refuses the whole payload", () => {
    expect(() =>
      withDeviceId("", () =>
        appendStatedClaims(
          vault,
          { ...PAYLOAD, sampleId: "rcpt\u0000-1", claims: [claim()] },
          { resolveDeviceId },
        ),
      ),
    ).toThrow(/without control characters/);
    expect(readClaimEvents(vault).events).toHaveLength(0);
  });

  test("an absent sampleId leaves the committed events byte-identical to today", () => {
    const outcome = withDeviceId("", () =>
      appendStatedClaims(vault, { ...PAYLOAD, claims: [claim()] }, { resolveDeviceId }),
    );
    expect(outcome.committed).toHaveLength(1);
    expect("sample_id" in outcome.committed[0]!.event).toBe(false);
    const line = readFileSync(join(vault, "Brain", "truth", "claims.jsonl"), "utf8");
    expect(line).not.toContain("sample_id");
  });
});
