/**
 * What a host pays for the registered surface: the advertised tools as
 * they go over the wire, the callable but unlisted aliases, the server
 * instructions by scope, and the budgeted `active.md` where a vault is
 * configured.
 *
 * `scripts/measure-token-surface.ts` starts these functions for a person.
 * As a metric the file starts that script of the build under test, so an
 * older build is measured by its own code.
 */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { brainActivePath } from "../../src/core/brain/paths.ts";
import { INJECT_BUDGET_CHARS_DEFAULT } from "../../src/core/brain/policy/config-exports.ts";
import { estimateTokens } from "../../src/core/brain/text/tokenizer.ts";
import { resolveVault } from "../../src/core/config.ts";
import { budgetActiveBody } from "../../src/core/rules/active-budget.ts";
import { TOOL_SCOPE, TOOL_SCOPES, type ToolScope } from "../../src/core/serving/index.ts";
import { parseFrontmatterText } from "../../src/core/vault.ts";
import { evaluateToolCapabilities } from "../../src/mcp/capabilities.ts";
import { buildInstructions } from "../../src/mcp/instructions.ts";
import { SERVER_NAME } from "../../src/mcp/protocol.ts";
import { type ToolDefinition, wireTool } from "../../src/mcp/tool-contract.ts";
import { buildToolTable } from "../../src/mcp/tools.ts";
import type { Metric } from "../lib/parts.ts";

interface ToolRow {
  readonly name: string;
  readonly chars: number;
  readonly tokens: number;
  readonly hidden: boolean;
}

export interface TokenSurface {
  readonly advertised_tools: number;
  readonly hidden_aliases: number;
  readonly advertised_chars: number;
  readonly advertised_tokens_estimate: number;
  readonly hidden_alias_chars: number;
  readonly instructions_full_chars: number;
  readonly instructions_writer_chars: number;
  readonly instructions_catalog_chars: number;
  readonly active_md: { readonly raw: number; readonly budgeted: number } | null;
  readonly top_tools: readonly { readonly name: string; readonly chars: number }[];
}

function wireSize(tool: ToolDefinition): number {
  return JSON.stringify(wireTool(tool)).length;
}

function sum(rows: ReadonlyArray<ToolRow>): { chars: number; tokens: number } {
  return rows.reduce((acc, r) => ({ chars: acc.chars + r.chars, tokens: acc.tokens + r.tokens }), {
    chars: 0,
    tokens: 0,
  });
}

function toolRows(): ToolRow[] {
  return buildToolTable(TOOL_SCOPE.full).map((t) => ({
    name: t.name,
    chars: wireSize(t),
    tokens: estimateTokens(JSON.stringify(t.inputSchema) + t.description),
    hidden: t.hidden === true,
  }));
}

/**
 * Every scope opens with the identity line, so every scope is measured.
 * The window is left unset on purpose: this measures the WIDEST block a
 * host can be handed, and a runtime that withholds tools is handed less.
 */
function instructionChars(): Record<ToolScope, number> {
  return Object.fromEntries(
    TOOL_SCOPES.map((scope) => [
      scope,
      buildInstructions({
        agent: "agent",
        scope,
        capabilities: evaluateToolCapabilities(buildToolTable(scope), {
          scope,
          serverName: SERVER_NAME,
        }).report,
      }).length,
    ]),
  ) as Record<ToolScope, number>;
}

function activeChars(): TokenSurface["active_md"] {
  const vault = resolveVault();
  if (vault === null || !existsSync(brainActivePath(vault))) return null;
  const raw = readFileSync(brainActivePath(vault), "utf8");
  const [, body] = parseFrontmatterText(raw);
  return {
    raw: raw.length,
    budgeted: budgetActiveBody(body.trim(), INJECT_BUDGET_CHARS_DEFAULT).length,
  };
}

/** Measures this checkout with the configuration of the process. */
export function measureTokenSurface(): TokenSurface {
  const rows = toolRows();
  const listed = rows.filter((r) => !r.hidden);
  const hidden = rows.filter((r) => r.hidden);
  const instructions = instructionChars();
  return {
    advertised_tools: listed.length,
    hidden_aliases: hidden.length,
    advertised_chars: sum(listed).chars,
    advertised_tokens_estimate: sum(listed).tokens,
    hidden_alias_chars: sum(hidden).chars,
    instructions_full_chars: instructions[TOOL_SCOPE.full],
    instructions_writer_chars: instructions[TOOL_SCOPE.writer],
    instructions_catalog_chars: instructions[TOOL_SCOPE.catalog],
    active_md: activeChars(),
    top_tools: listed
      .toSorted((a, b) => b.chars - a.chars)
      .slice(0, 10)
      .map((r) => ({ name: r.name, chars: r.chars })),
  };
}

/** The report as a person reads it. */
export function renderTokenSurface(report: TokenSurface): string {
  const active = report.active_md;
  return [
    `advertised tools      ${report.advertised_tools} (${report.advertised_chars} chars, ~${report.advertised_tokens_estimate} tokens)`,
    `hidden aliases        ${report.hidden_aliases} (${report.hidden_alias_chars} chars, callable but unlisted)`,
    `instructions (full)    ${report.instructions_full_chars} chars`,
    `instructions (writer)  ${report.instructions_writer_chars} chars`,
    `instructions (catalog) ${report.instructions_catalog_chars} chars`,
    active
      ? `active.md             ${active.raw} chars raw -> ${active.budgeted} chars injected (budget ${INJECT_BUDGET_CHARS_DEFAULT})`
      : "active.md             (no vault resolved)",
    "",
    "top tools by wire size:",
    ...report.top_tools.map((t) => `  ${String(t.chars).padStart(6)}  ${t.name}`),
  ].join("\n");
}

export default {
  dimension: "cost",
  title: "The registered surface, without a window",
  unit: "characters",
  stores: ["small"],
  async measure({ brain }) {
    const place = await brain("small");
    const script = join(place.build, "scripts/measure-token-surface.ts");
    const { code, stdout, stderr } = await place.run([process.execPath, script, "--json"]);
    if (code !== 0) throw new Error(`${script} failed: ${stderr.trim().slice(-400)}`);
    const report = JSON.parse(stdout) as TokenSurface;
    return [
      { name: "tools/advertised", value: report.advertised_chars },
      { name: "tools/hidden", value: report.hidden_alias_chars },
      { name: "instructions/full", value: report.instructions_full_chars },
      { name: "instructions/writer", value: report.instructions_writer_chars },
      { name: "instructions/catalog", value: report.instructions_catalog_chars },
    ];
  },
} satisfies Metric;
