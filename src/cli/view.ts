/**
 * `o2b view` - the human view: the readable pages one device, the view
 * writer, renders from the brain store into a folder of the user's choice.
 *
 * Verbs:
 *
 *  - `writer`: show which device renders the view, and a move in progress;
 *  - `writer --here [--force]`: make this machine the view writer. Without
 *    `--force` the current writer releases the role at its next catch-up;
 *    with it the role moves at once, for an old writer that is unreachable;
 *  - `render`: run one render pass (only the view writer writes pages);
 *  - `recover <page> [--print <id>]`: list the replaced versions of a page
 *    from the last 30 days, or print one of them;
 *  - `accept <page> [--apply <id>]`: the owner's large edit of a page the
 *    render refused as a possible truncation: show what it changes, then
 *    apply exactly that edit (`core/view/accept.ts`).
 *
 * The work lives in `core/view/`; this file parses flags and renders.
 */

import { viewRenderBoard, viewRenderPulse } from "../core/maintenance/pulse-operations.ts";
import { OWNER_STATEMENT_FLAG } from "../core/store/constants.ts";
import { VaultFrozenError } from "../core/store/freeze-gate.ts";
import { ConfigReadError } from "../core/paths/index.ts";
import {
  resolveAgentName,
  resolveDeviceId,
  resolveVault,
  resolveViewTarget,
} from "../core/config.ts";
import { MigrationInProgressError } from "../core/migration-gate.ts";
import { commandForGivenConfig, ViewTargetError } from "../core/paths/index.ts";
import { StoreClockDamagedError } from "../core/store-engine/index.ts";
import { PartitionUnavailableError } from "../core/store-engine/index.ts";
import { StoreOpenError } from "../core/store-engine/index.ts";
import { openStore } from "../core/store/store-open.ts";
import type { StoreHandle } from "../core/store/store-handle.ts";
import {
  resolveConfiguredStoreRoot,
  StoreRootInsideVaultError,
} from "../core/store/store-paths.ts";
import type { RequestResult, ViewPassReport } from "../core/view/index.ts";
import { CliError, parseFlags } from "./argparse.ts";
import { OWNER_CALL_HELP } from "../core/store/constants.ts";
import { sortedReplacer } from "./helpers.ts";

const USAGE = [
  "usage: o2b view writer [--here [--force]] [--config <file>] [--json]",
  "       o2b view render [--config <file>] [--json]",
  "       o2b view recover <page> [--print <id>] [--config <file>] [--json]",
  "       o2b view accept <page> [--apply <id>] [--config <file>] [--json]",
].join("\n");

const VIEW_EXIT = Object.freeze({ ok: 0, refused: 1, usage: 2 } as const);

export async function handleViewSubcommand(argv: ReadonlyArray<string>): Promise<number> {
  const verb = argv[0];
  if (verb === undefined || verb === "-h" || verb === "--help") {
    process.stdout.write(`${USAGE}\nOf accept:\n${OWNER_CALL_HELP}`);
    return verb === undefined ? VIEW_EXIT.usage : VIEW_EXIT.ok;
  }
  const rest = argv.slice(1);
  try {
    switch (verb) {
      case "writer":
        return await cmdWriter(rest);
      case "render":
        return await cmdRender(rest);
      case "recover":
        return await cmdRecover(rest);
      case "accept":
        return await cmdAccept(rest);
      default:
        process.stderr.write(`error: unknown view verb: ${verb}\n${USAGE}\n`);
        return VIEW_EXIT.usage;
    }
  } catch (err) {
    if (err instanceof CliError) {
      process.stderr.write(`error: ${err.message}\n${USAGE}\n`);
      return VIEW_EXIT.usage;
    }
    if (!(err instanceof Error) || !isViewFailure(err)) throw err;
    // Another pass (a hook, a second `o2b view render`) holds the render lock.
    const message = isLocked(err)
      ? "another render of the human view is in progress; try again in a moment"
      : err.message;
    if (rest.includes("--json")) {
      writeJson({ ok: false, ...(isLocked(err) ? { reason: "busy" } : {}), error: message });
    }
    process.stderr.write(`error: ${message}\n`);
    return VIEW_EXIT.refused;
  }
}

