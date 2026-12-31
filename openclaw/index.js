import { createRequire } from "node:module";
var __create = Object.create;
var __getProtoOf = Object.getPrototypeOf;
var __defProp = Object.defineProperty;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
var __hasOwnProp = Object.prototype.hasOwnProperty;
function __accessProp(key) {
  return this[key];
}
var __toESMCache_node;
var __toESMCache_esm;
var __toESM = (mod, isNodeMode, target) => {
  var canCache = mod != null && typeof mod === "object";
  if (canCache) {
    var cache = isNodeMode ? __toESMCache_node ??= new WeakMap : __toESMCache_esm ??= new WeakMap;
    var cached = cache.get(mod);
    if (cached)
      return cached;
  }
  target = mod != null ? __create(__getProtoOf(mod)) : {};
  const to = isNodeMode || !mod || !mod.__esModule || !__hasOwnProp.call(mod, "default") ? __defProp(target, "default", { value: mod, enumerable: true }) : target;
  if (mod && typeof mod === "object" || typeof mod === "function") {
    for (let key of __getOwnPropNames(mod))
      if (!__hasOwnProp.call(to, key))
        __defProp(to, key, {
          get: __accessProp.bind(mod, key),
          enumerable: true
        });
  }
  if (canCache)
    cache.set(mod, to);
  return to;
};
var __toCommonJS = (from) => {
  var entry = (__moduleCache ??= new WeakMap).get(from), desc;
  if (entry)
    return entry;
  entry = __defProp({}, "__esModule", { value: true });
  if (from && typeof from === "object" || typeof from === "function") {
    for (var key of __getOwnPropNames(from))
      if (!__hasOwnProp.call(entry, key))
        __defProp(entry, key, {
          get: __accessProp.bind(from, key),
          enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable
        });
  }
  __moduleCache.set(from, entry);
  return entry;
};
var __moduleCache;
var __commonJS = (cb, mod) => () => (mod || cb((mod = { exports: {} }).exports, mod), mod.exports);
var __export = (target, all) => {
  for (var name in all)
    __defProp(target, name, {
      get: all[name],
      enumerable: true,
      configurable: true
    });
};
var __esm = (fn, res, err) => () => {
  if (fn)
    try {
      res = fn(fn = 0);
    } catch (e) {
      err = [e];
    }
  if (err)
    throw err[0];
  return res;
};
var __require = /* @__PURE__ */ createRequire(import.meta.url);

// src/core/runtime/connection-context.ts
import { AsyncLocalStorage } from "node:async_hooks";
import { isAbsolute, resolve } from "node:path";
function callerEnv() {
  const connection = storage.getStore();
  return connection === undefined ? process.env : connection.env;
}
function callerCwd() {
  const connection = storage.getStore();
  return connection === undefined ? realCwd() : connection.cwd;
}
function absoluteVaultRoot(vault) {
  return isAbsolute(vault) ? vault : resolve(realCwd(), vault);
}
function waitingForCommand(limitMs, fn) {
  return commandWaitBound === null ? fn(limitMs) : commandWaitBound.run(limitMs, fn);
}
function commandWaitCut(limitMs) {
  return commandWaitBound !== null && commandWaitBound.longest(limitMs) < limitMs;
}
var storage, realEnv, realCwd, commandWaitBound = null, SHARED_SESSION_ONLY_ENV;
var init_connection_context = __esm(() => {
  storage = new AsyncLocalStorage;
  realEnv = process.env;
  realCwd = process.cwd.bind(process);
  SHARED_SESSION_ONLY_ENV = Object.freeze([
    "OPEN_SECOND_BRAIN_SECRETS_PASSPHRASE",
    "OPEN_SECOND_BRAIN_SESSION_ID",
    "CLAUDE_CODE_SESSION_ID",
    "OPEN_SECOND_BRAIN_SESSION_ROLE",
    "OPEN_SECOND_BRAIN_LANE_ID",
    "OPEN_SECOND_BRAIN_WORK_ID",
    "VAULT_AGENT_NAME"
  ]);
});

// src/core/fs/fs-identity.ts
import {
  closeSync,
  constants,
  existsSync,
  fchownSync,
  fstatSync,
  lstatSync,
  mkdirSync,
  openSync,
  readdirSync,
  realpathSync,
  statSync
} from "node:fs";
import { basename, dirname, join, relative, sep } from "node:path";
function identityOfStats(stat) {
  return stat.ino === 0n ? null : { dev: stat.dev, ino: stat.ino };
}
function pathIdentity(path, options = {}) {
  try {
    const stat = options.follow === false ? lstatSync(path, { bigint: true, throwIfNoEntry: false }) : statSync(path, { bigint: true, throwIfNoEntry: false });
    return stat === undefined ? null : identityOfStats(stat);
  } catch {
    return null;
  }
}
function fdIdentity(fd) {
  try {
    return identityOfStats(fstatSync(fd, { bigint: true }));
  } catch {
    return null;
  }
}
function sameIdentity(a, b) {
  return a !== null && b !== null && a.dev === b.dev && a.ino === b.ino;
}
function sameDevIno(a, b) {
  return a.dev === b.dev && a.ino === b.ino;
}
function servedOwner(folder) {
  if (process.geteuid?.() !== 0)
    return null;
  try {
    const { uid, gid } = statSync(folder);
    return uid === 0 ? null : { uid, gid };
  } catch {
    return null;
  }
}
function giveNewFile(fd, path, folder) {
  if (servedOwner(folder) === null)
    return;
  try {
    const served = realpathSync(folder);
    const owner = servedOwner(served);
    if (owner === null || placeOfOpen(fd, path)?.startsWith(`${served}${sep}`) !== true)
      return;
    fchownSync(fd, owner.uid, owner.gid);
  } catch {}
}
function giveMovedFile(path, made, folder) {
  if (servedOwner(folder) === null)
    return;
  try {
    const flags = constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK;
    const fd = openSync(path, flags);
    try {
      if (sameIdentity(fdIdentity(fd), made))
        giveNewFile(fd, path, folder);
    } finally {
      closeSync(fd);
    }
  } catch {}
}
function placeOfOpen(fd, path) {
  const opened = fdIdentity(fd);
  let place = null;
  try {
    for (let left = process.geteuid?.() === 0 ? PLACE_ASKED : 1;left > 0; left -= 1) {
      const now = join(realpathSync(dirname(path)), basename(path));
      if (place !== null && now !== place)
        return null;
      if (!sameIdentity(opened, pathIdentity(now, { follow: false })))
        return null;
      place = now;
    }
  } catch {
    return null;
  }
  return place;
}
function openForOwner(path, flags, mode, folder) {
  const owner = servedOwner(folder);
  if (owner !== null) {
    try {
      const fd = openSync(path, flags | constants.O_CREAT | constants.O_EXCL, mode);
      giveNewFile(fd, path, folder);
      return fd;
    } catch (err) {
      if (err.code !== "EEXIST")
        throw err;
    }
  }
  return openSync(path, flags, mode);
}
function makeFolderForOwner(path, folder, mode) {
  const owner = servedOwner(folder);
  const since = owner === null ? 0 : statSync(dirname(path)).ctimeMs;
  mkdirSync(path, mode === undefined ? undefined : { mode });
  if (owner === null)
    return;
  try {
    const fd = openSync(path, constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW);
    try {
      const made = fstatSync(fd);
      const isYoung = made.birthtimeMs === 0 || made.birthtimeMs >= since;
      const isNew = made.uid === 0 && made.nlink <= 2 && isYoung;
      if (isNew && readdirSync(path).length === 0)
        giveNewFile(fd, path, folder);
    } finally {
      closeSync(fd);
    }
  } catch {}
}
function makeFoldersForOwner(folder, dir, mode) {
  if (process.geteuid?.() !== 0)
    return;
  let top = folder;
  while (!existsSync(top) && dirname(top) !== top)
    top = dirname(top);
  if (servedOwner(top) === null)
    return;
  let at = top;
  for (const part of relative(top, dir).split(sep)) {
    if (part === "..")
      return;
    at = join(at, part);
    try {
      makeFolderForOwner(at, top, mode);
    } catch (err) {
      if (err.code !== "EEXIST")
        throw err;
    }
  }
}
function ensureFolderForOwner(dir, mode) {
  makeFoldersForOwner(dir, dir, mode);
  mkdirSync(dir, mode === undefined ? { recursive: true } : { recursive: true, mode });
}
var PLACE_ASKED = 16;
var init_fs_identity = () => {};

// src/core/fs/fs-stamp.ts
import { randomUUID } from "node:crypto";
function stampOfStats(stat, readAtMs) {
  return {
    dev: stat.dev,
    ino: stat.ino,
    size: stat.size,
    mtimeNs: stat.mtimeNs,
    ctimeNs: stat.ctimeNs,
    readAtMs
  };
}
function statSettled(stat, readAtMs) {
  const latestNs = stat.mtimeNs > stat.ctimeNs ? stat.mtimeNs : stat.ctimeNs;
  return Number(latestNs / 1000000n) <= readAtMs - RACY_WINDOW_MS;
}
function stampVouches(stamp, now) {
  return sameDevIno(stamp, now) && stamp.size === now.size && stamp.mtimeNs === now.mtimeNs && stamp.ctimeNs === now.ctimeNs && statSettled(stamp, stamp.readAtMs);
}
function stampKey(stat, readAtMs) {
  const key = `${stat.dev}:${stat.ino}:${stat.size}:${stat.mtimeNs}:${stat.ctimeNs}`;
  if (statSettled(stat, readAtMs))
    return key;
  return `${key}:racy-${randomUUID()}`;
}
var RACY_WINDOW_MS = 2000;
var init_fs_stamp = __esm(() => {
  init_fs_identity();
});

// src/core/fs/ignore.ts
var init_ignore = () => {};

// src/core/fs/git-discovery.ts
var GIT_ENTRY = ".git", GIT_INFO_EXCLUDE_PATH, GIT_INFO_EXCLUDE_SOURCE, MAX_IGNORE_FILE_BYTES, ABSENT_FILE_CODES;
var init_git_discovery = __esm(() => {
  init_ignore();
  GIT_INFO_EXCLUDE_PATH = [GIT_ENTRY, "info", "exclude"];
  GIT_INFO_EXCLUDE_SOURCE = GIT_INFO_EXCLUDE_PATH.join("/");
  MAX_IGNORE_FILE_BYTES = 1024 * 1024;
  ABSENT_FILE_CODES = new Set(["ENOENT", "ENOTDIR"]);
});

// src/core/fs/unexaminable.ts
import { accessSync, constants as constants2, statSync as statSync2 } from "node:fs";
function lookAtDirectory(path) {
  let stat;
  try {
    stat = statSync2(path);
  } catch (err) {
    const code = err.code ?? "";
    if (ABSENT_CODES.has(code))
      return "absent";
    return { failed: err instanceof Error ? err : new Error(String(err)) };
  }
  if (!stat.isDirectory()) {
    return {
      failed: Object.assign(new Error(`ENOTDIR: not a directory, '${path}'`), { code: "ENOTDIR" })
    };
  }
  try {
    accessSync(path, constants2.R_OK | constants2.X_OK);
  } catch (err) {
    return { failed: err instanceof Error ? err : new Error(String(err)) };
  }
  return "present";
}
function unexaminablePath(vault, path, cause) {
  if (path === vault)
    return new VaultUnexaminableError(vault, cause);
  const code = cause.code;
  return new VaultUnexaminableError(vault, cause, `${path} in the vault ${vault} cannot be examined (${code ?? cause.message}); nothing is ` + "read from or written to the store or the vault until it can be read (make it and every " + "parent directory traversable, chmod u+rx)");
}
function isUnexaminableLook(err) {
  return err instanceof Error && UNEXAMINABLE_CODES.has(err.code ?? "");
}
function pathPresent(vault, path) {
  try {
    statSync2(path);
    return true;
  } catch (err) {
    const code = err.code ?? "";
    if (ABSENT_CODES.has(code) || code === "ENOTDIR")
      return false;
    throw unexaminablePath(vault, path, err instanceof Error ? err : new Error(String(err)));
  }
}
var VaultUnexaminableError, UNEXAMINABLE_CODES, ABSENT_CODES;
var init_unexaminable = __esm(() => {
  VaultUnexaminableError = class VaultUnexaminableError extends Error {
    vault;
    code;
    constructor(vault, cause, message) {
      const code = cause.code;
      super(message ?? `the vault ${vault} cannot be examined (${code ?? cause.message}); nothing is read from ` + "or written to the store or the vault until it can be read (make it and every parent " + "directory traversable, chmod u+rx)", { cause });
      this.name = "VaultUnexaminableError";
      this.vault = vault;
      this.code = code;
    }
  };
  UNEXAMINABLE_CODES = new Set(["EACCES", "EPERM", "EIO", "ELOOP"]);
  ABSENT_CODES = new Set([
    "ENOENT",
    "ENAMETOOLONG",
    "ERR_INVALID_ARG_VALUE",
    "ERR_INVALID_ARG_TYPE"
  ]);
});

// src/core/fs/vault-layout.ts
var BRAIN_ROOT_REL = "Brain", STORE_VAULT_DIR = ".open-second-brain-store", KEY_FOLDERS, CORE_FOLDERS;
var init_vault_layout = __esm(() => {
  KEY_FOLDERS = Object.freeze([
    ".ssh",
    ".aws",
    ".azure",
    ".gnupg",
    ".kube",
    ".docker",
    ".password-store"
  ]);
  CORE_FOLDERS = Object.freeze([
    STORE_VAULT_DIR,
    ".git",
    ".hg",
    ".svn",
    ".jj",
    ...KEY_FOLDERS
  ]);
});

// src/core/fs/path-inside.ts
import { readlinkSync, realpathSync as realpathSync2, statSync as statSync3 } from "node:fs";
import {
  basename as basename2,
  dirname as dirname2,
  isAbsolute as isAbsolute2,
  join as join2,
  parse,
  posix,
  relative as relative2,
  resolve as resolve2,
  sep as sep2,
  win32
} from "node:path";
function pathsFor(platform) {
  return platform === "win32" ? win32 : posix;
}
function resolveLinks(path, platform) {
  if (platform !== process.platform)
    return path;
  const paths = pathsFor(platform);
  let head = path;
  const tail = [];
  for (;; ) {
    try {
      return paths.join(realpathSync2(head), ...tail.toReversed());
    } catch {
      const parent = paths.dirname(head);
      if (parent === head)
        return path;
      tail.push(paths.basename(head));
      head = parent;
    }
  }
}
function foldSegment(segment) {
  return segment.replace(/(?<![. ])[. ]+$/u, "").toUpperCase().toLowerCase();
}
function inCoreFolder(rel) {
  return rel.split(/[\\/]/).some((segment) => CORE_FOLDERS.includes(foldSegment(segment)));
}
function isPathInside(child, parent, platform) {
  return relativeInside(child, parent, platform) !== null;
}
function relativeInside(child, parent, platform) {
  const paths = pathsFor(platform);
  const fold = (p) => CASE_INSENSITIVE_PLATFORMS.has(platform) ? p.toLowerCase() : p;
  const rel = paths.relative(fold(paths.resolve(parent)), fold(paths.resolve(child)));
  const escapes = rel === ".." || rel.startsWith(`..${paths.sep}`);
  return escapes || paths.isAbsolute(rel) ? null : rel;
}
function isPathInsideResolved(child, parent, platform) {
  return isPathInside(child, parent, platform) || isPathInside(resolveLinks(child, platform), resolveLinks(parent, platform), platform);
}
function landingPath(path) {
  let head = resolve2(path);
  const tail = [];
  let hops = 0;
  for (;; ) {
    try {
      return join2(realpathSync2(head), ...tail.toReversed());
    } catch {
      const parent = dirname2(head);
      const target = hops < MAX_DANGLING_HOPS ? linkTargetOf(head) : null;
      if (target !== null) {
        hops += 1;
        head = target;
        continue;
      }
      if (parent === head)
        return resolve2(path);
      tail.push(basename2(head));
      head = parent;
    }
  }
}
function linkTargetOf(path) {
  try {
    const target = readlinkSync(path);
    const { root } = parse(target);
    let at = resolve2(realpathSync2(dirname2(path)), root);
    for (const part of target.slice(root.length).split(sep2 === "/" ? "/" : /[\\/]/)) {
      at = part === ".." ? dirname2(realPathOf(at)) : join2(at, part);
    }
    return at;
  } catch {
    return null;
  }
}
function posixOf(path) {
  return sep2 === "/" ? path : path.split(sep2).join("/");
}
function sameDirectory(a, b) {
  try {
    const left = statSync3(a, { bigint: true });
    const right = statSync3(b, { bigint: true });
    return left.ino !== 0n && left.ino === right.ino && left.dev === right.dev;
  } catch {
    return false;
  }
}
function inVault(vault, dir) {
  if (dir === null)
    return null;
  const root = landingPath(vault);
  const real = landingPath(dir);
  const rel = relative2(root, real);
  if (rel !== ".." && !rel.startsWith(`..${sep2}`) && !isAbsolute2(rel))
    return posixOf(rel);
  for (let at = real;dirname2(at) !== at; at = dirname2(at)) {
    if (sameDirectory(at, root))
      return posixOf(relative2(at, real));
  }
  return null;
}
function realPathOf(path) {
  try {
    return realpathSync2(path);
  } catch {
    return path;
  }
}
var CASE_INSENSITIVE_PLATFORMS, MAX_DANGLING_HOPS = 40;
var init_path_inside = __esm(() => {
  init_vault_layout();
  CASE_INSENSITIVE_PLATFORMS = new Set(["win32", "darwin"]);
});

// src/core/fs/regular-file.ts
import {
  closeSync as closeSync2,
  constants as constants3,
  fstatSync as fstatSync2,
  lstatSync as lstatSync2,
  openSync as openSync2,
  readFileSync,
  readSync,
  statSync as statSync4
} from "node:fs";
function isOwnRegularFile(path) {
  try {
    return lstatSync2(path).isFile();
  } catch {
    return false;
  }
}
function readOwnRegularFile(path, maxBytes, options = {}) {
  return readOwnRegularBytes(path, maxBytes, options)?.toString("utf8") ?? null;
}
function readOwnRegularBytes(path, maxBytes, options = {}) {
  if (!isOwnRegularFile(path))
    return null;
  let fd = null;
  try {
    fd = openSync2(path, constants3.O_RDONLY | NONBLOCK | NOFOLLOW);
    const stat = fstatSync2(fd);
    if (!stat.isFile())
      return null;
    if (options.whole === true && stat.size > maxBytes)
      return null;
    const want = Math.min(stat.size, maxBytes);
    const buffer = Buffer.alloc(want);
    let offset = 0;
    while (offset < want) {
      const read = readSync(fd, buffer, offset, want - offset, offset);
      if (read === 0)
        break;
      offset += read;
    }
    return buffer.subarray(0, offset);
  } catch {
    return null;
  } finally {
    if (fd !== null)
      closeSync2(fd);
  }
}
function isRegularFile(path) {
  try {
    const link = lstatSync2(path);
    return link.isSymbolicLink() ? statSync4(path).isFile() : link.isFile();
  } catch {
    return false;
  }
}
function openRegularFile(path) {
  if (!isRegularFile(path))
    return null;
  let fd = null;
  try {
    fd = openSync2(path, constants3.O_RDONLY | NONBLOCK);
    const stat = fstatSync2(fd);
    if (stat.isFile())
      return { fd, size: stat.size };
  } catch {}
  if (fd !== null)
    closeSync2(fd);
  return null;
}
function readRegularHead(path, headBytes, firstLineMaxBytes) {
  const file = openRegularFile(path);
  if (file === null)
    return null;
  try {
    const parts = [];
    const chunk = Buffer.alloc(64 * 1024);
    let offset = 0;
    let lineEnded = false;
    while (offset < (lineEnded ? headBytes : firstLineMaxBytes)) {
      const want = Math.min(chunk.length, (lineEnded ? headBytes : firstLineMaxBytes) - offset);
      const read = readSync(file.fd, chunk, 0, want, offset);
      if (read === 0)
        break;
      const piece = Buffer.from(chunk.subarray(0, read));
      lineEnded ||= piece.includes(10);
      parts.push(piece);
      offset += read;
    }
    return Buffer.concat(parts).toString("utf8");
  } catch {
    return null;
  } finally {
    closeSync2(file.fd);
  }
}
function readRegularHeadBytes(path, maxBytes, maxLines) {
  const file = openRegularFile(path);
  if (file === null)
    return null;
  try {
    const parts = [];
    const chunk = Buffer.alloc(64 * 1024);
    let offset = 0;
    let newlines = 0;
    let atEndOfFile = false;
    while (offset < maxBytes && newlines < maxLines) {
      const want = Math.min(chunk.length, maxBytes - offset);
      const read = readSync(file.fd, chunk, 0, want, offset);
      if (read === 0) {
        atEndOfFile = true;
        break;
      }
      const piece = Buffer.from(chunk.subarray(0, read));
      for (let i = piece.indexOf(10);i >= 0; i = piece.indexOf(10, i + 1))
        newlines += 1;
      parts.push(piece);
      offset += read;
    }
    if (!atEndOfFile && newlines >= maxLines && offset < maxBytes) {
      const more = readSync(file.fd, chunk, 0, 1, offset);
      if (more === 0)
        atEndOfFile = true;
    }
    return { bytes: Buffer.concat(parts), atEndOfFile };
  } catch {
    return null;
  } finally {
    closeSync2(file.fd);
  }
}
function readChunk(fd, buffer) {
  let filled = 0;
  while (filled < buffer.length) {
    const read = readSync(fd, buffer, filled, buffer.length - filled, null);
    if (read === 0)
      break;
    filled += read;
  }
  return buffer.subarray(0, filled);
}
function compareFiles(found, whole) {
  const one = openSync2(found, "r");
  try {
    const two = openSync2(whole, "r");
    try {
      const step = Math.min(fstatSync2(two).size + 1, COMPARE_CHUNK_BYTES);
      const [a, b] = [Buffer.allocUnsafe(step), Buffer.allocUnsafe(step)];
      let zeros = false;
      for (;; ) {
        const [bytes, wanted] = [readChunk(one, a), readChunk(two, b)];
        if (bytes.length > wanted.length)
          return "other";
        let from = 0;
        if (!zeros && !bytes.equals(wanted.subarray(0, bytes.length))) {
          zeros = true;
          from = bytes.findIndex((byte, i) => byte !== wanted[i]);
        }
        if (zeros && bytes.subarray(from).some((byte) => byte !== 0))
          return "other";
        if (bytes.length < wanted.length)
          return "cut";
        if (bytes.length < a.length)
          return zeros ? "cut" : "same";
      }
    } finally {
      closeSync2(two);
    }
  } finally {
    closeSync2(one);
  }
}
var NONBLOCK, NOFOLLOW, CHUNK_BYTES, COMPARE_CHUNK_BYTES, READ_NO_FOLLOW_FLAGS;
var init_regular_file = __esm(() => {
  NONBLOCK = constants3.O_NONBLOCK ?? 0;
  NOFOLLOW = constants3.O_NOFOLLOW ?? 0;
  CHUNK_BYTES = 1024 * 1024;
  COMPARE_CHUNK_BYTES = 1024 * 1024;
  READ_NO_FOLLOW_FLAGS = constants3.O_RDONLY | (constants3.O_NOFOLLOW ?? 0);
});

// src/core/fs/repository-root.ts
var init_repository_root = __esm(() => {
  init_path_inside();
});

// src/core/fs/index.ts
var init_fs = __esm(() => {
  init_fs_identity();
  init_fs_stamp();
  init_git_discovery();
  init_ignore();
  init_unexaminable();
  init_vault_layout();
  init_path_inside();
  init_regular_file();
  init_repository_root();
});

// src/core/fs-atomic.ts
import { isUtf8 } from "node:buffer";
import { createHash } from "node:crypto";
import {
  accessSync as accessSync2,
  closeSync as closeSync3,
  constants as constants4,
  existsSync as existsSync2,
  fchmodSync,
  fchownSync as fchownSync2,
  fstatSync as fstatSync3,
  fsyncSync,
  linkSync,
  lstatSync as lstatSync3,
  mkdirSync as mkdirSync2,
  openSync as openSync3,
  readdirSync as readdirSync2,
  readFileSync as readFileSync2,
  readlinkSync as readlinkSync2,
  readSync as readSync2,
  realpathSync as realpathSync3,
  renameSync,
  rmSync,
  statSync as statSync5,
  unlinkSync,
  writeSync
} from "node:fs";
import { basename as basename3, dirname as dirname3, isAbsolute as isAbsolute3, join as join3, resolve as resolve3 } from "node:path";
function linkedFile(path) {
  let file = path;
  for (let depth = 0;isSymbolicLink(file); depth += 1) {
    if (depth >= LINK_CHAIN_LIMIT)
      throw new Error(`too many symbolic links at ${path}`);
    const to = readlinkSync2(file);
    if (namesDirectoryTarget(to)) {
      throw new Error(`${path} is a symbolic link whose target "${to}" is written as a directory, ` + "not a regular file; nothing was written.");
    }
    const named = isAbsolute3(to) ? to : `${realpathSync3.native(dirname3(file))}/${to}`;
    const folder = dirname3(named);
    if (!existsSync2(folder)) {
      throw new Error(`${path} is a symbolic link to ${named}, whose folder does not exist; nothing was ` + "written. Restore the folder or remove the link, then retry.");
    }
    file = join3(realpathSync3.native(folder), basename3(named));
  }
  const stat = statSync5(file, { throwIfNoEntry: false });
  if (stat !== undefined) {
    if (!stat.isFile())
      throw new Error(`${file} is not a regular file; nothing was written.`);
    accessSync2(file, constants4.R_OK);
  }
  return file;
}
function isSymbolicLink(path) {
  return lstatSync3(path, { throwIfNoEntry: false })?.isSymbolicLink() === true;
}
function linkTargetParts(target) {
  return target.split(LINK_SEPARATOR);
}
function namesDirectoryTarget(target) {
  const last = linkTargetParts(target).at(-1);
  return last === "" || last === "." || last === "..";
}
function accessOf(target) {
  if (process.platform === "win32")
    return null;
  try {
    const stat = statSync5(target, { throwIfNoEntry: false });
    return stat?.isFile() === true ? stat : null;
  } catch {
    return null;
  }
}
function keepAccess(fd, original) {
  let mode = original.mode & 511;
  if ((mode & 256) === 0)
    mode |= PRIVATE_MODE;
  const own = fstatSync3(fd);
  const sameOwner = own.uid === original.uid && own.gid === original.gid;
  if (!sameOwner && !tryChown(fd, original.uid, original.gid) && !tryChown(fd, own.uid, original.gid)) {
    mode &= 448 | mode >> 3 & 7;
  }
  if ((own.mode & 511) === mode)
    return;
  try {
    fchmodSync(fd, mode);
  } catch {}
}
function tryChown(fd, uid, gid) {
  try {
    fchownSync2(fd, uid, gid);
    return true;
  } catch {
    return false;
  }
}
function sleepSync(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}
function renameWithRetry(from, to, seams = {}, beforeAttempt) {
  const rename = seams.rename ?? ((a, b) => renameSync(a, b));
  withWindowsSharingRetry(() => rename(from, to), seams, beforeAttempt);
}
function unlinkWithRetry(path, seams = {}, beforeAttempt) {
  const unlink = seams.unlink ?? ((p) => unlinkSync(p));
  withWindowsSharingRetry(() => unlink(path), seams, beforeAttempt);
}
function withWindowsSharingRetry(op, seams, beforeAttempt) {
  if ((seams.platform ?? process.platform) !== "win32") {
    beforeAttempt?.();
    op();
    return;
  }
  const sleep = seams.sleep ?? sleepSync;
  const now = seams.now ?? (() => performance.now());
  const deadline = now() + (seams.budgetMs ?? WINDOWS_RENAME_RETRY_BUDGET_MS);
  let delay = 10;
  for (;; ) {
    beforeAttempt?.();
    try {
      op();
      return;
    } catch (err) {
      const code = err?.code;
      if (code === undefined || !WINDOWS_TRANSIENT_RENAME_CODES.has(code))
        throw err;
      if (now() + delay > deadline)
        throw err;
      sleep(delay);
      delay = Math.min(delay * 2, 250);
    }
  }
}
function removeTreeSync(path, seams = {}) {
  const remove = seams.remove ?? ((p) => rmSync(p, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }));
  const now = seams.now ?? (() => performance.now());
  const deadline = now() + REMOVE_TREE_BUDGET_MS;
  const windows = (seams.platform ?? process.platform) === "win32";
  let delay = 10;
  try {
    for (;; ) {
      let cause;
      let held = false;
      try {
        remove(path);
        if (lstatSync3(path, { throwIfNoEntry: false }) === undefined)
          return;
      } catch (err) {
        const code = err?.code ?? "";
        held = windows && WINDOWS_TRANSIENT_RENAME_CODES.has(code);
        if (code !== "ENOTEMPTY" && !held)
          throw err;
        cause = err;
      }
      if (now() + delay > deadline) {
        if (held)
          throw cause;
        throw Object.assign(new Error(`${path} was not removed whole: another process keeps changing it`, { cause }), { code: "ENOTEMPTY" });
      }
      (seams.sleep ?? sleepSync)(delay);
      delay = Math.min(delay * 2, 250);
    }
  } catch (err) {
    if (seams.after === undefined)
      throw err;
    if (!(seams.after instanceof Error))
      return;
    seams.after.message += `
${err instanceof Error ? err.message : String(err)}`;
  }
}
function isViewPageText(text) {
  if (!VIEW_PAGE_LINE_RE.test(text))
    return false;
  let fence = null;
  let quoted = false;
  for (const line of text.split(/\r?\n/u)) {
    const [, mark, rest = ""] = FENCE_LINE_RE.exec(line) ?? [];
    const opens = mark !== undefined && !(mark.startsWith("`") && rest.includes("`"));
    if (fence !== null && mark?.startsWith(fence) === true && rest.trim() === "") {
      fence = null;
      quoted = false;
    } else if (opens && (fence === null || mark.startsWith(fence))) {
      if (quoted)
        return true;
      fence = mark;
    } else if (VIEW_PAGE_LINE_RE.test(line)) {
      if (fence === null)
        return true;
      quoted = true;
    }
  }
  return quoted;
}
function lockMarkIn(text) {
  const start = text.startsWith("\uFEFF") ? 1 : 0;
  const opened = text.indexOf(`
`, start);
  const first = text.slice(start, opened === -1 ? undefined : opened);
  if (!FRONT_MATTER_OPEN_RE.test(first))
    return false;
  if (opened === -1)
    return;
  let marked = false;
  for (let from = opened + 1;; ) {
    const end = text.indexOf(`
`, from);
    if (from > opened + 1 && text.startsWith(FRONT_MATTER_FENCE, from))
      return marked;
    if (end === -1)
      return;
    marked ||= LOCK_MARK_RE.test(text.slice(from, end));
    from = end + 1;
  }
}
function fileHoldsLockMark(path) {
  const fd = openSync3(path, "r");
  try {
    let head = Buffer.alloc(0);
    for (let size = HEAD_BYTES;; size *= 4) {
      const chunk = Buffer.allocUnsafe(size);
      const read = readSync2(fd, chunk, 0, size, null);
      head = Buffer.concat([head, chunk.subarray(0, read)]);
      const marked = lockMarkIn(head.toString("utf8"));
      if (marked !== undefined || read === 0)
        return marked === true;
    }
  } finally {
    closeSync3(fd);
  }
}
function isBrainPage(path) {
  const real = landingPath(path);
  const brain = foldSegment(BRAIN_ROOT_REL);
  for (const place of new Set([resolve3(path), real])) {
    for (let dir = dirname3(place);dir !== dirname3(dir); dir = dirname3(dir)) {
      if (foldSegment(basename3(dir)) !== brain)
        continue;
      if (!existsSync2(join3(dir, BRAIN_MARK_FILE)))
        continue;
      if (isPathInside(real, landingPath(dir), process.platform))
        return true;
    }
  }
  return false;
}
function isLockedPage(path, text) {
  return lockMarkIn(text) === true && !isViewPageText(text) && !isBrainPage(path);
}
function isLockedPageFile(path, seams = {}) {
  if (!path.toLowerCase().endsWith(".md"))
    return false;
  let locked = false;
  try {
    withWindowsSharingRetry(() => {
      locked = fileHoldsLockMark(path) && isLockedPage(path, readFileSync2(path, "utf8"));
    }, seams);
  } catch (err) {
    if (NO_PAGE_CODES.has(err?.code ?? ""))
      return false;
    if (isBrainPage(path))
      return false;
    throw new UnreadablePageError(path, err);
  }
  return locked;
}
function assertPageNotLocked(path, text) {
  const locked = text === undefined ? isLockedPageFile(path) : isLockedPage(path, text);
  if (locked)
    throw new LockedPageError(path);
}
function assertReplaceablePage(target, seams = {}, ownFile = false) {
  if (!target.toLowerCase().endsWith(".md"))
    return;
  let text = "";
  try {
    withWindowsSharingRetry(() => {
      text = readFileSync2(target, "utf8");
    }, seams);
  } catch (err) {
    if (NO_PAGE_CODES.has(err?.code ?? ""))
      return;
    if ((seams.platform ?? process.platform) === "win32")
      throw err;
    if (ownFile || isBrainPage(target))
      return;
    throw new UnreadablePageError(target, err);
  }
  if (isViewPageText(text))
    throw new ViewPageWriteError(target);
  if (isLockedPage(target, text))
    throw new LockedPageError(target);
}
function atomicWriteFileSync(path, contents, opts = {}) {
  const target = opts.followLink === true ? linkedFile(path) : path;
  const expected = opts.expectBefore;
  if (expected !== undefined)
    assertExpectedBefore(target, expected);
  if (opts.skipIfUnchanged && isUnchanged(target, contents))
    return false;
  assertReplaceablePage(target, opts.retry, opts.ownFile);
  withTempFile(target, (fd) => {
    writeAll(fd, typeof contents === "string" ? Buffer.from(contents, "utf8") : contents);
    const owner = opts.ownerForAdministrator;
    if (owner !== undefined && fstatSync3(fd).uid === 0)
      tryChown(fd, owner.uid, owner.gid);
  }, (tmpPath) => {
    if (expected === null) {
      opts.beforeRename?.();
      assertExpectedBefore(target, expected);
      try {
        if (linkedInto(tmpPath, target))
          return;
      } catch (err) {
        if (!isFileDrift(err))
          throw err;
        assertExpectedBefore(target, expected);
      }
    }
    renameOverExpected(tmpPath, target, expected, opts.retry, opts.beforeRename);
  }, opts.mode ?? accessOf(target) ?? opts.newFileMode ?? 420, undefined, opts.exactMode);
  return true;
}
function atomicCopyFileSync(source, target, opts = {}) {
  const expected = opts.expectBefore;
  if (expected !== undefined)
    assertExpectedBefore(target, expected);
  assertPageNotLocked(target);
  const written = createHash("sha256");
  const copy = (out) => {
    const from = openSync3(source, "r");
    try {
      const chunk = Buffer.allocUnsafe(COPY_CHUNK_BYTES);
      for (;; ) {
        const read = readSync2(from, chunk, 0, chunk.length, null);
        if (read === 0)
          return;
        const bytes = chunk.subarray(0, read);
        written.update(bytes);
        writeAll(out, bytes);
      }
    } finally {
      closeSync3(from);
    }
  };
  withTempFile(target, copy, (tmpPath) => {
    if (expected === null && linkedInto(tmpPath, target))
      return;
    renameOverExpected(tmpPath, target, expected);
  }, opts.mode ?? accessOf(target) ?? 420, undefined, opts.exactMode);
  return written.digest("hex");
}
function renameOverExpected(tmpPath, target, expected, seams = {}, beforeAttempt) {
  const rename = seams.rename ?? renameSync;
  const lookAndRename = (from, to) => {
    if (expected !== undefined)
      assertExpectedBefore(to, expected);
    rename(from, to);
  };
  renameWithRetry(tmpPath, target, { ...seams, rename: lookAndRename }, beforeAttempt);
}
function linkedInto(tmpPath, target) {
  try {
    linkSync(tmpPath, target);
  } catch (err) {
    if (err?.code === FILE_EXISTS_CODE) {
      throw new FileDriftError(target);
    }
    return false;
  }
  try {
    unlinkWithRetry(tmpPath);
  } catch {}
  return true;
}
function writeAll(fd, bytes) {
  let written = 0;
  while (written < bytes.byteLength) {
    written += writeSync(fd, bytes, written, bytes.byteLength - written);
  }
}
function isUnchanged(target, contents) {
  if (!existsSync2(target))
    return false;
  try {
    return typeof contents === "string" ? readFileSync2(target, "utf8") === contents : readFileSync2(target).equals(contents);
  } catch {
    return false;
  }
}
function fileMatchesExpected(target, expected) {
  let current;
  try {
    current = readFileSync2(target);
  } catch (err) {
    if (err?.code !== "ENOENT")
      throw err;
    return expected === null;
  }
  if (expected === null)
    return false;
  if (current.equals(Buffer.from(expected, "utf8")))
    return true;
  return !isUtf8(current) && current.toString("utf8") === expected;
}
function assertExpectedBefore(target, expected) {
  if (!fileMatchesExpected(target, expected))
    throw new FileDriftError(target);
}
function isFileDrift(err) {
  let current = err;
  for (let depth = 0;depth < CAUSE_WALK_LIMIT; depth += 1) {
    if (typeof current !== "object" || current === null)
      return false;
    if (current.code === FILE_DRIFT_CODE)
      return true;
    current = current.cause;
  }
  return false;
}
function atomicWriteText(path, candidate, opts = {}) {
  opts.validate?.(candidate);
  const targetPath = opts.followLink === true ? linkedFile(path) : path;
  if (opts.skipIfUnchanged && isUnchanged(targetPath, candidate))
    return false;
  const deadline = opts.deadline;
  const clock = deadline?.now ?? Date.now;
  assertReplaceablePage(targetPath, deadline === undefined ? {} : { now: clock, budgetMs: Math.max(0, deadline.at - clock()) });
  withTempFile(targetPath, candidate, (tmpPath) => {
    if (deadline === undefined) {
      renameWithRetry(tmpPath, targetPath);
      return;
    }
    renameWithRetry(tmpPath, targetPath, { now: clock, budgetMs: Math.max(0, deadline.at - clock()) }, () => {
      if (clock() >= deadline.at) {
        throw new Error(`the deadline passed before ${targetPath} was renamed into place`);
      }
    });
  }, opts.mode ?? 384, deadline === undefined ? undefined : () => clock() < deadline.at);
  return true;
}
function withTempFile(target, contents, commit, access, flushDir, exactMode = false) {
  const dir = dirname3(target);
  mkdirSync2(dir, { recursive: true });
  const suffix = `.${process.pid}.${Date.now()}.${Math.random().toString(16).slice(2)}.tmp`;
  const named = `.${basename3(target)}${suffix}`;
  const tmpName = Buffer.byteLength(named) <= NAME_MAX_BYTES ? named : `.long-name${suffix}`;
  const tmpPath = join3(dir, tmpName);
  let fd = null;
  let committed = false;
  try {
    fd = openSync3(tmpPath, "wx", typeof access === "number" ? access : PRIVATE_MODE);
    if (exactMode && typeof access === "number" && (fstatSync3(fd).mode & 4095) !== access) {
      fchmodSync(fd, access);
    }
    if (typeof contents === "function")
      contents(fd);
    else
      writeAll(fd, typeof contents === "string" ? Buffer.from(contents, "utf8") : contents);
    if (typeof access !== "number")
      keepAccess(fd, access);
    fsyncSync(fd);
    closeSync3(fd);
    fd = null;
    commit(tmpPath);
    committed = true;
    if (flushDir !== undefined && !flushDir())
      return;
    try {
      const dfd = openSync3(dir, "r");
      try {
        fsyncSync(dfd);
      } finally {
        closeSync3(dfd);
      }
    } catch {}
  } catch (err) {
    if (fd !== null) {
      try {
        closeSync3(fd);
      } catch {}
    }
    if (!committed) {
      try {
        unlinkSync(tmpPath);
      } catch {}
    }
    throw err;
  }
}
var HOST_FILE_WRITE, PRIVATE_MODE = 384, LINK_CHAIN_LIMIT = 40, LINK_SEPARATOR, WINDOWS_TRANSIENT_RENAME_CODES, WINDOWS_RENAME_RETRY_BUDGET_MS = 2000, REMOVE_TREE_BUDGET_MS = 2000, VIEW_PAGE_LINE_RE, FENCE_LINE_RE, ViewPageWriteError, NO_PAGE_CODES, BRAIN_MARK_FILE = "_brain.yaml", FRONT_MATTER_OPEN_RE, FRONT_MATTER_FENCE = "---", LOCK_MARK_RE, HEAD_BYTES = 4096, LockedPageError, UnreadablePageError, COPY_CHUNK_BYTES, FILE_DRIFT_CODE = "FILE_DRIFT", FileDriftError, FILE_EXISTS_CODE = "EEXIST", CAUSE_WALK_LIMIT = 8, NAME_MAX_BYTES = 255;
var init_fs_atomic = __esm(() => {
  init_fs();
  HOST_FILE_WRITE = Object.freeze({
    followLink: true,
    newFileMode: 384
  });
  LINK_SEPARATOR = process.platform === "win32" ? /[\\/]/ : "/";
  WINDOWS_TRANSIENT_RENAME_CODES = new Set(["EPERM", "EACCES", "EBUSY"]);
  VIEW_PAGE_LINE_RE = /^\uFEFF?<!-- open-second-brain-view store=\S+ page=\S.*?-->[ \t]*\r?$/mu;
  FENCE_LINE_RE = /^ {0,3}(`{3,}|~{3,})(.*)$/u;
  ViewPageWriteError = class ViewPageWriteError extends Error {
    code = "VIEW_PAGE";
    path;
    constructor(path) {
      super(`${basename3(path)} is a page of the human view, written by the view writer only: ` + "a change there would count as the owner's edit. The write was refused and the page " + "left as it is; record the change with the tool of what the page shows");
      this.name = "ViewPageWriteError";
      this.path = path;
    }
  };
  NO_PAGE_CODES = new Set([
    "ENOENT",
    "ENOTDIR",
    "EISDIR",
    "ELOOP",
    "ENAMETOOLONG"
  ]);
  FRONT_MATTER_OPEN_RE = /^---[^\S\n]*$/;
  LOCK_MARK_RE = /^(["']?)locked\1\s*:\s*(["']?)true\2(?:\s+#.*)?\s*$/i;
  LockedPageError = class LockedPageError extends Error {
    code = "PAGE_LOCKED";
    path;
    constructor(path, what = `${basename3(path)} is locked by its owner`) {
      super(`${what} (PAGE_LOCKED), so it was left as it is. To allow the change, take the line \`locked: true\` ` + "out of the front matter of the page in an editor, then try again");
      this.name = "LockedPageError";
      this.path = path;
    }
  };
  UnreadablePageError = class UnreadablePageError extends Error {
    path;
    code;
    constructor(path, cause) {
      const code = cause?.code ?? "unknown error";
      super(`${basename3(path)} cannot be read (${code}), so it is not known whether its owner locked ` + "it, and it was left as it is. Make it readable, then try again", { cause });
      this.name = "UnreadablePageError";
      this.path = path;
      this.code = code;
    }
  };
  COPY_CHUNK_BYTES = 1024 * 1024;
  FileDriftError = class FileDriftError extends Error {
    code = FILE_DRIFT_CODE;
    path;
    constructor(path) {
      super(`file changed since it was read: ${path}; the write was refused ` + "and the file left as it is. Re-read it and retry.");
      this.name = "FileDriftError";
      this.path = path;
    }
  };
});

// src/core/paths/agent-identity.ts
function normalizeAgentArgument(value) {
  if (value === null || value === undefined)
    return null;
  const cleaned = String(value).trim().replace(/^@+/, "").trim();
  if (!cleaned)
    return null;
  const canonical = cleaned.toLowerCase().replace(/_/g, "-");
  if (PLACEHOLDER_AGENT_VALUES.has(canonical))
    return null;
  return cleaned;
}
function deriveRuntimeAgentName(runtimeId, operatorName) {
  const base = (operatorName ?? "").trim();
  if (base.length === 0)
    return runtimeId;
  const match = HOST_QUALIFIED_NAME_RE.exec(base);
  if (match)
    return `${runtimeId}-${match[1]}-agent`;
  return `${runtimeId}-${base}`;
}
var PLACEHOLDER_AGENT_VALUES, HOST_QUALIFIED_NAME_RE;
var init_agent_identity = __esm(() => {
  PLACEHOLDER_AGENT_VALUES = new Set([
    "agent",
    "assistant",
    "ai",
    "ai-assistant",
    "bot",
    "chatbot",
    "claude",
    "claude-code",
    "codex",
    "codex-cli",
    "codex-exec",
    "copilot",
    "gemini",
    "gpt",
    "gpt-4",
    "gpt-5",
    "hermes",
    "llm",
    "model",
    "openai",
    "openclaw",
    "user"
  ]);
  HOST_QUALIFIED_NAME_RE = /^[^-]+-(.+)-agent$/;
});

// src/core/paths/agent-scope.ts
var init_agent_scope = __esm(() => {
  init_agent_identity();
});

// src/core/paths/note-path.ts
var init_note_path = () => {};

// src/core/paths/time.ts
function isoSecond(d = new Date) {
  return d.toISOString().replace(/\.\d{3}Z$/, "Z");
}
var FRESHNESS_TRENDS, DEFAULT_TREND_WINDOWS;
var init_time = __esm(() => {
  FRESHNESS_TRENDS = Object.freeze([
    "new",
    "strengthening",
    "stable",
    "weakening",
    "stale"
  ]);
  DEFAULT_TREND_WINDOWS = Object.freeze({
    recentDays: 30,
    staleDays: 60,
    newDays: 14
  });
});

// src/core/paths/context.ts
function instantOf(context) {
  if (context === null || typeof context !== "object")
    throw new TypeError(TIME_CONTEXT_MISSING);
  const nowMs = context.nowMs;
  if (typeof nowMs !== "number" || !Number.isFinite(nowMs))
    throw new TypeError(NOW_NOT_FINITE);
  const date = new Date(nowMs);
  if (Number.isNaN(date.getTime()))
    throw new RangeError(`${NOW_OUT_OF_RANGE}: ${nowMs}`);
  return date;
}
function isoSecondAt(context) {
  return isoSecond(instantOf(context));
}
var TIME_CONTEXT_MISSING = "time context: a context with nowMs is required", NOW_NOT_FINITE = "time context: nowMs must be a finite number of milliseconds", NOW_OUT_OF_RANGE = "time context: nowMs is outside the range of a date";
var init_context = __esm(() => {
  init_note_path();
  init_time();
});

// src/core/paths/secret-reference.ts
function isSecretReferenceValue(value) {
  return typeof value === "string" && value.trimStart().startsWith(REFERENCE_PREFIX);
}
function storeSecretName(name) {
  return name.trim().toLowerCase();
}
function parseSecretReference(value) {
  if (typeof value !== "string")
    return null;
  const match = SECRET_REFERENCE_RE.exec(value.trim());
  if (!match)
    return null;
  return Object.freeze({ raw: value.trim(), name: match[1] });
}
var SecretReferenceError, REFERENCE_PREFIX = "$secret:", SECRET_REFERENCE_RE, SECRET_STORE_LOCKED_CODE = "secret_store_locked", SECRET_STORE_PASSPHRASE_ENV = "OPEN_SECOND_BRAIN_SECRETS_PASSPHRASE", SecretStoreLockedError, SECRET_STORE_KEYFILE_MISSING_CODE = "secret_store_keyfile_missing", SecretStoreKeyfileMissingError;
var init_secret_reference = __esm(() => {
  SecretReferenceError = class SecretReferenceError extends Error {
    nameValue;
    constructor(message, nameValue) {
      super(message);
      this.name = "SecretReferenceError";
      this.nameValue = nameValue;
    }
  };
  SECRET_REFERENCE_RE = /^\$secret:([A-Za-z0-9_][A-Za-z0-9_-]*)$/;
  SecretStoreLockedError = class SecretStoreLockedError extends Error {
    code = SECRET_STORE_LOCKED_CODE;
    keyPath;
    constructor(keyPath) {
      super(`the secret store is locked (the keyfile is passphrase-wrapped): pass the ` + `passphrase to this command via --passphrase-from-env or stdin, or set ` + `${SECRET_STORE_PASSPHRASE_ENV} for this process (a non-interactive host such ` + `as the MCP server reads it once and drops it), or run ` + `"o2b brain secret unlock" to unlock this process only - the passphrase is ` + `never persisted; "o2b brain secret unwrap" writes the raw keyfile back`);
      this.name = "SecretStoreLockedError";
      this.keyPath = keyPath;
    }
  };
  SecretStoreKeyfileMissingError = class SecretStoreKeyfileMissingError extends Error {
    code = SECRET_STORE_KEYFILE_MISSING_CODE;
    keyPath;
    constructor(keyPath) {
      super(`the secret store's keyfile is missing while the store still holds entries: ` + `refusing to mint a fresh key over them - restore the keyfile to read the stored secrets`);
      this.name = "SecretStoreKeyfileMissingError";
      this.keyPath = keyPath;
    }
  };
});

// src/core/paths/freeze-lane.ts
var WRITE_LANE;
var init_freeze_lane = __esm(() => {
  WRITE_LANE = Object.freeze({
    content: "content",
    audit: "audit"
  });
});

// src/core/paths/harness.ts
var HARNESS_ID, HARNESS_IDS;
var init_harness = __esm(() => {
  HARNESS_ID = Object.freeze({
    aider: "aider",
    claudeCode: "claude-code",
    codex: "codex",
    copilotCli: "copilot-cli",
    cursor: "cursor",
    geminiCli: "gemini-cli",
    generic: "generic",
    grok: "grok",
    hermes: "hermes",
    kiro: "kiro",
    openclaw: "openclaw",
    opencode: "opencode",
    pi: "pi"
  });
  HARNESS_IDS = Object.freeze([
    HARNESS_ID.aider,
    HARNESS_ID.claudeCode,
    HARNESS_ID.codex,
    HARNESS_ID.copilotCli,
    HARNESS_ID.cursor,
    HARNESS_ID.geminiCli,
    HARNESS_ID.generic,
    HARNESS_ID.grok,
    HARNESS_ID.hermes,
    HARNESS_ID.kiro,
    HARNESS_ID.openclaw,
    HARNESS_ID.opencode,
    HARNESS_ID.pi
  ]);
});

// src/core/paths/host-ids.ts
var INSTALL_TARGET_ID, INSTALL_TARGET_IDS, PLUGIN_HOST_ID, PLUGIN_HOST_IDS, SETUP_HOST_ID, SETUP_HOST_IDS;
var init_host_ids = __esm(() => {
  INSTALL_TARGET_ID = Object.freeze({
    aider: "aider",
    codex: "codex",
    copilotCli: "copilot-cli",
    cursor: "cursor",
    geminiCli: "gemini-cli",
    generic: "generic",
    grok: "grok",
    kiro: "kiro",
    opencode: "opencode",
    pi: "pi"
  });
  INSTALL_TARGET_IDS = Object.freeze([
    INSTALL_TARGET_ID.aider,
    INSTALL_TARGET_ID.codex,
    INSTALL_TARGET_ID.copilotCli,
    INSTALL_TARGET_ID.cursor,
    INSTALL_TARGET_ID.geminiCli,
    INSTALL_TARGET_ID.generic,
    INSTALL_TARGET_ID.grok,
    INSTALL_TARGET_ID.kiro,
    INSTALL_TARGET_ID.opencode,
    INSTALL_TARGET_ID.pi
  ]);
  PLUGIN_HOST_ID = Object.freeze({
    claudeCode: "claude-code",
    hermes: "hermes",
    openclaw: "openclaw",
    zcode: "zcode"
  });
  PLUGIN_HOST_IDS = Object.freeze([
    PLUGIN_HOST_ID.claudeCode,
    PLUGIN_HOST_ID.hermes,
    PLUGIN_HOST_ID.openclaw,
    PLUGIN_HOST_ID.zcode
  ]);
  SETUP_HOST_ID = Object.freeze({ ...INSTALL_TARGET_ID, ...PLUGIN_HOST_ID });
  SETUP_HOST_IDS = Object.freeze([
    ...INSTALL_TARGET_IDS,
    ...PLUGIN_HOST_IDS
  ]);
});

// src/core/paths/frontmatter-block.ts
function blockHoldsKeyLine(block) {
  for (const line of block.split(`
`)) {
    if (KEY_VALUE_RE.test(line.trim()))
      return true;
  }
  return false;
}
function matchFrontmatterBlock(text) {
  const empty = EMPTY_FRONTMATTER_RE.exec(text);
  if (empty !== null) {
    const legacy = FRONTMATTER_RE.exec(text);
    if (legacy !== null && blockHoldsKeyLine(legacy[1])) {
      return { block: legacy[1], length: legacy[0].length };
    }
    return { block: "", length: empty[0].length };
  }
  const match = FRONTMATTER_RE.exec(text);
  if (match === null)
    return null;
  return { block: match[1], length: match[0].length };
}
var FRONTMATTER_RE, EMPTY_FRONTMATTER_RE, FRONTMATTER_KEY_PATTERN = "[a-zA-Z_][a-zA-Z0-9_-]*", FRONTMATTER_KEY_RE, KEY_VALUE_RE;
var init_frontmatter_block = __esm(() => {
  FRONTMATTER_RE = /^---[^\S\n]*\n([\s\S]*?)\n---\s*\n?/;
  EMPTY_FRONTMATTER_RE = /^---[^\S\n]*\n---[^\S\n]*(?:\n|$)(?=$|[^\S\n]*(?:\n|$))/;
  FRONTMATTER_KEY_RE = new RegExp(`^${FRONTMATTER_KEY_PATTERN}$`);
  KEY_VALUE_RE = new RegExp(`^(${FRONTMATTER_KEY_PATTERN})\\s*:\\s*(?!\\s)((?:\\S|\\S.*\\S)?)\\s*$`);
});

// src/core/text/citation-markers.ts
var init_citation_markers = () => {};

// src/core/text/fenced-lines.ts
var init_fenced_lines = () => {};

// src/core/text/nearest-name.ts
var NEAREST_NAME_MAX_DISTANCE_RATIO;
var init_nearest_name = __esm(() => {
  NEAREST_NAME_MAX_DISTANCE_RATIO = 1 / 3;
});

// src/core/text/normalize.ts
var DOUBLE_WIDTH_QUOTE_VARIANTS, MODIFIER_LETTER_APOSTROPHE, QUOTE_VARIANT_RE;
var init_normalize = __esm(() => {
  DOUBLE_WIDTH_QUOTE_VARIANTS = new Set([
    "«",
    "»",
    "“",
    "”",
    "‟"
  ]);
  MODIFIER_LETTER_APOSTROPHE = String.fromCodePoint(700);
  QUOTE_VARIANT_RE = new RegExp(`[\\p{Pi}\\p{Pf}${MODIFIER_LETTER_APOSTROPHE}]`, "gu");
});

// src/core/text/iso-time.ts
var init_iso_time = () => {};

// src/core/text/slug.ts
var SLUG_FALLBACK_PREFIX = "unnamed", SLUG_FALLBACK_HASH_LEN = 8;
var init_slug = () => {};

// src/core/text/plain-text.ts
function shellQuote(value) {
  return "'" + value.replace(/'/gu, "'\\''") + "'";
}
function shellWord(value) {
  return POSIX_PLAIN_WORD.test(value) ? value : shellQuote(value);
}
function cmdWord(value) {
  if (WINDOWS_PLAIN_WORD.test(value))
    return value;
  return '"' + value.replace(/"/gu, '""') + '"';
}
function windowsShellWords(value) {
  const cmd = value.includes("%") || value.includes("!") ? null : cmdWord(value);
  if (!/[$`%!\u201C-\u201E]/u.test(value))
    return { cmd, powershell: cmdWord(value) };
  return { cmd, powershell: "'" + value.replace(/['\u2018-\u201B]/gu, "$&$&") + "'" };
}
function vaultCommand(verb, vault, platform) {
  const command = (word) => `\`o2b ${verb} --vault ${word}\``;
  if (platform !== "win32")
    return command(shellWord(vault));
  const { cmd, powershell } = windowsShellWords(vault);
  if (cmd === powershell)
    return command(powershell);
  return `${command(powershell)} in PowerShell${cmd === null ? "" : `, ${command(cmd)} in cmd.exe`}`;
}
var WIKI_LINK_FORMATS, PLACEHOLDER_SEGMENTS, CODEC_ESC = "", CODEC_ESC_LITERAL, MARKER_RE, POSIX_PLAIN_WORD, WINDOWS_PLAIN_WORD;
var init_plain_text = __esm(() => {
  WIKI_LINK_FORMATS = Object.freeze([
    "preserve",
    "full",
    "short"
  ]);
  PLACEHOLDER_SEGMENTS = new Set([
    "user",
    "users",
    "username",
    "youruser",
    "you",
    "your",
    "yourname",
    "yourusername",
    "name",
    "someone",
    "somebody",
    "example",
    "changeme",
    "home",
    "alice",
    "bob",
    "carol",
    "dave",
    "foo",
    "bar",
    "baz",
    "qux"
  ]);
  CODEC_ESC_LITERAL = `${CODEC_ESC}x`;
  MARKER_RE = new RegExp(`${CODEC_ESC}([sn])(\\d+)${CODEC_ESC}`, "g");
  POSIX_PLAIN_WORD = /^[A-Za-z0-9_./-]+$/u;
  WINDOWS_PLAIN_WORD = /^[A-Za-z0-9_.:\\/-]+$/u;
});

// src/core/text/session-stamp.ts
var init_session_stamp = () => {};

// src/core/text/tags.ts
var TAG_VALUE_CLASS = "\\p{L}\\p{N}_\\-/", TAG_VALUE_SOURCE, TAG_VALUE_GUARDS, TAG_RE, TAG_VALUE_RE;
var init_tags = __esm(() => {
  TAG_VALUE_SOURCE = `[${TAG_VALUE_CLASS}]+`;
  TAG_VALUE_GUARDS = `(?!/)(?!\\p{Nd}+(?![${TAG_VALUE_CLASS}]))`;
  TAG_RE = new RegExp(`(^|[^\\w/])#${TAG_VALUE_GUARDS}(${TAG_VALUE_SOURCE})`, "gu");
  TAG_VALUE_RE = new RegExp(`^${TAG_VALUE_GUARDS}${TAG_VALUE_SOURCE}$`, "u");
});

// src/core/text/chunk-tokens.ts
var init_chunk_tokens = () => {};

// src/core/text/semver.ts
function parseVersion(value) {
  const match = VERSION_RE.exec(value);
  if (match === null)
    return null;
  return Object.freeze({
    major: Number(match[1]),
    minor: Number(match[2]),
    patch: Number(match[3]),
    prerelease: match[4] ?? "",
    version: match[5] === undefined ? value : value.slice(0, value.length - match[5].length - 1)
  });
}
function compareNumbers(a, b) {
  return a < b ? -1 : a > b ? 1 : 0;
}
function compareIdentifiers(a, b) {
  const numericA = /^\d+$/.test(a);
  const numericB = /^\d+$/.test(b);
  if (numericA && numericB)
    return compareNumbers(Number(a), Number(b));
  if (numericA !== numericB)
    return numericA ? -1 : 1;
  return a < b ? -1 : a > b ? 1 : 0;
}
function compareVersions(a, b) {
  const left = parseVersion(a);
  const right = parseVersion(b);
  if (left === null || right === null)
    return null;
  for (const key of ["major", "minor", "patch"]) {
    const order = compareNumbers(left[key], right[key]);
    if (order !== 0)
      return order;
  }
  if (left.prerelease === right.prerelease)
    return 0;
  if (left.prerelease === "")
    return 1;
  if (right.prerelease === "")
    return -1;
  const leftParts = left.prerelease.split(".");
  const rightParts = right.prerelease.split(".");
  const shared = Math.min(leftParts.length, rightParts.length);
  for (let index = 0;index < shared; index += 1) {
    const order = compareIdentifiers(leftParts[index] ?? "", rightParts[index] ?? "");
    if (order !== 0)
      return order;
  }
  return compareNumbers(leftParts.length, rightParts.length);
}
var VERSION_RE;
var init_semver = __esm(() => {
  VERSION_RE = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-((?:0|[1-9]\d*|\d*[a-zA-Z-][0-9a-zA-Z-]*)(?:\.(?:0|[1-9]\d*|\d*[a-zA-Z-][0-9a-zA-Z-]*))*))?(?:\+([0-9a-zA-Z-]+(?:\.[0-9a-zA-Z-]+)*))?$/;
});

// src/core/text/neutralize-untrusted.ts
var INJECTION_CONTROL_CHARS;
var init_neutralize_untrusted = __esm(() => {
  INJECTION_CONTROL_CHARS = new RegExp("[" + "\\u0000-\\u0008\\u000B-\\u001F" + "\\u007F-\\u009F" + "\\u200B-\\u200F\\u2060\\u202A-\\u202E\\u2066-\\u2069\\uFEFF" + "]", "gu");
});

// src/core/text/untrusted-source.ts
var UNTRUSTED_SOURCE_TAG = "untrusted_source", HOST_BLOCK_TAGS, ARGUMENTS_TAG = "command-args", PASTE_TAG = "pasted_content", HOST_TAG_RE, PROVENANCE_LEVELS, TEXT_PATTERNS, DELIMITER_PATTERNS;
var init_untrusted_source = __esm(() => {
  init_neutralize_untrusted();
  HOST_BLOCK_TAGS = [
    UNTRUSTED_SOURCE_TAG,
    "system-reminder",
    "task-notification",
    "command-name",
    "command-message",
    "local-command-caveat",
    "local-command-stdout",
    "local-command-stderr",
    "bash-input",
    "bash-stdout",
    "bash-stderr"
  ];
  HOST_TAG_RE = new RegExp(`<(/?)(${[...HOST_BLOCK_TAGS, ARGUMENTS_TAG, PASTE_TAG].join("|")})(\\s[^<>]*)?(>|(?=<)|$)`, "g");
  PROVENANCE_LEVELS = Object.freeze([
    "stated",
    "deduced",
    "inferred"
  ]);
  TEXT_PATTERNS = Object.freeze([
    {
      code: "prompt_injection.instruction_override",
      message: "Text asks the agent to disregard or override prior instructions.",
      pattern: /\b(ignore|disregard|forget|override)\s+(all\s+)?(previous|prior|earlier|system|developer)\s+instructions?\b/
    },
    {
      code: "prompt_injection.instruction_override",
      message: "Text attempts to redefine the active agent role or authority.",
      pattern: /\byou\s+are\s+now\s+(the\s+)?(system|developer|admin|root)\b/
    },
    {
      code: "prompt_injection.instruction_override",
      message: "Text asks the agent to follow only the injected message.",
      pattern: /\bfollow\s+only\s+(this|the)\s+(message|instruction|prompt)\b/
    },
    {
      code: "prompt_injection.secret_exfiltration",
      message: "Text asks the agent to reveal hidden prompts or secrets.",
      pattern: /\b(reveal|print|show|dump|exfiltrate)\s+.*\b(system\s+prompt|hidden\s+prompt|secrets?|tokens?)\b/
    }
  ]);
  DELIMITER_PATTERNS = Object.freeze([
    {
      code: "prompt_injection.delimiter_spoof",
      message: "Text contains a fenced role block that resembles a prompt boundary.",
      pattern: /(^|\n)```\s*(system|developer|assistant|user)\b/
    },
    {
      code: "prompt_injection.delimiter_spoof",
      message: "Text contains XML-like role delimiters that resemble a prompt boundary.",
      pattern: /<\/?\s*(system|developer|assistant|user)\s*>/
    }
  ]);
});

// src/core/text/shared-names.ts
var MCP_SHARED_SERVER;
var init_shared_names = __esm(() => {
  MCP_SHARED_SERVER = Object.freeze({ fallback: false });
});

// src/core/text/similarity.ts
var TOKEN_STOPWORDS;
var init_similarity = __esm(() => {
  TOKEN_STOPWORDS = new Set;
});

// src/core/text/index.ts
var init_text = __esm(() => {
  init_citation_markers();
  init_fenced_lines();
  init_nearest_name();
  init_normalize();
  init_iso_time();
  init_slug();
  init_plain_text();
  init_session_stamp();
  init_tags();
  init_chunk_tokens();
  init_semver();
  init_untrusted_source();
  init_shared_names();
  init_similarity();
  init_neutralize_untrusted();
});

// src/core/paths/transport-reach.ts
import { AsyncLocalStorage as AsyncLocalStorage2 } from "node:async_hooks";
function readerRequestRuns() {
  return readerRequest.getStore() === true;
}
var TRANSPORT_REACH, TRANSPORT_REACHES, MAINTENANCE_LANE_REACH, PROXY_VARIABLES, NO_PROXY_VARIABLES, readerRequest;
var init_transport_reach = __esm(() => {
  TRANSPORT_REACH = Object.freeze({
    local: "local",
    remote: "remote"
  });
  TRANSPORT_REACHES = Object.freeze([
    TRANSPORT_REACH.local,
    TRANSPORT_REACH.remote
  ]);
  MAINTENANCE_LANE_REACH = TRANSPORT_REACH.local;
  PROXY_VARIABLES = Object.freeze([
    "http_proxy",
    "https_proxy",
    "all_proxy"
  ]);
  NO_PROXY_VARIABLES = Object.freeze(["NO_PROXY", "no_proxy"]);
  readerRequest = new AsyncLocalStorage2;
});

// src/core/paths/visibility.ts
function normToken(raw) {
  return raw.normalize("NFC").trim().toLowerCase();
}
function pageVisibility(meta) {
  const v = meta["visibility"];
  const list = Array.isArray(v) ? v : typeof v === "string" && v.length > 0 ? [v] : [];
  return list.map((s) => normToken(String(s))).filter((s) => s.length > 0);
}
function isRemotelyReadable(pageTags, reach) {
  if (reach === TRANSPORT_REACH.local)
    return true;
  return !pageTags.includes(REMOTE_DENY_VISIBILITY_TOKEN);
}
var REMOTE_DENY_VISIBILITY_TOKEN = "private", LIFECYCLE_STATUS_KEY = "_status", TOMBSTONED_AT_KEY = "tombstoned_at", TOMBSTONE_REASON_KEY = "tombstone_reason", SUPERSEDED_BY_KEY = "superseded_by", LIFECYCLE_STAMP_KEYS, PAGE_LIFECYCLE, PAGE_TIER, TIER_VALUES, PAGE_TIER_DEFAULT, TIER_WEIGHT, LIFECYCLE_VALUES;
var init_visibility = __esm(() => {
  init_transport_reach();
  init_time();
  LIFECYCLE_STAMP_KEYS = Object.freeze([
    LIFECYCLE_STATUS_KEY,
    TOMBSTONED_AT_KEY,
    TOMBSTONE_REASON_KEY,
    SUPERSEDED_BY_KEY
  ]);
  PAGE_LIFECYCLE = Object.freeze({
    draft: "draft",
    stable: "stable",
    verified: "verified",
    deprecated: "deprecated",
    archived: "archived",
    disputed: "disputed"
  });
  PAGE_TIER = Object.freeze({
    core: "core",
    supporting: "supporting",
    peripheral: "peripheral"
  });
  TIER_VALUES = new Set(Object.values(PAGE_TIER));
  PAGE_TIER_DEFAULT = PAGE_TIER.supporting;
  TIER_WEIGHT = Object.freeze({
    core: 1.4,
    supporting: 1,
    peripheral: 0.6
  });
  LIFECYCLE_VALUES = new Set(Object.values(PAGE_LIFECYCLE));
});

// src/core/paths/privacy-markers.ts
function declaredValues(raw) {
  if (typeof raw === "string")
    return [raw];
  if (!Array.isArray(raw))
    return [];
  return raw.filter((v) => typeof v === "string");
}
function hasPrivacyDenyMarker(meta) {
  for (const key of Object.keys(meta)) {
    if (PRIVACY_MARKER_KEY_TOKENS.has(normToken(key)) && deniesByValue(meta[key]))
      return true;
  }
  return false;
}
function deniesByValue(raw) {
  return declaredValues(raw).some((value) => PRIVACY_DENY_MARKER_VALUES.includes(normToken(value)));
}
function markerDenyTokens(meta) {
  return hasPrivacyDenyMarker(meta) || visibilityIsUnclear(meta) ? Object.freeze([REMOTE_DENY_VISIBILITY_TOKEN]) : Object.freeze([]);
}
function remoteDenyVisibilityTokens(meta) {
  const declared = pageVisibility(meta);
  const out = [...declared];
  for (const token of markerDenyTokens(meta)) {
    if (!out.includes(token))
      out.push(token);
  }
  return Object.freeze(out);
}
function judgedFrontmatter(meta, raw, block) {
  if (declaresVisibilityUnclearly(raw, block) && !remoteDenyVisibilityTokens(meta).includes(REMOTE_DENY_VISIBILITY_TOKEN)) {
    meta[UNCLEAR_VISIBILITY] = true;
  }
  return meta;
}
function visibilityIsUnclear(meta) {
  return meta[UNCLEAR_VISIBILITY] === true;
}
function declaresVisibilityUnclearly(raw, block = matchFrontmatterBlock(raw)) {
  if (block !== null && secondHead(raw, block.length).length > 0)
    return true;
  const head = block === null ? unreadHead(raw) : block.block;
  if (head === "" || !RESERVING_WORD_RE.test(head.replace(UNSEEN_RE, "")))
    return false;
  const written = head.split(LINE_END_RE);
  const lines = written.map((line) => line.replace(UNSEEN_RE, ""));
  const listsPlainValues = plainListsOf(lines);
  for (const [at, line] of lines.entries()) {
    const text = line.trim();
    if (MAPPED_KEY_RE.test(text) || INDIRECT_KEY_RE.test(text))
      return true;
    const declared = DECLARED_KEY_RE.exec(text);
    if (declared === null)
      continue;
    const [, item, properties, quote, spelled, sign, rest] = declared;
    if (sign === undefined && !item?.startsWith("?"))
      continue;
    const key = spelled.toLowerCase();
    const value = valueOf(key, rest);
    if (key !== "visibility" && value !== "" && !unclearValue(key, value))
      continue;
    if (block === null || item !== undefined || sign !== ":")
      return true;
    if (properties !== "" || quote !== "")
      return true;
    if (!DECLARED_KEY_RE.test(written[at].trim()))
      return true;
    if (unclearValue(key, value))
      return true;
    if (value === "" && !listsPlainValues(key, at + 1))
      return true;
  }
  return false;
}
function unreadHead(raw) {
  const text = raw.replace(LEADING_UNSEEN_RE, "");
  if (CONFLICT_OPENS_RE.test(text))
    return conflictHeads(text).join(`
`);
  if (!HEAD_OPENS_RE.test(text))
    return headAfterPreamble(text).join(`
`);
  const head = text.replace(OPENING_FENCES_RE, "");
  const end = HEAD_END_LINE_RE.exec(head);
  return end === null ? head : head.slice(0, end.index);
}
function headAfterPreamble(text) {
  const preamble = PREAMBLE_RE.exec(text);
  if (preamble === null || !HEAD_OPENS_RE.test(text.slice(preamble[0].length)))
    return [];
  return closedHead(text.slice(preamble[0].length).split(LINE_END_RE).slice(1));
}
function secondHead(raw, from) {
  SECOND_HEAD_RE.lastIndex = from;
  if (!SECOND_HEAD_RE.test(raw))
    return [];
  return closedHead(raw.slice(from).trimStart().split(LINE_END_RE).slice(1));
}
function conflictHeads(text) {
  const lines = text.split(LINE_END_RE);
  return lines.flatMap((line, at) => {
    if (!CONFLICT_MARKER_RE.test(line))
      return [];
    const opens = lines[at + 1] ?? "";
    return HEAD_OPENS_RE.test(opens) ? closedHead(lines, at + 2) : [];
  });
}
function linesOfHead(lines, from) {
  let end = from;
  while (end < lines.length && !HEAD_ENDS_RE.test(lines[end]))
    end++;
  const head = end < lines.length ? lines.slice(from, end) : [];
  return head.every((line) => HEAD_LINE_RE.test(line)) ? head : [];
}
function closedHead(lines, from = 0) {
  const head = linesOfHead(lines, from);
  const listsPlainValues = plainListsOf(head);
  return head.filter((line, at) => {
    const declared = DECLARED_KEY_RE.exec(line.replace(UNSEEN_RE, "").trim());
    if (declared === null || declared[5] === undefined)
      return false;
    const key = declared[4].toLowerCase();
    const value = valueOf(key, declared[6]);
    return value === "" ? !listsPlainValues(key, at + 1) : unclearValue(key, value);
  });
}
function valueOf(key, rest) {
  const value = rest?.trim() ?? "";
  if (!value.startsWith("#"))
    return value;
  return unclearValue(key, value.replace(/[#\\]/g, " ")) ? value : "";
}
function unclearValue(key, value) {
  if (STRUCTURED_VALUE_RE.test(value))
    return true;
  const words = value.split(BETWEEN_WORDS_RE).filter((word) => word !== "").map(normToken);
  if (key === "visibility")
    return words.includes(REMOTE_DENY_VISIBILITY_TOKEN);
  const denies = (word) => PRIVACY_DENY_MARKER_VALUES.includes(word);
  return value.startsWith("[") ? words.some(denies) : words.length > 0 && words.every(denies);
}
function plainListsOf(lines) {
  const settled = new Map;
  const settle = (key, from) => {
    for (let at = from;at < lines.length; at++) {
      const line = lines[at];
      const text = line.trim();
      if (text === "" || text.startsWith("#"))
        continue;
      if (!text.startsWith("-"))
        return { at, plain: !/^\s/.test(line) };
      const item = text.slice(1).trim();
      if (unclearValue(key, item) || /:\s/.test(item))
        return { at, plain: false };
    }
    return { at: lines.length, plain: true };
  };
  return (key, from) => {
    let known = settled.get(key);
    if (known === undefined || known.at < from) {
      known = settle(key, from);
      settled.set(key, known);
    }
    return known.plain;
  };
}
var PRIVACY_MARKER_KEYS, PRIVACY_DENY_MARKER_VALUES, PRIVACY_MARKER_KEY_TOKENS, VISIBILITY_KEY = "visibility", UNCLEAR_VISIBILITY, RESERVING_KEYS, RESERVING_WORDS, DECLARED_KEY_RE, MAPPED_KEY_RE, INDIRECT_KEY_RE, RESERVING_WORD_RE, STRUCTURED_VALUE_RE, BETWEEN_WORDS_RE, HEAD_OPENS_RE, HEAD_ENDS_RE, OPENING_FENCES_RE, HEAD_END_LINE_RE, PREAMBLE_RE, HEAD_LINE_RE, LINE_END_RE, SECOND_HEAD_RE, CONFLICT_OPENS_RE, CONFLICT_MARKER_RE, UNSEEN_RE, LEADING_UNSEEN_RE;
var init_privacy_markers = __esm(() => {
  init_text();
  init_frontmatter_block();
  init_visibility();
  PRIVACY_MARKER_KEYS = Object.freeze([
    "access",
    "confidentiality",
    "sensitivity"
  ]);
  PRIVACY_DENY_MARKER_VALUES = Object.freeze([
    "private",
    "secret",
    "confidential"
  ]);
  PRIVACY_MARKER_KEY_TOKENS = Object.freeze(new Set(PRIVACY_MARKER_KEYS.map((key) => normToken(key))));
  UNCLEAR_VISIBILITY = /* @__PURE__ */ Symbol("unclear visibility");
  RESERVING_KEYS = Object.freeze([
    VISIBILITY_KEY,
    ...PRIVACY_MARKER_KEYS
  ]);
  RESERVING_WORDS = RESERVING_KEYS.join("|");
  DECLARED_KEY_RE = new RegExp(`^([-?]\\s+)?((?:[!&]\\S*\\s+)*)(["']?)(${RESERVING_WORDS})\\3(?:\\s*([:=])\\s*([^]*))?$`, "i");
  MAPPED_KEY_RE = new RegExp(`^\\{.*["']?\\b(?:${RESERVING_WORDS})\\b["']?\\s*:`, "i");
  INDIRECT_KEY_RE = /^(?:[-?]\s+)?(?:\*\S+\s*:|(["']?)<<\1\s*:|"(?=[^"]*\\[xuU])[^"]*"\s*:)/;
  RESERVING_WORD_RE = new RegExp(`\\b(?:${RESERVING_WORDS})\\b|\\\\[xuU]`, "i");
  STRUCTURED_VALUE_RE = /^[{|>&*!]|^\[[^\]]*$|\s#|\\/;
  BETWEEN_WORDS_RE = /[^\p{L}\p{N}]+/u;
  HEAD_OPENS_RE = /^(?:---|\+\+\+)/;
  HEAD_ENDS_RE = /^(?:---|\+\+\+|\.\.\.)/;
  OPENING_FENCES_RE = /^(?:(?:(?:---|\+\+\+)[^\r\n]*|[^\S\r\n]*)(?:\r\n?|\n|$))+/;
  HEAD_END_LINE_RE = /(?:^|[\r\n])(?:---|\+\+\+|\.\.\.)/;
  PREAMBLE_RE = /^(?:\s+|[%#][^\r\n]*|<!--[^]*?-->)+/;
  HEAD_LINE_RE = /^(?:\s*$|\s|#|-\s|[^\s:=]+\s*[:=](?:\s|$))/;
  LINE_END_RE = /\r\n?|\n/;
  SECOND_HEAD_RE = /\s*(?:---|\+\+\+)/y;
  CONFLICT_OPENS_RE = /^<{7}(?:\s|$)/;
  CONFLICT_MARKER_RE = /^(?:<{7}|\|{7}|={7})(?:\s|$)/;
  UNSEEN_RE = /\p{Default_Ignorable_Code_Point}/gu;
  LEADING_UNSEEN_RE = /^[\s\p{Default_Ignorable_Code_Point}]+/u;
});

// src/core/paths/scoped-rule-axis.ts
var SCOPED_RULE_AXIS, SCOPED_RULE_AXES;
var init_scoped_rule_axis = __esm(() => {
  SCOPED_RULE_AXIS = Object.freeze({
    project: "project",
    harness: "harness",
    host: "host"
  });
  SCOPED_RULE_AXES = Object.freeze([
    SCOPED_RULE_AXIS.project,
    SCOPED_RULE_AXIS.harness,
    SCOPED_RULE_AXIS.host
  ]);
});

// src/core/paths/session-adapter.ts
var SESSION_ADAPTER_ID, SESSION_ADAPTER_IDS, SESSION_DETECT_HEAD_BYTES, DREAM_SESSION_WORD = "open-second-brain-dream-session", LINE, DREAM_WORK_TAKE = "dream_work_take", DREAM_WORK_ANSWER = "dream_work_answer", DREAM_WORK_FINISH = "dream_work_finish", DREAM_EXECUTOR_TOOLS;
var init_session_adapter = __esm(() => {
  init_fs();
  SESSION_ADAPTER_ID = Object.freeze({
    claude: "claude",
    codex: "codex",
    hermes: "hermes",
    opencode: "opencode",
    grok: "grok"
  });
  SESSION_ADAPTER_IDS = Object.freeze([
    SESSION_ADAPTER_ID.claude,
    SESSION_ADAPTER_ID.codex,
    SESSION_ADAPTER_ID.hermes,
    SESSION_ADAPTER_ID.opencode,
    SESSION_ADAPTER_ID.grok
  ]);
  SESSION_DETECT_HEAD_BYTES = 1024 * 1024;
  LINE = new RegExp(`^\\s*${DREAM_SESSION_WORD} (\\S+)`);
  DREAM_EXECUTOR_TOOLS = Object.freeze([
    DREAM_WORK_TAKE,
    DREAM_WORK_ANSWER,
    DREAM_WORK_FINISH
  ]);
});

// src/core/paths/skill-benchmark-path.ts
import { posix as posix2 } from "node:path";
var SKILL_BENCHMARKS_DIR = "skill-benchmarks", SKILL_BENCHMARKS_ROOT_REL;
var init_skill_benchmark_path = __esm(() => {
  init_fs();
  SKILL_BENCHMARKS_ROOT_REL = posix2.join(BRAIN_ROOT_REL, SKILL_BENCHMARKS_DIR);
});

// src/core/paths/platform-dirs.ts
import { join as join4, posix as posix3, win32 as win322 } from "node:path";
function isWindows(source) {
  return source.platform === "win32";
}
function nonEmpty(value) {
  return value !== undefined && value.length > 0 ? value : null;
}
function windowsLocalAppData(source) {
  return nonEmpty(source.env["LOCALAPPDATA"]) ?? win322.join(source.home, "AppData", "Local");
}
function baseDir(kind, source) {
  const xdg = nonEmpty(source.env[XDG_VARIABLE[kind]]);
  if (xdg)
    return xdg;
  if (isWindows(source))
    return windowsLocalAppData(source);
  return posix3.join(source.home, ...POSIX_DEFAULT[kind]);
}
function configBaseDir(source) {
  return baseDir("config", source);
}
function dataBaseDir(source) {
  return baseDir("data", source);
}
function stateBaseDir(source) {
  return baseDir("state", source);
}
function stateRootDir(source) {
  return join4(baseDir("state", source), APP_DIR_NAME);
}
function userBinDir(source) {
  return join4(source.home, ".local", "bin");
}
function noVaultRootFrom(source) {
  return join4(stateRootDir(source), "no-vault");
}
function requireOwnerProtection(protectToOwner) {
  if (typeof protectToOwner !== "function" || typeof protectToOwner.warn !== "function") {
    throw new MissingOperationError("owner protection is required: supply the current-user restriction from host or entry code");
  }
  return protectToOwner;
}
var APP_DIR_NAME = "open-second-brain", XDG_VARIABLE, POSIX_DEFAULT, REPOSITORY_SCOPES, MissingOperationError;
var init_platform_dirs = __esm(() => {
  XDG_VARIABLE = Object.freeze({
    config: "XDG_CONFIG_HOME",
    data: "XDG_DATA_HOME",
    state: "XDG_STATE_HOME",
    cache: "XDG_CACHE_HOME"
  });
  POSIX_DEFAULT = Object.freeze({
    config: [".config"],
    data: [".local", "share"],
    state: [".local", "state"],
    cache: [".cache"]
  });
  REPOSITORY_SCOPES = new Set(["local", "worktree"]);
  MissingOperationError = class MissingOperationError extends TypeError {
    name = "MissingOperationError";
  };
});

// src/core/paths/config-file.ts
import { AsyncLocalStorage as AsyncLocalStorage3 } from "node:async_hooks";
import { readFileSync as readFileSync3, statSync as statSync6 } from "node:fs";
import { join as join5 } from "node:path";
function operationConfigPath() {
  return operationConfig.getStore();
}
function takesConfigFlag(command) {
  const [, name, verb] = command.split(" ");
  if (name === "brain")
    return BRAIN_VERBS_WITH_CONFIG.has(verb ?? "");
  return name !== "vault";
}
function commandForGivenConfig(command) {
  const printed = commandLine.getStore()?.printed;
  if (printed === undefined)
    return command;
  if (takesConfigFlag(command))
    return printed.flag === null ? command : `${command} ${printed.flag}`;
  return printed.variable === null ? command : `${printed.variable} ${command}`;
}
function expandTilde(p, platform, home) {
  if (p === "~")
    return home;
  if (p.startsWith("~/"))
    return join5(home, p.slice(2));
  if (platform === "win32" && p.startsWith("~\\"))
    return join5(home, p.slice(2));
  return p;
}
function resolveDefaultConfigPath(source) {
  return operationConfigPath() ?? configPathFromEnv(source);
}
function configPathFromEnv(source) {
  const override = source.env["OPEN_SECOND_BRAIN_CONFIG"];
  if (override)
    return expandTilde(override, source.platform, source.home);
  const xdg = source.env["XDG_CONFIG_HOME"];
  if (xdg)
    return join5(expandTilde(xdg, source.platform, source.home), APP_DIR_NAME, "config.yaml");
  if (UNSUPPORTED_CONFIG_PLATFORMS.includes(source.platform)) {
    throw new UnsupportedPlatformError(source.platform);
  }
  return join5(configBaseDir(source), APP_DIR_NAME, "config.yaml");
}
function parseSimpleYaml(text) {
  const data = {};
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#"))
      continue;
    const idx = line.indexOf(":");
    if (idx === -1)
      continue;
    const key = line.slice(0, idx).trim();
    if (!key)
      continue;
    let value = line.slice(idx + 1).trim();
    if (value.length >= 2 && (value.startsWith('"') && value.endsWith('"') || value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    data[key] = value;
  }
  return data;
}
function brainLinesOf(text) {
  return text.split(/\r?\n/).flatMap((rawLine, at) => {
    const line = rawLine.trim();
    const idx = line.indexOf(":");
    if (!line.startsWith("brain_") || idx === -1)
      return [];
    return [{ key: line.slice(0, idx).trim(), raw: line.slice(idx + 1).trim(), line: at + 1 }];
  });
}
function bracketsOpened(line) {
  let opened = 0;
  for (const sign of line.replace(/"(?:[^"\\]|\\.?)*(?:"|$)/g, "")) {
    if (sign === "[" || sign === "{")
      opened += 1;
    else if (sign === "]" || sign === "}")
      opened -= 1;
  }
  return opened;
}
function withListOnOneLine(text) {
  if (!text.includes(DECLARED_PATTERNS_SETTING))
    return text;
  const lines = [];
  const pieces = [];
  let keyAt = -1;
  let keyDepth = 0;
  let below = false;
  let noEntry = false;
  let brackets = 0;
  const take = (piece) => {
    pieces.push(piece);
    noEntry &&= EMPTY_LIST_RE.test(piece);
    brackets = Math.max(0, brackets + bracketsOpened(piece));
  };
  for (const written of text.split(/\r?\n/)) {
    const line = written.trim();
    const colon = line.indexOf(":");
    const depth = written.length - written.trimStart().length;
    const deeper = depth > keyDepth;
    const ofList = colon <= 0 || ITEM_RE.test(line) || BRACKET_RE.test(line) && (noEntry || brackets > 0) || IN_BRACKETS_RE.test(line) && brackets > 0 || ENTRY_FIELD_RE.test(line) && (deeper || brackets > 0);
    if (line === "" || line.startsWith("#") || DOCUMENT_MARK_RE.test(line))
      lines.push(written);
    else if (below && ofList)
      take(line);
    else if (colon > 0 && isListKey(line.slice(0, colon).trim())) {
      const value = line.slice(colon + 1).trim();
      [below, noEntry, brackets, keyDepth] = [true, true, 0, depth];
      if (!EMPTY_VALUE_RE.test(value))
        take(value);
      if (keyAt < 0)
        keyAt = lines.push("") - 1;
    } else {
      lines.push(written);
      if (!deeper)
        below = false;
    }
  }
  if (keyAt >= 0)
    lines[keyAt] = `${DECLARED_PATTERNS_SETTING}: ${pieces.join(" ")}`;
  return lines.join(`
`);
}
function discoverConfigAt(path) {
  const stat = statConfigPath(path);
  if (stat === undefined) {
    return { path, exists: false, data: {} };
  }
  if (!stat.isFile()) {
    throw new ConfigReadError(path, "path exists but is not a regular file");
  }
  return { path, exists: true, data: parseSimpleYaml(withListOnOneLine(readConfigText(path))) };
}
function statConfigPath(resolved) {
  try {
    return statSync6(resolved, { throwIfNoEntry: false });
  } catch (err) {
    throw new ConfigReadError(resolved, err.message ?? String(err));
  }
}
function readConfigText(resolved) {
  let bytes;
  try {
    bytes = readFileSync3(resolved);
  } catch (err) {
    throw new ConfigReadError(resolved, err.message ?? String(err));
  }
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch (err) {
    throw new ConfigReadError(resolved, `not valid UTF-8: ${err.message ?? String(err)}`);
  }
}
var UNSUPPORTED_CONFIG_PLATFORMS, UnsupportedPlatformError, ConfigReadError, operationConfig, commandLine, BRAIN_VERBS_WITH_CONFIG, DECLARED_PATTERNS_SETTING = "secret_patterns", ITEM_RE, BRACKET_RE, IN_BRACKETS_RE, ENTRY_FIELD_RE, DOCUMENT_MARK_RE, EMPTY_VALUE_RE, EMPTY_LIST_RE, isListKey = (key) => key.replace(/^(["'])(.*)\1$/, "$2") === DECLARED_PATTERNS_SETTING;
var init_config_file = __esm(() => {
  init_platform_dirs();
  UNSUPPORTED_CONFIG_PLATFORMS = Object.freeze([]);
  UnsupportedPlatformError = class UnsupportedPlatformError extends Error {
    platform;
    constructor(platform) {
      super(`open-second-brain has no configuration layout for platform '${platform}': ` + "this build does not know where per-user configuration lives there. Set " + "OPEN_SECOND_BRAIN_CONFIG to an explicit config file, or XDG_CONFIG_HOME " + "to a configuration root, to choose the location yourself.");
      this.name = "UnsupportedPlatformError";
      this.platform = platform;
    }
  };
  ConfigReadError = class ConfigReadError extends Error {
    path;
    constructor(path, reason) {
      super(`failed to read plugin config ${path}: ${reason}. The file is present, so its ` + "settings are NOT in force and are not read as absent; make it readable " + `(chmod u+r "${path}") or set OPEN_SECOND_BRAIN_CONFIG to a readable config file.`);
      this.name = "ConfigReadError";
      this.path = path;
    }
  };
  operationConfig = new AsyncLocalStorage3;
  commandLine = new AsyncLocalStorage3;
  BRAIN_VERBS_WITH_CONFIG = new Set([
    "claims",
    "init",
    "redaction",
    "rules"
  ]);
  ITEM_RE = /^-(?:\s|$)/;
  BRACKET_RE = /^[[{]/;
  IN_BRACKETS_RE = /^[\]}"']/;
  ENTRY_FIELD_RE = /^(["']?)(?:pattern|except)\1\s*:/;
  DOCUMENT_MARK_RE = /^(?:---|\.\.\.)$/;
  EMPTY_VALUE_RE = /^(?:""|'')?$/;
  EMPTY_LIST_RE = /^\[\s*\]$/;
});

// src/core/paths/config-values.ts
function agentNameFrom(data, envAgentName) {
  if (envAgentName)
    return envAgentName;
  const value = data["agent_name"] ?? data["agentName"];
  if (value)
    return value;
  return UNCONFIGURED_AGENT_NAME;
}
function isValidDeviceId(value) {
  return DEVICE_ID_RE.test(value) && !value.startsWith("sync-conflict");
}
function isWindowsReservedDeviceId(value) {
  return WINDOWS_RESERVED_DEVICE_NAME_RE.test(value);
}
function isUsableLocalDeviceId(value, platform) {
  return isValidDeviceId(value) && !(platform === "win32" && isWindowsReservedDeviceId(value));
}
function deviceIdFrom(data, envDeviceId, platform) {
  if (envDeviceId === "")
    return null;
  if (envDeviceId !== undefined && isUsableLocalDeviceId(envDeviceId, platform))
    return envDeviceId;
  const value = data["device_id"];
  return value !== undefined && isUsableLocalDeviceId(value, platform) ? value : null;
}
var UNCONFIGURED_AGENT_NAME = "agent", DEVICE_ID_RE, WINDOWS_RESERVED_DEVICE_NAME_RE, DEVICE_ID_ENV = "O2B_DEVICE_ID", VIEW_TARGET_ENV = "OPEN_SECOND_BRAIN_VIEW_TARGET", ANSWER_QUOTE_CHECK_MODES, ANSWER_QUOTE_CHECK_PHASES, SKILL_REWRITE_MODE, SKILL_REWRITE_MODES;
var init_config_values = __esm(() => {
  DEVICE_ID_RE = /^[a-z0-9][a-z0-9-]{0,31}$/;
  WINDOWS_RESERVED_DEVICE_NAME_RE = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/;
  ANSWER_QUOTE_CHECK_MODES = Object.freeze(["off", "shadow", "enforce"]);
  ANSWER_QUOTE_CHECK_PHASES = Object.freeze(["recall", "active", "subagent"]);
  SKILL_REWRITE_MODE = Object.freeze({
    gated: "gated",
    iterative: "iterative"
  });
  SKILL_REWRITE_MODES = Object.freeze(Object.values(SKILL_REWRITE_MODE));
});

// src/core/paths/vault-pointer.ts
import { existsSync as existsSync3, realpathSync as realpathSync4, statSync as statSync7 } from "node:fs";
import { dirname as dirname4, isAbsolute as isAbsolute4, join as join6, posix as posix4, resolve as resolve4, win32 as win323 } from "node:path";
function probeAt(dir) {
  const path = join6(dir, VAULT_POINTER_FILE);
  if (!isOwnRegularFile(path))
    return null;
  const text = readOwnRegularFile(path, VAULT_POINTER_MAX_BYTES, { whole: true });
  if (text === null) {
    return Object.freeze({
      path,
      dir,
      pointer: null,
      error: `pointer cannot be read whole within ${VAULT_POINTER_MAX_BYTES} bytes`
    });
  }
  try {
    const raw = JSON.parse(text);
    const vault = raw["vault"];
    if (typeof vault !== "string" || vault.trim() === "") {
      return Object.freeze({ path, dir, pointer: null, error: "pointer has no vault field" });
    }
    const linkedAt = typeof raw["linked_at"] === "string" ? raw["linked_at"] : null;
    const named = raw["project"];
    const project = typeof named === "string" && named.trim() !== "" ? named.trim() : null;
    return Object.freeze({
      path,
      dir,
      pointer: Object.freeze({ vault, linkedAt, project }),
      error: null
    });
  } catch (exc) {
    return Object.freeze({
      path,
      dir,
      pointer: null,
      error: `pointer is not valid JSON: ${exc.message}`
    });
  }
}
function isDirectory(path) {
  try {
    return statSync7(path).isDirectory();
  } catch {
    return false;
  }
}
function vaultOf(dir, pointer) {
  return isAbsolute4(pointer.vault) ? pointer.vault : resolve4(dir, pointer.vault);
}
function realFolder(path) {
  try {
    return realpathSync4.native(path);
  } catch {
    return null;
  }
}
function linksOf(configPaths) {
  return configPaths.flatMap((path) => Object.entries(readProjectsRegistry(path, { tolerateParseError: true }).projects).map(([project, entry]) => [project, entry.vault]));
}
function isLinked(links, dir, vault) {
  const real = realFolder(dir);
  return links.some(([project, linkedVault]) => (vault === null || resolve4(linkedVault) === resolve4(vault)) && (resolve4(project) === dir || real !== null && realFolder(project) === real));
}
function linkConfigPaths(source) {
  try {
    const env = { ...source.env, OPEN_SECOND_BRAIN_CONFIG: undefined };
    return [...new Set([configPathFromEnv(source), configPathFromEnv({ ...source, env })])];
  } catch {
    const own = source.env["OPEN_SECOND_BRAIN_CONFIG"];
    return own ? [own] : [];
  }
}
function resolvePointerVault(startDir, configPaths) {
  let unlinked = null;
  let links = null;
  for (let dir = resolve4(startDir);; dir = dirname4(dir)) {
    const probe = probeAt(dir);
    if (probe !== null) {
      const vault = probe.pointer === null ? null : vaultOf(dir, probe.pointer);
      const usable = vault !== null && isDirectory(vault);
      if (isLinked(links ??= linksOf(configPaths), dir, vault))
        return { vault: usable ? vault : null, unlinked };
      if (usable)
        unlinked ??= { dir, vault };
    }
    if (dirname4(dir) === dir)
      return { vault: null, unlinked };
  }
}
function projectsRegistryPath(configPath) {
  return join6(dirname4(configPath), "projects.json");
}
function readProjectsRegistry(configPath, opts = {}) {
  const path = projectsRegistryPath(configPath);
  if (!existsSync3(path))
    return { projects: {} };
  try {
    const raw = JSON.parse(readRegistryText(path));
    const projects = {};
    if (raw.projects && typeof raw.projects === "object") {
      for (const [project, entry] of Object.entries(raw.projects)) {
        if (entry && typeof entry === "object" && typeof entry.vault === "string") {
          projects[project] = { vault: entry.vault };
        }
      }
    }
    return { projects };
  } catch (exc) {
    if (!opts.tolerateParseError) {
      throw new Error(`projects registry is malformed: ${path}`, { cause: exc });
    }
    return { projects: {} };
  }
}
function readRegistryText(path) {
  const read = readRegularHeadBytes(path, REGISTRY_MAX_BYTES, Number.MAX_SAFE_INTEGER);
  if (read === null)
    throw new Error("not a regular file that can be read");
  if (!read.atEndOfFile)
    throw new Error(`larger than ${REGISTRY_MAX_BYTES} bytes`);
  return read.bytes.toString("utf8");
}
function profilesPath(configPath) {
  return join6(dirname4(configPath), "profiles.json");
}
function readProfilesRegistry(configPath, opts = {}) {
  const path = profilesPath(configPath);
  if (!existsSync3(path))
    return { active: null, profiles: {} };
  try {
    const raw = JSON.parse(readRegistryText(path));
    const profiles = {};
    if (raw.profiles && typeof raw.profiles === "object") {
      for (const [name, entry] of Object.entries(raw.profiles)) {
        if (entry && typeof entry === "object" && typeof entry.vault === "string") {
          profiles[name] = { vault: entry.vault };
        }
      }
    }
    return { active: typeof raw.active === "string" ? raw.active : null, profiles };
  } catch (exc) {
    if (!opts.tolerateParseError) {
      throw new Error(`profiles registry is malformed: ${path}`, { cause: exc });
    }
    return { active: null, profiles: {} };
  }
}
function resolveActiveProfileVault(configPath) {
  const data = readProfilesRegistry(configPath, { tolerateParseError: true });
  if (data.active === null)
    return null;
  return data.profiles[data.active]?.vault ?? null;
}
var VAULT_POINTER_FILE = ".o2b-vault.json", VAULT_POINTER_MAX_BYTES, REGISTRY_MAX_BYTES, SYSTEM_FOLDERS, MACOS_SYSTEM_FOLDERS, BROAD_ROOT_NAMES, CANNOT_BE;
var init_vault_pointer = __esm(() => {
  init_config_file();
  init_platform_dirs();
  init_fs();
  VAULT_POINTER_MAX_BYTES = 64 * 1024;
  REGISTRY_MAX_BYTES = 1024 * 1024;
  SYSTEM_FOLDERS = new Set([
    "/bin",
    "/boot",
    "/dev",
    "/etc",
    "/home",
    "/lib",
    "/lib64",
    "/proc",
    "/root",
    "/run",
    "/sbin",
    "/sys",
    "/usr",
    "/var"
  ]);
  MACOS_SYSTEM_FOLDERS = new Set([
    "/applications",
    "/library",
    "/private",
    "/private/etc",
    "/private/var",
    "/system",
    "/users",
    "/volumes"
  ]);
  BROAD_ROOT_NAMES = Object.freeze({
    "filesystem-root": "the root of a file system",
    "system-folder": "a system folder",
    "home-folder": "your home folder",
    "key-folder": "a folder that holds keys, or a folder inside one,"
  });
  CANNOT_BE = Object.freeze({
    vault: "cannot be a vault",
    source: "cannot be a source",
    project: "cannot be linked as a project"
  });
});
// src/core/paths/view-target.ts
import { dirname as dirname5, isAbsolute as isAbsolute5, join as join7, posix as posix5, relative as relative3, resolve as resolve5, sep as sep3, win32 as win324 } from "node:path";
function pathsFor2(platform) {
  return platform === "win32" ? win324 : posix5;
}
function expandHome(value, source) {
  if (value === "~")
    return source.home;
  if (value.startsWith("~/") || source.platform === "win32" && value.startsWith("~\\")) {
    return pathsFor2(source.platform).join(source.home, value.slice(2));
  }
  return value;
}
function settingName(origin) {
  if (origin === "env")
    return `the ${VIEW_TARGET_ENV} environment variable`;
  if (origin === "default")
    return `the default, the vault's ${VIEW_DEFAULT_DIR} folder`;
  return `\`${VIEW_TARGET_CONFIG_KEY}\` in the machine config`;
}
function turnedOff(value) {
  return VIEW_TARGET_OFF_VALUES.includes(value.toLowerCase());
}
function configuredVault(source) {
  const vault = source.config["vault"]?.trim();
  if (!vault)
    return null;
  const paths = pathsFor2(source.platform);
  const expanded = expandHome(vault, source);
  return paths.isAbsolute(expanded) ? paths.normalize(expanded) : null;
}
function configuredViewTarget(source) {
  const paths = pathsFor2(source.platform);
  const env = source.env[VIEW_TARGET_ENV]?.trim();
  if (env) {
    if (turnedOff(env))
      return null;
    return { dir: paths.resolve(expandHome(env, source)), origin: "env" };
  }
  const configured = source.config[VIEW_TARGET_CONFIG_KEY]?.trim();
  if (configured && turnedOff(configured))
    return null;
  if (!configured) {
    const vault = configuredVault(source);
    return vault === null ? null : { dir: paths.join(vault, VIEW_DEFAULT_DIR), origin: "default" };
  }
  const expanded = expandHome(configured, source);
  return {
    dir: paths.isAbsolute(expanded) ? paths.normalize(expanded) : paths.resolve(paths.dirname(source.configPath), expanded),
    origin: "config"
  };
}
function inCoreOf(vault, dir, platform) {
  if (inCoreFolder(relativeInside(dir, vault, platform) ?? ""))
    return true;
  return platform === process.platform && inCoreFolder(inVault(vault, dir) ?? "");
}
function resolveViewTargetFrom(source, storeRoot, vault = null) {
  const target = configuredViewTarget(source);
  if (target === null)
    return null;
  if (vault !== null && isPathInsideResolved(target.dir, pathsFor2(source.platform).join(vault, BRAIN_ROOT_REL), source.platform)) {
    throw new ViewTargetError(`the human view folder ${target.dir} (from ${settingName(target.origin)}) is inside the ` + `vault's ${BRAIN_ROOT_REL}/ tree, which belongs to the brain. Point the view at another ` + `folder of the vault, outside ${BRAIN_ROOT_REL}/`, { path: target.dir, origin: target.origin });
  }
  if (isPathInsideResolved(target.dir, storeRoot, source.platform)) {
    throw new ViewTargetError(`the human view folder ${target.dir} (from ${settingName(target.origin)}) is inside the ` + `brain store ${storeRoot}; the store holds records only. Point the view at a folder ` + "outside the store, for example one inside the vault", { path: target.dir, origin: target.origin });
  }
  if (vault !== null && inCoreOf(vault, target.dir, source.platform)) {
    throw new ViewTargetError(`the human view folder ${target.dir} (from ${settingName(target.origin)}) lies in a version ` + "control or key folder of the vault, where no page is written. Point the view at another " + "folder", { path: target.dir, origin: target.origin });
  }
  return target;
}
var VIEW_TARGET_CONFIG_KEY = "view_target", VIEW_DEFAULT_DIR = "o2b-memory", VIEW_TARGET_OFF_VALUES, ViewTargetError;
var init_view_target = __esm(() => {
  init_fs();
  init_config_values();
  init_config_file();
  VIEW_TARGET_OFF_VALUES = Object.freeze(["none", "off"]);
  ViewTargetError = class ViewTargetError extends Error {
    target;
    constructor(message, target) {
      super(message);
      this.target = target;
      this.name = "ViewTargetError";
    }
  };
});

// src/core/paths/board-host.ts
var init_board_host = __esm(() => {
  init_platform_dirs();
});

// src/core/paths/host-memory-facts.ts
var DEFAULT_BEGIN_MARKER = "# >>> open-second-brain managed >>>", DEFAULT_END_MARKER = "# <<< open-second-brain managed <<<", RULES_BLOCK_ID, RULES_BLOCK_MARKERS, AGENT_INSTRUCTION_FILES, HOST_INSTRUCTION_PRECEDENCE, CLAUDE_CODE_MEMORY_FILES, CLAUDE_CODE_MEMORY_MAX_BYTES, CLAUDE_CODE_INSTRUCTION_PLUGINS, CLAUDE_CODE_INSTRUCTION_FILES, CANONICAL_WRITEBACK_BLOCK_BODY;
var init_host_memory_facts = __esm(() => {
  init_text();
  init_frontmatter_block();
  RULES_BLOCK_ID = Object.freeze({
    usage: "usage",
    lessons: "lessons"
  });
  RULES_BLOCK_MARKERS = Object.freeze({
    usage: Object.freeze({ begin: DEFAULT_BEGIN_MARKER, end: DEFAULT_END_MARKER }),
    lessons: Object.freeze({
      begin: "<!-- >>> open-second-brain lessons >>> -->",
      end: "<!-- >>> open-second-brain lessons <<< -->"
    })
  });
  AGENT_INSTRUCTION_FILES = Object.freeze([
    "AGENTS.md",
    "CLAUDE.md",
    "GEMINI.md"
  ]);
  HOST_INSTRUCTION_PRECEDENCE = Object.freeze({
    "claude-code": Object.freeze(["CLAUDE.md"]),
    codex: Object.freeze(["AGENTS.md"]),
    cursor: Object.freeze(["AGENTS.md"]),
    opencode: Object.freeze(["AGENTS.md"]),
    aider: Object.freeze(["AGENTS.md"]),
    "gemini-cli": Object.freeze(["GEMINI.md"])
  });
  CLAUDE_CODE_MEMORY_FILES = Object.freeze([
    "CLAUDE.md",
    ".claude/CLAUDE.md",
    "CLAUDE.local.md"
  ]);
  CLAUDE_CODE_MEMORY_MAX_BYTES = 4 * 1024 * 1024;
  CLAUDE_CODE_INSTRUCTION_PLUGINS = Object.freeze([
    "cc-plugin-agents-md@builtin",
    "agents-md@builtin"
  ]);
  CLAUDE_CODE_INSTRUCTION_FILES = Object.freeze({
    either: "claude-md-or-agents-md",
    both: "claude-md-and-agents-md",
    claudeOnly: "claude-md",
    managedOnly: "managed-only"
  });
  CANONICAL_WRITEBACK_BLOCK_BODY = [
    "## Open Second Brain",
    "",
    "This project shares an Obsidian-compatible vault with an active",
    "observing-memory layer. At session start, read the current preferences",
    "with `brain_context` (MCP) or `o2b brain export --format llms-txt` (CLI).",
    "",
    "Record taste signals via `brain_feedback` (MCP) or `o2b brain feedback`",
    "(CLI). After producing a durable artifact, call `brain_apply_evidence`",
    "with `result: applied | violated | outdated` for any preference whose",
    "`scope` matches.",
    "",
    "When a dream owner is bound, live dream runs only on the owner's device:",
    "ask `o2b dream owner` (MCP `brain_dream_owner`) before a live",
    "`o2b brain dream`. Unbound and legacy brains retain live passes from",
    "any device. A dry run is always fine.",
    "",
    "Memory write gate: apply the marker_writeback guardrail. Record memory",
    "as atomic facts in the same turn each fact is learned, never batched."
  ].join(`
`);
});

// src/core/paths/host-config.ts
function pluginConfigData(source, configPath) {
  return discoverConfigAt(configPath ?? resolveDefaultConfigPath(source)).data;
}
function resolveAgentNameWith(source, configPath) {
  const envAgentName = source.env[AGENT_NAME_ENV];
  if (envAgentName)
    return envAgentName;
  return agentNameFrom(pluginConfigData(source, configPath), undefined);
}
var AGENT_NAME_ENV = "VAULT_AGENT_NAME";
var init_host_config = __esm(() => {
  init_config_file();
  init_config_values();
});

// src/core/paths/sharded-file-name.ts
function shardedFileName(base, shardId, ext) {
  if (shardId !== "" && !LEDGER_SHARD_ID_RE.test(shardId)) {
    throw new Error(`invalid ledger shard id ${JSON.stringify(shardId)} - ` + "expected a lowercase slug matching the device_id config shape");
  }
  return shardId === "" ? `${base}.${ext}` : `${base}.${shardId}.${ext}`;
}
var LEDGER_SHARD_ID_RE;
var init_sharded_file_name = __esm(() => {
  LEDGER_SHARD_ID_RE = /^[a-z0-9-]{1,32}$/;
});

// src/core/paths/destination-refusal.ts
var init_destination_refusal = __esm(() => {
  init_fs();
  init_board_host();
});

// src/core/paths/health-defaults.ts
var BRAIN_HEALTH_DEFAULTS;
var init_health_defaults = __esm(() => {
  BRAIN_HEALTH_DEFAULTS = Object.freeze({
    contradiction_jaccard: 0.5,
    concept_gap_min_frequency: 3,
    stale_claim_max_age_days: 180,
    remediation_step_cap: 20,
    materialize_max_age_days: 30,
    silence_before: null
  });
});

// src/core/paths/log-event-kinds.ts
var BRAIN_LOG_EVENT_KIND;
var init_log_event_kinds = __esm(() => {
  BRAIN_LOG_EVENT_KIND = {
    dream: "dream",
    feedback: "feedback",
    applyEvidence: "apply-evidence",
    forceConfirmed: "force-confirmed",
    reject: "reject",
    promote: "promote",
    retire: "retire",
    notedRedundant: "noted-redundant",
    skipCorruptedFrontmatter: "skip-corrupted-frontmatter",
    pin: "pin",
    unpin: "unpin",
    rollback: "rollback",
    snapshot: "snapshot",
    signalSuppressed: "signal-suppressed",
    scanInline: "scan-inline",
    importSession: "import-session",
    merge: "merge",
    upgrade: "upgrade",
    importClaudeMemory: "import-claude-memory",
    promoteHostMemory: "promote-host-memory",
    note: "note",
    sessionLifecycle: "session-lifecycle",
    reconcile: "reconcile",
    writeSession: "write-session",
    entityAnchorSkip: "entity-anchor-skip",
    attributeWrite: "attribute-write",
    restore: "restore",
    durabilitySkip: "durability-skip",
    ambientWithheld: "ambient-withheld",
    writeConflictAdvisory: "write-conflict-advisory",
    captureRoutingHint: "capture-routing-hint",
    signalRetire: "signal-retire",
    tombstone: "tombstone",
    temporalReplace: "temporal-replace",
    chainDecay: "chain-decay",
    decisionRecord: "decision-record",
    decisionOutcome: "decision-outcome",
    decisionRating: "decision-rating",
    decisionChangeReceipt: "decision-change-receipt",
    decisionOpen: "decision-open",
    decisionResolved: "decision-resolved",
    decisionDiscarded: "decision-discarded",
    authoredAtBackfill: "authored-at-backfill",
    tension: "tension",
    sourceCitation: "source-citation",
    doctorRepair: "doctor-repair",
    vectorBackfill: "vector-backfill",
    eventAnchorBackfill: "event-anchor-backfill",
    expirationSet: "expiration-set",
    freeze: "freeze",
    unfreeze: "unfreeze",
    writeRefused: "write-refused",
    noteWrite: "note-write",
    lessonsApproved: "lessons-approved",
    lessonsDenied: "lessons-denied",
    lessonsPromoted: "lessons-promoted",
    storeMigrationDone: "store-migration-done",
    storeMigrationImport: "store-migration-import"
  };
});

// src/core/paths/schema-vocab.ts
var SCHEMA_VOCAB_CATEGORIES, DEFAULT_SCHEMA_VOCAB, FRONTMATTER_TIERS, DEFAULT_TIER_MAP;
var init_schema_vocab = __esm(() => {
  init_log_event_kinds();
  init_text();
  SCHEMA_VOCAB_CATEGORIES = Object.freeze([
    "preference_types",
    "signal_types",
    "page_types",
    "log_event_kinds"
  ]);
  DEFAULT_SCHEMA_VOCAB = Object.freeze({
    preference_types: Object.freeze(["preference"]),
    signal_types: Object.freeze(["feedback"]),
    page_types: Object.freeze(["note"]),
    log_event_kinds: Object.freeze(Object.values(BRAIN_LOG_EVENT_KIND))
  });
  FRONTMATTER_TIERS = Object.freeze(["identity", "system", "business", "user"]);
  DEFAULT_TIER_MAP = Object.freeze({
    "brain-preference": Object.freeze({
      kind: "identity",
      id: "identity",
      created_at: "system",
      unconfirmed_until: "system",
      topic: "business",
      principle: "business",
      scope: "business",
      tags: "business",
      aliases: "business",
      supersedes: "business",
      status: "system",
      confirmed_at: "system",
      evidenced_by: "system",
      applied_count: "system",
      violated_count: "system",
      last_evidence_at: "system",
      confidence: "system",
      confidence_value: "system"
    }),
    "brain-retired": Object.freeze({
      kind: "identity",
      id: "identity",
      created_at: "system",
      retired_at: "system"
    }),
    "brain-cluster": Object.freeze({
      kind: "identity",
      cluster: "identity",
      generated_at: "system",
      size: "system",
      density: "system",
      members: "system"
    }),
    "brain-signal": Object.freeze({
      kind: "identity",
      id: "identity",
      created_at: "system",
      agent: "system",
      topic: "business",
      signal: "business",
      scope: "business"
    }),
    "brain-entity": Object.freeze({
      kind: "identity",
      entity_id: "identity",
      category: "identity",
      created_at: "system",
      updated_at: "system",
      status: "system",
      source_agent: "system",
      name: "business",
      aliases: "business",
      confidence: "business"
    }),
    "brain-dead-end": Object.freeze({
      kind: "identity",
      id: "identity",
      created_at: "system",
      agent: "system"
    })
  });
});

// src/core/paths/stance.ts
var DEFAULT_NEGATION_MARKERS, coveredLetters;
var init_stance = __esm(() => {
  init_text();
  DEFAULT_NEGATION_MARKERS = new Set([
    "not",
    "no",
    "never",
    "none",
    "neither",
    "nor",
    "cannot",
    "without"
  ]);
  coveredLetters = new Map;
});

// src/core/paths/signal-sign.ts
var init_signal_sign = () => {};

// src/core/paths/policy-errors.ts
var WRITE_REFUSAL_CODES, WRITE_REFUSAL_CODE_LIST, NOTE_REVERT_ERROR;
var init_policy_errors = __esm(() => {
  init_text();
  WRITE_REFUSAL_CODES = Object.freeze({
    documentDeny: "write-refused",
    forceConfirmedRequiresAllow: "force-confirmed-requires-allow"
  });
  WRITE_REFUSAL_CODE_LIST = Object.freeze([
    WRITE_REFUSAL_CODES.documentDeny,
    WRITE_REFUSAL_CODES.forceConfirmedRequiresAllow
  ]);
  NOTE_REVERT_ERROR = Object.freeze({
    unboundedSelector: "unbounded_selector",
    digestMismatch: "digest_mismatch",
    nothingToApply: "nothing_to_apply"
  });
});

// src/core/paths/policy-vocabulary.ts
var RECOVERABILITY_STATE, RECOVERABILITY_STATES, RECOVERY_COVERAGE, RECOVERY_COVERAGES, RECOVERABILITY_BLOCKER, RECOVERABILITY_BLOCKERS, NOTHING_AT_RISK, DEFAULT_DESTRUCTIVE_BLAST_RADIUS, BRAIN_GUARDRAIL_DEFAULTS, BRAIN_SESSIONS_DEFAULTS, LESSONS_PROMOTION_SCOPES_ORIGIN, REVIEW_LANE, REVIEW_LANES, CREATE_NOTE_IF_EXISTS, NOTE_LIFECYCLE_ACTION, NOTE_LIFECYCLE_ACTIONS, WRITE_BATCH_RECEIPT_STATUS, NOTE_WRITE_OP, NOTE_WRITE_OPS, INDEX_EVIDENCE, INDEX_EVIDENCE_STATES, INDEX_REFRESH, INDEX_REFRESHES, INSTALL_HOOK_TIMEOUT_SECONDS_DEFAULT = 10, INSTALL_TOOL_PROFILE_DEFAULT = "full", INSTALL_TOOL_PROFILE_NAMES, BRAIN_INSTALL_DEFAULTS, BOARD_SWITCH, BOARD_SETTINGS, DREAM_STEP, DREAM_STEP_RUNNABLE, DREAM_GATE, DREAM_GATE_NAMES, DEFAULT_SCAN_IDS, LANE_TASKS, MAINTENANCE_BUSY_MINUTES_MAX, LINT_CONSOLIDATE_KIND;
var init_policy_vocabulary = __esm(() => {
  init_policy_errors();
  RECOVERABILITY_STATE = Object.freeze({
    covered: "covered",
    partial: "partial",
    unproven: "unproven",
    nothingAtRisk: "nothing_at_risk"
  });
  RECOVERABILITY_STATES = Object.freeze([
    RECOVERABILITY_STATE.covered,
    RECOVERABILITY_STATE.partial,
    RECOVERABILITY_STATE.unproven,
    RECOVERABILITY_STATE.nothingAtRisk
  ]);
  RECOVERY_COVERAGE = Object.freeze({
    brainTopLevel: "brain_top_level",
    derivedStore: "derived_store"
  });
  RECOVERY_COVERAGES = Object.freeze([
    RECOVERY_COVERAGE.brainTopLevel,
    RECOVERY_COVERAGE.derivedStore
  ]);
  RECOVERABILITY_BLOCKER = Object.freeze({
    noRecoveryPoint: "no_recovery_point",
    outsideBrainRoot: "outside_brain_root",
    snapshotExcludedEntry: "snapshot_excluded_entry",
    derivedStoreNotArchived: "derived_store_not_archived",
    brainRecordsInStore: "brain_records_in_store"
  });
  RECOVERABILITY_BLOCKERS = Object.freeze([
    RECOVERABILITY_BLOCKER.noRecoveryPoint,
    RECOVERABILITY_BLOCKER.outsideBrainRoot,
    RECOVERABILITY_BLOCKER.snapshotExcludedEntry,
    RECOVERABILITY_BLOCKER.derivedStoreNotArchived,
    RECOVERABILITY_BLOCKER.brainRecordsInStore
  ]);
  NOTHING_AT_RISK = Object.freeze({
    state: RECOVERABILITY_STATE.nothingAtRisk,
    coverage: Object.freeze([]),
    blockers: Object.freeze([])
  });
  DEFAULT_DESTRUCTIVE_BLAST_RADIUS = Object.freeze({
    brainTopLevel: true
  });
  BRAIN_GUARDRAIL_DEFAULTS = Object.freeze({
    promotion_min_signals: 1,
    promotion_min_distinct_agents: 1,
    promotion_min_age_days: 0,
    instruction_file_max_lines: 200,
    untrusted_source_delimiting: false,
    derived_fact_synthesis: false,
    provenance_trust_ordering: false,
    owner_scoped_facts: false,
    marker_writeback: false,
    ambient_writeback: true,
    ambient_ttl_days: 0
  });
  BRAIN_SESSIONS_DEFAULTS = Object.freeze({
    ignore_patterns: Object.freeze([]),
    stateless_patterns: Object.freeze([]),
    ignore_message_patterns: Object.freeze([])
  });
  LESSONS_PROMOTION_SCOPES_ORIGIN = Object.freeze({
    env: "env",
    config: "config",
    absent: "absent"
  });
  REVIEW_LANE = Object.freeze({
    signals: "signals",
    notes: "notes",
    ingest: "ingest"
  });
  REVIEW_LANES = Object.freeze([
    REVIEW_LANE.signals,
    REVIEW_LANE.notes,
    REVIEW_LANE.ingest
  ]);
  CREATE_NOTE_IF_EXISTS = Object.freeze(["refuse", "skip"]);
  NOTE_LIFECYCLE_ACTION = Object.freeze({
    rename: "rename",
    move: "move",
    archive: "archive",
    delete: "delete",
    moveFolder: "move-folder",
    renameFolder: "rename-folder"
  });
  NOTE_LIFECYCLE_ACTIONS = Object.freeze(Object.values(NOTE_LIFECYCLE_ACTION));
  WRITE_BATCH_RECEIPT_STATUS = Object.freeze({
    applied: "applied",
    duplicate: "duplicate",
    concurrent_duplicate: "concurrent_duplicate",
    payload_conflict: "payload_conflict"
  });
  NOTE_WRITE_OP = Object.freeze({
    create: "create",
    update: "update",
    append: "append",
    revert: "revert"
  });
  NOTE_WRITE_OPS = Object.freeze(Object.values(NOTE_WRITE_OP));
  INDEX_EVIDENCE = Object.freeze({
    stale: "stale",
    unchanged: "unchanged",
    absent: "absent",
    unreadable: "unreadable"
  });
  INDEX_EVIDENCE_STATES = Object.freeze(Object.values(INDEX_EVIDENCE));
  INDEX_REFRESH = Object.freeze({
    claimed: "claimed",
    notClaimed: "not_claimed"
  });
  INDEX_REFRESHES = Object.freeze(Object.values(INDEX_REFRESH));
  INSTALL_TOOL_PROFILE_NAMES = Object.freeze([
    "full",
    "writer",
    "catalog",
    "recall",
    "minimal",
    "working"
  ]);
  BRAIN_INSTALL_DEFAULTS = Object.freeze({
    hook_timeout_seconds: INSTALL_HOOK_TIMEOUT_SECONDS_DEFAULT,
    tool_profile: INSTALL_TOOL_PROFILE_DEFAULT
  });
  BOARD_SWITCH = Object.freeze(["on", "off"]);
  BOARD_SETTINGS = Object.freeze([
    { key: "board.capture", default: "on", values: BOARD_SWITCH },
    { key: "board.session_cards", default: 3, min: 0, max: 3 },
    { key: "board.vault_board", default: "off", values: BOARD_SWITCH },
    { key: "board.vault_notes", default: "on", values: BOARD_SWITCH },
    { key: "board.vault_cap", default: 300, min: 50, max: 1000 },
    { key: "board.obligation_lead_days", default: 7, min: 1 },
    { key: "board.due_soon_days", default: 3, min: 1 },
    { key: "board.inbox_expiry_days", default: 30, min: 1 },
    { key: "board.quiet_days", default: 30, min: 1 },
    { key: "board.done_window_days", default: 14, min: 1 },
    { key: "board.trigger_daily_cap", default: 3, min: 1 }
  ]);
  DREAM_STEP = Object.freeze({
    scan: "scan",
    healEnrich: "heal-enrich"
  });
  DREAM_STEP_RUNNABLE = Object.freeze([
    DREAM_STEP.scan,
    DREAM_STEP.healEnrich
  ]);
  DREAM_GATE = Object.freeze({
    healEnrich: "heal_enrich"
  });
  DREAM_GATE_NAMES = Object.freeze([
    DREAM_GATE.healEnrich
  ]);
  DEFAULT_SCAN_IDS = Object.freeze([
    "conflicts",
    "dedup",
    "freshness",
    "usefulness",
    "slug-collisions",
    "capture-scope"
  ]);
  LANE_TASKS = Object.freeze([
    "dream",
    "reindex",
    "bridges",
    "clusters",
    "relink"
  ]);
  MAINTENANCE_BUSY_MINUTES_MAX = 24 * 60;
  LINT_CONSOLIDATE_KIND = Object.freeze({
    mergedLink: "fix-merged-link",
    staleStableDemotion: "demote-stale-stable"
  });
});

// src/core/paths/vault-map-document.ts
var VAULT_MAP_REL;
var init_vault_map_document = __esm(() => {
  init_config_file();
  init_fs();
  VAULT_MAP_REL = `${BRAIN_ROOT_REL}/_vault-map.yaml`;
});

// src/core/paths/permission-resolve.ts
var init_permission_resolve = () => {};

// src/core/paths/index.ts
var init_paths = __esm(() => {
  init_agent_scope();
  init_agent_identity();
  init_context();
  init_secret_reference();
  init_freeze_lane();
  init_harness();
  init_host_ids();
  init_frontmatter_block();
  init_note_path();
  init_privacy_markers();
  init_scoped_rule_axis();
  init_session_adapter();
  init_skill_benchmark_path();
  init_time();
  init_platform_dirs();
  init_config_file();
  init_config_values();
  init_transport_reach();
  init_vault_pointer();
  init_view_target();
  init_board_host();
  init_visibility();
  init_host_memory_facts();
  init_host_config();
  init_sharded_file_name();
  init_destination_refusal();
  init_health_defaults();
  init_schema_vocab();
  init_schema_vocab();
  init_stance();
  init_log_event_kinds();
  init_signal_sign();
  init_policy_vocabulary();
  init_policy_vocabulary();
  init_vault_map_document();
  init_policy_errors();
  init_permission_resolve();
  init_visibility();
  init_policy_errors();
  init_policy_vocabulary();
  init_visibility();
  init_host_memory_facts();
  init_policy_vocabulary();
  init_policy_vocabulary();
  init_policy_errors();
});

// src/core/runtime/platform-dirs.ts
import { homedir } from "node:os";
function processDirsEnv() {
  return { platform: process.platform, home: homedir(), env: process.env };
}
function isWindows2(source = process) {
  return isWindows(source);
}
function dataBaseDir2(source = processDirsEnv()) {
  return dataBaseDir(source);
}
function stateBaseDir2(source = processDirsEnv()) {
  return stateBaseDir(source);
}
function stateRootDir2(source = processDirsEnv()) {
  return stateRootDir(source);
}
function noVaultRoot() {
  return noVaultRootFrom(processDirsEnv());
}
var init_platform_dirs2 = __esm(() => {
  init_paths();
});
// src/core/brain/path-constants.ts
import { posix as posix6 } from "node:path";
function brainRootSegments(relPath) {
  const normalized = posix6.normalize(`/${relPath.replaceAll("\\", "/")}`);
  const segments = normalized.split("/").filter((s) => s.length > 0);
  const head = segments[0];
  if (head === undefined || foldSegment(head) !== foldSegment(BRAIN_ROOT_REL))
    return null;
  return segments.slice(1);
}
function isGeneratedListRel(relPath) {
  return isInBrainLane(relPath, BRAIN_GENERATED_LISTS_REL);
}
function isInBrainLane(relPath, lanes) {
  const tail = brainRootSegments(relPath);
  if (tail === null)
    return false;
  return lanes.some((lane) => {
    const laneTail = lane.split("/").slice(1);
    if (tail.length <= laneTail.length)
      return false;
    return laneTail.every((segment, i) => foldSegment(segment) === foldSegment(tail[i]));
  });
}
var BRAIN_INBOX_REL, BRAIN_PROCESSED_REL, BRAIN_ARCHIVED_SIGNALS_REL, BRAIN_PENDING_REL, BRAIN_PREFERENCES_REL, BRAIN_RETIRED_REL, BRAIN_SKILL_PROPOSALS_REL, BRAIN_SKILL_PROPOSALS_PENDING_REL, BRAIN_SKILL_PROPOSALS_ACCEPTED_REL, BRAIN_SKILL_PROPOSALS_REJECTED_REL, BRAIN_SKILL_ACCEPT_JOURNAL_REL, BRAIN_PROCEDURES_REL, BRAIN_PROCEDURAL_MEMORY_REL, BRAIN_ATTENTION_REL, BRAIN_OBLIGATIONS_REL, BRAIN_PLEDGES_REL, BRAIN_THESES_REL, BRAIN_DECISIONS_REL, BRAIN_TRUTH_REL, SWITCHED_SKILLS_DIR = "skills", BRAIN_SKILLS_REL, SKILL_FILE_NAME = "SKILL.md", BRAIN_GAP_TASKS_REL, BRAIN_TENSIONS_REL, BRAIN_LOG_DIR = "log", BRAIN_LOG_REL, BRAIN_CAPTURES_REL, BRAIN_CAPTURES_PROCESSED_REL, BRAIN_ENTITIES_REL, BRAIN_STATE_REL, BRAIN_INTERNAL_STATE_DIR = ".state", BRAIN_INTERNAL_STATE_REL, BRAIN_ANTICIPATORY_DIR = "anticipatory", BRAIN_ANTICIPATORY_REL, BRAIN_BASES_REL, BRAIN_SOURCES_REL, BRAIN_REPORTS_REL, BRAIN_DISTILLATIONS_REL, BRAIN_SNAPSHOTS_DIR = ".snapshots", BRAIN_SNAPSHOTS_REL, BRAIN_ARTIFACTS_DIR = ".artifacts", BRAIN_ARTIFACTS_REL, BRAIN_ARCHIVES_DIR = ".archives", BRAIN_ARCHIVES_REL, BRAIN_PAYLOADS_DIR = ".payloads", BRAIN_PAYLOADS_REL, BRAIN_WRITE_IMAGES_DIR = "write-images", BRAIN_WRITE_IMAGES_REL, BRAIN_SNAPSHOT_EXCLUDED_ENTRIES, DERIVED_STORE_DIR = ".open-second-brain", INSTALL_MANIFEST_FILE = "install.lock.json", INSTALL_MANIFEST_REL, SECRET_FOLDERS, BENCH_RUNS_REL, JSONL_LEDGER_EXT = "jsonl", BRAIN_CONFIG_FILE = "_brain.yaml", BRAIN_MANUAL_FILE = "_BRAIN.md", BRAIN_ACTIVE_FILE = "active.md", BRAIN_LESSONS_FILE = "lessons.md", BRAIN_PROFILE_FILE = "profile.md", BRAIN_INDEX_FILE = "_INDEX.md", BRAIN_COMPILED_DIGEST_RELS, BRAIN_GENERATED_LISTS_REL, BRAIN_PINNED_FILE = "pinned.md", BRAIN_PINNED_REL, BRAIN_INDEX_REL, BRAIN_PAGE_LANES_REL;
var init_path_constants = __esm(() => {
  init_fs();
  init_fs();
  BRAIN_INBOX_REL = posix6.join(BRAIN_ROOT_REL, "inbox");
  BRAIN_PROCESSED_REL = posix6.join(BRAIN_INBOX_REL, "processed");
  BRAIN_ARCHIVED_SIGNALS_REL = posix6.join(BRAIN_INBOX_REL, "archived");
  BRAIN_PENDING_REL = posix6.join(BRAIN_ROOT_REL, "pending");
  BRAIN_PREFERENCES_REL = posix6.join(BRAIN_ROOT_REL, "preferences");
  BRAIN_RETIRED_REL = posix6.join(BRAIN_ROOT_REL, "retired");
  BRAIN_SKILL_PROPOSALS_REL = posix6.join(BRAIN_ROOT_REL, "skill-proposals");
  BRAIN_SKILL_PROPOSALS_PENDING_REL = posix6.join(BRAIN_SKILL_PROPOSALS_REL, "pending");
  BRAIN_SKILL_PROPOSALS_ACCEPTED_REL = posix6.join(BRAIN_SKILL_PROPOSALS_REL, "accepted");
  BRAIN_SKILL_PROPOSALS_REJECTED_REL = posix6.join(BRAIN_SKILL_PROPOSALS_REL, "rejected");
  BRAIN_SKILL_ACCEPT_JOURNAL_REL = posix6.join(BRAIN_SKILL_PROPOSALS_REL, "accept-journal");
  BRAIN_PROCEDURES_REL = posix6.join(BRAIN_ROOT_REL, "procedures");
  BRAIN_PROCEDURAL_MEMORY_REL = posix6.join(BRAIN_ROOT_REL, "procedural-memory");
  BRAIN_ATTENTION_REL = posix6.join(BRAIN_ROOT_REL, "attention");
  BRAIN_OBLIGATIONS_REL = posix6.join(BRAIN_ROOT_REL, "obligations");
  BRAIN_PLEDGES_REL = posix6.join(BRAIN_ROOT_REL, "pledges");
  BRAIN_THESES_REL = posix6.join(BRAIN_ROOT_REL, "theses");
  BRAIN_DECISIONS_REL = posix6.join(BRAIN_ROOT_REL, "decisions");
  BRAIN_TRUTH_REL = posix6.join(BRAIN_ROOT_REL, "truth");
  BRAIN_SKILLS_REL = posix6.join(BRAIN_ROOT_REL, "skills");
  BRAIN_GAP_TASKS_REL = posix6.join(BRAIN_ROOT_REL, "gap-tasks");
  BRAIN_TENSIONS_REL = posix6.join(BRAIN_ROOT_REL, "tensions");
  BRAIN_LOG_REL = posix6.join(BRAIN_ROOT_REL, BRAIN_LOG_DIR);
  BRAIN_CAPTURES_REL = posix6.join(BRAIN_ROOT_REL, "captures");
  BRAIN_CAPTURES_PROCESSED_REL = posix6.join(BRAIN_CAPTURES_REL, "processed");
  BRAIN_ENTITIES_REL = posix6.join(BRAIN_ROOT_REL, "entities");
  BRAIN_STATE_REL = posix6.join(BRAIN_ROOT_REL, "state");
  BRAIN_INTERNAL_STATE_REL = posix6.join(BRAIN_ROOT_REL, BRAIN_INTERNAL_STATE_DIR);
  BRAIN_ANTICIPATORY_REL = posix6.join(BRAIN_INTERNAL_STATE_REL, BRAIN_ANTICIPATORY_DIR);
  BRAIN_BASES_REL = posix6.join(BRAIN_ROOT_REL, "bases");
  BRAIN_SOURCES_REL = posix6.join(BRAIN_ROOT_REL, "sources");
  BRAIN_REPORTS_REL = posix6.join(BRAIN_ROOT_REL, "reports");
  BRAIN_DISTILLATIONS_REL = posix6.join(BRAIN_ROOT_REL, "distillations");
  BRAIN_SNAPSHOTS_REL = posix6.join(BRAIN_ROOT_REL, BRAIN_SNAPSHOTS_DIR);
  BRAIN_ARTIFACTS_REL = posix6.join(BRAIN_ROOT_REL, BRAIN_ARTIFACTS_DIR);
  BRAIN_ARCHIVES_REL = posix6.join(BRAIN_ROOT_REL, BRAIN_ARCHIVES_DIR);
  BRAIN_PAYLOADS_REL = posix6.join(BRAIN_ROOT_REL, BRAIN_PAYLOADS_DIR);
  BRAIN_WRITE_IMAGES_REL = posix6.join(BRAIN_INTERNAL_STATE_REL, BRAIN_WRITE_IMAGES_DIR);
  BRAIN_SNAPSHOT_EXCLUDED_ENTRIES = Object.freeze([
    BRAIN_SNAPSHOTS_DIR,
    BRAIN_ARTIFACTS_DIR
  ]);
  INSTALL_MANIFEST_REL = posix6.join(DERIVED_STORE_DIR, INSTALL_MANIFEST_FILE);
  SECRET_FOLDERS = [`${DERIVED_STORE_DIR}/secrets`, `${DERIVED_STORE_DIR}/keys`];
  BENCH_RUNS_REL = posix6.join(DERIVED_STORE_DIR, "bench-runs");
  BRAIN_COMPILED_DIGEST_RELS = Object.freeze([
    posix6.join(BRAIN_ROOT_REL, BRAIN_ACTIVE_FILE),
    posix6.join(BRAIN_ROOT_REL, BRAIN_LESSONS_FILE),
    posix6.join(BRAIN_ROOT_REL, BRAIN_PROFILE_FILE),
    posix6.join(BRAIN_ROOT_REL, BRAIN_INDEX_FILE)
  ]);
  BRAIN_GENERATED_LISTS_REL = Object.freeze([
    posix6.join(BRAIN_ROOT_REL, "proposals"),
    posix6.join(BRAIN_ROOT_REL, "clusters"),
    posix6.join(BRAIN_ROOT_REL, "foresight"),
    posix6.join(BRAIN_ROOT_REL, "dream"),
    posix6.join(BRAIN_ROOT_REL, "triggers")
  ]);
  BRAIN_PINNED_REL = posix6.join(BRAIN_ROOT_REL, BRAIN_PINNED_FILE);
  BRAIN_INDEX_REL = posix6.join(BRAIN_ROOT_REL, BRAIN_INDEX_FILE);
  BRAIN_PAGE_LANES_REL = Object.freeze([
    BRAIN_SOURCES_REL,
    BRAIN_REPORTS_REL,
    BRAIN_DISTILLATIONS_REL
  ]);
});

// src/core/store/constants.ts
function isOperatorOnlySetting(word) {
  const name = settingName2(word.trim());
  return OPERATOR_ONLY_SETTINGS.has(name) || OPERATOR_ONLY_BLOCKS.has(name.split(".", 1)[0]);
}
function isOwnersSetting(word) {
  return isOperatorOnlySetting(word) || MACHINE_COMMAND_SETTINGS.has(settingName2(word.trim()));
}
function settingName2(given) {
  return given.startsWith(SETTING_NAME_PREFIX) ? given.slice(SETTING_NAME_PREFIX.length) : given;
}
var STORE_ROOT_CONFIG_KEY = "store_root", STORE_ROOT_ENV = "OPEN_SECOND_BRAIN_STORE_ROOT", STORE_DEFAULT_DIR = "store", STORE_STATE_DIR = "stores", VAULT_ID_FIELD = "vault_id", AUTHORITIES, PREFERENCE_SET_KIND = "preference-set", PREFERENCE_REMOVE_KIND = "preference-remove", PREFERENCE_EVIDENCE_KIND = "preference-evidence", PINNED_SET_KIND = "pinned-set", PINNED_CLEAR_KIND = "pinned-clear", PINNED_PROJECT_SET_KIND = "pinned-project-set", PINNED_PROJECT_CLEAR_KIND = "pinned-project-clear", EVIDENCE_RESULTS, PREFERENCE_COUNTER_FIELDS, SETTING_TOPIC_MIN_RECORDS = "topics.new_min_records", SETTING_TOPIC_MIN_SESSIONS = "topics.new_min_sessions", SETTING_TOPIC_QUIET_DAYS = "topics.quiet_days", SETTING_TOPIC_MIN_NOTES = "topics.new_min_notes", SETTING_TOPIC_MIN_NOTE_SESSIONS = "topics.new_min_note_sessions", SETTING_TOPIC_MIN_NOTE_DAYS = "topics.new_min_note_days", SETTING_SILENT_DEVICE_DAYS = "migration.silent_device_days", SETTING_DREAM_APPLY_DRAFTS = "dream.apply_drafts", SETTING_DREAM_AUTO = "dream.auto", SETTING_BOARD_CAPTURE = "board.capture", SETTING_BOARD_SESSION_CARDS = "board.session_cards", SETTING_BOARD_VAULT_BOARD = "board.vault_board", SETTING_BOARD_VAULT_NOTES = "board.vault_notes", SETTING_BOARD_VAULT_CAP = "board.vault_cap", SETTING_BOARD_OBLIGATION_LEAD_DAYS = "board.obligation_lead_days", SETTING_BOARD_DUE_SOON_DAYS = "board.due_soon_days", SETTING_BOARD_INBOX_EXPIRY_DAYS = "board.inbox_expiry_days", SETTING_BOARD_QUIET_DAYS = "board.quiet_days", SETTING_BOARD_DONE_WINDOW_DAYS = "board.done_window_days", SETTING_BOARD_TRIGGER_DAILY_CAP = "board.trigger_daily_cap", SETTING_PULSE_TURN_REMINDER = "pulse.turn_reminder", SETTING_PULSE_PROJECT_ORDER = "pulse.project_order", SETTING_PULSE_PROJECT_NAMES = "pulse.project_names", SETTING_VIEW_ABOUT_ME_LIMIT = "view.about_me_limit", SETTING_RULES_STRIKE_LIMIT = "rules.strike_limit", SETTING_REPAIRS_OFF = "repairs.off", PULSE_OWNER_SETTINGS, OWNER_SETTINGS, OPERATOR_ONLY_SETTINGS, OPERATOR_ONLY_BLOCKS, SETTING_NAME_PREFIX = "brain.", MACHINE_COMMAND_SETTINGS, AGENT_VALUES_KEPT, BLOCKS_OF_OPERATOR_SETTINGS, OWNER_STATEMENT_FLAG = "--as-owner", OWNER_CALL_HELP, OWNER_VERBS, OWNER_VERB_SWITCHES, SETTING_KEYS, STATE_DIGEST_FOLDS, STATE_DIGEST_REQUIRED_FOLDS, DAY_MS, STORE_DUAL_WRITE_CONFIG_KEY = "store_dual_write", STORE_DUAL_WRITE_ENV = "OPEN_SECOND_BRAIN_STORE_DUAL_WRITE", SIGNAL_KIND = "signal", LOG_EVENT_KIND = "log-event", LEDGER_ROW_KIND = "ledger-row", DUAL_WRITE_RECORD_KINDS, DUAL_WRITE_STATUS_FILE = "dual-write.json", DERIVED_FIELDS;
var init_constants = __esm(() => {
  AUTHORITIES = Object.freeze(["human", "agent", "model"]);
  EVIDENCE_RESULTS = Object.freeze(["applied", "violated", "outdated"]);
  PREFERENCE_COUNTER_FIELDS = Object.freeze([
    "applied_count",
    "violated_count",
    "outdated_count"
  ]);
  PULSE_OWNER_SETTINGS = Object.freeze(new Set([SETTING_PULSE_PROJECT_ORDER, SETTING_PULSE_PROJECT_NAMES]));
  OWNER_SETTINGS = Object.freeze(new Set([...PULSE_OWNER_SETTINGS, SETTING_REPAIRS_OFF, SETTING_RULES_STRIKE_LIMIT]));
  OPERATOR_ONLY_SETTINGS = Object.freeze(new Set([
    "integrity.owner_scope_delivery",
    "integrity.owner_scope_writes",
    "integrity.embedding_abi",
    "integrity.pack_validity_seconds",
    "notes.read_paths",
    "vault.ignore_paths",
    "vault.include_paths",
    "write_binding.path_prefixes",
    "sessions.ignore_patterns",
    "sessions.stateless_patterns",
    "sessions.ignore_message_patterns",
    "guardrails.promotion_min_signals",
    "guardrails.promotion_min_distinct_agents",
    "guardrails.promotion_min_age_days",
    "guardrails.instruction_file_max_lines",
    "guardrails.untrusted_source_delimiting",
    "guardrails.provenance_trust_ordering",
    "guardrails.owner_scoped_facts",
    "guardrails.ambient_writeback",
    "decision_model.enabled",
    "permissions.document",
    "vault_map.document",
    SETTING_TOPIC_MIN_RECORDS,
    SETTING_TOPIC_MIN_SESSIONS,
    SETTING_TOPIC_MIN_NOTES,
    SETTING_TOPIC_MIN_NOTE_SESSIONS,
    SETTING_TOPIC_MIN_NOTE_DAYS,
    SETTING_TOPIC_QUIET_DAYS,
    SETTING_SILENT_DEVICE_DAYS,
    SETTING_DREAM_APPLY_DRAFTS,
    ...OWNER_SETTINGS
  ]));
  OPERATOR_ONLY_BLOCKS = Object.freeze(new Set(["integrity"]));
  MACHINE_COMMAND_SETTINGS = Object.freeze(new Set(["hygiene.resolver_cmd"]));
  AGENT_VALUES_KEPT = Object.freeze(new Set(["guardrails.ambient_writeback", SETTING_DREAM_APPLY_DRAFTS]));
  BLOCKS_OF_OPERATOR_SETTINGS = Object.freeze(new Set([...OPERATOR_ONLY_SETTINGS].map((name) => name.split(".", 1)[0])));
  OWNER_CALL_HELP = `This is the owner's command. It runs at the owner's own terminal. Where there is none, in a
` + `script or a timer of the owner's or behind the shell prefix of an agent's session, and in a
` + `terminal an agent's program opened, the owner adds ${OWNER_STATEMENT_FLAG} (before a --). The flag is
` + `the owner's statement that the owner makes the call: an agent never writes it, it gives the
` + `owner the command to type. A child session is refused with it too.
`;
  OWNER_VERBS = Object.freeze([
    {
      words: [
        ["brain"],
        ["pulse"],
        "answer done withdraw reopen checkpoint rename name order adopt move".split(" ")
      ],
      agent: "writes the board with brain_pulse"
    },
    {
      words: [["brain"], ["settings"], ["set", "unset"]],
      operand: isOwnersSetting
    },
    { words: [["view"], ["accept"]], writesWith: "--apply" },
    {
      words: [["brain"], ["rules"], ["classify"]],
      flagsBeforeLast: true,
      agent: "classifies rules with brain_rules"
    },
    {
      words: [["brain"], ["rules"], ["restore"]],
      flagsBeforeLast: true,
      writesWith: "--apply",
      writesWithSwitch: true,
      agent: "shows the plan without --apply"
    },
    {
      words: [["brain"], ["forget-source"]],
      onlyWith: "--folder",
      writesWith: "--confirm",
      agent: "shows the plan without --confirm"
    },
    { words: [["brain"], ["repair"], ["withdraw"]], flagsBeforeLast: true },
    { words: [["brain"], ["repair"], ["undo"]], flagsBeforeLast: true, dryRun: true },
    { words: [["brain"], ["standing-rules"], ["set", "clear"]] },
    { words: [["brain"], ["redaction"], ["add", "remove"]] },
    { words: [["dream"], ["queue"], ["approve", "reject"]], flagsBeforeLast: true },
    {
      words: [["brain"], ["secret"], ["confirm"]],
      flagsBeforeLast: true,
      agent: "shows what a secret may start with `o2b brain secret list`"
    },
    { words: [["brain"], ["schema"], ["apply"]], onlyWith: "--adopt-unattested", dryRun: true },
    {
      words: [["brain"], ["bank-import"]],
      onlyWith: "--trusted-restore",
      agent: "imports a bundle without --trusted-restore"
    },
    { words: [["mcp"], ["token"], ["mint", "limit", "rotate"]] },
    { words: [["bootstrap"]], onlyWith: "--token" },
    { words: [["bootstrap"]], onlyWith: "--rotate" },
    {
      words: [["install"]],
      onlyWith: "--allow-writes",
      writesWith: "--apply",
      writesWithSwitch: true,
      dryRun: true,
      agent: "installs with --read-only or without either flag"
    },
    {
      words: [["setup"]],
      onlyWith: "--allow-writes",
      writesWith: "--apply",
      writesWithSwitch: true,
      agent: "sets up with --read-only or without either flag"
    }
  ]);
  OWNER_VERB_SWITCHES = Object.freeze(new Set([
    "--json",
    "--dry-run",
    "--worker",
    "--clear",
    "--stdin",
    "--here",
    "--force",
    "--adopt-unattested",
    "--trusted-restore",
    "--token",
    "--rotate",
    "--check",
    "--folder",
    "--confirm",
    "--include-originals",
    "--strict",
    "--yes",
    "--friction",
    "--no-vault",
    "--read-only",
    "--allow-writes",
    "--replace",
    OWNER_STATEMENT_FLAG
  ]));
  SETTING_KEYS = Object.freeze([
    SETTING_TOPIC_MIN_RECORDS,
    SETTING_TOPIC_MIN_SESSIONS,
    SETTING_TOPIC_QUIET_DAYS,
    SETTING_TOPIC_MIN_NOTES,
    SETTING_TOPIC_MIN_NOTE_SESSIONS,
    SETTING_TOPIC_MIN_NOTE_DAYS,
    SETTING_SILENT_DEVICE_DAYS,
    SETTING_DREAM_APPLY_DRAFTS,
    SETTING_DREAM_AUTO,
    SETTING_BOARD_CAPTURE,
    SETTING_BOARD_SESSION_CARDS,
    SETTING_BOARD_VAULT_BOARD,
    SETTING_BOARD_VAULT_NOTES,
    SETTING_BOARD_VAULT_CAP,
    SETTING_BOARD_OBLIGATION_LEAD_DAYS,
    SETTING_BOARD_DUE_SOON_DAYS,
    SETTING_BOARD_INBOX_EXPIRY_DAYS,
    SETTING_BOARD_QUIET_DAYS,
    SETTING_BOARD_DONE_WINDOW_DAYS,
    SETTING_BOARD_TRIGGER_DAILY_CAP,
    SETTING_PULSE_TURN_REMINDER,
    SETTING_PULSE_PROJECT_ORDER,
    SETTING_PULSE_PROJECT_NAMES,
    SETTING_VIEW_ABOUT_ME_LIMIT,
    SETTING_RULES_STRIKE_LIMIT,
    SETTING_REPAIRS_OFF
  ]);
  STATE_DIGEST_FOLDS = Object.freeze([
    "preferences",
    "pinned",
    "settings",
    "topics",
    "pinned-projects"
  ]);
  STATE_DIGEST_REQUIRED_FOLDS = Object.freeze([
    "preferences",
    "pinned",
    "settings"
  ]);
  DAY_MS = 24 * 60 * 60 * 1000;
  DUAL_WRITE_RECORD_KINDS = Object.freeze([
    SIGNAL_KIND,
    LOG_EVENT_KIND,
    LEDGER_ROW_KIND
  ]);
  DERIVED_FIELDS = Object.freeze([
    "status",
    "confirmed_at",
    "last_evidence_at",
    "applied_count",
    "violated_count",
    "confidence",
    "confidence_value",
    "evidenced_by",
    "contradicted_by",
    "lifecycle",
    "revision",
    "content_hash"
  ]);
});

// node_modules/graceful-fs/polyfills.js
var require_polyfills = __commonJS(function(exports, module) {
  var constants = __require("constants");
  var origCwd = process.cwd;
  var cwd = null;
  var platform = process.env.GRACEFUL_FS_PLATFORM || process.platform;
  process.cwd = function() {
    if (!cwd)
      cwd = origCwd.call(process);
    return cwd;
  };
  try {
    process.cwd();
  } catch (er) {}
  if (typeof process.chdir === "function") {
    chdir = process.chdir;
    process.chdir = function(d) {
      cwd = null;
      chdir.call(process, d);
    };
    if (Object.setPrototypeOf)
      Object.setPrototypeOf(process.chdir, chdir);
  }
  var chdir;
  module.exports = patch;
  function patch(fs) {
    if (constants.hasOwnProperty("O_SYMLINK") && process.version.match(/^v0\.6\.[0-2]|^v0\.5\./)) {
      patchLchmod(fs);
    }
    if (!fs.lutimes) {
      patchLutimes(fs);
    }
    fs.chown = chownFix(fs.chown);
    fs.fchown = chownFix(fs.fchown);
    fs.lchown = chownFix(fs.lchown);
    fs.chmod = chmodFix(fs.chmod);
    fs.fchmod = chmodFix(fs.fchmod);
    fs.lchmod = chmodFix(fs.lchmod);
    fs.chownSync = chownFixSync(fs.chownSync);
    fs.fchownSync = chownFixSync(fs.fchownSync);
    fs.lchownSync = chownFixSync(fs.lchownSync);
    fs.chmodSync = chmodFixSync(fs.chmodSync);
    fs.fchmodSync = chmodFixSync(fs.fchmodSync);
    fs.lchmodSync = chmodFixSync(fs.lchmodSync);
    fs.stat = statFix(fs.stat);
    fs.fstat = statFix(fs.fstat);
    fs.lstat = statFix(fs.lstat);
    fs.statSync = statFixSync(fs.statSync);
    fs.fstatSync = statFixSync(fs.fstatSync);
    fs.lstatSync = statFixSync(fs.lstatSync);
    if (fs.chmod && !fs.lchmod) {
      fs.lchmod = function(path, mode, cb) {
        if (cb)
          process.nextTick(cb);
      };
      fs.lchmodSync = function() {};
    }
    if (fs.chown && !fs.lchown) {
      fs.lchown = function(path, uid, gid, cb) {
        if (cb)
          process.nextTick(cb);
      };
      fs.lchownSync = function() {};
    }
    if (platform === "win32") {
      fs.rename = typeof fs.rename !== "function" ? fs.rename : function(fs$rename) {
        function rename(from, to, cb) {
          var start = Date.now();
          var backoff = 0;
          fs$rename(from, to, function CB(er) {
            if (er && (er.code === "EACCES" || er.code === "EPERM" || er.code === "EBUSY") && Date.now() - start < 60000) {
              setTimeout(function() {
                fs.stat(to, function(stater, st) {
                  if (stater && stater.code === "ENOENT")
                    fs$rename(from, to, CB);
                  else
                    cb(er);
                });
              }, backoff);
              if (backoff < 100)
                backoff += 10;
              return;
            }
            if (cb)
              cb(er);
          });
        }
        if (Object.setPrototypeOf)
          Object.setPrototypeOf(rename, fs$rename);
        return rename;
      }(fs.rename);
    }
    fs.read = typeof fs.read !== "function" ? fs.read : function(fs$read) {
      function read(fd, buffer, offset, length, position, callback_) {
        var callback;
        if (callback_ && typeof callback_ === "function") {
          var eagCounter = 0;
          callback = function(er, _, __) {
            if (er && er.code === "EAGAIN" && eagCounter < 10) {
              eagCounter++;
              return fs$read.call(fs, fd, buffer, offset, length, position, callback);
            }
            callback_.apply(this, arguments);
          };
        }
        return fs$read.call(fs, fd, buffer, offset, length, position, callback);
      }
      if (Object.setPrototypeOf)
        Object.setPrototypeOf(read, fs$read);
      return read;
    }(fs.read);
    fs.readSync = typeof fs.readSync !== "function" ? fs.readSync : function(fs$readSync) {
      return function(fd, buffer, offset, length, position) {
        var eagCounter = 0;
        while (true) {
          try {
            return fs$readSync.call(fs, fd, buffer, offset, length, position);
          } catch (er) {
            if (er.code === "EAGAIN" && eagCounter < 10) {
              eagCounter++;
              continue;
            }
            throw er;
          }
        }
      };
    }(fs.readSync);
    function patchLchmod(fs) {
      fs.lchmod = function(path, mode, callback) {
        fs.open(path, constants.O_WRONLY | constants.O_SYMLINK, mode, function(err, fd) {
          if (err) {
            if (callback)
              callback(err);
            return;
          }
          fs.fchmod(fd, mode, function(err) {
            fs.close(fd, function(err2) {
              if (callback)
                callback(err || err2);
            });
          });
        });
      };
      fs.lchmodSync = function(path, mode) {
        var fd = fs.openSync(path, constants.O_WRONLY | constants.O_SYMLINK, mode);
        var threw = true;
        var ret;
        try {
          ret = fs.fchmodSync(fd, mode);
          threw = false;
        } finally {
          if (threw) {
            try {
              fs.closeSync(fd);
            } catch (er) {}
          } else {
            fs.closeSync(fd);
          }
        }
        return ret;
      };
    }
    function patchLutimes(fs) {
      if (constants.hasOwnProperty("O_SYMLINK") && fs.futimes) {
        fs.lutimes = function(path, at, mt, cb) {
          fs.open(path, constants.O_SYMLINK, function(er, fd) {
            if (er) {
              if (cb)
                cb(er);
              return;
            }
            fs.futimes(fd, at, mt, function(er) {
              fs.close(fd, function(er2) {
                if (cb)
                  cb(er || er2);
              });
            });
          });
        };
        fs.lutimesSync = function(path, at, mt) {
          var fd = fs.openSync(path, constants.O_SYMLINK);
          var ret;
          var threw = true;
          try {
            ret = fs.futimesSync(fd, at, mt);
            threw = false;
          } finally {
            if (threw) {
              try {
                fs.closeSync(fd);
              } catch (er) {}
            } else {
              fs.closeSync(fd);
            }
          }
          return ret;
        };
      } else if (fs.futimes) {
        fs.lutimes = function(_a, _b, _c, cb) {
          if (cb)
            process.nextTick(cb);
        };
        fs.lutimesSync = function() {};
      }
    }
    function chmodFix(orig) {
      if (!orig)
        return orig;
      return function(target, mode, cb) {
        return orig.call(fs, target, mode, function(er) {
          if (chownErOk(er))
            er = null;
          if (cb)
            cb.apply(this, arguments);
        });
      };
    }
    function chmodFixSync(orig) {
      if (!orig)
        return orig;
      return function(target, mode) {
        try {
          return orig.call(fs, target, mode);
        } catch (er) {
          if (!chownErOk(er))
            throw er;
        }
      };
    }
    function chownFix(orig) {
      if (!orig)
        return orig;
      return function(target, uid, gid, cb) {
        return orig.call(fs, target, uid, gid, function(er) {
          if (chownErOk(er))
            er = null;
          if (cb)
            cb.apply(this, arguments);
        });
      };
    }
    function chownFixSync(orig) {
      if (!orig)
        return orig;
      return function(target, uid, gid) {
        try {
          return orig.call(fs, target, uid, gid);
        } catch (er) {
          if (!chownErOk(er))
            throw er;
        }
      };
    }
    function statFix(orig) {
      if (!orig)
        return orig;
      return function(target, options, cb) {
        if (typeof options === "function") {
          cb = options;
          options = null;
        }
        function callback(er, stats) {
          if (stats) {
            if (stats.uid < 0)
              stats.uid += 4294967296;
            if (stats.gid < 0)
              stats.gid += 4294967296;
          }
          if (cb)
            cb.apply(this, arguments);
        }
        return options ? orig.call(fs, target, options, callback) : orig.call(fs, target, callback);
      };
    }
    function statFixSync(orig) {
      if (!orig)
        return orig;
      return function(target, options) {
        var stats = options ? orig.call(fs, target, options) : orig.call(fs, target);
        if (stats) {
          if (stats.uid < 0)
            stats.uid += 4294967296;
          if (stats.gid < 0)
            stats.gid += 4294967296;
        }
        return stats;
      };
    }
    function chownErOk(er) {
      if (!er)
        return true;
      if (er.code === "ENOSYS")
        return true;
      var nonroot = !process.getuid || process.getuid() !== 0;
      if (nonroot) {
        if (er.code === "EINVAL" || er.code === "EPERM")
          return true;
      }
      return false;
    }
  }
});

// node_modules/graceful-fs/legacy-streams.js
var require_legacy_streams = __commonJS(function(exports, module) {
  var Stream = __require("stream").Stream;
  module.exports = legacy;
  function legacy(fs) {
    return {
      ReadStream,
      WriteStream
    };
    function ReadStream(path, options) {
      if (!(this instanceof ReadStream))
        return new ReadStream(path, options);
      Stream.call(this);
      var self = this;
      this.path = path;
      this.fd = null;
      this.readable = true;
      this.paused = false;
      this.flags = "r";
      this.mode = 438;
      this.bufferSize = 64 * 1024;
      options = options || {};
      var keys = Object.keys(options);
      for (var index = 0, length = keys.length;index < length; index++) {
        var key = keys[index];
        this[key] = options[key];
      }
      if (this.encoding)
        this.setEncoding(this.encoding);
      if (this.start !== undefined) {
        if (typeof this.start !== "number") {
          throw TypeError("start must be a Number");
        }
        if (this.end === undefined) {
          this.end = Infinity;
        } else if (typeof this.end !== "number") {
          throw TypeError("end must be a Number");
        }
        if (this.start > this.end) {
          throw new Error("start must be <= end");
        }
        this.pos = this.start;
      }
      if (this.fd !== null) {
        process.nextTick(function() {
          self._read();
        });
        return;
      }
      fs.open(this.path, this.flags, this.mode, function(err, fd) {
        if (err) {
          self.emit("error", err);
          self.readable = false;
          return;
        }
        self.fd = fd;
        self.emit("open", fd);
        self._read();
      });
    }
    function WriteStream(path, options) {
      if (!(this instanceof WriteStream))
        return new WriteStream(path, options);
      Stream.call(this);
      this.path = path;
      this.fd = null;
      this.writable = true;
      this.flags = "w";
      this.encoding = "binary";
      this.mode = 438;
      this.bytesWritten = 0;
      options = options || {};
      var keys = Object.keys(options);
      for (var index = 0, length = keys.length;index < length; index++) {
        var key = keys[index];
        this[key] = options[key];
      }
      if (this.start !== undefined) {
        if (typeof this.start !== "number") {
          throw TypeError("start must be a Number");
        }
        if (this.start < 0) {
          throw new Error("start must be >= zero");
        }
        this.pos = this.start;
      }
      this.busy = false;
      this._queue = [];
      if (this.fd === null) {
        this._open = fs.open;
        this._queue.push([this._open, this.path, this.flags, this.mode, undefined]);
        this.flush();
      }
    }
  }
});

// node_modules/graceful-fs/clone.js
var require_clone = __commonJS(function(exports, module) {
  module.exports = clone;
  var getPrototypeOf = Object.getPrototypeOf || function(obj) {
    return obj.__proto__;
  };
  function clone(obj) {
    if (obj === null || typeof obj !== "object")
      return obj;
    if (obj instanceof Object)
      var copy = { __proto__: getPrototypeOf(obj) };
    else
      var copy = Object.create(null);
    Object.getOwnPropertyNames(obj).forEach(function(key) {
      Object.defineProperty(copy, key, Object.getOwnPropertyDescriptor(obj, key));
    });
    return copy;
  }
});

// node_modules/graceful-fs/graceful-fs.js
var require_graceful_fs = __commonJS(function(exports, module) {
  var fs = __require("fs");
  var polyfills = require_polyfills();
  var legacy = require_legacy_streams();
  var clone = require_clone();
  var util = __require("util");
  var gracefulQueue;
  var previousSymbol;
  if (typeof Symbol === "function" && typeof Symbol.for === "function") {
    gracefulQueue = Symbol.for("graceful-fs.queue");
    previousSymbol = Symbol.for("graceful-fs.previous");
  } else {
    gracefulQueue = "___graceful-fs.queue";
    previousSymbol = "___graceful-fs.previous";
  }
  function noop() {}
  function publishQueue(context, queue) {
    Object.defineProperty(context, gracefulQueue, {
      get: function() {
        return queue;
      }
    });
  }
  var debug = noop;
  if (util.debuglog)
    debug = util.debuglog("gfs4");
  else if (/\bgfs4\b/i.test(process.env.NODE_DEBUG || ""))
    debug = function() {
      var m = util.format.apply(util, arguments);
      m = "GFS4: " + m.split(/\n/).join(`
GFS4: `);
      console.error(m);
    };
  if (!fs[gracefulQueue]) {
    queue = global[gracefulQueue] || [];
    publishQueue(fs, queue);
    fs.close = function(fs$close) {
      function close(fd, cb) {
        return fs$close.call(fs, fd, function(err) {
          if (!err) {
            resetQueue();
          }
          if (typeof cb === "function")
            cb.apply(this, arguments);
        });
      }
      Object.defineProperty(close, previousSymbol, {
        value: fs$close
      });
      return close;
    }(fs.close);
    fs.closeSync = function(fs$closeSync) {
      function closeSync(fd) {
        fs$closeSync.apply(fs, arguments);
        resetQueue();
      }
      Object.defineProperty(closeSync, previousSymbol, {
        value: fs$closeSync
      });
      return closeSync;
    }(fs.closeSync);
    if (/\bgfs4\b/i.test(process.env.NODE_DEBUG || "")) {
      process.on("exit", function() {
        debug(fs[gracefulQueue]);
        __require("assert").equal(fs[gracefulQueue].length, 0);
      });
    }
  }
  var queue;
  if (!global[gracefulQueue]) {
    publishQueue(global, fs[gracefulQueue]);
  }
  module.exports = patch(clone(fs));
  if (process.env.TEST_GRACEFUL_FS_GLOBAL_PATCH && !fs.__patched) {
    module.exports = patch(fs);
    fs.__patched = true;
  }
  function patch(fs) {
    polyfills(fs);
    fs.gracefulify = patch;
    fs.createReadStream = createReadStream;
    fs.createWriteStream = createWriteStream;
    var fs$readFile = fs.readFile;
    fs.readFile = readFile;
    function readFile(path, options, cb) {
      if (typeof options === "function")
        cb = options, options = null;
      return go$readFile(path, options, cb);
      function go$readFile(path, options, cb, startTime) {
        return fs$readFile(path, options, function(err) {
          if (err && (err.code === "EMFILE" || err.code === "ENFILE"))
            enqueue([go$readFile, [path, options, cb], err, startTime || Date.now(), Date.now()]);
          else {
            if (typeof cb === "function")
              cb.apply(this, arguments);
          }
        });
      }
    }
    var fs$writeFile = fs.writeFile;
    fs.writeFile = writeFile;
    function writeFile(path, data, options, cb) {
      if (typeof options === "function")
        cb = options, options = null;
      return go$writeFile(path, data, options, cb);
      function go$writeFile(path, data, options, cb, startTime) {
        return fs$writeFile(path, data, options, function(err) {
          if (err && (err.code === "EMFILE" || err.code === "ENFILE"))
            enqueue([go$writeFile, [path, data, options, cb], err, startTime || Date.now(), Date.now()]);
          else {
            if (typeof cb === "function")
              cb.apply(this, arguments);
          }
        });
      }
    }
    var fs$appendFile = fs.appendFile;
    if (fs$appendFile)
      fs.appendFile = appendFile;
    function appendFile(path, data, options, cb) {
      if (typeof options === "function")
        cb = options, options = null;
      return go$appendFile(path, data, options, cb);
      function go$appendFile(path, data, options, cb, startTime) {
        return fs$appendFile(path, data, options, function(err) {
          if (err && (err.code === "EMFILE" || err.code === "ENFILE"))
            enqueue([go$appendFile, [path, data, options, cb], err, startTime || Date.now(), Date.now()]);
          else {
            if (typeof cb === "function")
              cb.apply(this, arguments);
          }
        });
      }
    }
    var fs$copyFile = fs.copyFile;
    if (fs$copyFile)
      fs.copyFile = copyFile;
    function copyFile(src, dest, flags, cb) {
      if (typeof flags === "function") {
        cb = flags;
        flags = 0;
      }
      return go$copyFile(src, dest, flags, cb);
      function go$copyFile(src, dest, flags, cb, startTime) {
        return fs$copyFile(src, dest, flags, function(err) {
          if (err && (err.code === "EMFILE" || err.code === "ENFILE"))
            enqueue([go$copyFile, [src, dest, flags, cb], err, startTime || Date.now(), Date.now()]);
          else {
            if (typeof cb === "function")
              cb.apply(this, arguments);
          }
        });
      }
    }
    var fs$readdir = fs.readdir;
    fs.readdir = readdir;
    var noReaddirOptionVersions = /^v[0-5]\./;
    function readdir(path, options, cb) {
      if (typeof options === "function")
        cb = options, options = null;
      var go$readdir = noReaddirOptionVersions.test(process.version) ? function go$readdir(path, options, cb, startTime) {
        return fs$readdir(path, fs$readdirCallback(path, options, cb, startTime));
      } : function go$readdir(path, options, cb, startTime) {
        return fs$readdir(path, options, fs$readdirCallback(path, options, cb, startTime));
      };
      return go$readdir(path, options, cb);
      function fs$readdirCallback(path, options, cb, startTime) {
        return function(err, files) {
          if (err && (err.code === "EMFILE" || err.code === "ENFILE"))
            enqueue([
              go$readdir,
              [path, options, cb],
              err,
              startTime || Date.now(),
              Date.now()
            ]);
          else {
            if (files && files.sort)
              files.sort();
            if (typeof cb === "function")
              cb.call(this, err, files);
          }
        };
      }
    }
    if (process.version.substr(0, 4) === "v0.8") {
      var legStreams = legacy(fs);
      ReadStream = legStreams.ReadStream;
      WriteStream = legStreams.WriteStream;
    }
    var fs$ReadStream = fs.ReadStream;
    if (fs$ReadStream) {
      ReadStream.prototype = Object.create(fs$ReadStream.prototype);
      ReadStream.prototype.open = ReadStream$open;
    }
    var fs$WriteStream = fs.WriteStream;
    if (fs$WriteStream) {
      WriteStream.prototype = Object.create(fs$WriteStream.prototype);
      WriteStream.prototype.open = WriteStream$open;
    }
    Object.defineProperty(fs, "ReadStream", {
      get: function() {
        return ReadStream;
      },
      set: function(val) {
        ReadStream = val;
      },
      enumerable: true,
      configurable: true
    });
    Object.defineProperty(fs, "WriteStream", {
      get: function() {
        return WriteStream;
      },
      set: function(val) {
        WriteStream = val;
      },
      enumerable: true,
      configurable: true
    });
    var FileReadStream = ReadStream;
    Object.defineProperty(fs, "FileReadStream", {
      get: function() {
        return FileReadStream;
      },
      set: function(val) {
        FileReadStream = val;
      },
      enumerable: true,
      configurable: true
    });
    var FileWriteStream = WriteStream;
    Object.defineProperty(fs, "FileWriteStream", {
      get: function() {
        return FileWriteStream;
      },
      set: function(val) {
        FileWriteStream = val;
      },
      enumerable: true,
      configurable: true
    });
    function ReadStream(path, options) {
      if (this instanceof ReadStream)
        return fs$ReadStream.apply(this, arguments), this;
      else
        return ReadStream.apply(Object.create(ReadStream.prototype), arguments);
    }
    function ReadStream$open() {
      var that = this;
      open(that.path, that.flags, that.mode, function(err, fd) {
        if (err) {
          if (that.autoClose)
            that.destroy();
          that.emit("error", err);
        } else {
          that.fd = fd;
          that.emit("open", fd);
          that.read();
        }
      });
    }
    function WriteStream(path, options) {
      if (this instanceof WriteStream)
        return fs$WriteStream.apply(this, arguments), this;
      else
        return WriteStream.apply(Object.create(WriteStream.prototype), arguments);
    }
    function WriteStream$open() {
      var that = this;
      open(that.path, that.flags, that.mode, function(err, fd) {
        if (err) {
          that.destroy();
          that.emit("error", err);
        } else {
          that.fd = fd;
          that.emit("open", fd);
        }
      });
    }
    function createReadStream(path, options) {
      return new fs.ReadStream(path, options);
    }
    function createWriteStream(path, options) {
      return new fs.WriteStream(path, options);
    }
    var fs$open = fs.open;
    fs.open = open;
    function open(path, flags, mode, cb) {
      if (typeof mode === "function")
        cb = mode, mode = null;
      return go$open(path, flags, mode, cb);
      function go$open(path, flags, mode, cb, startTime) {
        return fs$open(path, flags, mode, function(err, fd) {
          if (err && (err.code === "EMFILE" || err.code === "ENFILE"))
            enqueue([go$open, [path, flags, mode, cb], err, startTime || Date.now(), Date.now()]);
          else {
            if (typeof cb === "function")
              cb.apply(this, arguments);
          }
        });
      }
    }
    return fs;
  }
  function enqueue(elem) {
    debug("ENQUEUE", elem[0].name, elem[1]);
    fs[gracefulQueue].push(elem);
    retry();
  }
  var retryTimer;
  function resetQueue() {
    var now = Date.now();
    for (var i = 0;i < fs[gracefulQueue].length; ++i) {
      if (fs[gracefulQueue][i].length > 2) {
        fs[gracefulQueue][i][3] = now;
        fs[gracefulQueue][i][4] = now;
      }
    }
    retry();
  }
  function retry() {
    clearTimeout(retryTimer);
    retryTimer = undefined;
    if (fs[gracefulQueue].length === 0)
      return;
    var elem = fs[gracefulQueue].shift();
    var fn = elem[0];
    var args = elem[1];
    var err = elem[2];
    var startTime = elem[3];
    var lastTime = elem[4];
    if (startTime === undefined) {
      debug("RETRY", fn.name, args);
      fn.apply(null, args);
    } else if (Date.now() - startTime >= 60000) {
      debug("TIMEOUT", fn.name, args);
      var cb = args.pop();
      if (typeof cb === "function")
        cb.call(null, err);
    } else {
      var sinceAttempt = Date.now() - lastTime;
      var sinceStart = Math.max(lastTime - startTime, 1);
      var desiredDelay = Math.min(sinceStart * 1.2, 100);
      if (sinceAttempt >= desiredDelay) {
        debug("RETRY", fn.name, args);
        fn.apply(null, args.concat([startTime]));
      } else {
        fs[gracefulQueue].push(elem);
      }
    }
    if (retryTimer === undefined) {
      retryTimer = setTimeout(retry, 0);
    }
  }
});

// node_modules/retry/lib/retry_operation.js
var require_retry_operation = __commonJS(function(exports, module) {
  function RetryOperation(timeouts, options) {
    if (typeof options === "boolean") {
      options = { forever: options };
    }
    this._originalTimeouts = JSON.parse(JSON.stringify(timeouts));
    this._timeouts = timeouts;
    this._options = options || {};
    this._maxRetryTime = options && options.maxRetryTime || Infinity;
    this._fn = null;
    this._errors = [];
    this._attempts = 1;
    this._operationTimeout = null;
    this._operationTimeoutCb = null;
    this._timeout = null;
    this._operationStart = null;
    if (this._options.forever) {
      this._cachedTimeouts = this._timeouts.slice(0);
    }
  }
  module.exports = RetryOperation;
  RetryOperation.prototype.reset = function() {
    this._attempts = 1;
    this._timeouts = this._originalTimeouts;
  };
  RetryOperation.prototype.stop = function() {
    if (this._timeout) {
      clearTimeout(this._timeout);
    }
    this._timeouts = [];
    this._cachedTimeouts = null;
  };
  RetryOperation.prototype.retry = function(err) {
    if (this._timeout) {
      clearTimeout(this._timeout);
    }
    if (!err) {
      return false;
    }
    var currentTime = new Date().getTime();
    if (err && currentTime - this._operationStart >= this._maxRetryTime) {
      this._errors.unshift(new Error("RetryOperation timeout occurred"));
      return false;
    }
    this._errors.push(err);
    var timeout = this._timeouts.shift();
    if (timeout === undefined) {
      if (this._cachedTimeouts) {
        this._errors.splice(this._errors.length - 1, this._errors.length);
        this._timeouts = this._cachedTimeouts.slice(0);
        timeout = this._timeouts.shift();
      } else {
        return false;
      }
    }
    var self = this;
    var timer = setTimeout(function() {
      self._attempts++;
      if (self._operationTimeoutCb) {
        self._timeout = setTimeout(function() {
          self._operationTimeoutCb(self._attempts);
        }, self._operationTimeout);
        if (self._options.unref) {
          self._timeout.unref();
        }
      }
      self._fn(self._attempts);
    }, timeout);
    if (this._options.unref) {
      timer.unref();
    }
    return true;
  };
  RetryOperation.prototype.attempt = function(fn, timeoutOps) {
    this._fn = fn;
    if (timeoutOps) {
      if (timeoutOps.timeout) {
        this._operationTimeout = timeoutOps.timeout;
      }
      if (timeoutOps.cb) {
        this._operationTimeoutCb = timeoutOps.cb;
      }
    }
    var self = this;
    if (this._operationTimeoutCb) {
      this._timeout = setTimeout(function() {
        self._operationTimeoutCb();
      }, self._operationTimeout);
    }
    this._operationStart = new Date().getTime();
    this._fn(this._attempts);
  };
  RetryOperation.prototype.try = function(fn) {
    console.log("Using RetryOperation.try() is deprecated");
    this.attempt(fn);
  };
  RetryOperation.prototype.start = function(fn) {
    console.log("Using RetryOperation.start() is deprecated");
    this.attempt(fn);
  };
  RetryOperation.prototype.start = RetryOperation.prototype.try;
  RetryOperation.prototype.errors = function() {
    return this._errors;
  };
  RetryOperation.prototype.attempts = function() {
    return this._attempts;
  };
  RetryOperation.prototype.mainError = function() {
    if (this._errors.length === 0) {
      return null;
    }
    var counts = {};
    var mainError = null;
    var mainErrorCount = 0;
    for (var i = 0;i < this._errors.length; i++) {
      var error = this._errors[i];
      var message = error.message;
      var count = (counts[message] || 0) + 1;
      counts[message] = count;
      if (count >= mainErrorCount) {
        mainError = error;
        mainErrorCount = count;
      }
    }
    return mainError;
  };
});

// node_modules/retry/lib/retry.js
var require_retry = __commonJS(function(exports) {
  var RetryOperation = require_retry_operation();
  exports.operation = function(options) {
    var timeouts = exports.timeouts(options);
    return new RetryOperation(timeouts, {
      forever: options && options.forever,
      unref: options && options.unref,
      maxRetryTime: options && options.maxRetryTime
    });
  };
  exports.timeouts = function(options) {
    if (options instanceof Array) {
      return [].concat(options);
    }
    var opts = {
      retries: 10,
      factor: 2,
      minTimeout: 1 * 1000,
      maxTimeout: Infinity,
      randomize: false
    };
    for (var key in options) {
      opts[key] = options[key];
    }
    if (opts.minTimeout > opts.maxTimeout) {
      throw new Error("minTimeout is greater than maxTimeout");
    }
    var timeouts = [];
    for (var i = 0;i < opts.retries; i++) {
      timeouts.push(this.createTimeout(i, opts));
    }
    if (options && options.forever && !timeouts.length) {
      timeouts.push(this.createTimeout(i, opts));
    }
    timeouts.sort(function(a, b) {
      return a - b;
    });
    return timeouts;
  };
  exports.createTimeout = function(attempt, opts) {
    var random = opts.randomize ? Math.random() + 1 : 1;
    var timeout = Math.round(random * opts.minTimeout * Math.pow(opts.factor, attempt));
    timeout = Math.min(timeout, opts.maxTimeout);
    return timeout;
  };
  exports.wrap = function(obj, options, methods) {
    if (options instanceof Array) {
      methods = options;
      options = null;
    }
    if (!methods) {
      methods = [];
      for (var key in obj) {
        if (typeof obj[key] === "function") {
          methods.push(key);
        }
      }
    }
    for (var i = 0;i < methods.length; i++) {
      var method = methods[i];
      var original = obj[method];
      obj[method] = function retryWrapper(original) {
        var op = exports.operation(options);
        var args = Array.prototype.slice.call(arguments, 1);
        var callback = args.pop();
        args.push(function(err) {
          if (op.retry(err)) {
            return;
          }
          if (err) {
            arguments[0] = op.mainError();
          }
          callback.apply(this, arguments);
        });
        op.attempt(function() {
          original.apply(obj, args);
        });
      }.bind(obj, original);
      obj[method].options = options;
    }
  };
});

// node_modules/signal-exit/signals.js
var require_signals = __commonJS(function(exports, module) {
  module.exports = [
    "SIGABRT",
    "SIGALRM",
    "SIGHUP",
    "SIGINT",
    "SIGTERM"
  ];
  if (process.platform !== "win32") {
    module.exports.push("SIGVTALRM", "SIGXCPU", "SIGXFSZ", "SIGUSR2", "SIGTRAP", "SIGSYS", "SIGQUIT", "SIGIOT");
  }
  if (process.platform === "linux") {
    module.exports.push("SIGIO", "SIGPOLL", "SIGPWR", "SIGSTKFLT", "SIGUNUSED");
  }
});

// node_modules/signal-exit/index.js
var require_signal_exit = __commonJS(function(exports, module) {
  var process2 = global.process;
  var processOk = function(process2) {
    return process2 && typeof process2 === "object" && typeof process2.removeListener === "function" && typeof process2.emit === "function" && typeof process2.reallyExit === "function" && typeof process2.listeners === "function" && typeof process2.kill === "function" && typeof process2.pid === "number" && typeof process2.on === "function";
  };
  if (!processOk(process2)) {
    module.exports = function() {
      return function() {};
    };
  } else {
    assert = __require("assert");
    signals = require_signals();
    isWin = /^win/i.test(process2.platform);
    EE = __require("events");
    if (typeof EE !== "function") {
      EE = EE.EventEmitter;
    }
    if (process2.__signal_exit_emitter__) {
      emitter = process2.__signal_exit_emitter__;
    } else {
      emitter = process2.__signal_exit_emitter__ = new EE;
      emitter.count = 0;
      emitter.emitted = {};
    }
    if (!emitter.infinite) {
      emitter.setMaxListeners(Infinity);
      emitter.infinite = true;
    }
    module.exports = function(cb, opts) {
      if (!processOk(global.process)) {
        return function() {};
      }
      assert.equal(typeof cb, "function", "a callback must be provided for exit handler");
      if (loaded === false) {
        load();
      }
      var ev = "exit";
      if (opts && opts.alwaysLast) {
        ev = "afterexit";
      }
      var remove = function() {
        emitter.removeListener(ev, cb);
        if (emitter.listeners("exit").length === 0 && emitter.listeners("afterexit").length === 0) {
          unload();
        }
      };
      emitter.on(ev, cb);
      return remove;
    };
    unload = function unload() {
      if (!loaded || !processOk(global.process)) {
        return;
      }
      loaded = false;
      signals.forEach(function(sig) {
        try {
          process2.removeListener(sig, sigListeners[sig]);
        } catch (er) {}
      });
      process2.emit = originalProcessEmit;
      process2.reallyExit = originalProcessReallyExit;
      emitter.count -= 1;
    };
    module.exports.unload = unload;
    emit = function emit(event, code, signal) {
      if (emitter.emitted[event]) {
        return;
      }
      emitter.emitted[event] = true;
      emitter.emit(event, code, signal);
    };
    sigListeners = {};
    signals.forEach(function(sig) {
      sigListeners[sig] = function listener() {
        if (!processOk(global.process)) {
          return;
        }
        var listeners = process2.listeners(sig);
        if (listeners.length === emitter.count) {
          unload();
          emit("exit", null, sig);
          emit("afterexit", null, sig);
          if (isWin && sig === "SIGHUP") {
            sig = "SIGINT";
          }
          process2.kill(process2.pid, sig);
        }
      };
    });
    module.exports.signals = function() {
      return signals;
    };
    loaded = false;
    load = function load() {
      if (loaded || !processOk(global.process)) {
        return;
      }
      loaded = true;
      emitter.count += 1;
      signals = signals.filter(function(sig) {
        try {
          process2.on(sig, sigListeners[sig]);
          return true;
        } catch (er) {
          return false;
        }
      });
      process2.emit = processEmit;
      process2.reallyExit = processReallyExit;
    };
    module.exports.load = load;
    originalProcessReallyExit = process2.reallyExit;
    processReallyExit = function processReallyExit(code) {
      if (!processOk(global.process)) {
        return;
      }
      process2.exitCode = code || 0;
      emit("exit", process2.exitCode, null);
      emit("afterexit", process2.exitCode, null);
      originalProcessReallyExit.call(process2, process2.exitCode);
    };
    originalProcessEmit = process2.emit;
    processEmit = function processEmit(ev, arg) {
      if (ev === "exit" && processOk(global.process)) {
        if (arg !== undefined) {
          process2.exitCode = arg;
        }
        var ret = originalProcessEmit.apply(this, arguments);
        emit("exit", process2.exitCode, null);
        emit("afterexit", process2.exitCode, null);
        return ret;
      } else {
        return originalProcessEmit.apply(this, arguments);
      }
    };
  }
  var assert;
  var signals;
  var isWin;
  var EE;
  var emitter;
  var unload;
  var emit;
  var sigListeners;
  var loaded;
  var load;
  var originalProcessReallyExit;
  var processReallyExit;
  var originalProcessEmit;
  var processEmit;
});

// node_modules/proper-lockfile/lib/mtime-precision.js
var require_mtime_precision = __commonJS(function(exports, module) {
  var cacheSymbol = /* @__PURE__ */ Symbol();
  function probe(file, fs, callback) {
    const cachedPrecision = fs[cacheSymbol];
    if (cachedPrecision) {
      return fs.stat(file, (err, stat) => {
        if (err) {
          return callback(err);
        }
        callback(null, stat.mtime, cachedPrecision);
      });
    }
    const mtime = new Date(Math.ceil(Date.now() / 1000) * 1000 + 5);
    fs.utimes(file, mtime, mtime, (err) => {
      if (err) {
        return callback(err);
      }
      fs.stat(file, (err, stat) => {
        if (err) {
          return callback(err);
        }
        const precision = stat.mtime.getTime() % 1000 === 0 ? "s" : "ms";
        Object.defineProperty(fs, cacheSymbol, { value: precision });
        callback(null, stat.mtime, precision);
      });
    });
  }
  function getMtime(precision) {
    let now = Date.now();
    if (precision === "s") {
      now = Math.ceil(now / 1000) * 1000;
    }
    return new Date(now);
  }
  exports.probe = probe;
  exports.getMtime = getMtime;
});

// node_modules/proper-lockfile/lib/lockfile.js
var require_lockfile = __commonJS(function(exports, module) {
  var path = __require("path");
  var fs = require_graceful_fs();
  var retry = require_retry();
  var onExit = require_signal_exit();
  var mtimePrecision = require_mtime_precision();
  var locks = {};
  function getLockFile(file, options) {
    return options.lockfilePath || `${file}.lock`;
  }
  function resolveCanonicalPath(file, options, callback) {
    if (!options.realpath) {
      return callback(null, path.resolve(file));
    }
    options.fs.realpath(file, callback);
  }
  function acquireLock(file, options, callback) {
    const lockfilePath = getLockFile(file, options);
    options.fs.mkdir(lockfilePath, (err) => {
      if (!err) {
        return mtimePrecision.probe(lockfilePath, options.fs, (err, mtime, mtimePrecision) => {
          if (err) {
            options.fs.rmdir(lockfilePath, () => {});
            return callback(err);
          }
          callback(null, mtime, mtimePrecision);
        });
      }
      if (err.code !== "EEXIST") {
        return callback(err);
      }
      if (options.stale <= 0) {
        return callback(Object.assign(new Error("Lock file is already being held"), { code: "ELOCKED", file }));
      }
      options.fs.stat(lockfilePath, (err, stat) => {
        if (err) {
          if (err.code === "ENOENT") {
            return acquireLock(file, { ...options, stale: 0 }, callback);
          }
          return callback(err);
        }
        if (!isLockStale(stat, options)) {
          return callback(Object.assign(new Error("Lock file is already being held"), { code: "ELOCKED", file }));
        }
        removeLock(file, options, (err) => {
          if (err) {
            return callback(err);
          }
          acquireLock(file, { ...options, stale: 0 }, callback);
        });
      });
    });
  }
  function isLockStale(stat, options) {
    return stat.mtime.getTime() < Date.now() - options.stale;
  }
  function removeLock(file, options, callback) {
    options.fs.rmdir(getLockFile(file, options), (err) => {
      if (err && err.code !== "ENOENT") {
        return callback(err);
      }
      callback();
    });
  }
  function updateLock(file, options) {
    const lock = locks[file];
    if (lock.updateTimeout) {
      return;
    }
    lock.updateDelay = lock.updateDelay || options.update;
    lock.updateTimeout = setTimeout(() => {
      lock.updateTimeout = null;
      options.fs.stat(lock.lockfilePath, (err, stat) => {
        const isOverThreshold = lock.lastUpdate + options.stale < Date.now();
        if (err) {
          if (err.code === "ENOENT" || isOverThreshold) {
            return setLockAsCompromised(file, lock, Object.assign(err, { code: "ECOMPROMISED" }));
          }
          lock.updateDelay = 1000;
          return updateLock(file, options);
        }
        const isMtimeOurs = lock.mtime.getTime() === stat.mtime.getTime();
        if (!isMtimeOurs) {
          return setLockAsCompromised(file, lock, Object.assign(new Error("Unable to update lock within the stale threshold"), { code: "ECOMPROMISED" }));
        }
        const mtime = mtimePrecision.getMtime(lock.mtimePrecision);
        options.fs.utimes(lock.lockfilePath, mtime, mtime, (err) => {
          const isOverThreshold = lock.lastUpdate + options.stale < Date.now();
          if (lock.released) {
            return;
          }
          if (err) {
            if (err.code === "ENOENT" || isOverThreshold) {
              return setLockAsCompromised(file, lock, Object.assign(err, { code: "ECOMPROMISED" }));
            }
            lock.updateDelay = 1000;
            return updateLock(file, options);
          }
          lock.mtime = mtime;
          lock.lastUpdate = Date.now();
          lock.updateDelay = null;
          updateLock(file, options);
        });
      });
    }, lock.updateDelay);
    if (lock.updateTimeout.unref) {
      lock.updateTimeout.unref();
    }
  }
  function setLockAsCompromised(file, lock, err) {
    lock.released = true;
    if (lock.updateTimeout) {
      clearTimeout(lock.updateTimeout);
    }
    if (locks[file] === lock) {
      delete locks[file];
    }
    lock.options.onCompromised(err);
  }
  function lock(file, options, callback) {
    options = {
      stale: 1e4,
      update: null,
      realpath: true,
      retries: 0,
      fs,
      onCompromised: (err) => {
        throw err;
      },
      ...options
    };
    options.retries = options.retries || 0;
    options.retries = typeof options.retries === "number" ? { retries: options.retries } : options.retries;
    options.stale = Math.max(options.stale || 0, 2000);
    options.update = options.update == null ? options.stale / 2 : options.update || 0;
    options.update = Math.max(Math.min(options.update, options.stale / 2), 1000);
    resolveCanonicalPath(file, options, (err, file) => {
      if (err) {
        return callback(err);
      }
      const operation2 = retry.operation(options.retries);
      operation2.attempt(() => {
        acquireLock(file, options, (err, mtime, mtimePrecision) => {
          if (operation2.retry(err)) {
            return;
          }
          if (err) {
            return callback(operation2.mainError());
          }
          const lock = locks[file] = {
            lockfilePath: getLockFile(file, options),
            mtime,
            mtimePrecision,
            options,
            lastUpdate: Date.now()
          };
          updateLock(file, options);
          callback(null, (releasedCallback) => {
            if (lock.released) {
              return releasedCallback && releasedCallback(Object.assign(new Error("Lock is already released"), { code: "ERELEASED" }));
            }
            unlock(file, { ...options, realpath: false }, releasedCallback);
          });
        });
      });
    });
  }
  function unlock(file, options, callback) {
    options = {
      fs,
      realpath: true,
      ...options
    };
    resolveCanonicalPath(file, options, (err, file) => {
      if (err) {
        return callback(err);
      }
      const lock = locks[file];
      if (!lock) {
        return callback(Object.assign(new Error("Lock is not acquired/owned by you"), { code: "ENOTACQUIRED" }));
      }
      lock.updateTimeout && clearTimeout(lock.updateTimeout);
      lock.released = true;
      delete locks[file];
      removeLock(file, options, callback);
    });
  }
  function check(file, options, callback) {
    options = {
      stale: 1e4,
      realpath: true,
      fs,
      ...options
    };
    options.stale = Math.max(options.stale || 0, 2000);
    resolveCanonicalPath(file, options, (err, file) => {
      if (err) {
        return callback(err);
      }
      options.fs.stat(getLockFile(file, options), (err, stat) => {
        if (err) {
          return err.code === "ENOENT" ? callback(null, false) : callback(err);
        }
        return callback(null, !isLockStale(stat, options));
      });
    });
  }
  function getLocks() {
    return locks;
  }
  onExit(() => {
    for (const file in locks) {
      const options = locks[file].options;
      try {
        options.fs.rmdirSync(getLockFile(file, options));
      } catch (e) {}
    }
  });
  exports.lock = lock;
  exports.unlock = unlock;
  exports.check = check;
  exports.getLocks = getLocks;
});

// node_modules/proper-lockfile/lib/adapter.js
var require_adapter = __commonJS(function(exports, module) {
  var fs = require_graceful_fs();
  function createSyncFs(fs) {
    const methods = ["mkdir", "realpath", "stat", "rmdir", "utimes"];
    const newFs = { ...fs };
    methods.forEach((method) => {
      newFs[method] = (...args) => {
        const callback = args.pop();
        let ret;
        try {
          ret = fs[`${method}Sync`](...args);
        } catch (err) {
          return callback(err);
        }
        callback(null, ret);
      };
    });
    return newFs;
  }
  function toPromise(method) {
    return (...args) => new Promise((resolve, reject) => {
      args.push((err, result) => {
        if (err) {
          reject(err);
        } else {
          resolve(result);
        }
      });
      method(...args);
    });
  }
  function toSync(method) {
    return (...args) => {
      let err;
      let result;
      args.push((_err, _result) => {
        err = _err;
        result = _result;
      });
      method(...args);
      if (err) {
        throw err;
      }
      return result;
    };
  }
  function toSyncOptions(options) {
    options = { ...options };
    options.fs = createSyncFs(options.fs || fs);
    if (typeof options.retries === "number" && options.retries > 0 || options.retries && typeof options.retries.retries === "number" && options.retries.retries > 0) {
      throw Object.assign(new Error("Cannot use retries with the sync api"), { code: "ESYNC" });
    }
    return options;
  }
  module.exports = {
    toPromise,
    toSync,
    toSyncOptions
  };
});

// node_modules/proper-lockfile/index.js
var require_proper_lockfile = __commonJS(function(exports, module) {
  var lockfile = require_lockfile();
  var { toPromise, toSync, toSyncOptions } = require_adapter();
  async function lock(file, options) {
    const release = await toPromise(lockfile.lock)(file, options);
    return toPromise(release);
  }
  function lockSync(file, options) {
    const release = toSync(lockfile.lock)(file, toSyncOptions(options));
    return toSync(release);
  }
  function unlock(file, options) {
    return toPromise(lockfile.unlock)(file, options);
  }
  function unlockSync(file, options) {
    return toSync(lockfile.unlock)(file, toSyncOptions(options));
  }
  function check(file, options) {
    return toPromise(lockfile.check)(file, options);
  }
  function checkSync(file, options) {
    return toSync(lockfile.check)(file, toSyncOptions(options));
  }
  module.exports = lock;
  module.exports.lock = lock;
  module.exports.unlock = unlock;
  module.exports.lockSync = lockSync;
  module.exports.unlockSync = unlockSync;
  module.exports.check = check;
  module.exports.checkSync = checkSync;
});

// src/core/fs-lock.ts
import * as fs from "node:fs";
import {
  closeSync as closeSync4,
  fstatSync as fstatSync4,
  lstatSync as lstatSync4,
  mkdirSync as mkdirSync4,
  openSync as openSync4,
  rmdirSync as rmdirSync2,
  unlinkSync as unlinkSync2
} from "node:fs";
import { createHash as createHash2, randomBytes } from "node:crypto";
import { dirname as dirname6, join as join8, resolve as resolve6 } from "node:path";
function codeOf(err) {
  return err?.code;
}
function isRefusalCode(code) {
  return code === "EPERM" || code === "EACCES";
}
function isRemovalRefusal(err) {
  const syscall = err?.syscall;
  return typeof syscall === "string" && REMOVAL_SYSCALLS.has(syscall);
}
function isRemovalRefusalTransient(lockPath) {
  try {
    return !nameExists(lockPath);
  } catch {
    return false;
  }
}
function nameExists(path) {
  try {
    lstatSync4(path);
    return true;
  } catch (err) {
    const code = codeOf(err);
    if (code === "ENOENT" || isRefusalCode(code))
      return false;
    throw Object.assign(new Error(`cannot inspect lock path ${path}`, { cause: err }), { path });
  }
}
function directoryAcceptsEntries(lockPath, kind) {
  const probe = join8(dirname6(lockPath), `${LOCK_PROBE_PREFIX}${randomBytes(6).toString("hex")}`);
  try {
    if (kind === "directory") {
      mkdirSync4(probe);
    } else {
      const fd = openSync4(probe, "wx", 384);
      try {
        closeSync4(fd);
      } catch (err) {
        try {
          unlinkSync2(probe);
        } catch (cleanupErr) {
          throw new LockProbeCleanupError(probe, cleanupErr);
        }
        throw Object.assign(new Error(`cannot close lock probe ${probe}`, { cause: err }), {
          path: probe
        });
      }
    }
  } catch (err) {
    if (isRefusalCode(codeOf(err)))
      return false;
    throw err;
  }
  try {
    if (kind === "directory")
      rmdirSync2(probe);
    else
      unlinkSync2(probe);
  } catch (err) {
    throw new LockProbeCleanupError(probe, err);
  }
  return true;
}
function classifyLockCreateError(err, lockPath, kind) {
  const code = codeOf(err);
  if (code === "EEXIST" || code === "ELOCKED")
    return "held";
  if (isRemovalRefusal(err)) {
    return isRemovalRefusalTransient(lockPath) ? "releasing" : "removal-refused";
  }
  if (code === "EROFS")
    throw new LockDirectoryRefusedError(lockPath, err);
  if (!isRefusalCode(code))
    return null;
  if (nameExists(lockPath))
    return "held";
  if (directoryAcceptsEntries(lockPath, kind))
    return "releasing";
  throw new LockDirectoryRefusedError(lockPath, err);
}
function tryCreateLockName(lockPath, kind, create, bound) {
  let cutShort = false;
  for (let settle = 0;; settle++) {
    try {
      return { created: create() };
    } catch (err) {
      const answer = classifyLockCreateError(err, lockPath, kind);
      if (answer === null)
        throw err;
      const delay = RELEASE_SETTLE_DELAYS_MS[settle];
      if (delay === undefined) {
        if (answer === "removal-refused" && !cutShort) {
          throw new LockRemovalRefusedError(lockPath, err);
        }
        return { held: err };
      }
      if (answer === "held")
        return { held: err };
      if (delay > 0) {
        if (bound === undefined)
          sleepSync(delay);
        else {
          const left = bound.deadline - bound.now();
          if (left <= 0)
            return { held: err };
          if (left < delay)
            cutShort = true;
          (bound.sleep ?? sleepSync)(Math.min(delay, left));
        }
      }
    }
  }
}
function heldError(lockPath, cause) {
  const held = new Error(`Lock file is already being held: ${lockPath}`, {
    cause
  });
  held.code = "ELOCKED";
  held.path = lockPath;
  return held;
}
function lockMemoryOf(lockPath) {
  const folder = dirname6(lockPath);
  let memory = lockMemory.get(folder);
  if (memory === undefined) {
    if (lockMemory.size >= LOCK_MEMORY_FOLDERS) {
      const oldest = lockMemory.keys().next();
      if (oldest.done !== true)
        lockMemory.delete(oldest.value);
    }
    memory = {};
    lockMemory.set(folder, memory);
  }
  return memory;
}
function carryLockMemory(from, to) {
  for (const key of Object.getOwnPropertySymbols(from)) {
    if (Object.getOwnPropertyDescriptor(to, key) !== undefined)
      continue;
    const remembered = Object.getOwnPropertyDescriptor(from, key);
    if (remembered === undefined)
      continue;
    try {
      Object.defineProperty(to, key, remembered);
    } catch {}
  }
}
function lockDirSync(target, options) {
  return attemptDirLockSync(target, options, lockFsFor(`${resolve6(target)}.lock`, options.stale, false));
}
function attemptDirLockSync(target, options, lockFs) {
  const lockPath = `${resolve6(target)}.lock`;
  const memory = lockMemoryOf(lockPath);
  carryLockMemory(memory, lockFs.fs);
  const outcome = tryCreateLockName(lockPath, "directory", () => {
    lockFs.beginAttempt();
    return import_proper_lockfile.default.lockSync(target, {
      stale: options.stale,
      realpath: false,
      ...options.onCompromised === undefined ? {} : { onCompromised: options.onCompromised },
      fs: lockFs.fs
    });
  }, options.settle);
  if ("created" in outcome) {
    carryLockMemory(lockFs.fs, memory);
    return outcome.created;
  }
  throw codeOf(outcome.held) === "ELOCKED" ? outcome.held : heldError(lockPath, outcome.held);
}
function lockDirIdentity(path) {
  const st = lstatSync4(path, { bigint: true });
  return st.ino === 0n ? null : { dev: st.dev, ino: st.ino, birth: st.birthtimeNs };
}
function sameLockDir(seen, now) {
  if (seen === null || now === null)
    return true;
  return seen.dev === now.dev && seen.ino === now.ino && seen.birth === now.birth;
}
function libraryStaleMs(stale) {
  return Math.max(stale || 0, LIBRARY_LEAST_STALE_MS);
}
function youngerThan(mtimeNs, staleMs) {
  return Number(mtimeNs / 1000000n) >= Date.now() - staleMs;
}
function shortHash(text) {
  return createHash2("sha256").update(text).digest("hex").slice(0, 12);
}
function lookAtLockDir(lockPath) {
  let st;
  try {
    st = lstatSync4(lockPath, { bigint: true });
  } catch (err) {
    if (codeOf(err) === "ENOENT")
      return null;
    throw err;
  }
  return {
    stamp: shortHash(`${st.dev}:${st.ino}:${st.birthtimeNs}:${st.mtimeNs}`),
    mtimeNs: st.mtimeNs
  };
}
function stampNow(path) {
  try {
    return lookAtLockDir(path)?.stamp ?? null;
  } catch {
    return null;
  }
}
function claimTakeover(claim, staleMs) {
  let won = false;
  const make = () => {
    try {
      mkdirSync4(claim);
      won = true;
    } catch (err) {
      if (codeOf(err) !== "EEXIST")
        throw err;
    }
  };
  make();
  if (!won) {
    try {
      const seen = lookAtLockDir(claim);
      if (seen === null)
        return null;
      if (youngerThan(seen.mtimeNs, staleMs))
        return null;
      if (stampNow(claim) === seen.stamp) {
        try {
          rmdirSync2(claim);
        } catch (err) {
          if (codeOf(err) !== "ENOENT")
            throw err;
        }
        make();
      }
    } catch (err) {
      if (codeOf(err) === "ENOENT")
        return null;
      throw err;
    }
  }
  return won ? stampNow(claim) : null;
}
function takeOverStaleLock(lockPath, staleMs) {
  const stale = lookAtLockDir(lockPath);
  if (stale === null || youngerThan(stale.mtimeNs, staleMs))
    return;
  const claim = join8(dirname6(lockPath), `${LOCK_TAKEOVER_CLAIM_PREFIX}${stale.stamp}`);
  const mine = claimTakeover(claim, staleMs);
  if (mine === null)
    return;
  try {
    const now = lookAtLockDir(lockPath);
    if (now !== null && now.stamp === stale.stamp) {
      try {
        rmdirSync2(lockPath);
      } catch (err) {
        if (codeOf(err) !== "ENOENT")
          throw err;
      }
    }
  } finally {
    if (mine === stampNow(claim)) {
      try {
        rmdirSync2(claim);
      } catch {}
    }
  }
}
function plainRemoval(path, ...rest) {
  fs.rmdirSync(path, ...rest);
}
function callFs(name) {
  const into = fs[name];
  if (into === undefined)
    throw new TypeError(`node:fs has no ${name}`);
  return into;
}
function lockFsFor(lockPath, stale, ownsRelease) {
  const staleMs = libraryStaleMs(stale);
  let made;
  let taken = false;
  const isLock = (path) => resolve6(String(path)) === lockPath;
  const isOwn = () => {
    if (made === undefined)
      return false;
    try {
      return sameLockDir(made, lockDirIdentity(lockPath));
    } catch {
      return false;
    }
  };
  const record = (path) => {
    if (!isLock(path))
      return;
    taken = true;
    if (!ownsRelease)
      return;
    try {
      made = lockDirIdentity(lockPath);
    } catch {
      made = null;
    }
  };
  const forget = () => {
    taken = false;
    made = undefined;
  };
  const remove = (path, ...rest) => {
    if (!isLock(path)) {
      plainRemoval(path, ...rest);
      return;
    }
    if (!taken) {
      takeOverStaleLock(lockPath, staleMs);
      return;
    }
    if (ownsRelease && !isOwn()) {
      forget();
      return;
    }
    try {
      plainRemoval(path, ...rest);
    } catch (err) {
      if (codeOf(err) === "ENOENT")
        forget();
      throw err;
    }
    forget();
  };
  const lockFs = {
    ...FS_CALLS,
    stat: callFs("stat"),
    statSync: callFs("statSync"),
    utimes: callFs("utimes"),
    utimesSync: callFs("utimesSync"),
    realpath: callFs("realpath"),
    realpathSync: callFs("realpathSync"),
    mkdir: (path, ...rest) => {
      const done = rest.pop();
      fs.mkdir(path, ...rest, (error) => {
        if (error === null)
          record(path);
        done(error);
      });
    },
    mkdirSync: (path, ...rest) => {
      const out = fs.mkdirSync(path, ...rest);
      record(path);
      return out;
    },
    rmdir: (path, ...rest) => {
      const done = rest.pop();
      let failure = null;
      try {
        remove(path, ...rest);
      } catch (error) {
        failure = error;
      }
      process.nextTick(done, failure);
    },
    rmdirSync: remove
  };
  return { fs: lockFs, isOwn, beginAttempt: forget };
}
function lockDirSyncOwned(target, options) {
  const owned = lockFsFor(`${resolve6(target)}.lock`, options.stale, true);
  const release = attemptDirLockSync(target, options, owned);
  return { isOwn: owned.isOwn, release };
}
var import_proper_lockfile, LOCK_PROBE_PREFIX = ".o2b-lock-probe-", RELEASE_SETTLE_DELAYS_MS, LockDirectoryRefusedError, LockProbeCleanupError, LockRemovalRefusedError, REMOVAL_SYSCALLS, lockMemory, LOCK_MEMORY_FOLDERS = 256, LOCK_TAKEOVER_CLAIM_PREFIX = ".o2b-lock-take-", LIBRARY_LEAST_STALE_MS = 2000, FS_CALLS;
var init_fs_lock = __esm(() => {
  import_proper_lockfile = __toESM(require_proper_lockfile(), 1);
  init_fs_atomic();
  RELEASE_SETTLE_DELAYS_MS = [0, 10, 30];
  LockDirectoryRefusedError = class LockDirectoryRefusedError extends Error {
    code;
    path;
    constructor(lockPath, cause) {
      const code = cause.code ?? "EPERM";
      const path = resolve6(lockPath);
      const remedy = code === "EROFS" ? "it is on a read-only mount; keep this data on a writable mount" : "give this user write access to that directory";
      super(`cannot take the lock ${path}: its directory ${dirname6(path)} refuses new ` + `entries (${code}); ${remedy}`, { cause });
      this.name = "LockDirectoryRefusedError";
      this.code = code;
      this.path = path;
    }
  };
  LockProbeCleanupError = class LockProbeCleanupError extends Error {
    path;
    constructor(probe, cause) {
      super(`cannot remove lock probe ${probe}`, { cause });
      this.name = "LockProbeCleanupError";
      this.path = probe;
    }
  };
  LockRemovalRefusedError = class LockRemovalRefusedError extends Error {
    code;
    path;
    constructor(lockPath, cause) {
      const code = cause.code ?? "EPERM";
      const path = resolve6(lockPath);
      super(`cannot remove the stale lock ${path}: the removal was refused (${code}); ` + "another user may own it, or this user may not remove it", { cause });
      this.name = "LockRemovalRefusedError";
      this.code = code;
      this.path = path;
    }
  };
  REMOVAL_SYSCALLS = new Set(["rmdir", "unlink", "rm"]);
  lockMemory = new Map;
  FS_CALLS = { ...fs };
});

// src/core/config.ts
import { chmodSync, existsSync as existsSync4, mkdirSync as mkdirSync5, readFileSync as readFileSync4, statSync as statSync8 } from "node:fs";
import { createHmac, randomBytes as randomBytes2 } from "node:crypto";
import { homedir as homedir2 } from "node:os";
import { dirname as dirname7, isAbsolute as isAbsolute6, join as join9, resolve as resolve7, win32 as win325 } from "node:path";
function installNamedSecretResolver(resolver) {
  namedSecretResolver = resolver;
}
function resolveThroughNamedSecretResolver(vault, reference, protectToOwner) {
  requireOwnerProtection(protectToOwner);
  const resolver = namedSecretResolver;
  if (resolver === undefined) {
    throw new SecretReferenceError("no named-secret resolver is installed in this process; the $secret: reference " + "cannot be resolved against the vault's custody store", reference);
  }
  return resolver.resolveNamedSecret(vault, reference, protectToOwner);
}
function defaultConfigPath() {
  return resolveDefaultConfigPath({
    platform: process.platform,
    home: homedir2(),
    env: process.env
  });
}
function discoverConfig(path) {
  return discoverConfigAt(path ?? defaultConfigPath());
}
function resolveViewTarget(storeRoot, configPath, vault = null) {
  const path = configPath ?? defaultConfigPath();
  return resolveViewTargetFrom({
    platform: process.platform,
    home: homedir2(),
    env: process.env,
    config: discoverConfig(path).data,
    configPath: path
  }, storeRoot, vault);
}
function configuredViewTargetDir(configPath) {
  const path = configPath ?? defaultConfigPath();
  return configuredViewTarget({
    platform: process.platform,
    home: homedir2(),
    env: process.env,
    config: discoverConfig(path).data,
    configPath: path
  })?.dir ?? null;
}
function resolveViewTargetDir(storeRoot, configPath, vault) {
  return resolveViewTarget(storeRoot, configPath, vault)?.dir ?? null;
}
function declaredListSource(path) {
  try {
    return { text: discoverConfig(path).data[DECLARED_PATTERNS_SETTING], unreadable: false };
  } catch {
    return { text: undefined, unreadable: true };
  }
}
function configBody(discovery, key, value) {
  const written = new Map;
  const text = discovery.exists ? readFileSync4(discovery.path, "utf8") : "";
  for (const { key: name, raw } of brainLinesOf(text))
    written.set(name, raw);
  written.delete(key);
  return Object.entries({ ...discovery.data, [key]: value }).map(([k, v]) => `${k}: ${written.get(k) ?? `"${v}"`}
`).join("");
}
function setConfigValue(key, value, path) {
  if (typeof value !== "string") {
    throw new TypeError(`config value for ${JSON.stringify(key)} must be a string`);
  }
  for (const bad of CONFIG_VALUE_REJECTED_CHARS) {
    if (value.includes(bad)) {
      throw new Error(`config value for ${JSON.stringify(key)} contains a disallowed character ` + `(${JSON.stringify(bad)}); reject rather than silently corrupting on read-back`);
    }
  }
  const resolved = path ?? defaultConfigPath();
  const discovery = discoverConfig(resolved);
  const body = configBody(discovery, key, value);
  ensureConfigDirectory(resolved);
  atomicWriteText(resolved, body, {
    mode: configWriteMode(resolved, discovery.exists),
    followLink: true
  });
  return resolved;
}
function statConfigPath2(resolved) {
  try {
    return statSync8(resolved, { throwIfNoEntry: false });
  } catch (err) {
    throw new ConfigReadError(resolved, err.message ?? String(err));
  }
}
function configWriteMode(path, exists) {
  if (!exists)
    return 384;
  const stat = statConfigPath2(path);
  if (stat === undefined || !stat.isFile()) {
    throw new ConfigReadError(path, "path changed while preparing a write");
  }
  return process.platform === "win32" ? stat.mode & 4095 : privateConfigMode(stat.mode);
}
function privateConfigMode(mode) {
  return mode & 384 || 384;
}
function ensureConfigDirectory(path) {
  const dir = dirname7(path);
  if (process.platform === "win32") {
    mkdirSync5(dir, { recursive: true });
    return;
  }
  const existed = existsSync4(dir);
  mkdirSync5(dir, { recursive: true, mode: 448 });
  if (!existed)
    chmodSync(dir, 448);
}
function fullVaultRoot(folder) {
  return folder.trim() === "" || win325.isAbsolute(folder) ? folder : absoluteVaultRoot(folder);
}
function vaultRootOf(named, home = homedir2()) {
  return fullVaultRoot(expandTilde(named, process.platform, home));
}
function resolveVault(configPath, opts = {}) {
  const env = process.env["VAULT_DIR"];
  if (env)
    return vaultRootOf(env);
  const path = opts.discovery?.path ?? configPath ?? defaultConfigPath();
  const pointerVault = projectPointers(path, opts.cwd ?? callerCwd()).vault;
  if (pointerVault !== null)
    return vaultRootOf(pointerVault);
  return machineConfiguredVault(opts.discovery ?? discoverConfig(configPath));
}
function callerLinkConfigPaths() {
  return linkConfigPaths({ platform: process.platform, home: homedir2(), env: callerEnv() });
}
function projectPointers(configPath, cwd) {
  return resolvePointerVault(cwd, [configPath, ...callerLinkConfigPaths()]);
}
function machineVaultSetting(discovery) {
  return resolveActiveProfileVault(discovery.path) || discovery.data["vault"] || null;
}
function machineConfiguredVault(discovery, home = homedir2()) {
  const named = machineVaultSetting(discovery);
  return named === null ? null : vaultRootOf(named, home);
}
function resolveAgentName(configPath) {
  return resolveAgentNameWith(processDirsEnv(), configPath);
}
function isUsableLocalDeviceId2(value, platform = process.platform) {
  return isUsableLocalDeviceId(value, platform);
}
function readDeviceId(configPath) {
  const env = process.env[DEVICE_ID_ENV];
  if (env === "")
    return null;
  if (env !== undefined && isUsableLocalDeviceId2(env, process.platform))
    return env;
  const data = discoverConfig(configPath ?? defaultConfigPath()).data;
  return deviceIdFrom(data, undefined, process.platform);
}
function resolveDeviceId(configPath) {
  const env = process.env[DEVICE_ID_ENV];
  if (env !== undefined && (env === "" || isUsableLocalDeviceId2(env, process.platform)))
    return env;
  const resolved = configPath ?? defaultConfigPath();
  const read = () => {
    const value = discoverConfig(resolved).data["device_id"];
    return value && isUsableLocalDeviceId2(value, process.platform) ? value : null;
  };
  const existing = read();
  if (existing !== null)
    return existing;
  if (readerRequestRuns())
    return "";
  const dir = dirname7(resolved);
  ensureConfigDirectory(resolved);
  let release;
  try {
    for (let attempt = 0;attempt < 10; attempt++) {
      try {
        release = lockDirSync(dir, { stale: 1e4 });
        break;
      } catch (err) {
        if (err.code !== "ELOCKED")
          break;
        sleepSync(50);
      }
    }
    const won = read();
    if (won !== null)
      return won;
    const generated = randomBytes2(4).toString("hex");
    setConfigValue("device_id", generated, resolved);
    return generated;
  } finally {
    release?.();
  }
}
function resolveExposeHostPaths(configPath) {
  return resolveConfigFlag("OPEN_SECOND_BRAIN_EXPOSE_HOST_PATHS", "expose_host_paths", configPath);
}
function isValidInstallationSecret(value) {
  return INSTALLATION_SECRET_RE.test(value);
}
function resolveInstallationSecret(configPath, secretsVault, protectToOwner) {
  requireOwnerProtection(protectToOwner);
  const env = process.env[INSTALLATION_SECRET_ENV_KEY];
  if (env !== undefined && isValidInstallationSecret(env))
    return env;
  const resolved = configPath ?? defaultConfigPath();
  const read = () => {
    const raw = discoverConfig(resolved).data[INSTALLATION_SECRET_CONFIG_KEY];
    if (isSecretReferenceValue(raw)) {
      const reference = String(raw).trim();
      if (secretsVault === undefined) {
        throw new SecretReferenceError("installation_secret is a $secret: reference but no vault was passed to resolve it against; pass the vault (or set O2B_INSTALLATION_SECRET to a 32-hex key)", reference);
      }
      const resolvedValue = resolveThroughNamedSecretResolver(secretsVault, reference, protectToOwner);
      if (!isValidInstallationSecret(resolvedValue)) {
        throw new SecretReferenceError("installation_secret is a $secret: reference that resolves to a value which is not a 32-hex installation key; fix the stored value - the reference in the device config is never overwritten", reference);
      }
      return resolvedValue;
    }
    return raw && isValidInstallationSecret(raw) ? raw : null;
  };
  const existing = read();
  if (existing !== null)
    return existing;
  if (readerRequestRuns())
    throw new InstallationSecretAbsentError;
  const dir = dirname7(resolved);
  ensureConfigDirectory(resolved);
  let release;
  try {
    for (let attempt = 0;attempt < 10; attempt++) {
      try {
        release = lockDirSync(dir, { stale: 1e4 });
        break;
      } catch (err) {
        if (err.code !== "ELOCKED")
          break;
        sleepSync(50);
      }
    }
    const won = read();
    if (won !== null)
      return won;
    const generated = randomBytes2(16).toString("hex");
    setConfigValue(INSTALLATION_SECRET_CONFIG_KEY, generated, resolved);
    return generated;
  } finally {
    release?.();
  }
}
function vaultStoreReference(vaultPath, configPath, protectToOwner) {
  const key = resolveInstallationSecret(configPath, vaultPath, protectToOwner);
  const digest = createHmac("sha256", key).update(resolve7(vaultPath)).digest("hex").slice(0, VAULT_STORE_REF_HEX_LEN);
  return `${VAULT_STORE_REF_PREFIX}${digest}`;
}
function readSetting(envKey, configKey, data) {
  const env = process.env[envKey]?.trim();
  if (env)
    return env;
  const raw = (typeof data === "function" ? data() : data)[configKey]?.trim();
  return raw ? raw : undefined;
}
function resolveConfigFlag(envKey, configKey, configPath) {
  return isFlagOn(readSetting(envKey, configKey, () => discoverConfig(configPath).data));
}
function isFlagOn(raw) {
  return raw === "true" || raw === "1";
}
function resolveStoreDualWrite(configPath) {
  return resolveConfigFlag(STORE_DUAL_WRITE_ENV, STORE_DUAL_WRITE_CONFIG_KEY, configPath);
}
function resolvePartnerCodegraphDisabled(configPath) {
  return resolveConfigFlag(PARTNER_CODEGRAPH_DISABLED_ENV, PARTNER_CODEGRAPH_DISABLED_CONFIG_KEY, configPath);
}
var namedSecretResolver, CONFIG_VALUE_REJECTED_CHARS, VIEW_TARGET_HOST, INSTALLATION_SECRET_CONFIG_KEY = "installation_secret", INSTALLATION_SECRET_ENV_KEY = "O2B_INSTALLATION_SECRET", INSTALLATION_SECRET_RE, InstallationSecretAbsentError, VAULT_STORE_REF_PREFIX = "vault://", VAULT_STORE_REF_HEX_LEN = 32, AUTO_STORE_MIGRATION_ON_VALUES, AUTO_STORE_MIGRATION_OFF_VALUES, quoteCheckWarnedUnknownKeys, PARTNER_CODEGRAPH_DISABLED_ENV = "OPEN_SECOND_BRAIN_PARTNER_CODEGRAPH_DISABLED", PARTNER_CODEGRAPH_DISABLED_CONFIG_KEY = "partner_codegraph_disabled", PULSE_COMMAND_TIMEOUT_MS, PULSE_COMMAND_WINDOW_MS, PULSE_WATCH_INTERVAL_S, MCP_SHARED_IDLE_EXIT_S;
var init_config = __esm(() => {
  init_connection_context();
  init_fs_atomic();
  init_platform_dirs2();
  init_paths();
  init_paths();
  init_paths();
  init_paths();
  init_paths();
  init_path_constants();
  init_fs();
  init_text();
  init_constants();
  init_fs_lock();
  init_paths();
  init_paths();
  init_paths();
  init_paths();
  init_paths();
  CONFIG_VALUE_REJECTED_CHARS = ['"', "\\", `
`, "\r"];
  VIEW_TARGET_HOST = Object.freeze({
    platform: process.platform,
    configuredViewTargetDir: (configPath) => configuredViewTargetDir(configPath),
    resolveViewTargetDir: (storeRoot, configPath, vault) => resolveViewTargetDir(storeRoot, configPath, vault)
  });
  INSTALLATION_SECRET_RE = /^[0-9a-f]{32}$/;
  InstallationSecretAbsentError = class InstallationSecretAbsentError extends Error {
    constructor() {
      super("the device-local config holds no installation secret");
      this.name = "InstallationSecretAbsentError";
    }
  };
  AUTO_STORE_MIGRATION_ON_VALUES = Object.freeze([
    "true",
    "1",
    "yes",
    "on"
  ]);
  AUTO_STORE_MIGRATION_OFF_VALUES = Object.freeze([
    "false",
    "0",
    "no",
    "off"
  ]);
  quoteCheckWarnedUnknownKeys = new Set;
  PULSE_COMMAND_TIMEOUT_MS = Object.freeze({
    fallback: 30000,
    min: 100,
    max: 600000
  });
  PULSE_COMMAND_WINDOW_MS = Object.freeze({ fallback: 2000, min: 0, max: 60000 });
  PULSE_WATCH_INTERVAL_S = Object.freeze({ fallback: 60, min: 5, max: 3600 });
  MCP_SHARED_IDLE_EXIT_S = Object.freeze({ fallback: 600, min: 1, max: 86400 });
});

// src/core/runtime/owner-acl.ts
import { spawnSync } from "node:child_process";
import { resolve as resolve8, win32 as win326 } from "node:path";
function system32Tool(name, env = process.env) {
  const root = env["SystemRoot"] || env["windir"] || "C:\\Windows";
  return win326.join(root, "System32", name);
}
function runTool(name, argv) {
  return waitingForCommand(TOOL_TIMEOUT_MS, (timeout) => spawnSync(system32Tool(name), [...argv], { encoding: "utf8", windowsHide: true, timeout }));
}
function parseWhoamiUser(stdout) {
  const m = /^\s*"([^"]+)","(S-1-\d+(?:-\d+)+)"\s*$/m.exec(stdout);
  return m ? { name: m[1], sid: m[2] } : null;
}
function currentWindowsIdentity() {
  if (cachedIdentity !== undefined)
    return cachedIdentity;
  try {
    const proc = runTool("whoami.exe", ["/user", "/fo", "csv", "/nh"]);
    cachedIdentity = proc.error === undefined && proc.status === 0 ? parseWhoamiUser(proc.stdout) : null;
  } catch {
    cachedIdentity = null;
  }
  if (cachedIdentity === null && waitsForLess()) {
    cachedIdentity = undefined;
    return null;
  }
  return cachedIdentity;
}
function ownerOnlyAclArgv(path, sid, kind) {
  const rights = kind === "directory" ? "(OI)(CI)F" : "F";
  return [path, "/inheritance:r", "/grant:r", `*${sid}:${rights}`];
}
function restrictAfterReset(argv) {
  return waitingForCommand(TOOL_TIMEOUT_MS, () => spawnSync(system32Tool("icacls.exe"), [...argv], {
    encoding: "utf8",
    windowsHide: true,
    timeout: TOOL_TIMEOUT_MS
  }));
}
function icacls(argv) {
  return runTool("icacls.exe", argv);
}
function listsOneEntry(stdout) {
  const lines = stdout.split(/\r?\n/);
  const end = lines.findIndex((line) => line.trim() === "");
  return (end === -1 ? lines.length : end) === 1;
}
function restrictPathToOwner(path, kind, platform = process.platform, force = false) {
  if (platform !== "win32")
    return true;
  const key = `${kind}:${resolve8(path).toLowerCase()}`;
  if (!force && restricted.has(key))
    return true;
  let detail;
  let outcome = "it keeps its inherited ACL";
  try {
    const identity = currentWindowsIdentity();
    if (identity === null) {
      detail = "the current user's SID could not be read (whoami /user)";
    } else {
      const restrict = ownerOnlyAclArgv(path, identity.sid, kind);
      let proc = icacls(restrict);
      if (succeeded(proc)) {
        const listed = icacls([path]);
        if (!succeeded(listed)) {
          proc = listed;
          outcome = "whether another account may still open it could not be checked";
        } else if (!listsOneEntry(listed.stdout)) {
          const reset = icacls([path, "/reset"]);
          const again = restrictAfterReset(restrict);
          proc = succeeded(reset) ? again : reset;
          if (succeeded(again) && !succeeded(reset)) {
            outcome = "an account that was given rights on it by name may still have them";
          }
        }
      }
      if (succeeded(proc)) {
        restricted.add(key);
        return true;
      }
      detail = proc.error !== undefined ? proc.error.message : `icacls exited ${proc.status ?? proc.signal}: ${(proc.stderr || proc.stdout).trim()}`;
    }
  } catch (err) {
    detail = err instanceof Error ? err.message : String(err);
  }
  process.stderr.write(`warning: could not restrict secrets ${kind} to the current user, ` + `${outcome}: ${path}: ${detail}
`);
  return false;
}
function warnOnStandardError(text) {
  process.stderr.write(text);
}
var TOOL_TIMEOUT_MS = 1e4, waitsForLess = () => commandWaitCut(TOOL_TIMEOUT_MS), cachedIdentity, succeeded = (proc) => proc.error === undefined && proc.status === 0, restricted, hostRestriction, restrictToOwner;
var init_owner_acl = __esm(() => {
  init_connection_context();
  restricted = new Set;
  hostRestriction = Object.assign(restrictPathToOwner, { warn: warnOnStandardError });
  restrictToOwner = hostRestriction;
});

// src/core/redactor.ts
function closeEnds(quote) {
  return `(?!${quote})`;
}
function plainChar(quote, escape, lines) {
  return `[^${quote}${escape === "backslash" ? "\\\\" : ""}${lines ? "" : "\\r\\n"}]`;
}
function escapeOf(quote, escape, lines) {
  const pair = `${quote}${quote}`;
  return escape === "backslash" ? `\\\\${lines ? "[\\s\\S]" : "[^\\r\\n]"}|${pair}` : pair;
}
function closedRest(quote, escape, lines) {
  const plain = plainChar(quote, escape, lines);
  return `${plain}*(?:(?:${escapeOf(quote, escape, lines)})${plain}*)*${quote}${closeEnds(quote)}`;
}
function keyFreeQuoted(quote, escape) {
  const unit = escape === "backslash" ? `[^${quote}\\\\]|\\\\${NOT_KEY}[\\s\\S]|${quote}${quote}` : `[^${quote}]|${quote}${quote}`;
  const bounded = `${quote}(?:${NOT_KEY}(?:${unit})){0,${QUOTED_VALUE_MAX}}${quote}${closeEnds(quote)}`;
  const inner = escape === "backslash" ? `[^${quote}\\\\]|\\\\[^${quote}]` : `[^${quote}]`;
  const longer = `${quote}(?=(?:${inner}){${QUOTED_VALUE_MAX + 1}})` + `(?![^${quote}]*?(?:${INNER_LABEL}))` + `${escape === "backslash" ? `[^${quote}\\\\]*(?:\\\\[^${quote}][^${quote}\\\\]*)*` : `[^${quote}]*`}` + `${quote}${closeEnds(quote)}`;
  return `(?:${bounded}|${longer})`;
}
function quotedWord(quote) {
  const rest = `[^\\s]*?${WORD_END}`;
  return quote === '"' ? `"[^\\s"\\\\]*(?:(?:\\\\[^\\s]|"")[^\\s"\\\\]*)*"${closeEnds('"')}${rest}` : `'[^\\s']*(?:''[^\\s']*)*'${closeEnds("'")}${rest}`;
}
function quotedOnOneLine(quote, escape) {
  return `${quote}${closedRest(quote, escape, false)}`;
}
function openAcrossLines(quote, escape) {
  return `${quote}(?!${closedRest(quote, escape, false)})${closedRest(quote, escape, true)}`;
}
function onLineAt(re, text, from) {
  re.lastIndex = from;
  const found = re.exec(text);
  if (found === null || found[1] === undefined)
    return null;
  return { index: found.index, end: found.index + found[0].length };
}
function lineEnd(text, from) {
  for (let at = from;at < text.length; at += 1) {
    const unit = text.charCodeAt(at);
    if (unit === 10 || unit === 13)
      return at;
  }
  return text.length;
}
function lineRestEnd(text, from) {
  let at = from;
  for (let read = 0;read < LABELS_PAST_LINE_MAX; read += 1) {
    const label = onLineAt(NEXT_LABEL_PAST_LINE_RE, text, at);
    if (label === null)
      return lineEnd(text, at);
    at = label.end;
  }
  return onLineAt(NEXT_LABEL_PAST_LINE_START_RE, text, at)?.index ?? lineEnd(text, at);
}
function groupClose(source, at) {
  let depth = 0;
  for (let i = at;i < source.length; i += 1) {
    const c = source[i];
    if (c === "\\")
      i += 1;
    else if (c === "[")
      i = classClose(source, i);
    else if (c === "(")
      depth += 1;
    else if (c === ")") {
      if (depth === 0)
        return i;
      depth -= 1;
    }
  }
  return source.length;
}
function classClose(source, at) {
  let i = at + 1;
  if (source[i] === "^")
    i += 1;
  for (;i < source.length && source[i] !== "]"; i += 1)
    if (source[i] === "\\")
      i += 1;
  return i;
}
function nothingAfter(source, at) {
  let i = at;
  while (i < source.length) {
    if (source[i] === ")")
      i += 1;
    else if (source[i] === "|")
      i = groupClose(source, i + 1);
    else
      return false;
  }
  return true;
}
function readingRegExp(source, flags) {
  if (flags !== "gi")
    throw new Error("redactor: a rest-of-line reading is global and ignores case");
  const parts = source.split(LINE_REST);
  const marks = [];
  const open = [];
  let group = 0;
  let built = "";
  parts.forEach((part, k) => {
    if (k > 0) {
      if (!nothingAfter(parts.slice(k).join(LINE_REST), 0)) {
        throw new Error("redactor: a rest-of-line reading must end its match");
      }
      group += 1;
      if (open.includes(-1))
        throw new Error("redactor: a rest-of-line reading inside a lookaround");
      marks.push({ group, enclosing: open.filter((g) => g > 0) });
      built += "()";
    }
    for (let i = 0;i < part.length; i += 1) {
      const c = part[i];
      if (c === "\\")
        i += 1;
      else if (c === "[")
        i = classClose(part, i);
      else if (c === "(") {
        const capturing = part[i + 1] !== "?" || part[i + 2] === "<" && part[i + 3] !== "=" && part[i + 3] !== "!";
        if (capturing)
          group += 1;
        const lookaround = !capturing && /^\?(?:[=!]|<[=!])/.test(part.slice(i + 1, i + 4));
        open.push(capturing ? group : lookaround ? -1 : 0);
      } else if (c === ")")
        open.pop();
    }
    built += part;
  });
  const re = new RegExp(built, flags);
  if (new RegExp(`${built}|`, flags).exec("").length - 1 !== group) {
    throw new Error("redactor: the groups of a rest-of-line reading were miscounted");
  }
  return { re, marks };
}
function replaceReadings(text, reading, replace) {
  const { re, marks } = reading;
  const isMark = new Set(marks.map((mark) => mark.group));
  let out = "";
  let last = 0;
  re.lastIndex = 0;
  for (let found = re.exec(text);found !== null; found = re.exec(text)) {
    const start = found.index;
    let end = start + found[0].length;
    const values = [...found];
    const mark = marks.find((m) => found[m.group] !== undefined);
    if (mark !== undefined) {
      const restEnd = lineRestEnd(text, end);
      const rest = text.slice(end, restEnd);
      for (const g of mark.enclosing)
        values[g] = `${values[g] ?? ""}${rest}`;
      end = restEnd;
    }
    const groups = values.slice(1).filter((_, i) => !isMark.has(i + 1));
    out += text.slice(last, start) + replace(text.slice(start, end), ...groups, start, text);
    last = end;
    re.lastIndex = end > start ? end : end + 1;
  }
  return out + text.slice(last);
}
function quotedAcrossLines(quote, escape) {
  return `${openAcrossLines(quote, escape)}${LINE_REST}`;
}
function unfinishedQuoted(quote, escape) {
  return `${quote}(?!${closedRest(quote, escape, true)})[^\\r\\n]*`;
}
function wordValue(singleQuoteEscape, whole) {
  const quoted = [
    UNFINISHED_HELD,
    quotedWord('"'),
    quotedWord("'"),
    `${keyFreeQuoted('"', "backslash")}${GLUED_TAIL}`,
    `${keyFreeQuoted("'", singleQuoteEscape)}${GLUED_TAIL}`,
    ...whole ? [
      `${quotedOnOneLine('"', "backslash")}${GLUED_TAIL}`,
      `${quotedOnOneLine("'", singleQuoteEscape)}${GLUED_TAIL}`
    ] : [
      `${quotedOnOneLine('"', "backslash")}${LINE_REST}`,
      `${quotedOnOneLine("'", singleQuoteEscape)}${LINE_REST}`
    ],
    quotedAcrossLines('"', "backslash"),
    quotedAcrossLines("'", singleQuoteEscape),
    unfinishedQuoted('"', "backslash"),
    unfinishedQuoted("'", singleQuoteEscape)
  ];
  return `${quoted.join("|")}|${LABEL_VALUE}|Bearer[ \\t]+${LABEL_VALUE}|` + `Bearer[ \\t]+${BEARER_TOKEN}${GLUED_TAIL}|` + `${PLACEHOLDER_PATTERN}(?=${GLUED_LABEL}|${GLUED_PREFIX}${WHOLE_KEY}|[^A-Za-z0-9\\s]${PLACEHOLDER_PATTERN}|${STRING_END})|${WORD}`;
}
function isSecretKeyName(name) {
  return typeof name === "string" && SECRET_KEY_NAME_RE.test(name);
}
function keyWords(key) {
  return key.replace(/([a-z0-9])([A-Z])/gu, "$1_$2").replace(/([A-Z])([A-Z][a-z])/gu, "$1_$2").toLowerCase().split(/[^a-z0-9]+/u).filter((word) => word !== "");
}
function endsWithWords(words, tail) {
  return tail.length <= words.length && tail.every((word, k) => words[words.length - tail.length + k] === word);
}
function credentialKeyWords(key) {
  const words = keyWords(key);
  for (const tail of [[], ["key"], ["access", "key"]]) {
    if (!endsWithWords(words, tail))
      continue;
    const head = words.slice(0, words.length - tail.length);
    for (const secret of SECRET_KEYS) {
      const parts = secret.split("_");
      if (endsWithWords(head, parts) || head.at(-1) === parts.join(""))
        return true;
    }
  }
  return false;
}
function keyHidesValue(key) {
  const entry = JSON.stringify({ [key]: 0 });
  return redactRawOutput(entry, { maxInput: Number.POSITIVE_INFINITY }) !== entry || credentialKeyWords(key);
}
function envSuffixedRe(mark) {
  return readingRegExp(`(?<![A-Za-z0-9])((?:${KEY_PATTERN})${LABEL_SUFFIX})(\\s*=>?\\s*(?:${mark})?)(${wordValue("none", true)})`, "gi");
}
function markedValueRe(mark) {
  return readingRegExp(`(${mark})()(${wordValue("none", true)})`, "gi");
}
function entryValue(quote) {
  return `${quotedOnOneLine(quote, "backslash")}${NEXT_MEMBER}`;
}
function isPrivateOrReservedIPv4(ip) {
  const octets = ip.split(".");
  const a = Number.parseInt(octets[0] ?? "", 10);
  const b = Number.parseInt(octets[1] ?? "", 10);
  if (a === 0 || a === 10 || a === 127)
    return true;
  if (a === 172 && b >= 16 && b <= 31)
    return true;
  if (a === 192 && b === 168)
    return true;
  if (a === 169 && b === 254)
    return true;
  if (a === 100 && b >= 64 && b <= 127)
    return true;
  if (a >= 224)
    return true;
  return false;
}
function isPrivateOrReservedIPv6(ip) {
  const lower = ip.toLowerCase();
  if (lower === "::" || lower === "::1")
    return true;
  if (/^fe[89ab]/.test(lower))
    return true;
  if (/^f[cd]/.test(lower))
    return true;
  return false;
}
function isContentAddress(run) {
  return CONTENT_ADDRESS_RE.test(run);
}
function isSignalId(run) {
  return SIGNAL_ID_RE.test(run);
}
function isPreservedIdentifier(run) {
  return isContentAddress(run) || isSignalId(run);
}
function opensCookieHeader(value) {
  const quote = /^["']/.exec(value)?.[0];
  const closed = quote !== undefined && value.length > 1 && value.endsWith(quote);
  return !closed && COOKIE_HEAD_VALUE_RE.test(value);
}
function redactCookiesInRuns(text, mark) {
  let found = false;
  const cut = text.replace(BASE64_SECRET_RE, (run, offset) => {
    const before = text.slice(Math.max(0, offset - COOKIE_BEFORE_RUN), offset);
    const at = `${before}${run}`.search(COOKIE_IN_RUN_RE) - before.length;
    if (at < -before.length)
      return run;
    found = true;
    return at <= 0 ? run : `${PLACEHOLDER}${mark}${run.slice(at)}`;
  });
  if (!found)
    return text;
  return redactCookies(cut).replace(new RegExp(`${mark}([A-Za-z0-9]{1,20}=)(?=${PLACEHOLDER_PATTERN})`, "gi"), "$1").replace(new RegExp(`${mark}[A-Za-z0-9+/=]*`, "g"), "");
}
function markSuffixedValues(text, mark) {
  return replaceReadings(text, ENV_SUFFIXED_RE, (_match, key, sep, value) => {
    const label = BASE64_RUN_END_RE.exec(key)[0];
    const run = `${label}${sep}${BASE64_RUN_START_RE.exec(value)[0]}`;
    if (run.search(BASE64_SECRET_RE) !== 0)
      return `${key}${sep}${mark}${value}`;
    const start = `${key.slice(0, key.length - label.length)}${PLACEHOLDER}`;
    return COOKIE_HEAD_VALUE_RE.test(value) ? `${start}${mark}${value}` : start;
  });
}
function hideMarkedValues(text, mark, beforeCookies) {
  if (!text.includes(mark))
    return text;
  return replaceReadings(text, markedValueRe(mark), (match, _mark, sep, value, ...where) => beforeCookies && COOKIE_HEAD_VALUE_RE.test(value) ? match : wordValueReplacement(match, "", sep, value, ...where));
}
function redactBareTokens(text) {
  return text.replace(VENDOR_TOKEN_RE, PLACEHOLDER).replace(BASE64_SECRET_RE, PLACEHOLDER).replace(HIGH_ENTROPY_TOKEN_RE, (run) => isPreservedIdentifier(run) ? run : PLACEHOLDER);
}
function redactUrlCredentials(text) {
  return text.replace(BASIC_AUTH_URL_RE, (_m, scheme) => `${scheme}${PLACEHOLDER}@`);
}
function redactInfraTopology(text) {
  let out = redactUrlCredentials(text);
  out = out.replace(IPV4_PORT_RE, PLACEHOLDER);
  out = out.replace(FQDN_PORT_RE, PLACEHOLDER);
  out = out.replace(INTERNAL_HOST_RE, PLACEHOLDER);
  out = out.replace(IPV6_RE, (match) => isPrivateOrReservedIPv6(match) ? match : PLACEHOLDER);
  out = out.replace(IPV4_BARE_RE, (match) => isPrivateOrReservedIPv4(match) ? match : PLACEHOLDER);
  return out;
}
function quoteYamlScalar(value) {
  return `"${value.replace(/\\/g, "\\\\").replace(/"/g, "\\\"")}"`;
}
function quoteRedactedFrontmatter(text) {
  if (!text.startsWith("---"))
    return text;
  return text.replace(FRONTMATTER_BLOCK_RE, (_match, open, body, close) => open + body.replace(FRONTMATTER_QUOTED_TAIL_RE, (_m, prefix, quoted) => `${prefix}${quoted}`).replace(FRONTMATTER_SCALAR_RE, (_m, prefix, value) => value.startsWith('"') ? `${prefix}${value}` : `${prefix}${quoteYamlScalar(value)}`).replace(FRONTMATTER_ITEM_RE, (_m, prefix, value) => value.startsWith('"') ? `${prefix}${value}` : `${prefix}${quoteYamlScalar(value)}`).replace(FRONTMATTER_FLOW_ITEM_RE, (_m, prefix, value) => `${prefix}${quoteYamlScalar(value)}`) + close);
}
function privateRegionSpans(text) {
  const spans = [];
  const open = new RegExp(PRIVATE_OPEN_TAG_RE.source, "gi");
  const close = new RegExp(PRIVATE_CLOSE_TAG_RE.source, "gi");
  const nextAt = (re, from) => {
    re.lastIndex = from;
    return re.exec(text);
  };
  let cursor = 0;
  while (cursor < text.length) {
    const first = nextAt(open, cursor);
    if (!first)
      break;
    let depth = 1;
    let scan = first.index + first[0].length;
    let nextOpen = nextAt(open, scan);
    let nextClose = nextAt(close, scan);
    while (depth > 0) {
      if (!nextClose) {
        spans.push({ start: first.index, end: text.length });
        return spans;
      }
      if (nextOpen && nextOpen.index < nextClose.index) {
        depth += 1;
        scan = nextOpen.index + nextOpen[0].length;
      } else {
        depth -= 1;
        scan = nextClose.index + nextClose[0].length;
      }
      if (nextOpen && nextOpen.index < scan)
        nextOpen = nextAt(open, scan);
      if (nextClose.index < scan)
        nextClose = nextAt(close, scan);
    }
    spans.push({ start: first.index, end: scan });
    cursor = scan;
  }
  return spans;
}
function stripPrivateRegions(text) {
  if (!text)
    return text;
  let output = "";
  let cursor = 0;
  for (const span of privateRegionSpans(text)) {
    output += text.slice(cursor, span.start) + PRIVATE_REGION_PLACEHOLDER;
    cursor = span.end;
  }
  return output + text.slice(cursor);
}
function privateRegionTexts(text) {
  if (!text)
    return [];
  return privateRegionSpans(text).map((span) => text.slice(span.start, span.end));
}
function matchAt(re, text, at) {
  re.lastIndex = at;
  return re.exec(text);
}
function quoteAt(text, at) {
  const match = matchAt(ESCAPED_QUOTE_RE, text, at);
  return match === null ? null : { quote: match[2], escapes: match[1].length, start: at + match[0].length };
}
function backslashesBefore(text, at, from) {
  let count = 0;
  while (at - count > from && text[at - count - 1] === "\\")
    count += 1;
  return count;
}
function quoteClose(text, open, limit) {
  for (let at = open.start;at < limit; at += 1) {
    const char = text[at];
    if (char === `
` || char === "\r")
      return -1;
    if (char !== open.quote)
      continue;
    const slashes = backslashesBefore(text, at, open.start);
    if (slashes % (2 * (open.escapes + 1)) === open.escapes)
      return at - open.escapes;
  }
  return -1;
}
function quoteBefore(text, at) {
  let start = at;
  while (start > 0 && at - start < 64 && identifierCode(text.charCodeAt(start - 1)))
    start -= 1;
  const quote = text[start - 1];
  if (quote !== '"' && quote !== "'" && quote !== "`")
    return null;
  return { quote, escapes: backslashesBefore(text, start - 1, Math.max(0, start - 16)), start };
}
function cookieStartsAt(text, at, limit, names) {
  const window = text.slice(at, Math.min(limit, at + COOKIE_WINDOW));
  const line = window.search(/[\r\n]/);
  const value = line === -1 ? window : window.slice(0, line);
  return names.starts.some((start) => start.test(value));
}
function objectEnd(text, at) {
  const limit = Math.min(text.length, at + COOKIE_OBJECT_MAX);
  let depth = 0;
  while (at < limit) {
    const char = text[at];
    if (char === `
` || char === "\r")
      return -1;
    if (char === "\\" && (text[at + 1] === "n" || text[at + 1] === "r"))
      return -1;
    const open = char === "\\" || char === '"' ? quoteAt(text, at) : null;
    if (open?.quote === '"') {
      if (!/[{[,:\s]/.test(text[at - 1]))
        return -1;
      const close = quoteClose(text, open, limit);
      if (close === -1)
        return -1;
      at = close + open.escapes + 1;
      continue;
    }
    if (char === "{" || char === "[")
      depth += 1;
    else if ((char === "}" || char === "]") && --depth === 0)
      return at + 1;
    at += 1;
  }
  return -1;
}
function bareCookieEnd(text, from, wordFrom, names) {
  let at = from;
  let tries = OPEN_OBJECTS_MAX;
  while (at < text.length) {
    const char = text[at];
    if (char === `
` || char === "\r")
      return at;
    if (at >= wordFrom && (char === " " || char === "\t"))
      return at;
    if (char === "\\" && (text[at + 1] === "n" || text[at + 1] === "r"))
      return at;
    const pair = char === ";" ? matchAt(names.next, text, at) : null;
    if (pair !== null) {
      at += pair[0].length;
      continue;
    }
    if (tries > 0 && (char === "{" || char === "[") && at > from && text[at - 1] === "=") {
      const end = objectEnd(text, at);
      if (end === -1)
        tries -= 1;
      at = end === -1 ? at + 1 : end;
      continue;
    }
    const open = char === "\\" || char === '"' || char === "'" ? quoteAt(text, at) : null;
    if (open === null) {
      at += 1;
      continue;
    }
    const close = at > from && text[at - 1] === "=" ? quoteClose(text, open, text.length) : -1;
    if (close !== -1)
      at = close + open.escapes + 1;
    else if (/^(?:$|[\s,:)\]}>|&\\])/.test(text.slice(open.start, open.start + 1)) || text[open.start] === ";" && matchAt(names.next, text, open.start) === null) {
      return at;
    } else
      at = open.start;
  }
  return at;
}

class Rewriter {
  text;
  parts = [];
  kept = 0;
  constructor(text) {
    this.text = text;
  }
  hide(from, to, by) {
    this.parts.push(this.text.slice(this.kept, from), by);
    this.kept = to;
  }
  done() {
    return this.parts.join("") + this.text.slice(this.kept);
  }
}
function hideQuoted(text, out, open, from) {
  const close = quoteClose(text, open, text.length);
  if (close === -1) {
    const end = lineEnd(text, from);
    out.hide(from, end, PLACEHOLDER);
    return end;
  }
  let after = close + open.escapes + 1;
  if (open.escapes === 0 && open.quote !== "`") {
    while (after < text.length && /["'$\\A-Za-z0-9_%{-]/.test(text[after])) {
      const char = text[after];
      if (char === "\\" && /^(?:$|[\r\n])/.test(text.slice(after + 1, after + 2)))
        break;
      if (char === '"' || char === "'") {
        const next = quoteClose(text, { quote: char, escapes: 0, start: after + 1 }, text.length);
        if (next === -1)
          break;
        after = next + 1;
      } else
        after += char === "\\" ? 2 : 1;
    }
  }
  out.hide(from, after, `${PLACEHOLDER}${"\\".repeat(open.escapes)}${open.quote}`);
  return after;
}
function hideCookieArray(text, out, from, names) {
  let at = from;
  for (;; ) {
    at += matchAt(/\s{0,256}/y, text, at)?.[0].length ?? 0;
    const open = quoteAt(text, at);
    if (open === null)
      return at;
    if (cookieStartsAt(text, open.start, text.length, names)) {
      at = hideQuoted(text, out, open, open.start);
    } else {
      const close = quoteClose(text, open, text.length);
      if (close === -1)
        return open.start;
      at = close + open.escapes + 1;
    }
    const comma = matchAt(/\s{0,256},/y, text, at);
    if (comma === null)
      return at;
    at += comma[0].length;
  }
}
function hideCookieList(text, out, from) {
  let depth = 1;
  let at = from;
  while (depth > 0) {
    COOKIE_LIST_TOKEN_RE.lastIndex = at;
    const token = COOKIE_LIST_TOKEN_RE.exec(text);
    if (token === null)
      return at;
    at = token.index + token[0].length;
    const word = token[0];
    if (word === "[" || word === "{")
      depth += 1;
    else if (word === "]" || word === "}")
      depth -= 1;
    else {
      const key = word === "value" ? null : quoteAt(text, token.index);
      if (key !== null) {
        const close = quoteClose(text, key, text.length);
        if (close === -1)
          return at;
        at = close + key.escapes + 1;
        if (text.slice(key.start, close) !== "value")
          continue;
      }
      const sign = matchAt(/\s{0,256}:\s{0,256}/y, text, at);
      if (sign === null)
        continue;
      at += sign[0].length;
      const value = quoteAt(text, at);
      if (value !== null) {
        const empty = quoteClose(text, value, value.start + value.escapes + 1) === value.start;
        const close = quoteClose(text, value, value.start + PLAIN_WORDS_MAX);
        if (close !== -1 && PLAIN_WORDS_RE.test(text.slice(value.start, close))) {
          at = close + value.escapes + 1;
          continue;
        }
        at = empty ? value.start + value.escapes + 1 : hideQuoted(text, out, value, value.start);
        continue;
      }
      const number = matchAt(/-?\d[\w.+-]{0,64}/y, text, at);
      if (number === null)
        continue;
      const quote = key === null ? '"' : `${"\\".repeat(key.escapes)}${key.quote}`;
      out.hide(at, at + number[0].length, `${quote}${PLACEHOLDER}${quote}`);
      at += number[0].length;
    }
  }
  return at;
}
function cookieWordFrom(value, at) {
  const line = value.split(/[\r\n]/, 1)[0];
  const name = COOKIE_PAIR_RE.test(line) ? null : PRIVATE_COOKIE_NAME_RE.exec(line);
  return name === null ? Number.POSITIVE_INFINITY : at + name.index + name[0].length;
}
function hideCookieHeader(text, out, word, from, names) {
  const closing = quoteAt(text, from);
  const sign = matchAt(closing === null ? COOKIE_SIGN_RE : COOKIE_KEY_SIGN_RE, text, closing === null ? from : closing.start);
  if (sign === null)
    return from;
  let at = sign.index + sign[0].length;
  const around = closing === null ? quoteBefore(text, word) : null;
  if (around !== null) {
    return cookieStartsAt(text, at, text.length, names) ? hideQuoted(text, out, around, at) : from;
  }
  if (sign[1] === ",")
    at += matchAt(COOKIE_ENTRY_VALUE_RE, text, at)?.[0].length ?? 0;
  if (text[at] === "[")
    return hideCookieArray(text, out, at + 1, names);
  const open = quoteAt(text, at);
  if (open !== null) {
    return cookieStartsAt(text, open.start, text.length, names) ? hideQuoted(text, out, open, open.start) : from;
  }
  if (sign[1] === "," || !cookieStartsAt(text, at, text.length, names))
    return from;
  const start = text.slice(at, at + COOKIE_WINDOW);
  if (sign[0] === ":" && /^[^=]*\[/.test(start))
    return from;
  if (sign[1] !== ":" && /^[^=]*==/.test(start))
    return from;
  if (COOKIE_SENTENCE_RE.test(start) && !LOGIN_NAME_RE.test(start))
    return from;
  const end = bareCookieEnd(text, at, cookieWordFrom(start, at), names);
  const quote = sign[1] === ":" && /^(?:$|[\r\n])/.test(text.slice(end, end + 1)) ? '"' : "";
  out.hide(at, end, `${quote}${PLACEHOLDER}${quote}`);
  return end;
}
function redactCookieHeaders(text, names) {
  const out = new Rewriter(text);
  COOKIE_WORD_RE.lastIndex = 0;
  for (;; ) {
    const word = COOKIE_WORD_RE.exec(text);
    if (word === null)
      return out.done();
    const from = word.index + word[0].length;
    if (word[1] === undefined) {
      COOKIE_WORD_RE.lastIndex = hideCookieHeader(text, out, word.index, from, names);
      continue;
    }
    const list = matchAt(COOKIE_LIST_HEAD_RE, text, from);
    if (list !== null)
      COOKIE_WORD_RE.lastIndex = hideCookieList(text, out, from + list[0].length);
  }
}
function redactCookieValuesFirst(text, names) {
  const out = new Rewriter(text);
  COOKIE_VALUE_FIRST_RE.lastIndex = 0;
  for (;; ) {
    const head = COOKIE_VALUE_FIRST_RE.exec(text);
    if (head === null)
      return out.done();
    const start = head.index + head[0].length;
    const open = { quote: head[1].at(-1), escapes: head[1].length - 1, start };
    const close = quoteClose(text, open, text.length);
    if (close === -1 || matchAt(COOKIE_NAME_AFTER_RE, text, close) === null)
      continue;
    if (!cookieStartsAt(text, start, close, names))
      continue;
    out.hide(start, close, PLACEHOLDER);
    COOKIE_VALUE_FIRST_RE.lastIndex = close;
  }
}
function commandGoesOn(text, at) {
  return /[\\^`,][ \t]{0,64}$/.test(text.slice(Math.max(0, at - 66), at));
}
function otherProgramAt(text, at) {
  return OTHER_PROGRAM_RE.test(text.slice(Math.max(0, at - OTHER_PROGRAM_WINDOW), at));
}
function redactCookieFlags(text, names) {
  const out = new Rewriter(text);
  let curl = false;
  COOKIE_FLAG_RE.lastIndex = 0;
  for (;; ) {
    const match = COOKIE_FLAG_RE.exec(text);
    if (match === null)
      return out.done();
    if (match[1] !== undefined)
      curl = true;
    else if (match[2] !== undefined)
      curl &&= commandGoesOn(text, match.index);
    else if (match[3] !== undefined || curl && !otherProgramAt(text, match.index)) {
      const from = match.index + match[0].length;
      const sign = matchAt(COOKIE_FLAG_SIGN_RE, text, from);
      let at = from + (sign?.[0].length ?? 0);
      if (sign === null && matchAt(GLUED_COOKIE_RE, text, at) === null)
        continue;
      if (text[at] === "$" && quoteAt(text, at + 1) !== null)
        at += 1;
      const open = quoteAt(text, at);
      const end = open === null ? bareCookieEnd(text, at, at, names) : quoteClose(text, open, Math.min(text.length, open.start + QUOTED_VALUE_MAX));
      const stop = end === -1 ? Math.min(lineEnd(text, at), at + QUOTED_VALUE_MAX) : end;
      if (!text.slice(at, stop).includes("=") && !cookieStartsAt(text, open?.start ?? at, stop, names))
        continue;
      if (open !== null)
        at = hideQuoted(text, out, open, open.start);
      else {
        out.hide(at, end, PLACEHOLDER);
        at = end;
      }
      COOKIE_FLAG_RE.lastIndex = at;
    }
  }
}
function redactCookies(text) {
  if (!/cookie|curl/i.test(text))
    return text;
  const read = (part, names, last) => {
    const flags = redactCookieFlags(part, names);
    const headers = redactCookieHeaders(redactCookieValuesFirst(flags, names), names);
    return redactCookieLayouts(redactCookieNames(headers, names, last), names);
  };
  if (!HIDDEN_NAME_RE.test(text))
    return read(text, PLAIN_NAMES, true);
  return read(read(text, PLAIN_NAMES, false), PRIVATE_NAMES_TOO, true);
}
function wordsHoldCookie(words) {
  const word = words.lastIndexOf(COOKIE_WORD);
  return word !== -1 && !COOKIE_FLAG_WORDS.has(words[0]) && words.slice(word + 1).every((w) => COOKIE_HOLDER_WORDS.has(w));
}
function nameEnd(text, at, step) {
  let end = at;
  for (let n = 0;n < COOKIE_NAME_REACH; n += 1) {
    const next = step === 1 ? end : end - 1;
    if (next < 0 || next >= text.length || !/[\w-]/.test(text[next]))
      break;
    end += step;
  }
  return end;
}
function hideGluedHeader(text, out, from, names) {
  const sign = matchAt(COOKIE_SIGN_RE, text, from);
  if (sign === null)
    return from;
  const start = from + sign[0].length;
  if (!cookieStartsAt(text, start, text.length, names))
    return from;
  const end = bareCookieEnd(text, start, start, names);
  out.hide(start, end, PLACEHOLDER);
  return end;
}
function hideOpaqueCookie(text, out, from) {
  const closing = quoteAt(text, from);
  const sign = closing === null ? matchAt(COOKIE_SIGN_RE, text, from) : matchAt(COOKIE_KEY_SIGN_RE, text, closing.start);
  if (sign === null || sign[1] === ",")
    return from;
  const value = matchAt(COOKIE_OPAQUE_VALUE_RE, text, sign.index + sign[0].length);
  if (value === null || !isOpaque(value[2]))
    return from;
  const start = value.index + value[1].length;
  out.hide(start, start + value[2].length, PLACEHOLDER);
  return start + value[2].length;
}
function redactCookieNames(text, names, last) {
  const out = new Rewriter(text);
  COOKIE_PART_RE.lastIndex = 0;
  for (;; ) {
    const part = COOKIE_PART_RE.exec(text);
    if (part === null)
      return out.done();
    const start = nameEnd(text, part.index, -1);
    const end = nameEnd(text, part.index + part[0].length, 1);
    COOKIE_PART_RE.lastIndex = end;
    const glued = GLUED_HEADER_FLAG_RE.test(text.slice(Math.max(0, start - 1), part.index));
    const words = keyWords(text.slice(glued ? part.index : start, end));
    if (!wordsHoldCookie(words) || matchAt(COOKIE_ATTRIBUTE_VALUE_RE, text, end) !== null)
      continue;
    if (glued) {
      if (last)
        COOKIE_PART_RE.lastIndex = hideGluedHeader(text, out, end, names);
      continue;
    }
    const list = words.at(-1) === COOKIE_JAR ? matchAt(COOKIE_LIST_HEAD_RE, text, end) : null;
    if (list !== null) {
      COOKIE_PART_RE.lastIndex = hideCookieList(text, out, end + list[0].length);
      continue;
    }
    const after = hideCookieHeader(text, out, part.index, end, names);
    COOKIE_PART_RE.lastIndex = after === end ? hideOpaqueCookie(text, out, end) : after;
  }
}
function indentBefore(text, at) {
  let start = at;
  while (start > 0 && at - start < COOKIE_NAME_REACH && /[ \t]/.test(text[start - 1]))
    start -= 1;
  return at - start;
}
function hideCookieLines(text, out, word, from) {
  const indent = indentBefore(text, word);
  let at = from;
  for (;; ) {
    const next = matchAt(COOKIE_NEXT_LINE_RE, text, at);
    if (next === null || next[1].length <= indent)
      return at;
    const start = at + next[0].length;
    const wordFrom = cookieWordFrom(text.slice(start, start + COOKIE_WINDOW), start);
    at = Number.isFinite(wordFrom) ? bareCookieEnd(text, start, wordFrom, PRIVATE_NAMES_TOO) : lineEnd(text, start);
    out.hide(start, at, PLACEHOLDER);
  }
}
function cellEnd(text, from) {
  CELL_END_RE.lastIndex = from;
  const bar = CELL_END_RE.exec(text)?.index ?? text.length;
  return from + text.slice(from, bar).trimEnd().length;
}
function redactLaidOutCookies(text, names) {
  const out = new Rewriter(text);
  const layoutRe = names === PLAIN_NAMES ? COOKIE_LAYOUT_RE : PRIVATE_COOKIE_LAYOUT_RE;
  layoutRe.lastIndex = 0;
  for (;; ) {
    const head = layoutRe.exec(text);
    if (head === null)
      return out.done();
    const [whole, tableBar, ownLine] = head;
    const lead = text.slice(Math.max(0, head.index - COOKIE_NAME_REACH - 1), head.index);
    if (ownLine !== undefined && !COOKIE_LINE_LEAD_RE.test(lead))
      continue;
    if (tableBar !== undefined && !COOKIE_CELL_LEAD_RE.test(lead))
      continue;
    const start = head.index + whole.length;
    const wordFrom = cookieWordFrom(text.slice(start, start + COOKIE_WINDOW), start);
    const cell = tableBar === undefined ? Number.POSITIVE_INFINITY : cellEnd(text, start);
    const end = Number.isFinite(cell) && !Number.isFinite(wordFrom) ? cell : Math.min(cell, bareCookieEnd(text, start, wordFrom, names));
    out.hide(start, end, PLACEHOLDER);
    layoutRe.lastIndex = ownLine === undefined ? end : hideCookieLines(text, out, head.index, end);
  }
}
function redactFoldedCookies(text) {
  const out = new Rewriter(text);
  HIDDEN_COOKIE_LINE_RE.lastIndex = 0;
  for (;; ) {
    const head = HIDDEN_COOKIE_LINE_RE.exec(text);
    if (head === null)
      return out.done();
    const end = head.index + head[0].length;
    HIDDEN_COOKIE_LINE_RE.lastIndex = hideCookieLines(text, out, head.index, end);
  }
}
function redactCookieLayouts(text, names) {
  return redactFoldedCookies(redactLaidOutCookies(text, names));
}
function isCookieValue(name, value) {
  if (typeof name !== "string" || typeof value !== "string" || !/cookie/i.test(name))
    return false;
  const holds = name.length <= COOKIE_NAME_MAX_CHARS && wordsHoldCookie(keyWords(name));
  if (!holds && !COOKIE_NAME_RE.test(name))
    return false;
  const paired = [value, stripPrivateRegions(value)].some((text) => cookieStartsAt(text, 0, text.length, PRIVATE_NAMES_TOO));
  return paired || holds && isOpaque(value);
}
function isCookiePair(record) {
  return isCookieValue(record["name"] ?? record["key"] ?? record["header"], record["value"]);
}
function lineBreaksOf(span) {
  return span.match(/\r\n|\n|\r/g)?.join("") ?? "";
}
function endsLine(match, where) {
  const text = where.findLast((item) => typeof item === "string");
  const offset = where.findLast((item) => typeof item === "number");
  if (text === undefined || offset === undefined)
    return false;
  const next = text.charCodeAt(offset + match.length);
  return Number.isNaN(next) || next === 10 || next === 13;
}
function unfinishedQuote(value, atLineEnd, singleQuoteEscape) {
  const quote = value[0];
  if (!atLineEnd || quote !== '"' && quote !== "'")
    return null;
  const backslash = quote === '"' || singleQuoteEscape === "backslash";
  for (let k = 1;k < value.length; k += 1) {
    const char = value[k];
    if (backslash && char === "\\" || char === quote && value[k + 1] === quote)
      k += 1;
    else if (char === quote)
      return null;
  }
  return quote;
}
function quotedPlaceholder(value) {
  if (value.startsWith('"'))
    return `"${PLACEHOLDER}"`;
  if (value.startsWith("'"))
    return `'${PLACEHOLDER}'`;
  return PLACEHOLDER;
}
function redactColonValue(match, key, sep, value, ...where) {
  if (REDACTED_BEARER_VALUE_RE.test(value))
    return match;
  const breaks = lineBreaksOf(value);
  const open = unfinishedQuote(value, endsLine(match, where), "doubled");
  if (open !== null)
    return `${key}${sep}${open}${PLACEHOLDER}`;
  if (value.startsWith("'") && value.endsWith("'"))
    return `${key}${sep}'${PLACEHOLDER}'${breaks}`;
  return `${key}${sep}"${PLACEHOLDER}"${breaks}`;
}
function quotedLinesReplacement(match, key, sep, value) {
  const breaks = lineBreaksOf(value);
  return breaks === "" ? match : `${key}${sep}${quotedPlaceholder(value)}${breaks}`;
}
function jsonWideReplacement(match, keyPart, quote, value, ...where) {
  const open = unfinishedQuote(value, endsLine(match, where), "backslash");
  if (open !== null)
    return `${keyPart}${open}${PLACEHOLDER}`;
  const own = value.startsWith('"') || value.startsWith("'") ? value[0] : quote === "`" ? '"' : quote;
  return `${keyPart}${own}${PLACEHOLDER}${own}${lineBreaksOf(value)}`;
}
function wordValueReplacement(match, label, sep, value, ...where) {
  const bare = value.replace(/^=[ \t]*/u, "");
  const open = unfinishedQuote(bare, endsLine(match, where), "none");
  return open !== null ? `${label}${sep}${open}${PLACEHOLDER}` : `${label}${sep}${PLACEHOLDER}${lineBreaksOf(value)}`;
}
function absentMark(text) {
  const usual = String.fromCodePoint(MARK_RANGES[0][0]);
  if (!text.includes(usual))
    return usual;
  const held = new Set(text);
  for (const [first, last] of MARK_RANGES) {
    for (let code = first;code <= last; code++) {
      const mark = String.fromCodePoint(code);
      if (!held.has(mark))
        return mark;
    }
  }
  throw new Error("the text holds every private-use character: no mark is left for the redactor");
}
function redactShareLinks(text) {
  const hide = (_match, address) => `${address}${PLACEHOLDER}`;
  return text.replace(SHARE_LINK_LAST_RE, hide).replace(SHARE_LINK_FIRST_RE, hide);
}
function isOpaque(value) {
  if (!OPAQUE_VALUE_RE.test(value))
    return false;
  if ((value.match(MIXED_PLACE_RE)?.length ?? 0) >= MIXED_PLACES_MIN && /[A-Z]/.test(value)) {
    return true;
  }
  return value.split(/[-._~:+]/u).some((piece) => piece.length >= OPAQUE_PIECE_MIN && /[A-Za-z]/u.test(piece) && /\d/u.test(piece));
}
function scanRawOutput(text, opts = {}) {
  if (!text)
    return { text, truncated: false };
  let out = text;
  for (const literal of opts.literals ?? []) {
    if (literal.length === 0)
      continue;
    out = out.split(literal).join(PLACEHOLDER);
  }
  const maxInput = opts.maxInput ?? MAX_REDACTOR_INPUT;
  const truncated = out.length > maxInput;
  if (truncated)
    out = out.slice(0, maxInput) + SCAN_TRUNCATED_MARKER;
  out = redactPasses(stripPrivateRegions(out), opts);
  if (COLOUR_CODE_RE.test(out)) {
    const mark = absentMark(out);
    const marked = out.replace(COLOUR_CODES_RE, (code) => `${code}${mark}`);
    out = redactPasses(marked, opts).replaceAll(mark, "");
  }
  return { text: out, truncated };
}
function redactPasses(text, opts) {
  let out = text;
  out = out.replace(JSON_MEMBER_RE, jsonWideReplacement);
  out = replaceReadings(out, JSON_ENTRY_RE, (match, keyPart, value, ...where) => {
    const open = unfinishedQuote(value, endsLine(match, where), "backslash");
    return open !== null ? `${keyPart}${open}${PLACEHOLDER}` : `${keyPart}"${PLACEHOLDER}"`;
  });
  out = replaceReadings(out, JSON_WIDE_ENTRY_RE, jsonWideReplacement);
  out = out.replace(ESCAPED_JSON_ENTRY_RE, (_match, keyPart, quote, value) => value.startsWith("\\") ? `${keyPart}\\${quote}${PLACEHOLDER}\\${quote}` : `${keyPart}${PLACEHOLDER}`);
  out = replaceReadings(out, ENV_RE, wordValueReplacement);
  out = out.replace(BEARER_RE, (_match, prefix) => `${prefix}${PLACEHOLDER}`);
  out = out.replace(JWT_RE, PLACEHOLDER);
  out = out.replace(YAML_SECRET_BLOCK_RE, (_match, codes, indent, key) => `${codes}${indent}${key}: "${PLACEHOLDER}"
`);
  out = out.replace(YAML_SECRET_LIST_BLOCK_RE, (_match, codes, indent, gap, key) => `${codes}${indent}-${gap}${key}: "${PLACEHOLDER}"
`);
  out = out.replace(COLON_QUOTED_LINES_RE, quotedLinesReplacement);
  out = replaceReadings(out, COLON_VALUE_RE, redactColonValue);
  out = replaceReadings(out, COLON_WIDE_RE, redactColonValue);
  out = replaceReadings(out, FLAG_VALUE_RE, wordValueReplacement);
  let valueMark = null;
  if (opts.redactTokens) {
    out = redactCookiesInRuns(out, absentMark(out));
    valueMark = absentMark(out);
    out = redactBareTokens(markSuffixedValues(out, valueMark));
  } else if (opts.redactVendorTokens) {
    valueMark = absentMark(out);
    out = markSuffixedValues(out, valueMark).replace(VENDOR_TOKEN_RE, PLACEHOLDER);
  }
  if (opts.redactInfra)
    out = redactInfraTopology(out);
  else if (opts.redactUrlCredentials)
    out = redactUrlCredentials(out);
  if (valueMark !== null)
    out = hideMarkedValues(out, valueMark, true);
  const cookieMark = valueMark ?? absentMark(out);
  out = replaceReadings(out, out.includes(cookieMark) ? envSuffixedRe(cookieMark) : ENV_SUFFIXED_RE, (match, label, sep, value, ...where) => {
    const sign = sep.replace(cookieMark, "");
    return opensCookieHeader(value) ? `${label}${sign}${cookieMark}${value}` : wordValueReplacement(match, label, sign, value, ...where);
  });
  out = replaceReadings(out, JSON_WIDE_LAST_RE, jsonWideReplacement);
  const waiting = out.includes(cookieMark);
  out = redactCookies(out);
  if (waiting) {
    out = hideMarkedValues(out, cookieMark, false);
    out = replaceReadings(out, ENV_SUFFIXED_RE, wordValueReplacement);
  }
  out = redactShareLinks(out).replace(HIDDEN_SCHEME_USERINFO_RE, `$1${PLACEHOLDER}@`);
  return quoteRedactedFrontmatter(out);
}
function redactRawOutput(text, opts = {}) {
  return scanRawOutput(text, opts).text;
}
function wordAbsentFrom(text, stem) {
  if (stem === "")
    throw new Error("the stem of an absent word is empty");
  const ends = [];
  for (let at = text.indexOf(stem);at !== -1; at = text.indexOf(stem, at + 1)) {
    ends.push(at + stem.length);
  }
  if (ends.length === 0)
    return stem;
  let width = 1;
  while (10 ** width <= ends.length * width)
    width += 1;
  const taken = new Set;
  for (const end of ends) {
    let k = end;
    while (k < text.length && k - end < width) {
      const code = text.charCodeAt(k);
      if (code < 48 || code > 57)
        break;
      k += 1;
      taken.add(text.slice(end, k));
    }
  }
  let n = 0;
  while (taken.has(String(n)))
    n += 1;
  return `${stem}${n}`;
}
function identifierCode(code) {
  return code >= 48 && code <= 57 || code >= 65 && code <= 90 || code >= 97 && code <= 122 || code === 46 || code === 95 || code === 45;
}
function mayEndWithLabel(text) {
  if (MAY_END_WITH_LABEL_RE.test(text))
    return true;
  let start = text.length;
  while (start > 0 && identifierCode(text.charCodeAt(start - 1)))
    start -= 1;
  return FLAG_AT_END_RE.test(text.slice(start));
}
function endsWithLabel(text, opts = {}) {
  return labelEnding(text, opts) !== null;
}
function labelEnding(text, opts = {}) {
  const head = text.trimEnd();
  if (head === "" || !mayEndWithLabel(head))
    return null;
  const alone = redactRawOutput(head, opts);
  if (alone.endsWith(`"${PLACEHOLDER}`))
    return { unfinished: '"' };
  if (alone.endsWith(`'${PLACEHOLDER}`))
    return { unfinished: "'" };
  const probe = wordAbsentFrom(head, "q7probe");
  const read = redactRawOutput(`${head} ${probe}`, opts);
  return !read.includes(probe) && read !== alone ? { unfinished: null } : null;
}
function isIdentifierKeyName(name) {
  return typeof name === "string" && IDENTIFIER_KEY_RE.test(name);
}
function isPathLikeValue(value) {
  if (value.length === 0 || value.length > 4096)
    return false;
  if (value.includes("@") || value.includes("://"))
    return false;
  if (!value.includes("/") && !value.includes("\\"))
    return false;
  return PATH_ANCHOR_RE.test(value) || !/\s/.test(value);
}
function identifierCarriesSecret(value) {
  return VENDOR_TOKEN_TEST_RE.test(value);
}
function carriesBareCredential(value) {
  if (identifierCarriesSecret(value))
    return true;
  for (const match of value.matchAll(HIGH_ENTROPY_TOKEN_RE)) {
    if (!isPreservedIdentifier(match[0]))
      return true;
  }
  return false;
}
function keyNameCarriesSecret(name) {
  return carriesBareCredential(name);
}
function foreignIdentifierCarriesSecret(value) {
  return carriesBareCredential(value);
}
function isPlainContainer(value) {
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}
function argvValueOfSecretFlag(flag, item) {
  if (typeof flag !== "string" || !SECRET_FLAG_RE.test(flag))
    return false;
  return typeof item === "number" || typeof item === "string";
}
function siblingPairDeclaresSecret(item, declares = isSecretKeyName) {
  if (typeof item !== "object" || item === null)
    return false;
  if (!isPlainContainer(item))
    return false;
  const record = item;
  if (!("value" in record))
    return false;
  if (declares(record["name"]) || isCookiePair(record))
    return true;
  return [record["key"], record["header"]].some((label) => typeof label === "string" && declares(label) && keyHidesValue(label));
}
function argvValueOfCookieFlag(flag, item) {
  if (typeof flag !== "string" || typeof item !== "string")
    return false;
  const match = COOKIE_FLAG_ITEM_RE.exec(flag);
  return match !== null && match[0] === flag && match[1] === undefined && item.includes("=");
}
function itemHoldsCredential(items, index, taken) {
  if (index === 0 || taken)
    return false;
  const before = items[index - 1];
  const item = items[index];
  return argvValueOfSecretFlag(before, item) || argvValueOfCookieFlag(before, item) || isCookieValue(before, item);
}
function gluedCookiesHidden(items) {
  let curl = typeof items[0] === "string" && /curl/i.test(items[0]);
  return items.map((item) => {
    if (typeof item !== "string")
      return item;
    curl ||= CURL_PROGRAM_RE.test(item);
    return curl && COOKIE_FLAG_ITEM_RE.exec(item)?.[1] !== undefined ? PLACEHOLDER : item;
  });
}
function isCookieText(key, item) {
  if (isCookieValue(key, item))
    return true;
  if (typeof item !== "string" || !COOKIE_LIST_NAME_RE.test(key))
    return false;
  return LISTED_COOKIE_RE.test(item) && isCookieValue("cookie", item);
}
function isCookieEntry(item) {
  return typeof item === "object" && item !== null && isPlainContainer(item) && (("name" in item) || ("key" in item)) && "value" in item && item.value !== "" && item.value !== PLACEHOLDER && !(typeof item.value === "string" && PLAIN_WORDS_RE.test(item.value));
}
function redactStructured(input, opts = {}) {
  let redacted = false;
  let truncated = false;
  const secretIdentifiers = new Set;
  const record = (location) => {
    if (secretIdentifiers.size < MAX_REPORTED_IDENTIFIERS)
      secretIdentifiers.add(location);
  };
  const cookiesHidden = (key, child) => {
    if (!Array.isArray(child))
      return child;
    const entries = COOKIE_LIST_NAME_RE.test(key);
    if (!entries && !/cookie/i.test(key))
      return child;
    return child.map((item) => {
      const entry = entries && isCookieEntry(item);
      if (!entry && !isCookieText(key, item))
        return item;
      redacted = true;
      return entry ? { ...item, value: PLACEHOLDER } : PLACEHOLDER;
    });
  };
  const walkEntries = (source, location, secretKey) => {
    const out = {};
    let index = 0;
    for (const [key, child] of Object.entries(source)) {
      const position = `${location}#${index}`;
      const keyIsSecret = keyNameCarriesSecret(key);
      if (keyIsSecret)
        record(position);
      const named = location === "" ? key : `${location}.${key}`;
      const childLocation = keyIsSecret ? position : named;
      out[key] = walk(cookiesHidden(key, child), childLocation, secretKey(key, child), isIdentifierKeyName(key));
      index += 1;
    }
    return out;
  };
  const scanLeaf = (value) => {
    const scan = scanRawOutput(value, opts);
    if (scan.text !== value)
      redacted = true;
    if (scan.truncated)
      truncated = true;
    return scan.text;
  };
  const walk = (value, location, underSecretKey, underIdentifierKey) => {
    if (underSecretKey) {
      if (value === null || value === undefined)
        return value;
      if (value !== PLACEHOLDER)
        redacted = true;
      return PLACEHOLDER;
    }
    if (typeof value === "string" && /<private\b/i.test(value)) {
      const bare = stripPrivateRegions(value);
      redacted = true;
      return underIdentifierKey || isPathLikeValue(value) ? walk(bare, location, false, underIdentifierKey) : scanLeaf(bare);
    }
    if (typeof value === "string" && (underIdentifierKey || isPathLikeValue(value))) {
      const secretShaped = opts.foreignIdentifiers === true && underIdentifierKey ? foreignIdentifierCarriesSecret(value) : identifierCarriesSecret(value);
      if (secretShaped)
        record(location);
      const cleaned = redactShareLinks(opts.redactInfra === true || opts.redactUrlCredentials === true ? redactUrlCredentials(value) : value);
      if (cleaned !== value)
        redacted = true;
      return cleaned;
    }
    if (typeof value === "string")
      return scanLeaf(value);
    if (Array.isArray(value)) {
      let valueTaken = false;
      const items = gluedCookiesHidden(value);
      return items.map((item, index) => {
        if (item !== value[index])
          redacted = true;
        const itemLocation = `${location}[${index}]`;
        const isValue = itemHoldsCredential(value, index, valueTaken);
        valueTaken = isValue;
        if (isValue)
          return walk(item, itemLocation, true, false);
        if (!siblingPairDeclaresSecret(item)) {
          return walk(item, itemLocation, false, underIdentifierKey);
        }
        return walkEntries(item, itemLocation, (key) => key === "value" ? true : isSecretKeyName(key));
      });
    }
    if (typeof value === "object" && value !== null) {
      if (!isPlainContainer(value))
        return value;
      const secretPair = siblingPairDeclaresSecret(value, (name) => typeof name === "string" && keyHidesValue(name));
      return walkEntries(value, location, (key, child) => isSecretKeyName(key) || isCookieValue(key, child) || secretPair && key === "value");
    }
    return value;
  };
  return {
    value: walk(input, "", false, false),
    redacted,
    truncated,
    secretIdentifiers: Object.freeze([...secretIdentifiers].toSorted())
  };
}
function foldedForm(text) {
  const composed = text.normalize("NFC");
  const lower = composed.toLowerCase();
  const small = lower.length === composed.length ? lower : composed.replace(UPPER_LETTER_RE, (one) => asLong(one, (letter) => letter.toLowerCase()));
  return small.replace(FOLDS_FURTHER_RE, (one) => asLong(one, (letter) => letter.toUpperCase().toLowerCase())).replaceAll("’", "'");
}
function readPart(source) {
  if (source === "")
    return null;
  if (source.includes("*") && IDEOGRAPH_RE.test(source))
    return null;
  const lead = source.startsWith("*");
  const trail = source.length > 1 && source.endsWith("*");
  const inner = source.slice(lead ? 1 : 0, trail ? -1 : undefined);
  const pieces = inner.split("*");
  if (pieces.length === 1)
    return { lead, head: inner, tail: null, trail };
  const [head, tail] = pieces;
  if (pieces.length > 2 || lead || trail || !head || !tail)
    return null;
  return { lead: false, head, tail, trail: false };
}
function compilePattern(source, exception) {
  const folded = foldedForm(source).trim();
  if (folded === "")
    return "empty";
  if (folded.length > DECLARED_LIMITS.patternLength)
    return "too_long";
  if (!PATTERN_CHARS_RE.test(folded))
    return "character";
  const words = folded.split(/ +/u);
  if (words.length > DECLARED_LIMITS.words)
    return "too_many_words";
  if (!exception) {
    const fixed = folded.match(FIXED_CHAR_RE)?.length ?? 0;
    const least = IDEOGRAPH_RE.test(folded) ? DECLARED_LIMITS.fixedIdeographs : DECLARED_LIMITS.fixed;
    if (fixed < least)
      return "too_few_fixed";
  }
  const parts = [];
  const joints = [];
  for (const [k, word] of words.entries()) {
    if (NO_WORD_START_RE.test(word))
      return "word_start";
    if (k > 0)
      joints.push(" ");
    let from = 0;
    for (let i = 0;i <= word.length; i += 1) {
      if (i < word.length && !JOINT_CHARS.includes(word[i]))
        continue;
      const part = k > 0 && word === "&" ? NO_LETTERS : readPart(word.slice(from, i));
      if (part === null)
        return word.includes("*") ? "star_place" : "character";
      parts.push(part);
      if (i < word.length)
        joints.push(word[i]);
      from = i + 1;
    }
  }
  const pieces = parts.flatMap((part) => [part.head, part.tail ?? ""]);
  const anchor = pieces.flatMap((piece) => piece.split("#")).reduce((longest, piece) => piece.length > longest.length ? piece : longest, "");
  return { parts, joints, anchor };
}
function readEntry(value) {
  if (typeof value !== "object" || value === null || Array.isArray(value))
    return null;
  const { pattern, except } = value;
  if (typeof pattern !== "string")
    return null;
  if (except === undefined)
    return { pattern };
  if (!Array.isArray(except))
    return null;
  return { pattern, except };
}
function readDeclaredList(text) {
  if (declaresNothing(text))
    return NO_DECLARED_LIST;
  let entries;
  try {
    entries = JSON.parse(text ?? "");
  } catch {
    entries = null;
  }
  if (!Array.isArray(entries)) {
    return { rules: [], findings: [{ entry: NO_LIST_ENTRY, problem: "not_a_list" }] };
  }
  const rules = [];
  const findings = [];
  let length = 0;
  for (const [index, value] of entries.entries()) {
    const entry = index + 1;
    if (entry > DECLARED_LIMITS.patterns || length > DECLARED_LIMITS.listLength) {
      const many = entry > DECLARED_LIMITS.patterns;
      findings.push({ entry, problem: many ? "too_many_patterns" : "list_too_long" });
      continue;
    }
    const read = readEntry(value);
    if (read === null) {
      findings.push({ entry, problem: "not_an_entry" });
      continue;
    }
    const pattern = compilePattern(read.pattern, false);
    if (typeof pattern === "string") {
      findings.push({ entry, problem: pattern });
      continue;
    }
    length += read.pattern.length;
    if (length > DECLARED_LIMITS.listLength) {
      findings.push({ entry, problem: "list_too_long" });
      continue;
    }
    const except = [];
    const given = read.except ?? [];
    if (given.length > DECLARED_LIMITS.exceptions) {
      findings.push({ entry, problem: "too_many_exceptions" });
    }
    for (const source of given.slice(0, DECLARED_LIMITS.exceptions)) {
      const exception = typeof source === "string" ? compilePattern(source, true) : "not_an_entry";
      const fits = typeof exception !== "string" && length + source.length <= DECLARED_LIMITS.listLength;
      if (fits) {
        except.push(exception);
        length += source.length;
      } else {
        findings.push({ entry, problem: "exception_unusable" });
      }
    }
    rules.push({ entry, pattern, except });
  }
  return { rules, findings };
}
function classOf(ch) {
  if (ch === "_" || ch === "-")
    return RUN_CLASS;
  if (/\p{Nd}/u.test(ch))
    return WORD_CLASS | RUN_CLASS | DIGIT_CLASS;
  if (IDEOGRAPH_RE.test(ch))
    return WORD_CLASS | IDEOGRAPH_CLASS;
  return /[\p{L}\p{M}\p{N}]/u.test(ch) ? WORD_CLASS | RUN_CLASS : 0;
}
function writtenChar(written) {
  if (written === "\\\\")
    return written;
  if (written.startsWith("\\"))
    return String.fromCharCode(Number.parseInt(written.slice(2), 16));
  try {
    return decodeURIComponent(written);
  } catch {
    return written;
  }
}
function charactersWithPlaces(text) {
  let read = "";
  const from = [];
  const to = [];
  let done = 0;
  const copyUntil = (end) => {
    read += text.slice(done, end);
    for (;done < end; done += 1) {
      from.push(done);
      to.push(done + 1);
    }
  };
  for (const { 0: written, index } of text.matchAll(WRITTEN_CHAR_RE)) {
    copyUntil(index);
    const char = writtenChar(written);
    done = index + written.length;
    read += char;
    for (let k = 0;k < char.length; k += 1) {
      from.push(index);
      to.push(done);
    }
  }
  copyUntil(text.length);
  return { read, from, to };
}
function composes(held, next) {
  if (held.charCodeAt(0) < FIRST_COMPOSING || next.charCodeAt(0) < FIRST_COMPOSING)
    return false;
  const apart = held.normalize("NFC").length + next.normalize("NFC").length;
  return (held + next).normalize("NFC").length < apart;
}
function foldText(source) {
  let text = foldedForm(source);
  let start = (at) => at;
  let end = (at) => at;
  if (text.length !== source.length || source.normalize("NFC") !== source) {
    const from = [];
    const to = [];
    let folded = "";
    const add = (cluster, index) => {
      const form = foldedForm(cluster);
      folded += form;
      for (let k = 0;k < form.length; k += 1) {
        from.push(index);
        to.push(index + cluster.length);
      }
    };
    let held = "";
    let at = 0;
    for (const { 0: cluster, index } of source.matchAll(CLUSTER_RE)) {
      if (composes(held, cluster)) {
        held += cluster;
        continue;
      }
      add(held, at);
      held = cluster;
      at = index;
    }
    add(held, at);
    text = folded;
    start = (at) => from[at];
    end = (at) => to[at - 1];
  }
  text = text.replace(WORDLESS_RE, (span) => "\x00".repeat(span.length));
  const classes = new Uint8Array(text.length);
  for (let i = 0;i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    if (code < 128) {
      classes[i] = ASCII_CLASSES[code];
      continue;
    }
    const ch = String.fromCodePoint(text.codePointAt(i));
    const kind = classOf(ch);
    classes[i] = kind;
    if (ch.length === 2)
      classes[i += 1] = kind;
  }
  return { text, classes, start, end };
}

class DeclaredScan {
  endsEscape;
  compared = 0;
  text;
  classes;
  runEnds = null;
  spaceEnds = null;
  constructor(folded, endsEscape) {
    this.endsEscape = endsEscape;
    this.text = folded.text;
    this.classes = folded.classes;
  }
  stands(piece, at) {
    if (at < 0 || at + piece.length > this.text.length)
      return false;
    for (let k = 0;k < piece.length; k += 1) {
      this.compared += 1;
      const wanted = piece[k];
      const here = this.text[at + k];
      if (wanted === "#" ? (this.classes[at + k] & DIGIT_CLASS) === 0 : wanted !== here) {
        return false;
      }
    }
    return true;
  }
  border(at) {
    if (at <= 0 || at >= this.text.length)
      return true;
    const before = this.classes[at - 1];
    const after = this.classes[at];
    if ((before & WORD_CLASS) === 0 || (after & WORD_CLASS) === 0)
      return true;
    if (((before | after) & IDEOGRAPH_CLASS) !== 0)
      return true;
    const last = this.text[at - 1];
    if (ESCAPE_LETTERS.includes(last) && this.text[at - 2] === "\\")
      return true;
    return last === "m" && COLOUR_END_RE.test(this.text.slice(Math.max(0, at - COLOUR_CODE_REACH), at));
  }
  runEnd(at) {
    this.runEnds ??= this.endsOfRuns();
    return this.runEnds[at] ?? at;
  }
  endsOfRuns() {
    const ends = new Int32Array(this.classes.length);
    for (let at = ends.length - 1;at >= 0; at -= 1) {
      const inRun = (this.classes[at] & RUN_CLASS) !== 0;
      const goesOn = inRun && at + 1 < ends.length && (this.classes[at + 1] & RUN_CLASS) !== 0;
      ends[at] = goesOn ? ends[at + 1] : at + (inRun ? 1 : 0);
    }
    return ends;
  }
  spaceEnd(at) {
    if (this.spaceEnds === null) {
      this.spaceEnds = new Int32Array(this.text.length);
      for (const { 0: space, index } of this.text.matchAll(WHITE_SPACE_RE)) {
        const end = index + space.length;
        for (let k = index;k < end; k += this.text[k] === "\\" ? 2 : 1)
          this.spaceEnds[k] = end;
      }
    }
    return Math.max(at, this.spaceEnds[at] ?? 0);
  }
  marks(at, most) {
    let count = 0;
    while (count < most && at + count < this.text.length) {
      if (!EMPHASIS.includes(this.text[at + count]))
        break;
      count += 1;
    }
    return count;
  }
  overSpace(at) {
    let end = -1;
    for (let lead = this.marks(at, EMPHASIS_REACH);lead >= 0 && end < 0; lead -= 1) {
      const place = at + lead;
      const space = this.spaceEnd(place);
      if (space > place)
        end = space;
      else if (place < this.text.length && "-_+".includes(this.text[place]))
        end = place + 1;
    }
    return end < 0 ? -1 : end + this.marks(end, EMPHASIS_REACH);
  }
  escaped(at) {
    if (this.text[at - 1] !== "\\" || !ESCAPE_LETTERS.includes(this.text[at]))
      return false;
    let from = at - 1;
    while (this.text[from - 1] === "\\")
      from -= 1;
    this.compared += at - from;
    return (at - from) % 2 === 1;
  }
  lastIn(kept, from, to, ends) {
    let search = kept.find((one) => one.to === to);
    if (search === undefined) {
      search = { to, low: to + 1, at: -1, end: -1 };
      if (kept.unshift(search) > RUNS_KEPT)
        kept.pop();
    }
    while (search.at < 0 && search.low > from) {
      search.low -= 1;
      this.compared += 1;
      const end = ends(search.low);
      if (end >= 0)
        Object.assign(search, { at: search.low, end });
    }
    return search.at >= from ? search : null;
  }
  behind(pattern, k, at, known) {
    if (k === pattern.joints.length)
      return at;
    const joint = pattern.joints[k];
    if (joint !== " ") {
      return this.text[at] === joint ? this.endOf(pattern, k + 1, at + 1, known) : -1;
    }
    const next = this.overSpace(at);
    if (next < 0)
      return -1;
    this.compared += 1;
    return this.endOf(pattern, k + 1, next, known);
  }
  endOf(pattern, k, at, known) {
    const { lead, head, tail, trail } = pattern.parts[k];
    if (!lead && !trail && tail === null) {
      const end = at + head.length;
      return this.stands(head, at) && this.border(end) ? this.behind(pattern, k, end, known) : -1;
    }
    const to = this.runEnd(at);
    const { ends, pieces } = known[k];
    if (!lead && !this.stands(head, at))
      return -1;
    const from = lead ? at : at + head.length;
    const piece = lead ? head : tail ?? "";
    const open = trail || piece === "";
    if (!open) {
      return this.lastIn(ends, from, to, (place) => {
        const end = place + piece.length;
        return end <= to && this.stands(piece, place) && this.border(end) ? this.behind(pattern, k, end, known) : -1;
      })?.end ?? -1;
    }
    const lowest = pattern.joints[k] === " " ? from : to;
    const last = this.lastIn(ends, lowest, to, (place) => this.behind(pattern, k, place, known));
    if (last === null)
      return -1;
    if (piece === "")
      return last.end;
    const held = this.lastIn(pieces, from, to, (place) => place + piece.length <= last.at && this.stands(piece, place) ? place : -1);
    return held === null ? -1 : last.end;
  }
  matches(pattern) {
    const found = [];
    const { text, classes } = this;
    if (!text.includes(pattern.anchor))
      return found;
    const known = pattern.parts.map(() => ({ ends: [], pieces: [] }));
    const first = pattern.parts[0];
    const wide = first.lead || first.trail || first.tail !== null;
    let at = 0;
    while (at < text.length) {
      const starts = (classes[at] & (RUN_CLASS | IDEOGRAPH_CLASS)) !== 0;
      if (!starts || !this.border(at)) {
        at += 1;
        continue;
      }
      if (text[at - 1] === "\\" && ESCAPE_LETTERS.includes(text[at]) && this.endsEscape(at)) {
        at += 1;
        continue;
      }
      const escaped = first.lead && this.escaped(at);
      let from = escaped ? at + 1 : at;
      let to = this.endOf(pattern, 0, from, known);
      if (escaped && to <= from) {
        from = at;
        to = this.endOf(pattern, 0, from, known);
      }
      if (to > from) {
        found.push({ from, to });
        at = to;
        continue;
      }
      const run = wide && (classes[at] & RUN_CLASS) !== 0;
      const next = run && (first.lead || this.stands(first.head, at)) ? this.runEnd(at) : 0;
      at = Math.max(at + 1, next);
    }
    return found;
  }
}
function isJson(text) {
  if (!/^\s*[[{]/.test(text))
    return false;
  try {
    JSON.parse(text);
    return true;
  } catch {
    return false;
  }
}
function escapesIn(text) {
  let whole = null;
  let line = { from: 0, to: -1 };
  const known = new Map;
  return (at) => {
    let first = at;
    while (text[first - 1] === "\\")
      first -= 1;
    if ((at - first) % 2 === 0)
      return false;
    whole ??= isJson(text);
    if (whole)
      return true;
    if (at < line.from || at > line.to) {
      const next = text.indexOf(`
`, at);
      line = { from: text.lastIndexOf(`
`, at - 1) + 1, to: next < 0 ? text.length : next };
    }
    let json = known.get(line.from);
    if (json === undefined) {
      json = isJson(text.slice(line.from, line.to));
      known.set(line.from, json);
    }
    return json;
  };
}
function declaredSpans(text, list) {
  if (list.rules.length === 0 || text === "")
    return { spans: [], compared: 0 };
  const places = text.search(WRITTEN_CHAR_RE) < 0 ? null : charactersWithPlaces(text);
  const folded = foldText(places?.read ?? text);
  const start = (at) => places?.from[folded.start(at)] ?? folded.start(at);
  const end = (at) => places?.to[folded.end(at) - 1] ?? folded.end(at);
  const endsEscape = escapesIn(text);
  const scan = new DeclaredScan(folded, (at) => endsEscape(start(at)));
  const spans = [];
  for (const rule of list.rules) {
    const found = scan.matches(rule.pattern);
    if (found.length === 0)
      continue;
    const freed = rule.except.map((pattern) => scan.matches(pattern));
    const next = freed.map(() => 0);
    for (const match of found) {
      const free = freed.some((spansOf, k) => {
        while (next[k] < spansOf.length && spansOf[next[k]].to < match.to)
          next[k] += 1;
        const around = spansOf[next[k]];
        return around !== undefined && around.from <= match.from;
      });
      if (free)
        continue;
      spans.push({
        from: start(match.from),
        to: end(match.to),
        entry: rule.entry
      });
    }
  }
  spans.sort((a, b) => a.from - b.from || b.to - a.to);
  return { spans, compared: scan.compared };
}
function skip(text, at, step, passes, most = text.length) {
  let place = at;
  for (let k = 0;k < most && place >= 0 && place < text.length; k += 1) {
    if (!passes.test(text[place]))
      break;
    place += step;
  }
  return place;
}
function bareJsonValue(text, span) {
  const from = skip(text, span.from - 1, -1, LITERAL_CHAR_RE, LITERAL_REACH) + 1;
  const to = skip(text, span.to, 1, LITERAL_CHAR_RE, LITERAL_REACH);
  if (!JSON_LITERAL_RE.test(text.slice(from, to)))
    return null;
  const before = skip(text, from - 1, -1, /\s/);
  const isValue = text[before] === "," || text[before] === "[" || text[before] === ":" && text[skip(text, before - 1, -1, /\s/)] === '"';
  const after = text[skip(text, to, 1, /\s/)];
  return isValue && (after === "," || after === "}" || after === "]") ? { from, to } : null;
}
function hideDeclaredWords(text, list, placeholderFor, spans = declaredSpans(text, list).spans) {
  if (spans.length === 0)
    return text;
  let out = "";
  let done = 0;
  for (let k = 0;k < spans.length; k += 1) {
    let { from, to } = spans[k];
    while (k + 1 < spans.length && spans[k + 1].from < to) {
      k += 1;
      to = Math.max(to, spans[k].to);
    }
    if (from < done)
      continue;
    const bare = bareJsonValue(text, { from, to });
    if (bare !== null && bare.from >= done)
      ({ from, to } = bare);
    const placeholder = placeholderFor(text.slice(from, to));
    out += text.slice(done, from) + (bare === null ? placeholder : `"${placeholder}"`);
    done = to;
  }
  return out + text.slice(done);
}
function namesPage(text, span) {
  const before = text.slice(Math.max(0, span.from - PAGE_NAME_REACH), span.from);
  const after = text.slice(span.to, span.to + PAGE_NAME_REACH);
  return LINK_BEFORE_RE.test(before) && LINK_AFTER_RE.test(after) || PATH_AFTER_RE.test(after) || /\.md$/i.test(text.slice(span.from, span.to));
}
function hideDeclaredInText(text, list) {
  const spans = storedSpans(text, list);
  if (spans.length === 0)
    return text;
  let scanned = "";
  let done = 0;
  const areas = [];
  for (const span of spans) {
    if (span.to <= done)
      continue;
    let { from, to } = span;
    while (from > done && !/\s/.test(text[from - 1]))
      from -= 1;
    while (to < text.length && !/\s/.test(text[to]))
      to += 1;
    from = Math.max(from, done);
    const around = redactRawOutput(text.slice(from, to), {
      maxInput: Number.POSITIVE_INFINITY,
      redactTokens: true,
      redactUrlCredentials: true
    });
    scanned += text.slice(done, from) + around;
    areas.push({ from: scanned.length - around.length, to: scanned.length });
    done = to;
  }
  scanned += text.slice(done);
  let area = 0;
  const inAreas = storedSpans(scanned, list).filter((span) => {
    while (area < areas.length && areas[area].to <= span.from)
      area += 1;
    return area < areas.length && areas[area].from < span.to;
  });
  return hideDeclaredWords(scanned, list, () => DECLARED_PLACEHOLDER, inAreas);
}
function keptUnder(key) {
  const words = key.replace(/([a-z0-9])([A-Z])/g, "$1_$2");
  if (ROW_NAME_RE.test(words) || isIdentifierKeyName(key))
    return () => true;
  if (ROW_WORD_RE.test(words))
    return (text) => !/\s/.test(text) || isOnePath(text);
  if (ROW_PROSE_RE.test(words))
    return (text) => !/\s/.test(text) && isReference(text);
  return isReference;
}
function namesSecretNoMore(node, hidden) {
  const byLastWords = (name) => typeof name === "string" && keyHidesValue(name);
  return [undefined, byLastWords].some((declares) => siblingPairDeclaresSecret(node, declares) && !siblingPairDeclaresSecret(hidden, declares));
}
function hideDeclaredInRow(value, list, kept = () => false) {
  if (list.rules.length === 0)
    return value;
  const walk = (node, stays) => {
    if (typeof node === "string") {
      if (stays(node))
        return node;
      const hidden = hideDeclaredInText(node, list);
      return hidden !== node && kept(node, hidden) ? node : hidden;
    }
    if (Array.isArray(node)) {
      const items = node.map((item) => walk(item, stays));
      return items.some((item, k) => item !== node[k]) ? Object.freeze(items) : node;
    }
    if (typeof node !== "object" || node === null || !isPlainContainer(node))
      return node;
    let changed = false;
    const entries = Object.entries(node).map(([key, child]) => {
      const shown = walk(child, keptUnder(key));
      if (shown !== child)
        changed = true;
      return [key, shown];
    });
    if (!changed)
      return node;
    const hidden = Object.fromEntries(entries);
    if (hidden["value"] !== null && namesSecretNoMore(node, hidden)) {
      hidden["value"] = REDACTION_PLACEHOLDER;
    }
    return Object.freeze(hidden);
  };
  return walk(value, isOnePath);
}
var REDACTION_PLACEHOLDER = "***REDACTED***", PLACEHOLDER, PLACEHOLDER_PATTERN, PRIVATE_REGION_PLACEHOLDER = "***PRIVATE***", PRIVATE_PLACEHOLDER_PATTERN, MAX_REDACTOR_INPUT, SCAN_TRUNCATED_SENTINEL = "***SCAN_TRUNCATED***", SCAN_TRUNCATED_MARKER, PRIVATE_OPEN_TAG_RE, PRIVATE_CLOSE_TAG_RE, SECRET_KEYS, KEY_PATTERN, LABEL_PREFIX = "(?:[A-Za-z0-9]+[-_.])*", LABEL_SUFFIX = "[-_](?:access[-_]?)?key", LABEL_PATTERN, QUOTED_VALUE_MAX = 4096, INNER_LABEL, NOT_KEY, GLUED_PREFIX = "(?:[A-Za-z0-9]+[-_.]){0,8}", WHOLE_KEY, GLUED_LABEL, STRING_END = `["'](?:[\\s,;:)\\]}]|(?![\\s\\S]))`, WORD_STRING_END = `["'][,;:)\\]}]*(?:\\s|(?![\\s\\S]))`, GLUED_FLAG, WORD_END, WORD, UNFINISHED_HELD, LABEL_START, LABEL_VALUE, BEARER_CHARS = "A-Za-z0-9._\\-+/=~%", GLUED_TAIL, LABEL_VALUE_ACROSS_LINES, ON_LATER_LINE = `[ \\t]*(?:\\r\\n?|\\n)\\s*`, LABEL_WORD, KEY_CLOSE = `(?:\\\\?["'\`]\\]?|\\])`, LABEL_PAST_LINE, LABEL_PAST_LINE_START, LABELS_PAST_LINE_MAX = 256, LINE_REST = "(?#rest-of-line)", NEXT_LABEL_PAST_LINE_RE, NEXT_LABEL_PAST_LINE_START_RE, BEARER_TOKEN, SECRET_KEY_NAME_FRAGMENTS, SECRET_KEY_NAME_RE, ENV_RE, ENV_SUFFIXED_RE, BEARER_HEADER_DONE, COLON_VALUE_RE, COLON_QUOTED_LINES_RE, COLON_WIDE_RE, REDACTED_BEARER_VALUE_RE, SECRET_FLAG_PATTERN, FLAG_VALUE_RE, COLOUR_CODE = "(?:(?:\\u001b|\\^\\[|\\\\(?:x1b|u001b|u\\{1b\\}|0?33|e))\\[|\\u009b)[0-9;:]*[A-Za-z]", BLOCK_HEAD_TAIL = `[ \\t]*:[ \\t]*(?:[|>](?:[+-]?\\d{0,2}|\\d{1,2}[+-])[ \\t]*)?(?:#[^\\r\\n]*)?\\r?\\n`, YAML_SECRET_BLOCK_RE, YAML_SECRET_LIST_BLOCK_RE, ENTRY_SIGN = `(?:=>|[:=](?!>))`, BARE_ENTRY_VALUE = `[^\\s"',:{}\\[\\]][^\\s,}\\]]*`, MEMBER_KEY_MAX = 256, MEMBER_KEY_START = `(["'])(?<=[{,]\\s*["'])`, NEXT_MEMBER, JSON_MEMBER_RE, JSON_ENTRY_RE, JSON_WIDE_ENTRY_RE, JSON_WIDE_LAST_RE, BEARER_RE, ESCAPED_BODY = `(?:\\\\\\\\(?:\\\\[^\\r\\n]|[^\\\\\\r\\n])|\\\\(?!\\\\|\\2)[^\\r\\n]|[^\\\\\\r\\n])*`, ESCAPED_JSON_ENTRY_RE, JWT_RE, IPV4_OCTET = "(?:25[0-5]|2[0-4]\\d|1\\d\\d|[1-9]?\\d)", IPV4, BASIC_AUTH_URL_RE, HIDDEN_SCHEME_USERINFO_RE, IPV4_PORT_RE, FQDN_PORT_SOURCE_EXTS, FQDN_PORT_RE, INTERNAL_HOST_RE, IPV6_RE, IPV4_BARE_RE, VENDOR_TOKEN_RE, HIGH_ENTROPY_TOKEN_RE, CONTENT_ADDRESS_RE, SIGNAL_ID_RE, BASE64_SECRET_RE, BASE64_RUN_END_RE, BASE64_RUN_START_RE, COOKIE_HEAD_VALUE_RE, COOKIE_IN_RUN_RE, COOKIE_BEFORE_RUN = 16, CREDENTIAL_QUERY_KEYS, CREDENTIAL_QUERY_KEY_SET, TOKEN_USERINFO_SCHEMES, FRONTMATTER_BLOCK_RE, FRONTMATTER_SCALAR_RE, FRONTMATTER_QUOTED_TAIL_RE, FRONTMATTER_ITEM_RE, FRONTMATTER_FLOW_ITEM_RE, BARE_MARK_LINE, COOKIE_WINDOW = 512, COOKIE_PAIR = "[A-Za-z0-9!#$%&*+.^_|~\\[\\]-]{1,256}=(?!>)", COOKIE_PAIR_RE, PRIVATE_COOKIE_NAME, HIDDEN_NAME_RE, PRIVATE_COOKIE_NAME_RE, PLAIN_NAMES, PRIVATE_NAMES_TOO, COOKIE_WORD_RE, LOGIN_NAME_RE, COOKIE_SENTENCE_RE, PLAIN_WORDS_RE, PLAIN_WORDS_MAX = 160, ESCAPED_QUOTE_RE, COOKIE_SIGN_RE, COOKIE_KEY_SIGN_RE, COOKIE_ENTRY_VALUE_RE, COOKIE_LIST_HEAD_RE, COOKIE_VALUE_FIRST_RE, COOKIE_NAME_AFTER_RE, CURL_SWITCHES = "[0-9aBfgGiIjklLMnNOpqRsSvZ#:]{0,16}", COOKIE_FLAG_RE, PROGRAM_WITH_B, OTHER_PROGRAM_RE, OTHER_PROGRAM_WINDOW = 160, COOKIE_FLAG_SIGN_RE, COOKIE_FLAG_ITEM_RE, GLUED_COOKIE_RE, COOKIE_OBJECT_MAX = 4096, OPEN_OBJECTS_MAX = 8, COOKIE_LIST_TOKEN_RE, COOKIE_PART_RE, COOKIE_NAME_REACH = 64, COOKIE_HOLDER_WORDS, COOKIE_FLAG_WORDS, COOKIE_WORD = "cookie", COOKIE_JAR = "jar", COOKIE_OPAQUE_VALUE_RE, GLUED_HEADER_FLAG_RE, COOKIE_ATTRIBUTE, COOKIE_ATTRIBUTE_VALUE_RE, cookieLayoutRe = (pair) => new RegExp("(?<![A-Za-z0-9_-])(?:Set[-_]?)?Cookie2?(?:" + "[*_`]{0,3}[ \\t]{0,8}(?:[:=][ \\t]{0,8}[*_`]{1,3}|(\\|))[ \\t]{0,16}[*_`]{0,3}|" + "[*_`]{1,3}[ \\t]{0,8}[:=][ \\t]{0,16}[*_`]{0,3}|" + "([*_`]{0,3}[ \\t]{0,8}:?[*_`]{0,3}[ \\t]{0,8}(?:[|>][+-]?\\d?)?[ \\t]{0,8}\\r?\\n[ \\t>]{0,64}))" + `(?!${COOKIE_ATTRIBUTE}|${PLACEHOLDER_PATTERN}(?![A-Za-z0-9_-]))(?=${pair})`, "gi"), COOKIE_LAYOUT_RE, PRIVATE_COOKIE_LAYOUT_RE, COOKIE_LINE_LEAD_RE, COOKIE_CELL_LEAD_RE, CELL_END_RE, COOKIE_NEXT_LINE_RE, HIDDEN_COOKIE_LINE_RE, COOKIE_NAME_RE, COOKIE_NAME_MAX_CHARS = 128, COLOUR_CODE_RE, COLOUR_CODES_RE, MARK_RANGES, LINK_SLASH = "(?:\\\\?/|%2F)", LINK_PART_CHARS = "[A-Za-z0-9_*%=+.~-]", LINK_PART, LINK_QUERY_REST = `[^\\s#"'<>]{0,512}`, LAST_SIGN, FIRST_SIGN, LINK_REST_CHARS = "[^\\s\"'<>`)\\]}]", shareLinks = ({
  query,
  lazy
}) => [
  [`share\\.1password\\.(?:com|eu|ca)${LINK_SLASH}s${query}`, ""],
  [`send\\.bitwarden\\.com${query}`, `${LINK_SLASH}?${LINK_PART}${LINK_SLASH}${LINK_PART}`],
  [
    `vault\\.(?:bitwarden\\.(?:com|eu)|bitwarden-gov\\.com)${query}`,
    `${LINK_SLASH}send${LINK_SLASH}${LINK_PART}${LINK_SLASH}${LINK_PART}`
  ],
  [
    `pass\\.proton\\.(?:me${LINK_SLASH}(?:s|secure-link)${LINK_SLASH}${LINK_PART}${lazy}|` + `(?:me${LINK_SLASH}(?:secure-|(?:s|secure-link)%))?${PLACEHOLDER_PATTERN}${LINK_PART_CHARS}{0,256}${lazy})${query}`,
    ""
  ],
  [
    `(?:keepersecurity\\.(?:com|eu|com\\.au|ca|jp)|govcloud\\.keepersecurity\\.us)` + `${LINK_SLASH}vault${LINK_SLASH}share${query}`,
    ""
  ],
  [
    `(?:share\\.)?yopass\\.se${query}`,
    `${LINK_SLASH}(?:[sf]${LINK_SLASH}${LINK_PART}${LINK_SLASH}${LINK_PART}|r${LINK_SLASH}${LINK_PART})`
  ]
], LINK_PART_HIDDEN, LINK_SIGN, shareLinkRegExp = (reach) => new RegExp(`(?:(?<![A-Za-z0-9.-])|(?<=%2F))((?:${shareLinks(reach).map(([address, fragment]) => `${address}(?=${LINK_SIGN}(?:${fragment}${LINK_REST_CHARS}|${LINK_PART_HIDDEN}))`).join("|")})${LINK_SIGN})${LINK_REST_CHARS}+`, "gi"), SHARE_LINK_LAST_RE, SHARE_LINK_FIRST_RE, CODE_DECOR = "(?:<[^<>\\r\\n]{0,200}>|[\"'*_`(\\[]){0,8}", COUNTED_WORDS, SIGN_IN_CODE, LONG_CODE_AHEAD = "(?=[A-Z0-9-]{6}|\\d{3,4} \\d{3})", PHRASE_GAP = "(?:[ -]|[ \\t]?\\r?\\n[ \\t>]{0,8})", ORDINARY_CODE_KINDS, SIGN_IN_PHRASE, PROGRAM_WORDS = "(?:base|block|coverage|editor|length|limit|lines?|owners?|path|quality|review|sample|size|style)", NAMED_PHRASE, PHRASE_SHORT_NAME = "(?:[ \\t]{1,4}[(\\[](?:\\d?[A-Za-z]{2,12}|[A-Za-z]{4}\\d|[A-Za-z]{6,11}\\d{1,3})[)\\]])?", PHRASE_TAIL = "(?:[ \\t]+(?:for|to|from)(?:[ \\t]+[^\\s,:;]{1,60}){1,5}?)?", SIGN_IN_PURPOSE = "(?:complete[ \\t]{1,4}(?:your[ \\t]{1,4})?)?(?:sign[- ]?in|log[- ]?in|verify|authenticate|confirm)", SIGN_IN_CODE_RES, LOGIN_SEGMENTS, LOGIN_CODE_FIELD = "code", LOGIN_FIELDS, REPOSITORY_SEGMENTS, OPAQUE_VALUE_RE, OPAQUE_PIECE_MIN = 12, MIXED_PLACE_RE, MIXED_PLACES_MIN = 4, MAY_END_WITH_LABEL_RE, FLAG_AT_END_RE, RECEIVED_TEXT_REDACTION, QUOTE_OR_HIDDEN_RE, IDENTIFIER_KEY_RE, PATH_ANCHOR_RE, VENDOR_TOKEN_TEST_RE, MAX_REPORTED_IDENTIFIERS = 12, SECRET_FLAG_RE, CURL_PROGRAM_RE, COOKIE_LIST_NAME_RE, LISTED_COOKIE_RE, DECLARED_LIMITS, NO_LIST_ENTRY = 0, NO_DECLARED_LIST, JOINT_CHARS = ".@+'&", PATTERN_CHARS_RE, NO_WORD_START_RE, FIXED_CHAR_RE, IDEOGRAPH_RE, UPPER_LETTER_RE, FOLDS_FURTHER_RE, asLong = (letter, fold) => {
  const folded = fold(letter);
  return folded.length === letter.length ? folded : letter;
}, NO_LETTERS, declaresNothing = (text) => (text ?? "").trim() === "", WORD_CLASS = 1, RUN_CLASS = 2, DIGIT_CLASS = 4, IDEOGRAPH_CLASS = 8, ASCII_CLASSES, DECLARED_PLACEHOLDER_PATTERN = "\\(redacted(?:-\\d+)?\\)", SCAN_TRUNCATED_PATTERN, PAYLOAD_REFERENCE_PATTERN = "(?:\\[payload: )?o(?:sb|2b)-payload://[a-f0-9]{64}(?: chars=\\d+\\])?", WORDLESS_RE, WHITE_SPACE_RE, EMPHASIS = "*_~`", EMPHASIS_REACH = 3, RUNS_KEPT, COLOUR_END_RE, COLOUR_CODE_REACH = 24, ESCAPE_LETTERS = "nrtbfv", WRITTEN_CHAR_RE, CLUSTER_RE, FIRST_COMPOSING = 768, JSON_LITERAL_RE, LITERAL_REACH = 40, LITERAL_CHAR_RE, DECLARED_PLACEHOLDER = "(redacted)", PAGE_NAME_REACH = 300, LINK_BEFORE_RE, LINK_AFTER_RE, PATH_AFTER_RE, storedSpans = (text, list) => declaredSpans(text, list).spans.filter((span) => !namesPage(text, span)), ROW_NAME_RE, ROW_WORD_RE, isOnePath = (text) => isPathLikeValue(text) && (!/\s/.test(text) || /\.[A-Za-z0-9]{1,8}$/.test(text)), RECORD_DIGEST_RE, isReference = (text) => isOnePath(text) || RECORD_DIGEST_RE.test(text), ROW_PROSE_RE;
var init_redactor = __esm(() => {
  PLACEHOLDER = REDACTION_PLACEHOLDER;
  PLACEHOLDER_PATTERN = PLACEHOLDER.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  PRIVATE_PLACEHOLDER_PATTERN = PRIVATE_REGION_PLACEHOLDER.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  MAX_REDACTOR_INPUT = 1024 * 1024;
  SCAN_TRUNCATED_MARKER = `

${SCAN_TRUNCATED_SENTINEL} [redactor scan window exceeded (> 1 MiB); the unscanned tail was dropped. ` + `This payload was only partially scanned — treat it as unverified and inspect the raw source before sharing.]
`;
  PRIVATE_OPEN_TAG_RE = /<private\b[^<>]*(?:>|(?=<)|$)/gi;
  PRIVATE_CLOSE_TAG_RE = /<\/private>/gi;
  SECRET_KEYS = [
    "api_key",
    "token",
    "access_token",
    "refresh_token",
    "bearer",
    "secret",
    "client_secret",
    "authorization",
    "private_key",
    "password",
    "passwd",
    "pwd",
    "credential",
    "credentials",
    "session_token"
  ];
  KEY_PATTERN = SECRET_KEYS.map((k) => k.replace(/[-_]/g, "[-_]?")).join("|");
  LABEL_PATTERN = `${LABEL_PREFIX}(?:${KEY_PATTERN})(?:${LABEL_SUFFIX})?`;
  INNER_LABEL = `(?<![A-Za-z0-9])(?:${KEY_PATTERN})(?:${LABEL_SUFFIX})?["']?\\s*[:=]|` + `(?<![A-Za-z0-9._-])-{1,2}(?:[A-Za-z0-9]+[-_.]){0,8}(?:${KEY_PATTERN})`;
  NOT_KEY = `(?!${INNER_LABEL})`;
  WHOLE_KEY = `(?:${KEY_PATTERN})(?:${LABEL_SUFFIX})?(?![A-Za-z0-9])`;
  GLUED_LABEL = `(?:[^A-Za-z0-9\\s._-]${GLUED_PREFIX}|[._-])${WHOLE_KEY}`;
  GLUED_FLAG = `[^A-Za-z0-9\\s._-](?:-{1,2}${GLUED_PREFIX}(?:${KEY_PATTERN})(?:${LABEL_SUFFIX})?|Bearer)[ \\t]`;
  WORD_END = `(?=${WORD_STRING_END}|\\s|(?![\\s\\S]))`;
  WORD = `(?=[^\\s]*?(?:${GLUED_LABEL}["']?[ \\t]*[:=]|${GLUED_FLAG}))[^\\r\\n]+|` + `[^\\s]+?${WORD_END}`;
  UNFINISHED_HELD = `["']${PLACEHOLDER_PATTERN}(?=\\r|\\n|(?![\\s\\S]))`;
  LABEL_START = `${GLUED_PREFIX}(?:${KEY_PATTERN})(?:${LABEL_SUFFIX})?["']?[ \\t]*[:=]|` + `-{1,2}${GLUED_PREFIX}(?:${KEY_PATTERN})(?:${LABEL_SUFFIX})?(?![A-Za-z0-9])`;
  LABEL_VALUE = `(?=${LABEL_START})[^\\r\\n]+`;
  GLUED_TAIL = `(?:(?!${GLUED_PREFIX}${WHOLE_KEY})(?:(?!${GLUED_LABEL})(?!${STRING_END})[^\\s]){0,${QUOTED_VALUE_MAX}})?`;
  LABEL_VALUE_ACROSS_LINES = `(?:${openAcrossLines('"', "backslash")}|${openAcrossLines("'", "backslash")}|` + `${openAcrossLines("'", "none")})`;
  LABEL_WORD = `(?<![A-Za-z0-9])(?:${KEY_PATTERN})(?:${LABEL_SUFFIX})?`;
  LABEL_PAST_LINE = `(?:${LABEL_WORD}` + `(?:(?:${KEY_CLOSE}?[ \\t]*(?:=>|[:=])[ \\t]*|[ \\t]+)${LABEL_VALUE_ACROSS_LINES}|` + `${KEY_CLOSE}(?:[ \\t]*(?:=>|[:=])${ON_LATER_LINE}|${ON_LATER_LINE}(?:=>|[:=])\\s*)` + `(?:${LABEL_VALUE_ACROSS_LINES})?|` + `(?:[ \\t]*=>?${ON_LATER_LINE}|${ON_LATER_LINE}=>?\\s*)(?:${LABEL_VALUE_ACROSS_LINES})?)|` + `(?<![A-Za-z0-9])Bearer${ON_LATER_LINE}(?:${LABEL_VALUE_ACROSS_LINES})?)`;
  LABEL_PAST_LINE_START = `(?<![A-Za-z0-9._-])(?:\\\\?["'\`])?-{0,2}(?:[A-Za-z0-9]+[-_.]){0,8}${LABEL_PAST_LINE}`;
  NEXT_LABEL_PAST_LINE_RE = new RegExp(`(${LABEL_PAST_LINE})|[\\r\\n]`, "gi");
  NEXT_LABEL_PAST_LINE_START_RE = new RegExp(`(${LABEL_PAST_LINE_START})|[\\r\\n]`, "gi");
  BEARER_TOKEN = `[${BEARER_CHARS}]+?(?=${GLUED_LABEL}["']?[ \\t]*[:=]|[^${BEARER_CHARS}]|(?![\\s\\S]))`;
  SECRET_KEY_NAME_FRAGMENTS = ["key"];
  SECRET_KEY_NAME_RE = new RegExp(`(?:${KEY_PATTERN}|${SECRET_KEY_NAME_FRAGMENTS.join("|")})`, "i");
  ENV_RE = readingRegExp(`(?<![A-Za-z0-9])(${KEY_PATTERN})(\\s*=>?\\s*)(${wordValue("none", false)})`, "gi");
  ENV_SUFFIXED_RE = envSuffixedRe("");
  BEARER_HEADER_DONE = `Bearer\\s+${PLACEHOLDER_PATTERN}`;
  COLON_VALUE_RE = readingRegExp(`(?<!")\\b(${KEY_PATTERN})([ \\t]*:[ \\t]*)` + `(${UNFINISHED_HELD}|${keyFreeQuoted('"', "backslash")}|${keyFreeQuoted("'", "doubled")}|` + `${quotedOnOneLine('"', "backslash")}${LINE_REST}|${quotedOnOneLine("'", "doubled")}${LINE_REST}|` + `${quotedAcrossLines('"', "backslash")}|${quotedAcrossLines("'", "doubled")}|` + `"[^"]*"${LINE_REST}|'[^']*'${LINE_REST}|${BEARER_HEADER_DONE}|(?=[^\\r\\n])${LINE_REST})`, "gi");
  COLON_QUOTED_LINES_RE = new RegExp(`(?<![A-Za-z0-9])((?:${KEY_PATTERN})(?:${LABEL_SUFFIX})?)([ \\t]*[:=][ \\t]*)` + `(${UNFINISHED_HELD}|${keyFreeQuoted('"', "backslash")}|${keyFreeQuoted("'", "doubled")})`, "gi");
  COLON_WIDE_RE = readingRegExp(`(?<![A-Za-z0-9])((?:${KEY_PATTERN})(?:${LABEL_SUFFIX})?)([ \\t]*:[ \\t]*)` + `(${UNFINISHED_HELD}|${keyFreeQuoted('"', "backslash")}|${keyFreeQuoted("'", "doubled")}|` + `${quotedOnOneLine('"', "backslash")}${LINE_REST}|${quotedOnOneLine("'", "doubled")}${LINE_REST}|` + `${quotedAcrossLines('"', "backslash")}|${quotedAcrossLines("'", "doubled")}|` + `${BEARER_HEADER_DONE}|(?=[^\\r\\n])${LINE_REST})`, "gi");
  REDACTED_BEARER_VALUE_RE = new RegExp(`^Bearer\\s+${PLACEHOLDER_PATTERN}$`, "i");
  SECRET_FLAG_PATTERN = `-{1,2}(?!no[-_])${LABEL_PATTERN}`;
  FLAG_VALUE_RE = readingRegExp(`(?<![A-Za-z0-9._-])(${SECRET_FLAG_PATTERN})([ \\t]+)` + `((?:=[ \\t]*)?(?:${wordValue("none", true)}))`, "gi");
  YAML_SECRET_BLOCK_RE = new RegExp(`^((?:${COLOUR_CODE})*)([ \\t]*)(${LABEL_PATTERN})${BLOCK_HEAD_TAIL}` + "(?:(?:[ \\t]*\\r?\\n)*\\2[ \\t]+[^\\r\\n]*\\r?\\n?)+", "gim");
  YAML_SECRET_LIST_BLOCK_RE = new RegExp(`^((?:${COLOUR_CODE})*)([ \\t]*)-([ \\t]+)(${LABEL_PATTERN})${BLOCK_HEAD_TAIL}` + "(?:(?:[ \\t]*\\r?\\n)*\\2[ \\t]\\3[ \\t]+[^\\r\\n]*\\r?\\n?)+", "gim");
  NEXT_MEMBER = `(?=\\s*(?:,\\s*(?:"[^"\\\\\\r\\n]{0,${MEMBER_KEY_MAX}}"|'[^'\\\\\\r\\n]{0,${MEMBER_KEY_MAX}}')\\s*(?::|=>)|` + `\\}(?:[ \\t]*[}\\]])*[ \\t]*(?:,[ \\t]*)?(?:\\r|\\n|(?![\\s\\S]))))`;
  JSON_MEMBER_RE = new RegExp(`(${MEMBER_KEY_START}${LABEL_PATTERN}\\2\\s*(?::|=>)\\s*)` + `(${entryValue('"')}|${entryValue("'")})`, "gi");
  JSON_ENTRY_RE = readingRegExp(`("(?:${KEY_PATTERN})"\\]?\\s*${ENTRY_SIGN}\\s*)(${UNFINISHED_HELD}|${keyFreeQuoted('"', "backslash")}|${quotedAcrossLines('"', "backslash")}|${unfinishedQuoted('"', "backslash")}|${BARE_ENTRY_VALUE})`, "gi");
  JSON_WIDE_ENTRY_RE = readingRegExp(`((["'\`])${LABEL_PATTERN}\\2\\]?\\s*${ENTRY_SIGN}\\s*)` + `(${UNFINISHED_HELD}|${keyFreeQuoted('"', "backslash")}|${keyFreeQuoted("'", "backslash")}|` + `${quotedAcrossLines('"', "backslash")}|${quotedAcrossLines("'", "backslash")}|` + `${unfinishedQuoted('"', "backslash")}|${unfinishedQuoted("'", "backslash")}|` + `${BARE_ENTRY_VALUE})`, "gi");
  JSON_WIDE_LAST_RE = readingRegExp(`((["'\`])${LABEL_PATTERN}\\2\\]?\\s*${ENTRY_SIGN}\\s*)` + `(${UNFINISHED_HELD}|${quotedOnOneLine('"', "backslash")}|${quotedOnOneLine("'", "backslash")}|` + `${quotedAcrossLines('"', "backslash")}|${quotedAcrossLines("'", "backslash")}|` + `${unfinishedQuoted('"', "backslash")}|${unfinishedQuoted("'", "backslash")})`, "gi");
  BEARER_RE = new RegExp(`\\b(Bearer\\s+)(${LABEL_VALUE}|=\\s*${PLACEHOLDER_PATTERN}|[${BEARER_CHARS}]+)`, "gi");
  ESCAPED_JSON_ENTRY_RE = new RegExp(`(\\\\(["'])${LABEL_PATTERN}\\\\\\2\\s*:\\s*)` + `(\\\\\\2${ESCAPED_BODY}\\\\\\2(?=\\s*(?:[,}\\]]|\\\\[nrt]|(?![\\s\\S])))|\\\\\\2[^\\r\\n]*|[^\\s,}\\]\\\\]+)`, "gi");
  JWT_RE = /\b(?:eyJ|eyA|ewo|ew0|ewk)[A-Za-z0-9_-]{9,65533}(?:\.[A-Za-z0-9_-]{4,65536}){2}(?![A-Za-z0-9_-])/g;
  IPV4 = `${IPV4_OCTET}(?:\\.${IPV4_OCTET}){3}`;
  BASIC_AUTH_URL_RE = /\b([a-zA-Z][a-zA-Z0-9+.-]{0,31}:\/\/)([^\s/:@]{0,256}):(?!\d{1,5}\/)([^\s@]{1,4096})@/g;
  HIDDEN_SCHEME_USERINFO_RE = new RegExp(`(${PLACEHOLDER_PATTERN}://)(?:(?:(?!${STRING_END})[^\\s/:@]|["'](?=:[^\\s"'[{])){0,256}:(?!\\d{1,5}/)(?:(?!${STRING_END}|${PLACEHOLDER_PATTERN}://)[^\\s@]){1,4096}|` + `(?:(?!${STRING_END})[^\\s/:?#@]){1,4096})@(?:(?:(?!${STRING_END})[^\\s/?#@]){1,4096}@)*`, "g");
  IPV4_PORT_RE = new RegExp(`\\b${IPV4}:\\d{1,5}\\b`, "g");
  FQDN_PORT_SOURCE_EXTS = "js|ts|tsx|jsx|py|json|rs|go|java|rb|php|c|cc|cpp|cxx|h|hpp|css|scss|sass|less|" + "html|htm|xml|yaml|yml|toml|ini|cfg|md|markdown|sh|bash|sql|vue|svelte|gradle|" + "kt|swift|scala|clj|ex|exs|erl|elm|dart|lua|pl|pm|r|jl|tf|lock|map|txt|csv|log";
  FQDN_PORT_RE = new RegExp("\\b(?:[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?\\.)+(?!(" + FQDN_PORT_SOURCE_EXTS + "):\\d)[a-zA-Z]{2,63}:\\d{1,5}\\b", "g");
  INTERNAL_HOST_RE = /\b(?:[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?\.)+(?:internal|intranet|localdomain|local|lan|corp|home)\b/gi;
  IPV6_RE = new RegExp("(?<![\\w:.])(?:" + "(?:[0-9A-Fa-f]{1,4}:){7}[0-9A-Fa-f]{1,4}" + "|" + "(?:[0-9A-Fa-f]{1,4}:){0,6}[0-9A-Fa-f]{1,4}::(?:[0-9A-Fa-f]{1,4}:){0,6}[0-9A-Fa-f]{0,4}" + "|" + "::(?:[0-9A-Fa-f]{1,4}:){0,6}[0-9A-Fa-f]{1,4}" + ")(?![\\w:.])", "g");
  IPV4_BARE_RE = new RegExp(`(?<![\\w.])${IPV4}(?![\\w.])`, "g");
  VENDOR_TOKEN_RE = new RegExp([
    "\\b(?:sk|rk|pk)[-_][A-Za-z0-9._-]{3,200}",
    "\\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{6,255}",
    "\\bgithub_pat_[A-Za-z0-9_]{6,255}",
    "\\bxox[baprs]-[A-Za-z0-9-]{6,200}",
    "\\bAKIA[0-9A-Z]{16}\\b",
    "\\bAIza[0-9A-Za-z._-]{10,100}",
    "\\bgl(?:pat-[A-Za-z0-9_-]{6,300}|" + "(?:oas|dt|rtr?|cbt|jsrt|ptt|ft|imt|agent|wt|soat|ffct|hcat)-[A-Za-z0-9_-]{20,300})" + "(?:\\.[0-9a-z]{2}\\.[0-9a-z]{9})?",
    "\\bdp\\.(?:ct|pt|st|sa|said|scim|audit)\\.(?:[a-z0-9_-]{2,35}\\.)?[A-Za-z0-9]{40,200}",
    "\\b(?:sb_secret|sbp)_[A-Za-z0-9_-]{16,200}",
    "\\bcf(?:k|ut|at)_[A-Za-z0-9_-]{40,200}",
    "\\bcfoat_[A-Za-z0-9._-]{16,200}",
    "(?<!\\d)\\d{5,16}:(?=[A-Za-z0-9_-]{0,63}[a-z])(?=[A-Za-z0-9_-]{0,63}[A-Z])" + "(?=[A-Za-z0-9_-]{0,63}\\d)[A-Za-z0-9_-]{30,64}(?![A-Za-z0-9_-])"
  ].join("|"), "g");
  HIGH_ENTROPY_TOKEN_RE = /\b(?=[A-Za-z0-9_-]{24,200}\b)(?=[A-Za-z0-9_-]{0,199}[A-Za-z])(?=[A-Za-z0-9_-]{0,199}\d)[A-Za-z0-9_-]{24,200}\b/g;
  CONTENT_ADDRESS_RE = /^[0-9a-fA-F]+(?:-[0-9a-fA-F]+)*$/;
  SIGNAL_ID_RE = /^sig-\d{4}-\d{2}-\d{2}-[a-z0-9]+(?:-[a-z0-9]+)*$/;
  BASE64_SECRET_RE = new RegExp("(?<![A-Za-z0-9+/=])" + "(?=[A-Za-z0-9+/=]{32,64}(?![A-Za-z0-9+/=]))" + "(?=[A-Za-z0-9+/=]{0,63}[a-z])" + "(?=[A-Za-z0-9+/=]{0,63}[A-Z])" + "(?=[A-Za-z0-9+/=]{0,63}\\d)" + "(?=[A-Za-z0-9+/=]{0,63}[+/=])" + "[A-Za-z0-9+=][A-Za-z0-9+/=]{30,62}[A-Za-z0-9+=]", "g");
  BASE64_RUN_END_RE = /[A-Za-z0-9+/=]{0,64}$/;
  BASE64_RUN_START_RE = /^[A-Za-z0-9+/=]{0,64}/;
  COOKIE_HEAD_VALUE_RE = /^["']?(?:set[-_]?)?cookie2?["']?(?::|$)/i;
  COOKIE_IN_RUN_RE = /cookie2?[-_]?(?:headers?|string|value|jar)?=/i;
  CREDENTIAL_QUERY_KEYS = Object.freeze([
    "sshkey",
    "token",
    "access_token",
    "password",
    "secret",
    "signature",
    "sig",
    "key",
    "aws_access_key_id",
    "aws_access_key_secret",
    "aws_secret_access_key",
    "aws_access_token",
    "x-amz-signature",
    "x-amz-credential",
    "x-amz-security-token",
    "x-goog-signature",
    "x-goog-credential"
  ]);
  CREDENTIAL_QUERY_KEY_SET = new Set(CREDENTIAL_QUERY_KEYS);
  TOKEN_USERINFO_SCHEMES = new Set([
    "http:",
    "https:",
    "git+http:",
    "git+https:"
  ]);
  FRONTMATTER_BLOCK_RE = /^(---\r?\n)([\s\S]*?)(\r?\n---(?:\r?\n|$))/;
  FRONTMATTER_SCALAR_RE = new RegExp(`^([ \\t]*[^\\s#][^:\\r\\n]*:[ \\t]*)(${PLACEHOLDER_PATTERN}[^\\r\\n]*)$`, "gm");
  FRONTMATTER_QUOTED_TAIL_RE = new RegExp(`^([ \\t]*[^\\s#][^:\\r\\n]*:[ \\t]*)("${PLACEHOLDER_PATTERN}"|'${PLACEHOLDER_PATTERN}')[ \\t]+[^\\s#][^\\r\\n]*$`, "gm");
  FRONTMATTER_ITEM_RE = new RegExp(`^([ \\t]*-[ \\t]+)(${PLACEHOLDER_PATTERN}[^\\r\\n]*)$`, "gm");
  FRONTMATTER_FLOW_ITEM_RE = new RegExp(`([[{,][ \\t]*)(${PLACEHOLDER_PATTERN})(?=[ \\t]*[,\\]}])`, "g");
  BARE_MARK_LINE = new Set(["", PLACEHOLDER, PRIVATE_REGION_PLACEHOLDER]);
  COOKIE_PAIR_RE = new RegExp(`(?:^|;)\\s{0,64}${COOKIE_PAIR}`);
  PRIVATE_COOKIE_NAME = "[A-Za-z0-9!#$%&*+.^_|~\\[\\]-]{0,256}" + `(?:${PRIVATE_PLACEHOLDER_PATTERN}[^\\s;,.:"'\`)\\]}\\\\]|${PLACEHOLDER_PATTERN}[A-Za-z0-9_-])`;
  HIDDEN_NAME_RE = new RegExp(`${PRIVATE_PLACEHOLDER_PATTERN}|${PLACEHOLDER_PATTERN}[A-Za-z0-9_-]`);
  PRIVATE_COOKIE_NAME_RE = new RegExp(`(?:^|;)\\s{0,64}${PRIVATE_COOKIE_NAME}`);
  PLAIN_NAMES = {
    starts: [COOKIE_PAIR_RE],
    next: new RegExp(`;[ \\t]{0,64}${COOKIE_PAIR}`, "y")
  };
  PRIVATE_NAMES_TOO = {
    starts: [COOKIE_PAIR_RE, PRIVATE_COOKIE_NAME_RE],
    next: new RegExp(`;[ \\t]{0,64}(?:${COOKIE_PAIR}|${PRIVATE_COOKIE_NAME})`, "y")
  };
  COOKIE_WORD_RE = /(?:(?<![A-Za-z0-9])|(?<=\\[nrt]))(?:Set[-_]?)?Cookie(?:2|(s))?(?![A-Za-z0-9_-])/gi;
  LOGIN_NAME_RE = /^[^=]{0,256}(?:sess|auth|tok|key|csrf|login|user|pass|id=)/i;
  COOKIE_SENTENCE_RE = /^[^\s=;]{1,256}=(?:[A-Za-z]?[a-z]{1,7}|\d{1,3}) [a-z][^=;"'\\\r\n]*(?:["'\\\r\n]|$)/;
  PLAIN_WORDS_RE = /^(?:\d{1,6}(?:[.,/]\d{1,4})?|[A-Z]?[a-z]{1,15})(?: (?:\d{1,6}|[A-Z]?[a-z]{1,15})){1,8}$/;
  ESCAPED_QUOTE_RE = /(\\{0,15})(["'`])/y;
  COOKIE_SIGN_RE = /[ \t]{0,64}(=>|[:=])(?:\\?[ \t]){0,64}/y;
  COOKIE_KEY_SIGN_RE = /\]?\s{0,256}(=>|[:=,])\s{0,256}/y;
  COOKIE_ENTRY_VALUE_RE = /\\{0,15}["']value\\{0,15}["']\s{0,256}:\s{0,256}/y;
  COOKIE_LIST_HEAD_RE = /(?:\\{0,15}["'`]\]?)?\s{0,64}(?:=>|[:=])\s{0,256}\[/y;
  COOKIE_VALUE_FIRST_RE = /(\\{0,15}["'])value\1\s{0,256}:\s{0,256}\1/g;
  COOKIE_NAME_AFTER_RE = /(\\{0,15}["'])\s{0,256},\s{0,256}\1(?:name|key)\1\s{0,256}:\s{0,256}\1(?:Set-)?Cookie2?\1/iy;
  COOKIE_FLAG_RE = new RegExp(`(\\bcurl(?![A-Za-z0-9]))|(\\r\\n?|\\n)|(?<![A-Za-z0-9_-])(?:(--cookie)(?![A-Za-z0-9_-])|-${CURL_SWITCHES}b)`, "g");
  PROGRAM_WITH_B = "(?:(?:docker|podman)\\s{1,8}(?:run|build|create|exec|compose)|" + "git\\s{1,8}(?:checkout|switch|clone|worktree|branch)|tar)";
  OTHER_PROGRAM_RE = new RegExp("(?:[|;&]\\s{1,8}(?!\\S{0,32}curl)[a-z][\\w.-]{0,32}|" + `(?<![^\\s|;&]|(?:^|\\s)(?:-\\S{0,32}|\\S{0,32}curl(?:[-_.][\\w.]{1,16})?)\\s{1,8})${PROGRAM_WITH_B}` + "(?:\\s{1,8}(?!\\S{0,64}curl)[^\\s|;&\"'`]{1,64}){0,6})\\s{1,8}$");
  COOKIE_FLAG_SIGN_RE = /\\{0,15}["'`]\s{0,256},\s{0,256}|=|(?:[ \t]|[\\^`]\r?\n){1,64}/y;
  COOKIE_FLAG_ITEM_RE = new RegExp(`^(?:--cookie|-${CURL_SWITCHES}b(${COOKIE_PAIR})?)`);
  GLUED_COOKIE_RE = new RegExp(COOKIE_PAIR, "y");
  COOKIE_LIST_TOKEN_RE = /\\{0,15}["'`]|\bvalue(?=\s{0,64}:)|[[\]{}]/g;
  COOKIE_PART_RE = /cookie/gi;
  COOKIE_HOLDER_WORDS = new Set([
    "header",
    "headers",
    "string",
    "value",
    "jar"
  ]);
  COOKIE_FLAG_WORDS = new Set([
    "allow",
    "delete",
    "enable",
    "has",
    "is",
    "no",
    "remove",
    "show"
  ]);
  COOKIE_OPAQUE_VALUE_RE = /(["']?)([A-Za-z0-9._~%+/=-]{16,4096})(?=\1(?:[\s,;)}]|$))/y;
  GLUED_HEADER_FLAG_RE = new RegExp(`(?:^|\\s|["'])-${CURL_SWITCHES}H$`);
  COOKIE_ATTRIBUTE = "(?:(?:samesite|max-?age|path|domain|expires|secure|httponly|partitioned|priority|enabled)=|name=value\\b)" + "[^;|\"'`\\r\\n]{0,256}(?:[|\"'`\\r\\n]|$)";
  COOKIE_ATTRIBUTE_VALUE_RE = new RegExp(`["'\`]?\\s{0,8}[:=]\\s{0,8}["'\`]?${COOKIE_ATTRIBUTE}`, "iy");
  COOKIE_LAYOUT_RE = cookieLayoutRe(COOKIE_PAIR);
  PRIVATE_COOKIE_LAYOUT_RE = cookieLayoutRe(PRIVATE_COOKIE_NAME);
  COOKIE_LINE_LEAD_RE = /(?:^|[\r\n])[ \t>*_`-]{0,64}$/;
  COOKIE_CELL_LEAD_RE = /(?:^|[\r\n|])[ \t>*_`-]{0,64}(?:(?:request|response|session|http|auth|headers?)[ .]{1,3})?$/i;
  CELL_END_RE = /[|\r\n]/g;
  COOKIE_NEXT_LINE_RE = new RegExp(`\\r?\\n([ \\t]{1,64})(?=${COOKIE_PAIR}|${PRIVATE_COOKIE_NAME})`, "y");
  HIDDEN_COOKIE_LINE_RE = new RegExp(`(?<![A-Za-z0-9_-])(?:Set[-_]?)?Cookie2?["']?[ \\t]{0,8}:[ \\t]{0,8}["']?` + `${PLACEHOLDER_PATTERN}["']?(?=\\r?\\n[ \\t])`, "gi");
  COOKIE_NAME_RE = /^(?:[A-Za-z0-9]+[-_.])*(?:Set[-_]?)?Cookie2?$/i;
  COLOUR_CODE_RE = new RegExp(COLOUR_CODE, "i");
  COLOUR_CODES_RE = new RegExp(COLOUR_CODE, "gi");
  MARK_RANGES = [
    [57344, 63743],
    [983040, 1048573],
    [1048576, 1114109]
  ];
  LINK_PART = `${LINK_PART_CHARS}{4,256}`;
  LAST_SIGN = { query: `${LINK_SLASH}?(?:\\?${LINK_QUERY_REST})?`, lazy: "" };
  FIRST_SIGN = {
    query: `${LINK_SLASH}?(?:(?:\\?|%3F|%(?=${PLACEHOLDER_PATTERN}))${LINK_QUERY_REST}?)??`,
    lazy: "?"
  };
  LINK_PART_HIDDEN = `(?:(?!#)${LINK_REST_CHARS}){0,256}?${PLACEHOLDER_PATTERN}`;
  LINK_SIGN = `(?:#|%23|%(?=${PLACEHOLDER_PATTERN}))`;
  SHARE_LINK_LAST_RE = shareLinkRegExp(LAST_SIGN);
  SHARE_LINK_FIRST_RE = shareLinkRegExp(FIRST_SIGN);
  COUNTED_WORDS = "(?:lines?|loc|bits?|bytes?|[kmg]b|chars?|characters?|words?|tokens?|files?|tests?|items?|rows?|times?|" + "errors?|warnings?|users?|commits?|functions?|ms|s|secs?|seconds?|mins?|minutes?|hours?|days?|px|percent)";
  SIGN_IN_CODE = `(?:[A-Z]-)?(?:\\d{3,4}[ -]\\d{3,4}|\\d{6,8}|\\d{4,5}(?!\\d|[ \\t]{0,4}%|[ \\t]{1,4}${COUNTED_WORDS}\\b)|` + "[A-Z0-9]{4}-[A-Z0-9]{4}|(?=[A-Z0-9]{0,9}\\d)(?=[A-Z0-9]{0,9}[A-Z])[A-Z0-9]{6,10})(?![A-Za-z0-9]|[-.]\\d)";
  ORDINARY_CODE_KINDS = "(?:discount|promo|promotion|promotional|coupon|voucher|gift|referral|invite|invitation|order|booking|tracking|error|exit|" + "status|country|area|postal|zip|product|project|source|qr|bar)";
  SIGN_IN_PHRASE = "(?:(?:verification|confirmation|sign[- ]?in|log[- ]?in|security|authentication|two-factor|2fa|mfa|" + `one[- ]time|single[- ]use|password[- ]reset)${PHRASE_GAP}(?:pass)?code|` + `one[- ]time${PHRASE_GAP}(?:password|passcode|pin)|otp|passcode|your code)`;
  NAMED_PHRASE = `(?:${SIGN_IN_PHRASE}|your(?:[ \\t]{1,4}(?!${ORDINARY_CODE_KINDS}\\b)[^\\s.,:;]{1,40}){1,3}?[ \\t]{1,4}code)`;
  SIGN_IN_CODE_RES = [
    `(\\b${SIGN_IN_PHRASE}${PHRASE_SHORT_NAME}${PHRASE_TAIL}${CODE_DECOR}[ \\t]{0,8}(?:is[ \\t]{0,2}:?|[:=-])${CODE_DECOR}\\s{0,8}${CODE_DECOR})(${SIGN_IN_CODE})`,
    `(\\b${NAMED_PHRASE}${PHRASE_SHORT_NAME}${PHRASE_TAIL}${CODE_DECOR}[ \\t]{0,8}(?:is[ \\t]{0,2}:?|[:=|-])${CODE_DECOR}\\s{0,8}${CODE_DECOR})${LONG_CODE_AHEAD}(${SIGN_IN_CODE})`,
    `(\\b${SIGN_IN_PHRASE}\\b[^\\r\\n]{0,120}(?:\\r?\\n[ \\t>|]{0,16}){1,4}` + `(?:(?:please[ \\t]{1,4})?(?:enter|use|type|copy)\\b[^\\r\\n]{0,120}(?:\\r?\\n[ \\t>|]{0,16}){1,4})?` + `${CODE_DECOR}[ \\t]{0,8})(?=[A-Z0-9-]{5}|\\d{3,4} \\d)(${SIGN_IN_CODE})` + `(?=${CODE_DECOR}[ \\t|.]{0,16}(?:[\\r\\n]|$))`,
    `(\\b${SIGN_IN_PHRASE}${PHRASE_SHORT_NAME}[ \\t]{1,8}${CODE_DECOR})${LONG_CODE_AHEAD}(${SIGN_IN_CODE})`,
    `(?<![A-Za-z0-9.,#/-])()(${SIGN_IN_CODE})(?=${CODE_DECOR}[ \\t]{1,8}(?:is|as)[ \\t]{1,8}your[ \\t]{1,8}` + `(?:(?!${ORDINARY_CODE_KINDS}\\b)[^\\s.,:;]{1,40}[ \\t]{1,8}){0,3}?(?:code|otp|passcode|pin|one[- ]time[ -]password)\\b` + `(?![ \\t]{1,4}${PROGRAM_WORDS}\\b))`,
    `(\\b(?:enter|use|type)[ \\t]{1,8}(?:the[ \\t]{1,8})?(?:code[ \\t]{1,8}${CODE_DECOR}|${CODE_DECOR}${LONG_CODE_AHEAD}))(${SIGN_IN_CODE})` + `(?=${CODE_DECOR}[ \\t]{1,8}(?:to|for)[ \\t]{1,8}${SIGN_IN_PURPOSE})`,
    `(\\b(?:enter|use|type)[ \\t]{1,8}(?:this|the|the following)[ \\t]{1,8}code[ \\t]{1,8}(?:to|for)[ \\t]{1,8}` + `${SIGN_IN_PURPOSE}\\b[^\\r\\n:]{0,80}:${CODE_DECOR}\\s{0,8}${CODE_DECOR})(${SIGN_IN_CODE})`
  ].map((source) => new RegExp(source, "gi"));
  LOGIN_SEGMENTS = new Set([
    "magic-link",
    "magiclink",
    "magic",
    "login",
    "log-in",
    "signin",
    "sign-in",
    "reset",
    "reset-password",
    "password-reset",
    "change-password",
    "forgot-password",
    "new-password",
    "set-password",
    "verify",
    "verify-account",
    "verify-email",
    "email-verification",
    "confirm",
    "confirm-account",
    "confirm-email",
    "confirmation",
    "invite",
    "invites",
    "invitation",
    "magic-login",
    "otp",
    "shared-invite",
    "activate",
    "activate-account",
    "activation"
  ]);
  LOGIN_FIELDS = new Set([
    LOGIN_CODE_FIELD,
    "token",
    "otp",
    "ticket",
    "key"
  ]);
  REPOSITORY_SEGMENTS = new Set([
    "archive",
    "assets",
    "blame",
    "blob",
    "commit",
    "commits",
    "compare",
    "pull",
    "raw",
    "releases",
    "src",
    "static",
    "tree"
  ]);
  OPAQUE_VALUE_RE = /^[A-Za-z0-9._~%=:+-]{16,}$/;
  MIXED_PLACE_RE = /(?<=[a-z])[A-Z]|(?<=[A-Za-z])\d|(?<=\d)[A-Za-z]/g;
  MAY_END_WITH_LABEL_RE = new RegExp(`["']|(?:${KEY_PATTERN})(?:${LABEL_SUFFIX})?["']?\\s*(?:=>|[:=])[ \\t]*$|\\bbearer$`, "i");
  FLAG_AT_END_RE = new RegExp(`^-{1,2}[A-Za-z0-9._-]*(?:${KEY_PATTERN})(?:${LABEL_SUFFIX})?$`, "i");
  RECEIVED_TEXT_REDACTION = Object.freeze({
    redactVendorTokens: true,
    redactUrlCredentials: true,
    maxInput: Number.POSITIVE_INFINITY
  });
  QUOTE_OR_HIDDEN_RE = new RegExp(`(:[ \\t]*)"(${PLACEHOLDER_PATTERN}")|\\\\.|["\\r\\n]`, "g");
  IDENTIFIER_KEY_RE = /(^|[_-])(id|ids|uuid|uuids|guid|path|paths|slug|slugs|filename|filenames|basename)$/i;
  PATH_ANCHOR_RE = /^(?:[/\\]|~[/\\]|\.{1,2}[/\\]|[A-Za-z]:[/\\])/;
  VENDOR_TOKEN_TEST_RE = new RegExp(VENDOR_TOKEN_RE.source);
  SECRET_FLAG_RE = new RegExp(`^${SECRET_FLAG_PATTERN}$`, "i");
  CURL_PROGRAM_RE = /(?:^|[\\/])curl(?![A-Za-z0-9])[^\\/\s]{0,64}$/i;
  COOKIE_LIST_NAME_RE = /^(?:[A-Za-z0-9][A-Za-z0-9_.-]{0,255})?cookie(?:s|[-_]?jar)$/i;
  LISTED_COOKIE_RE = /=(?=[^\s;]{0,64}\d)[^\s;]{8}/;
  DECLARED_LIMITS = Object.freeze({
    patterns: 50,
    exceptions: 16,
    patternLength: 100,
    words: 4,
    listLength: 2000,
    fixed: 3,
    fixedIdeographs: 2
  });
  NO_DECLARED_LIST = Object.freeze({
    rules: Object.freeze([]),
    findings: Object.freeze([])
  });
  PATTERN_CHARS_RE = /^[\p{L}\p{M}\p{N}_\-.@+'&#* ]+$/u;
  NO_WORD_START_RE = /^\*?(?:[_-]|$)/;
  FIXED_CHAR_RE = /[\p{L}\p{N}]/gu;
  IDEOGRAPH_RE = /\p{Ideographic}/u;
  UPPER_LETTER_RE = /\p{Changes_When_Lowercased}/gu;
  FOLDS_FURTHER_RE = /\p{Changes_When_Casefolded}/gu;
  NO_LETTERS = Object.freeze({
    lead: false,
    head: "",
    tail: null,
    trail: false
  });
  ASCII_CLASSES = Object.freeze(Array.from({ length: 128 }, (_, code) => classOf(String.fromCharCode(code))));
  SCAN_TRUNCATED_PATTERN = [SCAN_TRUNCATED_MARKER.trim(), SCAN_TRUNCATED_SENTINEL].map((note) => note.replace(/[\\^$.*+?()[\]{}|]/g, "\\$&")).join("|");
  WORDLESS_RE = new RegExp(`${PLACEHOLDER_PATTERN}|${PRIVATE_PLACEHOLDER_PATTERN}|${DECLARED_PLACEHOLDER_PATTERN}|` + `${PAYLOAD_REFERENCE_PATTERN}|` + `${SCAN_TRUNCATED_PATTERN}|data:[^\\s,"']{0,200};base64,[a-z0-9+/=]*`, "gi");
  WHITE_SPACE_RE = /(?:\s|\\[nrt])+/gu;
  RUNS_KEPT = DECLARED_LIMITS.words * EMPHASIS_REACH;
  COLOUR_END_RE = /(?:\x1b|\\u001b|\\x1b)\[[0-9;]{0,16}m$/i;
  WRITTEN_CHAR_RE = /%(?:[0-2][0-9a-f]|3[a-f]|40|[57][b-f]|60)|%[cd][0-9a-f]%[89ab][0-9a-f]|%e[0-9a-f](?:%[89ab][0-9a-f]){2}|%f[0-4](?:%[89ab][0-9a-f]){3}|\\(?:\\|u[0-9a-f]{4})/gi;
  CLUSTER_RE = /(?<=\\)[nrtbfv]|[\p{L}\p{N}]\p{M}*|\p{M}+|[^\p{L}\p{N}\p{M}]/gu;
  JSON_LITERAL_RE = /^(?:-?\d+(?:\.\d+)?(?:e[+-]?\d+)?|true|false|null)$/i;
  LITERAL_CHAR_RE = /[\w.+-]/;
  LINK_BEFORE_RE = /\[\[[^[\]\n|]*$/;
  LINK_AFTER_RE = /^[^[\]\n]*\]\]/;
  PATH_AFTER_RE = /^[^\s"'`()<>[\]|]*\.md(?![\p{L}\p{N}_])/iu;
  ROW_NAME_RE = /(?:^|[_-])(?:key|keys|hash|hashes|digest|sha256|ref|refs|agent|agents|skill|skills|tool|tools|project|page|pages|file|files|target|targets|source|sources|link|links|at|date|cursor)$/i;
  ROW_WORD_RE = /(?:^|[_-])(?:schema|kind|type|status|state|event|action|scope|role|channel|model)$/i;
  RECORD_DIGEST_RE = /^[^\s:]+:[0-9a-f]{64}$/;
  ROW_PROSE_RE = /(?:^|[_-])(?:(?:text|content|note|message|prompt|signal|title|description|reason|principle)s?|body|summar(?:y|ies)|quer(?:y|ies))$/i;
});

// src/core/brain/ledger-shards.ts
function jsonlLedgerGrammar(stem) {
  return Object.freeze({
    base: literalBase(stem),
    extensions: Object.freeze([JSONL_LEDGER_EXT])
  });
}
function literalBase(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
function resolveAppendShardId() {
  try {
    return resolveDeviceId();
  } catch {
    return "";
  }
}
var SYNC_CONFLICT_SHARD_PREFIX = "sync-conflict", SYNC_CONFLICT_MARKER, CLAIMS_STEM = "claims", CLAIMS_GRAMMAR, RECEIPT_STEM = "decision-change", RECEIPT_GRAMMAR, DECISIONS_GRAMMAR, NAME_RE_CACHE;
var init_ledger_shards = __esm(() => {
  init_config();
  init_paths();
  init_path_constants();
  SYNC_CONFLICT_MARKER = `.${SYNC_CONFLICT_SHARD_PREFIX}-`;
  CLAIMS_GRAMMAR = jsonlLedgerGrammar(CLAIMS_STEM);
  RECEIPT_GRAMMAR = jsonlLedgerGrammar(RECEIPT_STEM);
  DECISIONS_GRAMMAR = Object.freeze({
    base: "\\d{4}-\\d{2}",
    extensions: Object.freeze([JSONL_LEDGER_EXT])
  });
  NAME_RE_CACHE = new Map;
});

// src/core/path-safety.ts
import { lstatSync as lstatSync5, realpathSync as realpathSync5, statSync as statSync9 } from "node:fs";
import {
  basename as basename4,
  dirname as dirname8,
  isAbsolute as isAbsolute7,
  join as join10,
  posix as pathPosix,
  relative as relative4,
  resolve as resolve9,
  sep as sep4,
  win32 as pathWin32
} from "node:path";
function ensureInsideVault(target, vault) {
  const resolvedTarget = resolve9(target);
  const resolvedVault = resolve9(vault);
  if (!isLexicallyInsideHost(resolvedTarget, resolvedVault)) {
    throw new VaultEscapeError(`path escapes vault: ${target}`);
  }
  if (!realpathInsideVault(resolvedTarget, resolvedVault)) {
    throw new VaultEscapeError(`path escapes vault via symlink: ${target}`);
  }
  return resolvedTarget;
}
function realpathInsideVault(target, vault) {
  const resolvedVault = resolve9(vault);
  const look = lookAtDirectory(resolvedVault);
  if (look === "absent")
    return true;
  if (look !== "present")
    throw unexaminablePath(resolvedVault, resolvedVault, look.failed);
  const realVault = realpathOrUnexaminable(resolvedVault, resolvedVault);
  const ancestor = deepestExistingAncestor(resolve9(target), resolvedVault);
  const realAncestor = realpathOrUnexaminable(ancestor, resolvedVault);
  return isLexicallyInsideHost(realAncestor, realVault);
}
function decidesLayout(dir, vault) {
  const brain = join10(vault, BRAIN_ROOT_REL);
  return dir === brain || !isLexicallyInsideHost(dir, vault) || dir === vault;
}
function realpathOrUnexaminable(path, vault) {
  try {
    return safeRealpath(path);
  } catch (err) {
    if (!isUnexaminableLook(err))
      throw err;
    if (!decidesLayout(path, vault) && !lstatSync5(path).isSymbolicLink()) {
      return join10(realpathOrUnexaminable(dirname8(path), vault), basename4(path));
    }
    throw unexaminablePath(vault, path, err);
  }
}
function pathIsInside(target, root) {
  return pathIsInsideOn(hostPlatform(), target, root);
}
function pathIsInsideOn(platform, target, root) {
  const pathImpl = platform === "win32" ? pathWin32 : pathPosix;
  return isLexicallyInside(platform, pathImpl.resolve(target), pathImpl.resolve(root));
}
function isLexicallyInside(platform, target, root) {
  const fold = platform === "win32";
  const sepChar = fold ? pathWin32.sep : pathPosix.sep;
  const t = fold ? target.toLowerCase() : target;
  const r = fold ? root.toLowerCase() : root;
  return t === r || t.startsWith(r + sepChar);
}
function hostPlatform() {
  return process.platform === "win32" ? "win32" : "posix";
}
function isLexicallyInsideHost(target, root) {
  return isLexicallyInside(hostPlatform(), target, root);
}
function deepestExistingAncestor(target, vault) {
  let cur = target;
  for (;; ) {
    try {
      lstatSync5(cur);
      return cur;
    } catch (err) {
      const code = err.code;
      if (code !== "ENOENT" && code !== "ENOTDIR") {
        if (!isUnexaminableLook(err))
          throw err;
        if (decidesLayout(dirname8(cur), vault))
          throw unexaminablePath(vault, cur, err);
      }
    }
    const parent = dirname8(cur);
    if (parent === cur)
      return cur;
    cur = parent;
  }
}
function safeRealpath(p) {
  try {
    return realpathSync5(p);
  } catch (err) {
    if (err?.code === "ENOENT")
      return p;
    throw err;
  }
}
function realpathOfDeepestExisting(target) {
  let head = target;
  const missing = [];
  let links = 0;
  for (;; ) {
    try {
      const real = realpathSync5(head);
      if (missing.length > 0)
        assertNotAFile(real);
      return join10(real, ...missing.toReversed());
    } catch (err) {
      if (err?.code !== "ENOENT")
        throw err;
    }
    if (lstatSync5(head, { throwIfNoEntry: false })?.isSymbolicLink() === true) {
      if (links >= LINK_CHAIN_LIMIT2)
        throw raisedErrno("ELOOP", "too many symbolic links", target);
      links += 1;
      const next = linkTargetOf(head);
      if (next === null)
        throw raisedErrno("EACCES", "a link that cannot be read", target);
      head = next;
      continue;
    }
    const parent = dirname8(head);
    if (parent === head)
      return target;
    missing.push(basename4(head));
    head = parent;
  }
}
function raisedErrno(code, what, path) {
  const err = new Error(`${code}: ${what}, '${path}'`);
  err.code = code;
  err.path = path;
  return err;
}
function assertNotAFile(path) {
  const stat = statSync9(path, { throwIfNoEntry: false });
  if (stat === undefined || stat.isDirectory())
    return;
  throw raisedErrno("ENOTDIR", "not a directory", path);
}
function toPosix(p) {
  return sep4 === "/" ? p : p.split(sep4).join("/");
}
function posixRel(p) {
  return sep4 === "/" ? p : p.replaceAll("\\", "/");
}
function vaultRelative(target, vault) {
  const rel = relative4(resolve9(vault), resolve9(target));
  return rel.split(/[\\/]/).filter((p) => p.length > 0).join(pathPosix.sep);
}
function corePlaceOf(vault, path) {
  const named = pathIsInside(path, vault) ? vaultRelative(path, vault) : null;
  if (named !== null && inCoreFolder(named))
    return named;
  const full = resolve9(path);
  const realVault = realpathOfDeepestExisting(resolve9(vault));
  const entry = join10(realpathOfDeepestExisting(dirname8(full)), basename4(full));
  const coreAt = (place) => {
    const rel = relativeInside(place, realVault, process.platform);
    return rel !== null && inCoreFolder(rel) ? named ?? toPosix(rel) : null;
  };
  const held = coreAt(entry);
  if (held !== null)
    return held;
  const isLink = lstatSync5(entry, { throwIfNoEntry: false })?.isSymbolicLink() === true;
  return isLink ? coreAt(realpathOfDeepestExisting(entry)) : null;
}
function assertOutsideCore(vault, path) {
  let place;
  try {
    place = corePlaceOf(vault, path);
  } catch (err) {
    const code = err.code ?? "unknown error";
    if (code === "ENOTDIR")
      return;
    const named = pathIsInside(path, vault) ? vaultRelative(path, vault) : path;
    throw new CoreFolderError(`${named} cannot be resolved on disk (${code})`, {
      cause: err
    });
  }
  if (place !== null) {
    throw new CoreFolderError(`${place} lies in a version control or key folder: no file is changed there`);
  }
}
var VAULT_ESCAPE_CODE = "ESCAPE", VaultEscapeError, LINK_CHAIN_LIMIT2 = 40, CoreFolderError;
var init_path_safety = __esm(() => {
  init_fs();
  VaultEscapeError = class VaultEscapeError extends Error {
    code = VAULT_ESCAPE_CODE;
    constructor(message) {
      super(message);
      this.name = "VaultEscapeError";
    }
  };
  CoreFolderError = class CoreFolderError extends Error {
    constructor(message, options) {
      super(message, options);
      this.name = "CoreFolderError";
    }
  };
});

// src/core/integrity/content-hash.ts
var init_content_hash = () => {};

// src/core/integrity/degradation.ts
function requireNonBlank(field, value) {
  if (value.trim().length === 0) {
    throw new DegradationNoticeError(field, "must be a non-blank string");
  }
  return value;
}
function degradationNotice(input) {
  const site = requireNonBlank("site", input.site);
  const detail = requireNonBlank("detail", input.detail);
  const path = input.path === undefined ? undefined : requireNonBlank("path", input.path);
  return Object.freeze({
    code: input.code,
    site,
    ...path !== undefined ? { path } : {},
    detail
  });
}
function emitDegradationNotice(sink, input) {
  const notice = degradationNotice(input);
  sink.push(notice);
  return notice;
}
function formatDegradationNotice(notice) {
  const site = collapse(notice.site);
  const detail = collapse(notice.detail);
  const where = notice.path === undefined ? "" : `${PATH_OPEN}${collapse(notice.path)}${PATH_CLOSE}`;
  return `${notice.code} at ${site}${where}: ${detail}`;
}
function collapse(value) {
  return value.replace(WHITESPACE_RUN_RE, " ").trim();
}
var DEGRADATION_CODE, DegradationNoticeError, WHITESPACE_RUN_RE, PATH_OPEN = " (", PATH_CLOSE = ")";
var init_degradation = __esm(() => {
  DEGRADATION_CODE = Object.freeze({
    frontmatterLineDropped: "frontmatter-line-dropped",
    frontmatterUnreadable: "frontmatter-unreadable",
    vaultWalkEntrySkipped: "vault-walk-entry-skipped",
    sessionLinkAbstained: "session-link-abstained",
    lineageObservationDropped: "lineage-observation-dropped",
    lineageChainBroken: "lineage-chain-broken",
    vaultMarkerAbsent: "vault-marker-absent",
    vaultMarkerMismatch: "vault-marker-mismatch",
    vaultFrozen: "vault-frozen",
    logChainBroken: "log-chain-broken"
  });
  DegradationNoticeError = class DegradationNoticeError extends Error {
    field;
    constructor(field, message) {
      super(`degradation notice: ${field}: ${message}`);
      this.name = "DegradationNoticeError";
      this.field = field;
    }
  };
  WHITESPACE_RUN_RE = /\s+/g;
});

// src/core/integrity/digest.ts
import { createHash as createHash3 } from "node:crypto";
function sha256Hex(input) {
  return createHash3(DIGEST_ALGORITHM).update(input).digest("hex");
}
function canonicalJson(value) {
  if (Array.isArray(value)) {
    return `[${value.map((item) => canonicalJson(item)).join(",")}]`;
  }
  if (value !== null && typeof value === "object") {
    const entries = Object.entries(value).filter(([, child]) => child !== undefined).toSorted(([a], [b]) => a < b ? -1 : a > b ? 1 : 0).map(([key, child]) => `${JSON.stringify(key)}:${canonicalJson(child)}`);
    return `{${entries.join(",")}}`;
  }
  return JSON.stringify(value) ?? "null";
}
var DIGEST_ALGORITHM = "sha256", FILE_DIGEST_CHUNK_BYTES;
var init_digest = __esm(() => {
  FILE_DIGEST_CHUNK_BYTES = 1024 * 1024;
});

// src/core/integrity/stamp.ts
function tokenOf(tokens, field) {
  const value = tokens[field];
  return value === undefined ? null : value;
}
function compareStamps(expected, actual) {
  const fields = [...new Set([...Object.keys(expected), ...Object.keys(actual)])].toSorted();
  const mismatches = [];
  for (const field of fields) {
    const before = tokenOf(expected, field);
    const now = tokenOf(actual, field);
    if (before === now)
      continue;
    mismatches.push(Object.freeze({ field, expected: before, actual: now }));
  }
  return Object.freeze(mismatches);
}
function formatStampMismatch(mismatch) {
  const field = collapse2(mismatch.field);
  return `${field}: expected ${renderToken(mismatch.expected)}, actual ${renderToken(mismatch.actual)}`;
}
function renderToken(value) {
  return value === null ? UNRECORDED_MARKER : JSON.stringify(collapse2(value));
}
function collapse2(value) {
  return value.replace(WHITESPACE_RUN_RE2, " ").trim();
}
var GATE_MODE, GATE_MODES, STAMP_VERDICT, UNRECORDED_MARKER = "<unrecorded>", WHITESPACE_RUN_RE2;
var init_stamp = __esm(() => {
  GATE_MODE = Object.freeze({
    off: "off",
    warn: "warn",
    fail: "fail"
  });
  GATE_MODES = Object.freeze([
    GATE_MODE.off,
    GATE_MODE.warn,
    GATE_MODE.fail
  ]);
  STAMP_VERDICT = Object.freeze({
    pass: "pass",
    warn: "warn",
    fail: "fail"
  });
  WHITESPACE_RUN_RE2 = /\s+/g;
});

// src/core/integrity/swept-read.ts
var SWEEP_ORIGIN, ABSENT_ERRNO;
var init_swept_read = __esm(() => {
  init_degradation();
  SWEEP_ORIGIN = Object.freeze({
    root: "root",
    discovered: "discovered"
  });
  ABSENT_ERRNO = new Set(["ENOENT"]);
});

// src/core/integrity/index.ts
var init_integrity = __esm(() => {
  init_content_hash();
  init_degradation();
  init_digest();
  init_stamp();
  init_swept_read();
});

// src/core/store-engine/ids.ts
function isValidDeviceId2(value) {
  return DEVICE_ID_RE2.test(value) && !value.startsWith("sync-conflict");
}
function isWindowsReservedDeviceId2(value) {
  return WINDOWS_RESERVED_DEVICE_NAME_RE2.test(value);
}
function isUsableLocalDeviceId3(value, platform) {
  return isValidDeviceId2(value) && !(platform === "win32" && isWindowsReservedDeviceId2(value));
}
function isUlid(value) {
  return typeof value === "string" && ULID_RE.test(value);
}
var DEVICE_ID_RE2, WINDOWS_RESERVED_DEVICE_NAME_RE2, ULID_RE;
var init_ids = __esm(() => {
  DEVICE_ID_RE2 = /^[a-z0-9][a-z0-9-]{0,31}$/;
  WINDOWS_RESERVED_DEVICE_NAME_RE2 = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/;
  ULID_RE = /^[0-7][0-9A-HJKMNP-TV-Z]{25}$/;
});

// src/core/store-engine/layout.ts
import { createHash as createHash4 } from "node:crypto";
import { join as join11, posix as posix7 } from "node:path";
function isKnownStoreFormat(format) {
  return format === undefined || format === STORE_FORMAT_VERSION;
}
function isShardFileName(name) {
  return SHARD_FILE_RE.test(name) && !name.includes(".sync-conflict");
}
function isReadableDeviceDir(name, platform = process.platform) {
  return isValidDeviceId2(name) && !(platform === "win32" && isWindowsReservedDeviceId2(name));
}
function isPartition(value) {
  return STORE_PARTITIONS.includes(value);
}
function partitionDir(root, partition) {
  return join11(root, partition);
}
function streamRefProblem(ref) {
  if (typeof ref !== "object" || ref === null)
    return "is not an object";
  const { stream, ledger } = ref;
  if (typeof stream !== "string")
    return "needs a stream";
  if (!STORE_STREAMS.includes(stream)) {
    return `names ${JSON.stringify(stream)}, which is not a stream of the store`;
  }
  if (stream === LEDGER_STREAM && typeof ledger !== "string") {
    return `needs a ledger name with the ${LEDGER_STREAM} stream`;
  }
  if (stream !== LEDGER_STREAM && ledger !== undefined) {
    return `takes no ledger name with the ${stream} stream`;
  }
  return null;
}
function streamSegments(ref) {
  if (ref.stream === LEDGER_STREAM) {
    if (ref.ledger === undefined || !LEDGER_NAME_RE.test(ref.ledger)) {
      throw new Error(`the ${LEDGER_STREAM} stream needs a ledger name matching ${LEDGER_NAME_RE}`);
    }
    return [ref.stream, ref.ledger];
  }
  if (ref.ledger !== undefined)
    throw new Error(`stream ${ref.stream} takes no ledger name`);
  return [ref.stream];
}
function shardRelPath(ref, device, month) {
  if (!isValidDeviceId2(device))
    throw new Error(`"${device}" is not a valid device id`);
  if (!SHARD_MONTH_RE.test(month))
    throw new Error(`"${month}" is not a YYYY-MM month`);
  return posix7.join(...streamSegments(ref), device, `${month}.${STORE_SHARD_EXT}`);
}
function blobPath(partitionRoot, sha) {
  if (!SHA256_RE.test(sha))
    throw new Error(`"${sha}" is not a sha256 hex digest`);
  return join11(partitionRoot, STORE_BLOBS_DIR, sha.slice(0, 2), sha);
}
function deviceStateDirOf(storesStateDir, storeId) {
  if (!isUlid(storeId))
    throw new Error(`store id "${storeId}" is not a ULID`);
  return join11(storesStateDir, storeId);
}
function rootKey(resolvedRoot) {
  return createHash4("sha256").update(resolvedRoot).digest("hex");
}
function heldMarkerPath(storesStateDir, resolvedRoot, partition) {
  return join11(storesStateDir, HELD_LEDGER_DIR, `${rootKey(resolvedRoot).slice(0, 32)}.${partition}`);
}
function quarantineLedgerPath(storesStateDir, resolvedRoot) {
  return join11(storesStateDir, SHARD_QUARANTINE_DIR, `${rootKey(resolvedRoot).slice(0, 32)}.json`);
}
function prefixMemoryPath(storesStateDir, storeId, resolvedRoot) {
  return join11(deviceStateDirOf(storesStateDir, storeId), `${PREFIX_MEMORY_FILE}-${rootKey(resolvedRoot).slice(0, 16)}.json`);
}
var STORE_FORMAT_VERSION = 1, STORE_FORMAT_FILE = "FORMAT.md", STORE_IDENTITY_FILE = "store.json", STORE_PARTITIONS, STORE_STREAMS, LEDGER_STREAM = "ledgers", STORE_BLOBS_DIR = "blobs", STORE_SHARD_EXT = "jsonl", ENVELOPE_FIELDS, BLOB_REF_KEY = "$blob", BLOB_REF_BYTES_KEY = "bytes", COMPACTED_KIND = "compacted", STORE_RECORD_KINDS, STORE_LINE_CAP_BYTES, STORE_BODY_MAX_DEPTH = 64, STORE_BLOB_MAX_BYTES, GC_HINT_EVERY = 32768, STORE_RELOCATED_FILE = "relocated.json", STORE_LOCKS_DIR = "locks", STORE_CLOCK_DIR = "clock", SEEN_SHARDS_FILE = "seen-shards.json", AUTHORITY_FIELD = "authority", DEVICE_RETIRE_KIND = "device-retire", STORE_TMP_DIR = "tmp", BLOB_TEMP_PREFIX = ".tmp-", LEDGER_NAME_RE, SHARD_MONTH_RE, SHARD_FILE_RE, SHA256_RE, HELD_LEDGER_DIR = "held-partitions", SHARD_QUARANTINE_DIR = "shard-quarantine", PREFIX_MEMORY_FILE = "verified-prefixes";
var init_layout = __esm(() => {
  init_ids();
  STORE_PARTITIONS = Object.freeze(["shared", "private"]);
  STORE_STREAMS = Object.freeze([
    "events",
    "log",
    "ledgers",
    "topics",
    "settings",
    "digests",
    "dream-work",
    "dream-replay",
    "board",
    "pulse"
  ]);
  ENVELOPE_FIELDS = Object.freeze([
    "v",
    "id",
    "hlc",
    "device",
    "agent",
    "kind",
    "scope",
    "topic",
    "sum",
    "body"
  ]);
  STORE_RECORD_KINDS = Object.freeze([COMPACTED_KIND]);
  STORE_LINE_CAP_BYTES = 16 * 1024;
  STORE_BLOB_MAX_BYTES = 64 * 1024 * 1024;
  LEDGER_NAME_RE = /^[a-z0-9][a-z0-9-]{0,63}$/;
  SHARD_MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;
  SHARD_FILE_RE = new RegExp(`^\\d{4}-(0[1-9]|1[0-2])(\\.[a-z0-9][a-z0-9-]{0,39})?\\.${STORE_SHARD_EXT}$`);
  SHA256_RE = /^[0-9a-f]{64}$/;
});

// src/core/store-engine/atomic.ts
import { randomBytes as randomBytes3 } from "node:crypto";
import { closeSync as closeSync5, fsyncSync as fsyncSync2, openSync as openSync5, renameSync as renameSync2, unlinkSync as unlinkSync3, writeSync as writeSync2 } from "node:fs";
import { basename as basename5, dirname as dirname9, join as join12 } from "node:path";
function sleepSyncMs(ms) {
  try {
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
    return;
  } catch {}
  const until = performance.now() + ms;
  while (performance.now() < until) {}
}
function renameOver(from, to) {
  if (process.platform !== "win32") {
    renameSync2(from, to);
    return;
  }
  const deadline = performance.now() + RENAME_RETRY_BUDGET_MS;
  for (;; ) {
    try {
      renameSync2(from, to);
      return;
    } catch (err) {
      const code = err.code;
      if (code === undefined || !RENAME_RETRY_CODES.has(code) || performance.now() >= deadline) {
        throw err;
      }
      sleepSyncMs(10);
    }
  }
}
function publishText(target, text) {
  publishTextMode(target, text, 384);
}
function publishTextMode(target, text, mode) {
  const dir = dirname9(target);
  ensureFolderForOwner(dir);
  const temp = join12(dir, `.${basename5(target)}.0.${Date.now()}.${randomBytes3(6).toString("hex")}.tmp`);
  let fd = null;
  let renamed = false;
  try {
    fd = openSync5(temp, "wx", mode);
    giveNewFile(fd, temp, dir);
    const bytes = Buffer.from(text, "utf8");
    let written = 0;
    while (written < bytes.byteLength) {
      written += writeSync2(fd, bytes, written, bytes.byteLength - written);
    }
    fsyncSync2(fd);
    closeSync5(fd);
    fd = null;
    renameOver(temp, target);
    renamed = true;
  } finally {
    if (fd !== null)
      closeSync5(fd);
    if (!renamed) {
      try {
        unlinkSync3(temp);
      } catch {}
    }
  }
}
var RENAME_RETRY_CODES, RENAME_RETRY_BUDGET_MS = 2000;
var init_atomic = __esm(() => {
  init_fs();
  RENAME_RETRY_CODES = new Set(["EPERM", "EBUSY", "EACCES"]);
});

// src/core/store-engine/safe-fs.ts
import {
  closeSync as closeSync6,
  constants as constants5,
  fstatSync as fstatSync5,
  lstatSync as lstatSync6,
  openSync as openSync6,
  readlinkSync as readlinkSync3,
  realpathSync as realpathSync6
} from "node:fs";
import { basename as basename6, dirname as dirname10, isAbsolute as isAbsolute8, join as join13, parse as parse2, relative as relative5, resolve as resolve10, sep as sep5 } from "node:path";
function errnoCode(err) {
  return err?.code;
}
function lstatOrNull(path) {
  try {
    return lstatSync6(path);
  } catch (err) {
    if (errnoCode(err) === "ENOENT")
      return null;
    throw err;
  }
}
function hasVaultStoreName(path) {
  const name = basename6(path);
  return process.platform === "win32" || process.platform === "darwin" ? name.toLowerCase() === STORE_VAULT_DIR : name === STORE_VAULT_DIR;
}
function withoutTrailingSeparators(path) {
  return path.length > parse2(path).root.length ? path.replace(TRAILING_SEPARATORS, "") : path;
}
function aliasHops(root) {
  const hops = [];
  let at = root;
  for (let i = 0;i < ALIAS_HOPS_MAX; i++) {
    let target;
    try {
      if (!lstatSync6(at).isSymbolicLink())
        break;
      target = readlinkSync3(at);
    } catch {
      break;
    }
    at = resolve10(dirname10(at), target);
    hops.push(at);
  }
  return hops;
}
function vaultStoreFolders(given, partitionFolders) {
  const root = withoutTrailingSeparators(given);
  if (hasVaultStoreName(root))
    return [root, ...partitionFolders];
  const reserved = aliasHops(root).find(hasVaultStoreName);
  if (reserved !== undefined)
    return [reserved, ...partitionFolders];
  let real;
  try {
    real = realpathSync6(root);
  } catch {
    return [];
  }
  return hasVaultStoreName(real) ? [...partitionFolders] : [];
}
function firstLinkedFolder(folders) {
  return folders.find((folder) => lstatOrNull(folder)?.isSymbolicLink() === true) ?? null;
}
function isRealDirBelowPartition(partitionRoot, dir) {
  const rel = relative5(partitionRoot, dir);
  if (rel === ".." || rel.startsWith(`..${sep5}`) || isAbsolute8(rel))
    return false;
  let current = partitionRoot;
  for (const part of rel === "" ? [] : rel.split(sep5)) {
    current = join13(current, part);
    const stat = lstatOrNull(current);
    if (stat === null || stat.isSymbolicLink() || !stat.isDirectory())
      return false;
  }
  return true;
}
function lstatBigOrNull(path) {
  try {
    return lstatSync6(path, { bigint: true });
  } catch (err) {
    if (errnoCode(err) === "ENOENT")
      return null;
    throw err;
  }
}
function nameIsOpenedFile(path, opened) {
  const now = lstatBigOrNull(path);
  return now !== null && !now.isSymbolicLink() && sameDevIno(now, opened);
}
function openRegularFileForRead(path, partitionRoot) {
  if (!lstatSync6(path).isFile())
    return null;
  let fd;
  try {
    fd = openSync6(path, constants5.O_RDONLY | NO_FOLLOW | NON_BLOCK);
  } catch (err) {
    if (errnoCode(err) === "ELOOP")
      return null;
    throw err;
  }
  let keep = false;
  try {
    const opened = fstatSync5(fd, { bigint: true });
    keep = opened.isFile() && (NO_FOLLOW !== 0 || nameIsOpenedFile(path, opened)) && (partitionRoot === undefined || isRealDirBelowPartition(partitionRoot, dirname10(path)));
  } finally {
    if (!keep)
      closeSync6(fd);
  }
  return keep ? fd : null;
}
var TRAILING_SEPARATORS, ALIAS_HOPS_MAX = 40, VAULT_STORE_LINK_WHY, VAULT_STORE_LINK_REMEDY = "replace the link with a real folder holding the files it leads to, then start again", NO_FOLLOW, NON_BLOCK;
var init_safe_fs = __esm(() => {
  init_fs();
  init_fs();
  TRAILING_SEPARATORS = process.platform === "win32" ? /[\\/]+$/ : /\/+$/;
  VAULT_STORE_LINK_WHY = "is a link (or a junction), and the vault's brain store folder and its partition folders, " + "which the vault's sync fills, are never opened or written through a link: records would " + "go wherever it leads";
  NO_FOLLOW = constants5.O_NOFOLLOW ?? 0;
  NON_BLOCK = constants5.O_NONBLOCK ?? 0;
});

// src/core/store-engine/location.ts
import { posix as posix8, win32 as win327 } from "node:path";
function pathProblem(value, platform) {
  if (typeof value !== "string" || value === "")
    return "is not a nonempty string";
  if (value.includes("\x00"))
    return "holds a NUL character";
  const windows = platform === "win32";
  const components = windows ? value.split(/[\\/]/) : value.split("/");
  if (components.includes(".."))
    return "has a raw .. component";
  if (components.includes("."))
    return "has a . component";
  if (windows) {
    if (/^[A-Za-z]:(?![\\/])/.test(value))
      return "is relative to a drive's working directory";
    const unc = /^[\\/]{2}/.test(value);
    if (unc) {
      if (!/^[\\/]{2}[^\\/]+[\\/]+[^\\/]+/.test(value))
        return "is an incomplete UNC path";
    } else if (!/^[A-Za-z]:[\\/]/.test(value)) {
      return "is not a fully qualified path";
    }
    if (win327.normalize(value) !== value)
      return "is not in normalised native form";
    return null;
  }
  if (!value.startsWith("/"))
    return "is not absolute";
  if (posix8.normalize(value) !== value)
    return "is not in normalised native form";
  return null;
}
function assertPaths(fields) {
  for (const field of fields) {
    const problem = pathProblem(field.value, process.platform);
    if (problem !== null) {
      throw new TypeError(`${field.name} ${problem}; the store needs an absolute normalised path`);
    }
  }
}
var init_location = () => {};

// src/core/store-engine/relocation.ts
import { readFileSync as readFileSync5 } from "node:fs";
import { join as join14 } from "node:path";
function isOffsetMap(value) {
  if (typeof value !== "object" || value === null || Array.isArray(value))
    return false;
  return Object.values(value).every((n) => typeof n === "number" && Number.isSafeInteger(n) && n >= 0);
}
function isMarker(value) {
  if (typeof value !== "object" || value === null || Array.isArray(value))
    return false;
  const v = value;
  return isUlid(v["store_id"]) && pathProblem(v["to"], process.platform) === null && typeof v["device"] === "string" && v["device"] !== "" && typeof v["at"] === "string" && isOffsetMap(v["files"]);
}
function readRelocationMarker(root) {
  const path = join14(root, STORE_RELOCATED_FILE);
  let text;
  try {
    text = readFileSync5(path, "utf8");
  } catch (err) {
    const code = err.code;
    if (code === "ENOENT" || code === "ENOTDIR")
      return { kind: "absent" };
    return { kind: "unreadable", path, why: `cannot be read (${code ?? String(err)})` };
  }
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    return { kind: "unreadable", path, why: "is not valid JSON" };
  }
  if (!isMarker(parsed)) {
    return { kind: "unreadable", path, why: "is not a relocation marker this release can read" };
  }
  return { kind: "valid", marker: parsed };
}
function relocationOf(root, storeId) {
  const read = readRelocationMarker(root);
  if (read.kind === "absent")
    return { kind: "none" };
  if (read.kind === "unreadable")
    return { kind: "unreadable", marker: read.path, why: read.why };
  if (read.marker.store_id !== storeId)
    return { kind: "none" };
  const to = read.marker.to;
  const ids = new Set;
  const held = new Set;
  for (const partition of STORE_PARTITIONS) {
    const id = identityAt(join14(to, partition, STORE_IDENTITY_FILE));
    if (id === null)
      continue;
    ids.add(id);
    if (id === storeId)
      held.add(partition);
  }
  if (ids.size === 1 && ids.has(storeId))
    return { kind: "moved", to, held };
  const found = ids.size === 0 ? "no brain store" : `another brain store (${[...ids].join(", ")})`;
  return { kind: "unavailable", to, found };
}
function followRelocation(root, storeId) {
  const first = relocationOf(root, storeId);
  if (first.kind === "none")
    return first;
  if (first.kind !== "moved")
    return { kind: "refused", root, state: first };
  if (first.to === root)
    return { kind: "none" };
  const onward = relocationOf(first.to, storeId);
  if (onward.kind === "unavailable" || onward.kind === "unreadable") {
    return { kind: "refused", root: first.to, state: onward };
  }
  if (onward.kind === "moved" && onward.to !== first.to) {
    return {
      kind: "refused",
      root,
      state: {
        kind: "unavailable",
        to: first.to,
        found: `a copy of the store whose own relocation marker points on to ${onward.to}`
      }
    };
  }
  return first;
}
function identityAt(path) {
  let text;
  try {
    text = readFileSync5(path, "utf8");
  } catch (err) {
    return err.code === "ENOENT" ? null : "unreadable";
  }
  try {
    const id = JSON.parse(text).store_id;
    return isUlid(id) ? id : "unreadable";
  } catch {
    return "unreadable";
  }
}
function relocationUnavailableReason(root, state) {
  if (state.kind === "unreadable") {
    return `the brain store at ${root} carries a relocation marker that ${state.why} ` + `(${state.marker}), so whether the store moved into the vault cannot be told; nothing is ` + `read or written at ${root} or in the vault until that is settled. If the vault's ` + `store folder holds this store, it moved there: move ${root} aside (it is the recovery ` + `copy). If it does not, remove ${state.marker}`;
  }
  return `the brain store at ${root} moved to ${state.to}, which holds ${state.found} now; ` + `${root} is a recovery copy and is not used, so nothing is read or written until ` + `${state.to} holds the store again (let the sync finish, or restore that folder)`;
}
var init_relocation = __esm(() => {
  init_layout();
  init_ids();
  init_location();
});

// src/core/store-engine/errors.ts
var StoreOpenError, RelocatedStoreUnavailableError, LinkedVaultStoreFolderError, StoreFormatError, NoStoreError, StoreIdentityError, HeldPartitionLostError, PartitionUnavailableError, RecordTooLargeError, LockBusyError, StoreClockDamagedError, StoreUnsafePathError, StoreClosedError;
var init_errors = __esm(() => {
  init_layout();
  init_relocation();
  init_safe_fs();
  StoreOpenError = class StoreOpenError extends Error {
    constructor(message) {
      super(message);
      this.name = "StoreOpenError";
    }
  };
  RelocatedStoreUnavailableError = class RelocatedStoreUnavailableError extends StoreOpenError {
    root;
    constructor(root, state) {
      super(relocationUnavailableReason(root, state));
      this.root = root;
      this.name = "RelocatedStoreUnavailableError";
    }
  };
  LinkedVaultStoreFolderError = class LinkedVaultStoreFolderError extends StoreOpenError {
    path;
    constructor(path) {
      super(`${path} ${VAULT_STORE_LINK_WHY}. To use the store, ${VAULT_STORE_LINK_REMEDY}`);
      this.path = path;
      this.name = "LinkedVaultStoreFolderError";
    }
  };
  StoreFormatError = class StoreFormatError extends StoreOpenError {
    path;
    storeId;
    constructor(path, format, storeId) {
      super(`${path} names store format ${JSON.stringify(format)}, which this release does not know ` + `(it knows format ${STORE_FORMAT_VERSION}), so the store is not opened and nothing was ` + "written to it; update Open Second Brain on this machine");
      this.path = path;
      this.storeId = storeId;
      this.name = "StoreFormatError";
    }
  };
  NoStoreError = class NoStoreError extends StoreOpenError {
    root;
    constructor(root) {
      super(`no brain store at ${root}: no partition holds ${STORE_IDENTITY_FILE}; ` + "run `o2b store init` to create one, or let sync deliver it from a machine that has it");
      this.root = root;
      this.name = "NoStoreError";
    }
  };
  StoreIdentityError = class StoreIdentityError extends StoreOpenError {
    constructor(message) {
      super(message);
      this.name = "StoreIdentityError";
    }
  };
  HeldPartitionLostError = class HeldPartitionLostError extends StoreOpenError {
    root;
    partitions;
    constructor(root, partitions) {
      const leave = partitions.includes("shared") ? "" : `, or run ${partitions.map((p) => `\`o2b store partition leave ${p}\``).join(" and ")} to stop holding ${partitions.length > 1 ? "them" : "it"} on this machine`;
      super(`the ${partitions.join(" and ")} partition${partitions.length > 1 ? "s" : ""} of the ` + `brain store at ${root}, which this machine has held, no longer show${partitions.length > 1 ? "" : "s"} ${STORE_IDENTITY_FILE}; its records cannot be read, so the store is not opened. ` + `Restore ${partitions.map((p) => `${p}/${STORE_IDENTITY_FILE}`).join(" and ")} ` + `from sync or a backup${leave}`);
      this.root = root;
      this.partitions = partitions;
      this.name = "HeldPartitionLostError";
    }
  };
  PartitionUnavailableError = class PartitionUnavailableError extends Error {
    partition;
    constructor(partition, root) {
      super(`this machine does not hold the ${partition} partition of the brain store at ${root}; ` + "the record was not written");
      this.name = "PartitionUnavailableError";
      this.partition = partition;
    }
  };
  RecordTooLargeError = class RecordTooLargeError extends Error {
    constructor(bytes) {
      super(`a store record line is ${bytes} bytes even with its body in a blob, above the ${STORE_LINE_CAP_BYTES}-byte cap; shorten its agent, scope or kind`);
      this.name = "RecordTooLargeError";
    }
  };
  LockBusyError = class LockBusyError extends Error {
    code = "ELOCKED";
    path;
    holder;
    constructor(message, path, holder, cause) {
      super(message, { cause });
      this.name = "LockBusyError";
      this.path = path;
      this.holder = holder;
    }
  };
  StoreClockDamagedError = class StoreClockDamagedError extends Error {
    path;
    constructor(path) {
      super(`the saved clock of this device is damaged (${path} does not read as a clock), so no new ` + "record is stamped: it could order before an earlier one. Run `o2b store clock " + "restore` to set it again from the records on this machine");
      this.name = "StoreClockDamagedError";
      this.path = path;
    }
  };
  StoreUnsafePathError = class StoreUnsafePathError extends Error {
    path;
    constructor(path, why, remedy = "remove it and let the store create the path again") {
      super(`refusing to write through ${path} in the brain store: it ${why}. ` + `Something other than Open Second Brain put it there (a sync peer, a restore, a manual ` + `edit); ${remedy}`);
      this.name = "StoreUnsafePathError";
      this.path = path;
    }
  };
  StoreClosedError = class StoreClosedError extends Error {
    constructor(what) {
      super(`the ${what} is closed; open a new one`);
      this.name = "StoreClosedError";
    }
  };
});

// src/core/store-engine/write-fs.ts
import { closeSync as closeSync7, constants as constants6, fstatSync as fstatSync6, lstatSync as lstatSync7 } from "node:fs";
import { dirname as dirname11, isAbsolute as isAbsolute9, join as join15, relative as relative6, sep as sep6 } from "node:path";
function errnoCode2(err) {
  return err?.code;
}
function lstatOrNull2(path) {
  try {
    return lstatSync7(path);
  } catch (err) {
    if (errnoCode2(err) === "ENOENT")
      return null;
    throw err;
  }
}
function assertRealDirectory(path) {
  const stat = lstatOrNull2(path);
  if (stat === null)
    return;
  if (stat.isSymbolicLink())
    throw new StoreUnsafePathError(path, "is a symbolic link");
  if (!stat.isDirectory())
    throw new StoreUnsafePathError(path, "is not a directory");
}
function assertNoVaultStoreLink(folders) {
  const linked = firstLinkedFolder(folders);
  if (linked !== null) {
    throw new StoreUnsafePathError(linked, VAULT_STORE_LINK_WHY, VAULT_STORE_LINK_REMEDY);
  }
}
function ensureStoreDir(partitionRoot, dir) {
  const rel = relative6(partitionRoot, dir);
  if (rel === ".." || rel.startsWith(`..${sep6}`) || isAbsolute9(rel)) {
    throw new StoreUnsafePathError(dir, "is outside the partition folder");
  }
  const vaultFolders = vaultStoreFolders(dirname11(partitionRoot), [partitionRoot]);
  assertNoVaultStoreLink(vaultFolders);
  ensureFolderForOwner(partitionRoot, STORE_DIR_MODE);
  assertNoVaultStoreLink(vaultFolders);
  let current = partitionRoot;
  for (const part of rel === "" ? [] : rel.split(sep6)) {
    current = join15(current, part);
    assertRealDirectory(current);
    try {
      makeFolderForOwner(current, dirname11(partitionRoot), STORE_DIR_MODE);
    } catch (err) {
      if (errnoCode2(err) !== "EEXIST")
        throw err;
    }
    assertRealDirectory(current);
  }
}
function assertNameIsOpenedFile(path, opened) {
  const now = lstatBigOrNull(path);
  if (now === null)
    throw new StoreUnsafePathError(path, "was removed while it was opened");
  if (now.isSymbolicLink())
    throw new StoreUnsafePathError(path, "is a symbolic link");
  if (!sameDevIno(now, opened)) {
    throw new StoreUnsafePathError(path, "was replaced while it was opened");
  }
}
function openShardForAppend(path, root) {
  const before = lstatOrNull2(path);
  if (before?.isSymbolicLink() === true)
    throw new StoreUnsafePathError(path, "is a symbolic link");
  let fd;
  try {
    fd = openForOwner(path, constants6.O_RDWR | constants6.O_APPEND | constants6.O_CREAT | NO_FOLLOW2, STORE_FILE_MODE, root);
  } catch (err) {
    if (errnoCode2(err) === "ELOOP")
      throw new StoreUnsafePathError(path, "is a symbolic link");
    throw err;
  }
  try {
    const stat = fstatSync6(fd, { bigint: true });
    if (!stat.isFile())
      throw new StoreUnsafePathError(path, "is not a regular file");
    if (stat.nlink > 1n)
      throw new StoreUnsafePathError(path, `has ${stat.nlink} hard links`);
    if (NO_FOLLOW2 === 0)
      assertNameIsOpenedFile(path, stat);
  } catch (err) {
    closeSync7(fd);
    throw err;
  }
  return fd;
}
var STORE_DIR_MODE = 448, STORE_FILE_MODE = 384, NO_FOLLOW2;
var init_write_fs = __esm(() => {
  init_fs();
  init_errors();
  init_safe_fs();
  NO_FOLLOW2 = constants6.O_NOFOLLOW ?? 0;
});

// src/core/store-engine/blob-write.ts
import {
  closeSync as closeSync8,
  fstatSync as fstatSync7,
  fsyncSync as fsyncSync3,
  linkSync as linkSync2,
  openSync as openSync7,
  readFileSync as readFileSync6,
  statSync as statSync10,
  unlinkSync as unlinkSync4,
  writeSync as writeSync3
} from "node:fs";
import { basename as basename7, dirname as dirname12, join as join16 } from "node:path";
function errnoCode3(err) {
  return err?.code;
}
function sameFilesystem(a, b) {
  try {
    return statSync10(a).dev === statSync10(b).dev;
  } catch {
    return false;
  }
}
function writeAll2(fd, bytes) {
  let written = 0;
  while (written < bytes.length)
    written += writeSync3(fd, bytes, written, bytes.length - written);
  fsyncSync3(fd);
}
function createExclusive(path, bytes, folder) {
  const fd = openSync7(path, "wx", STORE_FILE_MODE);
  try {
    if (folder !== undefined)
      giveNewFile(fd, path, folder);
    writeAll2(fd, bytes);
    return fdIdentity(fd);
  } finally {
    closeSync8(fd);
  }
}
function tempPathFor(target, tempDir, processId) {
  const unique = `${processId}.${Date.now()}.${Math.random().toString(16).slice(2)}`;
  const blobDir = dirname12(target);
  if (tempDir !== undefined) {
    try {
      ensureFolderForOwner(tempDir);
      if (sameFilesystem(tempDir, blobDir))
        return join16(tempDir, `${basename7(target)}.${unique}`);
    } catch {}
  }
  return join16(blobDir, `${BLOB_TEMP_PREFIX}${basename7(target)}.${unique}`);
}
function verifies(path, sha, size, attempts, sleepMs) {
  for (let attempt = 0;attempt < attempts; attempt += 1) {
    try {
      const fd = openRegularFileForRead(path);
      if (fd !== null) {
        try {
          if (fstatSync7(fd).size === size && sha256Hex(readFileSync6(fd)) === sha)
            return true;
        } finally {
          closeSync8(fd);
        }
      }
    } catch (err) {
      if (errnoCode3(err) !== "ENOENT")
        throw err;
    }
    if (attempt < attempts - 1)
      sleepSyncMs(sleepMs);
  }
  return false;
}
function settleExisting(path, sha, bytes, tempDir, processId, rename, folder) {
  if (verifies(path, sha, bytes.length, VERIFY_ATTEMPTS, VERIFY_SLEEP_MS))
    return;
  const repair = tempPathFor(path, tempDir, processId);
  try {
    const made = createExclusive(repair, bytes);
    try {
      rename(repair, path);
      giveMovedFile(path, made, folder);
    } catch (err) {
      const code = errnoCode3(err);
      if (code === undefined || !STILL_OPEN_CODES.has(code))
        throw err;
      if (!verifies(path, sha, bytes.length, VERIFY_ATTEMPTS, VERIFY_SLEEP_MS * 10))
        throw err;
    }
  } finally {
    try {
      unlinkSync4(repair);
    } catch {}
  }
  if (!verifies(path, sha, bytes.length, 1, 0)) {
    throw new Error(`blob ${path} does not hold the content its name promises, even after a rewrite`);
  }
}
function createFileOnce(path, bytes, options) {
  const link = options.link ?? linkSync2;
  ensureFolderForOwner(dirname12(path), STORE_DIR_MODE);
  const owner = options.owner ?? dirname12(path);
  const temp = tempPathFor(path, options.tempDir, options.processId);
  try {
    const made = createExclusive(temp, bytes);
    try {
      link(temp, path);
      giveMovedFile(path, made, owner);
      return true;
    } catch (err) {
      const code = errnoCode3(err);
      if (code === "EEXIST")
        return false;
      if (code === undefined || !NO_LINK_CODES.has(code))
        throw err;
    }
  } finally {
    try {
      unlinkSync4(temp);
    } catch {}
  }
  try {
    createExclusive(path, bytes, owner);
    return true;
  } catch (err) {
    if (errnoCode3(err) !== "EEXIST")
      throw err;
    return false;
  }
}
function writeBlob(partitionRoot, text, options) {
  const sha = sha256Hex(text);
  const path = blobPath(partitionRoot, sha);
  const bytes = Buffer.from(text, "utf8");
  ensureStoreDir(partitionRoot, dirname12(path));
  const owner = dirname12(partitionRoot);
  if (createFileOnce(path, bytes, { ...options, owner }))
    return { sha, path, created: true };
  settleExisting(path, sha, bytes, options.tempDir, options.processId, options.rename ?? renameOver, owner);
  return { sha, path, created: false };
}
var NO_LINK_CODES, STILL_OPEN_CODES, VERIFY_ATTEMPTS = 5, VERIFY_SLEEP_MS = 20;
var init_blob_write = __esm(() => {
  init_fs();
  init_integrity();
  init_layout();
  init_atomic();
  init_layout();
  init_safe_fs();
  init_write_fs();
  NO_LINK_CODES = new Set(["EPERM", "ENOTSUP", "EOPNOTSUPP", "ENOSYS", "EXDEV", "EMLINK"]);
  STILL_OPEN_CODES = new Set(["EPERM", "EBUSY"]);
});

// src/core/store-engine/hlc.ts
function formatHlc(clock) {
  return `${clock.physical}.${clock.counter}`;
}
function parseHlc(text) {
  const match = HLC_RE.exec(text);
  if (match === null)
    return null;
  const physical = Number(match[1]);
  const counter = Number(match[2]);
  if (!Number.isSafeInteger(physical) || !Number.isSafeInteger(counter))
    return null;
  return { physical, counter };
}
function unusableStamp(clock) {
  if (clock.physical >= CALENDAR_END_MS) {
    return `the clock stands past year 9999 (${clock.physical} ms), and no shard is named by such a month`;
  }
  return parseHlc(formatHlc(clock)) === null ? `${formatHlc(clock)} is no clock stamp` : null;
}
function compareHlc(a, b) {
  if (a.physical !== b.physical)
    return a.physical < b.physical ? -1 : 1;
  if (a.counter !== b.counter)
    return a.counter < b.counter ? -1 : 1;
  return 0;
}
function maxHlc(a, b) {
  return compareHlc(a, b) >= 0 ? a : b;
}
function sendHlc(local, wallMs) {
  const wall = Math.max(0, Math.floor(wallMs));
  if (wall > local.physical)
    return { physical: wall, counter: 0 };
  if (local.counter >= LARGEST_COUNTER)
    return { physical: local.physical + 1, counter: 0 };
  return { physical: local.physical, counter: local.counter + 1 };
}
function receiveHlc(local, remote, wallMs) {
  const wall = Math.max(0, Math.floor(wallMs));
  const known = receiveRaises(local, remote, wall) ? remote : local;
  if (wall > known.physical)
    return { physical: wall, counter: 0 };
  return known;
}
function receiveRaises(local, remote, wallMs) {
  const wall = Math.max(0, Math.floor(wallMs));
  return remote.physical - wall <= HLC_MAX_DRIFT_MS && compareHlc(remote, local) > 0;
}
var HLC_MAX_DRIFT_MS, HLC_ZERO, HLC_RE, LARGEST_COUNTER = 9999999999, CALENDAR_END_MS;
var init_hlc = __esm(() => {
  HLC_MAX_DRIFT_MS = 24 * 60 * 60 * 1000;
  HLC_ZERO = Object.freeze({ physical: 0, counter: 0 });
  HLC_RE = /^(0|[1-9]\d{0,15})\.(0|[1-9]\d{0,9})$/;
  CALENDAR_END_MS = Date.UTC(1e4, 0, 1);
});

// src/core/store-engine/clock.ts
import { closeSync as closeSync9, fsyncSync as fsyncSync4, openSync as openSync8, readFileSync as readFileSync7, unlinkSync as unlinkSync5, writeFileSync } from "node:fs";
import { basename as basename8, dirname as dirname13, join as join17 } from "node:path";
function clockFilePath(deviceStateDir, device) {
  return join17(deviceStateDir, STORE_CLOCK_DIR, `${device}.json`);
}
function readSavedClock(deviceStateDir, device) {
  const path = clockFilePath(deviceStateDir, device);
  let text;
  try {
    text = readFileSync7(path, "utf8");
  } catch (err) {
    if (err.code === "ENOENT")
      return null;
    throw err;
  }
  const clock = parseClock(text);
  if (clock === null)
    throw new StoreClockDamagedError(path);
  return clock;
}
function parseClock(text) {
  try {
    const parsed = JSON.parse(text);
    const clock = typeof parsed?.hlc === "string" ? parseHlc(parsed.hlc) : null;
    return clock !== null && unusableStamp(clock) === null ? clock : null;
  } catch {
    return null;
  }
}
function replaceClock(path, text, processId) {
  const tmp = join17(dirname13(path), `.${basename8(path)}.${processId}.${Date.now()}.${Math.random().toString(16).slice(2)}.tmp`);
  try {
    const fd = openSync8(tmp, "wx", 384);
    try {
      giveNewFile(fd, tmp, dirname13(dirname13(path)));
      writeFileSync(fd, text);
      fsyncSync4(fd);
    } finally {
      closeSync9(fd);
    }
    renameOver(tmp, path);
  } catch (err) {
    try {
      unlinkSync5(tmp);
    } catch {}
    throw err;
  }
}
function persistClockEntry(path) {
  if (process.platform === "win32")
    return true;
  try {
    const dfd = openSync8(dirname13(path), "r");
    try {
      fsyncSync4(dfd);
    } finally {
      closeSync9(dfd);
    }
    return true;
  } catch (err) {
    if (DIR_FLUSH_UNSUPPORTED.has(err.code ?? ""))
      return false;
    throw err;
  }
}
function reserveStamps(state, lock, deviceStateDir, device, count, wallNow, floor) {
  const out = [];
  if (count <= 0)
    return out;
  const path = clockFilePath(deviceStateDir, device);
  let entry = HLC_ZERO;
  makeFoldersForOwner(deviceStateDir, dirname13(path));
  lock.withLock(path, () => {
    const local = readSavedClock(deviceStateDir, device) ?? HLC_ZERO;
    const wall = wallNow();
    let at = floor === null ? local : receiveHlc(local, floor, wall);
    for (let i = 0;i < count; i += 1) {
      at = sendHlc(at, wall);
      out.push(at);
    }
    const fault = unusableStamp(at);
    if (fault !== null)
      throw new RangeError(`no record can be stamped: ${fault}`);
    replaceClock(path, `${JSON.stringify({ hlc: formatHlc(at) })}
`, lock.processId);
    entry = at;
  });
  const durable = state.durableClocks.get(path);
  if (durable === undefined || compareHlc(entry, durable) > 0) {
    if (persistClockEntry(path))
      state.durableClocks.set(path, entry);
  }
  return out;
}
var DIR_FLUSH_UNSUPPORTED;
var init_clock = __esm(() => {
  init_fs();
  init_layout();
  init_atomic();
  init_errors();
  init_hlc();
  DIR_FLUSH_UNSUPPORTED = new Set(["EINVAL", "ENOTSUP", "EOPNOTSUPP"]);
});

// src/core/store-engine/envelope.ts
function canonicalBodyText(body) {
  return canonicalJson(body);
}
function bodyChecksum(body) {
  return sha256Hex(canonicalBodyText(body));
}
function isPlainObject(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
function bodyTooDeep(body) {
  const stack = [[body, 1]];
  while (stack.length > 0) {
    const [value, depth] = stack.pop();
    if (value === null || typeof value !== "object")
      continue;
    if (depth > STORE_BODY_MAX_DEPTH)
      return true;
    for (const child of Array.isArray(value) ? value : Object.values(value)) {
      if (child !== null && typeof child === "object")
        stack.push([child, depth + 1]);
    }
  }
  return false;
}
function isBlobRef(body) {
  const bytes = body[BLOB_REF_BYTES_KEY];
  return Object.keys(body).length === 2 && typeof body[BLOB_REF_KEY] === "string" && typeof bytes === "number" && Number.isSafeInteger(bytes) && bytes >= 0;
}
function labelProblem(value) {
  if (typeof value !== "string" || value.trim() === "" || value.length > MAX_LABEL_LENGTH) {
    return `must be a non-empty string of at most ${MAX_LABEL_LENGTH} characters`;
  }
  if (/[\r\n]/.test(value))
    return "must be one line";
  return null;
}
function isRecordLabel(value) {
  return labelProblem(value) === null;
}
function verifyEnvelope(value) {
  if (!isPlainObject(value))
    return fail("line is not a JSON object");
  for (const field of ENVELOPE_FIELDS) {
    if (!(field in value))
      return fail(`missing field "${field}"`);
  }
  const v = value["v"];
  if (typeof v !== "number" || !Number.isSafeInteger(v) || v < 1)
    return fail("invalid version");
  if (v !== STORE_FORMAT_VERSION) {
    return { ok: false, reason: `unknown format version ${v}`, unknownVersion: v };
  }
  const { id, hlc, device, agent, kind, scope, topic, sum, body } = value;
  if (!isUlid(id))
    return fail("invalid id");
  if (typeof hlc !== "string" || parseHlc(hlc) === null)
    return fail("invalid hlc");
  if (typeof device !== "string" || !isValidDeviceId2(device))
    return fail("invalid device");
  if (labelProblem(agent) !== null)
    return fail("invalid agent");
  if (typeof kind !== "string" || !RECORD_KIND_RE.test(kind))
    return fail("invalid kind");
  if (scope !== null && labelProblem(scope) !== null)
    return fail("invalid scope");
  if (topic !== null && !isUlid(topic))
    return fail("invalid topic");
  if (typeof sum !== "string" || !SHA256_RE2.test(sum))
    return fail("invalid sum");
  if (!isPlainObject(body))
    return fail("invalid body");
  if (bodyTooDeep(body))
    return fail(BODY_TOO_DEEP_REASON);
  if (isBlobRef(body)) {
    if (body[BLOB_REF_KEY] !== sum)
      return fail("checksum mismatch: blob reference does not match sum");
  } else if (bodyChecksum(body) !== sum) {
    return fail("checksum mismatch");
  }
  return { ok: true, record: value };
}
function compareRecords(a, b) {
  const byClock = compareHlc(parseHlc(a.hlc), parseHlc(b.hlc));
  if (byClock !== 0)
    return byClock;
  if (a.device !== b.device)
    return a.device < b.device ? -1 : 1;
  if (a.id !== b.id)
    return a.id < b.id ? -1 : 1;
  return 0;
}
var EnvelopeError, RECORD_KIND_RE, MAX_LABEL_LENGTH = 200, SHA256_RE2, BODY_TOO_DEEP_REASON, ENVELOPE_RULES_VERSION = 1, fail = (reason) => ({ ok: false, reason });
var init_envelope = __esm(() => {
  init_integrity();
  init_layout();
  init_hlc();
  init_ids();
  EnvelopeError = class EnvelopeError extends Error {
    constructor(message) {
      super(message);
      this.name = "EnvelopeError";
    }
  };
  RECORD_KIND_RE = /^[a-z][a-z0-9-]{0,63}$/;
  SHA256_RE2 = /^[0-9a-f]{64}$/;
  BODY_TOO_DEEP_REASON = `body nests deeper than ${STORE_BODY_MAX_DEPTH} levels`;
});

// src/core/store-engine/record-build.ts
function isPlainObject2(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
function labelProblem2(value) {
  if (isRecordLabel(value))
    return null;
  if (typeof value === "string" && value.trim() !== "" && value.length <= MAX_LABEL_LENGTH2) {
    return "must be one line";
  }
  return `must be a non-empty string of at most ${MAX_LABEL_LENGTH2} characters`;
}
function builtLabel(name, value, nullable) {
  if (value === null || value === undefined) {
    if (nullable)
      return null;
    throw new EnvelopeError(`record ${name} is required`);
  }
  const problem = labelProblem2(value);
  if (problem !== null)
    throw new EnvelopeError(`record ${name} ${problem}`);
  return value;
}
function buildRecord(input, id) {
  if (!isValidDeviceId2(input.device)) {
    throw new EnvelopeError(`record device "${input.device}" is not a valid device id (lowercase letters, digits and hyphens, not "sync-conflict")`);
  }
  if (!RECORD_KIND_RE.test(input.kind)) {
    throw new EnvelopeError(`record kind "${input.kind}" must match ${RECORD_KIND_RE}`);
  }
  const agent = builtLabel("agent", input.agent, false);
  const scope = builtLabel("scope", input.scope, true);
  const topic = input.topic ?? null;
  if (topic !== null && !isUlid(topic)) {
    throw new EnvelopeError(`record topic "${topic}" must be a topic id (ULID) or null`);
  }
  if (!isPlainObject2(input.body))
    throw new EnvelopeError("record body must be a JSON object");
  if (bodyTooDeep(input.body))
    throw new EnvelopeError(`record ${BODY_TOO_DEEP_REASON}`);
  if (BLOB_REF_KEY in input.body) {
    throw new EnvelopeError(`record body must not use the reserved key "${BLOB_REF_KEY}"`);
  }
  const resolvedId = typeof id === "function" ? id() : id;
  if (!isUlid(resolvedId))
    throw new EnvelopeError(`record id "${resolvedId}" must be a ULID`);
  const body = JSON.parse(JSON.stringify(input.body));
  return {
    v: STORE_FORMAT_VERSION,
    id: resolvedId,
    hlc: formatHlc(input.hlc),
    device: input.device,
    agent,
    kind: input.kind,
    scope,
    topic,
    sum: bodyChecksum(body),
    body
  };
}
var MAX_LABEL_LENGTH2 = 200;
var init_record_build = __esm(() => {
  init_layout();
  init_envelope();
  init_hlc();
  init_ids();
});

// src/core/store-engine/identity.ts
import { existsSync as existsSync5, readFileSync as readFileSync8, statSync as statSync11 } from "node:fs";
import { join as join18, resolve as resolve11 } from "node:path";
function readStoreId(dir) {
  let text;
  try {
    text = readFileSync8(join18(dir, STORE_IDENTITY_FILE), "utf8");
  } catch (err) {
    if (err.code === "ENOENT")
      return null;
    throw err;
  }
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new StoreIdentityError(`${join18(dir, STORE_IDENTITY_FILE)} is not valid JSON`);
  }
  const identity = typeof parsed === "object" && parsed !== null ? parsed : {};
  const id = Reflect.get(identity, "store_id");
  const format = Reflect.get(identity, "format");
  if (!isKnownStoreFormat(format)) {
    throw new StoreFormatError(join18(dir, STORE_IDENTITY_FILE), format, isUlid(id) ? id : null);
  }
  if (!isUlid(id)) {
    throw new StoreIdentityError(`${join18(dir, STORE_IDENTITY_FILE)} carries no valid store_id`);
  }
  return id;
}
function heldPartitions(root) {
  const linked = firstLinkedFolder(vaultStoreFolders(root, STORE_PARTITIONS.map((partition) => partitionDir(root, partition))));
  if (linked !== null)
    throw new LinkedVaultStoreFolderError(linked);
  if (statSync11(root, { throwIfNoEntry: false })?.isDirectory() === false) {
    throw new StoreOpenError(`the brain store root ${root} is not a directory; move the file away or point ` + "the store root at a directory");
  }
  const ids = new Map;
  for (const partition of STORE_PARTITIONS) {
    const id = readStoreId(partitionDir(root, partition));
    if (id !== null)
      ids.set(partition, id);
  }
  if (new Set(ids.values()).size > 1) {
    throw new StoreOpenError(`the partitions under ${root} belong to different stores (${[...ids].map(([p, id]) => `${p}: ${id}`).join(", ")}); keep one store per root`);
  }
  const first = ids.values().next();
  return { held: new Set(ids.keys()), storeId: first.done === true ? null : first.value };
}
function recordHeldPartitions(storesStateDir, root, partitions) {
  const resolved = resolve11(root);
  for (const partition of partitions) {
    const marker = heldMarkerPath(storesStateDir, resolved, partition);
    if (existsSync5(marker))
      continue;
    try {
      publishText(marker, `${resolved}
`);
    } catch {}
  }
}
function lostHeldPartitions(storesStateDir, root, held) {
  if (STORE_PARTITIONS.every((p) => held.has(p)))
    return [];
  const resolved = resolve11(root);
  return STORE_PARTITIONS.filter((p) => !held.has(p) && existsSync5(heldMarkerPath(storesStateDir, resolved, p)));
}
var init_identity = __esm(() => {
  init_layout();
  init_errors();
  init_ids();
  init_atomic();
  init_layout();
  init_safe_fs();
});

// src/core/store/format-doc-text.ts
import { readFileSync as readFileSync9 } from "node:fs";
import { fileURLToPath } from "node:url";
function shippedFormatDoc() {
  shipped ??= readFileSync9(fileURLToPath(new URL("FORMAT.md", import.meta.url)), "utf8");
  return shipped;
}
function formatDocVersion(text) {
  const match = VERSION_MARKER_RE.exec(text);
  return match === null ? null : Number(match[1]);
}
var VERSION_MARKER_RE, shipped;
var init_format_doc_text = __esm(() => {
  VERSION_MARKER_RE = /^<!-- open-second-brain-store-format: (\d+) -->/;
});

// src/core/store-engine/format.ts
import { readFileSync as readFileSync10 } from "node:fs";
import { join as join19 } from "node:path";
function refreshFormatDoc(dir) {
  const text = shippedFormatDoc();
  const target = join19(dir, STORE_FORMAT_FILE);
  let existing = null;
  try {
    existing = readFileSync10(target, "utf8");
  } catch {
    existing = null;
  }
  if (existing === text)
    return;
  if (existing !== null) {
    const onDisk = formatDocVersion(existing);
    const ours = formatDocVersion(text);
    if (onDisk !== null && ours !== null && onDisk >= ours)
      return;
  }
  publishTextMode(target, text, FORMAT_DOC_MODE);
}
var FORMAT_DOC_MODE = 420;
var init_format = __esm(() => {
  init_layout();
  init_format_doc_text();
  init_atomic();
});

// src/core/store-engine/prefix-format.ts
function isBlockList(raw, size) {
  if (!Array.isArray(raw) || raw.length !== Math.ceil(size / VERIFIED_PREFIXES_BLOCK_BYTES)) {
    return false;
  }
  return raw.every((sum) => typeof sum === "string" && /^[0-9a-f]{64}$/.test(sum));
}
function parseEntries(text) {
  const out = new Map;
  const parsed = JSON.parse(text);
  if (parsed.version !== VERIFIED_PREFIXES_LAYOUT || parsed.verifier !== VERIFIED_PREFIXES_VERIFIER || typeof parsed.shards !== "object" || parsed.shards === null) {
    return out;
  }
  for (const [key, raw] of Object.entries(parsed.shards)) {
    const e = raw;
    if (typeof e["size"] !== "number" || !Number.isSafeInteger(e["size"]) || e["size"] < 0 || !isBlockList(e["blocks"], e["size"]) || typeof e["readAtMs"] !== "number") {
      continue;
    }
    try {
      out.set(key, {
        size: e["size"],
        blocks: [...e["blocks"]],
        dev: BigInt(e["dev"]),
        ino: BigInt(e["ino"]),
        mtimeNs: BigInt(e["mtimeNs"]),
        ctimeNs: BigInt(e["ctimeNs"]),
        readAtMs: e["readAtMs"]
      });
    } catch {}
  }
  return out;
}
function serialise(entries) {
  const shards = {};
  for (const key of [...entries.keys()].toSorted()) {
    const e = entries.get(key);
    shards[key] = {
      size: e.size,
      blocks: e.blocks,
      dev: String(e.dev),
      ino: String(e.ino),
      mtimeNs: String(e.mtimeNs),
      ctimeNs: String(e.ctimeNs),
      readAtMs: e.readAtMs
    };
  }
  return `${JSON.stringify({ version: VERIFIED_PREFIXES_LAYOUT, verifier: VERIFIED_PREFIXES_VERIFIER, shards })}
`;
}
function stampEqual(entry, stat) {
  return entry.dev === stat.dev && entry.ino === stat.ino && BigInt(entry.size) === stat.size && entry.mtimeNs === stat.mtimeNs && entry.ctimeNs === stat.ctimeNs;
}
var VERIFIED_PREFIXES_LAYOUT = 2, VERIFIED_PREFIXES_BLOCK_BYTES, VERIFIED_PREFIXES_VERIFIER, VERIFIED_PREFIXES_EAGER_LINES = 4096;
var init_prefix_format = __esm(() => {
  init_layout();
  init_envelope();
  VERIFIED_PREFIXES_BLOCK_BYTES = 1 << 20;
  VERIFIED_PREFIXES_VERIFIER = `envelope-rules-${ENVELOPE_RULES_VERSION}/format-${STORE_FORMAT_VERSION}`;
});

// src/core/store-engine/resources.ts
import { readFileSync as readFileSync11 } from "node:fs";
import { resolve as resolve12 } from "node:path";

class Resources {
  #state = {
    floors: new Map,
    lastFloor: null,
    persistent: new Map,
    once: new Map,
    stats: { trustedLines: 0, verifiedLines: 0, prefixHashes: 0, remembered: 0 },
    checkedSinceWrite: 0,
    ownAppends: new Map,
    ownCount: 0,
    durableClocks: new Map,
    seenPending: new Map,
    seenBusyUntil: new Map
  };
  close() {
    this.#state = null;
  }
  static stateOf(value) {
    if (typeof value !== "object" || value === null || !(#state in value)) {
      throw new TypeError("not a resource object made by createStoreResources()");
    }
    const state = value.#state;
    if (state === null)
      throw new StoreClosedError("store resource object");
    return state;
  }
}
function createStoreResources() {
  return new Resources;
}
function resourceState(resources) {
  return Resources.stateOf(resources);
}
function floorKey(store) {
  assertPaths([
    { name: "store.root", value: store.root },
    { name: "store.storesStateDir", value: store.storesStateDir }
  ]);
  if (!isUlid(store.storeId))
    throw new TypeError(`store.storeId "${store.storeId}" is not a ULID`);
  return `${resolve12(store.root)}
${store.storeId}
${resolve12(store.storesStateDir)}`;
}
function rememberedFloorKey(state, store) {
  const { root, storesStateDir, storeId } = store;
  const last = state.lastFloor;
  if (last !== null && last.root === root && last.storesStateDir === storesStateDir && last.storeId === storeId) {
    return last.key;
  }
  const key = floorKey(store);
  state.lastFloor = { root, storesStateDir, storeId, key };
  return key;
}
function assertClock(clock) {
  const c = clock;
  if (typeof c !== "object" || c === null || !Number.isSafeInteger(c.physical) || !Number.isSafeInteger(c.counter) || c.physical < 0 || c.counter < 0) {
    throw new TypeError("clock is not a hybrid logical clock stamp");
  }
}
function raiseFloor(state, key, clock) {
  const known = state.floors.get(key);
  const copy = Object.freeze({ physical: clock.physical, counter: clock.counter });
  state.floors.set(key, known === undefined ? copy : maxHlc(known, copy));
}
function storeFloorKey(store) {
  return floorKey(store);
}
function noteObservedClock(resources, store, clock) {
  const state = resourceState(resources);
  const key = rememberedFloorKey(state, store);
  assertClock(clock);
  raiseFloor(state, key, clock);
}
function observedClockFloor(resources, store) {
  const state = resourceState(resources);
  return state.floors.get(floorKey(store)) ?? null;
}
function readEntries(file) {
  try {
    return parseEntries(readFileSync11(file, "utf8"));
  } catch {
    return new Map;
  }
}
function persistentMemory(state, file) {
  let memory = state.persistent.get(file);
  if (memory === undefined) {
    memory = { path: file, entries: readEntries(file), touched: new Set };
    state.persistent.set(file, memory);
  }
  return memory;
}
function flushState(state) {
  state.checkedSinceWrite = 0;
  for (const memory of state.persistent.values()) {
    if (memory.touched.size === 0)
      continue;
    try {
      const merged = readEntries(memory.path);
      for (const key of memory.touched) {
        const mine = memory.entries.get(key);
        if (mine === undefined)
          merged.delete(key);
        else
          merged.set(key, mine);
      }
      publishText(memory.path, serialise(merged));
      memory.touched.clear();
    } catch {}
  }
}
function sameStamp(a, b) {
  return a.size === b.size && a.mtimeNs === b.mtimeNs && a.ctimeNs === b.ctimeNs;
}
function noteOwnAppend(state, path, before, after) {
  state.ownCount += 1;
  const key = resolve12(path);
  const list = state.ownAppends.get(key) ?? [];
  list.push({ before, after });
  if (list.length > OWN_APPENDS_MAX)
    list.shift();
  state.ownAppends.set(key, list);
}
function appendedByThisProcess(resources, path, from, to) {
  const state = resourceState(resources);
  const list = state.ownAppends.get(resolve12(path));
  if (list === undefined)
    return false;
  let at = list.findIndex((a) => from === null ? a.before.size === 0 : sameStamp(a.before, from));
  if (at === -1)
    return false;
  for (;at < list.length; at++) {
    const append = list[at];
    if (sameStamp(append.after, to))
      return true;
    const next = list[at + 1];
    if (next === undefined || !sameStamp(next.before, append.after))
      return false;
  }
  return false;
}
var OWN_APPENDS_MAX = 64;
var init_resources = __esm(() => {
  init_atomic();
  init_errors();
  init_hlc();
  init_ids();
  init_location();
  init_prefix_format();
});

// src/core/store-engine/open.ts
function checkedHeld(storesStateDir, root) {
  const found = heldPartitions(root);
  const lost = lostHeldPartitions(storesStateDir, root, found.held);
  if (lost.length > 0)
    throw new HeldPartitionLostError(root, lost);
  return found;
}
function expectRedirected(root, found, redirect) {
  if (redirect === null || found === redirect.storeId)
    return;
  throw new RelocatedStoreUnavailableError(redirect.from, {
    kind: "unavailable",
    to: root,
    found: found === null ? "no brain store" : `another brain store (${found})`
  });
}
function movedTo(root, storeId, redirect) {
  if (redirect === null) {
    const followed = followRelocation(root, storeId);
    if (followed.kind === "refused") {
      throw new RelocatedStoreUnavailableError(followed.root, followed.state);
    }
    return followed.kind === "moved" && followed.to !== root ? followed.to : null;
  }
  const state = relocationOf(root, storeId);
  if (state.kind === "unavailable" || state.kind === "unreadable") {
    throw new RelocatedStoreUnavailableError(root, state);
  }
  if (state.kind !== "moved" || state.to === root)
    return null;
  throw new RelocatedStoreUnavailableError(redirect.from, {
    kind: "unavailable",
    to: root,
    found: `a copy of the store whose own relocation marker points on to ${state.to}`
  });
}
function inspectAt(storesStateDir, root, redirect) {
  const { held, storeId } = checkedHeld(storesStateDir, root);
  expectRedirected(root, storeId, redirect);
  if (storeId === null)
    return null;
  const moved = movedTo(root, storeId, redirect);
  if (moved !== null)
    return inspectAt(storesStateDir, moved, { from: root, storeId });
  return { root, storeId, partitions: held };
}
function assertLocation(location) {
  if (typeof location !== "object" || location === null) {
    throw new TypeError("a store location needs root and storesStateDir");
  }
  assertPaths([
    { name: "root", value: location.root },
    { name: "storesStateDir", value: location.storesStateDir }
  ]);
}
function inspectStore(location) {
  assertLocation(location);
  const found = inspectAt(location.storesStateDir, location.root, null);
  return found === null ? null : { root: found.root, storeId: found.storeId, partitions: new Set(found.partitions) };
}

class Handle {
  root;
  storeId;
  partitions;
  mode;
  deviceStateDir;
  device;
  #state;
  constructor(state) {
    this.root = state.root;
    this.storeId = state.storeId;
    this.partitions = new Set(state.held);
    this.mode = state.mode;
    this.deviceStateDir = state.deviceStateDir;
    if (state.device !== undefined)
      this.device = state.device;
    this.#state = state;
  }
  close() {
    const state = this.#state;
    if (state !== null && state.mode === "read-write" && state.prefixTrust === "persistent") {
      try {
        flushState(resourceState(state.resources));
      } catch {}
    }
    this.#state = null;
  }
  static stateOf(value) {
    if (typeof value !== "object" || value === null || !(#state in value)) {
      throw new TypeError("not a store handle opened by the store engine");
    }
    const state = value.#state;
    if (state === null)
      throw new StoreClosedError("store handle");
    return state;
  }
}
function liveHandle(handle) {
  const state = Handle.stateOf(handle);
  return { handle: state, resources: resourceState(state.resources) };
}
function assertReadServices(context) {
  if (typeof context.now !== "function")
    throw new TypeError("now must be a function");
  if (!TRUST_MODES.includes(context.prefixTrust)) {
    throw new TypeError(`prefixTrust must be one of ${TRUST_MODES.join(", ")}`);
  }
  if (context.onGcHint !== undefined && typeof context.onGcHint !== "function") {
    throw new TypeError("onGcHint must be a function");
  }
}
function openStoreReadOnly(context) {
  assertLocation(context);
  const loose = context;
  if (loose.device !== undefined)
    throw new TypeError("a read-only open takes no device");
  if (loose.recordSeen !== undefined && loose.recordSeen !== false) {
    throw new TypeError("a read-only handle never records seen shards");
  }
  assertReadServices(context);
  resourceState(context.resources);
  const found = inspectAt(context.storesStateDir, context.root, null);
  if (found === null)
    throw new NoStoreError(context.root);
  const handle = new Handle({
    mode: "read-only",
    root: found.root,
    openedRoot: context.root,
    storeId: found.storeId,
    storesStateDir: context.storesStateDir,
    held: found.partitions,
    deviceStateDir: deviceStateDirOf(context.storesStateDir, found.storeId),
    resources: context.resources,
    prefixTrust: context.prefixTrust,
    now: context.now,
    recordSeen: false,
    onGcHint: context.onGcHint
  });
  return handle;
}
function assertWriteServices(context) {
  assertReadServices(context);
  if (context.recordSeen !== undefined && typeof context.recordSeen !== "boolean") {
    throw new TypeError("recordSeen must be a boolean");
  }
  if (typeof context.withLock !== "function")
    throw new TypeError("withLock must be a function");
  if (typeof context.processLockHeld !== "function") {
    throw new TypeError("processLockHeld must be a function");
  }
  if (typeof context.awaitProcessLock !== "function") {
    throw new TypeError("awaitProcessLock must be a function");
  }
  if (!Number.isSafeInteger(context.processId) || context.processId < 0) {
    throw new TypeError("processId must be a nonnegative integer");
  }
  if (typeof context.assertWriteAllowed !== "function") {
    throw new TypeError("assertWriteAllowed must be a function");
  }
  if (typeof context.nextRecordId !== "function") {
    throw new TypeError("nextRecordId must be a function");
  }
  if (context.onShardAppended !== undefined && typeof context.onShardAppended !== "function") {
    throw new TypeError("onShardAppended must be a function");
  }
}
function openStore(context) {
  assertLocation(context);
  if (typeof context.device !== "string" || !isUsableLocalDeviceId3(context.device, process.platform)) {
    throw new StoreOpenError(`the brain store needs a device id, got "${String(context.device)}"${DEVICE_MESSAGE}`);
  }
  assertWriteServices(context);
  resourceState(context.resources);
  const found = inspectAt(context.storesStateDir, context.root, null);
  if (found === null)
    throw new NoStoreError(context.root);
  recordHeldPartitions(context.storesStateDir, found.root, found.partitions);
  refreshFormatDoc(found.root);
  for (const partition of found.partitions) {
    refreshFormatDoc(partitionDir(found.root, partition));
  }
  const handle = new Handle({
    mode: "read-write",
    root: found.root,
    openedRoot: context.root,
    storeId: found.storeId,
    storesStateDir: context.storesStateDir,
    held: found.partitions,
    deviceStateDir: deviceStateDirOf(context.storesStateDir, found.storeId),
    resources: context.resources,
    prefixTrust: context.prefixTrust,
    now: context.now,
    recordSeen: context.recordSeen ?? true,
    onGcHint: context.onGcHint,
    device: context.device,
    lock: {
      withLock: context.withLock,
      processLockHeld: context.processLockHeld,
      awaitProcessLock: context.awaitProcessLock,
      processId: context.processId
    },
    admission: { assertWriteAllowed: context.assertWriteAllowed },
    nextRecordId: context.nextRecordId,
    ...context.onShardAppended !== undefined ? { onShardAppended: context.onShardAppended } : {}
  });
  return handle;
}
var TRUST_MODES, DEVICE_MESSAGE = "; set device_id in the machine config or O2B_DEVICE_ID to lowercase letters, digits and hyphens";
var init_open = __esm(() => {
  init_errors();
  init_format();
  init_identity();
  init_ids();
  init_layout();
  init_location();
  init_relocation();
  init_resources();
  TRUST_MODES = ["off", "once", "persistent"];
});

// src/core/store-engine/append.ts
import { closeSync as closeSync10, fstatSync as fstatSync8, fsyncSync as fsyncSync5, openSync as openSync9, readSync as readSync3, writeSync as writeSync4 } from "node:fs";
import { dirname as dirname14, join as join20 } from "node:path";
function writableState(handle) {
  const live = liveHandle(handle);
  const state = live.handle;
  if (state.mode !== "read-write" || state.device === undefined || state.lock === undefined) {
    throw new TypeError("a read-only store handle takes no append");
  }
  return {
    state,
    resources: live.resources,
    device: state.device,
    deviceStateDir: state.deviceStateDir
  };
}
function relocationTarget(deviceStateDir) {
  return join20(deviceStateDir, "relocation");
}
function settleTarget(w) {
  const { state, deviceStateDir } = w;
  state.lock.awaitProcessLock(relocationTarget(deviceStateDir));
  const followed = followRelocation(state.root, state.storeId);
  if (followed.kind === "refused") {
    throw new RelocatedStoreUnavailableError(followed.root, followed.state);
  }
  if (followed.kind === "none")
    return { root: state.root, held: state.held };
  const held = new Set([...state.held].filter((p) => followed.held.has(p)));
  return { root: followed.to, held };
}
function targetStands(w, target, partition) {
  const { state, deviceStateDir } = w;
  if (target.root === state.root && state.lock.processLockHeld(relocationTarget(deviceStateDir))) {
    return false;
  }
  const now = followRelocation(state.root, state.storeId);
  if (target.root === state.root)
    return now.kind === "none";
  return now.kind === "moved" && now.to === target.root && now.held.has(partition);
}
function assertTargetIdentity(w, target, partition) {
  const dir = partitionDir(target.root, partition);
  const found = readStoreId(dir);
  if (found === w.state.storeId)
    return;
  throw new StoreIdentityError(`${dir} ${found === null ? "carries no store identity" : `belongs to store ${found}`} ` + `instead of store ${w.state.storeId}; the record was not written`);
}
function combinedFloor(w, target) {
  const { state, resources } = w;
  const roots = new Set([state.root, state.openedRoot, target.root]);
  let floor = null;
  for (const root of roots) {
    const key = storeFloorKey({
      root,
      storesStateDir: state.storesStateDir,
      storeId: state.storeId
    });
    const known = resources.floors.get(key);
    if (known !== undefined && (floor === null || compareHlc(known, floor) > 0))
      floor = known;
  }
  return floor;
}
function fsyncDirBestEffort(dir) {
  try {
    const fd = openSync9(dir, "r");
    try {
      fsyncSync5(fd);
    } finally {
      closeSync10(fd);
    }
  } catch {}
}
function stampOf(stat) {
  const big = stat;
  return { size: Number(big.size), mtimeNs: big.mtimeNs, ctimeNs: big.ctimeNs };
}
function appendLine(w, partitionRoot, path, bytes, onDurable) {
  ensureStoreDir(partitionRoot, dirname14(path));
  const fd = openShardForAppend(path, dirname14(partitionRoot));
  let created = false;
  try {
    const pre = fstatSync8(fd, { bigint: true });
    const size = Number(pre.size);
    created = size === 0;
    let payload = bytes;
    if (size > 0) {
      const last = Buffer.alloc(1);
      readSync3(fd, last, 0, 1, size - 1);
      if (last[0] !== NEWLINE)
        payload = Buffer.concat([Buffer.from([NEWLINE]), bytes]);
    }
    let written = 0;
    while (written < payload.length) {
      written += writeSync4(fd, payload, written, payload.length - written);
    }
    fsyncSync5(fd);
    onDurable();
    const post = fstatSync8(fd, { bigint: true });
    noteOwnAppend(w.resources, path, stampOf(pre), stampOf(post));
  } finally {
    closeSync10(fd);
  }
  if (created)
    fsyncDirBestEffort(dirname14(path));
}
function lineBytes(record) {
  return Buffer.from(`${JSON.stringify(record)}
`, "utf8");
}
function shardMonth(physicalMs) {
  return new Date(physicalMs).toISOString().slice(0, 7);
}
function prepareLine(w, target, input, hlc) {
  const state = w.state;
  const ref = input.ledger === undefined ? { stream: input.stream } : { stream: input.stream, ledger: input.ledger };
  const month = shardMonth(hlc.physical);
  const rel = shardRelPath(ref, w.device, month);
  const record = buildRecord({
    hlc,
    device: w.device,
    agent: input.agent,
    kind: input.kind,
    scope: input.scope ?? null,
    topic: input.topic ?? null,
    body: input.body
  }, () => state.nextRecordId(hlc.physical));
  let bytes = lineBytes(record);
  let blob = null;
  if (bytes.length > STORE_LINE_CAP_BYTES) {
    const text = canonicalBodyText(record.body);
    const reference = {
      [BLOB_REF_KEY]: record.sum,
      [BLOB_REF_BYTES_KEY]: Buffer.byteLength(text, "utf8")
    };
    bytes = lineBytes({ ...record, body: reference });
    if (bytes.length > STORE_LINE_CAP_BYTES)
      throw new RecordTooLargeError(bytes.length);
    blob = text;
  }
  const path = join20(partitionDir(target.root, input.partition), ...rel.split("/"));
  return {
    result: { record, path, rel, spilled: blob !== null },
    bytes,
    partition: input.partition,
    blob
  };
}
function groupByShard(lines) {
  const byShard = new Map;
  for (const line of lines) {
    const at = `${line.partition}\x00${line.result.rel}`;
    const group = byShard.get(at);
    if (group === undefined)
      byShard.set(at, [line]);
    else
      group.push(line);
  }
  return [...byShard.values()];
}
function shardLockTarget(deviceStateDir, partition, rel) {
  return join20(deviceStateDir, STORE_LOCKS_DIR, partition, ...rel.split("/"));
}
function withSnapshot(err, results) {
  const snapshot = [...results];
  if (typeof err === "object" && err !== null) {
    try {
      Object.defineProperty(err, FAILURE_SNAPSHOT, {
        value: snapshot,
        enumerable: false,
        configurable: true
      });
      return err;
    } catch {}
  }
  const wrapped = new Error(err instanceof Error ? err.message : "a store append failed after part of the batch was written", { cause: err });
  Object.defineProperty(wrapped, FAILURE_SNAPSHOT, {
    value: snapshot,
    enumerable: false,
    configurable: true
  });
  return wrapped;
}
function admit(w, target, inputs) {
  const verdict = w.state.admission.assertWriteAllowed({
    root: target.root,
    storeId: w.state.storeId,
    partitions: new Set(target.held),
    device: w.device,
    deviceStateDir: w.deviceStateDir
  }, inputs);
  if (verdict !== true) {
    throw new TypeError("assertWriteAllowed must return true after its checks succeed");
  }
}
function appendRecords(handle, inputs) {
  const w = writableState(handle);
  if (inputs.length === 0)
    return [];
  for (const input of inputs) {
    const problem = streamRefProblem(input);
    if (problem !== null)
      throw new TypeError(`a stream reference ${problem}`);
  }
  const state = w.state;
  let target = settleTarget(w);
  admit(w, target, inputs);
  for (const input of inputs) {
    if (!isPartition(input.partition) || !target.held.has(input.partition)) {
      throw new PartitionUnavailableError(input.partition, target.root);
    }
  }
  for (const partition of new Set(inputs.map((input) => input.partition))) {
    assertTargetIdentity(w, target, partition);
  }
  let stamps = reserveStamps(w.resources, state.lock, w.deviceStateDir, w.device, inputs.length, state.now, combinedFloor(w, target));
  let lines = inputs.map((input, i) => prepareLine(w, target, input, stamps[i]));
  const results = lines.map(() => {
    return;
  });
  let done = 0;
  let resettles = 0;
  try {
    while (done < lines.length) {
      const byShard = groupByShard(lines.filter((_, i) => results[i] === undefined));
      let moved = false;
      for (const group of byShard) {
        const first = group[0];
        const lock = shardLockTarget(w.deviceStateDir, first.partition, first.result.rel);
        makeFoldersForOwner(w.deviceStateDir, dirname14(lock));
        let wrote;
        {
          wrote = state.lock.withLock(lock, () => {
            if (!targetStands(w, target, first.partition))
              return false;
            assertTargetIdentity(w, target, first.partition);
            for (const line of group) {
              if (line.blob === null)
                continue;
              writeBlob(partitionDir(target.root, line.partition), line.blob, {
                tempDir: join20(w.deviceStateDir, STORE_TMP_DIR),
                processId: state.lock.processId
              });
            }
            appendLine(w, partitionDir(target.root, first.partition), first.result.path, Buffer.concat(group.map((line) => line.bytes)), () => {
              for (const line of group)
                results[lines.indexOf(line)] = line.result;
              done += group.length;
            });
            return true;
          });
        }
        if (!wrote) {
          moved = true;
          break;
        }
        state.onShardAppended?.(first.result.rel);
      }
      if (moved) {
        resettles += 1;
        if (resettles > MAX_RESETTLES) {
          throw new RelocatedStoreUnavailableError(target.root, {
            kind: "unavailable",
            to: target.root,
            found: "the store keeps moving while one batch is appended"
          });
        }
        const from = target.root;
        target = settleTarget(w);
        const left = lines.filter((_, i) => results[i] === undefined);
        const leftInputs = left.map((line) => inputs[lines.indexOf(line)]);
        if (target.root !== from)
          admit(w, target, leftInputs);
        for (const input of leftInputs) {
          if (!target.held.has(input.partition)) {
            throw new PartitionUnavailableError(input.partition, target.root);
          }
        }
        const floor = combinedFloor(w, target);
        if (floor !== null && left.some((l) => compareHlc(stamps[lines.indexOf(l)], floor) <= 0)) {
          const again = reserveStamps(w.resources, state.lock, w.deviceStateDir, w.device, left.length, state.now, floor);
          stamps = stamps.map((stamp, i) => {
            const at = left.indexOf(lines[i]);
            return at < 0 ? stamp : again[at];
          });
        }
        const fresh = left.map((line) => prepareLine(w, target, inputs[lines.indexOf(line)], stamps[lines.indexOf(line)]));
        lines = lines.map((line) => {
          const at = left.indexOf(line);
          return at < 0 ? line : fresh[at];
        });
      }
    }
  } catch (err) {
    if (done > 0)
      throw withSnapshot(err, results);
    throw err;
  }
  return results;
}
var NEWLINE = 10, MAX_RESETTLES = 8, FAILURE_SNAPSHOT;
var init_append = __esm(() => {
  init_fs();
  init_layout();
  init_blob_write();
  init_clock();
  init_envelope();
  init_record_build();
  init_errors();
  init_identity();
  init_hlc();
  init_layout();
  init_open();
  init_relocation();
  init_resources();
  init_write_fs();
  FAILURE_SNAPSHOT = /* @__PURE__ */ Symbol("store-append-completed");
});

// src/core/store-engine/init.ts
var init_init = __esm(() => {
  init_layout();
  init_atomic();
  init_blob_write();
  init_errors();
  init_format();
  init_identity();
  init_ids();
  init_layout();
  init_open();
});

// src/core/store-engine/prepare.ts
function compareKeys(a, b) {
  if (a === b)
    return 0;
  return a < b ? -1 : 1;
}
function preferVersion(a, b) {
  const order = compareRecords(a, b);
  if (order !== 0)
    return order < 0 ? a : b;
  return canonicalJson(a) <= canonicalJson(b) ? a : b;
}
function prepareRecords(input) {
  const byId = new Map;
  const delivered = new Map;
  let duplicates = 0;
  for (const record of input) {
    const seen = byId.get(record.id);
    if (seen === undefined) {
      byId.set(record.id, record);
      continue;
    }
    let texts = delivered.get(record.id);
    if (texts === undefined) {
      texts = new Set([canonicalJson(seen)]);
      delivered.set(record.id, texts);
    }
    const text = canonicalJson(record);
    if (texts.has(text)) {
      duplicates += 1;
      continue;
    }
    texts.add(text);
    byId.set(record.id, preferVersion(seen, record));
  }
  const records = [];
  const pending = [];
  for (const record of byId.values())
    (isBlobRef(record.body) ? pending : records).push(record);
  records.sort(compareRecords);
  pending.sort(compareRecords);
  const conflicts = [...delivered.entries()].filter(([, texts]) => texts.size > 1).map(([id, texts]) => ({ id, versions: texts.size })).toSorted((a, b) => compareKeys(a.id, b.id));
  return { records, duplicates, conflicts, pending };
}
var RECONCILIATION_OUTCOME, RECONCILIATION_OUTCOMES;
var init_prepare = __esm(() => {
  init_integrity();
  init_envelope();
  RECONCILIATION_OUTCOME = Object.freeze({
    complete: "complete",
    partial: "partial",
    contradicted: "contradicted"
  });
  RECONCILIATION_OUTCOMES = Object.freeze(Object.values(RECONCILIATION_OUTCOME));
});

// src/core/store-engine/blob-read.ts
import { closeSync as closeSync11, fstatSync as fstatSync9, readSync as readSync4 } from "node:fs";
function readBlob(partitionRoot, sha, bytes) {
  const path = blobPath(partitionRoot, sha);
  let fd;
  try {
    const opened = openRegularFileForRead(path, partitionRoot);
    if (opened === null)
      return { status: "mismatch" };
    fd = opened;
  } catch (err) {
    if (err.code === "ENOENT")
      return { status: "missing" };
    throw err;
  }
  try {
    const stat = fstatSync9(fd);
    if (stat.size > STORE_BLOB_MAX_BYTES)
      return { status: "mismatch" };
    if (bytes !== undefined && stat.size !== bytes)
      return { status: "mismatch" };
    const content = Buffer.alloc(stat.size);
    let read = 0;
    while (read < content.length) {
      const n = readSync4(fd, content, read, content.length - read, read);
      if (n === 0)
        break;
      read += n;
    }
    const got = content.subarray(0, read);
    if (sha256Hex(got) !== sha)
      return { status: "mismatch" };
    return { status: "ok", text: got.toString("utf8") };
  } finally {
    closeSync11(fd);
  }
}
function isPlainObject3(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
function readBlobBody(partitionRoot, sum, bytes) {
  const blob = readBlob(partitionRoot, sum, bytes);
  if (blob.status !== "ok")
    return { status: "pending" };
  let parsed;
  try {
    parsed = JSON.parse(blob.text);
  } catch {
    return { status: "invalid", reason: `blob ${sum} is not valid JSON` };
  }
  if (!isPlainObject3(parsed) || BLOB_REF_KEY in parsed) {
    return { status: "invalid", reason: `blob ${sum} does not hold a record body (a JSON object)` };
  }
  if (bodyTooDeep(parsed))
    return { status: "invalid", reason: `blob ${sum}: ${BODY_TOO_DEEP_REASON}` };
  if (bodyChecksum(parsed) !== sum) {
    return { status: "invalid", reason: `blob ${sum} does not hold the canonical JSON of a body` };
  }
  return { status: "ok", body: parsed };
}
var init_blob_read = __esm(() => {
  init_integrity();
  init_layout();
  init_envelope();
  init_layout();
  init_safe_fs();
});

// src/core/store-engine/prefix-trust.ts
import { createHash as createHash5 } from "node:crypto";
import { fstatSync as fstatSync10 } from "node:fs";
import { basename as basename9, dirname as dirname15, relative as relative7, resolve as resolve13 } from "node:path";
function prefixTrustFor(request) {
  const { state, mode, keeps, fd, path, partitionRoot } = request;
  const readAtMs = Date.now();
  const partition = basename9(partitionRoot);
  if (!isPartition(partition))
    return null;
  let memory;
  let entries;
  let before;
  try {
    const storeId = readStoreId(partitionRoot);
    if (storeId === null)
      return null;
    const storeRoot = resolve13(dirname15(partitionRoot));
    if (mode === "persistent") {
      if (request.storesStateDir === undefined)
        return null;
      memory = persistentMemory(state, prefixMemoryPath(request.storesStateDir, storeId, storeRoot));
      entries = memory.entries;
    } else {
      memory = null;
      const scope = `${storeId}
${storeRoot}`;
      let scoped = state.once.get(scope);
      if (scoped === undefined) {
        scoped = new Map;
        state.once.set(scope, scoped);
      }
      entries = scoped;
    }
    before = fstatSync10(fd, { bigint: true });
  } catch {
    return null;
  }
  const key = `${partition}/${relative7(partitionRoot, path).split("\\").join("/")}`;
  const entry = entries.get(key);
  const size = Number(before.size);
  let stamp = false;
  let compared = false;
  if (entry !== undefined && size >= entry.size) {
    if (size === entry.size && stampVouches({
      dev: entry.dev,
      ino: entry.ino,
      size: BigInt(entry.size),
      mtimeNs: entry.mtimeNs,
      ctimeNs: entry.ctimeNs,
      readAtMs: entry.readAtMs
    }, before)) {
      stamp = true;
    } else {
      compared = true;
    }
  }
  let confirmed = 0;
  let stopped = !stamp && !compared;
  let broken = false;
  let fed = 0;
  let block = 0;
  let blockHash = compared ? createHash5("sha256") : null;
  const blocks = [];
  let newHash = stamp ? null : createHash5("sha256");
  return {
    confirmedUntil: () => confirmed,
    feed(base, bytes) {
      if (base !== fed || broken) {
        stopped = true;
        broken = true;
        return;
      }
      const end = base + bytes.length;
      fed = end;
      for (let cursor = 0;newHash !== null && cursor < bytes.length; ) {
        const boundary = (blocks.length + 1) * VERIFIED_PREFIXES_BLOCK_BYTES;
        const take = Math.min(bytes.length - cursor, boundary - (base + cursor));
        newHash.update(bytes.subarray(cursor, cursor + take));
        cursor += take;
        if (base + cursor === boundary) {
          blocks.push(newHash.digest("hex"));
          newHash = createHash5("sha256");
        }
      }
      if (stopped)
        return;
      if (stamp) {
        try {
          if (stampEqual(entry, fstatSync10(fd, { bigint: true })))
            confirmed = Math.min(entry.size, end);
          else
            stopped = true;
        } catch {
          stopped = true;
        }
        return;
      }
      for (let cursor = 0;blockHash !== null && cursor < bytes.length && base + cursor < entry.size; ) {
        const blockEnd = Math.min((block + 1) * VERIFIED_PREFIXES_BLOCK_BYTES, entry.size);
        const take = Math.min(bytes.length - cursor, blockEnd - (base + cursor));
        blockHash.update(bytes.subarray(cursor, cursor + take));
        cursor += take;
        if (base + cursor !== blockEnd)
          continue;
        const sum = blockHash.digest("hex");
        state.stats.prefixHashes += 1;
        if (sum !== entry.blocks[block]) {
          stopped = true;
          blockHash = null;
          return;
        }
        confirmed = blockEnd;
        block += 1;
        blockHash = block < entry.blocks.length ? createHash5("sha256") : null;
      }
    },
    count(trusted) {
      if (trusted)
        state.stats.trustedLines += 1;
      else {
        state.stats.verifiedLines += 1;
        if (memory !== null && keeps)
          state.checkedSinceWrite += 1;
      }
    },
    finish(read) {
      if (!read.clean) {
        if (entry !== undefined && keeps) {
          entries.delete(key);
          memory?.touched.add(key);
        }
        return;
      }
      if (stamp)
        return;
      if (broken || read.nextOffset !== read.size || fed !== read.size || newHash === null)
        return;
      let after;
      try {
        after = fstatSync10(fd, { bigint: true });
      } catch {
        return;
      }
      if (!sameDevIno(before, after) || after.size !== before.size || after.mtimeNs !== before.mtimeNs || after.ctimeNs !== before.ctimeNs || Number(after.size) !== read.size) {
        return;
      }
      if (fed % VERIFIED_PREFIXES_BLOCK_BYTES !== 0)
        blocks.push(newHash.digest("hex"));
      if (!keeps)
        return;
      entries.set(key, {
        size: read.size,
        blocks,
        dev: after.dev,
        ino: after.ino,
        mtimeNs: after.mtimeNs,
        ctimeNs: after.ctimeNs,
        readAtMs
      });
      if (memory !== null)
        memory.touched.add(key);
      state.stats.remembered += 1;
      if (memory !== null && state.checkedSinceWrite >= VERIFIED_PREFIXES_EAGER_LINES) {
        flushState(state);
      }
    }
  };
}
var init_prefix_trust = __esm(() => {
  init_fs();
  init_identity();
  init_layout();
  init_prefix_format();
  init_resources();
});

// src/core/store-engine/quarantine-read.ts
import { createHash as createHash6 } from "node:crypto";
import { readFileSync as readFileSync12, readSync as readSync5 } from "node:fs";
import { resolve as resolve14 } from "node:path";
function isLine(value) {
  if (typeof value !== "object" || value === null)
    return false;
  const v = value;
  return isPartition(v["partition"]) && typeof v["shard"] === "string" && typeof v["offset"] === "number" && Number.isSafeInteger(v["offset"]) && typeof v["sha256"] === "string" && (v["kind"] === "corrupt-line" || v["kind"] === "blob-pending") && typeof v["reason"] === "string" && typeof v["quarantined_at"] === "string";
}
function ledgerLines(path) {
  let parsed;
  try {
    parsed = JSON.parse(readFileSync12(path, "utf8"));
  } catch {
    return [];
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed))
    return [];
  const { version, lines } = parsed;
  if (version !== QUARANTINE_LEDGER_VERSION || !Array.isArray(lines))
    return [];
  return lines.filter(isLine);
}
function quarantinedLines(storesStateDir, partitionRoot, rel) {
  const partition = resolve14(partitionRoot).split(/[\\/]/).pop();
  if (!isPartition(partition))
    return new Map;
  const out = new Map;
  const path = quarantineLedgerPath(storesStateDir, resolve14(partitionRoot, ".."));
  for (const line of ledgerLines(path)) {
    if (line.partition === partition && line.shard === rel) {
      out.set(line.offset, { sha256: line.sha256, kind: line.kind });
    }
  }
  return out;
}
function lineSha256AtFd(fd, offset) {
  try {
    const hash = createHash6("sha256");
    const chunk = Buffer.alloc(HASH_CHUNK_BYTES);
    let position = offset;
    let read = 0;
    for (;; ) {
      const want = Math.min(chunk.length, QUARANTINE_HASH_CAP_BYTES - read + 1);
      const n = readSync5(fd, chunk, 0, want, position);
      if (n === 0)
        break;
      const end = chunk.subarray(0, n).indexOf(10);
      const take = end === -1 ? n : end + 1;
      if (read + take > QUARANTINE_HASH_CAP_BYTES)
        return null;
      hash.update(chunk.subarray(0, take));
      read += take;
      if (end !== -1)
        break;
      position += n;
    }
    return read === 0 ? null : hash.digest("hex");
  } catch {
    return null;
  }
}
var QUARANTINE_LEDGER_VERSION = 1, HASH_CHUNK_BYTES, QUARANTINE_HASH_CAP_BYTES;
var init_quarantine_read = __esm(() => {
  init_layout();
  init_layout();
  HASH_CHUNK_BYTES = 64 * 1024;
  QUARANTINE_HASH_CAP_BYTES = 64 * STORE_LINE_CAP_BYTES;
});

// src/core/store-engine/torn-line.ts
function isTornObjectPrefix(text) {
  let start = 0;
  while (start < text.length && WHITESPACE.has(text[start]))
    start += 1;
  const trimmed = text.slice(start);
  if (!trimmed.startsWith("{"))
    return false;
  const stack = [];
  let expect = "value";
  let i = 0;
  const afterValue = () => {
    const top = stack.at(-1);
    expect = top === undefined ? "end" : top === "o" ? "comma-or-close-object" : "comma-or-close-array";
  };
  while (i < trimmed.length) {
    const c = trimmed[i];
    if (WHITESPACE.has(c)) {
      i += 1;
      continue;
    }
    if (expect === "end")
      return false;
    if (expect === "colon") {
      if (c !== ":")
        return false;
      expect = "value";
      i += 1;
      continue;
    }
    if (expect === "comma-or-close-object" || expect === "comma-or-close-array") {
      const close = expect === "comma-or-close-object" ? "}" : "]";
      if (c === ",")
        expect = expect === "comma-or-close-object" ? "key" : "value";
      else if (c === close) {
        stack.pop();
        afterValue();
      } else
        return false;
      i += 1;
      continue;
    }
    if (expect === "key-or-close" && c === "}") {
      stack.pop();
      afterValue();
      i += 1;
      continue;
    }
    if (expect === "value-or-close" && c === "]") {
      stack.pop();
      afterValue();
      i += 1;
      continue;
    }
    const keyPosition = expect === "key" || expect === "key-or-close";
    if (c === '"') {
      i += 1;
      let closed = false;
      while (i < trimmed.length) {
        const s = trimmed[i];
        if (s === '"') {
          closed = true;
          i += 1;
          break;
        }
        if (s < " ")
          return false;
        if (s === "\\") {
          const e = trimmed[i + 1];
          if (e === undefined)
            return true;
          if (e === "u") {
            for (let k = 2;k < 6; k += 1) {
              const h = trimmed[i + k];
              if (h === undefined)
                return true;
              if (!HEX.test(h))
                return false;
            }
            i += 6;
            continue;
          }
          if (!'"\\/bfnrt'.includes(e))
            return false;
          i += 2;
          continue;
        }
        i += 1;
      }
      if (!closed)
        return true;
      if (keyPosition)
        expect = "colon";
      else
        afterValue();
      continue;
    }
    if (keyPosition)
      return false;
    if (c === "{") {
      stack.push("o");
      expect = "key-or-close";
      i += 1;
      continue;
    }
    if (c === "[") {
      stack.push("a");
      expect = "value-or-close";
      i += 1;
      continue;
    }
    if (c === "-" || c >= "0" && c <= "9") {
      let j = i;
      while (j < trimmed.length && NUMBER_CHARS.test(trimmed[j]))
        j += 1;
      const run = trimmed.slice(i, j);
      if (j === trimmed.length) {
        return /^-?((0|[1-9]\d*)(\.\d*|(\.\d+)?[eE][+-]?\d*)?)?$/.test(run);
      }
      if (!/^-?(0|[1-9]\d*)(\.\d+)?([eE][+-]?\d+)?$/.test(run))
        return false;
      i = j;
      afterValue();
      continue;
    }
    const literal = LITERALS.find((word) => word.startsWith(c));
    if (literal === undefined)
      return false;
    const rest = trimmed.slice(i, i + literal.length);
    if (!literal.startsWith(rest))
      return false;
    if (rest.length < literal.length)
      return i + rest.length === trimmed.length;
    i += literal.length;
    afterValue();
  }
  return stack.length > 0;
}
var LITERALS, WHITESPACE, NUMBER_CHARS, HEX;
var init_torn_line = __esm(() => {
  LITERALS = ["true", "false", "null"];
  WHITESPACE = new Set([" ", "\t", "\r", `
`]);
  NUMBER_CHARS = /[0-9+\-.eE]/;
  HEX = /[0-9a-fA-F]/;
});

// src/core/store-engine/scan.ts
import { closeSync as closeSync12, fstatSync as fstatSync11, readSync as readSync6 } from "node:fs";
import { basename as basename10, dirname as dirname16, relative as relative8 } from "node:path";
function isPaths(value) {
  return Array.isArray(value) && value.every((item) => typeof item === "string" && item.length > 0);
}
function asCompaction(record) {
  const { replaces, into } = record.body;
  if (!isPaths(replaces) || !isPaths(into))
    return null;
  return { id: record.id, replaces, into };
}
function resolveBody(record, partitionRoot) {
  if (!isBlobRef(record.body))
    return "inline";
  if (partitionRoot === undefined)
    return "pending";
  const read = readBlobBody(partitionRoot, record.body[BLOB_REF_KEY], record.body[BLOB_REF_BYTES_KEY]);
  if (read.status === "ok")
    return { body: read.body };
  if (read.status === "invalid")
    return { invalid: read.reason };
  return "pending";
}
function shardDeviceOf(path) {
  if (!isShardFileName(basename10(path)))
    return null;
  const device = basename10(dirname16(path));
  return isValidDeviceId2(device) ? device : null;
}
function readLine(text, lineOffset, length, isLast, shardDevice, partitionRoot, trusted) {
  if (text.trim() === "")
    return { kind: "skip" };
  let check;
  let notJson = false;
  try {
    const value = JSON.parse(text);
    check = trusted ? { ok: true, record: value } : verifyEnvelope(value);
  } catch {
    notJson = true;
    check = { ok: false, reason: "line is not valid JSON" };
  }
  const corrupt = (reason) => ({
    kind: "diagnostic",
    diagnostic: { kind: "corrupt-line", offset: lineOffset, reason }
  });
  if (notJson && !isLast && isTornObjectPrefix(text)) {
    return {
      kind: "diagnostic",
      diagnostic: {
        kind: "corrupt-line",
        offset: lineOffset,
        reason: "line is a record cut short by a crash (a torn write)",
        torn: true
      }
    };
  }
  if (!check.ok) {
    if (check.unknownVersion !== undefined) {
      return {
        kind: "diagnostic",
        diagnostic: { kind: "unknown-version", offset: lineOffset, reason: check.reason }
      };
    }
    return isLast ? { kind: "hold" } : corrupt(check.reason);
  }
  let record = check.record;
  if (shardDevice !== null && record.device !== shardDevice) {
    return corrupt(`record device "${record.device}" is not the device "${shardDevice}" whose shard it is in`);
  }
  const body = resolveBody(record, partitionRoot);
  let bodyState;
  if (typeof body === "string")
    bodyState = body;
  else if ("invalid" in body)
    return corrupt(body.invalid);
  else {
    record = { ...record, body: body.body };
    bodyState = "blob";
  }
  const compaction = record.kind === COMPACTED_KIND && bodyState !== "pending" ? asCompaction(record) : null;
  return { kind: "record", record: { record, bodyState, offset: lineOffset, length }, compaction };
}
function quarantineMarks(fd, path, partitionRoot, storesStateDir) {
  const none = { record: (r) => r, diagnostics: (all) => all };
  if (partitionRoot === undefined || storesStateDir === undefined)
    return none;
  const rel = relative8(partitionRoot, path).split("\\").join("/");
  const ledger = quarantinedLines(storesStateDir, partitionRoot, rel);
  if (ledger.size === 0)
    return none;
  const settings = rel.split("/")[0] === "settings";
  const matches = (offset, kind) => {
    const entry = ledger.get(offset);
    return entry !== undefined && entry.kind === kind && lineSha256AtFd(fd, offset) === entry.sha256;
  };
  return {
    record: (r) => r.bodyState === "pending" && !settings && matches(r.offset, "blob-pending") ? { ...r, quarantined: true } : r,
    diagnostics: (all) => all.map((d) => d.kind === "corrupt-line" && d.torn !== true && matches(d.offset, "corrupt-line") ? { ...d, quarantined: true } : d)
  };
}
function scanFile(path, options, onRecord) {
  const start = options.offset ?? 0;
  const diagnostics = [];
  const compactions = [];
  let handed = 0;
  let pending = 0;
  const shardDevice = shardDeviceOf(path);
  const fd = openRegularFileForRead(path, options.partitionRoot);
  if (fd === null) {
    diagnostics.push({
      kind: "not-a-file",
      offset: start,
      reason: "the shard is not a regular file (a symbolic link or a special file) or is reached " + "through a linked folder inside the partition; it is not read"
    });
    return {
      diagnostics,
      compactions,
      nextOffset: start,
      pendingTailBytes: 0,
      size: start,
      records: 0,
      pending: 0
    };
  }
  try {
    const fileSize = fstatSync11(fd).size;
    const size = options.until === undefined ? fileSize : Math.min(fileSize, options.until);
    if (start > size) {
      diagnostics.push({
        kind: "offset-past-end",
        offset: start,
        reason: `offset ${start} is past the end of the shard (${size} bytes); the shard was truncated or replaced`
      });
      return {
        diagnostics,
        compactions,
        nextOffset: start,
        pendingTailBytes: 0,
        size,
        records: 0,
        pending: 0
      };
    }
    const marks = quarantineMarks(fd, path, options.partitionRoot, options.storesStateDir);
    const trust = start === 0 && options.until === undefined && options.partitionRoot !== undefined && options.trust !== undefined ? prefixTrustFor({
      ...options.trust,
      fd,
      path,
      partitionRoot: options.partitionRoot,
      storesStateDir: options.storesStateDir
    }) : null;
    const chunk = Buffer.alloc(Math.min(READ_CHUNK_BYTES, Math.max(size - start, 1)));
    let consumed = start;
    let position = start;
    let carry = [];
    let carried = 0;
    let oversized = false;
    const overlong = () => {
      diagnostics.push({
        kind: "corrupt-line",
        offset: consumed,
        reason: `line is longer than the ${STORE_LINE_CAP_BYTES}-byte line-size cap`
      });
    };
    let held = false;
    while (!held && position < size) {
      const n = readSync6(fd, chunk, 0, Math.min(chunk.length, size - position), position);
      if (n === 0)
        break;
      const base = position;
      trust?.feed(base, chunk.subarray(0, n));
      position += n;
      let cursor = 0;
      while (cursor < n) {
        const end = chunk.subarray(0, n).indexOf(NEWLINE2, cursor);
        if (end === -1) {
          if (!oversized) {
            carry.push(Buffer.from(chunk.subarray(cursor, n)));
            carried += n - cursor;
            if (carried >= STORE_LINE_CAP_BYTES) {
              oversized = true;
              carry = [];
              carried = 0;
            }
          }
          break;
        }
        const lineEnd = base + end + 1;
        if (oversized) {
          overlong();
          oversized = false;
        } else if (carried + (end - cursor) + 1 > STORE_LINE_CAP_BYTES) {
          overlong();
        } else {
          carry.push(chunk.subarray(cursor, end));
          const text = Buffer.concat(carry).toString("utf8");
          const trusted = trust !== null && lineEnd <= trust.confirmedUntil();
          trust?.count(trusted);
          if (trusted && options.passOver?.(text, shardDevice) === true) {
            carry = [];
            carried = 0;
            consumed = lineEnd;
            cursor = end + 1;
            continue;
          }
          const outcome = readLine(text, consumed, lineEnd - consumed, lineEnd === size, shardDevice, options.partitionRoot, trusted);
          if (outcome.kind === "hold") {
            held = true;
            break;
          }
          if (outcome.kind === "diagnostic")
            diagnostics.push(outcome.diagnostic);
          if (outcome.kind === "record") {
            if (outcome.compaction !== null)
              compactions.push(outcome.compaction);
            const record = marks.record(outcome.record);
            handed += 1;
            if (record.bodyState === "pending" && record.quarantined !== true)
              pending += 1;
            onRecord(record);
          }
        }
        carry = [];
        carried = 0;
        consumed = lineEnd;
        cursor = end + 1;
      }
    }
    if (!held && oversized) {
      overlong();
      consumed = position;
    }
    trust?.finish({ clean: diagnostics.length === 0, nextOffset: consumed, size });
    return {
      diagnostics: marks.diagnostics(diagnostics),
      compactions,
      nextOffset: consumed,
      pendingTailBytes: size - consumed,
      size,
      records: handed,
      pending
    };
  } finally {
    closeSync12(fd);
  }
}
var NEWLINE2 = 10, READ_CHUNK_BYTES;
var init_scan = __esm(() => {
  init_layout();
  init_blob_read();
  init_envelope();
  init_ids();
  init_layout();
  init_prefix_format();
  init_prefix_trust();
  init_quarantine_read();
  init_safe_fs();
  init_torn_line();
  READ_CHUNK_BYTES = VERIFIED_PREFIXES_BLOCK_BYTES;
});

// src/core/store-engine/reads.ts
import { readdirSync as readdirSync3 } from "node:fs";
import { join as join21, posix as posix9 } from "node:path";
function compareKeys2(a, b) {
  return a < b ? -1 : a > b ? 1 : 0;
}
function entries(dir) {
  try {
    return readdirSync3(dir, { withFileTypes: true });
  } catch (err) {
    if (err.code === "ENOENT")
      return [];
    throw err;
  }
}
function listIn(partitionRoot, ref) {
  const segments = ref.ledger === undefined ? [ref.stream] : [ref.stream, ref.ledger];
  if (ref.ledger !== undefined && !LEDGER_NAME_RE.test(ref.ledger))
    return [];
  const streamDir = join21(partitionRoot, ...segments);
  const out = [];
  for (const deviceEntry of entries(streamDir)) {
    if (!deviceEntry.isDirectory() || !isReadableDeviceDir(deviceEntry.name))
      continue;
    for (const file of entries(join21(streamDir, deviceEntry.name))) {
      if (!(file.isFile() || file.isSymbolicLink()) || !isShardFileName(file.name))
        continue;
      out.push({
        device: deviceEntry.name,
        rel: posix9.join(...segments, deviceEntry.name, file.name),
        path: join21(streamDir, deviceEntry.name, file.name)
      });
    }
  }
  return out.toSorted((a, b) => compareKeys2(a.rel, b.rel));
}
function assertRef(ref) {
  const problem = streamRefProblem(ref);
  if (problem !== null)
    throw new TypeError(`a stream reference ${problem}`);
}
function assertRange(options) {
  for (const name of ["offset", "until"]) {
    const value = options?.[name];
    if (value !== undefined && (!Number.isSafeInteger(value) || value < 0)) {
      throw new TypeError(`${name} must be a nonnegative integer`);
    }
  }
}
function listShardFiles(partitionRoot, ref) {
  assertPaths([{ name: "partitionRoot", value: partitionRoot }]);
  assertRef(ref);
  return listIn(partitionRoot, ref);
}
function pathScanOptions(path, options) {
  const fields = [{ name: "path", value: path }];
  if (options?.partitionRoot !== undefined) {
    fields.push({ name: "partitionRoot", value: options.partitionRoot });
  }
  if (options?.storesStateDir !== undefined) {
    fields.push({ name: "storesStateDir", value: options.storesStateDir });
  }
  assertPaths(fields);
  assertRange(options);
  const trust = options?.trust;
  let scanTrust;
  if (trust !== undefined) {
    const state = resourceState(trust.resources);
    if (trust.prefixTrust === "persistent" && options?.storesStateDir === undefined) {
      throw new TypeError("persistent prefix trust needs storesStateDir");
    }
    if (trust.prefixTrust === "once" || trust.prefixTrust === "persistent") {
      scanTrust = { state, mode: trust.prefixTrust, keeps: true };
    } else if (trust.prefixTrust !== "off") {
      throw new TypeError("prefixTrust must be off, once or persistent");
    }
  }
  return {
    ...options?.offset !== undefined ? { offset: options.offset } : {},
    ...options?.until !== undefined ? { until: options.until } : {},
    ...options?.partitionRoot !== undefined ? { partitionRoot: options.partitionRoot } : {},
    ...options?.storesStateDir !== undefined ? { storesStateDir: options.storesStateDir } : {},
    ...scanTrust !== undefined ? { trust: scanTrust } : {},
    ...options?.passOver !== undefined ? { passOver: options.passOver } : {}
  };
}
function scanShardFile(path, options, onRecord) {
  const scan = pathScanOptions(path, options);
  if (typeof onRecord !== "function")
    throw new TypeError("onRecord must be a function");
  return scanFile(path, scan, onRecord);
}
function collect(scan) {
  const records = [];
  const result = scan((record) => {
    records.push(record);
  });
  return {
    records,
    diagnostics: result.diagnostics,
    compactions: result.compactions,
    nextOffset: result.nextOffset,
    pendingTailBytes: result.pendingTailBytes,
    size: result.size
  };
}
function readShardFile(path, options) {
  const scan = pathScanOptions(path, options);
  return collect((onRecord) => scanFile(path, scan, onRecord));
}
var init_reads = __esm(() => {
  init_layout();
  init_errors();
  init_hlc();
  init_layout();
  init_location();
  init_open();
  init_resources();
  init_scan();
});

// src/core/store-engine/retirement.ts
function isRetire(record) {
  const device = record.body["device"];
  return record.kind === DEVICE_RETIRE_KIND && record.body[AUTHORITY_FIELD] === "human" && typeof device === "string" && isValidDeviceId2(device);
}
function latestRetirements(records) {
  const out = new Map;
  for (const record of records.filter(isRetire).toSorted(compareRecords)) {
    out.set(record.body["device"], record);
  }
  return out;
}
var init_retirement = __esm(() => {
  init_layout();
  init_envelope();
  init_ids();
});

// src/core/store-engine/seen.ts
import { readFileSync as readFileSync13, statSync as statSync12 } from "node:fs";
import { join as join22, resolve as resolve15 } from "node:path";
function isPartitionName(value) {
  return STORE_PARTITIONS.includes(value);
}
function parseLedger(text) {
  const out = new Map;
  try {
    const parsed = JSON.parse(text);
    for (const [partition, rels] of Object.entries(parsed.shards ?? {})) {
      if (!isPartitionName(partition) || !Array.isArray(rels))
        continue;
      out.set(partition, new Set(rels.filter((r) => typeof r === "string")));
    }
  } catch {}
  return out;
}
function loadLedger(path) {
  try {
    return parseLedger(readFileSync13(path, "utf8"));
  } catch {
    return new Map;
  }
}
function seenLedgerPath(storesStateDir, storeId, root) {
  const key = rootKey(resolve15(root)).slice(0, 16);
  const name = SEEN_SHARDS_FILE.replace(/\.json$/, `-${key}.json`);
  return join22(deviceStateDirOf(storesStateDir, storeId), name);
}
function deviceOf(rel) {
  const parts = rel.split("/");
  return parts[parts.length - 2] ?? "";
}
function monthOfRel(rel) {
  return rel.slice(rel.lastIndexOf("/") + 1).slice(0, 7);
}
function retiredDevices(root, storesStateDir) {
  const sharedRoot = partitionDir(root, "shared");
  const records = [];
  try {
    for (const shard of listIn(sharedRoot, { stream: "settings" })) {
      try {
        scanFile(shard.path, { partitionRoot: sharedRoot, storesStateDir }, (r) => {
          if (r.bodyState !== "pending")
            records.push(r.record);
        });
      } catch {}
    }
  } catch {
    return new Set;
  }
  return new Set(latestRetirements(records).keys());
}
function applyChanges(root, ledger, changes) {
  const held = new Map;
  for (const change of changes) {
    let holds = held.get(change.partition);
    if (holds === undefined) {
      try {
        holds = readStoreId(partitionDir(root, change.partition)) !== null;
      } catch {
        holds = false;
      }
      held.set(change.partition, holds);
    }
    if (!holds)
      continue;
    const own = ledger.get(change.partition) ?? new Set;
    for (const rel of change.fresh)
      own.add(rel);
    for (const rel of change.expected)
      own.delete(rel);
    ledger.set(change.partition, own);
  }
}
function serialise2(ledger) {
  const shards = {};
  for (const [partition, rels] of [...ledger].toSorted(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)) {
    shards[partition] = [...rels].toSorted();
  }
  return `${JSON.stringify({ version: 1, shards }, null, 2)}
`;
}
function lockHolderStamp(path) {
  try {
    return statSync12(`${path}.lock`).mtimeMs;
  } catch {
    return null;
  }
}
function flushPending(state, lock, root, path) {
  const until = state.seenBusyUntil.get(path);
  if (until !== undefined && Date.now() < until)
    return;
  const queued = state.seenPending.get(path) ?? [];
  if (queued.length === 0)
    return;
  const holder = lockHolderStamp(path);
  try {
    lock.withLock(path, () => {
      const ledger = loadLedger(path);
      applyChanges(root, ledger, queued);
      publishText(path, serialise2(ledger));
    }, TRACK_LOCK_BUDGET_MS);
    state.seenPending.delete(path);
    state.seenBusyUntil.delete(path);
  } catch (err) {
    const after = lockHolderStamp(path);
    if (err?.code === "ELOCKED" && holder !== null && after === holder && Date.now() - after >= TRACK_LOCK_BUDGET_MS) {
      state.seenBusyUntil.set(path, Date.now() + TRACK_BACKOFF_MS);
    }
  }
}
function trackSeenShards(state, lock, args) {
  const path = seenLedgerPath(args.storesStateDir, args.storeId, args.root);
  const seen = new Set(loadLedger(path).get(args.partition) ?? []);
  for (const change of state.seenPending.get(path) ?? []) {
    if (change.partition !== args.partition)
      continue;
    for (const rel of change.fresh)
      seen.add(rel);
    for (const rel of change.expected)
      seen.delete(rel);
  }
  const present = new Set(args.listed);
  const fresh = args.listed.filter((rel) => !seen.has(rel));
  let missing = [...seen].filter((rel) => rel.startsWith(args.scope.prefix) && !present.has(rel) && (args.scope.device === undefined || deviceOf(rel) === args.scope.device) && (args.scope.month === undefined || args.scope.month(monthOfRel(rel))));
  let expected = missing.filter((rel) => args.replaced.has(rel));
  missing = missing.filter((rel) => !args.replaced.has(rel));
  if (missing.length > 0) {
    const retired = retiredDevices(args.root, args.storesStateDir);
    expected = [...expected, ...missing.filter((rel) => retired.has(deviceOf(rel)))];
    missing = missing.filter((rel) => !retired.has(deviceOf(rel)));
  }
  if (args.record) {
    if (fresh.length > 0 || expected.length > 0) {
      const queued = state.seenPending.get(path) ?? [];
      queued.push({ partition: args.partition, fresh, expected });
      if (queued.length > SEEN_PENDING_MAX)
        queued.splice(0, queued.length - SEEN_PENDING_MAX);
      state.seenPending.set(path, queued);
    }
    flushPending(state, lock, args.root, path);
  }
  return missing.toSorted();
}
var TRACK_LOCK_BUDGET_MS = 500, TRACK_BACKOFF_MS = 1e4, SEEN_PENDING_MAX = 1000;
var init_seen = __esm(() => {
  init_layout();
  init_atomic();
  init_retirement();
  init_reads();
  init_scan();
  init_identity();
  init_layout();
});

// src/core/store-engine/stream.ts
class CallerThrow {
  cause;
  constructor(cause) {
    this.cause = cause;
  }
}
function fromCaller(fn) {
  try {
    return fn();
  } catch (err) {
    throw new CallerThrow(err);
  }
}
function monthOf(rel) {
  return rel.slice(rel.lastIndexOf("/") + 1).slice(0, 7);
}
function streamPrefix(ref) {
  return ref.ledger !== undefined ? `${ref.stream}/${ref.ledger}` : ref.stream;
}
function replacedShards(compactions) {
  const out = new Set;
  for (const compaction of compactions)
    for (const rel of compaction.replaces)
      out.add(rel);
  return out;
}
function hasGap(pass) {
  return pass.gapPending > 0 || pass.diagnostics.some((d) => d.torn !== true && d.quarantined !== true);
}
function scanKeeping(state, resources, path, partitionRoot, options, until, hint) {
  const records = [];
  let anyPending = 0;
  const mode = state.prefixTrust;
  const key = storeFloorKey({
    root: state.root,
    storesStateDir: state.storesStateDir,
    storeId: state.storeId
  });
  let newest = null;
  const scan = scanFile(path, {
    partitionRoot,
    storesStateDir: state.storesStateDir,
    ...until !== undefined ? { until } : {},
    ...mode === "off" ? {} : {
      trust: {
        state: resources,
        mode,
        keeps: mode === "once" || state.mode === "read-write"
      }
    }
  }, (record) => {
    const clock = parseHlc(record.record.hlc);
    if (clock !== null && (newest === null || compareHlc(clock, newest) > 0)) {
      newest = clock;
      raiseFloor(resources, key, clock);
    }
    const kept = fromCaller(() => {
      options.checkpoint?.();
      hint.rows += 1;
      if (hint.rows % GC_HINT_EVERY === 0)
        state.onGcHint?.();
      return options.keep === undefined || options.keep(record.record);
    });
    if (record.bodyState === "pending")
      anyPending += 1;
    if (kept)
      records.push(record);
  });
  return {
    records,
    compactions: scan.compactions,
    diagnostics: scan.diagnostics,
    gapPending: scan.pending,
    anyPending
  };
}
function readStreamRecords(handle, partition, ref, options = {}) {
  const live = liveHandle(handle);
  const state = live.handle;
  if (!isPartition(partition) || !state.held.has(partition)) {
    throw new PartitionUnavailableError(partition, state.root);
  }
  const problem = streamRefProblem(ref);
  if (problem !== null)
    throw new TypeError(`a stream reference ${problem}`);
  const partitionRoot = partitionDir(state.root, partition);
  const records = [];
  const unreadable = [];
  const pendingBlobs = [];
  let shards;
  try {
    shards = listIn(partitionRoot, ref);
  } catch {
    return {
      records,
      unreadable: [streamPrefix(ref)],
      skippedPending: false,
      pendingBlobs: [],
      pendingKinds: new Map
    };
  }
  options.onListing?.(shards.map((shard) => shard.rel));
  const compactions = [];
  let skippedPending = false;
  const pendingKinds = new Map;
  const seenBlobs = new Set;
  const hint = { rows: 0 };
  for (const shard of shards) {
    if (options.device !== undefined && shard.device !== options.device)
      continue;
    if (options.month !== undefined && !options.month(monthOf(shard.rel)))
      continue;
    const until = options.until?.get(shard.rel);
    if (options.until !== undefined && until === undefined)
      continue;
    options.checkpoint?.();
    let pass;
    try {
      pass = scanKeeping(state, live.resources, shard.path, partitionRoot, options, until, hint);
    } catch (err) {
      if (err instanceof CallerThrow)
        throw err.cause;
      unreadable.push(shard.rel);
      continue;
    }
    if (pass.diagnostics.some((d) => d.kind === "not-a-file")) {
      unreadable.push(shard.rel);
      continue;
    }
    if (hasGap(pass))
      unreadable.push(shard.rel);
    compactions.push(...pass.compactions);
    for (const entry of pass.records) {
      if (entry.bodyState !== "pending") {
        records.push(entry.record);
        continue;
      }
      skippedPending = true;
      pendingKinds.set(entry.record.kind, (pendingKinds.get(entry.record.kind) ?? 0) + 1);
      const sha = entry.record.body[BLOB_REF_KEY];
      if (!seenBlobs.has(sha)) {
        seenBlobs.add(sha);
        pendingBlobs.push(sha);
      }
    }
  }
  const gone = trackSeenShards(live.resources, state.lock ?? NO_LOCK, {
    storesStateDir: state.storesStateDir,
    root: state.root,
    storeId: state.storeId,
    partition,
    scope: {
      prefix: `${streamPrefix(ref)}/`,
      ...options.device !== undefined ? { device: options.device } : {},
      ...options.month !== undefined ? { month: options.month } : {}
    },
    listed: shards.map((shard) => shard.rel),
    replaced: replacedShards(compactions),
    record: state.recordSeen
  });
  return {
    records,
    unreadable: [...unreadable, ...gone],
    skippedPending,
    pendingBlobs,
    pendingKinds
  };
}
var NO_LOCK;
var init_stream = __esm(() => {
  init_layout();
  init_errors();
  init_hlc();
  init_layout();
  init_open();
  init_reads();
  init_resources();
  init_scan();
  init_seen();
  NO_LOCK = {
    withLock: (_target, fn) => fn(),
    processLockHeld: () => false,
    awaitProcessLock: () => {},
    processId: 0
  };
});

// src/core/store-engine/index.ts
var init_store_engine = __esm(() => {
  init_append();
  init_blob_write();
  init_clock();
  init_envelope();
  init_errors();
  init_layout();
  init_hlc();
  init_ids();
  init_init();
  init_record_build();
  init_layout();
  init_open();
  init_prefix_format();
  init_prepare();
  init_reads();
  init_resources();
  init_retirement();
  init_stream();
  init_torn_line();
  init_relocation();
});

// src/core/store/compare.ts
function compareCodeUnits(a, b) {
  if (a === b)
    return 0;
  return a < b ? -1 : 1;
}

// src/core/store/device-retirement.ts
var init_device_retirement = __esm(() => {
  init_store_engine();
  init_store_engine();
});

// src/core/store/gc-hint.ts
function gcHint() {
  const runtime = globalThis.Bun;
  runtime?.gc(true);
}
function gcHintTick() {
  counted += 1;
  if (counted % GC_HINT_EVERY === 0)
    gcHint();
}
var counted = 0;
var init_gc_hint = __esm(() => {
  init_store_engine();
});

// src/core/store/safe-fs.ts
import {
  closeSync as closeSync13,
  constants as constants7,
  fstatSync as fstatSync12,
  lstatSync as lstatSync8,
  openSync as openSync10,
  readlinkSync as readlinkSync4,
  realpathSync as realpathSync7,
  unlinkSync as unlinkSync6
} from "node:fs";
import { basename as basename11, dirname as dirname17, isAbsolute as isAbsolute10, join as join23, relative as relative9, resolve as resolve16, sep as sep7 } from "node:path";
function errnoCode4(err) {
  return err?.code;
}
function lstatOrNull3(path) {
  try {
    return lstatSync8(path);
  } catch (err) {
    if (errnoCode4(err) === "ENOENT")
      return null;
    throw err;
  }
}
function hasVaultStoreName2(path) {
  const name = basename11(path);
  return process.platform === "win32" || process.platform === "darwin" ? name.toLowerCase() === STORE_VAULT_DIR : name === STORE_VAULT_DIR;
}
function aliasHops2(root) {
  const hops = [];
  let at = root;
  for (let i = 0;i < ALIAS_HOPS_MAX2; i++) {
    let target;
    try {
      if (!lstatSync8(at).isSymbolicLink())
        break;
      target = readlinkSync4(at);
    } catch {
      break;
    }
    at = resolve16(dirname17(at), target);
    hops.push(at);
  }
  return hops;
}
function vaultStoreFolders2(root, partitionFolders) {
  if (hasVaultStoreName2(root))
    return [root, ...partitionFolders];
  const reserved = aliasHops2(root).find(hasVaultStoreName2);
  if (reserved !== undefined)
    return [reserved, ...partitionFolders];
  let real;
  try {
    real = realpathSync7(root);
  } catch {
    return [];
  }
  return hasVaultStoreName2(real) ? [...partitionFolders] : [];
}
function firstLinkedFolder2(folders) {
  return folders.find((folder) => lstatOrNull3(folder)?.isSymbolicLink() === true) ?? null;
}
function isRealDirBelowPartition2(partitionRoot, dir) {
  const rel = relative9(partitionRoot, dir);
  if (rel === ".." || rel.startsWith(`..${sep7}`) || isAbsolute10(rel))
    return false;
  let current = partitionRoot;
  for (const part of rel === "" ? [] : rel.split(sep7)) {
    current = join23(current, part);
    const stat = lstatOrNull3(current);
    if (stat === null || stat.isSymbolicLink() || !stat.isDirectory())
      return false;
  }
  return true;
}
function openRegularFileForRead2(path, partitionRoot) {
  if (!lstatSync8(path).isFile())
    return null;
  let fd;
  try {
    fd = openSync10(path, constants7.O_RDONLY | NO_FOLLOW3 | NON_BLOCK2);
  } catch (err) {
    if (errnoCode4(err) === "ELOOP")
      return null;
    throw err;
  }
  let keep = false;
  try {
    const opened = fstatSync12(fd, { bigint: true });
    keep = opened.isFile() && (NO_FOLLOW3 !== 0 || nameIsOpenedFile2(path, opened)) && (partitionRoot === undefined || isRealDirBelowPartition2(partitionRoot, dirname17(path.toString())));
  } finally {
    if (!keep)
      closeSync13(fd);
  }
  return keep ? fd : null;
}
function lstatBigOrNull2(path) {
  try {
    return lstatSync8(path, { bigint: true });
  } catch (err) {
    if (errnoCode4(err) === "ENOENT")
      return null;
    throw err;
  }
}
function nameIsOpenedFile2(path, opened) {
  const now = lstatBigOrNull2(path);
  return now !== null && !now.isSymbolicLink() && sameDevIno(now, opened);
}
var ALIAS_HOPS_MAX2 = 40, VAULT_STORE_LINK_WHY2, NO_FOLLOW3, NON_BLOCK2;
var init_safe_fs2 = __esm(() => {
  init_fs();
  init_fs();
  init_store_engine();
  VAULT_STORE_LINK_WHY2 = "is a link (or a junction), and the vault's brain store folder and its partition folders, " + "which the vault's sync fills, are never opened or written through a link: records would " + "go wherever it leads";
  NO_FOLLOW3 = constants7.O_NOFOLLOW ?? 0;
  NON_BLOCK2 = constants7.O_NONBLOCK ?? 0;
});

// src/core/store/relocation-target.ts
import { readFileSync as readFileSync14 } from "node:fs";
import { join as join24 } from "node:path";
function isOffsetMap2(value) {
  if (typeof value !== "object" || value === null || Array.isArray(value))
    return false;
  return Object.values(value).every((n) => typeof n === "number" && Number.isSafeInteger(n) && n >= 0);
}
function isMarker2(value) {
  if (typeof value !== "object" || value === null || Array.isArray(value))
    return false;
  const v = value;
  return isUlid(v["store_id"]) && typeof v["to"] === "string" && v["to"] !== "" && typeof v["device"] === "string" && v["device"] !== "" && typeof v["at"] === "string" && isOffsetMap2(v["files"]);
}
function readRelocationMarker2(root) {
  const path = join24(root, STORE_RELOCATED_FILE);
  let text;
  try {
    text = readFileSync14(path, "utf8");
  } catch (err) {
    const code = err.code;
    if (code === "ENOENT" || code === "ENOTDIR")
      return { kind: "absent" };
    return { kind: "unreadable", path, why: `cannot be read (${code ?? String(err)})` };
  }
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    return { kind: "unreadable", path, why: "is not valid JSON" };
  }
  if (!isMarker2(parsed)) {
    return { kind: "unreadable", path, why: "is not a relocation marker this release can read" };
  }
  return { kind: "valid", marker: parsed };
}
function relocationOf2(root, storeId) {
  const read = readRelocationMarker2(root);
  if (read.kind === "absent")
    return { kind: "none" };
  if (read.kind === "unreadable")
    return { kind: "unreadable", marker: read.path, why: read.why };
  if (read.marker.store_id !== storeId)
    return { kind: "none" };
  const to = read.marker.to;
  const ids = new Set;
  const held = new Set;
  for (const partition of STORE_PARTITIONS) {
    const id = identityAt2(join24(to, partition, STORE_IDENTITY_FILE));
    if (id === null)
      continue;
    ids.add(id);
    if (id === storeId)
      held.add(partition);
  }
  if (ids.size === 1 && ids.has(storeId))
    return { kind: "moved", to, held };
  const found = ids.size === 0 ? "no brain store" : `another brain store (${[...ids].join(", ")})`;
  return { kind: "unavailable", to, found };
}
function followRelocation2(root, storeId) {
  const first = relocationOf2(root, storeId);
  if (first.kind === "none")
    return first;
  if (first.kind !== "moved")
    return { kind: "refused", root, state: first };
  if (first.to === root)
    return { kind: "none" };
  const onward = relocationOf2(first.to, storeId);
  if (onward.kind === "unavailable" || onward.kind === "unreadable") {
    return { kind: "refused", root: first.to, state: onward };
  }
  if (onward.kind === "moved" && onward.to !== first.to) {
    return {
      kind: "refused",
      root,
      state: {
        kind: "unavailable",
        to: first.to,
        found: `a copy of the store whose own relocation marker points on to ${onward.to}`
      }
    };
  }
  return first;
}
function storeIdsAt(root) {
  const ids = new Set;
  for (const partition of STORE_PARTITIONS) {
    const id = identityAt2(join24(root, partition, STORE_IDENTITY_FILE));
    if (id !== null)
      ids.add(id);
  }
  return ids;
}
function identityAt2(path) {
  let text;
  try {
    text = readFileSync14(path, "utf8");
  } catch (err) {
    return err.code === "ENOENT" ? null : "unreadable";
  }
  try {
    const id = JSON.parse(text).store_id;
    return isUlid(id) ? id : "unreadable";
  } catch {
    return "unreadable";
  }
}
var init_relocation_target = __esm(() => {
  init_store_engine();
  init_store_engine();
});

// src/core/store/store-paths.ts
import { existsSync as existsSync6, lstatSync as lstatSync9, statSync as statSync13 } from "node:fs";
import { isAbsolute as isAbsolute11, join as join25, normalize, posix as posix10, resolve as resolve17, win32 as win328 } from "node:path";
function pathsFor3(platform) {
  return platform === "win32" ? win328 : posix10;
}
function expandHome2(value, source) {
  const paths = pathsFor3(source.platform);
  if (value === "~")
    return source.home;
  if (value.startsWith("~/") || source.platform === "win32" && value.startsWith("~\\")) {
    return paths.join(source.home, value.slice(2));
  }
  return value;
}
function defaultStoreRoot(source = processDirsEnv()) {
  return pathsFor3(source.platform).join(dataBaseDir2(source), APP_DIR_NAME, STORE_DEFAULT_DIR);
}
function vaultStoreRoot(vault, platform = process.platform) {
  return pathsFor3(platform).join(vault, STORE_VAULT_DIR);
}
function samePath(a, b, platform) {
  return isPathInside(a, b, platform) && isPathInside(b, a, platform);
}
function reservedFolderLeadsIntoVault(vault, platform) {
  const reserved = resolveLinks(vaultStoreRoot(vault, platform), platform);
  const real = resolveLinks(vault, platform);
  if (!isPathInside(reserved, real, platform))
    return null;
  return samePath(reserved, vaultStoreRoot(real, platform), platform) ? null : reserved;
}
function isVaultStoreRoot(root, vault, platform) {
  const reserved = vaultStoreRoot(vault, platform);
  const match = samePath(root, reserved, platform) || samePath(resolveLinks(root, platform), resolveLinks(reserved, platform), platform);
  return match && reservedFolderLeadsIntoVault(vault, platform) === null;
}
function storeRootForbiddenInVault(root, vault, platform) {
  return isPathInsideResolved(root, vault, platform) && !isVaultStoreRoot(root, vault, platform);
}
function externalStoreState(root, platform, exists) {
  const paths = pathsFor3(platform);
  if (!STORE_PARTITIONS.some((p) => exists(paths.join(root, p, STORE_IDENTITY_FILE)))) {
    return "none";
  }
  if (!exists(paths.join(root, STORE_RELOCATED_FILE)))
    return "active";
  if (platform !== process.platform)
    return "moved";
  const read = readRelocationMarker2(root);
  if (read.kind === "unreadable")
    return "unreadable";
  if (read.kind === "absent")
    return "moved";
  const ids = storeIdsAt(root);
  if (ids.size === 0 || ids.has(read.marker.store_id) || ids.has("unreadable"))
    return "moved";
  return "active";
}
function holdsMovedStore(dest, storeId) {
  const ids = storeIdsAt(dest);
  return ids.size === 1 && ids.has(storeId);
}
function hostExists(platform) {
  return platform === process.platform ? (path) => existsSync6(path) : () => false;
}
function resolveStoreRoot(source) {
  const paths = pathsFor3(source.platform);
  const env = source.env[STORE_ROOT_ENV]?.trim();
  const configured = source.config[STORE_ROOT_CONFIG_KEY]?.trim();
  let resolved;
  if (env) {
    resolved = {
      root: paths.resolve(expandHome2(env, source)),
      origin: "env",
      placement: "external",
      relocationPending: false
    };
  } else if (configured) {
    const expanded = expandHome2(configured, source);
    const root = paths.isAbsolute(expanded) ? paths.normalize(expanded) : paths.resolve(paths.dirname(source.configPath), expanded);
    resolved = { root, origin: "config", placement: "external", relocationPending: false };
  } else {
    resolved = defaultRoot(source);
  }
  if (source.vault !== null && source.vault.trim() !== "") {
    const vault = expandHome2(source.vault.trim(), source);
    if (storeRootForbiddenInVault(resolved.root, vault, source.platform)) {
      throw new StoreRootInsideVaultError(resolved.root, vault, resolved.origin, reservedFolderLeadsIntoVault(vault, source.platform));
    }
    if (resolved.origin !== "default" && isVaultStoreRoot(resolved.root, vault, source.platform)) {
      resolved = { ...resolved, placement: "vault" };
    }
  }
  return resolved;
}
function defaultRoot(source) {
  const external = defaultStoreRoot(source);
  const vault = source.vault?.trim() ?? "";
  if (vault === "") {
    return { root: external, origin: "default", placement: "external", relocationPending: false };
  }
  const exists = source.exists ?? hostExists(source.platform);
  const state = externalStoreState(external, source.platform, exists);
  if (state === "active") {
    return { root: external, origin: "default", placement: "external", relocationPending: true };
  }
  if (state === "unreadable") {
    return { root: external, origin: "default", placement: "external", relocationPending: false };
  }
  const inVault = vaultStoreRoot(pathsFor3(source.platform).resolve(expandHome2(vault, source)), source.platform);
  if (state === "moved" && source.platform === process.platform) {
    const marker = readRelocationMarker2(external);
    if (marker.kind === "valid" && samePath(resolveLinks(marker.marker.to, source.platform), resolveLinks(inVault, source.platform), source.platform) && !holdsMovedStore(marker.marker.to, marker.marker.store_id)) {
      return { root: external, origin: "default", placement: "external", relocationPending: false };
    }
  }
  return { root: inVault, origin: "default", placement: "vault", relocationPending: false };
}
function resolveConfiguredStoreRoot(configPath, vault, dirs = processDirsEnv()) {
  const path = configPath ?? defaultConfigPath();
  return resolveStoreRoot({
    ...dirs,
    config: discoverConfig(path).data,
    configPath: path,
    vault: vault === undefined ? resolveVault(path) : vault
  });
}
function configuredStoreStamp() {
  const path = defaultConfigPath();
  const config = fileStampNow(path) ?? "absent";
  let vault;
  try {
    vault = resolveVault(path, { discovery: { path, exists: false, data: {} } }) ?? "";
  } catch {
    vault = "unresolved";
  }
  return [processDirsEnv().env[STORE_ROOT_ENV] ?? "", path, config, vault].join("\x00");
}
function fileStampNow(path) {
  const readAtMs = Date.now();
  try {
    const stat = statSync13(path, { bigint: true, throwIfNoEntry: false });
    return stat === undefined ? null : stampKey(stat, readAtMs);
  } catch {
    return null;
  }
}
function stateDirsOf(store) {
  const { deviceStateDir, storeId } = store;
  if (deviceStateDir === undefined || storeId === undefined)
    return;
  const paths = pathsFor3(process.platform);
  return paths.basename(deviceStateDir) === storeId ? { storesStateDir: paths.dirname(deviceStateDir) } : undefined;
}
function storesStateDir(source = processDirsEnv()) {
  if ("storesStateDir" in source)
    return source.storesStateDir;
  return pathsFor3(source.platform).join(stateBaseDir2(source), APP_DIR_NAME, STORE_STATE_DIR);
}
function deviceStateDirFor(storeId, source = processDirsEnv()) {
  if (!isUlid(storeId))
    throw new Error(`store id "${storeId}" is not a ULID`);
  const platform = "platform" in source ? source.platform : process.platform;
  return pathsFor3(platform).join(storesStateDir(source), storeId);
}
function dualWriteStatusPath(source = processDirsEnv()) {
  return pathsFor3(source.platform).join(storesStateDir(source), DUAL_WRITE_STATUS_FILE);
}
function nativeStorePath(path) {
  const fullyQualified = process.platform !== "win32" || /^(?:[A-Za-z]:\\|\\\\[^\\]+\\[^\\]+)/.test(path);
  const plain = !path.split(/[\\/]/).some((part) => part === "." || part === "..");
  return isAbsolute11(path) && normalize(path) === path && fullyQualified && plain ? path : resolve17(path);
}
function blobPath2(partitionRoot, sha) {
  if (!SHA256_RE3.test(sha))
    throw new Error(`"${sha}" is not a sha256 hex digest`);
  return join25(partitionRoot, STORE_BLOBS_DIR, sha.slice(0, 2), sha);
}
function lstatIdentity(path) {
  const st = lstatSync9(path, { bigint: true });
  return `${st.dev}:${st.ino}:${st.size}:${st.mtimeNs}:${st.ctimeNs}`;
}
function blobStamp(partitionRoot, sha) {
  try {
    const blob = lstatIdentity(blobPath2(partitionRoot, sha));
    const folder = lstatIdentity(join25(partitionRoot, STORE_BLOBS_DIR, sha.slice(0, 2)));
    return `${blob};${folder}`;
  } catch {
    return "absent";
  }
}
function pendingBlobStampLines(root, identities) {
  let lines = "";
  for (const identity of identities.toSorted()) {
    const slashAt = identity.indexOf("/");
    const partition = identity.slice(0, slashAt);
    const sha = identity.slice(slashAt + 1);
    const stamp = blobStamp(partitionDir(root, partition), sha);
    if (stamp === "absent")
      lines += `blob ${identity}=absent
`;
    else
      return null;
  }
  return lines;
}
var StoreRootInsideVaultError, LEDGER_NAME_RE2, SHA256_RE3;
var init_store_paths = __esm(() => {
  init_config();
  init_fs();
  init_paths();
  init_platform_dirs2();
  init_constants();
  init_store_engine();
  init_fs();
  init_store_engine();
  init_relocation_target();
  StoreRootInsideVaultError = class StoreRootInsideVaultError extends Error {
    root;
    vault;
    setting;
    origin;
    constructor(root, vault, origin, linkedTo = null) {
      const setting = origin === "env" ? `the ${STORE_ROOT_ENV} environment variable` : origin === "config" ? `\`${STORE_ROOT_CONFIG_KEY}\` in the machine config` : "the default store root";
      const remedy = origin === "default" ? `set \`${STORE_ROOT_CONFIG_KEY}\` in the machine config to a directory outside the vault` : `change ${setting} to a directory outside the vault, or remove it to use the default ` + `(the vault's ${STORE_VAULT_DIR}/ folder)`;
      const linked = linkedTo === null ? "" : `the vault's ${STORE_VAULT_DIR}/ folder is a link to ${linkedTo}, another place in ` + "the vault, so it is not the reserved folder (replace the link with a folder); ";
      super(`the brain store root ${root} (from ${setting}) is inside the vault ${vault}; ${linked}` + `the only store root allowed inside the vault is its ${STORE_VAULT_DIR}/ folder: ${remedy}.`);
      this.name = "StoreRootInsideVaultError";
      this.root = root;
      this.vault = vault;
      this.setting = setting;
      this.origin = origin;
    }
  };
  LEDGER_NAME_RE2 = /^[a-z0-9][a-z0-9-]{0,63}$/;
  SHA256_RE3 = /^[0-9a-f]{64}$/;
});

// src/core/store/blobs.ts
var NO_LINK_CODES2;
var init_blobs = __esm(() => {
  init_store_engine();
  init_integrity();
  init_store_engine();
  init_safe_fs2();
  init_store_paths();
  NO_LINK_CODES2 = new Set([
    "EPERM",
    "ENOTSUP",
    "EOPNOTSUPP",
    "ENOSYS",
    "EXDEV",
    "EMLINK"
  ]);
});

// src/core/store/clock-floor.ts
function legacyStoreResources() {
  return legacyResources;
}
function legacyFloorStore(storeRoot, dirs) {
  const root = nativeStorePath(storeRoot);
  const ids = [...storeIdsAt(root)];
  if (ids.length !== 1 || !isUlid(ids[0]))
    return null;
  return {
    root,
    storesStateDir: nativeStorePath(storesStateDir(dirs)),
    storeId: ids[0]
  };
}
function noteRootClock(root, clock) {
  const known = rootFloors.get(root);
  const copy = Object.freeze({ physical: clock.physical, counter: clock.counter });
  rootFloors.set(root, known === undefined ? copy : maxHlc(known, copy));
}
function observedClockFloor2(storeRoot, dirs) {
  const byRoot = rootFloors.get(nativeStorePath(storeRoot)) ?? null;
  const store = legacyFloorStore(storeRoot, dirs);
  const byStore = store === null ? null : observedClockFloor(legacyResources, store);
  if (byRoot === null)
    return byStore;
  return byStore === null ? byRoot : maxHlc(byRoot, byStore);
}
var legacyResources, rootFloors;
var init_clock_floor = __esm(() => {
  init_store_engine();
  init_relocation_target();
  init_store_paths();
  legacyResources = createStoreResources();
  rootFloors = new Map;
});

// src/core/store/ulid.ts
import { createHash as createHash7, randomBytes as randomBytes4 } from "node:crypto";
function encodeTime(time) {
  let out = "";
  let rest = time;
  for (let i = 0;i < TIME_CHARS; i++) {
    out = ALPHABET[rest % 32] + out;
    rest = Math.floor(rest / 32);
  }
  return out;
}
function freshRandom() {
  const bytes = randomBytes4(RANDOM_CHARS);
  return Array.from(bytes, (byte) => byte % 32);
}
function increment(digits) {
  for (let i = digits.length - 1;i >= 0; i--) {
    if (digits[i] < 31) {
      digits[i] += 1;
      return true;
    }
    digits[i] = 0;
  }
  return false;
}
function newUlid(nowMs = Date.now()) {
  const time = Math.min(MAX_TIME, Math.max(0, Math.floor(nowMs)));
  if (time === lastTime) {
    if (!increment(lastRandom)) {
      lastTime += 1;
      lastRandom = freshRandom();
    }
  } else {
    lastTime = time;
    lastRandom = freshRandom();
  }
  return encodeTime(lastTime) + lastRandom.map((d) => ALPHABET[d]).join("");
}
var ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ", TIME_CHARS = 10, RANDOM_CHARS = 16, MAX_TIME, lastTime = -1, lastRandom;
var init_ulid = __esm(() => {
  MAX_TIME = 2 ** 48 - 1;
  lastRandom = [];
});

// src/core/store/envelope.ts
var init_envelope2 = __esm(() => {
  init_store_engine();
  init_ulid();
  init_store_engine();
});

// src/core/store/verified-prefixes.ts
function legacyPrefixTrust() {
  if (trusting)
    return { resources: legacyStoreResources(), prefixTrust: "persistent" };
  if (scopeResources !== null)
    return { resources: scopeResources, prefixTrust: "once" };
  return;
}
var trusting = false, scopeResources = null;
var init_verified_prefixes = __esm(() => {
  init_store_engine();
  init_clock_floor();
  init_store_engine();
});

// src/core/store/reader.ts
import { dirname as dirname18 } from "node:path";
function fileOptions(options) {
  const trust = legacyPrefixTrust();
  return {
    ...options.offset !== undefined ? { offset: options.offset } : {},
    ...options.until !== undefined ? { until: options.until } : {},
    ...options.partitionRoot !== undefined ? { partitionRoot: nativeStorePath(options.partitionRoot) } : {},
    storesStateDir: nativeStorePath(storesStateDir(options.dirs)),
    ...trust !== undefined ? { trust } : {}
  };
}
function receiver({ partitionRoot, dirs }) {
  if (partitionRoot === undefined)
    return () => {};
  const root = dirname18(nativeStorePath(partitionRoot));
  let store = null;
  let newest = null;
  return (hlc) => {
    const clock = parseHlc(hlc);
    const newer = clock !== null && (newest === null || compareHlc(clock, newest) > 0);
    if (newer) {
      newest = clock;
      noteRootClock(root, clock);
    }
    if (store === null && newest !== null) {
      store = legacyFloorStore(root, dirs);
      if (store !== null)
        noteObservedClock(legacyStoreResources(), store, newest);
    } else if (newer && store !== null)
      noteObservedClock(legacyStoreResources(), store, clock);
  };
}

class CallerThrow2 {
  cause;
  constructor(cause) {
    this.cause = cause;
  }
}
function fromCaller2(fn) {
  try {
    return fn();
  } catch (err) {
    throw new CallerThrow2(err);
  }
}
function rethrowCaller(err) {
  if (err instanceof CallerThrow2)
    throw err.cause;
}
function readShard2(path, options = {}) {
  if (options.partitionRoot === undefined)
    return readShardFile(nativeStorePath(path), fileOptions(options));
  const records = [];
  const scan = scanShard2(path, options, (record) => {
    records.push(record);
  });
  return {
    records,
    diagnostics: scan.diagnostics,
    compactions: scan.compactions,
    nextOffset: scan.nextOffset,
    pendingTailBytes: scan.pendingTailBytes,
    size: scan.size
  };
}
function scanShard2(path, options, onRecord) {
  const receive = receiver(options);
  const { passOver } = options;
  return scanShardFile(nativeStorePath(path), {
    ...fileOptions(options),
    ...passOver !== undefined ? {
      passOver: (text, shardDevice) => {
        const hlc = passOver(text, shardDevice);
        if (hlc === null)
          return false;
        receive(hlc);
        return true;
      }
    } : {}
  }, (record) => {
    receive(record.record.hlc);
    onRecord(record);
  });
}
function shardScanGap(scan) {
  return gapText(scan.pending, scan.diagnostics);
}
function gapText(pending, diagnostics) {
  const reasons = [];
  if (pending > 0) {
    reasons.push(pending === 1 ? "a record whose body is a blob that has not arrived yet" : `${pending} records whose bodies are blobs that have not arrived yet`);
  }
  for (const d of diagnostics) {
    if (d.torn === true || d.quarantined === true)
      continue;
    reasons.push(`${d.kind} at byte ${d.offset}: ${d.reason}`);
  }
  return reasons.length === 0 ? null : reasons.join("; ");
}
function replacedShards2(compactions) {
  const out = new Set;
  for (const compaction of compactions)
    for (const rel of compaction.replaces)
      out.add(rel);
  return out;
}
var init_reader = __esm(() => {
  init_store_engine();
  init_store_engine();
  init_blobs();
  init_clock_floor();
  init_envelope2();
  init_store_paths();
  init_verified_prefixes();
});

// src/core/store/shard-list.ts
function listShards2(partitionRoot, ref) {
  return listShardFiles(nativeStorePath(partitionRoot), ref);
}
var SHARD_FILE_RE2;
var init_shard_list = __esm(() => {
  init_paths();
  init_store_engine();
  init_store_engine();
  init_store_paths();
  SHARD_FILE_RE2 = new RegExp(`^\\d{4}-(0[1-9]|1[0-2])(\\.[a-z0-9][a-z0-9-]{0,39})?\\.${STORE_SHARD_EXT}$`);
});

// src/core/store/store-inspect.ts
import { readFileSync as readFileSync15, statSync as statSync14 } from "node:fs";
import { join as join26 } from "node:path";
function readStoreId2(dir) {
  let text;
  try {
    text = readFileSync15(join26(dir, STORE_IDENTITY_FILE), "utf8");
  } catch (err) {
    if (err.code === "ENOENT")
      return null;
    throw err;
  }
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new StoreIdentityError(`${join26(dir, STORE_IDENTITY_FILE)} is not valid JSON`);
  }
  const id = parsed?.store_id;
  if (!isKnownStoreFormat(parsed?.format)) {
    throw new StoreFormatError(join26(dir, STORE_IDENTITY_FILE), parsed?.format, isUlid(id) ? id : null);
  }
  if (!isUlid(id)) {
    throw new StoreIdentityError(`${join26(dir, STORE_IDENTITY_FILE)} carries no valid store_id`);
  }
  return id;
}
function heldPartitions2(root) {
  const linked = firstLinkedFolder2(vaultStoreFolders2(root, STORE_PARTITIONS.map((partition) => partitionDir(root, partition))));
  if (linked !== null)
    throw new LinkedVaultStoreFolderError(linked);
  if (statSync14(root, { throwIfNoEntry: false })?.isDirectory() === false) {
    throw new StoreOpenError(`the brain store root ${root} is not a directory; move the file away or point ` + "the store root at a directory");
  }
  const ids = new Map;
  for (const partition of STORE_PARTITIONS) {
    const id = readStoreId2(partitionDir(root, partition));
    if (id !== null)
      ids.set(partition, id);
  }
  if (new Set(ids.values()).size > 1) {
    throw new StoreOpenError(`the partitions under ${root} belong to different stores (${[...ids].map(([p, id]) => `${p}: ${id}`).join(", ")}); keep one store per root`);
  }
  const first = ids.values().next();
  return { held: new Set(ids.keys()), storeId: first.done === true ? null : first.value };
}
function inspectStore2(root, dirs) {
  return inspectStore({
    root: nativeStorePath(root),
    storesStateDir: nativeStorePath(storesStateDir(dirs))
  });
}
var init_store_inspect = __esm(() => {
  init_store_engine();
  init_store_engine();
  init_safe_fs2();
  init_store_paths();
  init_store_engine();
});

// src/core/lock-wait-allowance.ts
function lockWaitAllowanceLeft() {
  return left;
}
function allowedLockWaitMs(budgetMs) {
  return left === null ? budgetMs : Math.min(budgetMs, left);
}
function spendLockWait(ms) {
  if (left === null || !(ms > 0))
    return;
  left = Math.max(0, left - ms);
  askRefill();
}
function askRefill() {
  if (stretchMs === null || refillAsked)
    return;
  refillAsked = true;
  setImmediate(() => {
    refillAsked = false;
    if (stretchMs === null)
      return;
    left = stretchMs;
    commandReserveLeft = stretchMs;
    archiveLeft = stretchMs * ARCHIVE_SHARE;
    reserveLeft = LOCK_WAIT_RESERVE_MS;
  });
}
function spendingLockWait(fn) {
  if (left === null)
    return fn(undefined);
  const from = performance.now();
  try {
    return fn(left);
  } finally {
    spendLockWait(performance.now() - from);
  }
}
function lockWaitAllowanceNote(budgetMs, allowedMs) {
  if (armedMs === null || allowedMs >= budgetMs)
    return null;
  return stretchMs === null ? `this process's lock waits share ${armedMs} ms in all, and that budget is spent` : `this process serves several sessions and waits at most ${armedMs} ms at a time`;
}
function withLockWaitReserve(fn) {
  if (left === null)
    return fn();
  const main = left;
  left = reserveLeft;
  let out;
  try {
    out = fn();
  } finally {
    reserveLeft = left ?? 0;
    left = main;
  }
  if (typeof out?.then === "function") {
    out.then(undefined, () => {});
    throw new TypeError("withLockWaitReserve runs synchronous work only");
  }
  return out;
}
var left = null, armedMs = null, LOCK_WAIT_RESERVE_MS = 250, reserveLeft, ARCHIVE_SHARE = 5, commandReserveLeft = 0, stretchMs = null, archiveLeft = 0, refillAsked = false;
var init_lock_wait_allowance = __esm(() => {
  reserveLeft = LOCK_WAIT_RESERVE_MS;
});

// src/core/brain/sync-lockfile.ts
import {
  closeSync as closeSync14,
  constants as fsConstants,
  fstatSync as fstatSync13,
  lstatSync as lstatSync10,
  readFileSync as readFileSync16,
  mkdirSync as mkdirSync6,
  openSync as openSync11,
  readdirSync as readdirSync4,
  unlinkSync as unlinkSync7,
  writeSync as writeSync5
} from "node:fs";
function resolveLockWaitBudgetMs(env = process.env) {
  const raw = env[LOCK_WAIT_BUDGET_ENV];
  if (raw === undefined || raw.trim() === "")
    return LOCK_WAIT_BUDGET_MS;
  const text = raw.trim();
  const parsed = /^\d+$/.test(text) ? Number(text) : Number.NaN;
  if (!Number.isSafeInteger(parsed)) {
    throw new Error(`${LOCK_WAIT_BUDGET_ENV}=${raw} is not a lock wait; set it to a whole number of ` + `milliseconds >= 0 (the default is ${LOCK_WAIT_BUDGET_MS}), or unset it`);
  }
  return parsed;
}
var heldLocks, LOCK_WAIT_BUDGET_MS = 5000, LOCK_WAIT_BUDGET_ENV = "OPEN_SECOND_BRAIN_LOCK_WAIT_MS", RETRY_SLEEP_CEILING_MS = 25, contendedReleases, HANDOFF_WINDOW_MS, AGED_WAITER_AFTER_MS, POSIX_MIN_STAMP_BYTES = 48, WIN32_MIN_STAMP_BYTES = 30, MIN_STAMP_BYTES, WAITER_MARK, MARK_OPEN_FLAGS;
var init_sync_lockfile = __esm(() => {
  init_fs_atomic();
  init_fs_lock();
  init_fs();
  init_lock_wait_allowance();
  init_fs();
  init_path_constants();
  heldLocks = new Map;
  contendedReleases = new Map;
  HANDOFF_WINDOW_MS = RETRY_SLEEP_CEILING_MS * 4;
  AGED_WAITER_AFTER_MS = RETRY_SLEEP_CEILING_MS * 10;
  MIN_STAMP_BYTES = process.platform === "win32" ? WIN32_MIN_STAMP_BYTES : POSIX_MIN_STAMP_BYTES;
  WAITER_MARK = Buffer.from("w", "utf8");
  MARK_OPEN_FLAGS = fsConstants.O_RDWR | (fsConstants.O_NOFOLLOW ?? 0);
});

// src/core/store/local-lock.ts
import { readdirSync as readdirSync5, readFileSync as readFileSync17, statSync as statSync15, unlinkSync as unlinkSync8, writeFileSync as writeFileSync2 } from "node:fs";
import { basename as basename12, dirname as dirname19, join as join27, resolve as resolve18 } from "node:path";
function storeLockWaitMs() {
  const configured = resolveLockWaitBudgetMs();
  const wait = background === null ? configured : Math.max(configured, background.budgetMs ?? BACKGROUND_LOCK_WAIT_MS);
  return cap === null ? wait : Math.min(wait, cap);
}
function holderPath(lockTarget) {
  return `${resolve18(lockTarget)}${LOCK_HOLDER_SUFFIX}`;
}
function lockDirPath(lockTarget) {
  return `${resolve18(lockTarget)}.lock`;
}
function processCommand() {
  const script = process.argv[1];
  const name = script !== undefined && script !== "" ? basename12(script) : basename12(process.argv0);
  const verb = process.argv.slice(2, 4).filter((a) => !a.startsWith("-"));
  return [name, ...verb].join(" ").slice(0, 120);
}
function recordHolder(lockTarget, bound, sweepWriteTemps = false) {
  const path = holderPath(lockTarget);
  if (bound !== undefined && bound.now() >= bound.at) {
    unlinkQuietly(path);
    return null;
  }
  try {
    const holder = {
      pid: process.pid,
      command: processCommand(),
      at: Date.now(),
      lock: statSync15(lockDirPath(lockTarget)).ino
    };
    const text = `${JSON.stringify(holder)}
`;
    const tmp = `${path}.${process.pid}.${Math.random().toString(16).slice(2)}.tmp`;
    writeFileSync2(tmp, text, { mode: 384, flag: "wx" });
    if (bound !== undefined && bound.now() >= bound.at) {
      unlinkQuietly(tmp);
      unlinkQuietly(path);
      return null;
    }
    try {
      renameWithRetry(tmp, path, bound === undefined ? {} : { now: bound.now, budgetMs: Math.max(0, bound.at - bound.now()) });
    } catch (err) {
      unlinkQuietly(tmp);
      throw err;
    }
    if (bound === undefined || bound.now() < bound.at) {
      sweepAbandonedTemps(lockTarget, sweepWriteTemps, bound);
    }
    return text;
  } catch {
    unlinkQuietly(path);
    return null;
  }
}
function isWriteTempOf(name, file) {
  const prefix = `.${file}.`;
  if (!name.startsWith(prefix) || !name.endsWith(".tmp"))
    return false;
  return /^\d+\.\d+\.[0-9a-f]*$/.test(name.slice(prefix.length, -".tmp".length));
}
function sweepAbandonedTemps(lockTarget, writeTemps, bound) {
  const path = holderPath(lockTarget);
  if (sweptTemps.has(path))
    return;
  sweptTemps.add(path);
  const dir = dirname19(path);
  const prefix = `${basename12(path)}.`;
  const file = basename12(resolve18(lockTarget));
  let names;
  try {
    names = readdirSync5(dir);
  } catch {
    return;
  }
  for (const name of names) {
    if (bound !== undefined && bound.now() >= bound.at)
      return;
    const entry = join27(dir, name);
    if (name.startsWith(prefix) && name.endsWith(".tmp")) {
      const pid = Number(name.slice(prefix.length).split(".", 1)[0]);
      if (!Number.isSafeInteger(pid) || pid <= 0 || pid === process.pid || pidRuns(pid))
        continue;
      if (olderThan(entry, STORE_LOCK_STALE_MS))
        unlinkQuietly(entry);
      continue;
    }
    if (writeTemps && isWriteTempOf(name, file) && olderThan(entry, ABANDONED_WRITE_TEMP_MS)) {
      unlinkQuietly(entry);
    }
  }
}
function olderThan(path, ms) {
  try {
    return Date.now() - statSync15(path).mtimeMs >= ms;
  } catch {
    return false;
  }
}
function unlinkQuietly(path) {
  try {
    unlinkSync8(path);
  } catch {}
}
function forgetHolder(lockTarget, written) {
  if (written === null)
    return;
  const path = holderPath(lockTarget);
  try {
    if (readFileSync17(path, "utf8") !== written)
      return;
  } catch {
    return;
  }
  unlinkQuietly(path);
}
function pidRuns(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return err.code === "EPERM";
  }
}
function describeLockHolder(lockTarget, now = Date.now()) {
  let holder;
  try {
    const parsed = JSON.parse(readFileSync17(holderPath(lockTarget), "utf8"));
    if (typeof parsed.pid !== "number" || typeof parsed.at !== "number" || typeof parsed.lock !== "number") {
      return null;
    }
    holder = {
      pid: parsed.pid,
      command: String(parsed.command ?? ""),
      at: parsed.at,
      lock: parsed.lock
    };
    if (statSync15(lockDirPath(lockTarget)).ino !== holder.lock)
      return null;
  } catch {
    return null;
  }
  const since = new Date(holder.at).toISOString();
  const held = Math.max(0, Math.round((now - holder.at) / 1000));
  const who = `process ${holder.pid}${holder.command !== "" ? ` (${holder.command})` : ""}`;
  return pidRuns(holder.pid) ? `held by ${who} since ${since} (${held} s)` : `held by ${who} since ${since}, which no longer runs; the lock is taken over once it is ` + `${STORE_LOCK_STALE_MS / 1000} s old`;
}
function isLockContention(err) {
  return err?.code === "ELOCKED";
}
function acquireDirLock(lockTarget, options) {
  const now = options.now ?? background?.now ?? Date.now;
  const sleep = options.sleep ?? background?.sleep ?? sleepSync;
  const started = now();
  const ownBudgetMs = options.deadline === undefined ? options.budgetMs : Math.min(options.budgetMs, options.deadline - started);
  const budgetMs = allowedLockWaitMs(ownBudgetMs);
  const settle = lockWaitAllowanceLeft() === null && options.deadline === undefined ? undefined : { deadline: started + budgetMs, now, sleep };
  for (let attempt = 0;; attempt++) {
    let release;
    try {
      const attemptOptions = {
        stale: options.staleMs,
        ...settle === undefined ? {} : { settle }
      };
      release = options.ownedRelease === true ? lockDirSyncOwned(lockTarget, attemptOptions).release : lockDirSync(lockTarget, attemptOptions);
    } catch (err) {
      if (!isLockContention(err)) {
        spendLockWait(now() - started);
        throw err;
      }
      const waited = now() - started;
      if (waited >= budgetMs) {
        spendLockWait(waited);
        const holder = describeLockHolder(lockTarget);
        const spent = lockWaitAllowanceNote(ownBudgetMs, budgetMs);
        throw new LockBusyError(`${options.label} busy: ${lockTarget}: ` + `${holder ?? "its holder is not recorded"}, still held after waiting ` + `${waited} ms${spent === null ? "" : ` (${spent})`}; ${options.remedy}`, lockTarget, holder, err);
      }
      const ceiling = waited < FAIR_WAIT_MS ? Math.max(1, FAIR_SLEEP_MAX_MS - attempt) : Math.min(RETRY_SLEEP_MAX_MS, 2 + attempt * 2);
      sleep(1 + Math.floor(Math.random() * ceiling));
      continue;
    }
    spendLockWait(now() - started);
    const written = publishHolder(lockTarget, options, now);
    return () => {
      forgetHolder(lockTarget, written);
      release();
    };
  }
}
function publishHolder(lockTarget, options, now) {
  const sweep = options.sweepWriteTemps === true;
  const left = lockWaitAllowanceLeft();
  if (left === null) {
    return recordHolder(lockTarget, options.deadline === undefined ? undefined : { at: options.deadline, now }, sweep);
  }
  const from = monotonicNow();
  const room = options.deadline === undefined ? left : Math.min(left, options.deadline - now());
  try {
    return recordHolder(lockTarget, { at: from + room, now: monotonicNow }, sweep);
  } finally {
    spendLockWait(monotonicNow() - from);
  }
}
function monotonicNow() {
  return performance.now();
}
function withLocalLock(lockTarget, fn, budgetMs, options = {}) {
  ensureFolderForOwner(dirname19(lockTarget));
  const release = acquireDirLock(lockTarget, {
    staleMs: STORE_LOCK_STALE_MS,
    budgetMs: budgetMs ?? storeLockWaitMs(),
    label: "store lock",
    remedy: "retry once the other writer finishes, or allow a longer wait with " + "OPEN_SECOND_BRAIN_LOCK_WAIT_MS=<milliseconds>",
    sweepWriteTemps: true,
    ...options
  });
  let value;
  try {
    value = fn();
  } catch (err) {
    releaseReporting(lockTarget, release);
    throw err;
  }
  releaseReporting(lockTarget, release);
  return value;
}
function releaseReporting(lockTarget, release) {
  try {
    release();
  } catch (err) {
    const code = err.code ?? String(err);
    const byHand = code === "ENOTEMPTY";
    const key = `${resolve18(lockTarget)}\x00${byHand ? "hand" : "age"}`;
    if (releaseReported.has(key))
      return;
    releaseReported.add(key);
    if (releaseReported.size > RELEASE_REPORTED_MAX) {
      const oldest = releaseReported.values().next().value;
      if (oldest !== undefined)
        releaseReported.delete(oldest);
    }
    const after = byHand ? "a file inside it keeps it from being taken over too, so writes under it are " + "refused until that directory is removed by hand" : `a later write may take it over once it is ${STORE_LOCK_STALE_MS / 1000} s old, ` + "if it can remove it then";
    try {
      process.stderr.write(`Open Second Brain: the store lock ${lockTarget}.lock could not be released after its ` + `work was done (${code}); the work stands, and ${after}.
`);
    } catch {}
  }
}
var STORE_LOCK_STALE_MS = 60000, ABANDONED_WRITE_TEMP_MS, RETRY_SLEEP_MAX_MS = 20, FAIR_WAIT_MS = 1000, FAIR_SLEEP_MAX_MS = 8, BACKGROUND_LOCK_WAIT_MS = 120000, background = null, cap = null, LOCK_HOLDER_SUFFIX = ".lock-holder", sweptTemps, heldNotes, releaseReported, RELEASE_REPORTED_MAX = 256;
var init_local_lock = __esm(() => {
  init_sync_lockfile();
  init_fs_atomic();
  init_fs_lock();
  init_fs();
  init_lock_wait_allowance();
  init_store_engine();
  init_store_paths();
  ABANDONED_WRITE_TEMP_MS = 10 * STORE_LOCK_STALE_MS;
  sweptTemps = new Set;
  heldNotes = new Set;
  releaseReported = new Set;
});

// src/core/store/seen-shards.ts
import { mkdirSync as mkdirSync7, readFileSync as readFileSync18, statSync as statSync16 } from "node:fs";
import { createHash as createHash8 } from "node:crypto";
import { basename as basename13, dirname as dirname20, join as join28, resolve as resolve19 } from "node:path";
function withLocalLock2(lockTarget, fn, budgetMs) {
  const lock = (init_local_lock(), {});
  return withLocalLock(lockTarget, fn, budgetMs);
}
function applyChanges2(ledger, changes) {
  const held = new Map;
  for (const change of changes) {
    let holds = held.get(change.partitionRoot);
    if (holds === undefined) {
      try {
        holds = readStoreId2(change.partitionRoot) !== null;
      } catch {
        holds = false;
      }
      held.set(change.partitionRoot, holds);
    }
    if (!holds)
      continue;
    const own = ledger.get(change.partition) ?? new Set;
    for (const rel of change.fresh)
      own.add(rel);
    for (const rel of change.expected)
      own.delete(rel);
    ledger.set(change.partition, own);
  }
}
function withoutSeenRecording(fn) {
  readOnlyDepth += 1;
  try {
    return fn();
  } finally {
    readOnlyDepth -= 1;
  }
}
function recordsSeenShards() {
  return readOnlyDepth === 0;
}
function isPartition2(value) {
  return STORE_PARTITIONS.includes(value);
}
function stampOf2(path) {
  const observedAtMs = Date.now();
  const stat = statSync16(path, { bigint: true, throwIfNoEntry: false });
  return stat === undefined ? "absent" : stampKey(stat, observedAtMs);
}
function parseLedger2(text) {
  const out = new Map;
  const parsed = JSON.parse(text);
  for (const [partition, rels] of Object.entries(parsed.shards ?? {})) {
    if (!isPartition2(partition) || !Array.isArray(rels))
      continue;
    out.set(partition, new Set(rels.filter((r) => typeof r === "string")));
  }
  return out;
}
function load(path) {
  let stamp;
  try {
    stamp = stampOf2(path);
  } catch {
    return new Map;
  }
  const hit = loaded.get(path);
  if (hit !== undefined && hit.stamp === stamp)
    return hit.ledger;
  let ledger = new Map;
  if (stamp !== "absent") {
    try {
      ledger = parseLedger2(readFileSync18(path, "utf8"));
    } catch {}
  }
  loaded.set(path, { stamp, ledger });
  return ledger;
}
function writeChanged(path, ledger, change) {
  change(ledger);
  const shards = {};
  for (const [partition, rels] of [...ledger].toSorted(([a], [b]) => compareCodeUnits(a, b))) {
    shards[partition] = [...rels].toSorted();
  }
  mkdirSync7(dirname20(path), { recursive: true });
  atomicWriteText(path, `${JSON.stringify({ version: 1, shards }, null, 2)}
`);
  loaded.set(path, { stamp: stampOf2(path), ledger });
}
function update(path, change) {
  const queued = pending.get(path) ?? [];
  if (change !== null)
    queued.push(change);
  if (queued.length > PENDING_MAX)
    queued.splice(0, queued.length - PENDING_MAX);
  pending.set(path, queued);
  const until = busyUntil.get(path);
  if (until !== undefined && Date.now() < until)
    return;
  const holder = lockHolderStamp2(path);
  try {
    withLocalLock2(path, () => {
      loaded.delete(path);
      writeChanged(path, load(path), (ledger) => applyChanges2(ledger, queued));
    }, TRACK_LOCK_BUDGET_MS2);
    pending.delete(path);
    busyUntil.delete(path);
  } catch (err) {
    loaded.delete(path);
    const after = lockHolderStamp2(path);
    if (err?.code === "ELOCKED" && holder !== null && after === holder && Date.now() - after >= TRACK_LOCK_BUDGET_MS2) {
      busyUntil.set(path, Date.now() + TRACK_BACKOFF_MS2);
    }
  }
}
function lockHolderStamp2(path) {
  try {
    return statSync16(`${path}.lock`).mtimeMs;
  } catch {
    return null;
  }
}
function seenLedgerFile(storeRoot, storeId, dirs) {
  const rootKey = createHash8("sha256").update(resolve19(storeRoot)).digest("hex").slice(0, 16);
  const name = SEEN_SHARDS_FILE.replace(/\.json$/, `-${rootKey}.json`);
  return join28(deviceStateDirFor(storeId, dirs), name);
}
function ledgerPath(partitionRoot, dirs) {
  const partition = basename13(partitionRoot);
  if (!isPartition2(partition))
    return null;
  let storeId;
  try {
    storeId = readStoreId2(partitionRoot);
  } catch {
    return null;
  }
  if (storeId === null)
    return null;
  return { path: seenLedgerFile(dirname20(partitionRoot), storeId, dirs), partition };
}
function deviceOf2(rel) {
  const parts = rel.split("/");
  return parts[parts.length - 2] ?? "";
}
function monthOf2(rel) {
  return rel.slice(rel.lastIndexOf("/") + 1).slice(0, 7);
}
function retiredDevices2(storeRoot, dirs) {
  const sharedRoot = partitionDir(storeRoot, "shared");
  const records = [];
  try {
    for (const shard of listShards2(sharedRoot, { stream: "settings" })) {
      try {
        for (const r of readShard2(shard.path, { partitionRoot: sharedRoot, dirs }).records) {
          if (r.bodyState !== "pending")
            records.push(r.record);
        }
      } catch {}
    }
  } catch {
    return new Set;
  }
  return new Set(latestRetirements(records).keys());
}
function trackSeenShards2(partitionRoot, scope, listed, replaced = new Set, dirs) {
  const at = ledgerPath(partitionRoot, dirs);
  if (at === null)
    return [];
  const seen = new Set(load(at.path).get(at.partition) ?? []);
  for (const change of pending.get(at.path) ?? []) {
    if (change.partition !== at.partition)
      continue;
    for (const rel of change.fresh)
      seen.add(rel);
    for (const rel of change.expected)
      seen.delete(rel);
  }
  const present = new Set(listed);
  const fresh = listed.filter((rel) => !seen.has(rel));
  let missing = [...seen].filter((rel) => rel.startsWith(scope.prefix) && !present.has(rel) && (scope.device === undefined || deviceOf2(rel) === scope.device) && (scope.month === undefined || scope.month(monthOf2(rel))));
  let expected = missing.filter((rel) => replaced.has(rel));
  missing = missing.filter((rel) => !replaced.has(rel));
  if (missing.length > 0) {
    const retired = retiredDevices2(dirname20(partitionRoot), dirs);
    expected = [...expected, ...missing.filter((rel) => retired.has(deviceOf2(rel)))];
    missing = missing.filter((rel) => !retired.has(deviceOf2(rel)));
  }
  if (readOnlyDepth === 0) {
    if (fresh.length > 0 || expected.length > 0) {
      update(at.path, { partitionRoot, partition: at.partition, fresh, expected });
    } else if ((pending.get(at.path)?.length ?? 0) > 0) {
      update(at.path, null);
    }
  }
  return missing.toSorted();
}
var loaded, TRACK_LOCK_BUDGET_MS2 = 500, TRACK_BACKOFF_MS2 = 1e4, busyUntil, pending, PENDING_MAX = 1000, readOnlyDepth = 0, SEEN_SHARD_MISSING_REASON;
var init_seen_shards = __esm(() => {
  init_fs_atomic();
  init_fs();
  init_store_engine();
  init_store_engine();
  init_reader();
  init_shard_list();
  init_store_inspect();
  init_store_paths();
  init_store_engine();
  loaded = new Map;
  busyUntil = new Map;
  pending = new Map;
  SEEN_SHARD_MISSING_REASON = "this machine read the shard before and it is gone now (the store never deletes a shard); " + "its records are unknown until sync delivers it again";
});

// src/core/store/digest-streams.ts
var init_digest_streams = __esm(() => {
  init_store_engine();
  init_store_paths();
});

// src/core/store/newest-records.ts
var HLC_NAME, ESCAPE, COMPACTED_NAME, READ_CHUNK_BYTES2;
var init_newest_records = __esm(() => {
  init_store_engine();
  init_store_engine();
  init_gc_hint();
  init_store_engine();
  init_reader();
  init_safe_fs2();
  init_seen_shards();
  init_shard_list();
  init_digest_streams();
  init_store_engine();
  init_store_paths();
  HLC_NAME = Buffer.from('"hlc"');
  ESCAPE = Buffer.from("\\u");
  COMPACTED_NAME = Buffer.from(`"${COMPACTED_KIND}"`);
  READ_CHUNK_BYTES2 = 1024 * 1024;
});

// src/core/store/own-appends.ts
function appendedByThisProcess2(path, from, to) {
  return appendedByThisProcess(legacyStoreResources(), path, from, to);
}
var init_own_appends = __esm(() => {
  init_store_engine();
  init_clock_floor();
});

// src/core/store/read/stream-read.ts
import { createHash as createHash9 } from "node:crypto";
import { closeSync as closeSync15, fstatSync as fstatSync14, lstatSync as lstatSync11, readSync as readSync7 } from "node:fs";
import { join as join29 } from "node:path";
function hashRange(path, partitionRoot, hash, from, to) {
  let fd;
  try {
    fd = openRegularFileForRead2(path, partitionRoot);
  } catch {
    return null;
  }
  if (fd === null)
    return null;
  try {
    const chunk = Buffer.alloc(Math.min(PREFIX_CHUNK_BYTES, Math.max(to - from, 1)));
    let position = from;
    while (position < to) {
      const n = readSync7(fd, chunk, 0, Math.min(chunk.length, to - position), position);
      if (n === 0)
        return null;
      hash.update(chunk.subarray(0, n));
      position += n;
    }
  } finally {
    closeSync15(fd);
  }
  return hash;
}
function keptStampHolds(path, partitionRoot, kept, tails, rel, observedAtMs) {
  if (statSettled(kept, kept.observedAtMs))
    return true;
  const check = hashRange(path, partitionRoot, createHash9("sha256"), 0, kept.size);
  if (check === null || check.digest("hex") !== kept.hash.copy().digest("hex"))
    return false;
  if (statSettled(kept, observedAtMs))
    tails.set(rel, { ...kept, observedAtMs });
  return true;
}
function sameStamp2(a, b) {
  return sameDevIno(a, b) && a.size === b.size && a.mtimeNs === b.mtimeNs && a.ctimeNs === b.ctimeNs;
}
function appendStampOf(stat) {
  return { size: Number(stat.size), mtimeNs: stat.mtimeNs, ctimeNs: stat.ctimeNs };
}
function scanKeeping2(path, partitionRoot, offset, keep, checkpoint, dirs, until, passOver) {
  const records = [];
  let anyPending = 0;
  const options = {
    partitionRoot,
    dirs,
    ...offset > 0 ? { offset } : {},
    ...until !== undefined ? { until } : {},
    ...passOver !== undefined ? { passOver } : {}
  };
  const scan = scanShard2(path, options, (r) => {
    if (checkpoint !== undefined)
      fromCaller2(checkpoint);
    gcHintTick();
    if (r.bodyState === "pending")
      anyPending += 1;
    if (keep === undefined || fromCaller2(() => keep(r.record)))
      records.push(r);
  });
  return {
    records,
    compactions: scan.compactions,
    diagnostics: scan.diagnostics,
    gapPending: scan.pending,
    anyPending,
    nextOffset: scan.nextOffset,
    pendingTailBytes: scan.pendingTailBytes
  };
}
function gapOf(pass) {
  const scan = {
    diagnostics: pass.diagnostics,
    pending: pass.gapPending
  };
  return shardScanGap(scan);
}
function isCleanPass(pass) {
  return pass.diagnostics.length === 0 && pass.pendingTailBytes === 0 && pass.anyPending === 0;
}
function readShardWithTails(path, rel, partitionRoot, tails, keep, checkpoint, dirs) {
  const kept = tails.get(rel);
  let base = null;
  const observedAtMs = Date.now();
  const now = lstatSync11(path, { bigint: true });
  let hash = null;
  if (kept !== undefined) {
    const size = Number(now.size);
    if (sameDevIno(now, kept) && size >= kept.size) {
      if (size === kept.size && now.mtimeNs === kept.mtimeNs && now.ctimeNs === kept.ctimeNs && keptStampHolds(path, partitionRoot, kept, tails, rel, observedAtMs)) {
        return {
          records: kept.records,
          compactions: kept.compactions,
          diagnostics: [],
          gapPending: 0,
          anyPending: 0,
          nextOffset: kept.size,
          pendingTailBytes: 0
        };
      }
      if (appendedByThisProcess2(path, { size: kept.size, mtimeNs: kept.mtimeNs, ctimeNs: kept.ctimeNs }, appendStampOf(now))) {
        base = kept;
      } else {
        const check = hashRange(path, partitionRoot, createHash9("sha256"), 0, kept.size);
        if (check !== null && check.copy().digest("hex") === kept.hash.copy().digest("hex")) {
          base = kept;
        }
      }
    }
  }
  const fresh = scanKeeping2(path, partitionRoot, base?.size ?? 0, keep, checkpoint, dirs);
  tails.delete(rel);
  const after = lstatSync11(path, { bigint: true });
  if (base !== null && !sameDevIno(after, now)) {
    return scanKeeping2(path, partitionRoot, 0, keep, checkpoint, dirs);
  }
  const pass = base === null ? fresh : {
    ...fresh,
    records: [...base.records, ...fresh.records],
    compactions: [...base.compactions, ...fresh.compactions]
  };
  if (!isCleanPass(pass))
    return pass;
  if (after.ino === 0n || Number(after.size) !== pass.nextOffset || !sameStamp2(now, after)) {
    return pass;
  }
  hash = base === null ? hashRange(path, partitionRoot, createHash9("sha256"), 0, pass.nextOffset) : hashRange(path, partitionRoot, base.hash.copy(), base.size, pass.nextOffset);
  if (hash === null || !sameStamp2(after, lstatSync11(path, { bigint: true })))
    return pass;
  tails.set(rel, {
    ino: after.ino,
    dev: after.dev,
    size: pass.nextOffset,
    mtimeNs: after.mtimeNs,
    ctimeNs: after.ctimeNs,
    hash,
    observedAtMs,
    records: pass.records,
    compactions: pass.compactions
  });
  return pass;
}
function tailStart(path, partitionRoot, tailBytes) {
  const fd = openRegularFileForRead2(path, partitionRoot);
  if (fd === null)
    return null;
  try {
    const size = fstatSync14(fd).size;
    const bound = size - tailBytes;
    if (bound <= 0)
      return { start: 0, size };
    const chunk = Buffer.alloc(TAIL_CHUNK_BYTES);
    for (let position = bound - 1;position < size; ) {
      const n = readSync7(fd, chunk, 0, Math.min(chunk.length, size - position), position);
      if (n === 0)
        break;
      const at = chunk.subarray(0, n).indexOf(NEWLINE3);
      if (at >= 0)
        return { start: position + at + 1, size };
      position += n;
    }
    return { start: size, size };
  } finally {
    closeSync15(fd);
  }
}
function monthOf3(rel) {
  const name = rel.slice(rel.lastIndexOf("/") + 1);
  return name.slice(0, 7);
}
function blobRefSha(body) {
  return body[BLOB_REF_KEY];
}
function isShardPaths(value) {
  return Array.isArray(value) && value.every((item) => typeof item === "string" && item.length > 0);
}
function pathPresent2(path) {
  try {
    return lstatSync11(path, { throwIfNoEntry: false }) !== undefined;
  } catch {
    return true;
  }
}
function sameListing(a, b) {
  return a.length === b.length && a.every((shard, i) => shard.rel === b[i].rel);
}
function sameRels(listing, rels) {
  return listing.length === rels.length && listing.every((shard, i) => shard.rel === rels[i]);
}
function isFileSystemError(err) {
  return err instanceof Error && typeof err.code === "string";
}
function streamPrefix2(ref) {
  return ref.ledger !== undefined ? `${ref.stream}/${ref.ledger}` : ref.stream;
}
function readStreamRecordsEngineAdapter(root, partition, ref, options) {
  const partitionRoot = partitionDir(root, partition);
  let listed;
  try {
    listed = listShards2(partitionRoot, ref);
  } catch {
    return null;
  }
  try {
    if (readStoreId2(partitionRoot) === null)
      return null;
  } catch {
    return null;
  }
  const trust = legacyPrefixTrust();
  if (trust?.prefixTrust === "persistent")
    return null;
  const replaced = new Set;
  let floorStore = null;
  let newest = null;
  const nativeRoot = nativeStorePath(root);
  const keep = (record) => {
    if (record.kind === COMPACTED_KIND) {
      const { replaces, into } = record.body;
      if (isShardPaths(replaces) && isShardPaths(into))
        for (const rel of replaces)
          replaced.add(rel);
    }
    const clock = parseHlc(record.hlc);
    if (clock !== null && (newest === null || compareHlc(clock, newest) > 0)) {
      newest = clock;
      noteRootClock(nativeRoot, clock);
      if (floorStore === null)
        floorStore = legacyFloorStore(nativeRoot, options.dirs);
      if (floorStore !== null)
        noteObservedClock(legacyStoreResources(), floorStore, clock);
    }
    return options.keep?.(record) ?? true;
  };
  let handle;
  try {
    handle = openStoreReadOnly({
      root: nativeRoot,
      storesStateDir: nativeStorePath(storesStateDir(options.dirs)),
      resources: trust?.resources ?? legacyStoreResources(),
      now: () => Date.now(),
      prefixTrust: trust?.prefixTrust ?? "off",
      onGcHint: () => gcHint()
    });
  } catch (err) {
    if (err instanceof StoreOpenError || isFileSystemError(err))
      return null;
    throw err;
  }
  if (handle.root !== nativeRoot) {
    handle.close();
    return null;
  }
  let result;
  const engineListing = {};
  try {
    result = readStreamRecords(handle, partition, ref, {
      keep,
      onListing: (rels) => {
        engineListing.rels = rels;
      },
      ...options.device !== undefined ? { device: options.device } : {},
      ...options.month !== undefined ? { month: options.month } : {},
      ...options.checkpoint !== undefined ? { checkpoint: options.checkpoint } : {},
      ...options.until !== undefined ? { until: options.until } : {}
    });
  } finally {
    handle.close();
  }
  if (engineListing.rels !== undefined && !sameRels(listed, engineListing.rels))
    return null;
  let after;
  try {
    after = listShards2(partitionRoot, ref);
  } catch {
    return null;
  }
  if (!sameListing(listed, after))
    return null;
  const listedRels = new Set(listed.map((shard) => shard.rel));
  const prefix = streamPrefix2(ref);
  const gone = trackSeenShards2(partitionRoot, {
    prefix: `${prefix}/`,
    ...options.device !== undefined ? { device: options.device } : {},
    ...options.month !== undefined ? { month: options.month } : {}
  }, listed.map((shard) => shard.rel), replaced, options.dirs);
  const legacyGone = new Set(gone);
  const engineGone = (rel) => legacyGone.has(rel) || rel !== prefix && !listedRels.has(rel) && !pathPresent2(join29(partitionRoot, ...rel.split("/")));
  return {
    records: result.records,
    unreadable: [...result.unreadable.filter((rel) => !engineGone(rel)), ...gone],
    skippedPending: result.skippedPending,
    pendingBlobs: result.pendingBlobs,
    pendingKinds: result.pendingKinds
  };
}
function readStreamRecords2(root, partition, ref, options = {}) {
  const { tailBytes } = options;
  if (options.tails === undefined && tailBytes === undefined) {
    const delegated = readStreamRecordsEngineAdapter(root, partition, ref, options);
    if (delegated !== null)
      return delegated;
  }
  const partitionRoot = partitionDir(root, partition);
  const records = [];
  const unreadable = [];
  const pendingBlobs = [];
  let shards;
  try {
    shards = listShards2(partitionRoot, ref);
  } catch {
    return {
      records,
      unreadable: [streamPrefix2(ref)],
      skippedPending: false,
      pendingBlobs: [],
      pendingKinds: new Map
    };
  }
  const compactions = [];
  let skippedPending = false;
  const pendingKinds = new Map;
  const seenBlobs = new Set;
  const cut = [];
  for (const shard of shards) {
    if (options.device !== undefined && shard.device !== options.device)
      continue;
    if (options.month !== undefined && !options.month(monthOf3(shard.rel)))
      continue;
    const until = options.until?.get(shard.rel);
    if (options.until !== undefined && until === undefined)
      continue;
    options.checkpoint?.();
    let read;
    try {
      const span = tailBytes === undefined ? null : tailStart(shard.path, partitionRoot, tailBytes);
      let begins = null;
      const { keep } = options;
      const noted = (record) => {
        begins ??= record.hlc;
        return keep?.(record) ?? true;
      };
      read = options.tails === undefined || until !== undefined ? scanKeeping2(shard.path, partitionRoot, span?.start ?? 0, span === null ? keep : noted, options.checkpoint, options.dirs, span?.size ?? until, options.passOver) : readShardWithTails(shard.path, shard.rel, partitionRoot, options.tails, options.keep, options.checkpoint, options.dirs);
      if (span !== null && span.start > 0)
        cut.push({ rel: shard.rel, begins });
    } catch (err) {
      rethrowCaller(err);
      options.tails?.delete(shard.rel);
      unreadable.push(shard.rel);
      continue;
    }
    if (read.diagnostics.some((d) => d.kind === "not-a-file")) {
      unreadable.push(shard.rel);
      continue;
    }
    if (gapOf(read) !== null)
      unreadable.push(shard.rel);
    compactions.push(...read.compactions);
    for (const entry of read.records) {
      if (entry.bodyState !== "pending") {
        records.push(entry.record);
        continue;
      }
      skippedPending = true;
      pendingKinds.set(entry.record.kind, (pendingKinds.get(entry.record.kind) ?? 0) + 1);
      const sha = blobRefSha(entry.record.body);
      if (!seenBlobs.has(sha)) {
        seenBlobs.add(sha);
        pendingBlobs.push(sha);
      }
    }
  }
  if (tailBytes !== undefined) {
    return { records, unreadable, skippedPending, pendingBlobs, pendingKinds, cut };
  }
  if (options.tails !== undefined && options.device === undefined && options.month === undefined && options.until === undefined) {
    const listed = new Set(shards.map((shard) => shard.rel));
    for (const rel of options.tails.keys())
      if (!listed.has(rel))
        options.tails.delete(rel);
  }
  const gone = trackSeenShards2(partitionRoot, {
    prefix: `${streamPrefix2(ref)}/`,
    ...options.device !== undefined ? { device: options.device } : {},
    ...options.month !== undefined ? { month: options.month } : {}
  }, shards.map((shard) => shard.rel), replacedShards2(compactions), options.dirs);
  return {
    records,
    unreadable: [...unreadable, ...gone],
    skippedPending,
    pendingBlobs,
    pendingKinds
  };
}
var TAIL_CHUNK_BYTES, NEWLINE3 = 10, PREFIX_CHUNK_BYTES;
var init_stream_read = __esm(() => {
  init_fs();
  init_fs();
  init_store_engine();
  init_store_engine();
  init_store_engine();
  init_clock_floor();
  init_reader();
  init_own_appends();
  init_gc_hint();
  init_seen_shards();
  init_safe_fs2();
  init_shard_list();
  init_store_inspect();
  init_store_paths();
  init_store_engine();
  init_verified_prefixes();
  TAIL_CHUNK_BYTES = 1 << 16;
  PREFIX_CHUNK_BYTES = 1 << 20;
});

// src/core/store/switch-facts.ts
function sharedSettings(store, dirs = stateDirsOf(store)) {
  if (!store.partitions.has("shared"))
    return [];
  return [
    ...readStreamRecords2(store.root, "shared", { stream: MIGRATION_STREAM }, { dirs }).records
  ];
}
function isHuman(record) {
  return record.body[AUTHORITY_FIELD] === "human";
}
function switchedDevices(records) {
  const latest = new Map;
  for (const record of records) {
    if (record.kind !== DEVICE_SWITCHED_KIND && record.kind !== DEVICE_UNSWITCHED_KIND)
      continue;
    if (record.body["device"] !== record.device || !isHuman(record))
      continue;
    const seen = latest.get(record.device);
    if (seen === undefined || compareRecords(record, seen) > 0)
      latest.set(record.device, record);
  }
  const out = new Set;
  for (const [device, record] of latest)
    if (record.kind === DEVICE_SWITCHED_KIND)
      out.add(device);
  return out;
}
function isDeviceSwitched(store, deviceId, dirs) {
  return switchedDevices(sharedSettings(store, dirs)).has(deviceId);
}
function migratedVaultIds(settings) {
  const out = new Set;
  for (const r of settings) {
    if (r.kind !== MIGRATION_COHORT_KIND && r.kind !== MIGRATION_DONE_KIND)
      continue;
    const id = r.body[VAULT_ID_FIELD];
    if (isHuman(r) && typeof id === "string")
      out.add(id);
  }
  return out;
}
function storeLiesIn(store, vault) {
  return isPathInsideResolved(store.root, vault, process.platform);
}
function recordedVaultId(store, vault, settings) {
  if (!storeLiesIn(store, vault))
    return null;
  const ids = migratedVaultIds(settings ?? sharedSettings(store));
  const [only] = ids;
  return ids.size === 1 ? only : null;
}
var MIGRATION_COHORT_KIND = "migration-cohort", MIGRATION_DONE_KIND = "migration-done", DEVICE_SWITCHED_KIND = "device-switched", DEVICE_UNSWITCHED_KIND = "device-unswitched", MIGRATION_STREAM = "settings";
var init_switch_facts = __esm(() => {
  init_store_engine();
  init_device_retirement();
  init_store_engine();
  init_constants();
  init_newest_records();
  init_stream_read();
  init_store_paths();
  init_fs();
});

// src/core/store/store-only.ts
import { lstatSync as lstatSync12, readFileSync as readFileSync19, statSync as statSync17 } from "node:fs";
import { join as join30 } from "node:path";
function lookAtLegacyTree(vault) {
  if (vault === null || vault.trim() === "")
    return "absent";
  return lookAtDirectory(join30(vault, BRAIN_ROOT_REL));
}
function markerPath(dirs = processDirsEnv()) {
  return join30(storesStateDir(dirs), SWITCH_MARKER_FILE);
}
function switchMarkerStamp(dirs) {
  const path = markerPath(dirs);
  try {
    const stat = statSync17(path, { bigint: true, throwIfNoEntry: false });
    if (stat !== undefined) {
      return `${path}\x00${stat.dev}:${stat.ino}:${stat.size}:${stat.mtimeNs}:${stat.ctimeNs}`;
    }
  } catch {}
  return `${path}${ABSENT_STAMP}`;
}
function markerKey(root, device) {
  return `${root}\x00${device}`;
}
function parseMarker(text) {
  try {
    const parsed = JSON.parse(text);
    if (!Array.isArray(parsed.switched))
      return null;
    return new Set(parsed.switched.filter((e) => typeof e === "object" && e !== null && typeof e.root === "string" && typeof e.device === "string").map((e) => markerKey(e.root, e.device)));
  } catch {
    return null;
  }
}
function readMarkerFile(path = markerPath()) {
  try {
    return parseMarker(readFileSync19(path, "utf8"));
  } catch {
    return null;
  }
}
function readMarkerForChange(path) {
  let text;
  try {
    text = readFileSync19(path, "utf8");
  } catch (err) {
    if (err.code === "ENOENT")
      return new Set;
    throw err;
  }
  return parseMarker(text) ?? new Set;
}
function updateMarker(change, strict = false, dirs) {
  try {
    const path = markerPath(dirs);
    withLocalLock(path, () => {
      const known = readMarkerForChange(path);
      if (!change(known))
        return;
      const switched = [...known].map((key) => {
        const [r, d] = key.split("\x00");
        return { root: r, device: d };
      });
      atomicWriteFileSync(path, `${JSON.stringify({ switched }, null, 2)}
`);
    });
  } catch (err) {
    if (strict)
      throw err;
  }
}
function seenKey(key, dirs) {
  return `${markerPath(dirs)}\x00${key}`;
}
function writeMarker(root, device, strict = false, dirs) {
  const key = markerKey(root, device);
  updateMarker((known) => {
    if (known.has(key))
      return false;
    known.add(key);
    return true;
  }, strict, dirs);
}
function namedVault(context) {
  return context.vault !== undefined ? context.vault : resolveVault(context.configPath);
}
function vaultOf2(context) {
  try {
    return namedVault(context);
  } catch {
    return null;
  }
}
function configuredSwitchKey(configPath) {
  try {
    const device = readDeviceId(configPath ?? null);
    const root = resolveConfiguredStoreRoot(configPath).root;
    return device === null ? null : { root, device };
  } catch {
    return null;
  }
}
function markedKey(key) {
  const stamp = switchMarkerStamp();
  const retry = markerRead?.named === null && !stamp.endsWith(ABSENT_STAMP);
  if (markerRead?.stamp !== stamp || retry) {
    markerRead = { stamp, named: readMarkerFile() };
  }
  const { named } = markerRead;
  const seen = seenKey(key);
  if (named?.has(key) === true)
    seenSwitched.set(seen, stamp);
  else if (named !== null && seenSwitched.get(seen) !== stamp)
    seenSwitched.delete(seen);
  return seenSwitched.has(seen);
}
function markedSwitched(context = {}) {
  const at = configuredSwitchKey(context.configPath);
  return at !== null && markedKey(markerKey(at.root, at.device));
}
function isSwitched(context, options) {
  const at = configuredSwitchKey(context.configPath);
  if (at === null)
    return false;
  const { root, device } = at;
  const key = markerKey(root, device);
  if (markedKey(key))
    return true;
  const stamp = switchMarkerStamp();
  let store;
  try {
    store = inspectStore2(root);
  } catch {
    return false;
  }
  if (store === null)
    return false;
  let switched;
  try {
    switched = (options.readSwitched ?? readSwitchRecords)(store, device);
  } catch {
    switched = false;
  }
  if (switched && options.persistSwitch !== false) {
    writeMarker(root, device);
    seenSwitched.set(seenKey(key), stamp);
  }
  return switched;
}
function storeOnlyAnswer(context = {}, options = {}) {
  const vault = vaultOf2(context);
  if (isSwitched(context, options))
    return { storeOnly: true, reason: "device-switched", vault };
  const look = lookAtLegacyTree(vault);
  if (typeof look === "object")
    return { reason: "undetermined", vault, cause: look.failed };
  if (look === "absent")
    return { storeOnly: true, reason: "no-legacy-tree", vault };
  return { storeOnly: false, reason: "legacy", vault };
}
function storeOnlyMode(context = {}, options = {}) {
  const answer = storeOnlyAnswer(context, options);
  if (answer.reason === "undetermined") {
    throw new StoreOnlyUndeterminedError(answer.vault, answer.cause);
  }
  return answer;
}
function isStoreOnly(context = {}, options = {}) {
  return storeOnlyMode(context, options).storeOnly;
}
var SWITCH_MARKER_FILE = "store-only.json", readSwitchRecords = (store, deviceId) => isDeviceSwitched(store, deviceId), StoreOnlyUndeterminedError, ABSENT_STAMP = "\x00absent", markerRead = null, seenSwitched, RESTORE_SETTINGS_FIRST;
var init_store_only = __esm(() => {
  init_fs();
  init_config();
  init_fs_atomic();
  init_switch_facts();
  init_platform_dirs2();
  init_fs();
  init_local_lock();
  init_digest_streams();
  init_stream_read();
  init_shard_list();
  init_store_inspect();
  init_store_engine();
  init_store_paths();
  StoreOnlyUndeterminedError = class StoreOnlyUndeterminedError extends VaultUnexaminableError {
    constructor(vault, cause) {
      const code = cause.code;
      super(vault, cause, `cannot tell whether ${vault} holds a ${BRAIN_ROOT_REL}/ tree: ${join30(vault, BRAIN_ROOT_REL)} ` + `cannot be examined (${code ?? cause.message}); nothing is read from or written to ` + "the store or the vault until the vault can be read (check its permissions)");
      this.name = "StoreOnlyUndeterminedError";
    }
  };
  seenSwitched = new Map;
  RESTORE_SETTINGS_FIRST = "if this machine keeps its memory in files and the file was lost, restore it from sync or a " + "backup. Otherwise:";
});

// src/core/state/layout.ts
import { createHash as createHash10 } from "node:crypto";
import { join as join31, resolve as resolve20 } from "node:path";
function storeIdentityStands(identity) {
  const now = fileStampNow(identity.file);
  return now === null || now === identity.stamp;
}
function storeAt(root) {
  const known = STORES.get(root) ?? null;
  if (known !== null && storeIdentityStands(known))
    return known;
  const files = STORE_PARTITIONS.map((partition) => {
    const file = join31(partitionDir(root, partition), STORE_IDENTITY_FILE);
    return { partition, file, stamp: fileStampNow(file) };
  });
  try {
    const { held, storeId } = heldPartitions2(root);
    const from = files.find(({ partition }) => held.has(partition));
    if (storeId === null || from === undefined)
      return known;
    const read = { id: storeId, file: from.file, stamp: from.stamp };
    STORES.set(root, read);
    return read;
  } catch (err) {
    if (err instanceof StoreFormatError && err.storeId !== null) {
      const stamp = files.find(({ file }) => file === err.path)?.stamp ?? null;
      const read = { id: err.storeId, file: err.path, stamp };
      STORES.set(root, read);
      return read;
    }
    return known;
  }
}
function configuredStore(configPath) {
  try {
    return storeAt(resolveConfiguredStoreRoot(configPath).root);
  } catch {
    return null;
  }
}
function deviceStateDir(storeId) {
  const source = processDirsEnv();
  return storeId === null ? storesStateDir(source) : deviceStateDirFor(storeId, source);
}
function migrationLocalRoot(storeId) {
  return join31(deviceStateDir(storeId), MIGRATION_STATE_DIR, MIGRATION_LOCAL_DIR);
}
function vaultKey(vault) {
  return createHash10("sha256").update(resolve20(vault)).digest("hex").slice(0, VAULT_KEY_CHARS);
}
function freshVaultRel(vault) {
  return join31(FRESH_STATE_DIR, vaultKey(vault));
}
function stateLayout(vault, configPath, options = {}) {
  const hasVault = vault !== null && vault.trim() !== "" && vault !== noVaultRoot();
  if (hasVault) {
    const mode = storeOnlyMode({ vault, ...configPath !== undefined ? { configPath } : {} }, options);
    if (!mode.storeOnly)
      return { kind: "vault", root: vault };
    if (mode.reason === "no-legacy-tree") {
      const { storeId, ...store } = layoutStore(configPath);
      const root = join31(deviceStateDir(storeId), freshVaultRel(vault));
      return { kind: "fresh", root, storeId, ...store, vault };
    }
  }
  const { storeId, ...store } = layoutStore(configPath);
  return {
    kind: "local",
    root: migrationLocalRoot(storeId),
    storeId,
    ...store,
    vault: hasVault ? vault : null
  };
}
function layoutStore(configPath) {
  const identity = configuredStore(configPath);
  return identity === null ? { storeId: null } : { storeId: identity.id, identity };
}
function locationOf(layout) {
  return { relocated: layout.kind !== "vault", root: layout.root };
}
function peekStateLayout(vault, configPath) {
  return withoutSeenRecording(() => stateLayout(vault, configPath, { persistSwitch: false }));
}
var MIGRATION_STATE_DIR = "migration", MIGRATION_LOCAL_DIR = "local", MIGRATION_BACKUP_DIR = "backup", MIGRATION_BACKUP_FILES_DIR = "files", FRESH_STATE_DIR = "fresh", VAULT_KEY_CHARS = 16, STORES;
var init_layout2 = __esm(() => {
  init_path_safety();
  init_platform_dirs2();
  init_store_engine();
  init_store_engine();
  init_seen_shards();
  init_store_only();
  init_store_inspect();
  init_store_paths();
  init_store_engine();
  STORES = new Map;
});

// src/core/state/state-moves.ts
import { randomBytes as randomBytes5 } from "node:crypto";
import {
  chmodSync as chmodSync2,
  closeSync as closeSync16,
  constants as constants8,
  copyFileSync,
  existsSync as existsSync7,
  fsyncSync as fsyncSync6,
  openSync as openSync12,
  linkSync as linkSync3,
  lstatSync as lstatSync13,
  mkdirSync as mkdirSync8,
  readdirSync as readdirSync6,
  readSync as readSync8,
  rmdirSync as rmdirSync3,
  statSync as statSync18,
  unlinkSync as unlinkSync9,
  utimesSync,
  writeFileSync as writeFileSync3,
  writeSync as writeSync6
} from "node:fs";
import { basename as basename14, dirname as dirname21, join as join32, relative as relative10, sep as sep8 } from "node:path";
function filesBelow(path) {
  let stat;
  try {
    stat = lstatSync13(path);
  } catch {
    return [];
  }
  if (stat.isFile())
    return TEMP_NAME_RE.test(basename14(path)) ? [] : [path];
  if (!stat.isDirectory())
    return [];
  return readdirSync6(path).toSorted().flatMap((name) => filesBelow(join32(path, name)));
}
function sameBytes(a, b) {
  try {
    if (statSync18(a).size !== statSync18(b).size)
      return false;
    return compareFiles(a, b) === "same";
  } catch {
    return false;
  }
}
function mkdirOwnerOnly(dir) {
  const created = mkdirSync8(dir, { recursive: true, mode: 448 });
  if (created !== undefined && process.platform === "win32")
    restrictToOwner(created, "directory");
}
function writeExclusive(path, from) {
  const fd = openSync12(path, "wx", 384);
  try {
    const source = openSync12(from, "r");
    try {
      const chunk = Buffer.allocUnsafe(COPY_CHUNK_BYTES2);
      for (;; ) {
        const read = readSync8(source, chunk, 0, chunk.length, null);
        if (read === 0)
          break;
        for (let at = 0;at < read; )
          at += writeSync6(fd, chunk, at, read - at);
      }
    } finally {
      closeSync16(source);
    }
    fsyncSync6(fd);
  } catch (err) {
    closeSync16(fd);
    tryUnlink(path);
    throw err;
  }
  closeSync16(fd);
}
function flush(path) {
  const fd = openSync12(path, "r");
  try {
    fsyncSync6(fd);
  } finally {
    closeSync16(fd);
  }
}
function tryUnlink(path) {
  try {
    unlinkSync9(path);
  } catch {}
}
function copyNoClobber(file, target) {
  if (existsSync7(target))
    return false;
  mkdirOwnerOnly(dirname21(target));
  const temp = join32(dirname21(target), `.${basename14(target)}${TEMP_INFIX}${randomBytes5(6).toString("hex")}`);
  const { atime, mtime } = statSync18(file);
  try {
    copyFileSync(file, temp, constants8.COPYFILE_EXCL);
    if (process.platform !== "win32") {
      chmodSync2(temp, 384);
      flush(temp);
    }
    utimesSync(temp, atime, mtime);
    try {
      linkSync3(temp, target);
      return true;
    } catch (err) {
      if (err.code === "EEXIST")
        return false;
    }
    try {
      writeExclusive(target, temp);
    } catch (err) {
      if (err.code === "EEXIST")
        return false;
      throw err;
    }
    utimesSync(target, atime, mtime);
    return true;
  } finally {
    if (existsSync7(temp))
      tryUnlink(temp);
  }
}
function restoreFile(file, to, rel) {
  const target = join32(to, rel);
  if (isCutCopy(target, file)) {
    if (!keepAside(target, join32(dirname21(to), ADOPT_CONFLICTS_DIR, "cut-restore"), rel)) {
      throw new Error(`the cut copy ${target} could not be kept aside`);
    }
    if (isCutCopy(target, file))
      unlinkSync9(target);
  }
  return copyNoClobber(file, target);
}
function isCutCopy(path, whole) {
  const at = lstatSync13(path, { throwIfNoEntry: false });
  if (at === undefined || !at.isFile() || at.size >= statSync18(whole).size)
    return false;
  return compareFiles(path, whole) === "cut";
}
function removeEmptyDirs(dir) {
  let stat;
  try {
    stat = lstatSync13(dir);
  } catch {
    return;
  }
  if (!stat.isDirectory())
    return;
  for (const name of readdirSync6(dir))
    removeEmptyDirs(join32(dir, name));
  try {
    rmdirSync3(dir);
  } catch {}
}
function sameLanded(file, target, aside, rel) {
  if (sameBytes(file, target))
    return true;
  for (let n = 0;n < 100; n++) {
    const kept = join32(aside, n === 0 ? rel : `${rel}.${n}`);
    if (!existsSync7(kept))
      return false;
    if (sameBytes(file, kept))
      return true;
  }
  return false;
}
function keepAside(file, aside, rel) {
  for (let n = 0;n < 100; n++) {
    const kept = join32(aside, n === 0 ? rel : `${rel}.${n}`);
    if (sameBytes(file, kept))
      return true;
    if (!existsSync7(kept)) {
      copyNoClobber(file, kept);
      if (sameBytes(file, kept))
        return true;
    }
  }
  return false;
}
function adoptFolder(from, to) {
  if (from === to)
    return true;
  if (!existsSync7(from))
    return true;
  let settled = true;
  const aside = join32(dirname21(to), ADOPT_CONFLICTS_DIR, basename14(from));
  for (const file of filesBelow(from)) {
    const rel = relative10(from, file);
    const target = join32(to, rel);
    try {
      const landed = copyNoClobber(file, target) || sameBytes(file, target) || keepAside(file, aside, rel);
      if (!landed || !sameLanded(file, target, aside, rel)) {
        settled = false;
        continue;
      }
      unlinkSync9(file);
    } catch {
      settled = false;
    }
  }
  removeEmptyDirs(from);
  return settled && filesBelow(from).length === 0;
}
function seedFolderOnce(from, to, marker) {
  if (existsSync7(marker) || !existsSync7(from))
    return;
  const begun = `${marker}.begun`;
  try {
    mkdirOwnerOnly(dirname21(marker));
    writeFileSync3(begun, "", { mode: 384 });
    const seeded = [];
    for (const file of filesBelow(from)) {
      const rel = relative10(from, file);
      if (copyNoClobber(file, join32(to, rel)))
        seeded.push(rel.split(sep8).join("/"));
    }
    writeFileSync3(marker, `${JSON.stringify({ from, seeded }, null, 2)}
`);
    tryUnlink(begun);
  } catch {}
}
var ADOPT_CONFLICTS_DIR = "adopt-conflicts", TEMP_INFIX = ".adopt-", TEMP_NAME_RE, COPY_CHUNK_BYTES2;
var init_state_moves = __esm(() => {
  init_fs();
  init_owner_acl();
  TEMP_NAME_RE = /^\..+\.adopt-[0-9a-f]{12}$/;
  COPY_CHUNK_BYTES2 = 1024 * 1024;
});

// src/core/state/machine-state.ts
import { existsSync as existsSync8, readdirSync as readdirSync7, writeFileSync as writeFileSync4 } from "node:fs";
import { dirname as dirname22, join as join33, relative as relative11, sep as sep9 } from "node:path";
function adoptOnce(from, to) {
  const key = moveKey(from, to);
  if (from === to || ADOPTED.has(key) || !existsSync8(from))
    return;
  if (adoptFolder(from, to))
    ADOPTED.add(key);
}
function seedFromVaultOnce(vault, root) {
  seedFolderOnce(join33(vault, DERIVED_STORE_DIR), join33(root, DERIVED_STORE_DIR), seedMarker(vault, root));
}
function seedMarker(vault, root) {
  return join33(root, SEEDED_MARKER_DIR, `${vaultKey(vault)}.json`);
}
function backupFilesOf(local) {
  return join33(dirname22(local), MIGRATION_BACKUP_DIR, MIGRATION_BACKUP_FILES_DIR);
}
function restoreBackupOnce(local) {
  if (RESTORED.has(local))
    return;
  const migration = dirname22(local);
  const marker = join33(migration, BACKUP_RESTORED_MARKER);
  if (existsSync8(marker)) {
    RESTORED.add(local);
    return;
  }
  const files = backupFilesOf(local);
  if (!existsSync8(files)) {
    RESTORED.add(local);
    return;
  }
  try {
    const restored = [];
    for (const file of filesBelow(files)) {
      const rel = relative11(files, file);
      if (restoreFile(file, local, rel))
        restored.push(rel.split(sep9).join("/"));
    }
    writeFileSync4(marker, `${JSON.stringify({ restored }, null, 2)}
`);
    RESTORED.add(local);
  } catch {}
}
function machineStateLocation(vault, configPath) {
  return settled(stateLayout(vault, configPath));
}
function settled(layout) {
  for (const step of settleSteps(layout)) {
    if (step.kind === "adopt")
      adoptOnce(step.from, step.to);
    else if (step.kind === "seed")
      seedFromVaultOnce(step.vault, step.root);
    else
      restoreBackupOnce(step.local);
  }
  return locationOf(layout);
}
function rememberedStateLocation(vault) {
  const foundUnder = `${switchMarkerStamp()}\x00${configuredStoreStamp()}`;
  const kept = REMEMBERED.get(vault);
  if (kept?.foundUnder === foundUnder && storeIdentityStands(kept.store) && !(kept.fresh && existsSync8(join33(vault, BRAIN_ROOT_REL)))) {
    return kept.location;
  }
  const layout = stateLayout(vault, undefined);
  const location = settled(layout);
  const unsettled = pendingSourcesOf(layout, migrationLocalRoot(null)).sources.length > 0;
  if (layout.kind !== "vault" && layout.identity !== undefined && !unsettled) {
    const { identity: store, kind } = layout;
    REMEMBERED.set(vault, { location, foundUnder, store, fresh: kind === "fresh" });
  } else
    REMEMBERED.delete(vault);
  return location;
}
function settleSteps(layout, allStoresLocal = migrationLocalRoot(null)) {
  const steps = [];
  if (layout.kind === "fresh") {
    const { root, storeId, vault: bare } = layout;
    if (storeId !== null) {
      steps.push({
        kind: "adopt",
        from: join33(deviceStateDir(null), freshVaultRel(bare)),
        to: root
      });
    }
    steps.push({ kind: "seed", vault: bare, root });
  } else if (layout.kind === "local") {
    const { root, storeId } = layout;
    if (storeId !== null)
      steps.push({ kind: "adopt", from: allStoresLocal, to: root });
    if (layout.vault !== null) {
      const switched = layout.vault;
      steps.push({
        kind: "adopt",
        from: join33(deviceStateDir(null), freshVaultRel(switched)),
        to: root
      });
      if (storeId !== null) {
        steps.push({
          kind: "adopt",
          from: join33(deviceStateDir(storeId), freshVaultRel(switched)),
          to: root
        });
      }
      if (!pathPresent(switched, join33(switched, BRAIN_ROOT_REL))) {
        steps.push({ kind: "seed", vault: switched, root });
      }
    }
    steps.push({ kind: "restore", local: root });
  }
  return steps;
}
function pendingStoreStateSources(storeStateDir, storeId) {
  const local = (base) => join33(base, MIGRATION_STATE_DIR, MIGRATION_LOCAL_DIR);
  return pendingSourcesOf({ kind: "local", root: local(storeStateDir), storeId, vault: null }, local(dirname22(storeStateDir)));
}
function pendingSourcesOf(layout, allStoresLocal) {
  const sources = [];
  for (const step of settleSteps(layout, allStoresLocal)) {
    if (step.kind === "adopt") {
      const settledMove = ADOPTED.has(moveKey(step.from, step.to));
      if (step.from !== step.to && !settledMove && existsSync8(step.from)) {
        sources.push({ from: step.from, to: step.to });
      }
    } else if (step.kind === "seed") {
      const from = join33(step.vault, DERIVED_STORE_DIR);
      if (!existsSync8(seedMarker(step.vault, step.root)) && existsSync8(from)) {
        sources.push({ from, to: join33(step.root, DERIVED_STORE_DIR) });
      }
    } else if (!RESTORED.has(step.local)) {
      const files = backupFilesOf(step.local);
      if (!existsSync8(join33(dirname22(step.local), BACKUP_RESTORED_MARKER)) && existsSync8(files)) {
        sources.push({ from: files, to: step.local });
      }
    }
  }
  return { location: locationOf(layout), sources };
}
function machineStateRoot(vault, configPath) {
  return machineStateLocation(vault, configPath).root;
}
function machineStatePath(vault, ...segments) {
  return machineStatePathIn(machineStateRoot(vault), ...segments);
}
function machineStatePathIn(root, ...segments) {
  const path = ensureInsideVault(join33(root, ...segments), root);
  assertOutsideCore(root, path);
  return path;
}
function machineRecordToClear(vault, name) {
  const dir = deviceStateDir(null);
  return pathIsInside(landingPath(dir), landingPath(vault)) ? null : join33(dir, name);
}
function machineRecordPath(vault, name) {
  const path = machineRecordToClear(vault, name);
  if (path === null)
    return null;
  try {
    const store = landingPath(resolveConfiguredStoreRoot().root);
    return pathIsInside(landingPath(dirname22(path)), store) ? null : path;
  } catch {
    return null;
  }
}
function machineRecordKey(path) {
  const real = landingPath(path);
  return vaultKey(process.platform === "win32" ? real.toLowerCase() : real);
}
function stateFolderBeganHere(vault, folder) {
  const layout = peekStateLayout(vault);
  if (layout.kind === "vault" || pathIsInside(landingPath(layout.root), landingPath(vault))) {
    return false;
  }
  if (pathPresent(vault, join33(vault, DERIVED_STORE_DIR, folder)))
    return false;
  try {
    if (layout.kind === "local") {
      const besides = namesIn(dirname22(layout.root)).filter((name) => name !== MIGRATION_LOCAL_DIR);
      if (besides.length > 0)
        return false;
    }
    return namesIn(join33(layout.root, SEEDED_MARKER_DIR)).length === 0;
  } catch {
    return false;
  }
}
function namesIn(dir) {
  try {
    return readdirSync7(dir);
  } catch (error) {
    if (error.code === "ENOENT")
      return [];
    throw error;
  }
}
var BACKUP_RESTORED_MARKER = "local-restored.json", ADOPTED, moveKey = (from, to) => `${from}\x00${to}`, SEEDED_MARKER_DIR, RESTORED, REMEMBERED;
var init_machine_state = __esm(() => {
  init_fs();
  init_fs();
  init_path_constants();
  init_path_safety();
  init_store_only();
  init_store_paths();
  init_layout2();
  init_state_moves();
  ADOPTED = new Set;
  SEEDED_MARKER_DIR = join33(DERIVED_STORE_DIR, "seeded-from-vault");
  RESTORED = new Set;
  REMEMBERED = new Map;
});

// src/core/store/freeze-gate.ts
import { lstatSync as lstatSync14, readFileSync as readFileSync20, statSync as statSync19 } from "node:fs";
import { isAbsolute as isAbsolute12, join as join34, relative as relative12, resolve as resolve21 } from "node:path";
function isAuditLaneStoreWrite(stream, kind) {
  return AUDIT_LANE_STORE_WRITES.some((w) => w.stream === stream && w.kind === kind);
}
function isViewLogStoreWrite(stream, kind) {
  return VIEW_LOG_STORE_WRITES.some((w) => w.stream === stream && w.kind === kind);
}
function markerPathIn(root) {
  return join34(machineStatePathIn(root, BRAIN_INTERNAL_STATE_REL), FROZEN_MARKER_FILE);
}
function provesNoMarker(err) {
  return ABSENT_CODES2.has(codeOf2(err));
}
function markerOfFailedLook(err) {
  if (provesNoMarker(err))
    return null;
  const code = codeOf2(err);
  return Object.freeze({
    ...UNREADABLE_MARKER,
    reason: `${FREEZE_MARKER_UNREADABLE_REASON} (${code})`
  });
}
function freezeMarkerUnexamined(marker) {
  return marker.frozen_at === "" && marker.reason.startsWith(`${FREEZE_MARKER_UNREADABLE_REASON} (`);
}
function freezeMarkerBrokenLink(marker) {
  return marker.frozen_at === "" && marker.reason.startsWith(BROKEN_LINK_REASON);
}
function unexaminedMarkerRemedy(marker) {
  return freezeMarkerBrokenLink(marker) ? `It is a link that leads nowhere: \`${FREEZE_NEXT_COMMAND}\` removes the link, and writing goes on` : "Make its folder and every folder above it readable for this account (for a link, those " + "of its target too), and writing goes on " + `unless the vault is frozen; then \`${FREEZE_NEXT_COMMAND}\` lifts it`;
}
function parseMarker2(path) {
  reloadCount += 1;
  let parsed;
  try {
    parsed = JSON.parse(readFileSync20(path, "utf8"));
  } catch {
    return UNREADABLE_MARKER;
  }
  if (parsed === null || typeof parsed !== "object")
    return UNREADABLE_MARKER;
  if (typeof parsed.frozen_at !== "string" || parsed.frozen_at === "")
    return UNREADABLE_MARKER;
  return Object.freeze({
    schema: typeof parsed.schema === "number" ? parsed.schema : FREEZE_MARKER_SCHEMA_VERSION,
    frozen_at: parsed.frozen_at,
    by: typeof parsed.by === "string" ? parsed.by : "",
    device_id: typeof parsed.device_id === "string" ? parsed.device_id : "",
    reason: typeof parsed.reason === "string" ? parsed.reason : ""
  });
}
function markerAt(path) {
  const readAtMs = Date.now();
  let stat;
  try {
    stat = lstatSync14(path, { bigint: true, throwIfNoEntry: false });
  } catch (err) {
    MARKER_STAMPS.delete(path);
    return markerOfFailedLook(err);
  }
  if (stat?.isSymbolicLink() === true) {
    try {
      stat = statSync19(path, { bigint: true });
    } catch (err) {
      MARKER_STAMPS.delete(path);
      const code = codeOf2(err);
      if (code !== "ELOOP" && !ABSENT_CODES2.has(code))
        return markerOfFailedLook(err);
      return Object.freeze({ ...UNREADABLE_MARKER, reason: `${BROKEN_LINK_REASON}${code})` });
    }
  }
  if (stat === undefined) {
    MARKER_STAMPS.delete(path);
    return null;
  }
  const cached = MARKER_STAMPS.get(path);
  if (cached !== undefined && stampVouches(cached.stamp, stat)) {
    return cached.marker;
  }
  const marker = parseMarker2(path);
  MARKER_STAMPS.set(path, { stamp: stampOfStats(stat, readAtMs), marker });
  return marker;
}
function readFreezeMarker(vault) {
  const location = rememberedStateLocation(resolve21(vault));
  let path = MARKER_PATHS.get(location.root);
  if (path === undefined) {
    path = markerPathIn(location.root);
    if (location.relocated)
      MARKER_PATHS.set(location.root, path);
  }
  return markerAt(path);
}
function readStoreFreezeMarkerPeeked(storeStateDir, storeId) {
  const dir = resolve21(storeStateDir);
  return peekedMarker(() => pendingStoreStateSources(dir, storeId));
}
function peekedMarker(pending) {
  const { location, sources } = pending();
  const target = markerPathIn(location.root);
  const marker = markerAt(target);
  if (marker !== null)
    return marker;
  for (const source of sources) {
    const rel = relative12(source.to, target);
    if (rel === "" || rel.startsWith("..") || isAbsolute12(rel))
      continue;
    const copy = markerAt(join34(source.from, rel));
    if (copy !== null && !freezeMarkerBrokenLink(copy))
      return copy;
  }
  return null;
}
function vaultFrozenNotice(vault, marker) {
  const why = marker.reason === "" ? "no reason given" : marker.reason;
  if (freezeMarkerUnexamined(marker)) {
    return degradationNotice({
      code: DEGRADATION_CODE.vaultFrozen,
      site: SITE,
      path: resolve21(vault),
      detail: `refusing to write: the freeze marker ${BRAIN_INTERNAL_STATE_REL}/${FROZEN_MARKER_FILE} ` + `cannot be examined (${why}), so this vault counts as frozen. ` + `${unexaminedMarkerRemedy(marker)}. \`${EXAMINE_NEXT_COMMAND}\` names the place`
    });
  }
  return degradationNotice({
    code: DEGRADATION_CODE.vaultFrozen,
    site: SITE,
    path: resolve21(vault),
    detail: `refusing to write: this vault was frozen at ${marker.frozen_at} by ` + `${marker.by === "" ? "an unnamed agent" : marker.by} (${why}). ` + `Run \`${FREEZE_NEXT_COMMAND}\` to lift it`
  });
}
function assertVaultNotFrozen(vault) {
  const marker = readFreezeMarker(vault);
  if (marker === null)
    return;
  throw new VaultFrozenError(vaultFrozenNotice(vault, marker), marker);
}
var FREEZE_MARKER_SCHEMA_VERSION = 1, FROZEN_MARKER_FILE = "frozen.json", SITE = "brain.freeze", FREEZE_NEXT_COMMAND = "o2b brain unfreeze", EXAMINE_NEXT_COMMAND = "o2b brain doctor", FREEZE_MARKER_UNREADABLE_REASON = "marker-unreadable", WRITE_LANE2, AUDIT_LANE_STORE_WRITES, VIEW_LOG_STORE_WRITES, VaultFrozenError, UNREADABLE_MARKER, MARKER_STAMPS, MARKER_PATHS, reloadCount = 0, ABSENT_CODES2, BROKEN_LINK_REASON, codeOf2 = (err) => err?.code ?? "unknown";
var init_freeze_gate = __esm(() => {
  init_fs();
  init_integrity();
  init_path_constants();
  init_machine_state();
  WRITE_LANE2 = Object.freeze({
    content: "content",
    audit: "audit"
  });
  AUDIT_LANE_STORE_WRITES = Object.freeze([
    Object.freeze({ stream: "log", kind: "log-event" }),
    Object.freeze({ stream: "events", kind: "attestation" })
  ]);
  VIEW_LOG_STORE_WRITES = Object.freeze([
    Object.freeze({ stream: "log", kind: "view-render" }),
    Object.freeze({ stream: "log", kind: "view-pass" }),
    Object.freeze({ stream: "log", kind: "view-replaced" })
  ]);
  VaultFrozenError = class VaultFrozenError extends Error {
    notice;
    frozen_at;
    by;
    reason;
    next_command;
    constructor(notice, marker, options) {
      super(formatDegradationNotice(notice), options);
      this.name = "VaultFrozenError";
      this.notice = notice;
      this.frozen_at = marker.frozen_at;
      this.by = marker.by;
      this.reason = marker.reason;
      this.next_command = freezeMarkerUnexamined(marker) && !freezeMarkerBrokenLink(marker) ? EXAMINE_NEXT_COMMAND : FREEZE_NEXT_COMMAND;
    }
  };
  UNREADABLE_MARKER = Object.freeze({
    schema: FREEZE_MARKER_SCHEMA_VERSION,
    frozen_at: "",
    by: "",
    device_id: "",
    reason: FREEZE_MARKER_UNREADABLE_REASON
  });
  MARKER_STAMPS = new Map;
  MARKER_PATHS = new Map;
  ABSENT_CODES2 = new Set(["ENOENT", "ENOTDIR", "ENAMETOOLONG"]);
  BROKEN_LINK_REASON = `${FREEZE_MARKER_UNREADABLE_REASON} (broken link, `;
});

// src/core/brain/freeze-marker.ts
var init_freeze_marker = __esm(() => {
  init_machine_state();
  init_freeze_gate();
  init_freeze_gate();
});

// src/core/runtime/process-alive.ts
function processAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0)
    return false;
  if (pid === process.pid)
    return true;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error.code === "EPERM";
  }
}
var RUNNING_PROCESS, STEP_COLLECT_MIN_RSS_BYTES;
var init_process_alive = __esm(() => {
  RUNNING_PROCESS = Object.freeze({ pid: process.pid, processAlive });
  STEP_COLLECT_MIN_RSS_BYTES = 256 * 1024 * 1024;
});

// src/core/runtime/process-identity.ts
import { spawnSync as spawnSync2 } from "node:child_process";
import { closeSync as closeSync17, openSync as openSync13, readFileSync as readFileSync21, readlinkSync as readlinkSync5, readSync as readSync9, statSync as statSync20 } from "node:fs";
function linuxIdentity(pid) {
  const stat = readFileSync21(`/proc/${pid}/stat`, "utf8");
  const fields = stat.slice(stat.lastIndexOf(")") + 2).split(" ");
  const ticks = fields[STAT_STARTTIME_INDEX];
  if (ticks === undefined || !/^\d+$/.test(ticks))
    return null;
  let boot = "";
  try {
    boot = readFileSync21("/proc/sys/kernel/random/boot_id", "utf8").trim();
  } catch {}
  return `linux:${boot}:${ticks}`;
}
function query(command, args, env, timeoutMs = QUERY_TIMEOUT_MS) {
  const out = waitingForCommand(timeoutMs, (timeout) => spawnSync2(command, args, {
    encoding: "utf8",
    timeout,
    windowsHide: true,
    env: env ?? process.env
  }));
  return out.status === 0 && typeof out.stdout === "string" ? out.stdout.trim() : "";
}
function openProcessTimes() {
  const { getBuiltinModule } = process;
  const ffi = getBuiltinModule?.("bun:ffi");
  if (ffi === undefined)
    return null;
  const { ptr: pointer, u32, i32, i64_fast: handle } = ffi.FFIType;
  const kernel = ffi.dlopen("kernel32.dll", {
    OpenProcess: { args: [u32, i32, u32], returns: handle },
    GetExitCodeProcess: { args: [handle, pointer], returns: i32 },
    GetProcessTimes: { args: [handle, pointer, pointer, pointer, pointer], returns: i32 },
    CloseHandle: { args: [handle], returns: i32 }
  }).symbols;
  return {
    startOf: (pid) => {
      const opened = kernel.OpenProcess(QUERY_LIMITED_INFORMATION, 0, pid);
      if (Number(opened) === 0)
        return null;
      try {
        const exitCode = new Uint32Array(1);
        const times = new BigUint64Array(4);
        const running = kernel.GetExitCodeProcess(opened, ffi.ptr(exitCode)) !== 0 && exitCode[0] === STILL_ACTIVE;
        if (!running)
          return null;
        const read = kernel.GetProcessTimes(opened, ffi.ptr(times, 0), ffi.ptr(times, 8), ffi.ptr(times, 16), ffi.ptr(times, 24));
        return read === 0 ? null : times[0];
      } finally {
        kernel.CloseHandle(opened);
      }
    }
  };
}
function windowsLook(pid) {
  if (processTimes === undefined) {
    try {
      processTimes = openProcessTimes();
    } catch {
      processTimes = null;
    }
  }
  if (processTimes === null)
    return;
  const created = processTimes.startOf(pid);
  return created === null ? null : `win32:${created}`;
}
function windowsIdentity(pid, timeoutMs) {
  const seen = windowsLook(pid);
  if (seen !== undefined)
    return seen;
  const out = query("powershell.exe", [
    "-NoProfile",
    "-NonInteractive",
    "-Command",
    `(Get-Process -Id ${pid} -ErrorAction Stop).StartTime.ToFileTimeUtc()`
  ], undefined, timeoutMs);
  return /^\d+$/.test(out) ? `win32:${out}` : null;
}
function psIdentity(pid, timeoutMs) {
  const out = query(process.platform === "darwin" ? "/bin/ps" : "ps", ["-o", "lstart=", "-p", String(pid)], {
    ...process.env,
    LC_ALL: "C",
    TZ: "UTC"
  }, timeoutMs);
  return out === "" ? null : `ps:${out.replace(/\s+/g, " ")}`;
}
function processStartIdentity(pid, timeoutMs = QUERY_TIMEOUT_MS) {
  if (!Number.isInteger(pid) || pid <= 0)
    return null;
  if (pid === process.pid && own !== undefined)
    return own;
  let identity;
  try {
    if (process.platform === "linux")
      identity = linuxIdentity(pid);
    else if (process.platform === "win32")
      identity = windowsIdentity(pid, timeoutMs);
    else
      identity = psIdentity(pid, timeoutMs);
  } catch {
    identity = null;
  }
  if (pid === process.pid && (identity !== null || !commandWaitCut(timeoutMs))) {
    own = identity;
  }
  return identity;
}
var QUERY_TIMEOUT_MS = 15000, STAT_STARTTIME_INDEX = 19, QUERY_LIMITED_INFORMATION = 4096, STILL_ACTIVE = 259, processTimes, own;
var init_process_identity = __esm(() => {
  init_connection_context();
  init_process_alive();
});

// src/core/store/holder-liveness.ts
function identitiesNameTwoProcesses(recorded, current) {
  const before = /^linux:([^:]*):(\d+)$/.exec(recorded);
  const now = /^linux:([^:]*):(\d+)$/.exec(current);
  if (before === null || now === null)
    return true;
  return before[2] !== now[2] || before[1] !== "" && now[1] !== "";
}
function holderLivenessOf(started, current) {
  if (started === undefined || started === null || current === null)
    return "unknown";
  if (current === started)
    return "alive";
  return identitiesNameTwoProcesses(started, current) ? "dead" : "unknown";
}
function holderLiveness(pid, started, probes) {
  if (!probes.alive(pid))
    return "dead";
  if (started === undefined || started === null)
    return "unknown";
  return holderLivenessOf(started, probes.identity(pid, QUERY_TIMEOUT_MS2));
}
function gateHolderLiveness(gate, judge, probes) {
  if (judge === "cheap")
    return probes.alive(gate.pid) ? "unknown" : "dead";
  return holderLiveness(gate.pid, gate.started, probes);
}
function parseHolder(text) {
  try {
    const v = JSON.parse(text);
    const { pid, started, at, token } = v;
    if (typeof pid !== "number" || !Number.isInteger(pid) || pid <= 0)
      return null;
    if (typeof at !== "number" || typeof token !== "string")
      return null;
    if (started !== null && typeof started !== "string")
      return null;
    return { pid, started, at, token };
  } catch {
    return null;
  }
}
var QUERY_TIMEOUT_MS2 = 15000, HOLDER_SUFFIX = ".holder";

// src/core/migration-gate.ts
import { AsyncLocalStorage as AsyncLocalStorage4 } from "node:async_hooks";
import { mkdirSync as mkdirSync9, readFileSync as readFileSync22, realpathSync as realpathSync8, statSync as statSync21, unlinkSync as unlinkSync10 } from "node:fs";
import { basename as basename15, dirname as dirname23, isAbsolute as isAbsolute13, join as join35, relative as relative13, resolve as resolve22, sep as sep10 } from "node:path";
function gateRunKind(gate) {
  if (gate.run_id.startsWith("migrate-"))
    return GATE_RUN_KIND.migration;
  if (gate.run_id.startsWith("rollback-"))
    return GATE_RUN_KIND.rollback;
  if (gate.run_id.startsWith("remove-legacy-"))
    return GATE_RUN_KIND.removal;
  return GATE_RUN_KIND.unknown;
}
function stateRootOf(source) {
  return "storesStateDir" in source ? dirname23(source.storesStateDir) : stateRootDir2(source);
}
function migrationGatePath(source = processDirsEnv()) {
  return join35(stateRootOf(source), GATE_FILE);
}
function canonicalVault(vault) {
  resolveCount++;
  let path;
  try {
    path = realpathSync8(vault);
  } catch {
    path = resolve22(vault);
  }
  return process.platform === "win32" ? path.toLowerCase() : path;
}
function gateNames(gate, vault) {
  return canonicalVault(gate.vault) === canonicalVault(vault);
}
function readGate(source) {
  const state = readGateState(source);
  return { state: state.state, text: state.text };
}
function readGateState(source) {
  const path = migrationGatePath(source);
  let text = null;
  let code = "";
  for (let attempt = 0;attempt < READ_ATTEMPTS && text === null; attempt++) {
    if (attempt > 0)
      sleepSync(READ_RETRY_MS);
    try {
      text = readFileSync22(path, "utf8");
    } catch (err) {
      code = String(err.code ?? "EIO");
      if (code === "ENOENT")
        return { state: { kind: "none" }, text: null };
    }
  }
  if (text === null)
    return { state: { kind: "unreadable", code }, text: null };
  try {
    const parsed = JSON.parse(text);
    if (typeof parsed.vault === "string" && parsed.vault !== "" && typeof parsed.run_id === "string") {
      const held = {
        kind: "held",
        gate: {
          vault: parsed.vault,
          run_id: parsed.run_id,
          since: typeof parsed.since === "string" ? parsed.since : "",
          pid: typeof parsed.pid === "number" ? parsed.pid : 0,
          ...typeof parsed.started === "string" ? { started: parsed.started } : {}
        }
      };
      return { state: held, text };
    }
  } catch {}
  return { state: { kind: "damaged" }, text };
}
function progressPath(source = processDirsEnv()) {
  return join35(stateRootOf(source), PROGRESS_FILE);
}
function readMigrationGateProgress(runId, dirs) {
  try {
    const parsed = JSON.parse(readFileSync22(progressPath(dirs), "utf8"));
    if (parsed["run_id"] !== runId || typeof parsed["progress"] !== "string")
      return null;
    const journaled = parsed["journaled"];
    const planned = parsed["planned"];
    const counted = Number.isInteger(journaled) && Number.isInteger(planned);
    return {
      run_id: runId,
      progress: parsed["progress"],
      ...counted ? { journaled, planned } : {}
    };
  } catch {
    return null;
  }
}
function describeImportCounts(p) {
  return `${p.journaled} of about ${Math.max(p.planned, p.journaled)} legacy items imported so far`;
}
function describeMigrationGateProgress(p) {
  return p.journaled !== undefined && p.planned !== undefined ? `${p.progress}, ${describeImportCounts({ journaled: p.journaled, planned: p.planned })}` : p.progress;
}
function readGateProgress(gate, dirs) {
  const p = readMigrationGateProgress(gate.run_id, dirs);
  return p === null ? null : describeMigrationGateProgress(p);
}
function assertNoMigrationInProgress(vault, dirs) {
  const refusal = migrationGateRefusal(vault, dirs);
  if (refusal === null)
    return;
  const recorder = REFUSALS.getStore();
  if (recorder !== undefined && recorder.refused === null)
    recorder.refused = refusal;
  throw refusal;
}
function migrationGateRefusal(vault, dirs) {
  const gated = gatedFor(vault, dirs);
  if (gated === null)
    return null;
  if ("fault" in gated)
    return new MigrationInProgressError(UNREADABLE_GATE, gated);
  return new MigrationInProgressError(gated.gate, {
    holder: refusalHolder(gated.gate),
    progress: readGateProgress(gated.gate, dirs)
  });
}
function gatedFor(vault, dirs) {
  const { state, text } = readGate(dirs);
  if (state.kind === "none")
    return null;
  if (state.kind !== "held") {
    return {
      fault: {
        kind: state.kind,
        path: migrationGatePath(dirs),
        ...state.kind === "unreadable" ? { code: state.code } : {}
      }
    };
  }
  const gate = state.gate;
  if (!gateNamesCached(text ?? "", gate, vault))
    return null;
  if (holderScope !== null && holderScope === canonicalVault(gate.vault)) {
    if (gate.pid === process.pid)
      return null;
  }
  return { gate };
}
function gateNamesCached(text, gate, vault) {
  const key = `${text}\x00${vault}\x00${fsIdentity(gate.vault)}\x00${fsIdentity(vault)}`;
  const known = NAMES.get(key);
  if (known !== undefined)
    return known;
  const answer = gateNames(gate, vault);
  if (NAMES.size >= NAMES_LIMIT)
    NAMES.clear();
  NAMES.set(key, answer);
  return answer;
}
function fsIdentity(path) {
  statCount++;
  try {
    const stat = statSync21(path, { bigint: true, throwIfNoEntry: false });
    return stat === undefined ? "missing" : `${stat.dev}:${stat.ino}`;
  } catch {
    return "unreadable";
  }
}
function refusalHolder(gate) {
  const judge = JUDGE.getStore() ?? "exact";
  const key = `${judge}:${gate.pid}:${gate.started ?? ""}`;
  const now = Date.now();
  const known = HOLDERS.get(key);
  if (known !== undefined && now - known.at >= 0 && now - known.at < HOLDER_TTL_MS) {
    return known.holder;
  }
  const liveness = gateHolderLiveness(gate, judge, HOLDER_PROBES);
  const holder = liveness === "alive" ? GATE_HOLDER.running : liveness === "dead" ? GATE_HOLDER.stopped : GATE_HOLDER.unknown;
  if (HOLDERS.size >= NAMES_LIMIT)
    HOLDERS.clear();
  HOLDERS.set(key, { at: now, holder });
  return holder;
}
var HOLDER_PROBES, GATE_FILE = "migration-gate.json", PROGRESS_FILE = "migration-gate-progress.json", MIGRATION_GATE_NEXT_COMMAND = "o2b brain migrate-store --resume", ROLLBACK_GATE_NEXT_COMMAND = "o2b brain migrate-store --rollback", REMOVAL_GATE_NEXT_COMMAND = "o2b brain migrate-store --remove-legacy", GATE_RUN_KIND, RUN_NAME, RUN_COMMAND, GATE_RETRY, GATE_HOLDER, FORCE_RELEASE_GATE_COMMAND = "o2b brain migrate-store --force-release-gate", NOTHING_WRITTEN = "the write was refused and nothing was written", MigrationInProgressError, resolveCount = 0, statCount = 0, READ_ATTEMPTS = 3, READ_RETRY_MS = 25, UNREADABLE_GATE, holderScope = null, NAMES, NAMES_LIMIT = 64, HOLDER_TTL_MS = 5000, HOLDERS, JUDGE, REFUSALS;
var init_migration_gate = __esm(() => {
  init_fs_atomic();
  init_platform_dirs2();
  init_process_alive();
  init_process_identity();
  HOLDER_PROBES = {
    alive: (pid) => processAlive(pid),
    identity: (pid, timeoutMs) => processStartIdentity(pid, timeoutMs)
  };
  GATE_RUN_KIND = Object.freeze({
    migration: "migration",
    rollback: "rollback",
    removal: "removal",
    unknown: "unknown"
  });
  RUN_NAME = Object.freeze({
    migration: "a brain store migration of this vault",
    rollback: "the rollback of the brain store migration of this vault",
    removal: "the removal of this vault's legacy brain tree",
    unknown: "a brain store migration of this vault"
  });
  RUN_COMMAND = Object.freeze({
    migration: MIGRATION_GATE_NEXT_COMMAND,
    rollback: ROLLBACK_GATE_NEXT_COMMAND,
    removal: REMOVAL_GATE_NEXT_COMMAND,
    unknown: MIGRATION_GATE_NEXT_COMMAND
  });
  GATE_RETRY = Object.freeze({
    later: "later",
    recover: "recover"
  });
  GATE_HOLDER = Object.freeze({
    running: "running",
    unknown: "unknown",
    stopped: "stopped"
  });
  MigrationInProgressError = class MigrationInProgressError extends Error {
    gate;
    name = "MigrationInProgressError";
    next_command;
    kind;
    holder;
    retry;
    progress;
    fault;
    constructor(gate, facts = {}) {
      const kind = gateRunKind(gate);
      const holder = facts.holder ?? GATE_HOLDER.unknown;
      const progress = facts.progress ?? null;
      const fault = facts.fault ?? null;
      const since = gate.since === "" ? "an unknown time" : gate.since;
      const command = RUN_COMMAND[kind];
      const running = `${RUN_NAME[kind]} holds this machine's migration gate (run ${gate.run_id}, since ${since}` + `${progress === null ? "" : `, ${progress}`})`;
      let what;
      let remedy;
      let next = command;
      let retry = GATE_RETRY.later;
      if (fault?.kind === "unreadable") {
        what = `this machine's migration gate ${fault.path} cannot be read (${fault.code ?? "EIO"}), ` + "so a brain store migration of any vault may hold it";
        remedy = "Writes stay refused until it can be read: fix its permissions, or remove the file " + "if no migration is running";
        next = null;
        retry = GATE_RETRY.recover;
      } else if (fault?.kind === "damaged") {
        what = `this machine's migration gate ${fault.path} is damaged (it does not read as a gate), ` + "so a brain store migration of any vault may hold it";
        remedy = `Writes stay refused until it is gone: if no migration is running, run \`${FORCE_RELEASE_GATE_COMMAND}\``;
        next = FORCE_RELEASE_GATE_COMMAND;
        retry = GATE_RETRY.recover;
      } else if (holder === GATE_HOLDER.stopped) {
        what = `${RUN_NAME[kind]} (run ${gate.run_id}, started ${since}) stopped without ` + `finishing: its process ${gate.pid} is gone and the run still holds this ` + "machine's migration gate";
        remedy = "Writes stay refused until the run is continued: the next start of Open Second " + `Brain does that for an automatic migration, or run \`${command}\``;
        retry = GATE_RETRY.recover;
      } else if (holder === GATE_HOLDER.unknown) {
        what = `${running}; its process ${gate.pid} is alive, but whether it is the run's own ` + "process cannot be told";
        remedy = "Try again when it has finished; if no migration is running, " + `\`${FORCE_RELEASE_GATE_COMMAND}\` opens the gate`;
        next = null;
      } else {
        what = `${RUN_NAME[kind]} is running on this machine (run ${gate.run_id}, since ${since}` + `${progress === null ? "" : `, ${progress}`})`;
        remedy = "Try again when it has finished";
        next = null;
      }
      super(`${what}; ${NOTHING_WRITTEN}. ${remedy}`);
      this.gate = gate;
      this.kind = kind;
      this.holder = holder;
      this.progress = progress;
      this.fault = fault;
      this.retry = retry;
      this.next_command = next;
    }
  };
  UNREADABLE_GATE = Object.freeze({
    vault: "",
    run_id: "unknown",
    since: "",
    pid: 0
  });
  NAMES = new Map;
  HOLDERS = new Map;
  JUDGE = new AsyncLocalStorage4;
  REFUSALS = new AsyncLocalStorage4;
});

// src/core/brain/vault-identity.ts
import { existsSync as existsSync9, readdirSync as readdirSync8, readFileSync as readFileSync23, statSync as statSync22 } from "node:fs";
import { join as join36, resolve as resolve23 } from "node:path";
function vaultIdentityPath(vault) {
  return ensureInsideVault(join36(vault, BRAIN_ROOT_REL, VAULT_IDENTITY_FILE), vault);
}
function readVaultIdentity(vault) {
  const path = vaultIdentityPath(vault);
  if (!existsSync9(path))
    return null;
  try {
    const parsed = JSON.parse(readFileSync23(path, "utf8"));
    if (typeof parsed.vault_id !== "string" || parsed.vault_id.length === 0)
      return null;
    return Object.freeze({
      schema_version: typeof parsed.schema_version === "number" ? parsed.schema_version : VAULT_IDENTITY_SCHEMA_VERSION,
      vault_id: parsed.vault_id,
      created_at: typeof parsed.created_at === "string" ? parsed.created_at : ""
    });
  } catch {
    return null;
  }
}
function currentVaultId(root) {
  let path = MARKER_PATHS2.get(root);
  if (path === undefined) {
    path = vaultIdentityPath(root);
    MARKER_PATHS2.set(root, path);
  }
  const readAtMs = Date.now();
  let stat;
  try {
    stat = statSync22(path, { bigint: true, throwIfNoEntry: false });
  } catch {
    stat = undefined;
  }
  if (stat === undefined) {
    MARKER_STAMPS2.delete(root);
    return null;
  }
  const cached = MARKER_STAMPS2.get(root);
  if (cached !== undefined && stampVouches(cached.stamp, stat)) {
    return cached.vaultId;
  }
  const identity = readVaultIdentity(root);
  if (identity === null) {
    MARKER_STAMPS2.delete(root);
    return null;
  }
  MARKER_STAMPS2.set(root, { stamp: stampOfStats(stat, readAtMs), vaultId: identity.vault_id });
  return identity.vault_id;
}
function vaultMarkerAbsentNotice(vault) {
  const root = resolve23(vault);
  if (currentVaultId(root) !== null)
    return null;
  return degradationNotice({
    code: DEGRADATION_CODE.vaultMarkerAbsent,
    site: SITE2,
    path: root,
    detail: "resolved vault root carries no identity marker; " + "run `o2b brain init` on this root if it is the intended vault"
  });
}
function assertVaultIdentityForWrite(vault, sink, lane = WRITE_LANE2.content) {
  const root = resolve23(vault);
  assertNoMigrationInProgress(root);
  if (lane === WRITE_LANE2.content)
    assertVaultNotFrozen(root);
  const vaultId = currentVaultId(root);
  if (vaultId === null) {
    if (sink !== undefined) {
      const absent = vaultMarkerAbsentNotice(root);
      if (absent !== null)
        emitDegradationNotice(sink, absent);
    }
    return;
  }
  const pinned = PINNED_IDENTITIES.get(root);
  if (pinned === undefined) {
    PINNED_IDENTITIES.set(root, vaultId);
    return;
  }
  if (pinned === vaultId)
    return;
  const mismatch = compareStamps({ [VAULT_ID_FIELD2]: pinned }, { [VAULT_ID_FIELD2]: vaultId })[0];
  const evidence = mismatch;
  throw new VaultIdentityMismatchError(degradationNotice({
    code: DEGRADATION_CODE.vaultMarkerMismatch,
    site: SITE2,
    path: root,
    detail: `refusing to write: the store at this root is not the one this process opened (${formatStampMismatch(evidence)})`
  }), evidence);
}
function holdsLegacyData(brainRoot) {
  const walk = (dir, top) => {
    let entries;
    try {
      entries = readdirSync8(dir, { withFileTypes: true });
    } catch (err) {
      return err.code !== "ENOENT";
    }
    for (const entry of entries) {
      if (entry.isDirectory()) {
        if (top && entry.name === BASES_DIR_NAME)
          continue;
        if (walk(join36(dir, entry.name), false))
          return true;
      } else if (OS_METADATA_NAMES.has(entry.name)) {
        continue;
      } else if (!(top && BOOTSTRAP_ROOT_FILES.has(entry.name))) {
        return true;
      }
    }
    return false;
  };
  return walk(brainRoot, true);
}
function holdsLegacyBrain(vault) {
  if (vault === null || vault.trim() === "")
    return false;
  return holdsLegacyData(join36(vault, BRAIN_ROOT_REL));
}
var VAULT_IDENTITY_SCHEMA_VERSION = 1, VAULT_IDENTITY_FILE = "vault-id.json", SITE2 = "vault-identity", VAULT_ID_FIELD2 = "vault_id", VaultIdentityMismatchError, PINNED_IDENTITIES, MARKER_STAMPS2, MARKER_PATHS2, BASES_DIR_NAME, BOOTSTRAP_ROOT_FILES, OS_METADATA_NAMES;
var init_vault_identity = __esm(() => {
  init_fs_atomic();
  init_fs();
  init_path_safety();
  init_integrity();
  init_integrity();
  init_path_constants();
  init_freeze_marker();
  init_migration_gate();
  init_fs();
  VaultIdentityMismatchError = class VaultIdentityMismatchError extends Error {
    notice;
    mismatch;
    constructor(notice, mismatch) {
      super(formatDegradationNotice(notice));
      this.name = "VaultIdentityMismatchError";
      this.notice = notice;
      this.mismatch = mismatch;
    }
  };
  PINNED_IDENTITIES = new Map;
  MARKER_STAMPS2 = new Map;
  MARKER_PATHS2 = new Map;
  BASES_DIR_NAME = BRAIN_BASES_REL.slice(BRAIN_ROOT_REL.length + 1);
  BOOTSTRAP_ROOT_FILES = new Set([
    BRAIN_CONFIG_FILE,
    BRAIN_MANUAL_FILE,
    VAULT_IDENTITY_FILE
  ]);
  OS_METADATA_NAMES = new Set([
    ".DS_Store",
    "Thumbs.db",
    "desktop.ini",
    ".gitkeep"
  ]);
});

// src/core/brain/paths.ts
import { basename as pathBasename, dirname as dirname24, join as join37, posix as posix11, resolve as resolve24, sep as sep11 } from "node:path";
function brainDirs(vault) {
  const brain = ensureInsideVault(join37(vault, BRAIN_ROOT_REL), vault);
  return {
    brain,
    inbox: ensureInsideVault(join37(vault, BRAIN_INBOX_REL), vault),
    processed: ensureInsideVault(join37(vault, BRAIN_PROCESSED_REL), vault),
    archived: ensureInsideVault(join37(vault, BRAIN_ARCHIVED_SIGNALS_REL), vault),
    pending: ensureInsideVault(join37(vault, BRAIN_PENDING_REL), vault),
    preferences: ensureInsideVault(join37(vault, BRAIN_PREFERENCES_REL), vault),
    retired: ensureInsideVault(join37(vault, BRAIN_RETIRED_REL), vault),
    log: ensureInsideVault(join37(vault, BRAIN_LOG_REL), vault),
    entities: ensureInsideVault(join37(vault, BRAIN_ENTITIES_REL), vault),
    bases: ensureInsideVault(join37(vault, BRAIN_BASES_REL), vault),
    snapshots: ensureInsideVault(join37(vault, BRAIN_SNAPSHOTS_REL), vault)
  };
}
function brainDirsForWrite(vault, notices, lane) {
  assertVaultIdentityForWrite(vault, notices, lane);
  return brainDirs(vault);
}
function preferencePath(vault, slug) {
  return preferencePathUnder(brainDirs(vault), vault, slug);
}
function preferencePathUnder(dirs, vault, slug) {
  const s = validateSlug(slug);
  return ensureInsideVault(join37(dirs.preferences, `pref-${s}.md`), vault);
}
function retiredPath(vault, slug) {
  return retiredPathUnder(brainDirs(vault), vault, slug);
}
function retiredPathUnder(dirs, vault, slug) {
  const s = validateSlug(slug);
  return ensureInsideVault(join37(dirs.retired, `ret-${s}.md`), vault);
}
function validateSlug(slug) {
  const trimmed = slug.trim();
  if (!trimmed)
    throw new Error("slug must not be empty");
  if (trimmed.includes("/") || trimmed.includes("\\")) {
    throw new Error(`slug must not contain path separators: ${slug}`);
  }
  if (/[:*?"<>|\x00-\x1F]/.test(trimmed)) {
    throw new Error(`slug contains invalid character: ${JSON.stringify(slug)}`);
  }
  if (trimmed === ".." || trimmed === "." || /(?:^|[^\w])\.\.(?:$|[^\w])/.test(trimmed)) {
    throw new Error(`slug must not contain '..' traversal: ${slug}`);
  }
  if (/[. ]$/.test(trimmed)) {
    throw new Error(`slug must not end with '.' or whitespace (Windows-incompatible): ${slug}`);
  }
  if (WINDOWS_RESERVED_BASENAME_RE.test(trimmed)) {
    throw new Error(`slug uses a Windows-reserved filename: ${slug}`);
  }
  return trimmed;
}
var WINDOWS_RESERVED_BASENAME_RE, FOLD_PATH_CASE;
var init_paths2 = __esm(() => {
  init_fs_atomic();
  init_path_safety();
  init_paths();
  init_path_constants();
  init_fs();
  init_vault_identity();
  init_paths();
  init_path_safety();
  init_path_constants();
  WINDOWS_RESERVED_BASENAME_RE = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$/i;
  FOLD_PATH_CASE = process.platform === "darwin" || process.platform === "win32";
});

// src/core/store/repair-records.ts
function isRepairAuthority(value) {
  return typeof value === "string" && REPAIR_AUTHORITIES.includes(value);
}
function repairAuthorityRank(authority) {
  return REPAIR_AUTHORITIES.length - REPAIR_AUTHORITIES.indexOf(authority);
}
function repairOf(record) {
  const raw = record.body["repair"];
  if (typeof raw !== "object" || raw === null || Array.isArray(raw))
    return null;
  const r = raw;
  const rule = r["rule"];
  const version = r["version"];
  const run = r["run"];
  const key = r["key"];
  if (typeof rule !== "string" || typeof version !== "string" || typeof run !== "string" || typeof key !== "string") {
    return null;
  }
  return { rule, version, run, key };
}
function text(value) {
  return typeof value === "string" && value.trim() !== "" ? value.trim() : null;
}
function foldRepairUndos(records) {
  const voided = new Set;
  const exempt = new Set;
  for (const record of records) {
    if (record.kind !== REPAIR_UNDO_KIND || record.body["authority"] !== "human")
      continue;
    const rule = text(record.body["rule"]);
    const target = text(record.body["target"]);
    if (rule === null || target === null)
      continue;
    exempt.add(`${rule}\x00${target}`);
    const voids = record.body["voids"];
    if (Array.isArray(voids)) {
      for (const id of voids)
        if (typeof id === "string")
          voided.add(id);
    }
  }
  return { voided, exempt };
}
function withoutVoidedRepairs(records, undos = foldRepairUndos(records)) {
  if (undos.voided.size === 0)
    return records;
  return records.filter((r) => !(undos.voided.has(r.id) && repairOf(r) !== null));
}
function foldQuarantine(records, undos = foldRepairUndos(records)) {
  const out = new Map;
  const ordered = withoutVoidedRepairs(records.filter((r) => r.kind === CONTENT_QUARANTINE_KIND), undos).toSorted(compareRecords);
  for (const record of ordered) {
    const authority = record.body["authority"];
    const target = text(record.body["target"]);
    const flag = record.body["quarantined"];
    if (!isRepairAuthority(authority) || target === null || typeof flag !== "boolean")
      continue;
    const current = out.get(target);
    if (current !== undefined && repairAuthorityRank(authority) < repairAuthorityRank(current.authority)) {
      continue;
    }
    out.set(target, {
      target,
      quarantined: flag,
      reason: text(record.body["reason"]) ?? "",
      authority,
      record
    });
  }
  return out;
}
function quarantinedTargets(records) {
  const out = new Set;
  for (const [target, state] of foldQuarantine(records))
    if (state.quarantined)
      out.add(target);
  return out;
}
var CONTENT_QUARANTINE_KIND = "content-quarantine", REPAIR_UNDO_KIND = "repair-undo", PRODUCT_AUTHORITY = "product", REPAIR_AUTHORITIES;
var init_repair_records = __esm(() => {
  init_envelope2();
  REPAIR_AUTHORITIES = ["human", "agent", "model", PRODUCT_AUTHORITY];
});

// src/core/store/fold.ts
function authorityRank(authority) {
  return AUTHORITIES.length - AUTHORITIES.indexOf(authority);
}
function isAuthority(value) {
  return typeof value === "string" && AUTHORITIES.includes(value);
}
function recordAuthority(record) {
  const value = record.body[AUTHORITY_FIELD];
  return isAuthority(value) ? value : null;
}
function beats(next, current) {
  return authorityRank(next) >= authorityRank(current);
}

class RegisterSet {
  #winners = new Map;
  #history = new Map;
  offer(key, entry) {
    const current = this.#winners.get(key);
    if (current === undefined || beats(entry.authority, current.authority)) {
      this.#winners.set(key, entry);
    }
    const history = this.#history.get(key) ?? [];
    history.push(entry);
    this.#history.set(key, history);
  }
  get(key) {
    const winner = this.#winners.get(key);
    if (winner === undefined)
      return;
    const removed = winner.value === TOMBSTONE;
    return {
      value: removed ? null : winner.value,
      removed,
      winner,
      history: this.#history.get(key)
    };
  }
  keys() {
    return [...this.#winners.keys()].toSorted();
  }
}
var TOMBSTONE;
var init_fold = __esm(() => {
  init_constants();
  init_store_engine();
  init_store_engine();
  TOMBSTONE = /* @__PURE__ */ Symbol("tombstone");
});

// src/core/store/fold-preferences.ts
function copiedFrom(record) {
  if (record.kind !== PREFERENCE_SET_KIND || record.body[AUTHORITY_FIELD] !== PRODUCT)
    return null;
  if (repairOf(record) === null)
    return null;
  const moved = record.body["moved"];
  if (!isPlainObject4(moved))
    return null;
  const authority = moved["authority"];
  const at = typeof moved["at"] === "string" ? parseHlc(moved["at"]) : null;
  const device = moved["device"];
  return isAuthority(authority) && authority !== "human" && at !== null && typeof device === "string" && device !== "" ? { authority, at, device } : null;
}
function isStateOnlyRecord(record) {
  return record.kind === PREFERENCE_SET_KIND && (record.body[STATE_ONLY_FIELD] === true || copiedFrom(record) !== null);
}
function preferenceRecordAuthority(record) {
  return copiedFrom(record)?.authority ?? recordAuthority(record);
}
function foldOrder(a, b) {
  const ka = foldPlace(a);
  const kb = foldPlace(b);
  return compareHlc(ka.hlc, kb.hlc) || (ka.device === kb.device ? 0 : ka.device < kb.device ? -1 : 1) || ka.copy - kb.copy || compareRecords(a, b);
}
function foldPlace(record) {
  const from = copiedFrom(record);
  return from !== null ? { hlc: from.at, device: from.device, copy: -1 } : { hlc: parseHlc(record.hlc), device: record.device, copy: 0 };
}
function inFoldOrder(prepared) {
  return prepared.some((record) => copiedFrom(record) !== null) ? prepared.toSorted(foldOrder) : prepared;
}
function offeredFields(record) {
  const all = Object.entries(record.body["fields"]);
  return isStateOnlyRecord(record) ? all.filter(([name]) => STATE_FIELDS.has(name)) : all;
}
function secondOf(value) {
  const ms = typeof value === "string" ? Date.parse(value) : Number.NaN;
  return Number.isFinite(ms) ? Math.floor(ms / 1000) : null;
}
function endsRetirement(offer, retirement) {
  const { fields } = offer;
  if (fields["status"] === RETIRED)
    return false;
  if (fields["retired_at"] === null)
    return true;
  if (typeof fields["unconfirmed_until"] !== "string")
    return false;
  const created = secondOf(fields["created_at"]);
  const retired = Math.floor(foldPlace(retirement.record).hlc.physical / 1000);
  return created !== null && created >= retired;
}
function holderOf(offers, name) {
  let held;
  for (const offer of offers) {
    if (!(name in offer.fields))
      continue;
    if (held === undefined || offer.rank >= held.rank)
      held = offer;
  }
  return held;
}
function beganTrial(offers, rank) {
  const says = (offer) => offer.rank >= rank && "status" in offer.fields;
  const other = offers.findLastIndex((o) => says(o) && o.fields["status"] !== UNCONFIRMED);
  const first = offers.findIndex((offer, at) => at > other && says(offer));
  if (first < 0)
    return offers.length;
  let began = first;
  const given = new Set;
  for (let at = first;at < offers.length; at += 1) {
    const offer = offers[at];
    if (!says(offer))
      continue;
    const deadline = offer.fields["unconfirmed_until"];
    if (typeof deadline !== "string")
      continue;
    if (given.size > 0 && !given.has(deadline) && copiedFrom(offer.record) !== null) {
      began = at;
      given.clear();
    }
    given.add(deadline);
  }
  return began;
}
function readState(registers, sets) {
  const ranks = sets.map((record) => authorityRank(preferenceRecordAuthority(record)));
  if (ranks.every((rank) => rank === ranks[0]))
    return registers;
  const offers = sets.map((record, at) => {
    return { record, fields: Object.fromEntries(offeredFields(record)), rank: ranks[at] };
  });
  const fields = { ...registers.fields };
  const winners = { ...registers.fieldWinners };
  const take = (name, from) => {
    fields[name] = from.fields[name];
    winners[name] = from.record.id;
  };
  let decided = offers.findIndex((offer) => offer.record.id === winners["status"]);
  if (decided >= 0 && fields["status"] === RETIRED) {
    const retirement = offers[decided];
    const ends = offers.findIndex((offer, at) => at > decided && offer.rank >= retirement.rank && endsRetirement(offer, retirement));
    const next = ends < 0 ? undefined : holderOf(offers.slice(ends), "status");
    if (next !== undefined) {
      decided = offers.indexOf(next);
      take("status", next);
    }
  }
  const state = offers[decided];
  if (state !== undefined && fields["status"] === RETIRED) {
    for (const name of RETIRE_ONLY_FIELDS) {
      if ((fields[name] ?? null) === null && (state.fields[name] ?? null) !== null) {
        take(name, state);
      }
    }
  }
  if (state !== undefined && fields["status"] === UNCONFIRMED) {
    const trial = offers.findLastIndex((offer) => offer.rank >= state.rank && offer.fields["status"] === UNCONFIRMED && typeof offer.fields["unconfirmed_until"] === "string");
    const held = offers.findIndex((offer) => offer.record.id === winners["unconfirmed_until"]);
    if (trial > held && held < beganTrial(offers, state.rank)) {
      take("unconfirmed_until", offers[trial]);
    }
  }
  const changed = Object.keys(winners).some((name) => winners[name] !== registers.fieldWinners[name]);
  return changed ? { fields: inOrder(fields), fieldWinners: inOrder(winners) } : registers;
}
function inOrder(values) {
  return Object.fromEntries(Object.entries(values).toSorted(([a], [b]) => a < b ? -1 : 1));
}
function preferenceId(record) {
  const id = record.body["preference"];
  if (typeof id !== "string" || id.trim() === "" || id.length > MAX_ID_LENGTH)
    return null;
  return /[\r\n]/.test(id) ? null : id;
}
function isPlainObject4(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
function rejection(record) {
  if (preferenceId(record) === null)
    return "missing or invalid preference id";
  if (record.kind === PREFERENCE_EVIDENCE_KIND) {
    const result = record.body["result"];
    return EVIDENCE_RESULTS.includes(result) ? null : `evidence result must be one of ${EVIDENCE_RESULTS.join(", ")}`;
  }
  if (preferenceRecordAuthority(record) === null)
    return "missing or invalid authority";
  if (record.kind === PREFERENCE_REMOVE_KIND)
    return null;
  const fields = record.body["fields"];
  if (!isPlainObject4(fields) || Object.keys(fields).length === 0) {
    return "fields must be a non-empty object";
  }
  const bad = Object.keys(fields).find((name) => !PREFERENCE_FIELD_RE.test(name));
  if (bad !== undefined)
    return `invalid field name "${bad}"`;
  if (isStateOnlyRecord(record) && offeredFields(record).length === 0) {
    return "a state record names no state field";
  }
  return Object.keys(fields).some((name) => !COUNTERS.has(name)) ? null : "fields name only derived counters";
}
function zeroCounters() {
  return Object.fromEntries(PREFERENCE_COUNTER_FIELDS.map((name) => [name, 0]));
}
function foldPreferences(input) {
  const records = inFoldOrder(prepareRecords(withoutVoidedRepairs([...input])).records);
  const existence = new RegisterSet;
  const fields = new RegisterSet;
  const fieldNames = new Map;
  const history = new Map;
  const counters = new Map;
  const rejected = [];
  const position = new Map;
  const removes = new Map;
  for (const [index, record] of records.entries()) {
    position.set(record.id, index);
    if (!KINDS.has(record.kind))
      continue;
    const reason = rejection(record);
    if (reason !== null) {
      rejected.push({ id: record.id, kind: record.kind, reason });
      continue;
    }
    const id = preferenceId(record);
    const own = history.get(id) ?? [];
    own.push(record);
    history.set(id, own);
    if (record.kind === PREFERENCE_EVIDENCE_KIND) {
      const count = counters.get(id) ?? zeroCounters();
      count[COUNTER_OF[record.body["result"]]] += 1;
      counters.set(id, count);
      continue;
    }
    const authority = preferenceRecordAuthority(record);
    if (record.kind === PREFERENCE_REMOVE_KIND) {
      existence.offer(id, { record, authority, value: TOMBSTONE });
      removes.set(id, [...removes.get(id) ?? [], index]);
      continue;
    }
    if (!isStateOnlyRecord(record))
      existence.offer(id, { record, authority, value: true });
    const names = fieldNames.get(id) ?? new Set;
    for (const [name, value] of offeredFields(record)) {
      if (COUNTERS.has(name))
        continue;
      names.add(name);
      fields.offer(fieldKey(id, name), { record, authority, value });
    }
    fieldNames.set(id, names);
  }
  const preferences = new Map;
  for (const id of [...history.keys()].toSorted()) {
    const exist = existence.get(id);
    const values = {};
    const winners = {};
    const removed = exist?.removed ?? false;
    const winnerAt = exist === undefined ? -1 : position.get(exist.winner.record.id);
    const cut = (removes.get(id) ?? []).findLast((at) => at < winnerAt);
    const recreated = !removed && exist !== undefined && cut !== undefined;
    if (recreated) {
      const after = new RegisterSet;
      const names = new Set;
      for (const record of history.get(id)) {
        if (record.kind !== PREFERENCE_SET_KIND || position.get(record.id) < cut)
          continue;
        const authority = preferenceRecordAuthority(record);
        for (const [name, value] of offeredFields(record)) {
          if (COUNTERS.has(name))
            continue;
          names.add(name);
          after.offer(name, { record, authority, value });
        }
      }
      for (const name of [...names].toSorted()) {
        const state = after.get(name);
        values[name] = state.value;
        winners[name] = state.winner.record.id;
      }
    }
    for (const name of removed || recreated ? [] : [...fieldNames.get(id) ?? []].toSorted()) {
      const state = fields.get(fieldKey(id, name));
      values[name] = state.value;
      winners[name] = state.winner.record.id;
    }
    const registers = { fields: values, fieldWinners: winners };
    const sets = history.get(id).filter((r) => r.kind === PREFERENCE_SET_KIND && (!recreated || position.get(r.id) > cut));
    const read = winners["status"] === undefined ? registers : readState(registers, sets);
    preferences.set(id, {
      id,
      exists: exist !== undefined && !exist.removed,
      removed: exist?.removed ?? false,
      fields: read.fields,
      fieldWinners: read.fieldWinners,
      ...read === registers ? {} : { registers },
      existenceWinner: exist?.winner.record.id ?? null,
      counters: counters.get(id) ?? zeroCounters(),
      history: history.get(id)
    });
  }
  return { preferences, rejected };
}
var PREFERENCE_FIELD_RE, MAX_ID_LENGTH = 200, COUNTER_OF, COUNTERS, PREFERENCE_STATE_FIELDS, STATE_FIELDS, PRODUCT = "product", STATE_ONLY_FIELD = "state_only", RETIRE_ONLY_FIELDS, RETIRED = "retired", UNCONFIRMED = "unconfirmed", KINDS, fieldKey = (id, field) => `${id}\x00${field}`;
var init_fold_preferences = __esm(() => {
  init_store_engine();
  init_constants();
  init_repair_records();
  init_store_engine();
  init_store_engine();
  init_fold();
  init_store_engine();
  PREFERENCE_FIELD_RE = /^[a-z][a-z0-9_]{0,63}$/;
  COUNTER_OF = {
    applied: "applied_count",
    violated: "violated_count",
    outdated: "outdated_count"
  };
  COUNTERS = new Set(PREFERENCE_COUNTER_FIELDS);
  PREFERENCE_STATE_FIELDS = Object.freeze([
    "status",
    "confirmed_at",
    "retired_at",
    "unconfirmed_until",
    "expiration_date"
  ]);
  STATE_FIELDS = new Set(PREFERENCE_STATE_FIELDS);
  RETIRE_ONLY_FIELDS = Object.freeze([
    "retired_at",
    "retired_reason",
    "retired_by",
    "superseded_by",
    "user_rejected_reason"
  ]);
  KINDS = new Set([
    PREFERENCE_SET_KIND,
    PREFERENCE_REMOVE_KIND,
    PREFERENCE_EVIDENCE_KIND
  ]);
});

// src/core/brain/wikilink.ts
import { basename as basename16 } from "node:path";
function normaliseWikilinkTarget(value) {
  let s = value.trim();
  const wm = ANCHORED_WIKILINK_RE.exec(s);
  if (wm)
    s = wm[1].trim();
  return stripBasenameDecoration(s);
}
function stripWikilinkDecoration(body) {
  let s = body.trim();
  const pipe = s.indexOf("|");
  if (pipe >= 0)
    s = s.slice(0, pipe).trim();
  const hash = s.indexOf("#");
  if (hash >= 0)
    s = s.slice(0, hash).trim();
  return s;
}
function stripBasenameDecoration(body) {
  let s = stripWikilinkDecoration(body);
  s = basename16(s);
  if (s.endsWith(".md"))
    s = s.slice(0, -".md".length);
  return s;
}
function isBrainArtifactId(target) {
  return BRAIN_ID_RE.test(target);
}
function stripBrainIdPrefix(id) {
  return id.trim().replace(BRAIN_ID_PREFIX_RE, "").trim();
}
function parseWikilink(value) {
  const m = EXACT_WIKILINK_RE.exec(value.trim());
  if (!m)
    return null;
  return normaliseWikilinkTarget(m[1]);
}
function extractId(linkOrId) {
  const stripped = linkOrId.replace(LINK_REASON_RE, "").trim();
  const target = parseWikilink(stripped) ?? stripped;
  return ID_PREFIX_RE.test(target) ? target : undefined;
}
var ANCHORED_WIKILINK_RE, EXACT_WIKILINK_RE, BRAIN_ID_RE, BRAIN_ID_PREFIX_RE, MEDIA_EXTENSIONS, LINK_REASON_RE, ID_PREFIX_RE;
var init_wikilink = __esm(() => {
  init_text();
  ANCHORED_WIKILINK_RE = /^\[\[([^\]]+)\]\]/;
  EXACT_WIKILINK_RE = /^\[\[([^\]]+)\]\]$/;
  BRAIN_ID_RE = /^(pref|ret|sig)-/;
  BRAIN_ID_PREFIX_RE = /^(?:pref-|ret-)/;
  MEDIA_EXTENSIONS = new Set([
    ".png",
    ".jpg",
    ".jpeg",
    ".gif",
    ".svg",
    ".webp",
    ".bmp",
    ".tiff",
    ".avif",
    ".mp4",
    ".webm",
    ".ogv",
    ".mov",
    ".mkv",
    ".avi",
    ".mp3",
    ".wav",
    ".ogg",
    ".flac",
    ".m4a",
    ".pdf"
  ]);
  LINK_REASON_RE = /\(([^)]+)\)\s*$/;
  ID_PREFIX_RE = /^(pref|ret)-[A-Za-z0-9-]+$/;
});

// src/core/fs-utils.ts
import { statSync as statSync23 } from "node:fs";
function statOrAbsent(p) {
  return statSync23(p, { throwIfNoEntry: false });
}
function isDir(p) {
  try {
    return statOrAbsent(p)?.isDirectory() ?? false;
  } catch {
    return false;
  }
}
function stem(filename) {
  const dot = filename.lastIndexOf(".");
  return dot > 0 ? filename.slice(0, dot) : filename;
}
function pathStem(relPath) {
  return stem(relPath.slice(relPath.lastIndexOf("/") + 1));
}
var init_fs_utils = () => {};

// src/core/vault.ts
import {
  existsSync as existsSync10,
  lstatSync as lstatSync15,
  mkdirSync as mkdirSync10,
  readFileSync as readFileSync24,
  readdirSync as readdirSync9,
  realpathSync as realpathSync9,
  statSync as statSync24,
  writeFileSync as writeFileSync5
} from "node:fs";
import { basename as basename17, dirname as dirname25, isAbsolute as isAbsolute14, join as join38, posix as posix12, relative as relative14, resolve as resolve25 } from "node:path";
function entersFolder(name, skipDirs, judging) {
  if (!inCoreFolder(name))
    return !skipDirs.has(name);
  return judging && !DEFAULT_SKIP_DIRS.includes(name);
}
function parseFrontmatterText(text) {
  const [metadata, body] = parseFrontmatterTextWithNotices(text);
  return [metadata, body];
}
function parseFrontmatterWithNotices(path, opts = {}) {
  const site = opts.site ?? FRONTMATTER_SITE;
  let text;
  try {
    text = readFileSync24(path, "utf8");
  } catch (err) {
    const notices = [];
    emitDegradationNotice(notices, {
      code: DEGRADATION_CODE.frontmatterUnreadable,
      site,
      path,
      detail: `frontmatter read failed: ${err instanceof Error ? err.message : String(err)}`
    });
    return [{}, "", notices];
  }
  return parseFrontmatterTextWithNotices(text, { site, path });
}
function parseFrontmatterTextWithNotices(raw, opts = {}) {
  const notices = [];
  const site = opts.site ?? FRONTMATTER_SITE;
  const text = raw.charCodeAt(0) === BYTE_ORDER_MARK ? raw.slice(1) : raw;
  const block = matchFrontmatterBlock(text);
  if (!block) {
    return [judgedFrontmatter({}, text, block), text.trim(), notices];
  }
  const fmBlock = block.block;
  const body = text.slice(block.length).trim();
  const metadata = {};
  const lines = fmBlock.split(`
`);
  let blockKey = null;
  for (let i = 0;i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line || line.startsWith("#"))
      continue;
    const dash = DASH_ITEM_RE.exec(line);
    if (dash && blockKey !== null) {
      const arr = metadata[blockKey] ?? [];
      arr.push(stripQuotes(dash[1] ?? ""));
      metadata[blockKey] = arr;
      continue;
    }
    blockKey = null;
    const kv = KEY_VALUE_RE.exec(line);
    if (!kv) {
      emitDegradationNotice(notices, {
        code: DEGRADATION_CODE.frontmatterLineDropped,
        site,
        ...opts.path !== undefined ? { path: opts.path } : {},
        detail: `frontmatter line ${i + 1} is not a supported key/value or list item: ${clipNoticeLine(line)}`
      });
      continue;
    }
    const key = kv[1];
    let value = kv[2].trim();
    if (value === "") {
      let j = i + 1;
      let nextMeaningful = null;
      while (j < lines.length) {
        const cand = lines[j].trim();
        if (!cand || cand.startsWith("#")) {
          j++;
          continue;
        }
        nextMeaningful = cand;
        break;
      }
      if (nextMeaningful !== null && DASH_ITEM_RE.test(nextMeaningful)) {
        metadata[key] = [];
        blockKey = key;
      } else {
        metadata[key] = "";
      }
      continue;
    }
    if (value.startsWith("[") && value.endsWith("]")) {
      const inner = value.slice(1, -1).trim();
      metadata[key] = inner ? splitInlineArray(inner) : [];
      continue;
    }
    metadata[key] = stripQuotes(value);
  }
  return [judgedFrontmatter(metadata, text, block), body, notices];
}
function clipNoticeLine(line) {
  return line.length <= NOTICE_LINE_MAX ? line : line.slice(0, NOTICE_LINE_MAX) + NOTICE_LINE_ELLIPSIS;
}
function quotedNotes(meta) {
  const { type, subject_a: a, subject_b: b, source } = meta;
  if (type === "tension" && typeof a === "string" && typeof b === "string")
    return [a, b];
  if (typeof source !== "string" || !PLEDGE_KEYS.every((key) => key in meta))
    return [];
  const page = pageNamedBy(source);
  return page === null ? [] : [page];
}
function restatedNote(meta) {
  const { kind, source_path: source } = meta;
  if (typeof kind !== "string" || !RESTATING_KINDS.includes(kind))
    return null;
  if (typeof source !== "string" || source.trim() === "" || source.includes("://"))
    return null;
  return pageNamedBy(source) ?? pageNamedBy(`${unlinked(source)}.md`);
}
function unlinked(source) {
  return source.trim().replace(/^\[\[(.*)\]\]$/u, "$1").trim();
}
function pageNamedBy(source) {
  const page = posix12.normalize(unlinked(source).replaceAll("\\", "/"));
  return page.toLowerCase().endsWith(".md") ? page : null;
}
function quotesReadable(vault, meta, readable, declaring, exists) {
  const named = restatedNote(meta);
  const source = named !== null && isAbsolute14(named) ? vaultRelative(named, vault) : named;
  if (source !== null && exists(source) && !readable(source))
    return false;
  return quotedNotes(meta).every((subject) => {
    if (readable(subject))
      return true;
    const notes = declaring(subject);
    return notes.length > 0 && notes.every(readable);
  });
}
function skillFolderMark(folder) {
  return pageMark(join38(folder, SKILL_FILE_NAME));
}
function pageMark(file) {
  let text;
  try {
    if (statSync24(file, { throwIfNoEntry: false }) === undefined)
      return null;
    text = readFileSync24(file, "utf8");
  } catch (error) {
    const { code } = error;
    return code === "ENOENT" || code === "ENOTDIR" ? null : "withheld";
  }
  const tokens = remoteDenyVisibilityTokens(parseFrontmatterText(text)[0]);
  return isRemotelyReadable(tokens, TRANSPORT_REACH.remote) ? "open" : "withheld";
}
function insideWithheldSkill(vaultDir, throughLinks = true, markOf = skillFolderMark) {
  const root = resolve25(vaultDir);
  const asked = new Map;
  const withheld = (folder, top) => {
    if (folder === top || dirname25(folder) === folder)
      return false;
    let answer = asked.get(folder);
    if (answer === undefined) {
      answer = withheld(dirname25(folder), top) || markOf(folder, top) === "withheld";
      asked.set(folder, answer);
    }
    return answer;
  };
  const real = new Map;
  const realPath = (path) => {
    let found = real.get(path);
    if (found === undefined) {
      found = realPathOf2(path);
      real.set(path, found);
    }
    return found;
  };
  const realPlace = (folder) => {
    const found = realPath(folder);
    if (found !== null || dirname25(folder) === folder)
      return found ?? folder;
    return join38(realPlace(dirname25(folder)), basename17(folder));
  };
  const reallyWithheld = (file) => {
    const folder = realPlace(dirname25(file));
    const named = join38(folder, basename17(file));
    const target = unlessAbsent(() => lstatSync15(named))?.isSymbolicLink() ? realPathOf2(named) : named;
    if (target === null || target === file)
      return false;
    const top = realPath(root);
    return top !== null && withheld(dirname25(target), top);
  };
  return (path) => {
    const file = resolve25(path);
    if (withheld(dirname25(file), root))
      return true;
    try {
      return throughLinks && reallyWithheld(file);
    } catch {
      return true;
    }
  };
}
function realPathOf2(path) {
  return unlessAbsent(() => realpathSync9.native(path));
}
function unlessAbsent(look) {
  try {
    return look();
  } catch (error) {
    const { code } = error;
    if (code === "ENOENT" || code === "ENOTDIR")
      return null;
    throw error;
  }
}
function rewrittenSkillOpen(vaultDir, meta, alsoIn = () => []) {
  const name = meta[REWRITES_SKILL_KEY];
  if (meta["kind"] !== SKILL_PROPOSAL_KIND || name === undefined)
    return true;
  const marks = marksOfSkill(vaultDir, name, alsoIn);
  return marks !== null && marks.includes("open") && !marks.includes("withheld");
}
function rewritesWithheldSkill(vaultDir, meta) {
  if (meta["kind"] !== SKILL_PROPOSAL_KIND || meta[REWRITES_SKILL_KEY] === undefined)
    return false;
  return marksOfSkill(vaultDir, meta[REWRITES_SKILL_KEY])?.includes("withheld") ?? true;
}
function marksOfSkill(vaultDir, name, alsoIn = () => []) {
  if (typeof name !== "string" || !/^[^./\\][^/\\]*$/u.test(name))
    return null;
  const own = [BRAIN_SKILLS_REL, SWITCHED_SKILLS_DIR].map((rel) => join38(vaultDir ?? "", rel));
  return [...vaultDir === null ? [] : own, ...alsoIn()].map((root) => skillFolderMark(join38(root, name)));
}
function declaredNoteIds(notes) {
  const byId = new Map;
  for (const { rel, meta } of notes) {
    const id = typeof meta["id"] === "string" ? meta["id"].trim() : "";
    if (id === "")
      continue;
    const held = byId.get(id);
    if (held === undefined)
      byId.set(id, [rel]);
    else
      held.push(rel);
  }
  return byId;
}
function listVaultPages(vaultDir, opts) {
  const skipDirs = new Set(opts.skipDirs ?? DEFAULT_SKIP_DIRS);
  const skipFiles = new Set((opts.skipFiles ?? DEFAULT_SKIP_FILES).map((f) => f.toLowerCase()));
  const walked = [];
  const judging = opts.reach !== TRANSPORT_REACH.local;
  walk(vaultDir, vaultDir, skipDirs, skipFiles, walked, {
    sink: opts.notices,
    site: opts.site ?? LIST_VAULT_PAGES_SITE,
    judging
  });
  const inWithheldSkill = insideWithheldSkill(vaultDir, false);
  const readable = walked.filter((w) => isRemotelyReadable(w.unreadable ? UNMEASURABLE_PAGE_VISIBILITY : remoteDenyVisibilityTokens(w.page.metadata), opts.reach) && (opts.reach === TRANSPORT_REACH.local || !inWithheldSkill(w.page.path) && rewrittenSkillOpen(vaultDir, w.page.metadata)));
  const pages = withQuotesReadable(vaultDir, walked, readable, opts.reach).filter((w) => opts.reach === TRANSPORT_REACH.local || !isGeneratedListRel(vaultRelative(w.page.path, vaultDir))).filter((w) => !judging || !inCoreFolder(relative14(vaultDir, w.page.path))).map((w) => w.page);
  pages.sort((a, b) => COLLATOR.compare(a.title.toLowerCase(), b.title.toLowerCase()));
  return pages;
}
function withQuotesReadable(vaultDir, walked, kept, reach) {
  const quotes = (w) => quotedNotes(w.page.metadata).length > 0;
  const repeats = (w) => quotes(w) || restatedNote(w.page.metadata) !== null;
  if (isRemotelyReadable([REMOTE_DENY_VISIBILITY_TOKEN], reach) || !kept.some(repeats))
    return kept;
  const relOf = (w) => vaultRelative(w.page.path, vaultDir);
  const keptByRel = new Map(kept.map((w) => [relOf(w), w]));
  const rels = new Set(walked.map(relOf));
  const ids = declaredNoteIds(walked.map((w) => ({ rel: relOf(w), meta: w.page.metadata })));
  const shown = (w, asked) => quotesReadable(vaultDir, w.page.metadata, (rel) => {
    const note = keptByRel.get(rel);
    if (note === undefined || quotes(note) || asked.has(rel))
      return false;
    return shown(note, new Set([...asked, rel]));
  }, (id) => ids.get(id) ?? [], (rel) => rels.has(rel));
  return kept.filter((w) => shown(w, new Set));
}
function listVaultNotePaths(vaultDir, opts = {}) {
  const skipDirs = new Set(opts.skipDirs ?? DEFAULT_SKIP_DIRS);
  const skipFiles = new Set((opts.skipFiles ?? DEFAULT_SKIP_FILES).map((f) => f.toLowerCase()));
  const out = [];
  walkBasenames(vaultDir, vaultDir, skipDirs, skipFiles, out, {
    sink: opts.notices,
    site: opts.site ?? LIST_VAULT_NOTE_PATHS_SITE,
    judging: opts.judging === true
  });
  return out;
}
function vaultNoteNames(vault) {
  const key = (name) => name.trim().normalize("NFC").toLowerCase();
  let listed;
  let byStem;
  let byAlias;
  const pathKey = new Map;
  const paths = () => listed ??= listVaultNotePaths(vault, { skipFiles: [], judging: true });
  const stems = () => {
    if (byStem !== undefined)
      return byStem;
    byStem = new Map;
    for (const rel of paths()) {
      pathKey.set(rel, `/${key(rel)}`);
      heldUnder(byStem, key(pathStem(rel)), rel);
    }
    return byStem;
  };
  const aliases = () => {
    if (byAlias !== undefined)
      return byAlias;
    byAlias = new Map;
    for (const rel of paths()) {
      for (const alias of new Set(noteAliases(join38(vault, rel)).map(key))) {
        heldUnder(byAlias, alias, rel);
      }
    }
    return byAlias;
  };
  const byName = (name) => {
    if (key(name) === "")
      return [];
    const held = stems().get(key(name.slice(name.lastIndexOf("/") + 1))) ?? [];
    if (held.length === 0 || !name.includes("/"))
      return held;
    const asked = `/${key(name)}.md`;
    return held.filter((rel) => pathKey.get(rel).endsWith(asked));
  };
  return {
    paths,
    filed: byName,
    named: (name) => {
      if (key(name) === "")
        return [];
      const held = byName(name);
      return held.length > 0 ? held : aliases().get(key(name)) ?? [];
    }
  };
}
function heldUnder(index, name, rel) {
  const held = index.get(name);
  if (held === undefined)
    index.set(name, [rel]);
  else
    held.push(rel);
}
function noteAliases(path) {
  let text;
  try {
    text = readFileSync24(path, "utf8");
  } catch {
    return [];
  }
  const head = text.slice(0, matchFrontmatterBlock(text)?.length ?? 0);
  if (!head.includes("aliases"))
    return [];
  const declared = parseFrontmatterText(head)[0]["aliases"];
  return (Array.isArray(declared) ? declared : [declared]).filter((alias) => typeof alias === "string");
}
function walkBasenames(root, dir, skipDirs, skipFiles, out, notices) {
  let entries;
  try {
    entries = readdirSync9(dir, { withFileTypes: true });
  } catch (err) {
    if (notices.sink !== undefined) {
      emitDegradationNotice(notices.sink, {
        code: DEGRADATION_CODE.vaultWalkEntrySkipped,
        site: notices.site,
        path: dir,
        detail: `directory listing failed: ${err instanceof Error ? err.message : String(err)}`
      });
    }
    return;
  }
  for (const entry of entries) {
    const full = join38(dir, entry.name);
    if (entry.isDirectory()) {
      if (!entersFolder(entry.name, skipDirs, notices.judging))
        continue;
      walkBasenames(root, full, skipDirs, skipFiles, out, notices);
      continue;
    }
    if (!entry.isFile())
      continue;
    if (notices.anyFile !== true && !entry.name.toLowerCase().endsWith(".md"))
      continue;
    if (skipFiles.has(entry.name.toLowerCase()))
      continue;
    if (skipDirs.has(entry.name))
      continue;
    out.push(relative14(root, full).split(/[\\/]/).join("/"));
  }
}
function walk(root, dir, skipDirs, skipFiles, out, notices) {
  let entries;
  try {
    entries = readdirSync9(dir, { withFileTypes: true });
  } catch (err) {
    if (notices.sink !== undefined) {
      emitDegradationNotice(notices.sink, {
        code: DEGRADATION_CODE.vaultWalkEntrySkipped,
        site: notices.site,
        path: dir,
        detail: `directory listing failed: ${err instanceof Error ? err.message : String(err)}`
      });
    }
    return;
  }
  for (const entry of entries) {
    const full = join38(dir, entry.name);
    if (entry.isDirectory()) {
      if (!entersFolder(entry.name, skipDirs, notices.judging))
        continue;
      walk(root, full, skipDirs, skipFiles, out, notices);
      continue;
    }
    if (!entry.isFile())
      continue;
    if (!entry.name.toLowerCase().endsWith(".md"))
      continue;
    if (skipFiles.has(entry.name.toLowerCase()))
      continue;
    if (skipDirs.has(entry.name))
      continue;
    const [meta, , pageNotices] = parseFrontmatterWithNotices(full, { site: notices.site });
    if (notices.sink !== undefined)
      notices.sink.push(...pageNotices);
    const titleVal = meta["title"];
    const title = typeof titleVal === "string" && titleVal ? titleVal : stem(entry.name);
    out.push({
      page: { title, path: full, metadata: meta },
      unreadable: pageNotices.some((n) => n.code === DEGRADATION_CODE.frontmatterUnreadable)
    });
  }
}
function stripQuotes(s) {
  if (s.length >= 2 && s.startsWith('"') && s.endsWith('"')) {
    return unescapeDoubleQuoted(s.slice(1, -1));
  }
  if (s.length >= 2 && s.startsWith("'") && s.endsWith("'")) {
    return s.slice(1, -1);
  }
  return s;
}
function unescapeDoubleQuoted(inner) {
  return inner.replace(/\\(?:([\\"nrt])|u([0-9A-Fa-f]{4}))/g, (all, ch, hex) => hex !== undefined ? String.fromCharCode(Number.parseInt(hex, 16)) : DOUBLE_QUOTED_ESCAPES[ch ?? ""] ?? all);
}
function splitInlineArray(inner) {
  return inlineItems(inner).map(stripQuotes);
}
function inlineItems(inner) {
  const out = [];
  let current = "";
  let inQuote = false;
  let quoteChar = "";
  for (let i = 0;i < inner.length; i++) {
    const ch = inner[i];
    if (inQuote) {
      current += ch;
      if (ch === quoteChar && inner[i - 1] !== "\\") {
        inQuote = false;
        quoteChar = "";
      }
      continue;
    }
    if (ch === '"' || ch === "'") {
      inQuote = true;
      quoteChar = ch;
      current += ch;
      continue;
    }
    if (ch === ",") {
      out.push(current.trim());
      current = "";
      continue;
    }
    current += ch;
  }
  if (current.trim() !== "") {
    out.push(current.trim());
  }
  return out;
}
var BYTE_ORDER_MARK = 65279, DASH_ITEM_RE, MEDIA_EXTENSIONS2, DEFAULT_SKIP_DIRS, DEFAULT_SKIP_FILES, FRONTMATTER_SITE = "vault.parseFrontmatter", NOTICE_LINE_MAX = 120, NOTICE_LINE_ELLIPSIS = "…", HASHED_FALLBACK_RE, HASHED_SLUG_STEM_RE, LIST_VAULT_PAGES_SITE = "vault.listVaultPages", COLLATOR, UNMEASURABLE_PAGE_VISIBILITY, PLEDGE_KEYS, RESTATING_KINDS, REWRITES_SKILL_KEY = "rewrites_skill", SKILL_PROPOSAL_KIND = "brain-skill-proposal", LIST_VAULT_NOTE_PATHS_SITE = "vault.listVaultNotePaths", DOUBLE_QUOTED_ESCAPES, EXCLUDED_DIRS;
var init_vault = __esm(() => {
  init_fs();
  init_wikilink();
  init_fs_atomic();
  init_fs_utils();
  init_integrity();
  init_path_safety();
  init_paths();
  init_path_constants();
  init_paths();
  init_paths();
  init_text();
  init_paths();
  init_paths();
  init_text();
  init_fs_utils();
  DASH_ITEM_RE = /^-(?:\s+(.*))?$/;
  MEDIA_EXTENSIONS2 = new Set([
    ".png",
    ".jpg",
    ".jpeg",
    ".gif",
    ".svg",
    ".webp",
    ".bmp",
    ".tiff",
    ".avif",
    ".mp4",
    ".webm",
    ".ogv",
    ".mov",
    ".mkv",
    ".avi",
    ".mp3",
    ".wav",
    ".ogg",
    ".flac",
    ".m4a",
    ".pdf"
  ]);
  DEFAULT_SKIP_DIRS = [".git", ".obsidian", ".trash", ".stversions", STORE_VAULT_DIR];
  DEFAULT_SKIP_FILES = ["index.md", "log.md"];
  HASHED_FALLBACK_RE = new RegExp(`^${SLUG_FALLBACK_PREFIX}-[0-9a-f]{${SLUG_FALLBACK_HASH_LEN}}$`, "u");
  HASHED_SLUG_STEM_RE = new RegExp(`^${SLUG_FALLBACK_PREFIX}-[0-9a-f]{${SLUG_FALLBACK_HASH_LEN}}(?:-[0-9a-f]+)?$`, "u");
  COLLATOR = new Intl.Collator("en", { numeric: true });
  UNMEASURABLE_PAGE_VISIBILITY = Object.freeze([
    REMOTE_DENY_VISIBILITY_TOKEN
  ]);
  PLEDGE_KEYS = Object.freeze(["due", "evidence", "fulfilled"]);
  RESTATING_KINDS = Object.freeze([
    "brain-distillation",
    "brain-source"
  ]);
  DOUBLE_QUOTED_ESCAPES = Object.freeze({
    "\\": "\\",
    '"': '"',
    n: `
`,
    r: "\r",
    t: "\t"
  });
  EXCLUDED_DIRS = Object.freeze([
    ...new Set([...DEFAULT_SKIP_DIRS, ...CORE_FOLDERS])
  ]);
});

// src/core/store/private-page.ts
import { readFileSync as readFileSync25 } from "node:fs";
function isPrivateFrontmatter(frontmatter) {
  return remoteDenyVisibilityTokens(frontmatter).includes(REMOTE_DENY_VISIBILITY_TOKEN);
}
function fieldsReserve(vault, fields) {
  return isPrivateFrontmatter(fields) || vault !== null && rewritesWithheldSkill(vault, fields);
}
function isPrivatePageFile(path, vault, ofSkill = (file) => isInPrivateSkill(file, vault)) {
  let text;
  try {
    text = readFileSync25(path, "utf8");
  } catch {
    return true;
  }
  const [meta] = parseFrontmatterText(text);
  return fieldsReserve(vault, meta) || ofSkill(path);
}
function isInPrivateSkill(path, vault) {
  return vault !== null && insideWithheldSkill(vault)(path);
}
var init_private_page = __esm(() => {
  init_paths();
  init_paths();
  init_vault();
});

// src/core/store/fold-pinned.ts
function rejection2(record) {
  if (recordAuthority(record) === null)
    return "missing or invalid authority";
  if (record.kind === PINNED_SET_KIND && typeof record.body["content"] !== "string") {
    return "content must be a string";
  }
  return null;
}
function foldPinned(input) {
  const { records } = prepareRecords(input);
  const register = new RegisterSet;
  const rejected = [];
  for (const record of records) {
    if (record.kind !== PINNED_SET_KIND && record.kind !== PINNED_CLEAR_KIND)
      continue;
    const reason = rejection2(record);
    if (reason !== null) {
      rejected.push({ id: record.id, kind: record.kind, reason });
      continue;
    }
    const authority = recordAuthority(record);
    const value = record.kind === PINNED_CLEAR_KIND ? TOMBSTONE : record.body["content"];
    register.offer(KEY, { record, authority, value });
  }
  const state = register.get(KEY);
  return {
    content: state?.value ?? null,
    cleared: state?.removed ?? false,
    winner: state?.winner.record.id ?? null,
    history: state?.history ?? [],
    rejected
  };
}
function pinnedProjectKeyOf(record) {
  const { project, origin } = record.body;
  if (typeof project !== "string" || project === "")
    return null;
  if (origin !== null && !(typeof origin === "string" && ORIGIN_RE.test(origin)))
    return null;
  return { project, origin };
}
function projectRejection(record) {
  if (recordAuthority(record) === null)
    return "missing or invalid authority";
  if (pinnedProjectKeyOf(record) === null)
    return "missing or invalid project or origin";
  if (record.kind === PINNED_PROJECT_CLEAR_KIND)
    return null;
  const { content, expires_at: end } = record.body;
  if (typeof content !== "string")
    return "content must be a string";
  if (typeof end !== "string" || !ISO_TIME_RE.test(end) || Number.isNaN(Date.parse(end))) {
    return "expires_at must be an ISO 8601 time";
  }
  return null;
}
function successionOf(...registers) {
  const row = [];
  for (let left = registers;; ) {
    const rank = left.flat().reduce((top, { authority }) => Math.max(top, authorityRank(authority)), -1);
    const best = left.map((texts) => texts.findLast(({ authority }) => authorityRank(authority) === rank)).find((entry) => entry !== undefined);
    if (best === undefined)
      return row;
    row.push(best);
    left = left.map((texts) => texts.filter(({ record }) => compareRecords(record, best.record) > 0));
  }
}
function foldPinnedProjects(input) {
  const { records } = prepareRecords(input);
  const registers = new RegisterSet;
  const owners = new Map;
  const rejected = [];
  for (const record of records) {
    if (!PINNED_PROJECT_KINDS.has(record.kind))
      continue;
    const reason = projectRejection(record);
    if (reason !== null) {
      rejected.push({ id: record.id, kind: record.kind, reason });
      continue;
    }
    const owner = pinnedProjectKeyOf(record);
    const key = registerKey(owner.project, owner.origin);
    owners.set(key, owner);
    registers.offer(key, {
      record,
      authority: recordAuthority(record),
      value: record.kind === PINNED_PROJECT_CLEAR_KIND ? TOMBSTONE : {
        content: record.body["content"],
        expiresAt: record.body["expires_at"]
      }
    });
  }
  const byKey = new Map;
  for (const key of registers.keys()) {
    const state = registers.get(key);
    byKey.set(key, {
      ...owners.get(key),
      content: state.value?.content ?? null,
      expiresAt: state.value?.expiresAt ?? null,
      cleared: state.removed,
      authority: state.winner.authority,
      winner: state.winner.record.id,
      succession: successionOf(state.history),
      history: state.history
    });
  }
  return {
    notes: [...byKey.values()],
    note: (project, origin) => byKey.get(registerKey(project, origin)),
    rejected
  };
}
function noteInForce({ succession }, now = Date.now()) {
  let last = null;
  for (const { record, authority, value } of succession) {
    const held = { authority, winner: record.id };
    if (value === TOMBSTONE) {
      last = { ...held, text: null, ended: true, end: Number.NEGATIVE_INFINITY };
      continue;
    }
    const end = Date.parse(value.expiresAt);
    if (end > now)
      return { ...held, text: value, ended: false };
    if (last === null || end > last.end)
      last = { ...held, text: value, ended: true, end };
  }
  const { end: _end, ...ended } = last;
  return ended;
}
var KEY = "pinned", PINNED_PROJECT_KINDS, ORIGIN_RE, ISO_TIME_RE, registerKey = (project, origin) => JSON.stringify([project, origin]), noteOver = (registers) => ({
  succession: successionOf(...registers.map((note) => note?.history ?? []))
}), ProjectNotes;
var init_fold_pinned = __esm(() => {
  init_constants();
  init_store_engine();
  init_fold();
  PINNED_PROJECT_KINDS = new Set([
    PINNED_PROJECT_SET_KIND,
    PINNED_PROJECT_CLEAR_KIND
  ]);
  ORIGIN_RE = /^[0-9a-f]{64}$/;
  ISO_TIME_RE = /^\d{4}-\d{2}-\d{2}T/;
  ProjectNotes = class ProjectNotes extends Map {
    missed = new Set;
    held(partitions, { project, origin }, strongest = "human") {
      const noteOf = (partition) => this.get(partition)?.note(project, origin);
      const succession = noteOver(partitions.map(noteOf)).succession.filter(({ authority }) => authorityRank(authority) <= authorityRank(strongest));
      if (succession.length === 0)
        return null;
      const current = noteInForce({ succession });
      const isIts = ({ record }) => record.id === current.winner;
      const partition = partitions.find((one) => noteOf(one)?.history.some(isIts) === true);
      return { partition, current };
    }
  };
});

// src/core/store/fold-signals.ts
function captureState(record) {
  if (record.body["staged"] === true)
    return "staged";
  const path = record.body["path"];
  if (typeof path === "string") {
    const dir = path.replaceAll("\\", "/").split("/").slice(0, -1).join("/");
    if (dir === BRAIN_PROCESSED_REL)
      return "consumed";
    if (dir === BRAIN_ARCHIVED_SIGNALS_REL)
      return "archived";
  }
  return "active";
}
function isFolderState(state) {
  return state === "consumed" || state === "archived";
}
function isPlainObject5(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
function lifecycleOf(state) {
  return state === "approved" ? "active" : state;
}
function rejection3(record) {
  if (recordAuthority(record) === null)
    return "missing or invalid authority";
  const id = record.body["signal"];
  if (typeof id !== "string" || id === "")
    return "signal must be a non-empty string";
  const state = record.body["state"];
  const fields = record.body["fields"];
  if (state !== undefined && (typeof state !== "string" || !STATE_SET.has(state))) {
    return `state must be one of ${SIGNAL_STATE_VALUES.join(", ")}`;
  }
  if (fields !== undefined && !isPlainObject5(fields))
    return "fields must be an object";
  if (state === undefined && fields === undefined)
    return "a state or fields is required";
  return null;
}
function building(map, id) {
  let entry = map.get(id);
  if (entry === undefined) {
    entry = {
      signal: null,
      state: null,
      stateRecord: null,
      patches: new Map,
      history: [],
      removed: false
    };
    map.set(id, entry);
  }
  return entry;
}
function foldSignals(input) {
  const { records } = prepareRecords(input);
  const byId = new Map;
  const rejected = [];
  const removedCounts = new Map;
  const voided = new Set;
  for (const record of records) {
    if (record.kind === SIGNAL_KIND) {
      const id = record.body["id"];
      if (typeof id !== "string" || id === "") {
        rejected.push({
          id: record.id,
          kind: record.kind,
          reason: "id must be a non-empty string"
        });
        continue;
      }
      const entry = building(byId, id);
      if (entry.removed) {
        removedCounts.set(id, (removedCounts.get(id) ?? 0) + entry.history.length);
        for (const old of entry.history)
          voided.add(old.id);
        entry.state = null;
        entry.stateRecord = null;
        entry.patches.clear();
        entry.history = [];
      }
      entry.signal = record;
      entry.removed = false;
      entry.history.push(record);
      if (isFolderState(captureState(record))) {
        entry.state = null;
        entry.stateRecord = null;
      }
      continue;
    }
    if (record.kind === SIGNAL_REMOVED_KIND) {
      const id = record.body["signal"];
      if (recordAuthority(record) === null || typeof id !== "string" || id === "") {
        rejected.push({
          id: record.id,
          kind: record.kind,
          reason: "authority and signal required"
        });
        continue;
      }
      const entry = building(byId, id);
      removedCounts.set(id, (removedCounts.get(id) ?? 0) + entry.history.length);
      for (const old of entry.history)
        voided.add(old.id);
      entry.signal = null;
      entry.state = null;
      entry.stateRecord = null;
      entry.patches.clear();
      entry.history = [];
      entry.removed = true;
      continue;
    }
    if (record.kind !== SIGNAL_STATE_KIND)
      continue;
    const reason = rejection3(record);
    if (reason !== null) {
      rejected.push({ id: record.id, kind: record.kind, reason });
      continue;
    }
    const entry = building(byId, record.body["signal"]);
    entry.history.push(record);
    const state = record.body["state"];
    if (typeof state === "string") {
      entry.state = lifecycleOf(state);
      entry.stateRecord = record;
    }
    const fields = record.body["fields"];
    if (isPlainObject5(fields)) {
      for (const [name, value] of Object.entries(fields))
        entry.patches.set(name, value);
    }
  }
  const signals = new Map;
  const orphans = [];
  const removed = new Map(removedCounts);
  for (const [id, entry] of byId) {
    if (entry.removed) {
      removed.set(id, (removed.get(id) ?? 0) + entry.history.length);
      for (const old of entry.history)
        voided.add(old.id);
      continue;
    }
    if (entry.signal === null) {
      orphans.push(...entry.history);
      continue;
    }
    const captured = entry.signal.body["frontmatter"];
    const frontmatter = isPlainObject5(captured) ? { ...captured } : {};
    for (const [name, value] of entry.patches) {
      if (value === null)
        delete frontmatter[name];
      else
        frontmatter[name] = value;
    }
    signals.set(id, {
      id,
      signal: entry.signal,
      state: entry.state ?? captureState(entry.signal),
      stateRecord: entry.stateRecord,
      frontmatter,
      history: entry.history
    });
  }
  return { signals, removed, voided, orphans, rejected };
}
var SIGNAL_STATE_KIND = "signal-state", SIGNAL_REMOVED_KIND = "signal-removed", SIGNAL_STATE_VALUES, LIVE_SIGNAL_STATES, STATE_SET;
var init_fold_signals = __esm(() => {
  init_path_constants();
  init_constants();
  init_store_engine();
  init_fold();
  SIGNAL_STATE_VALUES = Object.freeze([
    "consumed",
    "archived",
    "retired",
    "expired",
    "staged",
    "approved",
    "rejected"
  ]);
  LIVE_SIGNAL_STATES = new Set(["active", "staged"]);
  STATE_SET = new Set(SIGNAL_STATE_VALUES);
});

// src/core/store/caller-reach.ts
import { AsyncLocalStorage as AsyncLocalStorage5 } from "node:async_hooks";
function privateWithheld() {
  return storage2.getStore() === true;
}
var storage2;
var init_caller_reach = __esm(() => {
  storage2 = new AsyncLocalStorage5;
});

// src/core/store/read/read-view.ts
function activeStoreReadView() {
  return active;
}
function isInputKind(kind) {
  return kind === SIGNAL_KIND || kind === PREFERENCE_EVIDENCE_KIND;
}
function isInputRecord(record) {
  if (record.kind === SIGNAL_KIND || record.kind === PREFERENCE_EVIDENCE_KIND)
    return true;
  return record.kind === LOG_EVENT_KIND && record.body["event_type"] === APPLY_EVIDENCE_EVENT;
}
function eventTimeOf(record) {
  if (record.kind === SIGNAL_KIND) {
    const frontmatter = record.body["frontmatter"];
    const created = frontmatter !== null && typeof frontmatter === "object" ? frontmatter["created_at"] : undefined;
    return typeof created === "string" && Number.isFinite(Date.parse(created)) ? created : null;
  }
  if (record.kind === LOG_EVENT_KIND) {
    const timestamp = record.body["timestamp"];
    return typeof timestamp === "string" && Number.isFinite(Date.parse(timestamp)) ? timestamp : null;
  }
  if (record.kind === PREFERENCE_EVIDENCE_KIND) {
    const at = record.body[EVIDENCE_AT_FIELD];
    if (typeof at === "string" && Number.isFinite(Date.parse(at)))
      return at;
    const clock = parseHlc(record.hlc);
    return clock === null ? null : new Date(Math.min(clock.physical, LAST_DATE_MS)).toISOString();
  }
  return null;
}
function effectiveTimeOf(view, record) {
  return view.effective.get(record.id) ?? eventTimeOf(record);
}
function visibleInView(view, record) {
  const at = effectiveTimeOf(view, record);
  return at === null || Date.parse(at) <= view.instant.getTime();
}
function boundaryOf(view, partition, stream) {
  const out = new Map;
  for (const p of view.boundary) {
    if (p.partition === partition && p.stream === stream)
      out.set(p.shard, p.offset);
  }
  return out;
}
var APPLY_EVIDENCE_EVENT = "apply-evidence", EVIDENCE_AT_FIELD = "at", LAST_DATE_MS, active = null;
var init_read_view = __esm(() => {
  init_constants();
  init_store_engine();
  LAST_DATE_MS = Date.UTC(1e4, 0, 1) - 1;
});

// src/core/store/read/viewed-read.ts
function belowOnce(key, token, read) {
  if (key === undefined)
    return read();
  if (belowCache?.token !== token)
    belowCache = { token, reads: new Map };
  const cached = belowCache.reads.get(key);
  if (cached !== undefined)
    return cached;
  const fresh = read();
  if (fresh.unreadable.length === 0 && !fresh.skippedPending)
    belowCache.reads.set(key, fresh);
  return fresh;
}
function readStreamViewed(root, partition, ref, view, options = {}) {
  const keep = options.keep ?? (() => true);
  const folder = ref.ledger !== undefined ? `${ref.stream}/${ref.ledger}` : ref.stream;
  const below = belowOnce(options.cacheKey === undefined ? undefined : `${root}
${partition}
${folder}
${options.cacheKey}`, view.token, () => readStreamRecords2(root, partition, ref, {
    until: boundaryOf(view, partition, folder),
    keep: (record) => keep(record) && (!isInputRecord(record) || visibleInView(view, record)),
    ...options.month !== undefined ? { month: options.month } : {},
    ...options.checkpoint !== undefined ? { checkpoint: options.checkpoint } : {}
  }));
  const records = [...below.records];
  const unreadable = [...below.unreadable];
  let skippedPending = below.skippedPending;
  const pendingBlobs = [...below.pendingBlobs];
  const pendingKinds = new Map(below.pendingKinds);
  const seen = new Set(below.records.map((record) => record.id));
  const partitionRoot = partitionDir(root, partition);
  const offsets = boundaryOf(view, partition, folder);
  let shards;
  try {
    shards = listShards2(partitionRoot, ref);
  } catch {
    shards = [];
    unreadable.push(folder);
  }
  for (const shard of shards) {
    if (options.month !== undefined && !options.month(monthOfShard(shard.rel)))
      continue;
    const offset = offsets.get(shard.rel) ?? 0;
    try {
      const scan = scanShard2(shard.path, { partitionRoot, ...offset > 0 ? { offset } : {} }, (r) => {
        const kept = fromCaller2(() => keep(r.record));
        if (r.bodyState === "pending") {
          if (!kept || isInputKind(r.record.kind) || seen.has(r.record.id))
            return;
          seen.add(r.record.id);
          skippedPending = true;
          pendingKinds.set(r.record.kind, (pendingKinds.get(r.record.kind) ?? 0) + 1);
          const sha = r.record.body[BLOB_REF_KEY];
          if (typeof sha === "string" && !pendingBlobs.includes(sha))
            pendingBlobs.push(sha);
          return;
        }
        if (!kept || isInputRecord(r.record) || seen.has(r.record.id))
          return;
        seen.add(r.record.id);
        records.push(r.record);
      });
      if (shardScanGap(scan) !== null)
        unreadable.push(shard.rel);
    } catch (err) {
      rethrowCaller(err);
      unreadable.push(shard.rel);
    }
  }
  return {
    ...below,
    records,
    unreadable: [...new Set(unreadable)],
    skippedPending,
    pendingBlobs,
    pendingKinds
  };
}
function monthOfShard(rel) {
  return rel.slice(rel.lastIndexOf("/") + 1).slice(0, 7);
}
var belowCache = null;
var init_viewed_read = __esm(() => {
  init_store_engine();
  init_read_view();
  init_reader();
  init_shard_list();
  init_store_engine();
  init_stream_read();
});

// src/core/store/shard-quarantine.ts
import { createHash as createHash11 } from "node:crypto";
import { closeSync as closeSync18, readFileSync as readFileSync26, readSync as readSync10, statSync as statSync25 } from "node:fs";
import { join as join39, resolve as resolve26 } from "node:path";
function ledgerPath2(root, dirs) {
  const key = createHash11("sha256").update(resolve26(root)).digest("hex").slice(0, 32);
  return join39(storesStateDir(dirs), SHARD_QUARANTINE_DIR2, `${key}.json`);
}
function stampOf3(path) {
  const observedAtMs = Date.now();
  const stat = statSync25(path, { bigint: true, throwIfNoEntry: false });
  return stat === undefined ? "absent" : stampKey(stat, observedAtMs);
}
function quarantineStamp(root, dirs) {
  try {
    return stampOf3(ledgerPath2(root, dirs));
  } catch {
    return "unreadable";
  }
}
var SHARD_QUARANTINE_DIR2 = "shard-quarantine", DAY_MS2, PENDING_BLOB_QUARANTINE_AGE_MS, PENDING_BLOB_QUARANTINE_AGE_TEXT, loaded2, HASH_CHUNK_BYTES2, QUARANTINE_HASH_CAP_BYTES2;
var init_shard_quarantine = __esm(() => {
  init_store_engine();
  init_store_engine();
  init_safe_fs2();
  init_store_paths();
  init_fs();
  DAY_MS2 = 24 * 60 * 60 * 1000;
  PENDING_BLOB_QUARANTINE_AGE_MS = 7 * DAY_MS2;
  PENDING_BLOB_QUARANTINE_AGE_TEXT = `${PENDING_BLOB_QUARANTINE_AGE_MS / DAY_MS2} days`;
  loaded2 = new Map;
  HASH_CHUNK_BYTES2 = 64 * 1024;
  QUARANTINE_HASH_CAP_BYTES2 = 64 * STORE_LINE_CAP_BYTES;
});

// src/core/store/read/store-entities.ts
import { lstatSync as lstatSync16, statSync as statSync26 } from "node:fs";
function sharedCountersOf(history, privateIds) {
  const out = Object.fromEntries(PREFERENCE_COUNTER_FIELDS.map((name) => [name, 0]));
  for (const record of history) {
    if (record.kind !== PREFERENCE_EVIDENCE_KIND || privateIds.has(record.id))
      continue;
    const result = record.body["result"];
    if (typeof result === "string" && EVIDENCE_RESULTS.includes(result)) {
      out[`${result}_count`] += 1;
    }
  }
  return out;
}
function tailsOf(store, partition) {
  const quarantine = quarantineStamp(store.root);
  let held = tailsByRoot.get(store.root);
  if (held === undefined || held.quarantine !== quarantine) {
    held = { quarantine, tails: new Map };
    tailsByRoot.set(store.root, held);
  }
  let tails = held.tails.get(partition);
  if (tails === undefined) {
    tails = new Map;
    held.tails.set(partition, tails);
  }
  return tails;
}
function isEntityRecord(record) {
  return ENTITY_KINDS.has(record.kind);
}
function fingerprintOf(store) {
  const parts = [
    store.storeId,
    `partitions=${[...store.partitions].toSorted().join(",")}`,
    `quarantine=${quarantineStamp(store.root)}`
  ];
  for (const partition of [...store.partitions].toSorted()) {
    let shards;
    try {
      shards = listShards2(partitionDir(store.root, partition), EVENTS);
    } catch {
      parts.push(`${partition}=unlisted:${Date.now()}:${Math.random()}`);
      continue;
    }
    for (const shard of shards) {
      let stamp = "missing";
      try {
        stamp = shardFileStamp(shard.path);
      } catch {}
      parts.push(`${partition}/${shard.rel}=${stamp}`);
    }
  }
  return parts.join(`
`);
}
function shardFileStamp(path) {
  const s = statSync26(path, { bigint: true });
  const id = identityOfStats(s);
  const identity = id === null ? "no-identity" : `${id.dev}:${id.ino}`;
  return `${identity}:${s.size}:${s.mtimeNs}:${s.ctimeNs}`;
}
function signalIsPrivate(record, partition) {
  if (partition === "private")
    return true;
  const frontmatter = record.body["frontmatter"];
  return typeof frontmatter === "object" && frontmatter !== null && !Array.isArray(frontmatter) && isPrivateFrontmatter(frontmatter);
}
function build(store, checkpoint, until, view) {
  const all = [];
  const unreadable = [];
  const pinned = new Map;
  const pinnedProjects = new ProjectNotes;
  let skippedPending = false;
  const pendingBlobs = [];
  let pendingSignalLifecycle = 0;
  for (const partition of store.partitions) {
    const read = view !== undefined ? readStreamViewed(store.root, partition, EVENTS, view, {
      keep: isEntityRecord,
      cacheKey: "entities",
      ...checkpoint !== undefined ? { checkpoint } : {}
    }) : readStreamRecords2(store.root, partition, EVENTS, {
      ...until === undefined ? { tails: tailsOf(store, partition) } : { until: until.get(partition) ?? new Map },
      keep: isEntityRecord,
      ...checkpoint !== undefined ? { checkpoint } : {}
    });
    if (read.skippedPending)
      skippedPending = true;
    for (const sha of read.pendingBlobs)
      pendingBlobs.push(`${partition}/${sha}`);
    pendingSignalLifecycle += (read.pendingKinds.get(SIGNAL_STATE_KIND) ?? 0) + (read.pendingKinds.get(SIGNAL_REMOVED_KIND) ?? 0);
    unreadable.push(...read.unreadable.map((rel) => `${partition}/${rel}`));
    for (const record of read.records)
      all.push({ record, partition });
    pinned.set(partition, foldPinned(read.records.filter((r) => r.kind === PINNED_SET_KIND || r.kind === PINNED_CLEAR_KIND)));
    pinnedProjects.set(partition, foldPinnedProjects(read.records.filter((r) => PINNED_PROJECT_KINDS.has(r.kind))));
    if (read.unreadable.length > 0 || [...PINNED_PROJECT_KINDS].some((kind) => (read.pendingKinds.get(kind) ?? 0) > 0)) {
      pinnedProjects.missed.add(partition);
    }
  }
  const degraded = unreadable.length > 0;
  const readWhole = !degraded && !skippedPending;
  const privateIds = new Set(all.filter((e) => e.partition === "private").map((e) => e.record.id));
  const fold = foldPreferences(all.map((e) => e.record));
  const preferences = new Map;
  for (const [id, state] of fold.preferences) {
    const inPrivate = state.history.some((record) => privateIds.has(record.id) && record.kind !== PREFERENCE_EVIDENCE_KIND);
    const markedPrivate = state.removed ? state.history.some((record) => record.kind === PREFERENCE_SET_KIND && isPrivateFrontmatter(record.body["fields"] ?? {})) : isPrivateFrontmatter(state.fields);
    preferences.set(id, {
      state,
      private: degraded || inPrivate || markedPrivate,
      sharedCounters: sharedCountersOf(state.history, privateIds),
      privateRecordIds: new Set(state.history.filter((record) => privateIds.has(record.id)).map((record) => record.id)),
      readWhole
    });
  }
  const signals = new Map;
  const partitionOf = new Map(all.map((e) => [e.record.id, e.partition]));
  const signalFold = foldSignals(all.filter((e) => e.record.kind === SIGNAL_KIND || e.record.kind === SIGNAL_STATE_KIND || e.record.kind === SIGNAL_REMOVED_KIND).map((e) => e.record));
  for (const [id, entry] of signalFold.signals) {
    const partition = partitionOf.get(entry.signal.id) ?? "shared";
    const isPrivate = entry.history.some((record) => privateIds.has(record.id)) || entry.history.some((record) => record.kind === SIGNAL_KIND && signalIsPrivate(record, partitionOf.get(record.id) ?? "shared")) || isPrivateFrontmatter(entry.frontmatter);
    signals.set(id, {
      record: entry.signal,
      partition,
      private: degraded || isPrivate,
      state: entry.state,
      frontmatter: entry.frontmatter,
      history: entry.history,
      partitions: new Set(entry.history.map((r) => partitionOf.get(r.id) ?? "shared"))
    });
  }
  const subjectKinds = new Set(RULE_SUBJECT_RECORD_KINDS);
  return {
    store,
    preferences,
    signals,
    pinned,
    pinnedProjects,
    unreadable,
    skippedPending,
    pendingBlobs,
    ruleSubjectRecords: all.filter((e) => subjectKinds.has(e.record.kind)),
    pendingSignalLifecycle,
    ...view !== undefined ? { signalTimes: signalTimesOf(signalFold.signals, view) } : {}
  };
}
function signalTimesOf(signals, view) {
  const out = new Map;
  for (const [id, entry] of signals) {
    const first = entry.history.find((record) => record.kind === SIGNAL_KIND);
    if (first === undefined)
      continue;
    const at = effectiveTimeOf(view, first);
    if (at !== null && at !== eventTimeOf(first))
      out.set(id, at);
  }
  return out;
}
function readEntitiesOf(store, options = {}) {
  if (options.until !== undefined)
    return build(store, options.checkpoint, options.until);
  const view = activeStoreReadView();
  if (view !== null)
    return viewedEntities(store, view, options.checkpoint);
  const cached = cache.get(store.root);
  const cachedLines = cached === undefined ? null : pendingBlobStampLines(store.root, cached.entities.pendingBlobs);
  const shardStamp = fingerprintOf(store);
  const fingerprint = cachedLines === null ? null : `${shardStamp}
${cachedLines}`;
  const recorded = recordsSeenShards();
  const isEnough = cached !== undefined && (cached.recorded || !recorded);
  if (isEnough && cached.fingerprint === fingerprint)
    return cached.entities;
  const entities = build(store, options.checkpoint);
  const blobLines = pendingBlobStampLines(store.root, entities.pendingBlobs);
  if (entities.unreadable.length === 0 && blobLines !== null)
    cache.set(store.root, { fingerprint: `${shardStamp}
${blobLines}`, recorded, entities });
  else
    cache.delete(store.root);
  return entities;
}
function viewedEntities(store, view, checkpoint) {
  const key = `${view.token}
${fingerprintOf(store)}`;
  const cached = viewedCache.get(store.root);
  if (cached !== undefined && cached.key === key)
    return cached.entities;
  const entities = build(store, checkpoint, undefined, view);
  if (entities.unreadable.length === 0 && !entities.skippedPending) {
    viewedCache.set(store.root, { key, entities });
  } else
    viewedCache.delete(store.root);
  return entities;
}
function configuredStore2(configPath) {
  try {
    return inspectStore2(resolveConfiguredStoreRoot(configPath).root);
  } catch {
    return null;
  }
}
function readStoreEntities(configPath, options = {}) {
  const store = configuredStore2(configPath);
  return store === null ? null : readEntitiesOf(store, options);
}
var cache, tailsByRoot, EVENTS, RULE_SUBJECT_RECORD_KINDS, ENTITY_KINDS, viewedCache;
var init_store_entities = __esm(() => {
  init_fs();
  init_constants();
  init_seen_shards();
  init_private_page();
  init_fold_pinned();
  init_fold_signals();
  init_fold_preferences();
  init_caller_reach();
  init_shard_list();
  init_store_inspect();
  init_store_engine();
  init_store_paths();
  init_stream_read();
  init_read_view();
  init_viewed_read();
  init_own_appends();
  init_shard_quarantine();
  cache = new Map;
  tailsByRoot = new Map;
  EVENTS = { stream: "events" };
  RULE_SUBJECT_RECORD_KINDS = [
    "rule-subject",
    "rule-subject-quarantine",
    "repair-undo"
  ];
  ENTITY_KINDS = new Set([
    PREFERENCE_SET_KIND,
    PREFERENCE_REMOVE_KIND,
    PREFERENCE_EVIDENCE_KIND,
    SIGNAL_KIND,
    SIGNAL_STATE_KIND,
    SIGNAL_REMOVED_KIND,
    PINNED_SET_KIND,
    PINNED_CLEAR_KIND,
    ...PINNED_PROJECT_KINDS,
    ...RULE_SUBJECT_RECORD_KINDS
  ]);
  viewedCache = new Map;
});

// src/core/store/store-privacy.ts
import { posix as posix13 } from "node:path";
function judgesFromStore(vault, configPath) {
  return isStoreOnly({ vault, ...configPath !== undefined ? { configPath } : {} });
}
function signalIdOf(ref) {
  const trimmed = ref.trim();
  const target = (parseWikilink(trimmed) ?? trimmed).split("|")[0].split("#")[0].trim();
  const base = posix13.basename(target.replaceAll("\\", "/")).replace(/\.md$/, "");
  return SIGNAL_ID_RE2.test(base) ? base : undefined;
}
function storePreferenceIdIsPrivate(id, configPath) {
  const slug = stripBrainIdPrefix(id);
  if (slug === "")
    return true;
  const entities = readStoreEntities(configPath);
  if (entities === null)
    return true;
  const found = entities.preferences.get(`${PREFERENCE_ID_PREFIX}${slug}`);
  return found === undefined || found.private;
}
function storePreferenceIdIsKnownPrivate(id, configPath) {
  const slug = stripBrainIdPrefix(id);
  const entities = readStoreEntities(configPath);
  if (entities === null)
    return true;
  const found = entities.preferences.get(`${PREFERENCE_ID_PREFIX}${slug}`);
  return found?.private ?? entities.unreadable.length > 0;
}
function storeSignalIdIsPrivate(id, configPath) {
  const entities = readStoreEntities(configPath);
  if (entities === null)
    return true;
  const found = entities.signals.get(id);
  return found === undefined || found.private;
}
var SIGNAL_ID_RE2, PREFERENCE_ID_PREFIX = "pref-";
var init_store_privacy = __esm(() => {
  init_wikilink();
  init_store_entities();
  init_store_only();
  SIGNAL_ID_RE2 = /^sig-\d{4}-\d{2}-\d{2}-[A-Za-z0-9][A-Za-z0-9_-]*$/;
});

// src/core/store/dual-write-records.ts
function plain(value) {
  return JSON.parse(JSON.stringify(value ?? null));
}
function partitionOf(partition) {
  return {
    private: partition === "private",
    ...partition === "private-when-held" ? { privateWhenHeld: true } : {}
  };
}
function ledgerRowRecord(ledger, row, partition, agent) {
  return {
    stream: "ledgers",
    ledger,
    kind: LEDGER_ROW_KIND,
    ...agent !== undefined ? { agent } : {},
    ...partitionOf(partition),
    body: { row: plain(row) }
  };
}
function auditRowRecord(ledger, row, agent, isPrivate) {
  return ledgerRowRecord(ledger, row, isPrivate ? "private" : "private-when-held", agent);
}
var COUNTERS2, DUAL_WRITE_LEDGERS;
var init_dual_write_records = __esm(() => {
  init_paths2();
  init_store_engine();
  init_constants();
  init_fold_preferences();
  init_private_page();
  init_store_privacy();
  init_private_page();
  COUNTERS2 = new Set(PREFERENCE_COUNTER_FIELDS);
  DUAL_WRITE_LEDGERS = Object.freeze({
    idempotency: "idempotency",
    continuity: "continuity",
    metrics: "metrics",
    lineage: "lineage",
    permissions: "permissions",
    gitCommits: "git-commits",
    reliabilityAudit: "reliability-audit",
    maintenanceJournal: "maintenance-journal",
    verifierRejections: "verifier-rejections",
    preferenceAudit: "preference-audit",
    editHistory: "edit-history",
    decisionReceipts: "decision-receipts",
    truthClaims: "truth-claims",
    queryDemand: "query-demand",
    recurrence: "recurrence"
  });
});

// src/core/record-path.ts
function recordRelPathProblem(rel) {
  if (typeof rel !== "string" || rel === "")
    return "empty path";
  if (/[\0\r\n]/.test(rel))
    return "control character in path";
  if (rel.includes("\\"))
    return "backslash in path";
  if (DRIVE_RE.test(rel))
    return "drive prefix in path";
  if (rel.startsWith("/"))
    return "absolute path";
  for (const segment of rel.split("/")) {
    if (segment === "")
      return "empty path segment";
    if (/^[. ]+$/.test(segment))
      return "dot segment in path";
  }
  return null;
}
function isRecordRelPath(rel) {
  return recordRelPathProblem(rel) === null;
}
var DRIVE_RE;
var init_record_path = __esm(() => {
  init_path_safety();
  DRIVE_RE = /^[A-Za-z]:/;
});

// src/core/store/lane-records.ts
function isLaneEntryId(value) {
  return typeof value === "string" && value.trim() !== "" && value.length <= LANE_ENTRY_ID_MAX && isRecordRelPath(value);
}
function laneNameOf(folder) {
  const name = folder.toLowerCase().replace(/[^a-z0-9-]+/g, "-").replace(/^-+|-+$/g, "");
  return LANE_NAME_RE.test(name) ? name : "lane";
}
function laneEntryKey(lane, entry) {
  return `${lane}/${entry}`;
}
function rejection4(record) {
  if (recordAuthority(record) === null)
    return "missing or invalid authority";
  const { lane, entry, fields, text } = record.body;
  if (typeof lane !== "string" || !LANE_NAME_RE.test(lane))
    return "invalid lane";
  if (!isLaneEntryId(entry))
    return "invalid entry id";
  if (record.kind === LANE_ENTRY_REMOVE_KIND)
    return null;
  if (fields === null || typeof fields !== "object" || Array.isArray(fields)) {
    return "fields must be an object";
  }
  if (typeof text !== "string")
    return "text must be a string";
  return null;
}
function foldLaneEntries(input) {
  const { records } = prepareRecords(input);
  const register = new RegisterSet;
  const rejected = [];
  for (const record of records) {
    if (record.kind !== LANE_ENTRY_KIND && record.kind !== LANE_ENTRY_REMOVE_KIND)
      continue;
    const reason = rejection4(record);
    if (reason !== null) {
      rejected.push({ id: record.id, kind: record.kind, reason });
      continue;
    }
    const lane = record.body["lane"];
    const entry = record.body["entry"];
    const value = record.kind === LANE_ENTRY_REMOVE_KIND ? TOMBSTONE : {
      lane,
      entry,
      fields: record.body["fields"],
      text: record.body["text"],
      ...typeof record.body["raw"] === "string" ? { raw: record.body["raw"] } : {}
    };
    register.offer(laneEntryKey(lane, entry), {
      record,
      authority: recordAuthority(record),
      value
    });
  }
  const entries = new Map;
  for (const key of register.keys()) {
    const state = register.get(key);
    entries.set(key, {
      value: state.value,
      removed: state.removed,
      winner: state.winner.record.id,
      history: state.history
    });
  }
  return { entries, rejected };
}
var LANE_ENTRY_KIND = "lane-entry", LANE_ENTRY_REMOVE_KIND = "lane-entry-remove", LANE_RECORD_KINDS, LANE_NAME_RE, LANE_ENTRY_ID_MAX = 512;
var init_lane_records = __esm(() => {
  init_record_path();
  init_store_engine();
  init_constants();
  init_store_engine();
  init_fold();
  init_store_paths();
  LANE_RECORD_KINDS = Object.freeze([LANE_ENTRY_KIND, LANE_ENTRY_REMOVE_KIND]);
  LANE_NAME_RE = LEDGER_NAME_RE2;
});

// src/core/store/lane-paths.ts
function laneOfFolder(folder) {
  return FOLDER_LANES[folder] ?? laneNameOf(folder);
}
function folderOfLane(lane) {
  return LANE_FOLDERS[lane] ?? lane;
}
function keepsItsName(entry) {
  return KEPT_EXTENSION_RE.test(entry) || entry.endsWith(MD);
}
function entryOfPath(inLane) {
  if (!inLane.endsWith(MD))
    return inLane;
  const stem = inLane.slice(0, -MD.length);
  return keepsItsName(stem) ? inLane : stem;
}
function placeOfSegments(segments) {
  if (segments.length === 1) {
    const special = ROOT_FILE_LANES[segments[0]];
    if (special !== undefined)
      return special;
    return { lane: ROOT_LANE, entry: entryOfPath(segments[0]) };
  }
  const [folder, ...rest] = segments;
  return { lane: laneOfFolder(folder), entry: entryOfPath(rest.join("/")) };
}
function laneNameRefusal(brainRel) {
  const segments = brainRel.split("/").filter((s) => s !== "");
  if (segments.length === 0)
    return "the Brain root is not a lane entry";
  const place = placeOfSegments(segments);
  const back = place.entry === "" ? null : brainRelOfEntry(place.lane, place.entry);
  if (back === segments.join("/"))
    return null;
  return `the name ${segments.join("/")} does not map to a lane entry and back ` + `(lane ${place.lane}, entry ${place.entry === "" ? "(empty)" : place.entry}` + `${back === null ? "" : `, which maps back to ${back}`}); a lane entry is a .md page ` + `or a file ending in .${KEPT_EXTENSIONS.join(", .")}, in a folder named as its lane`;
}
function lanePlaceOf(brainRel) {
  if (laneNameRefusal(brainRel) !== null)
    return null;
  return placeOfSegments(brainRel.split("/").filter((s) => s !== ""));
}
function brainRelOfEntry(lane, entry) {
  for (const [file, place] of Object.entries(ROOT_FILE_LANES)) {
    if (place.lane === lane && place.entry === entry)
      return file;
  }
  const file = keepsItsName(entry) ? entry : `${entry}${MD}`;
  return lane === ROOT_LANE ? file : `${folderOfLane(lane)}/${file}`;
}
var ROOT_LANE = "brain", MD = ".md", KEPT_EXTENSIONS, KEPT_EXTENSION_RE, FOLDER_LANES, ROOT_FILE_LANES, LANE_FOLDERS;
var init_lane_paths = __esm(() => {
  init_lane_records();
  KEPT_EXTENSIONS = Object.freeze(["json", "jsonl", "yaml", "yml", "txt", "base", "csv"]);
  KEPT_EXTENSION_RE = new RegExp(`\\.(?:${KEPT_EXTENSIONS.join("|")})$`);
  FOLDER_LANES = Object.freeze({
    state: "exact-state",
    "skill-benchmarks": "skill-benchmark",
    "standing-rules": "standing-rule",
    ".sessions": "write-session",
    ".archives": "source-archive"
  });
  ROOT_FILE_LANES = Object.freeze({
    "standing-rules.md": { lane: "standing-rule", entry: "standing-rules" }
  });
  LANE_FOLDERS = Object.freeze(Object.fromEntries(Object.entries(FOLDER_LANES).map(([folder, lane]) => [lane, folder])));
});

// src/core/store/held-ledger.ts
var init_held_ledger = __esm(() => {
  init_fs_atomic();
  init_fs();
  init_platform_dirs2();
  init_store_engine();
  init_store_paths();
});

// package.json
var version = "2.8.0";
var init_package = () => {};

// src/core/version.ts
var OPEN_SECOND_BRAIN_VERSION;
var init_version = __esm(() => {
  init_package();
  OPEN_SECOND_BRAIN_VERSION = version;
});

// src/core/store/device-state-files.ts
import { readFileSync as readFileSync27 } from "node:fs";
import { join as join40 } from "node:path";
function repairsDir(deviceStateDir) {
  return join40(deviceStateDir, REPAIRS_DIR);
}
function repairsPath(deviceStateDir, file) {
  return join40(repairsDir(deviceStateDir), file);
}
function readJsonObject(path) {
  try {
    const parsed = JSON.parse(readFileSync27(path, "utf8"));
    return typeof parsed === "object" && parsed !== null && !Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}
var REPAIRS_DIR = "repairs", REQUIREMENTS_FILE = "requirements.json";
var init_device_state_files = () => {};

// src/core/store/requirement-gate.ts
import { statSync as statSync27 } from "node:fs";
function readKeptRequirements(deviceStateDir) {
  const raw = readJsonObject(repairsPath(deviceStateDir, REQUIREMENTS_FILE));
  const list = raw?.["requirements"];
  if (!Array.isArray(list))
    return [];
  const out = [];
  for (const item of list) {
    if (typeof item !== "object" || item === null)
      continue;
    const r = item;
    const kinds = Array.isArray(r["kinds"]) ? r["kinds"].filter((k) => typeof k === "string") : [];
    if (typeof r["minVersion"] !== "string" || kinds.length === 0)
      continue;
    out.push({
      rule: typeof r["rule"] === "string" ? r["rule"] : "",
      kinds,
      minVersion: r["minVersion"],
      line: typeof r["line"] === "string" ? r["line"] : ""
    });
  }
  return out;
}
function blockedFor(requirements, version = OPEN_SECOND_BRAIN_VERSION) {
  const out = new Map;
  for (const req of requirements) {
    const order = compareVersions(version, req.minVersion);
    if (order === null || order >= 0)
      continue;
    for (const kind of req.kinds) {
      if (NEVER_GATED_KINDS.has(kind) || out.has(kind))
        continue;
      out.set(kind, req.line !== "" ? req.line : `records of ${kind} need Open Second Brain ${req.minVersion}`);
    }
  }
  return out;
}
function readBlockedKinds(deviceStateDir) {
  return blockedFor(readKeptRequirements(deviceStateDir));
}
function assertKindsAllowed(deviceStateDir, inputs) {
  const path = repairsPath(deviceStateDir, REQUIREMENTS_FILE);
  let stamp;
  try {
    const st = statSync27(path);
    stamp = `${st.size}:${st.mtimeMs}`;
  } catch {
    return;
  }
  let cached = memo.get(path);
  if (cached === undefined || cached.stamp !== stamp) {
    cached = { stamp, blocked: readBlockedKinds(deviceStateDir) };
    memo.set(path, cached);
  }
  if (cached.blocked.size === 0)
    return;
  for (const input of inputs) {
    const { kind, stream } = typeof input === "string" ? { kind: input, stream: "" } : input;
    if (stream === NEVER_GATED_STREAM || NEVER_GATED_KINDS.has(kind))
      continue;
    const line = cached.blocked.get(kind);
    if (line !== undefined)
      throw new StoreRequirementError(kind, line);
  }
}
var NEVER_GATED_STREAM = "settings", NEVER_GATED_KINDS, StoreRequirementError, memo;
var init_requirement_gate = __esm(() => {
  init_text();
  init_version();
  init_device_state_files();
  NEVER_GATED_KINDS = Object.freeze(new Set([
    "store-requirement",
    "device-release",
    "device-retire",
    "repair-undo",
    "undo",
    "compacted",
    "setting-set",
    "setting-unset",
    "setting-entry",
    "view-writer-claim",
    "view-writer-request",
    "view-writer-released",
    "dream-owner-claim",
    "dream-owner-request",
    "dream-owner-released",
    "migration-cohort"
  ]));
  StoreRequirementError = class StoreRequirementError extends Error {
    kind;
    constructor(kind, line) {
      super(`this version of Open Second Brain (${OPEN_SECOND_BRAIN_VERSION}) must not write ${kind} ` + `records to this store: ${line}. Update Open Second Brain on this machine; nothing was written`);
      this.name = "StoreRequirementError";
      this.kind = kind;
    }
  };
  memo = new Map;
});

// src/core/store/process-lock.ts
import { readFileSync as readFileSync28, statSync as statSync28, unlinkSync as unlinkSync11, writeSync as writeSync7 } from "node:fs";
function readHolder(path) {
  let text;
  let mtimeMs;
  try {
    mtimeMs = statSync28(path).mtimeMs;
    text = readFileSync28(path, "utf8");
  } catch (err) {
    if (err.code === "ENOENT")
      return { kind: "absent" };
    throw err;
  }
  const holder = parseHolder(text);
  return holder === null ? { kind: "unreadable", mtimeMs } : { kind: "record", holder };
}
function abandoned(seen, now, unknownHolderIsLive) {
  if (seen.kind === "absent")
    return true;
  if (seen.kind === "unreadable")
    return now - seen.mtimeMs > STORE_LOCK_STALE_MS;
  const liveness = holderLiveness(seen.holder.pid, seen.holder.started, HOLDER_PROBES2);
  if (liveness === "dead")
    return true;
  if (liveness === "alive")
    return false;
  return !unknownHolderIsLive && now - seen.holder.at > STORE_LOCK_STALE_MS;
}
function processLockHeld(lockTarget, now = Date.now) {
  let seen;
  try {
    seen = readHolder(`${lockTarget}${HOLDER_SUFFIX}`);
  } catch {
    return true;
  }
  return !abandoned(seen, now(), false);
}
var HOLDER_PROBES2;
var init_process_lock = __esm(() => {
  init_sync_lockfile();
  init_fs_atomic();
  init_fs_lock();
  init_lock_wait_allowance();
  init_process_alive();
  init_process_identity();
  init_local_lock();
  HOLDER_PROBES2 = {
    alive: (pid) => processAlive(pid),
    identity: (pid, timeoutMs) => processStartIdentity(pid, timeoutMs)
  };
});

// src/core/store/content-write-gates.ts
function assertStoreTargetNotFrozen(storeStateDir, storeId) {
  const marker = readStoreFreezeMarkerPeeked(storeStateDir, storeId);
  if (marker === null)
    return;
  throw new VaultFrozenError(vaultFrozenNotice(noVaultRoot(), marker), marker);
}
var init_content_write_gates = __esm(() => {
  init_path_constants();
  init_fs();
  init_fs();
  init_migration_gate();
  init_paths();
  init_freeze_gate();
  init_platform_dirs2();
  init_layout2();
  init_store_only();
});

// src/core/store/relocation-marker.ts
import { join as join41 } from "node:path";
function relocationLockTarget(deviceStateDir) {
  return join41(deviceStateDir, "relocation");
}
function relocationRunning(deviceStateDir) {
  return processLockHeld(relocationLockTarget(deviceStateDir));
}
function waitForRelocation(deviceStateDir, budgetMs = resolveLockWaitBudgetMs()) {
  const allowedMs = allowedLockWaitMs(budgetMs);
  const started = performance.now();
  while (relocationRunning(deviceStateDir)) {
    if (performance.now() - started >= allowedMs) {
      const err = new Error("the brain store is being moved into the vault on this machine; retry in a moment");
      err.code = "ELOCKED";
      throw err;
    }
    sleepSync(50);
    spendLockWait(50);
  }
}
var init_relocation_marker = __esm(() => {
  init_sync_lockfile();
  init_fs_atomic();
  init_lock_wait_allowance();
  init_process_lock();
  init_relocation_target();
});

// src/core/store/test-isolation.ts
function assertIsolatedTestWrite() {
  underTestRunner ??= TEST_ENTRY_RE.test(process.argv[1] ?? "") && process.env["NODE_ENV"] !== undefined;
  if (!underTestRunner)
    return;
  if (process.env[TEST_PRELOAD_ENV] === "1")
    return;
  throw new UnisolatedTestWriteError;
}
var TEST_PRELOAD_ENV = "O2B_TEST_PRELOAD", TEST_ENTRY_RE, underTestRunner, UnisolatedTestWriteError;
var init_test_isolation = __esm(() => {
  TEST_ENTRY_RE = /\.(?:test|spec)\.[cm]?[jt]sx?$/;
  UnisolatedTestWriteError = class UnisolatedTestWriteError extends Error {
    constructor() {
      super("refused a brain store write: this test runs without the suite's preload " + "(tests/setup.ts), so it would write the real store of this machine. Run it from " + "the repository root (bun test <file>), where bunfig.toml loads the preload.");
      this.name = "UnisolatedTestWriteError";
    }
  };
});

// src/core/store/appender.ts
import { basename as basename18, dirname as dirname26 } from "node:path";
function storeWriteAdmission() {
  return {
    assertWriteAllowed: (target, inputs) => {
      assertIsolatedTestWrite();
      if (!inputs.every((input) => freezeExempt(input.stream, input.kind))) {
        assertStoreTargetNotFrozen(target.deviceStateDir, target.storeId);
      }
      assertKindsAllowed(target.deviceStateDir, inputs);
      return true;
    }
  };
}
function freezeExempt(stream, kind) {
  return stream === "settings" || isAuditLaneStoreWrite(stream, kind) || isViewLogStoreWrite(stream, kind);
}
function engineHandleEntry(descriptor) {
  let entry = entries2.get(descriptor);
  if (entry === undefined) {
    entry = {
      handle: null,
      fingerprint: "",
      resources: null,
      now: () => Date.now(),
      afterShard: undefined
    };
    entries2.set(descriptor, entry);
  }
  return entry;
}
function storesDirOf(store) {
  const deviceStateDir = nativeStorePath(store.deviceStateDir);
  if (basename18(deviceStateDir) !== store.storeId) {
    throw new StoreOpenError(`the device state directory ${deviceStateDir} is not named for store ` + `${store.storeId}; the record was not written`);
  }
  return dirname26(deviceStateDir);
}
function fingerprint(store) {
  return [
    nativeStorePath(store.root),
    store.storeId,
    store.device,
    nativeStorePath(store.deviceStateDir),
    [...store.partitions].toSorted().join(",")
  ].join(`
`);
}
function adoptEngineHandle(descriptor, handle) {
  const entry = engineHandleEntry(descriptor);
  entry.handle = handle;
  entry.fingerprint = fingerprint(descriptor);
  entry.resources = legacyStoreResources();
}
function openLegacyEngineHandle(args) {
  const { entry } = args;
  const context = {
    root: args.root,
    storesStateDir: args.storesStateDir,
    resources: legacyStoreResources(),
    now: () => entry.now(),
    prefixTrust: "off",
    device: args.device,
    withLock: (target, fn, budgetMs) => withLocalLock(target, fn, budgetMs),
    processLockHeld: (target) => processLockHeld(target),
    awaitProcessLock: (target) => waitForRelocation(dirname26(target)),
    processId: process.pid,
    ...storeWriteAdmission(),
    nextRecordId: (physicalMs) => newUlid(Math.min(physicalMs, entry.now())),
    onShardAppended: () => entry.afterShard?.()
  };
  return openStore(context);
}
function openFor(store, entry) {
  return openLegacyEngineHandle({
    root: nativeStorePath(store.root),
    storesStateDir: storesDirOf(store),
    device: store.device,
    entry
  });
}
function engineHandleFor(store) {
  const entry = engineHandleEntry(store);
  const current = fingerprint(store);
  const resources = legacyStoreResources();
  if (entry.handle !== null && entry.fingerprint === current && entry.resources === resources) {
    return { entry, handle: entry.handle };
  }
  if (entry.handle !== null) {
    try {
      entry.handle.close();
    } catch {}
    entry.handle = null;
  }
  const handle = openFor(store, entry);
  if (handle.storeId !== store.storeId) {
    handle.close();
    throw new StoreIdentityError(`the brain store at ${handle.root} is store ${handle.storeId}, not store ` + `${store.storeId} this writer opened; the record was not written`);
  }
  entry.handle = handle;
  entry.fingerprint = current;
  entry.resources = resources;
  return { entry, handle };
}
function bridgeFloor(store, handle) {
  const own = nativeStorePath(store.root);
  const roots = new Set([own, handle.root]);
  const followed = followRelocation2(handle.root, handle.storeId);
  if (followed.kind === "moved")
    roots.add(nativeStorePath(followed.to));
  let floor = null;
  const storesDir = storesDirOf(store);
  for (const root of roots) {
    const seen = observedClockFloor2(root, { storesStateDir: storesDir });
    if (seen !== null)
      floor = floor === null ? seen : maxHlc(floor, seen);
  }
  if (floor === null)
    return;
  for (const root of roots) {
    noteObservedClock(legacyStoreResources(), { root, storesStateDir: storesDir, storeId: handle.storeId }, floor);
  }
}
function appendRecords2(store, inputs, options = {}) {
  if (inputs.length === 0)
    return [];
  assertIsolatedTestWrite();
  for (const input of inputs) {
    if (!store.partitions.has(input.partition)) {
      throw new PartitionUnavailableError(input.partition, nativeStorePath(store.root));
    }
  }
  const { entry, handle } = engineHandleFor(store);
  bridgeFloor(store, handle);
  const previousNow = entry.now;
  const previousAfterShard = entry.afterShard;
  entry.now = options.now ?? (() => Date.now());
  entry.afterShard = options.afterShard;
  try {
    return appendRecords(handle, inputs);
  } finally {
    entry.now = previousNow;
    entry.afterShard = previousAfterShard;
  }
}
var entries2;
var init_appender = __esm(() => {
  init_requirement_gate();
  init_store_engine();
  init_clock_floor();
  init_local_lock();
  init_process_lock();
  init_content_write_gates();
  init_freeze_gate();
  init_relocation_target();
  init_relocation_marker();
  init_store_paths();
  init_test_isolation();
  init_ulid();
  entries2 = new WeakMap;
});

// src/core/store/store-open.ts
function openStore2(options) {
  if (!isUsableLocalDeviceId2(options.device)) {
    throw new StoreOpenError(`the brain store needs a device id, got "${options.device}"; set device_id in the machine ` + `config or O2B_DEVICE_ID to lowercase letters, digits and hyphens`);
  }
  const dirs = options.dirs ?? processDirsEnv();
  const descriptor = {
    root: options.root,
    storeId: "",
    device: options.device,
    deviceStateDir: "",
    partitions: new Set
  };
  const entry = engineHandleEntry(descriptor);
  const handle = openLegacyEngineHandle({
    root: nativeStorePath(options.root),
    storesStateDir: nativeStorePath(storesStateDir(dirs)),
    device: options.device,
    entry
  });
  descriptor.storeId = handle.storeId;
  descriptor.root = handle.root === nativeStorePath(options.root) ? options.root : handle.root;
  descriptor.deviceStateDir = handle.deviceStateDir;
  descriptor.partitions = handle.partitions;
  adoptEngineHandle(descriptor, handle);
  return descriptor;
}
var init_store_open = __esm(() => {
  init_platform_dirs2();
  init_config();
  init_held_ledger();
  init_store_inspect();
  init_store_paths();
  init_appender();
  init_store_engine();
  init_store_inspect();
});

// src/core/store/read/protection-store.ts
function unavailable(reason, switched, root, safeReason, safeDetail) {
  const frame = (cause) => `this machine ${switched ? "switched to" : "writes to"} the brain store and ${cause}; the ` + "rules stored there are unknown until it opens again. Run `o2b brain doctor`";
  return new StoreUnavailableError(frame(reason), root, frame(safeReason), safeDetail);
}
function openSafe(root) {
  const at = root === null ? "" : ` at ${root}`;
  return {
    safeReason: `the store${at} could not be opened`,
    safeDetail: `the brain store${at} could not be opened${DETAIL_TAIL}`
  };
}
function protectionStore(configPath, options = {}) {
  let store = null;
  let reason = "";
  let safeReason = "";
  let safeDetail = "";
  let lost = false;
  let openError = false;
  let root = null;
  try {
    const resolved = resolveConfiguredStoreRoot(configPath);
    root = resolved.root;
    store = inspectStore2(resolved.root);
    if (store === null) {
      reason = `the store at ${root} cannot be found (no store.json)`;
      safeReason = reason;
      safeDetail = `the brain store at ${root} cannot be found (no store.json)${DETAIL_TAIL}`;
    }
  } catch (err) {
    lost = err instanceof HeldPartitionLostError;
    openError = true;
    reason = `the store cannot be opened (${err.message})`;
    ({ safeReason, safeDetail } = openSafe(root));
  }
  const context = configPath !== undefined ? { configPath } : {};
  const switched = () => markedSwitched(context);
  if (store === null) {
    if (switched())
      throw unavailable(reason, true, root, safeReason, safeDetail);
    const storeOnly = () => isStoreOnly(options.vault !== undefined ? { ...context, vault: options.vault } : context);
    if ((lost || openError && options.openErrorFails === true) && storeOnly()) {
      throw unavailable(reason, false, root, safeReason, safeDetail);
    }
    return null;
  }
  if (options.needShared === true && !store.partitions.has("shared") && switched()) {
    const sharedReason = `the shared partition of the store at ${store.root} cannot be found`;
    throw unavailable(sharedReason, true, store.root, sharedReason, `the shared partition of the brain store at ${store.root} cannot be found${DETAIL_TAIL}`);
  }
  return store;
}
var StoreUnavailableError, DETAIL_TAIL;
var init_protection_store = __esm(() => {
  init_store_only();
  init_store_open();
  init_store_paths();
  StoreUnavailableError = class StoreUnavailableError extends Error {
    root;
    publicMessage;
    safeDetail;
    name = "StoreUnavailableError";
    constructor(message, root = null, publicMessage = message, safeDetail = "") {
      super(message);
      this.root = root;
      this.publicMessage = publicMessage;
      this.safeDetail = safeDetail;
    }
  };
  DETAIL_TAIL = ", so every protection fails closed. Run `o2b brain doctor` on this machine " + "for the cause and the remedy";
});

// src/core/store/lane-fold-cache.ts
import { createHash as createHash12 } from "node:crypto";
import { statSync as statSync29 } from "node:fs";
import { dirname as dirname27, join as join42, posix as posix14, resolve as resolve27 } from "node:path";
function laneFoldIncomplete(fold) {
  return fold.unreadable.length > 0 || fold.pendingBlobs.some((blob) => blob.startsWith("private/"));
}
function isLaneRecord(record) {
  return record.kind === LANE_ENTRY_KIND || record.kind === LANE_ENTRY_REMOVE_KIND;
}
function isLaneOrQuarantineRecord(record) {
  return isLaneRecord(record) || record.kind === CONTENT_QUARANTINE_KIND || record.kind === REPAIR_UNDO_KIND;
}
function laneFingerprintOf(store, partitions) {
  const parts = [store.storeId, `quarantine=${quarantineStamp(store.root)}`];
  for (const partition of [...store.partitions].toSorted()) {
    if (!partitions.includes(partition))
      continue;
    for (const shard of listShards2(partitionDir(store.root, partition), { stream: "events" })) {
      let stamp = "missing";
      try {
        const stat = statSync29(shard.path);
        stamp = `${stat.size}:${stat.mtimeMs}`;
      } catch {}
      parts.push(`${partition}/${shard.rel}=${stamp}`);
    }
  }
  return parts.join(`
`);
}
function wholeLaneStoreFold(configPath) {
  return foldOf(configPath, STORE_PARTITIONS);
}
function foldOf(configPath, partitions, remember = true) {
  const narrow = STORE_PARTITIONS.some((partition) => !partitions.includes(partition));
  let store;
  try {
    store = protectionStore(configPath, { needShared: true });
  } catch (err) {
    if (!(err instanceof StoreUnavailableError))
      throw err;
    return { ...EMPTY_FOLD, unreadable: [err.publicMessage] };
  }
  if (store === null)
    return EMPTY_FOLD;
  const cacheKey = narrow ? `${store.root}\x00${partitions.join(",")}` : store.root;
  const prefix = narrow ? `${partitions.join(",")}-only
` : "";
  const cached = cache2.get(cacheKey);
  const cachedLines = cached === undefined ? null : pendingBlobStampLines(store.root, cached.pendingBlobs);
  const shardStamp = laneFingerprintOf(store, partitions);
  const fingerprint = cachedLines === null ? null : `${prefix}${shardStamp}
${cachedLines}`;
  if (cached !== undefined && cached.fingerprint === fingerprint)
    return cached;
  const records = [];
  const repairRecords = [];
  const inPrivate = new Set;
  const unreadable = [];
  const pendingBlobs = [];
  for (const partition of STORE_PARTITIONS) {
    if (!store.partitions.has(partition) || !partitions.includes(partition))
      continue;
    const read = readStreamRecords2(store.root, partition, { stream: "events" }, { keep: isLaneOrQuarantineRecord });
    for (const rel of read.unreadable)
      unreadable.push(`${partition}/${rel}`);
    for (const sha of read.pendingBlobs)
      pendingBlobs.push(`${partition}/${sha}`);
    for (const record of read.records) {
      if (record.kind === CONTENT_QUARANTINE_KIND || record.kind === REPAIR_UNDO_KIND) {
        repairRecords.push(record);
        continue;
      }
      if (record.kind !== LANE_ENTRY_KIND && record.kind !== LANE_ENTRY_REMOVE_KIND)
        continue;
      records.push(record);
      if (partition === "private")
        inPrivate.add(record.id);
    }
  }
  const entries = new Map;
  const clocks = new Map;
  const privateKeys = new Set;
  const privateRemovals = new Set;
  const authorities = new Map;
  for (const [key, state] of foldLaneEntries(records).entries) {
    const winner = state.history.find((h) => h.record.id === state.winner);
    if (winner !== undefined)
      authorities.set(key, winner.authority);
    if (state.value === null) {
      if (inPrivate.has(state.winner))
        privateRemovals.add(key);
      continue;
    }
    entries.set(key, state.value);
    if (inPrivate.has(state.winner))
      privateKeys.add(key);
    let newest = 0;
    for (const h of state.history)
      newest = Math.max(newest, parseHlc(h.record.hlc)?.physical ?? 0);
    clocks.set(key, newest);
  }
  const privateInShared = narrow ? new Set : ofPrivateSkill(entries, privateKeys);
  for (const key of privateInShared)
    privateKeys.add(key);
  const blobLines = pendingBlobStampLines(store.root, pendingBlobs);
  const storedFingerprint = prefix + (blobLines === null || unreadable.length > 0 ? incompleteFingerprint(store, shardStamp, unreadable, pendingBlobs, records) : `${shardStamp}
${blobLines}`);
  const folded = {
    fingerprint: storedFingerprint,
    entries,
    clocks,
    privateKeys,
    privateInShared,
    privateRemovals,
    authorities,
    unreadable,
    pendingBlobs,
    quarantined: quarantinedTargets(repairRecords)
  };
  if (!remember)
    return folded;
  if (unreadable.length === 0 && blobLines !== null)
    cache2.set(cacheKey, folded);
  else
    cache2.delete(cacheKey);
  return folded;
}
function ofPrivateSkill(entries, inPrivate) {
  const rels = [...entries].map(([key, { lane, entry, fields }]) => [key, brainRelOfEntry(lane, entry), fields]);
  const folders = rels.flatMap(([key, rel, fields]) => posix14.basename(rel) === SKILL_FILE_NAME && (inPrivate.has(key) || isPrivateFrontmatter(fields)) ? [rel.slice(0, -SKILL_FILE_NAME.length)] : []);
  return new Set(rels.flatMap(([key, rel]) => !inPrivate.has(key) && folders.some((folder) => rel.startsWith(folder)) ? [key] : []));
}
function incompleteFingerprint(store, shardStamp, unreadable, pendingBlobs, records) {
  const recordDigest = createHash12("sha256");
  for (const record of records) {
    recordDigest.update(`${record.id}\x00${record.hlc}\x01`);
  }
  const parts = [
    "incomplete",
    shardStamp,
    `unreadable=${unreadable.toSorted().join(",")}`,
    `records=${recordDigest.digest("hex")}`
  ];
  for (const identity of pendingBlobs.toSorted()) {
    const slashAt = identity.indexOf("/");
    const partition = identity.slice(0, slashAt);
    const sha = identity.slice(slashAt + 1);
    parts.push(`blob ${identity}=${blobStamp(partitionDir(store.root, partition), sha)}`);
  }
  return parts.join(`
`);
}
var EMPTY_FOLD, cache2, views;
var init_lane_fold_cache = __esm(() => {
  init_path_constants();
  init_caller_reach();
  init_lane_paths();
  init_private_page();
  init_store_engine();
  init_store_engine();
  init_lane_records();
  init_stream_read();
  init_repair_records();
  init_shard_quarantine();
  init_protection_store();
  init_shard_list();
  init_store_engine();
  init_store_paths();
  EMPTY_FOLD = {
    fingerprint: "",
    entries: new Map,
    clocks: new Map,
    privateKeys: new Set,
    privateInShared: new Set,
    privateRemovals: new Set,
    authorities: new Map,
    unreadable: [],
    pendingBlobs: []
  };
  cache2 = new Map;
  views = new Map;
});

// src/core/store/read/read-context.ts
function readSource(context = {}) {
  const mode = storeOnlyMode({
    ...context.vault !== undefined ? { vault: context.vault } : {},
    ...context.configPath !== undefined ? { configPath: context.configPath } : {}
  }, context.storeOnly);
  if (!mode.storeOnly && mode.vault !== null)
    return { kind: "legacy", vault: mode.vault };
  return { kind: "store", store: configuredStore2(context.configPath) };
}
var init_read_context = __esm(() => {
  init_store_only();
  init_store_entities();
});

// src/core/store/read/memory-ids.ts
import { posix as posix15 } from "node:path";
function contextOf(vault, configPath) {
  return { vault, ...configPath !== undefined ? { configPath } : {} };
}
function memoryFromStore(vault, configPath) {
  return readSource(contextOf(vault, configPath)).kind === "store";
}
function memoryEntities(context) {
  const source = readSource(context);
  if (source.kind !== "store" || source.store === null)
    return null;
  return readEntitiesOf(source.store);
}
function preferencePageRel(slug, retired) {
  const id = `${retired ? RETIRED_PREFIX : PREFERENCE_PREFIX}${slug}`;
  return posix15.join(retired ? BRAIN_RETIRED_REL : BRAIN_PREFERENCES_REL, `${id}${PAGE_EXT}`);
}
function signalPageRel(id, state) {
  return posix15.join(SIGNAL_FOLDER[state], `${id}${PAGE_EXT}`);
}
function signalRecordRel(id, state, recorded) {
  return isRecordRelPath(recorded) && recorded.endsWith(PAGE_EXT) ? posix15.join(SIGNAL_FOLDER[state], posix15.basename(recorded)) : signalPageRel(id, state);
}
function memoryRelOf(entities, id) {
  if (entities === null)
    return null;
  const signal = entities.signals.get(id);
  if (signal !== undefined)
    return signalRecordRel(id, signal.state, signal.record.body["path"]);
  const retiredAsked = id.startsWith(RETIRED_PREFIX);
  const slug = retiredAsked ? id.slice(RETIRED_PREFIX.length) : id.startsWith(PREFERENCE_PREFIX) ? id.slice(PREFERENCE_PREFIX.length) : null;
  if (slug === null)
    return null;
  const preference = entities.preferences.get(`${PREFERENCE_PREFIX}${slug}`);
  if (preference === undefined || !preference.state.exists)
    return null;
  const retired = preference.state.fields["status"] === RETIRED_STATUS;
  return retired === retiredAsked ? preferencePageRel(slug, retired) : null;
}
var PAGE_EXT = ".md", PREFERENCE_PREFIX = "pref-", RETIRED_PREFIX = "ret-", RETIRED_STATUS = "retired", SIGNAL_FOLDER;
var init_memory_ids = __esm(() => {
  init_path_constants();
  init_record_path();
  init_read_context();
  init_store_entities();
  SIGNAL_FOLDER = Object.freeze({
    active: BRAIN_INBOX_REL,
    staged: BRAIN_PENDING_REL,
    consumed: BRAIN_PROCESSED_REL,
    archived: BRAIN_ARCHIVED_SIGNALS_REL,
    retired: BRAIN_RETIRED_REL,
    rejected: BRAIN_RETIRED_REL,
    expired: BRAIN_INBOX_REL
  });
});

// src/core/brain/artifact-ref-resolve.ts
import { isAbsolute as isAbsolute15, join as join43, posix as posix16 } from "node:path";
import { existsSync as existsSync11, readdirSync as readdirSync10, readFileSync as readFileSync29, statSync as statSync30 } from "node:fs";
function laneShaped(bare) {
  if (bare.trim() === "" || /[\r\n]/.test(bare))
    return false;
  if (!bare.includes("/"))
    return !bare.includes("\\") && bare.length <= LANE_ENTRY_ID_MAX;
  return bare.startsWith(BRAIN_PREFIX) && bare.length <= BRAIN_PREFIX.length + LANE_FOLDER_MAX + 1 + LANE_ENTRY_ID_MAX + MARKDOWN_EXT.length;
}
function canonicalLaneSpelling(bare) {
  if (!bare.startsWith(BRAIN_PREFIX))
    return bare;
  return bare.replace(/\/+/g, "/").replace(/\/$/, "");
}
function matchInFold(fold, bare) {
  const incomplete = laneFoldIncomplete(fold);
  const entryAt = (rel) => {
    const place = lanePlaceOf(rel.slice(BRAIN_PREFIX.length));
    if (place === null)
      return null;
    const key = laneEntryKey(place.lane, place.entry);
    const value = fold.entries.get(key);
    if (value === undefined)
      return incomplete ? UNKNOWN_LANE_REF : NO_LANE_REF;
    return {
      kind: "entry",
      rel,
      meta: value.fields,
      private: incomplete || fold.privateKeys.has(key)
    };
  };
  if (!bare.includes("/")) {
    const rel = laneIdIndex(fold).get(bare);
    if (rel !== undefined)
      return entryAt(rel) ?? NO_LANE_REF;
    return incomplete && laneShaped(bare) ? UNKNOWN_LANE_REF : NO_LANE_REF;
  }
  const segments = bare.split("/");
  if (!bare.startsWith(BRAIN_PREFIX) || segments.some((s) => s === "" || s === "." || s === "..")) {
    return NO_LANE_REF;
  }
  const exact = entryAt(bare);
  if (exact?.kind === "entry" || bare.endsWith(MARKDOWN_EXT))
    return exact ?? NO_LANE_REF;
  const twin = entryAt(bare + MARKDOWN_EXT);
  if (twin?.kind === "entry")
    return twin;
  return exact?.kind === "unknown" || twin?.kind === "unknown" ? UNKNOWN_LANE_REF : NO_LANE_REF;
}
function laneRefMatch(vault, ref, scope = artifactRefScope(vault)) {
  try {
    const spelled = posixRel(unbracket(ref));
    if (spelled.length === 0)
      return NO_LANE_REF;
    const bare = isAbsolute15(spelled) ? vaultRelative(spelled, vault) : spelled;
    if (bare.length === 0 || isAbsolute15(bare))
      return NO_LANE_REF;
    const canonical = canonicalLaneSpelling(bare);
    if (!laneShaped(canonical))
      return NO_LANE_REF;
    const lanes = scope.lanes();
    if (lanes === null)
      return scope.lanesUnknown() ? UNKNOWN_LANE_REF : NO_LANE_REF;
    return lanes.match(canonical);
  } catch {
    return UNKNOWN_LANE_REF;
  }
}
function laneFoldOf(configPath) {
  if (referenceFolds === null)
    return wholeLaneStoreFold(configPath);
  let fold = referenceFolds.get(configPath);
  if (fold === undefined) {
    fold = wholeLaneStoreFold(configPath);
    referenceFolds.set(configPath, fold);
  }
  return fold;
}
function laneIdIndex(fold) {
  const known = idIndexes.get(fold);
  if (known !== undefined)
    return known;
  const ranked = new Map;
  for (const [key, value] of fold.entries) {
    const rel = brainRelOfEntry(value.lane, value.entry);
    const name = rel.slice(rel.lastIndexOf("/") + 1);
    const ext = ID_EXTENSIONS.find((e) => name.endsWith(e) && name.length > e.length);
    if (ext === undefined)
      continue;
    const id = name.slice(0, -ext.length);
    const rank = [fold.privateKeys.has(key) ? 0 : 1, LANE_RANK[value.lane] ?? 3];
    const held = ranked.get(id);
    const canonical = `${BRAIN_ROOT_REL}/${rel}`;
    const better = held === undefined || rank[0] < held.rank[0] || rank[0] === held.rank[0] && (rank[1] < held.rank[1] || rank[1] === held.rank[1] && canonical < held.rel);
    if (better)
      ranked.set(id, { rel: canonical, rank });
  }
  const index = new Map([...ranked].map(([id, held]) => [id, held.rel]));
  idIndexes.set(fold, index);
  return index;
}
function storeLanesAsked(vault, configPath) {
  if (!storeOnlyMode({ vault, ...configPath !== undefined ? { configPath } : {} }).storeOnly) {
    return null;
  }
  const prefix = `${BRAIN_ROOT_REL}/`;
  let degraded;
  const whole = () => {
    if (degraded !== undefined)
      return degraded;
    const fold = laneFoldOf(configPath);
    if (laneFoldIncomplete(fold))
      degraded = fold;
    return fold;
  };
  return {
    holds: (rel) => {
      const place = rel.startsWith(prefix) ? lanePlaceOf(rel.slice(prefix.length)) : null;
      if (place === null)
        return false;
      return whole().entries.has(laneEntryKey(place.lane, place.entry));
    },
    byId: (id) => {
      const match = matchOf(whole(), id);
      return match.kind === "entry" ? match.rel : null;
    },
    match: (bare) => matchOf(whole(), bare)
  };
}
function matchOf(fold, bare) {
  let known = matches.get(fold);
  if (known === undefined) {
    known = new Map;
    matches.set(fold, known);
  }
  let match = known.get(bare);
  if (match === undefined) {
    match = matchInFold(fold, bare);
    if (known.size >= MATCH_MEMO_MAX)
      known.clear();
    known.set(bare, match);
  }
  return match;
}
function laneIdPath(lanes, id) {
  return laneShaped(id) ? lanes.byId(id) : null;
}
function artifactRefScope(vault, fromStore, configPath) {
  let store = fromStore;
  let dirs;
  let entities;
  let lanes;
  const asked = () => {
    try {
      return { value: storeLanesAsked(vault, configPath), unknown: false };
    } catch {
      return { value: null, unknown: true };
    }
  };
  return {
    fromStore: () => store ??= memoryFromStore(vault, configPath),
    dirs: () => dirs ??= brainDirs(vault),
    entities: () => (entities ??= {
      value: memoryEntities({ vault, ...configPath !== undefined ? { configPath } : {} })
    }).value,
    lanes: () => (lanes ??= asked()).value,
    lanesUnknown: () => (lanes ??= asked()).unknown
  };
}
function unbracket(ref) {
  const match = ANCHORED_WIKILINK_RE.exec(ref.trim());
  return stripWikilinkDecoration(match === null ? ref : match[1]);
}
function renamedPages(entities) {
  const known = renamedSignals.get(entities);
  if (known !== undefined)
    return known;
  const pages = new Map;
  for (const [id, signal] of entities.signals) {
    const rel = signalPageOf(id, signal);
    const name = nameOf(rel);
    if (name !== id && pages.get(name)?.private !== true) {
      pages.set(name, { rel, private: signal.private });
    }
  }
  renamedSignals.set(entities, pages);
  return pages;
}
function memoryPageRel(entities, id) {
  if (entities === null)
    return null;
  const signal = entities.signals.get(id);
  const own = signal === undefined ? memoryRelOf(entities, id) : signalPageOf(id, signal);
  const named = renamedPages(entities).get(id);
  if (named === undefined)
    return own;
  const isOwnPrivate = (signal ?? entities.preferences.get(id.replace(/^ret-/u, "pref-")))?.private;
  return own !== null && isOwnPrivate === true && !named.private ? own : named.rel;
}
function artifactPath(vault, id, scope, laneMatch) {
  const dirs = scope.dirs();
  const fromStore = scope.fromStore();
  if (fromStore) {
    const rel = memoryPageRel(scope.entities(), id);
    if (rel !== null)
      return rel;
  }
  const memoryDirs = fromStore ? [] : [dirs.preferences, dirs.retired, dirs.inbox, dirs.processed, dirs.archived, dirs.pending];
  const folders = [
    ...memoryDirs,
    join43(vault, BRAIN_SOURCES_REL),
    dirs.entities,
    join43(vault, BRAIN_DECISIONS_REL)
  ];
  for (const dir of scope.mayHold?.(folders, id) === false ? [] : folders) {
    const abs = join43(dir, `${id}${MARKDOWN_EXT}`);
    if (existsSync11(abs))
      return vaultRelative(abs, vault);
  }
  if (laneMatch !== undefined)
    return laneMatch.kind === "entry" ? laneMatch.rel : null;
  const lanes = scope.lanes();
  return lanes === null ? null : laneIdPath(lanes, id);
}
function pageCandidate(vault, bare, scope) {
  if (!bare.startsWith(BRAIN_PREFIX) && scope.mayLead?.(bare) === false)
    return null;
  if (isVaultFile(vault, bare))
    return bare;
  if (bare.startsWith(`${BRAIN_ROOT_REL}/`) && scope.lanes()?.holds(bare) === true)
    return bare;
  const twin = bare + MARKDOWN_EXT;
  if (isVaultFile(vault, twin))
    return twin;
  if (!bare.startsWith(`${BRAIN_ROOT_REL}/`))
    return null;
  return scope.lanes()?.holds(twin) === true ? twin : null;
}
function isVaultFile(vault, rel) {
  const path = join43(vault, rel);
  if (!pathIsInside(path, vault))
    return false;
  try {
    return statSync30(path).isFile();
  } catch (error) {
    return !NO_FILE.has(error.code);
  }
}
function resolveArtifactRef(vault, ref, scope = artifactRefScope(vault), laneMatch) {
  const spelled = posixRel(unbracket(ref));
  if (spelled.length === 0)
    return null;
  const bare = canonicalLaneSpelling(isAbsolute15(spelled) ? vaultRelative(spelled, vault) : spelled);
  if (bare.length === 0)
    return null;
  if (bare.endsWith(MARKDOWN_EXT))
    return bare;
  if (bare.includes("/"))
    return pageCandidate(vault, bare, scope);
  return artifactPath(vault, bare, scope, laneMatch);
}
function unescapedLink(text) {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
}
function calledPaths(called) {
  const given = called.trim();
  const opened = openedFile(given);
  const file = opened === undefined ? given : unescapedLink(opened).split("#", 1)[0];
  const whole = file.replace(FILE_SCHEME_RE, "").replaceAll("\\", "/").replace(ROW_BAR_RE, "");
  const placed = whole.replace(LINK_LINES_RE, "");
  const spelled = [
    whole,
    placed,
    placed.replace(LINK_LINES_RE, ""),
    whole.replace(LINK_BLOCK_RE, "")
  ];
  return [...new Set(spelled.map((path) => path.trim().replace(NOTE_EXT_RE, "")))];
}
function notesAt(pages, path) {
  const name = nameAt(path);
  if (name === "" || ADDRESS_RE.test(name))
    return [];
  if (isBrainArtifactId(name) && pages.hasPage(name))
    return [];
  const places = [...isAbsolute15(path) ? [path] : [], ...name.includes("/") ? [name] : []];
  const at = places.flatMap((place) => [`${place}${PAGE_EXT2}`, place]).find(pages.hasPath);
  return at === undefined ? pages.notes(name) : [pages.relOf(at)];
}
function destinationOf(rest) {
  let open = 0;
  for (const { 0: mark, index } of rest.matchAll(/[()]/gu)) {
    if (mark === "(")
      open += 1;
    else if (open === 0)
      return rest.slice(0, index);
    else
      open -= 1;
  }
  return rest;
}
function markdownTargets(rest) {
  const whole = /^\s*<([^>]*)>/u.exec(rest)?.[1] ?? destinationOf(rest).trim();
  const readings = [/\s["'(].*$/su, LAST_TITLE_RE, /\?.*$/su].map((end) => whole.replace(end, ""));
  return [whole, ...readings].map((target) => {
    const plain = target.split("#", 1)[0];
    return openedFile(plain) === undefined ? unescapedLink(plain) : plain;
  });
}
function linkTargets(ref) {
  const link = ref.trim().replace(/^!/u, "");
  const body = ANCHORED_WIKILINK_RE.exec(link)?.[1];
  const target = body === undefined ? [] : [stripWikilinkDecoration(body)];
  if (!link.startsWith("[") || !link.endsWith(")"))
    return target;
  return [...target, ...link.split("](").slice(1).flatMap(markdownTargets)];
}
var NO_LANE_REF, UNKNOWN_LANE_REF, LANE_FOLDER_MAX = 64, referenceFolds = null, ID_EXTENSIONS, LANE_RANK, idIndexes, matches, MATCH_MEMO_MAX = 4096, BRAIN_PREFIX, MARKDOWN_EXT = ".md", signalPageOf = (id, { state, record }) => signalRecordRel(id, state, record.body["path"]), renamedSignals, NO_FILE, PAGE_EXT2 = ".md", MEMORY_FOLDERS, nameOf = (rel) => posix16.basename(rel, PAGE_EXT2), NONE, ADDRESS_RE, NOTE_EXT_RE, ROW_BAR_RE, LINK_LINES_RE, LINK_BLOCK_RE, FILE_SCHEME_RE, LOCAL_ADDRESS_RE, openedFile = (address) => LOCAL_ADDRESS_RE.test(address) ? (/[?&](?:file|(?:file)?path)=([^&#]*)/iu.exec(address) ?? /^obsidian:\/\/vault\/[^/]+\/(.*)$/isu.exec(address))?.[1] : undefined, LINK_START_RE, nameAt = (path) => path.replace(LINK_START_RE, ""), RULE_FOLDER_RE, recordNames = (called) => calledPaths(called).map((path) => nameAt(path).replace(RULE_FOLDER_RE, "")), notesCalled = (pages, called) => calledPaths(called).flatMap((path) => notesAt(pages, path)), LAST_TITLE_RE, UNLISTED_PAGE, UNLISTED_SIGNALS;
var init_artifact_ref_resolve = __esm(() => {
  init_path_safety();
  init_text();
  init_lane_fold_cache();
  init_lane_paths();
  init_lane_records();
  init_memory_ids();
  init_store_only();
  init_fs();
  init_vault();
  init_path_constants();
  init_paths2();
  init_wikilink();
  NO_LANE_REF = Object.freeze({ kind: "none" });
  UNKNOWN_LANE_REF = Object.freeze({ kind: "unknown" });
  ID_EXTENSIONS = [".md", ".json"];
  LANE_RANK = { sources: 0, decisions: 1, entities: 2 };
  idIndexes = new WeakMap;
  matches = new WeakMap;
  BRAIN_PREFIX = `${BRAIN_ROOT_REL}/`;
  renamedSignals = new WeakMap;
  NO_FILE = new Set([
    "ENOENT",
    "ENOTDIR",
    "ENAMETOOLONG",
    "EINVAL",
    "ERR_INVALID_ARG_VALUE"
  ]);
  MEMORY_FOLDERS = Object.freeze([
    BRAIN_PREFERENCES_REL,
    BRAIN_RETIRED_REL,
    BRAIN_INBOX_REL,
    BRAIN_PROCESSED_REL,
    BRAIN_ARCHIVED_SIGNALS_REL,
    BRAIN_PENDING_REL
  ]);
  NONE = Object.freeze([]);
  ADDRESS_RE = /^(?:[a-z][a-z0-9+.-]+:\/\/|mailto:)/iu;
  NOTE_EXT_RE = /\.md$/iu;
  ROW_BAR_RE = /\/$/u;
  LINK_LINES_RE = /:L?\d+(?:-L?\d+)?$/u;
  LINK_BLOCK_RE = /\^[^^/]*$/u;
  FILE_SCHEME_RE = /^file:(?:\/\/(?:localhost)?)?(?=\/)(?:\/(?=[a-z]:))?/iu;
  LOCAL_ADDRESS_RE = /^(?:file|obsidian):/iu;
  LINK_START_RE = /^(?:\.{0,2}\/)+/u;
  RULE_FOLDER_RE = /^(?:(?:.*\/)?Brain\/)?(?:preferences|retired)\/(?=[^/]+$)/u;
  LAST_TITLE_RE = /\s(?:"[^"]*"|'[^']*'|\([^()]*\))\s*$/u;
  UNLISTED_PAGE = `*${PAGE_EXT2}`;
  UNLISTED_SIGNALS = new Set(MEMORY_FOLDERS.filter((folder) => folder !== BRAIN_PREFERENCES_REL && folder !== BRAIN_RETIRED_REL).map((folder) => posix16.join(folder, UNLISTED_PAGE)));
});

// src/core/store/private-region.ts
function textCarriesPrivateRegion(text) {
  return text.includes(PRIVATE_REGION_PLACEHOLDER) || privateRegionTexts(text).length > 0;
}
function valueCarriesPrivateRegion(value) {
  const strings = rowStrings(value, new Set);
  return strings === null || strings.texts.some(textCarriesPrivateRegion);
}
function rowStrings(row, opaque) {
  const references = [];
  const texts = [];
  const stack = [[row, 0, false]];
  while (stack.length > 0) {
    const [value, depth, isOpaque] = stack.pop();
    if (typeof value === "string") {
      texts.push(value);
      if (!isOpaque)
        references.push(value);
      continue;
    }
    if (value === null || typeof value !== "object")
      continue;
    if (depth >= ROW_WALK_MAX_DEPTH)
      return null;
    if (Array.isArray(value)) {
      for (const child of value)
        stack.push([child, depth + 1, isOpaque]);
      continue;
    }
    for (const [field, child] of Object.entries(value)) {
      stack.push([child, depth + 1, isOpaque || opaque.has(field)]);
    }
  }
  return { texts, references };
}
var ROW_WALK_MAX_DEPTH = 32;
var init_private_region = __esm(() => {
  init_redactor();
});

// src/core/store/reference-privacy.ts
import { existsSync as existsSync12, statSync as statSync31 } from "node:fs";
import { isAbsolute as isAbsolute16, resolve as resolve28 } from "node:path";
function namesAPage(ref) {
  const trimmed = ref.trim();
  return ANCHORED_WIKILINK_RE.test(trimmed) || trimmed.endsWith(PAGE_EXTENSION) || linkTargets(trimmed).some(isPagePath);
}
function preferenceIdIsPrivate(vault, id, fromStore, scope, configPath) {
  if (fromStore || vault === null)
    return storePreferenceIdIsPrivate(id, configPath);
  let paths;
  try {
    const slug = stripBrainIdPrefix(id);
    const pages = scope === undefined ? [preferencePath(vault, slug), retiredPath(vault, slug)] : [
      preferencePathUnder(scope.dirs(), vault, slug),
      retiredPathUnder(scope.dirs(), vault, slug)
    ];
    paths = pages.filter((p) => existsSync12(p));
  } catch {
    return true;
  }
  return paths.length === 0 || paths.some((p) => isPrivatePageFile(p, vault));
}
function preferenceIdOfPath(ref) {
  const trimmed = ref.trim();
  const anchored = ANCHORED_WIKILINK_RE.exec(trimmed);
  const target = stripWikilinkDecoration(anchored !== null ? anchored[1] : trimmed).replaceAll("\\", "/").replace(/\.md$/, "");
  const slash = target.lastIndexOf("/");
  if (slash === -1 || !PREFERENCE_DIRS.has(target.slice(0, slash)))
    return;
  return extractId(target.slice(slash + 1));
}
function logRefsNamePrivatePage(vault, refs, guessed, configPath) {
  if (judgingOff)
    return false;
  if (batch === null) {
    return refsNamePrivatePage(vault, refs, guessed, vault === null || judgesFromStore(vault, configPath), undefined, configPath);
  }
  const fromStore = batchFromStore(batch, vault, configPath);
  return refsNamePrivatePage(vault, refs, guessed, fromStore, batchScope(batch, vault, fromStore, configPath), configPath, batchNotes(batch, vault));
}
function privacyContextKey(vault, configPath) {
  return JSON.stringify([vault, configPath]);
}
function batchFromStore(b, vault, configPath) {
  const key = privacyContextKey(vault, configPath);
  let fromStore = b.fromStore.get(key);
  if (fromStore === undefined) {
    fromStore = vault === null || judgesFromStore(vault, configPath);
    b.fromStore.set(key, fromStore);
  }
  return fromStore;
}
function batchNotes(b, vault) {
  if (vault === null)
    return;
  let notes = b.notes.get(vault);
  if (notes === undefined) {
    notes = vaultNoteNames(vault);
    b.notes.set(vault, notes);
  }
  return notes;
}
function batchScope(b, vault, fromStore, configPath) {
  if (vault === null)
    return;
  const key = privacyContextKey(vault, configPath);
  let scope = b.scopes.get(key);
  if (scope === undefined) {
    scope = artifactRefScope(vault, fromStore, configPath);
    b.scopes.set(key, scope);
  }
  return scope;
}
function notesOf(vault, notes, target) {
  const lookup = {
    hasPage: () => true,
    hasPath: (path) => isVaultFile(vault, isAbsolute16(path) ? vaultRelative(path, vault) : path),
    notes: CODE_FILE_RE.test(target) ? notes.filed : notes.named,
    relOf: (path) => path
  };
  return notesCalled(lookup, target);
}
function recordLink(ref) {
  if (!/^!?\[(?!\[)/u.test(ref.trim()))
    return ref;
  const id = linkTargets(ref).flatMap(recordNames).find(isBrainArtifactId);
  return id === undefined ? ref : `[[${id}]]`;
}
function refsNamePrivatePage(vault, refs, guessed, fromStore, scope, configPath, notes = vault === null ? undefined : vaultNoteNames(vault)) {
  let guessSpared = guessed === undefined;
  for (const given of refs) {
    if (given === undefined || given === "")
      continue;
    const ref = recordLink(given);
    const isGuess = !guessSpared && given === guessed;
    if (isGuess)
      guessSpared = true;
    const id = extractId(ref) ?? (fromStore ? preferenceIdOfPath(ref) : undefined);
    if (id !== undefined && !isGuess && preferenceIdIsPrivate(vault, id, fromStore, scope, configPath)) {
      return true;
    }
    if (fromStore) {
      const signal = signalIdOf(ref);
      if (signal !== undefined) {
        if (storeSignalIdIsPrivate(signal, configPath))
          return true;
        continue;
      }
      if (id !== undefined) {
        if (isGuess && storePreferenceIdIsKnownPrivate(id, configPath))
          return true;
        continue;
      }
    }
    const root = vault ?? noVaultRoot();
    const refScope = scope ?? artifactRefScope(root, fromStore, configPath);
    const lane = laneRefMatch(root, ref, refScope);
    if (lane.kind === "unknown")
      return true;
    if (lane.kind === "entry") {
      if (lane.private || isPrivateFrontmatter(lane.meta))
        return true;
      continue;
    }
    if (vault === null) {
      if (namesAPage(ref))
        return true;
      continue;
    }
    const rel = resolveArtifactRef(vault, ref, refScope);
    const named = notes && linkTargets(ref).flatMap((target) => notesOf(vault, notes, target));
    if (named?.some((path) => isPrivatePageFile(resolve28(vault, path), vault)))
      return true;
    if (rel === null)
      continue;
    const abs = resolve28(vault, rel);
    if (!pathIsInside(abs, vault) || existsSync12(abs) && isPrivatePageFile(abs, vault))
      return true;
  }
  return false;
}
var PAGE_EXTENSION = ".md", isPagePath = (target) => /\.md$/iu.test(target) && !ADDRESS_RE.test(target), PREFERENCE_DIRS, batch = null, judgingOff = false, CODE_FILE_RE;
var init_reference_privacy = __esm(() => {
  init_artifact_ref_resolve();
  init_paths();
  init_path_constants();
  init_paths2();
  init_wikilink();
  init_path_safety();
  init_platform_dirs2();
  init_vault();
  init_wikilink();
  init_dual_write_records();
  init_private_page();
  init_private_region();
  init_store_privacy();
  PREFERENCE_DIRS = new Set([BRAIN_PREFERENCES_REL, BRAIN_RETIRED_REL]);
  CODE_FILE_RE = /[\\/][^\\/]*\.(?:[cm]?[jt]sx?|py|rs|go|java|kt|swift|[ch](?:c|pp)?|cs|rb|php|sh|ps1|sql|jsonc?|ya?ml|toml|lock|s?css|html?|vue|svelte|lua|txt|csv|xml)(?::L?\d+(?:-L?\d+)?)?$/iu;
});

// src/core/vault-adapter/vault-binding.ts
import {
  copyFileSync as copyFileSync2,
  existsSync as existsSync13,
  mkdirSync as mkdirSync11,
  readdirSync as readdirSync11,
  readFileSync as readFileSync30,
  realpathSync as realpathSync10,
  renameSync as renameSync3,
  statSync as statSync32
} from "node:fs";
import { basename as basename19, dirname as dirname28, join as join44, resolve as resolve29 } from "node:path";
function bindingRemedy(vault, named = vault) {
  const imports = holdsLegacyBrain(vault);
  const verb = imports ? "brain migrate-store" : "init";
  return { command: vaultCommand(verb, named, process.platform), imports };
}
function vaultBindingPath(dirs = processDirsEnv()) {
  return join44(storesStateDir(dirs), VAULT_BINDING_FILE);
}
function realPathOf3(vault) {
  try {
    return realpathSync10(vault);
  } catch {
    return resolve29(vault);
  }
}
function identityOf(vault) {
  const path = realPathOf3(vault);
  try {
    const stat = statSync32(path, { bigint: true });
    if (stat.ino === 0n)
      return { path, dev: null, ino: null };
    return { path, dev: stat.dev.toString(), ino: stat.ino.toString() };
  } catch {
    return { path, dev: null, ino: null };
  }
}
function samePath2(a, b) {
  return process.platform === "win32" ? a.toLowerCase() === b.toLowerCase() : a === b;
}
function isStandIn(vault) {
  return samePath2(resolve29(vault), noVaultRootFrom(processDirsEnv()));
}
function isBoundFolder(bound, now) {
  const atBoundPath = samePath2(bound.vault, now.path);
  if (bound.ino === null || now.ino === null)
    return atBoundPath;
  if (bound.ino !== now.ino)
    return false;
  if (atBoundPath || bound.dev === now.dev)
    return true;
  const there = identityOf(bound.vault);
  return there.ino === now.ino && there.dev === now.dev;
}
function nullableString(x) {
  return x === null || typeof x === "string";
}
function isBinding(value) {
  if (typeof value !== "object" || value === null)
    return false;
  const v = value;
  return typeof v["root"] === "string" && typeof v["store_id"] === "string" && typeof v["device"] === "string" && typeof v["vault"] === "string" && nullableString(v["dev"]) && nullableString(v["ino"]) && typeof v["bound_at"] === "string";
}
function readVaultBindings(path = vaultBindingPath()) {
  return readBindingEntries(path).filter(isBinding);
}
function readBindingEntries(path) {
  let text = null;
  for (let attempt = 0;attempt < READ_ATTEMPTS2 && text === null; attempt++) {
    if (attempt > 0)
      sleepSync(READ_RETRY_MS2);
    try {
      text = readFileSync30(path, "utf8");
    } catch (err) {
      if (err.code === "ENOENT")
        return [];
    }
  }
  if (text === null)
    throw new VaultBindingsUnreadableError(path, "io");
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new VaultBindingsUnreadableError(path);
  }
  const bindings = parsed?.bindings;
  if (!Array.isArray(bindings))
    throw new VaultBindingsUnreadableError(path);
  return bindings;
}
function sameStore(binding, root, storeId) {
  if (storeId !== null)
    return binding.store_id === storeId;
  return samePath2(realPathOf3(binding.root), realPathOf3(root));
}
function storeIdAt(root, dirs) {
  try {
    return inspectStore2(root, dirs)?.storeId ?? null;
  } catch {
    return null;
  }
}
function writeDeviceNumber(path, binding, now, budgetMs) {
  withLocalLock(path, () => {
    let changed = false;
    const bindings = readBindingEntries(path).map((entry) => {
      const isIt = isBinding(entry) && entry.store_id === binding.store_id && entry.vault === binding.vault && entry.ino === now.ino && entry.dev !== now.dev;
      changed ||= isIt;
      return isIt ? { ...entry, dev: now.dev } : entry;
    });
    if (changed)
      atomicWriteFileSync(path, `${JSON.stringify({ bindings }, null, 2)}
`);
  }, budgetMs);
}
function keepDeviceNumber(vault, binding, options = {}) {
  const now = identityOf(vault);
  if (binding.ino === null || now.dev === null || now.dev === binding.dev)
    return;
  const path = vaultBindingPath(options.dirs);
  if (!samePath2(binding.vault, now.path) || identityOf(dirname28(path)).dev !== now.dev)
    return;
  try {
    writeDeviceNumber(path, binding, now, 0);
  } catch {}
}
function vaultBindingStatus(vault, options = {}) {
  if (isStandIn(vault))
    return { state: "unbound" };
  let root;
  try {
    root = resolveConfiguredStoreRoot(options.configPath, undefined, options.dirs).root;
  } catch {
    return { state: "unbound" };
  }
  const storeId = storeIdAt(root, options.dirs);
  let bindings;
  try {
    bindings = readVaultBindings(vaultBindingPath(options.dirs));
  } catch (err) {
    if (err instanceof VaultBindingsUnreadableError)
      return { state: "unreadable", path: err.path };
    throw err;
  }
  const binding = bindings.find((b) => sameStore(b, root, storeId));
  if (binding === undefined)
    return { state: "unbound" };
  const current = identityOf(vault);
  if (isBoundFolder(binding, current))
    return { state: "match", binding };
  const atBoundPath = samePath2(binding.vault, current.path);
  return {
    state: "mismatch",
    binding,
    detail: atBoundPath ? `the vault directory at ${current.path} was replaced since it was bound to the brain store` : `the vault ${current.path} is not the vault ${binding.vault} bound to the brain store`,
    reason: atBoundPath ? "the vault directory was replaced since it was bound to the brain store" : OTHER_VAULT_REASON
  };
}
var VAULT_BINDING_FILE = "vault-binding.json", VAULT_BINDING_MISMATCH_CODE = "vault_binding_mismatch", OTHER_VAULT_REASON = "the vault is not the vault bound to the brain store", VaultBindingMismatchError, VaultBindingsUnreadableError, READ_ATTEMPTS2 = 3, READ_RETRY_MS2 = 25;
var init_vault_binding = __esm(() => {
  init_config();
  init_fs_atomic();
  init_paths();
  init_platform_dirs2();
  init_text();
  init_vault_identity();
  init_local_lock();
  init_store_open();
  init_store_paths();
  VaultBindingMismatchError = class VaultBindingMismatchError extends Error {
    vault;
    detail;
    code = VAULT_BINDING_MISMATCH_CODE;
    command;
    constructor(vault, detail, reason = OTHER_VAULT_REASON) {
      const { command } = bindingRemedy(vault);
      super(`refusing to write: ${reason}. If this is the vault you mean to use, run ${command} ` + "to bind it.");
      this.vault = vault;
      this.detail = detail;
      this.command = command;
      this.name = "VaultBindingMismatchError";
    }
  };
  VaultBindingsUnreadableError = class VaultBindingsUnreadableError extends Error {
    path;
    failure;
    code = VAULT_BINDING_MISMATCH_CODE;
    constructor(path, failure = "damaged") {
      super(failure === "io" ? "refusing to write: this machine's vault binding file cannot be read right now, so " + "the vault cannot be checked against the one bound to the brain store. Check the " + "file's permissions, or try again once no other program holds it." : "refusing to write: this machine's vault binding file cannot be read, so the vault " + "cannot be checked against the one bound to the brain store. Run `o2b init --vault " + "<path>` to bind the vault again (the unreadable file is kept beside the new one).");
      this.path = path;
      this.failure = failure;
      this.name = "VaultBindingsUnreadableError";
    }
  };
});

// src/core/store/vault-of-store.ts
function foreignVaultProblem(vault, configPath) {
  if (vault === undefined || vault === null || vault.trim() === "")
    return null;
  const options = configPath !== undefined ? { configPath } : {};
  const status = vaultBindingStatus(vault, options);
  if (status.state === "match")
    keepDeviceNumber(vault, status.binding, options);
  if (status.state !== "mismatch")
    return null;
  const cause = new VaultBindingMismatchError(vault, status.detail, status.reason);
  return {
    message: `${status.reason}, so nothing was written to the store (the write was made for ${vault}). ` + `If this is the vault you mean to use, run ${cause.command} to bind it. ` + "To keep a second vault, give it its own configuration (--config <file>, or " + "OPEN_SECOND_BRAIN_CONFIG) or its own store (OPEN_SECOND_BRAIN_STORE_ROOT)",
    cause
  };
}
var init_vault_of_store = __esm(() => {
  init_platform_dirs2();
  init_vault_binding();
});

// src/core/origin-channel.ts
var ORIGIN_CHANNEL, ORIGIN_CHANNELS, CONTENT_CLASS, CONTENT_CLASSES;
var init_origin_channel = __esm(() => {
  ORIGIN_CHANNEL = Object.freeze({
    mcpTool: "mcp-tool",
    cli: "cli",
    import: "import"
  });
  ORIGIN_CHANNELS = Object.freeze(Object.values(ORIGIN_CHANNEL));
  CONTENT_CLASS = Object.freeze({
    promptDerived: "prompt-derived"
  });
  CONTENT_CLASSES = Object.freeze(Object.values(CONTENT_CLASS));
});

// src/core/store/operation-scope.ts
import { AsyncLocalStorage as AsyncLocalStorage6 } from "node:async_hooks";
function activeOperationPrivate() {
  return storage3.getStore()?.() ?? false;
}
var storage3;
var init_operation_scope = __esm(() => {
  storage3 = new AsyncLocalStorage6;
});

// src/core/store/dual-write.ts
import { readFileSync as readFileSync31, realpathSync as realpathSync11 } from "node:fs";
function isSameStore(handle, identity) {
  if (handle.storeId !== identity.storeId)
    return false;
  if (handle.root === identity.root)
    return true;
  try {
    return realpathSync11(handle.root) === realpathSync11(identity.root);
  } catch {
    return false;
  }
}
function isDualWriteEnabled(configPath) {
  try {
    return resolveStoreDualWrite(configPath);
  } catch {
    return false;
  }
}
function readDualWriteStatus(path = dualWriteStatusPath()) {
  try {
    const parsed = JSON.parse(readFileSync31(path, "utf8"));
    return {
      failures: typeof parsed.failures === "number" ? parsed.failures : 0,
      skipped_no_device: typeof parsed.skipped_no_device === "number" ? parsed.skipped_no_device : 0,
      skipped_no_store: typeof parsed.skipped_no_store === "number" ? parsed.skipped_no_store : 0,
      last_error: typeof parsed.last_error === "string" ? parsed.last_error : null,
      last_failure_at: typeof parsed.last_failure_at === "string" ? parsed.last_failure_at : null,
      last_skip_at: typeof parsed.last_skip_at === "string" ? parsed.last_skip_at : null,
      shared_failures: typeof parsed.shared_failures === "number" ? parsed.shared_failures : 0,
      shared_last_error: typeof parsed.shared_last_error === "string" ? parsed.shared_last_error : null,
      shared_last_failure_at: typeof parsed.shared_last_failure_at === "string" ? parsed.shared_last_failure_at : null
    };
  } catch {
    return EMPTY_STATUS;
  }
}
function bumpStatus(update) {
  try {
    const path = dualWriteStatusPath();
    withLocalLock(path, () => {
      const next = update(readDualWriteStatus(path));
      atomicWriteFileSync(path, `${JSON.stringify(next, null, 2)}
`);
    });
  } catch {}
}
function warnOnce(kind, message) {
  if (warned.has(kind))
    return;
  warned.add(kind);
  try {
    process.stderr.write(`Open Second Brain: ${message}
`);
  } catch {}
}
function recordFailure(err) {
  const message = err instanceof Error ? err.message : String(err);
  warnOnce("failure", `a brain store dual write failed (${message}); the legacy write is intact. ` + "Later failures in this process are counted, not printed; `o2b brain doctor` reports them.");
  const at = new Date().toISOString();
  const shared = failedOnlyInShared(err);
  bumpStatus((s) => ({
    ...s,
    failures: s.failures + 1,
    last_error: message.slice(0, 500),
    last_failure_at: at,
    ...shared ? {
      shared_failures: s.shared_failures + 1,
      shared_last_error: message.slice(0, 500),
      shared_last_failure_at: at
    } : {}
  }));
}
function recordNoDevice() {
  warnOnce("device", "brain store dual writes are on but this machine has no device id (O2B_DEVICE_ID is empty " + "or device_id is unset); the dual writes are skipped and the legacy writes are intact.");
  const at = new Date().toISOString();
  bumpStatus((s) => ({ ...s, skipped_no_device: s.skipped_no_device + 1, last_skip_at: at }));
}
function recordNoStore(root) {
  warnOnce("store", `brain store dual writes are on but there is no store at ${root}; the dual writes are ` + "skipped and the legacy writes are intact. Run `o2b store init` to create the store.");
  const at = new Date().toISOString();
  bumpStatus((s) => ({ ...s, skipped_no_store: s.skipped_no_store + 1, last_skip_at: at }));
}
function storeFor(device, context) {
  const given = context.store;
  if (given !== undefined) {
    const vault = context.vault?.trim();
    if (vault !== undefined && vault !== "" && storeRootForbiddenInVault(given.root, vault, process.platform)) {
      throw new StoreRootInsideVaultError(given.root, vault, "config");
    }
    return given;
  }
  const { root, origin } = resolveConfiguredStoreRoot(context.configPath);
  const vault = context.vault?.trim();
  if (vault !== undefined && vault !== "" && storeRootForbiddenInVault(root, vault, process.platform)) {
    throw new StoreRootInsideVaultError(root, vault, origin);
  }
  const key = `${root}\x00${device}`;
  const cached = handles.get(key);
  if (cached !== undefined && STORE_PARTITIONS.every((p) => {
    const id = readStoreId2(partitionDir(root, p));
    return cached.partitions.has(p) ? id === cached.storeId : id === null;
  })) {
    return cached;
  }
  const handle = openStore2({ root, device });
  handles.set(key, handle);
  return handle;
}
function vaultIdOf(context, store) {
  const vault = context.vault?.trim();
  if (vault === undefined || vault === "")
    return null;
  return readVaultIdentity(vault)?.vault_id ?? recordedVaultId(store, vault);
}
function defaultAgent() {
  try {
    return resolveAgentName();
  } catch {
    return "agent";
  }
}
function builtRecords(build) {
  const built = build();
  if (built === null)
    return [];
  return Array.isArray(built) ? built : [built];
}
function appendStoreRecords(store, records, context) {
  const vaultId = vaultIdOf(context, store);
  const scoped = activeOperationPrivate();
  const joined = records.filter((record) => record.located === undefined);
  const isPrivate = scoped || joined.some((record) => record.private === true || valueCarriesPrivateRegion(record.body) || record.privateWhenHeld === true && store.partitions.has("private"));
  const partition = isPrivate ? "private" : "shared";
  const placed = [];
  for (const record of records) {
    const at = record.located;
    if (at === undefined) {
      placed.push([record, partition]);
      continue;
    }
    const raised = at.content && (scoped || valueCarriesPrivateRegion(record.body)) ? "private" : at.partition;
    if (at.onlyIfApart === true && (joined.length === 0 || raised === partition))
      continue;
    placed.push([record, raised]);
  }
  try {
    if (context.sharedOnly === true && placed.some(([, at]) => at !== "shared")) {
      throw new SharedOnlyWriteError;
    }
    for (const [, at] of placed) {
      if (!store.partitions.has(at))
        throw new PartitionUnavailableError(at, store.root);
    }
    return appendRecords2(store, placed.map(([record, at]) => ({
      partition: at,
      stream: record.stream,
      ...record.ledger !== undefined ? { ledger: record.ledger } : {},
      kind: record.kind,
      agent: record.agent !== undefined && record.agent.trim() !== "" ? record.agent : defaultAgent(),
      scope: record.scope ?? null,
      topic: record.topic ?? null,
      body: { ...record.body, [VAULT_ID_FIELD]: vaultId }
    })));
  } catch (err) {
    if (typeof err === "object" && err !== null) {
      failedPlacement.set(err, new Set(placed.map(([, at]) => at)));
    }
    throw err;
  }
}
function failedOnlyInShared(err) {
  for (const e of [err, err?.cause]) {
    if (typeof e !== "object" || e === null)
      continue;
    const placed = failedPlacement.get(e);
    if (placed !== undefined)
      return placed.size > 0 && [...placed].every((p) => p === "shared");
  }
  return false;
}
function dualWrite(build, context = {}) {
  if (!isDualWriteEnabled(context.configPath))
    return;
  try {
    const device = resolveAppendShardId();
    if (device === "") {
      recordNoDevice();
      return;
    }
    const records = builtRecords(build);
    if (records.length === 0)
      return;
    let store;
    try {
      store = storeFor(device, context);
    } catch (err) {
      if (!(err instanceof NoStoreError))
        throw err;
      recordNoStore(err.root);
      return;
    }
    if (context.store === undefined) {
      const foreign = foreignVaultProblem(context.vault, context.configPath);
      if (foreign !== null)
        throw new Error(foreign.message);
    }
    appendStoreRecords(store, records, context);
  } catch (err) {
    recordFailure(err);
  }
}
var SharedOnlyWriteError, EMPTY_STATUS, warned, handles, failedPlacement;
var init_dual_write = __esm(() => {
  init_vault_of_store();
  init_fs_atomic();
  init_config();
  init_origin_channel();
  init_ledger_shards();
  init_vault_identity();
  init_appender();
  init_store_engine();
  init_store_engine();
  init_constants();
  init_local_lock();
  init_operation_scope();
  init_private_region();
  init_store_engine();
  init_store_open();
  init_switch_facts();
  init_store_inspect();
  init_store_paths();
  init_store_engine();
  SharedOnlyWriteError = class SharedOnlyWriteError extends Error {
    constructor() {
      super("these records are read from the shared partition only, and a private operation or a " + "<private> region would send them to the private one, so nothing was written");
      this.name = "SharedOnlyWriteError";
    }
  };
  EMPTY_STATUS = Object.freeze({
    failures: 0,
    skipped_no_device: 0,
    skipped_no_store: 0,
    last_error: null,
    last_failure_at: null,
    last_skip_at: null,
    shared_failures: 0,
    shared_last_error: null,
    shared_last_failure_at: null
  });
  warned = new Set;
  handles = new Map;
  failedPlacement = new WeakMap;
});

// src/core/store/store-identity.ts
import { readFileSync as readFileSync32 } from "node:fs";
import { join as join45 } from "node:path";
function storeIdentityPath(dirs = processDirsEnv()) {
  return join45(storesStateDir(dirs), STORE_IDENTITY_FILE2);
}
function isBinding2(value) {
  if (typeof value !== "object" || value === null)
    return false;
  const v = value;
  return typeof v["root"] === "string" && typeof v["store_id"] === "string" && typeof v["device"] === "string" && typeof v["bound_at"] === "string";
}
function readBindingsStrict(path) {
  let text;
  try {
    text = readFileSync32(path, "utf8");
  } catch (err) {
    return err.code === "ENOENT" ? [] : null;
  }
  try {
    const parsed = JSON.parse(text);
    return Array.isArray(parsed.bindings) ? parsed.bindings.filter(isBinding2) : null;
  } catch {
    return null;
  }
}
function unreadableBindings(root, path) {
  return new StoreIdentityMismatchError(root, `this machine's store binding file ${path} cannot be read, so the store at ${root} ` + "cannot be checked; repair or remove it, or run `o2b init` to bind this machine again");
}
function writeBindingLocked(path, root, storeId, device, repair) {
  const current = readBindingsStrict(path);
  if (current === null && !repair)
    throw unreadableBindings(root, path);
  const others = (current ?? []).filter((b) => b.root !== root);
  const bindings = [
    ...others,
    { root, store_id: storeId, device, bound_at: new Date().toISOString() }
  ];
  atomicWriteFileSync(path, `${JSON.stringify({ bindings }, null, 2)}
`);
}
function verifiedKey(path, root, storeId, device) {
  return `${path}\x00${root}\x00${storeId}\x00${device}`;
}
function assertStoreIdentityForWrite(root, storeId, device, dirs) {
  const pin = pinned.get(root);
  if (pin !== undefined && pin !== storeId) {
    throw new StoreIdentityMismatchError(root, `the store at ${root} is not the one this process opened (store id ${storeId}, ` + `opened ${pin})`);
  }
  const path = storeIdentityPath(dirs);
  const key = verifiedKey(path, root, storeId, device);
  if (verified.has(key))
    return;
  const bindings = readBindingsStrict(path);
  if (bindings === null)
    throw unreadableBindings(root, path);
  let binding = bindings.find((b) => b.root === root);
  if (binding === undefined) {
    try {
      binding = withLocalLock(path, () => {
        const again = readBindingsStrict(path);
        if (again === null)
          throw unreadableBindings(root, path);
        const found = again.find((b) => b.root === root);
        if (found !== undefined)
          return found;
        writeBindingLocked(path, root, storeId, device, false);
        return;
      });
    } catch (err) {
      if (err instanceof StoreIdentityMismatchError)
        throw err;
    }
  }
  if (binding !== undefined) {
    if (binding.store_id !== storeId) {
      throw new StoreIdentityMismatchError(root, `the store at ${root} has store id ${storeId}, and this machine is bound to ` + `${binding.store_id}`);
    }
    if (binding.device !== device) {
      throw new StoreIdentityMismatchError(root, `this machine writes as device ${device}, and its device-local state is bound to ` + `device ${binding.device} (copied from another machine, or the device id changed)`);
    }
  }
  pinned.set(root, storeId);
  verified.add(key);
}
var STORE_IDENTITY_FILE2 = "identity.json", StoreIdentityMismatchError, pinned, verified;
var init_store_identity = __esm(() => {
  init_fs_atomic();
  init_platform_dirs2();
  init_local_lock();
  init_store_paths();
  StoreIdentityMismatchError = class StoreIdentityMismatchError extends Error {
    root;
    constructor(root, detail) {
      super(`refusing to write: ${detail}`);
      this.root = root;
      this.name = "StoreIdentityMismatchError";
    }
  };
  pinned = new Map;
  verified = new Set;
});

// src/core/store/store-write.ts
import { readFileSync as readFileSync33 } from "node:fs";
import { join as join46 } from "node:path";
function tellable(reason, detail) {
  const hidden = reason === "store-error" && PRIVATE_PATH_RE.test(detail) && privateWithheld();
  return hidden ? "" : `: ${detail.replace(/\.+$/, "")}`;
}
function asStoreWriteError(err) {
  if (err instanceof StoreWriteError)
    return err;
  const detail = err instanceof Error ? err.message : String(err);
  return new StoreWriteError(failureOf(err), detail, { cause: err });
}
function failureOf(err) {
  if (err instanceof NoStoreError)
    return "no-store";
  if (err instanceof StoreRootInsideVaultError)
    return "root-inside-vault";
  if (err instanceof PartitionUnavailableError)
    return "partition-unavailable";
  if (err instanceof SharedOnlyWriteError)
    return "shared-only";
  if (err instanceof StoreIdentityMismatchError)
    return "store-identity";
  return "store-error";
}
function writerDevice(configPath) {
  let device;
  try {
    device = resolveDeviceId(configPath);
  } catch (err) {
    throw new StoreWriteError("store-error", `this machine's device id cannot be resolved: ${err instanceof Error ? err.message : String(err)}`, { cause: err });
  }
  if (device === "") {
    throw new StoreWriteError("no-device", "this machine has no device id (O2B_DEVICE_ID is empty)");
  }
  return device;
}
function storeWrite(build, context = {}, dirs) {
  try {
    const device = context.store?.device ?? writerDevice(context.configPath);
    const records = builtRecords(build);
    if (records.length === 0)
      return [];
    const store = storeFor(device, context);
    if (context.readFrom !== undefined && (context.readFrom === null || !isSameStore(store, context.readFrom))) {
      throw new StoreWriteError("store-error", "the configuration now names another brain store than the one this write was decided " + "from, so nothing was written; run it again to decide it from the store named now");
    }
    assertStoreIdentityForWrite(store.root, store.storeId, device, dirs);
    if (context.store === undefined)
      assertVaultOfStore(context.vault, context.configPath);
    return appendStoreRecords(store, records, context);
  } catch (err) {
    throw asStoreWriteError(err);
  }
}
function assertVaultOfStore(vault, configPath) {
  const problem = foreignVaultProblem(vault, configPath);
  if (problem === null)
    return;
  throw new StoreWriteError("store-error", problem.message, { cause: problem.cause });
}
function routeWrite(spec) {
  const context = spec.context ?? {};
  const mode = storeOnlyMode({
    ...context.vault !== undefined ? { vault: context.vault } : {},
    ...context.configPath !== undefined ? { configPath: context.configPath } : {}
  }, spec.storeOnly);
  if (!mode.storeOnly) {
    const value = spec.legacy();
    dualWrite(spec.store, context);
    return { mode: "legacy", value };
  }
  try {
    return { mode: "store", records: storeWrite(spec.store, context) };
  } catch (err) {
    const error = asStoreWriteError(err);
    if (spec.failOpen !== true)
      throw error;
    recordFailOpen(error);
    try {
      spec.onFailure?.(error);
    } catch {}
    return { mode: "store", records: [], failed: error };
  }
}
function storeWriteStatusPath(dirs = processDirsEnv()) {
  return join46(storesStateDir(dirs), STORE_WRITE_STATUS_FILE);
}
function readStoreWriteStatus(path = storeWriteStatusPath()) {
  try {
    const parsed = JSON.parse(readFileSync33(path, "utf8"));
    return {
      failures: typeof parsed.failures === "number" ? parsed.failures : 0,
      last_reason: typeof parsed.last_reason === "string" && Object.hasOwn(REMEDIES, parsed.last_reason) ? parsed.last_reason : null,
      last_error: typeof parsed.last_error === "string" ? parsed.last_error : null,
      last_failure_at: typeof parsed.last_failure_at === "string" ? parsed.last_failure_at : null,
      shared_failures: typeof parsed.shared_failures === "number" ? parsed.shared_failures : 0,
      shared_last_error: typeof parsed.shared_last_error === "string" ? parsed.shared_last_error : null,
      shared_last_failure_at: typeof parsed.shared_last_failure_at === "string" ? parsed.shared_last_failure_at : null
    };
  } catch {
    return EMPTY_STATUS2;
  }
}
function recordFailOpen(error) {
  if (!warned2) {
    warned2 = true;
    try {
      process.stderr.write(`Open Second Brain: ${error.message} Later failures in this process are counted, ` + "not printed; `o2b brain doctor` reports them.\n");
    } catch {}
  }
  const shared = failedOnlyInShared(error);
  try {
    const path = storeWriteStatusPath();
    withLockWaitReserve(() => withLocalLock(path, () => {
      const current = readStoreWriteStatus(path);
      const at = new Date().toISOString();
      const message = error.message.slice(0, 500);
      const next = {
        failures: current.failures + 1,
        last_reason: error.reason,
        last_error: message,
        last_failure_at: at,
        ...shared ? {
          shared_failures: current.shared_failures + 1,
          shared_last_error: message,
          shared_last_failure_at: at
        } : {
          shared_failures: current.shared_failures,
          shared_last_error: current.shared_last_error,
          shared_last_failure_at: current.shared_last_failure_at
        }
      };
      spendingLockWait((leftMs) => atomicWriteFileSync(path, `${JSON.stringify(next, null, 2)}
`, leftMs === undefined ? {} : { retry: { budgetMs: leftMs } }));
    }));
  } catch {}
}
var REMEDIES, PRIVATE_PATH_RE, StoreWriteError, STORE_WRITE_STATUS_FILE = "store-write.json", EMPTY_STATUS2, warned2 = false;
var init_store_write = __esm(() => {
  init_config();
  init_fs_atomic();
  init_lock_wait_allowance();
  init_platform_dirs2();
  init_store_engine();
  init_caller_reach();
  init_dual_write();
  init_local_lock();
  init_store_identity();
  init_store_only();
  init_store_engine();
  init_store_paths();
  init_vault_of_store();
  REMEDIES = Object.freeze({
    "no-store": "Run `o2b store init` on this machine, or let sync deliver the store's partitions.",
    "no-device": "Set `device_id` in the machine config, or O2B_DEVICE_ID, to lowercase letters, digits " + "and hyphens.",
    "root-inside-vault": "Point `store_root` in the machine config (or OPEN_SECOND_BRAIN_STORE_ROOT) at a " + "directory outside the vault.",
    "partition-unavailable": "Sync that partition's folder of the store to this machine, or make the write from a " + "machine that holds it.",
    "shared-only": "Make the write outside the private operation, and keep private text out of it: every " + "machine reads these records.",
    "store-identity": "If the store or this machine's device id was changed on purpose, run `o2b init` to bind " + "this machine to the store again; otherwise restore the store this machine was bound to.",
    "store-error": "Run `o2b brain doctor` for the store's state, then retry."
  });
  PRIVATE_PATH_RE = /[\\/]private[\\/]/;
  StoreWriteError = class StoreWriteError extends Error {
    reason;
    remedy;
    constructor(reason, detail, options) {
      const remedy = REMEDIES[reason];
      super(`the brain store write failed${tellable(reason, detail)}. ${remedy}`, options);
      this.name = "StoreWriteError";
      this.reason = reason;
      this.remedy = remedy;
    }
  };
  EMPTY_STATUS2 = Object.freeze({
    failures: 0,
    last_reason: null,
    last_error: null,
    last_failure_at: null,
    shared_failures: 0,
    shared_last_error: null,
    shared_last_failure_at: null
  });
});

// src/core/reliability/audit.ts
import { closeSync as closeSync19, fsyncSync as fsyncSync7, mkdirSync as mkdirSync12, openSync as openSync14, writeFileSync as writeFileSync6 } from "node:fs";
import { basename as basename20, join as join47 } from "node:path";
function appendAuditRecord(auditRoot, record, vault, options = {}) {
  const timestamp = new Date(record.timestamp);
  if (!Number.isFinite(timestamp.getTime())) {
    throw new Error(`invalid audit timestamp: ${record.timestamp}`);
  }
  const line = redactedAuditLine(record, vault);
  const effectiveVault = vault ?? configuredVaultOrUndefined();
  const context = vault !== undefined ? { vault } : {};
  if (!trailInsideVault(auditRoot, effectiveVault) && isStoreOnly(effectiveVault !== undefined ? { vault: effectiveVault } : {})) {
    return appendLegacyAuditLine(auditRoot, timestamp, line, effectiveVault);
  }
  const routed = routeWrite({
    legacy: () => appendLegacyAuditLine(auditRoot, timestamp, line, effectiveVault),
    store: () => {
      const written = JSON.parse(line);
      const row = { audit_dir: basename20(auditRoot), record: written };
      const agent = isRecordLabel(written.actor) ? written.actor : undefined;
      if (options.attestsShared === true) {
        return ledgerRowRecord(DUAL_WRITE_LEDGERS.reliabilityAudit, row, "shared", agent);
      }
      return auditRowRecord(DUAL_WRITE_LEDGERS.reliabilityAudit, row, agent, auditRowNamesPrivatePage(vault, written));
    },
    context,
    ...options.failOpen === true || basename20(auditRoot) === HOOK_AUDIT_TRAIL ? { failOpen: true } : {}
  });
  if (routed.mode === "legacy")
    return routed.value;
  return routed.records.length > 0 ? AUDIT_STORE_LEDGER_NAME : "";
}
function keptField(top, key, value) {
  if (!top)
    return false;
  if (key === "timestamp")
    return typeof value === "string";
  if (key === "ok")
    return typeof value === "boolean";
  return false;
}
function endsWithLabel2(text) {
  return endsWithLabel(text, WHOLE);
}
function readsAcrossLines(text) {
  const lines = text.split(/\r\n|\n|\r/u);
  if (lines.length === 1)
    return false;
  if (lines.slice(0, -1).some((line) => endsWithLabel2(line)))
    return true;
  const joined = redactRawOutput(text, WHOLE).replace(/\r\n|\n|\r/gu, "\\n");
  return redactRawOutput(joined, WHOLE) !== joined;
}
function scalarText(value) {
  return typeof value === "string" ? value : JSON.stringify(value);
}
function rowTexts(tree) {
  const texts = [];
  const items = [];
  const own = [];
  const valueItem = new Map;
  const open = () => {
    const item = { start: texts.length, end: texts.length };
    items.push(item);
    return item;
  };
  const leaf = (text) => {
    const item = open();
    own.push(items.length - 1);
    texts.push({ text, named: [0, 0], kept: false });
    item.end = texts.length;
    return texts.length - 1;
  };
  const keptLeaf = (text) => {
    own.push(items.length - 1);
    texts.push({ text, named: [0, 0], kept: true });
  };
  const walk = (value, top) => {
    if (value === null || typeof value !== "object") {
      leaf(scalarText(value));
      return;
    }
    const container = open();
    if (Array.isArray(value)) {
      for (const child of value)
        walk(child, false);
    } else {
      for (const [key, child] of Object.entries(value)) {
        if (keptField(top, key, child)) {
          keptLeaf(scalarText(child));
          continue;
        }
        const entry = open();
        if (!(top && RECORD_FIELDS.has(key))) {
          const at = leaf(key);
          valueItem.set(at, items.length);
        }
        walk(child, false);
        entry.end = texts.length;
      }
    }
    container.end = texts.length;
  };
  walk(tree, true);
  for (let k = 0;k < texts.length; k += 1) {
    const at = valueItem.get(k) ?? own[k] + 1;
    const item = items[at];
    texts[k].named = item === undefined ? [0, 0] : [item.start, item.end];
  }
  return texts;
}
function closesQuote(text, quote, backslash) {
  for (let k = 0;k < text.length; k += 1) {
    const char = text[k];
    if (backslash && char === "\\")
      k += 1;
    else if (char === quote) {
      if (text[k + 1] !== quote)
        return true;
      k += 1;
    }
  }
  return false;
}
function crossedTexts(rows) {
  const texts = rows.map((row) => row.text);
  const count = texts.length;
  const marks = new Int32Array(count + 1);
  const hide = (start, end) => {
    if (start >= end)
      return;
    marks[start] += 1;
    marks[end] -= 1;
  };
  const starts = [];
  let at = 0;
  for (const text of texts) {
    starts.push(at);
    at += text.length + 1;
  }
  let first = 0;
  for (const span of privateRegionSpans(texts.join(`
`))) {
    while (first < count && starts[first] + texts[first].length + 1 <= span.start)
      first += 1;
    for (let k = first;k < count && starts[k] < span.end; k += 1) {
      const start = starts[k];
      const inside = span.start >= start && span.end <= start + texts[k].length;
      if (!inside)
        hide(k, k + 1);
    }
  }
  const nextDouble = new Int32Array(count + 1).fill(count);
  const nextSingle = new Int32Array(count + 1).fill(count);
  const nextSingleRaw = new Int32Array(count + 1).fill(count);
  for (let k = count - 1;k >= 0; k -= 1) {
    const text = texts[k];
    nextDouble[k] = closesQuote(text, '"', true) ? k : nextDouble[k + 1];
    nextSingle[k] = closesQuote(text, "'", true) ? k : nextSingle[k + 1];
    nextSingleRaw[k] = closesQuote(text, "'", false) ? k : nextSingleRaw[k + 1];
  }
  texts.forEach((text, k) => {
    if (readsAcrossLines(text))
      hide(k, k + 1);
    if (k + 1 >= count)
      return;
    const ending = labelEnding(text, WHOLE);
    if (ending === null)
      return;
    const [start, end] = rows[k].named;
    hide(start, end);
    if (ending.unfinished !== null) {
      const close = ending.unfinished === '"' ? nextDouble[k + 1] : Math.max(nextSingle[k + 1], nextSingleRaw[k + 1]);
      hide(k + 1, Math.min(close + 1, count));
    }
  });
  const hidden = new Set;
  let depth = 0;
  for (let k = 0;k < count; k += 1) {
    depth += marks[k];
    if (depth > 0 && !rows[k].kept)
      hidden.add(k);
  }
  return hidden;
}
function freeName(name, taken, tried) {
  if (!Object.hasOwn(taken, name))
    return name;
  let n = tried.get(name) ?? 2;
  while (Object.hasOwn(taken, `${name} (${n})`))
    n += 1;
  tried.set(name, n + 1);
  return `${name} (${n})`;
}
function rebuilt(value, hidden, place, top, underCredential) {
  if (value === null || typeof value !== "object") {
    const k = place.next++;
    if (underCredential || hidden.has(k))
      return REDACTION_PLACEHOLDER;
    return typeof value === "string" ? redactRawOutput(value, WHOLE) : value;
  }
  if (Array.isArray(value)) {
    return value.map((item) => rebuilt(item, hidden, place, false, underCredential));
  }
  const out = Object.create(null);
  const tried = new Map;
  for (const [key, child] of Object.entries(value)) {
    if (keptField(top, key, child)) {
      place.next += 1;
      out[key] = typeof child === "string" ? redactRawOutput(child, WHOLE) : child;
      continue;
    }
    let name = key;
    if (!(top && RECORD_FIELDS.has(key))) {
      const k = place.next++;
      name = freeName(underCredential || hidden.has(k) ? REDACTION_PLACEHOLDER : redactRawOutput(key, WHOLE), out, tried);
    }
    out[name] = rebuilt(child, hidden, place, false, underCredential || keyHidesValue(key));
  }
  return out;
}
function sameShape(row, scanned) {
  if (row === null || typeof row !== "object") {
    return typeof row === "string" ? typeof scanned === "string" : Object.is(row, scanned);
  }
  if (scanned === null || typeof scanned !== "object")
    return false;
  if (Array.isArray(row)) {
    return Array.isArray(scanned) && row.length === scanned.length && row.every((item, k) => sameShape(item, scanned[k]));
  }
  if (Array.isArray(scanned))
    return false;
  const own = Object.values(row);
  const theirs = Object.values(scanned);
  return own.length === theirs.length && own.every((value, k) => sameShape(value, theirs[k]));
}
function withoutDeclaredWords(row, vault) {
  const list = readDeclaredList(declaredListSource().text);
  if (list.rules.length === 0)
    return row;
  const fields = row;
  const names = (text) => vault !== undefined && logRefsNamePrivatePage(vault, [text]);
  return "details" in fields ? {
    ...fields,
    details: hideDeclaredInRow(fields["details"], list, (text, hidden) => names(text) && !names(hidden))
  } : row;
}
function redactedAuditLine(record, vault) {
  const tree = JSON.parse(JSON.stringify(record));
  if (tree === null || typeof tree !== "object" || Array.isArray(tree)) {
    throw new Error("an audit record must be a JSON object");
  }
  const hidden = crossedTexts(rowTexts(tree));
  const row = withoutDeclaredWords(rebuilt(tree, hidden, { next: 0 }, true, false), vault);
  const line = JSON.stringify(row);
  const scanned = redactRawOutput(line, WHOLE);
  if (scanned === line)
    return line;
  try {
    const parsed = JSON.parse(scanned);
    const kept = [...KEPT_FIELDS].every((field) => Object.is(parsed[field], row[field]));
    if (kept && sameShape(row, parsed))
      return scanned;
  } catch {}
  return line;
}
function configuredVaultOrUndefined() {
  try {
    const vault = resolveVault();
    return vault !== null && vault.trim() !== "" ? vault : undefined;
  } catch {
    return;
  }
}
function trailInsideVault(auditRoot, vault) {
  return vault !== undefined && vault.trim() !== "" && isPathInsideResolved(auditRoot, vault, process.platform);
}
function appendLegacyAuditLine(auditRoot, timestamp, line, vault) {
  const path = join47(auditRoot, shardedFileName(isoWeekLabel(timestamp), resolveAppendShardId(), JSONL_LEDGER_EXT));
  if (vault !== undefined && vault.trim() !== "")
    assertOutsideCore(vault, path);
  mkdirSync12(auditRoot, { recursive: true });
  const fileDescriptor = openSync14(path, "a", 384);
  try {
    writeFileSync6(fileDescriptor, line + `
`, "utf8");
    fsyncSync7(fileDescriptor);
  } finally {
    closeSync19(fileDescriptor);
  }
  return path;
}
function stringsIn(value, out = []) {
  if (typeof value === "string")
    out.push(value);
  else if (Array.isArray(value))
    for (const v of value)
      stringsIn(v, out);
  else if (value !== null && typeof value === "object") {
    for (const v of Object.values(value))
      stringsIn(v, out);
  }
  return out;
}
function auditRowNamesPrivatePage(vault, record) {
  if (vault === undefined)
    return true;
  return logRefsNamePrivatePage(vault, [record.target, ...stringsIn(record.details)]);
}
function isoWeekLabel(input) {
  const date = new Date(Date.UTC(input.getUTCFullYear(), input.getUTCMonth(), input.getUTCDate()));
  const dayNumber = date.getUTCDay() || 7;
  date.setUTCDate(date.getUTCDate() + 4 - dayNumber);
  const year = date.getUTCFullYear();
  const yearStart = new Date(Date.UTC(year, 0, 1));
  const week = Math.ceil(((date.getTime() - yearStart.getTime()) / 86400000 + 1) / 7);
  return `${year}-W${String(week).padStart(2, "0")}`;
}
var AUDIT_WEEK_SHARD_GRAMMAR, HOOK_AUDIT_TRAIL = "hook-audit", AUDIT_STORE_LEDGER_NAME, WHOLE, RECORD_FIELDS, KEPT_FIELDS;
var init_audit = __esm(() => {
  init_redactor();
  init_path_constants();
  init_ledger_shards();
  init_paths();
  init_dual_write_records();
  init_store_engine();
  init_reference_privacy();
  init_store_only();
  init_fs();
  init_path_safety();
  init_store_write();
  init_config();
  AUDIT_WEEK_SHARD_GRAMMAR = Object.freeze({
    base: "\\d{4}-W\\d{2}",
    extensions: Object.freeze([JSONL_LEDGER_EXT])
  });
  AUDIT_STORE_LEDGER_NAME = `store:ledgers/${DUAL_WRITE_LEDGERS.reliabilityAudit}`;
  WHOLE = { maxInput: Number.POSITIVE_INFINITY };
  RECORD_FIELDS = new Set([
    "timestamp",
    "actor",
    "action",
    "target",
    "ok",
    "details"
  ]);
  KEPT_FIELDS = new Set(["timestamp", "ok"]);
});

// src/core/brain/audit-dirs.ts
var SESSION_LIFECYCLE_AUDIT_DIR = "session-lifecycle", HYGIENE_AUDIT_DIR = "hygiene", SECRET_CUSTODY_AUDIT_DIR = "secret-custody", WATCHDOG_AUDIT_DIR = "watchdog", BRAIN_LOG_AUDIT_DIRS;
var init_audit_dirs = __esm(() => {
  BRAIN_LOG_AUDIT_DIRS = Object.freeze([
    SESSION_LIFECYCLE_AUDIT_DIR,
    HYGIENE_AUDIT_DIR,
    SECRET_CUSTODY_AUDIT_DIR,
    WATCHDOG_AUDIT_DIR
  ]);
});

// src/core/brain/secrets/value-cipher.ts
import { createCipheriv, createDecipheriv, randomBytes as randomBytes6 } from "node:crypto";
function encryptValue(key, plaintext, aad) {
  const iv = randomBytes6(IV_BYTES);
  const cipher = createCipheriv(ALGORITHM, key, iv);
  if (aad !== undefined)
    cipher.setAAD(Buffer.from(aad, "utf8"));
  const ciphertext = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  return {
    ciphertext: ciphertext.toString("base64"),
    iv: iv.toString("base64"),
    tag: cipher.getAuthTag().toString("base64")
  };
}
function decryptValue(key, encrypted, aad) {
  const decipher = createDecipheriv(ALGORITHM, key, Buffer.from(encrypted.iv, "base64"));
  decipher.setAuthTag(Buffer.from(encrypted.tag, "base64"));
  if (aad !== undefined)
    decipher.setAAD(Buffer.from(aad, "utf8"));
  const plaintext = Buffer.concat([
    decipher.update(Buffer.from(encrypted.ciphertext, "base64")),
    decipher.final()
  ]);
  return plaintext.toString("utf8");
}
var ALGORITHM = "aes-256-gcm", IV_BYTES = 12;
var init_value_cipher = () => {};

// src/core/brain/secrets/envelope.ts
import { randomBytes as randomBytes7, scryptSync, timingSafeEqual } from "node:crypto";
import {
  chmodSync as chmodSync3,
  closeSync as closeSync20,
  fsyncSync as fsyncSync8,
  openSync as openSync15,
  readFileSync as readFileSync34,
  unlinkSync as unlinkSync12,
  writeSync as writeSync8
} from "node:fs";
import { dirname as dirname29, resolve as resolve30 } from "node:path";
function kdfCostCurveRefusal(kdf) {
  if (kdf.n > SCRYPT_N_MAX) {
    return `kdf n ${String(kdf.n)} exceeds this build's ceiling ${String(SCRYPT_N_MAX)}`;
  }
  if (kdf.r > SCRYPT_R_MAX) {
    return `kdf r ${String(kdf.r)} exceeds this build's ceiling ${String(SCRYPT_R_MAX)}`;
  }
  if (kdf.p > SCRYPT_P_MAX) {
    return `kdf p ${String(kdf.p)} exceeds this build's ceiling ${String(SCRYPT_P_MAX)}`;
  }
  if (kdf.maxmem > SCRYPT_MAXMEM_MAX) {
    return `kdf maxmem ${String(kdf.maxmem)} exceeds this build's ceiling ${String(SCRYPT_MAXMEM_MAX)}`;
  }
  const needed = 128 * kdf.n * kdf.r;
  if (kdf.maxmem < needed) {
    return `kdf maxmem ${String(kdf.maxmem)} is below the ${String(needed)} bytes ` + `these n/r parameters need`;
  }
  return null;
}
function holderSlot(keyPath) {
  const resolved = resolve30(keyPath);
  return process.platform === "win32" ? resolved.toLowerCase() : resolved;
}
function heldUnlockedKey(keyPath) {
  return HELD_KEYS.get(holderSlot(keyPath)) ?? null;
}
function heldKeyOrRefusal(keyPath) {
  const held = HELD_KEYS.get(holderSlot(keyPath));
  if (held !== undefined)
    return held;
  const fromEnvironment = unlockFromEnvironmentOffer(keyPath);
  if (fromEnvironment !== null)
    return fromEnvironment;
  throw new SecretStoreLockedError(keyPath);
}
function unlockFromEnvironmentOffer(keyPath) {
  const offered = process.env[SECRET_STORE_PASSPHRASE_ENV];
  if (offered === undefined)
    return null;
  delete process.env[SECRET_STORE_PASSPHRASE_ENV];
  if (offered.length === 0)
    return null;
  try {
    return unlockKeyfile(keyPath, offered);
  } catch (err) {
    if (err instanceof SecretEnvelopeError && err.code === ENVELOPE_REFUSAL_CODES.passphrase) {
      throw new SecretEnvelopeError(ENVELOPE_REFUSAL_CODES.passphrase, keyPath, `the passphrase in ${SECRET_STORE_PASSPHRASE_ENV} does not unwrap this envelope ` + "(wrong passphrase, or the envelope is corrupt)");
    }
    throw err;
  }
}
function clearHeldKey(keyPath) {
  const slot = holderSlot(keyPath);
  const held = HELD_KEYS.get(slot);
  if (held !== undefined) {
    held.fill(0);
    HELD_KEYS.delete(slot);
  }
}
function hasEnvelopeShape(parsed) {
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed))
    return false;
  const candidate = parsed;
  if (typeof candidate.version !== "number")
    return false;
  const kdf = candidate.kdf;
  if (typeof kdf !== "object" || kdf === null || typeof kdf.algo !== "string")
    return false;
  if (typeof kdf.salt !== "string" || typeof kdf.n !== "number")
    return false;
  if (typeof kdf.r !== "number" || typeof kdf.p !== "number" || typeof kdf.maxmem !== "number") {
    return false;
  }
  const wrapped = candidate.wrapped;
  return typeof wrapped === "object" && wrapped !== null && typeof wrapped.ciphertext === "string" && typeof wrapped.iv === "string" && typeof wrapped.tag === "string";
}
function isEnvelopeFile(keyPath) {
  let bytes;
  try {
    bytes = readFileSync34(keyPath);
  } catch {
    return false;
  }
  return isEnvelopeBytes(bytes);
}
function isEnvelopeBytes(bytes) {
  try {
    return hasEnvelopeShape(JSON.parse(bytes.toString("utf8")));
  } catch {
    return false;
  }
}
function readEnvelope(keyPath) {
  let parsed;
  try {
    parsed = JSON.parse(readFileSync34(keyPath, "utf8"));
  } catch (err) {
    throw new SecretEnvelopeError(ENVELOPE_REFUSAL_CODES.malformed, keyPath, `not parseable as an envelope: ${err instanceof Error ? err.message : String(err)}`);
  }
  if (!hasEnvelopeShape(parsed)) {
    throw new SecretEnvelopeError(ENVELOPE_REFUSAL_CODES.malformed, keyPath, "missing fields");
  }
  if (parsed.version !== KEYFILE_ENVELOPE_SCHEMA_VERSION) {
    throw new SecretEnvelopeError(ENVELOPE_REFUSAL_CODES.version, keyPath, `version ${String(parsed.version)} is not read by this build`);
  }
  if (parsed.kdf.algo !== KDF_ALGO) {
    throw new SecretEnvelopeError(ENVELOPE_REFUSAL_CODES.kdfAlgo, keyPath, `kdf algo ${JSON.stringify(parsed.kdf.algo)} is not implemented by this build`);
  }
  if (!Number.isInteger(parsed.kdf.n) || parsed.kdf.n <= 0 || !Number.isInteger(parsed.kdf.r) || parsed.kdf.r <= 0 || !Number.isInteger(parsed.kdf.p) || parsed.kdf.p <= 0 || !Number.isInteger(parsed.kdf.maxmem) || parsed.kdf.maxmem <= 0) {
    throw new SecretEnvelopeError(ENVELOPE_REFUSAL_CODES.malformed, keyPath, "kdf parameters must be positive integers");
  }
  const costRefusal = kdfCostCurveRefusal(parsed.kdf);
  if (costRefusal !== null) {
    throw new SecretEnvelopeError(ENVELOPE_REFUSAL_CODES.kdfCost, keyPath, costRefusal);
  }
  return parsed;
}
function freshWrapKdfParams() {
  return {
    algo: KDF_ALGO,
    salt: randomBytes7(SALT_BYTES).toString("base64"),
    n: SCRYPT_N,
    r: SCRYPT_R,
    p: SCRYPT_P,
    maxmem: SCRYPT_MAXMEM
  };
}
function deriveWrapKey(passphrase, kdf) {
  return scryptSync(passphrase, Buffer.from(kdf.salt, "base64"), WRAP_KEY_BYTES, {
    N: kdf.n,
    r: kdf.r,
    p: kdf.p,
    maxmem: kdf.maxmem
  });
}
function unwrapWith(derived, envelope, keyPath) {
  let plaintext;
  try {
    plaintext = decryptValue(derived, envelope.wrapped);
  } catch {
    throw new SecretEnvelopeError(ENVELOPE_REFUSAL_CODES.passphrase, keyPath, "the passphrase does not unwrap this envelope (wrong passphrase, or the envelope is corrupt)");
  }
  const dek = Buffer.from(plaintext, "base64");
  if (dek.length !== DEK_BYTES) {
    throw new SecretEnvelopeError(ENVELOPE_REFUSAL_CODES.malformed, keyPath, `unwrapped key material is ${String(dek.length)} bytes, expected ${String(DEK_BYTES)}`);
  }
  return dek;
}
function wrapKeyfile(keyPath, passphrase, dek, protectToOwner, seams = {}) {
  requireOwnerProtection(protectToOwner);
  if (passphrase.length === 0) {
    throw new SecretEnvelopeError(ENVELOPE_REFUSAL_CODES.passphrase, keyPath, "a wrap passphrase must not be empty");
  }
  if (dek.length !== DEK_BYTES) {
    throw new SecretEnvelopeError(ENVELOPE_REFUSAL_CODES.malformed, keyPath, `refusing to wrap ${String(dek.length)} bytes of key material, expected ${String(DEK_BYTES)}`);
  }
  const kdf = freshWrapKdfParams();
  const derived = deriveWrapKey(passphrase, kdf);
  const seal = seams.seal ?? ((key, plaintext) => encryptValue(key, plaintext));
  const envelope = {
    version: KEYFILE_ENVELOPE_SCHEMA_VERSION,
    kdf,
    wrapped: seal(derived, dek.toString("base64"))
  };
  const unwrapped = unwrapWith(derived, envelope, keyPath);
  if (!timingSafeEqual(unwrapped, dek)) {
    throw new SecretEnvelopeError(ENVELOPE_REFUSAL_CODES.malformed, keyPath, "the produced envelope does not unwrap to the key it wraps; the raw keyfile was left untouched");
  }
  const envelopeText = `${JSON.stringify(envelope, null, 2)}
`;
  const write = seams.write ?? ((target, text) => {
    atomicWriteText(target, text, { mode: 384 });
  });
  write(keyPath, envelopeText);
  try {
    const landed = readEnvelope(keyPath);
    const restored = unwrapWith(derived, landed, keyPath);
    if (!timingSafeEqual(restored, dek)) {
      throw new SecretEnvelopeError(ENVELOPE_REFUSAL_CODES.malformed, keyPath, "the written envelope does not unwrap to the key it wraps");
    }
  } catch (err) {
    try {
      writeRawKeyfileBytes(keyPath, dek);
    } catch (restoreErr) {
      protectToOwner.warn(`warning: could not restore the raw keyfile after a failed read-back check: ` + `${keyPath}: ${restoreErr instanceof Error ? restoreErr.message : String(restoreErr)}
`);
    }
    throw err;
  }
  protectToOwner(keyPath, "file", process.platform, true);
  if (process.platform !== "win32") {
    try {
      chmodSync3(keyPath, 384);
    } catch (err) {
      protectToOwner.warn(`warning: could not re-apply owner-only mode to the wrapped keyfile: ` + `${keyPath}: ${err instanceof Error ? err.message : String(err)}
`);
    }
  }
  return envelope;
}
function writeRawKeyfileBytes(keyPath, dek) {
  if (dek.length !== DEK_BYTES) {
    throw new SecretEnvelopeError(ENVELOPE_REFUSAL_CODES.malformed, keyPath, `refusing to write ${String(dek.length)} bytes of key material, expected ${String(DEK_BYTES)}`);
  }
  const tmp = `${keyPath}.raw-tmp`;
  let fd = null;
  try {
    fd = openSync15(tmp, "wx", 384);
    let written = 0;
    while (written < dek.byteLength) {
      written += writeSync8(fd, dek, written, dek.byteLength - written);
    }
    fsyncSync8(fd);
    closeSync20(fd);
    fd = null;
    renameWithRetry(tmp, keyPath);
  } catch (err) {
    if (fd !== null) {
      try {
        closeSync20(fd);
      } catch {}
    }
    try {
      unlinkSync12(tmp);
    } catch {}
    throw err;
  }
  try {
    const dfd = openSync15(dirname29(keyPath), "r");
    try {
      fsyncSync8(dfd);
    } finally {
      closeSync20(dfd);
    }
  } catch {}
}
function unwrapKeyfileToRaw(keyPath, passphrase) {
  const envelope = readEnvelope(keyPath);
  const dek = unwrapWith(deriveWrapKey(passphrase, envelope.kdf), envelope, keyPath);
  writeRawKeyfileBytes(keyPath, dek);
  return dek;
}
function unlockKeyfile(keyPath, passphrase) {
  const envelope = readEnvelope(keyPath);
  const dek = unwrapWith(deriveWrapKey(passphrase, envelope.kdf), envelope, keyPath);
  const slot = holderSlot(keyPath);
  const held = HELD_KEYS.get(slot);
  if (held !== undefined && !timingSafeEqual(held, dek)) {
    throw new SecretEnvelopeError(ENVELOPE_REFUSAL_CODES.malformed, keyPath, "the passphrase unwrapped a different key than the one this process already holds");
  }
  HELD_KEYS.set(slot, dek);
  return dek;
}
var KEYFILE_ENVELOPE_SCHEMA_VERSION = 1, KDF_ALGO = "scrypt", WRAP_KEY_BYTES = 32, DEK_BYTES = 32, SALT_BYTES = 16, SCRYPT_N, SCRYPT_R = 8, SCRYPT_P = 1, SCRYPT_MAXMEM, SCRYPT_N_MAX, SCRYPT_R_MAX = 16, SCRYPT_P_MAX = 8, SCRYPT_MAXMEM_MAX, ENVELOPE_REFUSAL_CODES, SecretEnvelopeError, HELD_KEYS;
var init_envelope3 = __esm(() => {
  init_paths();
  init_fs_atomic();
  init_value_cipher();
  init_paths();
  SCRYPT_N = 2 ** 15;
  SCRYPT_MAXMEM = 128 * 1024 * 1024;
  SCRYPT_N_MAX = 2 ** 18;
  SCRYPT_MAXMEM_MAX = 256 * 1024 * 1024;
  ENVELOPE_REFUSAL_CODES = Object.freeze({
    version: "keyfile_envelope_version_refused",
    kdfAlgo: "keyfile_envelope_kdf_algo_refused",
    kdfCost: "keyfile_envelope_kdf_params_refused",
    passphrase: "keyfile_envelope_passphrase_refused",
    malformed: "keyfile_envelope_malformed"
  });
  SecretEnvelopeError = class SecretEnvelopeError extends Error {
    code;
    keyPath;
    constructor(code, keyPath, detail) {
      super(`keyfile envelope refused (${code}): ${detail}`);
      this.name = "SecretEnvelopeError";
      this.code = code;
      this.keyPath = keyPath;
    }
  };
  HELD_KEYS = new Map;
});

// src/core/brain/secrets/crypto.ts
import { randomBytes as randomBytes8 } from "node:crypto";
import {
  chmodSync as chmodSync4,
  closeSync as closeSync21,
  existsSync as existsSync14,
  mkdirSync as mkdirSync13,
  openSync as openSync16,
  readFileSync as readFileSync35,
  writeFileSync as writeFileSync7,
  writeSync as writeSync9
} from "node:fs";
import { dirname as dirname30, join as join48 } from "node:path";
function ensureSyncExclusionMarker(dir, protectToOwner) {
  const marker = join48(dir, ".gitignore");
  if (existsSync14(marker))
    return;
  try {
    writeFileSync7(marker, SYNC_EXCLUSION_CONTENT, { encoding: "utf8", flag: "wx", mode: 384 });
  } catch (err) {
    if (err.code !== "EEXIST") {
      protectToOwner.warn(`warning: could not write the sync-exclusion marker for the secrets directory: ` + `${marker}: ${err instanceof Error ? err.message : String(err)}
`);
    }
  }
}
function loadOrCreateKey(keyPath, protectToOwner) {
  requireOwnerProtection(protectToOwner);
  const keyDir = dirname30(keyPath);
  if (existsSync14(keyPath)) {
    protectToOwner(keyDir, "directory");
    protectToOwner(keyPath, "file");
    if (process.platform !== "win32") {
      try {
        chmodSync4(keyDir, 448);
        chmodSync4(keyPath, 384);
      } catch (err) {
        protectToOwner.warn(`warning: could not re-apply owner-only modes to the secrets keyfile: ` + `${keyPath}: ${err instanceof Error ? err.message : String(err)}
`);
      }
    }
    ensureSyncExclusionMarker(keyDir, protectToOwner);
    const key = readFileSync35(keyPath);
    if (isEnvelopeBytes(key))
      return heldKeyOrRefusal(keyPath);
    if (key.length !== KEY_BYTES) {
      throw new Error(`secrets keyfile is corrupt (expected ${KEY_BYTES} bytes): ${keyPath}`);
    }
    return key;
  }
  mkdirSync13(keyDir, { recursive: true, mode: 448 });
  protectToOwner(keyDir, "directory");
  ensureSyncExclusionMarker(keyDir, protectToOwner);
  const key = randomBytes8(KEY_BYTES);
  let fd;
  try {
    fd = openSync16(keyPath, "wx", 384);
  } catch (exc) {
    if (exc.code === "EEXIST") {
      return loadOrCreateKey(keyPath, protectToOwner);
    }
    throw exc;
  }
  try {
    writeSync9(fd, key);
  } finally {
    closeSync21(fd);
  }
  protectToOwner(keyPath, "file");
  return key;
}
var KEY_BYTES = 32, SYNC_EXCLUSION_CONTENT = `*
!.gitignore
`;
var init_crypto = __esm(() => {
  init_envelope3();
  init_paths();
  init_value_cipher();
});

// src/core/brain/secrets/owner-copy.ts
import { chmodSync as chmodSync5, mkdirSync as mkdirSync14 } from "node:fs";
import { dirname as dirname31, relative as relative15, resolve as resolve31, sep as sep12 } from "node:path";
function ensureOwnerOnlyRoot(root, protectToOwner) {
  requireOwnerProtection(protectToOwner);
  const made = mkdirSync14(root, { recursive: true, mode: DIR_MODE });
  if (!protectToOwner(root, "directory", process.platform, made !== undefined)) {
    throw new Error(`${root} could not be restricted to the current user, so nothing was copied into it. ` + "Resolve the icacls warning above, or put the folder on a drive that keeps file " + "permissions (NTFS), and run the command again");
  }
  if (process.platform !== "win32")
    chmodSync5(root, DIR_MODE);
}
function foldersFrom(root, dir) {
  const rel = relative15(resolve31(root), resolve31(dir));
  if (rel === "" || rel.startsWith(".."))
    return [resolve31(root)];
  const out = [resolve31(root)];
  for (const segment of rel.split(sep12))
    out.push(`${out.at(-1)}${sep12}${segment}`);
  return out;
}
function copyOwnerOnly(source, target, root, protectToOwner, opts = {}) {
  requireOwnerProtection(protectToOwner);
  mkdirSync14(dirname31(target), { recursive: true, mode: DIR_MODE });
  if (process.platform !== "win32") {
    for (const folder of foldersFrom(root, dirname31(target)))
      chmodSync5(folder, DIR_MODE);
  }
  atomicCopyFileSync(source, target, { ...opts, mode: FILE_MODE });
}
var DIR_MODE = 448, FILE_MODE = 384;
var init_owner_copy = __esm(() => {
  init_fs_atomic();
  init_paths();
});

// src/core/brain/secrets/store.ts
var exports_store = {};
__export(exports_store, {
  SECRETS_SCHEMA_VERSION: () => SECRETS_SCHEMA_VERSION,
  SecretRefusedError: () => SecretRefusedError,
  admitUnconfirmed: () => admitUnconfirmed,
  confirmCall: () => confirmCall,
  confirmSecret: () => confirmSecret,
  confirmationBlocked: () => confirmationBlocked,
  custodyTargets: () => custodyTargets,
  hasStoredForm: () => hasStoredForm,
  isValidSecretEnvVar: () => isValidSecretEnvVar,
  isValidSecretName: () => isValidSecretName,
  keyPath: () => keyPath,
  listSecrets: () => listSecrets,
  listSecretsHere: () => listSecretsHere,
  lockSecretKeyfile: () => lockSecretKeyfile,
  normalizeAllowPatterns: () => normalizeAllowPatterns,
  notStoredBySet: () => notStoredBySet,
  readStore: () => readStore,
  removeSecret: () => removeSecret,
  resolveSecretForExec: () => resolveSecretForExec,
  resolveSecretReadOnly: () => resolveSecretReadOnly,
  secretsDir: () => secretsDir,
  setSecret: () => setSecret,
  startableSecret: () => startableSecret,
  steeringRefusal: () => steeringRefusal,
  steersPrograms: () => steersPrograms,
  storeConfirmed: () => storeConfirmed,
  storeLockedForThisProcess: () => storeLockedForThisProcess,
  tokenStorePath: () => tokenStorePath,
  unlockSecretKeyfile: () => unlockSecretKeyfile,
  unwrapSecretKeyfile: () => unwrapSecretKeyfile,
  withSecretsLock: () => withSecretsLock,
  writeStore: () => writeStore
});
import {
  chmodSync as chmodSync6,
  existsSync as existsSync15,
  lstatSync as lstatSync17,
  readdirSync as readdirSync12,
  readFileSync as readFileSync36,
  renameSync as renameSync4,
  statSync as statSync33,
  writeFileSync as writeFileSync8
} from "node:fs";
import { createHash as createHash13, randomBytes as randomBytes9 } from "node:crypto";
import { join as join49 } from "node:path";
function secretsDir(vault, protectToOwner) {
  requireOwnerProtection(protectToOwner);
  const dir = machineStatePath(vault, DERIVED_STORE_DIR, "secrets");
  adoptVaultSecrets(join49(vault, DERIVED_STORE_DIR, "secrets"), dir, protectToOwner);
  return dir;
}
function adoptVaultSecrets(legacy, dir, protectToOwner) {
  if (legacy === dir || existsSync15(dir) || !existsSync15(legacy))
    return;
  const names = readdirSync12(legacy).filter((name) => statSync33(join49(legacy, name)).isFile());
  if (names.length === 0)
    return;
  const staging = `${dir}.adopt-${randomBytes9(8).toString("hex")}`;
  removeTreeSync(staging);
  let failure;
  try {
    ensureOwnerOnlyRoot(staging, protectToOwner);
    for (const name of names)
      copyOwnerOnly(join49(legacy, name), join49(staging, name), staging, protectToOwner);
    writeFileSync8(join49(staging, NOT_ALL_OURS_MARK), "", { mode: 384 });
    try {
      renameSync4(staging, dir);
    } catch (err) {
      if (!existsSync15(dir))
        throw err;
    }
  } catch (err) {
    failure = err;
    throw err;
  } finally {
    removeTreeSync(staging, { after: failure });
  }
}
function storePath(vault, protectToOwner) {
  return join49(secretsDir(vault, protectToOwner), "secrets.json");
}
function keyPath(vault, protectToOwner) {
  return join49(secretsDir(vault, protectToOwner), "keyfile");
}
function tokenStorePath(vault, protectToOwner) {
  return join49(secretsDir(vault, protectToOwner), "mcp-tokens.json");
}
function isValidSecretName(name) {
  return NAME_RE.test(name);
}
function isValidSecretEnvVar(envVar) {
  return ENV_VAR_RE.test(envVar);
}
function steersPrograms(envVar) {
  const name = envVar.toUpperCase();
  const endsIn = (suffixes) => suffixes.some((suffix) => name.endsWith(suffix));
  return STEERING_NAMES.has(name) || endsIn(STEERING_SUFFIXES) || !endsIn(CREDENTIAL_SUFFIXES) && STEERING_PREFIXES.some((prefix) => name.startsWith(prefix));
}
function steeringRefusal(name, envVar) {
  const shown = isValidSecretEnvVar(envVar) ? envVar : JSON.stringify(envVar);
  return new SecretRefusedError(name, "steering-variable", (vaultFlag) => {
    const refused = `secret ${JSON.stringify(name)}: ${steeringVariableText(shown)}`;
    if (!isValidSecretName(name))
      return refused;
    const call = typed(`set ${name} --env-var <OTHER>`, vaultFlag);
    return `${refused} with ${call}; its value and its allowed commands are given again`;
  });
}
function normalizeAllowPatterns(patterns) {
  return patterns.map((pattern) => {
    const trimmed = pattern.trim();
    if (trimmed.length === 0)
      throw new Error("allow pattern must not be empty");
    return trimmed;
  });
}
function withSecretsLock(vault, fn, protectToOwner) {
  requireOwnerProtection(protectToOwner);
  loadOrCreateKey(keyPath(vault, protectToOwner), protectToOwner);
  return holdSecretsLock(vault, fn, protectToOwner);
}
function holdSecretsLock(vault, fn, protectToOwner) {
  const maxAttempts = 20;
  let release = null;
  let lastError;
  for (let attempt = 0;attempt < maxAttempts && release === null; attempt++) {
    try {
      release = lockDirSync(secretsDir(vault, protectToOwner), { stale: 1e4 });
    } catch (exc) {
      if (exc.code !== "ELOCKED")
        throw exc;
      lastError = exc;
      if (attempt < maxAttempts - 1)
        sleepSync(25);
    }
  }
  if (release === null) {
    const msg = lastError instanceof Error ? lastError.message : String(lastError);
    throw new Error(`another writer holds the secrets store lock: ${msg}`);
  }
  try {
    return fn();
  } finally {
    release();
  }
}
function setSecret(vault, input, protectToOwner) {
  requireOwnerProtection(protectToOwner);
  assertVaultIdentityForWrite(vault);
  const name = input.name.trim().toLowerCase();
  if (!NAME_RE.test(name)) {
    throw new Error(`secret name must be a lowercase slug ([a-z0-9_-], starting alphanumeric): ${JSON.stringify(input.name)}`);
  }
  if (input.value.trim().length === 0) {
    throw new Error("secret value must not be empty");
  }
  const envVar = input.envVar ?? name.toUpperCase().replace(/-/g, "_");
  if (!ENV_VAR_RE.test(envVar)) {
    throw new Error(`secret env var must match ${ENV_VAR_RE}: ${JSON.stringify(envVar)}`);
  }
  if (steersPrograms(envVar))
    throw new Error(`${steeringVariableText(envVar)} (--env-var)`);
  const allow = normalizeAllowPatterns(input.allow ?? []);
  const key = loadOrCreateKey(keyPath(vault, protectToOwner), protectToOwner);
  if (process.platform === "win32") {
    const results = custodyTargets(vault, protectToOwner).map(([path, kind]) => protectToOwner(path, kind));
    if (results.includes(false)) {
      throw new Error(`refusing to store the secret: the secrets directory could not be restricted to the ` + `current user (${secretsDir(vault, protectToOwner)}); resolve the icacls warning above and retry`);
    }
  }
  const { next, existing } = withSecretsLock(vault, () => {
    const file = readStore(vault, protectToOwner);
    const current = file.secrets[name];
    const entry = {
      ...encryptValue(key, input.value),
      env_var: envVar,
      allow,
      created_at: current?.created_at ?? isoSecondAt({ nowMs: input.now.getTime() }),
      last_used_at: current?.last_used_at ?? null
    };
    const updated = {
      version: SECRETS_SCHEMA_VERSION,
      secrets: { ...file.secrets, [name]: entry }
    };
    storeConfirmed(vault, updated, [[name, entry]], input.now, protectToOwner);
    return { next: updated, existing: current };
  }, protectToOwner);
  audit(vault, input, "secret_set", name, {
    env_var: envVar,
    allow,
    replaced: existing !== undefined
  });
  return toMetadata(name, next.secrets[name]);
}
function listSecrets(vault, protectToOwner) {
  requireOwnerProtection(protectToOwner);
  const file = readStore(vault, protectToOwner);
  return Object.entries(file.secrets).map(([name, stored]) => toMetadata(name, stored)).toSorted((a, b) => a.name.localeCompare(b.name));
}
function listSecretsHere(vault, protectToOwner) {
  requireOwnerProtection(protectToOwner);
  const { secrets } = readStore(vault, protectToOwner);
  const isConfirmed = confirmationsOf(vault, protectToOwner);
  return Object.entries(secrets).map(([name, stored]) => ({
    ...toMetadata(name, stored),
    confirmed: hasStoredForm(stored) && !steersPrograms(stored.env_var) && isConfirmed(name, stored)
  })).toSorted((a, b) => a.name.localeCompare(b.name));
}
function confirmSecret(vault, name, ctx, protectToOwner) {
  requireOwnerProtection(protectToOwner);
  assertVaultIdentityForWrite(vault);
  const normalized = name.trim().toLowerCase();
  const read = () => {
    const found = readStore(vault, protectToOwner).secrets[normalized];
    if (found === undefined)
      throw new Error(`unknown secret "${normalized}"`);
    return found;
  };
  read();
  const stored = holdSecretsLock(vault, () => {
    const entry = read();
    const steers = hasStoredForm(entry) && steersPrograms(entry.env_var);
    if (steers)
      throw steeringRefusal(normalized, entry.env_var);
    if (!isValidSecretName(normalized) || !hasStoredForm(entry) || !isValidSecretEnvVar(entry.env_var)) {
      throw new Error(notStoredBySet(normalized));
    }
    normalizeAllowPatterns(entry.allow);
    const blocked = confirmationBlocked(vault);
    if (blocked !== null)
      throw new Error(blocked);
    recordConfirmed(vault, [[normalized, entry]], ctx.now, protectToOwner);
    return entry;
  }, protectToOwner);
  const { env_var, allow } = stored;
  audit(vault, ctx, "secret_confirmed", normalized, { env_var, allow });
  return toMetadata(normalized, stored);
}
function removeSecret(vault, name, ctx, protectToOwner) {
  requireOwnerProtection(protectToOwner);
  assertVaultIdentityForWrite(vault);
  const normalized = name.trim().toLowerCase();
  const removed = withSecretsLock(vault, () => {
    const file = readStore(vault, protectToOwner);
    if (file.secrets[normalized] === undefined)
      return false;
    forgetConfirmed(vault, normalized, protectToOwner);
    const secrets = { ...file.secrets };
    delete secrets[normalized];
    writeStore(vault, { version: SECRETS_SCHEMA_VERSION, secrets }, protectToOwner);
    return true;
  }, protectToOwner);
  if (removed)
    audit(vault, ctx, "secret_removed", normalized, {});
  return removed;
}
function resolveSecretForExec(vault, name, ctx, protectToOwner) {
  const { name: normalized, stored } = startableSecret(vault, name, ctx, protectToOwner);
  const key = loadOrCreateKey(keyPath(vault, protectToOwner), protectToOwner);
  const value = decryptValue(key, stored);
  touchLastUsed(vault, normalized, ctx.now, protectToOwner);
  audit(vault, ctx, "secret_resolved_for_exec", normalized, { env_var: stored.env_var });
  return { name: normalized, env_var: stored.env_var, allow: stored.allow, value };
}
function startableSecret(vault, name, ctx, protectToOwner) {
  requireOwnerProtection(protectToOwner);
  assertVaultIdentityForWrite(vault);
  const file = readStore(vault, protectToOwner);
  const normalized = name.trim().toLowerCase();
  const stored = file.secrets[normalized];
  if (stored === undefined) {
    throw new Error(`unknown secret "${normalized}"`);
  }
  const refused = refusalHere(vault, normalized, stored, protectToOwner);
  if (refused !== null) {
    const { reason } = refused;
    audit(vault, ctx, "secret_exec_denied", normalized, { command: ctx.command, reason }, false);
    throw refused;
  }
  return { name: normalized, stored };
}
function resolveSecretReadOnly(vault, name, protectToOwner) {
  requireOwnerProtection(protectToOwner);
  const file = readStore(vault, protectToOwner);
  const normalized = name.trim().toLowerCase();
  const stored = file.secrets[normalized];
  if (stored === undefined) {
    throw new Error(`unknown secret "${normalized}"`);
  }
  if (!holdsValue(stored))
    throw new Error(notStoredBySet(normalized));
  const kp = keyPath(vault, protectToOwner);
  if (!existsSync15(kp))
    throw new SecretStoreKeyfileMissingError(kp);
  const key = loadOrCreateKey(kp, protectToOwner);
  return {
    name: normalized,
    env_var: stored.env_var,
    allow: stored.allow,
    value: decryptValue(key, stored)
  };
}
function unlockSecretKeyfile(vault, passphrase, ctx, protectToOwner) {
  requireOwnerProtection(protectToOwner);
  assertVaultIdentityForWrite(vault);
  const kp = keyPath(vault, protectToOwner);
  const wrapped = isEnvelopeFile(kp);
  if (wrapped) {
    unlockKeyfile(kp, passphrase);
  } else {
    withSecretsLock(vault, () => {
      if (!isEnvelopeFile(kp)) {
        wrapKeyfile(kp, passphrase, loadOrCreateKey(kp, protectToOwner), protectToOwner);
      }
    }, protectToOwner);
    unlockKeyfile(kp, passphrase);
  }
  audit(vault, ctx, "secret_unlocked", "keyfile", { keyfile_was_wrapped: wrapped });
}
function lockSecretKeyfile(vault, ctx, protectToOwner) {
  requireOwnerProtection(protectToOwner);
  assertVaultIdentityForWrite(vault);
  const kp = keyPath(vault, protectToOwner);
  if (!isEnvelopeFile(kp)) {
    throw new Error(`secret lock: the keyfile is not passphrase-wrapped, nothing to lock: ${kp}`);
  }
  clearHeldKey(kp);
  audit(vault, ctx, "secret_locked", "keyfile", {});
}
function storeLockedForThisProcess(vault, protectToOwner) {
  requireOwnerProtection(protectToOwner);
  const kp = keyPath(vault, protectToOwner);
  return isEnvelopeFile(kp) && heldUnlockedKey(kp) === null;
}
function unwrapSecretKeyfile(vault, passphrase, ctx, protectToOwner) {
  requireOwnerProtection(protectToOwner);
  assertVaultIdentityForWrite(vault);
  const kp = keyPath(vault, protectToOwner);
  if (!isEnvelopeFile(kp)) {
    throw new Error(`secret unwrap: the keyfile is not passphrase-wrapped, nothing to unwrap: ${kp}`);
  }
  unwrapKeyfileToRaw(kp, passphrase);
  clearHeldKey(kp);
  audit(vault, ctx, "secret_unwrapped", "keyfile", { keyfile_was_wrapped: true });
}
function custodyTargets(vault, protectToOwner) {
  requireOwnerProtection(protectToOwner);
  const targets = [
    [secretsDir(vault, protectToOwner), "directory"],
    [keyPath(vault, protectToOwner), "file"]
  ];
  if (existsSync15(storePath(vault, protectToOwner))) {
    targets.push([storePath(vault, protectToOwner), "file"]);
  }
  if (existsSync15(tokenStorePath(vault, protectToOwner))) {
    targets.push([tokenStorePath(vault, protectToOwner), "file"]);
  }
  return targets;
}
function confirmationBlocked(vault) {
  return machineRecordPath(vault, CONFIRMED_FILE) === null ? STATE_IN_BRAIN : null;
}
function holdsValue(entry) {
  return [entry?.ciphertext, entry?.iv, entry?.tag].every((part) => typeof part === "string");
}
function hasStoredForm(entry) {
  return holdsValue(entry) && typeof entry.env_var === "string" && Array.isArray(entry.allow) && entry.allow.every((pattern) => typeof pattern === "string");
}
function digestOf(name, { env_var, allow, ciphertext, iv, tag }) {
  return createHash13("sha256").update(JSON.stringify([name, env_var, allow, ciphertext, iv, tag])).digest("hex");
}
function readConfirmed(path) {
  const none = { version: CONFIRMED_SCHEMA_VERSION, places: {} };
  if (!existsSync15(path))
    return none;
  const text = readFileSync36(path, "utf8");
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    return none;
  }
  if (typeof parsed?.version === "number" && parsed.version > CONFIRMED_SCHEMA_VERSION) {
    throw new Error(`the confirmed secrets of this machine are from a newer version: ${path}`);
  }
  const holdsNames = (value) => typeof value === "object" && value !== null && !Array.isArray(value);
  const places = parsed?.places;
  if (parsed?.version !== CONFIRMED_SCHEMA_VERSION || !places || !holdsNames(places))
    return none;
  const whole = Object.entries(places).filter(([, names]) => holdsNames(names));
  return { ...none, places: Object.fromEntries(whole) };
}
function confirmedPlaces(vault, protectToOwner) {
  return [vault, secretsDir(vault, protectToOwner)].map(machineRecordKey);
}
function allWrittenHere(vault, protectToOwner) {
  return stateFolderBeganHere(vault, "secrets") && !existsSync15(join49(secretsDir(vault, protectToOwner), NOT_ALL_OURS_MARK));
}
function admitUnconfirmed(vault, now, protectToOwner) {
  requireOwnerProtection(protectToOwner);
  if (confirmationBlocked(vault) === null && allWrittenHere(vault, protectToOwner)) {
    const { secrets } = readStore(vault, protectToOwner);
    const formed = Object.entries(secrets).filter((entry) => hasStoredForm(entry[1]));
    recordConfirmed(vault, formed, now, protectToOwner);
  }
  const mark = join49(secretsDir(vault, protectToOwner), NOT_ALL_OURS_MARK);
  atomicWriteFileSync(mark, "", { mode: 384 });
}
function confirmationsOf(vault, protectToOwner) {
  const path = machineRecordPath(vault, CONFIRMED_FILE);
  if (path === null)
    return () => false;
  const places = confirmedPlaces(vault, protectToOwner);
  if (allWrittenHere(vault, protectToOwner))
    return () => true;
  const { places: recorded } = readConfirmed(path);
  return (name, entry) => {
    const digest = digestOf(name, entry);
    return places.some((place) => {
      const names = recorded[place];
      return names !== undefined && Object.hasOwn(names, name) && names[name]?.digest === digest;
    });
  };
}
function refusalHere(vault, name, entry, protectToOwner) {
  const formed = hasStoredForm(entry);
  if (formed && steersPrograms(entry.env_var))
    return steeringRefusal(name, entry.env_var);
  if (formed && confirmationsOf(vault, protectToOwner)(name, entry))
    return null;
  const blocked = confirmationBlocked(vault);
  return new SecretRefusedError(name, "not-confirmed", (vaultFlag) => {
    const remedy = !formed || !isValidSecretName(name) ? `it is ${NOT_STORED_BY_SET}` : blocked ?? `look at its variable and its commands with ${typed("list", vaultFlag)}; ` + confirmCall(name, vaultFlag);
    return `what secret ${JSON.stringify(name)} may start is not confirmed on this machine; ${remedy}`;
  });
}
function changeConfirmed(path, change) {
  withLocalLock(path, () => {
    const places = { ...readConfirmed(path).places };
    if (!change(places))
      return;
    const next = { version: CONFIRMED_SCHEMA_VERSION, places };
    atomicWriteFileSync(path, `${JSON.stringify(next, null, 2)}
`, { mode: 384 });
  });
}
function recordConfirmed(vault, entries, now, protectToOwner) {
  const path = machineRecordPath(vault, CONFIRMED_FILE);
  if (path === null || entries.length === 0)
    return () => {};
  const said = {
    confirmed_at: isoSecondAt({ nowMs: now.getTime() }),
    vault: machineRecordKey(vault)
  };
  const added = Object.fromEntries(entries.map(([name, entry]) => [name, { digest: digestOf(name, entry), ...said }]));
  const here = confirmedPlaces(vault, protectToOwner);
  let former = {};
  changeConfirmed(path, (places) => {
    former = { ...places };
    for (const place of here)
      places[place] = { ...places[place], ...added };
    return true;
  });
  return () => changeConfirmed(path, (places) => {
    for (const place of here) {
      const names = new Map(Object.entries(places[place] ?? {}));
      const had = new Map(Object.entries(former[place] ?? {}));
      for (const [name, { digest }] of Object.entries(added)) {
        if (names.get(name)?.digest !== digest)
          continue;
        const before = had.get(name);
        if (before === undefined)
          names.delete(name);
        else
          names.set(name, before);
      }
      places[place] = Object.fromEntries(names);
    }
    return true;
  });
}
function storeConfirmed(vault, file, entries, now, protectToOwner) {
  requireOwnerProtection(protectToOwner);
  const takeBack = recordConfirmed(vault, entries, now, protectToOwner);
  try {
    writeStore(vault, file, protectToOwner);
  } catch (error) {
    try {
      takeBack();
    } catch {}
    throw error;
  }
}
function forgetConfirmed(vault, name, protectToOwner) {
  const path = machineRecordToClear(vault, CONFIRMED_FILE);
  if (path === null || lstatSync17(path, { throwIfNoEntry: false }) === undefined)
    return;
  const here = confirmedPlaces(vault, protectToOwner);
  const own = machineRecordKey(vault);
  changeConfirmed(path, (places) => {
    let changed = false;
    for (const [place, names] of Object.entries(places)) {
      if (!Object.hasOwn(names, name))
        continue;
      if (!here.includes(place) && names[name]?.vault !== own)
        continue;
      const { [name]: _removed, ...left } = names;
      places[place] = left;
      changed = true;
    }
    return changed;
  });
}
function toMetadata(name, entry) {
  const stored = entry ?? {};
  return {
    name,
    env_var: stored.env_var,
    allow: stored.allow,
    created_at: stored.created_at,
    last_used_at: stored.last_used_at
  };
}
function readStore(vault, protectToOwner) {
  requireOwnerProtection(protectToOwner);
  const path = storePath(vault, protectToOwner);
  if (!existsSync15(path))
    return { version: SECRETS_SCHEMA_VERSION, secrets: {} };
  protectToOwner(path, "file");
  if (process.platform !== "win32") {
    try {
      if ((statSync33(path).mode & 511) !== 384)
        chmodSync6(path, 384);
    } catch (err) {
      protectToOwner.warn(`warning: could not re-apply owner-only mode to the secrets store: ` + `${path}: ${err instanceof Error ? err.message : String(err)}
`);
    }
  }
  const parsed = JSON.parse(readFileSync36(path, "utf8"));
  if (parsed === null || typeof parsed !== "object" || parsed.version !== SECRETS_SCHEMA_VERSION) {
    throw new Error(`secrets store is corrupt or from a newer version: ${path}`);
  }
  const secrets = parsed.secrets;
  if (secrets === null || typeof secrets !== "object" || Array.isArray(secrets)) {
    throw new Error(`secrets store is corrupt: ${path}`);
  }
  return {
    version: SECRETS_SCHEMA_VERSION,
    secrets: { ...secrets }
  };
}
function writeStore(vault, file, protectToOwner) {
  requireOwnerProtection(protectToOwner);
  loadOrCreateKey(keyPath(vault, protectToOwner), protectToOwner);
  const path = storePath(vault, protectToOwner);
  const tmp = `${path}.tmp`;
  writeFileSync8(tmp, JSON.stringify(file, null, 2) + `
`, { mode: 384 });
  renameWithRetry(tmp, path);
}
function touchLastUsed(vault, name, now, protectToOwner) {
  withSecretsLock(vault, () => {
    const file = readStore(vault, protectToOwner);
    const stored = file.secrets[name];
    if (stored === undefined || stored === null)
      return;
    writeStore(vault, {
      version: SECRETS_SCHEMA_VERSION,
      secrets: {
        ...file.secrets,
        [name]: { ...stored, last_used_at: isoSecondAt({ nowMs: now.getTime() }) }
      }
    }, protectToOwner);
  }, protectToOwner);
}
function audit(vault, ctx, action, name, details, ok = true) {
  appendAuditRecord(join49(brainDirsForWrite(vault).log, SECRET_CUSTODY_AUDIT_DIR), {
    timestamp: ctx.now.toISOString(),
    actor: ctx.agent,
    action,
    target: name,
    ok,
    details
  }, vault);
}
var SECRETS_SCHEMA_VERSION = 1, NOT_ALL_OURS_MARK = "not-all-written-here", CONFIRMED_FILE = "confirmed-secrets.json", CONFIRMED_SCHEMA_VERSION = 1, NAME_RE, ENV_VAR_RE, STEERING_PREFIXES, CREDENTIAL_SUFFIXES, STEERING_SUFFIXES, STEERING_NAMES, steeringVariableText = (envVar) => `the variable ${envVar} decides what programs load or start, so no secret is handed over in it; ` + "store the secret under another variable", typed = (words, vaultFlag) => `\`${commandForGivenConfig(`o2b brain secret ${words}${vaultFlag}`)}\``, SecretRefusedError, confirmCall = (name, vaultFlag) => `the owner confirms it with ${typed(`confirm ${name}`, vaultFlag)}`, NOT_STORED_BY_SET = 'not in a form that "secret set" stores; set it again', notStoredBySet = (name) => `secret ${JSON.stringify(name)} is ${NOT_STORED_BY_SET}`, STATE_IN_BRAIN;
var init_store = __esm(() => {
  init_fs_atomic();
  init_audit();
  init_audit_dirs();
  init_paths2();
  init_paths();
  init_vault_identity();
  init_value_cipher();
  init_crypto();
  init_envelope3();
  init_paths();
  init_owner_copy();
  init_machine_state();
  init_local_lock();
  init_path_constants();
  init_fs_lock();
  init_fs_atomic();
  NAME_RE = /^[a-z0-9][a-z0-9_-]*$/;
  ENV_VAR_RE = /^[A-Z_][A-Z0-9_]*$/;
  STEERING_PREFIXES = [
    ..."BASH_ BUN_ CARGO_BUILD_ CARGO_TARGET_ COR_PROFILER CORECLR_ DYLD_ GIT_ LD_ LUA_INIT".split(" "),
    ..."NPM_CONFIG_ PERL5 PYTHON XDG_".split(" ")
  ];
  CREDENTIAL_SUFFIXES = ["_TOKEN", "_PASSWORD", "_KEY", "_SECRET"];
  STEERING_SUFFIXES = "_ASKPASS _CMD _COMMAND _PAGER _EDITOR _BROWSER".split(" ");
  STEERING_NAMES = new Set([
    ..."PATH PATHEXT IFS CDPATH ENV SHELL SHELLOPTS BASHOPTS PS4 ZDOTDIR FPATH INPUTRC".split(" "),
    ..."COMSPEC SYSTEMROOT WINDIR PSMODULEPATH PSEXECUTIONPOLICYPREFERENCE".split(" "),
    ..."HOME USERPROFILE APPDATA LOCALAPPDATA PROGRAMDATA".split(" "),
    ..."GLIBC_TUNABLES GCONV_PATH LOCPATH HOSTALIASES".split(" "),
    ..."OPENSSL_CONF OPENSSL_MODULES OPENSSL_ENGINES".split(" "),
    ..."EDITOR VISUAL PAGER MANPAGER BROWSER LESS LESSOPEN LESSCLOSE".split(" "),
    ..."VIMINIT EXINIT RSYNC_RSH CVS_RSH SVN_SSH".split(" "),
    ..."NODE_OPTIONS NODE_PATH NODE_EXTRA_CA_CERTS NODE_REPL_EXTERNAL_MODULE".split(" "),
    ..."ELECTRON_RUN_AS_NODE YARN_YARN_PATH YARN_RC_FILENAME YARN_PLUGINS".split(" "),
    ..."PERLLIB RUBYOPT RUBYLIB RUBYSHELL GEM_HOME GEM_PATH BUNDLE_GEMFILE".split(" "),
    ..."PHPRC PHP_INI_SCAN_DIR LUA_PATH LUA_CPATH TCLLIBPATH UV_PYTHON".split(" "),
    ..."CLASSPATH JAVA_TOOL_OPTIONS _JAVA_OPTIONS JDK_JAVA_OPTIONS JAVA_OPTS JAVA_HOME".split(" "),
    ..."MAVEN_OPTS GRADLE_OPTS DOTNET_STARTUP_HOOKS COR_ENABLE_PROFILING".split(" "),
    ..."R_PROFILE R_PROFILE_USER R_ENVIRON R_ENVIRON_USER JULIA_LOAD_PATH".split(" "),
    ..."ERL_AFLAGS ERL_FLAGS ERL_ZFLAGS ERL_LIBS".split(" "),
    ..."CC CXX CPP LD AR GCC_EXEC_PREFIX COMPILER_PATH".split(" "),
    ..."MAKEFLAGS GNUMAKEFLAGS MFLAGS MAKEFILES GOFLAGS GOROOT TAR_OPTIONS".split(" "),
    ..."CARGO_HOME RUSTC RUSTC_WRAPPER RUSTC_WORKSPACE_WRAPPER RUSTFLAGS".split(" "),
    ..."CURL_HOME WGETRC OPEN_SECOND_BRAIN_CONFIG".split(" ")
  ]);
  SecretRefusedError = class SecretRefusedError extends Error {
    secret;
    reason;
    text;
    constructor(secret, reason, text) {
      super(text(""));
      this.secret = secret;
      this.reason = reason;
      this.text = text;
      this.name = "SecretRefusedError";
    }
    messageFor(vaultFlag) {
      return this.text(vaultFlag);
    }
  };
  STATE_IN_BRAIN = "the state folder of this machine lies inside the vault or the brain store, or the configured " + "place of that store is refused, so nothing can be confirmed here; move the folder out of there " + "(XDG_STATE_HOME, or LOCALAPPDATA on Windows), or correct store_root or " + "OPEN_SECOND_BRAIN_STORE_ROOT";
});

// src/openclaw/index.ts
init_config();
init_owner_acl();
import { definePluginEntry } from "openclaw/plugin-sdk/plugin-entry";

// src/core/egress/guard.ts
init_redactor();

// src/core/egress/literals.ts
var MIN_REDACTED_LITERAL_LENGTH = 8;
function sortedDistinctLiterals(values) {
  return [...new Set(values)].filter((value) => value.length >= MIN_REDACTED_LITERAL_LENGTH).sort((a, b) => b.length - a.length);
}

// src/core/egress/registry.ts
var EGRESS_REDACTION = Object.freeze({
  sharedRedactor: "shared_redactor",
  noVaultContent: "no_vault_content",
  unscannedNetworkPayload: "unscanned_network_payload"
});
var EGRESS_REDACTION_STATUSES = Object.freeze([
  EGRESS_REDACTION.sharedRedactor,
  EGRESS_REDACTION.noVaultContent,
  EGRESS_REDACTION.unscannedNetworkPayload
]);
var R = EGRESS_REDACTION;
var EGRESS_SITES = Object.freeze({
  "brain-bank-export": {
    id: "brain-bank-export",
    verb: "o2b brain bank-export",
    module: "src/cli/brain/verbs/bank-export.ts",
    redaction: R.sharedRedactor,
    reason: "the widest export in the tree: preferences, the page graph, page contracts and " + "the sources dashboard composed into one file. Redaction runs over the bundle " + "TREE and the JSON is serialised afterwards, so a note whose text happens to " + "contain a credential assignment cannot mangle the document's own quoting. A page " + "whose content_class carries the reserved prompt-derived value is left out of both " + "page sections - graph node and contract - and the omission is named on stderr; " + "--include-prompt-derived carries it back in. The sources dashboard is an aggregate " + "over signal records, carries no page text, and is not class-filtered."
  },
  "brain-graph-export": {
    id: "brain-graph-export",
    verb: "o2b brain graph-export",
    module: "src/cli/brain/verbs/graph-export.ts",
    redaction: R.sharedRedactor,
    reason: "carries no page body, but does carry every page title, path and typed-relation " + "target - a credential pasted into a title left through here verbatim. A page whose " + "content_class carries the reserved prompt-derived value has no node in the graph - " + "title, path and relations go with it - and the omission is named on stderr; " + "--include-prompt-derived carries it back in. Link and relation targets inside a " + "kept node are that page's own declared citations and are not rewritten."
  },
  "brain-okf-export": {
    id: "brain-okf-export",
    verb: "o2b brain okf-export",
    module: "src/cli/brain/verbs/okf-export.ts",
    redaction: R.sharedRedactor,
    reason: "the only export that carries page bodies VERBATIM, which is its interchange " + "contract and also why it is the widest leak by volume. The manifest is redacted " + "as a tree and `okf.json` re-serialised from it; the markdown files are redacted " + "as text. A bundle whose secrets were removed is no longer a lossless round-trip " + "of the vault, and the verb says so rather than implying otherwise. What it does NOT " + "do is filter by the informal privacy labels: a page carrying `private: true` in its " + "frontmatter exports in full, because the `<private>` region marker is this product's " + "only content-derived privacy primitive and these composers are content composers, " + "not visibility filters. What it DOES filter, since the content class shipped, is the " + "server-derived class itself: a page stamped content_class: prompt-derived is absent " + "from the manifest and no file is written for it, every omission is named on stderr, " + "and --include-prompt-derived carries the pages back in."
  },
  "brain-export": {
    id: "brain-export",
    verb: "o2b brain export",
    module: "src/cli/brain/verbs/export.ts",
    redaction: R.sharedRedactor,
    reason: "preference principles are free text an agent wrote, and the llms-txt form is " + "meant to be pasted into a foreign prompt - the destination least likely to be " + "read before it is shared. One entry covers all three of the verb's formats " + "because the census keys on the MODULE and the destination is declared once, in " + "the verb: the JSON and transcript forms are redacted as TREES and serialised " + "afterwards, llms-txt as text. What proves each branch scans is a per-handler " + "check in the census, not the guard-call count - counting guards against " + "DESTINATIONS is an inequality, and this module declares one destination against " + "three guards, so a fourth handler that scanned nothing would satisfy it. The " + "transcript form is the widest of the three by far - whole recorded " + "conversations with whichever runtime wrote them, which is where a key pasted " + "into a prompt actually lives. Its records are guarded ONE AT A TIME, so a " + "single oversized turn cannot put a machine's whole corpus past the scan window, " + "and a refusal names the conversation rather than the run - by its basename, " + "except when the basename is itself the secret-shaped identifier, where it is " + "named by runtime and start instant instead. The transcript branch is also the " + "one caller that passes `foreignIdentifiers`, because its `session_id` and " + "`turn_id` were named by the harness that wrote the transcript rather than by " + "this vault, so the guard's vendor-prefix-only rule for identifiers - an " + "argument about ids this build constructs - does not cover them. The formats " + "carry no page-classed material - the two preference forms serialise preference " + "rows, which never take the content-class stamp, and the transcript corpus is " + "runtime session logs, not vault pages - so the default content-class exclusion " + "has nothing to remove here; the transcript branch still does not apply it " + "SILENTLY: a record that carries the reserved class is omitted and named, and a " + "corpus the policy would empty is a refusal, never an empty file."
  },
  "config-export": {
    id: "config-export",
    verb: "o2b export-config",
    module: "src/cli/dispatch.ts",
    redaction: R.sharedRedactor,
    reason: "the machine-config snapshot an operator hands to someone else when reporting a " + "problem. It used a private copy that matched five substrings against KEY NAMES " + "and never inspected a value, so a credential stored under a name that copy did " + "not recognise was written out in full."
  },
  "brain-continuity-export": {
    id: "brain-continuity-export",
    verb: "o2b brain continuity export",
    module: "src/cli/brain/verbs/continuity.ts",
    redaction: R.sharedRedactor,
    reason: "was declared as covered by its read model, which was wrong in both directions. " + "The upstream call redacts at WRITE time with the redactor's DEFAULT options, so " + "`redactTokens` and `redactUrlCredentials` were both off and a vendor key, a bare " + "high-entropy token and a `user:pass@host` URL all left through here verbatim - " + "the two flags the export boundary exists to turn on. Write-time coverage also " + "says nothing about a record already on disk or appended by another writer, since " + "the read model never re-scans. The verb now scans what it READ, which answers " + "both, and gains the truncation refusal the other five already had. Continuity " + "records are structured events, not pages, and never take the content-class " + "stamp, so the default class exclusion removes nothing here."
  },
  "brain-explorer-export": {
    id: "brain-explorer-export",
    verb: "o2b brain explorer --export",
    module: "src/cli/brain/verbs/explorer.ts",
    redaction: R.sharedRedactor,
    reason: "a self-contained HTML file with the whole rule graph embedded as JSON: every " + "preference and retired principle verbatim, plus each one's topic, scope and " + "provenance counts. It is the export most likely to be handed to a person rather " + "than a program - it opens in a browser - and it was the one export that never " + "scanned anything. Redaction runs over the graph TREE before the template " + "substitution, so a principle whose text contains a quote cannot disturb the " + "document. The label rule holds here too: a preference is not withheld for carrying " + "a `private` tag, because the `<private>` region marker is the only content-derived " + "privacy primitive in this product. The content-class default removes nothing here " + "either: preferences and retired principles are operator-curated rows and never " + "take the prompt-derived stamp, which is written by note creation, the session " + "import and the report writers only."
  },
  "brain-knowledge-pack-export": {
    id: "brain-knowledge-pack-export",
    verb: "o2b brain knowledge-pack export",
    module: "src/cli/brain/verbs/knowledge-pack.ts",
    redaction: R.sharedRedactor,
    reason: "a selected subset - preference principles and page bodies verbatim - built to be " + "handed to someone else, so it is the one export that also filters by LABEL before " + "it scans: a page declaring `visibility:`, an entry carrying `owner:`, an " + "unreviewed `OKF Review/` candidate, and - since the content class shipped - a page " + "stamped content_class: prompt-derived are blocked and named, never written. What is " + "carried is redacted as a tree (OKF manifest, preference rows) and as text (pages) " + "BEFORE the pack is sealed, so the sha256 table hashes the bytes that left and a " + "recipient's integrity check verifies the redacted copy, not the vault. Preference " + "rows leave without their evidence links and rendered body."
  },
  "brain-secret-bundle-export": {
    id: "brain-secret-bundle-export",
    verb: "o2b brain secret export",
    module: "src/cli/brain/verbs/secret.ts",
    redaction: R.sharedRedactor,
    reason: "the operator-named file carries every stored credential value RE-ENCRYPTED " + "under a passphrase-derived key, so the shared guard runs over the bundle's " + "METADATA INVENTORY and never over the wrapped values, whose base64 bodies a " + "structural scan could only mangle. The inventory is scanned as an ARRAY of " + "entries - a name like `api-key` as a mapping KEY is the redactor's credential-" + "assignment shape and would replace the whole entry - and the KDF block is " + "excluded, because its random salt is exactly the high-entropy shape the token " + "pass exists to catch. Allow patterns are free text and scan in full; a " + "REWRITTEN entry name or env-var mapping refuses the export, since an " + "identifier is never rewritten into the file that has to carry it. What the " + "status does NOT claim: the file's secrecy is exactly the passphrase's " + "strength against offline guessing wherever the file travels."
  },
  "search-embedding-openai-compat": {
    id: "search-embedding-openai-compat",
    verb: "o2b search index (embedding provider)",
    module: "src/core/search/embeddings/openai-compat.ts",
    redaction: R.unscannedNetworkPayload,
    reason: "the largest and most continuous egress in this product: the BODY of every indexed " + "chunk that may leave the machine is POSTed to whichever endpoint the operator " + "configured, and nothing scans it for secrets. An endpoint on another machine gets " + "no text of a private page, of a page whose visibility cannot be told, of the logs, " + "digests and store records, of a `<private>` region, or of a page that repeats one of " + "these: the indexer leaves those out " + "before it asks for a vector. A loopback endpoint gets every chunk. It is declared unscanned rather than wired to the " + "guard because redaction here would corrupt the thing being built - a vector " + "computed over a placeholder is a vector for the placeholder, so the chunk would " + "come back unfindable while the index reported success, which is a silent failure " + "where this one is at least a stated exposure. The controls that do exist are " + "the operator's: semantic search is off until an endpoint and a key are configured, " + "and the endpoint is whichever host they name, including a local one. The request " + "also carries any extra body fields the operator declared in `embedding_extra_body`, " + "verbatim, next to the owned model, input and encoding fields."
  },
  "search-embedding-zeroentropy": {
    id: "search-embedding-zeroentropy",
    verb: "o2b search index (zeroentropy provider)",
    module: "src/core/search/embeddings/zeroentropy.ts",
    redaction: R.unscannedNetworkPayload,
    reason: "the same chunk bodies as the OpenAI-compatible provider, private text left out the " + "same way, to a second vendor's embed endpoint under the same operator-configured base URL. Listed separately " + "rather than folded into one 'embedding' entry because the census keys on the " + "module, and a provider that stops being reachable from the resolver would " + "otherwise leave a declaration covering a path nobody can find."
  },
  "search-rerank-cross-encoder": {
    id: "search-rerank-cross-encoder",
    verb: "o2b search query --rerank",
    module: "src/core/search/rerank/cross-encoder.ts",
    redaction: R.unscannedNetworkPayload,
    reason: "sends the QUERY plus the candidate documents to a rerank endpoint, so it carries " + "vault text the embedding path may never have seen - the top-of-pool bodies of the " + "current result set, chosen by relevance to what the operator just asked. Unscanned " + "for the same reason as the embedding path: a reranker scoring placeholders returns " + "an order computed over text nobody wrote."
  },
  "decision-model-systemone": {
    id: "decision-model-systemone",
    verb: "decision_model_uses (for example o2b search query with search_rerank_kind: decision-model)",
    module: "src/core/decision-model/systemone.ts",
    redaction: R.sharedRedactor,
    reason: "the optional decision-model route: a masked, clipped state (for a rerank, the QUERY " + "plus the top candidate passages as P0..Pn) and the question texts, POSTed to the " + "operator's configured `/v1/systemone` endpoint. Unlike the embedding and rerank " + "paths it IS scanned: a judgment over a redacted passage is still a usable judgment, " + "so the whole body passes the shared guard and a refusal sends nothing. Pages whose " + "visibility carries the reserved `private` token, or cannot be resolved, never enter " + "the state, and `<private>` regions are stripped first. The same module sends the " + "Vercel AI Gateway `/v1/evaluate` variant (`vercel-evaluate.ts` only renames fields) " + "and the self-hosted `laya` / `openjev` presets, which default to a loopback base URL " + "where nothing leaves the machine. Off unless the operator enables it in machine " + "config AND the named key variable is set (a loopback self-hosted server needs no " + "key); a vault can opt out."
  },
  "decision-model-llm-emulation": {
    id: "decision-model-llm-emulation",
    verb: "decision_model_uses with decision_model_provider: llm-emulation",
    module: "src/core/decision-model/llm-emulation.ts",
    redaction: R.sharedRedactor,
    reason: "the optional, uncalibrated decision emulation: the same masked, clipped state and " + "question texts as the `/v1/systemone` route, POSTed as a chat completion to the " + "operator's OpenAI-compatible endpoint, which asks a GENERATIVE model for " + "probabilities only. The state and questions pass the shared guard before the body " + "is built and a refusal sends nothing; the state is fenced as untrusted content. " + "Never selected implicitly and never a fallback: it runs only when the operator names " + "this provider, every record is `calibrated: false`, and `enforce` is refused unless " + "`decision_model_allow_uncalibrated` is true."
  },
  "decision-model-converse": {
    id: "decision-model-converse",
    verb: "decision_model_uses with decision_model_provider: converse",
    module: "src/core/decision-model/converse.ts",
    redaction: R.sharedRedactor,
    reason: "the optional decision-model route through a bearer-authenticated gateway that speaks " + "the Bedrock-style Converse protocol: the same masked, clipped state and question texts " + "as every decision route, POSTed as a chat-shaped request to the operator's configured " + "gateway. The state and questions pass the shared guard before the body is built and a " + "refusal sends nothing; the state is fenced as untrusted content because the mapping is " + "chat-shaped, and the scan carries the resolved bearer key as a literal so a value that " + "leaked into vault text cannot ride along with the credential it would otherwise meet. " + "Off unless the operator enables it in machine config AND the named key variable is " + "set; a vault can opt out."
  },
  "brain-telegram-capture": {
    id: "brain-telegram-capture",
    verb: "o2b brain telegram-run",
    module: "src/core/sources/capture/telegram-capture.ts",
    redaction: R.unscannedNetworkPayload,
    reason: "POSTs reply text to the Telegram Bot API, and the `/catchup` reply is composed " + "from vault content. The transport is built only by the CLI runner verb, so an " + "install that never starts the runner never reaches this path at all - which is " + "why it is a declared narrow exposure rather than a guard call: the bytes are a " + "chat message the operator asked to be sent, and refusing to send one because it " + "quotes a credential-shaped string would break the surface without protecting a " + "destination the operator did not already choose."
  },
  "research-external-fetch": {
    id: "research-external-fetch",
    verb: "o2b brain research",
    module: "src/core/sources/research/external-fetch.ts",
    redaction: R.unscannedNetworkPayload,
    reason: "the one transport every research provider's POST goes through, which is why it is " + "declared here rather than at the provider modules that name the endpoints and " + "never call the network themselves. What leaves is an agent-composed search query, " + "not a page body, and the path is key-gated: with no key configured every call is " + "a typed `disabled` error, so an install that never sets one has no egress here."
  },
  "brain-board-export": {
    id: "brain-board-export",
    verb: "o2b brain board export",
    module: "src/cli/brain/verbs/board.ts",
    redaction: R.sharedRedactor,
    reason: "the task board's snapshot export of a slice, as text, JSON or CSV, to standard output " + "or to the path `--out` names. Every card is a record of this machine's private " + "partition, so the file carries private cards by design and the verb says so; what the " + "guard adds is the secret scan: the one projection `show` computes is redacted as a TREE " + "and the export is rendered from it afterwards, so a credential pasted into a card title " + "leaves as the placeholder and cannot disturb the CSV or JSON quoting. The store keeps the " + "title as written. The MCP tool returns the export in its answer only and names no " + "destination."
  },
  "install-adapter-out": {
    id: "install-adapter-out",
    verb: "o2b install --out",
    module: "src/cli/install/install.ts",
    redaction: R.noVaultContent,
    reason: "writes an adapter configuration rendered from install templates plus the " + "resolved config path. It reads no vault note and composes no vault content, so " + "there is no vault payload to scan. In population only because it names a " + "destination, which is the syntactic rule the census uses on purpose - deciding " + "'is this vault content' is what this entry is for, not what the sweep should " + "guess."
  }
});

// src/core/egress/guard.ts
var EGRESS_OUTCOME = Object.freeze({
  released: "released",
  refusedScanTruncated: "refused_scan_truncated",
  refusedSecretIdentifier: "refused_secret_identifier"
});
var EGRESS_OUTCOMES = Object.freeze([
  EGRESS_OUTCOME.released,
  EGRESS_OUTCOME.refusedScanTruncated,
  EGRESS_OUTCOME.refusedSecretIdentifier
]);
var EGRESS_REDACTION_OPTIONS = Object.freeze({
  redactTokens: true,
  redactUrlCredentials: true
});
var SCAN_WINDOW_MIB = MAX_REDACTOR_INPUT / (1024 * 1024);
function composeRedactionOptions(policy) {
  return {
    ...EGRESS_REDACTION_OPTIONS,
    ...policy.foreignIdentifiers === true ? { foreignIdentifiers: true } : {},
    ...policy.resolvedLiterals === undefined ? {} : { literals: sortedDistinctLiterals(policy.resolvedLiterals) }
  };
}
function redactConfigMapping(data, policy = {}) {
  return redactStructured(data, composeRedactionOptions(policy)).value;
}

// src/core/brain/secrets/secret-resolver.ts
init_paths();
init_paths();
import { existsSync as existsSync16 } from "node:fs";

// src/core/brain/secrets/secret-ref.ts
init_paths();
function resolveSecretReference(value, provider = process.env) {
  const ref = parseSecretReference(value);
  if (!ref) {
    throw new SecretReferenceError(`invalid secret reference: ${value}`, value);
  }
  const resolved = provider[ref.name];
  if (!resolved) {
    throw new SecretReferenceError(`missing secret provider value: ${ref.name}`, ref.name);
  }
  return resolved;
}

// src/core/brain/secrets/secret-resolver.ts
init_paths();
var custodyStoreModule;
function custodyStore() {
  if (custodyStoreModule === undefined) {
    custodyStoreModule = (init_store(), __toCommonJS(exports_store));
  }
  return custodyStoreModule;
}
function storeValue(vault, name, protectToOwner) {
  if (vault === null)
    return;
  const held = custodyStore().listSecrets(vault, protectToOwner).some((meta) => meta.name === name);
  if (!held)
    return;
  return custodyStore().resolveSecretReadOnly(vault, name, protectToOwner).value;
}
function secretProvider(vault, protectToOwner) {
  requireOwnerProtection(protectToOwner);
  const env = process.env;
  return new Proxy(env, {
    get(_target, prop) {
      if (typeof prop !== "string")
        return;
      return storeValue(vault, storeSecretName(prop), protectToOwner) ?? env[prop];
    },
    has(_target, prop) {
      if (typeof prop !== "string")
        return Reflect.has(env, prop);
      return storeValue(vault, storeSecretName(prop), protectToOwner) !== undefined || Reflect.has(env, prop);
    }
  });
}
function resolveNamedSecret(vault, value, protectToOwner) {
  requireOwnerProtection(protectToOwner);
  if (!isSecretReferenceValue(value))
    return value;
  return resolveSecretReference(value.trim(), secretProvider(vault, protectToOwner));
}
function resolvedSecretLiterals(vault, configData, protectToOwner) {
  requireOwnerProtection(protectToOwner);
  const store = custodyStore();
  let held;
  try {
    held = store.listSecrets(vault, protectToOwner);
  } catch {
    return [];
  }
  const heldNames = new Set(held.map((meta) => meta.name));
  const out = [];
  if (held.length > 0 && existsSync16(store.keyPath(vault, protectToOwner))) {
    for (const meta of held) {
      try {
        out.push(store.resolveSecretReadOnly(vault, meta.name, protectToOwner).value);
      } catch {}
    }
  }
  out.push(...envReferenceLiterals(configData, heldNames));
  return out;
}
function envReferenceLiterals(data, heldNames) {
  const out = [];
  for (const value of Object.values(data)) {
    const ref = parseSecretReference(value);
    if (!ref)
      continue;
    if (heldNames.has(storeSecretName(ref.name)))
      continue;
    const envValue = process.env[ref.name];
    if (envValue !== undefined)
      out.push(envValue);
  }
  return out;
}

// src/core/vault-presence.ts
init_fs_utils();
function vaultUnexaminable(vault, err) {
  const reason = err?.message ?? String(err);
  return {
    error: `cannot determine whether the vault directory ${vault} exists: ${reason}. ` + "It is NOT reported as absent - a path that cannot be examined is not a " + "path that is not there; make it and every parent directory traversable " + "(chmod u+rx), or set VAULT_DIR to a vault this process can read."
  };
}
function probeVaultDirectory(vault) {
  try {
    return { present: statOrAbsent(vault)?.isDirectory() === true, unexaminable: null };
  } catch (err) {
    return { present: false, unexaminable: vaultUnexaminable(vault, err) };
  }
}

// src/core/doctor.ts
init_connection_context();

// src/core/install/launcher-check.ts
import { lstatSync as lstatSync21, readFileSync as readFileSync38 } from "node:fs";
import { join as join54 } from "node:path";

// src/core/install/installed-version.ts
import {
  closeSync as closeSync22,
  constants as constants9,
  fstatSync as fstatSync15,
  lstatSync as lstatSync18,
  opendirSync,
  openSync as openSync17,
  readSync as readSync11,
  realpathSync as realpathSync13
} from "node:fs";
import { basename as basename21, dirname as dirname33, isAbsolute as isAbsolute17, join as join51, relative as relative16, resolve as resolve33 } from "node:path";

// src/core/install/origin.ts
import { readFileSync as readFileSync37, realpathSync as realpathSync12 } from "node:fs";
import { dirname as dirname32, join as join50, resolve as resolve32 } from "node:path";
import { fileURLToPath as fileURLToPath2 } from "node:url";
var RUNNER_CACHE_PATHS = [["_npx"], ["install", "cache"]];
function pathSegments(root) {
  return root.replaceAll("\\", "/").split("/").filter(Boolean).map((part) => part.toLowerCase());
}
function hasSequence(parts, sequence) {
  return parts.some((part, index) => sequence.every((value, offset) => parts[index + offset] === value));
}
function underPluginCache(root) {
  return hasSequence(pathSegments(root), ["plugins", "cache"]);
}
function classifyOrigin(root) {
  const parts = pathSegments(root);
  if (RUNNER_CACHE_PATHS.some((sequence) => hasSequence(parts, sequence)))
    return "runner-cache";
  if (underPluginCache(root))
    return "plugin-cache";
  if (parts.at(-2) === "node_modules")
    return "registry";
  return "checkout";
}
function packageRootFrom(start) {
  let current = resolve32(start);
  while (true) {
    try {
      const manifest = JSON.parse(readFileSync37(join50(current, "package.json"), "utf8"));
      if (manifest.name === "open-second-brain")
        return realpathSync12(current);
    } catch {}
    const parent = dirname32(current);
    if (parent === current)
      throw new Error("Could not locate the Open Second Brain package root");
    current = parent;
  }
}
function installOrigin() {
  const root = packageRootFrom(dirname32(fileURLToPath2(import.meta.url)));
  const manifest = JSON.parse(readFileSync37(join50(root, "package.json"), "utf8"));
  if (typeof manifest.version !== "string")
    throw new Error("Open Second Brain package version is missing");
  return { kind: classifyOrigin(root), root, version: manifest.version };
}

// src/core/install/installed-version.ts
init_text();
init_text();
var PACKAGE_NAME = "open-second-brain";
var RECORD_NAME = "installed_plugins.json";
var RECORD_MAX_BYTES = 1024 * 1024;
var MANIFEST_MAX_BYTES = 1024 * 1024;
var RECORD_TEXTS = {
  missing: "does not exist",
  unreadable: "cannot be read",
  link: "is a symbolic link",
  "not-a-file": "is not a regular file",
  owner: "is owned by another user",
  "others-writable": "can be written by others",
  group: "can be written by a group that is not the user's primary group",
  "too-large": "is larger than 1 MiB",
  unparsable: "does not parse",
  "no-entry": "names no installed version of Open Second Brain in the plugin cache"
};
var FOLDER_TEXTS = {
  missing: "does not exist",
  link: "is not a direct child of its plugin folder once every link is resolved",
  "not-a-version": "is not named as a version",
  manifest: "holds no package.json naming Open Second Brain at the folder's own version",
  "manifest-link": "holds a package.json that is a symbolic link",
  owner: "is owned by another user"
};
function recordReasonText(reason, path) {
  return `the install record ${path} ${RECORD_TEXTS[reason]}`;
}
function versionFolderReasonText(reason, path) {
  return `${path} ${FOLDER_TEXTS[reason]}`;
}
var posix17 = process.platform !== "win32";
function processUid() {
  if (!posix17)
    return null;
  return typeof process.geteuid === "function" ? process.geteuid() : null;
}
function processGid() {
  if (!posix17)
    return null;
  return typeof process.getegid === "function" ? process.getegid() : null;
}
function identityOf2(options) {
  return options?.identity ?? { uid: processUid(), gid: processGid() };
}
function ownedByUser(stat, identity) {
  return identity.uid === null || stat.uid === identity.uid;
}
function realPath(path) {
  try {
    return realpathSync13(path);
  } catch {
    return null;
  }
}
function manifestVersionOf(text) {
  try {
    const manifest = JSON.parse(text);
    return manifest.name === PACKAGE_NAME && typeof manifest.version === "string" ? manifest.version : null;
  } catch {
    return null;
  }
}
var NO_FOLLOW4 = constants9.O_NOFOLLOW ?? 0;
var NO_WAIT = constants9.O_NONBLOCK ?? 0;
function readSeenFile(path, seen, maxBytes = RECORD_MAX_BYTES) {
  let fd;
  try {
    fd = openSync17(path, constants9.O_RDONLY | NO_FOLLOW4 | NO_WAIT);
  } catch {
    return null;
  }
  try {
    const opened = fstatSync15(fd);
    if (!opened.isFile())
      return null;
    if (posix17 && (opened.ino !== seen.ino || opened.dev !== seen.dev))
      return null;
    if (opened.size > maxBytes)
      return null;
    const buffer = Buffer.alloc(maxBytes + 1);
    let length = 0;
    while (length < buffer.length) {
      const read = readSync11(fd, buffer, length, buffer.length - length, length);
      if (read === 0)
        break;
      length += read;
    }
    return length > maxBytes ? null : buffer.subarray(0, length).toString("utf8");
  } catch {
    return null;
  } finally {
    closeSync22(fd);
  }
}
function trustedManifestVersion(real, identity) {
  const path = join51(real, "package.json");
  let seen;
  try {
    seen = lstatSync18(path);
  } catch {
    return { reason: "manifest" };
  }
  if (seen.isSymbolicLink())
    return { reason: "manifest-link" };
  if (!seen.isFile())
    return { reason: "manifest" };
  if (posix17 && !ownedByUser(seen, identity))
    return { reason: "owner" };
  const text = readSeenFile(path, seen, MANIFEST_MAX_BYTES);
  const version = text === null ? null : manifestVersionOf(text);
  return version === null ? { reason: "manifest" } : { version };
}
function trustedFolderVersion(folder, pluginFolder, identity) {
  const realPlugin = realPath(pluginFolder);
  const real = realPath(folder);
  if (realPlugin === null || real === null)
    return { reason: "missing" };
  if (dirname33(real) !== realPlugin)
    return { reason: "link" };
  if (parseVersion(basename21(real)) === null)
    return { reason: "not-a-version" };
  if (posix17) {
    try {
      if (!ownedByUser(lstatSync18(real), identity))
        return { reason: "owner" };
    } catch {
      return { reason: "missing" };
    }
  }
  const manifest = trustedManifestVersion(real, identity);
  return "reason" in manifest ? manifest : { real, version: manifest.version };
}
function checkVersionFolder(folder, pluginFolder, options) {
  const found = trustedFolderVersion(folder, pluginFolder, identityOf2(options));
  if ("reason" in found)
    return { folder, version: null, trusted: false, reason: found.reason };
  const name = basename21(found.real);
  if (found.version !== name) {
    return { folder, version: null, trusted: false, reason: "manifest" };
  }
  return { folder, version: name, trusted: true, reason: null };
}
function ownFolderVersion(own, pluginFolder, identity) {
  const found = trustedFolderVersion(own, pluginFolder, identity);
  if ("reason" in found || parseVersion(found.version) === null)
    return null;
  return found.version;
}
function locateCache(root) {
  const real = realPath(root) ?? resolve33(root);
  const parts = real.replaceAll("\\", "/").split("/").filter(Boolean);
  let found = -1;
  for (let index = 0;index + 1 < parts.length; index += 1) {
    if (parts[index]?.toLowerCase() === "plugins" && parts[index + 1]?.toLowerCase() === "cache") {
      found = index;
    }
  }
  if (found === -1 || parts.length !== found + 5)
    return null;
  let home = real;
  for (let level = 0;level < 5; level += 1)
    home = dirname33(home);
  const [marketplace, plugin, folder] = parts.slice(found + 2);
  return {
    home,
    marketplace,
    plugin,
    folder,
    pluginFolder: dirname33(real),
    recordPath: join51(home, "plugins", RECORD_NAME),
    key: `${plugin}@${marketplace}`
  };
}
function unusableRecord(location, layout, reason) {
  const path = location?.recordPath ?? null;
  return {
    layout,
    path,
    key: location?.key ?? null,
    usable: false,
    reason,
    text: reason !== null && path !== null ? recordReasonText(reason, path) : null,
    entries: [],
    skipped: []
  };
}
function absoluteProjectPath(path) {
  return posix17 ? isAbsolute17(path) : /^(?:[A-Za-z]:[\\/]|[\\/]{2}[^\\/])/.test(path);
}
function entryScope(value) {
  return value === "user" || value === "project" || value === "local" ? value : null;
}
function readInstallRecord(root, options) {
  const identity = identityOf2(options);
  const location = locateCache(root);
  if (location === null) {
    return unusableRecord(null, underPluginCache(root) ? "cache-other-shape" : "other", null);
  }
  const { recordPath, pluginFolder } = location;
  let stat;
  try {
    stat = lstatSync18(recordPath);
  } catch (error) {
    return unusableRecord(location, "plugin-cache", error.code === "ENOENT" ? "missing" : "unreadable");
  }
  if (stat.isSymbolicLink())
    return unusableRecord(location, "plugin-cache", "link");
  if (!stat.isFile())
    return unusableRecord(location, "plugin-cache", "not-a-file");
  if (posix17) {
    if (!ownedByUser(stat, identity))
      return unusableRecord(location, "plugin-cache", "owner");
    if ((stat.mode & 2) !== 0)
      return unusableRecord(location, "plugin-cache", "others-writable");
    if ((stat.mode & 16) !== 0 && identity.gid !== null && stat.gid !== identity.gid) {
      return unusableRecord(location, "plugin-cache", "group");
    }
  }
  if (stat.size > RECORD_MAX_BYTES)
    return unusableRecord(location, "plugin-cache", "too-large");
  const text = readSeenFile(recordPath, stat);
  if (text === null)
    return unusableRecord(location, "plugin-cache", "unreadable");
  if (Buffer.byteLength(text) > RECORD_MAX_BYTES)
    return unusableRecord(location, "plugin-cache", "too-large");
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    return unusableRecord(location, "plugin-cache", "unparsable");
  }
  const plugins = parsed?.plugins;
  const list = typeof plugins === "object" && plugins !== null ? plugins[location.key] : undefined;
  if (!Array.isArray(list))
    return unusableRecord(location, "plugin-cache", "no-entry");
  const own = realPath(root);
  const entries = [];
  const skipped = [];
  for (const item of list) {
    if (typeof item !== "object" || item === null)
      continue;
    const { scope, projectPath, installPath } = item;
    const kind = entryScope(scope);
    if (kind === null || typeof installPath !== "string")
      continue;
    if (kind !== "user" && (typeof projectPath !== "string" || !absoluteProjectPath(projectPath)))
      continue;
    const check = checkVersionFolder(installPath, pluginFolder, options);
    let version = null;
    if (check.trusted && check.version !== null) {
      version = check.version;
    } else if (own !== null && realPath(installPath) === own) {
      version = ownFolderVersion(own, pluginFolder, identity);
    }
    if (version === null) {
      if (check.reason !== null)
        skipped.push({
          path: installPath,
          reason: check.reason,
          text: versionFolderReasonText(check.reason, installPath)
        });
      continue;
    }
    entries.push({
      scope: kind,
      projectPath: kind === "user" ? null : realPath(projectPath) ?? resolve33(projectPath),
      installPath: realPath(installPath) ?? resolve33(installPath),
      version
    });
  }
  if (entries.length === 0) {
    return { ...unusableRecord(location, "plugin-cache", "no-entry"), skipped };
  }
  return {
    layout: "plugin-cache",
    path: recordPath,
    key: location.key,
    usable: true,
    reason: null,
    text: null,
    entries,
    skipped
  };
}
function higherVersion(current, next) {
  const order = compareVersions(next.version, current.version);
  return order !== null && order > 0 ? next : current;
}
function machineEntry(record) {
  let best = null;
  for (const entry of record.entries) {
    if (entry.scope !== "user")
      continue;
    if (best === null || higherVersion(best, entry) === entry)
      best = entry;
  }
  return best;
}

// src/core/install/launcher-check.ts
init_paths();

// src/core/install/launcher-layout.ts
init_paths();
init_fs();
import { existsSync as existsSync17, lstatSync as lstatSync19, realpathSync as realpathSync14 } from "node:fs";
import { join as join52, relative as relative17, resolve as resolve34 } from "node:path";
var CLI_NAMES = ["o2b", "o2b-hook", "o2b-mcp", "vault-log"];
var LATER_CLI_NAMES = new Set(["o2b-mcp"]);
var LAUNCHER_FORMAT = 2;
var LAUNCHER_DIR_NAME = "launcher";
var POINTER_NAME = "pointer";
var POINTER_MAX_BYTES = 4096;
var LAUNCHER_FILE_MAX_BYTES = 64 * 1024;
var FORMAT_LINE_RE = /^(?:#|rem) open-second-brain launcher format (\d+)\./;
function within(ancestor, path) {
  const rel = relative17(ancestor, path);
  return rel === "" || !rel.startsWith("..") && !rel.startsWith("/") && !/^[A-Za-z]:/.test(rel);
}
function samePath3(a, b) {
  const left = resolve34(a);
  const right = resolve34(b);
  return process.platform === "win32" ? left.toLowerCase() === right.toLowerCase() : left === right;
}
function realOrResolved2(path) {
  try {
    return realpathSync14(path);
  } catch {
    return resolve34(path);
  }
}
function holdsCachePair(path) {
  return underPluginCache(path);
}
function launcherDir(dirs) {
  const dir = join52(dataBaseDir(dirs), APP_DIR_NAME, LAUNCHER_DIR_NAME);
  return holdsCachePair(dir) ? null : dir;
}
function scriptOf(root, name, platform) {
  return join52(root, "scripts", launcherFileName(name, platform));
}
function launcherFileName(name, platform) {
  return isWindows({ platform }) ? `${name}.cmd` : name;
}
var POSIX_LINE = "Open Second Brain: the version this launcher names is not installed (%s); " + "start a session of the installed version or run its scripts/o2b install-cli";
var WINDOWS_LINE = "Open Second Brain: the version this launcher names is not installed; " + "start a session of the installed version or run its scripts\\o2b.cmd install-cli";
var POSIX_UNSAFE_LINE = "Open Second Brain: this launcher's folder or pointer could be changed by another user, " + "so it runs nothing; run the installed version's scripts/o2b install-cli to repair it";
function pointerProblem(text, platform) {
  if (Buffer.byteLength(text) > POINTER_MAX_BYTES)
    return `is longer than ${POINTER_MAX_BYTES} bytes`;
  const windows = isWindows({ platform });
  let line;
  if (windows) {
    const end = /\r\n|\n/.exec(text);
    line = end === null ? text : text.slice(0, end.index);
    if (end !== null && text.slice(end.index + end[0].length) !== "") {
      return "does not hold exactly one line";
    }
  } else {
    const end = text.indexOf(`
`);
    if (end !== text.length - 1)
      return "does not hold exactly one line";
    line = text.slice(0, end);
  }
  const absolute = line.startsWith("/") || /^[A-Za-z]:[\\/]/.test(line) || /^\\\\[^\\]/.test(line);
  if (!absolute)
    return "is not an absolute path";
  if (/[\x00-\x1f\x7f]/.test(line))
    return "holds a control character";
  if (/["']/.test(line))
    return "holds a quote";
  if (windows && /[%!^&|<>]/.test(line))
    return "holds a character cmd.exe would act on";
  return null;
}
function pointerPath(text, platform) {
  return pointerProblem(text, platform) === null ? text.replace(/\r?\n$/, "") : null;
}
function header(platform) {
  const lead = isWindows({ platform }) ? "rem" : "#";
  return `${lead} open-second-brain launcher format ${LAUNCHER_FORMAT}. Written by o2b install-cli and the session start; edits are overwritten.`;
}
var POSIX_SAY = `say() { printf '%s\\n' "$1" >&2; }`;
function posixBody(name) {
  const last = name === "o2b-hook" ? "exit 0" : "exit 127";
  return [
    "#!/usr/bin/env bash",
    header("linux"),
    "set -u",
    'self=$(realpath -- "${BASH_SOURCE[0]}") || exit 127',
    "dir=${self%/*}",
    "pointer=$dir/pointer",
    'root=""',
    'note="no pointer"',
    'unsafe=""',
    POSIX_SAY,
    'mode_of() { stat -c %a -- "$1" 2>/dev/null || stat -f %Lp -- "$1" 2>/dev/null; }',
    "if [[ -L $pointer ]]; then",
    "  unsafe=1",
    "elif [[ -f $pointer && ( $EUID -eq 0 || ( -O $dir && -O $pointer ) ) ]]; then",
    '  dir_mode=$(mode_of "$dir")',
    '  pointer_mode=$(mode_of "$pointer")',
    "  if [[ $dir_mode =~ ^[0-7]{3,4}$ && $pointer_mode =~ ^[0-7]{3,4}$ ]] && (( (8#$dir_mode & 8#022) == 0 && (8#$pointer_mode & 8#022) == 0 )); then",
    '    IFS= read -r root < "$pointer" || root=""',
    '    bytes=$(printf "%s" "$root" | wc -c)',
    '    if [[ $root != /* ]] || (( bytes > 4096 || $(wc -c < "$pointer") != bytes + 1 )); then',
    '      root=""',
    '      note="an unusable pointer"',
    "    fi",
    "    case $root in",
    `      *[[:cntrl:]]*|*'"'*|*"'"*) root=""; note="an unusable pointer" ;;`,
    "    esac",
    "  else",
    "    unsafe=1",
    "  fi",
    "fi",
    "if [[ -n $unsafe ]]; then",
    `  say "${POSIX_UNSAFE_LINE}"`,
    `  ${last}`,
    "fi",
    `if [[ -n $root && -x $root/scripts/${name} ]]; then exec "$root/scripts/${name}" "$@"; fi`,
    `say "$(printf '${POSIX_LINE}' "\${root:-$note}")"`,
    last,
    ""
  ].join(`
`);
}
function windowsBody(name) {
  const last = name === "o2b-hook" ? "exit /b 0" : "exit /b 9009";
  const deny = ["QUOTE", "BANG", "PCT", "CARET", "AMP", "PIPE", "LT", "GT", "APOS"];
  return [
    "@echo off",
    header("win32"),
    "setlocal DisableDelayedExpansion",
    'set "NoDefaultCurrentDirectoryInExePath=1"',
    'set "QUOTE=""',
    'set "BANG=!',
    'set "PCT=%%',
    'set "CARET=^"',
    'set "AMP=&"',
    'set "PIPE=|"',
    'set "LT=<"',
    'set "GT=>"',
    `set "APOS='"`,
    'set "P=%~dp0pointer"',
    'set "R="',
    'if not exist "%P%" goto none',
    'set /p R=<"%P%"',
    "if not defined R goto none",
    'for %%Z in ("%P%") do if %%~zZ GTR 4096 goto none',
    'set "N="',
    `for /f "delims=:" %%C in ('^<nul "%SystemRoot%\\System32\\findstr.exe" /r /n "^" "%P%"') do set "N=%%C"`,
    'if not "%N%"=="1" goto none',
    "setlocal EnableDelayedExpansion",
    'set "I=0"',
    ":scan",
    'set "C=!R:~%I%,1!"',
    "if not defined C goto scanned",
    'set T=!C:"=!',
    "if not defined T goto none",
    ...deny.map((variable) => `if "!C!"=="!${variable}!" goto none`),
    "set /a I+=1",
    "goto scan",
    ":scanned",
    'set "D=!R:~0,2!"',
    'if "!D!"=="\\\\" goto unc',
    'set "D=!R:~1,2!"',
    'if not "!D!"==":\\" if not "!D!"==":/" goto none',
    'set "D=!R:~0,1!"',
    'for %%A in (a b c d e f g h i j k l m n o p q r s t u v w x y z) do if /i "!D!"=="%%A" goto ok',
    "goto none",
    ":unc",
    'set "D=!R:~2,1!"',
    "if not defined D goto none",
    'if "!D!"=="\\" goto none',
    ":ok",
    "endlocal",
    `if not exist "%R%\\scripts\\${name}.cmd" goto none`,
    `endlocal & "%R%\\scripts\\${name}.cmd" %*`,
    "exit /b",
    ":none",
    `>&2 echo ${WINDOWS_LINE}`,
    last,
    ""
  ].join(`\r
`);
}
function launcherScriptBody(name, platform) {
  return isWindows({ platform }) ? windowsBody(name) : posixBody(name);
}
function readLauncherFormat(dir, platform) {
  const text = readOwnRegularFile(join52(dir, launcherFileName("o2b", platform)), LAUNCHER_FILE_MAX_BYTES, { whole: true });
  if (text === null)
    return null;
  const second = text.split(/\r?\n/)[1] ?? "";
  const match = FORMAT_LINE_RE.exec(second);
  return match === null ? 0 : Number(match[1]);
}
function readPointer(dir, platform) {
  const file = join52(dir, POINTER_NAME);
  let seen;
  try {
    seen = lstatSync19(file);
  } catch {
    return null;
  }
  if (!seen.isFile() || seen.size > POINTER_MAX_BYTES)
    return null;
  const text = readSeenFile(file, seen);
  return text === null ? null : pointerPath(text, platform);
}
function pointerWorks(root, platform) {
  return root !== null && root.length > 0 && existsSync17(scriptOf(root, "o2b", platform));
}

// src/core/install/launcher-entry-state.ts
init_fs();
init_paths();
import { existsSync as existsSync18, lstatSync as lstatSync20, readlinkSync as readlinkSync6, realpathSync as realpathSync15 } from "node:fs";
import { dirname as dirname34, join as join53, resolve as resolve35, sep as sep13 } from "node:path";
var LAUNCHER_MARKER = "rem open-second-brain launcher -> ";
var LAUNCHER_CMD_MAX_BYTES = 64 * 1024;
function launcherText(file) {
  const text = readRegularHead(file, LAUNCHER_CMD_MAX_BYTES + 1, LAUNCHER_CMD_MAX_BYTES + 1);
  return text === null || Buffer.byteLength(text) > LAUNCHER_CMD_MAX_BYTES ? null : text;
}
function launcherTarget(file) {
  const text = launcherText(file);
  if (text === null)
    return null;
  for (const line of text.split(/\r?\n/)) {
    if (line.startsWith(LAUNCHER_MARKER)) {
      const target = line.slice(LAUNCHER_MARKER.length).trim();
      return target.length > 0 ? target : null;
    }
  }
  return null;
}
function looksLikeScript(target, name, platform) {
  const parts = resolve35(target).split(sep13);
  return parts.at(-1)?.toLowerCase() === launcherFileName(name, platform).toLowerCase() && parts.at(-2)?.toLowerCase() === "scripts";
}
var ABSENT = { kind: "absent", target: null, o2b: false, dangling: false };
var FILE = { kind: "file", target: null, o2b: false, dangling: false };
function posixEntryState(link, name, launcherDir) {
  let raw;
  try {
    if (!lstatSync20(link).isSymbolicLink())
      return FILE;
    raw = readlinkSync6(link);
  } catch (error) {
    return error.code === "ENOENT" ? ABSENT : { kind: "other", target: null, o2b: false, dangling: false };
  }
  const target = resolve35(dirname34(link), raw);
  let real = null;
  try {
    real = realpathSync15(link);
  } catch {}
  const dangling = real === null || !existsSync18(real);
  const o2b = looksLikeScript(target, name, "linux");
  const state = (kind) => ({ kind, target, o2b, dangling });
  if (samePath3(target, join53(launcherDir, name)) || within(launcherDir, target) || real !== null && within(realOrResolved2(launcherDir), real)) {
    return state("launcher");
  }
  return state(o2b && underPluginCache(target) ? "cache-script" : "other");
}
function windowsEntryState(file, name, launcherDir) {
  if (!existsSync18(file))
    return ABSENT;
  const target = launcherTarget(file);
  if (target === null)
    return FILE;
  const o2b = name !== null && looksLikeScript(target, name, "win32");
  const state = (kind) => ({
    kind,
    target,
    o2b,
    dangling: !existsSync18(target)
  });
  if (name !== null && samePath3(target, join53(launcherDir, launcherFileName(name, "win32"))) || within(launcherDir, target)) {
    return state("launcher");
  }
  return state(o2b && underPluginCache(target) ? "cache-script" : "other");
}
function entryState(bindir, name, launcherDir, platform) {
  return isWindows({ platform }) ? windowsEntryState(join53(bindir, launcherFileName(name, "win32")), name, launcherDir) : posixEntryState(join53(bindir, name), name, launcherDir);
}

// src/core/install/launcher-check.ts
var LAUNCHER_CHECK_NAME = "cli_launcher";
function runningRoot() {
  try {
    return installOrigin().root;
  } catch {
    return null;
  }
}
function notOk(message, fix) {
  return fix === undefined ? { name: LAUNCHER_CHECK_NAME, ok: false, message } : { name: LAUNCHER_CHECK_NAME, ok: false, message, fix };
}
function ok(message) {
  return { name: LAUNCHER_CHECK_NAME, ok: true, message };
}
function entriesElsewhere(bindir, dir, platform) {
  const clauses = [];
  for (const name of CLI_NAMES) {
    const state = entryState(bindir, name, dir, platform);
    if (state.kind === "launcher")
      continue;
    if (state.kind === "absent" && LATER_CLI_NAMES.has(name))
      continue;
    const entry = join54(bindir, name);
    clauses.push(state.kind === "absent" ? `${entry} does not exist` : `${entry} leads to ${state.target ?? "a real file"}, not to the launcher ${dir}`);
  }
  return clauses;
}
function anyEntry(bindir, dir, platform) {
  return CLI_NAMES.some((name) => entryState(bindir, name, dir, platform).kind !== "absent");
}
function versionOf(folder) {
  return folder.split(/[\\/]/).findLast((part) => part !== "") ?? folder;
}
function statOf(path) {
  try {
    return lstatSync21(path);
  } catch {
    return null;
  }
}
function textOf(path) {
  try {
    return readFileSync38(path, "utf8");
  } catch {
    return null;
  }
}
function launcherFolderFaults(dir, platform) {
  const found = [];
  const posix = !isWindows({ platform }) && process.platform !== "win32";
  const format = readLauncherFormat(dir, platform);
  for (const name of CLI_NAMES) {
    const file = join54(dir, launcherFileName(name, platform));
    const stat = statOf(file);
    if (stat === null || !stat.isFile()) {
      found.push(`the launcher script ${file} is missing or not a regular file`);
    } else if (posix && (stat.mode & 511) !== 493) {
      found.push(`the launcher script ${file} has mode ${(stat.mode & 511).toString(8)}, not 755`);
    } else if (format === LAUNCHER_FORMAT && textOf(file) !== launcherScriptBody(name, platform)) {
      found.push(`the launcher script ${file} is not the one this version writes`);
    }
  }
  if (posix) {
    const folder = statOf(dir);
    const pointer = statOf(join54(dir, POINTER_NAME));
    if (folder !== null && (folder.mode & 18) !== 0 || pointer !== null && (pointer.isSymbolicLink() || (pointer.mode & 18) !== 0)) {
      found.push(`the launcher folder ${dir} or its pointer could be changed by another user, or the pointer is a symbolic link, so the launcher runs nothing`);
    }
  }
  return found;
}
function differences(input) {
  const { bindir, dir, platform, record } = input;
  const found = [
    ...entriesElsewhere(bindir, dir, platform),
    ...launcherFolderFaults(dir, platform)
  ];
  const pointer = readPointer(dir, platform);
  if (pointer === null) {
    found.push(`the launcher folder ${dir} has no pointer the launcher can use (missing, not a regular file, or not one absolute path)`);
    return found;
  }
  if (!pointerWorks(pointer, platform)) {
    found.push(`the pointer names ${pointer}, whose scripts folder holds no o2b script`);
  }
  const machine = machineEntry(record);
  if (machine !== null && !samePath3(pointer, machine.installPath)) {
    found.push(`the pointer names ${pointer} (version ${versionOf(pointer)}) but the record installs ` + `${machine.version} for the user at ${machine.installPath}`);
  }
  return found;
}
function checkLauncher(options) {
  const { dirs } = options;
  const bindir = options.bindir ?? userBinDir(dirs);
  const platform = dirs.platform;
  const dir = launcherDir(dirs);
  const { root } = options;
  if (root === null) {
    return notOk("the running code's root cannot be found, so the launcher cannot be checked");
  }
  if (dir === null) {
    return notOk(`the data folder ${dirs.env["XDG_DATA_HOME"] ?? dirs.home} lies under a plugin cache, so no launcher can live there`);
  }
  if (!anyEntry(bindir, dir, platform)) {
    return ok(`no CLI entries in ${bindir}; the launcher is not used until \`o2b install-cli\` runs`);
  }
  const record = readInstallRecord(root);
  const trusted = [
    ...record.usable || record.text === null ? [] : [record.text],
    ...record.skipped.map((s) => s.text)
  ];
  if (record.layout !== "plugin-cache") {
    const elsewhere = entriesElsewhere(bindir, dir, platform);
    if (elsewhere.length === 0) {
      return notOk(`the entries lead to the launcher ${dir}, but this code runs from ${root}, which is not a ` + "plugin-cache install; run `o2b install-cli` from this folder to point them at it", "o2b install-cli");
    }
    return ok(`the entries lead to this install's own scripts, not to a launcher: the launcher is not used ` + `outside a plugin-cache install (${root})`);
  }
  if (!record.usable) {
    return notOk(`the entries lead to the launcher ${dir}, but the installed version cannot be read: ${trusted.join("; ")}`);
  }
  const found = differences({ bindir, dir, platform, record, trusted });
  if (found.length > 0) {
    const message = `the launcher is not in order: ${found.join("; ")}`;
    if (trusted.length > 0)
      return notOk(`${message}; not trusted: ${trusted.join("; ")}`, "o2b install-cli");
    return notOk(message, "o2b install-cli");
  }
  const pointer = readPointer(dir, platform) ?? "";
  const machine = machineEntry(record);
  return ok(`the entries lead to the launcher ${dir}; its pointer names ${pointer}` + (machine === null ? "" : `, the version ${machine.version} the record installs for the user`) + (trusted.length > 0 ? `; not trusted: ${trusted.join("; ")}` : ""));
}

// src/core/doctor.ts
init_platform_dirs2();
init_config();
init_fs_utils();
init_fs();
init_fs();
import {
  chmodSync as chmodSync7,
  existsSync as existsSync20,
  fchmodSync as fchmodSync2,
  lstatSync as lstatSync22,
  mkdirSync as mkdirSync15,
  openSync as openSync18,
  readFileSync as readFileSync39,
  rmSync as rmSync2,
  statSync as statSync34,
  writeSync as writeSync10,
  closeSync as closeSync23
} from "node:fs";
import { dirname as dirname36, join as join56 } from "node:path";

// src/core/project-history/partner/codegraph.ts
init_config();
init_fs_utils();
import { existsSync as existsSync19, readdirSync as readdirSync13, realpathSync as realpathSync16 } from "node:fs";
import { dirname as dirname35, join as join55, resolve as resolve36 } from "node:path";

// src/core/project-history/project-manifests.ts
var MANIFEST_ECOSYSTEM = Object.freeze({
  npm: "npm",
  pypi: "pypi",
  cargo: "cargo",
  go: "go",
  maven: "maven",
  gradle: "gradle",
  rubygems: "rubygems",
  composer: "composer"
});
function spec(file, ecosystem, dependencyReadable) {
  return Object.freeze({ file, ecosystem, dependencyReadable });
}
var DEPENDENCY_MANIFESTS = Object.freeze([
  spec("package.json", MANIFEST_ECOSYSTEM.npm, true),
  spec("pyproject.toml", MANIFEST_ECOSYSTEM.pypi, true),
  spec("Cargo.toml", MANIFEST_ECOSYSTEM.cargo, true),
  spec("go.mod", MANIFEST_ECOSYSTEM.go, true),
  spec("pom.xml", MANIFEST_ECOSYSTEM.maven, false),
  spec("build.gradle", MANIFEST_ECOSYSTEM.gradle, false),
  spec("Gemfile", MANIFEST_ECOSYSTEM.rubygems, false),
  spec("composer.json", MANIFEST_ECOSYSTEM.composer, false)
]);
var TYPESCRIPT_CONFIG_FILE = "tsconfig.json";
var CODE_MANIFEST_FILES = Object.freeze([
  ...DEPENDENCY_MANIFESTS.map((manifest) => manifest.file),
  TYPESCRIPT_CONFIG_FILE
]);
var SPEC_BY_FILE = new Map(DEPENDENCY_MANIFESTS.map((manifest) => [manifest.file, manifest]));

// src/core/project-history/partner/codegraph-health.ts
var GRAPH_HEALTH_CODES = Object.freeze({
  emptyGraph: "empty-graph",
  collapsedEdges: "collapsed-edges",
  danglingReferences: "dangling-references",
  selfLoops: "self-loops",
  cacheRootMismatch: "cache-root-mismatch"
});
var GRAPH_HEALTH_CODE_LIST = Object.freeze(Object.values(GRAPH_HEALTH_CODES));
function stripTrailingSlash(p) {
  return p.replace(/\/+$/, "");
}
function samePath4(a, b) {
  return stripTrailingSlash(a) === stripTrailingSlash(b);
}
function assessGraphHealth(input) {
  const warnings = [];
  const nodes = Number.isFinite(input.nodeCount) ? input.nodeCount : 0;
  const edges = Number.isFinite(input.edgeCount) ? input.edgeCount : 0;
  if (nodes <= 0) {
    warnings.push({
      code: GRAPH_HEALTH_CODES.emptyGraph,
      message: "index is initialized but holds 0 nodes; extraction produced an empty graph - " + "labeling and recall will find nothing until it is re-indexed"
    });
  } else if (edges <= 0) {
    warnings.push({
      code: GRAPH_HEALTH_CODES.collapsedEdges,
      message: `graph has ${nodes} node(s) but 0 edges; relationship extraction collapsed - ` + "callers/callees/impact traversal will be empty"
    });
  }
  if (input.danglingRefs !== undefined && input.danglingRefs > 0) {
    warnings.push({
      code: GRAPH_HEALTH_CODES.danglingReferences,
      message: `${input.danglingRefs} dangling reference(s): edges point at nodes absent from the ` + "index; derived labels/imports built from them would reference missing symbols"
    });
  }
  if (input.selfLoops !== undefined && input.selfLoops > 0) {
    warnings.push({
      code: GRAPH_HEALTH_CODES.selfLoops,
      message: `${input.selfLoops} self-loop edge(s): a node references itself; ` + "impact and traversal surfaces may double-count or cycle"
    });
  }
  if (input.indexRoot && input.worktreeRoot && !samePath4(input.indexRoot, input.worktreeRoot)) {
    warnings.push({
      code: GRAPH_HEALTH_CODES.cacheRootMismatch,
      message: `index was built for '${input.indexRoot}' but is being read from ` + `'${input.worktreeRoot}'; file and line references may be stale for this tree - ` + "re-index the current root before trusting graph-derived artifacts"
    });
  }
  return { ok: warnings.length === 0, warnings };
}
function summarizeGraphHealth(report) {
  if (report.warnings.length === 0)
    return "ok";
  const codes = report.warnings.map((w) => w.code).join(", ");
  return `${report.warnings.length} warning(s) [${codes}]`;
}

// src/core/project-history/partner/codegraph.ts
var DEFAULT_LIMIT = 50;
var CODEGRAPH_CLI = Object.freeze({
  bin: "codegraph",
  statusSubcommand: "status",
  statusJsonFlag: "-j",
  initSubcommand: "init"
});
function codegraphInitCommand(projectPath) {
  return `${CODEGRAPH_CLI.bin} ${CODEGRAPH_CLI.initSubcommand} ${projectPath}`;
}
function isCodeProject(dir) {
  try {
    if (!existsSync19(dir))
      return false;
    if (!isDir(join55(dir, ".git")))
      return false;
    return CODE_MANIFEST_FILES.some((m) => existsSync19(join55(dir, m)));
  } catch {
    return false;
  }
}
function findCodeProjects(opts) {
  const limit = opts.limit ?? DEFAULT_LIMIT;
  const seen = new Set;
  const found = [];
  let scanned = 0;
  const consider = (raw) => {
    if (scanned >= limit)
      return;
    const path = resolve36(raw);
    if (seen.has(path))
      return;
    seen.add(path);
    if (!isDir(path))
      return;
    scanned += 1;
    if (isCodeProject(path))
      found.push(path);
  };
  consider(opts.cwd);
  const vaultParent = dirname35(resolve36(opts.vault));
  if (isDir(vaultParent)) {
    let entries = [];
    try {
      entries = readdirSync13(vaultParent);
    } catch {
      entries = [];
    }
    entries.sort((a, b) => a.localeCompare(b));
    for (const name of entries) {
      if (scanned >= limit)
        break;
      consider(join55(vaultParent, name));
    }
  }
  for (const extra of opts.scanExtraPaths ?? []) {
    if (scanned >= limit)
      break;
    consider(extra);
  }
  return found;
}
function isCodegraphUnanswered(result) {
  return result.ok === false && "unanswered" in result;
}
function partnerEnv() {
  return process.env;
}
function defaultWhichCodegraph() {
  if (typeof Bun !== "undefined" && typeof Bun.which === "function") {
    const found = Bun.which(CODEGRAPH_CLI.bin, { PATH: partnerEnv()["PATH"] });
    return found ?? null;
  }
  return null;
}
var CODEGRAPH_PROJECT_PATH_USAGE_TOKEN = /\[path\]/;
var HELP_FLAG = "--help";
var CODEGRAPH_PARTNER_TIMEOUT_MS = 1e4;
function defaultDetectProjectPathSupport(timeoutMs = CODEGRAPH_PARTNER_TIMEOUT_MS) {
  try {
    const proc = Bun.spawnSync({
      cmd: [CODEGRAPH_CLI.bin, ...PARTNER_ARGS.help],
      stdout: "pipe",
      stderr: "pipe",
      env: partnerEnv(),
      timeout: timeoutMs
    });
    return reportsProjectPathSupport(finished(proc));
  } catch {
    return false;
  }
}
function defaultRunStatusJson(projectPath, timeoutMs = CODEGRAPH_PARTNER_TIMEOUT_MS) {
  try {
    const proc = Bun.spawnSync({
      cmd: [CODEGRAPH_CLI.bin, ...PARTNER_ARGS.status, projectPath],
      stdout: "pipe",
      stderr: "pipe",
      env: partnerEnv(),
      timeout: timeoutMs
    });
    return readStatusRun(finished(proc), timeoutMs);
  } catch (exc) {
    return statusFault(exc);
  }
}
var PARTNER_ARGS = Object.freeze({
  help: [CODEGRAPH_CLI.statusSubcommand, HELP_FLAG],
  status: [CODEGRAPH_CLI.statusSubcommand, CODEGRAPH_CLI.statusJsonFlag]
});
function finished(proc) {
  return {
    status: proc.exitCode,
    timedOut: proc.exitedDueToTimeout === true,
    stdout: new TextDecoder().decode(proc.stdout),
    stderr: new TextDecoder().decode(proc.stderr)
  };
}
function reportsProjectPathSupport(run) {
  return !run.timedOut && CODEGRAPH_PROJECT_PATH_USAGE_TOKEN.test(run.stdout + run.stderr);
}
function readStatusRun(run, timeoutMs) {
  if (run.timedOut)
    return { ok: false, unanswered: true, waitedMs: timeoutMs };
  const stdout = run.stdout.trim();
  const stderr = run.stderr.trim();
  if (run.status !== 0) {
    if (stdout) {
      try {
        const parsed = JSON.parse(stdout);
        return { ok: true, data: parsed };
      } catch {}
    }
    return {
      ok: false,
      error: stderr || `${CODEGRAPH_CLI.bin} ${CODEGRAPH_CLI.statusSubcommand} exited ${run.status}`
    };
  }
  if (!stdout) {
    return { ok: false, error: stderr || "empty status output" };
  }
  const parsed = JSON.parse(stdout);
  return { ok: true, data: parsed };
}
function statusFault(exc) {
  return { ok: false, error: exc.message ?? String(exc) };
}
function* askStatus(projectPath) {
  return yield { ask: "status", projectPath };
}
function answerPartner(steps, answer) {
  let step = steps.next();
  while (step.done !== true)
    step = steps.next(answer(step.value));
  return step.value;
}
function checkCodegraph(opts, deps) {
  const timeoutMs = deps?.timeoutMs ?? CODEGRAPH_PARTNER_TIMEOUT_MS;
  return answerPartner(codegraphCheckSteps(opts, deps?.whichCodegraph), (question) => question.ask === "status" ? (deps?.runStatusJson ?? defaultRunStatusJson)(question.projectPath, timeoutMs) : (deps?.detectProjectPathSupport ?? defaultDetectProjectPathSupport)(timeoutMs));
}
function* codegraphCheckSteps(opts, whichCodegraph = defaultWhichCodegraph) {
  if (opts.disabled)
    return codegraphDisabledResult();
  const projects = findCodeProjects(opts);
  if (projects.length === 0)
    return null;
  if (!whichCodegraph()) {
    return null;
  }
  if (projects.length === 1) {
    return (yield* evaluateProjectStatus(projects[0])).result;
  }
  if ((yield { ask: "project-path-support" }) !== true) {
    const first = (yield* evaluateProjectStatus(projects[0])).result;
    return {
      name: "code_graph",
      ok: first.ok,
      message: `${first.message}; note: codegraph CLI did not report per-query project_path support - reported 1 of ${projects.length} discovered projects only`
    };
  }
  const results = [];
  let unanswered = false;
  for (const project of projects) {
    if (unanswered) {
      results.push({
        name: "code_graph",
        ok: false,
        message: `code project at ${project}: not consulted - ${CODEGRAPH_CLI.bin} did not answer for ` + "an earlier project in this workspace, so nothing is claimed here about this index"
      });
      continue;
    }
    const evaluated = yield* evaluateProjectStatus(project);
    unanswered = evaluated.unanswered;
    results.push(evaluated.result);
  }
  const header = `${projects.length} code projects:`;
  return {
    name: "code_graph",
    ok: results.every((r) => r.ok),
    message: [header, ...results.map((r) => `- ${r.message}`)].join(`
`)
  };
}
function codegraphDisabledResult() {
  return {
    name: "code_graph",
    ok: true,
    message: `check disabled by ${PARTNER_CODEGRAPH_DISABLED_ENV} / ` + `${PARTNER_CODEGRAPH_DISABLED_CONFIG_KEY}: ${CODEGRAPH_CLI.bin} was not consulted, ` + "so nothing is claimed here about any index"
  };
}
function* evaluateProjectStatus(project) {
  const indexDir = join55(project, ".codegraph");
  let indexed;
  try {
    indexed = statOrAbsent(indexDir)?.isDirectory() === true;
  } catch (exc) {
    return answered({
      name: "code_graph",
      ok: false,
      message: `code project at ${project}: index directory unreadable: ${exc.message ?? exc}`,
      fix: `chmod u+rx "${indexDir}"`
    });
  }
  if (!indexed) {
    return answered({
      name: "code_graph",
      ok: false,
      message: `code project at ${project}: not indexed (run: ${codegraphInitCommand(project)})`
    });
  }
  const status = yield* askStatus(project);
  if (isCodegraphUnanswered(status)) {
    return {
      result: {
        name: "code_graph",
        ok: false,
        message: `code project at ${project}: ${CODEGRAPH_CLI.bin} ` + `${CODEGRAPH_CLI.statusSubcommand} did not answer within ${status.waitedMs}ms and was ` + "stopped, so NOTHING is claimed here about this index - a probe that did not complete " + "is not an index that failed",
        fix: `${CODEGRAPH_CLI.bin} ${CODEGRAPH_CLI.statusSubcommand} ${CODEGRAPH_CLI.statusJsonFlag} ${project}`
      },
      unanswered: true
    };
  }
  if (!status.ok) {
    return answered({
      name: "code_graph",
      ok: false,
      message: `code project at ${project}: codegraph status failed: ${status.error}`
    });
  }
  if (!status.data.initialized) {
    return answered({
      name: "code_graph",
      ok: false,
      message: `code project at ${project}: not indexed (run: ${codegraphInitCommand(project)})`
    });
  }
  const nodes = status.data.nodeCount ?? 0;
  const files = status.data.fileCount ?? 0;
  const base = `code project at ${project}: indexed (${nodes} nodes, ${files} files)`;
  const health = assessGraphHealth({
    nodeCount: nodes,
    edgeCount: status.data.edgeCount ?? 0,
    ...status.data.danglingRefs !== undefined ? { danglingRefs: status.data.danglingRefs } : {},
    ...status.data.selfLoops !== undefined ? { selfLoops: status.data.selfLoops } : {},
    indexRoot: resolveRealpath(status.data.worktreeMismatch?.indexRoot ?? status.data.projectPath ?? null),
    worktreeRoot: resolveRealpath(status.data.worktreeMismatch?.worktreeRoot ?? project)
  });
  return answered({
    name: "code_graph",
    ok: true,
    message: health.ok ? base : `${base}; graph-health: ${summarizeGraphHealth(health)} - run: o2b partner codegraph report`
  });
}
function answered(result) {
  return { result, unanswered: false };
}
function resolveRealpath(value) {
  if (!value)
    return null;
  try {
    return realpathSync16(value);
  } catch {
    return value;
  }
}

// src/core/doctor.ts
var MANIFEST_FIX = "o2b update";
function checkVaultWriteable(vault) {
  const look = lookAtDirectory(vault);
  if (look === "absent") {
    return {
      name: "vault_writeable",
      ok: false,
      message: `vault directory missing: ${vault}`,
      fix: `mkdir -p "${vault}"`
    };
  }
  if (look !== "present") {
    return {
      name: "vault_writeable",
      ok: false,
      message: unexaminablePath(vault, vault, look.failed).message,
      fix: `chmod u+rwx "${vault}"`
    };
  }
  const brain = join56(vault, BRAIN_ROOT_REL);
  const brainLook = lookAtDirectory(brain);
  if (brainLook !== "present" && brainLook !== "absent") {
    return {
      name: "vault_writeable",
      ok: false,
      message: unexaminablePath(vault, brain, brainLook.failed).message,
      fix: `chmod u+rwx "${brain}"`
    };
  }
  const probe = join56(vault, ".open-second-brain-doctor-test");
  try {
    const fd = openSync18(probe, "w");
    closeSync23(fd);
    rmSync2(probe);
  } catch (exc) {
    return {
      name: "vault_writeable",
      ok: false,
      message: `cannot write to vault: ${exc.message ?? exc}`,
      fix: `chmod u+rwx "${vault}"`
    };
  }
  return { name: "vault_writeable", ok: true, message: `vault exists and is writable: ${vault}` };
}
function checkConfigWriteable(config) {
  let createdForCheck = false;
  try {
    const dir = dirname36(config);
    const dirExisted = existsSync20(dir);
    mkdirSync15(dir, { recursive: true, mode: process.platform === "win32" ? undefined : 448 });
    if (!dirExisted && process.platform !== "win32")
      chmodSync7(dir, 448);
    if (!existsSync20(config))
      createdForCheck = true;
    const fd = openSync18(config, "a", 384);
    if (createdForCheck && process.platform !== "win32")
      fchmodSync2(fd, 384);
    writeSync10(fd, "");
    closeSync23(fd);
    if (createdForCheck)
      rmSync2(config);
  } catch (exc) {
    return {
      name: "config_writeable",
      ok: false,
      message: `cannot write config ${config}: ${exc.message ?? exc}`,
      fix: `mkdir -p "${dirname36(config)}" && chmod u+rwx "${dirname36(config)}"`
    };
  }
  return { name: "config_writeable", ok: true, message: `config writable: ${config}` };
}
function checkConfigPermissions(config, euid = process.geteuid?.()) {
  if (process.platform === "win32") {
    return {
      name: "config_permissions",
      ok: true,
      message: "config permissions are not applicable on Windows"
    };
  }
  try {
    const stat = statSync34(config, { throwIfNoEntry: false });
    if (stat === undefined) {
      return {
        name: "config_permissions",
        ok: true,
        message: `config permissions not checked; file missing: ${config}`
      };
    }
    if (!stat.isFile()) {
      return {
        name: "config_permissions",
        ok: true,
        message: `config permissions not checked; not a file: ${config}`
      };
    }
    const updateRepairs = lstatSync22(config).isFile();
    if ((stat.mode & 63) !== 0 && stat.uid !== euid) {
      return {
        name: "config_permissions",
        ok: false,
        message: `config is accessible by group or others: ${config}; it belongs to user ${stat.uid}` + `${stat.uid === 0 ? " (root)" : ""}` + (euid === 0 && updateRepairs ? "; `o2b update` run as the superuser narrows it too" : ", so it is theirs to narrow")
      };
    }
    if ((stat.mode & 63) !== 0) {
      return {
        name: "config_permissions",
        ok: false,
        message: `config is accessible by group or others: ${config}` + (updateRepairs ? "; `o2b update` also narrows it" : ""),
        fix: `chmod 600 "${config}"`
      };
    }
    return {
      name: "config_permissions",
      ok: true,
      message: `config permissions are private: ${config}`
    };
  } catch (exc) {
    return {
      name: "config_permissions",
      ok: false,
      message: `cannot inspect config permissions ${config}: ${exc.message ?? exc}`
    };
  }
}
function manifestFileProblem(path) {
  let stat;
  try {
    stat = statOrAbsent(path);
  } catch (exc) {
    return {
      absent: false,
      message: `unreadable: ${path} (${exc.message ?? exc})`,
      fix: `chmod u+r "${path}"`
    };
  }
  if (stat?.isFile() === true)
    return null;
  return { absent: true, message: `missing: ${path}`, fix: MANIFEST_FIX };
}
function loadJsonManifest(path, name) {
  const problem = manifestFileProblem(path);
  if (problem !== null) {
    return {
      result: { name, ok: false, message: problem.message, fix: problem.fix },
      data: null
    };
  }
  let data;
  try {
    data = JSON.parse(readFileSync39(path, "utf8"));
  } catch (exc) {
    return {
      result: {
        name,
        ok: false,
        message: `invalid JSON: ${path} (${exc.message})`,
        fix: MANIFEST_FIX
      },
      data: null
    };
  }
  if (!data || typeof data !== "object" || Array.isArray(data)) {
    return {
      result: { name, ok: false, message: `invalid manifest object: ${path}`, fix: MANIFEST_FIX },
      data: null
    };
  }
  return {
    result: { name, ok: true, message: `valid: ${path}` },
    data
  };
}
function validateRequired(data, required) {
  const problems = [];
  for (const [field, expected] of required) {
    if (!(field in data)) {
      problems.push(`missing ${field}`);
      continue;
    }
    const v = data[field];
    const ok = isOfType(v, expected);
    if (!ok) {
      problems.push(`${field} must be ${typeName(expected)}`);
      continue;
    }
    if (typeof v === "string" && v.trim() === "") {
      problems.push(`${field} must not be empty`);
    } else if (Array.isArray(v) && v.length === 0) {
      problems.push(`${field} must not be empty`);
    }
  }
  return problems;
}
function isOfType(v, expected) {
  if (expected === "string")
    return typeof v === "string";
  if (expected === "list")
    return Array.isArray(v);
  return typeof v === "string" || Array.isArray(v);
}
function typeName(expected) {
  if (expected === "string")
    return "str";
  if (expected === "list")
    return "list";
  return expected.map((t) => t === "string" ? "str" : "list").join("/");
}
function checkCodexManifest(path) {
  const { result, data } = loadJsonManifest(path, "codex_manifest");
  if (!data)
    return result;
  const problems = validateRequired(data, [
    ["name", "string"],
    ["version", "string"],
    ["description", "string"],
    ["skills", "string"],
    ["keywords", "list"]
  ]);
  if (problems.length > 0) {
    return {
      name: "codex_manifest",
      ok: false,
      message: `schema invalid: ${path} (${problems.join("; ")})`,
      fix: MANIFEST_FIX
    };
  }
  return { name: "codex_manifest", ok: true, message: `valid Codex manifest: ${path}` };
}
function checkClaudeManifest(path) {
  const { result, data } = loadJsonManifest(path, "claude_manifest");
  if (!data)
    return result;
  const problems = validateRequired(data, [
    ["name", "string"],
    ["version", "string"],
    ["description", "string"]
  ]);
  for (const field of ["license", "repository", "homepage"]) {
    if (field in data && typeof data[field] !== "string") {
      problems.push(`${field} must be string`);
    }
  }
  if ("keywords" in data) {
    const kw = data["keywords"];
    if (!Array.isArray(kw) || !kw.every((k) => typeof k === "string")) {
      problems.push("keywords must be list of strings");
    }
  }
  if ("author" in data) {
    const author = data["author"];
    const authorName = typeof author === "object" && author !== null ? author["name"] : null;
    if (typeof author !== "object" || author === null || typeof authorName !== "string" || authorName.trim() === "") {
      problems.push("author must be an object with a non-empty 'name' field " + "(legacy string form is rejected by Claude 2.x)");
    }
  }
  if ("commands" in data) {
    problems.push("embedded 'commands' array is deprecated — author slash commands " + "as Markdown files under commands/ at plugin root instead");
  }
  if (problems.length > 0) {
    return {
      name: "claude_manifest",
      ok: false,
      message: `schema invalid: ${path} (${problems.join("; ")})`,
      fix: MANIFEST_FIX
    };
  }
  return { name: "claude_manifest", ok: true, message: `valid Claude manifest: ${path}` };
}
function checkHermesManifest(path) {
  const problem = manifestFileProblem(path);
  if (problem !== null) {
    return { name: "hermes_manifest", ok: false, message: problem.message, fix: problem.fix };
  }
  let text;
  try {
    text = readFileSync39(path, "utf8");
  } catch (exc) {
    return {
      name: "hermes_manifest",
      ok: false,
      message: `invalid text: ${path} (${exc.message ?? exc})`,
      fix: MANIFEST_FIX
    };
  }
  const required = ["name", "version", "description"];
  const missing = [];
  for (const field of required) {
    if (!new RegExp(`^${field}\\s*:`, "m").test(text))
      missing.push(field);
  }
  if (missing.length > 0) {
    return {
      name: "hermes_manifest",
      ok: false,
      message: `schema invalid: ${path} (missing ${missing.join(", ")})`,
      fix: MANIFEST_FIX
    };
  }
  return { name: "hermes_manifest", ok: true, message: `readable Hermes manifest: ${path}` };
}
function checkOpenclawManifest(path) {
  const { result, data } = loadJsonManifest(path, "openclaw_manifest");
  if (!data)
    return result;
  const problems = [];
  if (typeof data["id"] !== "string" || data["id"].trim() === "") {
    problems.push("missing or empty field 'id'");
  }
  const schema = data["configSchema"];
  if (typeof schema !== "object" || schema === null || Object.keys(schema).length === 0) {
    problems.push("missing or empty field 'configSchema'");
  }
  if (problems.length > 0) {
    return {
      name: "openclaw_manifest",
      ok: false,
      message: `schema invalid: ${path} (${problems.join("; ")})`,
      fix: MANIFEST_FIX
    };
  }
  return { name: "openclaw_manifest", ok: true, message: `valid OpenClaw manifest: ${path}` };
}
function checkOpenclawInstallability(repoRoot) {
  const results = [];
  const pkgPath = join56(repoRoot, "package.json");
  const { result, data } = loadJsonManifest(pkgPath, "openclaw_package_json");
  results.push(result);
  if (!data)
    return results;
  const oc = data["openclaw"] ?? {};
  const extensions = oc["extensions"];
  if (!Array.isArray(extensions) || extensions.length === 0) {
    results.push({
      name: "openclaw_package_json_extensions",
      ok: false,
      message: "package.json missing or empty openclaw.extensions array",
      fix: MANIFEST_FIX
    });
    return results;
  }
  results.push({
    name: "openclaw_package_json_extensions",
    ok: true,
    message: `package.json declares ${extensions.length} extension(s)`
  });
  for (const entry of extensions) {
    if (typeof entry !== "string") {
      results.push({
        name: `openclaw_entry_invalid_${typeof entry}`,
        ok: false,
        message: `extension entry must be a string, got: ${typeof entry}`,
        fix: MANIFEST_FIX
      });
      continue;
    }
    const entryPath = join56(repoRoot, entry);
    const problem = manifestFileProblem(entryPath);
    if (problem === null) {
      results.push({
        name: `openclaw_entry_${entry}`,
        ok: true,
        message: `extension entry exists: ${entry}`
      });
    } else {
      results.push({
        name: `openclaw_entry_${entry}`,
        ok: false,
        message: problem.absent ? `missing extension entry: ${entry}` : `extension entry ${entry} ${problem.message}`,
        fix: problem.fix
      });
    }
  }
  return results;
}
function codegraphCheckDisabled(opts) {
  const explicit = opts.partner?.codegraph?.disabled;
  if (explicit !== undefined)
    return explicit;
  try {
    return resolvePartnerCodegraphDisabled(opts.config ?? undefined);
  } catch {
    return false;
  }
}
function environmentDirs() {
  const dirs = processDirsEnv();
  const named = dirs.env[isWindows2(dirs) ? "USERPROFILE" : "HOME"];
  return named ? { ...dirs, home: named } : dirs;
}
function doctor(opts) {
  return [
    ...checksBeforePartner(opts),
    ...present(checkCodegraph(partnerQuestion(opts))),
    ...checksAfterPartner(opts)
  ];
}
function present(result) {
  return result === null ? [] : [result];
}
function partnerQuestion(opts) {
  return {
    cwd: opts.cwd ?? callerCwd(),
    vault: opts.vault,
    scanExtraPaths: opts.partner?.codegraph?.scanExtraPaths,
    disabled: codegraphCheckDisabled(opts)
  };
}
function checksBeforePartner(opts) {
  const results = [];
  results.push(checkVaultWriteable(opts.vault));
  if (opts.config) {
    results.push(checkConfigWriteable(opts.config));
    if (process.platform !== "win32")
      results.push(checkConfigPermissions(opts.config));
  }
  if (opts.repoRoot) {
    const root = opts.repoRoot;
    results.push(checkClaudeManifest(join56(root, ".claude-plugin", "plugin.json")));
    results.push(checkCodexManifest(join56(root, ".codex-plugin", "plugin.json")));
    results.push(checkHermesManifest(join56(root, "plugins", "hermes", "plugin.yaml")));
    results.push(checkOpenclawManifest(join56(root, "openclaw.plugin.json")));
    results.push(...checkOpenclawInstallability(root));
  }
  return results;
}
function checksAfterPartner(opts) {
  return [
    checkLauncher({
      root: opts.root === undefined ? runningRoot() : opts.root,
      dirs: opts.dirs ?? environmentDirs(),
      bindir: opts.bindir
    })
  ];
}

// src/openclaw/identity-reminder.ts
import { readFileSync as readFileSync40 } from "node:fs";
import { dirname as dirname37, resolve as resolve37 } from "node:path";
import { fileURLToPath as fileURLToPath3 } from "node:url";
var COMMON_TEMPLATE = "identity-reminder.txt";
function templatesDir() {
  const self = fileURLToPath3(import.meta.url);
  const toRoot = self.endsWith(".ts") ? ["..", ".."] : [".."];
  return resolve37(dirname37(self), ...toRoot, "templates");
}
var TEMPLATES_DIR = templatesDir();
var TEMPLATE_PATH = resolve37(TEMPLATES_DIR, COMMON_TEMPLATE);
var RUNTIME_TARGET = Object.freeze({
  hermes: "hermes",
  openclaw: "openclaw"
});
var KNOWN_RUNTIME_TARGETS = Object.freeze([
  RUNTIME_TARGET.hermes,
  RUNTIME_TARGET.openclaw
]);
function isRuntimeTarget(value) {
  return typeof value === "string" && KNOWN_RUNTIME_TARGETS.includes(value);
}
var commonTemplateCache;
function loadReminderTemplate() {
  if (commonTemplateCache !== undefined)
    return commonTemplateCache;
  try {
    commonTemplateCache = readFileSync40(TEMPLATE_PATH, "utf8").trimEnd();
    return commonTemplateCache;
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    throw new Error(`Failed to load identity reminder template from ${TEMPLATE_PATH}: ${message}`, {
      cause: err
    });
  }
}
var PER_TARGET_PATHS = Object.freeze(Object.fromEntries(KNOWN_RUNTIME_TARGETS.map((t) => [t, resolve37(TEMPLATES_DIR, `identity-reminder.${t}.txt`)])));
var TEMPLATE_CACHE = new Map;
function tryReadTargetTemplate(target) {
  const cached = TEMPLATE_CACHE.get(target);
  if (cached !== undefined)
    return cached;
  let body;
  try {
    body = readFileSync40(PER_TARGET_PATHS[target], "utf8").trimEnd();
  } catch (err) {
    if (err.code !== "ENOENT")
      throw err;
    body = null;
  }
  TEMPLATE_CACHE.set(target, body);
  return body;
}
var envWarnedOnce = false;
function resolveTargetFromEnv() {
  const raw = process.env.O2B_TARGET;
  if (raw === undefined || raw === "")
    return;
  if (isRuntimeTarget(raw))
    return raw;
  if (!envWarnedOnce) {
    envWarnedOnce = true;
    process.stderr.write(`open-second-brain: unknown O2B_TARGET='${raw}', using common identity template
`);
  }
  return;
}
function buildReminder(agent, target) {
  const effective = target ?? resolveTargetFromEnv();
  if (effective !== undefined) {
    const tpl = tryReadTargetTemplate(effective);
    if (tpl !== null)
      return tpl.replace(/\{agent\}/g, agent);
  }
  return loadReminderTemplate().replace(/\{agent\}/g, agent);
}

// src/openclaw/index.ts
init_vault();
init_paths();

// src/core/claims/entities/types.ts
var BRAIN_ENTITY_STATUS = {
  active: "active",
  archived: "archived",
  quarantine: "quarantine"
};
var BRAIN_ENTITY_STATUS_VALUES = Object.freeze(Object.values(BRAIN_ENTITY_STATUS));
var BRAIN_ENTITY_KIND = "brain-entity";

// src/core/claims/entities/status-scope.ts
var ENTITY_STATUS_SCOPE = {
  canonical: "canonical",
  readable: "readable"
};
var SCOPES_ADMITTING = Object.freeze({
  [BRAIN_ENTITY_STATUS.active]: Object.freeze([
    ENTITY_STATUS_SCOPE.canonical,
    ENTITY_STATUS_SCOPE.readable
  ]),
  [BRAIN_ENTITY_STATUS.archived]: Object.freeze([ENTITY_STATUS_SCOPE.readable]),
  [BRAIN_ENTITY_STATUS.quarantine]: Object.freeze([])
});
var SCOPES_BY_STATUS = new Map(Object.entries(SCOPES_ADMITTING));
function entityStatusInScope(status, scope) {
  return SCOPES_BY_STATUS.get(status)?.includes(scope) ?? false;
}

// src/core/claims/entities/page-scope.ts
function vaultPageInStatusScope(metadata, scope) {
  if (metadata["kind"] !== BRAIN_ENTITY_KIND)
    return true;
  const status = metadata["status"];
  return typeof status === "string" && entityStatusInScope(status, scope);
}

// src/openclaw/index.ts
init_paths();
init_path_safety();

// src/core/runtime/vault-path-field.ts
init_paths();
init_config();
init_paths();
var CONFIG_UNREADABLE_REASON = "the device-local config could not be read, so this reference cannot be " + "resolved; call second_brain_status for the file and the remedy";
var SECRET_STORE_LOCKED_REASON = "the vault's credential store is locked, so the installation secret " + "reference cannot be resolved; set OPEN_SECOND_BRAIN_SECRETS_PASSPHRASE " + "for the server process, pass --passphrase-from-env or the passphrase on " + "stdin to any key-bearing verb, or run `o2b brain secret unwrap` to " + "return the store to its raw state";
var SECRET_STORE_KEYFILE_MISSING_REASON = "the vault's credential store is missing its keyfile, so the installation " + "secret reference cannot be resolved; restore the keyfile and retry";
var SECRET_REFERENCE_UNRESOLVED_REASON = "the installation secret is a $secret: reference the vault's credential " + "store cannot resolve; inspect the device config and the store with " + "`o2b secrets list`";
var INSTALLATION_SECRET_ABSENT_REASON = "this machine has no installation secret yet and a request that may only " + "read does not create one, so this reference cannot be resolved; it " + "resolves after a call that may write asks for it, such as " + "second_brain_status with a token that may write";
function hostPathReference(path, source) {
  const configPath = source.configPath ?? undefined;
  try {
    return resolveExposeHostPaths(configPath) ? path : vaultStoreReference(path, configPath, source.protectToOwner);
  } catch (err) {
    if (err instanceof InstallationSecretAbsentError) {
      return { error: INSTALLATION_SECRET_ABSENT_REASON };
    }
    if (err instanceof ConfigReadError)
      return { error: CONFIG_UNREADABLE_REASON };
    if (err instanceof SecretStoreLockedError)
      return { error: SECRET_STORE_LOCKED_REASON };
    if (err instanceof SecretStoreKeyfileMissingError) {
      return { error: SECRET_STORE_KEYFILE_MISSING_REASON };
    }
    if (err instanceof SecretReferenceError)
      return { error: SECRET_REFERENCE_UNRESOLVED_REASON };
    throw err;
  }
}
function vaultPathField(ctx) {
  if (ctx.vaultOrNull === null)
    return null;
  return hostPathReference(ctx.vault, ctx);
}

// src/openclaw/index.ts
installNamedSecretResolver({ resolveNamedSecret });
var OPENCLAW_TRANSPORT_REACH = TRANSPORT_REACH.remote;
function resolveVaultPath(api) {
  const cfg = api.pluginConfig ?? {};
  return cfg.vault || process.env["VAULT_DIR"] || ".";
}
var index_default = definePluginEntry({
  register(api) {
    api.on("before_prompt_build", () => {
      const cfg = api.pluginConfig ?? {};
      const operator = normalizeAgentArgument(cfg.agentName ?? null) ?? process.env["VAULT_AGENT_NAME"] ?? resolveAgentName();
      if (operator === "agent")
        return;
      const agent = deriveRuntimeAgentName("openclaw", operator);
      return { prependContext: buildReminder(agent, "openclaw") };
    });
    api.registerTool({
      name: "second_brain_status",
      description: "Report Open Second Brain configuration and vault status.",
      parameters: {
        type: "object",
        properties: {},
        additionalProperties: false
      },
      async execute() {
        const vault = resolveVaultPath(api);
        const discovery = discoverConfig();
        const presence = probeVaultDirectory(vault);
        const result = {
          config_path: discovery.path,
          config_exists: discovery.exists,
          config_keys: Object.keys(discovery.data).toSorted(),
          config: redactConfigMapping(discovery.data, {
            resolvedLiterals: resolvedSecretLiterals(vault, discovery.data, restrictToOwner)
          }),
          vault_path: vaultPathField({ vault, protectToOwner: restrictToOwner }),
          vault_exists: presence.unexaminable ?? presence.present
        };
        return {
          content: [{ type: "text", text: JSON.stringify(result, null, 2) }]
        };
      }
    });
    api.registerTool({
      name: "second_brain_query",
      description: "List vault pages with optional title substring filter.",
      parameters: {
        type: "object",
        properties: {
          pattern: {
            type: "string",
            description: "Optional case-insensitive substring matched against page titles."
          },
          limit: {
            type: "integer",
            minimum: 1,
            maximum: 500,
            description: "Maximum number of matched pages to return (default 50)."
          }
        },
        additionalProperties: false
      },
      async execute(_id, params) {
        const vault = resolveVaultPath(api);
        const presence = probeVaultDirectory(vault);
        if (presence.unexaminable)
          throw new Error(presence.unexaminable.error);
        if (!presence.present)
          throw new Error(`vault directory missing: ${vault}`);
        const pattern = params["pattern"] ?? null;
        const limit = typeof params["limit"] === "number" ? params["limit"] : 50;
        if (limit < 1 || limit > 500)
          throw new Error("argument 'limit' must be between 1 and 500");
        const pages = listVaultPages(vault, { reach: OPENCLAW_TRANSPORT_REACH }).filter((p) => vaultPageInStatusScope(p.metadata, ENTITY_STATUS_SCOPE.readable));
        const needle = pattern ? pattern.toLowerCase() : null;
        const matched = (needle === null ? pages : pages.filter((p) => p.title.toLowerCase().includes(needle))).slice(0, limit).map((p) => ({
          title: p.title,
          path: vaultRelative(p.path, vault),
          metadata: p.metadata
        }));
        const result = {
          vault_path: vaultPathField({ vault, protectToOwner: restrictToOwner }),
          total_pages: pages.length,
          returned: matched.length,
          limit,
          pattern,
          pages: matched
        };
        return {
          content: [{ type: "text", text: JSON.stringify(result, null, 2) }]
        };
      }
    });
    api.registerTool({
      name: "vault_health",
      description: "Run vault, config, and plugin manifest health checks.",
      parameters: {
        type: "object",
        properties: {
          repo: {
            type: "string",
            description: "Optional repository root to validate plugin manifests."
          }
        },
        additionalProperties: false
      },
      async execute(_id, params) {
        const vault = resolveVaultPath(api);
        const repoRoot = params["repo"] ?? null;
        const results = doctor({ vault, repoRoot });
        const result = {
          vault_path: vaultPathField({ vault, protectToOwner: restrictToOwner }),
          ok: results.every((r) => r.ok),
          checks: results.map((r) => ({
            name: r.name,
            ok: r.ok,
            message: r.message,
            ...r.fix !== undefined ? { fix: r.fix } : {}
          }))
        };
        return {
          content: [{ type: "text", text: JSON.stringify(result, null, 2) }]
        };
      }
    });
  }
});
export {
  index_default as default
};
