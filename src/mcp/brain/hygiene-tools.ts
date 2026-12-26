import { OWNER_SCOPE_DELIVERY_POLICY } from "../owner-scope-refusal.ts";
import {
  MissingOperationError,
  DEFAULT_SCAN_IDS,
  HYGIENE_DETECTOR_IDS,
  isHygieneDetectorId,
} from "../../core/paths/index.ts";
import { openDecisionModel } from "../../core/decision-model/index.ts";
import { resolveConfiguredSecret } from "../../core/config.ts";
import {
  defaultConfigSnapshotGate,
  oneRecoveryPointGate,
} from "../../core/snapshots/snapshot-gate.ts";
import { contextVault, openRulePolicy } from "../tool-contract.ts";
import { defaultConfigPath } from "../../core/config.ts";
import { callerEnv, loadPermissionWarnings } from "../../core/runtime/index.ts";
/**
 * Hygiene surface: scan / apply / refresh / archive_get over the findings
 * pipeline (continuity-hygiene-freshness suite; kanban t_698db8f7,
 * t_da3f138f, t_db375a60, t_d9624ef6, t_fe490119; archive_get from the
 * answer-trust wave).
 *
 * One tool, four modes:
 *   - `scan` (default): read-only digest of detector findings, with
 *     resolver verdicts attached when this machine's configuration names
 *     a resolver (`hygiene.resolver_cmd`);
 *   - `apply`: execute an explicit plan selected by finding ids -
 *     ids are REQUIRED, a bare apply never runs everything blindly;
 *   - `refresh`: the targeted-recompile path for stale derived pages
 *     (`dry_run` previews with zero writes);
 *   - `archive_get`: resolve an ingest summary's `source_archive_hash` to
 *     the archived (redacted) source bytes. LOCAL reach only - a remote
 *     caller gets the answer an absent entry gives, never the bytes, so
 *     the archive can never make a withheld source more reachable than
 *     the digest that names it.
 *
 * The resolver command comes exclusively from the configuration of this
 * machine - never from a tool argument and never from the settings of the
 * brain, so neither an MCP caller nor whoever shares the brain decides what
 * this server runs. One the brain names is not run, and the answer says so
 * as `resolver_notice`.
 */

import { isAbsolute } from "node:path";
import {
  LANE_ENTRY_WITHHELD_MESSAGE,
  LaneEntryWithheldError,
} from "../../core/store/lane-reach-guard.ts";

import { resolveAgentName, resolveDeviceId } from "../../core/config.ts";
import type { PolicySettingReadsGroup } from "../../core/brain/policy/index.ts";
import { openSettingReads } from "../tool-contract.ts";
import { gatedOwnerScopeView } from "../../core/sources/owner-scope-view.ts";
import { everyArtifactRefView, type ArtifactRefView } from "../../core/brain/artifact-ref-view.ts";
import { reachView } from "../../core/sources/reach-view.ts";
import { contextReach } from "../tool-contract.ts";
import { TRANSPORT_REACH } from "../../core/paths/index.ts";
import type {
  HygieneFinding,
  HygieneScanReport,
  HygieneScanPort,
  UpkeepHygieneScanGroup,
} from "../../core/upkeep/index.ts";
import type { HygieneDetectorId } from "../../core/paths/index.ts";
import { runJsonCommandBridgeAwaited } from "../../core/reliability/command-bridge.ts";
import { archivePage, executeRecompile, planRecompile } from "../../core/brain/recompile.ts";
import type {
  LinkRatchetMeasurement,
  LinkRatchetUnmeasurableReason,
} from "../../core/search/index.ts";
import {
  ARCHIVE_VERIFICATION,
  isArchiveHash,
  readSourceArchiveEntry,
  sourceArchiveCitingPages,
} from "../../core/sources/provenance/source-archive.ts";
import { coerceBool, coerceStr } from "../coerce.ts";
import { redactErrorForCaller } from "../error-redaction.ts";
import { MCPError } from "../protocol.ts";
import { INVALID_PARAMS } from "../../core/serving/index.ts";
import { MCP_PREVIEW_BUDGET } from "../preview-budget.ts";
import type { ServerContext, ToolDefinition } from "../tool-contract.ts";
import { enforceCountGuard, readCountGuardArgs, vaultRelativeSafe } from "./shared.ts";
import { toolPath } from "./device-path.ts";
import { rulesCountedFor, sourceRefShown } from "./reach-events.ts";
import {
  readableAtContextReach,
  readableAtContextReachOrUndefined,
  type SourceShown,
  sourceRefView,
} from "./reach-readable.ts";
import { restrictToOwner } from "../../core/runtime/index.ts";
import { processDirsEnv } from "../../core/runtime/index.ts";
import {
  dedupVerdictOperations,
  hygieneApplyOperations,
  hygieneScanOperations,
  retargetOperations,
  searchConfigOperations,
} from "../rule-claims-operations.ts";

