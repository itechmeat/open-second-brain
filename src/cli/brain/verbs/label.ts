import { resolveConfiguredSecret } from "../../../core/config.ts";
import { defaultConfigPath } from "../../../core/config.ts";
/**
 * `o2b brain label <path> <dimension>=<value> | --remove <dimension> | --show
 *  | --suggest [--dimensions a,b]`
 * (t_7a41f42d): controlled-vocabulary classification. Assignments are
 * validated fail-closed against the schema pack's `labels` field -
 * unknown dimensions and values are rejected with the declared
 * vocabulary - and stored as a sorted `labels` frontmatter array plus
 * a canonical `label` entity.
 *
 * `--suggest` is read-only and never assigns: an advisory decision-model
 * suggestion per dimension when the optional `labels` use is configured
 * (issue #213, Part 6), otherwise `available: false`.
 *
 * Exit codes: 0 on success, 1 on an operational failure, 2 on usage
 * errors.
 */

import { resolveNotePath } from "../../../core/paths/index.ts";
import { resolveAgentName } from "../../../core/config.ts";
import { readLabels } from "../../../core/text/index.ts";
import { parseFrontmatter } from "../../../core/vault.ts";
import { brainVerbContext, parse } from "../helpers.ts";
import { fail, ok, okJson } from "../../output.ts";
import { absoluteVaultRoot } from "../../../core/runtime/connection-context.ts";
import { restrictToOwner } from "../../../core/runtime/owner-acl.ts";
import { processDirsEnv } from "../../../core/runtime/platform-dirs.ts";

const USAGE =
  "usage: o2b brain label <path> <dimension>=<value> | " +
  "o2b brain label <path> --remove <dimension> | " +
  "o2b brain label <path> --show | " +
  "o2b brain label <path> --suggest [--dimensions a,b]  [--agent N] [--vault <path>] [--json]";

/**
 * The caller-named write check of the policy module for `vault`, taken from
 * the binding group of a policy handle opened at this demand point; the
 * handle is closed once the write returns.
 */
async function withWriteCheck<T>(
  vault: string,
  run: (
    governWritePath: (
      vault: string,
      relPath: string,
      surface: string,
      configPath: string,
    ) => string,
  ) => T,
): Promise<T> {
  const { openPolicy } = await import("../../../core/brain/policy/index.ts");
  const policy = openPolicy({ vault, configPath: defaultConfigPath() });
  try {
    const binding = await policy.binding();
    return run(binding.governCallerNamedWritePath);
  } finally {
    policy.close();
  }
}

