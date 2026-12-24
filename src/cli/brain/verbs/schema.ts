import type {
  BrainSchemaReport,
  SchemaMutationHost,
  SchemaPackIntegrity,
  SchemaReportFinding,
  SchemaReportReads,
} from "../../../core/claims/index.ts";
import { searchConfigOperations } from "../../helpers.ts";
import { defaultConfigPath } from "../../../core/config.ts";
import { permissionWarningSinkFor } from "../../../core/runtime/permission-warnings.ts";
import { formatStampMismatch } from "../../../core/integrity/index.ts";
import { isStoreOnly } from "../../../core/store/store-only.ts";
import { SCHEMA_VOCAB_CATEGORIES } from "../../../core/paths/index.ts";
import { fail } from "../../output.ts";
import { parse, resolveBrainVault } from "../helpers.ts";
import { restrictToOwner } from "../../../core/runtime/owner-acl.ts";
import { processDirsEnv } from "../../../core/runtime/platform-dirs.ts";
import { refuseDocumentDeny } from "../../../core/rules/write-disposition.ts";
import type { WriteDispositionPolicy } from "../../../core/rules/index.ts";
import { resolveAgentName } from "../../../core/config.ts";
import { signalPageRaw, storePagesIn } from "../../../core/rules/memory-pages.ts";
import {
  parsePreference,
  parsePreferenceMeta,
  parseRetired,
  parseRetiredMeta,
} from "../../../core/rules/preference.ts";
import { parseSignal, parseStoreSignal } from "../../../core/rules/signal.ts";

/**
 * The memory page reads and parsers the schema report counts types
 * through (`SchemaReportReads`).
 */
const SCHEMA_REPORT_READS: Omit<SchemaReportReads, "loadBrainConfig"> = {
  storePagesIn,
  signalPageRaw,
  parsePreference: (path) => parsePreference(path),
  parsePreferenceMeta: (meta, path) => parsePreferenceMeta(meta, path),
  parseRetired: (path) => parseRetired(path),
  parseRetiredMeta: (meta, path) => parseRetiredMeta(meta, path),
  parseSignal: (path) => parseSignal(path),
  parseStoreSignal: (path, frontmatter, raw) => parseStoreSignal(path, frontmatter, raw),
};

/**
 * The deny consult and the host reads a schema apply runs through
 * (`SchemaMutationHost`): the agent and the platform directories of the
 * default configuration and process, as the apply read them itself.
 */
function schemaMutationHost(
  policy: WriteDispositionPolicy,
): Omit<SchemaMutationHost, "writeSharedSettingEntries"> {
  return {
    refuseDocumentDeny: (vault, lane, platformDirsEnv, subject, opts) =>
      refuseDocumentDeny(vault, lane, platformDirsEnv, policy, subject, {
        ...opts,
        warn: permissionWarningSinkFor(vault, defaultConfigPath()),
      }),
    resolveAgentName: () => resolveAgentName(),
    platformDirsEnv: () => processDirsEnv(),
  };
}

/**
 * The schema command: the settings read and the shared settings write it
 * hands to claims come from the settings group of a policy handle opened
 * here, closed when the command returns.
 */
export async function cmdBrainSchema(argv: string[]): Promise<number> {
  const { openPolicy } = await import("../../../core/brain/policy/index.ts");
  const policy = openPolicy({ vault: null, configPath: defaultConfigPath() });
  try {
    const settings = await policy.settings();
    const rulePolicy = await policy.rulePolicy();
    return await runBrainSchema(
      argv,
      {
        ...SCHEMA_REPORT_READS,
        loadBrainConfig: settings.loadBrainConfig,
      },
      {
        ...schemaMutationHost(rulePolicy),
        writeSharedSettingEntries: settings.writeSharedSettingEntries,
      },
    );
  } finally {
    policy.close();
  }
}

