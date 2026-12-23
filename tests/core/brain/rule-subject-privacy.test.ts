/**
 * A project name only private records hold never becomes readable in the
 * `shared` partition (`rule-subject-place.ts`): not in a subject record,
 * not in the reason of a hold or a strike, whatever spelling it is held
 * or written in.
 *
 *  - every spelling a private source holds is masked in a reason, a short
 *    name too;
 *  - a project subject kept in `private` is evidence that its name is
 *    private, so a later classification of the same project stays there;
 *  - the strike of a refused write for a rule the store does not hold yet
 *    names no private project either;
 *  - a generated table of spellings (case, width, accents written apart or
 *    left out, separators, letters apart, invisible characters, the
 *    punctuation around a name) of names held by each private source:
 *    none reaches a shared subject or a shared reason, and an ordinary
 *    word that holds a short name is left as it is.
 */

import { afterEach, beforeEach, describe, expect, test } from "bun:test";

import { classifyRules } from "../../../src/core/rules/rule-classify.ts";
import {
  PRIVATE_PROJECT_WORDS,
  subjectPlacement,
  type SubjectPlacement,
} from "../../../src/core/rules/rule-subject-place.ts";
import { readRuleSubjects } from "../../../src/core/rules/rule-subject-store.ts";
import {
  checkSubject,
  recordSubject,
  RuleSubjectRefusedError,
} from "../../../src/core/rules/rule-subject-write.ts";
import { appendRecords, type AppendInput } from "../../../src/core/store/appender.ts";
import type { StoreRecord } from "../../../src/core/store-engine/index.ts";
import { openStore } from "../../../src/core/store/store-open.ts";
import type { StoreHandle } from "../../../src/core/store/store-handle.ts";
import { newUlid } from "../../../src/core/store/ulid.ts";
import { makeTestStore, type TestStore } from "../../helpers/test-store.ts";
import { records } from "../repairs/helpers.ts";
import { pick, rec, seededRandom } from "../store/fixtures/fold-records.ts";

let ts: TestStore;
let store: StoreHandle;

beforeEach(() => {
  ts = makeTestStore("o2b-subject-privacy-");
  store = openStore({ root: ts.root, device: "test-device" });
});

afterEach(() => ts.cleanup());

function version(partition: "shared" | "private", id: string, principle: string): AppendInput {
  return {
    partition,
    stream: "events",
    kind: "preference-set",
    agent: "t",
    body: { authority: "agent", preference: id, fields: { principle, status: "confirmed" } },
  };
}

function privateTopic(project: string): AppendInput {
  return {
    partition: "private",
    stream: "topics",
    kind: "topic-create",
    agent: "t",
    topic: newUlid(Date.now()),
    body: { authority: "model", title: "t", scope: `project:${project}` },
  };
}

function privateSubject(preference: string, project: string): AppendInput {
  return {
    partition: "private",
    stream: "events",
    kind: "rule-subject",
    agent: "agent-a",
    body: { authority: "agent", preference, about: "project", project },
  };
}

const AGENT = { agent: "agent-b", authority: "agent" as const };

/** The letters and digits of `text`, marks, width and case folded away, as words. */
function words(text: string): string[] {
  return text
    .normalize("NFKD")
    .toLowerCase()
    .normalize("NFKD")
    .split(/[^\p{L}\p{N}]+/u)
    .filter((w) => w !== "");
}

/**
 * Whether `out` still spells `name`: a run of its words whose letters,
 * joined, are the name's letters (`Hidden Lab`, `hidden-lab`,
 * `HiddenLab`, `H.i.d.d.e.n Lab` alike). The masking words are left out.
 */
function spells(out: string, name: string): boolean {
  const target = words(name).join("");
  const list = words(out.replaceAll(PRIVATE_PROJECT_WORDS, " "));
  for (let i = 0; i < list.length; i++) {
    let joined = "";
    for (let j = i; j < list.length && joined.length < target.length; j++) {
      joined += list[j];
      if (joined === target) return true;
    }
  }
  return false;
}

