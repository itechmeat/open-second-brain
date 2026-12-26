import { defaultConfigPath, resolveVault } from "../../../core/config.ts";
/**
 * `o2b brain payload get|list|gc` (payload registry, t_35440e83).
 *
 * Session import moves oversized content - data URIs, long base64 runs,
 * turn text past `sessions.payload_max_text_chars` - into
 * `Brain/.payloads/<sha256>.txt` and leaves a
 * `[payload: osb-payload://<sha256> chars=N]` placeholder in the
 * continuity row. These verbs are the operator's way back to the bytes
 * and the way to keep the store from growing without bound:
 *
 *   get <ref> [--offset N] [--limit N] [--json]
 *       One bounded page of the exact stored content. Without --json the
 *       page is written to stdout verbatim, so `--limit` large enough
 *       pipes the whole payload into a file.
 *   list [--json]
 *       Every stored payload with its size and reference count, plus every
 *       referenced payload whose file is gone.
 *   gc [--apply] [--ignore-unread <place>]... [--json]
 *       Dry-run by default: names the payloads nothing in the vault, the
 *       brain store or this machine's own state references. --apply
 *       removes exactly those, behind a recovery point
 *       (`payload-gc-<stamp>`), re-planning inside it. While a place that
 *       may name a payload cannot be read, it names that place, removes
 *       nothing and exits 1. --ignore-unread names one such place whose
 *       payloads the operator vouches for; what can be read there still
 *       counts, and a part of the store cannot be named. The vaults whose
 *       pages were read are named: one that was bound to the store by an
 *       earlier version and replaced since is not known.
 */

import type { PayloadGcResult, UpkeepPayloadsGroup } from "../../../core/upkeep/index.ts";
import {
  DEFAULT_PAYLOAD_PAGE_CHARS,
  PAYLOAD_GC_GRACE_MS,
  PayloadNotFoundError,
  PayloadRefError,
  PayloadRegistry,
} from "../../../core/brain/payload-registry.ts";
import { shellWord, windowsShellWords } from "../../../core/shell-quote.ts";
import { describeErrorChain } from "../../output.ts";
import { brainVerbContext, parse } from "../helpers.ts";
import { CliError } from "../../argparse.ts";
import { fail, ok, okJson } from "../../output.ts";

const USAGE =
  "usage: o2b brain payload get <osb-payload://sha256> [--offset N] [--limit N] [--json]\n" +
  "       o2b brain payload list [--json]\n" +
  "       o2b brain payload gc [--apply] [--ignore-unread <place>]... [--json]";

export async function cmdBrainPayload(argv: string[]): Promise<number> {
  const sub = argv[0];
  if (sub === "get") return payloadGet(argv.slice(1));
  if (sub === "list") return payloadList(argv.slice(1), await payloads());
  if (sub === "gc") return payloadGc(argv.slice(1), await payloads());
  return fail(USAGE);
}

function payloadGet(argv: string[]): number {
  const { flags, positional } = parse(argv, {
    vault: { type: "string" },
    json: { type: "boolean" },
    offset: { type: "string" },
    limit: { type: "string" },
  });
  const ref = positional[0];
  if (ref === undefined) return fail(USAGE);
  const offset = integerFlag(flags["offset"], "--offset", 0) ?? 0;
  const limit = integerFlag(flags["limit"], "--limit", 1) ?? DEFAULT_PAYLOAD_PAGE_CHARS;
  const vault = brainVerbContext(flags).vault;
  // Thresholds and the declared words do not matter to a read; the registry only needs the vault.
  const registry = new PayloadRegistry({ vault, maxInlineChars: 1, declared: undefined });
  let page;
  try {
    page = registry.get(ref, { offset, limit });
  } catch (err) {
    if (err instanceof PayloadRefError || err instanceof PayloadNotFoundError) {
      return fail(`brain payload get: ${err.message}`);
    }
    throw err;
  }
  if (flags["json"] === true) {
    okJson({
      ref: page.ref,
      offset: page.offset,
      limit: page.limit,
      total_chars: page.totalChars,
      next_offset: page.nextOffset,
      content: page.content,
    });
    return 0;
  }
  process.stdout.write(page.content);
  if (page.nextOffset !== null) {
    process.stderr.write(
      `\n[payload: ${page.totalChars} chars total; next page: --offset ${page.nextOffset}]\n`,
    );
  }
  return 0;
}

/** The inventory and the collection, loaded by the two subcommands that need them. */
async function payloads(): Promise<UpkeepPayloadsGroup> {
  return await (await import("../../../core/upkeep/index.ts")).openUpkeep().payloads();
}

