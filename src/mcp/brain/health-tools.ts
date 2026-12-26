import { openMaintenance } from "../../core/maintenance/index.ts";
import { OWNER_SCOPE_DELIVERY_POLICY } from "../owner-scope-refusal.ts";
import { openDecisionModel } from "../../core/decision-model/index.ts";
import { resolveConfiguredSecret } from "../../core/config.ts";
/**
 * Diagnostics: Brain invariant checks and the semantic-health report.
 *
 * Extracted from the former brain-tools.ts monolith; registration
 * happens through the aggregator, which preserves the public
 * BRAIN_TOOLS surface.
 */

import { defaultConfigPath } from "../../core/config.ts";
import type { MaintenanceCollectError } from "../../core/rules/index.ts";
import { lookAtConfiguredStore } from "../../core/store/read/store-entities.ts";
import type { RunDoctorResult } from "../../core/brain/doctor/index.ts";
import { TRANSPORT_REACH } from "../../core/paths/index.ts";
import { doctorIssueRefs } from "../../core/brain/temporal/render/finding-refs.ts";
import { type DoctorIssueNaming } from "../../core/brain/policy/index.ts";
import { nextCommandField } from "../../core/answers/next-step.ts";
import { logFileShown } from "../../core/delivery/status.ts";
import { buildOperatorSnapshot } from "../../core/brain/temporal/operator-snapshot.ts";
import { gatedOwnerScopeView } from "../../core/sources/owner-scope-view.ts";
import type { DoctorIssue } from "../../core/brain/types.ts";
import { type ServerContext, type ToolDefinition, openRulePolicy } from "../tool-contract.ts";
import { coerceBool, coerceFormat } from "../coerce.ts";
import { redactErrorForCaller } from "../error-redaction.ts";
import { toolPath } from "./device-path.ts";
import { readableAtContextReachOrUndefined } from "./reach-readable.ts";
import { logEntriesFor, rulesCountedFor, rulesShown } from "./reach-events.ts";
import { findingRefs } from "./hygiene-tools.ts";
import { everyArtifactRefView, type ArtifactRefView } from "../../core/brain/artifact-ref-view.ts";
import { reachView } from "../../core/sources/reach-view.ts";
import { contextReach, contextVault } from "../tool-contract.ts";
import {
  callerEnv,
  loadMarkdownNeutralizeMode,
  loadPermissionWarnings,
} from "../../core/runtime/index.ts";
import { vaultRelative } from "../../core/path-safety.ts";
import { restrictToOwner } from "../../core/runtime/index.ts";
import { processDirsEnv } from "../../core/runtime/index.ts";
import { openRules } from "../../core/rules/index.ts";
import { searchConfigOperations } from "../rule-claims-operations.ts";
import { loadDiagnosticHost } from "../../core/serving/index.ts";

/**
 * One reported issue, as an MCP caller sees it.
 *
 * The projection is an explicit allowlist rather than a spread of the
 * record, so a field added to `DoctorIssue` reaches this surface only
 * when it is listed. `field` / `target` / `sources` (no-dead-ends, task
 * 12) are listed for exactly that reason - the CLI's `--json` renderer
 * carries them by spreading the record, and the two surfaces must not
 * disagree about what a broken-link finding contains.
 *
 * Every added key is conditional on the value being present, so an issue
 * that carries none of them produces the byte-identical payload it did
 * before they existed.
 */
function issueView(ctx: ServerContext, issue: DoctorIssue): Record<string, unknown> {
  return {
    severity: issue.severity,
    code: issue.code,
    message: issue.message,
    ...(issue.path !== undefined ? { path: toolPath(ctx, issue.path) } : {}),
    ...(issue.field !== undefined ? { field: issue.field } : {}),
    ...(issue.target !== undefined ? { target: issue.target } : {}),
    ...(issue.sources !== undefined ? { sources: issue.sources } : {}),
    ...nextCommandField(issue.code),
  };
}

/** The verification counts of a doctor run given no dream summary. */
const NO_VERIFICATION_DELTA = Object.freeze({
  confirmed: 0,
  drift: 0,
  regression: 0,
  missing_evidence: 0,
});