async function runBrainSchema(
  argv: string[],
  reportReads: SchemaReportReads,
  mutationHost: SchemaMutationHost,
): Promise<number> {
  const subcommands = new Set([
    "report",
    "stats",
    "lint",
    "graph",
    "explain",
    "orphans",
    "apply",
    "sync",
  ]);
  const firstArg = argv[0];
  let subcommand = "report";
  let args = argv;
  if (firstArg !== undefined && !firstArg.startsWith("-")) {
    if (!subcommands.has(firstArg)) return fail(`schema failed: unknown subcommand ${firstArg}`);
    subcommand = firstArg;
    args = argv.slice(1);
  }
  const { flags, positional } = parse(args, {
    vault: { type: "string" },
    json: { type: "boolean" },
    mutation: { type: "string-array" },
    actor: { type: "string", default: "cli" },
    reason: { type: "string" },
    "dry-run": { type: "boolean" },
    "adopt-unattested": { type: "boolean" },
    "batch-size": { type: "string", default: "100" },
  });
  const config = defaultConfigPath();

  let vault: string;
  try {
    vault = resolveBrainVault(flags["vault"] as string | undefined, config);
  } catch (exc) {
    return fail(`schema failed: ${(exc as Error).message ?? exc}`);
  }

  const {
    applySchemaAdminMutations,
    assessSchemaPackIntegrity,
    buildSchemaGraph,
    buildSchemaLint,
    buildSchemaReport,
    buildSchemaStats,
    buildSchemaSyncResult,
    explainSchemaToken,
    parseSchemaMutationPayloads,
    previewSchemaMutations,
    reviewSchemaOrphans,
    SCHEMA_ADOPT_ONLY_UNSWITCHED,
    SCHEMA_PACK_INTEGRITY,
  } = await (await import("../../../core/claims/index.ts")).openClaims().groups("schemaAdmin");

  try {
    switch (subcommand) {
      case "report": {
        const report = buildSchemaReport(vault, reportReads, defaultConfigPath());
        // The report used to describe the ontology without saying whether
        // it is still the ontology that was applied. An intact pack, a
        // hand-edited one, and one nothing ever sealed rendered the same.
        const integrity = assessSchemaPackIntegrity(vault);
        if (flags["json"]) return writeJson({ ...report, integrity });
        process.stdout.write(
          renderSchemaReportText(
            report,
            integrity,
            SCHEMA_VOCAB_CATEGORIES,
            SCHEMA_PACK_INTEGRITY.modified,
          ),
        );
        return 0;
      }
      case "stats":
        return writeResult(
          buildSchemaStats(vault, reportReads, defaultConfigPath()),
          Boolean(flags["json"]),
          renderGenericText,
        );
      case "lint": {
        const { readBlockedRelationRows, resolveSearchConfig } = await (
          await import("../../../core/search/index.ts")
        )
          .openSearch()
          .groups("config", "blockedRelations");
        return writeResult(
          buildSchemaLint(
            vault,
            {
              readBlockedRelationRows,
              reportReads,
              dbPath: resolveSearchConfig({
                protectToOwner: restrictToOwner,
                platformDirsEnv: processDirsEnv(),
                vault,
                configPath: config ?? defaultConfigPath(),
                searchOperations: await searchConfigOperations(config ?? defaultConfigPath()),
              }).dbPath,
            },
            defaultConfigPath(),
          ),
          Boolean(flags["json"]),
          renderGenericText,
        );
      }
      case "graph":
        return writeResult(buildSchemaGraph(vault), Boolean(flags["json"]), renderGenericText);
      case "explain": {
        const token = positional[0];
        if (!token) throw new Error("schema explain requires a token");
        return writeResult(
          explainSchemaToken(vault, token, reportReads, defaultConfigPath()),
          Boolean(flags["json"]),
          renderGenericText,
        );
      }
      case "orphans":
        return writeResult(
          reviewSchemaOrphans(vault, reportReads, defaultConfigPath()),
          Boolean(flags["json"]),
          renderGenericText,
        );
      case "apply": {
        const mutationPayloads = (flags["mutation"] as string[] | undefined) ?? [];
        // Judged on the parsed batch, so `--mutation '[]'` is no mutation
        // either. Adoption runs on its own too, on a store-only machine: an
        // empty batch that changes no entry and records the adopted records
        // in its audit row. The lane refuses it on an unswitched machine,
        // where an empty apply would rewrite and re-attest `_brain.yaml`.
        const mutations = parseSchemaMutationPayloads(mutationPayloads);
        if (mutations.length === 0) {
          if (!flags["adopt-unattested"]) {
            throw new Error("schema apply requires --mutation JSON (or --adopt-unattested alone)");
          }
          if (!isStoreOnly({ vault, configPath: config })) {
            throw new Error(SCHEMA_ADOPT_ONLY_UNSWITCHED);
          }
        }
        // `--dry-run` is parsed for every schema subcommand. Until the
        // preview existed, `apply` accepted the flag and wrote anyway - an
        // operator asking to look first got a mutated vault schema.
        if (flags["dry-run"]) {
          return writeResult(
            previewSchemaMutations(vault, mutations),
            Boolean(flags["json"]),
            renderGenericText,
          );
        }
        const reason = flags["reason"] as string | undefined;
        const result = await applySchemaAdminMutations(vault, mutations, {
          configPath: defaultConfigPath(),
          host: mutationHost,
          actor: flags["actor"] as string,
          ...(reason !== undefined ? { reason } : {}),
          // The operator's own change (store-only machines write it as a
          // human-authority settings record).
          authority: "human",
          ...(flags["adopt-unattested"] ? { adoptUnattested: true } : {}),
        });
        return writeResult(result, Boolean(flags["json"]), renderGenericText);
      }
      case "sync": {
        const batchSize = Number.parseInt(flags["batch-size"] as string, 10);
        if (!Number.isInteger(batchSize) || batchSize <= 0) {
          throw new Error("--batch-size must be a positive integer");
        }
        // Refuses and exits non-zero: see `SchemaSyncUnavailableError`. The
        // flags above are still validated so an operator learns about a bad
        // `--batch-size` from the same message they always did.
        return writeResult(buildSchemaSyncResult(vault), Boolean(flags["json"]), renderGenericText);
      }
    }
  } catch (exc) {
    return fail(`schema failed: ${(exc as Error).message ?? exc}`);
  }

  return fail(`schema failed: unknown subcommand ${subcommand}`);
}