function payloadList(
  argv: string[],
  {
    buildPayloadInventory,
    outsideReferences,
  }: Pick<UpkeepPayloadsGroup, "buildPayloadInventory" | "outsideReferences">,
): number {
  const { flags } = parse(argv, { vault: { type: "string" }, json: { type: "boolean" } });
  const vault = brainVerbContext(flags).vault;
  const inventory = buildPayloadInventory(vault, defaultConfigPath(), {
    resolveVault,
    outsideReferences,
  });
  const complete = inventory.unread.length === 0;
  if (flags["json"] === true) {
    okJson({
      stored: inventory.stored.map((entry) => ({
        ref: entry.ref,
        path: entry.path,
        bytes: entry.bytes,
        referrers: entry.referrers,
        orphan: complete && entry.referrers === 0,
      })),
      missing: inventory.missing.map((entry) => ({
        ref: entry.ref,
        referrers: entry.referrers.map((r) => ({
          path: r.path,
          ...(r.line !== undefined ? { line: r.line } : {}),
        })),
      })),
      unread: inventory.unread,
    });
    return 0;
  }
  if (inventory.stored.length === 0 && inventory.missing.length === 0) {
    ok("no payloads stored and none referenced");
  }
  for (const gap of inventory.unread) ok(`not read: ${gap.path}: ${gap.reason}`);
  for (const entry of inventory.stored) {
    const none = complete ? "orphan" : "no reference found so far";
    const tag = entry.referrers === 0 ? none : `${entry.referrers} ref(s)`;
    ok(`${entry.ref}  ${entry.bytes} bytes  ${tag}`);
  }
  for (const entry of inventory.missing) {
    ok(`${entry.ref}  MISSING  referenced by ${entry.referrers.length} place(s)`);
  }
  return 0;
}

function payloadGc(
  argv: string[],
  {
    collectPayloadGarbage,
    MORE_UNREAD,
    outsideReferences,
  }: Pick<UpkeepPayloadsGroup, "collectPayloadGarbage" | "MORE_UNREAD" | "outsideReferences">,
): number {
  const { flags } = parse(argv, {
    vault: { type: "string" },
    json: { type: "boolean" },
    apply: { type: "boolean" },
    "ignore-unread": { type: "string-array" },
  });
  const vault = brainVerbContext(flags).vault;
  const apply = flags["apply"] === true;
  let result: PayloadGcResult;
  try {
    result = collectPayloadGarbage(vault, {
      configPath: defaultConfigPath(),
      operations: { resolveVault, outsideReferences },
      apply,
      ignoreUnread: (flags["ignore-unread"] as string[] | undefined) ?? [],
    });
  } catch (err) {
    return fail(`brain payload gc failed: ${describeErrorChain(err)}`);
  }
  const complete = result.unread.length === 0;
  if (flags["json"] === true) {
    okJson({
      // Overrides the envelope: nothing was judged unreferenced.
      ...(complete ? {} : { ok: false }),
      applied: result.applied,
      orphans: result.orphans.map((entry) => ({
        ref: entry.ref,
        path: entry.path,
        bytes: entry.bytes,
      })),
      deferred: result.deferred.map((entry) => ({
        ref: entry.ref,
        path: entry.path,
        bytes: entry.bytes,
      })),
      removed: result.removed,
      bytes: result.bytes,
      snapshot: result.snapshot?.runId ?? null,
      unread: result.unread,
      vaults_read: result.vaultsRead,
    });
    return complete ? 0 : 1;
  }
  // A vault this machine does not know to be bound is not in the list, and
  // a payload only it names is called unreferenced.
  if (result.vaultsRead.length > 0) ok(`vaults read: ${result.vaultsRead.join(", ")}`);
  if (!complete) {
    for (const gap of result.unread) process.stderr.write(`not read: ${gap.path}: ${gap.reason}\n`);
    return fail(
      `brain payload gc: ${result.unread.length} place(s) that may name a payload could not be ` +
        "read, so no payload was called unreferenced and nothing was removed. " +
        waysOut(result.unread, MORE_UNREAD),
    );
  }
  if (result.deferred.length > 0) {
    ok(
      `${result.deferred.length} unreferenced payload(s) younger than ` +
        `${PAYLOAD_GC_GRACE_MS / 60_000} minutes left for a later pass`,
    );
  }
  if (result.orphans.length === 0) {
    ok("no unreferenced payloads to remove");
    return 0;
  }
  if (!apply) {
    for (const entry of result.orphans) ok(`would remove ${entry.path} (${entry.bytes} bytes)`);
    ok(
      `${result.orphans.length} unreferenced payload(s), ${result.bytes} bytes; ` +
        "re-run with --apply to remove them behind a recovery point",
    );
    return 0;
  }
  for (const path of result.removed) ok(`removed ${path}`);
  ok(
    `removed ${result.removed.length} payload(s), ${result.bytes} bytes; ` +
      `recovery point: ${result.snapshot?.runId ?? "none"}`,
  );
  return 0;
}

/** What the operator can do about places the gc could not read. */
function waysOut(unread: PayloadGcResult["unread"], moreUnread: string): string {
  const own = unread.find((gap) => gap.ignorable);
  const word = (path: string): string => {
    if (process.platform !== "win32") return shellWord(path);
    const { cmd, powershell } = windowsShellWords(path);
    if (cmd === powershell) return powershell;
    return `${powershell} in PowerShell${cmd === null ? "" : `, ${cmd} in cmd.exe`}`;
  };
  const fixed = unread.some((gap) => !gap.ignorable && gap.path !== moreUnread);
  return (
    "Make each place readable and run it again" +
    (own === undefined
      ? ""
      : ", or, when you know that nothing there names a payload, name the place: " +
        `--ignore-unread ${word(own.path)} (repeat it for each place)`) +
    (fixed ? ". `o2b brain doctor` tells more about a part of the brain store" : "")
  );
}

function integerFlag(
  value: string | boolean | string[] | undefined,
  flag: string,
  min: number,
): number | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== "string" || !/^[0-9]+$/.test(value.trim())) {
    throw new CliError(`brain payload get: ${flag} must be an integer >= ${min}`);
  }
  const parsed = Number.parseInt(value.trim(), 10);
  if (parsed < min) throw new CliError(`brain payload get: ${flag} must be an integer >= ${min}`);
  return parsed;
}
