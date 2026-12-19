/**
 * Portability format fixture builder (change
 * `notes-portability-and-link-graph-doors`, tasks 0.7, 3.1 and 3.2).
 *
 * Builds one vault from literal text at `join(dir, "portability-fixture")`,
 * pins the clock and every file time, receives the export functions as
 * arguments and imports nothing under `src/`. It returns one text per
 * output: preferences JSON, `llms.txt`, bank bundle, graph, Open Knowledge
 * Format bundle, knowledge pack, codec sample and the standard output and
 * files of the export commands. All three design masks are applied by
 * {@link maskPortabilityOutputs} and by nothing else.
 */
import { setSystemTime } from "bun:test";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  statSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, relative, sep } from "node:path";

/** The pinned instant of the clock and of every file time of the fixture vault. */
export const PORTABILITY_FIXED_NOW = "2026-06-15T12:00:00.000Z";
export const PORTABILITY_FIXED_MS = Date.parse(PORTABILITY_FIXED_NOW);

/** The vault's fixed last path segment, written into the exports. */
export const PORTABILITY_VAULT_NAME = "portability-fixture";

/** The selectors the knowledge pack direct output and command export use. */
export const PORTABILITY_PACK_NAME = "fixture-pack";
export const PORTABILITY_PACK_VERSION = "1";
export const PORTABILITY_PACK_SELECTORS: ReadonlyArray<string> = ["topic:alpha"];

/** The codec sample text. */
export const PORTABILITY_CODEC_SAMPLE =
  "Open Second Brain keeps a portable log.\n" +
  "Second line of the fixture.\n\n\n\n\n" +
  "Third line with symbols: [] {} () and     spaces.\n";

/** The markdown files of the fixture vault, by vault-relative path. */
export const PORTABILITY_VAULT_FILES: Readonly<Record<string, string>> = {
  "Notes/Alpha.md": [
    "---",
    "title: Alpha",
    "topic: alpha",
    "tags:",
    "  - alpha",
    "updated_at: 2026-06-01T10:00:00Z",
    "---",
    "",
    "Alpha page linking to [[Beta]] and [[Gamma]].",
    "",
  ].join("\n"),
  "Notes/Beta.md": [
    "---",
    "title: Beta",
    "updated_at: 2026-06-01T10:00:00Z",
    "---",
    "",
    "Beta page linking back to [[Alpha]].",
    "",
  ].join("\n"),
  "Deep/Gamma.md": [
    "---",
    "title: Gamma",
    "status: stable",
    "updated_at: 2026-06-01T10:00:00Z",
    "---",
    "",
    "Gamma is a leaf page.",
    "",
  ].join("\n"),
  "Brain/sources/src-paper.md": [
    "---",
    "title: Source paper",
    "kind: brain-source",
    "updated_at: 2026-06-01T10:00:00Z",
    "---",
    "",
    "A fixture source page.",
    "",
  ].join("\n"),
  "Brain/reports/2026-06-01-q.md": [
    "---",
    "title: Fixture report",
    "kind: brain-report",
    "updated_at: 2026-06-01T10:00:00Z",
    "---",
    "",
    "A fixture research report.",
    "",
  ].join("\n"),
  "Brain/log/2026-06-01.md": "- did the fixture thing\n",
  "Brain/inbox/sig-2026-06-02-captured.md": [
    "---",
    "kind: brain-signal",
    "id: sig-2026-06-02-captured",
    "created_at: 2026-06-02T10:00:00Z",
    "tags: [brain/signal]",
    "topic: captured",
    "signal: positive",
    "agent: fixture-agent",
    "principle: Keep fixture captures plain.",
    "scope: writing",
    "---",
    "",
    "## Raw",
    "",
    "Keep fixture captures plain.",
    "",
  ].join("\n"),
  "Brain/preferences/pref-deterministic.md": [
    "---",
    "kind: brain-preference",
    "id: pref-deterministic",
    "created_at: 2026-05-01T09:00:00Z",
    "_confirmed_at: 2026-05-02T09:00:00Z",
    "unconfirmed_until: 2026-05-08T09:00:00Z",
    "tags: [brain/preference]",
    "topic: alpha",
    "_status: confirmed",
    "principle: Keep portability fixtures deterministic.",
    "scope: writing",
    "_evidenced_by: []",
    "_confidence: high",
    "_confidence_value: 0.9",
    "_applied_count: 2",
    "_violated_count: 0",
    "---",
    "",
    "## Principle",
    "",
    "Keep portability fixtures deterministic.",
    "",
  ].join("\n"),
  "Brain/preferences/pref-trial.md": [
    "---",
    "kind: brain-preference",
    "id: pref-trial",
    "created_at: 2026-05-03T09:00:00Z",
    "unconfirmed_until: 2026-05-10T09:00:00Z",
    "tags: [brain/preference]",
    "topic: beta",
    "_status: unconfirmed",
    "principle: Prefer literal fixture text.",
    "scope: writing",
    "_evidenced_by: []",
    "---",
    "",
    "## Principle",
    "",
    "Prefer literal fixture text.",
    "",
  ].join("\n"),
};

