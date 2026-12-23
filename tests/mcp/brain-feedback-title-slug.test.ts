/**
 * `brain_feedback` slugs keep letters of any script, and a topic whose rule
 * an older release filed under the Latin-only slug keeps meeting that rule.
 *
 * Before, the slug was `slugify(topic)`: a topic of right-to-left words
 * was `unnamed-<hash>`, and a capitalised word of cased letters outside the
 * Latin script followed by "release" was `release`. The new slug is
 * `titleSlug(topic)`. A force-confirmed re-record of a topic whose rule
 * already sits under the old slug must meet that rule (the writer refuses
 * a second rule beside it), and a plain re-record must reinforce it on the
 * dream pass, which groups signals by topic, never by slug.
 */

import { processDirsEnv } from "../../src/core/runtime/platform-dirs.ts";
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";

import { dream } from "../helpers/dream.ts";
import { bootstrapBrain } from "../../src/core/install/init.ts";
import { atomicWriteFileSync } from "../../src/core/fs-atomic.ts";
import { slugify } from "../../src/core/text/index.ts";
import { FEEDBACK_TOOLS } from "../../src/mcp/brain/feedback-tools.ts";
import type { ServerContext } from "../../src/mcp/tool-contract.ts";
import {
  capitalised,
  ideographs,
  rightToLeftLetters,
  wordsOutsideLatin,
} from "../helpers/unicode-samples.ts";
import { restrictToOwner } from "../../src/core/runtime/owner-acl.ts";

let vault: string;
let configHome: string;
let configPath: string;
let ctx: ServerContext;

beforeEach(() => {
  vault = mkdtempSync(join(tmpdir(), "o2b-feedback-slug-vault-"));
  configHome = mkdtempSync(join(tmpdir(), "o2b-feedback-slug-cfg-"));
  configPath = join(configHome, "config.yaml");
  atomicWriteFileSync(configPath, `vault: ${vault}\nagent_name: claude\n`);
  bootstrapBrain(vault, { configPath });
  ctx = { protectToOwner: restrictToOwner, vault, configPath, repoRoot: null };
});

afterEach(() => {
  rmSync(vault, { recursive: true, force: true });
  rmSync(configHome, { recursive: true, force: true });
});

const feedback = FEEDBACK_TOOLS.find((t) => t.name === "brain_feedback")!.handler;
const PRINCIPLE = "Never use exclamation marks in technical docs";

/** Three words of four right-to-left letters each, joined by spaces. */
const RTL_WORDS = [0, 1, 2].map((i) =>
  rightToLeftLetters(12)
    .slice(i * 4, i * 4 + 4)
    .join(""),
);
const RTL_TOPIC = RTL_WORDS.join(" ");
const RTL_SLUG = RTL_WORDS.join("-");
/** Two lowercase words of cased letters outside the Latin script. */
const [PROJECT_WORD, THEME_WORD] = wordsOutsideLatin(2, 4, "lower") as [string, string];
const CASED_TOPIC = `${capitalised(PROJECT_WORD)} release`;
const OTHER_CASED_TOPIC = `${capitalised(THEME_WORD)} release`;
/** Five ideographs: a script written without word spaces. */
const IDEOGRAPHIC_TOPIC = ideographs(5).join("");

function record(topic: string, forceConfirmed: boolean) {
  return feedback(ctx, {
    topic,
    signal: "positive",
    principle: PRINCIPLE,
    ...(forceConfirmed ? { force_confirmed: true } : {}),
  });
}

function prefsDir(): string {
  return join(vault, "Brain", "preferences");
}

/** Preference pages of this suite's topic (the starter bundle ships its own). */
function prefsOf(topic: string): string[] {
  return readdirSync(prefsDir()).filter(
    (name) => name.endsWith(".md") && readFileSync(join(prefsDir(), name), "utf8").includes(topic),
  );
}

/** Force-confirm `topic`, then move its rule to the slug an older release gave it. */
async function storeUnderOldSlug(topic: string): Promise<string> {
  const res = (await record(topic, true)) as { preference_id: string };
  const slug = res.preference_id.slice("pref-".length);
  const old = slugify(topic);
  const from = join(prefsDir(), `pref-${slug}.md`);
  const text = readFileSync(from, "utf8").replaceAll(`pref-${slug}`, `pref-${old}`);
  writeFileSync(join(prefsDir(), `pref-${old}.md`), text, "utf8");
  rmSync(from);
  return old;
}

describe("brain_feedback slugs of topics with letters outside the Latin script", () => {
  for (const [label, topic, slug] of [
    ["right-to-left words", RTL_TOPIC, RTL_SLUG],
    ["a cased word outside Latin", CASED_TOPIC, `${PROJECT_WORD}-release`],
    ["ideographs", IDEOGRAPHIC_TOPIC, IDEOGRAPHIC_TOPIC],
  ] as const) {
    test(`the signal, the rule and the topic tag keep the words (${label})`, async () => {
      const res = (await record(topic, true)) as {
        signal_id: string;
        preference_id: string;
        preference_path: string;
      };
      expect(res.preference_id).toBe(`pref-${slug}`);
      expect(res.signal_id).toMatch(new RegExp(`^sig-\\d{4}-\\d{2}-\\d{2}-${slug}$`, "u"));
      expect(readFileSync(join(vault, res.preference_path), "utf8")).toContain(
        `brain/topic/${slug}`,
      );
    });
  }
});

describe("a rule an older release filed under the Latin-only slug", () => {
  for (const [label, topic] of [
    ["right-to-left words", RTL_TOPIC],
    ["ideographs", IDEOGRAPHIC_TOPIC],
  ] as const) {
    test(`a force-confirmed re-record meets it instead of minting a second rule (${label})`, async () => {
      const old = await storeUnderOldSlug(topic);
      await expect(record(topic, true)).rejects.toThrow(
        `preference already exists: Brain/preferences/pref-${old}.md`,
      );
      expect(prefsOf(topic)).toEqual([`pref-${old}.md`]);
    });

    test(`a plain re-record reinforces it on the dream pass (${label})`, async () => {
      const old = await storeUnderOldSlug(topic);
      await record(topic, false);
      dream(vault, { platformDirsEnv: processDirsEnv(), configPath });
      expect(prefsOf(topic)).toEqual([`pref-${old}.md`]);
    });
  }

  test("a different topic that shared the old slug gets its own rule", async () => {
    const old = await storeUnderOldSlug(CASED_TOPIC);
    expect(old).toBe("release");
    const res = (await record(OTHER_CASED_TOPIC, true)) as { preference_id: string };
    expect(res.preference_id).toBe(`pref-${THEME_WORD}-release`);
  });
});
