/**
 * Tests for `src/core/brain/notes/inline.ts` — the `@o2b` marker parser
 * shared by §9 (vault scan) and §16 (session-text scan).
 *
 * Three layers:
 *   1. `parseInlineMarker(line, lineNo)` — single-line `@o2b ...` syntax.
 *   2. `parseBlockMarker(body, fenceStartLine)` — YAML-like fenced
 *      block with info-string `o2b`.
 *   3. `discoverMarkers(content)` — file-level orchestrator that walks
 *      lines, tracks fence state, and ignores already-checked markers.
 */

import { describe, expect, test } from "bun:test";

import {
  discoverMarkersDetailed,
  discoverMarkers,
  isFeedbackMarker,
  parseBlockMarker,
  parseInlineMarker,
} from "../../src/core/brain/notes/inline.ts";

// ── Inline form ─────────────────────────────────────────────────────────────

describe("parseInlineMarker", () => {
  test("recognises positional kind + signal + key=value pairs", () => {
    const m = parseInlineMarker(
      `@o2b feedback negative topic=mocking principle="don't mock DB"`,
      1,
    );
    expect(m).not.toBeNull();
    if (m === null) return;
    expect(m.kind).toBe("feedback");
    expect(m.signal).toBe("negative");
    expect(m.topic).toBe("mocking");
    expect(m.principle).toBe("don't mock DB");
    expect(m.originLine).toBe(1);
    expect(m.shape).toBe("inline");
  });

  test("parses quoted strings with embedded escapes", () => {
    const m = parseInlineMarker(
      `@o2b feedback positive topic=t principle="line with \\"quotes\\" and \\\\backslash"`,
      5,
    );
    expect(m).not.toBeNull();
    if (m === null) return;
    expect(m.principle).toBe(`line with "quotes" and \\backslash`);
  });

  test("accepts unquoted single-word values", () => {
    const m = parseInlineMarker("@o2b feedback positive topic=foo principle=bar scope=writing", 1);
    expect(m).not.toBeNull();
    if (m === null) return;
    expect(m.topic).toBe("foo");
    expect(m.principle).toBe("bar");
    expect(m.scope).toBe("writing");
  });

  test("returns null when 'kind' is unknown", () => {
    expect(parseInlineMarker(`@o2b foo bar topic=t principle=p`, 1)).toBeNull();
  });

  test("returns null when '@o2b' is in the middle of a line", () => {
    expect(parseInlineMarker(`This is @o2b feedback positive topic=t principle=p`, 1)).toBeNull();
  });

  test("returns null when required field is missing", () => {
    // No `principle`.
    expect(parseInlineMarker(`@o2b feedback positive topic=t`, 1)).toBeNull();
    // No `signal`.
    expect(parseInlineMarker(`@o2b feedback topic=t principle=p`, 1)).toBeNull();
  });

  test("returns null when signal value is not in the enum", () => {
    expect(parseInlineMarker(`@o2b feedback maybe topic=t principle=p`, 1)).toBeNull();
  });

  test("accepts leading whitespace before '@o2b'", () => {
    const m = parseInlineMarker(`   @o2b feedback negative topic=t principle=p`, 1);
    expect(m).not.toBeNull();
  });

  test("captures optional agent / note / source", () => {
    const m = parseInlineMarker(
      `@o2b feedback negative topic=t principle=p agent=claude source=[[Daily/2026-05-14]]`,
      1,
    );
    expect(m).not.toBeNull();
    if (m === null) return;
    expect(m.agent).toBe("claude");
    expect(m.source).toEqual(["[[Daily/2026-05-14]]"]);
  });
});

// ── Block form ──────────────────────────────────────────────────────────────

