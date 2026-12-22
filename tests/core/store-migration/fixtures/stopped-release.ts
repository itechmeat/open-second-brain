/**
 * Machines on which a released version of Open Second Brain began its store
 * migration and was stopped (`tests/fixtures/stopped-migrations/<version>.txt`,
 * built once by `scripts/stopped-migration-fixture.ts`): the vault that
 * release migrated, the names of the stops, and the unpacking of one stop
 * into a folder of the test.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import { STORE_ROOT_ENV } from "../../../../src/core/store/constants.ts";
import { parseArchive } from "../../../helpers/tree-archive.ts";

export const STOPPED_DEVICE = "dev-a";

/** The stop inside the import: records of a batch written, their journal rows not. */
export const BEFORE_ITS_JOURNAL_ROW = "importing";

/**
 * The stops on the way back from a finished migration: the first record
 * written back into the restored tree, the switch of the machine cleared,
 * and the legacy tree in the archive before its last import.
 */
export const STOPS_BACK = [
  "rollback-writing-back",
  "rollback-switch-cleared",
  "removal-archived",
] as const;

/** Log events the machine wrote after its switch, before the rollback. */
export const AFTER_THE_SWITCH_EVENTS = Object.freeze(
  ["third", "fourth"].map((text, at) =>
    Object.freeze({
      timestamp: `2026-11-02T1${at}:00:00Z`,
      event_type: "note",
      body: { text },
    }),
  ),
);

/** Stands for the folder everything lay in. */
export const ROOT_PLACEHOLDER = "@ROOT@";
/** Ends the name of a file kept as base64. */
export const BASE64_SUFFIX = ".base64";
/** Above the largest process id of every supported system. */
export const ABSENT_PID = 999_999_999;

const REPO_ROOT = join(import.meta.dir, "..", "..", "..", "..");

export function stoppedMigrationsFile(version: string): string {
  return join(REPO_ROOT, "tests", "fixtures", "stopped-migrations", `${version}.txt`);
}

/** The environment of the machine below `root`. */
export function stoppedEnvironment(root: string): Record<string, string> {
  return {
    [STORE_ROOT_ENV]: join(root, "store"),
    O2B_DEVICE_ID: STOPPED_DEVICE,
    HOME: join(root, "home"),
    XDG_STATE_HOME: join(root, "state"),
    XDG_CONFIG_HOME: join(root, "config"),
    XDG_DATA_HOME: join(root, "data"),
    LOCALAPPDATA: join(root, "state"),
    APPDATA: join(root, "data"),
    OPEN_SECOND_BRAIN_CONFIG: join(root, "config.yaml"),
  };
}

const logRow = (ts: string, text: string): string =>
  `${JSON.stringify({ ts, kind: "note", payload: { text }, prev: null, h: "0".repeat(64) })}\n`;

/** The legacy files the release migrated, by path. Synthetic. */
export const STOPPED_VAULT_FILES: Readonly<Record<string, string>> = Object.freeze({
  "Brain/_brain.yaml": "schema_version: 1\nprimary_agent: agent-a\n",
  "Brain/inbox/2026-11-01-tabs.md":
    "---\nid: sig-tabs\ntopic: tabs\nprinciple: Use tabs\nagent: agent-a\n---\nRaw.\n",
  "Brain/preferences/pref-open.md":
    "---\nid: pref-open\nprinciple: Open rule\nstatus: active\n---\nBody.\n",
  "Brain/preferences/pref-secret.md":
    "---\nid: pref-secret\nprinciple: Private rule\nvisibility: private\n---\nBody.\n",
  "Brain/log/2026-11-01.dev-a.jsonl":
    logRow("2026-11-01T10:00:00Z", "first") + logRow("2026-11-01T11:00:00Z", "second"),
  "Brain/procedures/deploy.md": "---\nid: proc-deploy\n---\nSteps.\n",
  ".open-second-brain/secrets/keyfile": "synthetic-key-bytes",
});

/** The items of {@link STOPPED_VAULT_FILES} that become records. */
export const STOPPED_VAULT_ITEMS: ReadonlyArray<string> = Object.freeze([
  "Brain/inbox/2026-11-01-tabs.md",
  "Brain/log/2026-11-01.dev-a.jsonl#1",
  "Brain/log/2026-11-01.dev-a.jsonl#2",
  "Brain/preferences/pref-open.md",
  "Brain/preferences/pref-secret.md",
  "Brain/procedures/deploy.md",
]);

function write(path: string, bytes: string | Buffer): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, bytes, { mode: 0o600 });
}

/** Write the vault and the configuration of the machine below `root`; returns the vault. */
export function plantVault(root: string): string {
  const vault = join(root, "vault");
  for (const [rel, text] of Object.entries(STOPPED_VAULT_FILES)) {
    write(join(vault, ...rel.split("/")), text);
  }
  write(join(root, "config.yaml"), `vault: ${vault}\n`);
  return vault;
}

/** `text` with the placeholder read as `root`, in the spelling the file's form needs. */
function placed(rel: string, text: string, root: string): string {
  if (!/\.jsonl?$/.test(rel)) return text.replaceAll(ROOT_PLACEHOLDER, root);
  // Inside JSON a path is escaped, and its separators are this system's.
  return text.replace(/@ROOT@([^"\\]*)/g, (_all, below: string) =>
    JSON.stringify(join(root, ...below.split("/"))).slice(1, -1),
  );
}

/** The stops the fixture of `version` holds. */
export function stopsOf(version: string): string[] {
  const archive = parseArchive(readFileSync(stoppedMigrationsFile(version), "utf8"));
  return [...new Set([...archive.files.keys()].map((path) => path.split("/")[0]!))];
}

/** Unpack one stop below `root`; returns the vault. */
export function unpackStop(version: string, stop: string, root: string): string {
  const archive = parseArchive(readFileSync(stoppedMigrationsFile(version), "utf8"));
  for (const [path, bytes] of archive.files) {
    if (!path.startsWith(`${stop}/`)) continue;
    const rel = path.slice(stop.length + 1);
    if (rel.endsWith(BASE64_SUFFIX)) {
      const target = join(root, ...rel.slice(0, -BASE64_SUFFIX.length).split("/"));
      write(target, Buffer.from(bytes.toString("utf8"), "base64"));
    } else {
      write(join(root, ...rel.split("/")), placed(rel, bytes.toString("utf8"), root));
    }
  }
  return join(root, "vault");
}
