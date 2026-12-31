# Releasing Open Second Brain

## One-time owner steps

1. Create or select the Open Second Brain package owner's npm account and enable two-factor authentication.
2. On the first version only, download the tarball attached to that version tag's workflow run. Publish that checked file from the account's trusted machine:

   ```sh
   npm publish <downloaded-file.tgz> --access public --provenance=false --ignore-scripts
   ```

   This bootstrap publish has no provenance attestation because it runs outside supported CI. Later workflow publishes require provenance through `publishConfig.provenance` and GitHub trusted publishing.
3. Create the `npm-publish` deployment environment in the repository.
4. Immediately before the first release intended to publish from CI, bind the package on npm to this GitHub repository, workflow file `release.yml`, and environment `npm-publish`. Select **Allow npm publish** for the binding; the workflow uses direct `npm publish`. Leave **Allow npm dist-tag** disabled. Set repository variable `NPM_PUBLISH` to `enabled` at the same time. Do not create this binding earlier: a new binding expires if no publish succeeds through it within two days. If it expires, delete it and create it again immediately before the release.

## Measuring a release

Measure the candidate before the last push of its pull request and compare it with the release before it. [`benchmarks/README.md`](../benchmarks/README.md) holds the options, the rule of a cut and what the paid level needs. Every `--work` folder lies outside the repository.

1. Prepare two builds: the release before (its tag, unpacked) and the candidate (the commit to release), each after `bun install --frozen-lockfile`.
2. Take the sizes and times of both on the same quiet machine, in turns:

   ```sh
   for round in 1 2 3; do
     bun benchmarks/run.ts free --build <previous> --arm base --round "$round" --work <free>
     bun benchmarks/run.ts free --build <candidate> --arm candidate --round "$round" --work <free>
   done
   ```

3. Run every scenario with both. The two ceilings are the owner's:

   ```sh
   bun benchmarks/run.ts paid --base <previous> --candidate <candidate> --control \
     --model <id> --rounds 8 --run-ceiling <usd> --session-ceiling <usd> --work <paid>
   ```

   Before each session the run checks that the login of the host lasts longer than the session can. When it does not, the run stops with exit code 3: use the host once with that login, then start the same command again.

   After a failure of the candidate, run that scenario again with `--scenario <id> --sample confirmation --rounds 20`, without `--control`, in the same `<paid>` folder. Its results then stand beside the first ones, and its charges count towards the same ceiling.
4. Compare, with the results of both levels in one call:

   ```sh
   bun benchmarks/compare.ts <free>/results.jsonl <paid>/results.jsonl
   ```

   Every metric and every scenario must have results of both arms. A loss, or anything that was not measured or cannot be compared, exits 1 and holds the release until the owner has decided with the figures. A size or a time that got worse does not: read those lines yourself. `--baseline` says of each check whether the release before passes it often enough to judge by. `--release <previous version>` takes from the kept summary the sizes and times for which the results hold no `base`. It helps only while no metric or synthetic brain changed since that summary was written: a figure whose seed or check changed is not compared, and the command exits 1.
5. Write the summary the next release is compared with, from the same results. The release ran in them as `candidate`, so no second paid run is needed:

   ```sh
   bun benchmarks/summary.ts --release <version> --arm candidate \
     <free>/results.jsonl <paid>/results.jsonl
   bun benchmarks/summary.ts --check
   ```

   The summary holds the release as `base`, as every summary does. It has no `control`: that arm ran the build of the release before. Each check names in `control_in` the release whose summary shows it. When a scenario, a seed or a check is new or changed since the summary of the release before was written, no summary shows that control. Then write the one of the release before anew first, from the same results, with `--release <previous version> --arm base`, and after it the one of this release. It takes the place of the earlier file and holds the control of step 3. `null` in `control_in` means that this was left out.

   The command says how many checks and figures it wrote. Results that hold nothing of the arm, that lack a metric or a scenario, or that hold a check without all its rounds, exit 1 and write no file. Commit the files under `benchmarks/releases/` in the pull request of the release; the raw results stay outside the repository.

## Later releases

The version bump rides in the feature pull request. After merge, tag that commit with the matching `v<version>` tag. The release workflow verifies the commit, checks and publishes the packed tarball, then installs and smoke-tests that exact version on Linux, macOS and Windows.

If publishing fails after the GitHub release exists, rerun the workflow for that tag after fixing the cause. If the version already reached npm, the publish plan skips it and the workflow skips `publish-smoke`, so that rerun does not verify the installed release. After a smoke failure, use the failed-jobs rerun to run `publish-smoke` again with the successful publish job's outputs. If a publish step failed, `publish-smoke` remains skipped.

To verify a version already on npm, run this command from the release checkout on Linux, macOS and Windows, replacing `<version>` with the released version:

```sh
bun run scripts/registry-smoke.ts "open-second-brain@<version>" "<version>"
```
