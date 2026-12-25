/**
 * Concept-cluster assembler.
 *
 * Given a target Brain artifact id, gather every preference / retired
 * note that wikilinks to it (depth-1) and emit a deterministic
 * envelope. Optionally also include unlinked-mention rows so
 * downstream consumers see latent connections as well as formalised
 * ones.
 *
 * The helper is pure: no LLM call, no network I/O. The envelope is
 * stable enough to commit to a JSON schema; an external LLM consumer
 * can feed it through a synthesis prompt later without re-prompting
 * the structure.
 */

import { existsSync } from "node:fs";
import { join } from "node:path";

import type { ArtifactRefView } from "../artifact-ref-view.ts";
import { memoryFromStore } from "../../store/read/memory-ids.ts";
import { parseFrontmatter } from "../../vault.ts";
import { buildBacklinkIndex, type BacklinkRef } from "./backlinks.ts";
import { brainDirs } from "../paths.ts";
import { isoSecondAt, requirePolicyOperations } from "../../paths/index.ts";
import { normaliseWikilinkTarget } from "../wikilink.ts";
import {
  PREFERENCE_PAGE_MEMBERS,
  type PreferencePagePolicy,
  WIKILINK_AUDIT,
} from "./alias-index.ts";
import { findUnlinkedMentions, type MentionRef } from "./unlinked-mentions.ts";
import { requireVaultAdapter } from "../../vault-adapter/index.ts";

/** One linker pointing at the target. */
export interface ConceptLinker {
  readonly source: string;
  readonly sourceKind: BacklinkRef["sourceKind"];
  readonly field: string;
  readonly timestamp?: string;
  readonly targetAnchor?: string;
  readonly targetBlock?: string;
  readonly aliasSource?: string;
}

/** Concept-cluster envelope returned by {@link buildConceptCluster}. */
export interface ConceptClusterEnvelope {
  readonly targetId: string;
  readonly targetTitle: string;
  readonly linkers: ReadonlyArray<ConceptLinker>;
  readonly unlinkedMentions: ReadonlyArray<MentionRef>;
  readonly generatedAt: string;
}

export interface BuildConceptClusterOptions {
  /** The page views the title, the linkers and the mentions are read through. */
  readonly policy: PreferencePagePolicy;
  /** Observation instant in Unix milliseconds. */
  readonly nowMs: number;
  /** When true, populate `unlinkedMentions[]`. Default `false`. */
  readonly includeUnlinked?: boolean;
  /** Cap on unlinked-mention rows when included. Default `100`. */
  readonly unlinkedLimit?: number;
  /**
   * Owner scope both producers are asked under
   * (a-label-is-not-a-boundary, U3). `null` / absent hides nothing.
   *
   * Both of them, because a cluster is exactly the two: `linkers`
   * carries the id of every artifact that points AT the target, and
   * `unlinkedMentions` carries a verbatim line of body prose out of the
   * page that mentioned it. Threading the scope into one and not the
   * other would leave the more disclosive half open.
   */
  readonly ownerScope?: string | null;
  /**
   * The view of a caller below local reach, asked by both producers: a page it
   * hides links and mentions nothing, and neither does a log event that names one.
   */
  readonly refs?: ArtifactRefView;
}

/**
 * Assemble the concept-cluster envelope for `targetId`.
 *
 * Linkers are sorted by `(source asc, field asc)` so the output is
 * deterministic across filesystems that don't enumerate in a stable
 * order. Returns a frozen object.
 */
export function buildConceptCluster(
  vaultOrNull: string | null,
  targetId: string,
  opts: BuildConceptClusterOptions,
): ConceptClusterEnvelope {
  requirePolicyOperations(opts?.policy, PREFERENCE_PAGE_MEMBERS, "buildConceptCluster");
  const { policy } = opts;
  const vault = requireVaultAdapter(vaultOrNull, WIKILINK_AUDIT.conceptCluster);
  const normalised = normaliseWikilinkTarget(targetId);
  const scope = opts.ownerScope ?? null;
  const targetTitle = resolveTitle(vault, normalised, policy);

  const index = buildBacklinkIndex(vault, scope, {
    policy,
    ...(opts.refs === undefined ? {} : { refs: opts.refs }),
  });
  const refs = index.get(normalised) ?? [];
  const linkers: ConceptLinker[] = refs
    .map((r) =>
      Object.freeze({
        source: r.source,
        sourceKind: r.sourceKind,
        field: r.field,
        ...(r.timestamp !== undefined ? { timestamp: r.timestamp } : {}),
        ...(r.targetAnchor !== undefined ? { targetAnchor: r.targetAnchor } : {}),
        ...(r.targetBlock !== undefined ? { targetBlock: r.targetBlock } : {}),
        ...(r.aliasSource !== undefined ? { aliasSource: r.aliasSource } : {}),
      }),
    )
    .toSorted((a, b) => {
      const sa = a.source.localeCompare(b.source);
      if (sa !== 0) return sa;
      return a.field.localeCompare(b.field);
    });

  const unlinkedMentions = opts.includeUnlinked
    ? findUnlinkedMentions(vault, normalised, {
        policy,
        ...(opts.unlinkedLimit !== undefined ? { limit: opts.unlinkedLimit } : {}),
        ownerScope: scope,
        ...(opts.refs === undefined ? {} : { reachView: opts.refs }),
      })
    : Object.freeze([] as MentionRef[]);

  return Object.freeze({
    targetId: normalised,
    targetTitle,
    linkers: Object.freeze(linkers) as ReadonlyArray<ConceptLinker>,
    unlinkedMentions,
    generatedAt: isoSecondAt({ nowMs: opts.nowMs }),
  });
}

function resolveTitle(vault: string, targetId: string, policy: PreferencePagePolicy): string {
  if (memoryFromStore(vault)) {
    // Store-only (task 2.10): the preference fold's record, as its page.
    // The same two folders the legacy lookup reads.
    const page = policy.storePageInPreferenceFolders(vault, targetId);
    const titleRaw = page?.meta["title"];
    return typeof titleRaw === "string" && titleRaw.trim().length > 0 ? titleRaw.trim() : targetId;
  }
  const dirs = brainDirs(vault);
  const candidates = [
    join(dirs.preferences, `${targetId}.md`),
    join(dirs.retired, `${targetId}.md`),
  ];
  for (const c of candidates) {
    if (!existsSync(c)) continue;
    try {
      const [meta] = parseFrontmatter(c);
      const titleRaw = (meta as Record<string, unknown>)["title"];
      if (typeof titleRaw === "string" && titleRaw.trim().length > 0) {
        return titleRaw.trim();
      }
    } catch {
      continue;
    }
  }
  return targetId;
}