/**
 * The prose of one error row in a scan, refresh or apply payload, stated
 * for the caller's reach. These rows ride the SUCCESS channel, which the
 * server's redactor never sees - it wraps thrown errors only - and a
 * detector or executor failure forwards Node's fs text, which names
 * absolute host paths, verbatim. Below local reach the same substitution
 * a throw gets at this reach is applied here, so one class of text
 * cannot be redacted on one channel and ride raw on the other; at local
 * reach the row is unchanged, as a throw's is.
 */
function errorRowForCaller<E extends { readonly message: string }>(ctx: ServerContext, row: E): E {
  const reach = contextReach(ctx);
  if (reach === TRANSPORT_REACH.local) return row;
  return { ...row, message: redactErrorForCaller(row.message, ctx.vault, reach) };
}

function coerceStringArray(args: Record<string, unknown>, key: string): string[] | undefined {
  const raw = args[key];
  if (raw === undefined) return undefined;
  if (!Array.isArray(raw) || !raw.every((value) => typeof value === "string")) {
    throw new MCPError(INVALID_PARAMS, `'${key}' must be an array of strings`);
  }
  return raw;
}

/** What one scan reads by: the caller's view, and the records counted through it. */
interface CallerSight {
  readonly view: ArtifactRefView;
  readonly operations: HygieneScanPort;
}

async function scanWithResolver(
  ctx: ServerContext,
  detectors: HygieneDetectorId[] | undefined,
  now: Date,
  /** What the caller may see, asked anew for each scan: views keep the answers they gave. */
  sightOfNow: () => Promise<CallerSight>,
  {
    runHygieneScan,
    resolveConflictFindingsAwaited,
  }: Pick<UpkeepHygieneScanGroup, "runHygieneScan" | "resolveConflictFindingsAwaited">,
  { readBrainCommand }: Pick<PolicySettingReadsGroup, "readBrainCommand">,
  /** The findings an apply names; null for a scan, which shows them all. */
  selected: ReadonlyArray<string> | null,
): Promise<{
  readonly report: HygieneScanReport;
  readonly view: ArtifactRefView;
  /** Why no resolver ran although one is named somewhere, or null. */
  readonly resolverNotice: string | null;
}> {
  const vault = ctx.vault;
  const scan = ({ view, operations }: CallerSight): HygieneScanReport =>
    runHygieneScan(vault, {
      ...(detectors !== undefined && detectors.length > 0 ? { detectors } : {}),
      now,
      operations,
      // A cited page the caller may not read at its reach answers as an absent one.
      readable: readableAtContextReach(ctx),
      ...(view.withholdsPrivate === true
        ? { visible: view.visible, sourceVisible: sourceRefView(ctx, view).visible }
        : {}),
      configPath: ctx.configPath ?? defaultConfigPath(),
    });
  const sight = await sightOfNow();
  const view = sight.view;
  const report = scan(sight);
  // The resolver judges conflicts alone. An apply that names none does not
  // wait for it, so nothing changes between its scan and its first action.
  const judged = ({ id, detector }: HygieneFinding): boolean =>
    detector === "conflicts" && (selected === null || selected.includes(id));
  if (!report.findings.some(judged)) return { report, view, resolverNotice: null };
  const { command: resolverCmd, notice } = readBrainCommand(
    "hygiene.resolver_cmd",
    vault,
    ctx.configPath ?? defaultConfigPath(),
  );
  if (resolverCmd === undefined) return { report, view, resolverNotice: notice };
  const resolved = await resolveConflictFindingsAwaited(vault, report.findings, {
    resolverCmd,
    resolveConflict: runJsonCommandBridgeAwaited,
  });
  // Other calls may have changed the pages while the resolver worked: the answer
  // tells, and an apply acts on, what is there now and what the caller may see
  // now, with the verdicts on conflicts that are the same.
  const verdicts = new Map(
    report.findings.map((finding, at) => [JSON.stringify(finding), resolved[at]!]),
  );
  const sightNow = await sightOfNow();
  const current = scan(sightNow);
  const findings = current.findings.map(
    (finding) => verdicts.get(JSON.stringify(finding)) ?? finding,
  );
  return {
    report: Object.freeze({ ...current, findings }),
    view: sightNow.view,
    resolverNotice: null,
  };
}

