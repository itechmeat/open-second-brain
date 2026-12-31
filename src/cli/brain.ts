/**
 * `o2b brain` subcommand dispatcher.
 *
 * Routes Brain verbs to thin wrappers over `src/core/brain/*`.
 * Each verb handler lives in `./verbs/<name>.ts`; this file only
 * dispatches and prints help.
 *
 * A verb's module is imported in its own `case` (design o2b-y3bre), not
 * through the `./verbs/index.ts` barrel up front: the barrel evaluated
 * every verb's graph before argv was read, so `o2b brain feedback --help`
 * paid for a hundred and sixty verbs it never ran. What this file imports
 * statically is what the help and the channel decision need, and a verb
 * loads its own graph once it is the one asked for.
 */

import { BlankValueError, CliError } from "./argparse.ts";
import { BRAIN_HELP, VERB_HELP } from "./brain/help-text.ts";
import { noticeMissingVault } from "./brain/helpers.ts";
import type { McpSharedOps } from "./mcp-shared.ts";

/**
 * Brain verbs whose whole purpose is replaying records authored
 * somewhere else, spelled as the verb path the caller types. The CLI
 * entry point reads this to claim the `import` origin channel for the
 * process (`src/core/origin-channel.ts`) instead of the `cli` every
 * other verb gets.
 *
 * It lives here, beside the `switch` that dispatches these verbs, so a
 * renamed verb moves both in one edit; a copy of the list in `main.ts`
 * would be a copy that goes stale the first time one is renamed.
 *
 * Membership is "replays records this operator did not author now",
 * which is why `scan-inline` is absent: it captures `@o2b` markers the
 * operator wrote in their own vault during this session, and that is a
 * `cli` capture wearing an unusual input format.
 */
export const BRAIN_IMPORT_VERB_PATHS: ReadonlyArray<string> = Object.freeze([
  "bank-import",
  "git ingest",
  "graph-import",
  "import-claude-memory",
  "import-session",
  "knowledge-pack install",
]);

/**
 * Whether `o2b brain <argv…>` names one of {@link BRAIN_IMPORT_VERB_PATHS}.
 * Matches on the first two words so a nested verb (`git ingest`) is
 * distinguishable from its read-only siblings (`git status`, `git find`).
 */
export function isBrainImportVerb(argv: ReadonlyArray<string>): boolean {
  if (argv.length === 0) return false;
  const one = argv[0]!;
  const two = argv.length > 1 ? `${one} ${argv[1]!}` : one;
  return BRAIN_IMPORT_VERB_PATHS.includes(one) || BRAIN_IMPORT_VERB_PATHS.includes(two);
}

