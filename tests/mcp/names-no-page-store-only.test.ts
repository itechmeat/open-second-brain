/**
 * On a machine whose memory lives in the store a preference has a record and
 * no file, so a reference to it still names a page.
 */

import { expect, test } from "bun:test";

import { memoryEntities } from "../../src/core/store/read/memory-ids.ts";
import { recordedRefShown } from "../../src/mcp/brain/reach-readable.ts";
import { FIXTURE, withMemoryFixture } from "../core/brain/fixtures/memory-twins.ts";

test.each([
  ["a preference by its id", (id: string) => id, "preference"],
  ["a preference by a link", (id: string) => `[[${id}|the rule]]`, "preference"],
  ["a preference by its page", (id: string) => `Brain/preferences/${id}.md`, "preference"],
  ["a signal by its id", (id: string) => id, "signal"],
  ["a signal by its page", (id: string) => `Brain/inbox/${id}.md`, "signal"],
])("a stored record: %s is not gone", (_how, spelled, kind) => {
  withMemoryFixture("switched", ({ vault }) => {
    const signals = [...memoryEntities({ vault })!.signals.keys()];
    const id =
      kind === "signal"
        ? signals.find((key) => key.startsWith(FIXTURE.activeSignals[0]!))!
        : FIXTURE.confirmed;
    // Neither the record this reader may not see nor one that is gone is shown.
    const slug = id.slice(id.indexOf("-") + 1);
    const refs = { visible: (name: unknown) => !String(name).includes(slug) };
    const shownAt = (belowLocal: boolean) =>
      recordedRefShown(vault, () => false, refs, { belowLocal, vaultless: false });
    expect(shownAt(true)(spelled(id))).toBe(false);
    expect(shownAt(true)(spelled(id.replace(slug, "never")))).toBe(false);
    // Local reach keeps a source whose record is gone, not one withheld from it.
    expect(shownAt(false)(spelled(id))).toBe(false);
    expect(shownAt(false)(spelled(id.replace(slug, "never")))).toBe(true);
  });
});
