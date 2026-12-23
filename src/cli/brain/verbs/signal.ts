/**
 * `o2b brain signal <retire>` - the fact signal lifecycle surface
 * (A5, t_66c12a67). Thin CLI wrapper over `src/core/rules/signal-retire.ts`.
 *
 * `retire <id> --reason <text> [--superseded-by <id>]` moves an extracted
 * fact signal from `Brain/inbox/` into `Brain/retired/` with retire
 * frontmatter, excluding it from the dream pass while keeping it readable.
 * A missing / already-retired / non-signal id is a typed error surfaced as
 * exit 2 (not a silent no-op).
 */

import { brainVerbContext, parse, resolveBrainAgent, usageError } from "../helpers.ts";
import { fail, ok, okJson } from "../../output.ts";
import { normalizeFlagString } from "../../helpers.ts";

export async function cmdBrainSignal(argv: string[]): Promise<number> {
  const sub = argv[0];
  const rest = argv.slice(1);
  switch (sub) {
    case "retire":
      return await signalRetire(rest);
    default:
      return usageError("brain signal requires a subcommand: retire <id> --reason <text>");
  }
}

async function signalRetire(argv: string[]): Promise<number> {
  const rules = await (
    await import("../../../core/rules/index.ts")
  )
    .openRules()
    .groups("lifecycle");
  const { flags, positional } = parse(argv, {
    vault: { type: "string" },
    reason: { type: "string" },
    "superseded-by": { type: "string" },
    agent: { type: "string" },
    json: { type: "boolean" },
  });
  if (positional.length < 1) return usageError("brain signal retire requires an <id> argument");
  const reason = normalizeFlagString(flags["reason"]);
  if (reason === null) return usageError("brain signal retire requires --reason <text>");
  const supersededBy = normalizeFlagString(flags["superseded-by"]);
  const { config, vault } = brainVerbContext(flags);
  const agent = resolveBrainAgent(flags, config);
  try {
    const res = rules.retireSignal(vault, positional[0]!, {
      reason,
      agent,
      now: new Date(),
      ...(supersededBy !== null ? { superseded_by: supersededBy } : {}),
    });
    if (flags["json"]) {
      okJson({
        id: res.id,
        path: res.path,
        status: "retired",
        reason,
        ...(supersededBy !== null ? { superseded_by: supersededBy } : {}),
      });
    } else {
      ok(`retired: ${res.id}`);
      // Retiring keeps the signal as history: it leaves the dream pass, not
      // search. Say so, on stderr beside the other notices, so "retired" is
      // never read as "forgotten".
      // The vault the retire was told to use goes into the command, quoted
      // for a POSIX shell, so the command acts on the same vault.
      const chosen = normalizeFlagString(flags["vault"]);
      const vaultArg = chosen === null ? "" : ` --vault '${chosen.replaceAll("'", "'\\''")}'`;
      process.stderr.write(
        `note: a retired signal stays searchable as history; to forget it, ` +
          `run \`o2b brain lifecycle tombstone ${res.id} --reason <text>${vaultArg}\`\n`,
      );
    }
    return 0;
  } catch (exc) {
    if (
      exc instanceof rules.SignalNotFoundError ||
      exc instanceof rules.SignalAlreadyRetiredError ||
      exc instanceof rules.InvalidSignalIdError
    ) {
      process.stderr.write(`${exc.message}\n`);
      return 2;
    }
    const message = `brain signal retire failed: ${(exc as Error).message}`;
    if (flags["json"]) {
      okJson({ ok: false, message });
      return 1;
    }
    return fail(message);
  }
}
