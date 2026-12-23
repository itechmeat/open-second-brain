/**
 * Entity ids keep letters of any script, and an entity minted under the
 * old Latin-only id keeps that id.
 *
 * Before, the id was `ent-<category>-<slugify(name)>`: a name of two words
 * outside the Latin script was `ent-people-unnamed-<hash>`, and a word
 * outside the Latin script followed by "Smith" was `ent-people-smith`. New
 * entities take `titleSlug`. An existing entity is found by its name key
 * and aliases before any id is minted, and its id is never re-derived, so
 * a write of the same name updates the old-id record rather than minting
 * a second one under the new id.
 */

import { processDirsEnv } from "../../../../src/core/runtime/platform-dirs.ts";
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { bootstrapBrain } from "../../../../src/core/install/init.ts";
import { upsertEntity } from "../../../../src/core/claims/entities/registry.ts";
import { slugify } from "../../../../src/core/text/index.ts";
import { capitalised, ideographs, wordsOutsideLatin } from "../../../helpers/unicode-samples.ts";

/** Three lowercase words of four cased letters outside the Latin script. */
const [GIVEN, FAMILY, OTHER_GIVEN] = wordsOutsideLatin(3, 4, "lower") as [string, string, string];
/** A name of two capitalised words outside the Latin script. */
const TWO_WORDS = `${capitalised(GIVEN)} ${capitalised(FAMILY)}`;
/** A name of a word outside the Latin script and a Latin word. */
const MIXED = `${capitalised(GIVEN)} Smith`;
/** A name of three ideographs: a script written without word spaces. */
const IDEOGRAPH_NAME = ideographs(3).join("");

const NOW = new Date("2026-07-01T10:00:00Z");
let vault: string;

beforeEach(() => {
  vault = mkdtempSync(join(tmpdir(), "o2b-entity-slug-"));
  bootstrapBrain(vault);
});

afterEach(() => {
  rmSync(vault, { recursive: true, force: true });
});

function upsert(name: string, now = NOW) {
  return upsertEntity(vault, {
    category: "people",
    name,
    agent: "tester",
    now,
    platformDirsEnv: processDirsEnv(),
  });
}

function peopleDir(): string {
  return join(vault, "Brain", "entities", "people");
}

/** Mint `name`, then move it to the id an older release gave it. */
function storeUnderOldId(name: string): string {
  const { entity } = upsert(name);
  const oldId = `ent-people-${slugify(name)}`;
  const text = readFileSync(entity.path, "utf8").replaceAll(entity.id, oldId);
  writeFileSync(join(peopleDir(), `${oldId}.md`), text, "utf8");
  rmSync(entity.path);
  return oldId;
}

describe("entity ids of names outside the Latin script", () => {
  for (const [kind, name, id] of [
    ["two cased words outside Latin", TWO_WORDS, `ent-people-${GIVEN}-${FAMILY}`],
    ["a word outside Latin and a Latin word", MIXED, `ent-people-${GIVEN}-smith`],
    ["ideographs", IDEOGRAPH_NAME, `ent-people-${IDEOGRAPH_NAME}`],
  ] as const) {
    test(`a new entity keeps the name's words in its id (${kind})`, () => {
      expect(upsert(name).entity.id).toBe(id);
    });
  }

  test("an ASCII device name keeps the id it always had", () => {
    // An id is never a bare file name, so it takes no device suffix.
    expect(upsert("Con").entity.id).toBe("ent-people-con");
  });

  test("two names that share only their Latin words take two plain ids", () => {
    expect(upsert(MIXED).entity.id).toBe(`ent-people-${GIVEN}-smith`);
    expect(upsert(`${capitalised(OTHER_GIVEN)} Smith`).entity.id).toBe(
      `ent-people-${OTHER_GIVEN}-smith`,
    );
  });
});

describe("an entity minted under its old Latin-only id", () => {
  for (const [kind, name] of [
    ["two cased words outside Latin", TWO_WORDS],
    ["ideographs", IDEOGRAPH_NAME],
  ] as const) {
    test(`a write of the same name updates it, never mints a second id (${kind})`, () => {
      const oldId = storeUnderOldId(name);
      const again = upsert(name, new Date("2026-07-02T10:00:00Z"));
      expect(again.created).toBe(false);
      expect(again.entity.id).toBe(oldId);
      expect(readdirSync(peopleDir()).filter((n) => n.endsWith(".md"))).toEqual([`${oldId}.md`]);
    });
  }
});
