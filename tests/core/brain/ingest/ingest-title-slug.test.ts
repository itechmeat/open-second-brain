/**
 * Source summary pages keep the words outside the Latin script of their
 * source path, and
 * a summary an older release wrote under the Latin-only slug is rewritten
 * in place on re-ingest, never doubled. The page stem is
 * `<slug>-<hash12>`; the hash names the source, so the old-slug page with
 * the same hash is the same record.
 */

import { testRulePolicy } from "../../../helpers/rule-policy.ts";
import { SNAPSHOT_GATE } from "../../../helpers/destructive-effects.ts";
import { processDirsEnv } from "../../../../src/core/runtime/platform-dirs.ts";
import { afterEach, beforeEach, expect, test } from "bun:test";
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { basename, join, posix } from "node:path";
import { tmpdir } from "node:os";

import { bootstrapBrain } from "../../../../src/core/install/init.ts";
import { atomicWriteFileSync } from "../../../../src/core/fs-atomic.ts";
import { ingestSource } from "../../../../src/core/sources/ingest/ingest.ts";
import { slugify } from "../../../../src/core/text/index.ts";
import { capitalised, ideographs, wordsOutsideLatin } from "../../../helpers/unicode-samples.ts";
import { resolveMarkdownNeutralizeModeForProcess } from "../../../../src/core/runtime/markdown-neutralize-mode.ts";

/** Two words of cased letters outside the Latin script. */
const [FOLDER = "", WORD = ""] = wordsOutsideLatin(2, 6, "lower");
/** A folder and a file name of capitalised words outside the Latin script beside a Latin word. */
const CASED_PATH = `${capitalised(FOLDER)}/${capitalised(WORD)} release.md`;
const CASED_WORDS = `${FOLDER}-${WORD}-release-md`;
/** A folder of two ideographs and a file name of four: a script written without word spaces. */
const IDEOGRAPH_FOLDER = ideographs(6).slice(0, 2).join("");
const IDEOGRAPH_NAME = ideographs(6).slice(2).join("");

let vault: string;
let configHome: string;
const NOW = new Date("2026-06-13T12:00:00Z");
const LATER = new Date("2026-06-14T09:00:00Z");

beforeEach(() => {
  vault = mkdtempSync(join(tmpdir(), "o2b-ingest-slug-vault-"));
  configHome = mkdtempSync(join(tmpdir(), "o2b-ingest-slug-cfg-"));
  const configPath = join(configHome, "config.yaml");
  atomicWriteFileSync(configPath, `vault: ${vault}\nagent_name: claude\n`);
  bootstrapBrain(vault, { configPath });
});

afterEach(() => {
  rmSync(vault, { recursive: true, force: true });
  rmSync(configHome, { recursive: true, force: true });
});

/**
 * Ingest `sourcePath`. The source file is written first unless
 * `withFile` is false: a path Windows reserves as a device name (`CON`)
 * cannot be an ordinary file there, and the summary's stem is decided
 * from the path alone, so such a case needs no file.
 */
function ingest(sourcePath: string, now: Date, withFile = true) {
  if (withFile) {
    const abs = join(vault, sourcePath);
    mkdirSync(join(abs, ".."), { recursive: true });
    writeFileSync(abs, "the source bytes\n", "utf8");
  }
  return ingestSource(
    vault,
    { sourcePath, summary: "A summary.", extraction: { entities: [], relations: [] } },
    SNAPSHOT_GATE,
    {
      policy: testRulePolicy,
      readMarkdownNeutralizeMode: resolveMarkdownNeutralizeModeForProcess,
      agent: "claude",
      now,
      platformDirsEnv: processDirsEnv(),
    },
  );
}

function sourcesDir(summaryPath: string): string {
  return join(vault, summaryPath, "..");
}

for (const [label, sourcePath, words] of [
  ["cased words", CASED_PATH, CASED_WORDS],
  [
    "ideographs",
    `${IDEOGRAPH_FOLDER}/${IDEOGRAPH_NAME}.md`,
    `${IDEOGRAPH_FOLDER}-${IDEOGRAPH_NAME}-md`,
  ],
] as const) {
  test(`a source path outside the Latin script keeps its words in the summary page (${label})`, () => {
    const res = ingest(sourcePath, NOW);
    expect(basename(res.summaryPath)).toMatch(
      new RegExp(`^[a-z]+-${words}-[0-9a-f]{12}\\.md$`, "u"),
    );
  });

  test(`a summary stored under its old slug is rewritten in place (${label})`, () => {
    const first = ingest(sourcePath, NOW);
    const hash = basename(first.summaryPath).slice(-15, -3);
    const firstName = basename(first.summaryPath);
    const prefix = firstName.slice(0, firstName.indexOf(words));
    const oldName = `${prefix}${slugify(sourcePath)}-${hash}.md`;
    const dir = sourcesDir(first.summaryPath);
    renameSync(join(vault, first.summaryPath), join(dir, oldName));
    const again = ingest(sourcePath, LATER);
    expect(again.created).toBe(false);
    expect(basename(again.summaryPath)).toBe(oldName);
    expect(readdirSync(dir).filter((name) => name.endsWith(`${hash}.md`))).toEqual([oldName]);
  });
}

test("an ASCII device-name source keeps the stem it always had", () => {
  const res = ingest("CON", NOW, false);
  expect(basename(res.summaryPath)).toMatch(/^[a-z]+-con-[0-9a-f]{12}\.md$/u);
});

test("an old-slug summary the caller may not read answers as an absent one", () => {
  const sourcePath = CASED_PATH;
  const first = ingest(sourcePath, NOW);
  const dir = sourcesDir(first.summaryPath);
  const firstName = basename(first.summaryPath);
  const oldName = firstName.replace(CASED_WORDS, slugify(sourcePath));
  renameSync(join(vault, first.summaryPath), join(dir, oldName));
  // The reach predicate is asked with vault-relative POSIX paths, the
  // form `summaryPath` comes in, on every platform.
  const oldRel = posix.join(posix.dirname(first.summaryPath), oldName);
  const before = readFileSync(join(dir, oldName), "utf8");
  const abs = join(vault, sourcePath);
  const withheld = ingestSource(
    vault,
    { sourcePath, summary: "A summary.", extraction: { entities: [], relations: [] } },
    SNAPSHOT_GATE,
    {
      policy: testRulePolicy,
      readMarkdownNeutralizeMode: resolveMarkdownNeutralizeModeForProcess,
      agent: "claude",
      now: LATER,
      readable: (rel) => rel !== oldRel,
      platformDirsEnv: processDirsEnv(),
    },
  );
  // The answer an absent page gets: the new slug's path, created.
  expect(withheld.summaryPath).toBe(first.summaryPath);
  expect(withheld.created).toBe(true);
  expect(readFileSync(join(dir, oldName), "utf8")).toBe(before);
  expect(readFileSync(abs, "utf8")).toBe("the source bytes\n");
});