async function toolBrainDoctor(
  ctx: ServerContext,
  args: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  const { computeTrustVerdict } = await openRules().facts();
  const { storePagesIn } = await openRules().pages();
  const { boardStoreSource } = await openMaintenance().boardStore();
  const { verdictFields } = await openDecisionModel().verdicts();
  const { decisionThresholdsPathFor } = await openDecisionModel().config();
  const { resolveMarkdownNeutralizeModeForProcess } = await loadMarkdownNeutralizeMode();
  const { doctorReadOperations } = await import("../rule-claims-operations.ts");
  const policy = await doctorReadOperations();
  // `null` on a server with no vault: the pass runs the store-side checks
  // (design D14). A repair rewrites the legacy tree and reads `ctx.vault`,
  // which refuses with `vault_required` there.
  const vault = contextVault(ctx);
  const strict = coerceBool(args, "strict");
  const format = coerceFormat(args);

  // Guarded repair mode (O2). Opt-in and dry-run by default; `apply`
  // performs the fixes. `strict` stays read-only and cannot apply.
  const repair = coerceBool(args, "repair");
  const apply = coerceBool(args, "apply");
  // `apply` is a modifier of `repair`; on its own it would silently return
  // read-only diagnostics, so reject it up front.
  if (apply && !repair) {
    throw new Error("brain_doctor: apply requires repair");
  }
  if (strict && apply) {
    throw new Error("brain_doctor: cannot combine strict (read-only) with repair + apply");
  }
  // The counts the checks take before any finding is filtered - the
  // removed-tool warning cap, the stale-dependency note, the concept
  // gaps - are taken over the pages this caller may read, in the repair
  // preview as in the report.
  const readable = readableAtContextReachOrUndefined(ctx);
  const diagnosticHost = await loadDiagnosticHost();
  const { attestationIndexStampReader, resolveSearchConfig } = await (
    await import("../../core/search/index.ts")
  )
    .openSearch()
    .groups("config", "stamp");
  // One value for the whole call: the index path and the pass.
  const searchOperations = await searchConfigOperations(ctx.configPath ?? defaultConfigPath());
  // Where the index lives depends on the store: one that does not open is a
  // finding of the pass, which then runs without the index checks.
  const indexPath = (): string | undefined => {
    const configPath = ctx.configPath ?? defaultConfigPath();
    try {
      return resolveSearchConfig({
        protectToOwner: restrictToOwner,
        platformDirsEnv: processDirsEnv(),
        vault,
        configPath,
        searchOperations,
      }).dbPath;
    } catch (err) {
      if (lookAtConfiguredStore(configPath) === "damaged") return undefined;
      throw err;
    }
  };
  if (repair) {
    const { applyRepair } = await (
      await import("../../core/brain/doctor/index.ts")
    )
      .openDoctor()
      .repair();
    const outcome = applyRepair(ctx.vault, {
      policy: {
        ...policy,
        ...(await (await import("../rule-claims-operations.ts")).doctorRepairOperations()),
      },
      platformDirsEnv: processDirsEnv(),
      protectToOwner: restrictToOwner,
      readIndexStamp: attestationIndexStampReader(processDirsEnv()),
      host: diagnosticHost,
      env: callerEnv(),
      dryRun: !apply,
      // t_b6bcd984: `apply: true` IS the machine consent - the explicit
      // argument the caller sent for this write. It is recorded as
      // provenance in each doctor-repair event body (`caller-apply`);
      // no new required argument is added, so agents calling the tool
      // mid-flight are never broken.
      ...(apply ? { consent: "caller-apply" as const } : {}),
      // And WHO applied: `ctx.agentName` is the transport-minted caller
      // identity (a per-agent credential wins over the config). Left
      // out, every event recorded the resolver default and the log could
      // not tell two agents' applies apart.
      ...(ctx.agentName !== undefined ? { agent: ctx.agentName } : {}),
      configPath: ctx.configPath ?? defaultConfigPath(),
      // The index-backed findings (`tier-drift`, `freshen-failing`) join
      // the plan as they join the report below. `tier-drift` is counted
      // over `readable`, so a withheld drifted page adds nothing to it.
      dbPath: indexPath(),
      // The repair branch returns HERE, before the diagnostic streams
      // below are filtered - so until this argument existed a scoped
      // caller both read and REWROTE another owner's preferences
      // (a-label-is-not-a-boundary, U3). The scope bounds the plan, so
      // the write is bounded too, not just the report.
      ownerScope: gatedOwnerScopeView(
        ctx.vault,
        ctx.agentName,
        defaultConfigPath(),
        OWNER_SCOPE_DELIVERY_POLICY,
      ).scope,
      // And by the caller's reach: a record it cannot read there is
      // neither planned nor written, and counts toward nothing.
      reach: contextReach(ctx),
      ...(readable !== undefined ? { readable } : {}),
      searchOperations,
    });
    return { format, repair: outcome };
  }

  const { NO_EXIT_KEY, noExitReasons, runDoctor } = await (
    await import("../../core/brain/doctor/index.ts")
  )
    .openDoctor()
    .groups("exits", "pass");
  let restorableRules: (() => number) | undefined;
  const configPath = ctx.configPath ?? defaultConfigPath();
  if (
    contextReach(ctx) === TRANSPORT_REACH.local &&
    policy.holdsRuleRetiredUnused(vault, configPath)
  ) {
    const { openDream } = await import("../../core/dream/index.ts");
    const { loadRestoreOperations, planRestore } = await openDream().groups(
      "operations",
      "restore",
    );
    const operations = await loadRestoreOperations();
    restorableRules = () => planRestore(operations, vault, { configPath }).restorable.length;
  }
  const result = runDoctor(
    vault,
    {
      policy: await rulesCountedFor(ctx, policy),
      env: callerEnv(),
      strict,
      readMarkdownNeutralizeMode: resolveMarkdownNeutralizeModeForProcess,
      protectToOwner: restrictToOwner,
      platformDirsEnv: processDirsEnv(),
      readIndexStamp: attestationIndexStampReader(processDirsEnv()),
      host: diagnosticHost,
      dbPath: indexPath(),
      // Same reason as the CLI verb: a check that reads a config gate must read
      // the config this server was started against, not whatever default
      // discovery would find.
      configPath: ctx.configPath ?? defaultConfigPath(),
      ...(readable !== undefined ? { readable } : {}),
      // The checks whose findings carry whole-vault figures answer below
      // local reach in the uncertain stream, by name (`doctor/check.ts`).
      // Resolved fail-closed: a context that proved nothing is remote.
      reach: contextReach(ctx),
      withholdsPrivate: contextReach(ctx) !== TRANSPORT_REACH.local,
      board: await boardStoreSource(ctx.configPath ?? undefined),
      ...(restorableRules !== undefined ? { restorableRules } : {}),
      searchOperations,
    },
    defaultConfigPath(),
  );

  // Every issue names the artifact it is about - `path`, `target`, the
  // referencing `sources`, and the message prose that repeats them - so
  // an unscoped report enumerated another owner's preferences, retired
  // pages and inbox signals by path (a-label-is-not-a-boundary, U3).
  // Filtered BEFORE `ok` is decided: an `ok: false` beside an empty error
  // list would say a hidden artifact is broken without naming it, which
  // is the existence leak with the evidence removed.
  //
  // The reach view joins the owner view for the same reason: below local
  // reach a record the caller may not read is named by no issue, so a
  // malformed private preference answers as an absent one.
  const reach = contextReach(ctx);
  const view = everyArtifactRefView(
    gatedOwnerScopeView(vault, ctx.agentName, defaultConfigPath(), OWNER_SCOPE_DELIVERY_POLICY),
    reachView(vault, reach),
  );
  /** Generic over the three streams: they share the naming fields, not a type. */
  const visibleIssues = <T extends DoctorIssueNaming>(issues: ReadonlyArray<T>): ReadonlyArray<T> =>
    view.keep(issues, (i) => doctorIssueRefs(vault, i));
  const errors = visibleIssues(result.errors);
  // `tier-drift` names no page, so the view cannot judge it; the doctor
  // counted it over `readable` instead, the rows `brain_tiers check`
  // lists for this caller.
  const warnings = visibleIssues(result.warnings);
  const uncertain = result.uncertain === undefined ? undefined : visibleIssues(result.uncertain);
  // The verdict summarises the streams, so it is taken again over the
  // streams this caller sees: a verdict computed over a dropped error
  // would say a hidden record is broken without naming it. The dream and
  // verification inputs are the ones `runDoctor` was given here (none).
  const trustVerdict =
    view.filtersNothing || result.trust_verdict === undefined
      ? result.trust_verdict
      : computeTrustVerdict({
          doctorWarnings: warnings,
          doctorErrors: errors,
          dreamWarnings: [],
          verification: result.verification_delta_summary ?? NO_VERIFICATION_DELTA,
        });

  // Decide a single ok flag — `strict` only changes the CLI exit code,
  // so we mirror that semantic here: with `strict`, warnings demote ok
  // to false. Errors always do.
  const ok = errors.length === 0 && (!strict || warnings.length === 0);
  // Entity aliases and maintenance actions read vault pages; with no vault
  // there are none to annotate or suggest.
  const aliasVerdicts =
    vault === null
      ? null
      : await (
          await (await import("../../core/brain/doctor/index.ts")).openDoctor().aliasVerdicts()
        ).annotateEntityAliasIssues(
          vault,
          warnings,
          {
            configPath: ctx.configPath ?? defaultConfigPath(),
            protectToOwner: ctx.protectToOwner,
            markSource: processDirsEnv(),
            env: callerEnv(),
            thresholdsPath: decisionThresholdsPathFor(callerEnv(), defaultConfigPath()),
            resolveSecret: resolveConfiguredSecret,
            ...(readable !== undefined && reach !== TRANSPORT_REACH.local
              ? { keep: (entity) => readable(vaultRelative(entity.path, vault)) }
              : {}),
          },
          defaultConfigPath(),
          (await import("../rule-claims-operations.ts")).entityAliasVerdictOperations(policy),
        );

  // Why a reported code carries no `next_command`. Without it the field's
  // absence has two readings - a class no single command resolves, and a
  // class nobody has registered - and an agent cannot tell them apart.
  // Resolved through the same table the CLI renderer reads.
  const noExit = noExitReasons([...errors, ...warnings, ...(uncertain ?? [])].map((i) => i.code));

  // The maintenance collector's absorbed scan failures (review M10):
  // observed here so a thin `suggested_actions` list is readable as
  // healthy rather than indistinguishable from a scan that refused.
  const collectErrors: MaintenanceCollectError[] = [];

  const { collectMaintenanceActions, closedCollectError } = await (
    await import("../../core/upkeep/index.ts")
  )
    .openUpkeep()
    .actions();
  return {
    format,
    ok,
    strict,
    // no-dead-ends, task 4: `next_command` is the structural CLI string
    // the diagnostics registry holds for this code, resolved through the
    // same `nextCommandField` the `o2b brain doctor --json` renderer
    // uses so the two surfaces cannot drift. Absent - not null - for a
    // code with no registered signal, because there is no honest command
    // to name and a generic one would be invented.
    errors: errors.map((i) => issueView(ctx, i)),
    // Optional decision-model verdicts on alias-merge candidates (use
    // `dedup`); null while off, and the list is rendered as before.
    warnings:
      aliasVerdicts === null
        ? warnings.map((i) => issueView(ctx, i))
        : aliasVerdicts.map((a) => ({ ...issueView(ctx, a.item), ...verdictFields(a) })),
    // v0.10.15: ranked maintenance actions surfaced as a parallel
    // signal to errors/warnings. The list is independent of `strict`
    // because nothing here downgrades the `ok` flag - actions are
    // suggestions, not invariant violations. The view's predicate is
    // threaded INTO the collector, so hidden candidates are dropped
    // before the scorer caps: a hidden top-ranked action takes no slot
    // a visible one could fill.
    suggested_actions: view
      .keep(
        vault === null
          ? []
          : collectMaintenanceActions(vault, {
              policy: await (await import("../rule-claims-operations.ts")).mergedLinkOperations(),
              storePagesIn,
              onError: (e) => collectErrors.push(e),
              visible: view.visible,
              withholdsPrivate: view.withholdsPrivate === true,
            }),
        (a) => [a.target],
      )
      .map((a) => ({
        id: a.id,
        category: a.category,
        title: a.title,
        impact: a.impact,
        ...(a.target !== undefined ? { target: a.target } : {}),
      })),
    // Rendered only when a scan refused, so a clean payload is
    // byte-identical to the pre-row shape (review M10).
    ...(collectErrors.length > 0
      ? {
          collect_errors: collectErrors
            // Below local reach the raised message, which can carry a
            // host path, is replaced by the scan name and errno code.
            .map((e) => (contextReach(ctx) === TRANSPORT_REACH.local ? e : closedCollectError(e)))
            .map((e) => ({ scan: e.signal, message: e.message })),
        }
      : {}),
    // v0.10.16: trust-layer fields. `trust_verdict` is always populated
    // by runDoctor; `verification_delta_summary` only when the caller
    // threads a dream summary through (not exposed via this tool's
    // surface, so it stays absent here). `instruction_file_warnings`
    // surfaces vault-root instruction files exceeding the configured
    // ceiling.
    ...(trustVerdict !== undefined ? { trust_verdict: trustVerdict } : {}),
    instruction_file_warnings: (result.instruction_file_warnings ?? []).map((w) => ({
      path: w.path,
      lines: w.lines,
      ceiling: w.ceiling,
    })),
    // context-integrity-gates: the third diagnostic stream. Frontmatter
    // lines the scanner dropped, lineage-ledger findings, an unmarked
    // vault root and stale writer locks all land in `uncertain`, and
    // until now the CLI was its only reader - so an agent driving the
    // doctor over MCP could not see any of them. A named failure no
    // consumer reads is still a silent failure.
    //
    // Omitted when empty, mirroring the CLI and `runDoctor` itself, so a
    // clean vault's payload is byte-identical to the pre-`uncertain`
    // shape. Additive-safe: this tool declares no `outputSchema`, so no
    // structured-output contract constrains the key set.
    ...(uncertain !== undefined && uncertain.length > 0
      ? {
          uncertain: uncertain.map((u) => ({
            code: u.code,
            ...(u.path !== undefined ? { path: toolPath(ctx, u.path) } : {}),
            message: u.message,
            ...nextCommandField(u.code),
          })),
        }
      : {}),
    // Once per code, beside the streams rather than on every issue: a
    // reason is about a CLASS, unlike a next command, and two hundred
    // malformed timestamps share one. Absent when every reported code has
    // an exit, so a clean payload is byte-identical to the pre-task shape.
    ...(noExit.size > 0 ? { [NO_EXIT_KEY]: Object.fromEntries(noExit) } : {}),
  };
}

