# Tasks: pulse-app-start

## 1. Page shell navigation

- [x] 1.1 Verify the shell has no board data or token, the script does not read query or fragment state and has no `message` listener, and every answer keeps its protective headers.
- [x] 1.2 Add failing tests for the Android start and the allowed top-level shell navigation, plus refusal tests for data routes, framed destinations, other fetch modes, foreign `Origin`, `HEAD`, missing token and unlisted host.
- [x] 1.3 Allow only qualifying `GET` navigations to the routed shell path to skip `Sec-Fetch-Site`; keep token, host and `Origin` checks and all other access checks unchanged.
- [x] 1.4 Document the exception and add the OpenSpec requirement and scenarios.

## 2. Checks

- [x] 2.1 Run the four requested pulse test files, the `typecheck` script, lint on changed files and `openspec validate pulse-app-start --strict`.
