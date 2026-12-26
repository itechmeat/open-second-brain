# Verification

Design models of the protocols of Open Second Brain and the lists of
checks run against them. The rules are in
[docs/verification.md](../docs/verification.md). Nothing in this folder
is part of the published package.

## Layout

One folder per protocol, `verification/<protocol>/`, with the files that
rule 12 of the rules page lists. The runner reads `checks.json`:

```json
{
  "checks": [
    { "id": "one-holder", "kind": "invariant", "file": "model.qnt", "main": "model", "name": "atMostOneHolder", "maxSteps": 6 },
    { "id": "one-holder-control", "kind": "control", "file": "controls.qnt", "main": "unguardedClaim", "name": "atMostOneHolder", "maxSteps": 6, "guards": "one-holder" },
    { "id": "one-holder-witness", "kind": "witness", "file": "model.qnt", "main": "model", "name": "neverHeld", "maxSteps": 6, "guards": "one-holder" }
  ]
}
```

1. `id` is unique in the list; `kind` is `invariant`, `control` or
   `witness`; `file` is the model, relative to the protocol folder with
   forward slashes; `main` is the module to check and `name` the
   definition checked as an invariant; `maxSteps` is the bound.
2. A control or a witness names the invariant it belongs to in `guards`
   and has the same `maxSteps`; an invariant has no `guards` and needs at
   least one control and one witness.
3. `part` is optional and divides a long list: a positive number on every
   check, counted from 1, the same for a control or a witness and its
   invariant. CI checks each part in a leg of its own.
4. An invariant is expected to `PASS`; a control and a witness are
   expected to `FAIL` with a counterexample.

`sample/` is the proof of the toolchain: a claim that at most one of two
workers may hold, the same claim without its guard as the control, and
a witness that a worker can take it.

## Running the checks

```sh
bun run verify:models                 # every protocol
bun run verify:models --only sample   # one protocol
bun run verify:models --only capture-outbox.1   # one part of a divided list
bun run verify:models --json          # one JSON object on standard output
bun run verify:models --self-test     # proves that a bad model fails
```

Exit 0 means every check has its expected word, 1 names every check
that has another, 2 is an input error found before any check ran.

Every check runs under one limit, `CHECK_TIMEOUT_MS` in
`scripts/verification/runner.ts`, 360 seconds for each check of every
protocol. A check that reaches the limit ends `INCONCLUSIVE` and fails
the run, and no check is run again for a better word. Raising the limit
is a contract change under rule 7 of the rules page: it is stated with
what prompted it, and the budget of rule 13 has to hold with the new
limit.

The checker needs Java 17 or newer. On its first use Quint downloads
Apalache, about 190 MB, into `QUINT_HOME` (by default `~/.quint`); set
`QUINT_HOME` to keep it elsewhere. The CI job `verification` runs the
same commands on Linux with a cached `QUINT_HOME`.

Quint 0.35.0 asks for tar 7, which the OSV scan of `bun.lock` refuses.
`package.json` overrides tar to 8.1.8, and
`patches/@informalsystems%2Fquint@0.35.0.patch` changes the one call
that unpacks Apalache to the form tar 8 keeps: it unpacks the archive
file instead of piping a stream into tar. Drop both once a Quint release
asks for tar 8.