describe("a short private name is masked in every spelling the store holds", () => {
  test("a strike for a shared rule whose private words name a short private project does not name it", () => {
    appendRecords(store, [
      // `ui` is held first, by a private topic; `UI` second, by the subject of a private rule.
      privateTopic("ui"),
      version("private", "pref-screens", "Lay out the screens."),
      privateSubject("pref-screens", "UI"),
      version("shared", "pref-notes", "Keep notes short."),
    ]);
    appendRecords(store, [version("private", "pref-notes", "Keep UI notes short.")]);
    const [out] = classifyRules(
      [{ preference: "pref-notes", about: "person", facet: "working-style" }],
      { ...AGENT, now: new Date() },
    );
    expect(out!.status).toBe("refused");
    const strikes = records(store, "shared").filter((r) => r.kind === "rule-strike");
    expect(strikes.length).toBe(1);
    const reason = String(strikes[0]!.body["reason"]);
    expect(reason).toContain(PRIVATE_PROJECT_WORDS);
    expect(spells(reason, "UI")).toBe(false);
  });
});

/** A feedback write keeps project `Hidden Lab` of shared rule `pref-p` in `private`. */
function feedbackKeepsPrivate(): void {
  appendRecords(store, [version("shared", "pref-p", "Keep the notes short.")]);
  const write = {
    preference: "pref-p",
    subject: { about: "project" as const, project: "Hidden Lab" },
    texts: ["<private>Hidden Lab</private> notes stay short.", "p", ""],
    raw: null,
    agent: "agent-a",
    authority: "agent" as const,
    now: new Date(),
  };
  recordSubject(write, checkSubject(write));
  expect(JSON.stringify(records(store, "shared")).toLowerCase()).not.toContain("hidden");
}

describe("a project subject kept in private is evidence that its name is private", () => {
  test("an agent's later classification of the same project stays out of shared and is unchanged", () => {
    feedbackKeepsPrivate();
    const [out] = classifyRules(
      [{ preference: "pref-p", about: "project", project: "Hidden Lab" }],
      {
        ...AGENT,
        now: new Date(),
      },
    );
    expect(out!.status).toBe("unchanged");
    expect(JSON.stringify(records(store, "shared")).toLowerCase()).not.toContain("hidden");
  });

  test("another spelling of the project in another agent's classification stays out of shared too", () => {
    feedbackKeepsPrivate();
    const [out] = classifyRules(
      [{ preference: "pref-p", about: "project", project: "hidden-lab" }],
      {
        ...AGENT,
        now: new Date(),
      },
    );
    expect(out!.status).toBe("classified");
    expect(JSON.stringify(records(store, "shared")).toLowerCase()).not.toContain("hidden");
  });

  test("a strike for another shared rule whose private words name the project does not name it", () => {
    feedbackKeepsPrivate();
    appendRecords(store, [version("shared", "pref-q", "Keep the review short.")]);
    appendRecords(store, [version("private", "pref-q", "Keep the Hidden Lab review short.")]);
    const [out] = classifyRules(
      [{ preference: "pref-q", about: "person", facet: "working-style" }],
      { ...AGENT, now: new Date() },
    );
    expect(out!.status).toBe("refused");
    const shared = records(store, "shared");
    expect(shared.filter((r) => r.kind === "rule-strike").length).toBe(1);
    expect(JSON.stringify(shared).toLowerCase()).not.toContain("hidden");
  });
});

describe("the strike of a refused write for a rule the store does not hold yet", () => {
  test("names no project only private records hold", () => {
    appendRecords(store, [privateTopic("Hidden Lab")]);
    const write = {
      preference: "pref-new",
      subject: { about: "person" as const, facet: "working-style" as const },
      texts: ["Keep the Hidden Lab notes short.", "new", ""],
      raw: null,
      agent: "agent-a",
      authority: "agent" as const,
      now: new Date(),
    };
    expect(() => checkSubject(write)).toThrow(RuleSubjectRefusedError);
    const strikes = [...records(store, "shared"), ...records(store, "private")].filter(
      (r) => r.kind === "rule-strike",
    );
    expect(strikes.length).toBe(1);
    expect(JSON.stringify(records(store, "shared")).toLowerCase()).not.toContain("hidden");
  });
});