/**
 * The artifacts one finding would disclose, as the owner-scope view
 * spells references: an absolute path rendered vault-relative, anything
 * else left as the Brain artifact id it already is.
 *
 * `isAbsolute`, not a leading-`/` test: a Windows page path
 * (`C:\vault\Brain\x.md`) failed that test, went out as a host path,
 * and reached the owner-scope view in a spelling no visibility rule
 * matches. Exported for unit tests.
 *
 * @internal
 */
export function findingRefs(vault: string, finding: HygieneFinding): ReadonlyArray<string> {
  return finding.targets.map((target) =>
    isAbsolute(target) ? vaultRelativeSafe(vault, target) : target,
  );
}

/**
 * Evidence that is no page: the folder and the shared beginning of the names a
 * collision is about, both read off the notes the finding lists.
 */
const NAMES_NO_PAGE: ReadonlySet<string> = new Set(["directory", "stem"]);

/**
 * The finding without the pages its evidence names that the caller may not
 * read. A page that is gone leaves with them, so what is missing from the
 * evidence does not tell one from the other.
 */
function withShownEvidence(finding: HygieneFinding, shown: SourceShown): HygieneFinding {
  const hidden = (value: unknown): boolean => typeof value === "string" && !shown(value);
  const evidence = Object.entries(finding.evidence)
    .filter(([key, value]) => NAMES_NO_PAGE.has(key) || !hidden(value))
    .map(([key, value]) => [
      key,
      Array.isArray(value) ? value.filter((each) => !hidden(each)) : value,
    ]);
  return { ...finding, evidence: Object.fromEntries(evidence) };
}

function findingView(vault: string, finding: HygieneFinding): Record<string, unknown> {
  return {
    id: finding.id,
    detector: finding.detector,
    severity: finding.severity,
    title: finding.title,
    targets: findingRefs(vault, finding),
    proposed_action: finding.proposed_action,
    evidence: finding.evidence,
  };
}

/**
 * The `link_integrity.reason` a scan reports below local reach, where the
 * count is not taken at all (docs/mcp.md, `brain_hygiene`). It sits beside
 * the reasons the measurement itself returns, in
 * {@link LinkIntegrityReason}.
 */
export const LINK_INTEGRITY_REACH_REASON = "reach" as const;

/** Every `link_integrity.reason` a scan can report. */
export type LinkIntegrityReason =
  | LinkRatchetUnmeasurableReason
  | typeof LINK_INTEGRITY_REACH_REASON;

/**
 * Vault-wide link integrity, reported beside the detector findings
 * (context-integrity-gates, unit G).
 *
 * An ADDITIVE top-level key, not a fifth detector: `HYGIENE_DETECTOR_IDS`
 * is a closed tuple validated in three places including this tool's own
 * input-schema enum, so extending it would change the tool contract.
 *
 * `dangling` counts the link rows the READ-TIME resolution ladder
 * leaves unresolved - broken as the reader of this vault experiences
 * it, not as the raw `target_document_id` column reports it. The
 * `definition` key names the rule that produced the number.
 *
 * Read-only over the index the operator's searches already use, and
 * refused unless that index records a full resolution pass - so
 * `measured: false` with a reason is a real outcome here, never
 * flattened into a zero.
 */