function writeResult<T>(value: T, json: boolean, renderText: (value: T) => string): number {
  if (json) return writeJson(value);
  process.stdout.write(renderText(value));
  return 0;
}

function writeJson(value: unknown): number {
  process.stdout.write(JSON.stringify(value, null, 2) + "\n");
  return 0;
}

function renderGenericText(value: unknown): string {
  return JSON.stringify(value, null, 2) + "\n";
}

/**
 * One line naming the integrity verdict, plus the evidence behind it.
 *
 * `unverified` carries its reason on the same line: the status alone would
 * tell an operator that something could not be checked without telling
 * them which of the three ways it happened, which is the silence this unit
 * removes rather than relocates. `modified` is followed by the shared
 * mismatch rendering, so it reads the same here as on every other
 * integrity surface.
 */
function renderIntegrityLines(
  integrity: SchemaPackIntegrity,
  modified: string,
): ReadonlyArray<string> {
  const reason =
    integrity.unverified_reason === undefined ? "" : ` (${integrity.unverified_reason})`;
  const lines = [`integrity: ${integrity.status}${reason}`];
  if (integrity.status === modified) {
    for (const mismatch of integrity.mismatches) lines.push(`  ${formatStampMismatch(mismatch)}`);
  }
  return lines;
}

function renderSchemaReportText(
  report: BrainSchemaReport,
  integrity: SchemaPackIntegrity,
  categories: ReadonlyArray<keyof BrainSchemaReport["vocabulary"]>,
  modified: string,
): string {
  const lines = [
    "brain schema",
    "",
    ...renderIntegrityLines(integrity, modified),
    "",
    "vocabulary:",
  ];
  for (const category of categories) {
    lines.push(`  ${category}: ${report.vocabulary[category].join(", ") || "(none)"}`);
  }
  lines.push("", "usage:");
  for (const category of categories) {
    const usage = report.usage[category].map((item) => `${item.token} x${item.count}`).join(", ");
    lines.push(`  ${category} usage: ${usage || "(none)"}`);
  }
  lines.push("", "findings:");
  if (report.findings.length === 0) {
    lines.push("  none");
  } else {
    for (const finding of report.findings) lines.push(`  ${renderFinding(finding)}`);
  }
  return lines.join("\n") + "\n";
}

/**
 * One finding as a line, exhaustively over the union.
 *
 * The `switch` with a `never` default is deliberate: this used to be two
 * `if`s and a trailing `return` that rendered EVERY other kind as
 * `[unused-declaration]`, so a new member of the union would have been
 * printed under the wrong label with no compile error to say so.
 */
function renderFinding(finding: SchemaReportFinding): string {
  switch (finding.kind) {
    case "unknown-token":
      return `[unknown-token] ${finding.category} ${finding.token} (${finding.path})`;
    case "link-constraint-violation":
      return (
        `[link-constraint-violation] ${finding.relation} ` +
        `${finding.source_type ?? "?"}->${finding.target_type ?? "?"} ` +
        `(${finding.source} -> ${finding.target})`
      );
    case "unreadable-artifact":
      return `[unreadable-artifact] ${finding.category} ${finding.path}: ${finding.detail}`;
    case "unused-declaration":
      return `[unused-declaration] ${finding.category} ${finding.token}`;
    default: {
      const unreachable: never = finding;
      return unreachable;
    }
  }
}
