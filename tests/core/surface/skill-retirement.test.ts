/**
 * Retired skills: a `deprecated` mark in the front matter of a SKILL.md
 * takes the skill out of the offers, moves no score of another skill and
 * travels with the discovered entry.
 */

import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { appendFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  buildSkillAttachment,
  rankSkillCandidates,
  type SkillAttachItem,
} from "../../../src/core/surface/skill-attach.ts";
import {
  discoverSkills,
  readSkillFile,
  type DiscoveredSkill,
} from "../../../src/core/surface/skills.ts";
import { searchMembers } from "../../helpers/search-members.ts";

const OLD = "release-cut";
const NEW = "release-publish";
/** Fits both skills and repeats the name of the old one. */
const QUERY = "use release-cut to cut a release, bump the version and publish the changelog";

let tmp: string;
let root: string;

beforeEach(() => {
  tmp = mkdtempSync(join(tmpdir(), "o2b-skill-retired-"));
  root = join(tmp, "shipped");
  writeSkill(root, NEW, "Cut a release: bump the version, tag and publish.");
  writeSkill(root, "changelog-writer", "Write the changelog entry for a release.");
  writeSkill(root, "garden-helper", "Tend the garden plants weekly.");
  writeSkill(root, "schema-author", "Author schema vocabulary packs.");
  writeSkill(root, "vault-doctor", "Diagnose a damaged vault.");
});

afterEach(() => {
  rmSync(tmp, { recursive: true, force: true });
});

/** `mark` is the front matter below the description, one or more lines. */
function writeSkill(at: string, name: string, description: string, mark?: string): void {
  const dir = join(at, name);
  mkdirSync(dir, { recursive: true });
  const lines = [`name: ${name}`, `description: ${description}`, "triggers: [ship, publish]"];
  if (mark !== undefined) lines.push(mark);
  writeFileSync(join(dir, "SKILL.md"), `---\n${lines.join("\n")}\n---\n\nBody of ${name}.\n`);
}

function writeOld(mark?: string, at = root): void {
  writeSkill(at, OLD, "Cut a release: bump the version, tag and publish.", mark);
}

function rank(
  skills: ReadonlyArray<DiscoveredSkill>,
  opts: { includeTriggers?: boolean; usageWeight?: ReadonlyMap<string, number> } = {},
): SkillAttachItem[] {
  return rankSkillCandidates({ query: QUERY, skills, ...opts }, 40, searchMembers);
}

function names(items: ReadonlyArray<{ readonly name: string }>): string[] {
  return items.map((item) => item.name);
}

/** The mark discovery reads from a SKILL.md that holds `mark`. */
function markOf(mark: string): true | string | undefined {
  writeOld(mark);
  return discoverSkills([root]).find((skill) => skill.name === OLD)!.deprecated;
}

describe("the offer", () => {
  test("holds the old and the new skill while neither is retired", () => {
    writeOld();
    const attachment = buildSkillAttachment(
      { query: QUERY, skills: discoverSkills([root]) },
      searchMembers,
    );
    expect(names(attachment.items)).toContain(OLD);
    expect(names(attachment.items)).toContain(NEW);
  });

  test("holds only the replacement once the old skill is retired, also when the turn repeats its name", () => {
    writeOld("deprecated: true");
    const attachment = buildSkillAttachment(
      { query: QUERY, skills: discoverSkills([root]), maxSkills: 10 },
      searchMembers,
    );
    expect(names(attachment.items)).toContain(NEW);
    expect(names(attachment.items)).not.toContain(OLD);
    expect(attachment.block).not.toContain(OLD);
  });

  test("is empty when the only skill that fits is retired", () => {
    writeSkill(root, "orchid-care", "Water the orchids.", "deprecated: true");
    const attachment = buildSkillAttachment(
      { query: "orchid-care orchids", skills: discoverSkills([root]) },
      searchMembers,
    );
    expect(attachment).toEqual({ block: "", items: [], offerId: null });
  });

  const usageWeight = new Map([
    [OLD, 1],
    ["changelog-writer", 0.9],
  ]);
  for (const [title, opts] of [
    ["by name and description", {}],
    ["with the triggers", { includeTriggers: true }],
    ["with usage weights", { usageWeight }],
  ] as const) {
    test(`a retired skill leaves the scores and the order of the others as if it were absent, ${title}`, () => {
      const absent = rank(discoverSkills([root]), opts);
      expect(absent.length).toBeGreaterThan(1);

      writeOld();
      const offered = rank(discoverSkills([root]), opts);
      expect(names(offered)).toContain(OLD);
      // The pair has force only while an offered copy does move the scores.
      expect(offered.filter((item) => item.name !== OLD)).not.toEqual(absent);

      writeOld("deprecated: Use release-publish");
      expect(rank(discoverSkills([root]), opts)).toEqual(absent);
    });
  }
});

describe("a local copy of a shipped skill", () => {
  let local: string;
  beforeEach(() => {
    local = join(tmp, "local");
  });

  test("hides the shipped one when it is retired: neither is offered", () => {
    writeOld();
    writeOld("deprecated: true", local);
    const skills = discoverSkills([root, local]);
    const winner = skills.find((skill) => skill.name === OLD)!;
    expect(winner.path).toBe(join(local, OLD));
    expect(winner.shadowed).toEqual([join(root, OLD)]);
    expect(winner.deprecated).toBe(true);
    expect(names(rank(skills))).not.toContain(OLD);
  });

  test("is offered when only the shipped one is retired", () => {
    writeOld("deprecated: true");
    writeOld(undefined, local);
    const skills = discoverSkills([root, local]);
    expect(skills.find((skill) => skill.name === OLD)).not.toHaveProperty("deprecated");
    expect(names(rank(skills))).toContain(OLD);
  });
});

