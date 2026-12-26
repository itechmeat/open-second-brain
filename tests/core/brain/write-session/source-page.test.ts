/**
 * A write session adds no second page of a source. The session is refused when
 * its text calls itself a source page of a document that has a page under any
 * name, at the submit and again where the approved text is written. Citing the
 * source, rewriting its page and merging onto a page stay possible. Held on a
 * machine whose pages are files and on one whose pages are in the store.
 */
import * as fc from "fast-check";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, setDefaultTimeout, test } from "bun:test";

import { defaultConfigPath, readDeviceId } from "../../../../src/core/config.ts";
import { openNotes } from "../../../../src/core/brain/notes/index.ts";
import type {
  SourcePageLookup,
  WriteSessionEnvelope,
  WriteSessionIntent,
} from "../../../../src/core/brain/notes/index.ts";
import { ingestSource, primarySourcePage } from "../../../../src/core/sources/ingest/ingest.ts";
import { sourceIdentity } from "../../../../src/core/sources/intake/source-trust.ts";
import { sourceIdentityHash } from "../../../../src/core/sources/provenance/provenance.ts";
import { withPrivateWithheld } from "../../../../src/core/store/caller-reach.ts";
import { laneEntryInPrivate } from "../../../../src/core/store/lane-entry-store.ts";
import {
  lanePageExists,
  readLaneText,
  writeLanePage,
} from "../../../../src/core/store/lane-pages.ts";
import { LaneEntryWithheldError } from "../../../../src/core/store/lane-reach-guard.ts";
import { formatFrontmatter, locateSuffixedTitleStem } from "../../../../src/core/vault.ts";
import { loadMarkdownNeutralizeMode, processDirsEnv } from "../../../../src/core/runtime/index.ts";
import { checkProperty } from "../../../helpers/check-property.ts";
import { CLI_SPAWN_BUDGET_MS } from "../../../helpers/cli-timeout.ts";
import { SNAPSHOT_GATE } from "../../../helpers/destructive-effects.ts";
import { testRulePolicy } from "../../../helpers/rule-policy.ts";
import { makeLaneEnv, type LaneEnv, type LaneMode } from "../../lanes/fixtures/lane-env.ts";

const {
  WriteSessionRequestError,
  abandonSession,
  approveSession,
  dispatchSubmit,
  noSourcePageNamed,
  openArtifactSession,
  openPanelSession,
  readWriteSession,
  sessionNamesSourcePage,
  submitToPanelSession,
} = await openNotes().session();

const { resolveMarkdownNeutralizeModeForProcess } = await loadMarkdownNeutralizeMode();

// Each case builds a machine, and the law builds dozens of small vaults on one.
setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

const NOW = "2026-11-20T10:00:00.000Z";
const KIND = "brain-source";
const SOURCE = "Articles/a.md";
const TARGET = "Brain/reports/second/copy.md";
/** The folders a session may write to. */
const LANES = [
  "Brain/notes",
  "Brain/reports",
  "Brain/distillations",
  "Brain/sources",
  "Brain/decisions/panels",
];
const MODES: ReadonlyArray<LaneMode> = ["legacy", "store"];

const envs: LaneEnv[] = [];
afterEach(() => {
  // The last one first: each gives back the environment it found.
  for (const env of envs.splice(0).toReversed()) env.cleanup();
});

function machine(mode: LaneMode): LaneEnv {
  const env = makeLaneEnv(mode, "o2b-ws-source-page-");
  envs.push(env);
  return env;
}

const sourcePage = (source: string, more: Record<string, string> = {}): string =>
  formatFrontmatter({ kind: KIND, source_path: source, ...more }, "# Summary\n\nWhat it says.");

const report = (source: string): string =>
  formatFrontmatter({ kind: "report" }, `# Report\n\nAs [[${source}]] says.`);

/** A page another writer left at `rel`, under a name no ingest would choose. */
function writePage(vault: string, rel: string, source: string, more: Record<string, string> = {}) {
  const fields = { kind: KIND, source_path: source, ...more };
  writeLanePage(vault, join(vault, rel), fields, "# Held\n", { overwrite: true });
}

const policyWith = (primary: SourcePageLookup) => ({
  ...testRulePolicy,
  primarySourcePage: primary,
});

interface Run {
  readonly target?: string;
  readonly intent?: WriteSessionIntent;
  readonly review?: boolean;
  readonly retryCap?: number;
}

