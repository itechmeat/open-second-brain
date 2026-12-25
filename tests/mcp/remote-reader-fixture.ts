/**
 * One vault to ask what a remote reader is told: in every lane a page marked private, one
 * whose mark cannot be read, and one marked private after records about it
 * were prepared; and what this machine prepares about all three while they
 * are readable to it (packs, receipts, outcomes, telemetry, claims, reports).
 */

import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";

import { REMOTE_DENY_VISIBILITY_TOKEN, TRANSPORT_REACH } from "../../src/core/paths/index.ts";
import type { TransportReach } from "../../src/core/paths/index.ts";
import { atomicWriteFileSync } from "../../src/core/fs-atomic.ts";
import { JSONRPC_VERSION, type RequestIdentity } from "../../src/core/serving/index.ts";
import { MCPServer } from "../../src/mcp/server.ts";
import { restrictToOwner, processDirsEnv } from "../../src/core/runtime/index.ts";
import { openPortability } from "../../src/core/brain/portability/index.ts";
import { openSearch } from "../../src/core/search/index.ts";
import { searchOperations } from "../helpers/search-ports.ts";

const { addRecallSource } = await openPortability().groups("recallSources");
const { indexVault, resolveSearchConfig } = await openSearch().groups("index", "config");

/** What the names of the pages of one kind carry; all of one length. */
export const MARKS = {
  reserved: "zzprivatemarkzz",
  unclear: "zzunclearmarkzz",
  reservedLater: "zzreservemarkzz",
} as const;

export type MarkKind = keyof typeof MARKS;
export const MARK_KINDS = Object.keys(MARKS) as ReadonlyArray<MarkKind>;

/** The name of a page that is nowhere, as long as the others. */
export const ABSENT = "zzmissingmarkzz";

/** The name of an open page of every lane that holds private regions, one of them longer than a chunk. */
export const REGION_PAGE = "zzregionpagezz";
/** What only the regions hold: beside a tag, and twice on each line far from both tags. */
export const REGION_WORDS = ["zzneartagzz", "zzdeepinsidezz", "zzhushedzz"] as const;
/** The names only the regions hold: of links that lead nowhere, a label, a tag and a heading. */
export const REGION_NAMES = [
  "zzwikinamezz",
  "zzfilenamezz",
  "zzlabelnamezz",
  "zztagnamezz",
  "zzheadnamezz",
  "zzaliasnamezz",
] as const;
/** What the page says between its regions, and after them. */
export const AFTER_REGION = "zzafterregionzz";
/** The page of the second vault, which stands nowhere in the first. */
export const SECOND_VAULT_PAGE = "zzsecondvaultzz";

/** Words every note holds, so a search and a topic meet all of them. */
export const WORDS = "lattice widgets";

const RESERVED_HEAD = `visibility: [${REMOTE_DENY_VISIBILITY_TOKEN}]`;
/** A mark the parser does not read: the page is held as a private one is. */
const UNCLEAR_HEAD = `"visibility": ${REMOTE_DENY_VISIBILITY_TOKEN}`;

const BRAIN_YAML = `schema_version: 1
schema:
  labels:
    - priority=low
notes:
  read_paths:
    - notes
guardrails:
  derived_fact_synthesis: true
`;

/** The sentence every marked note holds, and the one an open note holds against it. */
const RULE = "Always indent source files with tabs.";
const AGAINST = "Never indent source files with tabs.";

export interface RemoteReaderVault {
  readonly vault: string;
  readonly configPath: string;
  /** Ids of what was prepared here: receipts by kind. */
  readonly prepared: { readonly pack: string; readonly preCompress: string };
  /** Who asks, where a token of the network server says so. */
  readonly identity?: RequestIdentity;
}

const SHARED_TITLE = "Shared Widget Rule";

/** A page of a lane kept by hand: it links, mentions a title and declares a type nobody knows. */
const lanePage = (name: string): string =>
  `---\nschema_type: undeclared-type\n---\n\n# ${name}\n\n[[pref-shared]] ${SHARED_TITLE} ${WORDS}\n<!-- to do -->\n`;

/** A skill of the brain: what it says of itself stands in its body, so a region there would show. */
const skillPage = (name: string): string =>
  `---\nname: ${name}\ntriggers: ${WORDS}\n---\n\n# ${name}\n\n${WORDS} of ${name}\n`;

const retiredPage = (name: string): string =>
  [
    "---",
    "kind: brain-retired",
    `id: ret-${name}`,
    "created_at: 2026-01-01T00:00:00Z",
    "tags: []",
    `topic: ${name}`,
    `principle: Retired ${name}`,
    "retired_at: 2026-01-03T00:00:00Z",
    'retired_by: "[[pref-shared]]"',
    "retired_reason: superseded-by-context",
    "provenance: observed",
    "_status: retired",
    "_evidenced_by: []",
    "---",
    "",
    `Retired rule ${name}.`,
    "",
  ].join("\n");

