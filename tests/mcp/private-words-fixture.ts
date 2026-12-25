/**
 * A brain to run every writer over: in each lane a page marked private and one
 * whose mark cannot be read, an open note with a private region, and open pages
 * beside them. Each of the three has a word of its own in its name and its text,
 * so a page that holds one of them and may be read from elsewhere was written
 * with something it should not say.
 */

import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import { matchFrontmatterBlock, TRANSPORT_REACH } from "../../src/core/paths/index.ts";
import { processDirsEnv, restrictToOwner } from "../../src/core/runtime/index.ts";
import { withoutPrivateParts } from "../../src/core/redactor.ts";
import { openSearch } from "../../src/core/search/index.ts";
import { isPathReadableAtReach } from "../../src/core/sources/provenance/reach-read.ts";
import { BRAIN_CONFIDENCE, BRAIN_PREFERENCE_STATUS } from "../../src/core/brain/types.ts";
import { readDeviceId } from "../../src/core/config.ts";
import { openRules } from "../../src/core/rules/index.ts";
import { writeLaneText } from "../../src/core/store/lane-pages.ts";
import { makeStoreEnv, type StoreEnv } from "../core/store/fixtures/store-env.ts";
import { testRulePolicy } from "../helpers/rule-policy.ts";
import { searchOperations } from "../helpers/search-ports.ts";

const { writePreference, writeSignal } = await openRules().groups("preferences", "signals");
const { indexVault, resolveSearchConfig } = await openSearch().groups("index", "config");

/** The two ways a page is closed, by the word its name and text carry. */
export const CLOSED = { zzheld: "visibility: private", zzvague: '"visibility": private' } as const;
export type ClosedWord = keyof typeof CLOSED;
export const CLOSED_WORDS = Object.keys(CLOSED) as ReadonlyArray<ClosedWord>;

/** Every way a person cites a note: by path, name, label, heading and alias. */
export const citationsOf = (word: ClosedWord): ReadonlyArray<string> => [
  `notes/${word}.md`,
  `[[notes/${word}]]`,
  word,
  `[[${word}]]`,
  `[[${word}.md]]`,
  `[[${word}|the clinic]]`,
  `[[${word}#Head]]`,
  `[[${word}-alias]]`,
  `[[Client: ${word} two]]`,
];

/** A private rule that rests on both closed notes, cited every way, and on an open one. */
export const RESTS_ON_CLOSED = "pref-rests-on-closed";
export const REGION = "<private>zzregion clinic</private>";
const PRIVATE_WORD_RE = /zz(?:held|vague|region)/i;

/** Where a machine keeps its pages: as files of the vault, or in the store alone. */
export const LAYOUTS = ["files", "store"] as const;
export type Layout = (typeof LAYOUTS)[number];

const DAY = "2026-05-01T00:00:00Z";
const page = (fields: ReadonlyArray<string>, body: string): string =>
  `---\n${fields.join("\n")}\n---\n\n${body}\n`;

/** The address of the person `word` stands for; it holds no word of its own, as a chat may name it. */
export const addressOf = (word: ClosedWord): string => `${word.slice(2)}@example.com`;

function closedPages(word: ClosedWord): Record<string, string> {
  const mark = CLOSED[word];
  return {
    [`notes/${word}.md`]: page(
      [
        mark,
        `title: ${word}`,
        `aliases: [${word}-alias, "Client: ${word} two"]`,
        `tags: [${word}-tag]`,
      ],
      `# ${word}\n\nlattice widgets ${word} 77 EUR [[shared]] [[typed]] [[${word}-missing]]\n\n@o2b feedback positive ${word}-marker: keep ${word} lit`,
    ),
    [`Brain/entities/person/ent-person-${word}.md`]: page(
      [
        "kind: brain-entity",
        `entity_id: ent-person-${word}`,
        "category: person",
        `name: ${word} person`,
        `aliases: [${addressOf(word)}]`,
        "status: active",
        mark,
        `created_at: "${DAY}"`,
        `updated_at: "${DAY}"`,
      ],
      `# ${word} person\n\n[[shared]]`,
    ),
    [`Brain/obligations/${word}-duty.md`]: page(
      [
        "kind: brain-obligation",
        `title: ${word} duty`,
        "cadence: weekly",
        "status: active",
        mark,
        `created_at: "${DAY}"`,
        'next_due: "2026-05-08"',
      ],
      "",
    ),
  };
}

/** The names the shared recipes of the tools and commands quote. */
const OPEN_PAGES: Readonly<Record<string, string>> = {
  "notes/shared.md": "# Shared\n\nlattice widgets lattice.md shared [[typed]]\n",
  "notes/typed.md": page(["type: note", "status: draft"], "# Typed\n\nlattice widgets 42 EUR"),
  "notes/region.md": `# Region\n\nlattice widgets ${REGION} [[shared]]\n`,
};