function open(vault: string, run: Run = {}): string {
  return openArtifactSession(vault, {
    readDeviceId,
    agent: "fixture-agent",
    targetPath: run.target ?? TARGET,
    intent: run.intent ?? "create",
    requireReview: run.review === true,
    now: NOW,
    ...(run.retryCap !== undefined ? { retryCap: run.retryCap } : {}),
  }).session_id;
}

const submit = (
  vault: string,
  sessionId: string,
  artifact: string,
  primary: SourcePageLookup = primarySourcePage,
): WriteSessionEnvelope =>
  dispatchSubmit(vault, {
    configPath: defaultConfigPath(),
    sessionId,
    text: artifact,
    now: NOW,
    policy: policyWith(primary),
  });

const approve = (
  vault: string,
  sessionId: string,
  primary: SourcePageLookup = primarySourcePage,
): WriteSessionEnvelope =>
  approveSession(vault, { sessionId, now: NOW, policy: policyWith(primary) }, defaultConfigPath());

const codes = (env: WriteSessionEnvelope): string[] => env.errors.map((e) => e.code);

function takeIn(vault: string): string {
  return ingestSource(
    vault,
    {
      sourcePath: SOURCE,
      summary: "What the article says.",
      extraction: { entities: [], relations: [] },
    },
    SNAPSHOT_GATE,
    {
      policy: testRulePolicy,
      agent: "fixture-agent",
      now: new Date(NOW),
      readMarkdownNeutralizeMode: resolveMarkdownNeutralizeModeForProcess,
      platformDirsEnv: processDirsEnv(),
    },
  ).summaryPath;
}

/** Whether anything stands at `rel`, in the store or as a file. */
const occupied = (vault: string, rel: string): boolean =>
  lanePageExists(vault, join(vault, rel)) || existsSync(join(vault, rel));