function addToHead(abs: string, line: string): void {
  writeFileSync(
    abs,
    readFileSync(abs, "utf8").replace("---\n", () => `---\n${line}\n`),
  );
}

/** One commit over the vault, so a page has a history. */
function commitAll(vault: string): void {
  const git = (...args: string[]): void => {
    execFileSync("git", ["-C", vault, "-c", "user.name=F", "-c", "user.email=f@x.io", ...args], {
      // Git reads this spelling on every platform; it cannot open the device
      // path `os.devNull` gives on Windows, and ends before it does anything.
      env: { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null" },
      // What git says goes into the error a failed call throws.
      stdio: ["ignore", "ignore", "pipe"],
    });
  };
  git("init", "-q");
  git("add", "--", "notes");
  git("-c", "commit.gpgsign=false", "commit", "-q", "-m", "Notes");
}

export type ToolAnswer = Record<string, unknown>;

/** Send one JSON-RPC request to a server of this vault at `reach`. */
export async function request(
  at: Pick<RemoteReaderVault, "vault" | "configPath" | "identity">,
  reach: TransportReach,
  method: string,
  params: Record<string, unknown>,
): Promise<{ readonly result?: ToolAnswer; readonly error?: ToolAnswer }> {
  const server = new MCPServer({ vault: at.vault, configPath: at.configPath }, { reach });
  const answer = await server.handleRequest(
    { jsonrpc: JSONRPC_VERSION, id: 1, method, params },
    at.identity,
  );
  return answer as { result?: ToolAnswer; error?: ToolAnswer };
}

/** Call one tool and return the whole answer as it goes over the wire. */
export async function callTool(
  at: Pick<RemoteReaderVault, "vault" | "configPath" | "identity">,
  reach: TransportReach,
  name: string,
  args: Record<string, unknown>,
): Promise<string> {
  return JSON.stringify(await request(at, reach, "tools/call", { name, arguments: args }));
}

/** Every note under `dir`. */
export function markdownFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const abs = join(dir, entry.name);
    if (entry.isDirectory()) return markdownFiles(abs);
    return entry.name.endsWith(".md") ? [abs] : [];
  });
}

/**
 * Put the mark of `kind` on every page whose path carries it. A file beside a
 * `SKILL.md` is left as its author would: the skill alone says that it is private.
 */
function markPages(vault: string, kind: MarkKind): void {
  const line = kind === "unclear" ? UNCLEAR_HEAD : RESERVED_HEAD;
  for (const abs of markdownFiles(vault)) {
    if (!abs.slice(vault.length).includes(MARKS[kind])) continue;
    if (basename(abs) !== "SKILL.md" && existsSync(join(dirname(abs), "SKILL.md"))) continue;
    const text = readFileSync(abs, "utf8");
    if (text.includes(line)) continue;
    const body = text.startsWith("---\n") ? text.slice("---\n".length) : `---\n${text}`;
    writeFileSync(abs, `---\n${line}\n${body}`);
  }
}

/** Links enough for a page to count as a map of others; none of them is there. */
const HUB_LINKS = Array.from({ length: 8 }, (_, n) => `[[a-page-that-is-nowhere-${n}]]`).join(" ");

/** Text with a short region inside a line, a long one, and words of the page around both. */
function regionText(): string {
  const [near, deep, hushed] = REGION_WORDS;
  const [wiki, file, label, tag, head, alias] = REGION_NAMES;
  const line = `${deep} ${hushed} ${WORDS} and more words to fill it.`;
  return [
    HUB_LINKS,
    "",
    `${WORDS} <private>${near} lattice</private> ${AFTER_REGION}`,
    "",
    `<private>${near} lattice [[${wiki}]] [[pref-shared#${head}|${alias}]] [${label}](${file}.md) #9${tag}`,
    `## ${head}`,
    ...Array.from({ length: 120 }, (_, n) => `Line ${n} ${line}`),
    "the end</private>",
    "",
    `${AFTER_REGION} ${WORDS}.`,
    "",
  ].join("\n");
}

type VaultAt = Pick<RemoteReaderVault, "vault" | "configPath">;

export const indexAt = ({ vault, configPath }: VaultAt, embeddings = true): Promise<unknown> =>
  indexVault(
    resolveSearchConfig({
      searchOperations,
      protectToOwner: restrictToOwner,
      platformDirsEnv: processDirsEnv(),
      vault,
      configPath,
    }),
    { embeddings, force: true },
  );