describe("parseBlockMarker", () => {
  test("parses a multi-line YAML body", () => {
    const body = [
      "kind: feedback",
      "signal: negative",
      "topic: t",
      "principle: long principle text",
      "scope: testing",
    ].join("\n");
    const m = parseBlockMarker(body, 5);
    expect(m).not.toBeNull();
    if (m === null) return;
    expect(m.kind).toBe("feedback");
    expect(m.signal).toBe("negative");
    expect(m.principle).toBe("long principle text");
    expect(m.scope).toBe("testing");
    expect(m.shape).toBe("block");
    expect(m.originLine).toBe(5);
  });

  test("returns null on unknown kind", () => {
    const body = ["kind: lol", "signal: negative", "topic: t", "principle: p"].join("\n");
    expect(parseBlockMarker(body, 1)).toBeNull();
  });

  test("returns null when required field is missing", () => {
    const body = ["kind: feedback", "signal: negative", "topic: t"].join("\n");
    expect(parseBlockMarker(body, 1)).toBeNull();
  });

  test("ignores comments and blank lines", () => {
    const body = [
      "# leading comment",
      "kind: feedback",
      "",
      "signal: positive",
      "topic: t",
      "principle: p",
    ].join("\n");
    const m = parseBlockMarker(body, 1);
    expect(m).not.toBeNull();
  });
});

// ── File-level discovery ────────────────────────────────────────────────────

describe("discoverMarkers", () => {
  test("finds inline markers", () => {
    const text = ["Some note text", "@o2b feedback negative topic=t principle=p", "More text"].join(
      "\n",
    );
    const markers = discoverMarkers(text);
    expect(markers.length).toBe(1);
    expect(markers[0]!.shape).toBe("inline");
    expect(markers[0]!.originLine).toBe(2);
  });

  test("finds fenced 'o2b' blocks", () => {
    const text = [
      "Before",
      "```o2b",
      "kind: feedback",
      "signal: positive",
      "topic: t",
      "principle: p",
      "```",
      "After",
    ].join("\n");
    const markers = discoverMarkers(text);
    expect(markers.length).toBe(1);
    expect(markers[0]!.shape).toBe("block");
    expect(markers[0]!.originLine).toBe(2); // line with ```o2b
  });

  test("ignores '@o2b' inside non-o2b fences (code samples in docs)", () => {
    const text = ["```python", "@o2b feedback negative topic=t principle=p", "```"].join("\n");
    expect(discoverMarkers(text).length).toBe(0);
  });

  test("ignores already-checked inline markers (@o2b✓)", () => {
    const text = "@o2b✓ [[sig-foo]] feedback negative topic=t principle=p";
    expect(discoverMarkers(text).length).toBe(0);
  });

  test("ignores already-checked fenced blocks (o2b-checked)", () => {
    const text = [
      "```o2b-checked",
      "<!-- @o2b✓ [[sig-x]] -->",
      "kind: feedback",
      "signal: positive",
      "topic: t",
      "principle: p",
      "```",
    ].join("\n");
    expect(discoverMarkers(text).length).toBe(0);
  });

  test("finds multiple markers in document order", () => {
    const text = [
      "@o2b feedback negative topic=a principle=p1",
      "...",
      "@o2b feedback positive topic=b principle=p2",
      "...",
      "```o2b",
      "kind: feedback",
      "signal: negative",
      "topic: c",
      "principle: p3",
      "```",
    ].join("\n");
    const markers = discoverMarkers(text);
    expect(markers.length).toBe(3);
    expect(markers.map((m) => m.topic)).toEqual(["a", "b", "c"]);
  });

  test("preserves verbatim originText for inline markers", () => {
    const text = `@o2b feedback negative topic=t principle="don't mock"`;
    const markers = discoverMarkers(text);
    expect(markers.length).toBe(1);
    expect(markers[0]!.originText).toBe(text);
  });

  test("reports malformed marker attempts separately from prose", () => {
    const text = [
      "@o2b is great prose, not a marker",
      "@o2b feedback negative topic=t",
      "```o2b",
      "kind: feedback",
      "signal: positive",
      "topic: t",
      "```",
    ].join("\n");
    const result = discoverMarkersDetailed(text);
    expect(result.markers.length).toBe(0);
    expect(result.malformed).toBe(2);
  });
});