function isLocked(err: Error): boolean {
  return (err as NodeJS.ErrnoException).code === "ELOCKED";
}

/** Failures the view verbs report as an answer rather than a crash. */
function isViewFailure(err: Error): boolean {
  return (
    isLocked(err) ||
    err instanceof StoreOpenError ||
    err instanceof StoreRootInsideVaultError ||
    err instanceof ConfigReadError ||
    err instanceof ViewTargetError ||
    err instanceof PartitionUnavailableError ||
    // A frozen machine refuses a page's human edit; the edit stays on the
    // page for the first pass after the freeze lifts.
    err instanceof VaultFrozenError
  );
}

function writeJson(value: unknown): void {
  process.stdout.write(`${JSON.stringify(value, sortedReplacer, 2)}\n`);
}

function openConfiguredStore(configPath: string | undefined): StoreHandle {
  const { root } = resolveConfiguredStoreRoot(configPath);
  return openStore({ root, device: resolveDeviceId(configPath) });
}

async function cmdWriter(argv: ReadonlyArray<string>): Promise<number> {
  const { flags, positional } = parseFlags(argv, {
    here: { type: "boolean" },
    force: { type: "boolean" },
    config: { type: "string" },
    json: { type: "boolean" },
  });
  if (positional.length > 0) throw new CliError(`unexpected argument: ${positional[0]}`);
  if (flags["force"] === true && flags["here"] !== true) {
    throw new CliError("--force moves the role here, so it needs --here");
  }
  const configPath = flags["config"] as string | undefined;
  const json = flags["json"] === true;
  const store = openConfiguredStore(configPath);
  const role = await (await import("../core/topics/index.ts")).openTopics().viewWriter();
  if (flags["here"] !== true) {
    const state = role.readViewWriter(store);
    const pending = role.pendingTarget(state);
    if (json) {
      writeJson({ ok: true, writer: state.writer, pending, device: store.device });
      return VIEW_EXIT.ok;
    }
    process.stdout.write(
      state.writer === null
        ? "No machine renders the human view yet; take the role with `writer --here` on the machine that should.\n"
        : `The human view is rendered by ${state.writer}` +
            (state.writer === store.device ? " (this machine)" : "") +
            (pending !== null ? `; a move to ${pending} waits for its release` : "") +
            ".\n",
    );
    return VIEW_EXIT.ok;
  }
  const { requestViewWriter } = await (await import("../core/view/index.ts")).openView().writer();
  const result = requestViewWriter(store, {
    role,
    agent: resolveAgentName(configPath),
    force: flags["force"] === true,
  });
  if (json) {
    writeJson({ ok: true, ...describeRequest(result), device: store.device });
    return VIEW_EXIT.ok;
  }
  process.stdout.write(`${requestMessage(result, store.device)}\n`);
  if (result.status === "forced" && result.warning !== null) {
    process.stderr.write(`warning: ${result.warning}\n`);
  }
  return VIEW_EXIT.ok;
}

function describeRequest(result: RequestResult): Record<string, unknown> {
  if (result.status === "already-writer") return { status: result.status };
  return { status: result.status, previous: result.previous, warning: result.warning };
}

function requestMessage(result: RequestResult, device: string): string {
  switch (result.status) {
    case "already-writer":
      return `This machine (${device}) already renders the human view.`;
    case "taken":
      return result.previous === device
        ? `This machine (${device}) stays the view writer; the pending move is cancelled.`
        : `This machine (${device}) now renders the human view.`;
    case "requested":
      return (
        `Asked ${result.previous} to hand the view writer role to ${device}. It releases the ` +
        "role at its next catch-up, and this machine renders once that release has synced here."
      );
    case "forced":
      return `This machine (${device}) now renders the human view; ${result.previous} did not release it.`;
  }
}