describe.each([...MODES])("a source page of a session, pages as on a %s machine", (mode) => {
  test("a second page of a source taken in is refused and the page is named", () => {
    const { vault } = machine(mode);
    const page = takeIn(vault);
    const env = submit(vault, open(vault), sourcePage(`./${SOURCE}`));
    expect(env.status).toBe("needs-correction");
    expect(env.attempts_left).toBe(2);
    expect(codes(env)).toEqual(["source-has-page"]);
    expect(env.errors[0]!.message).toContain(page);
    expect(env.errors[0]!.message).toContain("cite the source");
    expect(env.errors[0]!.message).toContain("open a session on");
    expect(occupied(vault, TARGET)).toBe(false);
    expect(existsSync(join(vault, "Brain", "reports", "second"))).toBe(false);
  });

  test.each(LANES)("a page in a folder of %s is a page of its source", (lane) => {
    const { vault } = machine(mode);
    const held = `${lane}/aside/other-name.md`;
    writePage(vault, held, SOURCE);
    const target = lane === "Brain/reports" ? "Brain/notes/second.md" : TARGET;
    const env = submit(vault, open(vault, { target }), sourcePage(SOURCE));
    expect(codes(env)).toEqual(["source-has-page"]);
    expect(env.errors[0]!.message).toContain(held);
  });

  test("the last attempt ends the session as any other refused text does", () => {
    const { vault } = machine(mode);
    writePage(vault, "Brain/sources/other-name.md", SOURCE);
    const env = submit(vault, open(vault, { retryCap: 1 }), sourcePage(SOURCE));
    expect([env.status, codes(env)]).toEqual(["failed", ["source-has-page"]]);
  });

  test("the way on that a refused approval names can be taken in the same session", () => {
    const { vault } = machine(mode);
    const id = open(vault, { review: true });
    submit(vault, id, sourcePage(SOURCE));
    takeIn(vault);
    expect(approve(vault, id).status).toBe("needs-correction");
    expect(submit(vault, id, report(SOURCE)).status).toBe("needs-review");
    expect(approve(vault, id).status).toBe("done");
  });

  test.each([1, 3])("the record of a refusal names no page (%d attempts)", (retryCap) => {
    const { vault } = machine(mode);
    const page = takeIn(vault);
    const id = open(vault, { retryCap });
    const env = submit(vault, id, sourcePage(SOURCE));
    expect(env.errors[0]!.message).toContain(page);
    if (retryCap > 1) expect(env.prompt).toContain(page);
    const { session } = readWriteSession(vault, id, NOW);
    expect(session!.lastErrors.map((error) => error.code)).toEqual(["source-has-page"]);
    expect(session!.lastErrors[0]!.message).toContain("cite the source");
    expect(JSON.stringify(session)).not.toContain(page);
  });

  test("a page that cites the source is committed", () => {
    const { vault } = machine(mode);
    takeIn(vault);
    expect(submit(vault, open(vault), report(SOURCE)).status).toBe("done");
    const named = formatFrontmatter({ kind: "report", source_path: SOURCE }, "# Report");
    const target = "Brain/reports/named.md";
    expect(submit(vault, open(vault, { target }), named).status).toBe("done");
  });

  test("the source page itself is rewritten", () => {
    const { vault } = machine(mode);
    const target = takeIn(vault);
    const id = open(vault, { target, intent: "overwrite" });
    expect(submit(vault, id, sourcePage(`./${SOURCE}`)).status).toBe("done");
  });

  test("one of two pages that exist is rewritten", () => {
    const { vault } = machine(mode);
    takeIn(vault);
    const target = "Brain/sources/zz-double.md";
    writePage(vault, target, `Articles/../${SOURCE}`);
    const id = open(vault, { target, intent: "overwrite" });
    expect(submit(vault, id, sourcePage(SOURCE)).status).toBe("done");
  });

  test("a page that appears while the session waits refuses the approval", () => {
    const { vault } = machine(mode);
    const id = open(vault, { review: true });
    expect(submit(vault, id, sourcePage(SOURCE)).status).toBe("needs-review");
    const page = takeIn(vault);
    const env = approve(vault, id);
    expect([env.status, codes(env)]).toEqual(["needs-correction", ["source-has-page"]]);
    expect(env.errors[0]!.message).toContain(page);
    expect(env.errors[0]!.message).toContain("cite the source");
    expect(env.errors[0]!.message).not.toContain("abandon");
    expect(occupied(vault, TARGET)).toBe(false);
    expect(existsSync(join(vault, "Brain", "reports", "second"))).toBe(false);
    expect(() => approve(vault, id)).toThrow("not awaiting review");
    expect(abandonSession(vault, { sessionId: id, now: NOW }).status).toBe("failed");
  });

  test("a merge is judged by the text it leaves", () => {
    const { vault } = machine(mode);
    const page = takeIn(vault);
    const onPage = open(vault, { target: page, intent: "merge" });
    expect(submit(vault, onPage, sourcePage(SOURCE)).status).toBe("done");
    const plain = "Brain/reports/plain.md";
    writeLanePage(vault, join(vault, plain), { kind: "report" }, "# Plain\n");
    const onOther = open(vault, { target: plain, intent: "merge" });
    expect(submit(vault, onOther, sourcePage(SOURCE)).status).toBe("done");
    const onNothing = open(vault, { intent: "merge" });
    expect(codes(submit(vault, onNothing, sourcePage(SOURCE)))).toEqual(["source-has-page"]);
  });

  test("a source page without a source to compare is committed as before", () => {
    const { vault } = machine(mode);
    takeIn(vault);
    const heads = ["", "source_path:\n", 'source_path: "  "\n', `source_path: [${SOURCE}]\n`];
    for (const [at, head] of heads.entries()) {
      const id = open(vault, { target: `Brain/reports/no-source-${at}.md` });
      const text = `---\nkind: ${KIND}\n${head}---\n\n# Summary\n`;
      expect([head, submit(vault, id, text).status]).toEqual([head, "done"]);
    }
  });

  test("the first page of a source is committed, beside pages of other sources", () => {
    const { vault } = machine(mode);
    takeIn(vault);
    writePage(vault, "Brain/sources/address.md", "https://example.org/a");
    for (const [at, source] of ["Articles/b.md", "https://example.org/a#part"].entries()) {
      const id = open(vault, { target: `Brain/sources/first-${at}.md` });
      expect([source, submit(vault, id, sourcePage(source)).status]).toEqual([source, "done"]);
    }
  });

  test("a decision panel never asks for a source page", () => {
    const { vault } = machine(mode);
    const policy = policyWith(noSourcePageNamed);
    let env = openPanelSession(vault, {
      readDeviceId,
      agent: "fixture-agent",
      topic: "Keep one page",
      personas: ["technical"],
      requireReview: true,
      now: NOW,
    });
    for (const text of ["Feasible.", sourcePage(SOURCE)]) {
      const input = { sessionId: env.session_id, text, now: NOW, policy };
      env = submitToPanelSession(vault, input, defaultConfigPath());
    }
    expect(env.status).toBe("needs-review");
    expect(sessionNamesSourcePage(vault, { sessionId: env.session_id, now: NOW })).toBe(false);
    expect(approve(vault, env.session_id, noSourcePageNamed).status).toBe("done");
  });
});

