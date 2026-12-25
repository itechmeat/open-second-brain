/**
 * The six promises of the claims contract page, exercised through the
 * door of `core/claims` only. This file holds promises 1 to 3 (the truth
 * fold, validity at an instant and identity normalization); the write-side
 * promises 4 to 6 are in `claims-promises-writes.test.ts`, split to keep
 * each file below 700 lines. Property tests use a fixed seed and generators
 * over Unicode properties through `tests/helpers/unicode-samples.ts`.
 */
import { describe, expect, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import * as fc from "fast-check";

import { openClaims } from "../../src/core/claims/index.ts";
import type { ClaimEvent, ClaimGraph } from "../../src/core/claims/index.ts";
import { isValidAt } from "../../src/core/paths/index.ts";
import { processDirsEnv } from "../../src/core/runtime/platform-dirs.ts";
import { tempDirs } from "../helpers/temp-dir.ts";
import {
  casedLettersOutsideLatin,
  codePointsMatching,
  composedLetterOutsideLatin,
  letterWithLastingMark,
} from "../helpers/unicode-samples.ts";

const {
  EntityMergeError,
  computeTruthStateWithConflicts,
  currentTruth,
  entityLexicalAliasCandidates,
  listEntities,
  normalizeEntityName,
  planEntityMerge,
  setEntitiesApart,
  truthAt,
  upsertEntity,
} = await openClaims().groups(
  "claimGraph",
  "entities",
  "entityLexicon",
  "entityMerge",
  "entityNames",
  "entityPairs",
  "truth",
);

const mkTemp = tempDirs();
const SEED = 20261220;

function configText(extra: ReadonlyArray<string> = []): string {
  return (
    [
      "schema_version: 1",
      "schema:",
      "  preference_types: [research]",
      "  page_types: [paper]",
      "  attributes:",
      "    - paper.status=reading status, e.g. queued or finished",
      "  labels:",
      "    - priority=low",
      "    - priority=high",
      "    - sensitivity=public",
      "    - sensitivity=private",
      ...extra,
    ].join("\n") + "\n"
  );
}

function vaultWithSchema(
  prefix: string,
  opts: { readonly extraConfig?: ReadonlyArray<string>; readonly note?: string } = {},
): string {
  const root = mkTemp(prefix);
  const vault = join(root, "vault");
  mkdirSync(join(vault, "Brain", "entities"), { recursive: true });
  mkdirSync(join(vault, "Notes"), { recursive: true });
  writeFileSync(join(vault, "Brain", "_brain.yaml"), configText(opts.extraConfig), "utf8");
  writeFileSync(
    join(vault, "Notes", "rollout.md"),
    opts.note ?? "---\ntitle: Rollout\ntype: paper\n---\n\n# Rollout\n\nCanary first.\n",
    "utf8",
  );
  return vault;
}

function ev(ts: string, value: string, extra: Partial<ClaimEvent> = {}): ClaimEvent {
  return {
    v: 1,
    ts,
    agent: "agent-a",
    entity: "widget",
    aspect: "colour",
    value,
    valueKind: "text",
    source: "Brain/inbox/a.md",
    ...extra,
  };
}

describe("promise 1: the truth of a slot depends only on its events", () => {
  const VALUE_FORMS = ["red", "Red", "red ", "blue", "Blue", "green", " green "] as const;
  const specArb = fc.array(
    fc.record({
      value: fc.constantFrom(...VALUE_FORMS),
      agent: fc.constantFrom("agent-a", "agent-b"),
      source: fc.constantFrom("Brain/inbox/a.md", "Brain/inbox/b.md", "Brain/inbox/shared.md"),
      dayGap: fc.integer({ min: 0, max: 4 }),
    }),
    { minLength: 2, maxLength: 5 },
  );
  const caseArb = fc.record({
    mode: fc.constantFrom("plain", "conflict", "succession", "repeat"),
    specs: specArb,
  });

  function eventsFor(
    mode: "plain" | "conflict" | "succession" | "repeat",
    specs: ReadonlyArray<{ value: string; agent: string; source: string; dayGap: number }>,
  ): ClaimEvent[] {
    const base = Date.UTC(2026, 0, 1);
    const timeAt = (i: number): string => {
      const days = specs.slice(0, i + 1).reduce((sum, s) => sum + s.dayGap, 0);
      return new Date(base + (days * 86400 + i) * 1000).toISOString().replace(".000Z", "Z");
    };
    if (mode === "conflict") {
      return [
        ev(timeAt(0), "red", { agent: "agent-a", source: "Brain/inbox/a.md" }),
        ev(timeAt(1), "blue", { agent: "agent-b", source: "Brain/inbox/b.md" }),
      ];
    }
    if (mode === "succession") {
      return [
        ev(timeAt(0), "red", {
          agent: "agent-a",
          source: "Brain/inbox/a.md",
          validFrom: "2025-01-01",
          validUntil: "2025-12-31",
        }),
        ev(timeAt(1), "blue", {
          agent: "agent-b",
          source: "Brain/inbox/b.md",
          validFrom: "2026-01-01",
        }),
      ];
    }
    if (mode === "repeat") {
      return [
        ev(timeAt(0), "Red  Car", { agent: "agent-a", source: "Brain/inbox/a.md" }),
        ev(timeAt(1), "red car", { agent: "agent-b", source: "Brain/inbox/b.md" }),
      ];
    }
    return specs.map((spec, i) =>
      ev(timeAt(i), spec.value, { agent: spec.agent, source: spec.source }),
    );
  }

  test("permutations of events that do not tie on the order key give equal states, thresholds met", async () => {
    let versions = 0;
    let contested = 0;
    let successions = 0;
    await fc.assert(
      fc.property(caseArb, (item) => {
        const events = eventsFor(item.mode, item.specs);
        const orders = [
          events,
          [...events].reverse(),
          [...events.slice(1), events[0]!],
          [...events].toSorted((a, b) => (a.ts < b.ts ? 1 : a.ts > b.ts ? -1 : 0)),
        ];
        const states = orders.map((order) => computeTruthStateWithConflicts(order));
        const first = states[0]!;
        for (const other of states.slice(1)) expect(other).toEqual(first);
        if (first.slots.some((slot) => slot.history.length + 1 >= 2)) versions += 1;
        if (first.slots.some((slot) => slot.contested) || first.conflicts.length > 0)
          contested += 1;
        if ((first.successions?.length ?? 0) > 0) successions += 1;
      }),
      { seed: SEED, numRuns: 200 },
    );
    expect(versions).toBeGreaterThanOrEqual(20);
    expect(contested).toBeGreaterThanOrEqual(20);
    expect(successions).toBeGreaterThanOrEqual(20);
  });

  test("consecutive assertions of one value differing in case or spacing form one version", () => {
    const state = computeTruthStateWithConflicts([
      ev("2026-01-01T00:00:01Z", "Red  Car"),
      ev("2026-01-02T00:00:02Z", "red car"),
    ]);
    expect(state.slots).toHaveLength(1);
    expect(state.slots[0]!.current.value).toBe("Red  Car");
    expect(state.slots[0]!.current.assertCount).toBe(2);
    expect(state.slots[0]!.history).toHaveLength(0);
  });

  test("fixed example records today's tie behaviour in both input orders", () => {
    const tied = (
      valueKind: "text" | "quantity",
      quantity?: { value: number; unit: string | null; action: string | null },
    ): ClaimEvent =>
      ev("2026-01-01T00:00:00Z", "5", {
        agent: "agent-a",
        source: "Brain/inbox/a.md",
        valueKind,
        ...(quantity !== undefined ? { quantity } : {}),
      });
    const forward = computeTruthStateWithConflicts([
      tied("quantity", { value: 1, unit: "usd", action: "spent" }),
      tied("text"),
    ]);
    const reverse = computeTruthStateWithConflicts([
      tied("text"),
      tied("quantity", { value: 1, unit: "usd", action: "spent" }),
    ]);
    expect(forward.slots[0]!.current.valueKind).toBe("quantity");
    expect(forward.slots[0]!.current.quantity).toEqual({
      value: 1,
      unit: "usd",
      action: "spent",
    });
    expect(reverse.slots[0]!.current.valueKind).toBe("text");
    expect(reverse.slots[0]!.current.quantity).toEqual({
      value: 1,
      unit: "usd",
      action: "spent",
    });
    expect(forward).not.toEqual(reverse);
  });
});

function claimNode(over: {
  id: string;
  valid_from: string | null;
  valid_until: string | null;
  superseded_by: string | null;
  tombstoned: boolean;
}): ClaimGraph["nodes"][number] {
  return {
    id: over.id,
    path: `Brain/preferences/${over.id}.md`,
    topic: "t",
    principle: "fact",
    valid_from: over.valid_from,
    valid_until: over.valid_until,
    superseded_by: over.superseded_by,
    contradicts: [],
    provenance: "stated",
    tombstoned: over.tombstoned,
  };
}

describe("promise 2: truth at an instant follows validity", () => {
  test("half-open validity bounds hold at an instant", () => {
    const window = { valid_from: "2026-01-01", valid_until: "2026-02-01" };
    expect(isValidAt(window, Date.parse("2025-12-31T23:59:59Z"))).toBe(false);
    expect(isValidAt(window, Date.parse("2026-01-01T00:00:00Z"))).toBe(true);
    expect(isValidAt(window, Date.parse("2026-01-31T23:59:59Z"))).toBe(true);
    expect(isValidAt(window, Date.parse("2026-02-01T00:00:00Z"))).toBe(false);
  });

  test("truthAt excludes tombstoned claims and currentTruth equals truthAt at now", () => {
    const graph: ClaimGraph = {
      version: 1,
      generated_at: "2026-01-01T00:00:00Z",
      node_count: 3,
      truncated: false,
      nodes: [
        claimNode({
          id: "pref-v1",
          valid_from: "2026-01-01T00:00:00Z",
          valid_until: "2026-06-01T00:00:00Z",
          superseded_by: "pref-v2",
          tombstoned: false,
        }),
        claimNode({
          id: "pref-v2",
          valid_from: "2026-06-01T00:00:00Z",
          valid_until: null,
          superseded_by: null,
          tombstoned: false,
        }),
        claimNode({
          id: "pref-dead",
          valid_from: null,
          valid_until: null,
          superseded_by: null,
          tombstoned: true,
        }),
      ],
    };
    expect(truthAt(graph, Date.parse("2026-03-01T00:00:00Z")).map((n) => n.id)).toEqual([
      "pref-v1",
    ]);
    expect(truthAt(graph, Date.parse("2026-06-01T00:00:00Z")).map((n) => n.id)).toEqual([
      "pref-v2",
    ]);
    expect(truthAt(graph, Date.parse("2026-07-01T00:00:00Z")).map((n) => n.id)).toEqual([
      "pref-v2",
    ]);
    expect(truthAt(graph, Date.parse("2026-07-01T00:00:00Z")).map((n) => n.id)).not.toContain(
      "pref-dead",
    );
    const now = new Date("2026-03-01T00:00:00Z");
    expect(currentTruth(graph, now)).toEqual(truthAt(graph, now.getTime()));
  });

  test("a windowed successor leaves the earlier claim as its own interval's truth", () => {
    const state = computeTruthStateWithConflicts([
      ev("2026-01-01T00:00:01Z", "red", {
        validFrom: "2026-01-01",
        validUntil: "2026-02-01",
      }),
      ev("2026-01-15T00:00:01Z", "blue", { validFrom: "2026-02-01" }),
    ]);
    expect(state.slots[0]!.current.value).toBe("blue");
    expect(state.successions).toHaveLength(1);
  });
});

describe("promise 3: one entity per identity", () => {
  test("two entities recorded as not the same are neither nominated nor merged until it is taken back", () => {
    const vault = vaultWithSchema("o2b-claims-promise-3-apart-");
    const now = new Date("2026-11-02T10:00:00Z");
    for (const name of ["Ada Lovelace", "Ada K. Lovelace"]) {
      upsertEntity(vault, {
        category: "people",
        name,
        agent: "tester",
        now,
        platformDirsEnv: processDirsEnv(),
      });
    }
    const apart = (undo: boolean) =>
      setEntitiesApart(vault, { a: "Ada Lovelace", b: "Ada K. Lovelace", undo, now });
    const nominated = () => entityLexicalAliasCandidates(vault, { threshold: 0.6 }).length;
    const plan = () =>
      planEntityMerge(
        vault,
        { keep: "Ada Lovelace", drop: "Ada K. Lovelace" },
        { bypassEntityGuard: true },
      );

    expect(nominated()).toBe(1);
    expect(apart(false).changed).toBe(true);
    expect(nominated()).toBe(0);
    expect(plan).toThrow(EntityMergeError);
    expect(apart(true).changed).toBe(true);
    expect(nominated()).toBe(1);
    expect(plan).not.toThrow();
  });

  const quoteSamples = [
    "'",
    "\u02BC",
    ...codePointsMatching(/\p{Pi}/u, 3),
    ...codePointsMatching(/\p{Pf}/u, 3),
  ];
  const spaceSamples = [" ", "\t", "\n", ...codePointsMatching(/\s/u, 2)];
  const markSamples = codePointsMatching(/\p{M}/u, 8, 0x300);
  const casedSamples = casedLettersOutsideLatin(3).flatMap((p) => [p.upper, p.lower]);
  const asciiSamples = ["a", "B", "c", "Z"];
  const pieceArb = fc.oneof(
    { weight: 2, arbitrary: fc.constantFrom(...asciiSamples) },
    { weight: 1, arbitrary: fc.constantFrom(...casedSamples) },
    { weight: 1, arbitrary: fc.constantFrom(...quoteSamples) },
    {
      weight: 1,
      arbitrary: fc
        .array(fc.constantFrom(...spaceSamples), { minLength: 2, maxLength: 3 })
        .map((parts) => parts.join("")),
    },
    { weight: 1, arbitrary: fc.constantFrom(...markSamples) },
  );
  const nameArb = fc.array(pieceArb, { minLength: 2, maxLength: 7 }).map((parts) => parts.join(""));

  test("normalisation is idempotent over names whose once-normalised form is in NFC, thresholds met", async () => {
    let kept = 0;
    let quotes = 0;
    let whitespace = 0;
    let marks = 0;
    await fc.assert(
      fc.property(nameArb, (name) => {
        const once = normalizeEntityName(name);
        fc.pre(once.normalize("NFC") === once);
        kept += 1;
        if (/[\p{Pi}\p{Pf}\u02BC]/u.test(name)) quotes += 1;
        if (/\s\s+/u.test(name)) whitespace += 1;
        if (/\p{M}/u.test(name)) marks += 1;
        expect(normalizeEntityName(once)).toBe(once);
      }),
      { seed: SEED, numRuns: 200 },
    );
    expect(kept).toBe(200);
    expect(quotes).toBeGreaterThanOrEqual(kept / 5);
    expect(whitespace).toBeGreaterThanOrEqual(kept / 5);
    expect(marks).toBeGreaterThanOrEqual(kept / 5);
  });

  test("fixed examples record today's non-idempotent outputs", () => {
    const first = String.fromCodePoint(0x0130, 0x0316);
    const second = String.fromCodePoint(0x0048, 0x0331);
    expect(normalizeEntityName(first)).toBe(String.fromCodePoint(0x0069, 0x0307, 0x0316));
    expect(normalizeEntityName(normalizeEntityName(first))).toBe(
      String.fromCodePoint(0x0069, 0x0316, 0x0307),
    );
    expect(normalizeEntityName(second)).toBe(String.fromCodePoint(0x0068, 0x0331));
    expect(normalizeEntityName(normalizeEntityName(second))).toBe(String.fromCodePoint(0x1e96));
  });

  test("names differing only in case, whitespace or quote variants resolve to one entity", () => {
    const vault = vaultWithSchema("o2b-claims-identity-");
    const now = new Date("2026-06-04T10:00:00Z");
    const first = upsertEntity(vault, {
      category: "people",
      name: "Alice Smith",
      agent: "tester",
      now,
      platformDirsEnv: processDirsEnv(),
    });
    const second = upsertEntity(vault, {
      category: "people",
      name: "  alice   smith ",
      agent: "tester",
      now,
      platformDirsEnv: processDirsEnv(),
    });
    expect(second.entity.id).toBe(first.entity.id);
    expect(second.created).toBe(false);
    expect(listEntities(vault, { category: "people" })).toHaveLength(1);
    const [quote] = codePointsMatching(/\p{Pi}/u, 1);
    writeFileSync(
      join(vault, "Notes", "quoted.md"),
      `---\ntitle: Quoted\ntype: paper\n---\n\n# Quoted\n\n${quote}text${quote}\n`,
      "utf8",
    );
    const a = upsertEntity(vault, {
      category: "people",
      name: `Taylor${quote as string}s`,
      agent: "tester",
      now,
      platformDirsEnv: processDirsEnv(),
    });
    const b = upsertEntity(vault, {
      category: "people",
      name: "taylor's",
      agent: "tester",
      now,
      platformDirsEnv: processDirsEnv(),
    });
    expect(b.entity.id).toBe(a.entity.id);
    expect(listEntities(vault, { category: "people" })).toHaveLength(2);
  });

  test("the quote variant and its ASCII spelling share one identity key", () => {
    const [quote] = codePointsMatching(/\p{Pi}/u, 1);
    expect(normalizeEntityName("  Alice   Smith ")).toBe("alice smith");
    expect(normalizeEntityName(`${quote}Alice${quote}`)).toBe("'alice'");
    const pair = composedLetterOutsideLatin(0);
    expect(normalizeEntityName(pair.composed)).toBe(pair.composed.toLowerCase().normalize("NFC"));
  });
});