describe("the mark", () => {
  test.each([
    "deprecated: false",
    "deprecated: False",
    'deprecated: "false"',
    "deprecated:",
    'deprecated: ""',
    'deprecated: "  "',
    "deprecated: []",
    'deprecated: ["", " "]',
    "deprecated: null",
    "deprecated: ~",
    "deprecated: false # still in use",
    "deprecated: null # not yet",
    "deprecated: # not yet",
    'deprecated: "false" # still in use',
    'deprecated: "" # not yet',
    "deprecated: [] # not yet",
    'deprecated:\n  - "" # not yet',
    "deprecated:\n-\n- # not yet\n- '' # nor this",
    "deprecated:\n  false",
    "deprecated: # not yet\n  null",
    "metadata:\n  deprecated: false # still in use",
    "  deprecated: false # still in use",
    "deprecated : false # still in use",
    "metadata:\n  deprecated:\n  author: ada",
    "deprecated:\n# not yet\nlicense: MIT",
  ])("%s does not retire: the entry carries no field and the skill is offered", (mark) => {
    writeOld(mark);
    const skills = discoverSkills([root]);
    expect(skills.find((skill) => skill.name === OLD)).not.toHaveProperty("deprecated");
    expect(names(rank(skills))).toContain(OLD);
  });

  test.each([
    "deprecated: true",
    "deprecated: True",
    "deprecated: TRUE",
    "deprecated: 'true'",
    "deprecated: true # since the new one tags",
  ])("%s retires without a reason", (mark) => {
    expect(markOf(mark)).toBe(true);
  });

  test.each([
    ["deprecated: Use release-publish: it also tags", "Use release-publish: it also tags"],
    ['deprecated: "Use \\"release-publish\\": it tags"', 'Use "release-publish": it tags'],
    ["deprecated: 'Remplacé par release-publish'", "Remplacé par release-publish"],
    ["deprecated: 2", "2"],
    ["deprecated: see issue#12 # and the notes", "see issue#12"],
    ['deprecated: "#12 replaced it"', "#12 replaced it"],
    ['deprecated: ["#12", use release-publish] # both', "#12, use release-publish"],
    ['deprecated: ["Use [release-publish] #12 instead"]', "Use [release-publish] #12 instead"],
    ["deprecated: ['Use [release-publish] #12', slow] # both", "Use [release-publish] #12, slow"],
    ["deprecated: [it doesn't tag] # yet", "it doesn't tag"],
    [`deprecated: [${"'".repeat(80)}`, `[${"'".repeat(80)}`],
    ['deprecated:\n  - "see #12" # why\n  - too slow # too\nlicense: MIT', "see #12, too slow"],
    ["deprecated: # why\n  - too slow\n  - use release-publish", "too slow, use release-publish"],
    ["deprecated:\n  Use release-publish,\n  it also tags", "Use release-publish, it also tags"],
    ["deprecated: # why\n\n  Use release-publish\nlicense: MIT", "Use release-publish"],
    ["metadata:\n  deprecated:\n    Use release-publish\n  author: ada", "Use release-publish"],
    ["deprecated:\r\n  Use release-publish\r", "Use release-publish"],
    ["deprecated: 2026-12-25", "2026-12-25"],
    ["deprecated: true since the new one tags", "true since the new one tags"],
    ["deprecated: [too slow, use release-publish]", "too slow, use release-publish"],
    ["deprecated:\n  - too slow\n  - use release-publish", "too slow, use release-publish"],
  ])("%s keeps its reason", (mark, reason) => {
    expect(markOf(mark)).toBe(reason);
  });

  // The front matter reader takes one line per field, so the text of a block
  // scalar is gone and only its sign is left: retired, with no reason to show.
  test.each(["deprecated: >\n  Use release-publish", "deprecated: |-\n  Use release-publish"])(
    "%s retires without a reason",
    (mark) => {
      expect(markOf(mark)).toBe(true);
    },
  );

  test("an empty mark is not read from the body", () => {
    writeOld("deprecated:");
    const file = join(root, OLD, "SKILL.md");
    appendFileSync(file, "\ndeprecated:\n  an example\n");
    expect(discoverSkills([root]).find((skill) => skill.name === OLD)).not.toHaveProperty(
      "deprecated",
    );
  });

  test("a mark with a long run of spaces is read at once", () => {
    const reason = `use${" ".repeat(200_000)}the other one`;
    const started = performance.now();
    expect(markOf(`deprecated: ${reason}`)).toBe(reason);
    // A read that looks back over the run at each space takes half a minute.
    expect(performance.now() - started).toBeLessThan(5_000);
  });

  test("a long reason is kept whole, as a long description is", () => {
    const reason = "use the other one ".repeat(1000).trim();
    expect(markOf(`deprecated: ${reason}`)).toBe(reason);
  });
});

test("a retired skill is still discovered and read in full", () => {
  writeOld("deprecated: true");
  const skill = discoverSkills([root]).find((entry) => entry.name === OLD)!;
  expect(readSkillFile(skill)).toContain(`Body of ${OLD}.`);
});
