/**
 * What the evidence of a rule links is judged when the nightly pass writes the
 * page of the rule: a link that leads to nothing, or to what cannot be read, is
 * answered too, and a private note stays off the page however it is named.
 */

import { afterEach, beforeEach, expect, test } from "bun:test";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { TRANSPORT_REACH } from "../../src/core/paths/index.ts";
import { CHMOD_CANNOT_DENY } from "../helpers/platform.ts";
import { notePage } from "../helpers/private-entry-pair.ts";
import {
  buildReachLogFixture,
  type ReachLogFixture,
  SHARED_SLUG,
} from "../helpers/reach-log-fixture.ts";
import { callTool } from "./remote-reader-fixture.ts";

const SAVED_CONFIG = process.env["OPEN_SECOND_BRAIN_CONFIG"];
let base: string;
let fixture: ReachLogFixture;

beforeEach(() => {
  base = mkdtempSync(join(tmpdir(), "o2b-evidence-links-"));
  fixture = buildReachLogFixture(base, false);
  for (const [rel, text] of Object.entries({
    "Notes/Meadow.md": notePage("Open."),
    "Notes/deep/Node.js.md": notePage("Private.", { reserved: true }),
    "locked/inner/a.md": notePage("Open."),
  })) {
    mkdirSync(dirname(join(fixture.vault, rel)), { recursive: true });
    writeFileSync(join(fixture.vault, rel), text, "utf8");
  }
});

afterEach(() => {
  rmSync(base, { recursive: true, force: true });
  if (SAVED_CONFIG === undefined) delete process.env["OPEN_SECOND_BRAIN_CONFIG"];
  else process.env["OPEN_SECOND_BRAIN_CONFIG"] = SAVED_CONFIG;
});

/** The page of the open rule after a pass over one use of it for each of `links`. */
async function pageAfterPass(links: ReadonlyArray<string>): Promise<string> {
  const { local } = TRANSPORT_REACH;
  for (const [index, artifact] of links.entries()) {
    const use = {
      pref_id: `pref-${SHARED_SLUG}`,
      artifact,
      result: "applied",
      agent: `u${index}q`,
    };
    expect(await callTool(fixture, local, "brain_apply_evidence", use)).toContain("logged_at");
  }
  expect(await callTool(fixture, local, "brain_dream", {})).toContain("run_id");
  return readFileSync(
    join(fixture.vault, "Brain", "preferences", `pref-${SHARED_SLUG}.md`),
    "utf8",
  );
}

test("a link that can lead to no file stops no pass", async () => {
  const image = `![shot](data:image/png;base64,${"iVBOR/w0KGgo".repeat(500)})`;
  const page = await pageAfterPass(["[[Notes/Meadow.md/Part]]", image, "[it](a%00/b.md)"]);
  expect(page).toContain("Notes/Meadow.md/Part");
});

test.skipIf(CHMOD_CANNOT_DENY)(
  "a link into a folder that cannot be read stops no pass",
  async () => {
    const locked = join(fixture.vault, "locked");
    chmodSync(locked, 0o000);
    try {
      const page = await pageAfterPass(["[it](locked/inner/a.md)", "[[Notes/Meadow]]"]);
      expect(page).toContain("Notes/Meadow");
      expect(page).not.toContain("locked/inner");
    } finally {
      chmodSync(locked, 0o755);
    }
  },
);

test("a private note that is called like a file of code stays off the page", async () => {
  const page = await pageAfterPass(["[[deep/Node.js]]", "[[src/Other.js]]"]);
  expect(page).toContain("src/Other.js");
  expect(page).not.toContain("Node.js");
});
