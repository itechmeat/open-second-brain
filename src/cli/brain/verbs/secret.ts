/**
 * `o2b brain secret <set|list|confirm|rm|run|lock|unlock|unwrap|export|import>`
 * (t_0b134404, t_e6667a56, t_592d9e91): capability-gated secret custody.
 * `set` ingests the value from stdin or --from-env - NEVER from argv,
 * where it would land in shell history and process lists; `list` shows
 * metadata only and whether a secret is confirmed on this machine;
 * `confirm <name>` confirms it as it stands here, the owner's call, and
 * prints its variable and its allowed commands; `run <name> -- cmd...` injects the secret into an
 * allowlisted subprocess env and returns redacted output; `unlock` wraps
 * the keyfile under a passphrase (first unlock) and holds the key for
 * this process only; `lock` clears that holder; `unwrap` writes the raw
 * keyfile back (the way back from a wrapped store); `export` writes every
 * entry as one passphrase-encrypted bundle to an operator-named `--out`,
 * with the shared egress redactor run over the bundle's non-ciphertext
 * metadata tree; `import` restores a bundle and confirms the entries only
 * as the owner's call. No surface ever prints a
 * value or a passphrase.
 *
 * A wrapped store reaches every key-bearing verb (set, rm, run, export,
 * import): the verb ingests a passphrase the way `unlock` does - via
 * `--passphrase-from-env` or stdin - and unlocks before the operation,
 * so one command can carry both the passphrase and its work. A host that
 * cannot answer a prompt (the MCP server, a cron job) sets
 * OPEN_SECOND_BRAIN_SECRETS_PASSPHRASE instead; the first key operation
 * consumes it, holds the key, and deletes the variable.
 *
 * A LOST PASSPHRASE IS UNRECOVERABLE: after `unlock` has wrapped the
 * keyfile, the stored values stay unreadable forever without it - and a
 * lost bundle passphrase loses the bundle. There is no recovery path and
 * none is pretended.
 *
 * Exit codes: 0 on success (run: the subprocess exit code), 1 on an
 * operational failure, 2 on usage errors.
 */

import { readFileSync } from "node:fs";

import { resolveAgentName, vaultFlagFor } from "../../../core/config.ts";
import { atomicWriteFileSync } from "../../../core/fs-atomic.ts";
import { restrictToOwner } from "../../../core/runtime/owner-acl.ts";
// Custody is loaded at demand: the door and the host invocation are
// taken by a literal dynamic import inside the verb, so no entry loads
// custody work for a command that never reaches it. The type import
// loads nothing and keeps the denial's class identity for the catch.
import type * as Custody from "../../../core/brain/secrets/index.ts";

/** The door, as the verb names it. */
type CustodyDoor = typeof Custody;
import { EGRESS_REDACTION_NOTICE, redactForEgress } from "../../../core/egress/guard.ts";
import { SECRET_VERB_USAGE, secretOpAccepts } from "../help-text.ts";
import { assertDestinationOutsideView, isOwnersCall } from "../../helpers.ts";
import { brainVerbContext, parse } from "../helpers.ts";
import { fail, ok, okJson } from "../../output.ts";
import { readStdinText } from "../../stdin.ts";
import { assertDestinationOutsideGatedVault } from "../../../core/migration-gate.ts";

// Assembled from the same per-op flag tables `o2b brain secret --help`
// renders (help-text.ts), so the two surfaces cannot drift apart.
const USAGE = SECRET_VERB_USAGE;

/** Success notes, hoisted: stdout is contract, not prose. */
const UNLOCKED_NOTE =
  "keyfile unlocked for this process; the passphrase is held in memory only and never written";
const LOCKED_NOTE = "keyfile locked; this process's unlocked-key holder is cleared";
const UNWRAPPED_NOTE =
  "keyfile unwrapped; the raw key is on disk again and the passphrase wrap is gone";
const UNWRAPPED_WARNING =
  "warning: the keyfile holds raw key material again and the passphrase no longer protects " +
  `it - re-run "o2b brain secret unlock" to wrap it when the raw key is no longer needed\n`;
/**
 * The custody nudge (PR #244 review L7): from the first unlock on, the
 * passphrase is the only key to every stored value and a lost one is
 * unrecoverable, and the one act that keeps a restorable copy -
 * `export` - must run while the operator still holds the values. Printed
 * on EVERY successful unlock, so an operator re-unlocking meets it again
 * before the wrap becomes the thing they rely on.
 */