describe("a source page the caller may not read", () => {
  const HELD = "Brain/sources/closed-title.md";
  /** The envelope without the name of its session. */
  const shape = ({ session_id: _id, ...rest }: WriteSessionEnvelope) => rest;

  test("refuses nothing on a machine of files and is not named", () => {
    const answers = [false, true].map((closed) => {
      const { vault } = machine("legacy");
      if (closed) writePage(vault, HELD, SOURCE, { visibility: "private" });
      const primary: SourcePageLookup = (at, claim) =>
        primarySourcePage(at, claim, (rel) => rel !== HELD);
      return withPrivateWithheld(true, () => {
        const id = open(vault, { review: true });
        return [
          shape(submit(vault, id, sourcePage(SOURCE), primary)),
          shape(approve(vault, id, primary)),
        ];
      });
    });
    expect(answers[1]).toEqual(answers[0]!);
    expect(answers[0]!.map((env) => env.status)).toEqual(["needs-review", "done"]);
  });

  test("a page the caller may read is named, the closed one beside it is not", () => {
    for (const mode of MODES) {
      const { vault } = machine(mode);
      writePage(vault, HELD, SOURCE, { visibility: "private" });
      writePage(vault, "Brain/sources/open-title.md", SOURCE);
      const primary: SourcePageLookup = (at, claim) =>
        primarySourcePage(at, claim, (rel) => rel !== HELD);
      const env = withPrivateWithheld(true, () =>
        submit(vault, open(vault), sourcePage(SOURCE), primary),
      );
      expect(codes(env)).toEqual(["source-has-page"]);
      expect(JSON.stringify(env)).toContain("open-title");
      expect(JSON.stringify(env)).not.toContain("closed-title");
    }
  });

  test("in the private partition of the store refuses with the fixed answer and records nothing", () => {
    const { vault } = machine("store");
    const waiting = withPrivateWithheld(true, () => {
      const id = open(vault, { review: true });
      expect(submit(vault, id, sourcePage(SOURCE)).status).toBe("needs-review");
      return id;
    });
    writePage(vault, HELD, SOURCE, { visibility: "private" });
    expect(laneEntryInPrivate(vault, join(vault, HELD))).toBe(true);
    withPrivateWithheld(true, () => {
      const target = "Brain/reports/third.md";
      const id = open(vault, { target });
      const before = [id, waiting].map((at) => readWriteSession(vault, at, NOW));
      expect(() => submit(vault, id, sourcePage(SOURCE))).toThrow(LaneEntryWithheldError);
      expect(() => approve(vault, waiting)).toThrow(LaneEntryWithheldError);
      expect([id, waiting].map((at) => readWriteSession(vault, at, NOW))).toEqual(before);
      expect(occupied(vault, target) || occupied(vault, TARGET)).toBe(false);
    });
  });
});

describe("what a caller asks before it hands in its operations", () => {
  test("only a text that ends up as a source page names one", () => {
    const { vault } = machine("legacy");
    const page = "Brain/sources/held.md";
    writePage(vault, page, SOURCE);
    const asked = (run: Run, artifact: string): boolean =>
      sessionNamesSourcePage(vault, { sessionId: open(vault, run), artifact, now: NOW });
    expect(asked({}, sourcePage(SOURCE))).toBe(true);
    expect(asked({}, report(SOURCE))).toBe(false);
    expect(asked({}, "no frontmatter")).toBe(false);
    expect(asked({}, `---\nkind: ${KIND}\n---\n\n# No source\n`)).toBe(false);
    expect(asked({ target: page, intent: "merge" }, report(SOURCE))).toBe(true);
    expect(asked({ target: page, intent: "overwrite" }, report(SOURCE))).toBe(false);
    expect(sessionNamesSourcePage(vault, { sessionId: "ws-absent", artifact: "x" })).toBe(false);
  });

  test("a session asked all the same is refused by name and stays as it was", () => {
    const { vault } = machine("legacy");
    const id = open(vault);
    const before = readWriteSession(vault, id, NOW);
    let thrown: unknown;
    try {
      submit(vault, id, sourcePage(SOURCE), noSourcePageNamed);
    } catch (err) {
      thrown = err;
    }
    expect(thrown).toBeInstanceOf(WriteSessionRequestError);
    expect(thrown).toMatchObject({ errors: [{ code: "source-page-unasked" }] });
    expect(readWriteSession(vault, id, NOW)).toEqual(before);
  });
});

