import { posix } from "node:path";

import { isOwnerVisible, normalizeAgentScope } from "../../paths/index.ts";
import { type ArtifactRefView, UNFILTERED_ARTIFACT_REFS } from "../../brain/artifact-ref-view.ts";
import { logEntriesAtReach } from "../../brain/log-events-at-reach.ts";
import { vaultRelative } from "../../path-safety.ts";
import { collectAgentSourceContributions, summarizeAgentSources } from "./registry.ts";
import type { VaultProviderDeps } from "./vault-provider.ts";
import { summarizeAgentContributions } from "./summary.ts";
import type {
  AgentSourceContribution,
  AgentSourceContributionKind,
  AgentSourceSummary,
} from "./types.ts";

export interface AgentSourceQueryOptions {
  readonly agents?: ReadonlyArray<string>;
  readonly topic?: string;
  readonly query?: string;
  readonly kind?: AgentSourceContributionKind;
  readonly limit?: number;
  /**
   * Owner scope of the caller (context-integrity-gates, Unit A). A
   * contribution whose page declares a different owner is withheld;
   * ownerless contributions - including every log event, which has no
   * page to own it - always match. Absent filters nothing, so an
   * unscoped call is byte-identical to before.
   */
  readonly ownerScope?: string;
  /**
   * A reference view each contribution must also pass, typically the
   * caller's reach (`reachView`). It is asked over the contribution's id,
   * the page a `note` contribution names and every string of an event body,
   * which carries the written page's digest and size. Like the owner
   * scope it runs before the roster is folded, so a withheld contribution
   * is neither listed nor counted. Absent filters nothing.
   *
   * The log rows come judged by the one rule for them
   * (`logEntriesAtReach`), and a page the view hides is not read: its agent
   * is told by no contribution of another page.
   */
  readonly view?: ArtifactRefView;
  /**
   * A contribution as its caller will read it. A text filter must match that
   * too, so a match tells nothing of words the caller is not shown. With it
   * each contribution keeps `readFrom`, the page its text is prepared for,
   * which `asShown` leaves out.
   */
  readonly asShown?: (contribution: AgentSourceContribution) => AgentSourceContribution;
}

export interface AgentSourceQueryFilters {
  readonly agents: ReadonlyArray<string>;
  readonly topic: string | null;
  readonly query: string | null;
  readonly kind: AgentSourceContributionKind | null;
  readonly limit: number;
}

export interface AgentSourceQueryResult {
  readonly mode: "agent-query";
  readonly filters: AgentSourceQueryFilters;
  readonly available_agents: ReadonlyArray<AgentSourceSummary>;
  readonly unknown_agents: ReadonlyArray<string>;
  readonly total_matched: number;
  readonly returned: number;
  readonly contributions: ReadonlyArray<AgentSourceContribution>;
  readonly summary: string;
}

const DEFAULT_LIMIT = 50;

export function queryAgentSources(
  vault: string,
  deps: VaultProviderDeps,
  opts: AgentSourceQueryOptions = {},
): AgentSourceQueryResult {
  const ownerScope = normalizeAgentScope(opts.ownerScope);

  // The ownership filter runs FIRST, and the roster is folded from what
  // survives it. Listing the agents independently of the filter reported
  // the withheld contributions' topics verbatim and counted them, so a
  // correct `total_matched` sat next to a roster that named exactly what
  // it withheld (context-integrity-gates, A5). An unscoped call filters
  // nothing, so the roster is the same array it always was.
  // A contribution read from the store's `private` partition is withheld
  // below local reach whatever it names, and the mark itself never leaves.
  const withholdsPrivate = opts.view?.withholdsPrivate === true;
  const visible = collectAgentSourceContributions(vault, readsAtReach(deps, vault, opts.view))
    .filter(
      (contribution) =>
        !(withholdsPrivate && contribution.fromPrivatePartition === true) &&
        (ownerScope === null || isOwnerVisible(contribution.owner ?? null, ownerScope)) &&
        (opts.view === undefined || opts.view.row(...contributionRefs(contribution, opts.view))),
    )
    .map((contribution) => withoutInternalFields(contribution, opts.asShown !== undefined));
  const availableAgents = summarizeAgentSources(visible);
  const availableIds = new Set(availableAgents.map((a) => a.id));
  const selectedAgents = normalizeAgents(
    opts.agents,
    availableAgents.map((a) => a.id),
  );
  const selectedSet = new Set(selectedAgents);
  const unknownAgents = selectedAgents.filter((agent) => !availableIds.has(agent));
  const topic = normalizeTextFilter(opts.topic);
  const query = normalizeTextFilter(opts.query);
  const limit = normalizeLimit(opts.limit);

  const matched = visible.filter((contribution) => {
    if (!contribution.agents.some((agent) => selectedSet.has(agent))) return false;
    if (opts.kind !== undefined && contribution.kind !== opts.kind) return false;
    if (topic !== null && contribution.topic !== topic) return false;
    if (query !== null && !matchesText(contribution, query)) return false;
    if (query !== null && opts.asShown && !matchesText(opts.asShown(contribution), query)) {
      return false;
    }
    return true;
  });
  const returned = Object.freeze(matched.slice(0, limit));

  return Object.freeze({
    mode: "agent-query",
    filters: Object.freeze({
      agents: Object.freeze(selectedAgents),
      topic,
      query,
      kind: opts.kind ?? null,
      limit,
    }),
    available_agents: availableAgents,
    unknown_agents: Object.freeze(unknownAgents),
    total_matched: matched.length,
    returned: returned.length,
    contributions: returned,
    summary: summarizeAgentContributions(returned, selectedAgents),
  });
}