// ----- Names their letters cannot identify ----------------------------------------

/** One symbol, no letter or digit (its general category is a symbol). */
const STAR = String.fromCodePoint(0x2605);
/** A name of three symbols: no letter or digit at all. */
const SYMBOLS = STAR.repeat(3);
/** A name of one symbol outside the basic plane. */
const ONE_SYMBOL = String.fromCodePoint(0x1f680);

test("the names built for these checks hold no letter or digit", () => {
  for (const name of [SYMBOLS, ONE_SYMBOL]) {
    expect(/[\p{L}\p{N}]/u.test(name)).toBe(false);
    expect(/^\p{So}+$/u.test(name)).toBe(true);
  }
});

describe("a name its letters cannot identify keeps exact masking and withholding", () => {
  test("a strike for a shared rule whose private words name a one-letter name with symbols does not name it", () => {
    appendRecords(store, [privateTopic("Q++"), version("shared", "pref-q", "Keep notes short.")]);
    appendRecords(store, [version("private", "pref-q", "Keep Q++ notes short.")]);
    const [out] = classifyRules(
      [{ preference: "pref-q", about: "person", facet: "working-style" }],
      { ...AGENT, now: new Date() },
    );
    expect(out!.status).toBe("refused");
    const strikes = records(store, "shared").filter((r) => r.kind === "rule-strike");
    expect(strikes.length).toBe(1);
    const reason = String(strikes[0]!.body["reason"]);
    expect(reason).toContain(PRIVATE_PROJECT_WORDS);
    expect(reason.toLowerCase()).not.toContain("q++");
    // The letter alone is no spelling of the name.
    const placement = readRuleSubjects()!.placement;
    expect(placement.reasonFor("pref-q", "refused: it holds the letter Q")).toBe(
      "refused: it holds the letter Q",
    );
  });

  test("a project named only by symbols that a private topic holds stays out of shared", () => {
    appendRecords(store, [
      privateTopic(SYMBOLS),
      privateTopic(ONE_SYMBOL),
      version("shared", "pref-s", "Keep notes short."),
      version("shared", "pref-o", "Keep the log short."),
      version("shared", "pref-t", "Keep the review short."),
    ]);
    appendRecords(store, [version("private", "pref-t", `Keep the ${SYMBOLS} review short.`)]);
    const outs = classifyRules(
      [
        { preference: "pref-s", about: "project", project: SYMBOLS },
        { preference: "pref-o", about: "project", project: ONE_SYMBOL },
        { preference: "pref-t", about: "person", facet: "working-style" },
      ],
      { ...AGENT, now: new Date() },
    );
    expect(outs.map((o) => o.status)).toEqual(["classified", "classified", "refused"]);
    const shared = JSON.stringify(records(store, "shared"));
    expect(shared).not.toContain(STAR);
    expect(shared).not.toContain(ONE_SYMBOL);
    expect(records(store, "private").filter((r) => r.kind === "rule-subject").length).toBe(2);
  });
});

// ----- A generated table of spellings ---------------------------------------------

/** The names a private source holds, in the spelling it holds them. */
const HELD = [
  "Hidden Lab",
  "UI",
  "Équipe Rouge",
  "Café Noir",
  "Q++",
  "Q",
  SYMBOLS,
  ONE_SYMBOL,
] as const;

/** Whether the letters and digits of `name` identify it: two or more of them. */
function identifiable(name: string): boolean {
  return words(name).join("").length >= 2;
}

/**
 * Whether `out` still holds `name` as written (compatibility forms and
 * invisible characters folded; case too, unless the name is one
 * character), with no letter or digit glued to a letter or digit at its
 * ends. The masking words are left out.
 */