/** The vault described above; with `regions`, an open page of every lane holds private regions too. */
export async function seedRemoteReaderVault(
  root: string,
  { regions = false }: { readonly regions?: boolean } = {},
): Promise<RemoteReaderVault> {
  const vault = join(root, "vault");
  const configPath = join(root, "config.yaml");
  for (const sub of ["preferences", "retired", "inbox", "log"]) {
    mkdirSync(join(vault, "Brain", sub), { recursive: true });
  }
  mkdirSync(join(vault, "notes"), { recursive: true });
  const flags = [
    "context_pack_outcome_enabled",
    "recall_gate_telemetry",
    "token_impact_enabled",
    "generation_reports_enabled",
    "skill_auto_attach",
  ];
  atomicWriteFileSync(
    configPath,
    [
      `vault: ${vault}`,
      ...flags.map((flag) => `${flag}: "true"`),
      "search_semantic_enabled: true",
      "embedding_provider: local",
      "embedding_dimension: 256",
      "",
    ].join("\n"),
  );
  writeFileSync(join(vault, "Brain", "_brain.yaml"), BRAIN_YAML);
  const at = { vault, configPath };
  const local = async (name: string, args: Record<string, unknown>): Promise<ToolAnswer> => {
    const answer = JSON.parse(await callTool(at, TRANSPORT_REACH.local, name, args)) as {
      result?: { isError?: boolean; structuredContent?: ToolAnswer };
    };
    if (answer.result === undefined || answer.result.isError === true) {
      throw new Error(`the fixture could not call ${name}: ${JSON.stringify(answer)}`);
    }
    return answer.result.structuredContent ?? {};
  };
  const note = (name: string, text: string): void =>
    writeFileSync(join(vault, "notes", `${name}.md`), `${text}\n`);

  note("shared", `# Shared\n\n${WORDS} shared\n`);
  note("against", AGAINST);
  await local("brain_feedback", {
    topic: "shared",
    signal: "positive",
    principle: `Keep ${WORDS} shared`,
    force_confirmed: true,
  });
  addToHead(join(vault, "Brain", "preferences", "pref-shared.md"), `title: ${SHARED_TITLE}`);
  await local("brain_feedback", {
    topic: "against",
    signal: "negative",
    principle: AGAINST,
    force_confirmed: true,
  });

  const pages: string[] = MARK_KINDS.map((kind) => MARKS[kind]);
  if (regions) pages.push(REGION_PAGE);
  for (const name of pages) {
    note(
      name,
      `---\nsubject: ${name}\n---\n\n# ${name}\n\n${WORDS} [[shared]] [[pref-shared]] [[missing-${name}]]\n`,
    );
    note(`${name}-rule`, RULE);
    for (const lane of ["procedures", "research", "reports"]) {
      mkdirSync(join(vault, "Brain", lane), { recursive: true });
      writeFileSync(join(vault, "Brain", lane, `${name}.md`), lanePage(name));
    }
    for (const retired of [name, `${name}-old`]) {
      writeFileSync(join(vault, "Brain", "retired", `ret-${retired}.md`), retiredPage(retired));
    }
    await seedLanes(local, name);
    const skill = join(vault, "Brain", "skills", name);
    mkdirSync(skill, { recursive: true });
    writeFileSync(join(skill, "SKILL.md"), skillPage(name));
    if (name !== REGION_PAGE) writeFileSync(join(skill, "guide.md"), `# Guide\n\n${WORDS}\n`);
  }
  await local("brain_procedural_memory", { operation: "reconcile" });
  commitAll(vault);
  markPages(vault, "reserved");
  markPages(vault, "unclear");
  // An open page names all of them, and one page that is nowhere, so a
  // reader who meets a name there cannot tell one from the other.
  const named = [...MARK_KINDS.map((kind) => MARKS[kind]), ABSENT];
  note(
    "linker",
    `# Linker\n\n${WORDS} [[pref-shared]]\n\n${named.map((name) => `[[${name}]] [a](${name}.md)`).join("\n")}`,
  );

  // An older page goes by another id than its file name says.
  for (const kind of MARK_KINDS) {
    const abs = join(vault, "Brain", "preferences", `pref-${MARKS[kind]}.md`);
    writeFileSync(abs, `${readFileSync(abs, "utf8")}\nSee [[pref-shared]] and ${SHARED_TITLE}.\n`);
  }
  for (const abs of markdownFiles(join(vault, "Brain"))) {
    if (!abs.endsWith("-old.md")) continue;
    writeFileSync(abs, readFileSync(abs, "utf8").replace(/^(id: .*)-old$/mu, "$1-renamed"));
  }
  for (const abs of markdownFiles(vault)) {
    if (!abs.slice(vault.length).includes(REGION_PAGE)) continue;
    writeFileSync(abs, `${readFileSync(abs, "utf8")}\n${regionText()}`);
  }
  // The file that says what the vault is for is no note of a lane, and a tool hands it out whole.
  const purpose = `# Purpose\n\n${WORDS} ${MARKS.reserved}\n`;
  writeFileSync(
    join(vault, "VAULT.md"),
    regions ? `# Purpose\n\n${regionText()}` : `---\n${RESERVED_HEAD}\n---\n\n${purpose}`,
  );
  if (regions) await seedSecondVault(root, at);
  await indexAt(at);
  const pack = await local("brain_context_pack", {
    max_tokens: 20_000,
    receipt: true,
    telemetry: true,
    session_id: "sess-1",
    turn_id: "turn-1",
  });
  const preCompress = await local("brain_pre_compress_pack", {
    top_k: 50,
    receipt: true,
    telemetry: true,
    session_id: "sess-1",
  });
  const prepared = {
    pack: String(pack["receipt_id"]),
    preCompress: String(preCompress["receipt_id"]),
  };
  await seedRecords(local, prepared.pack);
  markPages(vault, "reservedLater");
  return { ...at, prepared };
}