// ── Loop kind (inline) ───────────────────────────────────────────────────────

describe("parseInlineMarker loop", () => {
  test("opens a loop from free text with no id", () => {
    const m = parseInlineMarker(`@o2b loop follow up on the vendor contract`, 3);
    expect(m).not.toBeNull();
    if (m === null) return;
    expect(m.kind).toBe("loop");
    expect(m.loop).toBe("open");
    expect(m.text).toBe("follow up on the vendor contract");
    expect(m.id).toBeUndefined();
    expect(m.shape).toBe("inline");
    expect(m.originLine).toBe(3);
  });

  test("opens a loop and captures an explicit id= pair", () => {
    const m = parseInlineMarker(`@o2b loop review pricing id=pricing-q3`, 1);
    expect(m).not.toBeNull();
    if (m === null) return;
    expect(m.loop).toBe("open");
    expect(m.text).toBe("review pricing");
    expect(m.id).toBe("pricing-q3");
  });

  test("captures a quoted id= value", () => {
    const m = parseInlineMarker(`@o2b loop ship it id="q3 launch"`, 1);
    expect(m).not.toBeNull();
    if (m === null) return;
    expect(m.text).toBe("ship it");
    expect(m.id).toBe("q3 launch");
  });

  test("'@o2b loop close the deal' opens a loop titled 'close the deal'", () => {
    const m = parseInlineMarker(`@o2b loop close the deal`, 1);
    expect(m).not.toBeNull();
    if (m === null) return;
    expect(m.loop).toBe("open");
    expect(m.text).toBe("close the deal");
    expect(m.id).toBeUndefined();
  });

  test("'close' + id= + nothing else parses as a close token", () => {
    const m = parseInlineMarker(`@o2b loop close id=pricing-q3`, 1);
    expect(m).not.toBeNull();
    if (m === null) return;
    expect(m.kind).toBe("loop");
    expect(m.loop).toBe("close");
    expect(m.id).toBe("pricing-q3");
    expect(m.text).toBeUndefined();
  });

  test("'close' + id= + extra free text rejects (ambiguous)", () => {
    expect(parseInlineMarker(`@o2b loop close id=pricing-q3 and celebrate`, 1)).toBeNull();
  });

  test("empty loop text rejects", () => {
    expect(parseInlineMarker(`@o2b loop`, 1)).toBeNull();
    expect(parseInlineMarker(`@o2b loop id=only`, 1)).toBeNull();
  });

  test("a present-but-empty id rejects for both close and open forms", () => {
    // A close token cannot reference an empty id, and an open loop must not
    // be named after one - both are parse-level rejects, not usable markers.
    expect(parseInlineMarker(`@o2b loop close id=""`, 1)).toBeNull();
    expect(parseInlineMarker(`@o2b loop review pricing id=""`, 1)).toBeNull();
  });
});

// ── Loop kind (block) ────────────────────────────────────────────────────────