export async function cmdBrainLabel(argv: string[]): Promise<number> {
  const { openDecisionModel } = await import("../../../core/decision-model/index.ts");
  const { decisionThresholdsPathFor } = await openDecisionModel().config();
  const { flags, positional } = parse(argv, {
    vault: { type: "string" },
    remove: { type: "string" },
    show: { type: "boolean" },
    suggest: { type: "boolean" },
    dimensions: { type: "string" },
    agent: { type: "string" },
    json: { type: "boolean" },
  });
  const asJson = flags["json"] === true;
  const relPath = positional[0];
  const assignment = positional[1];
  const remove = flags["remove"] as string | undefined;
  const show = flags["show"] === true;
  const suggest = flags["suggest"] === true;
  const modes = [assignment !== undefined, remove !== undefined, show, suggest].filter(
    Boolean,
  ).length;
  if (!relPath || modes !== 1) {
    process.stderr.write(`${USAGE}\n`);
    return 2;
  }

  const { config, vault } = brainVerbContext(flags);
  // The claims door takes an absolute vault root; a relative --vault is
  // resolved here, where the working folder is the process's own.
  const noteRoot = absoluteVaultRoot(vault);

  const failed = (exc: unknown): number => {
    const message = `label failed: ${(exc as Error).message ?? exc}`;
    if (asJson) {
      okJson({ ok: false, message });
      return 1;
    }
    return fail(message);
  };

  if (show) {
    try {
      const [metadata] = parseFrontmatter(resolveNotePath(vault, relPath));
      const labels = readLabels(metadata);
      if (asJson) okJson({ path: relPath, labels });
      else {
        ok(`labels: ${labels.length === 0 ? "(none)" : labels.join(", ")}`);
      }
      return 0;
    } catch (exc) {
      return failed(exc);
    }
  }

  const { LabelVocabularyError, assignNoteLabel, loadSchemaPack, removeNoteLabel } = await (
    await import("../../../core/claims/index.ts")
  )
    .openClaims()
    .groups("labels", "schemaPack");
  try {
    const pack = loadSchemaPack(vault);
    if (suggest) {
      const dimensions = ((flags["dimensions"] as string | undefined) ?? "")
        .split(",")
        .map((d) => d.trim())
        .filter((d) => d.length > 0);
      const { LabelSuggestPrivateNoteError, suggestNoteLabels } = await (
        await import("../../../core/claims/index.ts")
      )
        .openClaims()
        .groups("labelSuggest");
      const result = await suggestNoteLabels(
        noteRoot,
        relPath,
        {
          markSource: processDirsEnv(),
          env: process.env,
          thresholdsPath: decisionThresholdsPathFor(process.env, defaultConfigPath()),
          resolveSecret: resolveConfiguredSecret,
          protectToOwner: restrictToOwner,
          pack,
          // Read only when a note is about to be sent: the page rule is ten files.
          noteVisibility: async (rel, leavesMachine) => {
            const { pageSendVisibility } = await import("../../../core/sources/reach-view.ts");
            return pageSendVisibility(noteRoot)(rel, leavesMachine);
          },
          ...(dimensions.length > 0 ? { dimensions } : {}),
          configPath: config,
        },
        defaultConfigPath(),
      ).catch((exc: unknown) => {
        if (exc instanceof LabelSuggestPrivateNoteError) return exc;
        throw exc;
      });
      if (result instanceof LabelSuggestPrivateNoteError) {
        process.stderr.write(`brain label: ${result.message}\n`);
        return 2;
      }

      if (asJson) okJson({ ...result });
      else if (!result.available) ok(`label suggestions not available: ${result.reason}`);
      else {
        if (result.mode === "shadow") ok("decision model: shadow (suggestions recorded only)");
        for (const d of result.dimensions) {
          const conf = d.confidence === null ? "" : ` (confidence ${d.confidence.toFixed(3)})`;
          ok(
            `${d.dimension}: ${d.suggestion ?? "(no suggestion)"}${conf}; current ${d.current ?? "(none)"}`,
          );
        }
        for (const s of result.skipped) ok(`${s.dimension}: skipped (${s.reason})`);
      }
      return 0;
    }
    if (remove !== undefined) {
      const result = await withWriteCheck(vault, (governWritePath) =>
        removeNoteLabel(
          noteRoot,
          relPath,
          { dimension: remove, pack, governWritePath },
          defaultConfigPath(),
        ),
      );
      if (asJson) okJson({ ...result });
      else if (result.removed) ok(`label removed: ${remove} (now: ${renderSet(result.labels)})`);
      else ok(`label not present: ${remove}`);
      return 0;
    }

    const eq = assignment!.indexOf("=");
    if (eq <= 0 || eq === assignment!.length - 1) {
      process.stderr.write(`brain label: assignment must be <dimension>=<value>\n${USAGE}\n`);
      return 2;
    }
    const result = await withWriteCheck(vault, (governWritePath) =>
      assignNoteLabel(
        noteRoot,
        relPath,
        {
          platformDirsEnv: processDirsEnv(),
          dimension: assignment!.slice(0, eq),
          value: assignment!.slice(eq + 1),
          pack,
          agent: (flags["agent"] as string | undefined)?.trim() || resolveAgentName(config),
          now: new Date(),
          governWritePath,
        },
        defaultConfigPath(),
      ),
    );
    if (asJson) okJson({ ...result });
    else ok(`labels: ${renderSet(result.labels)}${result.changed ? "" : " (unchanged)"}`);
    return 0;
  } catch (exc) {
    if (exc instanceof LabelVocabularyError) {
      process.stderr.write(`brain label: ${exc.message}\n`);
      return 2;
    }
    return failed(exc);
  }
}

function renderSet(labels: ReadonlyArray<string>): string {
  return labels.length === 0 ? "(none)" : labels.join(", ");
}
