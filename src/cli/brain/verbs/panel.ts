import { defaultConfigSnapshotGate } from "../../../core/snapshots/snapshot-gate.ts";
import { defaultConfigPath, readDeviceId } from "../../../core/config.ts";
/**
 * `o2b brain panel <op>` (Agent Write Contract Suite, t_0cc6fdff):
 * convenience face of the decision-panel session kind. `open` takes
 * the topic as positional text; `submit`/`status` are sugar over the
 * shared session surface for panel-shaped sessions. `personas`,
 * `persona-set` and `persona-remove` curate the panel's personas (task
 * 3.12): notes on an unswitched machine, records on a store-only one,
 * where no vault is needed.
 */

import { readFileSync } from "node:fs";

import type { WriteSessionEnvelope } from "../../../core/brain/notes/index.ts";
import {
  brainVerbContext,
  parse,
  resolveBrainAgent,
  sessionBindingOperations,
  type BrainVerbFlags,
} from "../helpers.ts";
import { fail, ok, okJson } from "../../output.ts";

const USAGE =
  "usage: o2b brain panel <open <topic...>|submit <session-id>|status <session-id>|personas|" +
  "persona-set <slug>|persona-remove <slug>> [--personas a,b,c] [--target T] [--file F] " +
  "[--lens L] [--require-review] [--agent A] [--vault V] [--json]";

function renderEnvelope(env: WriteSessionEnvelope, asJson: boolean): void {
  if (asJson) {
    // Spread: the readonly envelope interface has no index signature,
    // so it is not assignable to okJson's Record parameter directly.
    okJson({ ...env });
    return;
  }
  ok(`panel session: ${env.session_id}`);
  ok(`status: ${env.status}`);
  ok(`step: ${env.step}`);
  ok(`target: ${env.target_path}`);
  for (const e of env.errors) ok(`error: [${e.code}] ${e.path}: ${e.message}`);
  if (env.status === "needs-llm-step") {
    ok(`prompt: ${env.prompt}`);
  }
}

function exitCode(env: WriteSessionEnvelope): number {
  return env.status === "needs-correction" || env.status === "failed" ? 1 : 0;
}

/** JSON-mode callers get JSON on EVERY failure path, not just envelopes. */
function emitCliError(message: string, asJson: boolean): number {
  if (asJson) {
    okJson({ ok: false, message });
    return 1;
  }
  return fail(message);
}

export async function cmdBrainPanel(argv: string[]): Promise<number> {
  const { flags, positional } = parse(argv, {
    vault: { type: "string" },
    json: { type: "boolean" },
    personas: { type: "string" },
    target: { type: "string" },
    file: { type: "string" },
    agent: { type: "string" },
    "require-review": { type: "boolean" },
    lens: { type: "string" },
  });
  const op = positional[0];
  const asJson = flags["json"] === true;
  if (op === "personas" || op === "persona-set" || op === "persona-remove") {
    try {
      return await personaVerb(op, positional[1], flags, asJson);
    } catch (err) {
      return emitCliError(err instanceof Error ? err.message : String(err), asJson);
    }
  }
  const { config, vault } = brainVerbContext(flags);
  const {
    WriteSessionRequestError,
    noSourcePageNamed,
    openPanelSession,
    readWriteSession,
    sessionEnvelope,
    submitToPanelSession,
  } = await (await import("../../../core/brain/notes/index.ts")).openNotes().session();

  try {
    switch (op) {
      case "open": {
        const topic = positional.slice(1).join(" ").trim();
        if (!topic) {
          process.stderr.write(`${USAGE}\n`);
          return 2;
        }
        const personasFlag = flags["personas"] as string | undefined;
        const env = openPanelSession(vault, {
          readDeviceId,
          agent: resolveBrainAgent(flags, config),
          topic,
          requireReview: flags["require-review"] === true,
          ...(personasFlag
            ? {
                personas: personasFlag
                  .split(",")
                  .map((p) => p.trim())
                  .filter((p) => p !== ""),
              }
            : {}),
          ...(flags["target"] ? { targetPath: String(flags["target"]) } : {}),
        });
        renderEnvelope(env, asJson);
        return exitCode(env);
      }
      case "submit": {
        const id = positional[1];
        if (!id) {
          process.stderr.write(`${USAGE}\n`);
          return 2;
        }
        const fileFlag = flags["file"] as string | undefined;
        const text =
          fileFlag !== undefined && fileFlag !== "-"
            ? readFileSync(fileFlag, "utf8")
            : readFileSync(0, "utf8");
        // The operations the commit reads, loaded where the command submits a
        // panel step; a panel commits a note of its own kind, never a source page.
        const policy = await sessionBindingOperations(noSourcePageNamed);
        const env = submitToPanelSession(
          vault,
          { sessionId: id, text, policy },
          defaultConfigPath(),
        );
        renderEnvelope(env, asJson);
        return exitCode(env);
      }
      case "status": {
        const id = positional[1];
        if (!id) {
          process.stderr.write(`${USAGE}\n`);
          return 2;
        }
        const probe = readWriteSession(vault, id, new Date().toISOString());
        if (probe.error !== null) return emitCliError(probe.error, asJson);
        if (probe.session === null) {
          return emitCliError(`unknown write-session: ${id}`, asJson);
        }
        renderEnvelope(sessionEnvelope(probe.session), asJson);
        return 0;
      }
      default: {
        process.stderr.write(`${USAGE}\n`);
        return 2;
      }
    }
  } catch (err) {
    if (err instanceof WriteSessionRequestError) {
      if (asJson) {
        okJson({ ok: false, message: err.message, errors: err.errors });
        return 1;
      }
      return fail(err.message);
    }
    return emitCliError(err instanceof Error ? err.message : String(err), asJson);
  }
}

/** The persona verbs: list, add or replace, remove (no vault needed on a store-only machine). */
async function personaVerb(
  op: "personas" | "persona-set" | "persona-remove",
  slug: string | undefined,
  flags: BrainVerbFlags,
  asJson: boolean,
): Promise<number> {
  const { vault } = brainVerbContext(flags, { vault: "optional" });
  const { listPersonas, removePersona, setPersona } = await (
    await import("../../../core/brain/notes/index.ts")
  )
    .openNotes()
    .session();
  if (op === "personas") {
    const listed = listPersonas(vault);
    if (asJson) {
      okJson({ source: listed.source, personas: listed.personas.map((p) => ({ ...p })) });
      return 0;
    }
    ok(`personas (${listed.source}):`);
    for (const p of listed.personas) ok(`  ${p.slug}: ${p.lens}`);
    return 0;
  }
  if (!slug) {
    process.stderr.write(`${USAGE}\n`);
    return 2;
  }
  if (op === "persona-remove") {
    const removed = removePersona(vault, slug, defaultConfigSnapshotGate());
    if (asJson) okJson({ slug, removed });
    else ok(removed ? `removed persona ${slug}` : `no persona ${slug}`);
    return 0;
  }
  const fileFlag = flags["file"] as string | undefined;
  const prompt =
    fileFlag !== undefined && fileFlag !== "-"
      ? readFileSync(fileFlag, "utf8")
      : readFileSync(0, "utf8");
  const lens = flags["lens"] as string | undefined;
  const result = setPersona(vault, { slug, prompt, ...(lens !== undefined ? { lens } : {}) });
  if (asJson) okJson({ ...result });
  else ok(result.changed ? `persona ${slug} saved` : `persona ${slug} unchanged`);
  return 0;
}
