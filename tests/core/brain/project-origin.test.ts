/**
 * The origin of a project (change lighter-faster-context, design D14): what
 * keeps two repositories of one name apart. A project's name is the last part
 * of its remote, so `api` of one owner and `api` of another share a key; the
 * origin is a hash of the remote's address, or of the device and the folder
 * where there is no usable remote, and none where a link declares the
 * identity. A remote that names a repository at no certain address has no
 * origin at all, which is not the same as none.
 */

import { describe, expect, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import {
  type ProjectOrigin,
  projectOriginOf,
  projectPlaceOf,
} from "../../../src/core/brain/project-identity.ts";
import { VAULT_POINTER_FILE } from "../../../src/core/paths/index.ts";
import { linkProject, processLinks, recordLink } from "../../helpers/link-project.ts";
import { tempDirs } from "../../helpers/temp-dir.ts";

const mkTemp = tempDirs();
const HEX_64 = /^[0-9a-f]{64}$/;

/** A repository at `dir` whose `origin` is `url`; without one it has no remote. */
function repo(dir: string, url?: string): string {
  mkdirSync(join(dir, ".git", "worktrees"), { recursive: true });
  const remote = url === undefined ? "" : `[remote "origin"]\n\turl = "${url}"\n`;
  writeFileSync(
    join(dir, ".git", "config"),
    `[core]\n\tbare = false\n${remote.replaceAll("\\", "\\\\")}`,
  );
  return dir;
}

/** A linked worktree of the git directory `common` at `dir`. */
function worktree(common: string, dir: string, name: string): string {
  const gitdir = join(common, "worktrees", name);
  mkdirSync(gitdir, { recursive: true });
  writeFileSync(join(gitdir, "commondir"), "../..\n");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, ".git"), `gitdir: ${gitdir}\n`);
  return dir;
}

function originOf(dir: string, root: string, device = "dev-a", vault: string | null = null) {
  const homeDir = join(root, "home-not-here");
  const place = projectPlaceOf(dir, vault, { homeDir, tempRoots: [], configPaths: processLinks() });
  if (place === null) throw new Error(`no project at ${dir}`);
  return projectOriginOf(place, { device, homeDir });
}

/** The hash of an origin that has one. */
function hashOf(origin: ProjectOrigin): string {
  if (!origin.certain || origin.hash === null) throw new Error("no hash");
  return origin.hash;
}

/** The origin of a repository whose remote is `url`, each in a folder of its own. */
function originOfRemote(url: string): ProjectOrigin {
  const root = mkTemp("o2b-origin-remote-");
  return originOf(repo(join(root, "clone"), url), root);
}

describe("the origin of a remote", () => {
  test("one repository has one origin over every protocol, user and spelling of the host", () => {
    const forms = [
      "git@git.example:Org/Api.git",
      "git.example:Org/Api",
      "git@git.example:/Org/Api.git",
      "https://git.example/Org/Api.git",
      "https://git.example/Org/Api",
      "https://git.example/Org/Api/",
      "https://alice:s3cret@GIT.Example/Org/Api.git",
      "https://git.example:443/Org/Api.git",
      "http://git.example:80/Org/Api.git",
      "ssh://git@git.example/Org/Api.git",
      "ssh://git@git.example:22/Org/Api.git",
      "git+ssh://git@git.example:22/Org/Api.git",
      "git://git.example:9418/Org/Api.git",
      "https://git.example:/Org/Api.git",
    ];
    const hashes = forms.map((url) => hashOf(originOfRemote(url)));
    expect(hashes[0]).toMatch(HEX_64);
    expect(hashes.map((hash, i) => [forms[i], hash])).toEqual(
      forms.map((url) => [url, hashes[0]!]),
    );
  });

  test("another host, owner, port or case of the path is another origin", () => {
    const forms = [
      "https://git.example/org/api.git",
      "https://other.example/org/api.git",
      "https://git.example/two/api.git",
      "https://git.example/org/sub/api.git",
      "https://git.example/Org/api.git",
      "https://git.example/org/API.git",
      "https://git.example:8443/org/api.git",
      "ssh://git@git.example:2222/org/api.git",
      // The port of one protocol is no default of another.
      "https://git.example:22/org/api.git",
      "https://[2001:db8::1]/org/api.git",
      "https://[2001:db8::1]:8443/org/api.git",
      // In the short form what follows the colon is the path, never a port.
      "git@git.example:2222/org/api.git",
    ];
    const hashes = forms.map((url) => hashOf(originOfRemote(url)));
    expect(new Set(hashes).size).toBe(forms.length);
  });

  test("a remote that names a repository at no certain address is ambiguous", () => {
    const forms = [
      "https:///org/api.git",
      "https://alice@/org/api.git",
      "https://git.example:port/org/api.git",
      "https://git.example:99999/org/api.git",
      "ssh://git@git.example:org/api.git",
      "https://git.example/org/../api.git",
      "https://git.example/./api.git",
      "git@git.example:../api.git",
      "git@git.example:org\\..\\api.git",
      // A query can select the repository, and it can hold a credential.
      "https://git.example/org/api.git?repository=two",
      "https://git.example/org/api.git#two",
      "git@[git.example:2222]:org/api.git",
    ];
    for (const url of forms) {
      const root = mkTemp("o2b-origin-ambiguous-");
      const dir = repo(join(root, "clone"), url);
      const origin = originOf(dir, root);
      expect([url, origin.certain]).toEqual([url, false]);
      expect([url, "hash" in origin]).toEqual([url, false]);
    }
  });
});