async function linkIntegrityView(ctx: ServerContext): Promise<Record<string, unknown>> {
  // The measurement is taken over the whole index, withheld pages
  // included, so its counts would move when a page the caller may not
  // read appears or goes. Below local reach the number is not taken at
  // all, which is the same answer whether such a page exists or not.
  const { DANGLING_LINK_DEFINITION, measureFromIndex } = await (
    await import("../../core/search/index.ts")
  )
    .openSearch()
    .ratchet();
  if (contextReach(ctx) !== TRANSPORT_REACH.local) {
    return {
      definition: DANGLING_LINK_DEFINITION,
      measured: false,
      reason: LINK_INTEGRITY_REACH_REASON satisfies LinkIntegrityReason,
      detail: "link integrity is measured over the whole index and is reported at local reach only",
    };
  }
  let measurement: LinkRatchetMeasurement;
  try {
    const { resolveSearchConfig } = await (
      await import("../../core/search/index.ts")
    )
      .openSearch()
      .config();
    measurement = await measureFromIndex(
      resolveSearchConfig({
        protectToOwner: restrictToOwner,
        platformDirsEnv: processDirsEnv(),
        vault: ctx.vault,
        configPath: ctx.configPath ?? defaultConfigPath(),
        searchOperations: await searchConfigOperations(ctx.configPath ?? defaultConfigPath()),
      }),
    );
  } catch (e) {
    if (e instanceof MissingOperationError) throw e;
    // A read-only scan is never failed by the reporting layer.
    return {
      definition: DANGLING_LINK_DEFINITION,
      measured: false,
      reason: "index-unreadable" satisfies LinkIntegrityReason,
      detail: e instanceof Error ? e.message : String(e),
    };
  }
  if (!measurement.measurable) {
    return {
      definition: measurement.definition,
      measured: false,
      reason: measurement.reason satisfies LinkIntegrityReason,
      detail: measurement.detail,
    };
  }
  return {
    definition: measurement.definition,
    measured: true,
    dangling: measurement.dangling,
    links: measurement.links,
    documents: measurement.documents,
  };
}

/**
 * Per-detector counts over the findings actually returned.
 *
 * Every detector that RAN keeps a key, so a detector with nothing to say
 * is still reported as having run with zero - the distinction between
 * "not run" and "found nothing" that `detectors_run` and `counts`
 * together carry.
 */
function countByDetector(
  detectorsRun: ReadonlyArray<HygieneDetectorId>,
  findings: ReadonlyArray<HygieneFinding>,
): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const detector of detectorsRun) counts[detector] = 0;
  for (const finding of findings) {
    counts[finding.detector] = (counts[finding.detector] ?? 0) + 1;
  }
  return counts;
}