function holdsExactly(out: string, name: string): boolean {
  const one = [...name.normalize("NFKC")].length === 1;
  const fold = (t: string): string => {
    const n = t.normalize("NFKC").replaceAll(/\p{Cf}/gu, "");
    return one ? n : n.toLowerCase();
  };
  const text = fold(out.replaceAll(PRIVATE_PROJECT_WORDS, " "));
  const target = fold(name);
  for (let at = text.indexOf(target); at >= 0; at = text.indexOf(target, at + 1)) {
    const before = Array.from(text.slice(0, at)).at(-1);
    const after = Array.from(text.slice(at + target.length))[0];
    if (letterOrDigit(Array.from(target)[0]) && letterOrDigit(before)) continue;
    if (letterOrDigit(Array.from(target).at(-1)) && letterOrDigit(after)) continue;
    return true;
  }
  return false;
}

function letterOrDigit(c: string | undefined): boolean {
  return c !== undefined && /[\p{L}\p{N}]/u.test(c);
}

/** Text that holds no spelling of `name`, though it may hold part of it. */
const ORDINARY: Readonly<Record<string, ReadonlyArray<string>>> = {
  UI: ["refused: it holds a build step", "a suite of quiet tools"],
  "Q++": ["refused: it holds the letter Q", "a Q and a + apart"],
  Q: ["Quiet tools stay", "refused: it holds a link"],
  [SYMBOLS]: [`a ${STAR} rating`, "refused: it holds a link"],
  [ONE_SYMBOL]: ["refused: it holds a link"],
};

/** Answers that hold no spelling of `name`, so a rule about them is shown. */
const ORDINARY_ANSWERS: Readonly<Record<string, ReadonlyArray<string>>> = {
  UI: ["Build"],
  "Q++": ["Quality"],
  Q: ["Quality"],
};

/** Where a private-only name is held. */
const SOURCES = [
  "a private topic's project",
  "the subject of a rule only private holds",
  "the subject in private of a rule shared shows",
  "the rule's own private words",
] as const;

const WIDE_SPACE = String.fromCodePoint(0x3000);
const ZERO_WIDTH_SPACE = String.fromCodePoint(0x200b);
const NO_BREAK_SPACE = String.fromCodePoint(0xa0);
const QUOTES_OPEN = String.fromCodePoint(0xab);
const QUOTES_CLOSE = String.fromCodePoint(0xbb);

/** The full-width form of every printable ASCII character (the ideographic space for a space). */
function wide(text: string): string {
  return [...text]
    .map((c) => {
      const cp = c.codePointAt(0)!;
      if (cp === 0x20) return WIDE_SPACE;
      return cp >= 0x21 && cp <= 0x7e ? String.fromCodePoint(cp + 0xfee0) : c;
    })
    .join("");
}

const CASES: ReadonlyArray<(t: string) => string> = [
  (t) => t,
  (t) => t.toLowerCase(),
  (t) => t.toUpperCase(),
  (t) => [...t].map((c, i) => (i % 2 === 0 ? c.toUpperCase() : c.toLowerCase())).join(""),
];
const SEPARATORS = [" ", "-", "_", ".", "", " - ", "/"] as const;
/** The separators a name's words take where its letters cannot identify it. */
const NAME_SEPARATORS = [" ", "-", "_", ".", "", " - "] as const;
const MARKS: ReadonlyArray<(t: string) => string> = [
  (t) => t,
  // Accents written apart: each letter, then its combining mark.
  (t) => t.normalize("NFD"),
  // Accents left out.
  (t) => t.normalize("NFD").replaceAll(/\p{M}/gu, ""),
];
const WRAPS: ReadonlyArray<readonly [string, string]> = [
  ["", ""],
  ["(", ")"],
  [`${QUOTES_OPEN}${NO_BREAK_SPACE}`, `${NO_BREAK_SPACE}${QUOTES_CLOSE}`],
  ['"', '"'],
  ["'", "'"],
  ["[", "]"],
  ["", "."],
  ["", ","],
  ["", ":"],
  ["*", "*"],
  ["`", "`"],
];

