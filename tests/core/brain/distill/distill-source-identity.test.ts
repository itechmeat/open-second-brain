/**
 * One document of the vault has one distillation, whichever spelling of its
 * path the claims came with, on a machine that keeps its pages as files and on
 * one that keeps them as records of the store. A page an earlier version wrote
 * for another spelling is updated in place, and one the caller may not read
 * answers as an absent page.
 */
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";

import { distillationPagePath } from "../../../../src/core/brain/paths.ts";
import { loadMarkdownNeutralizeMode } from "../../../../src/core/runtime/index.ts";
import { distillSource } from "../../../../src/core/sources/distill/distill-source.ts";
import { sourceIdentityHash } from "../../../../src/core/sources/provenance/provenance.ts";
import { withPrivateWithheld } from "../../../../src/core/store/caller-reach.ts";
import { LaneEntryWithheldError } from "../../../../src/core/store/lane-reach-guard.ts";
import {
  lanePageExists,
  parseLanePage,
  readLaneText,
  writeLanePage,
} from "../../../../src/core/store/lane-pages.ts";
import { titleKeySlug } from "../../../../src/core/text/index.ts";
import { testMarkerGrammar } from "../../../helpers/rule-policy.ts";
import { makeLaneEnv, type LaneEnv } from "../../lanes/fixtures/lane-env.ts";

const { resolveMarkdownNeutralizeModeForProcess } = await loadMarkdownNeutralizeMode();

const DOC = "Articles/a.md";
const DOTTED = `./${DOC}`;
const DETOUR = `Articles/../${DOC}`;
const CREATED = "2026-01-02T03:04:05Z";
const NOW = new Date("2026-06-13T12:00:00Z");

let lane: LaneEnv;
let vault: string;

function distill(sourcePath: string, readable?: (rel: string) => boolean) {
  return distillSource(
    vault,
    { sourcePath, claims: [{ text: "The first line." }] },
    {
      ...testMarkerGrammar,
      readMarkdownNeutralizeMode: resolveMarkdownNeutralizeModeForProcess,
      agent: "claude",
      now: NOW,
      ...(readable !== undefined ? { readable } : {}),
    },
  );
}

/** The path of the distillation a version that compared spellings wrote for `spelling`. */
function pageNamed(spelling: string): string {
  const stem = `${titleKeySlug(spelling)}-${sourceIdentityHash([spelling]).slice(0, 12)}`;
  return `Brain/distillations/${basename(distillationPagePath(vault, stem))}`;
}

function olderPage(spelling: string, body = "## Claims\n"): string {
  const path = pageNamed(spelling);
  writeLanePage(
    vault,
    join(vault, path),
    { kind: "brain-distillation", source_path: spelling, created_at: CREATED, updated_at: CREATED },
    body,
  );
  return path;
}

const fieldOf = (rel: string, key: string): unknown =>
  parseLanePage(vault, join(vault, rel))[0][key];

describe.each(["legacy", "store"] as const)("one distillation on a %s machine", (mode) => {
  beforeEach(() => {
    lane = makeLaneEnv(mode, "o2b-distill-identity-");
    vault = lane.vault;
    mkdirSync(join(vault, "Articles"), { recursive: true });
    writeFileSync(join(vault, DOC), "The first line.\n");
  });
  afterEach(() => lane.cleanup());

  test("every spelling updates the one page, which names the identity", () => {
    const answers = [DOTTED, DOC, DETOUR, `[[${DOTTED}#Part|Title]]`].map((one) => distill(one));
    expect(answers.map((answer) => answer.created)).toEqual([true, false, false, false]);
    expect(new Set(answers.map((answer) => answer.distillationPath)).size).toBe(1);
    const page = answers[0]!.distillationPath;
    expect(fieldOf(page, "source_path")).toBe(DOC);
    expect(readLaneText(vault, join(vault, page))).toContain(`[[${DOC}`);
    expect(readLaneText(vault, join(vault, page))).not.toContain(DOTTED);
  });

  test.each([DOC, DOTTED])("a page of an older spelling is updated in place (%s)", (spelling) => {
    const older = olderPage(DOTTED);
    const answer = distill(spelling);
    expect([answer.created, answer.distillationPath]).toEqual([false, older]);
    expect(fieldOf(older, "source_path")).toBe(DOC);
    expect(fieldOf(older, "created_at")).toBe(CREATED);
    expect(lanePageExists(vault, join(vault, pageNamed(DOC)))).toBe(false);
  });

  test("a page of an older spelling the caller may not read answers as an absent one", () => {
    const older = olderPage(DOTTED);
    const before = readLaneText(vault, join(vault, older));
    const withheld = distill(DOC, (rel) => rel !== older);
    expect(readLaneText(vault, join(vault, older))).toBe(before);
    expect(lanePageExists(vault, join(vault, pageNamed(DOC)))).toBe(false);
    expect(withheld).toMatchObject({ created: true, distillationPath: pageNamed(DOC) });
  });
});

describe("a distillation the store keeps private", () => {
  beforeEach(() => {
    lane = makeLaneEnv("store", "o2b-distill-identity-");
    vault = lane.vault;
    mkdirSync(join(vault, "Articles"), { recursive: true });
    writeFileSync(join(vault, DOC), "The first line.\n");
  });
  afterEach(() => lane.cleanup());

  test.each([DOC, DOTTED])("refuses every spelling when it lies under %s", (held) => {
    const older = olderPage(held, "## Claims\n\n<private>kept here</private>\n");
    const before = [lane.laneRecords().length, readLaneText(vault, join(vault, older))];
    for (const spelling of [DOC, DOTTED]) {
      expect(() => withPrivateWithheld(true, () => distill(spelling, () => true))).toThrow(
        LaneEntryWithheldError,
      );
    }
    expect([lane.laneRecords().length, readLaneText(vault, join(vault, older))]).toEqual(before);
  });
});