function normalizeAgents(
  agents: ReadonlyArray<string> | undefined,
  fallbackAgents: ReadonlyArray<string>,
): string[] {
  const raw = agents === undefined || agents.length === 0 ? fallbackAgents : agents;
  const out: string[] = [];
  const seen = new Set<string>();
  for (const value of raw) {
    const agent = value.trim();
    if (!agent || seen.has(agent)) continue;
    seen.add(agent);
    out.push(agent);
  }
  return out;
}

function normalizeTextFilter(value: string | undefined): string | null {
  if (value === undefined) return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function normalizeLimit(value: number | undefined): number {
  if (value === undefined) return DEFAULT_LIMIT;
  if (!Number.isInteger(value) || value < 1) {
    throw new TypeError("agent-source query limit must be a positive integer");
  }
  return value;
}

function matchesText(contribution: AgentSourceContribution, query: string): boolean {
  const needle = query.toLowerCase();
  const fields = [
    contribution.id,
    contribution.title,
    contribution.text,
    contribution.topic ?? "",
    contribution.scope ?? "",
    contribution.agents.join(" "),
  ];
  return fields.some((field) => field.toLowerCase().includes(needle));
}

/** The reads of the provider without the pages and the log rows `view` hides. */
function readsAtReach(
  deps: VaultProviderDeps,
  vault: string,
  view: ArtifactRefView = UNFILTERED_ARTIFACT_REFS,
): VaultProviderDeps {
  if (view.filtersNothing) return deps;
  return {
    ...deps,
    readAllLogEntries: (from) => logEntriesAtReach(view, deps.readAllLogEntries(from)),
    memoryFolderPages: (from, folder, options) =>
      deps
        .memoryFolderPages(from, folder, options)
        .filter((page) => view.visible(vaultRelative(page.path, vault))),
  };
}

/**
 * The references a contribution answers for: its id (a preference or
 * signal id resolves to that Brain page), the page it was read from, the
 * page a `note` contribution names, and every string of the event body it
 * echoes.
 */
function contributionRefs(
  contribution: AgentSourceContribution,
  view: ArtifactRefView,
): ReadonlyArray<string | undefined> {
  const refs: Array<string | undefined> = [
    contribution.id,
    contribution.path,
    contribution.readFrom,
    ...pagesOfId(contribution, view),
  ];
  const body = contribution.data["body"];
  if (body !== null && typeof body === "object") {
    for (const value of Object.values(body as Record<string, unknown>)) {
      for (const item of Array.isArray(value) ? value : [value]) {
        if (typeof item === "string" && item.length > 0) refs.push(item);
      }
    }
  }
  return refs;
}

/**
 * The page the id of a contribution names in the folder it was read from: an
 * id that ends like a file name leads its reference to another page.
 */
function pagesOfId(
  { id, readFrom }: AgentSourceContribution,
  { pages }: ArtifactRefView,
): ReadonlyArray<string> {
  if (readFrom === undefined) return [];
  const page = posix.join(posix.dirname(readFrom), `${id}.md`);
  return pages?.hasPath(page) === true ? [page] : [];
}

/** The contribution as it leaves this module: without its internal fields, but the page on request. */
function withoutInternalFields(
  contribution: AgentSourceContribution,
  keepsPage: boolean,
): AgentSourceContribution {
  const { fromPrivatePartition: mark, readFrom, ...rest } = contribution;
  if (mark === undefined && readFrom === undefined) return contribution;
  return Object.freeze(keepsPage && readFrom !== undefined ? { ...rest, readFrom } : rest);
}