const UNLOCK_NUDGE =
  "note: a lost passphrase is unrecoverable - the stored values stay unreadable forever " +
  `without it. To keep a restorable backup, run "o2b brain secret export --out FILE" with a ` +
  "passphrase you will not lose, before relying on the wrap.\n";

/**
 * Text of the store as the owner reads it before confirming: a character
 * that moves the cursor, turns the direction or shows nothing is written out.
 */
const shown = (text: string): string =>
  text.replace(
    /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\p{Default_Ignorable_Code_Point}]/gu,
    (character) => `\\u{${character.codePointAt(0)!.toString(16)}}`,
  );

/** A stored value as text. A store that was edited elsewhere can hold any value, and none. */
const storedText = (value: unknown): string =>
  shown(typeof value === "string" ? value : `(no text) ${JSON.stringify(value)}`);

const allowText = (allow: ReadonlyArray<string>): string => {
  if (!Array.isArray(allow)) return storedText(allow);
  return allow.length === 0 ? "(exec denied)" : allow.map(storedText).join(", ");
};

/** What a stored secret may start, in one line. */
const startsText = (
  secret: Pick<ReturnType<CustodyDoor["listSecretsHere"]>[number], "name" | "env_var" | "allow">,
): string =>
  `${shown(secret.name)}  env: ${storedText(secret.env_var)}  allow: ${allowText(secret.allow)}`;

/** The declared egress site of the bundle export (src/core/egress/registry.ts). */
const BUNDLE_EGRESS_SITE = "brain-secret-bundle-export" as const;

/**
 * Ingest the passphrase the way `set` ingests a value: `--passphrase-from-env`
 * or stdin, never argv. The passphrase must never land in shell history or a
 * process list - it protects every stored value after the first unlock. Both
 * routes enforce ONE blankness rule - a value that is empty after trim is not
 * a passphrase - so `SECRET_PASS="   "` cannot wrap the keyfile the way an
 * unset-variable accident through the stdin route cannot.
 */
async function ingestPassphrase(
  op: string,
  flags: Record<string, string | boolean | string[] | undefined>,
): Promise<{ passphrase: string } | { exitCode: number }> {
  const fromEnv = flags["passphrase-from-env"] as string | undefined;
  if (fromEnv !== undefined) {
    const value = process.env[fromEnv];
    if (value === undefined || value.trim().length === 0) {
      process.stderr.write(
        `brain secret ${op}: env var ${fromEnv} is unset, empty, or blank; set it to a passphrase, or pipe the passphrase via stdin\n`,
      );
      return { exitCode: 2 };
    }
    return { passphrase: value };
  }
  const passphrase = (await readStdinText()).replace(/\r?\n$/, "");
  if (passphrase.trim().length === 0) {
    process.stderr.write(
      `brain secret ${op}: pipe the passphrase via stdin or pass --passphrase-from-env SRC\n`,
    );
    return { exitCode: 2 };
  }
  return { passphrase };
}

/**
 * Unlock a wrapped store ahead of a key-bearing operation, so one
 * command invocation can carry the passphrase AND its work. No-op when
 * the store is not wrapped, this process already holds the key, or the
 * well-known environment variable is set - in the last case the first
 * key operation consumes the variable itself, and an ingestion here
 * would read an empty source and refuse a store that is about to unlock.
 * `stdinFree` is false where the verb's own work occupies stdin (`set`
 * reads the VALUE from it): without a route the caller proceeds and the
 * store's named locked refusal, whose remedy text names every route, is
 * what the operator sees.
 */
async function ensureStoreUnlocked(
  door: CustodyDoor,
  vault: string,
  op: string,
  flags: Record<string, string | boolean | string[] | undefined>,
  stdinFree: boolean,
  ctx: { agent: string; now: Date },
): Promise<number | null> {
  if (!door.storeLockedForThisProcess(vault, restrictToOwner)) return null;
  if (process.env[door.SECRET_STORE_PASSPHRASE_ENV] !== undefined) return null;
  if (flags["passphrase-from-env"] === undefined && !stdinFree) return null;
  const ingested = await ingestPassphrase(op, flags);
  if ("exitCode" in ingested) return ingested.exitCode;
  door.unlockSecretKeyfile(vault, ingested.passphrase, ctx, restrictToOwner);
  return null;
}

