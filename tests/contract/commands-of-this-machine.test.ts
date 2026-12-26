/**
 * The rule that a machine runs only the commands it names itself, held by
 * lists: which source files start a process and where each takes its program
 * from, which files hand a program to one that starts it, which files make a
 * `MachineCommand`, and every setting of a brain with what its value is.
 *
 * The compiler holds the start of a shell: it takes a `MachineCommand` and no
 * plain text. A file these lists do not name yet fails here; whoever adds it
 * says where its program comes from. "configuration of this machine" is a
 * program a setting names, and such a setting is read from the machine's own
 * configuration or environment, never from `policy/settings-*`.
 */
import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join, relative, sep } from "node:path";

import ts from "typescript-api";

import { BOARD_SETTINGS, machineCommand } from "../../src/core/paths/index.ts";
import { shellArgv } from "../../src/core/reliability/command-bridge.ts";
import { isOperatorOnlySetting, MACHINE_COMMAND_SETTINGS } from "../../src/core/store/constants.ts";

const REPO = join(import.meta.dir, "..", "..");

const [{ brainConfigKnownKeys }, { STORE_NATIVE_SETTINGS }, settingsKeys] = await Promise.all(
  ["validate.ts", "settings-names.ts", "settings-keys.ts"].map(
    (file) => import(join(REPO, "src", "core", "brain", "policy", file)),
  ),
);
const { brainKeyHome } = settingsKeys;
const BRAIN_COMMAND_SETTINGS: ReadonlyArray<{ readonly name: string }> =
  settingsKeys.BRAIN_COMMAND_SETTINGS;

/** Where the program of a process start comes from. */
const FROM = {
  machine: "configuration of this machine",
  typed: "the command line the user typed",
  confirmed: "its caller, and this machine has confirmed the program for the stored secret",
  host: "what a host of this machine has registered",
  own: "this install or its runtime",
  fixed: "a name written in the source",
  native: "a library of the system or of a dependency",
  caller: "its caller, which is listed here or takes a MachineCommand",
} as const;

/** Every published source file that starts a process or loads native or computed code. */
const STARTS: Readonly<Record<string, ReadonlyArray<(typeof FROM)[keyof typeof FROM]>>> = {
  "bin/_launch.js": [FROM.own],
  "plugins/hermes/bridge.py": [FROM.own],
  "plugins/opencode/open-second-brain.ts": [FROM.own, FROM.machine],
  "src/cli/aider.ts": [FROM.typed],
  "src/cli/deps-bootstrap.ts": [FROM.own],
  "src/cli/install/pulse-watch-unit.ts": [FROM.fixed],
  "src/cli/mcp-http.ts": [FROM.own],
  "src/cli/mcp-shared.ts": [FROM.own],
  "src/cli/vault-dirty.ts": [FROM.fixed],
  "src/core/discipline/activity-git.ts": [FROM.fixed],
  "src/core/install/adapters/codex.ts": [FROM.fixed],
  "src/core/install/adapters/copilot-cli.ts": [FROM.fixed],
  "src/core/install/doctor-hermes-parity.ts": [FROM.fixed],
  "src/core/install/doctor-readiness.ts": [FROM.host, FROM.own],
  "src/core/install/host-probe.ts": [FROM.fixed],
  "src/core/install/wire-probe.ts": [FROM.host],
  "src/core/maintenance/dependency-tree.ts": [FROM.own],
  "src/core/maintenance/ensure-current.ts": [FROM.own, FROM.fixed],
  "src/core/maintenance/o2b-command.ts": [FROM.own],
  "src/core/pages/opener.ts": [FROM.fixed, FROM.machine],
  "src/core/pages/pulse/web-wake.ts": [FROM.fixed],
  "src/core/project-history/git/reader.ts": [FROM.fixed],
  "src/core/project-history/partner/codegraph.ts": [FROM.fixed],
  "src/core/reliability/command-bridge.ts": [FROM.caller],
  "src/core/runtime/custom-task-host.ts": [FROM.caller],
  "src/core/runtime/owner-acl.ts": [FROM.fixed],
  "src/core/runtime/process-identity.ts": [FROM.fixed],
  "src/core/runtime/pulse-command.ts": [FROM.caller],
  "src/core/runtime/run-program.ts": [FROM.machine],
  "src/core/runtime/secret-invocation.ts": [FROM.confirmed],
  "src/core/search/indexer.ts": [FROM.native],
  "src/core/search/store/vectors.ts": [FROM.native],
  "src/core/search/store/writer-lock.ts": [FROM.own],
  "src/core/serving/shared-socket.ts": [FROM.fixed],
  "src/core/serving/shared/libc.ts": [FROM.native],
  "src/core/serving/shared/win32.ts": [FROM.native],
  "src/core/snapshots/snapshot.ts": [FROM.fixed],
};