async function toolBrainHygiene(
  ctx: ServerContext,
  args: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  const { verdictFields } = await openDecisionModel().verdicts();
  const { decisionThresholdsPathFor } = await openDecisionModel().config();
  const { permissionWarningSinkFor } = await loadPermissionWarnings();
  const mode = args["mode"] ?? "scan";
  if (mode !== "scan" && mode !== "apply" && mode !== "refresh" && mode !== "archive_get") {
    throw new MCPError(INVALID_PARAMS, "'mode' must be one of: scan, apply, refresh, archive_get");
  }

  if (mode === "archive_get") {
    // The bounded-fetch posture of brain_artifact_get, one visibility rule
    // tighter: the hash is the caller's argument and is validated as one
    // before it names a path, an unknown hash is a NAMED miss (never an
    // error a caller would retry), and the store answers at LOCAL reach
    // only - a remote caller gets the answer an absent entry gives, so the
    // response can neither confirm an entry's existence nor carry bytes.
    const hash = coerceStr(args, "hash", true)!;
    if (!isArchiveHash(hash)) {
      throw new MCPError(INVALID_PARAMS, "'hash' must be a 64-hex sha-256 digest");
    }
    if (contextReach(ctx) !== TRANSPORT_REACH.local) {
      return { hash, archive: ARCHIVE_VERIFICATION.missing };
    }
    // The owner boundary, the same one the scan applies to its report: a
    // caller under an enforced owner scope reads pages only through the
    // per-path view, so an entry whose every citing page is withheld
    // answers exactly as an absent one. Answering its state or its bytes
    // would let a scoped agent confirm a guess about evidence it may not
    // read - the scan withholds those citing pages through the gated view,
    // and this read would otherwise stand beside it as a confirm-a-guess
    // oracle (the leak the design cites for refusing digests).
    const readable = readableAtContextReachOrUndefined(ctx);
    if (readable !== undefined && !sourceArchiveCitingPages(ctx.vault, hash).some(readable)) {
      return { hash, archive: ARCHIVE_VERIFICATION.missing };
    }
    const entry = readSourceArchiveEntry(ctx.vault, hash);
    if (entry === null) return { hash, archive: ARCHIVE_VERIFICATION.missing };
    return {
      hash,
      archive: entry.state,
      bytes: entry.bytes,
      content: entry.text,
    };
  }

  const now = new Date();
  const dryRun = coerceBool(args, "dry_run") === true;

  const upkeep = (await import("../../core/upkeep/index.ts")).openUpkeep();
  if (mode === "refresh") {
    const { assertRecompileEntryAtReach } = await upkeep.hygieneApply();
    const { storePreferenceEntry } = await hygieneApplyOperations();
    const policy = { ...(await openRulePolicy()), storePreferenceEntry };
    // A derived page the caller cannot read at its reach is treated as
    // absent: it is neither planned, named nor re-derived or archived, so
    // the plan and the result read as in a vault without it.
    const readable = readableAtContextReachOrUndefined(ctx);
    const planOptions = { configPath: ctx.configPath ?? defaultConfigPath(), policy };
    const plan =
      readable === undefined
        ? planRecompile(ctx.vault, planOptions)
        : Object.freeze({
            entries: Object.freeze(
              planRecompile(ctx.vault, { ...planOptions, readable }).entries.filter((entry) =>
                readable(vaultRelativeSafe(ctx.vault, entry.page)),
              ),
            ),
          });
    // What a run may touch is planned over every source; a dry run runs nothing.
    const fullPlan =
      readable === undefined || dryRun ? plan : planRecompile(ctx.vault, planOptions);
    // Judged per entry (change `lane-reach-residuals`, design R11): below
    // local reach an entry whose page is held in `private` on the fold of
    // every partition is refused with the fixed answer before it is
    // rederived or archived, and the other entries run (a dry run writes
    // nothing, so nothing is refused).
    const refused: { page: string; message: string }[] = [];
    const runnable = dryRun
      ? plan
      : Object.freeze({
          entries: Object.freeze(
            plan.entries.filter((entry) => {
              // A manual entry is only reported: it writes nothing.
              if (entry.kind === "manual") return true;
              // Planned from a source the caller may not read: what that
              // source holds would decide otherwise, so the page stays. That
              // it stays can be seen; the answer names no cause.
              if (!fullPlan.entries.some((e) => e.page === entry.page && e.kind === entry.kind)) {
                refused.push({ page: entry.page, message: LANE_ENTRY_WITHHELD_MESSAGE });
                return false;
              }
              try {
                assertRecompileEntryAtReach(
                  ctx.vault,
                  entry,
                  ctx.configPath ?? defaultConfigPath(),
                  policy,
                  planRecompile,
                );
                return true;
              } catch (err) {
                if (!(err instanceof LaneEntryWithheldError)) throw err;
                refused.push({ page: entry.page, message: err.message });
                return false;
              }
            }),
          ),
        });
    const result = await executeRecompile(ctx.vault, runnable, defaultConfigSnapshotGate(), {
      configPath: ctx.configPath ?? defaultConfigPath(),
      policy,
      dryRun,
      agent: resolveAgentName(ctx.configPath ?? undefined),
      now,
    });
    return {
      mode,
      dry_run: result.dry_run,
      plan: plan.entries.map((entry) => ({
        kind: entry.kind,
        page: toolPath(ctx, entry.page),
        reason: entry.reason,
      })),
      rederived: result.rederived.map((page) => toolPath(ctx, page)),
      archived: result.archived.map((page) => toolPath(ctx, page)),
      manual: result.manual.map((page) => toolPath(ctx, page)),
      errors: [...refused, ...result.errors].map((row) => errorRowForCaller(ctx, row)),
    };
  }

  const detectorsRaw = coerceStringArray(args, "detectors");
  const detectors = detectorsRaw?.filter(isHygieneDetectorId);
  if (detectorsRaw !== undefined && detectors!.length !== detectorsRaw.length) {
    throw new MCPError(
      INVALID_PARAMS,
      `'detectors' entries must be: ${HYGIENE_DETECTOR_IDS.join(", ")}`,
    );
  }
  const ids = coerceStringArray(args, "ids");
  if (mode === "apply" && (ids === undefined || ids.length === 0)) {
    throw new MCPError(INVALID_PARAMS, "apply requires explicit finding 'ids' from a prior scan");
  }
  const operations = await hygieneScanOperations();
  const { runHygieneScan, resolveConflictFindingsAwaited } = await upkeep.hygieneScan();
  const sightOfNow = async (): Promise<CallerSight> => {
    const counted = await rulesCountedFor(ctx, operations);
    const view = everyArtifactRefView(
      gatedOwnerScopeView(
        ctx.vault,
        ctx.agentName,
        defaultConfigPath(),
        OWNER_SCOPE_DELIVERY_POLICY,
      ),
      reachView(ctx.vault, contextReach(ctx)),
    );
    return { view, operations: counted };
  };
  // Only an apply writes pages and retargets links, so only it loads those operations.
  const openApply = async () => {
    const { applyHygienePlan, buildHygienePlan } = await upkeep.hygieneApply();
    const policy = {
      ...(await openRulePolicy()),
      ...(await retargetOperations()),
      ...(await hygieneApplyOperations()),
    };
    return { applyHygienePlan, buildHygienePlan, policy };
  };
  // Loaded before the scan: a load after it would let another program change a
  // page between the last look and the first action.
  const applying = mode === "apply" ? await openApply() : null;
  const {
    report: scanned,
    view,
    resolverNotice,
  } = await scanWithResolver(
    ctx,
    detectors,
    now,
    sightOfNow,
    { runHygieneScan, resolveConflictFindingsAwaited },
    await openSettingReads(),
    applying === null ? null : (ids ?? []),
  );

  // The owner boundary is applied to the REPORT, once, before EITHER mode
  // reads it. `findings[].targets` are artifact ids (or absolute paths
  // rendered vault-relative) and the `title` spells the same artifact out
  // in prose (a-label-is-not-a-boundary, U3, recon C2).
  //
  // Hoisted out of the `scan` branch on purpose. While it lived there,
  // `apply` planned against the UNFILTERED report, so a caller scoped to
  // one owner whose scan correctly returned nothing could still hand a
  // finding id to `apply` and merge, retire or archive another owner's
  // preference - and read both hidden ids back out of the applier's
  // `detail`. Finding ids are derivable rather than secret
  // (`hygiene/detectors/id.ts` hashes the sorted target list), so
  // withholding them from the scan was never the boundary; this is.
  //
  // Filtering the report rather than the plan is also what makes a hidden
  // finding IDENTICAL TO ABSENT: `buildHygienePlan` indexes what it is
  // given, so an id it cannot see lands in `unknown_ids` exactly as an id
  // nobody ever issued does. A separate "withheld" bucket - or a hidden
  // id landing in `excluded_review` while a nonexistent one lands in
  // `unknown_ids` - would be an existence oracle over the same
  // population the scan just refused to enumerate
  // (`preferences-collect.ts` states the convention).
  // Both rules, ANDed, on the seam the owner rule already sits on. The
  // detectors that name several pages in one finding, or quote what a page
  // says, leave a refused page out themselves (`HygieneDetectorContext`);
  // this is where any other finding about one stops, a detector added
  // later included.
  const kept = view.keep(scanned.findings, (f) => findingRefs(ctx.vault, f));
  const findings =
    contextReach(ctx) === TRANSPORT_REACH.local
      ? kept
      : kept.map((finding) => withShownEvidence(finding, sourceRefShown(ctx)));
  const report: HygieneScanReport = Object.freeze({ ...scanned, findings });
  // Said beside a conflict the caller is shown, and nowhere else: a sentence
  // about one that was withheld would tell that it is there.
  const notice =
    resolverNotice !== null &&
    kept.some(
      ({ id, detector }) => detector === "conflicts" && (applying === null || ids?.includes(id)),
    )
      ? { resolver_notice: resolverNotice }
      : {};

  if (applying === null) {
    // Optional decision-model verdicts on the visible dedup findings
    // (use `dedup`). Off: null and the listing below is unchanged. The
    // verdicts are advisory output only; `apply` never sees them.
    const { annotateDedupFindings } = await upkeep.hygieneVerdicts();
    const annotated = await annotateDedupFindings(
      ctx.vault,
      findings,
      {
        configPath: ctx.configPath ?? defaultConfigPath(),
        protectToOwner: ctx.protectToOwner,
        markSource: processDirsEnv(),
        env: callerEnv(),
        thresholdsPath: decisionThresholdsPathFor(callerEnv(), defaultConfigPath()),
        resolveSecret: resolveConfiguredSecret,
      },
      defaultConfigPath(),
      dedupVerdictOperations(operations),
    );
    // `counts` is recomputed from the visible findings: a count over the
    // unfiltered set would report how many findings were withheld.
    return {
      mode,
      generated_at: report.generated_at,
      detectors_run: report.detectors_run,
      counts: countByDetector(report.detectors_run, findings),
      findings:
        annotated === null
          ? findings.map((finding) => findingView(ctx.vault, finding))
          : annotated.map((a) => ({ ...findingView(ctx.vault, a.item), ...verdictFields(a) })),
      errors: report.errors.map((row) => errorRowForCaller(ctx, row)),
      link_integrity: await linkIntegrityView(ctx),
      ...notice,
    };
  }

  const { applyHygienePlan, buildHygienePlan, policy } = applying;
  const plan = buildHygienePlan(report, { ids: ids ?? [] });
  const { expect, strict } = readCountGuardArgs(args);
  // Guard on the selected findings BEFORE applying so an unexpected blast
  // radius aborts without touching the vault.
  enforceCountGuard({
    matched: plan.selected.length,
    expect,
    strict,
    willMutate: !dryRun,
    matchList: plan.selected.map((finding) => finding.id),
  });
  // Each action is judged on its own members below local reach
  // (`members-at-reach.ts`): a refused action is one entry of `errors`.
  const result = await applyHygienePlan(ctx.vault, plan, {
    configPath: ctx.configPath ?? defaultConfigPath(),
    policy,
    snapshotGate: oneRecoveryPointGate(() => ({
      configPath: ctx.configPath ?? defaultConfigPath(),
    })),
    archivePage,
    executeRecompile,
    planRecompile,
    dryRun,
    platformDirsEnv: processDirsEnv(),
    warn: permissionWarningSinkFor(contextVault(ctx), ctx.configPath),
    agent: resolveAgentName(ctx.configPath ?? undefined),
    now,
    resolveDeviceId,
    ...(ctx.configPath ? { configPath: ctx.configPath } : {}),
    // The deny consult on the destructive retire route answers for the
    // credential-minted subject, never for the config agent - the same
    // threading every other destructive surface applies (write-side
    // trust, Task 7).
    ...(ctx.requestIdentity !== undefined ? { subject: ctx.requestIdentity } : {}),
    readable: readableAtContextReachOrUndefined(ctx),
  });
  return {
    mode,
    dry_run: result.dry_run,
    selected: plan.selected.map((finding) => finding.id),
    excluded_review: plan.excluded_review,
    unknown_ids: plan.unknown_ids,
    planned: result.planned,
    applied: result.applied,
    // Honest matched-vs-changed: findings selected vs. findings actually applied.
    matched: plan.selected.length,
    changed: result.applied.length,
    errors: result.errors.map((row) => errorRowForCaller(ctx, row)),
    ...notice,
  };
}