/**
 * The store unlock a wrapped store needs from export/import: the SAME
 * passphrase the verb already ingested for the bundle, unless the
 * environment variable is set, in which case the key operation unlocks
 * from there and the ingested passphrase stays the bundle's alone.
 * Passphrase-protected store and bundle are one secret per invocation
 * here; an operator who keeps them apart sets the environment variable
 * to the keyfile passphrase.
 */
async function unlockStoreForBundleOp(
  door: CustodyDoor,
  vault: string,
  passphrase: string,
  ctx: { agent: string; now: Date },
): Promise<void> {
  if (!door.storeLockedForThisProcess(vault, restrictToOwner)) return;
  if (process.env[door.SECRET_STORE_PASSPHRASE_ENV] !== undefined) return;
  door.unlockSecretKeyfile(vault, passphrase, ctx, restrictToOwner);
}

export async function cmdBrainSecret(argv: string[]): Promise<number> {
  // `run <name> -- cmd...`: everything after `--` belongs to the
  // subprocess verbatim and must not be flag-parsed.
  const dashDash = argv.indexOf("--");
  const ownArgs = dashDash >= 0 ? argv.slice(0, dashDash) : argv;
  const commandArgs = dashDash >= 0 ? argv.slice(dashDash + 1) : [];

  const { flags, positional } = parse(ownArgs, {
    vault: { type: "string" },
    "env-var": { type: "string" },
    allow: { type: "string-array" },
    "from-env": { type: "string" },
    "passphrase-from-env": { type: "string" },
    out: { type: "string" },
    replace: { type: "boolean" },
    "as-owner": { type: "boolean" },
    agent: { type: "string" },
    json: { type: "boolean" },
  });
  const op = positional[0];
  const asJson = flags["json"] === true;
  if (
    op !== "set" &&
    op !== "list" &&
    op !== "confirm" &&
    op !== "rm" &&
    op !== "run" &&
    op !== "lock" &&
    op !== "unlock" &&
    op !== "unwrap" &&
    op !== "export" &&
    op !== "import"
  ) {
    process.stderr.write(`${USAGE}\n`);
    return 2;
  }
  // An op that never documents a flag refuses it by name instead of
  // silently swallowing it while its effect never happens: the parse
  // table is op-independent, so without this check `lock
  // --passphrase-from-env SRC` would exit 0 having read nothing.
  for (const flag of Object.keys(flags)) {
    if (!secretOpAccepts(op, flag)) {
      process.stderr.write(`brain secret ${op}: unknown flag --${flag}\n${USAGE}\n`);
      return 2;
    }
  }
  const name = positional[1];
  const needsName =
    op === "set" || op === "confirm" || op === "rm" || op === "run" || op === "import";
  if (needsName && !name) {
    const what = op === "import" ? "a bundle file path is required" : "a secret name is required";
    process.stderr.write(`brain secret ${op}: ${what}\n${USAGE}\n`);
    return 2;
  }

  const { config, vault } = brainVerbContext(flags);
  const agent = (flags["agent"] as string | undefined)?.trim() || resolveAgentName(config);
  const now = new Date();
  // The demand point: the door is loaded here, after the usage checks every
  // operation shares (operation, flags, name); the checks of a single
  // operation run inside its branch, with the door loaded.
  const door: CustodyDoor = await import("../../../core/brain/secrets/index.ts");

  try {
    switch (op) {
      case "set": {
        const fromEnv = flags["from-env"] as string | undefined;
        let value: string;
        if (fromEnv !== undefined) {
          const fromEnvValue = process.env[fromEnv];
          if (fromEnvValue === undefined || fromEnvValue.length === 0) {
            process.stderr.write(
              `brain secret set: env var ${fromEnv} is unset or empty; set it to a value, or pipe the value via stdin\n`,
            );
            return 2;
          }
          value = fromEnvValue;
        } else {
          value = (await readStdinText()).replace(/\r?\n$/, "");
          if (value.trim().length === 0) {
            process.stderr.write(
              `brain secret set: pipe the value via stdin or pass --from-env SRC\n`,
            );
            return 2;
          }
        }
        // A wrapped store unlocks first; the value occupies stdin here,
        // so the passphrase must come from --passphrase-from-env or the
        // well-known environment variable (see ensureStoreUnlocked).
        const unlocked = await ensureStoreUnlocked(
          door,
          vault,
          "set",
          flags,
          fromEnv !== undefined,
          {
            agent,
            now,
          },
        );
        if (unlocked !== null) return unlocked;
        const metadata = door.setSecret(
          vault,
          {
            name: name!,
            value,
            ...(typeof flags["env-var"] === "string" ? { envVar: flags["env-var"] as string } : {}),
            allow: (flags["allow"] as string[] | undefined) ?? [],
            agent,
            now,
          },
          restrictToOwner,
        );
        // Stored, but say so if a Syncthing folder will carry the keyfile
        // to its peers: the directory's .gitignore does not reach
        // Syncthing, and the operator's .stignore is theirs to edit.
        const exposure = door.secretsSyncExposure(vault, restrictToOwner);
        if (exposure !== null) {
          process.stderr.write(`warning: ${door.formatSecretsSyncExposure(exposure)}\n`);
        }
        const blocked = door.confirmationBlocked(vault);
        if (blocked !== null) {
          process.stderr.write(
            `warning: secret set: no command can be started with ${metadata.name}: ${blocked}\n`,
          );
        }
        if (asJson) okJson({ ...metadata });
        else ok(`secret stored: ${metadata.name} (env: ${metadata.env_var})`);
        return 0;
      }
      case "list": {
        const secrets = door.listSecretsHere(vault, restrictToOwner);
        if (asJson) okJson({ secrets });
        else {
          ok(`secrets: ${secrets.length}`);
          for (const s of secrets) {
            ok(`  ${startsText(s)}  confirmed here: ${s.confirmed ? "yes" : "no"}`);
          }
        }
        return 0;
      }
      case "confirm": {
        const secret = door.confirmSecret(vault, name!, { agent, now }, restrictToOwner);
        // As the matcher reads a pattern, without the blanks around it.
        if (secret.allow.some((pattern) => pattern.trim() === "*")) {
          process.stderr.write(
            `warning: secret confirm: "${secret.name}" carries the open exec allowlist "*" - ` +
              "every command is allowed.\n",
          );
        }
        if (asJson) okJson({ ...secret, confirmed: true });
        else ok(`secret confirmed on this machine: ${startsText(secret)}`);
        return 0;
      }
      case "rm": {
        const unlocked = await ensureStoreUnlocked(door, vault, "rm", flags, true, { agent, now });
        if (unlocked !== null) return unlocked;
        const removed = door.removeSecret(vault, name!, { agent, now }, restrictToOwner);
        if (!removed) return fail(`secret rm: unknown secret "${name}"`);
        if (asJson) okJson({ removed: name });
        else ok(`secret removed: ${name}`);
        return 0;
      }
      case "unlock": {
        const ingested = await ingestPassphrase("unlock", flags);
        if ("exitCode" in ingested) return ingested.exitCode;
        // Wrap-on-first-unlock: on a store whose keyfile is still raw,
        // THIS is the opt-in. From then on the passphrase is the only key
        // to every stored value, and losing it loses them.
        door.unlockSecretKeyfile(vault, ingested.passphrase, { agent, now }, restrictToOwner);
        // Say what a synced folder now carries: the envelope travels to
        // every peer, where the passphrase is the protection left.
        const exposure = door.secretsSyncExposure(vault, restrictToOwner);
        if (exposure !== null) {
          process.stderr.write(`warning: ${door.formatWrappedKeyfileExposure(exposure)}\n`);
        }
        // The custody nudge rides every successful unlock, before the
        // success note: the wrap has just begun or been re-entered, and
        // this is the moment a restorable backup is still one command away.
        process.stderr.write(UNLOCK_NUDGE);
        if (asJson) okJson({ unlocked: true });
        else ok(UNLOCKED_NOTE);
        return 0;
      }
      case "unwrap": {
        const ingested = await ingestPassphrase("unwrap", flags);
        if ("exitCode" in ingested) return ingested.exitCode;
        // The way back from a wrapped store: the passphrase is verified
        // against the envelope first, then the raw key is written over it
        // (fsync'd atomic rename, 0600). A store that was never wrapped
        // refuses by name.
        door.unwrapSecretKeyfile(vault, ingested.passphrase, { agent, now }, restrictToOwner);
        // The raw key material is back on disk - say so before the
        // success note, so the state change is what the operator reads.
        process.stderr.write(UNWRAPPED_WARNING);
        if (asJson) okJson({ unwrapped: true });
        else ok(UNWRAPPED_NOTE);
        return 0;
      }
      case "lock": {
        door.lockSecretKeyfile(vault, { agent, now }, restrictToOwner);
        if (asJson) okJson({ locked: true });
        else ok(LOCKED_NOTE);
        return 0;
      }
      case "export": {
        const out = flags["out"] as string | undefined;
        if (out === undefined || out.length === 0) {
          process.stderr.write(`brain secret export: --out FILE is required\n${USAGE}\n`);
          return 2;
        }
        // A destination the caller names is no way past a migration gate.
        assertDestinationOutsideGatedVault(out);
        await assertDestinationOutsideView(out);
        const ingested = await ingestPassphrase("export", flags);
        if ("exitCode" in ingested) return ingested.exitCode;
        // Exporting needs the plaintext values, so a wrapped store
        // unlocks first - with the same passphrase the bundle is sealed
        // under, unless the environment variable carries the keyfile's.
        await unlockStoreForBundleOp(door, vault, ingested.passphrase, { agent, now });
        const bundle = door.exportSecretBundle(
          vault,
          ingested.passphrase,
          { agent, now },
          restrictToOwner,
        );
        // The destination is operator-named and leaves the machine, so the
        // shared egress guard runs before any byte is written - over the
        // bundle's metadata inventory (see bundleEgressScanTree for what is
        // deliberately out of the tree). A redacted allow pattern merges;
        // a rewritten entry identifier refuses.
        const verdict = redactForEgress(BUNDLE_EGRESS_SITE, door.bundleEgressScanTree(bundle), {
          // An import finds each entry by the name it was sealed under.
          declared: "not-applied",
        });
        if (verdict.outcome !== "released") {
          return fail(`secret export: ${verdict.detail}`);
        }
        // A redaction that edited an allow pattern changes the metadata
        // the values are authenticated against, so the merged bundle is
        // re-sealed under the metadata that actually ships.
        const payload = verdict.redacted
          ? door.resealBundleMetadata(
              door.bundleFromEgressScan(bundle, verdict.payload),
              ingested.passphrase,
              bundle,
            )
          : bundle;
        atomicWriteFileSync(out, `${JSON.stringify(payload, null, 2)}\n`);
        if (verdict.redacted) process.stderr.write(EGRESS_REDACTION_NOTICE);
        if (asJson) okJson({ out, exported: Object.keys(bundle.entries).length });
        else ok(`secret bundle exported: ${Object.keys(bundle.entries).length} entries -> ${out}`);
        return 0;
      }
      case "import": {
        const ingested = await ingestPassphrase("import", flags);
        if ("exitCode" in ingested) return ingested.exitCode;
        // Importing writes into the target store's ciphertext, so a
        // wrapped target unlocks first - with the same passphrase the
        // bundle opens under, unless the environment variable carries the
        // keyfile's.
        await unlockStoreForBundleOp(door, vault, ingested.passphrase, { agent, now });
        let bundle: unknown;
        try {
          bundle = JSON.parse(readFileSync(name!, "utf8"));
        } catch (err) {
          return fail(
            `secret import: the bundle file is unreadable or not JSON: ${name!}: ` +
              `${err instanceof Error ? err.message : String(err)}`,
          );
        }
        const result = door.importSecretBundle(
          vault,
          bundle,
          {
            passphrase: ingested.passphrase,
            replace: flags["replace"] === true,
            // The passphrase says nothing about who calls.
            confirm: isOwnersCall(flags["as-owner"] === true, argv),
            agent,
            now,
          },
          restrictToOwner,
        );
        // The wildcard-allowlist warning (PR #244 review L2): an entry
        // carried with the open exec allowlist `*` lets `secret run`
        // execute ANY command. The bundle's AAD already proved the list
        // is exactly what was exported - what it cannot say is whether
        // exporting it was wise - so the import names every entry it
        // restored whose allowlist is the open one. A non-wildcard
        // bundle prints nothing and imports byte-identically.
        const restored = door
          .listSecretsHere(vault, restrictToOwner)
          .filter((s) => result.imported.includes(s.name));
        const openAllowed = restored
          .filter((s) => s.allow.includes("*"))
          .map((s) => s.name)
          .toSorted();
        if (openAllowed.length > 0) {
          process.stderr.write(
            `warning: secret import: ${openAllowed.map((n) => JSON.stringify(n)).join(", ")} ` +
              'carries the open exec allowlist "*" - every command is allowed. Narrow it ' +
              `("brain secret rm" + "brain secret set") if that is not intended.\n`,
          );
        }
        // What the store says of each entry now, not what the call meant to do.
        const confirmed = restored.filter((s) => s.confirmed);
        const unconfirmed = restored.filter((s) => !s.confirmed);
        const entries = (of: typeof restored) =>
          of.map(({ name: entry, env_var, allow }) => ({ name: entry, env_var, allow }));
        const complete = result.refused.length === 0;
        if (asJson) {
          okJson({
            ok: complete,
            imported: result.imported,
            replaced: result.replaced,
            confirmed: entries(confirmed),
            unconfirmed: entries(unconfirmed),
            refused: result.refused.map((refusal) => refusal.secret),
          });
        } else {
          ok(
            `secret bundle imported: ${result.imported.length} entries ` +
              `(${result.replaced.length} replaced)`,
          );
          for (const s of confirmed) ok(`  confirmed on this machine: ${startsText(s)}`);
          for (const s of unconfirmed) ok(`  not confirmed on this machine: ${startsText(s)}`);
        }
        if (unconfirmed.length === 0 && complete) return 0;
        const vaultFlag = await vaultFlagFor(vault, config);
        if (unconfirmed.length > 0) {
          process.stderr.write(
            `note: secret import: an entry that is not confirmed starts no command here; ` +
              `${door.confirmationBlocked(vault) ?? door.confirmCall("<name>", vaultFlag)}\n`,
          );
        }
        for (const refusal of result.refused) {
          process.stderr.write(
            `error: secret import: not stored, the bundle still holds it: ` +
              `${refusal.messageFor(vaultFlag)}\n`,
          );
        }
        return complete ? 0 : 1;
      }
      case "run": {
        if (commandArgs.length === 0) {
          process.stderr.write(`brain secret run: a command is required after --\n${USAGE}\n`);
          return 2;
        }
        // A secret that is not confirmed here, or names a steering variable, is
        // refused before a passphrase is asked for and before the key is read.
        const run = { agent, now, protectToOwner: restrictToOwner };
        door.requireStartableSecret(vault, name!, commandArgs, run);
        // A wrapped store unlocks first. The subprocess inherits this
        // process's stdin, so an operator piping the passphrase should
        // know the child sees the drained pipe; --passphrase-from-env is
        // the route that leaves stdin alone.
        const unlocked = await ensureStoreUnlocked(door, vault, "run", flags, true, { agent, now });
        if (unlocked !== null) return unlocked;
        // The host invocation is bound per request: it captures the
        // caller's folder now and runs the vector the door matched.
        const { bindSecretInvocation } = await import("../../../core/runtime/secret-invocation.ts");
        const result = await door.runWithSecret(vault, name!, commandArgs, {
          ...run,
          invoke: bindSecretInvocation(),
        });
        if (asJson) {
          okJson({ exit_code: result.exitCode, stdout: result.stdout, stderr: result.stderr });
        } else {
          if (result.stdout.length > 0) process.stdout.write(result.stdout);
          if (result.stderr.length > 0) process.stderr.write(result.stderr);
        }
        return result.exitCode;
      }
    }
    return 2;
  } catch (exc) {
    if (exc instanceof door.SecretExecDeniedError) {
      process.stderr.write(`brain secret: ${exc.message}\n`);
      return 2;
    }
    if (exc instanceof door.SecretRefusedError) {
      const message = exc.messageFor(await vaultFlagFor(vault, config));
      if (asJson) okJson({ ok: false, message });
      else process.stderr.write(`brain secret: ${message}\n`);
      return 2;
    }
    const message = `secret ${op} failed: ${(exc as Error).message ?? exc}`;
    if (asJson) {
      okJson({ ok: false, message });
      return 1;
    }
    return fail(message);
  }
}
