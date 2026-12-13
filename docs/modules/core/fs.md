# Module `core/fs`

The file module of the kernel of Open Second Brain: what a file on disk is, whether a cached reading of it can still be trusted, and which paths of a tree an ignore declaration excludes. It is used through its door, `src/core/fs/index.ts`; the promises below are tested through that door in `tests/contract/kernel-fs.test.ts`, one numbered group per promise.

## State

The module owns no state. It keeps no cache, no handle, no registry and no value that outlives a call. An identity, a stamp, a key, an ignore scope and its warnings are values returned to the caller, and the caller decides how long to keep them. Every filesystem path it receives is an absolute native path the caller has already resolved; it knows no active vault. Ignore bases are POSIX paths in the caller's own path space. Every observation time is passed in by the caller.

## Promises

1. Identity is exact, and unknown never proves equality. Two files are the same only when both identities are known and their device and inode are equal as `bigint` values. A file with an inode of zero, or a missing or unreadable path, has no identity, and two missing identities are never the same file. Inode numbers that differ only beyond the precision of a number stay different.
2. A stamp vouches only for unchanged, settled metadata. `stampVouches` accepts a file only when device, inode, size, modification time and change time are all equal to the stamp and the later of the two times lies at least `RACY_WINDOW_MS` before the moment the bytes were read. A change to any one field, or a reading inside that window, makes the file read again. A settled stamp gives the same key on every call; a racy one gives a key no other call takes.
3. Scope extension is local, and the last matching rule wins. Extending a scope returns a new scope and leaves its parent as it was. A rule of a deeper layer applies only below that layer's base directory, and the last rule that matches a path decides whether it is ignored. A rule for directories only never hides a file.
4. Discovery observes the order and the boundaries of a repository. The root ignore file takes precedence over the local exclude file, and an ignore file of a directory can override both for its own subtree. A directory holding a repository marker, as a file or as a directory, is the boundary of another repository; an ordinary directory is not.
5. Broken patterns and unreadable layers remain visible. A malformed pattern produces no rule and a warning naming its source and line, while the other rules of its file still apply. An ignore file that exists but cannot be read, such as a directory in its place, produces a warning without a line. An absent ignore file is the ordinary case and is silent.
