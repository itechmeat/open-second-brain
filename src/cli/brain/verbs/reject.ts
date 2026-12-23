import { openDream, type DreamScanGroup } from "../../../core/dream/index.ts";
import { defaultConfigPath } from "../../../core/config.ts";
import {
  resolveAgentName,
  resolveNearDuplicateRetireSiblingsEnabled,
} from "../../../core/config.ts";
import { READ_ALL_REFS } from "../../../core/brain/near-duplicate.ts";
import { preferencePath } from "../../../core/brain/paths.ts";
import { isoDate, isoSecond } from "../../../core/paths/index.ts";
import { renderPrefLink } from "../../../core/brain/wikilink.ts";
import { appendLogEvent, logShardWikilink } from "../../../core/brain/log.ts";
import { BRAIN_LOG_EVENT_KIND } from "../../../core/paths/index.ts";
import { BRAIN_RETIRED_REASON } from "../../../core/brain/types.ts";
import { isStoreOnly } from "../../../core/store/store-only.ts";
import type { RetireSibling } from "../../../core/rules/index.ts";
import { brainVerbContext, openRulePolicy, parse } from "../helpers.ts";
import { fail, ok, okJson } from "../../output.ts";

export async function cmdBrainReject(argv: string[]): Promise<number> {
  const rules = await (
    await import("../../../core/rules/index.ts")
  )
    .openRules()
    .groups("digests", "dreamScan", "lifecycle", "preferences");
  const { flags } = parse(argv, {
    vault: { type: "string" },
    id: { type: "string" },
    reason: { type: "string" },
    yes: { type: "boolean" },
    json: { type: "boolean" },
  });
  if (typeof flags["id"] !== "string" || (flags["id"] as string).trim() === "") {
    return fail("brain reject missing required flag: --id");
  }
  if (typeof flags["reason"] !== "string" || (flags["reason"] as string).trim() === "") {
    return fail(
      "brain reject missing required flag: --reason (free-form text; persisted on the retired file)",
    );
  }
  const { config, vault } = brainVerbContext(flags);
  const agent = resolveAgentName(config);

  // The id in any form the lifecycle verbs take (`store:<id>`, a wikilink,
  // the page path).
  const rawId = rules.memoryIdOfStoreRef(String(flags["id"]), config);
  const slug = rawId.startsWith("pref-") ? rawId.slice("pref-".length) : rawId;
  const path = preferencePath(vault, slug);
  // The page on an unswitched machine, the store's fold once switched; a
  // store-only machine has no page to point the operator at.
  const storeOnly = isStoreOnly({ vault, configPath: config });
  const notFound = (): number => {
    const where = storeOnly ? "in the brain store" : `at ${path}`;
    process.stderr.write(`preference not found: pref-${slug}; expected ${where}\n`);
    return 2;
  };
  if (rules.preferencePresence(vault, slug) !== "active") return notFound();
  let pref;
  try {
    const loaded = rules.loadPreference(vault, slug);
    // Retired between the two reads: not found, never a parse of a page a
    // store-only machine does not have.
    if (loaded === null && storeOnly) return notFound();
    pref = loaded ?? rules.parsePreference(path);
  } catch (exc) {
    return fail(`failed to parse preference: ${(exc as Error).message ?? exc}`);
  }

  if (pref.pinned && !flags["yes"]) {
    process.stderr.write(`warning: preference '${pref.id}' is pinned; pass --yes to override\n`);
    return 1;
  }

  const now = new Date();
  const todayDate = isoDate(now);
  const retiredBy = logShardWikilink(todayDate);
  const reasonText = String(flags["reason"]).trim();

  // The scan below runs after the retirement and only warns when it fails,
  // so it is loaded and what it needs is checked here, before anything is
  // written.
  let preferencesOf: (() => ReturnType<DreamScanGroup["scanBrain"]>["preferences"]) | null = null;
  if (resolveNearDuplicateRetireSiblingsEnabled(config)) {
    const { requireDreamScanOperations, scanBrain } = await openDream().scan();
    const operations = requireDreamScanOperations(rules, "brain reject");
    preferencesOf = () => scanBrain(vault, { operations, configPath: config }).preferences;
  }
  try {
    rules.moveToRetired(vault, path, "user-rejected", {
      now,
      retired_by: retiredBy,
      user_rejected_reason: reasonText,
    });
  } catch (exc) {
    return fail(`failed to retire preference: ${(exc as Error).message ?? exc}`);
  }

  try {
    const body: Record<string, string> = {
      preference: renderPrefLink({ id: `ret-${slug}`, principle: pref.principle }),
      agent,
    };
    if (flags["reason"]) body["reason"] = String(flags["reason"]);
    if (pref.pinned) body["was_pinned"] = "true";
    appendLogEvent(vault, {
      timestamp: isoSecond(now),
      eventType: BRAIN_LOG_EVENT_KIND.reject,
      body,
    });
  } catch (err) {
    process.stderr.write(`warning: append reject log failed: ${(err as Error).message}\n`);
  }

  rules.regenerateActiveQuiet(vault, {
    configPath: defaultConfigPath(),
    now,
    legacyOnly: true,
    policy: await openRulePolicy(),
  });

  // Near-duplicate defense: list (never retire) the active preferences that
  // resemble the one just rejected. The operator's own shell reads the whole
  // vault, hence READ_ALL_REFS. Off, the output is unchanged. The retire
  // has already happened, so a failing scan is a warning, never an error.
  let siblings: ReadonlyArray<RetireSibling> = [];
  if (preferencesOf !== null) {
    try {
      siblings = rules.planRetireSiblings(
        rules.retireSiblingPool(preferencesOf().map((p) => p.pref)),
        [
          {
            id: `pref-${slug}`,
            principle: pref.principle,
            reason: BRAIN_RETIRED_REASON.userRejected,
          },
        ],
        { readable: READ_ALL_REFS, gated: new Set() },
      );
    } catch (err) {
      process.stderr.write(`warning: retire siblings scan failed: ${(err as Error).message}\n`);
    }
  }

  if (flags["json"]) {
    okJson({
      id: `ret-${slug}`,
      reason: "user-rejected",
      ...(siblings.length > 0 ? { retire_siblings: siblings } : {}),
    });
  } else {
    ok(`retired: ret-${slug} (user-rejected)`);
    if (siblings.length > 0) ok(formatRetireSiblings(siblings));
  }
  return 0;
}

/** One line per sibling with its score, then the command that accepts it. */
function formatRetireSiblings(siblings: ReadonlyArray<RetireSibling>): string {
  return [
    `retire siblings: ${siblings.length}`,
    ...siblings.flatMap((s) => [
      `  ${s.sibling_id} score=${s.score.toFixed(3)} method=${s.method}`,
      `    accept: o2b brain reject --id ${s.sibling_id} --reason <text>`,
    ]),
  ].join("\n");
}