export const HYGIENE_TOOLS: ReadonlyArray<ToolDefinition> = Object.freeze([
  {
    name: "brain_hygiene",
    kind: "write",
    previewBudget: MCP_PREVIEW_BUDGET,
    description:
      "Memory hygiene. `scan`: contested truth slots, near-duplicate preferences, stale or orphaned pages, low-usefulness candidates, knowledge resting on url-only sources. `apply`: run selected finding ids. `refresh`: recompile stale pages. `archive_get`: archived source bytes by hash, local only.",
    inputSchema: {
      type: "object",
      properties: {
        mode: {
          type: "string",
          enum: ["scan", "apply", "refresh", "archive_get"],
          description: "Pipeline stage: scan, apply, refresh, archive_get. Default `scan`.",
        },
        hash: {
          type: "string",
          description:
            "The source_archive_hash to fetch (archive_get mode): the digest an ingest summary page stamps.",
        },
        detectors: {
          type: "array",
          items: { type: "string", enum: [...HYGIENE_DETECTOR_IDS] },
          description: `Detector subset for scan/apply. Default: ${DEFAULT_SCAN_IDS.join(", ")} (all but the opt-in ones).`,
        },
        ids: {
          type: "array",
          items: { type: "string" },
          description: "Finding ids to execute (apply mode; required there).",
        },
        dry_run: {
          type: "boolean",
          description: "Preview apply/refresh with zero writes.",
        },
        expect: {
          type: "integer",
          minimum: 0,
          description:
            "Count guard (apply mode): assert exactly N findings will be applied. On mismatch the apply aborts without writing.",
        },
        strict: {
          type: "boolean",
          description: "Refuse a guardless apply (no `expect`). Default false.",
        },
      },
      additionalProperties: false,
    },
    handler: toolBrainHygiene,
  },
]);