describe("the origin of a project without a usable remote", () => {
  test("a linked and a named project have none, whatever their remote", () => {
    const root = mkTemp("o2b-origin-linked-");
    const vault = join(root, "vault");
    mkdirSync(vault, { recursive: true });
    const linked = repo(join(root, "linked"), "https://git.example/org/api.git");
    linkProject(linked, vault);
    const named = repo(join(root, "named"), "https://git.example:port/org/api.git");
    writeFileSync(join(named, VAULT_POINTER_FILE), JSON.stringify({ vault, project: "api" }));
    recordLink(named, vault);
    for (const dir of [linked, named]) {
      expect(originOf(dir, root, "dev-a", vault)).toEqual({ certain: true, hash: null });
    }
  });

  test("a repository without a remote has one per device and main folder, equal in its worktrees", () => {
    const root = mkTemp("o2b-origin-folder-");
    const main = repo(join(root, "one", "api"));
    const tree = worktree(join(main, ".git"), join(root, "trees", "api-two"), "two");
    const other = repo(join(root, "two", "api"));
    const hash = hashOf(originOf(main, root));
    expect(hash).toMatch(HEX_64);
    expect(hashOf(originOf(tree, root))).toBe(hash);
    mkdirSync(join(main, "src"));
    expect(hashOf(originOf(join(main, "src"), root))).toBe(hash);
    expect(hashOf(originOf(other, root))).not.toBe(hash);
    expect(hashOf(originOf(main, root, "dev-b"))).not.toBe(hash);
  });

  test("a remote on this machine's files is no usable one: the folder is the origin", () => {
    const root = mkTemp("o2b-origin-local-");
    const [one, two] = ["one", "two"].map((name) =>
      repo(join(root, name, "api"), "/srv/git/api.git"),
    );
    expect(hashOf(originOf(one!, root))).not.toBe(hashOf(originOf(two!, root)));
  });

  test("the worktrees of a bare repository share the origin of its remote and of its folder", () => {
    const root = mkTemp("o2b-origin-bare-");
    for (const [name, config] of [
      ["with.git", '[remote "origin"]\n\turl = https://git.example/org/api.git\n'],
      ["without.git", "[core]\n\tbare = true\n"],
    ] as const) {
      const bare = join(root, name);
      mkdirSync(bare, { recursive: true });
      writeFileSync(join(bare, "HEAD"), "ref: refs/heads/main\n");
      writeFileSync(join(bare, "config"), config);
      const [one, two] = ["one", "two"].map((tree) =>
        worktree(bare, join(root, "trees", `${name}-${tree}`), tree),
      );
      expect(hashOf(originOf(one!, root))).toBe(hashOf(originOf(two!, root)));
    }
  });

  test("a remote and a folder never share an origin, and none holds a readable address", () => {
    const root = mkTemp("o2b-origin-readable-");
    const remote = originOf(
      repo(join(root, "a"), "https://alice:s3cret@git.example/org/api"),
      root,
    );
    const folder = originOf(repo(join(root, "b")), root);
    const ambiguous = originOf(repo(join(root, "c"), "https://git.example:s3cret/org/api"), root);
    expect(hashOf(remote)).not.toBe(hashOf(folder));
    const text = JSON.stringify([remote, folder, ambiguous]);
    for (const word of ["git.example", "org", "api", "alice", "s3cret", root, "dev-a"]) {
      expect([word, text.includes(word)]).toEqual([word, false]);
    }
  });
});
