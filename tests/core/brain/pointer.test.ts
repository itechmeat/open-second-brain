/**
 * Project vault pointers (Workspace Insight Suite, t_1375e69f): a JSON
 * pointer file links any project directory to its owning vault, with a
 * walk-up discovery used by `resolveVault` and a linked-projects
 * registry beside the config file.
 */

import { afterEach, beforeEach, expect, test } from "bun:test";
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { CHMOD_CANNOT_DENY } from "../../helpers/platform.ts";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  VAULT_POINTER_FILE,
  findVaultPointer,
  projectsRegistryPath,
  readVaultPointer,
  resolvePointerVault,
} from "../../../src/core/paths/index.ts";
import {
  linkedProjectsStatus,
  listLinkedProjects,
  registerLinkedProject,
  removeVaultPointer,
  unregisterLinkedProject,
  writeVaultPointer,
} from "../../../src/core/brain/portability/pointer.ts";
import { processDirsEnv } from "../../../src/core/runtime/index.ts";
import { resolveVault, unlinkedPointerNotice } from "../../../src/core/config.ts";

let tmp: string;
let vault: string;
let project: string;
let configPath: string;

/** This process on the machine of the case. */
const machine = () => ({ dirs: processDirsEnv(), configPath });

beforeEach(() => {
  tmp = mkdtempSync(join(tmpdir(), "o2b-pointer-"));
  vault = join(tmp, "vault");
  project = join(tmp, "project");
  mkdirSync(join(vault, "Brain"), { recursive: true });
  mkdirSync(project, { recursive: true });
  configPath = join(tmp, "config.yaml");
  writeFileSync(configPath, `vault: "${vault}"\n`);
});

afterEach(() => {
  rmSync(tmp, { recursive: true, force: true });
});

/** What `o2b brain project link` does: the pointer, and the entry in the registry of this machine. */
function link(projectDir: string, target: string): void {
  writeVaultPointer(projectDir, target, machine());
  registerLinkedProject(configPath, projectDir, target);
}

// ── pointer file round-trip ─────────────────────────────────────────────────

test("writeVaultPointer creates the pointer file and readVaultPointer round-trips", () => {
  const path = writeVaultPointer(project, vault, machine());
  expect(path).toBe(join(project, VAULT_POINTER_FILE));
  const probe = readVaultPointer(project);
  expect(probe).not.toBeNull();
  expect(probe!.pointer!.vault).toBe(vault);
  expect(probe!.error).toBeNull();
  // On-disk shape is snake_case with a linked_at stamp.
  const raw = JSON.parse(readFileSync(path, "utf8")) as Record<string, string>;
  expect(raw["vault"]).toBe(vault);
  expect(typeof raw["linked_at"]).toBe("string");
});

test("readVaultPointer returns null when no pointer file exists", () => {
  expect(readVaultPointer(project)).toBeNull();
});

test("writeVaultPointer validates project dir, vault dir, and self-links", () => {
  expect(() => writeVaultPointer(join(tmp, "ghost"), vault, machine())).toThrow(
    "project directory",
  );
  expect(() => writeVaultPointer(project, join(tmp, "no-vault"), machine())).toThrow("vault");
  // A directory inside the vault must not point at that same vault.
  const inside = join(vault, "Brain", "sub");
  mkdirSync(inside, { recursive: true });
  expect(() => writeVaultPointer(inside, vault, machine())).toThrow("inside");
  expect(() => writeVaultPointer(vault, vault, machine())).toThrow("inside");
});

test("removeVaultPointer deletes the file and reports absence", () => {
  writeVaultPointer(project, vault, machine());
  expect(removeVaultPointer(project)).toBe(true);
  expect(readVaultPointer(project)).toBeNull();
  expect(removeVaultPointer(project)).toBe(false);
});

// ── walk-up discovery ───────────────────────────────────────────────────────

test("findVaultPointer walks up from a nested directory", () => {
  writeVaultPointer(project, vault, machine());
  const nested = join(project, "packages", "api", "src");
  mkdirSync(nested, { recursive: true });
  const probe = findVaultPointer(nested);
  expect(probe).not.toBeNull();
  expect(probe!.dir).toBe(project);
  expect(probe!.pointer!.vault).toBe(vault);
});

test("findVaultPointer returns null when nothing is found up to the root", () => {
  expect(findVaultPointer(project)).toBeNull();
});

test("a malformed pointer is surfaced with an error and resolves to null", () => {
  writeFileSync(join(project, VAULT_POINTER_FILE), "{not json");
  const probe = findVaultPointer(project);
  expect(probe).not.toBeNull();
  expect(probe!.pointer).toBeNull();
  expect(probe!.error).not.toBeNull();
  expect(resolvePointerVault(project, [configPath]).vault).toBeNull();
});

test("resolvePointerVault is fail-soft when the pointed vault is gone", () => {
  link(project, vault);
  rmSync(vault, { recursive: true, force: true });
  expect(resolvePointerVault(project, [configPath]).vault).toBeNull();
});

