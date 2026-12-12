/**
 * The merge of an edited page with the new render (`edit-merge.ts`): fixed
 * lines are the render's, merged by their keys, and a line the user added
 * among them is kept once, where the render places it.
 */
import { describe, expect, test } from "bun:test";

import { mergeEdit } from "../../../src/core/view/edit-merge.ts";
import { mergeLines } from "../../../src/core/view/line-diff.ts";

const HEADING = "## Topics this week";
const OLD = "- [Billing export](../topics/billing-export/billing-export.md)";
const NEW = "- [Billing export renamed](../topics/billing-export/billing-export.md)";
const NEXT = "- [Billing retries](../topics/billing-retries/billing-retries.md)";
const BASE = ["# Week", "", HEADING, "", OLD, NEXT];
const BASE_KEYS = ["h:title", null, "fixed:h:topics", null, "fixed:topic:a", "fixed:topic:b"];

describe("mergeEdit", () => {
  test("a line added right before a link the render changes: once, beside the new link", () => {
    const edited = ["# Week", "", HEADING, "", "- Call the printer.", OLD, NEXT];
    // The addition was recorded after the heading, where the render puts it.
    const rendered = ["# Week", "", HEADING, "- Call the printer.", "", NEW, NEXT];
    const keys = [
      "h:title",
      null,
      "fixed:h:topics",
      "add:r1",
      null,
      "fixed:topic:a",
      "fixed:topic:b",
    ];
    expect(mergeEdit(BASE, BASE_KEYS, edited, rendered, keys)).toEqual(rendered);
  });

  test("a link the render drops is gone, even beside a line the user added", () => {
    const edited = ["# Week", "", HEADING, "", "- Call the printer.", OLD, NEXT];
    const rendered = ["# Week", "", HEADING, "- Call the printer.", "", NEXT];
    const keys = ["h:title", null, "fixed:h:topics", "add:r1", null, "fixed:topic:b"];
    expect(mergeEdit(BASE, BASE_KEYS, edited, rendered, keys)).toEqual(rendered);
  });

  test("a link the user reworded is the render's", () => {
    const edited = ["# Week", "", HEADING, "", "- [mine](x.md)", NEXT];
    const rendered = ["# Week", "", HEADING, "", NEW, NEXT];
    const keys = ["h:title", null, "fixed:h:topics", null, "fixed:topic:a", "fixed:topic:b"];
    expect(mergeEdit(BASE, BASE_KEYS, edited, rendered, keys)).toEqual(rendered);
  });

  test("a page with no fixed line merges as before, the user winning a conflict", () => {
    const base = ["# t", "", "- a", "- b", "- c"];
    const keys = ["h:t", null, "n:a", "n:b", "n:c"];
    const edited = ["# t", "", "- mine", "- b", "- c", "- d"];
    const rendered = ["# t", "", "- A", "- b", "- c"];
    expect(mergeEdit(base, keys, edited, rendered, keys)).toEqual(
      mergeLines(base, edited, rendered),
    );
  });

  test("a line the user wrote twice on purpose is kept twice", () => {
    const base = ["# t", "", "- a", "- b"];
    const keys = ["h:t", null, "n:a", "n:b"];
    const edited = ["# t", "", "- a", "- todo", "- b", "- todo"];
    const rendered = ["# t", "", "- a", "- todo", "- b", "- todo"];
    const renderedKeys = ["h:t", null, "n:a", "add:1", "n:b", "add:2"];
    expect(mergeEdit(base, keys, edited, rendered, renderedKeys)).toEqual(rendered);
  });
});
