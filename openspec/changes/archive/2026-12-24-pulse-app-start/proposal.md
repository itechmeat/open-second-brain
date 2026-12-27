# Proposal

## Why

On Android, Chrome marks a home-screen application's top-level start navigation as `cross-site`. The pulse listener currently refuses that request, so the installed application displays `forbidden origin` instead of the page.

## What Changes

Allow only a `GET` top-level navigation to the page shell when `Sec-Fetch-Mode` is `navigate` and `Sec-Fetch-Dest` is `document` to skip the `Sec-Fetch-Site` check. Keep token and host checks first, keep the `Origin` check, and retain the full cross-origin rule for every other route and request. Document and test the Android start and its refusal boundaries.