export async function handleBrainSubcommand(
  argv: ReadonlyArray<string>,
  loadMcpShared: () => Promise<McpSharedOps>,
): Promise<number> {
  if (argv.length === 0 || argv[0] === "-h" || argv[0] === "--help") {
    process.stdout.write(BRAIN_HELP);
    return argv.length === 0 ? 2 : 0;
  }
  const verb = argv[0]!;
  const rest = argv.slice(1);

  if (rest.length === 1 && (rest[0] === "-h" || rest[0] === "--help")) {
    const text = Object.hasOwn(VERB_HELP, verb) ? VERB_HELP[verb] : undefined;
    if (text) {
      process.stdout.write(text);
      return 0;
    }
    process.stdout.write(BRAIN_HELP);
    return 2;
  }

  // A machine whose configured vault folder is not there (an unmounted
  // disk, a renamed folder) is not a fresh installation. The notice goes
  // out before the verb's own output, so the operator reads "the vault is
  // missing" before any advice to initialise a new brain - and the advice
  // that follows it stays.
  //
  // `o2b brain init` is the one verb that CREATES that folder, so it is
  // not warned about a folder it is about to make.
  if (verb !== "init") noticeMissingVault();

  try {
    switch (verb) {
      case "init":
        return await (await import("./brain/verbs/init.ts")).cmdBrainInit(rest);
      case "feedback":
        return await (await import("./brain/verbs/feedback.ts")).cmdBrainFeedback(rest);
      case "note":
        return await (await import("./brain/verbs/note.ts")).cmdBrainNote(rest);
      case "lifecycle":
        return await (await import("./brain/verbs/lifecycle.ts")).cmdBrainLifecycle(rest);
      case "expire":
        return await (await import("./brain/verbs/expire.ts")).cmdBrainExpire(rest);
      case "rules":
        return await (await import("./brain/verbs/rules.ts")).cmdBrainRules(rest);
      case "repair":
        return await (await import("./brain/verbs/repair.ts")).cmdBrainRepair(rest);
      case "note-lifecycle":
        return await (await import("./brain/verbs/note-lifecycle.ts")).cmdBrainNoteLifecycle(rest);
      case "scaffold-stub":
        return await (await import("./brain/verbs/scaffold-stub.ts")).cmdBrainScaffoldStub(rest);
      case "claims":
        return await (await import("./brain/verbs/claims.ts")).cmdBrainClaims(rest);
      case "decision":
        return await (await import("./brain/verbs/decision.ts")).cmdBrainDecision(rest);
      case "tension":
        return await (await import("./brain/verbs/tension.ts")).cmdBrainTension(rest);
      case "dream":
        return await (await import("./brain/verbs/dream.ts")).cmdBrainDream(rest);
      case "apply-evidence":
        return await (await import("./brain/verbs/apply-evidence.ts")).cmdBrainApplyEvidence(rest);
      case "digest":
        return await (await import("./brain/verbs/digest.ts")).cmdBrainDigest(rest);
      case "intent-review":
        return await (await import("./brain/verbs/intent-review.ts")).cmdBrainIntentReview(rest);
      case "retention":
        return await (await import("./brain/verbs/retention.ts")).cmdBrainRetention(rest);
      case "monthly":
        return await (await import("./brain/verbs/monthly.ts")).cmdBrainMonthly(rest);
      case "query":
        return await (await import("./brain/verbs/query.ts")).cmdBrainQuery(rest);
      case "agent-query":
        return await (await import("./brain/verbs/agent-query.ts")).cmdBrainAgentQuery(rest);
      case "agent-diff":
        return await (await import("./brain/verbs/agent-diff.ts")).cmdBrainAgentDiff(rest);
      case "writes":
        return await (await import("./brain/verbs/writes.ts")).cmdBrainWrites(rest);
      case "reject":
        return await (await import("./brain/verbs/reject.ts")).cmdBrainReject(rest);
      case "freeze":
        return await (await import("./brain/verbs/freeze.ts")).cmdBrainFreeze(rest);
      case "unfreeze":
        return await (await import("./brain/verbs/freeze.ts")).cmdBrainUnfreeze(rest);
      case "log":
        return await (await import("./brain/verbs/log.ts")).handleBrainLogSubcommand(rest);
      case "attest":
        return await (await import("./brain/verbs/attest.ts")).cmdBrainAttest(rest);
      case "pin":
        return await (await import("./brain/verbs/pin.ts")).cmdBrainPin(rest);
      case "unpin":
        return await (await import("./brain/verbs/pin.ts")).cmdBrainUnpin(rest);
      case "lessons":
        return await (await import("./brain/verbs/lessons.ts")).cmdBrainLessons(rest);
      case "state":
        return await (await import("./brain/verbs/state.ts")).cmdBrainState(rest);
      case "redaction":
        return await (await import("./brain/verbs/redaction.ts")).cmdBrainRedaction(rest);
      case "standing-rules":
        return await (await import("./brain/verbs/standing-rules.ts")).cmdBrainStandingRules(rest);
      case "set-primary":
        return await (await import("./brain/verbs/set-primary.ts")).cmdBrainSetPrimary(rest);
      case "protect":
        return await (await import("./brain/verbs/protect.ts")).cmdBrainProtect(rest);
      case "unprotect":
        return await (await import("./brain/verbs/protect.ts")).cmdBrainUnprotect(rest);
      case "snapshot":
        return await (
          await import("./brain/verbs/snapshot.ts")
        ).handleBrainSnapshotSubcommand(rest);
      case "rollback":
        return await (await import("./brain/verbs/rollback.ts")).cmdBrainRollback(rest);
      case "doctor":
        return await (await import("./brain/verbs/doctor.ts")).cmdBrainDoctor(rest);
      case "hygiene":
        return await (await import("./brain/verbs/hygiene.ts")).cmdBrainHygiene(rest);
      case "refresh":
        return await (await import("./brain/verbs/refresh.ts")).cmdBrainRefresh(rest);
      case "anticipate":
        return await (await import("./brain/verbs/anticipate.ts")).cmdBrainAnticipate(rest);
      case "watchdog":
        return await (await import("./brain/verbs/watchdog.ts")).cmdBrainWatchdog(rest);
      case "health":
        return await (await import("./brain/verbs/health.ts")).cmdBrainHealth(rest);
      case "health-baseline":
        return await (
          await import("./brain/verbs/health-baseline.ts")
        ).cmdBrainHealthBaseline(rest);
      case "status":
        return await (await import("./brain/verbs/status.ts")).cmdBrainStatus(rest);
      case "history":
        return await (await import("./brain/verbs/history.ts")).cmdBrainHistory(rest);
      case "activation":
        return await (await import("./brain/verbs/activation.ts")).cmdBrainActivation(rest);
      case "truth":
        return await (await import("./brain/verbs/truth.ts")).cmdBrainTruth(rest);
      case "facts":
        return await (await import("./brain/verbs/facts.ts")).cmdBrainFacts(rest);
      case "dead-end":
        return await (await import("./brain/verbs/dead-end.ts")).cmdBrainDeadEnd(rest);
      case "foresight":
        return await (await import("./brain/verbs/foresight.ts")).cmdBrainForesight(rest);
      case "label":
        return await (await import("./brain/verbs/label.ts")).cmdBrainLabel(rest);
      case "bridges":
        return await (await import("./brain/verbs/bridges.ts")).cmdBrainBridges(rest);
      case "clusters":
        return await (await import("./brain/verbs/clusters.ts")).cmdBrainClusters(rest);
      case "vitals":
        return await (await import("./brain/verbs/vitals.ts")).cmdBrainVitals(rest);
      case "co-occurrence":
        return await (await import("./brain/verbs/co-occurrence.ts")).cmdBrainCoOccurrence(rest);
      case "hallways":
        return await (await import("./brain/verbs/hallways.ts")).cmdBrainHallways(rest);
      case "file-context":
        return await (await import("./brain/verbs/file-context.ts")).cmdBrainFileContext(rest);
      case "benchmark":
        return await (await import("./brain/verbs/benchmark.ts")).cmdBrainBenchmark(rest);
      case "tune":
        return await (await import("./brain/verbs/tune.ts")).cmdBrainTune(rest);
      case "attr":
        return await (await import("./brain/verbs/attr.ts")).cmdBrainAttr(rest);
      case "tiers":
        return await (await import("./brain/verbs/tiers.ts")).cmdBrainTiers(rest);
      case "secret":
        return await (await import("./brain/verbs/secret.ts")).cmdBrainSecret(rest);
      case "maintenance":
        return await (await import("./brain/verbs/maintenance.ts")).cmdBrainMaintenance(rest);
      case "audit":
        return await (await import("./brain/verbs/audit.ts")).cmdBrainAudit(rest);
      case "morning-brief":
        return await (await import("./brain/verbs/morning-brief.ts")).cmdBrainMorningBrief(rest);
      case "codec":
        return await (await import("./brain/verbs/codec.ts")).cmdBrainCodec(rest);
      case "sources":
        return await (await import("./brain/verbs/sources.ts")).cmdBrainSources(rest);
      case "schema":
        return await (await import("./brain/verbs/schema.ts")).cmdBrainSchema(rest);
      case "settings":
        return await (await import("./brain/verbs/settings.ts")).cmdBrainSettings(rest);
      case "graph-export":
        return await (await import("./brain/verbs/graph-export.ts")).cmdBrainGraphExport(rest);
      case "graph-import":
        return await (await import("./brain/verbs/graph-import.ts")).cmdBrainGraphImport(rest);
      case "bank-export":
        return await (await import("./brain/verbs/bank-export.ts")).cmdBrainBankExport(rest);
      case "bank-import":
        return await (await import("./brain/verbs/bank-import.ts")).cmdBrainBankImport(rest);
      case "backlinks":
        return await (await import("./brain/verbs/backlinks.ts")).cmdBrainBacklinks(rest);
      case "semantics-backfill":
        return await (
          await import("./brain/verbs/semantics-backfill.ts")
        ).cmdBrainSemanticsBackfill(rest);
      case "authored-at-backfill":
        return await (
          await import("./brain/verbs/authored-at-backfill.ts")
        ).cmdBrainAuthoredAtBackfill(rest);
      case "privacy-marker-restamp":
        return await (
          await import("./brain/verbs/privacy-marker-restamp.ts")
        ).cmdBrainPrivacyMarkerRestamp(rest);
      case "mcp-landscape":
        return await (await import("./brain/verbs/mcp-landscape.ts")).cmdBrainMcpLandscape(rest);
      case "scan-inline":
        return await (await import("./brain/verbs/scan-inline.ts")).cmdBrainScanInline(rest);
      case "scan-citations":
        return (await import("./brain/verbs/scan-citations.ts")).cmdBrainScanCitations(rest);
      case "import-session":
        return await (await import("./brain/verbs/import-session.ts")).cmdBrainImportSession(rest);
      case "handoff":
        return await (await import("./brain/verbs/handoff.ts")).cmdBrainHandoff(rest);
      case "intention":
        return await (await import("./brain/verbs/intention.ts")).cmdBrainIntention(rest);
      case "project":
        return await (await import("./brain/verbs/project.ts")).cmdBrainProject(rest);
      case "source":
        return await (await import("./brain/verbs/source.ts")).cmdBrainSource(rest);
      case "forget-source":
        return await (await import("./brain/verbs/forget-source.ts")).cmdBrainForgetSource(rest);
      case "batch-plan":
        return await (await import("./brain/verbs/batch-plan.ts")).cmdBrainBatchPlan(rest);
      case "pre-extract":
        return await (await import("./brain/verbs/pre-extract.ts")).cmdBrainPreExtract(rest);
      case "extract":
        return await (await import("./brain/verbs/extract.ts")).runBrainExtract(rest);
      case "distill":
        return await (await import("./brain/verbs/distill.ts")).cmdBrainDistill(rest);
      case "links":
        return await (await import("./brain/verbs/links.ts")).cmdBrainLinks(rest);
      case "profile":
        return await (await import("./brain/verbs/profile.ts")).cmdBrainProfile(rest);
      case "sgrep":
        return await (await import("./brain/verbs/sgrep.ts")).cmdBrainSgrep(rest);
      case "continuity":
        return await (await import("./brain/verbs/continuity.ts")).cmdBrainContinuity(rest);
      case "payload":
        return await (await import("./brain/verbs/payload.ts")).cmdBrainPayload(rest);
      case "receipts":
        return await (await import("./brain/verbs/receipts.ts")).cmdBrainReceipts(rest);
      case "storage":
        return await (await import("./brain/verbs/storage.ts")).cmdBrainStorage(rest);
      case "changes":
        return await (await import("./brain/verbs/changes.ts")).cmdBrainChanges(rest);
      case "migrate-store":
        return await (await import("./brain/verbs/migrate-store.ts")).cmdBrainMigrateStore(rest);
      case "session-summary":
        return await (
          await import("./brain/verbs/session-summary.ts")
        ).cmdBrainSessionSummary(rest);
      case "idea-lineage":
        return await (await import("./brain/verbs/idea-lineage.ts")).cmdBrainIdeaLineage(rest);
      case "note-history":
        return await (await import("./brain/verbs/note-history.ts")).cmdBrainNoteHistory(rest);
      case "bench":
        return await (await import("./brain/verbs/bench.ts")).cmdBrainBench(rest);
      case "git":
        return await (await import("./brain/verbs/git.ts")).cmdBrainGit(rest);
      case "architect":
        return await (await import("./brain/verbs/architect.ts")).cmdBrainArchitect(rest);
      case "session":
        return await (await import("./brain/verbs/session.ts")).cmdBrainSession(rest);
      case "panel":
        return await (await import("./brain/verbs/panel.ts")).cmdBrainPanel(rest);
      case "trigger":
        return await (await import("./brain/verbs/trigger.ts")).cmdBrainTrigger(rest);
      case "deep-synthesis":
        return await (await import("./brain/verbs/deep-synthesis.ts")).cmdBrainDeepSynthesis(rest);
      case "diarize":
        return await (await import("./brain/verbs/diarize.ts")).cmdBrainDiarize(rest);
      case "extract-signals":
        return await (
          await import("./brain/verbs/extract-signals.ts")
        ).cmdBrainExtractSignals(rest);
      case "dead-letters":
        return await (await import("./brain/verbs/dead-letters.ts")).cmdBrainDeadLetters(rest);
      case "design-note":
        return await (await import("./brain/verbs/design-note.ts")).cmdBrainDesignNote(rest);
      case "ideas":
        return await (await import("./brain/verbs/ideas.ts")).cmdBrainIdeas(rest);
      case "entity":
        return await (await import("./brain/verbs/entity.ts")).cmdBrainEntity(rest);
      case "session-hook":
        return await (await import("./brain/verbs/session-hook.ts")).cmdBrainSessionHook(rest);
      case "import-claude-memory":
        return await (
          await import("./brain/verbs/import-claude-memory.ts")
        ).cmdBrainImportClaudeMemory(rest);
      case "merge":
        return await (await import("./brain/verbs/merge.ts")).cmdBrainMerge(rest);
      case "upgrade":
        return await (await import("./brain/verbs/upgrade.ts")).cmdBrainUpgrade(rest);
      case "export":
        return await (await import("./brain/verbs/export.ts")).cmdBrainExport(rest);
      case "okf-export":
        return await (await import("./brain/verbs/okf-export.ts")).cmdBrainOkfExport(rest);
      case "okf-import":
        return await (await import("./brain/verbs/okf-import.ts")).cmdBrainOkfImport(rest);
      case "knowledge-pack":
        return await (await import("./brain/verbs/knowledge-pack.ts")).cmdBrainKnowledgePack(rest);
      case "explorer":
        return await (await import("./brain/verbs/explorer.ts")).cmdBrainExplorer(rest);
      case "page-dedup":
        return await (await import("./brain/verbs/page-dedup.ts")).cmdBrainPageDedup(rest);
      case "token-footprint":
        return await (
          await import("./brain/verbs/token-footprint.ts")
        ).cmdBrainTokenFootprint(rest);
      case "context-pack":
        return await (await import("./brain/verbs/context-pack.ts")).cmdBrainContextPack(rest);
      case "context-receipts":
        return await (
          await import("./brain/verbs/context-receipts.ts")
        ).cmdBrainContextReceipts(rest);
      case "event-trace":
        return await (await import("./brain/verbs/event-trace.ts")).cmdBrainEventTrace(rest);
      case "context-presets":
        return await (
          await import("./brain/verbs/context-presets.ts")
        ).cmdBrainContextPresets(rest);
      case "pre-compact-extract":
        return await (
          await import("./brain/verbs/pre-compact-extract.ts")
        ).cmdBrainPreCompactExtract(rest);
      case "post-compact-audit":
        return await (
          await import("./brain/verbs/post-compact-audit.ts")
        ).cmdBrainPostCompactAudit(rest);
      case "pinned-note":
        return await (await import("./brain/verbs/pinned-note.ts")).cmdBrainPinnedNote(rest);
      case "recall-telemetry":
        return await (
          await import("./brain/verbs/recall-telemetry.ts")
        ).cmdBrainRecallTelemetry(rest);
      case "knowledge-gaps":
        return await (await import("./brain/verbs/knowledge-gaps.ts")).cmdBrainKnowledgeGaps(rest);
      case "generation-reports":
        return await (
          await import("./brain/verbs/generation-reports.ts")
        ).cmdBrainGenerationReports(rest);
      case "skill-proposals":
        return await (
          await import("./brain/verbs/skill-proposals.ts")
        ).cmdBrainSkillProposals(rest);
      case "procedural-memory":
        return await (
          await import("./brain/verbs/procedural-memory.ts")
        ).cmdBrainProceduralMemory(rest);
      case "procedural-graph":
        return await (
          await import("./brain/verbs/procedural-graph.ts")
        ).cmdBrainProceduralGraph(rest);
      case "recurrence":
        return await (await import("./brain/verbs/recurrence.ts")).cmdBrainRecurrence(rest);
      case "attention-flows":
        return await (
          await import("./brain/verbs/attention-flows.ts")
        ).cmdBrainAttentionFlows(rest);
      case "board":
        return await (await import("./brain/verbs/board.ts")).cmdBrainBoard(rest);
      case "obligation":
        return await (await import("./brain/verbs/obligation.ts")).cmdBrainObligation(rest);
      case "pulse":
        return await (await import("./brain/verbs/pulse.ts")).cmdBrainPulse(rest, loadMcpShared);
      case "agenda":
        return await (await import("./brain/verbs/agenda.ts")).cmdBrainAgenda(rest);
      case "today":
        return await (await import("./brain/verbs/today.ts")).cmdBrainToday(rest);
      case "apply-markers":
        return await (await import("./brain/verbs/apply-markers.ts")).cmdBrainApplyMarkers(rest);
      case "pending":
        return await (await import("./brain/verbs/pending.ts")).cmdBrainPending(rest);
      case "signal":
        return await (await import("./brain/verbs/signal.ts")).cmdBrainSignal(rest);
      case "capture":
        return await (await import("./brain/verbs/capture.ts")).cmdBrainCapture(rest);
      case "telegram-capture":
        return await (
          await import("./brain/verbs/telegram-capture.ts")
        ).cmdBrainTelegramCapture(rest);
      case "inbox-drain":
        return await (await import("./brain/verbs/inbox-drain.ts")).cmdBrainInboxDrain(rest);
      case "repair-lane":
        return await (await import("./brain/verbs/repair-lane.ts")).cmdBrainRepairLane(rest);
      case "orphan-repair":
        return await (await import("./brain/verbs/orphan-repair.ts")).cmdBrainOrphanRepair(rest);
      case "session-grep":
        return await (await import("./brain/verbs/session-recall.ts")).cmdBrainSessionGrep(rest);
      case "session-describe":
        return await (
          await import("./brain/verbs/session-recall.ts")
        ).cmdBrainSessionDescribe(rest);
      case "session-expand":
        return await (await import("./brain/verbs/session-recall.ts")).cmdBrainSessionExpand(rest);
      case "lint":
        return await (await import("./brain/verbs/lint.ts")).cmdBrainLint(rest);
      case "validate":
        return await (await import("./brain/verbs/validate.ts")).cmdBrainValidate(rest);
      case "actions":
        return await (await import("./brain/verbs/actions.ts")).cmdBrainActions(rest);
      case "summary":
        return await (await import("./brain/verbs/summary.ts")).cmdBrainSummary(rest);
      case "unlinked":
        return await (await import("./brain/verbs/unlinked.ts")).cmdBrainUnlinked(rest);
      case "synthesise":
        return await (await import("./brain/verbs/synthesise.ts")).cmdBrainSynthesise(rest);
      case "moc-audit":
        return await (await import("./brain/verbs/moc-audit.ts")).cmdBrainMocAudit(rest);
      case "timeline":
        return await (await import("./brain/verbs/temporal-timeline.ts")).cmdBrainTimeline(rest);
      case "evolution":
        return await (await import("./brain/verbs/temporal-evolution.ts")).cmdBrainEvolution(rest);
      case "stale":
        return await (await import("./brain/verbs/temporal-stale.ts")).cmdBrainStale(rest);
      case "daily":
        return await (await import("./brain/verbs/temporal-daily.ts")).cmdBrainDaily(rest);
      case "weekly":
        return await (await import("./brain/verbs/temporal-weekly.ts")).cmdBrainWeekly(rest);
      case "permissions":
        return await (await import("./brain/verbs/permissions.ts")).cmdBrainPermissions(rest);
      default:
        process.stderr.write(`error: unknown brain verb: ${verb}\n`);
        process.stdout.write(BRAIN_HELP);
        return 2;
    }
  } catch (exc) {
    if (exc instanceof CliError) {
      process.stderr.write(`error: ${exc.message}\n`);
      return exc instanceof BlankValueError ? 2 : 1;
    }
    throw exc;
  }
}