export interface FixtureBundleFile {
  readonly path: string;
  readonly contents: string;
}

export interface FixtureOkfBundle {
  readonly manifest: unknown;
  readonly files: ReadonlyArray<FixtureBundleFile>;
}

export interface FixtureSelection {
  readonly selection: ReadonlyArray<string>;
  readonly okfManifest: unknown;
  readonly pageFiles: ReadonlyArray<FixtureBundleFile>;
  readonly preferences: unknown;
}

/** The export functions the builder receives; it imports none of them. */
export interface PortabilityFixtureFunctions {
  exportPreferencesJson(vault: string): unknown;
  exportPreferencesLlmsTxt(vault: string): string;
  exportBankBundle(vault: string): unknown;
  exportVaultGraph(vault: string): unknown;
  buildOkfBundle(vault: string): FixtureOkfBundle;
  selectKnowledgePack(vault: string, selectors: ReadonlyArray<string>): FixtureSelection;
  sealKnowledgePack(input: {
    readonly name: string;
    readonly version: string;
    readonly selection: ReadonlyArray<string>;
    readonly okfManifest: unknown;
    readonly pageFiles: ReadonlyArray<FixtureBundleFile>;
    readonly preferences: unknown;
  }): { readonly files: ReadonlyArray<FixtureBundleFile> };
  compress(text: string): string;
  expand(text: string): string;
}

export interface FixtureRunResult {
  readonly stdout: string;
  readonly stderr: string;
  readonly returncode: number;
}

export type FixtureRunCli = (
  args: ReadonlyArray<string>,
  opts?: { readonly env?: Record<string, string>; readonly cwd?: string },
) => Promise<FixtureRunResult>;

export interface PortabilityFixture {
  readonly dir: string;
  readonly vault: string;
  readonly createdAt: string;
  readonly outputs: Readonly<Record<string, string>>;
}

function walkFiles(root: string): string[] {
  if (!existsSync(root)) return [];
  const out: string[] = [];
  for (const entry of readdirSync(root, { withFileTypes: true })) {
    const path = join(root, entry.name);
    if (entry.isDirectory()) out.push(...walkFiles(path));
    else if (entry.isFile()) out.push(path);
  }
  return out.toSorted();
}

function setFileTimes(root: string, date: Date): void {
  for (const path of walkFiles(root)) {
    utimesSync(path, date, date);
  }
  utimesSync(root, date, date);
}