// ----- brain_health --------------------------------------------------------

/** The semantic-health findings whose every named record this caller may see. */
function visibleSemanticFindings(view: ArtifactRefView, sh: RunDoctorResult["semantic_health"]) {
  return {
    contradictions: view.keep(sh?.contradictions ?? [], (c) => [c.aId, c.bId]),
    conceptGaps: sh?.conceptGaps ?? [],
    staleClaims: view.keep(sh?.staleClaims ?? [], (s) => [s.id]),
    batchInflation: view.keep(sh?.batchInflation ?? [], (b) => b.ids),
  };
}

async function toolBrainHealth(
  ctx: ServerContext,
  args: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  const { boardStoreSource } = await openMaintenance().boardStore();
  const { resolveMarkdownNeutralizeModeForProcess } = await loadMarkdownNeutralizeMode();
  const { doctorReadOperations } = await import("../rule-claims-operations.ts");
  const policy = await doctorReadOperations();
  const format = coerceFormat(args);
  // The detectors run over the records this caller may read: a concept
  // gap is a term and its frequency taken over principle TEXT, so the
  // reference view below cannot judge it, and a withheld principle would
  // otherwise name its own words. `undefined` at local reach with the
  // owner gate off, so the operator's report is unchanged.
  const readable = readableAtContextReachOrUndefined(ctx);
  const diagnosticHost = await loadDiagnosticHost();
  const { attestationIndexStampReader } = await (
    await import("../../core/search/index.ts")
  )
    .openSearch()
    .stamp();
  const { foldSemanticHealthVerdict, runDoctor } = await (
    await import("../../core/brain/doctor/index.ts")
  )
    .openDoctor()
    .groups("pass", "semantic");
  const result = runDoctor(
    ctx.vault,
    {
      configPath: defaultConfigPath(),
      board: await boardStoreSource(defaultConfigPath()),
      policy: await rulesCountedFor(ctx, policy),
      env: callerEnv(),
      ...(readable !== undefined ? { readable } : {}),
      reach: contextReach(ctx),
      issuesOnly: true,
      readMarkdownNeutralizeMode: resolveMarkdownNeutralizeModeForProcess,
      protectToOwner: restrictToOwner,
      platformDirsEnv: processDirsEnv(),
      readIndexStamp: attestationIndexStampReader(processDirsEnv()),
      host: diagnosticHost,
      searchOperations: await searchConfigOperations(defaultConfigPath()),
    },
    defaultConfigPath(),
  );
  const sh = result.semantic_health;
  // Three of the four finding families name preferences by id, and the
  // batch-inflation family names their topics as well
  // (a-label-is-not-a-boundary, U3). A finding whose members are not all
  // visible is dropped WHOLE rather than trimmed: its `count` and its
  // `topics` describe the batch the detector measured, so a batch of five
  // reported as four is not a narrower true finding, it is a false one.
  // The reach view joins the owner view: below local reach a preference
  // the caller cannot read is named by no finding, so a family member
  // reserved against remote reads drops its finding as an absent one would.
  const view = everyArtifactRefView(
    gatedOwnerScopeView(ctx.vault, ctx.agentName, defaultConfigPath(), OWNER_SCOPE_DELIVERY_POLICY),
    reachView(ctx.vault, contextReach(ctx)),
  );
  const { contradictions, conceptGaps, staleClaims, batchInflation } = visibleSemanticFindings(
    view,
    sh,
  );
  return {
    format,
    // Folded over the FILTERED families, through the same arithmetic
    // that produced the unfiltered one. `sh.verdict` summarises findings
    // this caller may not see, so shipping it beside the emptied arrays
    // said `watch` with nothing to point at - which tells the caller a
    // hidden artifact tripped a detector, the existence leak with the
    // evidence removed. `toolBrainDoctor` above recomputes its `ok` for
    // exactly this reason.
    verdict: foldSemanticHealthVerdict({
      contradictions,
      conceptGaps,
      staleClaims,
      batchInflation,
    }),
    contradictions: contradictions.map((c) => ({
      a: c.aId,
      b: c.bId,
      ...(c.scope !== null ? { scope: c.scope } : {}),
      jaccard: c.jaccard,
      a_sign: c.aSign,
      b_sign: c.bSign,
    })),
    // A term and its frequency, taken over the principles this caller
    // may read; the only family that names no artifact.
    concept_gaps: conceptGaps.map((g) => ({
      term: g.term,
      frequency: g.frequency,
    })),
    stale_claims: staleClaims.map((s) => ({
      id: s.id,
      last_evidence_at: s.lastEvidenceAt,
      age_days: s.ageDays,
    })),
    batch_inflation: batchInflation.map((b) => ({
      ids: b.ids,
      window_start: b.windowStart,
      window_end: b.windowEnd,
      count: b.count,
      topics: b.topics,
    })),
    ...(sh?.suppressed
      ? {
          suppressed: {
            concept_gaps: sh.suppressed.conceptGaps,
            batch_inflation: sh.suppressed.batchInflation,
            baseline: sh.suppressed.baseline,
          },
        }
      : {}),
  };
}