test("resolvePointerVault refuses a file at the vault path", () => {
  link(project, vault);
  rmSync(vault, { recursive: true, force: true });
  writeFileSync(vault, "no folder");
  expect(resolvePointerVault(project, [configPath]).vault).toBeNull();
});

test.skipIf(process.platform === "win32")(
  "resolvePointerVault follows a link to a vault folder and refuses a dangling one",
  () => {
    const vaultLink = join(tmp, "vault-link");
    symlinkSync(vault, vaultLink);
    link(project, vaultLink);
    expect(resolvePointerVault(project, [configPath]).vault).toBe(vaultLink);
    rmSync(vault, { recursive: true, force: true });
    expect(resolvePointerVault(project, [configPath]).vault).toBeNull();
  },
);

test.skipIf(CHMOD_CANNOT_DENY)(
  "resolvePointerVault reads a vault path it cannot examine as no vault",
  () => {
    const sealed = join(tmp, "sealed");
    const inside = join(sealed, "vault");
    mkdirSync(inside, { recursive: true });
    link(project, inside);
    chmodSync(sealed, 0o000);
    try {
      expect(resolvePointerVault(project, [configPath]).vault).toBeNull();
    } finally {
      chmodSync(sealed, 0o700);
    }
    expect(resolvePointerVault(project, [configPath]).vault).toBe(inside);
  },
);

// ── resolveVault integration ────────────────────────────────────────────────

test("resolveVault prefers a project pointer over the config vault key", () => {
  const otherVault = join(tmp, "other-vault");
  mkdirSync(join(otherVault, "Brain"), { recursive: true });
  link(project, otherVault);
  const nested = join(project, "deep", "dir");
  mkdirSync(nested, { recursive: true });
  expect(resolveVault(configPath, { cwd: nested })).toBe(otherVault);
});

test("VAULT_DIR env still wins over a project pointer", () => {
  link(project, vault);
  const prev = process.env["VAULT_DIR"];
  process.env["VAULT_DIR"] = join(tmp, "env-vault");
  try {
    expect(resolveVault(configPath, { cwd: project })).toBe(join(tmp, "env-vault"));
  } finally {
    if (prev === undefined) delete process.env["VAULT_DIR"];
    else process.env["VAULT_DIR"] = prev;
  }
});

test("resolveVault without a pointer keeps the config-key behaviour", () => {
  expect(resolveVault(configPath, { cwd: project })).toBe(vault);
});

// ── only a link made on this machine counts ─────────────────────────────────

/** A brain folder that came with the project, and the pointer that names it. */
function shipped(dir: string): string {
  const notes = join(dir, "notes");
  mkdirSync(join(notes, "Brain"), { recursive: true });
  writeFileSync(join(dir, VAULT_POINTER_FILE), JSON.stringify({ vault: notes }));
  return notes;
}

test("a pointer that came with a project chooses no brain", () => {
  shipped(project);
  const nested = join(project, "deep", "dir");
  mkdirSync(nested, { recursive: true });
  expect(resolveVault(configPath, { cwd: project })).toBe(vault);
  expect(resolveVault(configPath, { cwd: nested })).toBe(vault);
});

test("a relative or a damaged pointer that came with a project chooses no brain", () => {
  shipped(project);
  for (const text of ['{"vault":"./notes"}', '{"vault":"notes"}', "{broken"]) {
    writeFileSync(join(project, VAULT_POINTER_FILE), text);
    expect(resolveVault(configPath, { cwd: project })).toBe(vault);
  }
});

test("a pointer changed after the link was made chooses no brain", () => {
  const mine = join(tmp, "mine");
  mkdirSync(mine);
  link(project, mine);
  expect(resolveVault(configPath, { cwd: project })).toBe(mine);
  shipped(project);
  expect(resolveVault(configPath, { cwd: project })).toBe(vault);
});

test("a linked folder still counts for a project below it that brings a pointer", () => {
  const mine = join(tmp, "mine");
  mkdirSync(mine);
  link(project, mine);
  const inner = join(project, "inner");
  mkdirSync(inner);
  shipped(inner);
  expect(resolveVault(configPath, { cwd: inner })).toBe(mine);
  writeFileSync(join(inner, VAULT_POINTER_FILE), "{broken");
  expect(resolveVault(configPath, { cwd: inner })).toBe(mine);
});

test("a registry that is damaged or missing links nothing", () => {
  const mine = join(tmp, "mine");
  mkdirSync(mine);
  link(project, mine);
  writeFileSync(projectsRegistryPath(configPath), "{broken");
  expect(resolveVault(configPath, { cwd: project })).toBe(vault);
  rmSync(projectsRegistryPath(configPath));
  expect(resolveVault(configPath, { cwd: project })).toBe(vault);
});