/**
 * The files that name an operation which starts any program it is handed:
 * where the program of each comes from, or that the file only passes the
 * operation on to one of the others.
 */
const PASSED_ON = "handed on, not called";
const HANDS_A_PROGRAM: Readonly<Record<string, string>> = {
  "src/cli/brain/helpers.ts": PASSED_ON,
  "src/cli/brain/verbs/dream.ts": PASSED_ON,
  "src/cli/dream/agent.ts": FROM.machine,
  "src/cli/dream/run.ts": PASSED_ON,
  "src/core/dream/place.ts": PASSED_ON,
  "src/core/dream/queue/agent-executor.ts": FROM.machine,
  "src/core/install/doctor-readiness.ts": FROM.host,
  "src/core/install/wire-probe.ts": FROM.host,
  "src/core/project-history/note-history.ts": FROM.fixed,
  "src/core/project-history/partner/codegraph-awaited.ts": FROM.fixed,
  "src/core/reliability/command-bridge.ts": FROM.caller,
  "src/core/runtime/load-permission-warnings.ts": PASSED_ON,
  "src/core/runtime/run-program.ts": FROM.machine,
  "src/core/upkeep/maintenance/lane-tasks.ts": PASSED_ON,
  "src/mcp/brain/dream-tools.ts": PASSED_ON,
  "src/mcp/rule-claims-operations.ts": PASSED_ON,
};

/** The files that say a text is a command of this machine. */
const MAKERS: ReadonlyArray<string> = [
  "src/core/brain/policy/settings-source.ts",
  "src/core/config.ts",
  "src/core/upkeep/maintenance/custom-tasks.ts",
];

/** The published files below `root` with one of `endings`, as paths of the repository. */
function filesUnder(root: string, endings: RegExp): string[] {
  const out: string[] = [];
  const walk = (dir: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.name === "node_modules" || entry.name === "__pycache__") continue;
      const path = join(dir, entry.name);
      if (entry.isDirectory()) walk(path);
      else if (endings.test(entry.name)) out.push(relative(REPO, path).split(sep).join("/"));
    }
  };
  walk(join(REPO, root));
  return out;
}

const printer = ts.createPrinter({ removeComments: true });

/** The source without its comments, as the compiler prints it. */
const withoutComments = (text: string): string =>
  printer.printFile(ts.createSourceFile("source.ts", text, ts.ScriptTarget.Latest, false));

const SOURCES = ["bin", "src", "hooks", "plugins/opencode"]
  .flatMap((root) => filesUnder(root, /\.(ts|js|mjs|cjs)$/))
  .map((path) => ({ path, code: withoutComments(readFileSync(join(REPO, path), "utf8")) }));

const TS_START = new RegExp(
  [
    String.raw`["'](node:)?child_process["']`,
    String.raw`(from|require\(|import\()\s*["']bun["']`,
    String.raw`\bexecve\b`,
    String.raw`["']bun:ffi["']`,
    String.raw`\.loadExtension\(`,
    String.raw`\.dlopen\(`,
    String.raw`(from|require\(|import\()\s*["'](node:)?(worker_threads|cluster)["']`,
    String.raw`\bnew Worker\(`,
    String.raw`\bimport\(\s*[^\s"')]`,
    String.raw`\brequire\(\s*[^\s"')]`,
    String.raw`\beval\(`,
    String.raw`\bnew Function\(`,
  ].join("|"),
);
/** Any use of the module that starts processes, and the starting operations of the others. */
const PY_START =
  /\bsubprocess\b|\bcreate_subprocess_(exec|shell)\b|\bpty\b|\bos\.(system|exec\w*|(posix_)?spawn\w*|popen)\b|\bimport\s+([^\n]*,\s*)?os\s+as\b|\bfrom\s+os\s+import\b(\s*\([^)]*|[^\n]*)\b(system|exec\w*|(posix_)?spawn\w*|popen)\b/;