// ----- brain_status --------------------------------------------------------

async function toolBrainStatus(
  ctx: ServerContext,
  args: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  const { permissionWarningSinkFor } = await loadPermissionWarnings();
  const { resolveMarkdownNeutralizeModeForProcess } = await loadMarkdownNeutralizeMode();
  const { doctorReadOperations, snapshotHygieneScan } =
    await import("../rule-claims-operations.ts");
  const policy = { ...(await openRulePolicy()), ...(await doctorReadOperations()) };
  const format = coerceFormat(args);
  // The hygiene count keeps the findings `brain_hygiene` would list for
  // this caller - the owner and reach views, ANDed over each finding's
  // targets - so a page the caller may not read moves it no more than an
  // absent page does.
  const findingView = everyArtifactRefView(
    gatedOwnerScopeView(ctx.vault, ctx.agentName, defaultConfigPath(), OWNER_SCOPE_DELIVERY_POLICY),
    reachView(ctx.vault, contextReach(ctx)),
  );
  // Below local reach the doctor counts are taken over the findings
  // `brain_doctor` and `brain_health` would list for this caller, for the
  // same reason; at local reach they are those of the whole brain.
  const readable = readableAtContextReachOrUndefined(ctx);
  const bounded = findingView.withholdsPrivate === true;
  const doctorOperations = await searchConfigOperations(defaultConfigPath());
  const diagnosticHost = await loadDiagnosticHost();
  const { attestationIndexStampReader } = await (
    await import("../../core/search/index.ts")
  )
    .openSearch()
    .stamp();
  const { foldSemanticHealthVerdict, runDoctor } = await (
    await import("../../core/brain/doctor/index.ts")
  )
    .openDoctor()
    .groups("pass", "semantic");
  const doctorPolicy = await rulesCountedFor(ctx, policy);
  const snapshot = await buildOperatorSnapshot(ctx.vault, {
    policy,
    platformDirsEnv: processDirsEnv(),
    warn: permissionWarningSinkFor(contextVault(ctx), ctx.configPath),
    protectToOwner: restrictToOwner,
    hygieneScan: await snapshotHygieneScan((operations) => rulesCountedFor(ctx, operations)),
    dreamOperations: (operations) => rulesCountedFor(ctx, operations),
    ...(await rulesShown(!bounded, findingView, ctx.vault)),
    doctorPass: (target, options) => {
      const result = runDoctor(
        target,
        {
          configPath: defaultConfigPath(),
          policy: doctorPolicy,
          env: callerEnv(),
          ...options,
          issuesOnly: true,
          ...(bounded && readable !== undefined ? { readable } : {}),
          reach: contextReach(ctx),
          readMarkdownNeutralizeMode: resolveMarkdownNeutralizeModeForProcess,
          protectToOwner: restrictToOwner,
          platformDirsEnv: processDirsEnv(),
          readIndexStamp: attestationIndexStampReader(processDirsEnv()),
          host: diagnosticHost,
          searchOperations: doctorOperations,
        },
        defaultConfigPath(),
      );
      if (!bounded) return result;
      const listed = (issues: ReadonlyArray<DoctorIssueNaming>) =>
        findingView.keep(issues, (issue) => doctorIssueRefs(target, issue));
      const health = result.semantic_health;
      return {
        errors: listed(result.errors),
        warnings: listed(result.warnings),
        ...(health !== undefined
          ? {
              semantic_health: {
                verdict: foldSemanticHealthVerdict(visibleSemanticFindings(findingView, health)),
              },
            }
          : {}),
      };
    },
    configPath: ctx.configPath ?? defaultConfigPath(),
    // A page the caller may not read at its reach answers as an absent one.
    ...(readable !== undefined ? { readable } : {}),
    withholdsPrivate: bounded,
    ...(bounded
      ? {
          ...logEntriesFor(findingView),
          visible: findingView.visible,
          logFileShown: (rel: string) => logFileShown(ctx.vault, rel, findingView),
        }
      : {}),
    ...(findingView.filtersNothing
      ? {}
      : { keepFinding: (finding) => findingView.row(...findingRefs(ctx.vault, finding)) }),
    searchOperations: await searchConfigOperations(ctx.configPath ?? defaultConfigPath()),
  });
  // Below local reach the lock PATH is withheld while every state field
  // stays: the path is a resolved host path (the index may live outside
  // the vault), and `state_files.search_index` already answers presence
  // without it - the same split the collect errors above make between a
  // local message and a closed one. The refusal REASON goes through the
  // same split: a probe that threw embeds the stat'd host path in its
  // message (proper-lockfile's fs errors carry it verbatim), so below
  // local reach the message is redacted the way every error leaving the
  // process is (server.ts's `redactedErrorMessage`, which the core
  // snapshot layer cannot import) - the errno keeps, the path becomes a
  // placeholder.
  const local = contextReach(ctx) === TRANSPORT_REACH.local;
  const store = local
    ? snapshot.store
    : {
        ...snapshot.store,
        writerLockPath: null,
        ...(snapshot.store.writerLockReason !== null
          ? {
              writerLockReason: redactErrorForCaller(
                snapshot.store.writerLockReason,
                ctx.vault,
                contextReach(ctx),
                // The resolved index path may sit outside every root the
                // redactor knows (a custom index location) - the fs error
                // embeds its `.lock` spelling verbatim, and the path is
                // already resolved here, so it goes to the scrubber as a
                // literal beside the roots.
                snapshot.store.writerLockPath !== null
                  ? [snapshot.store.writerLockPath, `${snapshot.store.writerLockPath}.lock`]
                  : [],
              ),
            }
          : {}),
      };
  return { format, ...snapshot, store };
}