describe("parseBlockMarker loop", () => {
  test("opens a loop from a text field with optional id", () => {
    const body = ["kind: loop", "text: follow up on vendor", "id: vendor"].join("\n");
    const m = parseBlockMarker(body, 4);
    expect(m).not.toBeNull();
    if (m === null) return;
    expect(m.kind).toBe("loop");
    expect(m.loop).toBe("open");
    expect(m.text).toBe("follow up on vendor");
    expect(m.id).toBe("vendor");
    expect(m.shape).toBe("block");
  });

  test("close form from text 'close' + id", () => {
    const body = ["kind: loop", "text: close", "id: vendor"].join("\n");
    const m = parseBlockMarker(body, 1);
    expect(m).not.toBeNull();
    if (m === null) return;
    expect(m.loop).toBe("close");
    expect(m.id).toBe("vendor");
  });

  test("'text: close the deal' opens a loop (only exact close form closes)", () => {
    const body = ["kind: loop", "text: close the deal"].join("\n");
    const m = parseBlockMarker(body, 1);
    expect(m).not.toBeNull();
    if (m === null) return;
    expect(m.loop).toBe("open");
    expect(m.text).toBe("close the deal");
  });

  test("missing text field rejects", () => {
    expect(parseBlockMarker(["kind: loop", "id: x"].join("\n"), 1)).toBeNull();
  });

  test("a present-but-empty id field rejects instead of opening a loop named 'close'", () => {
    // Regression: `text: close` with an empty `id:` used to be treated as a
    // zero-id open loop named "close"; it must reject (empty id is unusable).
    expect(parseBlockMarker(["kind: loop", "text: close", "id: "].join("\n"), 1)).toBeNull();
    expect(parseBlockMarker(["kind: loop", "text: follow up", 'id: ""'].join("\n"), 1)).toBeNull();
  });

  test("a duplicate id field is ambiguous and rejects", () => {
    // Two id lines evade a single-field id count; track occurrences so the
    // ambiguous marker rejects rather than last-wins.
    const body = ["kind: loop", "text: ship it", "id: a", "id: b"].join("\n");
    expect(parseBlockMarker(body, 1)).toBeNull();
  });
});

// ── Set kind (inline) ────────────────────────────────────────────────────────

describe("parseInlineMarker set", () => {
  test("parses note / field / value", () => {
    const m = parseInlineMarker(`@o2b set note=Roadmap field=completion value=65`, 2);
    expect(m).not.toBeNull();
    if (m === null) return;
    expect(m.kind).toBe("set");
    expect(m.note).toBe("Roadmap");
    expect(m.field).toBe("completion");
    expect(m.value).toBe("65");
    expect(m.shape).toBe("inline");
    expect(m.originLine).toBe(2);
  });

  test("accepts a quoted wikilink target and quoted value", () => {
    const m = parseInlineMarker(`@o2b set note="[[Q3 Plan]]" field=status value="in review"`, 1);
    expect(m).not.toBeNull();
    if (m === null) return;
    expect(m.note).toBe("[[Q3 Plan]]");
    expect(m.field).toBe("status");
    expect(m.value).toBe("in review");
  });

  test("rejects when a required field is missing", () => {
    expect(parseInlineMarker(`@o2b set note=Roadmap field=completion`, 1)).toBeNull();
    expect(parseInlineMarker(`@o2b set field=completion value=65`, 1)).toBeNull();
    expect(parseInlineMarker(`@o2b set note=Roadmap value=65`, 1)).toBeNull();
  });
});

// ── Set kind (block) ─────────────────────────────────────────────────────────

describe("parseBlockMarker set", () => {
  test("parses note / field / value", () => {
    const body = ["kind: set", "note: Roadmap", "field: completion", "value: 65"].join("\n");
    const m = parseBlockMarker(body, 1);
    expect(m).not.toBeNull();
    if (m === null) return;
    expect(m.kind).toBe("set");
    expect(m.note).toBe("Roadmap");
    expect(m.field).toBe("completion");
    expect(m.value).toBe("65");
  });

  test("rejects when a required field is missing", () => {
    const body = ["kind: set", "note: Roadmap", "field: completion"].join("\n");
    expect(parseBlockMarker(body, 1)).toBeNull();
  });

  test("rejects a duplicate structural key rather than silently last-winning", () => {
    // A repeated note / field / value is ambiguous and could mutate the wrong
    // note; fail closed instead of picking the last assignment.
    const dupNote = [
      "kind: set",
      "note: Roadmap",
      "note: Other",
      "field: completion",
      "value: 65",
    ].join("\n");
    expect(parseBlockMarker(dupNote, 1)).toBeNull();

    const dupValue = [
      "kind: set",
      "note: Roadmap",
      "field: completion",
      "value: 65",
      "value: 90",
    ].join("\n");
    expect(parseBlockMarker(dupValue, 1)).toBeNull();
  });
});