/** The rules and signals, by the writers that keep them where this machine does. */
function putRules(env: StoreEnv, layout: Layout): void {
  const ports = { policy: testRulePolicy, platformDirsEnv: processDirsEnv() };
  const rule = (
    slug: string,
    topic: string,
    principle: string,
    visibility: string[],
    evidence: ReadonlyArray<string> = [],
  ): void => {
    writePreference(
      env.vault,
      {
        slug,
        topic,
        principle,
        created_at: DAY,
        unconfirmed_until: "2026-05-08T00:00:00Z",
        status: BRAIN_PREFERENCE_STATUS.confirmed,
        evidenced_by: evidence,
        confirmed_at: "2026-05-02T00:00:00Z",
        applied_count: 2,
        violated_count: 0,
        last_evidence_at: "2026-05-02T00:00:00Z",
        confidence: BRAIN_CONFIDENCE.high,
        confidence_value: 0.8,
        visibility,
      },
      { ...ports, configPath: env.configPath },
    );
  };
  const signal = (
    slug: string,
    topic: string,
    principle: string,
    date: string,
    visibility: string[],
  ): void => {
    writeSignal(
      env.vault,
      {
        topic,
        signal: "positive",
        agent: "agent-b",
        principle,
        created_at: `${date}T10:00:00Z`,
        date,
        slug,
        visibility,
      },
      { ...ports, readDeviceId },
    );
  };
  rule("shared", "shared", "Shared Pref", []);
  rule("shared-twin", "shared", "Shared Twin", []);
  rule("hub", "hub", "A hub", []);
  rule(
    RESTS_ON_CLOSED.slice("pref-".length),
    "hub",
    "A hub kept apart",
    ["private"],
    ["[[typed]]", ...CLOSED_WORDS.flatMap(citationsOf)],
  );
  signal("neutral-probe-signal", "shared", "A neutral probe signal", "2026-05-03", []);
  for (const word of CLOSED_WORDS) {
    rule(word, "shared", `keep the lattice ${word} lit`, ["private"]);
    signal(word, `topic-${word}`, `premise ${word}`, "2026-05-01", ["private"]);
    if (layout === "store") continue;
    for (const rel of [`preferences/pref-${word}.md`, `inbox/sig-2026-05-01-${word}.md`]) {
      const abs = join(env.vault, "Brain", rel);
      const text = readFileSync(abs, "utf8");
      const marked = text.replace(/^visibility: .*$/m, () => CLOSED[word]);
      if (!marked.includes(CLOSED[word])) throw new Error(`${rel} holds no mark`);
      writeFileSync(abs, marked);
    }
  }
}

/** Write one page where this machine keeps it. */
export function putPage(vault: string, rel: string, text: string): void {
  const abs = join(vault, rel);
  if (rel.startsWith("Brain/")) {
    writeLaneText(vault, abs, text);
    return;
  }
  mkdirSync(dirname(abs), { recursive: true });
  writeFileSync(abs, text);
}

export async function seedWritersBrain(layout: Layout): Promise<StoreEnv> {
  const env =
    layout === "store"
      ? makeStoreEnv("o2b-writers-store-", { legacyTree: false })
      : makeStoreEnv("o2b-writers-files-", { partitions: [], dualWrite: false });
  try {
    const pages = Object.assign({}, OPEN_PAGES, ...CLOSED_WORDS.map(closedPages));
    for (const [rel, text] of Object.entries(pages)) putPage(env.vault, rel, text as string);
    putRules(env, layout);
    const config = resolveSearchConfig({
      searchOperations,
      protectToOwner: restrictToOwner,
      platformDirsEnv: processDirsEnv(),
      vault: env.vault,
      configPath: env.configPath,
    });
    await indexVault(config, { force: true });
    return env;
  } catch (error) {
    env.cleanup();
    throw error;
  }
}

/** Every file below `dir`, by its path with `/` separators. */
function filesBelow(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) =>
      join(entry.parentPath, entry.name)
        .slice(dir.length + 1)
        .replaceAll("\\", "/"),
    );
}

/**
 * What a page says to a reader elsewhere: its head, and its text as an answer
 * gives it. That no answer gives more is what `remote-reader-census.test.ts` holds.
 */
function shownText(text: string): string {
  const head = matchFrontmatterBlock(text)?.length ?? 0;
  return `${text.slice(0, head)}${withoutPrivateParts(text.slice(head))}`;
}

const privateLine = (text: string): string | undefined =>
  text.split("\n").find((line) => PRIVATE_WORD_RE.test(line));

/**
 * The open pages that hold a private word, and the lines of the partition other
 * machines receive that hold one, each with the line that does.
 */
export function privateWordsShown(env: StoreEnv): Map<string, string> {
  const found = new Map<string, string>();
  for (const rel of filesBelow(env.vault)) {
    if (!rel.endsWith(".md")) continue;
    const text = shownText(readFileSync(join(env.vault, rel), "utf8"));
    const line = PRIVATE_WORD_RE.test(rel) ? "(in the path)" : privateLine(text);
    if (line === undefined) continue;
    if (!isPathReadableAtReach(env.vault, rel, TRANSPORT_REACH.remote, new Map())) continue;
    found.set(rel, line);
  }
  const shared = join(env.storeRoot, "shared");
  for (const rel of filesBelow(shared)) {
    const line = privateLine(readFileSync(join(shared, rel), "utf8"));
    if (line !== undefined) found.set(`shared: ${rel}`, line.slice(0, 600));
  }
  return found;
}

/** Collects what each step newly shows, so a finding names the writer that made it. */
export function newlyShown(env: StoreEnv): (step: string) => void {
  const known = new Set(privateWordsShown(env).keys());
  if (known.size > 0) throw new Error(`the fixture itself shows ${[...known].join(", ")}`);
  return (step) => {
    for (const [where, line] of privateWordsShown(env)) {
      if (known.has(where)) continue;
      known.add(where);
      findingsOf(env).push(`${step} -> ${where}: ${line}`);
    }
  };
}

const findings = new WeakMap<StoreEnv, string[]>();

/** The findings {@link newlyShown} collected for this brain. */
export function findingsOf(env: StoreEnv): string[] {
  let list = findings.get(env);
  if (list === undefined) findings.set(env, (list = []));
  return list;
}