const pythonStarts = (code: string): boolean =>
  PY_START.test(code.replace(/"""[\s\S]*?"""|#.*$/gm, ""));

/** What the sources take of the runtime that starts nothing. Any other use of it counts as a start. */
const HARMLESS_OF_BUN: ReadonlySet<string> = new Set(
  "file gc Glob main serve sleep sleepSync stdin Subprocess TOML version which".split(" "),
);

/** Whether `type` names members of the runtime, and none but harmless ones. */
const harmlessShape = (type: ts.TypeNode | undefined): boolean =>
  type !== undefined &&
  ts.isTypeLiteralNode(type) &&
  type.members.length > 0 &&
  type.members.every(({ name }) => name !== undefined && isNamed(name, HARMLESS_OF_BUN));

const isNamed = (node: ts.Node, names: ReadonlySet<string>): boolean =>
  (ts.isIdentifier(node) || ts.isStringLiteralLike(node)) && names.has(node.text);

const BUN: ReadonlySet<string> = new Set(["Bun"]);

/** The global object under a type that knows only harmless members of the runtime. */
function globalWithHarmlessBun(node: ts.Expression): boolean {
  while (ts.isParenthesizedExpression(node)) node = node.expression;
  if (!ts.isAsExpression(node) || !ts.isTypeLiteralNode(node.type)) return false;
  const bun = node.type.members.find(({ name }) => name !== undefined && isNamed(name, BUN));
  return bun !== undefined && ts.isPropertySignature(bun) && harmlessShape(bun.type);
}

/**
 * Whether the name of the runtime at `node` is used for anything but a
 * harmless member of it, a question whether it is there, or a type.
 */
function takesRuntime(node: ts.Node): boolean {
  const { parent } = node;
  // A text counts only where it names a member: `global["Bun"]`, `{ "Bun": runtime }`.
  if (ts.isStringLiteralLike(node)) {
    const names =
      ts.isElementAccessExpression(parent) ||
      ts.isBindingElement(parent) ||
      (ts.isPropertyAssignment(parent) && parent.name === node) ||
      ts.isComputedPropertyName(parent);
    if (!names) return false;
  }
  if (ts.isPropertySignature(parent) || ts.isTypeReferenceNode(parent)) return false;
  if (ts.isQualifiedName(parent)) return !isNamed(parent.right, HARMLESS_OF_BUN);
  let used: ts.Node = node;
  if (ts.isPropertyAccessExpression(parent) && parent.name === node) {
    if (globalWithHarmlessBun(parent.expression)) return false;
    used = parent;
  } else if (ts.isElementAccessExpression(parent) && parent.argumentExpression === node) {
    used = parent;
  }
  for (;;) {
    const around = used.parent;
    // `as` leaves the members it names alone; `satisfies` leaves them all.
    if (ts.isAsExpression(around)) {
      if (harmlessShape(around.type)) return false;
    } else if (
      !ts.isParenthesizedExpression(around) &&
      !ts.isNonNullExpression(around) &&
      !ts.isSatisfiesExpression(around)
    ) {
      if (ts.isTypeOfExpression(around)) return false;
      return !(
        ts.isPropertyAccessExpression(around) &&
        around.expression === used &&
        isNamed(around.name, HARMLESS_OF_BUN)
      );
    }
    used = around;
  }
}

function startsWithRuntime(code: string): boolean {
  if (!/\bBun\b/.test(code)) return false;
  const file = ts.createSourceFile("source.ts", code, ts.ScriptTarget.Latest, true);
  const visit = (node: ts.Node): boolean =>
    (isNamed(node, BUN) && takesRuntime(node)) || ts.forEachChild(node, visit) === true;
  return visit(file);
}
const starts = (code: string): boolean => TS_START.test(code) || startsWithRuntime(code);

describe("what starts a process", () => {
  test("is seen in every spelling", () => {
    for (const code of [
      `import { spawnSync } from "node:child_process";`,
      `Bun.spawn([x]);`,
      "Bun.$`ls`;",
      `const { spawn } = Bun;\nspawn([x]);`,
      `const { spawn } = Bun\nspawn([x]);`,
      `Bun["spawn"]([x]);`,
      `const own = [Bun];`,
      `start(Bun);`,
      `(Bun as { spawn: Start }).spawn([x]);`,
      `import { spawn } from "bun";`,
      `import * as bun from "bun";`,
      `const { spawn } = await import("bun");`,
      `(globalThis as { Bun: Runtime }).Bun.spawn([x]);`,
      `process.execve(program, words);`,
      `Bun?.spawn([x]);`,
      `Bun!.spawn([x]);`,
      `const runtime = globalThis.Bun ?? other;`,
      `const runtime = own ? globalThis.Bun : other;`,
      `const runtime = own ? globalThis.Bun satisfies object : other;`,
      `const { "Bun": runtime } = globalThis;`,
      `const { ["Bun"]: runtime } = globalThis;`,
      `({ "Bun": runtime } = globalThis);`,
      `const runtime = Bun satisfies { version: string };`,
      `const { Bun: runtime } = globalThis;\nruntime.spawn([x]);`,
      `(globalThis as Host)["Bun"].spawn([x]);`,
      // A text that holds the beginning of a comment begins none.
      `const all = "*/*.jsonl";\nBun.spawn([x]);\n/** What it does. */`,
      "const all = `${dir}/**`;\nBun.spawn([x]);\n/** What it does. */",
      'const quote = /^["`]/;\nBun.spawn([x]);\n// a `word`',
    ]) {
      expect([code, starts(withoutComments(code))]).toEqual([code, true]);
    }
    for (const code of [
      "subprocess.run(words)",
      "from subprocess import Popen",
      "import subprocess as sp",
      "await asyncio.create_subprocess_exec(program)",
      "os.posix_spawn(program, words, env)",
      "from os import path, system",
      "from os import (\n    path,\n    system,\n)",
      "import os as platform",
      "import sys, os as platform",
    ]) {
      expect([code, pythonStarts(code)]).toEqual([code, true]);
    }
    expect(pythonStarts('"""Starts no subprocess."""\nimport os  # not subprocess')).toBe(false);
    for (const code of [
      `Bun.sleepSync(5);`,
      `if (typeof Bun !== "undefined") Bun.gc(true);`,
      "say(`needs Bun ${version} or newer`);",
      `say("Bun: ready", "Bun : ready", "Bun, or [Bun]");`,
      `(globalThis as { Bun?: { gc(force: boolean): void } }).Bun?.gc(true);`,
      `(Bun as unknown as { which: Find }).which(name);`,
      `// Bun.spawn([x])`,
      `/* "quoted" Bun.spawn([x]) */`,
      'const quote = /^["`]/;\n/** `Bun.spawn` starts nothing here. */',
    ]) {
      expect([code, starts(withoutComments(code))]).toEqual([code, false]);
    }
  });

  test("each file that does is listed with the origin of its program", () => {
    const found = [
      ...SOURCES.filter(({ code }) => starts(code)).map(({ path }) => path),
      ...filesUnder("plugins/hermes", /\.py$/).filter((path) =>
        pythonStarts(readFileSync(join(REPO, path), "utf8")),
      ),
    ];
    expect(found.toSorted()).toEqual(Object.keys(STARTS).toSorted());
  });

  test("each file that hands a program to one that starts it is listed", () => {
    const found = SOURCES.filter(({ code }) =>
      /\b(awaitCommand|AGENT_PROGRAMS|runProgram|programInvocation)\b/.test(code),
    );
    expect(found.map(({ path }) => path).toSorted()).toEqual(
      Object.keys(HANDS_A_PROGRAM).toSorted(),
    );
  });

  test("the three files that say what a command of this machine is are the listed ones", () => {
    // By the name alone, so that an import under another name is seen too.
    const door = ["src/core/paths/config-values.ts", "src/core/paths/index.ts"];
    const makers = SOURCES.filter(
      ({ path, code }) => !door.includes(path) && /\bmachineCommand\b/.test(code),
    );
    expect(makers.map(({ path }) => path).toSorted()).toEqual([...MAKERS]);
  });

  test("nobody else brands a text as one", () => {
    const casts = SOURCES.filter(({ code }) =>
      /\bas\s+(unknown\s+as\s+)?MachineCommand\b/.test(code),
    );
    expect(casts.map(({ path }) => path)).toEqual(["src/core/paths/config-values.ts"]);
    // A value of no type passes for every type, so no file that names this one holds any.
    const loose = SOURCES.filter(
      ({ code }) => /\bMachineCommand\b/.test(code) && /[:<|]\s*any\b|\bas any\b/.test(code),
    );
    expect(loose.map(({ path }) => path)).toEqual([]);
  });

  test("a shell takes no plain text", () => {
    const typed = machineCommand("echo hello")!;
    // @ts-expect-error -- a plain text is no command of this machine
    expect(shellArgv("echo hello")).toEqual(shellArgv(typed));
    expect(machineCommand("   ")).toBeUndefined();
    expect(machineCommand(undefined)).toBeUndefined();
  });
});

/** What the value of a setting is. A `command` is a program or a command line that is run. */
type Kind =
  | "choice"
  | "command"
  | "date"
  | "document"
  | "names"
  | "number"
  | "paths"
  | "patterns"
  | "switch"
  | "text";

/**
 * Every setting of a brain with what its value is. A new setting fails here
 * until it stands in this list, and one that names a program or a command
 * line is a `command`, whatever its name.
 */
const SETTINGS: Readonly<Record<string, Kind>> = {
  schema_version: "number",
  primary_agent: "text",
  "dream.candidate_threshold": "number",
  "dream.unconfirmed_window_days": "number",
  "dream.contradiction_window_days": "number",
  "dream.heal_enrich_enabled": "switch",
  "dream.salience_threshold": "number",
  "dream.archive_stale_signals": "switch",
  "dream.model_budget_ms": "number",
  "dream.replay_budget_ms": "number",
  "retire.stale_evidence_days": "number",
  "retire.confirmed_evidence_min_threshold": "number",
  "confidence.low_max_applied": "number",
  "confidence.medium_min": "number",
  "confidence.high_min": "number",
  "snapshots.retention_count": "number",
  "snapshots.include_derived_store": "switch",
  "snapshots.derived_store_max_bytes": "number",
  "vault.ignore_paths": "paths",
  "vault.include_paths": "paths",
  "active.most_applied_window_days": "number",
  "active.most_applied_limit": "number",
  "active.inject_budget_chars": "number",
  "active.standing_rules_max_chars": "number",
  "active.scoped_rules_max_chars": "number",
  "active.topic_heads_max": "number",
  "active.topic_heads_max_chars": "number",
  "active.pinned_max_chars": "number",
  "recall_inject.slices": "names",
  "lessons.half_life_days": "number",
  "lessons.corroboration_min": "number",
  "lessons.limit": "number",
  "maintenance.host_pressure_percent": "number",
  "maintenance.failure_streak_limit": "number",
  "install.hook_timeout_seconds": "number",
  "install.tool_profile": "choice",
  "discipline_report.enabled": "switch",
  "discipline_report.timezone": "text",
  "discipline_report.watched_paths": "paths",
  "discipline_report.known_agents": "names",
  "guardrails.promotion_min_signals": "number",
  "guardrails.promotion_min_distinct_agents": "number",
  "guardrails.promotion_min_age_days": "number",
  "guardrails.instruction_file_max_lines": "number",
  "guardrails.ambient_ttl_days": "number",
  "guardrails.untrusted_source_delimiting": "switch",
  "guardrails.derived_fact_synthesis": "switch",
  "guardrails.provenance_trust_ordering": "switch",
  "guardrails.owner_scoped_facts": "switch",
  "guardrails.marker_writeback": "switch",
  "guardrails.ambient_writeback": "choice",
  "rollup.fact_threshold": "number",
  "rollup.identity_threshold": "number",
  "link_graph.moc_min_outbound_links": "number",
  "link_graph.moc_min_link_ratio": "number",
  "link_graph.vault_instruction_file": "paths",
  "temporal.stale_pref_days": "number",
  "temporal.stale_signal_days": "number",
  "temporal.stale_log_days": "number",
  "temporal.weekly_start_dow": "number",
  "temporal.daily_window_offset_hours": "number",
  "health.contradiction_jaccard": "number",
  "health.concept_gap_min_frequency": "number",
  "health.stale_claim_max_age_days": "number",
  "health.remediation_step_cap": "number",
  "health.materialize_max_age_days": "number",
  "health.silence_before": "date",
  "embeddings.sunset_model": "text",
  "embeddings.sunset_at": "date",
  "integrity.owner_scope_delivery": "choice",
  "integrity.embedding_abi": "choice",
  "integrity.owner_scope_writes": "choice",
  "integrity.pack_validity_seconds": "number",
  "notes.read_paths": "paths",
  "write_binding.path_prefixes": "paths",
  "sessions.ignore_patterns": "patterns",
  "sessions.stateless_patterns": "patterns",
  "sessions.ignore_message_patterns": "patterns",
  "sessions.payload_max_inline_chars": "number",
  "sessions.payload_max_text_chars": "number",
  "schema.preference_types": "names",
  "schema.signal_types": "names",
  "schema.page_types": "names",
  "schema.log_event_kinds": "names",
  "schema.aliases": "names",
  "schema.prefixes": "names",
  "schema.link_types": "names",
  "schema.extractable": "names",
  "schema.expert_routing": "names",
  "hygiene.resolver_cmd": "command",
  "hygiene.dedup_threshold": "number",
  "anticipatory.ttl_seconds": "number",
  "anticipatory.max_tokens": "number",
  "recall.degradation": "choice",
  "feedback.default_scope": "text",
  "quote_check.recall": "choice",
  "quote_check.active": "choice",
  "quote_check.subagent": "choice",
  "decision_model.enabled": "switch",
  "storage.cap_bytes": "number",
  "storage.warn_percent": "number",
  "storage.critical_percent": "number",
  "storage.pause_percent": "number",
  "storage.warn_days": "number",
  "storage.critical_days": "number",
  "cross_topic.enabled": "switch",
  "cross_topic.min_topics": "number",
  "cross_topic.jaccard": "number",
  "context.window_tokens": "number",
  "board.capture": "switch",
  "board.session_cards": "number",
  "board.vault_board": "switch",
  "board.vault_notes": "switch",
  "board.vault_cap": "number",
  "board.obligation_lead_days": "number",
  "board.due_soon_days": "number",
  "board.inbox_expiry_days": "number",
  "board.quiet_days": "number",
  "board.done_window_days": "number",
  "board.trigger_daily_cap": "number",
  "topics.new_min_records": "number",
  "topics.new_min_sessions": "number",
  "topics.new_min_notes": "number",
  "topics.new_min_note_sessions": "number",
  "topics.new_min_note_days": "number",
  "topics.quiet_days": "number",
  "permissions.document": "document",
  "vault_map.document": "document",
  "dream.apply_drafts": "choice",
  "dream.auto": "choice",
  "migration.silent_device_days": "number",
  "pulse.turn_reminder": "choice",
  "pulse.project_order": "names",
  "pulse.project_names": "names",
  "view.about_me_limit": "number",
  "rules.strike_limit": "number",
  "repairs.off": "names",
};

describe("the settings of a brain", () => {
  const { subKeys, topLevel } = brainConfigKnownKeys();
  const ofTheFile = [...topLevel].flatMap((block) => {
    const fields = [...(subKeys.get(block) ?? [])];
    return fields.length === 0 ? [block] : fields.map((field) => `${block}.${field}`);
  });
  const ofTheStore = [
    ...Object.keys(STORE_NATIVE_SETTINGS),
    ...BOARD_SETTINGS.map(({ key }) => key),
  ];
  const commands = Object.keys(SETTINGS).filter((name) => SETTINGS[name] === "command");

  test("each is listed with what its value is", () => {
    const names = [...new Set([...ofTheFile, ...ofTheStore])];
    expect(names.toSorted()).toEqual(Object.keys(SETTINGS).toSorted());
  });

  test("each that names a command is one of this machine alone, and no other is", () => {
    expect(commands).toEqual(BRAIN_COMMAND_SETTINGS.map(({ name }) => name));
    for (const name of commands) {
      const [block, field] = name.split(".") as [string, string | undefined];
      expect([name, brainKeyHome(block, field)]).toEqual([name, "command"]);
    }
    expect(ofTheStore.filter((name) => commands.includes(name))).toEqual([]);
  });

  test("the owner's commands know each one, with and without the prefix", () => {
    expect([...MACHINE_COMMAND_SETTINGS]).toEqual(BRAIN_COMMAND_SETTINGS.map(({ name }) => name));
    // A record of the block still counts for its other fields, whoever wrote it.
    for (const name of MACHINE_COMMAND_SETTINGS) expect(isOperatorOnlySetting(name)).toBe(false);
  });
});
