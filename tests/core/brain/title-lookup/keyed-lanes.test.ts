import { defaultConfigPath } from "../../../../src/core/config.ts";
/**
 * The lanes whose records a topic names by a looser identity than the
 * exact title (preferences, by `topicKey`; captured ideas, by keying
 * alike), as one table over where the record lives: a vault page, the
 * store's fold on a switched machine, the store with no vault at all.
 *
 * 1. The caller's reach is asked of the record that exists (live or
 *    retired), never of a path no record has: a store holds one of the
 *    two, and an absent page is not a withheld one.
 * 2. A topic never selects another record that sits at its new slug when
 *    its own record is under its old slug.
 */

import { testRulePolicy } from "../../../helpers/rule-policy.ts";
import { processDirsEnv } from "../../../../src/core/runtime/platform-dirs.ts";
import { afterEach, describe, expect, test } from "bun:test";

import {
  moveToRetired,
  resolvePreferenceSlug,
  writePreference,
} from "../../../../src/core/rules/preference.ts";
import { preferencePathOf, retiredPathOf } from "../../../../src/core/brain/paths.ts";
import { resolveTitleSlug } from "../../../../src/core/vault.ts";
import { slugify } from "../../../../src/core/text/index.ts";
import { makeStoreEnv, type StoreEnv } from "../../store/fixtures/store-env.ts";
import { switchDevice } from "../store-only/fixtures.ts";
import { capitalised, wordsOutsideLatin } from "../../../helpers/unicode-samples.ts";

// A capitalised word of cased letters outside the Latin script: the slug
// of this release keeps it, lowercased; an older release dropped it.
const WORD = wordsOutsideLatin(1, 7, "lower")[0]!;
const TOPIC = `${capitalised(WORD)} release`;
// Ten ideographs (from U+4E00): an older release filed them under a hashed
// slug.
const FIXED = wordsOutsideLatin(1, 10, "ideograph", 0x4e00)[0]!;
/** The first four ideographs of `FIXED`, a title that keys like nothing stored. */
const FIXED_HEAD = [...FIXED].slice(0, 4).join("");
const KEYED = `${FIXED}!`;

let env: StoreEnv | undefined;
afterEach(() => {
  env?.cleanup();
  env = undefined;
});

function rule(vault: string | null, slug: string, topic: string) {
  return writePreference(
    vault,
    {
      slug,
      topic,
      principle: `Follow ${topic}.`,
      created_at: "2026-11-01T00:00:00Z",
      unconfirmed_until: "2026-11-02T00:00:00Z",
      status: "confirmed",
      confirmed_at: "2026-11-02T00:00:00Z",
      evidenced_by: ["[[sig-x]]"],
    },
    {
      policy: testRulePolicy,
      platformDirsEnv: processDirsEnv(),
      configPath: defaultConfigPath(),
    },
  );
}

const SETUPS = [
  ["a vault page", () => makeStoreEnv("o2b-keyed-vault-", { dualWrite: false }), false],
  [
    "a switched vault (the store's fold)",
    () => {
      const e = makeStoreEnv("o2b-keyed-switched-", { dualWrite: false });
      switchDevice(e.storeRoot);
      return e;
    },
    false,
  ],
  [
    "a machine with no vault",
    () => makeStoreEnv("o2b-keyed-novault-", { legacyTree: false, configureVault: false }),
    true,
  ],
] as const;

/** The vault a setup's writers and lookups take: none on a vaultless machine. */
function vaultFor(vaultless: boolean): string | null {
  return vaultless ? null : env!.vault;
}

/** The slug a rule for `topic` files under, as the given setup resolves it. */
function resolveIn(vaultless: boolean, topic: string, readable?: (rel: string) => boolean): string {
  return resolvePreferenceSlug(vaultFor(vaultless), topic, env!.configPath, readable);
}

/** A reach that reads exactly the given paths: anything else, absent or not, is refused. */
function only(...rels: string[]): (rel: string) => boolean {
  return (rel) => rels.includes(rel.replaceAll("\\", "/"));
}

for (const [where, setup, vaultless] of SETUPS) {
  describe(`preferences on ${where}`, () => {
    test("a live rule the caller may read is met, though no retired page exists", () => {
      env = setup();
      rule(vaultFor(vaultless), "release", TOPIC);
      expect(resolveIn(vaultless, TOPIC, only(preferencePathOf(null, "release")))).toBe("release");
    });

    test("a retired rule the caller may read is met, though no live page exists", () => {
      env = setup();
      const written = rule(vaultFor(vaultless), "release", TOPIC);
      moveToRetired(vaultFor(vaultless), written.path, "stale-no-evidence", {
        now: new Date("2026-11-07T12:00:00Z"),
        retired_by: "@t",
      });
      expect(resolveIn(vaultless, TOPIC, only(retiredPathOf(null, "release")))).toBe("release");
    });

    test("the rule's own page withheld answers as an absent rule", () => {
      env = setup();
      rule(vaultFor(vaultless), "release", TOPIC);
      expect(resolveIn(vaultless, TOPIC, only(retiredPathOf(null, "release")))).toBe(
        `${WORD}-release`,
      );
    });

    test("a topic never selects another rule that sits at its new slug", () => {
      env = setup();
      rule(vaultFor(vaultless), slugify(FIXED), FIXED);
      rule(vaultFor(vaultless), FIXED, KEYED);
      expect(resolveIn(vaultless, FIXED)).toBe(slugify(FIXED));
      expect(resolveIn(vaultless, KEYED)).toBe(FIXED);
    });
  });
}

describe("captured ideas (keying alike, resolveTitleSlug's default)", () => {
  const notes = new Map<string, readonly string[]>([[slugify(FIXED), [FIXED]]]);
  const stored = (slug: string): readonly string[] | null => notes.get(slug) ?? null;

  test("an idea keying like a note an older release filed under its hashed slug joins it", () => {
    expect(resolveTitleSlug(KEYED, stored)).toBe(slugify(FIXED));
  });

  test("an idea that keys like nothing stored takes its own slug", () => {
    expect(resolveTitleSlug(FIXED_HEAD, stored)).toBe(FIXED_HEAD);
  });
});
