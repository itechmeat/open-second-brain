/**
 * One answer for every tool and every resource: how it is known that it tells a
 * remote reader nothing about a page marked private, nor about one whose mark
 * cannot be read. `remote-reader-census.test.ts` holds both tables to what the
 * server itself lists, in both directions, and runs what they say.
 *
 * - `lists`: a call that names all three marked pages at local reach and must
 *   name none of them below it.
 * - `pages`: a call that names one page itself. Below local reach a marked page
 *   answers word for word like a page that is nowhere; at local reach it does
 *   not, or the comparison would show nothing.
 * - `asks`: calls that answer, for a tool the catalogue only gets an error from;
 *   `silent` says why there is none here.
 * - `test`: the file that covers the tool, where it needs a machine of its own.
 * - `never`: why no answer of this tool can name a page.
 *
 * Whatever a tool says here, the census also makes the calls the catalogue of
 * `tests/helpers/tool-probe-catalogue.ts` holds for it, so a reason under
 * `never` is asked as well as read.
 */

import { MARKS, WORDS, type RemoteReaderVault } from "./remote-reader-fixture.ts";

type Args = Record<string, unknown>;

export interface RemoteReaderAnswer {
  readonly lists?: ReadonlyArray<Args | ((at: RemoteReaderVault) => Args)>;
  readonly pages?: ReadonlyArray<(name: string) => Args>;
  /**
   * The call searches as one who names no visibility tag, and is given no page
   * that carries one: at local reach it meets the unreadable mark alone.
   */
  readonly untaggedOnly?: true;
  readonly asks?: ReadonlyArray<Args>;
  readonly silent?: string;
  readonly test?: string;
  readonly never?: string;
}

const note = (name: string): string => `notes/${name}.md`;
const rule = (name: string): string => `pref-${name}`;
const dataset = (name: string): Args => ({
  version: 1,
  queries: [{ id: "q", query: WORDS, expected: [note(name)] }],
});

const COUNTS = "answers counts, sizes and dates; no field holds a path, an id or a title";
const CALLER_TEXT = "answers from what the caller hands in and opens no page";
const LOCAL_ONLY = "answers at local reach only; below it one fixed sentence stands for all of it";
const SESSIONS = "answers what an agent wrote about its session, and opens no page";
const MACHINE = "answers about the installation, never about a page";

/** A resource read by a fixed address, or one whose address names a page. */
export interface RemoteResourceAnswer {
  readonly lists?: ReadonlyArray<string>;
  readonly pages?: ReadonlyArray<(name: string) => string>;
  readonly never?: string;
}

export const REMOTE_RESOURCE_ANSWERS: Readonly<Record<string, RemoteResourceAnswer>> = {
  "o2b://preferences/active": { lists: ["o2b://preferences/active"] },
  "o2b://lessons": { lists: ["o2b://lessons"] },
  "o2b://digest/latest": { lists: ["o2b://digest/latest"] },
  "o2b://status": { never: COUNTS },
  "o2b://preference/{id}": {
    pages: [
      (name) => `o2b://preference/${rule(name)}`,
      (name) => `o2b://preference/${name}`,
      (name) => `o2b://preference/ret-${name}-old`,
    ],
  },
  "o2b://rule-topic/{slug}": {
    pages: [(name) => `o2b://rule-topic/${name}`],
  },
  "o2b://topic/{id}": { pages: [(name) => `o2b://topic/${name}`] },
  "o2b://log/{date}": { lists: [`o2b://log/${new Date().toISOString().slice(0, 10)}`] },
  "o2b://backlinks/{id}": {
    lists: ["o2b://backlinks/pref-shared"],
    pages: [(name) => `o2b://backlinks/${rule(name)}`],
  },
};