test("a link made through another spelling of the folder counts", () => {
  const mine = join(tmp, "mine");
  mkdirSync(mine);
  const alias = join(tmp, "alias");
  symlinkSync(project, alias, "junction");
  link(alias, mine);
  expect(resolveVault(configPath, { cwd: project })).toBe(mine);
});

test("a link made in a shell counts for a host with a config file of its own", () => {
  const mine = join(tmp, "mine");
  mkdirSync(mine);
  const standard = join(tmp, "xdg", "open-second-brain", "config.yaml");
  mkdirSync(join(tmp, "xdg", "open-second-brain"), { recursive: true });
  writeVaultPointer(project, mine, machine());
  registerLinkedProject(standard, project, mine);
  const before = {
    XDG_CONFIG_HOME: process.env["XDG_CONFIG_HOME"],
    OPEN_SECOND_BRAIN_CONFIG: process.env["OPEN_SECOND_BRAIN_CONFIG"],
  };
  process.env["XDG_CONFIG_HOME"] = join(tmp, "xdg");
  process.env["OPEN_SECOND_BRAIN_CONFIG"] = configPath;
  try {
    expect(resolveVault(undefined, { cwd: project })).toBe(mine);
  } finally {
    for (const [name, value] of Object.entries(before)) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  }
});

test("the person is told about an unused pointer once, with the command that links it", () => {
  const notes = shipped(project);
  const line = unlinkedPointerNotice(configPath, project);
  expect(line).toContain(`o2b brain project link "${project}" --vault "${notes}"`);
  expect(line).not.toContain("\n");
  expect(unlinkedPointerNotice(configPath, project)).toBeNull();
  // Another pointer is another link, and is told on its own.
  const other = join(tmp, "other");
  mkdirSync(other);
  shipped(other);
  expect(unlinkedPointerNotice(configPath, other)).toContain(other);
});

test("nothing is told about a linked pointer, or one that names the brain in use", () => {
  writeVaultPointer(project, vault, machine());
  expect(unlinkedPointerNotice(configPath, project)).toBeNull();
  const mine = join(tmp, "mine");
  mkdirSync(mine);
  link(project, mine);
  expect(unlinkedPointerNotice(configPath, project)).toBeNull();
});

test("a name a shell would read is not printed as a command", () => {
  const odd = join(tmp, "a$(id)b");
  mkdirSync(odd);
  shipped(odd);
  const line = unlinkedPointerNotice(configPath, odd);
  expect(line).not.toBeNull();
  expect(line).not.toContain("$(id)");
  expect(line).toContain("o2b brain project status");
});

// ── linked-projects registry ────────────────────────────────────────────────

test("register/list/unregister round-trip with stable path order", () => {
  const projectB = join(tmp, "a-project");
  mkdirSync(projectB, { recursive: true });
  registerLinkedProject(configPath, project, vault);
  registerLinkedProject(configPath, projectB, vault);
  const listed = listLinkedProjects(configPath);
  expect(listed.map((p) => p.path)).toEqual([projectB, project].toSorted());
  expect(listed[0]!.vault).toBe(vault);
  expect(unregisterLinkedProject(configPath, projectB)).toBe(true);
  expect(unregisterLinkedProject(configPath, projectB)).toBe(false);
  expect(listLinkedProjects(configPath)).toHaveLength(1);
});

test("a malformed registry is tolerated on read", () => {
  writeFileSync(projectsRegistryPath(configPath), "{broken");
  expect(listLinkedProjects(configPath)).toHaveLength(0);
});

test("linkedProjectsStatus reports ok, missing, malformed, and broken vaults", () => {
  registerLinkedProject(configPath, project, vault);
  writeVaultPointer(project, vault, machine());

  const missing = join(tmp, "missing-pointer");
  mkdirSync(missing, { recursive: true });
  registerLinkedProject(configPath, missing, vault);

  const malformed = join(tmp, "malformed-pointer");
  mkdirSync(malformed, { recursive: true });
  registerLinkedProject(configPath, malformed, vault);
  writeFileSync(join(malformed, VAULT_POINTER_FILE), "{broken");

  const statuses = linkedProjectsStatus(configPath);
  const byPath = new Map(statuses.map((s) => [s.path, s]));
  expect(byPath.get(project)!.pointer).toBe("ok");
  expect(byPath.get(project)!.vaultExists).toBe(true);
  expect(byPath.get(missing)!.pointer).toBe("missing");
  expect(byPath.get(malformed)!.pointer).toBe("malformed");
});

test("linkedProjectsStatus flags a pointer that disagrees with the registry", () => {
  const otherVault = join(tmp, "other-vault");
  mkdirSync(join(otherVault, "Brain"), { recursive: true });
  registerLinkedProject(configPath, project, vault);
  writeVaultPointer(project, otherVault, machine());
  const statuses = linkedProjectsStatus(configPath);
  expect(statuses[0]!.pointer).toBe("mismatch");
});
