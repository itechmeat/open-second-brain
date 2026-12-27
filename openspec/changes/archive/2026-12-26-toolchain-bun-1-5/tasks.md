# Tasks

## 1. Toolchain

- [x] 1.1 Pin Bun 1.5.0 in both workflows, in the two scripts that name the version and in the documents; hold `@types/bun` to `~1.5.0`; keep `engines.bun`.
- [x] 1.2 Rebuild the OpenClaw bundle twice from clean installs, compare the bytes, and read the difference: only output of the bundler changed.
- [x] 1.3 Move oxfmt to 0.84.0, oxlint to 1.99.0, npm to 11.21.3, the osv-scanner action to 2.8.1 and fast-check to 5.0.1, whose checks are now awaited.
- [x] 1.4 Check types with TypeScript 7.1.2 and read sources with the API of TypeScript 6.0.3; the reports of the boundary check and the test selection stay byte for byte the same.
- [x] 1.5 Check the sources against the type package of Bun 1.4 as well, so that no call that only 1.5 has is hidden by the new types.

## 2. Tests that met a change of the runtime

- [x] 2.1 Compare the headers of the pulse page without `connection`, and hold the idle wakeups of a connection per runtime version.
- [x] 2.2 Set the time limit of a test file before its hooks are registered.

## 3. Product

- [x] 3.1 Treat an empty reply as an error in the research, embedding and capture requests, with a test for each.
- [x] 3.2 Recognise a taken port by its error code, and set `development` and `reusePort` of the live explorer, with tests that fail without them on Bun 1.4.
- [x] 3.3 Name the visible changes of the explorer and of the empty answers in the changelog.

## 4. Checks

- [x] 4.1 Run the static checks of the workflow with Bun 1.5.0, except the Hermes plugin scan of the final state, which needs a download that was refused; it passed before section 3.
- [x] 4.2 Run the whole suite in four shards, the Python plugin tests and the tests over the shared server with Bun 1.5.0.
- [x] 4.3 See the Windows and macOS jobs pass; they cannot run on the development machine. (Seen in the complete run of the release 2.7.0.)