// ----- Serializers ---------------------------------------------------------

export const HEALTH_TOOLS: ReadonlyArray<ToolDefinition> = Object.freeze([
  {
    name: "brain_doctor",
    kind: "write",
    description:
      "Validate brain memory invariants (status-vs-folder, frontmatter, duplicate ids, ISO, log headers). Read-only by default; `repair` previews safe fixes (WAL gaps, orphaned references) with a per-file diff; `repair`+`apply` applies them as machine consent (`caller-apply` in each fix's event).",
    inputSchema: {
      type: "object",
      properties: {
        strict: {
          type: "boolean",
          description: "When true, warnings demote `ok` to false (CLI exit-code parity).",
        },
        repair: {
          type: "boolean",
          description:
            "Preview safe fixes for issue classes the doctor detects (dry-run). Read-only unless `apply` is also set.",
        },
        apply: {
          type: "boolean",
          description:
            "With `repair`, perform the fixes and log one typed event per fix; otherwise `repair` is a dry-run preview.",
        },
        format: {
          type: "string",
          enum: ["markdown", "json"],
          description:
            "Output format hint. Structured result is identical; caller decides rendering.",
        },
      },
      additionalProperties: false,
    },
    handler: toolBrainDoctor,
  },
  {
    name: "brain_health",
    kind: "read",
    description:
      "Semantic-health report: contradictory confirmed preferences (opposite sign, same subject), recurring concepts with no dedicated preference, stale evidence, and preference-confirmation bursts (batch inflation). Per-domain findings plus a clean/watch/investigate verdict. Read-only.",
    inputSchema: {
      type: "object",
      properties: {
        format: {
          type: "string",
          enum: ["markdown", "json"],
          description:
            "Output format hint. Structured result is identical; caller decides rendering.",
        },
      },
      additionalProperties: false,
    },
    handler: toolBrainHealth,
  },
  {
    name: "brain_status",
    kind: "read",
    description:
      "Unified operator status snapshot: composes doctor, semantic health, hygiene, stale scan, review candidates, active profile, and state-file health. Every problem carries the exact next command to run; a healthy vault reports all-clear. Read-only.",
    inputSchema: {
      type: "object",
      properties: {
        format: {
          type: "string",
          enum: ["markdown", "json"],
          description:
            "Output format hint. Structured result is identical; caller decides rendering.",
        },
      },
      additionalProperties: false,
    },
    handler: toolBrainStatus,
  },
]);