// ── Widened-grammar discovery + kind guard ───────────────────────────────────

describe("discoverMarkers widened kinds", () => {
  test("discovers loop and set markers among prose without flagging them malformed", () => {
    const text = [
      "@o2b feedback negative topic=t principle=p",
      "@o2b loop follow up on vendor id=vendor",
      "@o2b set note=Roadmap field=completion value=65",
    ].join("\n");
    const result = discoverMarkersDetailed(text);
    expect(result.malformed).toBe(0);
    expect(result.markers.map((m) => m.kind)).toEqual(["feedback", "loop", "set"]);
  });

  test("a malformed loop attempt is counted (kind is known)", () => {
    const result = discoverMarkersDetailed("@o2b loop");
    expect(result.markers.length).toBe(0);
    expect(result.malformed).toBe(1);
  });

  test("loop / set markers inside a non-o2b fence are ignored", () => {
    const text = [
      "```python",
      "@o2b loop do a thing",
      "@o2b set note=n field=f value=v",
      "```",
    ].join("\n");
    expect(discoverMarkers(text).length).toBe(0);
  });

  test("isFeedbackMarker narrows discovered markers to the feedback kind", () => {
    const text = [
      "@o2b feedback negative topic=t principle=p",
      "@o2b loop follow up",
      "@o2b set note=n field=f value=v",
    ].join("\n");
    const feedback = discoverMarkers(text).filter(isFeedbackMarker);
    expect(feedback.length).toBe(1);
    expect(feedback[0]!.kind).toBe("feedback");
    expect(feedback[0]!.topic).toBe("t");
  });
});

// ── Repeated single-valued fields, required and optional ────────────────────

describe("a repeated single-valued field is ambiguous whether or not it is required", () => {
  test("block form: a repeated optional `scope` refuses the marker and names it", () => {
    const body = [
      "kind: feedback",
      "signal: positive",
      "topic: t",
      "principle: p",
      "scope: coding",
      "scope: writing",
    ].join("\n");
    expect(parseBlockMarker(body, 1)).toBeNull();

    const result = discoverMarkersDetailed(["```o2b", body, "```"].join("\n"));
    expect(result.markers.length).toBe(0);
    expect(result.malformed).toBe(1);
    expect(result.issues.length).toBe(1);
    expect(result.issues[0]!.duplicateFields).toEqual(["scope"]);
    expect(result.issues[0]!.message).toContain("scope");
  });

  test("inline form: a repeated optional `scope` refuses the marker and names it", () => {
    expect(
      parseInlineMarker(`@o2b feedback positive topic=t principle=p scope=coding scope=writing`, 3),
    ).toBeNull();

    const result = discoverMarkersDetailed(
      `@o2b feedback positive topic=t principle=p scope=coding scope=writing\n`,
    );
    expect(result.markers.length).toBe(0);
    expect(result.malformed).toBe(1);
    expect(result.issues.length).toBe(1);
    expect(result.issues[0]!.duplicateFields).toEqual(["scope"]);
  });

  test("a repeatable optional field is still collected, not refused", () => {
    const m = parseInlineMarker(
      `@o2b feedback positive topic=t principle=p source=[[A]] source=[[B]]`,
      1,
    );
    expect(m).not.toBeNull();
    expect(m!.source).toEqual(["[[A]]", "[[B]]"]);
  });

  test("a single optional value is unaffected in both shapes", () => {
    const inline = parseInlineMarker(`@o2b feedback positive topic=t principle=p scope=coding`, 1);
    expect(inline!.scope).toBe("coding");
    const block = parseBlockMarker(
      ["kind: feedback", "signal: positive", "topic: t", "principle: p", "scope: coding"].join(
        "\n",
      ),
      1,
    );
    expect(block!.scope).toBe("coding");
  });
});
