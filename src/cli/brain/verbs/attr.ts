import { defaultConfigPath } from "../../../core/config.ts";
/**
 * `o2b brain attr <path> <field>=<value> | --remove <field> | --show`
 * (t_f5633190): per-type attribute fields. The note's own frontmatter
 * `type` selects the schema pack's declared descriptor set; assigning
 * an undeclared field is rejected with the declared fields AND their
 * natural-language descriptions, so the vocabulary teaches itself.
 *
 * Exit codes: 0 on success, 1 on an operational failure, 2 on usage
 * errors.
 */

import { resolveNotePath } from "../../../core/paths/index.ts";
import { parseFrontmatter } from "../../../core/vault.ts";
import { brainVerbContext, parse } from "../helpers.ts";
import { fail, ok, okJson } from "../../output.ts";
import { absoluteVaultRoot } from "../../../core/runtime/connection-context.ts";

const USAGE =
  "usage: o2b brain attr <path> <field>=<value> | " +
  "o2b brain attr <path> --remove <field> | " +
  "o2b brain attr <path> --show  [--vault <path>] [--json]";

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

export async function cmdBrainAttr(argv: string[]): Promise<number> {
  const { flags, positional } = parse(argv, {
    vault: { type: "string" },
    remove: { type: "string" },
    show: { type: "boolean" },
    json: { type: "boolean" },
  });
  const asJson = flags["json"] === true;
  const relPath = positional[0];
  const assignment = positional[1];
  const remove = flags["remove"] as string | undefined;
  const show = flags["show"] === true;
  const modes = [assignment !== undefined, remove !== undefined, show].filter(Boolean).length;
  if (!relPath || modes !== 1) {
    process.stderr.write(`${USAGE}\n`);
    return 2;
  }

  const { vault } = brainVerbContext(flags);
  // The claims door takes an absolute vault root; a relative --vault is
  // resolved here, where the working folder is the process's own.
  const noteRoot = absoluteVaultRoot(vault);
  const { AttributeVocabularyError, assignNoteAttribute, readAttributes, removeNoteAttribute } =
    await (await import("../../../core/claims/index.ts")).openClaims().groups("attributes");

  try {
    if (show) {
      const [metadata] = parseFrontmatter(resolveNotePath(vault, relPath));
      const attributes = readAttributes(metadata);
      if (asJson) okJson({ path: relPath, attributes });
      else {
        const entries = Object.entries(attributes);
        ok(
          `attributes: ${entries.length === 0 ? "(none)" : entries.map(([f, v]) => `${f}=${v}`).join(", ")}`,
        );
      }
      return 0;
    }

    const { loadSchemaPack } = await (
      await import("../../../core/claims/index.ts")
    )
      .openClaims()
      .groups("schemaPack");
    const pack = loadSchemaPack(vault);
    if (remove !== undefined) {
      const result = await withWriteCheck(vault, (governWritePath) =>
        removeNoteAttribute(
          noteRoot,
          relPath,
          { field: remove, governWritePath },
          defaultConfigPath(),
        ),
      );
      if (asJson) okJson({ ...result });
      else if (result.removed) ok(`attribute removed: ${remove}`);
      else ok(`attribute not present: ${remove}`);
      return 0;
    }

    const eq = assignment!.indexOf("=");
    if (eq <= 0 || eq === assignment!.length - 1) {
      process.stderr.write(`brain attr: assignment must be <field>=<value>\n${USAGE}\n`);
      return 2;
    }
    const result = await withWriteCheck(vault, (governWritePath) =>
      assignNoteAttribute(
        noteRoot,
        relPath,
        {
          field: assignment!.slice(0, eq),
          value: assignment!.slice(eq + 1),
          pack,
          governWritePath,
        },
        defaultConfigPath(),
      ),
    );
    if (asJson) okJson({ ...result });
    else {
      ok(`attributes: ${result.attributes.join(", ")}${result.changed ? "" : " (unchanged)"}`);
    }
    return 0;
  } catch (exc) {
    if (exc instanceof AttributeVocabularyError) {
      process.stderr.write(`brain attr: ${exc.message}\n`);
      return 2;
    }
    const message = `attr failed: ${(exc as Error).message ?? exc}`;
    if (asJson) {
      okJson({ ok: false, message });
      return 1;
    }
    return fail(message);
  }
}