// ----- The law --------------------------------------------------------------

/** The documents of one world; each world of a machine has its own, so none sees the pages of another. */
const documentsOf = (world: number): ReadonlyArray<string> => [
  `Articles/w${world}-a.md`,
  `Articles/w${world}-b.md`,
];
/** Every way to write the path of one document that has one identity. */
const SPELLINGS: ReadonlyArray<(doc: string) => string> = [
  (doc) => doc,
  (doc) => `./${doc}`,
  (doc) => `Articles/../${doc}`,
  (doc) => `[[${doc}]]`,
  (doc) => `[[./${doc}#Part|Title]]`,
];

/** The page an ingest gives `source`. */
function ingestPage(vault: string, source: string): string {
  const identity = sourceIdentity(vault, source);
  const hash = sourceIdentityHash([identity]).slice(0, 12);
  return `Brain/sources/src-${locateSuffixedTitleStem(identity, hash, () => false).stem}.md`;
}

/** Places a session may write to: two an ingest would choose and three it would not. */
const placesOf = (vault: string, world: number): ReadonlyArray<string> => [
  ...documentsOf(world).map((doc) => ingestPage(vault, doc)),
  `Brain/sources/w${world}-other-name.md`,
  `Brain/sources/w${world}/nested.md`,
  `Brain/notes/w${world}-aside.md`,
];

const place = fc.nat({ max: 4 });
const page = fc.record({
  at: place,
  doc: fc.nat({ max: 1 }),
  spelling: fc.nat({ max: SPELLINGS.length - 1 }),
});
const world = fc.record({
  before: fc.uniqueArray(page, { selector: (p) => p.at, maxLength: 3 }),
  target: place,
  intent: fc.constantFrom<WriteSessionIntent>("create", "overwrite", "merge"),
  review: fc.boolean(),
  /** What the text calls itself: a source page, or a report on the source. */
  source: fc.boolean(),
  text: page,
  meanwhile: fc.option(page, { nil: null }),
});
type World = typeof world extends fc.Arbitrary<infer T> ? T : never;

const counters = (): Record<string, number> => ({
  "refused at the submit": 0,
  "refused at the approval": 0,
  "another spelling": 0,
  "another name": 0,
  "a page of another document beside": 0,
  "a report beside a page": 0,
  "a page rewritten": 0,
  "a double rewritten": 0,
});

/**
 * The law over one session: it is refused exactly when its text would become
 * one more source page of its document, and then no page is added or changed.
 * `number` tells the worlds of one vault apart.
 */
function holds(
  vault: string,
  number: number,
  w: World,
  primary: SourcePageLookup,
  seen: Record<string, number>,
): boolean {
  const documents = documentsOf(number);
  const places = placesOf(vault, number);
  type Page = World["text"];
  const pages = new Map<string, Page>();
  const put = (p: Page): void => {
    writePage(vault, places[p.at]!, SPELLINGS[p.spelling]!(documents[p.doc]!));
    pages.set(places[p.at]!, p);
  };
  for (const p of w.before) put(p);
  const target = places[w.target]!;
  const own = documents[w.text.doc]!;
  const text = w.source ? sourcePage(SPELLINGS[w.text.spelling]!(own)) : report(own);

  const expected = (stage: "submit" | "approval"): string[] => {
    const held = pages.get(target);
    const taken = held !== undefined && w.intent === "create" ? ["target-exists"] : [];
    const merged = w.intent === "merge" && held !== undefined;
    const written = w.source ? w.text.doc : null;
    const becomes = merged ? held.doc : written;
    if (becomes === null) {
      if ([...pages.values()].some((p) => p.doc === w.text.doc))
        seen["a report beside a page"]! += 1;
      return taken;
    }
    const others = [...pages].filter(([rel, p]) => rel !== target && p.doc === becomes);
    if (held?.doc === becomes) {
      if (taken.length === 0) seen["a page rewritten"]! += 1;
      if (taken.length === 0 && others.length > 0) seen["a double rewritten"]! += 1;
      return taken;
    }
    if (others.length === 0) {
      if (pages.size > 0) seen["a page of another document beside"]! += 1;
      return taken;
    }
    seen[`refused at the ${stage}`]! += 1;
    if (others.every(([, p]) => p.spelling !== w.text.spelling)) seen["another spelling"]! += 1;
    if (others.every(([rel]) => rel !== ingestPage(vault, own))) seen["another name"]! += 1;
    // The commit answers with the first reason, the submit with all.
    return stage === "approval" && taken.length > 0 ? taken : ["source-has-page", ...taken];
  };
  const texts = (): string =>
    JSON.stringify(
      places.map((rel) => [readLaneText(vault, join(vault, rel)), existsSync(join(vault, rel))]),
    );
  const refused = (got: WriteSessionEnvelope, want: string[], was: string): boolean =>
    got.status === "needs-correction" && codes(got).join() === want.join() && texts() === was;

  const id = open(vault, { target, intent: w.intent, review: w.review });
  const atSubmit = expected("submit");
  const was = texts();
  const submitted = submit(vault, id, text, primary);
  if (atSubmit.length > 0) return refused(submitted, atSubmit, was);
  if (!w.review) return submitted.status === "done";
  if (submitted.status !== "needs-review" || texts() !== was) return false;
  if (w.meanwhile !== null) put(w.meanwhile);
  const atApproval = expected("approval");
  const still = texts();
  const approved = approve(vault, id, primary);
  return atApproval.length > 0 ? refused(approved, atApproval, still) : approved.status === "done";
}