/** One spelling of `name`, every choice taken from `rng`. */
function spelling(rng: () => number, name: string): string {
  const sep = pick(rng, identifiable(name) ? SEPARATORS : NAME_SEPARATORS);
  // The words apart, or every letter apart.
  const parts = rng() < 0.2 ? [...name.replaceAll(" ", "")] : name.split(" ");
  let out = pick(rng, MARKS)(pick(rng, CASES)(parts.join(sep)));
  if (rng() < 0.5) out = wide(out);
  if (rng() < 0.3) {
    const cs = [...out];
    out = cs[0]! + ZERO_WIDTH_SPACE + cs.slice(1).join("");
  }
  const [open, close] = pick(rng, WRAPS);
  return `${open}${out}${close}`;
}

const REASONS: ReadonlyArray<(name: string) => string> = [
  (n) => `refused: it names the project ${n}`,
  (n) =>
    `held back: it names the project ${n}; a personal project the store knows stands on About ` +
    "me only with the owner's own sentence naming it in raw",
  (n) => n,
  (n) => `it names ${n}, and ${n} again`,
];

/** The placement of a store in which `source` holds `name`, and nothing in `shared` names it. */
function placementOf(source: (typeof SOURCES)[number], name: string): SubjectPlacement {
  let clock = 1_700_000_000_000;
  const at = (): number => (clock += 1000);
  const set = (id: string, principle: string): StoreRecord =>
    rec({
      physical: at(),
      kind: "preference-set",
      body: { authority: "agent", preference: id, fields: { principle, status: "confirmed" } },
    });
  const subject = (id: string): StoreRecord =>
    rec({
      physical: at(),
      kind: "rule-subject",
      body: { authority: "agent", preference: id, about: "project", project: name },
    });
  const shared = [set("pref-shown", "Keep the notes short."), set("pref-other", "Lead with it.")];
  const held: StoreRecord[] =
    source === "a private topic's project"
      ? [
          rec({
            physical: at(),
            kind: "topic-create",
            body: { authority: "model", title: "t", scope: `project:${name}` },
          }),
        ]
      : source === "the subject of a rule only private holds"
        ? [set("pref-private", "Lay out the screens."), subject("pref-private")]
        : source === "the subject in private of a rule shared shows"
          ? [subject("pref-other")]
          : [set("pref-shown", `Keep the ${name} notes short.`)];
  return subjectPlacement([...shared, ...held], new Set(held.map((r) => r.id)));
}

describe("no spelling of a private-only name reaches shared", () => {
  test("generated spellings of names held by every private source", () => {
    const rng = seededRandom(20_261_212);
    const leaks: string[] = [];
    for (const name of HELD) {
      for (const source of SOURCES) {
        const placement = placementOf(source, name);
        const tried = [name, ...Array.from({ length: 300 }, () => spelling(rng, name))];
        for (const answer of tried) {
          const at = placement.subjectPartition("pref-shown", {
            about: "project",
            project: answer,
          });
          if (at !== "private") leaks.push(`${source}: subject ${JSON.stringify(answer)} -> ${at}`);
          // The reasons a record gives name only the projects the store knows,
          // never words of a rule, so a name only those hold reaches no reason.
          if (source === "the rule's own private words") continue;
          for (const reason of REASONS) {
            const out = placement.reasonFor("pref-shown", reason(answer));
            const left = identifiable(name) ? spells(out, name) : holdsExactly(out, name);
            if (left) leaks.push(`${source}: reason ${JSON.stringify(out)}`);
          }
        }
        // Text that holds only part of a name (a short name inside an
        // ordinary word, one letter of a name with symbols) is left as it is.
        for (const text of ORDINARY[name] ?? []) {
          const out = placement.reasonFor("pref-shown", text);
          if (out !== text) leaks.push(`${source}: changed ${JSON.stringify(out)}`);
        }
        for (const project of ORDINARY_ANSWERS[name] ?? []) {
          const at = placement.subjectPartition("pref-shown", { about: "project", project });
          if (at !== "shared") leaks.push(`${source}: ${project} -> ${at}`);
        }
      }
    }
    expect(leaks).toEqual([]);
  }, 30_000);
});
