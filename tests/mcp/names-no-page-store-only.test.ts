/**
 * On a machine whose memory lives in the store a preference has a record and
 * no file, so a reference to it still names a page.
 */

import { expect, test } from "bun:test";

import { namesNoPage } from "../../src/mcp/brain/reach-readable.ts";
import { FIXTURE, withMemoryFixture } from "../core/brain/fixtures/memory-twins.ts";

test.each([
  ["its id", FIXTURE.confirmed],
  ["a link", `[[${FIXTURE.confirmed}|the rule]]`],
  ["its page", `Brain/preferences/${FIXTURE.confirmed}.md`],
])("a stored preference named by %s is not gone", (_how, ref) => {
  withMemoryFixture("switched", ({ vault }) => {
    expect(namesNoPage(vault, ref)).toBe(false);
    expect(namesNoPage(vault, ref.replace(FIXTURE.confirmed, "pref-never"))).toBe(true);
  });
});