/**
 * Worlds held on every run, so that no counter hangs on the draw: a page under
 * another name and spelling, one that appears while the session waits, a double
 * that is rewritten, a report beside the page, a page of another document, a
 * page in a folder of its own and one outside the folder of the source pages.
 */
const RARE: ReadonlyArray<[World]> = (() => {
  const at = (place: number, spelling: number) => ({ at: place, doc: 0, spelling });
  const plain: World = {
    before: [],
    target: 4,
    intent: "create",
    review: true,
    source: true,
    text: at(0, 0),
    meanwhile: null,
  };
  return [
    [{ ...plain, before: [at(2, 1)] }],
    [{ ...plain, meanwhile: at(2, 1) }],
    [{ ...plain, before: [at(4, 1), at(3, 2)], intent: "overwrite", meanwhile: at(0, 0) }],
    [{ ...plain, before: [at(0, 0)], source: false }],
    [{ ...plain, before: [{ at: 1, doc: 1, spelling: 0 }], review: false }],
    [{ ...plain, before: [at(3, 1)] }],
    [{ ...plain, before: [at(4, 1)], target: 2 }],
  ];
})();

/** The lookup of the product, blind to the pages `unseen` matches. */
const passingOver =
  (unseen: RegExp): SourcePageLookup =>
  (vault, claim) =>
    primarySourcePage(vault, claim, (rel) => !unseen.test(rel));

const RUNS = { seed: 20261225, numRuns: 16 };

/** The law over many worlds of one machine. */
function law(mode: LaneMode, primary: SourcePageLookup, seen = counters()) {
  const { vault } = machine(mode);
  let number = 0;
  return fc.property(world, (w) => holds(vault, (number += 1), w, primary, seen));
}

describe("no session adds a second page of a source", () => {
  test.each([...MODES])(
    "whatever the spelling, the name and the moment, on a %s machine",
    async (mode) => {
      const seen = counters();
      const run = await checkProperty(law(mode, primarySourcePage, seen), {
        ...RUNS,
        examples: [...RARE],
      });
      expect(run.counterexample).toBeNull();
      expect(Object.entries(seen).filter(([, count]) => count === 0)).toEqual([]);
    },
  );

  test.each<[string, SourcePageLookup]>([
    [
      "compares the path a page would have",
      (vault, claim) => {
        const rel = ingestPage(vault, claim.sourcePath);
        return rel !== claim.targetPath && lanePageExists(vault, join(vault, rel)) ? rel : null;
      },
    ],
    [
      "lets a double refuse its own rewrite",
      (vault, claim) =>
        primarySourcePage(vault, { ...claim, targetPath: "Brain/notes/no-such-page.md" }),
    ],
    ["never finds a page", () => null],
    ["passes over the pages in folders of their own", passingOver(/^Brain\/sources\/.+\//)],
    ["looks among the source pages only", passingOver(/^Brain\/(?!sources\/)/)],
  ])("the law catches a check that %s", async (_name, faulty) => {
    const run = await checkProperty(law("legacy", faulty), {
      ...RUNS,
      examples: [...RARE],
      endOnFailure: true,
    });
    expect(run.failed).toBe(true);
  });

  test("the name an ingest gives is the one the first fault looks for", () => {
    const { vault } = machine("legacy");
    expect(takeIn(vault)).toBe(ingestPage(vault, SOURCE));
  });
});
