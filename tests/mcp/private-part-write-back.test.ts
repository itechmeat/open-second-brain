/**
 * A caller that is shown a placeholder for a private part of a page cannot
 * write the placeholder, or anything else, over that part. Below local reach
 * no tool replaces a text that holds one; at local reach only a text with the
 * placeholder in the part's place is refused. That no other call of the server
 * takes a private part away is asked by `remote-reader-census.test.ts`.
 */

import { beforeEach, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { TRANSPORT_REACH, type TransportReach } from "../../src/core/paths/index.ts";
import { pinHome, tempDirs } from "../helpers/temp-dir.ts";
import { callTool, markdownFiles } from "./remote-reader-fixture.ts";

pinHome("o2b-write-back-");
const makeTemp = tempDirs();
const { local, remote } = TRANSPORT_REACH;

const SECRET = "zzkeptwordzz";
const REGION = `<private>\n${SECRET} and more\n</private>`;
const HEAD = "---\nplace: <private>zzkeptwordzz street</private>\nkind: trip\n---\n";
const TRIP = `# Trip\n\nBook the hotl.\n\n${REGION}\n\nPack a coat.\n`;
const SHOWN = "# Trip\n\nBook the hotel.\n\n***PRIVATE***\n\nPack a coat.\n";
const NOTE = "notes/trip.md";

type Args = Record<string, unknown>;
let at: { vault: string; configPath: string };

beforeEach(() => {
  const root = makeTemp("o2b-write-back-");
  const vault = join(root, "vault");
  at = { vault, configPath: join(root, "config.yaml") };
  for (const dir of ["notes", "Brain"]) mkdirSync(join(vault, dir), { recursive: true });
  writeFileSync(at.configPath, `vault: ${vault}\n`);
  writeFileSync(
    join(vault, "Brain", "_brain.yaml"),
    "schema_version: 1\nnotes:\n  read_paths:\n    - notes\nschema:\n  labels:\n    - status=draft\n",
  );
  writeFileSync(join(vault, NOTE), HEAD + TRIP);
});

const read = (rel: string): string => readFileSync(join(at.vault, rel), "utf8");

interface Answer {
  readonly text: string;
  readonly refused: boolean;
  readonly body: Args;
}

async function call(reach: TransportReach, name: string, args: Args): Promise<Answer> {
  const text = await callTool(at, reach, name, args);
  const { result } = JSON.parse(text) as {
    result?: { isError?: boolean; structuredContent?: Args };
  };
  const refused = result === undefined || result.isError === true;
  return { text, refused, body: result?.structuredContent ?? {} };
}

/** Put a private part at the end of every page under `Brain/` that has none. */
function addRegions(): string[] {
  return markdownFiles(join(at.vault, "Brain")).map((abs) => {
    const text = readFileSync(abs, "utf8");
    if (!text.includes(SECRET)) writeFileSync(abs, `${text}\n${REGION}\n`);
    return abs;
  });
}

function expectHeld({ text, refused }: Answer): void {
  expect(refused, text).toBe(true);
  expect(text).toContain("private_parts_held");
  expect(text).toContain("marked private");
  expect(text).not.toContain(SECRET);
}

describe("below local reach", () => {
  const session = { kind: "artifact", target: "Brain/reports/trip.md" };
  const ARTIFACT = `---\nkind: brain-report\ntitle: Trip\n---\n\n${SHOWN}`;
  const claims = (text: string): Args => ({ source_path: "notes/other.md", claims: [{ text }] });
  const report = (statement: string): Args => ({
    title: "Trip",
    sources: ["notes/other.md"],
    findings: [{ statement, sources: ["notes/other.md"] }],
  });
  const ingest = (summary: string): Args => ({
    source_path: "notes/other.md",
    summary,
    entities: [{ category: "people", name: "Somebody" }],
  });

  test.each<[string, string, Args]>([
    ["a note", "brain_update_note", { path: NOTE, content: SHOWN }],
    ["a note, with another text", "brain_update_note", { path: NOTE, content: "x" }],
    ["a note, with what the part says", "brain_update_note", { path: NOTE, content: TRIP }],
    [
      "a frontmatter value",
      "brain_update_note",
      { path: NOTE, frontmatter: { place: "***PRIVATE***" } },
    ],
    [
      "a note of a batch",
      "brain_write_batch",
      { operations: [{ op: "update_note", path: NOTE, content: SHOWN }] },
    ],
  ])("the text of %s stays", async (_, name, args) => {
    expectHeld(await call(remote, name, args));
    expect(read(NOTE)).toBe(HEAD + TRIP);
  });

  test.each<[string, string, Args, Args]>([
    [
      "an intention",
      "brain_intention",
      { operation: "set", scope: "trip", text: "first" },
      { operation: "set", scope: "trip", text: "second" },
    ],
    ["a distillation", "brain_distill_source", claims("first"), claims("second")],
    ["a report", "brain_research_report", report("first"), report("second")],
    ["a source summary", "brain_ingest_source", ingest("first"), ingest("second")],
    [
      "the pinned text",
      "brain_pinned_context",
      { operation: "write", content: "first" },
      { operation: "write", content: "second" },
    ],
    [
      "the pinned text, cleared",
      "brain_pinned_context",
      { operation: "write", content: "first" },
      { operation: "clear" },
    ],
    [
      "the pinned text, in part",
      "brain_pinned_context",
      { operation: "write", content: "first" },
      { operations: [{ op: "replace", find: SECRET.slice(0, 6), replace: "" }] },
    ],
  ])("%s is not written again", async (_, name, first, second) => {
    const made = await call(remote, name, first);
    expect(made.refused, made.text).toBe(false);
    const before = addRegions().map((abs) => [abs, readFileSync(abs, "utf8")] as const);
    const again = await call(remote, name, second);
    expect(again.refused, again.text).toBe(true);
    expect(again.text).toContain("private_parts_held");
    expect(again.text).toContain("marked private");
    for (const [abs, text] of before.filter(([abs]) => !abs.includes("log"))) {
      expect(readFileSync(abs, "utf8"), abs).toBe(text);
    }
  });

  test("a replacement in the pinned text gets one answer, whatever it looks for", async () => {
    await call(local, "brain_pinned_context", { operation: "write", content: "open" });
    addRegions();
    const [present, absent] = await Promise.all(
      [SECRET, "zznowhere"].map((find) =>
        call(remote, "brain_pinned_context", {
          operations: [{ op: "replace", find, replace: "" }],
        }),
      ),
    );
    expect(present?.text).toContain("marked private");
    expect(present?.text).toBe(absent?.text ?? "");
  });

  test("a write session neither opens on such a page nor commits over one", async () => {
    mkdirSync(join(at.vault, "Brain", "reports"), { recursive: true });
    const page = join(at.vault, session.target);
    writeFileSync(page, "# Trip\n\nopen\n");
    const opened = await call(remote, "brain_write_session", {
      op: "open",
      ...session,
      intent: "overwrite",
    });
    expect(opened.refused, opened.text).toBe(false);
    writeFileSync(page, TRIP);
    const submit = { op: "submit", session_id: opened.body["session_id"], text: ARTIFACT };
    const submitted = await call(remote, "brain_write_session", submit);
    expect(submitted.text).toContain("marked private");
    expect(readFileSync(page, "utf8")).toBe(TRIP);
    const late = await call(remote, "brain_write_session", {
      op: "open",
      ...session,
      intent: "overwrite",
    });
    expect(late.text).toContain("marked private");
    expect(late.refused).toBe(true);
  });

  test.each<[string, string, Args]>([
    ["outcome", "outcome", { action: "outcome", slug: "go", outcome: "It worked" }],
    ["rationale", "rate", { action: "rate", slug: "go", rating: 4, rationale: "Because" }],
  ])("the %s of a decision stays when it holds a part", async (field, _, change) => {
    const first = { action: "record", title: "Go", chosen: "We go" };
    expect((await call(remote, "brain_decision", first)).refused).toBe(false);
    const again = { action: "rate", slug: "go", rating: 3, rationale: "open" };
    expect((await call(remote, "brain_decision", again)).refused).toBe(false);
    const outcome = { action: "outcome", slug: "go", outcome: "open" };
    expect((await call(remote, "brain_decision", outcome)).refused).toBe(false);
    const page = "Brain/decisions/decision-go.md";
    const marked = read(page).replace(
      new RegExp(`^${field}: .*$`, "m"),
      `${field}: "seen <private>${SECRET}</private>"`,
    );
    expect(marked).toContain(SECRET);
    writeFileSync(join(at.vault, page), marked);
    expectHeld(await call(remote, "brain_decision", change));
    expect(read(page)).toBe(marked);
    // The rating alone replaces no text.
    const rated = await call(remote, "brain_decision", { action: "rate", slug: "go", rating: 5 });
    expect(rated.refused, rated.text).toBe(false);
    expect(read(page)).toContain(SECRET);
  });

  const QUOTE = "I will send the plan";
  test.each<[string, string, ReadonlyArray<Args>, Args]>([
    [
      "a label",
      "brain_labels",
      [],
      { operation: "assign", path: NOTE, dimension: "status", value: "draft" },
    ],
    [
      "the end of a pledge",
      "brain_pledge",
      [
        {
          operation: "add",
          title: "Send",
          due: "2027-01-01",
          source: "notes/other.md",
          evidence: [QUOTE],
        },
      ],
      { operation: "fulfill", slug: "send" },
    ],
    [
      "the outcome of a decision",
      "brain_decision",
      [
        {
          action: "record",
          title: "Go",
          chosen: "We go",
          assumption: "Sun",
          review_date: "2027-01-01",
        },
      ],
      { action: "outcome", slug: "go", outcome: "It worked" },
    ],
  ])("%s is written and keeps the part", async (_, name, first, then) => {
    writeFileSync(join(at.vault, "notes", "other.md"), `# Other\n\n${QUOTE}.\n`);
    for (const args of first) {
      // oxlint-disable-next-line no-await-in-loop -- the calls build on one brain
      const made = await call(remote, name, args);
      expect(made.refused, made.text).toBe(false);
    }
    const pages = [...addRegions(), join(at.vault, NOTE)];
    const { refused, text } = await call(remote, name, then);
    expect(refused, text).toBe(false);
    for (const page of pages) expect(readFileSync(page, "utf8"), page).toContain(REGION);
  });

  test("text is still added, and a page without a private part is still written", async () => {
    const added = await call(remote, "brain_append_note", { path: NOTE, content: "Take a map." });
    expect(added.refused, added.text).toBe(false);
    expect(read(NOTE)).toContain(REGION);
    expect(read(NOTE)).toContain("Take a map.");
    const other = await call(remote, "brain_update_note", {
      path: NOTE,
      frontmatter: { kind: "tour" },
    });
    expect(other.refused, other.text).toBe(false);
    writeFileSync(join(at.vault, "notes", "open.md"), "# Open\n");
    const open = { path: "notes/open.md", content: "New text." };
    expect((await call(remote, "brain_update_note", open)).refused).toBe(false);
    expect(existsSync(join(at.vault, "notes", "open.md"))).toBe(true);
  });
});

describe("at local reach", () => {
  test("the placeholder is not written over the part", async () => {
    expectHeld(await call(local, "brain_update_note", { path: NOTE, content: SHOWN }));
    expectHeld(
      await call(local, "brain_update_note", {
        path: NOTE,
        frontmatter: { place: "***PRIVATE***" },
      }),
    );
    expect(read(NOTE)).toBe(HEAD + TRIP);
  });

  test("the pinned text is changed around the part as the refusal says", async () => {
    await call(local, "brain_pinned_context", { operation: "write", content: "open" });
    const page = addRegions().find((abs) => abs.endsWith("pinned.md"))!;
    const content = `closed\n\n${REGION}`;
    const held = await call(local, "brain_pinned_context", { operation: "write", content });
    expectHeld(held);
    expect(held.text).toContain("`replace`");
    expect(held.text).toContain("`append`");
    for (const operation of [
      { op: "replace", find: "open", replace: "closed" },
      { op: "append", content: "added" },
    ]) {
      // oxlint-disable-next-line no-await-in-loop -- the second follows the first
      const done = await call(local, "brain_pinned_context", { operations: [operation] });
      expect(done.refused, done.text).toBe(false);
    }
    const text = readFileSync(page, "utf8");
    for (const part of ["closed", "added", REGION]) expect(text).toContain(part);
  });

  test("the owner changes the part, drops it, and may name the placeholder", async () => {
    for (const content of [
      TRIP.replace("hotl", "hotel"),
      TRIP.replace("and more", "and less"),
      `${TRIP.replace("and more", "and less")}\nA reader is shown ***PRIVATE*** there.\n`,
      "Nothing left.",
      SHOWN,
    ]) {
      const { refused, text } = await call(local, "brain_update_note", { path: NOTE, content });
      expect(refused, text).toBe(false);
    }
  });
});