async function cmdRender(argv: ReadonlyArray<string>): Promise<number> {
  const { flags, positional } = parseFlags(argv, {
    config: { type: "string" },
    json: { type: "boolean" },
  });
  if (positional.length > 0) throw new CliError(`unexpected argument: ${positional[0]}`);
  const configPath = flags["config"] as string | undefined;
  const store = openConfiguredStore(configPath);
  const vault = resolveVault(configPath);
  const target = resolveViewTarget(store.root, configPath, vault);
  const rules = await (await import("../core/rules/index.ts")).openRules().personRules();
  const topics = await (
    await import("../core/topics/index.ts")
  )
    .openTopics()
    .groups("fold", "pages", "viewWriter");
  const { runViewPass } = await (await import("../core/view/index.ts")).openView().pass();
  const report = runViewPass(store, {
    pulse: await viewRenderPulse(),
    board: await viewRenderBoard(),
    rules,
    topics,
    target: target?.dir ?? null,
    ...(target !== null ? { targetOrigin: target.origin } : {}),
    vault,
    agent: resolveAgentName(configPath),
    ...(configPath !== undefined ? { configPath } : {}),
  });
  // One exit rule for both forms: a pass that could not read is refused.
  const refused = report.status === "incomplete-read";
  if (flags["json"] === true) writeJson({ ok: !refused, ...report });
  else process.stdout.write(`${renderMessage(report)}\n`);
  return refused ? VIEW_EXIT.refused : VIEW_EXIT.ok;
}

function renderMessage(report: ViewPassReport): string {
  switch (report.status) {
    case "incomplete-read":
      return `Not rendered: some shards could not be read (${report.shards.join(", ")}).`;
    case "no-writer":
      return "No machine renders the human view yet; take the role with `writer --here` on the machine that should.";
    case "not-writer":
      return `This machine writes no view page: the view writer is ${report.writer}.`;
    case "released":
      return `Handed the view writer role to ${report.to}, as the user asked.`;
    case "waiting-for-claim":
      return "This machine just took the view writer role; it renders from its next catch-up.";
    case "no-target":
      return "No human view folder is configured (`view_target`), so no page was written.";
    case "rendered": {
      const lines = report.pages
        .filter((p) => p.status !== "unchanged")
        .map(
          (p) =>
            `  ${p.page}: ${p.status}` +
            (p.ingested > 0 ? `, ${p.ingested} edit(s) stored` : "") +
            (p.detail !== undefined ? ` (${p.detail})` : ""),
        );
      const body =
        lines.length === 0
          ? `Rendered ${report.pages.length} page(s); none changed.`
          : `Rendered ${report.pages.length} page(s):\n${lines.join("\n")}`;
      return report.notice !== undefined ? `${body}\n${report.notice}` : body;
    }
  }
}

async function cmdRecover(argv: ReadonlyArray<string>): Promise<number> {
  const { flags, positional } = parseFlags(argv, {
    print: { type: "string" },
    config: { type: "string" },
    json: { type: "boolean" },
  });
  if (positional.length !== 1)
    throw new CliError("recover takes one page, for example about-me.md");
  const page = positional[0]!.replaceAll("\\", "/");
  const store = openConfiguredStore(flags["config"] as string | undefined);
  const { listReplacedVersions, VIEW_RECOVER_DAYS } = await (
    await import("../core/view/index.ts")
  )
    .openView()
    .recover();
  const versions = listReplacedVersions(store, page);
  const wanted = flags["print"] as string | undefined;
  if (wanted !== undefined) {
    const version = versions.find((v) => v.id === wanted);
    if (version === undefined || version.text === null) {
      process.stderr.write(
        version === undefined
          ? `error: no replaced version ${wanted} of ${page} in the last ${VIEW_RECOVER_DAYS} days\n`
          : `error: the text of ${wanted} has not synced to this machine yet\n`,
      );
      return VIEW_EXIT.refused;
    }
    process.stdout.write(version.text);
    return VIEW_EXIT.ok;
  }
  if (flags["json"] === true) {
    writeJson({ ok: true, page, versions });
    return VIEW_EXIT.ok;
  }
  if (versions.length === 0) {
    process.stdout.write(
      `No replaced versions of ${page} in the last ${VIEW_RECOVER_DAYS} days.\n`,
    );
    return VIEW_EXIT.ok;
  }
  const rows = versions.map(
    (v) =>
      `  ${v.id}  ${v.at}  ${v.device}  ${v.reason}  ${v.bytes} bytes` +
      (v.text === null ? "  (not synced yet)" : ""),
  );
  process.stdout.write(
    `Replaced versions of ${page}, newest first:\n${rows.join("\n")}\n` +
      "Print one with --print <id>.\n",
  );
  return VIEW_EXIT.ok;
}