export const REMOTE_READER_ANSWERS: Readonly<Record<string, RemoteReaderAnswer>> = {
  brain_agenda: { never: CALLER_TEXT },
  brain_agent_diff: { lists: [{ mode: "browse" }] },
  brain_agent_query: { lists: [{}] },
  brain_analytics: { lists: [{ view: "timeline" }] },
  brain_anticipatory_context: { lists: [{ session_id: "sess-1" }] },
  brain_append_note: { pages: [(name) => ({ path: note(name), content: "x" })] },
  brain_apply_evidence: {
    pages: [(name) => ({ pref_id: rule(name), artifact: "x", result: "applied" })],
  },
  brain_artifact_get: {
    never: "answers an answer cut short earlier, by the hash of its content",
    silent:
      "only the server that cut the answer has it; a test of the census asks one server twice",
  },
  brain_attestations: { never: COUNTS },
  brain_audit: { test: "brain-audit-reach.test.ts" },
  brain_backlinks: { lists: [{ id: "pref-shared" }], pages: [(name) => ({ id: rule(name) })] },
  brain_benchmark: {
    untaggedOnly: true,
    pages: [(name) => ({ operation: "run", dataset: dataset(name) })],
  },
  brain_board: { never: LOCAL_ONLY, silent: LOCAL_ONLY },
  brain_bridges: { lists: [{ operation: "discover", min_similarity: 0.1, max: 100 }] },
  brain_brief: { lists: [{ view: "morning" }, { view: "digest" }] },
  brain_changes: { never: LOCAL_ONLY },
  brain_claims: { lists: [{ operation: "current" }] },
  brain_clusters: { lists: [{ operation: "run" }] },
  brain_codegraph_report: { never: MACHINE },
  brain_context: { lists: [{}] },
  brain_context_pack: { lists: [{ max_tokens: 20_000 }] },
  brain_context_pack_outcome: { test: "prepared-records-reach.test.ts" },
  brain_context_presets: { never: MACHINE },
  brain_context_receipts: {
    lists: [
      { operation: "summary" },
      ({ prepared }) => ({ operation: "show", id: prepared.pack }),
      ({ prepared }) => ({ operation: "show", id: prepared.preCompress }),
    ],
  },
  brain_create_note: { test: "note-write-reach.test.ts" },
  brain_dead_ends: { lists: [{ operation: "list" }] },
  brain_decision: {
    lists: [{ action: "list" }],
    pages: [(name) => ({ action: "show", slug: name })],
  },
  brain_deep_synthesis: { untaggedOnly: true, lists: [{ topic: WORDS }] },
  brain_delete_by_source: { pages: [(name) => ({ source_file: note(name) })] },
  brain_derive_fact: {
    pages: [
      (name) => ({
        slug: `derived-${name}`,
        topic: "derived",
        principle: "Derived",
        premises: [rule(name)],
        level: "deduced",
      }),
    ],
  },
  brain_design_note: { lists: [{ topic: WORDS }] },
  brain_diarize: { pages: [(name) => ({ entity: name })] },
  brain_distill_source: {
    pages: [
      // Asked once: what the first call files from a marked page is held like the page.
      (name) => ({
        source_path: note(name),
        claims: [{ text: WORDS }, { text: `"${WORDS}"`, block: "^seen" }],
      }),
    ],
  },
  brain_doctor: { lists: [{}] },
  brain_dream: { lists: [{ action: "run", dry_run: true }] },
  brain_dream_owner: { never: MACHINE },
  brain_entity: { lists: [{ view: "list" }], pages: [(name) => ({ view: "get", query: name })] },
  brain_eval: { untaggedOnly: true, pages: [(name) => ({ dataset: dataset(name) })] },
  brain_event_trace: { lists: [{}] },
  brain_expire: { pages: [(name) => ({ id: rule(name), expires: "2030-01-01" })] },
  brain_extract_signals: { never: CALLER_TEXT },
  brain_feedback: { test: "feedback-advisory-reach.test.ts" },
  brain_file_context: { untaggedOnly: true, lists: [{ file_path: "notes/shared.md" }] },
  brain_foresight: { test: "foresight-reach.test.ts" },
  brain_generation_reports: { lists: [{ action: "list" }] },
  brain_health: { lists: [{}] },
  brain_hygiene: {
    test: "hygiene-members-reach.test.ts",
    asks: [{ mode: "scan", detectors: ["tags", "frontmatter-tags", "capture-scope", "freshness"] }],
  },
  brain_idea_discovery: { lists: [{}] },
  brain_idea_lineage: { pages: [(name) => ({ id: rule(name) })] },
  brain_ingest_batch_plan: { lists: [{ source_dir: "notes" }] },
  brain_ingest_source: {
    asks: [
      {
        source_path: "notes/against.md",
        summary: "A summary",
        entities: [{ category: "people", name: "Somebody" }],
      },
    ],
    pages: [
      (name) => ({
        source_path: note(name),
        summary: "A summary",
        entities: [{ category: "people", name: `Somebody ${name}` }],
      }),
      // A count is refused for a page that is nowhere, so for these in the same words.
      (name) => ({
        source_path: note(name),
        summary: "A summary",
        entities: [{ category: "people", name: `Nobody ${name}` }],
        lines_read: 1,
      }),
    ],
  },
  brain_intake_entities: {
    pages: [
      (name) => ({
        source: note(name),
        entities: [{ category: "people", name: `Anybody ${name}` }],
      }),
    ],
  },
  brain_intake_pledges: {
    pages: [
      (name) => ({
        source: note(name),
        pledges: [{ title: "A pledge", due: "2027-01-01", evidence: [WORDS] }],
      }),
    ],
  },
  brain_intent_review: { lists: [{}] },
  brain_intention: {
    lists: [{ operation: "list" }],
    pages: [(name) => ({ operation: "show", scope: name })],
  },
  brain_knowledge_gaps: { never: "answers the words of earlier searches and how often they met" },
  brain_labels: { pages: [(name) => ({ operation: "show", path: note(name) })] },
  brain_lifecycle: { pages: [(name) => ({ action: "tombstone", path: note(name), reason: "r" })] },
  brain_maintenance: {
    never: "status answers the run journal; a run is refused below local reach",
  },
  brain_mcp_landscape: { never: MACHINE },
  brain_memory_bridge: { never: CALLER_TEXT },
  brain_moc_audit: { pages: [(name) => ({ id: rule(name) })] },
  brain_note: { never: CALLER_TEXT },
  brain_note_history: { pages: [(name) => ({ path: note(name) })] },
  brain_note_links: {
    lists: [{ path: "notes/shared.md" }, { path: "pref-shared" }],
    pages: [
      (name) => ({ path: note(name) }),
      (name) => ({ path: name }),
      (name) => ({ path: "notes/linker.md", to: note(name) }),
    ],
  },
  brain_note_lifecycle: {
    pages: [(name) => ({ action: "rename", path: note(name), to: "notes/other.md" })],
  },
  brain_obligation: {
    lists: [{ operation: "list" }],
    pages: [(name) => ({ operation: "show", slug: name })],
  },
  brain_observed_use: {
    never: CALLER_TEXT,
    asks: [{ entries: [{ id: "1:1", path: "notes/shared.md", verdict: "USED" }] }],
  },
  brain_pinned_context: { never: "answers one text the caller's side wrote, and opens no page" },
  brain_pledge: {
    lists: [{ operation: "list" }],
    pages: [(name) => ({ operation: "show", slug: name })],
  },
  brain_pre_compact_extract: {
    never: CALLER_TEXT,
    asks: [{ session_id: "sess-2", turn_start: "1", turn_end: "2", text: `Decision: ${WORDS}` }],
  },
  brain_pre_compress_pack: { lists: [{ top_k: 50 }] },
  brain_procedural_graph: { never: COUNTS },
  brain_procedural_memory: { lists: [{ operation: "list" }] },
  brain_pulse: { never: "answers the board of asks and notices, which holds no page" },
  brain_query: {
    lists: [{ since: "2026-01-01" }],
    pages: [
      (name) => ({ preference: rule(name) }),
      (name) => ({ topic: name }),
      (name) => ({ ids: ["pref-shared", rule(name), `ret-${name}-old`, name] }),
      (name) => ({ preference: rule(name), ids: [`ret-${name}`], topic: name }),
    ],
  },
  brain_read_note: {
    pages: [
      (name) => ({ path: note(name) }),
      (name) => ({ path: note(name), line_start: 9000 }),
      (name) => ({ path: note(name), section: "Absent" }),
      (name) => ({ path: `${note(name)}:L1` }),
    ],
  },
  brain_recall_feedback: { never: CALLER_TEXT },
  brain_recall_gate: { never: CALLER_TEXT },
  brain_recall_telemetry: { lists: [{ operation: "list" }] },
  brain_receipts: { never: COUNTS },
  brain_recurrence: { test: "named-private-record-reach.test.ts" },
  brain_research_report: {
    pages: [
      (name) => ({
        title: `About ${name}`,
        sources: [note(name)],
        findings: [{ statement: "s", sources: [note(name)] }],
      }),
    ],
  },
  brain_retention: { lists: [{ now: "2028-06-01T00:00:00Z" }] },
  brain_retrieval_plan: { never: COUNTS, asks: [{ question: WORDS }] },
  brain_review_candidates: { lists: [{}] },
  brain_route_metrics: { never: COUNTS },
  brain_rules: { test: "brain-rules-reach.test.ts" },
  brain_scaffold_stub: { lists: [{ action: "list" }] },
  brain_search: { untaggedOnly: true, lists: [{ query: "indent source files with tabs" }] },
  brain_search_by_source: { pages: [(name) => ({ source_file: note(name) })] },
  brain_search_expand: {
    test: "search-expand-scopes.test.ts",
    asks: Array.from({ length: 60 }, (_, n) => ({ chunk_id: n + 1 })),
  },
  brain_search_fields: {
    untaggedOnly: true,
    lists: [{ list: "properties", key: "topic" }, { list: "comments" }],
  },
  brain_secrets: { never: MACHINE },
  brain_session_checkpoint: {
    never: CALLER_TEXT,
    asks: [{ session_id: "sess-2", request: WORDS, learnings: [WORDS] }],
  },
  brain_session_describe: { test: "payload-expand.test.ts" },
  brain_session_expand: {
    test: "payload-expand.test.ts",
    silent: "opens a recorded session by its id, and that file records one",
  },
  brain_session_grep: { test: "payload-expand.test.ts" },
  brain_session_summary: { never: SESSIONS },
  brain_settings: { never: MACHINE },
  brain_skill_proposals: { lists: [{ operation: "page_candidates" }] },
  brain_skill_rewrite_status: { test: "private-skills-ways-around.test.ts" },
  brain_sources: { never: COUNTS },
  brain_stale_scan: { lists: [{}] },
  brain_status: { test: "brain-status-reach.test.ts" },
  brain_storage: { never: COUNTS },
  brain_switch_vault: {
    never: MACHINE,
    silent: "answers with the name of a profile the machine has, and the vault here has none",
  },
  brain_tension: { lists: [{ action: "detect" }, { action: "list" }] },
  brain_tiers: { test: "tiers-reach.test.ts" },
  brain_token_impact: { never: COUNTS },
  brain_topic: { test: "brain-topic.test.ts" },
  brain_trigger: { lists: [{ operation: "scan" }, { operation: "list" }] },
  brain_truth: { lists: [{ operation: "events" }, { operation: "slots" }] },
  brain_tune: { test: "lane-private-partition-reach-tune.test.ts" },
  brain_unlinked_mentions: { lists: [{ id: "pref-shared" }] },
  brain_update_note: { pages: [(name) => ({ path: note(name), content: "x" })] },
  brain_watchdog: { never: MACHINE },
  brain_write_batch: {
    pages: [(name) => ({ operations: [{ op: "append_note", path: note(name), content: "x" }] })],
  },
  brain_write_destinations: { lists: [{}], pages: [(name) => ({ path: note(name) })] },
  brain_write_session: { test: "brain-write-session.test.ts" },
  brain_writes: { lists: [{}], pages: [(name) => ({ path: note(name) })] },
  get_skill: {
    pages: [(name) => ({ name }), (name) => ({ name, file_path: "guide.md" })],
  },
  list_skills: { lists: [{}] },
  schema_apply_mutations: { never: MACHINE },
  schema_inspect: { test: "schema-counts-reach.test.ts" },
  second_brain_capabilities: { never: MACHINE },
  second_brain_query: { lists: [{}] },
  second_brain_status: { never: COUNTS },
  second_brain_wiring: { never: MACHINE },
  skills_attach: { lists: [{ query: Object.values(MARKS).join(" "), max_skills: 10 }] },
  tool_hydrate: { never: MACHINE },
  vault_health: { never: COUNTS },
};