/** Another vault the machine searches along, with a page of its own that holds private regions. */
async function seedSecondVault(root: string, at: VaultAt): Promise<void> {
  const vault = join(root, "second");
  mkdirSync(join(vault, "Brain"), { recursive: true });
  mkdirSync(join(vault, "notes"), { recursive: true });
  writeFileSync(join(vault, "Brain", "_brain.yaml"), BRAIN_YAML);
  writeFileSync(join(vault, "notes", `${SECOND_VAULT_PAGE}.md`), `# Second\n\n${regionText()}`);
  addRecallSource(at.configPath, at.vault, "second", vault);
  await indexAt({ vault, configPath: at.configPath });
}

type LocalCall = (name: string, args: Record<string, unknown>) => Promise<ToolAnswer>;

/** One page of every lane that is named by its caller. */
async function seedLanes(local: LocalCall, name: string): Promise<void> {
  await local("brain_append_note", { path: `notes/${name}.md`, content: WORDS });
  await local("brain_feedback", {
    topic: name,
    signal: "positive",
    principle: `Keep ${WORDS} for ${name}`,
    force_confirmed: true,
  });
  await local("brain_feedback", {
    topic: `${name}-old`,
    signal: "positive",
    principle: RULE,
    force_confirmed: true,
    event_time: "2026-01-02T00:00:00Z",
  });
  await local("brain_decision", {
    action: "record",
    title: name,
    chosen: `${WORDS} ${name}`,
    assumption: "holds",
    review_date: "2027-01-01",
  });
  await local("brain_dead_ends", { operation: "record", approach: name, reason: WORDS });
  await local("brain_obligation", { operation: "add", title: name, cadence: "monthly" });
  await local("brain_intention", { operation: "set", scope: name, text: `${WORDS} ${name}` });
  await local("brain_intake_entities", {
    entities: [{ category: "people", name }],
    source: "notes/shared.md",
  });
  await local("brain_pledge", {
    operation: "add",
    title: name,
    due: "2027-01-01",
    slug: name,
    source: `notes/${name}.md`,
    evidence: [WORDS],
  });
  await local("brain_ingest_source", {
    source_path: `notes/${name}.md`,
    summary: `${WORDS} ${name}`,
    entities: [{ category: "projects", name: `${name} project` }],
  });
}

/** Records about the three pages, made while this machine could read them. */
async function seedRecords(local: LocalCall, packId: string): Promise<void> {
  const names = MARK_KINDS.map((kind) => MARKS[kind]);
  await local("brain_anticipatory_context", {
    session_id: "sess-1",
    refresh: true,
    signal_text: WORDS,
  });
  await local("brain_observed_use", {
    session_id: "sess-1",
    entries: names.map((name) => ({
      id: `pref-${name}`,
      path: `Brain/preferences/pref-${name}.md`,
      verdict: "USED",
    })),
  });
  await local("brain_context_pack_outcome", {
    operation: "post",
    sample_id: packId,
    first_pass_success: true,
  });
  await local("brain_search", { query: WORDS, telemetry: true });
  await local("brain_trigger", { operation: "scan" });
  for (const [index, name] of names.entries()) {
    await local("brain_truth", {
      operation: "ingest",
      entity: "probe-entity",
      aspect: `aspect-${index}`,
      value: "a value",
      source: `[[notes/${name}.md]]`,
      sample_id: packId,
    });
    await local("brain_generation_reports", {
      action: "record",
      handoff_kind: "context_pack",
      ref: packId,
      agent: "agent-a",
      prompt: "a prompt",
      enable: true,
      source_refs: [{ id: `pref-${name}`, path: `notes/${name}.md`, kind: "note" }],
    });
    await local("brain_apply_evidence", {
      pref_id: `pref-${name}`,
      artifact: `[[notes/${name}.md]]`,
      result: "applied",
    });
  }
}