function directoryText(files: ReadonlyArray<FixtureBundleFile>): string {
  const sorted = files.toSorted((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  const map: Record<string, string> = {};
  for (const file of sorted) map[file.path] = file.contents;
  return pretty(map);
}

/** The line width the repository's formatter holds JSON to. */
const PRINT_WIDTH = 100;

/**
 * JSON text in the layout the repository's formatter leaves unchanged, so a
 * committed fixture is the builder's own bytes: an object one key per line,
 * an array on one line when it fits in the line, otherwise one element per
 * line.
 */
function layout(value: unknown, indent: string): string {
  if (Array.isArray(value)) {
    if (value.length === 0) return "[]";
    const inner = `${indent}  `;
    const oneLine = `[${value.map((item) => layout(item, inner)).join(", ")}]`;
    if (indent.length + oneLine.length <= PRINT_WIDTH) return oneLine;
    return `[\n${value.map((item) => inner + layout(item, inner)).join(",\n")}\n${indent}]`;
  }
  if (value !== null && typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>);
    if (entries.length === 0) return "{}";
    const inner = `${indent}  `;
    return `{\n${entries
      .map(([key, item]) => `${inner}${JSON.stringify(key)}: ${layout(item, inner)}`)
      .join(",\n")}\n${indent}}`;
  }
  return JSON.stringify(value) ?? "null";
}

function pretty(value: unknown): string {
  return `${layout(value, "")}\n`;
}

/** Write the literal vault at `join(dir, "portability-fixture")`. */
function writeVault(dir: string): string {
  const vault = join(dir, PORTABILITY_VAULT_NAME);
  for (const [rel, contents] of Object.entries(PORTABILITY_VAULT_FILES)) {
    const abs = join(vault, ...rel.split("/"));
    mkdirSync(dirname(abs), { recursive: true });
    writeFileSync(abs, contents, "utf8");
  }
  const pinned = new Date(PORTABILITY_FIXED_MS);
  setFileTimes(vault, pinned);
  const config = join(dir, "config.yaml");
  writeFileSync(config, `vault: ${vault}\nagent_name: fixture-agent\n`, "utf8");
  return vault;
}

function commandEnv(dir: string, vault: string): Record<string, string> {
  for (const sub of ["home", "config", "cache", "data", "state", "store"]) {
    mkdirSync(join(dir, sub), { recursive: true });
  }
  return {
    OPEN_SECOND_BRAIN_CONFIG: join(dir, "config.yaml"),
    OPEN_SECOND_BRAIN_STORE_ROOT: join(dir, "store"),
    O2B_DEVICE_ID: "test-device",
    HOME: join(dir, "home"),
    XDG_CONFIG_HOME: join(dir, "config"),
    XDG_CACHE_HOME: join(dir, "cache"),
    XDG_DATA_HOME: join(dir, "data"),
    XDG_STATE_HOME: join(dir, "state"),
    LOCALAPPDATA: join(dir, "state"),
    VAULT_DIR: vault,
  };
}

/**
 * Run the export commands of the module through `runCli` against the same
 * vault, with the clock pinned. Returns one JSON text holding the standard
 * output, standard error and exit code of each command and the files the
 * directory exports wrote.
 */
export async function runPortabilityExportCommands(
  dir: string,
  vault: string,
  runCli: FixtureRunCli,
): Promise<{ readonly outputs: Readonly<Record<string, string>> }> {
  const env = commandEnv(dir, vault);
  const work = join(dir, "commands-work");
  const okfOut = join(work, "okf-out");
  const packOut = join(work, "knowledge-pack-out");
  const codecIn = join(work, "codec-input.txt");
  mkdirSync(work, { recursive: true });
  writeFileSync(codecIn, PORTABILITY_CODEC_SAMPLE, "utf8");
  const started = Date.parse(PORTABILITY_FIXED_NOW);
  setSystemTime(new Date(started));
  try {
    const specs: ReadonlyArray<{ readonly name: string; readonly args: ReadonlyArray<string> }> = [
      {
        name: "export-json",
        args: ["brain", "export", "--vault", vault, "--format", "json"],
      },
      {
        name: "export-llms-txt",
        args: ["brain", "export", "--vault", vault, "--format", "llms-txt"],
      },
      {
        name: "bank-export",
        args: ["brain", "bank-export", "--vault", vault],
      },
      {
        name: "graph-export",
        args: ["brain", "graph-export", "--vault", vault],
      },
      {
        name: "okf-export",
        args: ["brain", "okf-export", "--vault", vault, "--out", okfOut],
      },
      {
        name: "knowledge-pack-export",
        args: [
          "brain",
          "knowledge-pack",
          "export",
          "--vault",
          vault,
          "--name",
          PORTABILITY_PACK_NAME,
          "--version",
          PORTABILITY_PACK_VERSION,
          "--select",
          ...PORTABILITY_PACK_SELECTORS,
          "--out",
          packOut,
          "--json",
        ],
      },
      {
        name: "codec",
        args: ["brain", "codec", "--compress", "--in", codecIn],
      },
    ];
    const commands: Record<string, FixtureRunResult> = {};
    for (const spec of specs) {
      // oxlint-disable-next-line no-await-in-loop -- in-process runs hold the process streams, so they run in turn
      const result = await runCli(spec.args, { env, cwd: dir });
      commands[spec.name] = {
        stdout: result.stdout,
        stderr: result.stderr,
        returncode: result.returncode,
      };
    }
    const files: Record<string, string> = {};
    for (const [prefix, root] of [
      ["okf-out", okfOut],
      ["knowledge-pack-out", packOut],
    ] as const) {
      for (const abs of walkFiles(root)) {
        const rel = relative(root, abs).split(sep).join("/");
        files[`${prefix}/${rel}`] = readFileSync(abs, "utf8");
      }
    }
    const sortedFiles = Object.fromEntries(
      Object.entries(files).toSorted(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
    );
    return {
      outputs: {
        "export-commands.json": pretty({ commands, files: sortedFiles }),
      },
    };
  } finally {
    setSystemTime();
  }
}

/**
 * Build the vault, capture every direct format and run the export commands.
 * The clock is pinned for the whole call and restored afterwards.
 */
export async function buildPortabilityFixture(
  dir: string,
  functions: PortabilityFixtureFunctions,
  runCli: FixtureRunCli,
): Promise<PortabilityFixture> {
  setSystemTime(new Date(PORTABILITY_FIXED_MS));
  const vault = writeVault(dir);
  const env = commandEnv(dir, vault);
  const saved = new Map<string, string | undefined>();
  for (const [key, value] of Object.entries(env)) {
    saved.set(key, process.env[key]);
    process.env[key] = value;
  }
  try {
    const preferences = functions.exportPreferencesJson(vault);
    const llms = functions.exportPreferencesLlmsTxt(vault);
    const bank = functions.exportBankBundle(vault);
    const graph = functions.exportVaultGraph(vault);
    const okf = functions.buildOkfBundle(vault);
    const selected = functions.selectKnowledgePack(vault, PORTABILITY_PACK_SELECTORS);
    const sealed = functions.sealKnowledgePack({
      name: PORTABILITY_PACK_NAME,
      version: PORTABILITY_PACK_VERSION,
      selection: selected.selection,
      okfManifest: selected.okfManifest,
      pageFiles: selected.pageFiles,
      preferences: selected.preferences,
    });
    const compressed = functions.compress(PORTABILITY_CODEC_SAMPLE);
    const expanded = functions.expand(compressed);
    if (expanded !== PORTABILITY_CODEC_SAMPLE) {
      throw new Error("portability fixture: the codec sample did not round-trip");
    }
    const commands = await runPortabilityExportCommands(dir, vault, runCli);
    const outputs: Record<string, string> = {
      "preferences.json": pretty(preferences),
      "llms.txt": llms,
      "bank.json": pretty(bank),
      "graph.json": pretty(graph),
      "okf.json": directoryText(okf.files),
      "knowledge-pack.json": directoryText(sealed.files),
      "codec.json": pretty({
        input: PORTABILITY_CODEC_SAMPLE,
        compressed,
        expanded,
      }),
      ...commands.outputs,
    };
    return { dir, vault, createdAt: PORTABILITY_FIXED_NOW, outputs };
  } finally {
    for (const [key, value] of saved) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    setSystemTime();
  }
}

/** The placeholders of the three design masks and nothing else. */
export const PORTABILITY_MASK = Object.freeze({
  version: "<version>",
  pageHash: "<sha256>",
  packDigest: "<digest>",
  tempRoot: "<root>",
});

const UNMASKED_PACK_ENTRIES = new Set(["okf.json", "index.md", "preferences.json"]);

function packManifestOf(text: string): {
  readonly files: Record<string, string>;
  readonly digest: string;
} {
  const directory = JSON.parse(text) as Record<string, string>;
  const manifestText = directory["knowledge-pack.json"];
  if (typeof manifestText !== "string") throw new Error("mask: no knowledge-pack.json in the pack");
  const manifest = JSON.parse(manifestText) as {
    integrity?: { files?: Record<string, string>; digest?: string };
  };
  const files = manifest.integrity?.files;
  const digest = manifest.integrity?.digest;
  if (typeof files !== "object" || files === null || typeof digest !== "string") {
    throw new Error("mask: the knowledge pack carries no integrity table");
  }
  return { files, digest };
}

function commandPackManifest(
  text: string,
): { readonly files: Record<string, string>; readonly digest: string } | null {
  const parsed = JSON.parse(text) as { files?: Record<string, string> };
  const manifest = parsed.files?.["knowledge-pack-out/knowledge-pack.json"];
  if (typeof manifest !== "string") return null;
  const directory: Record<string, string> = { "knowledge-pack.json": manifest };
  return packManifestOf(JSON.stringify(directory));
}

/**
 * Apply exactly the three masks of the design and no others:
 *
 * 1. the version segment of `open-second-brain/<version>` in rendered page
 *    files and knowledge packs becomes `<version>`;
 * 2. in `knowledge-pack.json` the page files' `integrity.files` hashes
 *    become `<sha256>` and `integrity.digest` becomes `<digest>`, leaving
 *    the entries of `okf.json`, `index.md` and `preferences.json` alone;
 * 3. the temporary root in the commands' standard output becomes `<root>`
 *    with `/` separators, and the pack digest it prints becomes `<digest>`.
 */
export function maskPortabilityOutputs(
  outputs: Readonly<Record<string, string>>,
  options: { readonly version: string; readonly tempRoot: string },
): Record<string, string> {
  const directPack = packManifestOf(outputs["knowledge-pack.json"] ?? "");
  const commandPack = commandPackManifest(outputs["export-commands.json"] ?? "");
  if (commandPack !== null && commandPack.digest !== directPack.digest) {
    throw new Error("mask: the command's knowledge pack digest differs from the direct one");
  }
  const pageHashes = Object.entries(directPack.files)
    .filter(([path]) => !UNMASKED_PACK_ENTRIES.has(path))
    .map(([, hash]) => hash);
  for (const hash of [...pageHashes, directPack.digest]) {
    if (!/^[0-9a-f]{64}$/.test(hash)) {
      throw new Error(`mask: unexpected pack hash ${JSON.stringify(hash)}`);
    }
  }
  const versionNeedle = `open-second-brain/${options.version}`;
  const masked: Record<string, string> = {};
  for (const [name, raw] of Object.entries(outputs)) {
    let text = raw;
    text = text.replaceAll(versionNeedle, `open-second-brain/${PORTABILITY_MASK.version}`);
    for (const hash of pageHashes) text = text.replaceAll(hash, PORTABILITY_MASK.pageHash);
    text = text.replaceAll(directPack.digest, PORTABILITY_MASK.packDigest);
    if (name === "export-commands.json") {
      const parsed = JSON.parse(text) as {
        commands?: Record<string, { stdout?: string; stderr?: string; returncode?: number }>;
        files?: Record<string, string>;
      };
      for (const command of Object.values(parsed.commands ?? {})) {
        if (typeof command.stdout === "string") {
          command.stdout = maskTempRoot(command.stdout, options.tempRoot);
        }
      }
      text = pretty(parsed);
    }
    masked[name] = text;
  }
  return masked;
}

/** A regular expression source that matches `text` literally. */
function literalPattern(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
}

/**
 * Replace the temporary root in one command's standard output by `<root>`
 * and print the rest of each such path with `/` separators, so the bytes
 * agree on every platform. Inside a JSON string each backslash of the path
 * is doubled and a lone backslash starts an escape, so that form is matched
 * first and its path ends at the first lone backslash; printed raw, a
 * backslash is a separator. The form with `/` separators is matched last.
 */
function maskTempRoot(stdout: string, tempRoot: string): string {
  const forms: ReadonlyArray<{
    readonly root: string;
    readonly tail: string;
    readonly separator: RegExp;
  }> = [
    {
      root: JSON.stringify(tempRoot).slice(1, -1),
      tail: '(?:\\\\\\\\|[^\\\\\\s"])*',
      separator: /\\\\/gu,
    },
    { root: tempRoot, tail: '[^\\s"]*', separator: /\\/gu },
    { root: tempRoot.split(sep).join("/"), tail: "", separator: /\//gu },
  ];
  let text = stdout;
  for (const form of forms) {
    const path = new RegExp(`${literalPattern(form.root)}(${form.tail})`, "gu");
    text = text.replace(
      path,
      (_match, rest: string) => `${PORTABILITY_MASK.tempRoot}${rest.replace(form.separator, "/")}`,
    );
  }
  return text;
}

/** Read one fixture file relative to a fixture root. */
export function readFixtureFile(root: string, rel: string): string {
  return readFileSync(join(root, ...rel.split("/")), "utf8");
}

/** The bytes of a fixture file as a stat record would see them. */
export function fixtureFileSize(root: string, rel: string): number {
  return statSync(join(root, ...rel.split("/"))).size;
}