/**
 * `accept <page>`: show what the newest refused large edit of the page
 * changes and the exact command that applies it; with `--apply <id>`,
 * apply that edit as the owner's records.
 */
async function cmdAccept(argv: ReadonlyArray<string>): Promise<number> {
  const { flags, positional } = parseFlags(argv, {
    apply: { type: "string" },
    config: { type: "string" },
    json: { type: "boolean" },
  });
  if (positional.length !== 1) throw new CliError("accept takes one page, for example about-me.md");
  const page = positional[0]!.replaceAll("\\", "/");
  const configPath = flags["config"] as string | undefined;
  const json = flags["json"] === true;
  const store = openConfiguredStore(configPath);
  const { applyLargeEdit, isLargeEdit, keptLargeEdit } = await (
    await import("../core/view/index.ts")
  )
    .openView()
    .accept();
  const topics = await (
    await import("../core/topics/index.ts")
  )
    .openTopics()
    .groups("pages", "viewWriter");
  const id = flags["apply"] as string | undefined;
  if (id === undefined) {
    const found = keptLargeEdit(store, page, topics);
    if (!isLargeEdit(found)) {
      if (json) writeJson({ ok: false, page, reason: found.reason });
      else process.stderr.write(`error: ${found.reason}\n`);
      return VIEW_EXIT.refused;
    }
    const { shellWord } = await import("../core/shell-quote.ts");
    // Without the statement of the owner, which stands beside it in words:
    // the output of a preview run as it is must not pass for the owner's call.
    const command = commandForGivenConfig(`o2b view accept ${shellWord(page)} --apply ${found.id}`);
    const note = `Only the owner runs it: at a terminal as it stands, elsewhere with ${OWNER_STATEMENT_FLAG} added.`;
    if (json) {
      const { id: edit, at, counts } = found;
      writeJson({ ok: true, page, id: edit, at, counts, command, note });
      return VIEW_EXIT.ok;
    }
    const c = found.counts;
    process.stdout.write(
      `The edit of ${page} kept at ${found.at} retires ${c.retired} rule(s), hides ` +
        `${c.hidden} line(s), rewords ${c.reworded} and adds ${c.added}.\n` +
        `To apply exactly this edit, run: ${command}\n${note}\n`,
    );
    return VIEW_EXIT.ok;
  }
  const vault = resolveVault(configPath);
  let applied: ReturnType<typeof applyLargeEdit>;
  try {
    applied = applyLargeEdit(store, page, id, topics, {
      agent: resolveAgentName(configPath),
      vault: vault ?? null,
      ...(configPath !== undefined ? { configPath } : {}),
    });
  } catch (err) {
    // The dispatcher answers a migration in progress and a damaged clock, as for a render.
    if (err instanceof MigrationInProgressError || err instanceof StoreClockDamagedError) throw err;
    if (!(err instanceof Error) || isViewFailure(err)) throw err;
    if (json) writeJson({ ok: false, page, reason: err.message });
    else process.stderr.write(`error: ${err.message}\n`);
    return VIEW_EXIT.refused;
  }
  if (json) {
    writeJson({ ok: true, page, id: applied.id, counts: applied.counts, applied: true });
    return VIEW_EXIT.ok;
  }
  process.stdout.write(
    `Applied the edit of ${page}: ${applied.counts.retired} rule(s) retired, ` +
      `${applied.counts.hidden} line(s) hidden, ${applied.counts.reworded} reworded, ` +
      `${applied.counts.added} added. The next render shows the page as edited.\n`,
  );
  return VIEW_EXIT.ok;
}
