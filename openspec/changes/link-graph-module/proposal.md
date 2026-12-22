# Proposal

## Why

Open Second Brain collects backlinks, measures the document graph, mines associations and proposes repairs through private files. The command and tool tables already agree on the owner. The handlers, search, session import and diagnostics still depend on the layout behind those tables. Four process-wide collections also keep state for particular stores, path lists or imports.

## What Changes

- The move of `src/core/brain/backlinks.ts` into `src/core/brain/link-graph/` already landed in `combined-relocation`; this change declares the module and removes its remaining implicit inputs and state. Declare the complete catalogue unit as a portable domain module of tier 1.
- Lower the wiki-link format vocabulary into the existing `src/core/text/plain-text.ts` in pull request 3a. Add no source file under `src/core/brain/link-graph/` before the door, and put every new type, port or holder in an existing file.
- Pass the link graph configuration as port members through the context that reads configuration, with the scope matcher and the scope resolution of a policy handle opened for the vault passed to `acceptBridge` by its caller. Pass the claims operations through the options object of `acceptBridge`, which keeps every refusal that is not a policy or claims decision. In pull request 3a three owned non-hot routes load the policy or claims door at their demand point, an accepted load stated in the design and pinned by route tests.
- Every door edge follows the load rule: before a static import of a door into a file, the census for that pair on the current base must show class 1, 2 or 4. A class 3 growth of a hook, an entry or a route pinned by another module is forbidden; the names travel through context or into an existing kernel file instead.
- Give it one light door, an opener whose handle loads each group of operations on demand, an exact dependency declaration, explicit home and time inputs and scoped state. Resolve the sessions dependency in the same declaration.
- Route the eleven commands and five tools through the door at the point of use. Preserve registration order, lazy dispatch and visibility checks.
- Publish six promises with tests through the door, including mixed operations on two vaults. Record only the remaining existing inner imports.

## Capabilities

### New Capabilities

- `link-graph-module` covers the link graph boundary, state, entry points and observable guarantees.

### Modified Capabilities

- `kernel-doors`: the text door owns the wiki link format vocabulary, and the paths door two facts shared across modules.

## Impact

This reaches **declared**. Storage compatibility files still lie outside the declared engine, and recorded imports remain. Full graduation requires zero exceptions and zero recorded incoming edges; no shim exists, since the move left none and the root holds the file.

The mechanical move is merged. The remaining work splits into two pull requests. Pull request 3a, link graph seams, holds the format vocabulary cut into the existing `src/core/text/plain-text.ts`, the Store slot, the wikilink index value, the time and note path seams, the session mining handle, and the policy and claims context of `acceptBridge` and of the hub thresholds; it needs no notes door and carries no declaration or door. Pull request 3b, declare link graph, holds the rules, notes and claims door edges, the door, `module.json`, the sessions exception, the catalogue, the accept file, the door test, the promise tests, the page, the handlers, the census, the records and the archive, and needs notes pull requests 2a and 2b merged. Pull request 3b changes about 160 paths in one piece, because the ports and the callers that fill them cannot land apart.

No command, tool, resource, profile, persisted format, supported upgrade or package dependency changes. No version or changelog change is due.
