/**
 * What a merge of two rules counts as lost: dates in digits, numbers and
 * names of two or more capitalised words, and nothing that is only another
 * spelling. Each case is the plan of a merge through the rules door, over two
 * rules that hold the texts. The property builds both texts from the same details, so the
 * expected answer is known without reading the reader.
 */
import { afterAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as fc from "fast-check";

import { defaultConfigPath } from "../../../src/core/config.ts";
import { openRules } from "../../../src/core/rules/index.ts";
import { processDirsEnv } from "../../../src/core/runtime/index.ts";
import { checkProperty } from "../../helpers/check-property.ts";
import { testRulePolicy } from "../../helpers/rule-policy.ts";

// Each case of the property writes four rules.
setDefaultTimeout(60_000);

const rules = await openRules().groups("lifecycle", "preferences");
const vault = mkdtempSync(join(tmpdir(), "o2b-merge-details-"));
for (const folder of ["preferences", "retired", "log"]) {
  mkdirSync(join(vault, "Brain", folder), { recursive: true });
}
afterAll(() => rmSync(vault, { recursive: true, force: true }));

const host = {
  policy: testRulePolicy,
  platformDirsEnv: processDirsEnv(),
  configPath: defaultConfigPath(),
};

function write(slug: string, principle: string): void {
  rules.writePreference(
    vault,
    {
      slug,
      topic: "one-topic",
      principle,
      created_at: "2026-11-01T00:00:00Z",
      unconfirmed_until: "2026-11-30T00:00:00Z",
      status: "confirmed",
      evidenced_by: [],
    },
    { ...host, overwrite: true },
  );
}

/** What the plan of a merge of two rules with these texts says would be lost. */
function missingDetails(kept: string, dropped: string): ReadonlyArray<string> {
  write("keep", kept);
  write("drop", dropped);
  return rules.mergePreferences(vault, "pref-keep", "pref-drop", {
    ...host,
    now: new Date("2026-11-03T10:00:00Z"),
    dryRun: true,
    dropDetails: true,
  }).dropped_details;
}

const SEED = 20261225;
const RUNS = 120;

describe("what the kept text does not hold", () => {
  test.each([
    [
      "a date, a name and a limit",
      "Keep one import batch at 5,000 rows",
      "Keep one import batch at 5000 rows; from 2027-01-15 ask Ada Lovelace above 7500",
      ["2027-01-15", "Ada Lovelace", "7500"],
    ],
    [
      "accented words",
      "la réunion est ouverte",
      "la réunion du 15.01.2027 avec Élodie Dupont",
      ["15.01.2027", "Élodie Dupont"],
    ],
    ["an initial", "ask Ada", "please ask Ada K. Lovelace", ["Ada K. Lovelace"]],
    ["a longer version", "run Bun 1.5", "run Bun 1.5.0", ["1.5.0"]],
    ["another address", "the host 10.0.0.1", "the host 10.0.0.2", ["10.0.0.2"]],
    ["another decimal mark", "at most 1,5", "at most 1.5", ["1.5"]],
    ["a year out of a date", "since 2027-01-15", "since 2027", ["2027"]],
    ["a digit for a word", "keep one line", "keep 1 line", ["1"]],
    ["a detail named twice", "wait", "wait 30 s, then 30 s more", ["30"]],
    ["another tool at the start", "Run it with Node", "Use Bun", ["Use Bun"]],
    ["the sign", "keep below 5", "keep below -5", ["-5"]],
    ["the sign behind a true minus", "keep below 5", "keep below \u22125", ["-5"]],
    ["the decimal point", "a ratio of 5", "a ratio of .5", [".5"]],
    ["a decimal part after a comma", "au plus 1 234,50", "au plus 1 234", ["1 234"]],
    ["a name behind a colon", "Region: South Korea", "Region: North Korea", ["North Korea"]],
  ])("%s", (_name, kept, dropped, missing) => {
    expect(missingDetails(kept, dropped)).toEqual(missing);
  });
});

describe("another spelling is no loss", () => {
  test.each([
    ["thousands by comma and by space", "wait 10,000 ms", "wait 10 000 ms"],
    ["thousands by a narrow space", "wait 10000 ms", "wait 10\u202f000 ms"],
    ["thousands with decimals", "at 1,234,567.5", "at 1'234'567.5"],
    ["a unit beside the number", "5GB", "5 GB"],
    ["wide digits", "at 5000", "at \uff15\uff10\uff10\uff10"],
    ["a verb before a name", "approved by Ada Lovelace", "Ask Ada Lovelace"],
    ["a verb before one word", "run it with bun", "Use Bun"],
    ["letter case and white space", "avec élodie  dupont", "avec Élodie Dupont"],
    ["a composed letter", "avec E\u0301lodie Dupont", "avec Élodie Dupont"],
    ["the apostrophe", "ask Shane O'Neil", "ask Shane O\u2019Neil"],
    ["capitals on two lines", "use it", "use Foo\nBar"],
    ["a year before a count", "in 2027 for 100 people", "in 2027 100 people"],
    ["thousands with a decimal comma", "au plus 1234,50", "au plus 1 234,50"],
    ["a figure below one", "a ratio of 0.5", "a ratio of .5"],
    ["a range", "between 3 and 5", "between 3-5"],
    ["a name behind an apostrophe", "sur avis d'Ada Lovelace", "sur avis d'Ada Lovelace"],
    ["a possessive in the kept rule", "with Ada Lovelace's team", "with Ada Lovelace"],
    ["a possessive in the dropped rule", "with Ada Lovelace", "with Ada Lovelace\u2019s team"],
    ["a name behind a hyphen", "ask the pre-Friday Team", "ask the pre-Friday Team"],
  ])("%s", (_name, kept, dropped) => {
    expect(missingDetails(kept, dropped)).toEqual([]);
  });

  test("what a private region loses is said without its words, once", () => {
    const dropped = "wait 30 s <private>ask Ada Lovelace above 7500</private>";
    expect(missingDetails("wait", dropped)).toEqual(["30", "a private detail"]);
    expect(missingDetails("wait 30 s above 7500, ask Ada Lovelace", dropped)).toEqual([]);
  });

  test("the tags of a private region are no words of the rule", () => {
    const kept = "approved by Ada Lovelace";
    expect(missingDetails(kept, "<private>Ask Ada Lovelace</private>")).toEqual([]);
    expect(missingDetails(kept, '<private note="Q3 2027">Ada Lovelace</private>')).toEqual([]);
    expect(missingDetails("ask Lovelace", "ask <private>Ada Lovelace</private>")).toEqual([
      "a private detail",
    ]);
    expect(missingDetails("ask Ada", "ask Ada <private>Lovelace</private>")).toEqual([
      "a private detail",
    ]);
  });

  test("a detail everyone could read is not held by a private region", () => {
    expect(missingDetails("wait <private>30 s</private>", "wait 30 s")).toEqual(["30"]);
  });

  test("the open part of a name that goes on in a private region is read for itself", () => {
    const dropped = "ask Ada Bee <private>Lovelace</private>";
    expect(missingDetails("ask", dropped)).toEqual(["Ada Bee", "a private detail"]);
    expect(missingDetails("ask <private>Ada Bee Lovelace</private>", dropped)).toEqual(["Ada Bee"]);
  });

  test.each([
    "api_key=Zq83hf7291Kd0b5512xT",
    "ghp_" + "16C7e42F292c6912E7710c838347Ae178B4a",
    "https://bob:pw7291x55@example.org/",
  ])("a missing secret is said without a part of it: %#", (secret) => {
    const dropped = `wait 30 s with ${secret}`;
    expect(missingDetails("wait", dropped)).toEqual(["30", "a private detail"]);
    expect(missingDetails(dropped, dropped)).toEqual([]);
  });

  test.each([
    ["Lovelace decides.", "Ada Lovelace decides. <private>Then ask Ada Lovelace</private>"],
    ["by pre-Friday Team", "by pre-Friday Team <private>pay Friday Team</private>"],
    ["build 10.01.20/5", "build 10.01.20/5 <private>until 10.01.20</private>"],
  ])("a private detail counts beside an open one of the same writing: %s", (kept, dropped) => {
    expect(missingDetails(kept, dropped)).toEqual(["a private detail"]);
  });

  test("a private region whose open tag is not closed still loses nothing in silence", () => {
    const dropped = "wait <private ask Grace Hopper above 98765</private>";
    expect(missingDetails("wait", dropped)).toEqual(["a private detail"]);
  });

  test("a long run of dots before many names is read in one go", () => {
    const names = "Ada Bee y ".repeat(1_500);
    const started = performance.now();
    expect(missingDetails("wait", `${".".repeat(15_000)}x ${names}`)).toEqual(["Ada Bee"]);
    expect(performance.now() - started).toBeLessThan(5_000);
  });

  test("a name that goes on behind a hyphen is another name", () => {
    expect(missingDetails("from Mary Smith-Jones", "from Mary Smith")).toEqual(["Mary Smith"]);
    for (const dropped of ["by Marie Smith", "by -Marie Smith"]) {
      expect(missingDetails("by Anne-Marie Smith", dropped)).toEqual(["Marie Smith"]);
    }
  });

  test.each(["offset:-5", "keep [x,-5]", "x\u2265-5", "a/-5"])("the sign in %s", (dropped) => {
    expect(missingDetails(dropped.replace("-", ""), dropped)).toEqual(["-5"]);
  });

  test("a word inside another one is not the name", () => {
    expect(missingDetails("see Adam Lovelaces", "see Adam Lovelace")).toEqual(["Adam Lovelace"]);
  });
});

type Kind = "date" | "number" | "name";

interface Detail {
  readonly kind: Kind;
  /** As the dropped rule writes it, which is how a refusal names it. */
  readonly dropped: string;
  readonly kept: string;
}

const SEPARATORS = ["", ",", " ", "'", "\u202f"] as const;
const LETTERS = [..."abcdefghijklmnoprstuvwxyzéèçô"];

function grouped(value: number, separator: string): string {
  return String(value).replace(/\B(?=(?:\d{3})+$)/g, separator);
}

const upperFirst = (word: string): string => word.charAt(0).toUpperCase() + word.slice(1);

const lowerWord = fc
  .array(fc.constantFrom(...LETTERS), { minLength: 3, maxLength: 8 })
  .map((letters) => letters.join(""));

const numberDetail = fc
  .record({
    value: fc.integer({ min: 1000, max: 9_999_999 }),
    dropped: fc.constantFrom(...SEPARATORS),
    kept: fc.constantFrom(...SEPARATORS),
  })
  .map(({ value, dropped, kept }) => ({
    key: String(value),
    detail: {
      kind: "number" as const,
      dropped: grouped(value, dropped),
      kept: grouped(value, kept),
    },
  }));

const dateDetail = fc
  .record({
    year: fc.integer({ min: 1970, max: 2099 }),
    month: fc.integer({ min: 1, max: 12 }),
    day: fc.integer({ min: 1, max: 28 }),
    yearFirst: fc.boolean(),
  })
  .map(({ year, month, day, yearFirst }) => {
    const [mm, dd] = [String(month).padStart(2, "0"), String(day).padStart(2, "0")];
    const date = yearFirst ? `${year}-${mm}-${dd}` : `${dd}.${mm}.${year}`;
    return { key: date, detail: { kind: "date" as const, dropped: date, kept: date } };
  });

const nameDetail = fc
  .record({
    words: fc.array(lowerWord, { minLength: 2, maxLength: 3 }),
    kept: fc.constantFrom("as written", "lower", "upper"),
  })
  .map(({ words, kept }) => {
    const name = words.map(upperFirst).join(" ");
    let spelled = name;
    if (kept === "lower") spelled = name.toLowerCase();
    if (kept === "upper") spelled = name.toUpperCase();
    return { key: name, detail: { kind: "name" as const, dropped: name, kept: spelled } };
  });

/** Details of which none stands inside another one. */
const details = fc
  .uniqueArray(fc.oneof(numberDetail, dateDetail, nameDetail), {
    minLength: 1,
    maxLength: 6,
    selector: ({ key }) => key,
  })
  .filter((all) =>
    all.every((one) =>
      all.every((other) => one === other || !` ${other.key} `.includes(` ${one.key} `)),
    ),
  )
  .map((all) => all.map(({ detail }): Detail => detail));

/** The details with an ordinary word before each, so no two of them touch. */
function sentence(words: ReadonlyArray<string>): string {
  return ["demander", ...words.map((word) => `avec ${word}`)].join(" puis ");
}

const cases = details.chain((all) =>
  fc.record({
    all: fc.constant(all),
    order: fc.shuffledSubarray([...all], { minLength: all.length, maxLength: all.length }),
    lost: fc.nat({ max: all.length - 1 }),
  }),
);

type Case = typeof cases extends fc.Arbitrary<infer T> ? T : never;

/** Kept with every detail nothing is missing; without one, exactly that one is. */
function holds(reader: typeof missingDetails, counts?: Record<Kind, number>) {
  return ({ all, order, lost }: Case): void => {
    const dropped = sentence(all.map((detail) => detail.dropped));
    expect(reader(sentence(order.map((detail) => detail.kept)), dropped)).toEqual([]);
    const gone = all[lost]!;
    if (counts !== undefined) counts[gone.kind] += 1;
    const rest = order.filter((detail) => detail !== gone).map((detail) => detail.kept);
    expect(reader(sentence(rest), dropped)).toEqual([gone.dropped.normalize("NFKC")]);
  };
}

describe("every text", () => {
  test("a kept text with all details loses none, and one without a detail loses exactly that", async () => {
    const counts: Record<Kind, number> = { date: 0, number: 0, name: 0 };
    await fc.assert(fc.property(cases, holds(missingDetails, counts)), {
      seed: SEED,
      numRuns: RUNS,
    });
    for (const count of Object.values(counts)) expect(count).toBeGreaterThanOrEqual(10);
  });

  test("the property reports a reader that does not compare names", async () => {
    const withoutNames: typeof missingDetails = (kept, dropped) =>
      missingDetails(kept, dropped).filter((detail) => /\p{Nd}/u.test(detail));
    const run = await checkProperty(fc.property(cases, holds(withoutNames)), {
      seed: SEED,
      numRuns: RUNS,
    });
    expect(run.failed).toBe(true);
    const [found] = run.counterexample!;
    expect(found.all[found.lost]!.kind).toBe("name");
  });
});
